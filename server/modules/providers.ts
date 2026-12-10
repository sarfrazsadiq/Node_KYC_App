import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import {
  BusinessEntityDTO,
  CheckState,
  CheckType,
  ScreeningOutcome,
  VerificationSubjectDTO,
} from '../../src/shared/types.js';

export interface NormalizedProviderResult {
  providerId: string;
  providerName: string;
  isSimulated: true;
  state: CheckState;
  summary: string;
  evidence: Record<string, unknown>;
  errorCode?: string;
}

export interface NormalizedScreeningHit {
  subjectName: string;
  subjectType: 'BUSINESS' | 'INDIVIDUAL';
  listCategory: 'SANCTIONS' | 'PEP' | 'ADVERSE_MEDIA' | 'WATCHLIST';
  sourceName: string;
  matchedName: string;
  matchScore: number;
  outcome: ScreeningOutcome;
  matchingAttributes: string[];
  conflictingAttributes: string[];
  evidenceSummary: string;
  providerId: string;
  isSimulatedProvider: true;
}

export interface IdentityVerificationProvider {
  readonly id: string;
  readonly name: string;
  verifyIndividual(subject: VerificationSubjectDTO): Promise<NormalizedProviderResult>;
}

export interface BusinessRegistryProvider {
  readonly id: string;
  readonly name: string;
  lookupCompany(entity: BusinessEntityDTO): Promise<NormalizedProviderResult>;
}

export interface SanctionsAndPepProvider {
  readonly id: string;
  readonly name: string;
  screenSubjects(
    entity: BusinessEntityDTO | null,
    subjects: VerificationSubjectDTO[],
  ): Promise<{
    state: CheckState;
    hits: NormalizedScreeningHit[];
    summary: string;
    errorCode?: string;
  }>;
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function executeWithResilience<T>(
  db: DatabaseSync,
  providerId: string,
  fn: () => Promise<T>,
  options: { maxRetries?: number; timeoutMs?: number } = {},
): Promise<{ ok: true; value: T; attempts: number } | { ok: false; error: string; attempts: number }> {
  const maxRetries = options.maxRetries ?? 2;
  const timeoutMs = options.timeoutMs ?? 2500;

  const cfg = db
    .prepare(`SELECT * FROM provider_configs WHERE id = ?`)
    .get(providerId) as Record<string, unknown> | undefined;

  if (cfg && cfg.circuit_state === 'OPEN') {
    return { ok: false, error: 'CIRCUIT_BREAKER_OPEN', attempts: 0 };
  }

  let attempts = 0;
  let lastError = 'PROVIDER_TIMEOUT';

  for (let i = 0; i <= maxRetries; i++) {
    attempts++;
    try {
      if (cfg && Number(cfg.simulate_failure) === 1) {
        throw new Error('SIMULATED_PROVIDER_UNAVAILABLE');
      }

      const result = await Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('PROVIDER_TIMEOUT')), timeoutMs),
        ),
      ]);

      db.prepare(
        `UPDATE provider_configs
         SET total_calls = total_calls + 1, circuit_state = 'CLOSED', last_checked_at = ?
         WHERE id = ?`,
      ).run(new Date().toISOString(), providerId);

      return { ok: true, value: result, attempts };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'UNKNOWN_PROVIDER_ERROR';
      if (i < maxRetries) {
        const backoff = 40 * Math.pow(2, i) + Math.floor(Math.random() * 25);
        await sleep(backoff);
      }
    }
  }

  db.prepare(
    `UPDATE provider_configs
     SET total_calls = total_calls + 1,
         failed_calls = failed_calls + 1,
         last_checked_at = ?
     WHERE id = ?`,
  ).run(new Date().toISOString(), providerId);

  return { ok: false, error: lastError, attempts };
}

export class MockBusinessRegistryAdapter implements BusinessRegistryProvider {
  public readonly id = 'prov_registry_mock';
  public readonly name = 'Global Corporate Registry Gateway [SIMULATED MOCK ADAPTER]';

