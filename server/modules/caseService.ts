import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AuditEventDTO,
  BusinessEntityDTO,
  CaseState,
  CheckState,
  CheckType,
  DecisionOutcome,
  PolicyPackDTO,
  RiskAssessmentDTO,
  ScreeningMatchDTO,
  ScreeningOutcome,
  VerificationCaseDetailDTO,
  VerificationCaseSummaryDTO,
  VerificationCheckDTO,
  VerificationDecisionDTO,
  VerificationDocumentDTO,
  VerificationSubjectDTO,
} from '../../src/shared/types.js';
import { assertCaseStateTransition, assertCheckStateTransition } from './stateMachine.js';
import { computeOwnershipAndUbos } from './ownershipEngine.js';
import { resolvePolicyForCase } from './policyEngine.js';
import {
  MockBusinessRegistryAdapter,
  MockIdentityVerificationAdapter,
  MockSanctionsAndPepAdapter,
  executeWithResilience,
  getProviderLabelForCheck,
} from './providers.js';
import {
  calculateRiskAssessment,
  evaluateDeterministicDecision,
} from './riskAndDecisionEngine.js';
import { dispatchTenantWebhook } from './webhooks.js';

export const PRIVATE_STORAGE_DIR = path.resolve(process.cwd(), 'storage', 'private_docs');

export function ensurePrivateStorageDir(): void {
  fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
}

