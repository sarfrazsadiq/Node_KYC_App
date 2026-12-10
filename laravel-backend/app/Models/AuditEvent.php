<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class AuditEvent extends Model
{
    use HasUuids;

    protected $fillable = ['tenant_id', 'case_id', 'actor_id', 'actor_role', 'event_category', 'action', 'target_type', 'target_id', 'correlation_id', 'metadata_json'];
    protected $casts = ['metadata_json' => 'array'];
}