  async lookupCompany(entity: BusinessEntityDTO): Promise<NormalizedProviderResult> {
    const regUpper = entity.registrationNumber.toUpperCase();
    const isDissolved = regUpper.includes('DISSOLVED') || regUpper.includes('9999');
    const hasAddressMismatch = entity.legalName.toLowerCase().includes('mismatch');

    const registryStatus = isDissolved ? 'DISSOLVED' : 'ACTIVE';
    const state: CheckState = isDissolved
      ? 'FAILED'
      : hasAddressMismatch
        ? 'REVIEW_REQUIRED'
        : 'PASSED';

    return {
      providerId: this.id,
      providerName: this.name,
      isSimulated: true,
      state,
      summary: isDissolved
        ? `[SIMULATED] Registry lookup indicates entity ${entity.legalName} (${entity.registrationNumber}) is DISSOLVED.`
        : hasAddressMismatch
          ? `[SIMULATED] Entity active in ${entity.incorporationCountry} registry, but registered address differs from submitted filing.`
          : `[SIMULATED] Active legal entity confirmed in ${entity.incorporationCountry} corporate registry.`,
      evidence: {
        simulatedNotice:
          'Simulated adapter response for prototype evaluation; does not reflect live national registry data.',
        registrySource: `${entity.incorporationCountry} Commercial Register (Simulated)`,
        legalName: entity.legalName,
        registrationNumber: entity.registrationNumber,
        status: registryStatus,
        registeredAddress: hasAddressMismatch
          ? '99 Old Registry Plaza, Historical Suite'
          : entity.registeredAddress,
        retrievedAt: new Date().toISOString(),
        recordId: `reg_${crypto.randomBytes(4).toString('hex')}`,
      },
    };
  }
}

export class MockIdentityVerificationAdapter implements IdentityVerificationProvider {
  public readonly id = 'prov_identity_mock';
  public readonly name = 'E-ID & Document Authenticity Engine [SIMULATED MOCK ADAPTER]';

  async verifyIndividual(subject: VerificationSubjectDTO): Promise<NormalizedProviderResult> {
    const expired =
      subject.idExpiryDate && new Date(subject.idExpiryDate).getTime() < Date.now();
    const state: CheckState = expired ? 'FAILED' : 'PASSED';

    return {
      providerId: this.id,
      providerName: this.name,
      isSimulated: true,
      state,
      summary: expired
        ? `[SIMULATED] Identity document for ${subject.fullName} is expired (${subject.idExpiryDate}).`
        : `[SIMULATED] Identity & liveness verification passed for ${subject.fullName}.`,
      evidence: {
        simulatedNotice:
          'Simulated identity check; do not treat as live biometric or government ID verification.',
        subjectName: subject.fullName,
        documentType: subject.idDocumentType ?? 'PASSPORT',
        expiryValid: !expired,
        livenessCheck: expired ? 'NOT_APPLICABLE' : 'SIMULATED_PASS',
        checkedAt: new Date().toISOString(),
      },
    };
  }
}

export class MockSanctionsAndPepAdapter implements SanctionsAndPepProvider {
  public readonly id = 'prov_screening_mock';
  public readonly name = 'Global Watchlist, Sanctions & PEP Aggregator [SIMULATED MOCK ADAPTER]';

