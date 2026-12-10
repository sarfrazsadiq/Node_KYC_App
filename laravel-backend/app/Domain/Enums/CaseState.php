<?php

namespace App\Domain\Enums;

enum CaseState: string
{
    case CREATED = 'CREATED';
    case COLLECTING_DATA = 'COLLECTING_DATA';
    case READY_FOR_VERIFICATION = 'READY_FOR_VERIFICATION';
    case VERIFYING = 'VERIFYING';
    case EVALUATING = 'EVALUATING';
    case PENDING_REVIEW = 'PENDING_REVIEW';
    case ACTION_REQUIRED = 'ACTION_REQUIRED';
    case APPROVED = 'APPROVED';
    case REJECTED = 'REJECTED';
    case SUSPENDED = 'SUSPENDED';
    case EXPIRED = 'EXPIRED';
    case CANCELLED = 'CANCELLED';

    /** @return list<self> */
    public function allowedTransitions(): array
    {
        return match ($this) {
            self::CREATED => [self::COLLECTING_DATA, self::READY_FOR_VERIFICATION, self::CANCELLED],
            self::COLLECTING_DATA => [self::READY_FOR_VERIFICATION, self::ACTION_REQUIRED, self::CANCELLED],
            self::READY_FOR_VERIFICATION => [self::VERIFYING, self::CANCELLED],
            self::VERIFYING => [self::EVALUATING, self::ACTION_REQUIRED, self::PENDING_REVIEW, self::CANCELLED],
            self::EVALUATING => [self::APPROVED, self::REJECTED, self::PENDING_REVIEW, self::ACTION_REQUIRED],
            self::PENDING_REVIEW => [self::APPROVED, self::REJECTED, self::ACTION_REQUIRED, self::VERIFYING, self::SUSPENDED],
            self::ACTION_REQUIRED => [self::COLLECTING_DATA, self::READY_FOR_VERIFICATION, self::VERIFYING, self::CANCELLED, self::EXPIRED],
            self::APPROVED => [self::SUSPENDED, self::EXPIRED, self::VERIFYING],
            self::REJECTED => [self::VERIFYING],
            self::SUSPENDED => [self::VERIFYING, self::APPROVED, self::REJECTED, self::CANCELLED],
            self::EXPIRED => [self::COLLECTING_DATA, self::VERIFYING],
            self::CANCELLED => [],
        };
    }
}
