<?php

namespace App\Modules\Providers\Contracts;

use App\Domain\Enums\CheckState;
use App\Models\BusinessEntity;

interface BusinessRegistryProviderInterface
{
    public function providerId(): string;
    public function providerName(): string;

    /** @return array{state: CheckState, summary: string, evidence: array<string, mixed>, status: string} */
    public function lookupCompany(BusinessEntity $entity): array;
}
