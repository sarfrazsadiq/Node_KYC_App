<?php

namespace App\Models;

use App\Domain\Enums\RiskLevel;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class RiskAssessment extends Model
{
    use HasUuids;

    protected $fillable = [
        'case_id',
        'tenant_id',
        'score',
        'level',
        'factors_json',
        'calculated_at',
    ];

    protected $casts = [
        'level' => RiskLevel::class,
        'factors_json' => 'array',
        'calculated_at' => 'datetime',
    ];
}
