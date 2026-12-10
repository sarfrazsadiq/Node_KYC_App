import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function createDatabase(dbPath?: string): DatabaseSync {
  const targetPath = dbPath ?? path.resolve(process.cwd(), 'storage', 'aegis_verify.sqlite');
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  runMigrations(db);
  return db;
}

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      plan TEXT NOT NULL,
      status TEXT NOT NULL,
      primary_jurisdiction TEXT NOT NULL,
      data_residency_region TEXT NOT NULL,
      settings_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL,
      tenant_id TEXT REFERENCES tenants(id),
      permissions_json TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL,
      scopes_json TEXT NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      last_used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS webhook_endpoints (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      url TEXT NOT NULL,
      events_json TEXT NOT NULL,
      secret_hash TEXT NOT NULL,
      secret_prefix TEXT NOT NULL,
      signing_secret TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id TEXT PRIMARY KEY,
      endpoint_id TEXT NOT NULL REFERENCES webhook_endpoints(id),
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      event_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      case_id TEXT NOT NULL,
      status TEXT NOT NULL,
      http_status INTEGER NOT NULL,
      signature_header TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS policy_packs (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      jurisdiction TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      version TEXT NOT NULL,
      is_example_prototype INTEGER NOT NULL DEFAULT 1,
      effective_date TEXT NOT NULL,
      ubo_threshold_percent REAL NOT NULL,
      allow_automated_approval INTEGER NOT NULL DEFAULT 0,
      retention_days INTEGER NOT NULL,
      required_checks_json TEXT NOT NULL,
      required_documents_json TEXT NOT NULL,
      rules_json TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS verification_cases (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      external_ref TEXT NOT NULL,
      case_type TEXT NOT NULL,
      state TEXT NOT NULL,
      jurisdiction TEXT NOT NULL,
      subject_title TEXT NOT NULL,
      policy_pack_id TEXT NOT NULL REFERENCES policy_packs(id),
      policy_pack_code TEXT NOT NULL,
      policy_version TEXT NOT NULL,
      policy_snapshot_json TEXT NOT NULL,
      assigned_operator_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cases_tenant_state ON verification_cases(tenant_id, state);

    CREATE TABLE IF NOT EXISTS business_entities (
      id TEXT PRIMARY KEY,
      case_id TEXT UNIQUE NOT NULL REFERENCES verification_cases(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      legal_name TEXT NOT NULL,
      registration_number TEXT NOT NULL,
      incorporation_country TEXT NOT NULL,
      legal_form TEXT NOT NULL,
      registered_address TEXT NOT NULL,
      operating_countries_json TEXT NOT NULL,
      business_activity TEXT NOT NULL,
      industry_risk_code TEXT NOT NULL,
      registry_identifier TEXT,
      expected_saas_use TEXT,
      registry_verified_status TEXT NOT NULL DEFAULT 'PENDING',
      registry_snapshot_json TEXT
    );

    CREATE TABLE IF NOT EXISTS verification_subjects (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES verification_cases(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      subject_type TEXT NOT NULL,
      full_name TEXT NOT NULL,
      date_of_birth TEXT,
      nationality TEXT,
      residential_address TEXT,
      id_document_type TEXT,
      id_document_number_masked TEXT,
      id_expiry_date TEXT,
      email TEXT,
      is_authorized_representative INTEGER NOT NULL DEFAULT 0,
      authority_verified INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS ownership_nodes (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES verification_cases(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      node_type TEXT NOT NULL,
      name TEXT NOT NULL,
      jurisdiction TEXT NOT NULL,
      registration_or_id TEXT,
      is_director INTEGER NOT NULL DEFAULT 0,
      is_authorized_rep INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS ownership_edges (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES verification_cases(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      source_node_id TEXT NOT NULL REFERENCES ownership_nodes(id) ON DELETE CASCADE,
      target_node_id TEXT NOT NULL REFERENCES ownership_nodes(id) ON DELETE CASCADE,
      ownership_percent REAL NOT NULL,
      voting_rights_percent REAL NOT NULL,
      control_type TEXT NOT NULL,
      evidence_ref TEXT,
      valid_from TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS verification_checks (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES verification_cases(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      check_type TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      is_simulated_provider INTEGER NOT NULL DEFAULT 1,
      state TEXT NOT NULL,
      mandatory INTEGER NOT NULL DEFAULT 1,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL,
      evidence_json TEXT NOT NULL DEFAULT '{}',
      started_at TEXT,
      completed_at TEXT,
      error_code TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_checks_case ON verification_checks(case_id);

    CREATE TABLE IF NOT EXISTS verification_documents (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES verification_cases(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      subject_id TEXT REFERENCES verification_subjects(id),
      document_type TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256_hash TEXT NOT NULL,
      malware_scan_status TEXT NOT NULL,
      classification TEXT NOT NULL,
      extracted_fields_json TEXT,
      discrepancies_json TEXT,
      ai_task_id TEXT,
      ai_model TEXT,
      ai_prompt_version TEXT,
      uploaded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS screening_matches (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES verification_cases(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      subject_name TEXT NOT NULL,
      subject_type TEXT NOT NULL,
      list_category TEXT NOT NULL,
      source_name TEXT NOT NULL,
      matched_name TEXT NOT NULL,
      match_score REAL NOT NULL,
      outcome TEXT NOT NULL,
      matching_attributes_json TEXT NOT NULL,
      conflicting_attributes_json TEXT NOT NULL,
      evidence_summary TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      is_simulated_provider INTEGER NOT NULL DEFAULT 1,
      resolved_by TEXT,
      resolution_reason TEXT,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS risk_assessments (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES verification_cases(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      score INTEGER NOT NULL,
      level TEXT NOT NULL,
      factors_json TEXT NOT NULL,
      calculated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS verification_decisions (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES verification_cases(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      outcome TEXT NOT NULL,
      reason_codes_json TEXT NOT NULL,
      evidence_references_json TEXT NOT NULL,
      policy_pack_code TEXT NOT NULL,
      policy_version TEXT NOT NULL,
      rule_identifiers_json TEXT NOT NULL,
      risk_assessment_id TEXT NOT NULL,
      decided_by TEXT NOT NULL,
      is_automated INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      decided_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_tasks (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      case_id TEXT REFERENCES verification_cases(id) ON DELETE CASCADE,
      task_type TEXT NOT NULL,
      model_provider TEXT NOT NULL,
      model_name TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      schema_version TEXT NOT NULL,
      status TEXT NOT NULL,
      token_usage INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      output_json TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS knowledge_documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      jurisdiction TEXT NOT NULL,
      source_type TEXT NOT NULL,
      version TEXT NOT NULL,
      effective_date TEXT NOT NULL,
      approval_status TEXT NOT NULL,
      policy_id TEXT,
      source_ref TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_chunks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      embedding_json TEXT
    );

    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      case_id TEXT NOT NULL REFERENCES verification_cases(id) ON DELETE CASCADE,
      goal TEXT NOT NULL,
      status TEXT NOT NULL,
      model_name TEXT NOT NULL,
      tool_calls_count INTEGER NOT NULL DEFAULT 0,
      max_tool_calls INTEGER NOT NULL DEFAULT 5,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      summary_report TEXT NOT NULL,
      recommended_next_action TEXT NOT NULL,
      citations_json TEXT NOT NULL,
      prompt_injection_detected INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_tool_calls (
      id TEXT PRIMARY KEY,
      agent_run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
      tool_name TEXT NOT NULL,
      input_json TEXT NOT NULL,
      output_summary TEXT NOT NULL,
      allowed INTEGER NOT NULL DEFAULT 1,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      case_id TEXT,
      actor_id TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      event_category TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      correlation_id TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_tenant_created ON audit_events(tenant_id, created_at);

    CREATE TABLE IF NOT EXISTS provider_configs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      is_simulated INTEGER NOT NULL DEFAULT 1,
      circuit_state TEXT NOT NULL DEFAULT 'CLOSED',
      simulate_failure INTEGER NOT NULL DEFAULT 0,
      avg_latency_ms INTEGER NOT NULL DEFAULT 180,
      total_calls INTEGER NOT NULL DEFAULT 0,
      failed_calls INTEGER NOT NULL DEFAULT 0,
      last_checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      idempotency_key TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (idempotency_key, tenant_id, method, path)
    );

    CREATE TABLE IF NOT EXISTS ai_evaluations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      passed INTEGER NOT NULL,
      deterministic_score REAL NOT NULL,
      notes TEXT NOT NULL,
      last_run_at TEXT NOT NULL
    );
  `);
}
