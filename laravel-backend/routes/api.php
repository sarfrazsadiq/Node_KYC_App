<?php

use App\Http\Controllers\Api\V1\CaseController;
use App\Http\Controllers\Api\V1\DocumentController;
use App\Http\Controllers\Api\V1\PolicyController;
use App\Http\Controllers\Api\V1\RagController;
use App\Http\Controllers\Api\V1\ScreeningController;
use App\Http\Controllers\Api\V1\WebhookController;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function () {
    Route::get('/health', function () {
        return response()->json([
            'status' => 'ok',
            'runtime' => 'laravel-12',
            'aiConfigured' => (bool) config('kyc.ai.gemini_api_key'),
            'usingMockProviders' => (bool) config('kyc.use_mock_providers', true),
            'timestamp' => now()->toIso8601String(),
        ]);
    });

    Route::middleware(['tenant.auth', 'throttle:api'])->group(function () {
        // Verification Cases
        Route::get('/cases', [CaseController::class, 'index']);
        Route::post('/cases', [CaseController::class, 'store'])->middleware('idempotent');
        Route::get('/cases/{id}', [CaseController::class, 'show']);
        Route::post('/cases/{id}/submit', [CaseController::class, 'submit'])->middleware('idempotent');
        Route::post('/cases/{id}/review', [CaseController::class, 'review'])->middleware('idempotent');
        Route::post('/cases/{id}/agent/investigate', [CaseController::class, 'investigate']);

        // Private Documents & AI Extraction
        Route::post('/cases/{caseId}/documents/upload-session', [DocumentController::class, 'uploadSession']);
        Route::post('/cases/{caseId}/documents', [DocumentController::class, 'store'])->middleware('idempotent');
        Route::get('/documents/{docId}/content', [DocumentController::class, 'content']);
        Route::post('/documents/{docId}/extract', [DocumentController::class, 'extract']);

        // Watchlist / Sanctions Resolution
        Route::post('/screening-matches/{matchId}/resolve', [ScreeningController::class, 'resolve'])->middleware('idempotent');

        // Policies
        Route::get('/policies', [PolicyController::class, 'index']);
        Route::post('/policies', [PolicyController::class, 'store']);

        // Compliance RAG Knowledge Base
        Route::get('/rag/documents', [RagController::class, 'index']);
        Route::post('/rag/query', [RagController::class, 'query']);
        Route::post('/rag/documents', [RagController::class, 'storeDocument']);

        // Tenant Admin: Webhooks, API Keys & Audit Events
        Route::get('/webhooks', [WebhookController::class, 'listEndpoints']);
        Route::post('/webhooks', [WebhookController::class, 'createEndpoint']);
        Route::post('/webhooks/test', [WebhookController::class, 'testWebhook']);
        Route::get('/api-keys', [WebhookController::class, 'listApiKeys']);
        Route::post('/api-keys', [WebhookController::class, 'createApiKey']);
        Route::get('/audit-events', [WebhookController::class, 'listAuditEvents']);
    });
});