  async screenSubjects(
    entity: BusinessEntityDTO | null,
    subjects: VerificationSubjectDTO[],
  ): Promise<{
    state: CheckState;
    hits: NormalizedScreeningHit[];
    summary: string;
    errorCode?: string;
  }> {
    const hits: NormalizedScreeningHit[] = [];

    if (entity) {
      const lower = entity.legalName.toLowerCase();
      if (lower.includes('sanction') || lower.includes('embargo')) {
        hits.push({
          subjectName: entity.legalName,
          subjectType: 'BUSINESS',
          listCategory: 'SANCTIONS',
          sourceName: 'EU Consolidated Sanctions List (Simulated)',
          matchedName: entity.legalName,
          matchScore: 0.97,
          outcome: 'POTENTIAL_MATCH',
          matchingAttributes: ['Legal Name', `Jurisdiction: ${entity.incorporationCountry}`],
          conflictingAttributes: [],
          evidenceSummary:
            '[SIMULATED] High-confidence sanctions list name hit requiring human compliance officer adjudication.',
          providerId: this.id,
          isSimulatedProvider: true,
        });
      }
    }

    for (const s of subjects) {
      const lower = s.fullName.toLowerCase();
      if (lower.includes('petrov') || lower.includes('pep') || lower.includes('minister')) {
        hits.push({
          subjectName: s.fullName,
          subjectType: 'INDIVIDUAL',
          listCategory: 'PEP',
          sourceName: 'Global Politically Exposed Persons Registry (Simulated)',
          matchedName: s.fullName,
          matchScore: 0.88,
          outcome: 'POTENTIAL_MATCH',
          matchingAttributes: ['Full Name', s.nationality ? `Nationality: ${s.nationality}` : 'Role'],
          conflictingAttributes: s.dateOfBirth ? [`DOB Partial Match`] : [],
          evidenceSummary:
            '[SIMULATED] Potential PEP Tier-1 association flagged; compliance officer must verify DOB and source of wealth.',
          providerId: this.id,
          isSimulatedProvider: true,
        });
      } else if (lower.includes('adverse') || lower.includes('fraud')) {
        hits.push({
          subjectName: s.fullName,
          subjectType: 'INDIVIDUAL',
          listCategory: 'ADVERSE_MEDIA',
          sourceName: 'Global Financial Press Archive (Simulated)',
          matchedName: s.fullName,
          matchScore: 0.79,
          outcome: 'POTENTIAL_MATCH',
          matchingAttributes: ['Name Token Match'],
          conflictingAttributes: ['Middle Initial Missing'],
          evidenceSummary:
            '[SIMULATED] Adverse media mention regarding regulatory inquiry; requires analyst review.',
          providerId: this.id,
          isSimulatedProvider: true,
        });
      }
    }

    const state: CheckState = hits.length > 0 ? 'REVIEW_REQUIRED' : 'PASSED';
    return {
      state,
      hits,
      summary:
        hits.length > 0
          ? `[SIMULATED] Screening surfaced ${hits.length} potential watchlist/PEP/media match(es) requiring review.`
          : '[SIMULATED] No sanctions, PEP, or adverse media matches identified.',
    };
  }
}

export function getProviderLabelForCheck(checkType: CheckType): {
  providerId: string;
  providerName: string;
} {
  switch (checkType) {
    case 'BUSINESS_REGISTRY':
      return {
        providerId: 'prov_registry_mock',
        providerName: 'Global Corporate Registry Gateway [SIMULATED MOCK ADAPTER]',
      };
    case 'IDENTITY_VERIFICATION':
    case 'DOCUMENT_AUTHENTICITY':
      return {
        providerId: 'prov_identity_mock',
        providerName: 'E-ID & Document Authenticity Engine [SIMULATED MOCK ADAPTER]',
      };
    case 'SANCTIONS_SCREENING':
    case 'PEP_ADVERSE_MEDIA':
      return {
        providerId: 'prov_screening_mock',
        providerName: 'Global Watchlist, Sanctions & PEP Aggregator [SIMULATED MOCK ADAPTER]',
      };
    case 'OWNERSHIP_UBO':
      return {
        providerId: 'internal_ubo_engine',
        providerName: 'Aegis Ownership & UBO Graph Engine',
      };
    case 'AI_DISCREPANCY_CHECK':
      return {
        providerId: 'prov_ai_gemini',
        providerName: 'Gemini Document Intelligence & Discrepancy Service',
      };
  }
}
