<?php

namespace App\Jobs;

use App\Domain\Enums\CaseState;
use App\Domain\Enums\CheckState;
use App\Models\RiskAssessment;
use App\Models\ScreeningMatch;
use App\Models\VerificationCase;
use App\Models\VerificationDecision;
use App\Modules\Audit\Services\AuditLogger;
use App\Modules\Ownership\Services\OwnershipUboCalculator;
use App\Modules\Providers\Contracts\BusinessRegistryProviderInterface;
use App\Modules\Providers\Contracts\IdentityVerificationProviderInterface;
use App\Modules\Providers\Contracts\SanctionsScreeningProviderInterface;
use App\Modules\RiskAndDecision\Services\DeterministicDecisionEngine;
use App\Modules\RiskAndDecision\Services\RiskScoringService;
use App\Modules\Verification\StateMachine\StateTransitionService;
use App\Modules\Webhooks\Services\WebhookDispatcher;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

final class ExecuteVerificationChecksJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;
    public int $backoff = 5;

    public function __construct(
        public readonly string $caseId,
        public readonly string $actorId,
        public readonly string $actorRole,
        public readonly string $correlationId
    ) {}

    public function handle(
        StateTransitionService $sm,
        BusinessRegistryProviderInterface $registryProvider,
        IdentityVerificationProviderInterface $identityProvider,
        SanctionsScreeningProviderInterface $screeningProvider,
        OwnershipUboCalculator $uboCalculator,
        RiskScoringService $riskService,
        DeterministicDecisionEngine $decisionEngine,
        WebhookDispatcher $webhooks,
        AuditLogger $audit
    ): void {
        $case = VerificationCase::with([
            'businessEntity', 'subjects', 'checks', 'documents', 'ownershipNodes', 'ownershipEdges', 'screeningMatches',
        ])->findOrFail($this->caseId);

        if ($case->state !== CaseState::VERIFYING) {
            $sm->assertCaseTransition($case->state, CaseState::VERIFYING);
            $case->update(['state' => CaseState::VERIFYING]);
        }

        foreach ($case->checks as $check) {
            $sm->assertCheckTransition($check->state, CheckState::RUNNING);
            $check->update(['state' => CheckState::RUNNING, 'started_at' => now()]);

            try {
                if ($check->check_type === 'BUSINESS_REGISTRY' && $case->businessEntity) {
                    $res = $registryProvider->lookupCompany($case->businessEntity);
                    $check->update([
                        'state' => $res['state'],
                        'attempt_count' => $check->attempt_count + 1,
                        'summary' => $res['summary'],
                        'evidence_json' => $res['evidence'],
                        'completed_at' => now(),
                    ]);
                    $case->businessEntity->update([
                        'registry_verified_status' => $res['status'],
                        'registry_snapshot_json' => $res['evidence'],
                    ]);
                } elseif (in_array($check->check_type, ['IDENTITY_VERIFICATION', 'DOCUMENT_AUTHENTICITY'], true)) {
                    $subject = $case->subjects->first();
                    if (! $subject) {
                        $check->update(['state' => CheckState::REVIEW_REQUIRED, 'attempt_count' => $check->attempt_count + 1, 'summary' => 'No subject attached.', 'completed_at' => now()]);
                    } else {
                        $res = $identityProvider->verifyIndividual($subject);
                        $check->update(['state' => $res['state'], 'attempt_count' => $check->attempt_count + 1, 'summary' => $res['summary'], 'evidence_json' => $res['evidence'], 'completed_at' => now()]);
                    }
                } elseif (in_array($check->check_type, ['SANCTIONS_SCREENING', 'PEP_ADVERSE_MEDIA'], true)) {
                    $res = $screeningProvider->screen($case->businessEntity, $case->subjects);
                    foreach ($res['hits'] as $hit) {
                        ScreeningMatch::firstOrCreate(
                            ['case_id' => $case->id, 'subject_name' => $hit['subjectName'], 'list_category' => $hit['listCategory']],
                            [
                                'tenant_id' => $case->tenant_id,
                                'subject_type' => $hit['subjectType'],
                                'source_name' => $hit['sourceName'],
                                'matched_name' => $hit['matchedName'],
                                'match_score' => $hit['matchScore'],
                                'outcome' => $hit['outcome'],
                                'matching_attributes_json' => $hit['matchingAttributes'],
                                'conflicting_attributes_json' => $hit['conflictingAttributes'],
                                'evidence_summary' => $hit['evidenceSummary'],
                                'provider_id' => $screeningProvider->providerId(),
                                'is_simulated_provider' => true,
                            ]
                        );
                    }
                    $check->update(['state' => $res['state'], 'attempt_count' => $check->attempt_count + 1, 'summary' => $res['summary'], 'completed_at' => now()]);
                } elseif ($check->check_type === 'OWNERSHIP_UBO') {
                    $ubos = $uboCalculator->compute($case->ownershipNodes, $case->ownershipEdges, (float) ($case->policy_snapshot_json['uboThresholdPercent'] ?? 25));
                    $hasUbo = collect($ubos)->contains(fn ($u) => $u['qualifiesAsUbo'] === true);
                    $check->update([
                        'state' => $hasUbo ? CheckState::PASSED : CheckState::REVIEW_REQUIRED,
                        'attempt_count' => $check->attempt_count + 1,
                        'summary' => $hasUbo ? 'Qualifying UBO(s) identified via DAG traversal.' : 'No qualifying UBO identified.',
                        'evidence_json' => ['computedUbos' => $ubos],
                        'completed_at' => now(),
                    ]);
                } else {
                    $check->update(['state' => CheckState::PASSED, 'attempt_count' => $check->attempt_count + 1, 'summary' => 'Completed.', 'completed_at' => now()]);
                }
            } catch (\Throwable $e) {
                // Provider timeout/unavailable MUST NOT fail or falsely approve the case
                $check->update([
                    'state' => CheckState::UNAVAILABLE,
                    'attempt_count' => $check->attempt_count + 1,
                    'summary' => 'Provider unavailable; held for retry without classifying entity as fraudulent.',
                    'error_code' => 'PROVIDER_UNAVAILABLE',
                    'completed_at' => now(),
                ]);
            }
        }

        $case->refresh()->load(['businessEntity', 'checks', 'documents', 'ownershipNodes', 'ownershipEdges', 'screeningMatches']);
        $sm->assertCaseTransition($case->state, CaseState::EVALUATING);
        $case->update(['state' => CaseState::EVALUATING]);

        $ubos = $uboCalculator->compute($case->ownershipNodes, $case->ownershipEdges, (float) ($case->policy_snapshot_json['uboThresholdPercent'] ?? 25));
        $risk = $riskService->assess($case, $ubos);
        $riskModel = RiskAssessment::create([
            'case_id' => $case->id,
            'tenant_id' => $case->tenant_id,
            'score' => $risk['score'],
            'level' => $risk['level'],
            'factors_json' => $risk['factors'],
            'calculated_at' => now(),
        ]);

        $decision = $decisionEngine->evaluate($case, $case->policy_snapshot_json, $risk['level']);
        $decModel = VerificationDecision::create([
            'case_id' => $case->id,
            'tenant_id' => $case->tenant_id,
            'outcome' => $decision['outcome'],
            'reason_codes_json' => $decision['reasonCodes'],
            'evidence_references_json' => $decision['evidenceReferences'],
            'policy_pack_code' => $case->policy_pack_code,
            'policy_version' => $case->policy_version,
            'rule_identifiers_json' => $decision['ruleIdentifiers'],
            'risk_assessment_id' => $riskModel->id,
            'decided_by' => $decision['isAutomatedEligible'] ? 'SYSTEM_DETERMINISTIC_ENGINE' : $this->actorId,
            'is_automated' => $decision['isAutomatedEligible'],
            'notes' => "Deterministic evaluation under {$case->policy_pack_code} v{$case->policy_version}",
            'decided_at' => now(),
        ]);

        $case->update(['state' => $decision['recommendedCaseState']]);

        $audit->log(
            $case->tenant_id,
            $this->actorId,
            $this->actorRole,
            'DECISION',
            "CASE_EVALUATED_{$decision['outcome']->value}",
            'verification_decision',
            $decModel->id,
            $this->correlationId,
            $case->id,
            ['riskLevel' => $risk['level']->value, 'reasonCodes' => $decision['reasonCodes']]
        );

        $webhooks->dispatch($case->tenant_id, 'case.'.strtolower($decision['recommendedCaseState']->value), $case->id, [
            'externalRef' => $case->external_ref,
            'state' => $decision['recommendedCaseState']->value,
            'decisionOutcome' => $decision['outcome']->value,
            'riskLevel' => $risk['level']->value,
        ]);
    }
}
