import express, { Request, Response, NextFunction } from 'express';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { UserDTO, UserRole } from '../../src/shared/types.js';
import {
  PRIVATE_STORAGE_DIR,
  createVerificationCase,
  ensurePrivateStorageDir,
  evaluateCaseAndRecordDecision,
  getCaseDetail,
  listCasesForTenant,
  recordAuditEvent,
  submitAndVerifyCase,
} from '../modules/caseService.js';
import { InvalidStateTransitionError, assertCaseStateTransition } from '../modules/stateMachine.js';
import { rowToPolicyPack } from '../modules/policyEngine.js';
import {
  indexKnowledgeDocument,
  queryComplianceRag,
  runControlledInvestigationAgent,
  runDeterministicAiEvaluationSuite,
  runDocumentIntelligence,
} from '../modules/aiGateway.js';
import { dispatchTenantWebhook } from '../modules/webhooks.js';

interface AuthedRequest extends Request {
  authUser?: UserDTO;
  correlationId?: string;
}

const ALLOWED_MIME_TYPES = new Set([
  'text/plain',
  'application/pdf',
  'image/png',
  'image/jpeg',
  'application/json',
]);

export function createApiV1Router(db: DatabaseSync): express.Router {
  const router = express.Router();
  router.use(express.json({ limit: '5mb' }));

  // Simple in-memory rate limiter (180 req/min per IP)
  const hits = new Map<string, { count: number; resetAt: number }>();
  router.use((req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || 'local';
    const now = Date.now();
    const rec = hits.get(ip);
    if (!rec || rec.resetAt < now) {
      hits.set(ip, { count: 1, resetAt: now + 60_000 });
    } else {
      rec.count++;
      if (rec.count > 240) {
        res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } });
        return;
      }
    }
    next();
  });

  // Correlation ID middleware
  router.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    const corr = (req.header('x-correlation-id') || `corr_${crypto.randomBytes(6).toString('hex')}`).slice(0, 64);
    req.correlationId = corr;
    res.setHeader('X-Correlation-Id', corr);
    res.setHeader('X-API-Version', 'v1');
    next();
  });

  // Auth & Tenant Isolation Middleware
  router.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    if (req.path === '/health') return next();

    const authHeader = req.header('authorization');
    if (authHeader?.startsWith('Bearer ')) {
      const rawKey = authHeader.slice(7).trim();
      const hash = crypto.createHash('sha256').update(rawKey).digest('hex');
      const keyRow = db
        .prepare(`SELECT ak.*, t.name as tenant_name FROM api_keys ak JOIN tenants t ON t.id = ak.tenant_id WHERE ak.key_hash = ? AND ak.revoked = 0`)
        .get(hash) as Record<string, unknown> | undefined;

      if (!keyRow) {
        res.status(401).json({ error: { code: 'INVALID_API_KEY', message: 'Invalid or revoked API key.' } });
        return;
      }

      db.prepare(`UPDATE api_keys SET last_used_at = ? WHERE id = ?`).run(
        new Date().toISOString(),
        String(keyRow.id),
      );

      req.authUser = {
        id: `apikey:${keyRow.id}`,
        email: 'api-client@tenant',
        fullName: `API Key (${keyRow.name})`,
        role: 'TENANT_ADMIN',
        tenantId: String(keyRow.tenant_id),
        tenantName: String(keyRow.tenant_name),
        permissions: JSON.parse(String(keyRow.scopes_json)),
      };
      return next();
    }

    const requestedUserId = req.header('x-user-id') || 'usr_finflow_comp';
    const userRow = db
      .prepare(
        `SELECT u.*, t.name as tenant_name
         FROM users u LEFT JOIN tenants t ON t.id = u.tenant_id
         WHERE u.id = ? AND u.active = 1`,
      )
      .get(requestedUserId) as Record<string, unknown> | undefined;

    if (!userRow) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid user context.' } });
      return;
    }

    req.authUser = {
      id: String(userRow.id),
      email: String(userRow.email),
      fullName: String(userRow.full_name),
      role: userRow.role as UserRole,
      tenantId: userRow.tenant_id ? String(userRow.tenant_id) : null,
      tenantName: userRow.tenant_name ? String(userRow.tenant_name) : null,
      permissions: JSON.parse(String(userRow.permissions_json)),
    };
    next();
  });

  function resolveScopedTenantId(req: AuthedRequest, explicitTenantId?: string): string | null {
    const user = req.authUser!;
    if (user.role === 'PLATFORM_OPERATOR') {
      return explicitTenantId || null;
    }
    if (explicitTenantId && explicitTenantId !== user.tenantId) {
      recordAuditEvent(db, {
        tenantId: user.tenantId ?? 'unknown',
        actorId: user.id,
        actorRole: user.role,
        eventCategory: 'SECURITY',
        action: 'CROSS_TENANT_ACCESS_BLOCKED',
        targetType: 'tenant',
        targetId: explicitTenantId,
        correlationId: req.correlationId!,
        metadata: { attemptedTenantId: explicitTenantId, path: req.path },
      });
      throw new ForbiddenError('Cross-tenant access denied.');
    }
    return user.tenantId;
  }

  class ForbiddenError extends Error {
    public readonly statusCode = 403;
  }

  // --- HEALTH ---
  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'aegis-verify-api-v1',
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
      timestamp: new Date().toISOString(),
    });
  });

  // --- CONTEXT & PERSONA SWITCHER ---
  router.get('/context', (req: AuthedRequest, res) => {
    const users = db
      .prepare(
        `SELECT u.id, u.email, u.full_name, u.role, u.tenant_id, t.name as tenant_name, u.permissions_json
         FROM users u LEFT JOIN tenants t ON t.id = u.tenant_id WHERE u.active = 1`,
      )
      .all() as Array<Record<string, unknown>>;

    const tenants = db.prepare(`SELECT * FROM tenants ORDER BY created_at ASC`).all() as Array<Record<string, unknown>>;

    res.json({
      currentUser: req.authUser,
      availableUsers: users.map((u) => ({
        id: String(u.id),
        email: String(u.email),
        fullName: String(u.full_name),
        role: u.role,
        tenantId: u.tenant_id ? String(u.tenant_id) : null,
        tenantName: u.tenant_name ? String(u.tenant_name) : null,
        permissions: JSON.parse(String(u.permissions_json)),
      })),
      tenants: tenants.map((t) => ({
        id: String(t.id),
        name: String(t.name),
        slug: String(t.slug),
        plan: t.plan,
        status: t.status,
        primaryJurisdiction: String(t.primary_jurisdiction),
        dataResidencyRegion: String(t.data_residency_region),
        settings: JSON.parse(String(t.settings_json || '{}')),
        createdAt: String(t.created_at),
      })),
    });
  });

  // --- TENANTS ---
  router.get('/tenants', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const rows =
      user.role === 'PLATFORM_OPERATOR'
        ? (db.prepare(`SELECT * FROM tenants ORDER BY created_at DESC`).all() as Array<Record<string, unknown>>)
        : (db.prepare(`SELECT * FROM tenants WHERE id = ?`).all(user.tenantId) as Array<Record<string, unknown>>);

    res.json({
      tenants: rows.map((t) => ({
        id: String(t.id),
        name: String(t.name),
        slug: String(t.slug),
        plan: t.plan,
        status: t.status,
        primaryJurisdiction: String(t.primary_jurisdiction),
        dataResidencyRegion: String(t.data_residency_region),
        settings: JSON.parse(String(t.settings_json || '{}')),
        createdAt: String(t.created_at),
      })),
    });
  });

  router.patch('/tenants/settings', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'COMPLIANCE_OPERATOR') {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Tenant Admin or Platform Operator role required.' } });
      return;
    }
    const schema = z.object({
      tenantId: z.string().optional(),
      stricterUboThresholdPercent: z.number().min(1).max(25).optional(),
      disableAutomatedApproval: z.boolean().optional(),
      additionalRequiredChecks: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
      return;
    }
    const targetTenantId =
      user.role === 'PLATFORM_OPERATOR'
        ? parsed.data.tenantId || 'ten_finflow'
        : user.tenantId!;

    const settingsObj = {
      stricterUboThresholdPercent: parsed.data.stricterUboThresholdPercent ?? 25,
      disableAutomatedApproval: parsed.data.disableAutomatedApproval ?? false,
      additionalRequiredChecks: parsed.data.additionalRequiredChecks ?? [],
    };
    db.prepare(`UPDATE tenants SET settings_json = ? WHERE id = ?`).run(
      JSON.stringify(settingsObj),
      targetTenantId,
    );
    recordAuditEvent(db, {
      tenantId: targetTenantId,
      actorId: user.id,
      actorRole: user.role,
      eventCategory: 'AUDIT',
      action: 'TENANT_POLICY_SETTINGS_UPDATED',
      targetType: 'tenant',
      targetId: targetTenantId,
      correlationId: req.correlationId!,
      metadata: settingsObj,
    });
    res.json({ tenantId: targetTenantId, settings: settingsObj });
  });

  // --- POLICIES ---
  router.get('/policies', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM policy_packs ORDER BY effective_date DESC`).all() as Array<Record<string, unknown>>;
    res.json({ policies: rows.map(rowToPolicyPack) });
  });

  router.post('/policies', (req: AuthedRequest, res) => {
    if (req.authUser!.role !== 'PLATFORM_OPERATOR') {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Only Platform Operators can publish policy packs.' } });
      return;
    }
    const schema = z.object({
      code: z.string().min(3),
      name: z.string().min(3),
      jurisdiction: z.string().min(2),
      entityType: z.enum(['BUSINESS', 'INDIVIDUAL', 'ALL']),
      version: z.string().min(1),
      uboThresholdPercent: z.number().min(1).max(100),
      allowAutomatedApproval: z.boolean(),
      retentionDays: z.number().min(30).max(3650),
      requiredChecks: z.array(z.string()).min(1),
      requiredDocuments: z.array(z.string()),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
      return;
    }
    const id = `pol_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO policy_packs
       (id, code, name, jurisdiction, entity_type, version, is_example_prototype, effective_date, ubo_threshold_percent, allow_automated_approval, retention_days, required_checks_json, required_documents_json, rules_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, '[]', 'ACTIVE', ?)`,
    ).run(
      id,
      parsed.data.code,
      `${parsed.data.name} [Example Policy Pack]`,
      parsed.data.jurisdiction.toUpperCase(),
      parsed.data.entityType,
      parsed.data.version,
      now.slice(0, 10),
      parsed.data.uboThresholdPercent,
      parsed.data.allowAutomatedApproval ? 1 : 0,
      parsed.data.retentionDays,
      JSON.stringify(parsed.data.requiredChecks),
      JSON.stringify(parsed.data.requiredDocuments),
      now,
    );

    const row = db.prepare(`SELECT * FROM policy_packs WHERE id = ?`).get(id) as Record<string, unknown>;
    res.status(201).json({ policy: rowToPolicyPack(row) });
  });

  // --- PROVIDERS & HEALTH ---
  router.get('/providers', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM provider_configs ORDER BY name ASC`).all() as Array<Record<string, unknown>>;
    res.json({
      providers: rows.map((r) => {
        const total = Number(r.total_calls);
        const failed = Number(r.failed_calls);
        return {
          id: String(r.id),
          name: String(r.name),
          category: r.category,
          isSimulated: Boolean(r.is_simulated),
          circuitState: r.circuit_state,
          simulateFailure: Boolean(r.simulate_failure),
          avgLatencyMs: Number(r.avg_latency_ms),
          totalCalls: total,
          failedCalls: failed,
          successRatePercent: total === 0 ? 100 : Number((((total - failed) / total) * 100).toFixed(1)),
          lastCheckedAt: String(r.last_checked_at),
        };
      }),
    });
  });

  router.post('/providers/:id/toggle-failure', (req: AuthedRequest, res) => {
    if (req.authUser!.role !== 'PLATFORM_OPERATOR') {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Platform Operator access required.' } });
      return;
    }
    const row = db.prepare(`SELECT * FROM provider_configs WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Provider not found' } });
      return;
    }
    const nextVal = Number(row.simulate_failure) === 1 ? 0 : 1;
    db.prepare(`UPDATE provider_configs SET simulate_failure = ?, last_checked_at = ? WHERE id = ?`).run(
      nextVal,
      new Date().toISOString(),
      req.params.id,
    );
    res.json({ id: req.params.id, simulateFailure: Boolean(nextVal) });
  });

  // --- CASES ---
  router.get('/cases', (req: AuthedRequest, res, next) => {
    try {
      const scopedTenant = resolveScopedTenantId(req, req.query.tenantId ? String(req.query.tenantId) : undefined);
      const cases = listCasesForTenant(db, scopedTenant, {
        state: req.query.state ? String(req.query.state) : undefined,
        jurisdiction: req.query.jurisdiction ? String(req.query.jurisdiction) : undefined,
        caseType: req.query.caseType ? String(req.query.caseType) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
      });
      res.json({ cases, total: cases.length });
    } catch (err) {
      next(err);
    }
  });

  router.post('/cases', (req: AuthedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const tenantId =
        user.role === 'PLATFORM_OPERATOR'
          ? String(req.body.tenantId || 'ten_finflow')
          : user.tenantId!;

      const idemKey = req.header('idempotency-key');
      if (idemKey) {
        const existing = db
          .prepare(`SELECT status_code, response_json FROM idempotency_keys WHERE idempotency_key = ? AND tenant_id = ? AND method = 'POST' AND path = '/cases'`)
          .get(idemKey, tenantId) as { status_code: number; response_json: string } | undefined;
        if (existing) {
          res.setHeader('Idempotent-Replayed', 'true');
          res.status(existing.status_code).json(JSON.parse(existing.response_json));
          return;
        }
      }

      const schema = z.object({
        externalRef: z.string().min(2),
        caseType: z.enum(['KYB', 'KYC']),
        jurisdiction: z.string().min(2).max(10),
        subjectTitle: z.string().min(2),
        business: z
          .object({
            legalName: z.string().min(2),
            registrationNumber: z.string().min(2),
            incorporationCountry: z.string().min(2),
            legalForm: z.string().min(1),
            registeredAddress: z.string().min(3),
            operatingCountries: z.array(z.string()).default([]),
            businessActivity: z.string().min(2),
            industryRiskCode: z.string().default('STANDARD_SAAS'),
            expectedSaasUse: z.string().optional(),
          })
          .optional(),
        subjects: z
          .array(
            z.object({
              subjectType: z.enum(['INDIVIDUAL', 'REPRESENTATIVE', 'DIRECTOR', 'SHAREHOLDER', 'UBO']),
              fullName: z.string().min(2),
              dateOfBirth: z.string().optional(),
              nationality: z.string().optional(),
              residentialAddress: z.string().optional(),
              idDocumentType: z.string().optional(),
              idDocumentNumber: z.string().optional(),
              idExpiryDate: z.string().optional(),
              email: z.string().optional(),
              isAuthorizedRepresentative: z.boolean().default(false),
              ownershipPercent: z.number().min(0).max(100).optional(),
              isDirector: z.boolean().optional(),
            }),
          )
          .default([]),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
        return;
      }

      const created = createVerificationCase(db, {
        tenantId,
        externalRef: parsed.data.externalRef,
        caseType: parsed.data.caseType,
        jurisdiction: parsed.data.jurisdiction.toUpperCase(),
        subjectTitle: parsed.data.subjectTitle,
        actorId: user.id,
        actorRole: user.role,
        correlationId: req.correlationId!,
      });

      const caseId = created.caseInfo.id;
      let targetNodeId: string | null = null;

      if (parsed.data.business) {
        const b = parsed.data.business;
        db.prepare(
          `INSERT INTO business_entities
           (id, case_id, tenant_id, legal_name, registration_number, incorporation_country, legal_form, registered_address, operating_countries_json, business_activity, industry_risk_code, expected_saas_use, registry_verified_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
        ).run(
          `be_${crypto.randomBytes(6).toString('hex')}`,
          caseId,
          tenantId,
          b.legalName,
          b.registrationNumber,
          b.incorporationCountry.toUpperCase(),
          b.legalForm,
          b.registeredAddress,
          JSON.stringify(b.operatingCountries.length ? b.operatingCountries : [b.incorporationCountry.toUpperCase()]),
          b.businessActivity,
          b.industryRiskCode,
          b.expectedSaasUse ?? null,
        );

        targetNodeId = `nod_${crypto.randomBytes(6).toString('hex')}`;
        db.prepare(
          `INSERT INTO ownership_nodes (id, case_id, tenant_id, node_type, name, jurisdiction, registration_or_id, is_director, is_authorized_rep)
           VALUES (?, ?, ?, 'TARGET_COMPANY', ?, ?, ?, 0, 0)`,
        ).run(targetNodeId, caseId, tenantId, b.legalName, b.incorporationCountry.toUpperCase(), b.registrationNumber);
      }

      for (const s of parsed.data.subjects) {
        const subId = `sub_${crypto.randomBytes(6).toString('hex')}`;
        const masked = s.idDocumentNumber
          ? `${s.idDocumentNumber.slice(0, 3)}***${s.idDocumentNumber.slice(-2)}`
          : null;
        db.prepare(
          `INSERT INTO verification_subjects
           (id, case_id, tenant_id, subject_type, full_name, date_of_birth, nationality, residential_address, id_document_type, id_document_number_masked, id_expiry_date, email, is_authorized_representative, authority_verified)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          subId,
          caseId,
          tenantId,
          s.subjectType,
          s.fullName,
          s.dateOfBirth ?? null,
          s.nationality ?? null,
          s.residentialAddress ?? null,
          s.idDocumentType ?? null,
          masked,
          s.idExpiryDate ?? null,
          s.email ?? null,
          s.isAuthorizedRepresentative ? 1 : 0,
          s.isAuthorizedRepresentative ? 1 : 0,
        );

        if (targetNodeId && (s.ownershipPercent !== undefined || s.isDirector || s.subjectType === 'UBO' || s.subjectType === 'SHAREHOLDER')) {
          const indNodeId = `nod_${crypto.randomBytes(6).toString('hex')}`;
          db.prepare(
            `INSERT INTO ownership_nodes (id, case_id, tenant_id, node_type, name, jurisdiction, registration_or_id, is_director, is_authorized_rep)
             VALUES (?, ?, ?, 'INDIVIDUAL', ?, ?, ?, ?, ?)`,
          ).run(
            indNodeId,
            caseId,
            tenantId,
            s.fullName,
            s.nationality ?? parsed.data.jurisdiction.toUpperCase(),
            masked,
            s.isDirector ? 1 : 0,
            s.isAuthorizedRepresentative ? 1 : 0,
          );
          const pct = s.ownershipPercent ?? 0;
          if (pct > 0) {
            db.prepare(
              `INSERT INTO ownership_edges (id, case_id, tenant_id, source_node_id, target_node_id, ownership_percent, voting_rights_percent, control_type, valid_from)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'EQUITY', ?)`,
            ).run(
              `edg_${crypto.randomBytes(6).toString('hex')}`,
              caseId,
              tenantId,
              indNodeId,
              targetNodeId,
              pct,
              pct,
              new Date().toISOString().slice(0, 10),
            );
          }
        }
      }

      const fullDetail = getCaseDetail(db, caseId, tenantId)!;
      const responseBody = { case: fullDetail };

      if (idemKey) {
        db.prepare(
          `INSERT OR IGNORE INTO idempotency_keys (idempotency_key, tenant_id, method, path, status_code, response_json, created_at)
           VALUES (?, ?, 'POST', '/cases', 201, ?, ?)`,
        ).run(idemKey, tenantId, JSON.stringify(responseBody), new Date().toISOString());
      }

      res.status(201).json(responseBody);
    } catch (err) {
      next(err);
    }
  });

  router.get('/cases/:id', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const rawCase = db
      .prepare(`SELECT tenant_id FROM verification_cases WHERE id = ?`)
      .get(req.params.id) as { tenant_id: string } | undefined;

    if (!rawCase) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Verification case not found.' } });
      return;
    }

    if (user.role !== 'PLATFORM_OPERATOR' && rawCase.tenant_id !== user.tenantId) {
      recordAuditEvent(db, {
        tenantId: user.tenantId ?? 'unknown',
        caseId: req.params.id,
        actorId: user.id,
        actorRole: user.role,
        eventCategory: 'SECURITY',
        action: 'CROSS_TENANT_CASE_ACCESS_DENIED',
        targetType: 'verification_case',
        targetId: req.params.id,
        correlationId: req.correlationId!,
        metadata: { ownerTenantId: rawCase.tenant_id },
      });
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Cross-tenant access denied.' } });
      return;
    }

    const detail = getCaseDetail(db, req.params.id, user.role === 'PLATFORM_OPERATOR' ? null : user.tenantId);
    res.json({ case: detail });
  });

  // Add ownership relationship to case
  router.post('/cases/:id/ownership', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const detail = getCaseDetail(db, req.params.id, user.role === 'PLATFORM_OPERATOR' ? null : user.tenantId);
    if (!detail) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Case not found in authorized scope.' } });
      return;
    }
    const schema = z.object({
      ownerName: z.string().min(2),
      ownerType: z.enum(['INDIVIDUAL', 'INTERMEDIATE_ENTITY']),
      jurisdiction: z.string().min(2),
      targetNodeId: z.string(),
      ownershipPercent: z.number().min(0).max(100),
      votingRightsPercent: z.number().min(0).max(100),
      controlType: z.enum(['EQUITY', 'VOTING_CONTROL', 'BOARD_APPOINTMENT', 'SENIOR_MANAGING_OFFICIAL']),
      isDirector: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
      return;
    }

    const existingNode = detail.ownershipNodes.find(
      (n) => n.name.toLowerCase() === parsed.data.ownerName.toLowerCase(),
    );
    const sourceNodeId = existingNode ? existingNode.id : `nod_${crypto.randomBytes(6).toString('hex')}`;
    if (!existingNode) {
      db.prepare(
        `INSERT INTO ownership_nodes (id, case_id, tenant_id, node_type, name, jurisdiction, is_director, is_authorized_rep)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      ).run(
        sourceNodeId,
        detail.caseInfo.id,
        detail.caseInfo.tenantId,
        parsed.data.ownerType,
        parsed.data.ownerName,
        parsed.data.jurisdiction.toUpperCase(),
        parsed.data.isDirector ? 1 : 0,
      );
    }

    db.prepare(
      `INSERT INTO ownership_edges (id, case_id, tenant_id, source_node_id, target_node_id, ownership_percent, voting_rights_percent, control_type, valid_from)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `edg_${crypto.randomBytes(6).toString('hex')}`,
      detail.caseInfo.id,
      detail.caseInfo.tenantId,
      sourceNodeId,
      parsed.data.targetNodeId,
      parsed.data.ownershipPercent,
      parsed.data.votingRightsPercent,
      parsed.data.controlType,
      new Date().toISOString().slice(0, 10),
    );

    const updated = getCaseDetail(db, detail.caseInfo.id, detail.caseInfo.tenantId)!;
    res.status(201).json({ case: updated });
  });

  // --- SECURE PRIVATE DOCUMENT UPLOAD & ACCESS ---
  router.post('/cases/:id/documents/upload-session', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const detail = getCaseDetail(db, req.params.id, user.role === 'PLATFORM_OPERATOR' ? null : user.tenantId);
    if (!detail) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Case not found.' } });
      return;
    }
    res.json({
      uploadSessionId: `ups_${crypto.randomBytes(6).toString('hex')}`,
      caseId: detail.caseInfo.id,
      maxSizeBytes: 4 * 1024 * 1024,
      allowedMimeTypes: Array.from(ALLOWED_MIME_TYPES),
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    });
  });

  router.post('/cases/:id/documents', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const detail = getCaseDetail(db, req.params.id, user.role === 'PLATFORM_OPERATOR' ? null : user.tenantId);
      if (!detail) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Case not found.' } });
        return;
      }

      const schema = z.object({
        documentType: z.string().min(2),
        filename: z.string().min(1),
        mimeType: z.string(),
        contentText: z.string().optional(),
        contentBase64: z.string().optional(),
        runAiExtraction: z.boolean().default(true),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
        return;
      }

      if (!ALLOWED_MIME_TYPES.has(parsed.data.mimeType)) {
        res.status(400).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'File MIME type not permitted.' } });
        return;
      }

      ensurePrivateStorageDir();
      const buffer = parsed.data.contentBase64
        ? Buffer.from(parsed.data.contentBase64, 'base64')
        : Buffer.from(parsed.data.contentText || '', 'utf8');

      if (buffer.length === 0 || buffer.length > 4 * 1024 * 1024) {
        res.status(400).json({ error: { code: 'INVALID_FILE_SIZE', message: 'Document must be between 1 byte and 4MB.' } });
        return;
      }

      // Simulated malware EICAR test signature check
      const isMalwareFlagged = buffer.toString('utf8').includes('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR');
      const docId = `doc_${crypto.randomBytes(6).toString('hex')}`;
      const safeName = path.basename(parsed.data.filename).replace(/[^a-zA-Z0-9._-]/g, '_');
      const storageKey = `${docId}_${safeName}`;
      fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storageKey), buffer);

      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO verification_documents
         (id, case_id, tenant_id, document_type, original_filename, storage_key, mime_type, size_bytes, sha256_hash, malware_scan_status, classification, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        docId,
        detail.caseInfo.id,
        detail.caseInfo.tenantId,
        parsed.data.documentType,
        safeName,
        storageKey,
        parsed.data.mimeType,
        buffer.length,
        sha256,
        isMalwareFlagged ? 'FLAGGED' : 'CLEAN',
        parsed.data.documentType,
        now,
      );

      recordAuditEvent(db, {
        tenantId: detail.caseInfo.tenantId,
        caseId: detail.caseInfo.id,
        actorId: user.id,
        actorRole: user.role,
        eventCategory: 'AUDIT',
        action: 'DOCUMENT_UPLOADED_PRIVATE_STORAGE',
        targetType: 'verification_document',
        targetId: docId,
        correlationId: req.correlationId!,
        metadata: { documentType: parsed.data.documentType, sizeBytes: buffer.length, malwareScan: isMalwareFlagged ? 'FLAGGED' : 'CLEAN' },
      });

      let aiExtractionError: string | null = null;
      if (parsed.data.runAiExtraction && !isMalwareFlagged && process.env.GEMINI_API_KEY) {
        try {
          const isImage = parsed.data.mimeType.startsWith('image/');
          await runDocumentIntelligence({
            db,
            tenantId: detail.caseInfo.tenantId,
            caseId: detail.caseInfo.id,
            documentId: docId,
            rawTextOrBase64: isImage ? buffer.toString('base64') : buffer.toString('utf8'),
            mimeType: parsed.data.mimeType,
            isBinaryImage: isImage,
            businessEntity: detail.businessEntity,
          });
        } catch (aiErr) {
          aiExtractionError = aiErr instanceof Error ? aiErr.message : 'AI extraction failed';
        }
      }

      const updated = getCaseDetail(db, detail.caseInfo.id, detail.caseInfo.tenantId)!;
      res.status(201).json({ documentId: docId, aiExtractionError, case: updated });
    } catch (err) {
      next(err);
    }
  });

  // Authenticated private document retrieval (never public URL)
  router.get('/documents/:id/content', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const doc = db
      .prepare(`SELECT * FROM verification_documents WHERE id = ?`)
      .get(req.params.id) as Record<string, unknown> | undefined;

    if (!doc) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Document not found.' } });
      return;
    }
    if (user.role !== 'PLATFORM_OPERATOR' && String(doc.tenant_id) !== user.tenantId) {
      recordAuditEvent(db, {
        tenantId: user.tenantId ?? 'unknown',
        caseId: String(doc.case_id),
        actorId: user.id,
        actorRole: user.role,
        eventCategory: 'SECURITY',
        action: 'CROSS_TENANT_DOCUMENT_ACCESS_DENIED',
        targetType: 'verification_document',
        targetId: String(doc.id),
        correlationId: req.correlationId!,
      });
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Cross-tenant document access denied.' } });
      return;
    }

    recordAuditEvent(db, {
      tenantId: String(doc.tenant_id),
      caseId: String(doc.case_id),
      actorId: user.id,
      actorRole: user.role,
      eventCategory: 'DATA_ACCESS',
      action: 'PRIVATE_DOCUMENT_ACCESSED',
      targetType: 'verification_document',
      targetId: String(doc.id),
      correlationId: req.correlationId!,
    });

    const filePath = path.join(PRIVATE_STORAGE_DIR, String(doc.storage_key));
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: { code: 'STORAGE_OBJECT_MISSING', message: 'Stored document object not found.' } });
      return;
    }
    const content = fs.readFileSync(filePath);
    res.setHeader('Content-Type', String(doc.mime_type));
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(content);
  });

  // --- TRIGGER AI DOCUMENT EXTRACTION ---
  router.post('/cases/:id/ai/extract', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const detail = getCaseDetail(db, req.params.id, user.role === 'PLATFORM_OPERATOR' ? null : user.tenantId);
      if (!detail) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Case not found.' } });
        return;
      }
      const docId = String(req.body.documentId || '');
      const docRow = db
        .prepare(`SELECT * FROM verification_documents WHERE id = ? AND case_id = ?`)
        .get(docId, detail.caseInfo.id) as Record<string, unknown> | undefined;

      if (!docRow) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Document not found on case.' } });
        return;
      }

      const filePath = path.join(PRIVATE_STORAGE_DIR, String(docRow.storage_key));
      const buffer = fs.readFileSync(filePath);
      const isImage = String(docRow.mime_type).startsWith('image/');

      const result = await runDocumentIntelligence({
        db,
        tenantId: detail.caseInfo.tenantId,
        caseId: detail.caseInfo.id,
        documentId: docId,
        rawTextOrBase64: isImage ? buffer.toString('base64') : buffer.toString('utf8'),
        mimeType: String(docRow.mime_type),
        isBinaryImage: isImage,
        businessEntity: detail.businessEntity,
      });

      const updated = getCaseDetail(db, detail.caseInfo.id, detail.caseInfo.tenantId)!;
      res.json({ extraction: result, case: updated });
    } catch (err) {
      next(err);
    }
  });

  // --- SUBMIT CASE FOR VERIFICATION ---
  router.post('/cases/:id/submit', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const detail = getCaseDetail(db, req.params.id, user.role === 'PLATFORM_OPERATOR' ? null : user.tenantId);
      if (!detail) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Case not found.' } });
        return;
      }

      const updated = await submitAndVerifyCase(db, {
        caseId: detail.caseInfo.id,
        tenantId: detail.caseInfo.tenantId,
        actorId: user.id,
        actorRole: user.role,
        correlationId: req.correlationId!,
      });

      res.json({ case: updated });
    } catch (err) {
      next(err);
    }
  });

  // --- RETRY CHECK ---
  router.post('/cases/:id/checks/:checkId/retry', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const detail = getCaseDetail(db, req.params.id, user.role === 'PLATFORM_OPERATOR' ? null : user.tenantId);
      if (!detail) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Case not found.' } });
        return;
      }
      const updated = await submitAndVerifyCase(db, {
        caseId: detail.caseInfo.id,
        tenantId: detail.caseInfo.tenantId,
        actorId: user.id,
        actorRole: user.role,
        correlationId: req.correlationId!,
      });
      res.json({ case: updated });
    } catch (err) {
      next(err);
    }
  });

  // --- SCREENING MATCH RESOLUTION ---
  router.post('/cases/:id/screening/:matchId/resolve', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const detail = getCaseDetail(db, req.params.id, user.role === 'PLATFORM_OPERATOR' ? null : user.tenantId);
      if (!detail) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Case not found.' } });
        return;
      }

      const schema = z.object({
        outcome: z.enum(['CLEARED_MATCH', 'CONFIRMED_MATCH', 'MATCH_UNDER_REVIEW']),
        reason: z.string().min(5),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
        return;
      }

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE screening_matches
         SET outcome = ?, resolved_by = ?, resolution_reason = ?, resolved_at = ?
         WHERE id = ? AND case_id = ?`,
      ).run(parsed.data.outcome, user.id, parsed.data.reason, now, req.params.matchId, detail.caseInfo.id);

      // Update corresponding screening check state
      const openLeft = db
        .prepare(
          `SELECT COUNT(*) as cnt FROM screening_matches WHERE case_id = ? AND outcome IN ('POTENTIAL_MATCH','MATCH_UNDER_REVIEW','CONFIRMED_MATCH','UNAVAILABLE')`,
        )
        .get(detail.caseInfo.id) as { cnt: number };

      const confirmed = db
        .prepare(`SELECT COUNT(*) as cnt FROM screening_matches WHERE case_id = ? AND outcome = 'CONFIRMED_MATCH'`)
        .get(detail.caseInfo.id) as { cnt: number };

      const nextCheckState = confirmed.cnt > 0 ? 'FAILED' : openLeft.cnt === 0 ? 'PASSED' : 'REVIEW_REQUIRED';
      db.prepare(
        `UPDATE verification_checks SET state = ?, summary = ?, completed_at = ?
         WHERE case_id = ? AND check_type IN ('SANCTIONS_SCREENING', 'PEP_ADVERSE_MEDIA')`,
      ).run(
        nextCheckState,
        confirmed.cnt > 0
          ? `Confirmed watchlist match resolved by ${user.fullName}.`
          : openLeft.cnt === 0
            ? `All screening hits cleared with documented evidence by ${user.fullName}.`
            : 'Screening match still under review.',
        now,
        detail.caseInfo.id,
      );

      recordAuditEvent(db, {
        tenantId: detail.caseInfo.tenantId,
        caseId: detail.caseInfo.id,
        actorId: user.id,
        actorRole: user.role,
        eventCategory: 'AUDIT',
        action: `SCREENING_MATCH_${parsed.data.outcome}`,
        targetType: 'screening_match',
        targetId: req.params.matchId,
        correlationId: req.correlationId!,
        metadata: { reason: parsed.data.reason },
      });

      const updated = await evaluateCaseAndRecordDecision(db, {
        caseId: detail.caseInfo.id,
        tenantId: detail.caseInfo.tenantId,
        actorId: user.id,
        actorRole: user.role,
        correlationId: req.correlationId!,
      });

      res.json({ case: updated });
    } catch (err) {
      next(err);
    }
  });

  // --- COMPLIANCE OPERATOR MANUAL REVIEW DECISION ---
  router.post('/cases/:id/review', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const detail = getCaseDetail(db, req.params.id, user.role === 'PLATFORM_OPERATOR' ? null : user.tenantId);
      if (!detail) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Case not found.' } });
        return;
      }

      const schema = z.object({
        outcome: z.enum(['APPROVED', 'REJECTED', 'ACTION_REQUIRED', 'SUSPENDED']),
        notes: z.string().min(5),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
        return;
      }

      // Guard: Cannot approve if unresolved screening matches or confirmed sanctions match exist
      if (parsed.data.outcome === 'APPROVED') {
        const unresolved = detail.screeningMatches.filter(
          (m) =>
            m.outcome === 'POTENTIAL_MATCH' ||
            m.outcome === 'MATCH_UNDER_REVIEW' ||
            m.outcome === 'CONFIRMED_MATCH',
        );
        if (unresolved.length > 0) {
          res.status(409).json({
            error: {
              code: 'POLICY_GUARD_BLOCKED',
              message: 'Cannot approve case while potential or confirmed screening matches remain unresolved.',
            },
          });
          return;
        }
      }

      assertCaseStateTransition(detail.caseInfo.state, parsed.data.outcome);
      const now = new Date().toISOString();

      db.prepare(`UPDATE verification_cases SET state = ?, updated_at = ? WHERE id = ?`).run(
        parsed.data.outcome,
        now,
        detail.caseInfo.id,
      );

      const decId = `dec_${crypto.randomBytes(6).toString('hex')}`;
      db.prepare(
        `INSERT INTO verification_decisions
         (id, case_id, tenant_id, outcome, reason_codes_json, evidence_references_json, policy_pack_code, policy_version, rule_identifiers_json, risk_assessment_id, decided_by, is_automated, notes, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      ).run(
        decId,
        detail.caseInfo.id,
        detail.caseInfo.tenantId,
        parsed.data.outcome === 'SUSPENDED' ? 'RESTRICTED' : parsed.data.outcome,
        JSON.stringify([`MANUAL_COMPLIANCE_REVIEW_${parsed.data.outcome}`]),
        JSON.stringify(detail.checks.map((c) => `check:${c.id}:${c.state}`)),
        detail.policySnapshot.code,
        detail.policySnapshot.version,
        JSON.stringify(['RULE_HUMAN_COMPLIANCE_DECISION']),
        detail.riskAssessment?.id ?? 'none',
        user.id,
        parsed.data.notes,
        now,
      );

      recordAuditEvent(db, {
        tenantId: detail.caseInfo.tenantId,
        caseId: detail.caseInfo.id,
        actorId: user.id,
        actorRole: user.role,
        eventCategory: 'DECISION',
        action: `MANUAL_REVIEW_${parsed.data.outcome}`,
        targetType: 'verification_decision',
        targetId: decId,
        correlationId: req.correlationId!,
        metadata: { notes: parsed.data.notes },
      });

      await dispatchTenantWebhook(
        db,
        detail.caseInfo.tenantId,
        `case.${parsed.data.outcome.toLowerCase()}`,
        detail.caseInfo.id,
        {
          externalRef: detail.caseInfo.externalRef,
          state: parsed.data.outcome,
          reviewedBy: user.fullName,
        },
      );

      const updated = getCaseDetail(db, detail.caseInfo.id, detail.caseInfo.tenantId)!;
      res.json({ case: updated });
    } catch (err) {
      next(err);
    }
  });

  // --- CONTROLLED READ-ONLY AI AGENT INVESTIGATION ---
  router.post('/cases/:id/ai/investigate', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const detail = getCaseDetail(db, req.params.id, user.role === 'PLATFORM_OPERATOR' ? null : user.tenantId);
      if (!detail) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Case not found.' } });
        return;
      }

      const goal = String(
        req.body.goal ||
          'Investigate all identity, registry, UBO ownership, screening, and document discrepancies and recommend the next permitted workflow step.',
      );

      const run = await runControlledInvestigationAgent({
        db,
        tenantId: detail.caseInfo.tenantId,
        caseId: detail.caseInfo.id,
        goal,
      });

      recordAuditEvent(db, {
        tenantId: detail.caseInfo.tenantId,
        caseId: detail.caseInfo.id,
        actorId: user.id,
        actorRole: user.role,
        eventCategory: 'AUDIT',
        action: 'AI_AGENT_INVESTIGATION_EXECUTED',
        targetType: 'agent_run',
        targetId: run.id,
        correlationId: req.correlationId!,
        metadata: { status: run.status, toolCalls: run.toolCallsCount, promptInjection: run.promptInjectionDetected },
      });

      const updated = getCaseDetail(db, detail.caseInfo.id, detail.caseInfo.tenantId)!;
      res.json({ agentRun: run, case: updated });
    } catch (err) {
      next(err);
    }
  });

  // --- RAG COMPLIANCE KNOWLEDGE ---
  router.get('/rag/documents', (_req, res) => {
    const docs = db
      .prepare(
        `SELECT kd.*, (SELECT COUNT(*) FROM knowledge_chunks kc WHERE kc.document_id = kd.id) as chunk_count
         FROM knowledge_documents kd ORDER BY kd.effective_date DESC`,
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      documents: docs.map((d) => ({
        id: String(d.id),
        title: String(d.title),
        jurisdiction: String(d.jurisdiction),
        sourceType: d.source_type,
        version: String(d.version),
        effectiveDate: String(d.effective_date),
        approvalStatus: d.approval_status,
        policyId: d.policy_id ? String(d.policy_id) : undefined,
        sourceRef: String(d.source_ref),
        content: String(d.content),
        chunkCount: Number(d.chunk_count),
      })),
    });
  });

  router.post('/rag/documents', async (req: AuthedRequest, res, next) => {
    try {
      if (req.authUser!.role !== 'PLATFORM_OPERATOR') {
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Platform Operator access required.' } });
        return;
      }
      const schema = z.object({
        title: z.string().min(3),
        jurisdiction: z.string().min(2),
        sourceType: z.enum([
          'REGULATORY_PUBLICATION',
          'INTERNAL_PROCEDURE',
          'POLICY_GUIDANCE',
          'OPERATIONAL_MANUAL',
        ]),
        version: z.string().min(1),
        effectiveDate: z.string().min(8),
        sourceRef: z.string().min(2),
        content: z.string().min(20),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
        return;
      }

      const id = `kdoc_${crypto.randomBytes(5).toString('hex')}`;
      db.prepare(
        `INSERT INTO knowledge_documents (id, title, jurisdiction, source_type, version, effective_date, approval_status, source_ref, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?)`,
      ).run(
        id,
        parsed.data.title,
        parsed.data.jurisdiction.toUpperCase(),
        parsed.data.sourceType,
        parsed.data.version,
        parsed.data.effectiveDate,
        parsed.data.sourceRef,
        parsed.data.content,
        new Date().toISOString(),
      );

      const chunkCount = await indexKnowledgeDocument(db, id, parsed.data.content);
      res.status(201).json({ id, chunkCount });
    } catch (err) {
      next(err);
    }
  });

  router.post('/rag/query', async (req: AuthedRequest, res, next) => {
    try {
      const schema = z.object({
        query: z.string().min(3),
        jurisdiction: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
        return;
      }
      const result = await queryComplianceRag({
        db,
        tenantId: req.authUser!.tenantId ?? 'platform',
        query: parsed.data.query,
        jurisdiction: parsed.data.jurisdiction,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // --- API KEYS ---
  router.get('/api-keys', (req: AuthedRequest, res, next) => {
    try {
      const scopedTenant = resolveScopedTenantId(req, req.query.tenantId ? String(req.query.tenantId) : undefined);
      const rows = db
        .prepare(`SELECT * FROM api_keys WHERE (? IS NULL OR tenant_id = ?) ORDER BY created_at DESC`)
        .all(scopedTenant, scopedTenant) as Array<Record<string, unknown>>;

      res.json({
        apiKeys: rows.map((k) => ({
          id: String(k.id),
          tenantId: String(k.tenant_id),
          name: String(k.name),
          keyPrefix: String(k.key_prefix),
          scopes: JSON.parse(String(k.scopes_json)),
          revoked: Boolean(k.revoked),
          lastUsedAt: k.last_used_at ? String(k.last_used_at) : undefined,
          createdAt: String(k.created_at),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api-keys', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'COMPLIANCE_OPERATOR') {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Admin access required.' } });
      return;
    }
    const tenantId = user.role === 'PLATFORM_OPERATOR' ? String(req.body.tenantId || 'ten_finflow') : user.tenantId!;
    const name = String(req.body.name || 'Tenant Integration Key');
    const scopes = Array.isArray(req.body.scopes) ? req.body.scopes : ['cases:write', 'cases:read'];

    const rawSecret = `ak_live_${crypto.randomBytes(12).toString('hex')}`;
    const prefix = rawSecret.slice(0, 14);
    const hash = crypto.createHash('sha256').update(rawSecret).digest('hex');
    const id = `key_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO api_keys (id, tenant_id, name, key_prefix, key_hash, scopes_json, revoked, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
    ).run(id, tenantId, name, prefix, hash, JSON.stringify(scopes), now);

    recordAuditEvent(db, {
      tenantId,
      actorId: user.id,
      actorRole: user.role,
      eventCategory: 'SECURITY',
      action: 'API_KEY_CREATED',
      targetType: 'api_key',
      targetId: id,
      correlationId: req.correlationId!,
    });

    res.status(201).json({
      id,
      name,
      keyPrefix: prefix,
      plaintextSecretOnce: rawSecret,
      scopes,
      createdAt: now,
    });
  });

  router.post('/api-keys/:id/revoke', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'COMPLIANCE_OPERATOR') {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Admin access required.' } });
      return;
    }
    const keyRow = db.prepare(`SELECT tenant_id FROM api_keys WHERE id = ?`).get(req.params.id) as { tenant_id: string } | undefined;
    if (!keyRow) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API key not found.' } });
      return;
    }
    if (user.role !== 'PLATFORM_OPERATOR' && keyRow.tenant_id !== user.tenantId) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Cross-tenant key revocation denied.' } });
      return;
    }
    db.prepare(`UPDATE api_keys SET revoked = 1 WHERE id = ?`).run(req.params.id);
    res.json({ id: req.params.id, revoked: true });
  });

  // --- WEBHOOKS ---
  router.get('/webhooks', (req: AuthedRequest, res, next) => {
    try {
      const scopedTenant = resolveScopedTenantId(req, req.query.tenantId ? String(req.query.tenantId) : undefined);
      const endpoints = db
        .prepare(`SELECT * FROM webhook_endpoints WHERE (? IS NULL OR tenant_id = ?) ORDER BY created_at DESC`)
        .all(scopedTenant, scopedTenant) as Array<Record<string, unknown>>;

      const deliveries = db
        .prepare(`SELECT * FROM webhook_deliveries WHERE (? IS NULL OR tenant_id = ?) ORDER BY created_at DESC LIMIT 30`)
        .all(scopedTenant, scopedTenant) as Array<Record<string, unknown>>;

      res.json({
        endpoints: endpoints.map((e) => ({
          id: String(e.id),
          tenantId: String(e.tenant_id),
          url: String(e.url),
          events: JSON.parse(String(e.events_json)),
          active: Boolean(e.active),
          secretPrefix: String(e.secret_prefix),
          createdAt: String(e.created_at),
        })),
        deliveries: deliveries.map((d) => ({
          id: String(d.id),
          endpointId: String(d.endpoint_id),
          tenantId: String(d.tenant_id),
          eventId: String(d.event_id),
          eventType: String(d.event_type),
          caseId: String(d.case_id),
          status: d.status,
          httpStatus: Number(d.http_status),
          signatureHeader: String(d.signature_header),
          payloadJson: JSON.parse(String(d.payload_json)),
          attempts: Number(d.attempts),
          createdAt: String(d.created_at),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/webhooks', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'COMPLIANCE_OPERATOR') {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Admin access required.' } });
      return;
    }
    const tenantId = user.role === 'PLATFORM_OPERATOR' ? String(req.body.tenantId || 'ten_finflow') : user.tenantId!;
    const url = String(req.body.url || '');
    if (!url.startsWith('https://')) {
      res.status(400).json({ error: { code: 'INVALID_URL', message: 'Webhook URL must use HTTPS.' } });
      return;
    }
    const events = Array.isArray(req.body.events) ? req.body.events : ['*'];
    const secret = `whsec_${crypto.randomBytes(12).toString('hex')}`;
    const id = `wh_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO webhook_endpoints (id, tenant_id, url, events_json, secret_hash, secret_prefix, signing_secret, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(
      id,
      tenantId,
      url,
      JSON.stringify(events),
      crypto.createHash('sha256').update(secret).digest('hex'),
      secret.slice(0, 10),
      secret,
      now,
    );

    res.status(201).json({ id, url, events, secretOnce: secret, createdAt: now });
  });

  router.post('/webhooks/test', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const tenantId = user.role === 'PLATFORM_OPERATOR' ? String(req.body.tenantId || 'ten_finflow') : user.tenantId!;
      const count = await dispatchTenantWebhook(db, tenantId, 'case.test_ping', 'case_test', {
        message: 'Signed webhook verification test event',
      });
      res.json({ dispatchedCount: count });
    } catch (err) {
      next(err);
    }
  });

  // --- AUDIT EVENTS, ANALYTICS & AI EVALUATIONS ---
  router.get('/audit-events', (req: AuthedRequest, res, next) => {
    try {
      const scopedTenant = resolveScopedTenantId(req, req.query.tenantId ? String(req.query.tenantId) : undefined);
      const rows = db
        .prepare(`SELECT * FROM audit_events WHERE (? IS NULL OR tenant_id = ?) ORDER BY created_at DESC LIMIT 100`)
        .all(scopedTenant, scopedTenant) as Array<Record<string, unknown>>;

      res.json({
        events: rows.map((a) => ({
          id: String(a.id),
          tenantId: String(a.tenant_id),
          caseId: a.case_id ? String(a.case_id) : undefined,
          actorId: String(a.actor_id),
          actorRole: String(a.actor_role),
          eventCategory: a.event_category,
          action: String(a.action),
          targetType: String(a.target_type),
          targetId: String(a.target_id),
          correlationId: String(a.correlation_id),
          metadataJson: JSON.parse(String(a.metadata_json || '{}')),
          createdAt: String(a.created_at),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/analytics', (req: AuthedRequest, res, next) => {
    try {
      const scopedTenant = resolveScopedTenantId(req, req.query.tenantId ? String(req.query.tenantId) : undefined);
      const cases = listCasesForTenant(db, scopedTenant);
      const byState: Record<string, number> = {};
      for (const c of cases) {
        byState[c.state] = (byState[c.state] ?? 0) + 1;
      }

      const aiStats = db
        .prepare(
          `SELECT COUNT(*) as total_tasks,
                  COALESCE(SUM(token_usage), 0) as total_tokens,
                  COALESCE(SUM(estimated_cost_usd), 0) as total_cost,
                  SUM(CASE WHEN status = 'FAILED' OR status = 'VALIDATION_FAILED' THEN 1 ELSE 0 END) as failed_tasks
           FROM ai_tasks WHERE (? IS NULL OR tenant_id = ?)`,
        )
        .get(scopedTenant, scopedTenant) as Record<string, unknown>;

      const whStats = db
        .prepare(
          `SELECT COUNT(*) as total, SUM(CASE WHEN status = 'DELIVERED' THEN 1 ELSE 0 END) as delivered
           FROM webhook_deliveries WHERE (? IS NULL OR tenant_id = ?)`,
        )
        .get(scopedTenant, scopedTenant) as Record<string, unknown>;

      res.json({
        totalCases: cases.length,
        byState,
        approvedRatePercent: cases.length
          ? Number((((byState.APPROVED ?? 0) / cases.length) * 100).toFixed(1))
          : 0,
        pendingReviewCount: byState.PENDING_REVIEW ?? 0,
        aiTotalTasks: Number(aiStats.total_tasks ?? 0),
        aiTotalTokens: Number(aiStats.total_tokens ?? 0),
        aiEstimatedCostUsd: Number(Number(aiStats.total_cost ?? 0).toFixed(4)),
        aiFailedTasks: Number(aiStats.failed_tasks ?? 0),
        webhookTotal: Number(whStats.total ?? 0),
        webhookDelivered: Number(whStats.delivered ?? 0),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/ai-evaluations', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM ai_evaluations ORDER BY id ASC`).all() as Array<Record<string, unknown>>;
    res.json({
      evaluations: rows.map((e) => ({
        id: String(e.id),
        name: String(e.name),
        category: e.category,
        passed: Boolean(e.passed),
        deterministicScore: Number(e.deterministic_score),
        notes: String(e.notes),
        lastRunAt: String(e.last_run_at),
      })),
    });
  });

  router.post('/ai-evaluations/run', (req: AuthedRequest, res) => {
    if (req.authUser!.role !== 'PLATFORM_OPERATOR') {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Platform Operator access required.' } });
      return;
    }
    const evaluations = runDeterministicAiEvaluationSuite(db);
    res.json({ evaluations });
  });

  // Error Handler
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof InvalidStateTransitionError) {
      res.status(409).json({ error: { code: 'INVALID_STATE_TRANSITION', message: err.message } });
      return;
    }
    if (err && typeof err === 'object' && 'statusCode' in err) {
      const code = Number((err as { statusCode: number }).statusCode);
      res.status(code).json({
        error: {
          code: code === 403 ? 'FORBIDDEN' : 'REQUEST_ERROR',
          message: err instanceof Error ? err.message : 'Request failed',
        },
      });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Internal Server Error';
    console.error('[API v1 Error]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: msg } });
  });

  return router;
}
