<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class ApiKey extends Model
{
    use HasUuids;

    protected $fillable = ['tenant_id', 'name', 'key_prefix', 'key_hash', 'scopes_json', 'revoked', 'last_used_at'];
    protected $hidden = ['key_hash'];
    protected $casts = ['scopes_json' => 'array', 'revoked' => 'boolean', 'last_used_at' => 'datetime'];
}
