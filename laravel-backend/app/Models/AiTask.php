<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class AiTask extends Model
{
    use HasUuids;

    protected $fillable = ['tenant_id', 'case_id', 'task_type', 'model_provider', 'model_name', 'prompt_version', 'schema_version', 'status', 'token_usage', 'estimated_cost_usd', 'output_json', 'error_message', 'completed_at'];
    protected $casts = ['output_json' => 'array', 'completed_at' => 'datetime'];
}
