<?php

namespace App\Http\Middleware;

use App\Models\ApiKey;
use App\Models\User;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class TenantApiAuthMiddleware
{
    public function handle(Request $request, Closure $next): Response
    {
        $bearer = $request->bearerToken();
        if ($bearer) {
            $hash = hash('sha256', $bearer);
            $key = ApiKey::query()->where('key_hash', $hash)->where('revoked', false)->first();
            if (! $key) {
                return response()->json(['error' => ['code' => 'INVALID_API_KEY', 'message' => 'Invalid or revoked API key.']], 401);
            }
            $key->update(['last_used_at' => now()]);
            $request->attributes->set('auth_actor_id', "apikey:{$key->id}");
            $request->attributes->set('auth_role', 'TENANT_ADMIN');
            $request->attributes->set('auth_tenant_id', $key->tenant_id);
            return $next($request);
        }

        $userId = $request->header('X-User-Id');
        if ($userId) {
            $user = User::query()->where('id', $userId)->where('active', true)->first();
            if (! $user) {
                return response()->json(['error' => ['code' => 'UNAUTHORIZED', 'message' => 'Invalid user context.']], 401);
            }
            $request->attributes->set('auth_actor_id', $user->id);
            $request->attributes->set('auth_role', $user->role);
            $request->attributes->set('auth_tenant_id', $user->tenant_id);
            return $next($request);
        }

        return response()->json(['error' => ['code' => 'UNAUTHORIZED', 'message' => 'Authentication credentials required.']], 401);
    }
}
