<?php

use App\Http\Middleware\CorrelationIdMiddleware;
use App\Http\Middleware\IdempotencyMiddleware;
use App\Http\Middleware\TenantApiAuthMiddleware;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        api: __DIR__.'/../routes/api.php',
        apiPrefix: 'api',
    )
    ->withMiddleware(function (Middleware $middleware) {
        $middleware->append(CorrelationIdMiddleware::class);
        $middleware->alias([
            'tenant.auth' => TenantApiAuthMiddleware::class,
            'idempotent' => IdempotencyMiddleware::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions) {
        // Consistent JSON error envelope for API v1
    })
    ->create();
