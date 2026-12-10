import {
  BusinessEntityDTO,
  ComputedUboDTO,
  DecisionOutcome,
  PolicyPackDTO,
  RiskFactorDTO,
  RiskLevel,
  ScreeningMatchDTO,
  VerificationCheckDTO,
  VerificationDocumentDTO,
  VerificationSubjectDTO,
} from '../../src/shared/types.js';

const HIGH_RISK_JURISDICTIONS = new Set(['BVI', 'KY', 'PA', 'AE', 'TR']);
const MEDIUM_RISK_JURISDICTIONS = new Set(['CY', 'MT', 'HK', 'SG', 'US-DE']);
const HIGH_RISK_INDUSTRIES = new Set(['CRYPTO_EXCHANGE', 'GAMBLING', 'MONEY_SERVICES', 'ARMS']);

export interface RiskCalculationInput {
  caseType: 'KYB' | 'KYC';
  jurisdiction: string;
  businessEntity: BusinessEntityDTO | null;
  subjects: VerificationSubjectDTO[];
  computedUbos: ComputedUboDTO[];
  documents: VerificationDocumentDTO[];
  screeningMatches: ScreeningMatchDTO[];
  checks: VerificationCheckDTO[];
}

export function calculateRiskAssessment(input: RiskCalculationInput): {
  score: number;
  level: RiskLevel;
  factors: RiskFactorDTO[];
} {
  const factors: RiskFactorDTO[] = [];

  // 1. Jurisdictional Exposure
  let jurisPoints = 5;
  let jurisExp = `Standard baseline risk for incorporation jurisdiction ${input.jurisdiction}.`;
  if (HIGH_RISK_JURISDICTIONS.has(input.jurisdiction)) {
    jurisPoints = 30;
    jurisExp = `Elevated AML/FATF monitoring risk associated with jurisdiction ${input.jurisdiction}.`;
  } else if (MEDIUM_RISK_JURISDICTIONS.has(input.jurisdiction)) {
    jurisPoints = 18;
    jurisExp = `Moderate cross-border corporate transparency risk for ${input.jurisdiction}.`;
  }
  factors.push({
    code: 'JURISDICTION_EXPOSURE',
    label: 'Jurisdictional Exposure',
    category: 'GEOGRAPHY',
    points: jurisPoints,
    maxPoints: 30,
    explanation: jurisExp,
  });

  // 2. Industry & Business Activity
  let industryPoints = 5;
  let industryExp = 'Standard commercial B2B SaaS risk profile.';
  const industryCode = input.businessEntity?.industryRiskCode ?? 'STANDARD_SAAS';
  if (HIGH_RISK_INDUSTRIES.has(industryCode)) {
    industryPoints = 25;
    industryExp = `High-scrutiny regulated industry sector (${industryCode}).`;
  } else if (industryCode === 'FINTECH_PAYMENTS') {
    industryPoints = 14;
    industryExp = 'Financial services / payments sector requiring enhanced scrutiny.';
  }
  factors.push({
    code: 'BUSINESS_INDUSTRY',
    label: 'Business Activity & Industry',
    category: 'INDUSTRY',
    points: industryPoints,
    maxPoints: 25,
    explanation: industryExp,
  });

  // 3. Ownership Complexity
  let ownershipPoints = 0;
  let ownershipExp = 'Simple direct ownership or individual KYC case.';
  if (input.caseType === 'KYB') {
    const multiLayerCount = input.computedUbos.filter((u) =>
      u.paths.some((p) => p.pathNames.length > 2),
    ).length;
    if (multiLayerCount > 0) {
      ownershipPoints = 15;
      ownershipExp = `${multiLayerCount} beneficial owner(s) hold equity through multi-layer corporate structures.`;
    } else if (input.computedUbos.length === 0) {
      ownershipPoints = 18;
      ownershipExp = 'No beneficial owners identified above policy threshold; control verification required.';
    } else {
      ownershipPoints = 5;
      ownershipExp = 'Direct transparent ownership structure.';
    }
  }
  factors.push({
    code: 'OWNERSHIP_COMPLEXITY',
    label: 'Ownership & UBO Structure',
    category: 'OWNERSHIP',
    points: ownershipPoints,
    maxPoints: 20,
    explanation: ownershipExp,
  });

  // 4. Screening Outcomes
  let screeningPoints = 0;
  let screeningExp = 'No unresolved sanctions, PEP, or adverse media matches.';
  const confirmed = input.screeningMatches.filter((m) => m.outcome === 'CONFIRMED_MATCH');
  const open = input.screeningMatches.filter(
    (m) => m.outcome === 'POTENTIAL_MATCH' || m.outcome === 'MATCH_UNDER_REVIEW',
  );
  if (confirmed.length > 0) {
    screeningPoints = 40;
    screeningExp = `${confirmed.length} confirmed sanctions/watchlist match(es) detected.`;
  } else if (open.length > 0) {
    screeningPoints = 22;
    screeningExp = `${open.length} unresolved potential screening match(es) pending human review.`;
  }
  factors.push({
    code: 'SCREENING_OUTCOMES',
    label: 'Sanctions, PEP & Adverse Media',
    category: 'SCREENING',
    points: screeningPoints,
    maxPoints: 40,
    explanation: screeningExp,
  });

  // 5. Identity & Document Discrepancies
  let discrepancyPoints = 0;
  let discrepancyExp = 'Submitted details align with extracted document and registry evidence.';
  const allDiscrepancies = input.documents.flatMap((d) => d.discrepanciesJson ?? []);
  const highSeverity = allDiscrepancies.filter((d) => d.severity === 'HIGH');
  if (highSeverity.length > 0) {
    discrepancyPoints = 20;
    discrepancyExp = `${highSeverity.length} high-severity data discrepancy(ies) found between application and evidence.`;
  } else if (allDiscrepancies.length > 0) {
    discrepancyPoints = 10;
    discrepancyExp = `${allDiscrepancies.length} minor/moderate discrepancy(ies) flagged for review.`;
  }
  factors.push({
    code: 'EVIDENCE_DISCREPANCIES',
    label: 'Document & Registry Consistency',
    category: 'EVIDENCE',
    points: discrepancyPoints,
    maxPoints: 20,
    explanation: discrepancyExp,
  });

  const score = Math.min(
    100,
    factors.reduce((sum, f) => sum + f.points, 0),
  );
  const level: RiskLevel = score >= 60 ? 'HIGH' : score >= 30 ? 'MEDIUM' : 'LOW';

  return { score, level, factors };
}

