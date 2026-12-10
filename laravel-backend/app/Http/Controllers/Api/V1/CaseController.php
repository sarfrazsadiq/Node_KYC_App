<?php

namespace App\Http\Controllers\Api\V1;

use App\Domain\Enums\CaseState;
use App\Domain\Enums\CheckState;
use App\Domain\Enums\DecisionOutcome;
use App\Http\Controllers\Api\V1\Concerns\AuthorizesTenantAccess;
use App\Jobs\ExecuteVerificationChecksJob;
use App\Models\BusinessEntity;
use App\Models\OwnershipEdge;
use App\Models\OwnershipNode;
use App\Models\RiskAssessment;
use App\Models\Tenant;
use App\Models\VerificationCase;
use App\Models\VerificationCheck;
use App\Models\VerificationDecision;
use App\Models\VerificationSubject;
use App\Modules\AI\Services\ControlledInvestigationAgent;
use App\Modules\Audit\Services\AuditLogger;
use App\Modules\Ownership\Services\OwnershipUboCalculator;
use App\Modules\Policy\Services\PolicyResolutionService;
use App\Modules\RiskAndDecision\Services\DeterministicDecisionEngine;
use App\Modules\RiskAndDecision\Services\RiskScoringService;
use App\Modules\Verification\StateMachine\StateTransitionService;
use App\Modules\Webhooks\Services\WebhookDispatcher;
use DomainException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

final class CaseController
{
    use AuthorizesTenantAccess;

    public function index(Request $request): JsonResponse
    {
        $authTenantId = $this->authTenantId($request);
        $requestedTenant = $request->query('tenantId');

        $query = VerificationCase::query()
            ->with(['riskAssessments', 'decisions'])
            ->orderByDesc('updated_at');

        if ($authTenantId !== null) {
            $query->where('tenant_id', $authTenantId);
        } elseif ($requestedTenant) {
            $query->where('tenant_id', (string) $requestedTenant);
        }

        if ($state = $request->query('state')) {
            $query->where('state', strtoupper((string) $state));
        }

        if ($jurisdiction = $request->query('jurisdiction')) {
            $query->where('jurisdiction', strtoupper((string) $jurisdiction));
        }

        $cases = $query->paginate((int) $request->query('perPage', 25));

        return response()->json(['data' => $cases]);
    }

