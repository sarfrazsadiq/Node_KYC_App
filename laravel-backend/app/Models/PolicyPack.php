<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class PolicyPack extends Model
{
    use HasUuids;

    protected $fillable = [
        'code',
        'name',
        'jurisdiction',
        'entity_type',
        'version',
        'is_example_prototype',
        'effective_date',
        'ubo_threshold_percent',
        'allow_automated_approval',
        'retention_days',
        'required_checks_json',
        'required_documents_json',
        'rules_json',
        'status',
    ];

    protected $casts = [
        'is_example_prototype' => 'boolean',
        'allow_automated_approval' => 'boolean',
        'ubo_threshold_percent' => 'float',
        'required_checks_json' => 'array',
        'required_documents_json' => 'array',
        'rules_json' => 'array',
    ];
}
