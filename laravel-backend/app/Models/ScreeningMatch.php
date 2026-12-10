<?php

namespace App\Models;

use App\Domain\Enums\ScreeningOutcome;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class ScreeningMatch extends Model
{
    use HasUuids;

    protected $fillable = [
        'case_id',
        'tenant_id',
        'subject_name',
        'subject_type',
        'list_category',
        'source_name',
        'matched_name',
        'match_score',
        'outcome',
        'matching_attributes_json',
        'conflicting_attributes_json',
        'evidence_summary',
        'provider_id',
        'is_simulated_provider',
        'resolved_by',
        'resolution_reason',
        'resolved_at',
    ];

    protected $casts = [
        'outcome' => ScreeningOutcome::class,
        'match_score' => 'float',
        'matching_attributes_json' => 'array',
        'conflicting_attributes_json' => 'array',
        'is_simulated_provider' => 'boolean',
        'resolved_at' => 'datetime',
    ];
}
