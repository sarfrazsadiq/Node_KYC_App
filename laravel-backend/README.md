# Aegis Verify — Laravel 12 Backend (`laravel-backend/`)

Separate **Laravel 12 (PHP 8.3+)** modular-monolith backend for the multi-tenant, API-first, AI-ready KYC/KYB verification platform.

> **Important Transparency Note:**
> - The verification provider adapters (`MockBusinessRegistryAdapter`, `MockIdentityVerificationAdapter`, `MockSanctionsScreeningAdapter`) are **simulated adapters** (`KYC_USE_MOCK_PROVIDERS=true`). Bind live vendor adapters in `App\Providers\AppServiceProvider` before production use.
> - Seeded policy packs (`POLICY_EU_KYB_EXAMPLE`, `POLICY_UK_KYB_EXAMPLE`, `POLICY_GLOBAL_KYC_EXAMPLE`) are **example prototype baselines**, not legal advice or certified regulatory rulebooks.

---

## Architecture

- **Framework**: Laravel 12 + PHP 8.3+ (`bootstrap/app.php`, `bootstrap/providers.php`)
- **Database**: MySQL 8.4 normalized schema (UUID PKs, foreign keys, `tenant_id` scoping)
- **Async Workers & Cache**: Redis (`ExecuteVerificationChecksJob`, `RunDocumentAiExtractionJob`)
- **Document Storage**: Private S3 / MinIO (`FILESYSTEM_DISK=private_s3`) with MIME validation, SHA-256 hashing, EICAR malware gating, and authenticated streaming (`GET /api/v1/documents/{docId}/content`)
- **Core Domain Modules** (`app/Modules/`):
  - `Verification/StateMachine`: Strict `CaseState` & `CheckState` transition guards
  - `Ownership`: Cycle-safe converging multi-layer DAG UBO calculator (`OwnershipUboCalculator`) separating equity from legal control
  - `Policy`: Jurisdiction & entity-type resolver (`PolicyResolutionService`) ensuring tenant overrides can only tighten rules
  - `RiskAndDecision`: Explainable `RiskScoringService` + `DeterministicDecisionEngine` (blocks auto-approval when mandatory checks are `UNAVAILABLE` or screening hits remain unresolved)
  - `Providers`: Swappable vendor contracts + simulated adapters
  - `AI`: Server-side `GeminiAiGateway` (`gemini-4-hydrogen`, `gemini-embedding-2`), `DocumentIntelligenceService`, `ComplianceRagService` (approved, effective-dated documents only), and read-only `ControlledInvestigationAgent` (5-tool-call cap + prompt-injection defense)
  - `Webhooks` & `Audit`: Encrypted endpoint secrets, HMAC-SHA256 webhook signing (`t=...,v1=...`), and immutable `audit_events`

---

## Running Locally with Docker

```bash
cd laravel-backend
cp .env.example .env

# 1. Start MySQL 8.4, Redis 7, MinIO, app, and queue worker
docker compose up -d mysql redis minio

# 2. Install PHP dependencies and generate APP_KEY
docker compose run --rm app composer install
docker compose run --rm app php artisan key:generate

# 3. Create the private MinIO bucket (aegis-private-docs) via http://localhost:9001
#    or set FILESYSTEM_DISK=local in .env for local private disk storage.

# 4. Run migrations & seed demo tenants, users, example policies, and RAG docs
docker compose run --rm app php artisan migrate --seed

# 5. Boot API server (port 8000) & Redis queue worker
docker compose up -d app worker
```

### Running Tests

```bash
docker compose run --rm app php artisan test
```

PHPUnit uses an isolated SQLite `:memory:` database and synchronous queue driver (`phpunit.xml`), so tests run without external dependencies.

---

## API Authentication & Quick Verification

Requests under `/api/v1/*` accept either:
- **Tenant Server API Key**: `Authorization: Bearer ak_live_finflow_demo_secret_token_001`
- **Operator/User Header** (for dashboard or service-to-service testing): `X-User-Id: aaaa0000-0000-4000-8000-000000000002`

Example `curl` checks:

```bash
# Health check
curl http://localhost:8000/api/v1/health

# Create KYB case with Idempotency-Key
curl -X POST http://localhost:8000/api/v1/cases \
  -H "Authorization: Bearer ak_live_finflow_demo_secret_token_001" \
  -H "Idempotency-Key: kyb-create-001" \
  -H "Content-Type: application/json" \
  -d '{
    "caseType": "KYB",
    "jurisdiction": "EU",
    "subjectTitle": "Nordic Freight GmbH",
    "businessEntity": {
      "legalName": "Nordic Freight GmbH",
      "registrationNumber": "HRB-554210",
      "incorporationCountry": "DE",
      "registeredAddress": "Speicherstadt 14, Hamburg"
    }
  }'
```
