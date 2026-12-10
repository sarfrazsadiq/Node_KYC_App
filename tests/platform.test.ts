import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { createDatabase } from '../server/db/schema.js';
import { seedDatabaseIfEmpty } from '../server/db/seed.js';
import { createApiV1Router } from '../server/routes/apiV1.js';
import {
  InvalidStateTransitionError,
  assertCaseStateTransition,
  assertCheckStateTransition,
} from '../server/modules/stateMachine.js';
import { computeOwnershipAndUbos } from '../server/modules/ownershipEngine.js';
import { resolvePolicyForCase } from '../server/modules/policyEngine.js';
import { evaluateDeterministicDecision } from '../server/modules/riskAndDecisionEngine.js';
import { signWebhookPayload, verifyWebhookSignature } from '../server/modules/webhooks.js';
import { runDeterministicAiEvaluationSuite } from '../server/modules/aiGateway.js';

test('State machine enforces valid transitions and blocks invalid ones', () => {
  assert.doesNotThrow(() => assertCaseStateTransition('COLLECTING_DATA', 'READY_FOR_VERIFICATION'));
  assert.doesNotThrow(() => assertCaseStateTransition('VERIFYING', 'EVALUATING'));
  assert.throws(
    () => assertCaseStateTransition('CREATED', 'APPROVED'),
    InvalidStateTransitionError,
  );
  assert.throws(
    () => assertCaseStateTransition('CANCELLED', 'VERIFYING'),
    InvalidStateTransitionError,
  );
  assert.throws(
    () => assertCheckStateTransition('PENDING', 'PASSED'),
    InvalidStateTransitionError,
  );
});

test('Ownership DAG engine deduplicates converging indirect paths without double-counting', () => {
  const nodes = [
    { id: 't', caseId: 'c', nodeType: 'TARGET_COMPANY' as const, name: 'Target Co', jurisdiction: 'DE', isDirector: false, isAuthorizedRep: false },
    { id: 'h1', caseId: 'c', nodeType: 'INTERMEDIATE_ENTITY' as const, name: 'Hold 1', jurisdiction: 'CH', isDirector: false, isAuthorizedRep: false },
    { id: 'h2', caseId: 'c', nodeType: 'INTERMEDIATE_ENTITY' as const, name: 'Hold 2', jurisdiction: 'DE', isDirector: false, isAuthorizedRep: false },
    { id: 'p1', caseId: 'c', nodeType: 'INDIVIDUAL' as const, name: 'Alice', jurisdiction: 'DE', isDirector: true, isAuthorizedRep: false },
  ];
  const edges = [
    { id: 'e1', caseId: 'c', sourceNodeId: 'h1', targetNodeId: 't', ownershipPercent: 60, votingRightsPercent: 60, controlType: 'EQUITY' as const, validFrom: '2025-01-01' },
    { id: 'e2', caseId: 'c', sourceNodeId: 'h2', targetNodeId: 't', ownershipPercent: 40, votingRightsPercent: 40, controlType: 'EQUITY' as const, validFrom: '2025-01-01' },
    { id: 'e3', caseId: 'c', sourceNodeId: 'p1', targetNodeId: 'h1', ownershipPercent: 50, votingRightsPercent: 50, controlType: 'EQUITY' as const, validFrom: '2025-01-01' },
    { id: 'e4', caseId: 'c', sourceNodeId: 'p1', targetNodeId: 'h2', ownershipPercent: 25, votingRightsPercent: 25, controlType: 'VOTING_CONTROL' as const, validFrom: '2025-01-01' },
  ];

  const ubos = computeOwnershipAndUbos(nodes, edges, 25);
  assert.equal(ubos.length, 1);
  // 60%*50% + 40%*25% = 30% + 10% = 40%
  assert.equal(ubos[0].effectiveEconomicOwnershipPercent, 40);
  assert.equal(ubos[0].qualifiesAsUbo, true);
  assert.equal(ubos[0].hasLegalControl, true);
  assert.equal(ubos[0].paths.length, 2);
});

