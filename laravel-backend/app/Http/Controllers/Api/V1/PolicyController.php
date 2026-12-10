<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Api\V1\Concerns\AuthorizesTenantAccess;
use App\Models\PolicyPack;
use App\Modules\Audit\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class PolicyController
{
    use AuthorizesTenantAccess;

    public function index(Request $request): JsonResponse
    {
        $query = PolicyPack::query()->orderBy('jurisdiction')->orderByDesc('effective_date');
        if ($jur = $request->query('jurisdiction')) {
            $query->where('jurisdiction', strtoupper((string) $jur));
        }
        return response()->json(['data' => $query->get()]);
    }

    public function store(Request $request, AuditLogger $audit): JsonResponse
    {
        if ($this->actorRole($request) !== 'PLATFORM_OPERATOR') {
            return response()->json([
                'error' => ['code' => 'FORBIDDEN_ROLE', 'message' => 'Only Platform Operators may publish versioned policy packs.'],
            ], 403);
        }

        $validated = $request->validate([
            'code' => ['required', 'string', 'max:64'],
            'name' => ['required', 'string', 'max:255'],
            'jurisdiction' => ['required', 'string', 'max:16'],
            'entityType' => ['required', 'in:BUSINESS,INDIVIDUAL,ALL'],
            'version' => ['required', 'string', 'max:24'],
            'isExamplePrototype' => ['nullable', 'boolean'],
            'effectiveDate' => ['required', 'date'],
            'uboThresholdPercent' => ['required', 'numeric', 'min:1', 'max:100'],
            'allowAutomatedApproval' => ['required', 'boolean'],
            'retentionDays' => ['required', 'integer', 'min:30'],
            'requiredChecks' => ['required', 'array', 'min:1'],
            'requiredDocuments' => ['required', 'array'],
            'rules' => ['required', 'array'],
        ]);

        $pack = PolicyPack::create([
            'code' => strtoupper($validated['code']),
            'name' => $validated['name'],
            'jurisdiction' => strtoupper($validated['jurisdiction']),
            'entity_type' => $validated['entityType'],
            'version' => $validated['version'],
            'is_example_prototype' => (bool) ($validated['isExamplePrototype'] ?? true),
            'effective_date' => $validated['effectiveDate'],
            'ubo_threshold_percent' => $validated['uboThresholdPercent'],
            'allow_automated_approval' => $validated['allowAutomatedApproval'],
            'retention_days' => $validated['retentionDays'],
            'required_checks_json' => $validated['requiredChecks'],
            'required_documents_json' => $validated['requiredDocuments'],
            'rules_json' => $validated['rules'],
            'status' => 'ACTIVE',
        ]);

        $audit->log(
            'platform',
            $this->actorId($request),
            $this->actorRole($request),
            'AUDIT',
            'POLICY_PACK_CREATED',
            'policy_pack',
            $pack->id,
            $this->correlationId($request),
            null,
            ['code' => $pack->code, 'version' => $pack->version]
        );

        return response()->json(['data' => $pack], 201);
    }
}
