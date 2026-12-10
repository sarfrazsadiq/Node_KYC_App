# Aegis Verify — Deployment & Operations Guide

## 1. Runtime Architecture Overview

**Aegis Verify** is packaged as a modular monolith running on **Node.js 22+**:

- **HTTP Server & API (`server.ts`, `server/routes/apiV1.ts`)**: Express server listening on port `3000`, serving the versioned `/api/v1/*` JSON REST API and, in production (`NODE_ENV=production`), serving the compiled React SPA from `dist/`.
- **Relational Database (`server/db/schema.ts`)**: Embedded SQLite via Node 22's built-in `node:sqlite` (`DatabaseSync`) with foreign keys and WAL journaling enabled at `storage/aegis_verify.sqlite`.
- **Private Document Storage (`server/modules/caseService.ts`)**: Uploaded verification documents are persisted under `storage/private_docs/` and served exclusively via authenticated, tenant-scoped `GET /api/v1/documents/:id/content` (never via public URLs).
- **Server-Side AI Gateway (`server/modules/aiGateway.ts`)**: Invokes Google Gemini (`gemini-4-hydrogen` and `gemini-embedding-2`) strictly from the server using `GEMINI_API_KEY`.
- **Frontend (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 compiled by Vite into `dist/`.

---

## 2. Prerequisites

- **Node.js**: `>= 22.14.0` (required for built-in `node:sqlite`)
- **npm**: `>= 10.x`
- **Gemini API Key**: Required for AI document extraction, RAG embeddings/synthesis, and the controlled read-only investigation agent.

---

## 3. Environment Variables

Configure environment variables via `.env` (for local runs) or your platform's secret manager (for Cloud Run / Kubernetes / ECS). Never commit `.env` or secrets to version control.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Yes (for AI) | — | Server-side API key for `@google/genai`. Never expose to client bundles (`VITE_*`). |
| `NODE_ENV` | Production | `development` | Set to `production` to serve static `dist/` instead of Vite dev middleware. |
| `APP_URL` | Recommended | `http://localhost:3000` | Public base URL where the service is hosted. |

Reference `.env.example` in the repository root.

---

## 4. Build, Test & Run Commands

### Install Dependencies
```bash
npm install
```

### Development Mode (Express + Vite HMR-disabled Middleware)
```bash
npm run dev
```

### Type Checking & Automated Test Suite
Run static type validation and all 6 unit/integration test suites (state machine, UBO DAG deduplication, deterministic decision engine, policy resolution, HMAC webhooks, and multi-tenant API isolation):
```bash
npm run lint
npm test
```

### Production Build & Start
```bash
npm run build
NODE_ENV=production npm start
```
`npm run build` outputs the frontend bundle into `dist/`, and `npm start` executes `tsx server.ts` on `0.0.0.0:3000`.

---

## 5. Containerized Deployment (Docker / Cloud Run)

### Example `Dockerfile`
```dockerfile
FROM node:22-bookworm-slim AS base
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY . .
RUN npm run build

# Persistent directories for SQLite DB and private documents
RUN mkdir -p /app/storage/private_docs && chown -R node:node /app
USER node

ENV NODE_ENV=production
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
```

### Build & Run Container Locally
```bash
docker build -t aegis-verify:latest .
docker run -d \
  -p 3000:3000 \
  -e NODE_ENV=production \
  -e GEMINI_API_KEY="YOUR_GEMINI_API_KEY" \
  -e APP_URL="https://verify.example.com" \
  -v aegis_storage:/app/storage \
  --name aegis-verify \
  aegis-verify:latest
```

### Cloud Run / Kubernetes Notes
- **Port**: Ensure the container port / target port is set to `3000`.
- **Single-Writer SQLite Constraint**: Because `storage/aegis_verify.sqlite` is an embedded single-node SQLite file, deploy with **1 active writer instance** and mount `/app/storage` on a persistent volume (or migrate to managed PostgreSQL/MySQL before horizontal autoscaling—see Section 8).
- **Readiness & Liveness Probe**: Point HTTP health checks to `GET /api/v1/health` (returns `200 OK` with `{"status":"ok","aiConfigured":true}`).

---

## 6. Storage, Backups & Retention

- **Database File**: `storage/aegis_verify.sqlite` (plus `-wal` and `-shm` files). Use SQLite's online backup API or volume snapshots rather than copying the raw `.sqlite` file while writes are in flight:
  ```bash
  node -e "import('node:sqlite').then(m => new m.DatabaseSync('storage/aegis_verify.sqlite').exec(\"VACUUM INTO 'storage/backup_$(date +%F).sqlite'\"))"
  ```
- **Private Documents**: Stored under `storage/private_docs/`. Ensure disk encryption at rest is enabled on the underlying block volume / object bucket.
- **Retention**: Policy packs specify `retention_days` (default `1825` days / 5 years). Before production launch, schedule a periodic retention-enforcement job to purge expired documents and anonymize closed records in accordance with jurisdictional privacy rules.

---

## 7. Security & Operational Hardening

- **API Authentication**:
  - Programmatic B2B callers must pass `Authorization: Bearer ak_live_<token>` generated in **Tenant Administration -> API Keys**. Keys are SHA-256 hashed at rest.
  - The interactive UI uses an `X-User-Id` header for prototype persona switching; replace this with OIDC / JWT or HTTP-only signed session cookies before exposing to external users.
- **Webhook Verification**: Outbound webhooks include `X-Aegis-Signature: t=<unix_ts>,v1=<hmac_sha256>` and `X-Aegis-Event-Id`. Receiving services should verify signatures using constant-time comparison and reject timestamps older than 300 seconds.
- **Rate Limiting & Correlation**: `/api/v1` enforces per-IP rate limiting (`429 RATE_LIMITED`) and attaches `X-Correlation-Id` to all responses and `audit_events` rows.
- **Malware Scanning**: Prototype upload checks for EICAR test signatures; integrate ClamAV or a cloud malware-scanning webhook in production before storing or processing uploaded files.

---

## 8. Prototype vs. Production Readiness Checklist

Before moving from prototype evaluation to regulated production traffic, complete the following upgrades:

1. **Replace Simulated Provider Adapters (`server/modules/providers.ts`)**:
   - Swap `MockBusinessRegistryAdapter`, `MockIdentityVerificationAdapter`, and `MockSanctionsAndPepAdapter` with contracted live KYC/KYB, corporate registry, and sanctions/PEP screening APIs.
2. **Replace Prototype Example Policy Packs (`server/db/seed.ts`)**:
   - Have qualified compliance/legal counsel author and approve country-specific policy rules, UBO thresholds, and automated-decision permissions.
3. **Database & Queue Scaling**:
   - Migrate from `node:sqlite` to managed PostgreSQL or MySQL 8 for multi-instance horizontal scaling, and move async verification/webhook/AI jobs to a persistent queue (e.g., Redis + BullMQ or Cloud Tasks).
4. **Object Storage**:
   - Migrate `storage/private_docs/` to private S3/GCS storage with customer-managed KMS encryption and short-lived pre-signed backend streams.
5. **Authentication & RBAC**:
   - Replace the demo `X-User-Id` persona switcher in `server/routes/apiV1.ts` and `src/lib/api.ts` with production SSO/OIDC authentication and MFA for Platform and Compliance Operators.