    public function store(
        Request $request,
        PolicyResolutionService $policyResolver,
        AuditLogger $audit
    ): JsonResponse {
        $validated = $request->validate([
            'tenantId' => ['nullable', 'uuid'],
            'externalRef' => ['nullable', 'string', 'max:128'],
            'caseType' => ['required', 'in:KYB,KYC'],
            'jurisdiction' => ['required', 'string', 'max:16'],
            'subjectTitle' => ['required', 'string', 'max:255'],
            'businessEntity' => ['nullable', 'array'],
            'businessEntity.legalName' => ['required_if:caseType,KYB', 'string', 'max:255'],
            'businessEntity.registrationNumber' => ['required_if:caseType,KYB', 'string', 'max:64'],
            'businessEntity.incorporationCountry' => ['required_if:caseType,KYB', 'string', 'max:16'],
            'businessEntity.legalForm' => ['nullable', 'string', 'max:64'],
            'businessEntity.registeredAddress' => ['required_if:caseType,KYB', 'string', 'max:255'],
            'businessEntity.operatingCountries' => ['nullable', 'array'],
            'businessEntity.businessActivity' => ['nullable', 'string', 'max:255'],
            'businessEntity.industryRiskCode' => ['nullable', 'string', 'max:48'],
            'businessEntity.registryIdentifier' => ['nullable', 'string', 'max:64'],
            'businessEntity.expectedSaasUse' => ['nullable', 'string', 'max:255'],
            'subjects' => ['nullable', 'array'],
            'subjects.*.subjectType' => ['required', 'string', 'max:24'],
            'subjects.*.fullName' => ['required', 'string', 'max:255'],
            'subjects.*.dateOfBirth' => ['nullable', 'date'],
            'subjects.*.nationality' => ['nullable', 'string', 'max:16'],
            'subjects.*.residentialAddress' => ['nullable', 'string', 'max:255'],
            'subjects.*.idDocumentType' => ['nullable', 'string', 'max:32'],
            'subjects.*.idDocumentNumberMasked' => ['nullable', 'string', 'max:64'],
            'subjects.*.idExpiryDate' => ['nullable', 'date'],
            'subjects.*.email' => ['nullable', 'email'],
            'subjects.*.isAuthorizedRepresentative' => ['nullable', 'boolean'],
            'subjects.*.authorityVerified' => ['nullable', 'boolean'],
            'ownershipNodes' => ['nullable', 'array'],
            'ownershipEdges' => ['nullable', 'array'],
        ]);

        $tenantId = $this->resolveEffectiveTenantId($request, $validated['tenantId'] ?? null);
        $tenant = Tenant::find($tenantId);
        if (! $tenant) {
            return response()->json([
                'error' => ['code' => 'TENANT_NOT_FOUND', 'message' => 'Valid tenantId is required.'],
            ], 422);
        }

        if ($denied = $this->ensureTenantAccess($request, $tenant->id, 'tenant', $tenant->id, $audit)) {
            return $denied;
        }

        $policySnapshot = $policyResolver->resolveSnapshot(
            $validated['jurisdiction'],
            $validated['caseType'],
            $tenant
        );

        $case = DB::transaction(function () use ($validated, $tenant, $policySnapshot, $request, $audit) {
            $case = VerificationCase::create([
                'tenant_id' => $tenant->id,
                'external_ref' => $validated['externalRef'] ?? ('CASE-'.strtoupper(Str::random(8))),
                'case_type' => $validated['caseType'],
                'state' => CaseState::COLLECTING_DATA,
                'jurisdiction' => strtoupper($validated['jurisdiction']),
                'subject_title' => $validated['subjectTitle'],
                'policy_pack_id' => $policySnapshot['id'],
                'policy_pack_code' => $policySnapshot['code'],
                'policy_version' => $policySnapshot['version'],
                'policy_snapshot_json' => $policySnapshot,
            ]);

            if ($validated['caseType'] === 'KYB' && ! empty($validated['businessEntity'])) {
                $be = $validated['businessEntity'];
                BusinessEntity::create([
                    'case_id' => $case->id,
                    'tenant_id' => $tenant->id,
                    'legal_name' => $be['legalName'],
                    'registration_number' => $be['registrationNumber'],
                    'incorporation_country' => strtoupper($be['incorporationCountry']),
                    'legal_form' => $be['legalForm'] ?? 'LIMITED_COMPANY',
                    'registered_address' => $be['registeredAddress'],
                    'operating_countries_json' => $be['operatingCountries'] ?? [strtoupper($be['incorporationCountry'])],
                    'business_activity' => $be['businessActivity'] ?? 'Financial & Commercial Services',
                    'industry_risk_code' => $be['industryRiskCode'] ?? 'STANDARD_SAAS',
                    'registry_identifier' => $be['registryIdentifier'] ?? null,
                    'expected_saas_use' => $be['expectedSaasUse'] ?? null,
                    'registry_verified_status' => 'PENDING',
                ]);
            }

            foreach ($validated['subjects'] ?? [] as $sub) {
                VerificationSubject::create([
                    'case_id' => $case->id,
                    'tenant_id' => $tenant->id,
                    'subject_type' => $sub['subjectType'],
                    'full_name' => $sub['fullName'],
                    'date_of_birth' => $sub['dateOfBirth'] ?? null,
                    'nationality' => $sub['nationality'] ?? null,
                    'residential_address' => $sub['residentialAddress'] ?? null,
                    'id_document_type' => $sub['idDocumentType'] ?? null,
                    'id_document_number_masked' => $sub['idDocumentNumberMasked'] ?? null,
                    'id_expiry_date' => $sub['idExpiryDate'] ?? null,
                    'email' => $sub['email'] ?? null,
                    'is_authorized_representative' => (bool) ($sub['isAuthorizedRepresentative'] ?? false),
                    'authority_verified' => (bool) ($sub['authorityVerified'] ?? false),
                ]);
            }

            // Map client temporary node IDs -> persisted UUIDs
            $nodeIdMap = [];
            foreach ($validated['ownershipNodes'] ?? [] as $node) {
                $createdNode = OwnershipNode::create([
                    'case_id' => $case->id,
                    'tenant_id' => $tenant->id,
                    'node_type' => $node['nodeType'],
                    'name' => $node['name'],
                    'jurisdiction' => strtoupper($node['jurisdiction'] ?? $case->jurisdiction),
                    'registration_or_id' => $node['registrationOrId'] ?? null,
                    'is_director' => (bool) ($node['isDirector'] ?? false),
                    'is_authorized_rep' => (bool) ($node['isAuthorizedRep'] ?? false),
                ]);
                if (! empty($node['tempId'])) {
                    $nodeIdMap[(string) $node['tempId']] = $createdNode->id;
                }
            }

            foreach ($validated['ownershipEdges'] ?? [] as $edge) {
                $srcId = $nodeIdMap[(string) ($edge['sourceNodeId'] ?? '')] ?? $edge['sourceNodeId'];
                $tgtId = $nodeIdMap[(string) ($edge['targetNodeId'] ?? '')] ?? $edge['targetNodeId'];
                OwnershipEdge::create([
                    'case_id' => $case->id,
                    'tenant_id' => $tenant->id,
                    'source_node_id' => $srcId,
                    'target_node_id' => $tgtId,
                    'ownership_percent' => (float) ($edge['ownershipPercent'] ?? 0),
                    'voting_rights_percent' => (float) ($edge['votingRightsPercent'] ?? 0),
                    'control_type' => $edge['controlType'] ?? 'EQUITY',
                    'evidence_ref' => $edge['evidenceRef'] ?? null,
                    'valid_from' => $edge['validFrom'] ?? now()->toDateString(),
                ]);
            }

            foreach ($policySnapshot['requiredChecks'] ?? [] as $checkType) {
                VerificationCheck::create([
                    'case_id' => $case->id,
                    'tenant_id' => $tenant->id,
                    'check_type' => $checkType,
                    'provider_id' => 'unassigned',
                    'provider_name' => 'Pending Dispatch (Simulated Adapter)',
                    'is_simulated_provider' => (bool) config('kyc.use_mock_providers', true),
                    'state' => CheckState::PENDING,
                    'mandatory' => true,
                    'attempt_count' => 0,
                    'summary' => 'Queued for verification execution.',
                ]);
            }

            $audit->log(
                $tenant->id,
                $this->actorId($request),
                $this->actorRole($request),
                'AUDIT',
                'CASE_CREATED',
                'verification_case',
                $case->id,
                $this->correlationId($request),
                $case->id,
                ['policyPack' => "{$policySnapshot['code']}@{$policySnapshot['version']}"]
            );

            return $case;
        });

        return response()->json([
            'data' => $case->load(['businessEntity', 'subjects', 'checks', 'ownershipNodes', 'ownershipEdges']),
        ], 201);
    }

