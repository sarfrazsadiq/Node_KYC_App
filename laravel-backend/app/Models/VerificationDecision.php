<?php

namespace App\Models;

use App\Domain\Enums\DecisionOutcome;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class VerificationDecision extends Model
{
    use HasUuids;

    protected $fillable = [
        'case_id',
        'tenant_id',
        'outcome',
        'reason_codes_json',
        'evidence_references_json',
        'policy_pack_code',
        'policy_version',
        'rule_identifiers_json',
        'risk_assessment_id',
        'decided_by',
        'is_automated',
        'notes',
        'decided_at',
    ];

    protected $casts = [
        'outcome' => DecisionOutcome::class,
        'reason_codes_json' => 'array',
        'evidence_references_json' => 'array',
        'rule_identifiers_json' => 'array',
        'is_automated' => 'boolean',
        'decided_at' => 'datetime',
    ];
}