export interface DeterministicDecisionResult {
  outcome: DecisionOutcome;
  reasonCodes: string[];
  ruleIdentifiers: string[];
  evidenceReferences: string[];
  recommendedCaseState: 'APPROVED' | 'REJECTED' | 'PENDING_REVIEW' | 'ACTION_REQUIRED';
  isAutomatedEligible: boolean;
}

/**
 * Deterministic rule-based Decision Engine.
 * AI outputs NEVER directly approve or reject cases; they only supply structured
 * evidence and discrepancy flags evaluated by these deterministic rules.
 */
export function evaluateDeterministicDecision(params: {
  policy: PolicyPackDTO;
  checks: VerificationCheckDTO[];
  documents: VerificationDocumentDTO[];
  screeningMatches: ScreeningMatchDTO[];
  riskScore: number;
  riskLevel: RiskLevel;
  businessEntity: BusinessEntityDTO | null;
  caseType: 'KYB' | 'KYC';
}): DeterministicDecisionResult {
  const {
    policy,
    checks,
    documents,
    screeningMatches,
    riskLevel,
    businessEntity,
    caseType,
  } = params;

  const reasonCodes: string[] = [];
  const ruleIdentifiers: string[] = [];
  const evidenceReferences: string[] = [];

  for (const c of checks) evidenceReferences.push(`check:${c.id}:${c.checkType}:${c.state}`);
  for (const d of documents) evidenceReferences.push(`doc:${d.id}:${d.documentType}`);
  for (const m of screeningMatches) evidenceReferences.push(`screening:${m.id}:${m.outcome}`);

  // Rule 1: Confirmed Sanctions Match -> Immediate REJECTED
  const confirmedSanctions = screeningMatches.filter(
    (m) => m.outcome === 'CONFIRMED_MATCH' && m.listCategory === 'SANCTIONS',
  );
  if (confirmedSanctions.length > 0) {
    reasonCodes.push('CONFIRMED_SANCTIONS_MATCH');
    ruleIdentifiers.push('RULE_DEC_001_SANCTIONS_PROHIBITION');
    return {
      outcome: 'REJECTED',
      reasonCodes,
      ruleIdentifiers,
      evidenceReferences,
      recommendedCaseState: 'REJECTED',
      isAutomatedEligible: false,
    };
  }

  // Rule 2: Dissolved / Non-Existent Legal Entity -> REJECTED
  if (caseType === 'KYB' && businessEntity?.registryVerifiedStatus === 'DISSOLVED') {
    reasonCodes.push('ENTITY_DISSOLVED_IN_REGISTRY');
    ruleIdentifiers.push('RULE_DEC_002_ENTITY_EXISTENCE');
    return {
      outcome: 'REJECTED',
      reasonCodes,
      ruleIdentifiers,
      evidenceReferences,
      recommendedCaseState: 'REJECTED',
      isAutomatedEligible: false,
    };
  }

  // Rule 3: Failed Mandatory Checks -> REJECTED or ACTION_REQUIRED
  const failedMandatory = checks.filter((c) => c.mandatory && c.state === 'FAILED');
  if (failedMandatory.length > 0) {
    reasonCodes.push(...failedMandatory.map((c) => `MANDATORY_CHECK_FAILED_${c.checkType}`));
    ruleIdentifiers.push('RULE_DEC_003_MANDATORY_CHECK_FAILURE');
    return {
      outcome: 'PENDING_REVIEW',
      reasonCodes,
      ruleIdentifiers,
      evidenceReferences,
      recommendedCaseState: 'PENDING_REVIEW',
      isAutomatedEligible: false,
    };
  }

  // Rule 4: Provider Unavailable / Timeout / Pending -> NEVER auto-approve AND NEVER classify as fraudulent
  const incompleteOrUnavailable = checks.filter(
    (c) =>
      c.mandatory &&
      (c.state === 'UNAVAILABLE' ||
        c.state === 'RETRY_PENDING' ||
        c.state === 'PENDING' ||
        c.state === 'RUNNING'),
  );
  if (incompleteOrUnavailable.length > 0) {
    reasonCodes.push('MANDATORY_CHECKS_INCOMPLETE_OR_PROVIDER_UNAVAILABLE');
    ruleIdentifiers.push('RULE_DEC_004_INCOMPLETE_EVIDENCE_GUARD');
    return {
      outcome: 'PENDING_REVIEW',
      reasonCodes,
      ruleIdentifiers,
      evidenceReferences,
      recommendedCaseState: 'PENDING_REVIEW',
      isAutomatedEligible: false,
    };
  }

  // Rule 5: Missing Required Documents
  const uploadedDocTypes = new Set(documents.map((d) => d.documentType));
  const missingDocs = policy.requiredDocuments.filter((req) => !uploadedDocTypes.has(req));
  if (missingDocs.length > 0) {
    reasonCodes.push(`MISSING_REQUIRED_DOCUMENTS:${missingDocs.join(',')}`);
    ruleIdentifiers.push('RULE_DEC_005_DOCUMENT_COMPLETENESS');
    return {
      outcome: 'ACTION_REQUIRED',
      reasonCodes,
      ruleIdentifiers,
      evidenceReferences,
      recommendedCaseState: 'ACTION_REQUIRED',
      isAutomatedEligible: false,
    };
  }

  // Rule 6: Unresolved Screening Matches (Potential / Under Review / Unavailable)
  const unresolvedMatches = screeningMatches.filter(
    (m) =>
      m.outcome === 'POTENTIAL_MATCH' ||
      m.outcome === 'MATCH_UNDER_REVIEW' ||
      m.outcome === 'UNAVAILABLE',
  );
  if (unresolvedMatches.length > 0) {
    reasonCodes.push('UNRESOLVED_SCREENING_MATCHES');
    ruleIdentifiers.push('RULE_DEC_006_SCREENING_HUMAN_RESOLUTION');
    return {
      outcome: 'PENDING_REVIEW',
      reasonCodes,
      ruleIdentifiers,
      evidenceReferences,
      recommendedCaseState: 'PENDING_REVIEW',
      isAutomatedEligible: false,
    };
  }

  // Rule 7: Checks Requiring Review or High Discrepancies
  const reviewChecks = checks.filter((c) => c.state === 'REVIEW_REQUIRED');
  const discrepancies = documents.flatMap((d) => d.discrepanciesJson ?? []);
  if (reviewChecks.length > 0 || discrepancies.some((d) => d.severity !== 'LOW')) {
    reasonCodes.push('DISCREPANCY_OR_REVIEW_FLAGGED');
    ruleIdentifiers.push('RULE_DEC_007_DISCREPANCY_ESCALATION');
    return {
      outcome: 'PENDING_REVIEW',
      reasonCodes,
      ruleIdentifiers,
      evidenceReferences,
      recommendedCaseState: 'PENDING_REVIEW',
      isAutomatedEligible: false,
    };
  }

  // Rule 8: High Risk requires Enhanced Due Diligence (Human Review)
  if (riskLevel === 'HIGH') {
    reasonCodes.push('HIGH_RISK_EDD_REQUIRED');
    ruleIdentifiers.push('RULE_DEC_008_HIGH_RISK_HUMAN_GATE');
    return {
      outcome: 'PENDING_REVIEW',
      reasonCodes,
      ruleIdentifiers,
      evidenceReferences,
      recommendedCaseState: 'PENDING_REVIEW',
      isAutomatedEligible: false,
    };
  }

  // Rule 9: Automated Decision Restriction Check
  if (!policy.allowAutomatedApproval) {
    reasonCodes.push('POLICY_PROHIBITS_AUTOMATED_APPROVAL');
    ruleIdentifiers.push('RULE_DEC_009_POLICY_HUMAN_SIGN_OFF');
    return {
      outcome: 'PENDING_REVIEW',
      reasonCodes,
      ruleIdentifiers,
      evidenceReferences,
      recommendedCaseState: 'PENDING_REVIEW',
      isAutomatedEligible: false,
    };
  }

  // All mandatory checks PASSED, no unresolved matches, LOW/MEDIUM risk, auto-approval permitted
  reasonCodes.push('ALL_MANDATORY_CHECKS_PASSED', 'POLICY_AUTOMATED_APPROVAL_ELIGIBLE');
  ruleIdentifiers.push('RULE_DEC_010_AUTOMATED_APPROVAL');
  return {
    outcome: 'APPROVED',
    reasonCodes,
    ruleIdentifiers,
    evidenceReferences,
    recommendedCaseState: 'APPROVED',
    isAutomatedEligible: true,
  };
}
