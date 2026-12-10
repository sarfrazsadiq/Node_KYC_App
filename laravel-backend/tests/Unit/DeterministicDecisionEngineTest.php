<?php

namespace Tests\Unit;

use App\Domain\Enums\CaseState;
use App\Domain\Enums\CheckState;
use App\Domain\Enums\DecisionOutcome;
use App\Domain\Enums\RiskLevel;
use App\Domain\Enums\ScreeningOutcome;
use App\Models\BusinessEntity;
use App\Models\ScreeningMatch;
use App\Models\VerificationCase;
use App\Models\VerificationCheck;
use App\Models\VerificationDocument;
use App\Modules\RiskAndDecision\Services\DeterministicDecisionEngine;
use Illuminate\Support\Collection;
use PHPUnit\Framework\TestCase;

final class DeterministicDecisionEngineTest extends TestCase
{
    private function makeCase(
        array $checks,
        array $docs = [],
        array $matches = [],
        string $registryStatus = 'ACTIVE'
    ): VerificationCase {
        $case = new VerificationCase([
            'case_type' => 'KYB',
            'state' => CaseState::EVALUATING,
            'jurisdiction' => 'EU',
        ]);
        $case->setRelation('businessEntity', new BusinessEntity(['registry_verified_status' => $registryStatus]));
        $case->setRelation('checks', new Collection($checks));
        $case->setRelation('documents', new Collection($docs));
        $case->setRelation('screeningMatches', new Collection($matches));

        return $case;
    }

    public function test_blocks_auto_approval_when_provider_is_unavailable_without_rejecting(): void
    {
        $engine = new DeterministicDecisionEngine();
        $c1 = new VerificationCheck(['check_type' => 'BUSINESS_REGISTRY', 'state' => CheckState::UNAVAILABLE, 'mandatory' => true]);
        $c1->id = 'chk-1';

        $res = $engine->evaluate(
            $this->makeCase([$c1]),
            ['requiredDocuments' => [], 'allowAutomatedApproval' => true],
            RiskLevel::LOW
        );

        $this->assertSame(DecisionOutcome::PENDING_REVIEW, $res['outcome']);
        $this->assertSame(CaseState::PENDING_REVIEW, $res['recommendedCaseState']);
        $this->assertFalse($res['isAutomatedEligible']);
        $this->assertContains('MANDATORY_CHECKS_INCOMPLETE_OR_PROVIDER_UNAVAILABLE', $res['reasonCodes']);
    }

    public function test_rejects_immediately_on_confirmed_sanctions_match(): void
    {
        $engine = new DeterministicDecisionEngine();
        $c1 = new VerificationCheck(['check_type' => 'SANCTIONS_SCREENING', 'state' => CheckState::FAILED, 'mandatory' => true]);
        $c1->id = 'chk-1';
        $m1 = new ScreeningMatch(['list_category' => 'SANCTIONS', 'outcome' => ScreeningOutcome::CONFIRMED_MATCH]);
        $m1->id = 'm-1';

        $res = $engine->evaluate(
            $this->makeCase([$c1], [], [$m1]),
            ['requiredDocuments' => [], 'allowAutomatedApproval' => true],
            RiskLevel::LOW
        );

        $this->assertSame(DecisionOutcome::REJECTED, $res['outcome']);
        $this->assertContains('CONFIRMED_SANCTIONS_MATCH', $res['reasonCodes']);
    }

    public function test_allows_automated_approval_when_all_gates_pass(): void
    {
        $engine = new DeterministicDecisionEngine();
        $c1 = new VerificationCheck(['check_type' => 'BUSINESS_REGISTRY', 'state' => CheckState::PASSED, 'mandatory' => true]);
        $c1->id = 'chk-1';
        $d1 = new VerificationDocument(['document_type' => 'INCORPORATION_CERTIFICATE', 'discrepancies_json' => []]);
        $d1->id = 'doc-1';

        $res = $engine->evaluate(
            $this->makeCase([$c1], [$d1]),
            ['requiredDocuments' => ['INCORPORATION_CERTIFICATE'], 'allowAutomatedApproval' => true],
            RiskLevel::LOW
        );

        $this->assertSame(DecisionOutcome::APPROVED, $res['outcome']);
        $this->assertTrue($res['isAutomatedEligible']);
    }
}
