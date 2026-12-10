<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

final class IdempotencyMiddleware
{
    public function handle(Request $request, Closure $next): Response
    {
        $key = $request->header('Idempotency-Key');
        $tenantId = (string) ($request->attributes->get('auth_tenant_id') ?? 'platform');

        if (! $key || ! in_array($request->method(), ['POST', 'PUT', 'PATCH'], true)) {
            return $next($request);
        }

        $existing = DB::table('idempotency_keys')
            ->where('idempotency_key', $key)
            ->where('tenant_id', $tenantId)
            ->where('method', $request->method())
            ->where('path', $request->path())
            ->first();

        if ($existing) {
            return response(
                $existing->response_json,
                (int) $existing->status_code,
                ['Content-Type' => 'application/json', 'Idempotent-Replayed' => 'true']
            );
        }

        /** @var Response $response */
        $response = $next($request);

        if ($response->getStatusCode() >= 200 && $response->getStatusCode() < 300) {
            DB::table('idempotency_keys')->insertOrIgnore([
                'idempotency_key' => $key,
                'tenant_id' => $tenantId,
                'method' => $request->method(),
                'path' => $request->path(),
                'status_code' => $response->getStatusCode(),
                'response_json' => $response->getContent() ?: '{}',
                'created_at' => now(),
            ]);
        }

        return $response;
    }
}
