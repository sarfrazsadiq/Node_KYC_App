<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class WebhookDelivery extends Model
{
    use HasUuids;

    protected $fillable = ['endpoint_id', 'tenant_id', 'event_id', 'event_type', 'case_id', 'status', 'http_status', 'signature_header', 'payload_json', 'attempts'];
    protected $casts = ['payload_json' => 'array'];
}