    public function show(
        Request $request,
        string $id,
        OwnershipUboCalculator $uboCalculator,
        AuditLogger $audit
    ): JsonResponse {
        $case = VerificationCase::with([
            'businessEntity',
            'subjects',
            'checks',
            'documents',
            'ownershipNodes',
            'ownershipEdges',
            'screeningMatches',
            'riskAssessments',
            'decisions',
        ])->findOrFail($id);

        if ($denied = $this->ensureTenantAccess($request, $case->tenant_id, 'verification_case', $case->id, $audit, $case->id)) {
            return $denied;
        }

        $audit->log(
            $case->tenant_id,
            $this->actorId($request),
            $this->actorRole($request),
            'DATA_ACCESS',
            'CASE_VIEWED',
            'verification_case',
            $case->id,
            $this->correlationId($request),
            $case->id
        );

        $ubos = $uboCalculator->compute(
            $case->ownershipNodes,
            $case->ownershipEdges,
            (float) ($case->policy_snapshot_json['uboThresholdPercent'] ?? 25)
        );

        return response()->json([
            'data' => [
                'case' => $case,
                'computedUbos' => $ubos,
            ],
        ]);
    }

    public function submit(
        Request $request,
        string $id,
        StateTransitionService $sm,
        AuditLogger $audit
    ): JsonResponse {
        $case = VerificationCase::findOrFail($id);

        if ($denied = $this->ensureTenantAccess($request, $case->tenant_id, 'verification_case', $case->id, $audit, $case->id)) {
            return $denied;
        }

        try {
            if (in_array($case->state, [CaseState::CREATED, CaseState::COLLECTING_DATA, CaseState::ACTION_REQUIRED], true)) {
                $sm->assertCaseTransition($case->state, CaseState::READY_FOR_VERIFICATION);
                $case->update(['state' => CaseState::READY_FOR_VERIFICATION]);
            }
            $sm->assertCaseTransition($case->state, CaseState::VERIFYING);
            $case->update(['state' => CaseState::VERIFYING]);
        } catch (DomainException $e) {
            return response()->json(['error' => ['code' => 'INVALID_STATE_TRANSITION', 'message' => $e->getMessage()]], 409);
        }

        $audit->log(
            $case->tenant_id,
            $this->actorId($request),
            $this->actorRole($request),
            'AUDIT',
            'CASE_SUBMITTED_FOR_VERIFICATION',
            'verification_case',
            $case->id,
            $this->correlationId($request),
            $case->id
        );

        if ($request->boolean('sync', false)) {
            ExecuteVerificationChecksJob::dispatchSync(
                $case->id,
                $this->actorId($request),
                $this->actorRole($request),
                $this->correlationId($request)
            );
            $case->refresh()->load(['checks', 'screeningMatches', 'riskAssessments', 'decisions']);
        } else {
            ExecuteVerificationChecksJob::dispatch(
                $case->id,
                $this->actorId($request),
                $this->actorRole($request),
                $this->correlationId($request)
            );
        }

        return response()->json(['data' => $case]);
    }

