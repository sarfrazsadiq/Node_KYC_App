<?php

namespace App\Modules\RiskAndDecision\Services;

use App\Domain\Enums\RiskLevel;
use App\Models\VerificationCase;

final class RiskScoringService
{
    private const HIGH_RISK_JURISDICTIONS = ['BVI', 'KY', 'PA', 'AE', 'TR'];
    private const MEDIUM_RISK_JURISDICTIONS = ['CY', 'MT', 'HK', 'SG', 'US-DE'];
    private const HIGH_RISK_INDUSTRIES = ['CRYPTO_EXCHANGE', 'GAMBLING', 'MONEY_SERVICES', 'ARMS'];

    /**
     * @param  list<array<string, mixed>>  $computedUbos
     * @return array{score: int, level: RiskLevel, factors: list<array<string, mixed>>}
     */
    public function assess(VerificationCase $case, array $computedUbos): array
    {
        $factors = [];

        $jur = strtoupper($case->jurisdiction);
        $jurPoints = in_array($jur, self::HIGH_RISK_JURISDICTIONS, true) ? 30 : (in_array($jur, self::MEDIUM_RISK_JURISDICTIONS, true) ? 18 : 5);
        $factors[] = [
            'code' => 'JURISDICTION_EXPOSURE',
            'label' => 'Jurisdictional Exposure',
            'points' => $jurPoints,
            'maxPoints' => 30,
            'explanation' => "Jurisdiction risk profile for {$jur}.",
        ];

        $ind = $case->businessEntity?->industry_risk_code ?? 'STANDARD_SAAS';
        $indPoints = in_array($ind, self::HIGH_RISK_INDUSTRIES, true) ? 25 : ($ind === 'FINTECH_PAYMENTS' ? 14 : 5);
        $factors[] = [
            'code' => 'BUSINESS_INDUSTRY',
            'label' => 'Business Activity & Industry',
            'points' => $indPoints,
            'maxPoints' => 25,
            'explanation' => "Industry sector classification: {$ind}.",
        ];

        $multiLayer = count(array_filter($computedUbos, fn ($u) => count($u['paths'][0]['pathNames'] ?? []) > 2));
        $ownPoints = $case->case_type === 'KYB' ? ($multiLayer > 0 ? 15 : 5) : 0;
        $factors[] = [
            'code' => 'OWNERSHIP_COMPLEXITY',
            'label' => 'Ownership & UBO Structure',
            'points' => $ownPoints,
            'maxPoints' => 20,
            'explanation' => $multiLayer > 0 ? "{$multiLayer} UBO(s) hold indirect multi-layer equity." : 'Direct ownership structure.',
        ];

        $unresolved = $case->screeningMatches->filter(fn ($m) => $m->outcome->isUnresolved())->count();
        $scrPoints = $unresolved > 0 ? 22 : 0;
        $factors[] = [
            'code' => 'SCREENING_OUTCOMES',
            'label' => 'Sanctions, PEP & Adverse Media',
            'points' => $scrPoints,
            'maxPoints' => 40,
            'explanation' => $unresolved > 0 ? "{$unresolved} unresolved watchlist hit(s)." : 'No open watchlist matches.',
        ];

        $score = min(100, array_sum(array_column($factors, 'points')));
        $level = $score >= 60 ? RiskLevel::HIGH : ($score >= 30 ? RiskLevel::MEDIUM : RiskLevel::LOW);

        return ['score' => $score, 'level' => $level, 'factors' => $factors];
    }
}
