<?php

namespace App\Modules\Policy\Services;

use App\Models\PolicyPack;
use App\Models\Tenant;
use RuntimeException;

final class PolicyResolutionService
{
    /**
     * Resolves an immutable PolicyPack snapshot for the given jurisdiction, case type,
     * and tenant settings. Tenant overrides can ONLY tighten rules, never weaken them.
     *
     * @return array<string, mixed>
     */
    public function resolveSnapshot(string $jurisdiction, string $caseType, ?Tenant $tenant = null): array
    {
        $entityType = $caseType === 'KYB' ? 'BUSINESS' : 'INDIVIDUAL';

        $policy = PolicyPack::query()
            ->where('status', 'ACTIVE')
            ->where('jurisdiction', strtoupper($jurisdiction))
            ->whereIn('entity_type', [$entityType, 'ALL'])
            ->orderByDesc('effective_date')
            ->first();

        if (! $policy) {
            $policy = PolicyPack::query()
                ->where('status', 'ACTIVE')
                ->whereIn('entity_type', [$entityType, 'ALL'])
                ->orderByRaw("CASE WHEN jurisdiction = 'EU' THEN 0 ELSE 1 END")
                ->orderByDesc('effective_date')
                ->first();
        }

        if (! $policy) {
            throw new RuntimeException("No active policy pack configured for {$jurisdiction}/{$caseType}");
        }

        $settings = $tenant?->settings_json ?? [];
        $baseThreshold = (float) $policy->ubo_threshold_percent;
        $overrideThreshold = isset($settings['stricterUboThresholdPercent'])
            ? (float) $settings['stricterUboThresholdPercent']
            : $baseThreshold;

        // Tenant can tighten UBO threshold (lower %), never raise it above legal baseline
        $effectiveThreshold = ($overrideThreshold > 0 && $overrideThreshold < $baseThreshold)
            ? $overrideThreshold
            : $baseThreshold;

        $allowAuto = ! empty($settings['disableAutomatedApproval'])
            ? false
            : (bool) $policy->allow_automated_approval;

        $requiredChecks = array_values(array_unique(array_merge(
            $policy->required_checks_json ?? [],
            $settings['additionalRequiredChecks'] ?? []
        )));

        return [
            'id' => $policy->id,
            'code' => $policy->code,
            'name' => $policy->name,
            'jurisdiction' => $policy->jurisdiction,
            'entityType' => $policy->entity_type,
            'version' => $policy->version,
            'isExamplePrototype' => (bool) $policy->is_example_prototype,
            'effectiveDate' => (string) $policy->effective_date,
            'uboThresholdPercent' => $effectiveThreshold,
            'allowAutomatedApproval' => $allowAuto,
            'retentionDays' => (int) $policy->retention_days,
            'requiredChecks' => $requiredChecks,
            'requiredDocuments' => $policy->required_documents_json ?? [],
            'rules' => $policy->rules_json ?? [],
        ];
    }
}
