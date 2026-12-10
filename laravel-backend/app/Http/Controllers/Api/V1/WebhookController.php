<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Api\V1\Concerns\AuthorizesTenantAccess;
use App\Models\ApiKey;
use App\Models\AuditEvent;
use App\Models\WebhookDelivery;
use App\Models\WebhookEndpoint;
use App\Modules\Audit\Services\AuditLogger;
use App\Modules\Webhooks\Services\WebhookDispatcher;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Str;

final class WebhookController
{
    use AuthorizesTenantAccess;

    public function listEndpoints(Request $request): JsonResponse
    {
        $tenantId = $this->resolveEffectiveTenantId($request, $request->query('tenantId'));
        $endpoints = WebhookEndpoint::query()
            ->when($tenantId !== '', fn ($q) => $q->where('tenant_id', $tenantId))
            ->orderByDesc('created_at')
            ->get();

        $deliveries = WebhookDelivery::query()
            ->when($tenantId !== '', fn ($q) => $q->where('tenant_id', $tenantId))
            ->orderByDesc('created_at')
            ->limit(50)
            ->get();

        return response()->json(['data' => ['endpoints' => $endpoints, 'deliveries' => $deliveries]]);
    }

    public function createEndpoint(Request $request, AuditLogger $audit): JsonResponse
    {
        $validated = $request->validate([
            'tenantId' => ['nullable', 'uuid'],
            'url' => ['required', 'url', 'max:500'],
            'events' => ['required', 'array', 'min:1'],
        ]);

        $tenantId = $this->resolveEffectiveTenantId($request, $validated['tenantId'] ?? null);
        if (! $tenantId) {
            return response()->json(['error' => ['code' => 'TENANT_REQUIRED', 'message' => 'tenantId is required.']], 422);
        }

        if ($denied = $this->ensureTenantAccess($request, $tenantId, 'webhook_endpoint', $tenantId, $audit)) {
            return $denied;
        }

        $plainSecret = 'whsec_'.Str::random(32);
        $endpoint = WebhookEndpoint::create([
            'tenant_id' => $tenantId,
            'url' => $validated['url'],
            'events_json' => $validated['events'],
            'secret_prefix' => substr($plainSecret, 0, 14),
            'signing_secret_encrypted' => Crypt::encryptString($plainSecret),
            'active' => true,
        ]);

        $audit->log(
            $tenantId,
            $this->actorId($request),
            $this->actorRole($request),
            'AUDIT',
            'WEBHOOK_ENDPOINT_CREATED',
            'webhook_endpoint',
            $endpoint->id,
            $this->correlationId($request),
            null,
            ['url' => $endpoint->url]
        );

        return response()->json([
            'data' => [
                'endpoint' => $endpoint,
                'signingSecretOnce' => $plainSecret,
            ],
        ], 201);
    }

    public function testWebhook(Request $request, WebhookDispatcher $dispatcher, AuditLogger $audit): JsonResponse
    {
        $tenantId = $this->resolveEffectiveTenantId($request, $request->input('tenantId'));
        if (! $tenantId) {
            return response()->json(['error' => ['code' => 'TENANT_REQUIRED', 'message' => 'tenantId is required.']], 422);
        }

        if ($denied = $this->ensureTenantAccess($request, $tenantId, 'webhook_endpoint', $tenantId, $audit)) {
            return $denied;
        }

        $dispatched = $dispatcher->dispatch($tenantId, 'webhook.test', (string) Str::uuid(), [
            'message' => 'Signed HMAC-SHA256 test webhook payload (no raw PII).',
        ]);

        return response()->json(['data' => ['dispatchedCount' => $dispatched]]);
    }

    public function listApiKeys(Request $request): JsonResponse
    {
        $tenantId = $this->resolveEffectiveTenantId($request, $request->query('tenantId'));
        $keys = ApiKey::query()
            ->when($tenantId !== '', fn ($q) => $q->where('tenant_id', $tenantId))
            ->orderByDesc('created_at')
            ->get();

        return response()->json(['data' => $keys]);
    }

    public function createApiKey(Request $request, AuditLogger $audit): JsonResponse
    {
        $validated = $request->validate([
            'tenantId' => ['nullable', 'uuid'],
            'name' => ['required', 'string', 'max:120'],
            'scopes' => ['nullable', 'array'],
        ]);

        $tenantId = $this->resolveEffectiveTenantId($request, $validated['tenantId'] ?? null);
        if (! $tenantId) {
            return response()->json(['error' => ['code' => 'TENANT_REQUIRED', 'message' => 'tenantId is required.']], 422);
        }

        if ($denied = $this->ensureTenantAccess($request, $tenantId, 'api_key', $tenantId, $audit)) {
            return $denied;
        }

        $rawKey = 'ak_live_'.Str::random(36);
        $key = ApiKey::create([
            'tenant_id' => $tenantId,
            'name' => $validated['name'],
            'key_prefix' => substr($rawKey, 0, 14),
            'key_hash' => hash('sha256', $rawKey),
            'scopes_json' => $validated['scopes'] ?? ['cases:read', 'cases:write', 'documents:write'],
            'revoked' => false,
        ]);

        $audit->log(
            $tenantId,
            $this->actorId($request),
            $this->actorRole($request),
            'SECURITY',
            'API_KEY_ISSUED',
            'api_key',
            $key->id,
            $this->correlationId($request),
            null,
            ['keyPrefix' => $key->key_prefix]
        );

        return response()->json(['data' => ['apiKey' => $key, 'secretTokenOnce' => $rawKey]], 201);
    }

    public function listAuditEvents(Request $request): JsonResponse
    {
        $authTenantId = $this->authTenantId($request);
        $events = AuditEvent::query()
            ->when($authTenantId !== null, fn ($q) => $q->where('tenant_id', $authTenantId))
            ->when($authTenantId === null && $request->query('tenantId'), fn ($q) => $q->where('tenant_id', (string) $request->query('tenantId')))
            ->orderByDesc('created_at')
            ->limit(100)
            ->get();

        return response()->json(['data' => $events]);
    }
}