    public function review(
        Request $request,
        string $id,
        StateTransitionService $sm,
        OwnershipUboCalculator $uboCalculator,
        RiskScoringService $riskService,
        WebhookDispatcher $webhooks,
        AuditLogger $audit
    ): JsonResponse {
        $role = $this->actorRole($request);
        if (! in_array($role, ['COMPLIANCE_OPERATOR', 'PLATFORM_OPERATOR'], true)) {
            return response()->json([
                'error' => ['code' => 'FORBIDDEN_ROLE', 'message' => 'Only Compliance Operators may issue manual verification decisions.'],
            ], 403);
        }

        $validated = $request->validate([
            'outcome' => ['required', 'in:APPROVED,REJECTED,ACTION_REQUIRED'],
            'reasonCode' => ['required', 'string', 'max:96'],
            'notes' => ['required', 'string', 'min:5', 'max:2000'],
        ]);

        $case = VerificationCase::with(['checks', 'documents', 'ownershipNodes', 'ownershipEdges', 'screeningMatches', 'businessEntity'])
            ->findOrFail($id);

        if ($denied = $this->ensureTenantAccess($request, $case->tenant_id, 'verification_case', $case->id, $audit, $case->id)) {
            return $denied;
        }

        $targetOutcome = DecisionOutcome::from($validated['outcome']);

        if ($targetOutcome === DecisionOutcome::APPROVED) {
            $hasUnresolvedScreening = $case->screeningMatches->contains(fn ($m) => $m->outcome->isUnresolved());
            if ($hasUnresolvedScreening) {
                return response()->json([
                    'error' => [
                        'code' => 'UNRESOLVED_SCREENING_BLOCK',
                        'message' => 'Cannot approve case while unresolved screening matches remain.',
                    ],
                ], 409);
            }
        }

        $targetCaseState = match ($targetOutcome) {
            DecisionOutcome::APPROVED => CaseState::APPROVED,
            DecisionOutcome::REJECTED => CaseState::REJECTED,
            DecisionOutcome::ACTION_REQUIRED => CaseState::ACTION_REQUIRED,
        };

        try {
            $sm->assertCaseTransition($case->state, $targetCaseState);
        } catch (DomainException $e) {
            return response()->json(['error' => ['code' => 'INVALID_STATE_TRANSITION', 'message' => $e->getMessage()]], 409);
        }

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

        $decision = VerificationDecision::create([
            'case_id' => $case->id,
            'tenant_id' => $case->tenant_id,
            'outcome' => $targetOutcome,
            'reason_codes_json' => [$validated['reasonCode']],
            'evidence_references_json' => $case->checks->pluck('id')->map(fn ($cid) => "check:{$cid}")->all(),
            'policy_pack_code' => $case->policy_pack_code,
            'policy_version' => $case->policy_version,
            'rule_identifiers_json' => ['RULE_MANUAL_COMPLIANCE_REVIEW'],
            'risk_assessment_id' => $riskModel->id,
            'decided_by' => $this->actorId($request),
            'is_automated' => false,
            'notes' => $validated['notes'],
            'decided_at' => now(),
        ]);

        $case->update([
            'state' => $targetCaseState,
            'assigned_operator_id' => str_starts_with($this->actorId($request), 'apikey:') ? null : $this->actorId($request),
        ]);

        $audit->log(
            $case->tenant_id,
            $this->actorId($request),
            $role,
            'DECISION',
            "MANUAL_DECISION_{$targetOutcome->value}",
            'verification_decision',
            $decision->id,
            $this->correlationId($request),
            $case->id,
            ['reasonCode' => $validated['reasonCode'], 'notes' => $validated['notes']]
        );

        $webhooks->dispatch($case->tenant_id, 'case.'.strtolower($targetCaseState->value), $case->id, [
            'externalRef' => $case->external_ref,
            'state' => $targetCaseState->value,
            'decisionOutcome' => $targetOutcome->value,
            'riskLevel' => $risk['level']->value,
        ]);

        return response()->json([
            'data' => [
                'case' => $case->fresh(),
                'decision' => $decision,
                'riskAssessment' => $riskModel,
            ],
        ]);
    }

    public function investigate(
        Request $request,
        string $id,
        ControlledInvestigationAgent $agent,
        AuditLogger $audit
    ): JsonResponse {
        $validated = $request->validate([
            'goal' => ['required', 'string', 'min:5', 'max:600'],
        ]);

        $case = VerificationCase::with(['checks', 'screeningMatches', 'ownershipNodes', 'ownershipEdges'])->findOrFail($id);

        if ($denied = $this->ensureTenantAccess($request, $case->tenant_id, 'verification_case', $case->id, $audit, $case->id)) {
            return $denied;
        }

        $run = $agent->investigate($case, $validated['goal']);

        $audit->log(
            $case->tenant_id,
            $this->actorId($request),
            $this->actorRole($request),
            $run->prompt_injection_detected ? 'SECURITY' : 'AUDIT',
            $run->prompt_injection_detected ? 'AGENT_PROMPT_INJECTION_BLOCKED' : 'AGENT_INVESTIGATION_COMPLETED',
            'agent_run',
            $run->id,
            $this->correlationId($request),
            $case->id,
            ['toolCalls' => $run->tool_calls_count, 'recommendedNextAction' => $run->recommended_next_action]
        );

        return response()->json(['data' => $run]);
    }
}
