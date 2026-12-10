import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PRIVATE_STORAGE_DIR, ensurePrivateStorageDir } from '../modules/caseService.js';
import { chunkText, runDeterministicAiEvaluationSuite } from '../modules/aiGateway.js';

export function seedDatabaseIfEmpty(db: DatabaseSync): void {
  const existing = db.prepare(`SELECT COUNT(*) as cnt FROM tenants`).get() as { cnt: number };
  if (existing.cnt > 0) return;

  ensurePrivateStorageDir();
  const now = new Date().toISOString();
  const yesterday = new Date(Date.now() - 86400 * 1000).toISOString();
  const twoDaysAgo = new Date(Date.now() - 2 * 86400 * 1000).toISOString();

  // 1. Tenants
  db.prepare(
    `INSERT INTO tenants (id, name, slug, plan, status, primary_jurisdiction, data_residency_region, settings_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'ten_finflow',
    'FinFlow Payments EU',
    'finflow-eu',
    'ENTERPRISE',
    'ACTIVE',
    'EU',
    'eu-central-1',
    JSON.stringify({
      stricterUboThresholdPercent: 25,
      disableAutomatedApproval: false,
      additionalRequiredChecks: [],
    }),
    twoDaysAgo,
  );

  db.prepare(
    `INSERT INTO tenants (id, name, slug, plan, status, primary_jurisdiction, data_residency_region, settings_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'ten_nordic',
    'Nordic Treasury Labs',
    'nordic-treasury',
    'GROWTH',
    'ACTIVE',
    'UK',
    'eu-west-2',
    JSON.stringify({
      stricterUboThresholdPercent: 10,
      disableAutomatedApproval: true,
      additionalRequiredChecks: ['PEP_ADVERSE_MEDIA'],
    }),
    twoDaysAgo,
  );

  db.prepare(
    `INSERT INTO tenants (id, name, slug, plan, status, primary_jurisdiction, data_residency_region, settings_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'ten_vanguard',
    'Vanguard Trade Ops',
    'vanguard-trade',
    'SANDBOX',
    'ACTIVE',
    'US',
    'us-east-1',
    JSON.stringify({}),
    twoDaysAgo,
  );

  // 2. Users across the 3 Principal User Groups
  const users = [
    {
      id: 'usr_platform_op',
      email: 'op@aegisverify.io',
      fullName: 'Elena Rostova (Platform Operator)',
      role: 'PLATFORM_OPERATOR',
      tenantId: null,
      permissions: [
        'platform:tenants:manage',
        'platform:policies:publish',
        'platform:providers:manage',
        'platform:ai:evaluate',
        'platform:audit:read',
        'cases:read',
        'cases:review',
      ],
    },
    {
      id: 'usr_finflow_admin',
      email: 'admin@finflow.eu',
      fullName: 'Marcus Weber (FinFlow Tenant Admin)',
      role: 'TENANT_ADMIN',
      tenantId: 'ten_finflow',
      permissions: [
        'tenant:settings:manage',
        'tenant:apikeys:manage',
        'tenant:webhooks:manage',
        'cases:create',
        'cases:read',
        'cases:review',
        'audit:read',
      ],
    },
    {
      id: 'usr_finflow_comp',
      email: 'compliance@finflow.eu',
      fullName: 'Soren Lindholm (FinFlow Compliance Officer)',
      role: 'COMPLIANCE_OPERATOR',
      tenantId: 'ten_finflow',
      permissions: ['cases:read', 'cases:review', 'screening:resolve', 'documents:read', 'ai:investigate'],
    },
    {
      id: 'usr_nordic_admin',
      email: 'admin@nordictreasury.no',
      fullName: 'Ingrid Solberg (Nordic Treasury Admin)',
      role: 'TENANT_ADMIN',
      tenantId: 'ten_nordic',
      permissions: [
        'tenant:settings:manage',
        'tenant:apikeys:manage',
        'tenant:webhooks:manage',
        'cases:create',
        'cases:read',
        'cases:review',
        'audit:read',
      ],
    },
  ];

  const userStmt = db.prepare(
    `INSERT INTO users (id, email, full_name, role, tenant_id, permissions_json, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
  );
  for (const u of users) {
    userStmt.run(u.id, u.email, u.fullName, u.role, u.tenantId, JSON.stringify(u.permissions), twoDaysAgo);
  }

  // 3. API Keys & Webhook Endpoints
  const apiKeyRaw = 'ak_live_finflow_9f8a7b6c5d4e3f2a';
  db.prepare(
    `INSERT INTO api_keys (id, tenant_id, name, key_prefix, key_hash, scopes_json, revoked, last_used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).run(
    'key_finflow_1',
    'ten_finflow',
    'Production Onboarding Pipeline',
    'ak_live_finflow_',
    crypto.createHash('sha256').update(apiKeyRaw).digest('hex'),
    JSON.stringify(['cases:write', 'cases:read', 'documents:write']),
    yesterday,
    twoDaysAgo,
  );

  db.prepare(
    `INSERT INTO api_keys (id, tenant_id, name, key_prefix, key_hash, scopes_json, revoked, last_used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).run(
    'key_nordic_1',
    'ten_nordic',
    'Nordic ERP Connector',
    'ak_live_nordic_',
    crypto.createHash('sha256').update('ak_live_nordic_1234567890abcdef').digest('hex'),
    JSON.stringify(['cases:write', 'cases:read']),
    yesterday,
    twoDaysAgo,
  );

  db.prepare(
    `INSERT INTO webhook_endpoints (id, tenant_id, url, events_json, secret_hash, secret_prefix, signing_secret, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  ).run(
    'wh_finflow_1',
    'ten_finflow',
    'https://sandbox.finflow.eu/webhooks/kyb-events',
    JSON.stringify(['case.approved', 'case.rejected', 'case.pending_review', 'case.action_required']),
    crypto.createHash('sha256').update('whsec_finflow_demo_9911').digest('hex'),
    'whsec_finf',
    'whsec_finflow_demo_9911',
    twoDaysAgo,
  );

  // 4. Provider Configurations
  const providers = [
    ['prov_registry_mock', 'Global Corporate Registry Gateway [SIMULATED MOCK ADAPTER]', 'BUSINESS_REGISTRY', 1, 'CLOSED', 0, 195],
    ['prov_identity_mock', 'E-ID & Document Authenticity Engine [SIMULATED MOCK ADAPTER]', 'IDENTITY', 1, 'CLOSED', 0, 240],
    ['prov_screening_mock', 'Global Watchlist, Sanctions & PEP Aggregator [SIMULATED MOCK ADAPTER]', 'SANCTIONS', 1, 'CLOSED', 0, 145],
    ['prov_ai_gemini', 'Google Gemini AI Gateway (gemini-4-hydrogen)', 'AI_LLM', 0, 'CLOSED', 0, 620],
  ];
  const provStmt = db.prepare(
    `INSERT INTO provider_configs (id, name, category, is_simulated, circuit_state, simulate_failure, avg_latency_ms, total_calls, failed_calls, last_checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 18, 0, ?)`,
  );
  for (const p of providers) {
    provStmt.run(p[0], p[1], p[2], p[3], p[4], p[5], p[6], now);
  }

  // 5. Clearly Labeled Example Policy Packs (Prototype)
  const euPolicyRules = [
    {
      id: 'RULE_EU_01',
      code: 'EU_UBO_25_PERCENT',
      description: 'Identify natural persons owning or controlling >= 25% equity or voting rights.',
      category: 'UBO',
      mandatory: true,
      configJson: { thresholdPercent: 25 },
    },
    {
      id: 'RULE_EU_02',
      code: 'EU_REGISTRY_EXISTENCE',
      description: 'Verify active legal status against commercial register.',
      category: 'CHECK',
      mandatory: true,
      configJson: {},
    },
    {
      id: 'RULE_EU_03',
      code: 'EU_SANCTIONS_PEP_SCREENING',
      description: 'Mandatory sanctions & PEP screening for entity, directors, and UBOs.',
      category: 'SCREENING',
      mandatory: true,
      configJson: {},
    },
  ];

  db.prepare(
    `INSERT INTO policy_packs
     (id, code, name, jurisdiction, entity_type, version, is_example_prototype, effective_date, ubo_threshold_percent, allow_automated_approval, retention_days, required_checks_json, required_documents_json, rules_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
  ).run(
    'pol_eu_kyb_v2',
    'POLICY_EU_KYB_EXAMPLE',
    'EU Corporate KYB Baseline [Example Policy Pack]',
    'EU',
    'BUSINESS',
    '2.1.0',
    '2026-01-01',
    25,
    1,
    1825,
    JSON.stringify([
      'BUSINESS_REGISTRY',
      'OWNERSHIP_UBO',
      'SANCTIONS_SCREENING',
      'PEP_ADVERSE_MEDIA',
      'IDENTITY_VERIFICATION',
      'AI_DISCREPANCY_CHECK',
    ]),
    JSON.stringify(['CERTIFICATE_OF_INCORPORATION', 'UBO_DECLARATION']),
    JSON.stringify(euPolicyRules),
    twoDaysAgo,
  );

  db.prepare(
    `INSERT INTO policy_packs
     (id, code, name, jurisdiction, entity_type, version, is_example_prototype, effective_date, ubo_threshold_percent, allow_automated_approval, retention_days, required_checks_json, required_documents_json, rules_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
  ).run(
    'pol_uk_kyb_v1',
    'POLICY_UK_KYB_EXAMPLE',
    'UK PSC & Companies House KYB [Example Policy Pack]',
    'UK',
    'BUSINESS',
    '1.4.0',
    '2026-01-01',
    25,
    0,
    1825,
    JSON.stringify([
      'BUSINESS_REGISTRY',
      'OWNERSHIP_UBO',
      'SANCTIONS_SCREENING',
      'PEP_ADVERSE_MEDIA',
      'IDENTITY_VERIFICATION',
      'AI_DISCREPANCY_CHECK',
    ]),
    JSON.stringify(['CERTIFICATE_OF_INCORPORATION']),
    JSON.stringify(euPolicyRules),
    twoDaysAgo,
  );

  db.prepare(
    `INSERT INTO policy_packs
     (id, code, name, jurisdiction, entity_type, version, is_example_prototype, effective_date, ubo_threshold_percent, allow_automated_approval, retention_days, required_checks_json, required_documents_json, rules_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
  ).run(
    'pol_us_kyc_v1',
    'POLICY_GLOBAL_KYC_EXAMPLE',
    'Individual KYC Identity Baseline [Example Policy Pack]',
    'EU',
    'INDIVIDUAL',
    '1.2.0',
    '2026-01-01',
    25,
    1,
    1825,
    JSON.stringify(['IDENTITY_VERIFICATION', 'DOCUMENT_AUTHENTICITY', 'SANCTIONS_SCREENING', 'PEP_ADVERSE_MEDIA']),
    JSON.stringify(['PASSPORT_OR_NATIONAL_ID']),
    JSON.stringify([
      {
        id: 'RULE_KYC_01',
        code: 'IDENTITY_EXPIRY_CHECK',
        description: 'Identity document must be unexpired and authentic.',
        category: 'DOCUMENT',
        mandatory: true,
        configJson: {},
      },
    ]),
    twoDaysAgo,
  );

  // Helper to create private sample documents on disk
  function writePrivateSampleDoc(filename: string, content: string): { key: string; size: number; hash: string } {
    const storageKey = `${crypto.randomBytes(8).toString('hex')}_${filename}`;
    const fullPath = path.join(PRIVATE_STORAGE_DIR, storageKey);
    fs.writeFileSync(fullPath, content, 'utf8');
    const hash = crypto.createHash('sha256').update(content).digest('hex');
    return { key: storageKey, size: Buffer.byteLength(content), hash };
  }

  // 6. Seed Rich Verification Cases
  // CASE 1: FinFlow EU - PENDING_REVIEW (Multi-layer UBO DAG + PEP potential match + AI Discrepancy)
  const euSnap = db.prepare(`SELECT * FROM policy_packs WHERE id = 'pol_eu_kyb_v2'`).get() as Record<string, unknown>;
  const euPolicyObj = {
    id: String(euSnap.id),
    code: String(euSnap.code),
    name: String(euSnap.name),
    jurisdiction: String(euSnap.jurisdiction),
    entityType: 'BUSINESS',
    version: String(euSnap.version),
    isExamplePrototype: true,
    effectiveDate: String(euSnap.effective_date),
    uboThresholdPercent: 25,
    allowAutomatedApproval: true,
    retentionDays: 1825,
    requiredChecks: JSON.parse(String(euSnap.required_checks_json)),
    requiredDocuments: JSON.parse(String(euSnap.required_documents_json)),
    rules: JSON.parse(String(euSnap.rules_json)),
    status: 'ACTIVE',
  };

  db.prepare(
    `INSERT INTO verification_cases (id, tenant_id, external_ref, case_type, state, jurisdiction, subject_title, policy_pack_id, policy_pack_code, policy_version, policy_snapshot_json, assigned_operator_id, created_at, updated_at)
     VALUES (?, ?, ?, 'KYB', 'PENDING_REVIEW', 'DE', ?, ?, ?, ?, ?, 'usr_finflow_comp', ?, ?)`,
  ).run(
    'case_aurora_de',
    'ten_finflow',
    'FF-2026-0841',
    'Aurora Logistics GmbH',
    'pol_eu_kyb_v2',
    'POLICY_EU_KYB_EXAMPLE',
    '2.1.0',
    JSON.stringify(euPolicyObj),
    yesterday,
    now,
  );

  db.prepare(
    `INSERT INTO business_entities (id, case_id, tenant_id, legal_name, registration_number, incorporation_country, legal_form, registered_address, operating_countries_json, business_activity, industry_risk_code, registry_identifier, expected_saas_use, registry_verified_status, registry_snapshot_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
  ).run(
    'be_aurora',
    'case_aurora_de',
    'ten_finflow',
    'Aurora Logistics GmbH',
    'HRB 218490 B',
    'DE',
    'GmbH',
    'Friedrichstrasse 114A, 10117 Berlin, Germany',
    JSON.stringify(['DE', 'NL', 'FR']),
    'Cross-border freight settlement & automated customs invoicing',
    'FINTECH_PAYMENTS',
    'DE-BERLIN-HRB-218490',
    'Multi-currency B2B treasury & SEPA payouts',
    JSON.stringify({
      simulatedNotice: 'Simulated Handelsregister snapshot',
      status: 'ACTIVE',
      legalName: 'Aurora Logistics GmbH',
      registrationNumber: 'HRB 218490 B',
    }),
  );

  db.prepare(
    `INSERT INTO verification_subjects (id, case_id, tenant_id, subject_type, full_name, date_of_birth, nationality, residential_address, id_document_type, id_document_number_masked, id_expiry_date, email, is_authorized_representative, authority_verified)
     VALUES (?, ?, ?, 'REPRESENTATIVE', ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
  ).run(
    'sub_aurora_1',
    'case_aurora_de',
    'ten_finflow',
    'Katrin Hoffmann',
    '1984-05-19',
    'DE',
    'Kastanienallee 22, 10435 Berlin',
    'PASSPORT',
    'C01X***92',
    '2030-08-15',
    'k.hoffmann@auroralogistics.de',
  );

  db.prepare(
    `INSERT INTO verification_subjects (id, case_id, tenant_id, subject_type, full_name, date_of_birth, nationality, residential_address, id_document_type, id_document_number_masked, id_expiry_date, email, is_authorized_representative, authority_verified)
     VALUES (?, ?, ?, 'UBO', ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
  ).run(
    'sub_aurora_2',
    'case_aurora_de',
    'ten_finflow',
    'Viktor Petrov',
    '1976-11-03',
    'AT',
    'Ringstrasse 18, 1010 Vienna',
    'PASSPORT',
    'P882***14',
    '2029-04-01',
    'v.petrov@auroracapital.at',
  );

  // Multi-layer converging DAG ownership for Aurora Logistics GmbH:
  // Holding Alpha (60% of Aurora) + Holding Beta (40% of Aurora)
  // Viktor Petrov owns 50% of Holding Alpha (=30%) + 25% of Holding Beta (=10%) -> 40% deduplicated!
  // Katrin Hoffmann owns 50% of Holding Alpha (=30%) + 75% of Holding Beta (=30%) -> 60% deduplicated + Director!
  const auroraNodes = [
    ['nod_aur_target', 'TARGET_COMPANY', 'Aurora Logistics GmbH', 'DE', 'HRB 218490 B', 0, 0],
    ['nod_aur_ha', 'INTERMEDIATE_ENTITY', 'Aurora Holding Alpha AG', 'CH', 'CHE-391.220.11', 0, 0],
    ['nod_aur_hb', 'INTERMEDIATE_ENTITY', 'Berlin Freight Capital UG', 'DE', 'HRB 99412', 0, 0],
    ['nod_aur_viktor', 'INDIVIDUAL', 'Viktor Petrov', 'AT', 'P882***14', 0, 0],
    ['nod_aur_katrin', 'INDIVIDUAL', 'Katrin Hoffmann', 'DE', 'C01X***92', 1, 1],
  ];
  const nodStmt = db.prepare(
    `INSERT INTO ownership_nodes (id, case_id, tenant_id, node_type, name, jurisdiction, registration_or_id, is_director, is_authorized_rep)
     VALUES (?, 'case_aurora_de', 'ten_finflow', ?, ?, ?, ?, ?, ?)`,
  );
  for (const n of auroraNodes) nodStmt.run(n[0], n[1], n[2], n[3], n[4], n[5], n[6]);

  const auroraEdges = [
    ['edg_aur_1', 'nod_aur_ha', 'nod_aur_target', 60, 60, 'EQUITY', 'Shareholder Register §2'],
    ['edg_aur_2', 'nod_aur_hb', 'nod_aur_target', 40, 40, 'EQUITY', 'Shareholder Register §3'],
    ['edg_aur_3', 'nod_aur_viktor', 'nod_aur_ha', 50, 50, 'EQUITY', 'Swiss Registry Extract'],
    ['edg_aur_4', 'nod_aur_katrin', 'nod_aur_ha', 50, 50, 'VOTING_CONTROL', 'Swiss Registry Extract'],
    ['edg_aur_5', 'nod_aur_viktor', 'nod_aur_hb', 25, 25, 'EQUITY', 'DE Cap Table'],
    ['edg_aur_6', 'nod_aur_katrin', 'nod_aur_hb', 75, 75, 'BOARD_APPOINTMENT', 'Articles of Association'],
  ];
  const edgStmt = db.prepare(
    `INSERT INTO ownership_edges (id, case_id, tenant_id, source_node_id, target_node_id, ownership_percent, voting_rights_percent, control_type, evidence_ref, valid_from)
     VALUES (?, 'case_aurora_de', 'ten_finflow', ?, ?, ?, ?, ?, ?, '2025-01-15')`,
  );
  for (const e of auroraEdges) edgStmt.run(e[0], e[1], e[2], e[3], e[4], e[5], e[6]);

  const auroraDoc1 = writePrivateSampleDoc(
    'aurora_incorporation_extract.txt',
    `COMMERCIAL REGISTER EXTRACT (HANDELSREGISTER BERLIN)\nCompany Name: Aurora Logistics GmbH\nRegistration Number: HRB 218490 B\nIncorporation Country: DE\nRegistered Address: Friedrichstrasse 112, 10117 Berlin, Germany\nIssue Date: 2024-06-12\nManaging Director: Katrin Hoffmann\nShareholders:\n- Aurora Holding Alpha AG (60%)\n- Berlin Freight Capital UG (40%)`,
  );
  db.prepare(
    `INSERT INTO verification_documents (id, case_id, tenant_id, document_type, original_filename, storage_key, mime_type, size_bytes, sha256_hash, malware_scan_status, classification, extracted_fields_json, discrepancies_json, ai_model, ai_prompt_version, uploaded_at)
     VALUES (?, 'case_aurora_de', 'ten_finflow', 'CERTIFICATE_OF_INCORPORATION', 'aurora_incorporation_extract.txt', ?, 'text/plain', ?, ?, 'CLEAN', 'CERTIFICATE_OF_INCORPORATION', ?, ?, 'gemini-4-hydrogen', 'doc-extract-v1.2', ?)`,
  ).run(
    'doc_aurora_1',
    auroraDoc1.key,
    auroraDoc1.size,
    auroraDoc1.hash,
    JSON.stringify({
      documentType: 'CERTIFICATE_OF_INCORPORATION',
      language: 'en',
      legalName: 'Aurora Logistics GmbH',
      registrationNumber: 'HRB 218490 B',
      incorporationCountry: 'DE',
      registeredAddress: 'Friedrichstrasse 112, 10117 Berlin, Germany',
      issueDate: '2024-06-12',
      expiryDate: null,
      directorsListed: ['Katrin Hoffmann'],
      shareholdersListed: [
        { name: 'Aurora Holding Alpha AG', ownershipPercent: 60 },
        { name: 'Berlin Freight Capital UG', ownershipPercent: 40 },
      ],
      confidenceNotes: 'High clarity text extract',
      validationWarnings: ['Street number differs slightly from application (112 vs 114A)'],
    }),
    JSON.stringify([
      {
        field: 'registeredAddress',
        submittedValue: 'Friedrichstrasse 114A, 10117 Berlin, Germany',
        extractedValue: 'Friedrichstrasse 112, 10117 Berlin, Germany',
        severity: 'MEDIUM',
        explanation: 'Registered office street number on registry extract (112) differs from onboarding form (114A).',
      },
    ]),
    yesterday,
  );

  const auroraDoc2 = writePrivateSampleDoc(
    'aurora_ubo_declaration.txt',
    `BENEFICIAL OWNERSHIP DECLARATION\nTarget Entity: Aurora Logistics GmbH\nUltimate Beneficial Owners:\n1. Katrin Hoffmann - 60% indirect equity & Managing Director\n2. Viktor Petrov - 40% indirect equity via Aurora Holding Alpha AG and Berlin Freight Capital UG\nSigned: Katrin Hoffmann, 2026-11-01`,
  );
  db.prepare(
    `INSERT INTO verification_documents (id, case_id, tenant_id, document_type, original_filename, storage_key, mime_type, size_bytes, sha256_hash, malware_scan_status, classification, extracted_fields_json, discrepancies_json, ai_model, ai_prompt_version, uploaded_at)
     VALUES (?, 'case_aurora_de', 'ten_finflow', 'UBO_DECLARATION', 'aurora_ubo_declaration.txt', ?, 'text/plain', ?, ?, 'CLEAN', 'UBO_DECLARATION', ?, '[]', 'gemini-4-hydrogen', 'doc-extract-v1.2', ?)`,
  ).run(
    'doc_aurora_2',
    auroraDoc2.key,
    auroraDoc2.size,
    auroraDoc2.hash,
    JSON.stringify({
      documentType: 'UBO_DECLARATION',
      language: 'en',
      legalName: 'Aurora Logistics GmbH',
      directorsListed: ['Katrin Hoffmann'],
      shareholdersListed: [
        { name: 'Katrin Hoffmann', ownershipPercent: 60 },
        { name: 'Viktor Petrov', ownershipPercent: 40 },
      ],
      confidenceNotes: 'Consistent with ownership graph',
      validationWarnings: [],
    }),
    yesterday,
  );

  const auroraChecks = [
    ['chk_aur_1', 'BUSINESS_REGISTRY', 'prov_registry_mock', 'Global Corporate Registry Gateway [SIMULATED MOCK ADAPTER]', 'PASSED', '[SIMULATED] Active legal entity confirmed in DE Handelsregister.'],
    ['chk_aur_2', 'OWNERSHIP_UBO', 'internal_ubo_engine', 'Aegis Ownership & UBO Graph Engine', 'PASSED', 'Identified 2 UBOs via multi-layer DAG deduplication (Katrin Hoffmann 60%, Viktor Petrov 40%).'],
    ['chk_aur_3', 'SANCTIONS_SCREENING', 'prov_screening_mock', 'Global Watchlist, Sanctions & PEP Aggregator [SIMULATED MOCK ADAPTER]', 'PASSED', '[SIMULATED] No sanctions hits found.'],
    ['chk_aur_4', 'PEP_ADVERSE_MEDIA', 'prov_screening_mock', 'Global Watchlist, Sanctions & PEP Aggregator [SIMULATED MOCK ADAPTER]', 'REVIEW_REQUIRED', '[SIMULATED] Potential PEP match surfaced for Viktor Petrov (40% UBO).'],
    ['chk_aur_5', 'IDENTITY_VERIFICATION', 'prov_identity_mock', 'E-ID & Document Authenticity Engine [SIMULATED MOCK ADAPTER]', 'PASSED', '[SIMULATED] Representative Katrin Hoffmann passport verified.'],
    ['chk_aur_6', 'AI_DISCREPANCY_CHECK', 'prov_ai_gemini', 'Gemini Document Intelligence & Discrepancy Service', 'REVIEW_REQUIRED', '1 medium-severity registered address discrepancy flagged.'],
  ];
  const chkStmt = db.prepare(
    `INSERT INTO verification_checks (id, case_id, tenant_id, check_type, provider_id, provider_name, is_simulated_provider, state, mandatory, attempt_count, summary, evidence_json, started_at, completed_at)
     VALUES (?, 'case_aurora_de', 'ten_finflow', ?, ?, ?, 1, ?, 1, 1, ?, '{}', ?, ?)`,
  );
  for (const ck of auroraChecks) chkStmt.run(ck[0], ck[1], ck[2], ck[3], ck[4], ck[5], yesterday, yesterday);

  db.prepare(
    `INSERT INTO screening_matches (id, case_id, tenant_id, subject_name, subject_type, list_category, source_name, matched_name, match_score, outcome, matching_attributes_json, conflicting_attributes_json, evidence_summary, provider_id, is_simulated_provider)
     VALUES (?, 'case_aurora_de', 'ten_finflow', 'Viktor Petrov', 'INDIVIDUAL', 'PEP', 'Global Politically Exposed Persons Registry (Simulated)', 'Viktor A. Petrov', 0.87, 'POTENTIAL_MATCH', ?, ?, ?, 'prov_screening_mock', 1)`,
  ).run(
    'scr_aurora_1',
    JSON.stringify(['Full Name: Viktor Petrov', 'Nationality: AT']),
    JSON.stringify(['Middle Initial: A vs None', 'DOB Year: 1974 vs 1976']),
    '[SIMULATED] Potential PEP match (former Energy Ministry advisor). Conflicting DOB year suggests false positive; analyst review required.',
  );

  db.prepare(
    `INSERT INTO risk_assessments (id, case_id, tenant_id, score, level, factors_json, calculated_at)
     VALUES ('rsk_aurora_1', 'case_aurora_de', 'ten_finflow', 66, 'HIGH', ?, ?)`,
  ).run(
    JSON.stringify([
      { code: 'JURISDICTION_EXPOSURE', label: 'Jurisdictional Exposure', category: 'GEOGRAPHY', points: 5, maxPoints: 30, explanation: 'Standard baseline risk for DE.' },
      { code: 'BUSINESS_INDUSTRY', label: 'Business Activity & Industry', category: 'INDUSTRY', points: 14, maxPoints: 25, explanation: 'Financial services / payments sector.' },
      { code: 'OWNERSHIP_COMPLEXITY', label: 'Ownership & UBO Structure', category: 'OWNERSHIP', points: 15, maxPoints: 20, explanation: '2 UBOs hold equity through multi-layer corporate holdings.' },
      { code: 'SCREENING_OUTCOMES', label: 'Sanctions, PEP & Adverse Media', category: 'SCREENING', points: 22, maxPoints: 40, explanation: '1 unresolved potential PEP match pending human review.' },
      { code: 'EVIDENCE_DISCREPANCIES', label: 'Document & Registry Consistency', category: 'EVIDENCE', points: 10, maxPoints: 20, explanation: '1 medium-severity street address discrepancy.' },
    ]),
    yesterday,
  );

  db.prepare(
    `INSERT INTO verification_decisions (id, case_id, tenant_id, outcome, reason_codes_json, evidence_references_json, policy_pack_code, policy_version, rule_identifiers_json, risk_assessment_id, decided_by, is_automated, notes, decided_at)
     VALUES ('dec_aurora_1', 'case_aurora_de', 'ten_finflow', 'PENDING_REVIEW', ?, ?, 'POLICY_EU_KYB_EXAMPLE', '2.1.0', ?, 'rsk_aurora_1', 'SYSTEM_DETERMINISTIC_ENGINE', 0, 'Escalated to compliance operator due to unresolved PEP match and address discrepancy.', ?)`,
  ).run(
    JSON.stringify(['UNRESOLVED_SCREENING_MATCHES', 'DISCREPANCY_OR_REVIEW_FLAGGED', 'HIGH_RISK_EDD_REQUIRED']),
    JSON.stringify(['check:chk_aur_4:PEP_ADVERSE_MEDIA:REVIEW_REQUIRED', 'doc:doc_aurora_1:CERTIFICATE_OF_INCORPORATION', 'screening:scr_aurora_1:POTENTIAL_MATCH']),
    JSON.stringify(['RULE_DEC_006_SCREENING_HUMAN_RESOLUTION', 'RULE_DEC_007_DISCREPANCY_ESCALATION', 'RULE_DEC_008_HIGH_RISK_HUMAN_GATE']),
    yesterday,
  );

  // CASE 2: FinFlow EU - APPROVED (Clean B2B SaaS KYB)
  db.prepare(
    `INSERT INTO verification_cases (id, tenant_id, external_ref, case_type, state, jurisdiction, subject_title, policy_pack_id, policy_pack_code, policy_version, policy_snapshot_json, created_at, updated_at)
     VALUES ('case_veridian_nl', 'ten_finflow', 'FF-2026-0835', 'KYB', 'APPROVED', 'NL', 'Veridian Cloud B.V.', 'pol_eu_kyb_v2', 'POLICY_EU_KYB_EXAMPLE', '2.1.0', ?, ?, ?)`,
  ).run(JSON.stringify(euPolicyObj), twoDaysAgo, yesterday);

  db.prepare(
    `INSERT INTO business_entities (id, case_id, tenant_id, legal_name, registration_number, incorporation_country, legal_form, registered_address, operating_countries_json, business_activity, industry_risk_code, registry_verified_status)
     VALUES ('be_veridian', 'case_veridian_nl', 'ten_finflow', 'Veridian Cloud B.V.', 'KVK-81920441', 'NL', 'B.V.', 'Keizersgracht 482, 1017 EG Amsterdam', ?, 'Enterprise DevOps & Cloud Infrastructure', 'STANDARD_SAAS', 'ACTIVE')`,
  ).run(JSON.stringify(['NL', 'DE']));

  db.prepare(
    `INSERT INTO verification_subjects (id, case_id, tenant_id, subject_type, full_name, date_of_birth, nationality, id_document_type, id_document_number_masked, id_expiry_date, email, is_authorized_representative, authority_verified)
     VALUES ('sub_ver_1', 'case_veridian_nl', 'ten_finflow', 'REPRESENTATIVE', 'Bram van Dijk', '1988-02-14', 'NL', 'PASSPORT', 'NL92***01', '2031-02-14', 'bram@veridiancloud.nl', 1, 1)`,
  ).run();

  db.prepare(
    `INSERT INTO ownership_nodes (id, case_id, tenant_id, node_type, name, jurisdiction, is_director, is_authorized_rep)
     VALUES ('nod_ver_t', 'case_veridian_nl', 'ten_finflow', 'TARGET_COMPANY', 'Veridian Cloud B.V.', 'NL', 0, 0),
            ('nod_ver_b', 'case_veridian_nl', 'ten_finflow', 'INDIVIDUAL', 'Bram van Dijk', 'NL', 1, 1)`,
  ).run();

  db.prepare(
    `INSERT INTO ownership_edges (id, case_id, tenant_id, source_node_id, target_node_id, ownership_percent, voting_rights_percent, control_type, valid_from)
     VALUES ('edg_ver_1', 'case_veridian_nl', 'ten_finflow', 'nod_ver_b', 'nod_ver_t', 100, 100, 'EQUITY', '2022-04-01')`,
  ).run();

  const verDoc = writePrivateSampleDoc(
    'veridian_kvk_extract.txt',
    `KVK BUSINESS REGISTER EXTRACT\nLegal Name: Veridian Cloud B.V.\nRegistration Number: KVK-81920441\nCountry: NL\nAddress: Keizersgracht 482, 1017 EG Amsterdam\nDirector: Bram van Dijk (100% Shareholder)`,
  );
  db.prepare(
    `INSERT INTO verification_documents (id, case_id, tenant_id, document_type, original_filename, storage_key, mime_type, size_bytes, sha256_hash, malware_scan_status, classification, extracted_fields_json, discrepancies_json, uploaded_at)
     VALUES ('doc_ver_1', 'case_veridian_nl', 'ten_finflow', 'CERTIFICATE_OF_INCORPORATION', 'veridian_kvk_extract.txt', ?, 'text/plain', ?, ?, 'CLEAN', 'CERTIFICATE_OF_INCORPORATION', ?, '[]', ?)`,
  ).run(verDoc.key, verDoc.size, verDoc.hash, JSON.stringify({ legalName: 'Veridian Cloud B.V.', registrationNumber: 'KVK-81920441' }), twoDaysAgo);

  db.prepare(
    `INSERT INTO verification_documents (id, case_id, tenant_id, document_type, original_filename, storage_key, mime_type, size_bytes, sha256_hash, malware_scan_status, classification, discrepancies_json, uploaded_at)
     VALUES ('doc_ver_2', 'case_veridian_nl', 'ten_finflow', 'UBO_DECLARATION', 'veridian_ubo_signed.txt', ?, 'text/plain', ?, ?, 'CLEAN', 'UBO_DECLARATION', '[]', ?)`,
  ).run(verDoc.key, verDoc.size, verDoc.hash, twoDaysAgo);

  db.prepare(
    `INSERT INTO verification_checks (id, case_id, tenant_id, check_type, provider_id, provider_name, is_simulated_provider, state, mandatory, attempt_count, summary, started_at, completed_at)
     VALUES ('chk_ver_1', 'case_veridian_nl', 'ten_finflow', 'BUSINESS_REGISTRY', 'prov_registry_mock', 'Global Corporate Registry Gateway [SIMULATED MOCK ADAPTER]', 1, 'PASSED', 1, 1, '[SIMULATED] KVK registry active.', ?, ?),
            ('chk_ver_2', 'case_veridian_nl', 'ten_finflow', 'OWNERSHIP_UBO', 'internal_ubo_engine', 'Aegis Ownership & UBO Graph Engine', 0, 'PASSED', 1, 1, '100% UBO verified (Bram van Dijk).', ?, ?),
            ('chk_ver_3', 'case_veridian_nl', 'ten_finflow', 'SANCTIONS_SCREENING', 'prov_screening_mock', 'Global Watchlist, Sanctions & PEP Aggregator [SIMULATED MOCK ADAPTER]', 1, 'PASSED', 1, 1, '[SIMULATED] No matches.', ?, ?)`,
  ).run(twoDaysAgo, yesterday, twoDaysAgo, yesterday, twoDaysAgo, yesterday);

  db.prepare(
    `INSERT INTO risk_assessments (id, case_id, tenant_id, score, level, factors_json, calculated_at)
     VALUES ('rsk_ver_1', 'case_veridian_nl', 'ten_finflow', 15, 'LOW', ?, ?)`,
  ).run(
    JSON.stringify([
      { code: 'JURISDICTION_EXPOSURE', label: 'Jurisdictional Exposure', category: 'GEOGRAPHY', points: 5, maxPoints: 30, explanation: 'Low-risk EU jurisdiction (NL).' },
      { code: 'BUSINESS_INDUSTRY', label: 'Business Activity & Industry', category: 'INDUSTRY', points: 5, maxPoints: 25, explanation: 'Standard B2B cloud SaaS.' },
      { code: 'OWNERSHIP_COMPLEXITY', label: 'Ownership & UBO Structure', category: 'OWNERSHIP', points: 5, maxPoints: 20, explanation: 'Direct 100% ownership.' },
    ]),
    yesterday,
  );

  db.prepare(
    `INSERT INTO verification_decisions (id, case_id, tenant_id, outcome, reason_codes_json, evidence_references_json, policy_pack_code, policy_version, rule_identifiers_json, risk_assessment_id, decided_by, is_automated, notes, decided_at)
     VALUES ('dec_ver_1', 'case_veridian_nl', 'ten_finflow', 'APPROVED', ?, ?, 'POLICY_EU_KYB_EXAMPLE', '2.1.0', ?, 'rsk_ver_1', 'SYSTEM_DETERMINISTIC_ENGINE', 1, 'Automated approval permitted under POLICY_EU_KYB_EXAMPLE v2.1.0.', ?)`,
  ).run(
    JSON.stringify(['ALL_MANDATORY_CHECKS_PASSED', 'POLICY_AUTOMATED_APPROVAL_ELIGIBLE']),
    JSON.stringify(['check:chk_ver_1:BUSINESS_REGISTRY:PASSED', 'check:chk_ver_2:OWNERSHIP_UBO:PASSED']),
    JSON.stringify(['RULE_DEC_010_AUTOMATED_APPROVAL']),
    yesterday,
  );

  // CASE 3: FinFlow EU - Individual KYC (ACTION_REQUIRED - missing passport doc)
  const kycSnap = db.prepare(`SELECT * FROM policy_packs WHERE id = 'pol_us_kyc_v1'`).get() as Record<string, unknown>;
  db.prepare(
    `INSERT INTO verification_cases (id, tenant_id, external_ref, case_type, state, jurisdiction, subject_title, policy_pack_id, policy_pack_code, policy_version, policy_snapshot_json, created_at, updated_at)
     VALUES ('case_kyc_elena', 'ten_finflow', 'FF-KYC-1092', 'KYC', 'ACTION_REQUIRED', 'FR', 'Claire Moreau (Individual KYC)', 'pol_us_kyc_v1', 'POLICY_GLOBAL_KYC_EXAMPLE', '1.2.0', ?, ?, ?)`,
  ).run(
    JSON.stringify({
      id: String(kycSnap.id),
      code: String(kycSnap.code),
      name: String(kycSnap.name),
      jurisdiction: String(kycSnap.jurisdiction),
      entityType: 'INDIVIDUAL',
      version: String(kycSnap.version),
      isExamplePrototype: true,
      effectiveDate: String(kycSnap.effective_date),
      uboThresholdPercent: 25,
      allowAutomatedApproval: true,
      retentionDays: 1825,
      requiredChecks: JSON.parse(String(kycSnap.required_checks_json)),
      requiredDocuments: JSON.parse(String(kycSnap.required_documents_json)),
      rules: JSON.parse(String(kycSnap.rules_json)),
      status: 'ACTIVE',
    }),
    yesterday,
    now,
  );

  db.prepare(
    `INSERT INTO verification_subjects (id, case_id, tenant_id, subject_type, full_name, date_of_birth, nationality, residential_address, id_document_type, id_document_number_masked, id_expiry_date, email, is_authorized_representative, authority_verified)
     VALUES ('sub_claire', 'case_kyc_elena', 'ten_finflow', 'INDIVIDUAL', 'Claire Moreau', '1991-09-22', 'FR', '14 Rue de Rivoli, 75004 Paris', 'PASSPORT', 'FR44***88', '2029-11-30', 'claire.moreau@studio-m.fr', 1, 1)`,
  ).run();

  db.prepare(
    `INSERT INTO verification_checks (id, case_id, tenant_id, check_type, provider_id, provider_name, is_simulated_provider, state, mandatory, attempt_count, summary)
     VALUES ('chk_cl_1', 'case_kyc_elena', 'ten_finflow', 'IDENTITY_VERIFICATION', 'prov_identity_mock', 'E-ID & Document Authenticity Engine [SIMULATED MOCK ADAPTER]', 1, 'PASSED', 1, 1, '[SIMULATED] Identity attributes validated.'),
            ('chk_cl_2', 'case_kyc_elena', 'ten_finflow', 'DOCUMENT_AUTHENTICITY', 'prov_identity_mock', 'E-ID & Document Authenticity Engine [SIMULATED MOCK ADAPTER]', 1, 'PENDING', 1, 0, 'Awaiting passport document upload from applicant.'),
            ('chk_cl_3', 'case_kyc_elena', 'ten_finflow', 'SANCTIONS_SCREENING', 'prov_screening_mock', 'Global Watchlist, Sanctions & PEP Aggregator [SIMULATED MOCK ADAPTER]', 1, 'PASSED', 1, 1, '[SIMULATED] No watchlist hits.')`,
  ).run();

  // CASE 4: Nordic Treasury Labs (TENANT ISOLATION DEMO CASE - invisible to FinFlow!)
  const ukSnap = db.prepare(`SELECT * FROM policy_packs WHERE id = 'pol_uk_kyb_v1'`).get() as Record<string, unknown>;
  db.prepare(
    `INSERT INTO verification_cases (id, tenant_id, external_ref, case_type, state, jurisdiction, subject_title, policy_pack_id, policy_pack_code, policy_version, policy_snapshot_json, created_at, updated_at)
     VALUES ('case_nordic_uk', 'ten_nordic', 'NTL-2026-0042', 'KYB', 'PENDING_REVIEW', 'UK', 'Thames Digital Assets Ltd', 'pol_uk_kyb_v1', 'POLICY_UK_KYB_EXAMPLE', '1.4.0', ?, ?, ?)`,
  ).run(
    JSON.stringify({
      id: String(ukSnap.id),
      code: String(ukSnap.code),
      name: String(ukSnap.name),
      jurisdiction: 'UK',
      entityType: 'BUSINESS',
      version: String(ukSnap.version),
      isExamplePrototype: true,
      effectiveDate: String(ukSnap.effective_date),
      uboThresholdPercent: 10, // Tightened by Nordic Treasury tenant policy!
      allowAutomatedApproval: false,
      retentionDays: 1825,
      requiredChecks: JSON.parse(String(ukSnap.required_checks_json)),
      requiredDocuments: JSON.parse(String(ukSnap.required_documents_json)),
      rules: JSON.parse(String(ukSnap.rules_json)),
      status: 'ACTIVE',
    }),
    yesterday,
    now,
  );

  db.prepare(
    `INSERT INTO business_entities (id, case_id, tenant_id, legal_name, registration_number, incorporation_country, legal_form, registered_address, operating_countries_json, business_activity, industry_risk_code, registry_verified_status)
     VALUES ('be_thames', 'case_nordic_uk', 'ten_nordic', 'Thames Digital Assets Ltd', '12884920', 'UK', 'Private Limited Company', '22 Bishopsgate, London EC2N 4BQ', ?, 'Institutional Digital Custody', 'CRYPTO_EXCHANGE', 'UNAVAILABLE')`,
  ).run(JSON.stringify(['UK', 'NO']));

  db.prepare(
    `INSERT INTO verification_checks (id, case_id, tenant_id, check_type, provider_id, provider_name, is_simulated_provider, state, mandatory, attempt_count, summary, error_code)
     VALUES ('chk_th_1', 'case_nordic_uk', 'ten_nordic', 'BUSINESS_REGISTRY', 'prov_registry_mock', 'Global Corporate Registry Gateway [SIMULATED MOCK ADAPTER]', 1, 'UNAVAILABLE', 1, 3, 'Companies House gateway timed out. Case held for retry without classifying entity as fraudulent.', 'PROVIDER_TIMEOUT'),
            ('chk_th_2', 'case_nordic_uk', 'ten_nordic', 'SANCTIONS_SCREENING', 'prov_screening_mock', 'Global Watchlist, Sanctions & PEP Aggregator [SIMULATED MOCK ADAPTER]', 1, 'PASSED', 1, 1, '[SIMULATED] No sanctions matches.', NULL)`,
  ).run();

  // 7. Compliance Knowledge Base (RAG)
  const kDocs = [
    {
      id: 'kdoc_eu_amld_ubo',
      title: 'EU AMLD6 Beneficial Ownership & Multi-Layer Calculation Standard',
      jurisdiction: 'EU',
      sourceType: 'REGULATORY_PUBLICATION',
      version: '2.1',
      effectiveDate: '2025-07-01',
      approvalStatus: 'APPROVED',
      policyId: 'pol_eu_kyb_v2',
      sourceRef: 'REG-EU-AMLD6-ART-51',
      content: `Under the EU Anti-Money Laundering framework guidance used in this prototype, any natural person who ultimately owns or controls more than 25% of the shares or voting rights of a corporate entity—directly or indirectly through intermediate holding companies—qualifies as an Ultimate Beneficial Owner (UBO).\n\nWhen multiple indirect ownership paths exist from a natural person to the target company, economic ownership must be summed across distinct paths without double-counting equity at intermediate layers. Legal control mechanisms such as board appointment rights or majority voting agreements must be evaluated independently from economic equity percentages.\n\nIf no natural person meets the ownership threshold, senior managing officials must be identified and verified as fallback control persons.`,
    },
    {
      id: 'kdoc_pep_edd',
      title: 'Politically Exposed Persons (PEP) & Discrepancy Escalation SOP',
      jurisdiction: 'GLOBAL',
      sourceType: 'INTERNAL_PROCEDURE',
      version: '1.4',
      effectiveDate: '2026-01-01',
      approvalStatus: 'APPROVED',
      policyId: null,
      sourceRef: 'SOP-COMP-PEP-04',
      content: `Potential PEP or Sanctions matches returned by screening providers must NEVER be cleared automatically by an AI model or heuristic score. A qualified Compliance Officer must inspect matching attributes against conflicting attributes (such as Date of Birth, Nationality, or Middle Name) and record an explicit clearance or confirmation rationale.\n\nWhen document extraction reveals a mismatch in registered address or legal entity name, the case must transition to PENDING_REVIEW or ACTION_REQUIRED. Provider timeouts or UNAVAILABLE responses must trigger bounded retries and must never be interpreted as a fraudulent entity or a failed identity check.`,
    },
    {
      id: 'kdoc_uk_psc',
      title: 'UK Companies House PSC & Enhanced Crypto Custody Verification',
      jurisdiction: 'UK',
      sourceType: 'POLICY_GUIDANCE',
      version: '1.2',
      effectiveDate: '2026-02-01',
      approvalStatus: 'APPROVED',
      policyId: 'pol_uk_kyb_v1',
      sourceRef: 'UK-PSC-GUIDANCE-2026',
      content: `UK corporate entities require verification against the Register of People with Significant Control (PSC). For regulated digital asset or treasury businesses, automated approval is prohibited regardless of numeric risk score, and tenants may tighten the UBO/PSC inspection threshold (e.g., down to 10%) while preserving all mandatory statutory checks.`,
    },
  ];

  const kdStmt = db.prepare(
    `INSERT INTO knowledge_documents (id, title, jurisdiction, source_type, version, effective_date, approval_status, policy_id, source_ref, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const kcStmt = db.prepare(
    `INSERT INTO knowledge_chunks (id, document_id, chunk_index, content, embedding_json)
     VALUES (?, ?, ?, ?, NULL)`,
  );

  for (const kd of kDocs) {
    kdStmt.run(
      kd.id,
      kd.title,
      kd.jurisdiction,
      kd.sourceType,
      kd.version,
      kd.effectiveDate,
      kd.approvalStatus,
      kd.policyId,
      kd.sourceRef,
      kd.content,
      twoDaysAgo,
    );
    const chunks = chunkText(kd.content);
    chunks.forEach((c, idx) => {
      kcStmt.run(`kch_${kd.id}_${idx}`, kd.id, idx, c);
    });
  }

  // 8. Seed Audit Events & Webhook Deliveries
  db.prepare(
    `INSERT INTO audit_events (id, tenant_id, case_id, actor_id, actor_role, event_category, action, target_type, target_id, correlation_id, metadata_json, created_at)
     VALUES ('aud_seed_1', 'ten_finflow', 'case_aurora_de', 'usr_finflow_admin', 'TENANT_ADMIN', 'AUDIT', 'CASE_CREATED', 'verification_case', 'case_aurora_de', 'corr_seed_001', '{"jurisdiction":"DE"}', ?),
            ('aud_seed_2', 'ten_finflow', 'case_aurora_de', 'SYSTEM_DETERMINISTIC_ENGINE', 'SYSTEM', 'DECISION', 'CASE_EVALUATED_PENDING_REVIEW', 'verification_decision', 'dec_aurora_1', 'corr_seed_002', '{"reason":"PEP_MATCH_AND_ADDRESS_DISCREPANCY"}', ?),
            ('aud_seed_3', 'ten_finflow', 'case_veridian_nl', 'SYSTEM_DETERMINISTIC_ENGINE', 'SYSTEM', 'DECISION', 'CASE_EVALUATED_APPROVED', 'verification_decision', 'dec_ver_1', 'corr_seed_003', '{"automated":true}', ?)`,
  ).run(yesterday, yesterday, yesterday);

  db.prepare(
    `INSERT INTO webhook_deliveries (id, endpoint_id, tenant_id, event_id, event_type, case_id, status, http_status, signature_header, payload_json, attempts, created_at)
     VALUES ('whd_seed_1', 'wh_finflow_1', 'ten_finflow', 'evt_seed_991', 'case.approved', 'case_veridian_nl', 'DELIVERED', 200, 't=1765344000,v1=8c4f9b2e110a...', '{"eventId":"evt_seed_991","eventType":"case.approved","caseId":"case_veridian_nl"}', 1, ?)`,
  ).run(yesterday);

  // 9. Run Deterministic AI Evaluation Suite on seed
  runDeterministicAiEvaluationSuite(db);
}
