import { DatabaseSync } from 'node:sqlite';
import { CheckType, PolicyPackDTO, PolicyRuleDTO } from '../../src/shared/types.js';

export interface TenantPolicyOverride {
  stricterUboThresholdPercent?: number;
  requireManualReviewForAllHighRisk?: boolean;
  disableAutomatedApproval?: boolean;
  additionalRequiredChecks?: CheckType[];
}

export function rowToPolicyPack(row: Record<string, unknown>): PolicyPackDTO {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    jurisdiction: String(row.jurisdiction),
    entityType: row.entity_type as PolicyPackDTO['entityType'],
    version: String(row.version),
    isExamplePrototype: Boolean(row.is_example_prototype),
    effectiveDate: String(row.effective_date),
    uboThresholdPercent: Number(row.ubo_threshold_percent),
    allowAutomatedApproval: Boolean(row.allow_automated_approval),
    retentionDays: Number(row.retention_days),
    requiredChecks: JSON.parse(String(row.required_checks_json)) as CheckType[],
    requiredDocuments: JSON.parse(String(row.required_documents_json)) as string[],
    rules: JSON.parse(String(row.rules_json)) as PolicyRuleDTO[],
    status: row.status as PolicyPackDTO['status'],
  };
}

/**
 * Resolves the active Policy Pack for a jurisdiction & entity type, then applies
 * tenant configuration overrides. Tenant settings may ONLY tighten controls
 * (lower UBO threshold, add checks, disable auto-approval) and NEVER weaken
 * mandatory legal baselines.
 */
export function resolvePolicyForCase(
  db: DatabaseSync,
  jurisdiction: string,
  caseType: 'KYB' | 'KYC',
  tenantSettingsJson?: string,
): PolicyPackDTO {
  const entityType = caseType === 'KYB' ? 'BUSINESS' : 'INDIVIDUAL';

  // Exact jurisdiction + entity type match first
  let row = db
    .prepare(
      `SELECT * FROM policy_packs
       WHERE status = 'ACTIVE' AND jurisdiction = ? AND (entity_type = ? OR entity_type = 'ALL')
       ORDER BY effective_date DESC LIMIT 1`,
    )
    .get(jurisdiction, entityType) as Record<string, unknown> | undefined;

  // Fallback to GLOBAL/EU prototype example policy pack
  if (!row) {
    row = db
      .prepare(
        `SELECT * FROM policy_packs
         WHERE status = 'ACTIVE' AND (entity_type = ? OR entity_type = 'ALL')
         ORDER BY CASE WHEN jurisdiction = 'EU' THEN 0 ELSE 1 END, effective_date DESC LIMIT 1`,
      )
      .get(entityType) as Record<string, unknown> | undefined;
  }

  if (!row) {
    throw new Error(`No active policy pack available for ${jurisdiction} / ${caseType}`);
  }

  const base = rowToPolicyPack(row);
  if (!tenantSettingsJson) return base;

  let override: TenantPolicyOverride = {};
  try {
    override = JSON.parse(tenantSettingsJson) as TenantPolicyOverride;
  } catch {
    override = {};
  }

  const mergedChecks = Array.from(
    new Set([...base.requiredChecks, ...(override.additionalRequiredChecks ?? [])]),
  );

  // Tenant can only lower the UBO threshold (stricter), never raise it above legal baseline
  const effectiveUboThreshold =
    typeof override.stricterUboThresholdPercent === 'number' &&
    override.stricterUboThresholdPercent > 0 &&
    override.stricterUboThresholdPercent < base.uboThresholdPercent
      ? override.stricterUboThresholdPercent
      : base.uboThresholdPercent;

  // Tenant can disable automated approval, never enable it if policy prohibits it
  const allowAutomatedApproval = override.disableAutomatedApproval
    ? false
    : base.allowAutomatedApproval;

  return {
    ...base,
    uboThresholdPercent: effectiveUboThreshold,
    allowAutomatedApproval,
    requiredChecks: mergedChecks,
  };
}
