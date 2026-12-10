<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class WebhookEndpoint extends Model
{
    use HasUuids;

    protected $fillable = ['tenant_id', 'url', 'events_json', 'secret_prefix', 'signing_secret_encrypted', 'active'];
    protected $hidden = ['signing_secret_encrypted'];
    protected $casts = ['events_json' => 'array', 'active' => 'boolean'];
}
