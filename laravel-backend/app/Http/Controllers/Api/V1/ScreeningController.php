<?php

namespace App\Http\Controllers\Api\V1;

use App\Domain\Enums\CheckState;
use App\Domain\Enums\ScreeningOutcome;
use App\Http\Controllers\Api\V1\Concerns\AuthorizesTenantAccess;
use App\Models\RiskAssessment;
use App\Models\ScreeningMatch;
use App\Models\VerificationCase;
use App\Models\VerificationDecision;
use App\Modules\Audit\Services\AuditLogger;
use App\Modules\Ownership\Services\OwnershipUboCalculator;
use App\Modules\RiskAndDecision\Services\DeterministicDecisionEngine;
use App\Modules\RiskAndDecision\Services\RiskScoringService;
use App\Modules\Webhooks\Services\WebhookDispatcher;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ScreeningController
{
    use AuthorizesTenantAccess;

    public function resolve(
        Request $request,
        string $matchId,
        OwnershipUboCalculator $uboCalculator,
        RiskScoringService $riskService,
        DeterministicDecisionEngine $decisionEngine,
        WebhookDispatcher $webhooks,
        AuditLogger $audit
    ): JsonResponse {
        $role = $this->actorRole($request);
        if (! in_array($role, ['COMPLIANCE_OPERATOR', 'PLATFORM_OPERATOR'], true)) {
            return response()->json([
                'error' => ['code' => 'FORBIDDEN_ROLE', 'message' => 'Only Compliance Operators may resolve screening matches.'],
            ], 403);
        }

        $validated = $request->validate([
            'outcome' => ['required', 'in:CLEARED_MATCH,CONFIRMED_MATCH'],
            'reason' => ['required', 'string', 'min:8', 'max:2000'],
        ]);

        $match = ScreeningMatch::findOrFail($matchId);
        if ($denied = $this->ensureTenantAccess($request, $match->tenant_id, 'screening_match', $match->id, $audit, $match->case_id)) {
            return $denied;
        }

        $outcome = ScreeningOutcome::from($validated['outcome']);
        $match->update([
            'outcome' => $outcome,
            'resolved_by' => $this->actorId($request),
            'resolution_reason' => $validated['reason'],
            'resolved_at' => now(),
        ]);

        $case = VerificationCase::with([
            'businessEntity', 'checks', 'documents', 'ownershipNodes', 'ownershipEdges', 'screeningMatches',
        ])->findOrFail($match->case_id);

        // Update screening check state once all hits are resolved
        $stillUnresolved = $case->screeningMatches->contains(fn ($m) => $m->outcome->isUnresolved());
        $hasConfirmed = $case->screeningMatches->contains(fn ($m) => $m->outcome === ScreeningOutcome::CONFIRMED_MATCH);

        foreach ($case->checks->whereIn('check_type', ['SANCTIONS_SCREENING', 'PEP_ADVERSE_MEDIA']) as $chk) {
            if ($hasConfirmed) {
                $chk->update(['state' => CheckState::FAILED, 'summary' => 'Confirmed watchlist match resolved by Compliance Officer.']);
            } elseif (! $stillUnresolved) {
                $chk->update(['state' => CheckState::PASSED, 'summary' => 'All screening hits resolved as cleared false positives.']);
            }
        }

        $case->refresh()->load(['businessEntity', 'checks', 'documents', 'ownershipNodes', 'ownershipEdges', 'screeningMatches']);
        $ubos = $uboCalculator->compute(
            $case->ownershipNodes,
            $case->ownershipEdges,
            (float) ($case->policy_snapshot_json['uboThresholdPercent'] ?? 25)
        );
        $risk = $riskService->assess($case, $ubos);
        $riskModel = RiskAssessment::create([
            'case_id' => $case->id,
            'tenant_id' => $case->tenant_id,
            'score' => $risk['score'],
            'level' => $risk['level'],
            'factors_json' => $risk['factors'],
            'calculated_at' => now(),
        ]);

        $decisionEval = $decisionEngine->evaluate($case, $case->policy_snapshot_json, $risk['level']);
        $decision = VerificationDecision::create([
            'case_id' => $case->id,
            'tenant_id' => $case->tenant_id,
            'outcome' => $decisionEval['outcome'],
            'reason_codes_json' => $decisionEval['reasonCodes'],
            'evidence_references_json' => $decisionEval['evidenceReferences'],
            'policy_pack_code' => $case->policy_pack_code,
            'policy_version' => $case->policy_version,
            'rule_identifiers_json' => $decisionEval['ruleIdentifiers'],
            'risk_assessment_id' => $riskModel->id,
            'decided_by' => $decisionEval['isAutomatedEligible'] ? 'SYSTEM_DETERMINISTIC_ENGINE' : $this->actorId($request),
            'is_automated' => $decisionEval['isAutomatedEligible'],
            'notes' => "Re-evaluated after screening match resolution: {$validated['reason']}",
            'decided_at' => now(),
        ]);

        $case->update(['state' => $decisionEval['recommendedCaseState']]);

        $audit->log(
            $case->tenant_id,
            $this->actorId($request),
            $role,
            'DECISION',
            "SCREENING_MATCH_{$outcome->value}",
            'screening_match',
            $match->id,
            $this->correlationId($request),
            $case->id,
            ['reason' => $validated['reason'], 'newCaseState' => $decisionEval['recommendedCaseState']->value]
        );

        $webhooks->dispatch($case->tenant_id, 'screening.resolved', $case->id, [
            'matchId' => $match->id,
            'outcome' => $outcome->value,
            'caseState' => $decisionEval['recommendedCaseState']->value,
        ]);

        return response()->json([
            'data' => [
                'match' => $match->fresh(),
                'case' => $case->fresh(),
                'decision' => $decision,
            ],
        ]);
    }
}
