<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class BusinessEntity extends Model
{
    use HasUuids;

    protected $fillable = [
        'case_id',
        'tenant_id',
        'legal_name',
        'registration_number',
        'incorporation_country',
        'legal_form',
        'registered_address',
        'operating_countries_json',
        'business_activity',
        'industry_risk_code',
        'registry_identifier',
        'expected_saas_use',
        'registry_verified_status',
        'registry_snapshot_json',
    ];

    protected $casts = [
        'operating_countries_json' => 'array',
        'registry_snapshot_json' => 'array',
    ];

    public function verificationCase(): BelongsTo
    {
        return $this->belongsTo(VerificationCase::class, 'case_id');
    }
}
