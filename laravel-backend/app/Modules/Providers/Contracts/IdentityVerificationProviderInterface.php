<?php

namespace App\Modules\Providers\Contracts;

use App\Domain\Enums\CheckState;
use App\Models\VerificationSubject;

interface IdentityVerificationProviderInterface
{
    public function providerId(): string;
    public function providerName(): string;

    /** @return array{state: CheckState, summary: string, evidence: array<string, mixed>} */
    public function verifyIndividual(VerificationSubject $subject): array;
}
