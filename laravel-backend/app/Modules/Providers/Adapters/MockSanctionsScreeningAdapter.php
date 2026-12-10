<?php

namespace App\Modules\Providers\Adapters;

use App\Domain\Enums\CheckState;
use App\Domain\Enums\ScreeningOutcome;
use App\Models\BusinessEntity;
use App\Modules\Providers\Contracts\SanctionsScreeningProviderInterface;
use Illuminate\Support\Collection;

final class MockSanctionsScreeningAdapter implements SanctionsScreeningProviderInterface
{
    public function providerId(): string
    {
        return 'prov_screening_mock';
    }

    public function providerName(): string
    {
        return 'Global Watchlist, Sanctions & PEP Aggregator [SIMULATED MOCK ADAPTER]';
    }

    public function screen(?BusinessEntity $entity, Collection $subjects): array
    {
        $hits = [];

        if ($entity && (str_contains(strtolower($entity->legal_name), 'sanction') || str_contains(strtolower($entity->legal_name), 'embargo'))) {
            $hits[] = [
                'subjectName' => $entity->legal_name,
                'subjectType' => 'BUSINESS',
                'listCategory' => 'SANCTIONS',
                'sourceName' => 'EU Consolidated Sanctions List (Simulated)',
                'matchedName' => $entity->legal_name,
                'matchScore' => 0.97,
                'outcome' => ScreeningOutcome::POTENTIAL_MATCH,
                'matchingAttributes' => ['Legal Name', $entity->incorporation_country],
                'conflictingAttributes' => [],
                'evidenceSummary' => '[SIMULATED] High-confidence sanctions hit requiring human compliance adjudication.',
            ];
        }

        foreach ($subjects as $subject) {
            $lower = strtolower($subject->full_name);
            if (str_contains($lower, 'petrov') || str_contains($lower, 'pep')) {
                $hits[] = [
                    'subjectName' => $subject->full_name,
                    'subjectType' => 'INDIVIDUAL',
                    'listCategory' => 'PEP',
                    'sourceName' => 'Global PEP Registry (Simulated)',
                    'matchedName' => $subject->full_name,
                    'matchScore' => 0.88,
                    'outcome' => ScreeningOutcome::POTENTIAL_MATCH,
                    'matchingAttributes' => ['Full Name'],
                    'conflictingAttributes' => ['Middle Initial Differs'],
                    'evidenceSummary' => '[SIMULATED] Potential PEP Tier-1 association requiring compliance officer verification.',
                ];
            }
        }

        return [
            'state' => $hits !== [] ? CheckState::REVIEW_REQUIRED : CheckState::PASSED,
            'summary' => $hits !== []
                ? '[SIMULATED] Screening surfaced '.count($hits).' potential watchlist match(es) for review.'
                : '[SIMULATED] No sanctions, PEP, or adverse media matches identified.',
            'hits' => $hits,
        ];
    }
}
