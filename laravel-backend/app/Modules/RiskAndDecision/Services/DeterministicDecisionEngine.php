<?php

namespace App\Modules\RiskAndDecision\Services;

use App\Domain\Enums\CaseState;
use App\Domain\Enums\CheckState;
use App\Domain\Enums\DecisionOutcome;
use App\Domain\Enums\RiskLevel;
use App\Domain\Enums\ScreeningOutcome;
use App\Models\VerificationCase;

final class DeterministicDecisionEngine
{
    /**
     * Evaluates normalized evidence against resolved policy rules.
     * AI outputs NEVER directly approve or reject cases.
     *
     * @param  array<string, mixed>  $policySnapshot
     * @return array{
     *   outcome: DecisionOutcome,
     *   recommendedCaseState: CaseState,
     *   reasonCodes: list<string>,
     *   ruleIdentifiers: list<string>,
     *   evidenceReferences: list<string>,
     *   isAutomatedEligible: bool
     * }
     */
    public function evaluate(VerificationCase $case, array $policySnapshot, RiskLevel $riskLevel): array
    {
        $checks = $case->checks;
        $documents = $case->documents;
        $matches = $case->screeningMatches;
        $business = $case->businessEntity;

        $evidenceRefs = [];
        foreach ($checks as $c) {
            $evidenceRefs[] = "check:{$c->id}:{$c->check_type}:{$c->state->value}";
        }
        foreach ($documents as $d) {
            $evidenceRefs[] = "doc:{$d->id}:{$d->document_type}";
        }
        foreach ($matches as $m) {
            $evidenceRefs[] = "screening:{$m->id}:{$m->outcome->value}";
        }

        // 1. Confirmed Sanctions Match -> Immediate REJECTED
        if ($matches->contains(fn ($m) => $m->outcome === ScreeningOutcome::CONFIRMED_MATCH && $m->list_category === 'SANCTIONS')) {
            return [
                'outcome' => DecisionOutcome::REJECTED,
                'recommendedCaseState' => CaseState::REJECTED,
                'reasonCodes' => ['CONFIRMED_SANCTIONS_MATCH'],
                'ruleIdentifiers' => ['RULE_DEC_001_SANCTIONS_PROHIBITION'],
                'evidenceReferences' => $evidenceRefs,
                'isAutomatedEligible' => false,
            ];
        }

        // 2. Dissolved Entity in Registry -> REJECTED
        if ($case->case_type === 'KYB' && $business?->registry_verified_status === 'DISSOLVED') {
            return [
                'outcome' => DecisionOutcome::REJECTED,
                'recommendedCaseState' => CaseState::REJECTED,
                'reasonCodes' => ['ENTITY_DISSOLVED_IN_REGISTRY'],
                'ruleIdentifiers' => ['RULE_DEC_002_ENTITY_EXISTENCE'],
                'evidenceReferences' => $evidenceRefs,
                'isAutomatedEligible' => false,
            ];
        }

        // 3. Provider Unavailable / Pending / Retry -> Never auto-approve & never mark fraudulent
        $incomplete = $checks->filter(fn ($c) => $c->mandatory && in_array($c->state, [
            CheckState::UNAVAILABLE,
            CheckState::RETRY_PENDING,
            CheckState::PENDING,
            CheckState::RUNNING,
        ], true));

        if ($incomplete->isNotEmpty()) {
            return [
                'outcome' => DecisionOutcome::PENDING_REVIEW,
                'recommendedCaseState' => CaseState::PENDING_REVIEW,
                'reasonCodes' => ['MANDATORY_CHECKS_INCOMPLETE_OR_PROVIDER_UNAVAILABLE'],
                'ruleIdentifiers' => ['RULE_DEC_004_INCOMPLETE_EVIDENCE_GUARD'],
                'evidenceReferences' => $evidenceRefs,
                'isAutomatedEligible' => false,
            ];
        }

        // 4. Missing Required Documents
        $uploadedTypes = $documents->pluck('document_type')->all();
        $missingDocs = array_values(array_diff($policySnapshot['requiredDocuments'] ?? [], $uploadedTypes));
        if ($missingDocs !== []) {
            return [
                'outcome' => DecisionOutcome::ACTION_REQUIRED,
                'recommendedCaseState' => CaseState::ACTION_REQUIRED,
                'reasonCodes' => ['MISSING_REQUIRED_DOCUMENTS:'.implode(',', $missingDocs)],
                'ruleIdentifiers' => ['RULE_DEC_005_DOCUMENT_COMPLETENESS'],
                'evidenceReferences' => $evidenceRefs,
                'isAutomatedEligible' => false,
            ];
        }

        // 5. Unresolved Screening Hits -> Human Review Required
        if ($matches->contains(fn ($m) => $m->outcome->isUnresolved())) {
            return [
                'outcome' => DecisionOutcome::PENDING_REVIEW,
                'recommendedCaseState' => CaseState::PENDING_REVIEW,
                'reasonCodes' => ['UNRESOLVED_SCREENING_MATCHES'],
                'ruleIdentifiers' => ['RULE_DEC_006_SCREENING_HUMAN_RESOLUTION'],
                'evidenceReferences' => $evidenceRefs,
                'isAutomatedEligible' => false,
            ];
        }

        // 6. Discrepancies or Check Requiring Review
        $hasHighOrMedDiscrepancy = $documents->contains(function ($d) {
            foreach ($d->discrepancies_json ?? [] as $disc) {
                if (($disc['severity'] ?? 'LOW') !== 'LOW') {
                    return true;
                }
            }
            return false;
        });

        if ($checks->contains(fn ($c) => $c->state === CheckState::REVIEW_REQUIRED || $c->state === CheckState::FAILED) || $hasHighOrMedDiscrepancy) {
            return [
                'outcome' => DecisionOutcome::PENDING_REVIEW,
                'recommendedCaseState' => CaseState::PENDING_REVIEW,
                'reasonCodes' => ['DISCREPANCY_OR_REVIEW_FLAGGED'],
                'ruleIdentifiers' => ['RULE_DEC_007_DISCREPANCY_ESCALATION'],
                'evidenceReferences' => $evidenceRefs,
                'isAutomatedEligible' => false,
            ];
        }

        // 7. High Risk Requires EDD Human Review
        if ($riskLevel === RiskLevel::HIGH) {
            return [
                'outcome' => DecisionOutcome::PENDING_REVIEW,
                'recommendedCaseState' => CaseState::PENDING_REVIEW,
                'reasonCodes' => ['HIGH_RISK_EDD_REQUIRED'],
                'ruleIdentifiers' => ['RULE_DEC_008_HIGH_RISK_HUMAN_GATE'],
                'evidenceReferences' => $evidenceRefs,
                'isAutomatedEligible' => false,
            ];
        }

        // 8. Policy Automated Approval Restriction
        if (empty($policySnapshot['allowAutomatedApproval'])) {
            return [
                'outcome' => DecisionOutcome::PENDING_REVIEW,
                'recommendedCaseState' => CaseState::PENDING_REVIEW,
                'reasonCodes' => ['POLICY_PROHIBITS_AUTOMATED_APPROVAL'],
                'ruleIdentifiers' => ['RULE_DEC_009_POLICY_HUMAN_SIGN_OFF'],
                'evidenceReferences' => $evidenceRefs,
                'isAutomatedEligible' => false,
            ];
        }

        return [
            'outcome' => DecisionOutcome::APPROVED,
            'recommendedCaseState' => CaseState::APPROVED,
            'reasonCodes' => ['ALL_MANDATORY_CHECKS_PASSED', 'POLICY_AUTOMATED_APPROVAL_ELIGIBLE'],
            'ruleIdentifiers' => ['RULE_DEC_010_AUTOMATED_APPROVAL'],
            'evidenceReferences' => $evidenceRefs,
            'isAutomatedEligible' => true,
        ];
    }
}
