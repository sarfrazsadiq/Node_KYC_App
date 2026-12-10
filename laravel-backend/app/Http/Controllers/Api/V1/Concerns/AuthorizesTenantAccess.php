<?php

namespace App\Http\Controllers\Api\V1\Concerns;

use App\Modules\Audit\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

trait AuthorizesTenantAccess
{
    protected function correlationId(Request $request): string
    {
        return (string) ($request->attributes->get('correlation_id') ?? $request->header('X-Correlation-Id', ''));
    }

    protected function actorId(Request $request): string
    {
        return (string) $request->attributes->get('auth_actor_id');
    }

    protected function actorRole(Request $request): string
    {
        return (string) $request->attributes->get('auth_role');
    }

    protected function authTenantId(Request $request): ?string
    {
        $tid = $request->attributes->get('auth_tenant_id');
        return $tid !== null ? (string) $tid : null;
    }

    protected function resolveEffectiveTenantId(Request $request, ?string $requestedTenantId = null): string
    {
        $authTenantId = $this->authTenantId($request);
        if ($authTenantId !== null) {
            return $authTenantId;
        }

        return (string) ($requestedTenantId ?: $request->header('X-Tenant-Id', ''));
    }

    protected function ensureTenantAccess(
        Request $request,
        string $resourceTenantId,
        string $targetType,
        string $targetId,
        AuditLogger $audit,
        ?string $caseId = null
    ): ?JsonResponse {
        $authTenantId = $this->authTenantId($request);
        $role = $this->actorRole($request);

        // PLATFORM_OPERATOR with null tenant_id may inspect across tenants; tenant users are strictly scoped.
        if ($role === 'PLATFORM_OPERATOR' && $authTenantId === null) {
            return null;
        }

        if ($authTenantId !== $resourceTenantId) {
            $audit->log(
                $authTenantId ?? 'platform',
                $this->actorId($request),
                $role,
                'SECURITY',
                'CROSS_TENANT_ACCESS_DENIED',
                $targetType,
                $targetId,
                $this->correlationId($request),
                $caseId,
                ['attemptedTenantId' => $resourceTenantId]
            );

            return response()->json([
                'error' => [
                    'code' => 'FORBIDDEN_TENANT_SCOPE',
                    'message' => 'Cross-tenant access denied.',
                    'correlationId' => $this->correlationId($request),
                ],
            ], 403);
        }

        return null;
    }
}
