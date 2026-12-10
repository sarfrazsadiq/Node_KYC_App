<?php

namespace App\Models;

use App\Domain\Enums\CheckState;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class VerificationCheck extends Model
{
    use HasUuids;

    protected $fillable = [
        'case_id',
        'tenant_id',
        'check_type',
        'provider_id',
        'provider_name',
        'is_simulated_provider',
        'state',
        'mandatory',
        'attempt_count',
        'summary',
        'evidence_json',
        'error_code',
        'started_at',
        'completed_at',
    ];

    protected $casts = [
        'state' => CheckState::class,
        'is_simulated_provider' => 'boolean',
        'mandatory' => 'boolean',
        'evidence_json' => 'array',
        'started_at' => 'datetime',
        'completed_at' => 'datetime',
    ];
}
