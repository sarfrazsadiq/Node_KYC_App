<?php

namespace App\Providers;

use App\Modules\Providers\Adapters\MockBusinessRegistryAdapter;
use App\Modules\Providers\Adapters\MockIdentityVerificationAdapter;
use App\Modules\Providers\Adapters\MockSanctionsScreeningAdapter;
use App\Modules\Providers\Contracts\BusinessRegistryProviderInterface;
use App\Modules\Providers\Contracts\IdentityVerificationProviderInterface;
use App\Modules\Providers\Contracts\SanctionsScreeningProviderInterface;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // Bind verification provider interfaces to adapters.
        // Swap these bindings for production vendor adapters when KYC_USE_MOCK_PROVIDERS=false.
        $this->app->bind(BusinessRegistryProviderInterface::class, MockBusinessRegistryAdapter::class);
        $this->app->bind(IdentityVerificationProviderInterface::class, MockIdentityVerificationAdapter::class);
        $this->app->bind(SanctionsScreeningProviderInterface::class, MockSanctionsScreeningAdapter::class);
    }

    public function boot(): void
    {
        RateLimiter::for('api', function (Request $request) {
            $tenantKey = (string) ($request->attributes->get('auth_tenant_id') ?? $request->ip());
            return Limit::perMinute(120)->by($tenantKey);
        });
    }
}
