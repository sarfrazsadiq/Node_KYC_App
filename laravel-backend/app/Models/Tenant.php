<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Tenant extends Model
{
    use HasUuids;

    protected $fillable = [
        'id',
        'name',
        'slug',
        'plan',
        'status',
        'primary_jurisdiction',
        'data_residency_region',
        'settings_json',
    ];

    protected $casts = [
        'settings_json' => 'array',
    ];

    public function verificationCases(): HasMany
    {
        return $this->hasMany(VerificationCase::class);
    }

    public function apiKeys(): HasMany
    {
        return $this->hasMany(ApiKey::class);
    }

    public function webhookEndpoints(): HasMany
    {
        return $this->hasMany(WebhookEndpoint::class);
    }
}
