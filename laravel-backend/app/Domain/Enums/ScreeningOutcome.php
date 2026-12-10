<?php

namespace App\Domain\Enums;

enum ScreeningOutcome: string
{
    case NO_MATCH = 'NO_MATCH';
    case POTENTIAL_MATCH = 'POTENTIAL_MATCH';
    case MATCH_UNDER_REVIEW = 'MATCH_UNDER_REVIEW';
    case CONFIRMED_MATCH = 'CONFIRMED_MATCH';
    case CLEARED_MATCH = 'CLEARED_MATCH';
    case UNAVAILABLE = 'UNAVAILABLE';

    public function isUnresolved(): bool
    {
        return in_array($this, [self::POTENTIAL_MATCH, self::MATCH_UNDER_REVIEW, self::UNAVAILABLE], true);
    }
}