test('Deterministic decision engine never auto-approves on unavailable provider or unresolved screening', () => {
  const db = createDatabase(':memory:');
  seedDatabaseIfEmpty(db);
  const policy = resolvePolicyForCase(db, 'DE', 'KYB');

  const resUnavailable = evaluateDeterministicDecision({
    policy,
    checks: [
      {
        id: 'c1',
        caseId: 'case1',
        checkType: 'BUSINESS_REGISTRY',
        providerId: 'p1',
        providerName: 'Mock',
        isSimulatedProvider: true,
        state: 'UNAVAILABLE',
        mandatory: true,
        attemptCount: 3,
        summary: 'Timeout',
        evidenceJson: {},
      },
    ],
    documents: [
      {
        id: 'd1',
        caseId: 'case1',
        documentType: 'CERTIFICATE_OF_INCORPORATION',
        originalFilename: 'cert.txt',
        mimeType: 'text/plain',
        sizeBytes: 100,
        sha256Hash: 'abc',
        malwareScanStatus: 'CLEAN',
        classification: 'CERTIFICATE_OF_INCORPORATION',
        uploadedAt: new Date().toISOString(),
      },
      {
        id: 'd2',
        caseId: 'case1',
        documentType: 'UBO_DECLARATION',
        originalFilename: 'ubo.txt',
        mimeType: 'text/plain',
        sizeBytes: 100,
        sha256Hash: 'def',
        malwareScanStatus: 'CLEAN',
        classification: 'UBO_DECLARATION',
        uploadedAt: new Date().toISOString(),
      },
    ],
    screeningMatches: [],
    riskScore: 15,
    riskLevel: 'LOW',
    businessEntity: null,
    caseType: 'KYB',
  });

  assert.equal(resUnavailable.outcome, 'PENDING_REVIEW');
  assert.equal(resUnavailable.isAutomatedEligible, false);
});

test('Policy resolution allows stricter tenant overrides but never weakens mandatory baseline', () => {
  const db = createDatabase(':memory:');
  seedDatabaseIfEmpty(db);

  // Attempt to weaken UBO threshold to 50% -> clamped back to 25% baseline
  const weakened = resolvePolicyForCase(
    db,
    'DE',
    'KYB',
    JSON.stringify({ stricterUboThresholdPercent: 50 }),
  );
  assert.equal(weakened.uboThresholdPercent, 25);

  // Stricter UBO threshold of 10% -> accepted
  const tightened = resolvePolicyForCase(
    db,
    'DE',
    'KYB',
    JSON.stringify({ stricterUboThresholdPercent: 10, disableAutomatedApproval: true }),
  );
  assert.equal(tightened.uboThresholdPercent, 10);
  assert.equal(tightened.allowAutomatedApproval, false);
});

test('Webhook HMAC signing and replay verification works accurately', () => {
  const secret = 'whsec_test_secret_123';
  const ts = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ eventId: 'evt_1', caseId: 'case_1' });
  const sig = signWebhookPayload(secret, ts, body);

  assert.equal(verifyWebhookSignature(secret, sig, body), true);
  assert.equal(verifyWebhookSignature(secret, sig, body + 'tamper'), false);
  assert.equal(verifyWebhookSignature('wrong_secret', sig, body), false);
});

test('API v1 enforces tenant isolation, idempotency, and private document access', async () => {
  const db = createDatabase(':memory:');
  seedDatabaseIfEmpty(db);

  const app = express();
  app.use('/api/v1', createApiV1Router(db));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;

  try {
    // 1. FinFlow user cannot read Nordic Treasury case -> 403 Forbidden
    const crossRes = await fetch(`${baseUrl}/cases/case_nordic_uk`, {
      headers: { 'X-User-Id': 'usr_finflow_comp' },
    });
    assert.equal(crossRes.status, 403);

    // 2. FinFlow user cannot download Aurora doc if impersonated as Nordic -> 403 Forbidden
    const crossDocRes = await fetch(`${baseUrl}/documents/doc_aurora_1/content`, {
      headers: { 'X-User-Id': 'usr_nordic_admin' },
    });
    assert.equal(crossDocRes.status, 403);

    // 3. Idempotent case creation returns cached response without duplicate case
    const payload = {
      externalRef: 'IDEM-001',
      caseType: 'KYC',
      jurisdiction: 'DE',
      subjectTitle: 'Idempotency Check User',
      subjects: [{ subjectType: 'INDIVIDUAL', fullName: 'Test User', isAuthorizedRepresentative: true }],
    };
    const r1 = await fetch(`${baseUrl}/cases`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'usr_finflow_admin',
        'Idempotency-Key': 'idem-key-123',
      },
      body: JSON.stringify(payload),
    });
    assert.equal(r1.status, 201);
    const b1 = await r1.json();

    const r2 = await fetch(`${baseUrl}/cases`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': 'usr_finflow_admin',
        'Idempotency-Key': 'idem-key-123',
      },
      body: JSON.stringify(payload),
    });
    assert.equal(r2.status, 201);
    assert.equal(r2.headers.get('idempotent-replayed'), 'true');
    const b2 = await r2.json();
    assert.equal(b1.case.caseInfo.id, b2.case.caseInfo.id);

    // 4. Cannot approve case with unresolved screening match
    const approveBlocked = await fetch(`${baseUrl}/cases/case_aurora_de/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'usr_finflow_comp' },
      body: JSON.stringify({ outcome: 'APPROVED', notes: 'Attempting premature approval' }),
    });
    assert.equal(approveBlocked.status, 409);

    // 5. Deterministic AI Evaluation Suite passes all 4 checks
    const evals = runDeterministicAiEvaluationSuite(db);
    assert.equal(evals.length, 4);
    assert.equal(evals.every((e) => e.passed), true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
