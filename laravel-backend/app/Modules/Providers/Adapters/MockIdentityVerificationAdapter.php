<?php

namespace App\Modules\Providers\Adapters;

use App\Domain\Enums\CheckState;
use App\Models\VerificationSubject;
use App\Modules\Providers\Contracts\IdentityVerificationProviderInterface;

final class MockIdentityVerificationAdapter implements IdentityVerificationProviderInterface
{
    public function providerId(): string
    {
        return 'prov_identity_mock';
    }

    public function providerName(): string
    {
        return 'E-ID & Document Authenticity Engine [SIMULATED MOCK ADAPTER]';
    }

    public function verifyIndividual(VerificationSubject $subject): array
    {
        $expired = $subject->id_expiry_date && strtotime($subject->id_expiry_date) < time();

        return [
            'state' => $expired ? CheckState::FAILED : CheckState::PASSED,
            'summary' => $expired
                ? "[SIMULATED] Identity document expired on {$subject->id_expiry_date}."
                : "[SIMULATED] Identity and liveness checks passed for {$subject->full_name}.",
            'evidence' => [
                'simulatedNotice' => 'Simulated identity verification adapter.',
                'expiryValid' => ! $expired,
                'checkedAt' => now()->toIso8601String(),
            ],
        ];
    }
}
