<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class User extends Model
{
    use HasUuids;

    protected $fillable = ['id', 'tenant_id', 'email', 'full_name', 'role', 'password', 'active'];
    protected $hidden = ['password'];
    protected $casts = ['active' => 'boolean'];

    public function isPlatformOperator(): bool
    {
        return $this->role === 'PLATFORM_OPERATOR';
    }
}
