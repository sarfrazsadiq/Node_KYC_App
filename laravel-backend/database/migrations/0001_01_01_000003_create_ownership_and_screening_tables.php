<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('ownership_nodes', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('case_id')->constrained('verification_cases')->cascadeOnDelete();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->string('node_type', 32); // TARGET_COMPANY, INTERMEDIATE_ENTITY, INDIVIDUAL
            $table->string('name');
            $table->string('jurisdiction', 16);
            $table->string('registration_or_id', 64)->nullable();
            $table->boolean('is_director')->default(false);
            $table->boolean('is_authorized_rep')->default(false);
            $table->timestamps();
        });

        Schema::create('ownership_edges', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('case_id')->constrained('verification_cases')->cascadeOnDelete();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->foreignUuid('source_node_id')->constrained('ownership_nodes')->cascadeOnDelete();
            $table->foreignUuid('target_node_id')->constrained('ownership_nodes')->cascadeOnDelete();
            $table->decimal('ownership_percent', 5, 2);
            $table->decimal('voting_rights_percent', 5, 2)->default(0);
            $table->string('control_type', 32); // EQUITY, VOTING_CONTROL, BOARD_APPOINTMENT, SENIOR_MANAGING_OFFICIAL
            $table->string('evidence_ref')->nullable();
            $table->date('valid_from');
            $table->timestamps();
        });

        Schema::create('screening_matches', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('case_id')->constrained('verification_cases')->cascadeOnDelete();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->string('subject_name');
            $table->string('subject_type', 24);
            $table->string('list_category', 32); // SANCTIONS, PEP, ADVERSE_MEDIA, WATCHLIST
            $table->string('source_name');
            $table->string('matched_name');
            $table->decimal('match_score', 4, 3);
            $table->string('outcome', 32);
            $table->json('matching_attributes_json');
            $table->json('conflicting_attributes_json');
            $table->text('evidence_summary');
            $table->string('provider_id', 64);
            $table->boolean('is_simulated_provider')->default(true);
            $table->string('resolved_by')->nullable();
            $table->text('resolution_reason')->nullable();
            $table->timestamp('resolved_at')->nullable();
            $table->timestamps();
            $table->index(['case_id', 'outcome']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('screening_matches');
        Schema::dropIfExists('ownership_edges');
        Schema::dropIfExists('ownership_nodes');
    }
};
