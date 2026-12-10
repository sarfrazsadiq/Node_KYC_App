<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class OwnershipEdge extends Model
{
    use HasUuids;

    protected $fillable = [
        'case_id',
        'tenant_id',
        'source_node_id',
        'target_node_id',
        'ownership_percent',
        'voting_rights_percent',
        'control_type',
        'evidence_ref',
        'valid_from',
    ];

    protected $casts = [
        'ownership_percent' => 'float',
        'voting_rights_percent' => 'float',
    ];
}
