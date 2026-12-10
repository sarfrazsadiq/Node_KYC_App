<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class AgentRun extends Model
{
    use HasUuids;

    protected $fillable = ['tenant_id', 'case_id', 'goal', 'status', 'model_name', 'tool_calls_count', 'max_tool_calls', 'total_tokens', 'summary_report', 'recommended_next_action', 'citations_json', 'prompt_injection_detected'];
    protected $casts = ['citations_json' => 'array', 'prompt_injection_detected' => 'boolean'];

    public function toolCalls(): HasMany
    {
        return $this->hasMany(AgentToolCall::class, 'agent_run_id');
    }
}