export function recordAuditEvent(
  db: DatabaseSync,
  params: {
    tenantId: string;
    caseId?: string | null;
    actorId: string;
    actorRole: string;
    eventCategory: 'AUDIT' | 'DECISION' | 'DATA_ACCESS' | 'SECURITY';
    action: string;
    targetType: string;
    targetId: string;
    correlationId: string;
    metadata?: Record<string, unknown>;
  },
): void {
  db.prepare(
    `INSERT INTO audit_events
     (id, tenant_id, case_id, actor_id, actor_role, event_category, action, target_type, target_id, correlation_id, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `aud_${crypto.randomBytes(6).toString('hex')}`,
    params.tenantId,
    params.caseId ?? null,
    params.actorId,
    params.actorRole,
    params.eventCategory,
    params.action,
    params.targetType,
    params.targetId,
    params.correlationId,
    JSON.stringify(params.metadata ?? {}),
    new Date().toISOString(),
  );
}

export function listCasesForTenant(
  db: DatabaseSync,
  tenantId: string | null,
  filters?: { state?: string; jurisdiction?: string; caseType?: string; search?: string },
): VerificationCaseSummaryDTO[] {
  const rows = db
    .prepare(
      `SELECT c.*,
        (SELECT r.level FROM risk_assessments r WHERE r.case_id = c.id ORDER BY r.calculated_at DESC LIMIT 1) as risk_level,
        (SELECT r.score FROM risk_assessments r WHERE r.case_id = c.id ORDER BY r.calculated_at DESC LIMIT 1) as risk_score,
        (SELECT d.outcome FROM verification_decisions d WHERE d.case_id = c.id ORDER BY d.decided_at DESC LIMIT 1) as latest_decision,
        (SELECT COUNT(*) FROM screening_matches m WHERE m.case_id = c.id AND m.outcome IN ('POTENTIAL_MATCH','MATCH_UNDER_REVIEW','UNAVAILABLE')) as open_matches,
        (SELECT COUNT(*) FROM verification_checks k WHERE k.case_id = c.id AND k.state = 'PASSED') as checks_passed,
        (SELECT COUNT(*) FROM verification_checks k WHERE k.case_id = c.id) as checks_total
       FROM verification_cases c
       WHERE (? IS NULL OR c.tenant_id = ?)
         AND (? IS NULL OR c.state = ?)
         AND (? IS NULL OR c.jurisdiction = ?)
         AND (? IS NULL OR c.case_type = ?)
       ORDER BY c.updated_at DESC`,
    )
    .all(
      tenantId,
      tenantId,
      filters?.state || null,
      filters?.state || null,
      filters?.jurisdiction || null,
      filters?.jurisdiction || null,
      filters?.caseType || null,
      filters?.caseType || null,
    ) as Array<Record<string, unknown>>;

  const mapped: VerificationCaseSummaryDTO[] = rows.map((r) => ({
    id: String(r.id),
    tenantId: String(r.tenant_id),
    externalRef: String(r.external_ref),
    caseType: r.case_type as 'KYB' | 'KYC',
    state: r.state as CaseState,
    jurisdiction: String(r.jurisdiction),
    subjectTitle: String(r.subject_title),
    policyPackCode: String(r.policy_pack_code),
    policyVersion: String(r.policy_version),
    riskLevel: r.risk_level ? (String(r.risk_level) as 'LOW' | 'MEDIUM' | 'HIGH') : undefined,
    riskScore: r.risk_score !== null && r.risk_score !== undefined ? Number(r.risk_score) : undefined,
    latestDecision: r.latest_decision
      ? (String(r.latest_decision) as DecisionOutcome)
      : undefined,
    openMatchesCount: Number(r.open_matches ?? 0),
    checksPassed: Number(r.checks_passed ?? 0),
    checksTotal: Number(r.checks_total ?? 0),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));

  if (filters?.search) {
    const q = filters.search.toLowerCase();
    return mapped.filter(
      (c) =>
        c.subjectTitle.toLowerCase().includes(q) ||
        c.externalRef.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q),
    );
  }
  return mapped;
}

export function getCaseDetail(
  db: DatabaseSync,
  caseId: string,
  tenantId: string | null,
): VerificationCaseDetailDTO | null {
  const c = db
    .prepare(`SELECT * FROM verification_cases WHERE id = ?`)
    .get(caseId) as Record<string, unknown> | undefined;

  if (!c) return null;
  if (tenantId !== null && String(c.tenant_id) !== tenantId) {
    return null;
  }

  const caseTenantId = String(c.tenant_id);
  const policySnapshot = JSON.parse(String(c.policy_snapshot_json)) as PolicyPackDTO;

  const beRow = db
    .prepare(`SELECT * FROM business_entities WHERE case_id = ?`)
    .get(caseId) as Record<string, unknown> | undefined;

  const businessEntity: BusinessEntityDTO | null = beRow
    ? {
        id: String(beRow.id),
        caseId: String(beRow.case_id),
        legalName: String(beRow.legal_name),
        registrationNumber: String(beRow.registration_number),
        incorporationCountry: String(beRow.incorporation_country),
        legalForm: String(beRow.legal_form),
        registeredAddress: String(beRow.registered_address),
        operatingCountries: JSON.parse(String(beRow.operating_countries_json)),
        businessActivity: String(beRow.business_activity),
        industryRiskCode: String(beRow.industry_risk_code),
        registryIdentifier: beRow.registry_identifier ? String(beRow.registry_identifier) : undefined,
        expectedSaasUse: beRow.expected_saas_use ? String(beRow.expected_saas_use) : undefined,
        registryVerifiedStatus: beRow.registry_verified_status as BusinessEntityDTO['registryVerifiedStatus'],
        registrySnapshotJson: beRow.registry_snapshot_json
          ? JSON.parse(String(beRow.registry_snapshot_json))
          : null,
      }
    : null;

  const subjectRows = db
    .prepare(`SELECT * FROM verification_subjects WHERE case_id = ?`)
    .all(caseId) as Array<Record<string, unknown>>;

  const subjects: VerificationSubjectDTO[] = subjectRows.map((s) => ({
    id: String(s.id),
    caseId: String(s.case_id),
    subjectType: s.subject_type as VerificationSubjectDTO['subjectType'],
    fullName: String(s.full_name),
    dateOfBirth: s.date_of_birth ? String(s.date_of_birth) : undefined,
    nationality: s.nationality ? String(s.nationality) : undefined,
    residentialAddress: s.residential_address ? String(s.residential_address) : undefined,
    idDocumentType: s.id_document_type ? String(s.id_document_type) : undefined,
    idDocumentNumberMasked: s.id_document_number_masked
      ? String(s.id_document_number_masked)
      : undefined,
    idExpiryDate: s.id_expiry_date ? String(s.id_expiry_date) : undefined,
    email: s.email ? String(s.email) : undefined,
    isAuthorizedRepresentative: Boolean(s.is_authorized_representative),
    authorityVerified: Boolean(s.authority_verified),
  }));

  const nodeRows = db
    .prepare(`SELECT * FROM ownership_nodes WHERE case_id = ?`)
    .all(caseId) as Array<Record<string, unknown>>;
  const edgeRows = db
    .prepare(`SELECT * FROM ownership_edges WHERE case_id = ?`)
    .all(caseId) as Array<Record<string, unknown>>;

  const ownershipNodes = nodeRows.map((n) => ({
    id: String(n.id),
    caseId: String(n.case_id),
    nodeType: n.node_type as 'TARGET_COMPANY' | 'INTERMEDIATE_ENTITY' | 'INDIVIDUAL',
    name: String(n.name),
    jurisdiction: String(n.jurisdiction),
    registrationOrId: n.registration_or_id ? String(n.registration_or_id) : undefined,
    isDirector: Boolean(n.is_director),
    isAuthorizedRep: Boolean(n.is_authorized_rep),
  }));

  const ownershipEdges = edgeRows.map((e) => ({
    id: String(e.id),
    caseId: String(e.case_id),
    sourceNodeId: String(e.source_node_id),
    targetNodeId: String(e.target_node_id),
    ownershipPercent: Number(e.ownership_percent),
    votingRightsPercent: Number(e.voting_rights_percent),
    controlType: e.control_type as 'EQUITY' | 'VOTING_CONTROL' | 'BOARD_APPOINTMENT' | 'SENIOR_MANAGING_OFFICIAL',
    evidenceRef: e.evidence_ref ? String(e.evidence_ref) : undefined,
    validFrom: String(e.valid_from),
  }));

  const computedUbos = computeOwnershipAndUbos(
    ownershipNodes,
    ownershipEdges,
    policySnapshot.uboThresholdPercent,
  );

  const checkRows = db
    .prepare(`SELECT * FROM verification_checks WHERE case_id = ?`)
    .all(caseId) as Array<Record<string, unknown>>;
  const checks: VerificationCheckDTO[] = checkRows.map((k) => ({
    id: String(k.id),
    caseId: String(k.case_id),
    checkType: k.check_type as CheckType,
    providerId: String(k.provider_id),
    providerName: String(k.provider_name),
    isSimulatedProvider: Boolean(k.is_simulated_provider),
    state: k.state as CheckState,
    mandatory: Boolean(k.mandatory),
    attemptCount: Number(k.attempt_count),
    summary: String(k.summary),
    evidenceJson: JSON.parse(String(k.evidence_json || '{}')),
    startedAt: k.started_at ? String(k.started_at) : undefined,
    completedAt: k.completed_at ? String(k.completed_at) : undefined,
    errorCode: k.error_code ? String(k.error_code) : undefined,
  }));

  const docRows = db
    .prepare(`SELECT * FROM verification_documents WHERE case_id = ? ORDER BY uploaded_at DESC`)
    .all(caseId) as Array<Record<string, unknown>>;
  const documents: VerificationDocumentDTO[] = docRows.map((d) => ({
    id: String(d.id),
    caseId: String(d.case_id),
    subjectId: d.subject_id ? String(d.subject_id) : undefined,
    documentType: String(d.document_type),
    originalFilename: String(d.original_filename),
    mimeType: String(d.mime_type),
    sizeBytes: Number(d.size_bytes),
    sha256Hash: String(d.sha256_hash),
    malwareScanStatus: d.malware_scan_status as 'CLEAN' | 'PENDING' | 'FLAGGED',
    classification: String(d.classification),
    extractedFieldsJson: d.extracted_fields_json
      ? JSON.parse(String(d.extracted_fields_json))
      : null,
    discrepanciesJson: d.discrepancies_json
      ? JSON.parse(String(d.discrepancies_json))
      : null,
    aiTaskId: d.ai_task_id ? String(d.ai_task_id) : undefined,
    aiModel: d.ai_model ? String(d.ai_model) : undefined,
    aiPromptVersion: d.ai_prompt_version ? String(d.ai_prompt_version) : undefined,
    uploadedAt: String(d.uploaded_at),
  }));

  const matchRows = db
    .prepare(`SELECT * FROM screening_matches WHERE case_id = ?`)
    .all(caseId) as Array<Record<string, unknown>>;
  const screeningMatches: ScreeningMatchDTO[] = matchRows.map((m) => ({
    id: String(m.id),
    caseId: String(m.case_id),
    subjectName: String(m.subject_name),
    subjectType: m.subject_type as 'BUSINESS' | 'INDIVIDUAL',
    listCategory: m.list_category as ScreeningMatchDTO['listCategory'],
    sourceName: String(m.source_name),
    matchedName: String(m.matched_name),
    matchScore: Number(m.match_score),
    outcome: m.outcome as ScreeningOutcome,
    matchingAttributes: JSON.parse(String(m.matching_attributes_json)),
    conflictingAttributes: JSON.parse(String(m.conflicting_attributes_json)),
    evidenceSummary: String(m.evidence_summary),
    providerId: String(m.provider_id),
    isSimulatedProvider: Boolean(m.is_simulated_provider),
    resolvedBy: m.resolved_by ? String(m.resolved_by) : undefined,
    resolutionReason: m.resolution_reason ? String(m.resolution_reason) : undefined,
    resolvedAt: m.resolved_at ? String(m.resolved_at) : undefined,
  }));

  const riskRow = db
    .prepare(`SELECT * FROM risk_assessments WHERE case_id = ? ORDER BY calculated_at DESC LIMIT 1`)
    .get(caseId) as Record<string, unknown> | undefined;
  const riskAssessment: RiskAssessmentDTO | null = riskRow
    ? {
        id: String(riskRow.id),
        caseId: String(riskRow.case_id),
        score: Number(riskRow.score),
        level: riskRow.level as 'LOW' | 'MEDIUM' | 'HIGH',
        factors: JSON.parse(String(riskRow.factors_json)),
        calculatedAt: String(riskRow.calculated_at),
      }
    : null;

  const decRows = db
    .prepare(`SELECT * FROM verification_decisions WHERE case_id = ? ORDER BY decided_at DESC`)
    .all(caseId) as Array<Record<string, unknown>>;
  const decisions: VerificationDecisionDTO[] = decRows.map((d) => ({
    id: String(d.id),
    caseId: String(d.case_id),
    outcome: d.outcome as DecisionOutcome,
    reasonCodes: JSON.parse(String(d.reason_codes_json)),
    evidenceReferences: JSON.parse(String(d.evidence_references_json)),
    policyPackCode: String(d.policy_pack_code),
    policyVersion: String(d.policy_version),
    ruleIdentifiers: JSON.parse(String(d.rule_identifiers_json)),
    riskAssessmentId: String(d.risk_assessment_id),
    decidedBy: String(d.decided_by),
    isAutomated: Boolean(d.is_automated),
    notes: d.notes ? String(d.notes) : undefined,
    decidedAt: String(d.decided_at),
  }));

  const auditRows = db
    .prepare(`SELECT * FROM audit_events WHERE case_id = ? ORDER BY created_at DESC LIMIT 50`)
    .all(caseId) as Array<Record<string, unknown>>;
  const auditEvents: AuditEventDTO[] = auditRows.map((a) => ({
    id: String(a.id),
    tenantId: String(a.tenant_id),
    caseId: a.case_id ? String(a.case_id) : undefined,
    actorId: String(a.actor_id),
    actorRole: String(a.actor_role),
    eventCategory: a.event_category as AuditEventDTO['eventCategory'],
    action: String(a.action),
    targetType: String(a.target_type),
    targetId: String(a.target_id),
    correlationId: String(a.correlation_id),
    metadataJson: JSON.parse(String(a.metadata_json || '{}')),
    createdAt: String(a.created_at),
  }));

  const agentRows = db
    .prepare(`SELECT * FROM agent_runs WHERE case_id = ? ORDER BY created_at DESC`)
    .all(caseId) as Array<Record<string, unknown>>;
  const agentRuns = agentRows.map((ar) => {
    const tcRows = db
      .prepare(`SELECT * FROM agent_tool_calls WHERE agent_run_id = ? ORDER BY created_at ASC`)
      .all(String(ar.id)) as Array<Record<string, unknown>>;
    return {
      id: String(ar.id),
      tenantId: String(ar.tenant_id),
      caseId: String(ar.case_id),
      goal: String(ar.goal),
      status: ar.status as 'COMPLETED' | 'BLOCKED' | 'FAILED' | 'BUDGET_EXCEEDED',
      modelName: String(ar.model_name),
      toolCallsCount: Number(ar.tool_calls_count),
      maxToolCalls: Number(ar.max_tool_calls),
      totalTokens: Number(ar.total_tokens),
      summaryReport: String(ar.summary_report),
      recommendedNextAction: String(ar.recommended_next_action),
      citations: JSON.parse(String(ar.citations_json)),
      promptInjectionDetected: Boolean(ar.prompt_injection_detected),
      toolCalls: tcRows.map((tc) => ({
        id: String(tc.id),
        toolName: String(tc.tool_name),
        inputJson: JSON.parse(String(tc.input_json)),
        outputSummary: String(tc.output_summary),
        allowed: Boolean(tc.allowed),
        durationMs: Number(tc.duration_ms),
        createdAt: String(tc.created_at),
      })),
      createdAt: String(ar.created_at),
    };
  });

  const aiTaskRows = db
    .prepare(`SELECT * FROM ai_tasks WHERE case_id = ? ORDER BY created_at DESC`)
    .all(caseId) as Array<Record<string, unknown>>;
  const aiTasks = aiTaskRows.map((t) => ({
    id: String(t.id),
    tenantId: String(t.tenant_id),
    caseId: t.case_id ? String(t.case_id) : undefined,
    taskType: String(t.task_type),
    modelProvider: String(t.model_provider),
    modelName: String(t.model_name),
    promptVersion: String(t.prompt_version),
    schemaVersion: String(t.schema_version),
    status: t.status as 'PENDING' | 'COMPLETED' | 'FAILED' | 'VALIDATION_FAILED',
    tokenUsage: Number(t.token_usage),
    estimatedCostUsd: Number(t.estimated_cost_usd),
    outputJson: t.output_json ? JSON.parse(String(t.output_json)) : null,
    errorMessage: t.error_message ? String(t.error_message) : undefined,
    createdAt: String(t.created_at),
    completedAt: t.completed_at ? String(t.completed_at) : undefined,
  }));

  const summary: VerificationCaseSummaryDTO = {
    id: String(c.id),
    tenantId: caseTenantId,
    externalRef: String(c.external_ref),
    caseType: c.case_type as 'KYB' | 'KYC',
    state: c.state as CaseState,
    jurisdiction: String(c.jurisdiction),
    subjectTitle: String(c.subject_title),
    policyPackCode: String(c.policy_pack_code),
    policyVersion: String(c.policy_version),
    riskLevel: riskAssessment?.level,
    riskScore: riskAssessment?.score,
    latestDecision: decisions[0]?.outcome,
    openMatchesCount: screeningMatches.filter(
      (m) => m.outcome === 'POTENTIAL_MATCH' || m.outcome === 'MATCH_UNDER_REVIEW' || m.outcome === 'UNAVAILABLE',
    ).length,
    checksPassed: checks.filter((k) => k.state === 'PASSED').length,
    checksTotal: checks.length,
    createdAt: String(c.created_at),
    updatedAt: String(c.updated_at),
  };

  return {
    caseInfo: summary,
    policySnapshot,
    businessEntity,
    subjects,
    ownershipNodes,
    ownershipEdges,
    computedUbos,
    checks,
    documents,
    screeningMatches,
    riskAssessment,
    decisions,
    auditEvents,
    agentRuns,
    aiTasks,
  };
}

export function createVerificationCase(
  db: DatabaseSync,
  params: {
    tenantId: string;
    externalRef: string;
    caseType: 'KYB' | 'KYC';
    jurisdiction: string;
    subjectTitle: string;
    actorId: string;
    actorRole: string;
    correlationId: string;
  },
): VerificationCaseDetailDTO {
  const tenantRow = db
    .prepare(`SELECT * FROM tenants WHERE id = ?`)
    .get(params.tenantId) as Record<string, unknown> | undefined;

  if (!tenantRow) {
    throw new Error('Tenant not found');
  }

  const policy = resolvePolicyForCase(
    db,
    params.jurisdiction,
    params.caseType,
    String(tenantRow.settings_json ?? '{}'),
  );

  const caseId = `case_${crypto.randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO verification_cases
     (id, tenant_id, external_ref, case_type, state, jurisdiction, subject_title, policy_pack_id, policy_pack_code, policy_version, policy_snapshot_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'COLLECTING_DATA', ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    caseId,
    params.tenantId,
    params.externalRef,
    params.caseType,
    params.jurisdiction,
    params.subjectTitle,
    policy.id,
    policy.code,
    policy.version,
    JSON.stringify(policy),
    now,
    now,
  );

  // Materialize required checks from resolved policy snapshot
  const checkStmt = db.prepare(
    `INSERT INTO verification_checks
     (id, case_id, tenant_id, check_type, provider_id, provider_name, is_simulated_provider, state, mandatory, attempt_count, summary, evidence_json)
     VALUES (?, ?, ?, ?, ?, ?, 1, 'PENDING', 1, 0, 'Awaiting case submission', '{}')`,
  );

  for (const checkType of policy.requiredChecks) {
    const prov = getProviderLabelForCheck(checkType);
    checkStmt.run(
      `chk_${crypto.randomBytes(6).toString('hex')}`,
      caseId,
      params.tenantId,
      checkType,
      prov.providerId,
      prov.providerName,
    );
  }

  recordAuditEvent(db, {
    tenantId: params.tenantId,
    caseId,
    actorId: params.actorId,
    actorRole: params.actorRole,
    eventCategory: 'AUDIT',
    action: 'CASE_CREATED',
    targetType: 'verification_case',
    targetId: caseId,
    correlationId: params.correlationId,
    metadata: {
      policyPackCode: policy.code,
      policyVersion: policy.version,
      jurisdiction: params.jurisdiction,
    },
  });

  return getCaseDetail(db, caseId, params.tenantId)!;
}

export async function submitAndVerifyCase(
  db: DatabaseSync,
  params: {
    caseId: string;
    tenantId: string;
    actorId: string;
    actorRole: string;
    correlationId: string;
  },
): Promise<VerificationCaseDetailDTO> {
  const detail = getCaseDetail(db, params.caseId, params.tenantId);
  if (!detail) throw new Error('Case not found');

  const currentState = detail.caseInfo.state;
  if (
    currentState === 'CREATED' ||
    currentState === 'COLLECTING_DATA' ||
    currentState === 'ACTION_REQUIRED'
  ) {
    assertCaseStateTransition(currentState, 'READY_FOR_VERIFICATION');
    assertCaseStateTransition('READY_FOR_VERIFICATION', 'VERIFYING');
  } else if (
    currentState === 'READY_FOR_VERIFICATION' ||
    currentState === 'PENDING_REVIEW' ||
    currentState === 'APPROVED' ||
    currentState === 'REJECTED'
  ) {
    assertCaseStateTransition(currentState, 'VERIFYING');
  } else {
    assertCaseStateTransition(currentState, 'VERIFYING');
  }

  const now = new Date().toISOString();
  db.prepare(`UPDATE verification_cases SET state = 'VERIFYING', updated_at = ? WHERE id = ?`).run(
    now,
    params.caseId,
  );

  const registryAdapter = new MockBusinessRegistryAdapter();
  const identityAdapter = new MockIdentityVerificationAdapter();
  const screeningAdapter = new MockSanctionsAndPepAdapter();

  for (const check of detail.checks) {
    const startTs = new Date().toISOString();
    assertCheckStateTransition(check.state, 'RUNNING');
    db.prepare(`UPDATE verification_checks SET state = 'RUNNING', started_at = ? WHERE id = ?`).run(
      startTs,
      check.id,
    );

    if (check.checkType === 'BUSINESS_REGISTRY' && detail.businessEntity) {
      const res = await executeWithResilience(db, registryAdapter.id, () =>
        registryAdapter.lookupCompany(detail.businessEntity!),
      );
      if (!res.ok) {
        db.prepare(
          `UPDATE verification_checks SET state = 'UNAVAILABLE', attempt_count = attempt_count + ?, summary = ?, error_code = ?, completed_at = ? WHERE id = ?`,
        ).run(
          res.attempts,
          'Company registry provider unavailable/timed out. Entity NOT classified as fraudulent; queued for retry or review.',
          res.error,
          new Date().toISOString(),
          check.id,
        );
        db.prepare(
          `UPDATE business_entities SET registry_verified_status = 'UNAVAILABLE' WHERE case_id = ?`,
        ).run(params.caseId);
      } else {
        const regStatus = String(res.value.evidence.status ?? 'ACTIVE');
        db.prepare(
          `UPDATE verification_checks SET state = ?, attempt_count = attempt_count + ?, summary = ?, evidence_json = ?, completed_at = ?, error_code = NULL WHERE id = ?`,
        ).run(
          res.value.state,
          res.attempts,
          res.value.summary,
          JSON.stringify(res.value.evidence),
          new Date().toISOString(),
          check.id,
        );
        db.prepare(
          `UPDATE business_entities SET registry_verified_status = ?, registry_snapshot_json = ? WHERE case_id = ?`,
        ).run(regStatus, JSON.stringify(res.value.evidence), params.caseId);
      }
    } else if (
      check.checkType === 'IDENTITY_VERIFICATION' ||
      check.checkType === 'DOCUMENT_AUTHENTICITY'
    ) {
      const primarySubject = detail.subjects[0];
      if (!primarySubject) {
        db.prepare(
          `UPDATE verification_checks SET state = 'REVIEW_REQUIRED', attempt_count = attempt_count + 1, summary = 'No individual or representative subject attached to case.', completed_at = ? WHERE id = ?`,
        ).run(new Date().toISOString(), check.id);
      } else {
        const res = await executeWithResilience(db, identityAdapter.id, () =>
          identityAdapter.verifyIndividual(primarySubject),
        );
        if (!res.ok) {
          db.prepare(
            `UPDATE verification_checks SET state = 'UNAVAILABLE', attempt_count = attempt_count + ?, summary = ?, error_code = ?, completed_at = ? WHERE id = ?`,
          ).run(
            res.attempts,
            'Identity verification provider unavailable/timed out.',
            res.error,
            new Date().toISOString(),
            check.id,
          );
        } else {
          db.prepare(
            `UPDATE verification_checks SET state = ?, attempt_count = attempt_count + ?, summary = ?, evidence_json = ?, completed_at = ?, error_code = NULL WHERE id = ?`,
          ).run(
            res.value.state,
            res.attempts,
            res.value.summary,
            JSON.stringify(res.value.evidence),
            new Date().toISOString(),
            check.id,
          );
        }
      }
    } else if (
      check.checkType === 'SANCTIONS_SCREENING' ||
      check.checkType === 'PEP_ADVERSE_MEDIA'
    ) {
      const res = await executeWithResilience(db, screeningAdapter.id, () =>
        screeningAdapter.screenSubjects(detail.businessEntity, detail.subjects),
      );
      if (!res.ok) {
        db.prepare(
          `UPDATE verification_checks SET state = 'UNAVAILABLE', attempt_count = attempt_count + ?, summary = ?, error_code = ?, completed_at = ? WHERE id = ?`,
        ).run(
          res.attempts,
          'Screening provider unavailable/timed out. Cannot approve without screening completion.',
          res.error,
          new Date().toISOString(),
          check.id,
        );
      } else {
        // Insert any new hits if not already present for subject+category
        for (const hit of res.value.hits) {
          const existing = db
            .prepare(
              `SELECT id FROM screening_matches WHERE case_id = ? AND subject_name = ? AND list_category = ?`,
            )
            .get(params.caseId, hit.subjectName, hit.listCategory);
          if (!existing) {
            db.prepare(
              `INSERT INTO screening_matches
               (id, case_id, tenant_id, subject_name, subject_type, list_category, source_name, matched_name, match_score, outcome, matching_attributes_json, conflicting_attributes_json, evidence_summary, provider_id, is_simulated_provider)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            ).run(
              `scr_${crypto.randomBytes(6).toString('hex')}`,
              params.caseId,
              params.tenantId,
              hit.subjectName,
              hit.subjectType,
              hit.listCategory,
              hit.sourceName,
              hit.matchedName,
              hit.matchScore,
              hit.outcome,
              JSON.stringify(hit.matchingAttributes),
              JSON.stringify(hit.conflictingAttributes),
              hit.evidenceSummary,
              hit.providerId,
            );
          }
        }
        // Check if existing matches in DB have all been cleared
        const openMatches = db
          .prepare(
            `SELECT COUNT(*) as cnt FROM screening_matches WHERE case_id = ? AND outcome IN ('POTENTIAL_MATCH','MATCH_UNDER_REVIEW','CONFIRMED_MATCH','UNAVAILABLE')`,
          )
          .get(params.caseId) as { cnt: number };

        const effectiveState: CheckState =
          openMatches.cnt > 0 ? 'REVIEW_REQUIRED' : res.value.state;

        db.prepare(
          `UPDATE verification_checks SET state = ?, attempt_count = attempt_count + ?, summary = ?, evidence_json = ?, completed_at = ?, error_code = NULL WHERE id = ?`,
        ).run(
          effectiveState,
          res.attempts,
          res.value.summary,
          JSON.stringify({ hitsDetected: res.value.hits.length, simulated: true }),
          new Date().toISOString(),
          check.id,
        );
      }
    } else if (check.checkType === 'OWNERSHIP_UBO') {
      const hasUbos = detail.computedUbos.some((u) => u.qualifiesAsUbo);
      const state: CheckState = hasUbos ? 'PASSED' : 'REVIEW_REQUIRED';
      db.prepare(
        `UPDATE verification_checks SET state = ?, attempt_count = attempt_count + 1, summary = ?, evidence_json = ?, completed_at = ? WHERE id = ?`,
      ).run(
        state,
        hasUbos
          ? `Identified ${detail.computedUbos.filter((u) => u.qualifiesAsUbo).length} UBO(s) meeting ${detail.policySnapshot.uboThresholdPercent}% threshold or legal control.`
          : 'No qualifying UBO declared above threshold; senior managing official verification required.',
        JSON.stringify({ computedUbos: detail.computedUbos }),
        new Date().toISOString(),
        check.id,
      );
    } else if (check.checkType === 'AI_DISCREPANCY_CHECK') {
      const discrepancies = detail.documents.flatMap((d) => d.discrepanciesJson ?? []);
      const state: CheckState = discrepancies.length > 0 ? 'REVIEW_REQUIRED' : 'PASSED';
      db.prepare(
        `UPDATE verification_checks SET state = ?, attempt_count = attempt_count + 1, summary = ?, evidence_json = ?, completed_at = ? WHERE id = ?`,
      ).run(
        state,
        discrepancies.length > 0
          ? `${discrepancies.length} document discrepancy(ies) detected for compliance review.`
          : 'No document-to-application discrepancies flagged.',
        JSON.stringify({ discrepancyCount: discrepancies.length }),
        new Date().toISOString(),
        check.id,
      );
    }
  }

  return evaluateCaseAndRecordDecision(db, params);
}

export async function evaluateCaseAndRecordDecision(
  db: DatabaseSync,
  params: {
    caseId: string;
    tenantId: string;
    actorId: string;
    actorRole: string;
    correlationId: string;
  },
): Promise<VerificationCaseDetailDTO> {
  const refreshed = getCaseDetail(db, params.caseId, params.tenantId);
  if (!refreshed) throw new Error('Case not found');

  if (refreshed.caseInfo.state === 'VERIFYING') {
    assertCaseStateTransition('VERIFYING', 'EVALUATING');
    db.prepare(`UPDATE verification_cases SET state = 'EVALUATING' WHERE id = ?`).run(
      params.caseId,
    );
  }

  const risk = calculateRiskAssessment({
    caseType: refreshed.caseInfo.caseType,
    jurisdiction: refreshed.caseInfo.jurisdiction,
    businessEntity: refreshed.businessEntity,
    subjects: refreshed.subjects,
    computedUbos: refreshed.computedUbos,
    documents: refreshed.documents,
    screeningMatches: refreshed.screeningMatches,
    checks: refreshed.checks,
  });

  const riskId = `rsk_${crypto.randomBytes(6).toString('hex')}`;
  const riskTs = new Date().toISOString();
  db.prepare(
    `INSERT INTO risk_assessments (id, case_id, tenant_id, score, level, factors_json, calculated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    riskId,
    params.caseId,
    params.tenantId,
    risk.score,
    risk.level,
    JSON.stringify(risk.factors),
    riskTs,
  );

  const decision = evaluateDeterministicDecision({
    policy: refreshed.policySnapshot,
    checks: refreshed.checks,
    documents: refreshed.documents,
    screeningMatches: refreshed.screeningMatches,
    riskScore: risk.score,
    riskLevel: risk.level,
    businessEntity: refreshed.businessEntity,
    caseType: refreshed.caseInfo.caseType,
  });

  const decId = `dec_${crypto.randomBytes(6).toString('hex')}`;
  const decTs = new Date().toISOString();
  db.prepare(
    `INSERT INTO verification_decisions
     (id, case_id, tenant_id, outcome, reason_codes_json, evidence_references_json, policy_pack_code, policy_version, rule_identifiers_json, risk_assessment_id, decided_by, is_automated, notes, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    decId,
    params.caseId,
    params.tenantId,
    decision.outcome,
    JSON.stringify(decision.reasonCodes),
    JSON.stringify(decision.evidenceReferences),
    refreshed.policySnapshot.code,
    refreshed.policySnapshot.version,
    JSON.stringify(decision.ruleIdentifiers),
    riskId,
    decision.isAutomatedEligible ? 'SYSTEM_DETERMINISTIC_ENGINE' : params.actorId,
    decision.isAutomatedEligible ? 1 : 0,
    `Automated deterministic evaluation under ${refreshed.policySnapshot.code} (${refreshed.policySnapshot.version})`,
    decTs,
  );

  db.prepare(`UPDATE verification_cases SET state = ?, updated_at = ? WHERE id = ?`).run(
    decision.recommendedCaseState,
    decTs,
    params.caseId,
  );

  recordAuditEvent(db, {
    tenantId: params.tenantId,
    caseId: params.caseId,
    actorId: decision.isAutomatedEligible ? 'SYSTEM_DETERMINISTIC_ENGINE' : params.actorId,
    actorRole: decision.isAutomatedEligible ? 'SYSTEM' : params.actorRole,
    eventCategory: 'DECISION',
    action: `CASE_EVALUATED_${decision.outcome}`,
    targetType: 'verification_decision',
    targetId: decId,
    correlationId: params.correlationId,
    metadata: {
      outcome: decision.outcome,
      riskLevel: risk.level,
      riskScore: risk.score,
      reasonCodes: decision.reasonCodes,
      ruleIdentifiers: decision.ruleIdentifiers,
    },
  });

  await dispatchTenantWebhook(
    db,
    params.tenantId,
    `case.${decision.recommendedCaseState.toLowerCase()}`,
    params.caseId,
    {
      externalRef: refreshed.caseInfo.externalRef,
      state: decision.recommendedCaseState,
      decisionOutcome: decision.outcome,
      riskLevel: risk.level,
      policyVersion: refreshed.policySnapshot.version,
    },
  );

  return getCaseDetail(db, params.caseId, params.tenantId)!;
}
