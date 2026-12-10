<?php

namespace App\Models;

use App\Domain\Enums\CaseState;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class VerificationCase extends Model
{
    use HasUuids;

    protected $fillable = [
        'id',
        'tenant_id',
        'external_ref',
        'case_type',
        'state',
        'jurisdiction',
        'subject_title',
        'policy_pack_id',
        'policy_pack_code',
        'policy_version',
        'policy_snapshot_json',
        'assigned_operator_id',
    ];

    protected $casts = [
        'state' => CaseState::class,
        'policy_snapshot_json' => 'array',
    ];

    public function scopeForTenant(Builder $query, ?string $tenantId): Builder
    {
        return $tenantId !== null ? $query->where('tenant_id', $tenantId) : $query;
    }

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class);
    }

    public function businessEntity(): HasOne
    {
        return $this->hasOne(BusinessEntity::class, 'case_id');
    }

    public function subjects(): HasMany
    {
        return $this->hasMany(VerificationSubject::class, 'case_id');
    }

    public function checks(): HasMany
    {
        return $this->hasMany(VerificationCheck::class, 'case_id');
    }

    public function documents(): HasMany
    {
        return $this->hasMany(VerificationDocument::class, 'case_id');
    }

    public function ownershipNodes(): HasMany
    {
        return $this->hasMany(OwnershipNode::class, 'case_id');
    }

    public function ownershipEdges(): HasMany
    {
        return $this->hasMany(OwnershipEdge::class, 'case_id');
    }

    public function screeningMatches(): HasMany
    {
        return $this->hasMany(ScreeningMatch::class, 'case_id');
    }

    public function riskAssessments(): HasMany
    {
        return $this->hasMany(RiskAssessment::class, 'case_id');
    }

    public function decisions(): HasMany
    {
        return $this->hasMany(VerificationDecision::class, 'case_id');
    }
}
