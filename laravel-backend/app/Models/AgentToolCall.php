<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class AgentToolCall extends Model
{
    use HasUuids;

    protected $fillable = ['agent_run_id', 'tool_name', 'input_json', 'output_summary', 'allowed', 'duration_ms'];
    protected $casts = ['input_json' => 'array', 'allowed' => 'boolean'];
}
