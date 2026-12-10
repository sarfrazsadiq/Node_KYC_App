<?php

namespace Tests\Unit;

use App\Domain\Enums\CaseState;
use App\Domain\Enums\CheckState;
use App\Modules\Verification\StateMachine\StateTransitionService;
use DomainException;
use PHPUnit\Framework\TestCase;

final class CaseStateMachineTest extends TestCase
{
    public function test_allows_valid_verification_case_and_check_transitions(): void
    {
        $sm = new StateTransitionService();

        $sm->assertCaseTransition(CaseState::CREATED, CaseState::COLLECTING_DATA);
        $sm->assertCaseTransition(CaseState::COLLECTING_DATA, CaseState::READY_FOR_VERIFICATION);
        $sm->assertCaseTransition(CaseState::READY_FOR_VERIFICATION, CaseState::VERIFYING);
        $sm->assertCaseTransition(CaseState::VERIFYING, CaseState::EVALUATING);
        $sm->assertCaseTransition(CaseState::EVALUATING, CaseState::PENDING_REVIEW);
        $sm->assertCaseTransition(CaseState::PENDING_REVIEW, CaseState::APPROVED);

        $sm->assertCheckTransition(CheckState::PENDING, CheckState::RUNNING);
        $sm->assertCheckTransition(CheckState::RUNNING, CheckState::UNAVAILABLE);
        $sm->assertCheckTransition(CheckState::UNAVAILABLE, CheckState::RETRY_PENDING);
        $this->assertTrue(true);
    }

    public function test_rejects_illegal_direct_jump_to_approved_and_exit_from_cancelled(): void
    {
        $sm = new StateTransitionService();

        $this->expectException(DomainException::class);
        $sm->assertCaseTransition(CaseState::CREATED, CaseState::APPROVED);
    }

    public function test_rejects_transition_out_of_cancelled(): void
    {
        $sm = new StateTransitionService();

        $this->expectException(DomainException::class);
        $sm->assertCaseTransition(CaseState::CANCELLED, CaseState::VERIFYING);
    }
}
