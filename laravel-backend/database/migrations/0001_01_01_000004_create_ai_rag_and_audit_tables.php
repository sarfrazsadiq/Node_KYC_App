<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('ai_tasks', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->foreignUuid('case_id')->nullable()->constrained('verification_cases')->cascadeOnDelete();
            $table->string('task_type', 48);
            $table->string('model_provider', 32);
            $table->string('model_name', 64);
            $table->string('prompt_version', 32);
            $table->string('schema_version', 24);
            $table->string('status', 32);
            $table->unsignedInteger('token_usage')->default(0);
            $table->decimal('estimated_cost_usd', 10, 6)->default(0);
            $table->json('output_json')->nullable();
            $table->text('error_message')->nullable();
            $table->timestamp('completed_at')->nullable();
            $table->timestamps();
        });

        Schema::create('knowledge_documents', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('title');
            $table->string('jurisdiction', 16);
            $table->string('source_type', 48);
            $table->string('version', 24);
            $table->date('effective_date');
            $table->string('approval_status', 24)->default('APPROVED');
            $table->string('source_ref', 64);
            $table->longText('content');
            $table->timestamps();
            $table->index(['approval_status', 'jurisdiction', 'effective_date'], 'kd_scope_idx');
        });

        Schema::create('knowledge_chunks', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('document_id')->constrained('knowledge_documents')->cascadeOnDelete();
            $table->unsignedInteger('chunk_index');
            $table->text('content');
            $table->json('embedding_json')->nullable();
            $table->timestamps();
        });

        Schema::create('agent_runs', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->foreignUuid('case_id')->constrained('verification_cases')->cascadeOnDelete();
            $table->text('goal');
            $table->string('status', 24);
            $table->string('model_name', 64);
            $table->unsignedTinyInteger('tool_calls_count')->default(0);
            $table->unsignedTinyInteger('max_tool_calls')->default(5);
            $table->unsignedInteger('total_tokens')->default(0);
            $table->text('summary_report');
            $table->string('recommended_next_action', 64);
            $table->json('citations_json');
            $table->boolean('prompt_injection_detected')->default(false);
            $table->timestamps();
        });

        Schema::create('agent_tool_calls', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('agent_run_id')->constrained('agent_runs')->cascadeOnDelete();
            $table->string('tool_name', 64);
            $table->json('input_json');
            $table->text('output_summary');
            $table->boolean('allowed')->default(true);
            $table->unsignedInteger('duration_ms')->default(0);
            $table->timestamps();
        });

        Schema::create('audit_events', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('tenant_id', 64);
            $table->uuid('case_id')->nullable();
            $table->string('actor_id', 64);
            $table->string('actor_role', 40);
            $table->string('event_category', 24); // AUDIT, DECISION, DATA_ACCESS, SECURITY
            $table->string('action', 64);
            $table->string('target_type', 48);
            $table->string('target_id', 64);
            $table->string('correlation_id', 64);
            $table->json('metadata_json')->nullable();
            $table->timestamps();
            $table->index(['tenant_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('audit_events');
        Schema::dropIfExists('agent_tool_calls');
        Schema::dropIfExists('agent_runs');
        Schema::dropIfExists('knowledge_chunks');
        Schema::dropIfExists('knowledge_documents');
        Schema::dropIfExists('ai_tasks');
    }
};
