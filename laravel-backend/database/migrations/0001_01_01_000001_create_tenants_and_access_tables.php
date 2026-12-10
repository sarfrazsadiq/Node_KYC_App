<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('tenants', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('name');
            $table->string('slug')->unique();
            $table->string('plan', 32)->default('ENTERPRISE');
            $table->string('status', 32)->default('ACTIVE');
            $table->string('primary_jurisdiction', 10);
            $table->string('data_residency_region', 48);
            $table->json('settings_json')->nullable();
            $table->timestamps();
        });

        Schema::create('users', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('tenant_id')->nullable()->constrained('tenants')->nullOnDelete();
            $table->string('email')->unique();
            $table->string('full_name');
            $table->string('role', 40); // PLATFORM_OPERATOR, TENANT_ADMIN, COMPLIANCE_OPERATOR
            $table->string('password');
            $table->boolean('active')->default(true);
            $table->timestamps();
            $table->index(['tenant_id', 'role']);
        });

        Schema::create('roles', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('name')->unique();
            $table->string('description')->nullable();
            $table->timestamps();
        });

        Schema::create('permissions', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('code')->unique();
            $table->string('description')->nullable();
            $table->timestamps();
        });

        Schema::create('role_permissions', function (Blueprint $table) {
            $table->foreignUuid('role_id')->constrained('roles')->cascadeOnDelete();
            $table->foreignUuid('permission_id')->constrained('permissions')->cascadeOnDelete();
            $table->primary(['role_id', 'permission_id']);
        });

        Schema::create('api_keys', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->string('name');
            $table->string('key_prefix', 24);
            $table->string('key_hash', 64)->unique();
            $table->json('scopes_json');
            $table->boolean('revoked')->default(false);
            $table->timestamp('last_used_at')->nullable();
            $table->timestamps();
        });

        Schema::create('webhook_endpoints', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->string('url');
            $table->json('events_json');
            $table->string('secret_prefix', 16);
            $table->text('signing_secret_encrypted');
            $table->boolean('active')->default(true);
            $table->timestamps();
        });

        Schema::create('webhook_deliveries', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('endpoint_id')->constrained('webhook_endpoints')->cascadeOnDelete();
            $table->foreignUuid('tenant_id')->constrained('tenants')->cascadeOnDelete();
            $table->string('event_id', 64);
            $table->string('event_type', 64);
            $table->uuid('case_id');
            $table->string('status', 32);
            $table->unsignedSmallInteger('http_status')->default(0);
            $table->string('signature_header');
            $table->json('payload_json');
            $table->unsignedTinyInteger('attempts')->default(1);
            $table->timestamps();
            $table->index(['tenant_id', 'event_id']);
        });

        Schema::create('idempotency_keys', function (Blueprint $table) {
            $table->string('idempotency_key', 128);
            $table->uuid('tenant_id');
            $table->string('method', 10);
            $table->string('path', 255);
            $table->unsignedSmallInteger('status_code');
            $table->json('response_json');
            $table->timestamp('created_at');
            $table->primary(['idempotency_key', 'tenant_id', 'method', 'path']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('idempotency_keys');
        Schema::dropIfExists('webhook_deliveries');
        Schema::dropIfExists('webhook_endpoints');
        Schema::dropIfExists('api_keys');
        Schema::dropIfExists('role_permissions');
        Schema::dropIfExists('permissions');
        Schema::dropIfExists('roles');
        Schema::dropIfExists('users');
        Schema::dropIfExists('tenants');
    }
};
