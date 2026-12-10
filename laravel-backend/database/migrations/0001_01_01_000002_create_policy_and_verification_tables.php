<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('policy_packs', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('code', 64);
            $table->string('name');
            $table->string('jurisdiction', 16);
            $table->string('entity_type', 24); // BUSINESS, INDIVIDUAL, ALL
            $table->string('version', 24);
            $table->boolean('is_example_prototype')->default(true);
            $table->date('effective_date');
            $table->decimal('ubo_threshold_percent', 5, 2)->default(25.00);
            $table->boolean('allow_automated_approval')->default(false);
            $table->unsignedInteger('retention_days')->default(1825);
            $table->json('required_checks_json');
            $table->json('required_documents_json');
            $table->json('rules_json');
            $table->string('status', 24)->default('ACTIVE');
            $table->timestamps();
            $table->unique(['code', 'version']);
            $table->index(['jurisdiction', 'entity_type', 'status']);
        });

        Schema::create('verification_cases', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->string('external_ref', 128);
            $table->string('case_type', 16); // KYB, KYC
            $table->string('state', 32);
            $table->string('jurisdiction', 16);
            $table->string('subject_title');
            $table->foreignUuid('policy_pack_id')->constrained('policy_packs');
            $table->string('policy_pack_code', 64);
            $table->string('policy_version', 24);
            $table->json('policy_snapshot_json');
            $table->foreignUuid('assigned_operator_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->index(['tenant_id', 'state']);
            $table->index(['tenant_id', 'external_ref']);
        });

        Schema::create('business_entities', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('case_id')->unique()->constrained('verification_cases')->cascadeOnDelete();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->string('legal_name');
            $table->string('registration_number', 64);
            $table->string('incorporation_country', 16);
            $table->string('legal_form', 64);
            $table->string('registered_address');
            $table->json('operating_countries_json');
            $table->string('business_activity');
            $table->string('industry_risk_code', 48);
            $table->string('registry_identifier', 64)->nullable();
            $table->string('expected_saas_use')->nullable();
            $table->string('registry_verified_status', 24)->default('PENDING');
            $table->json('registry_snapshot_json')->nullable();
            $table->timestamps();
        });

        Schema::create('verification_subjects', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('case_id')->constrained('verification_cases')->cascadeOnDelete();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->string('subject_type', 24);
            $table->string('full_name');
            $table->date('date_of_birth')->nullable();
            $table->string('nationality', 16)->nullable();
            $table->string('residential_address')->nullable();
            $table->string('id_document_type', 32)->nullable();
            $table->string('id_document_number_masked', 64)->nullable();
            $table->date('id_expiry_date')->nullable();
            $table->string('email')->nullable();
            $table->boolean('is_authorized_representative')->default(false);
            $table->boolean('authority_verified')->default(false);
            $table->timestamps();
        });

        Schema::create('verification_checks', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('case_id')->constrained('verification_cases')->cascadeOnDelete();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->string('check_type', 48);
            $table->string('provider_id', 64);
            $table->string('provider_name');
            $table->boolean('is_simulated_provider')->default(true);
            $table->string('state', 32);
            $table->boolean('mandatory')->default(true);
            $table->unsignedInteger('attempt_count')->default(0);
            $table->text('summary');
            $table->json('evidence_json')->nullable();
            $table->string('error_code', 64)->nullable();
            $table->timestamp('started_at')->nullable();
            $table->timestamp('completed_at')->nullable();
            $table->timestamps();
            $table->index(['case_id', 'state']);
        });

        Schema::create('verification_documents', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('case_id')->constrained('verification_cases')->cascadeOnDelete();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->foreignUuid('subject_id')->nullable()->constrained('verification_subjects')->nullOnDelete();
            $table->string('document_type', 64);
            $table->string('original_filename');
            $table->string('storage_disk', 32);
            $table->string('storage_key');
            $table->string('mime_type', 96);
            $table->unsignedBigInteger('size_bytes');
            $table->string('sha256_hash', 64);
            $table->string('malware_scan_status', 24)->default('CLEAN');
            $table->string('classification', 64);
            $table->json('extracted_fields_json')->nullable();
            $table->json('discrepancies_json')->nullable();
            $table->uuid('ai_task_id')->nullable();
            $table->string('ai_model', 64)->nullable();
            $table->string('ai_prompt_version', 32)->nullable();
            $table->timestamps();
        });

        Schema::create('risk_assessments', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('case_id')->constrained('verification_cases')->cascadeOnDelete();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->unsignedTinyInteger('score');
            $table->string('level', 16); // LOW, MEDIUM, HIGH
            $table->json('factors_json');
            $table->timestamp('calculated_at');
            $table->timestamps();
        });

        Schema::create('verification_decisions', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('case_id')->constrained('verification_cases')->cascadeOnDelete();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->string('outcome', 32);
            $table->json('reason_codes_json');
            $table->json('evidence_references_json');
            $table->string('policy_pack_code', 64);
            $table->string('policy_version', 24);
            $table->json('rule_identifiers_json');
            $table->uuid('risk_assessment_id');
            $table->string('decided_by');
            $table->boolean('is_automated')->default(false);
            $table->text('notes')->nullable();
            $table->timestamp('decided_at');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('verification_decisions');
        Schema::dropIfExists('risk_assessments');
        Schema::dropIfExists('verification_documents');
        Schema::dropIfExists('verification_checks');
        Schema::dropIfExists('verification_subjects');
        Schema::dropIfExists('business_entities');
        Schema::dropIfExists('verification_cases');
        Schema::dropIfExists('policy_packs');
    }
};
