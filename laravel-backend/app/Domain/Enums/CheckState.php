<?php

namespace App\Domain\Enums;

enum CheckState: string
{
    case PENDING = 'PENDING';
    case RUNNING = 'RUNNING';
    case PASSED = 'PASSED';
    case FAILED = 'FAILED';
    case REVIEW_REQUIRED = 'REVIEW_REQUIRED';
    case UNAVAILABLE = 'UNAVAILABLE';
    case RETRY_PENDING = 'RETRY_PENDING';
    case CANCELLED = 'CANCELLED';

    /** @return list<self> */
    public function allowedTransitions(): array
    {
        return match ($this) {
            self::PENDING => [self::RUNNING, self::CANCELLED],
            self::RUNNING => [self::PASSED, self::FAILED, self::REVIEW_REQUIRED, self::UNAVAILABLE, self::RETRY_PENDING],
            self::RETRY_PENDING => [self::RUNNING, self::UNAVAILABLE, self::FAILED, self::CANCELLED],
            self::UNAVAILABLE => [self::RETRY_PENDING, self::RUNNING, self::CANCELLED],
            self::REVIEW_REQUIRED => [self::PASSED, self::FAILED, self::RUNNING],
            self::PASSED, self::FAILED => [self::RUNNING],
            self::CANCELLED => [],
        };
    }
}
