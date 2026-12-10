<?php

namespace App\Modules\Providers\Adapters;

use App\Domain\Enums\CheckState;
use App\Models\BusinessEntity;
use App\Modules\Providers\Contracts\BusinessRegistryProviderInterface;
use Illuminate\Support\Str;

final class MockBusinessRegistryAdapter implements BusinessRegistryProviderInterface
{
    public function providerId(): string
    {
        return 'prov_registry_mock';
    }

    public function providerName(): string
    {
        return 'Global Corporate Registry Gateway [SIMULATED MOCK ADAPTER]';
    }

    public function lookupCompany(BusinessEntity $entity): array
    {
        $regUpper = strtoupper($entity->registration_number);
        $isDissolved = str_contains($regUpper, 'DISSOLVED') || str_contains($regUpper, '9999');
        $status = $isDissolved ? 'DISSOLVED' : 'ACTIVE';

        return [
            'state' => $isDissolved ? CheckState::FAILED : CheckState::PASSED,
            'status' => $status,
            'summary' => $isDissolved
                ? "[SIMULATED] Corporate register reports {$entity->legal_name} is DISSOLVED."
                : "[SIMULATED] Active legal entity confirmed in {$entity->incorporation_country} commercial register.",
            'evidence' => [
                'simulatedNotice' => 'Simulated adapter output for prototype testing; not live registry data.',
                'legalName' => $entity->legal_name,
                'registrationNumber' => $entity->registration_number,
                'status' => $status,
                'recordId' => 'reg_'.Str::random(8),
                'retrievedAt' => now()->toIso8601String(),
            ],
        ];
    }
}
