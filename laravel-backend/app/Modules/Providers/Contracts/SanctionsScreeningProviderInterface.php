<?php

namespace App\Modules\Providers\Contracts;

use App\Domain\Enums\CheckState;
use App\Models\BusinessEntity;
use Illuminate\Support\Collection;

interface SanctionsScreeningProviderInterface
{
    public function providerId(): string;
    public function providerName(): string;

    /** @return array{state: CheckState, summary: string, hits: list<array<string, mixed>>} */
    public function screen(?BusinessEntity $entity, Collection $subjects): array;
}
