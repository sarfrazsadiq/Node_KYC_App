<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class OwnershipNode extends Model
{
    use HasUuids;

    protected $fillable = [
        'case_id',
        'tenant_id',
        'node_type',
        'name',
        'jurisdiction',
        'registration_or_id',
        'is_director',
        'is_authorized_rep',
    ];

    protected $casts = [
        'is_director' => 'boolean',
        'is_authorized_rep' => 'boolean',
    ];
}
