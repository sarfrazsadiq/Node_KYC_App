<?php

namespace App\Modules\Verification\StateMachine;

use App\Domain\Enums\CaseState;
use App\Domain\Enums\CheckState;
use DomainException;

final class StateTransitionService
{
    public function assertCaseTransition(CaseState $from, CaseState $to): void
    {
        if ($from === $to) {
            return;
        }

        if (! in_array($to, $from->allowedTransitions(), true)) {
            throw new DomainException(
                "Invalid verification_case state transition from {$from->value} to {$to->value}."
            );
        }
    }

    public function assertCheckTransition(CheckState $from, CheckState $to): void
    {
        if ($from === $to) {
            return;
        }

        if (! in_array($to, $from->allowedTransitions(), true)) {
            throw new DomainException(
                "Invalid verification_check state transition from {$from->value} to {$to->value}."
            );
        }
    }
}
