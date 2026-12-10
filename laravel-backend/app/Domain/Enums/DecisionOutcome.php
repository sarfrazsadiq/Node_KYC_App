<?php

namespace App\Domain\Enums;

enum DecisionOutcome: string
{
    case APPROVED = 'APPROVED';
    case REJECTED = 'REJECTED';
    case ACTION_REQUIRED = 'ACTION_REQUIRED';
    case PENDING_REVIEW = 'PENDING_REVIEW';
    case RESTRICTED = 'RESTRICTED';
}
