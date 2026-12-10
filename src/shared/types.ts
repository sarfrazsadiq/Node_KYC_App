export type UserRole = 'PLATFORM_OPERATOR' | 'TENANT_ADMIN' | 'COMPLIANCE_OPERATOR';

export type CaseType = 'KYB' | 'KYC';

export type CaseState =
  | 'CREATED'
  | 'COLLECTING_DATA'
  | 'READY_FOR_VERIFICATION'
  | 'VERIFYING'
  | 'EVALUATING'
  | 'PENDING_REVIEW'
  | 'ACTION_REQUIRED'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED'
  | 'EXPIRED'
  | 'CANCELLED';

export type CheckState =
  | 'PENDING'
  | 'RUNNING'
  | 'PASSED'
  | 'FAILED'
  | 'REVIEW_REQUIRED'
  | 'UNAVAILABLE'
  | 'RETRY_PENDING'
  | 'CANCELLED';

export type CheckType =
  | 'DOCUMENT_AUTHENTICITY'
  | 'IDENTITY_VERIFICATION'
  | 'BUSINESS_REGISTRY'
  | 'OWNERSHIP_UBO'
  | 'SANCTIONS_SCREENING'
  | 'PEP_ADVERSE_MEDIA'
  | 'AI_DISCREPANCY_CHECK';

export type ScreeningOutcome =
  | 'NO_MATCH'
  | 'POTENTIAL_MATCH'
  | 'MATCH_UNDER_REVIEW'
  | 'CONFIRMED_MATCH'
  | 'CLEARED_MATCH'
  | 'UNAVAILABLE';

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type DecisionOutcome =
  | 'APPROVED'
  | 'REJECTED'
  | 'ACTION_REQUIRED'
  | 'PENDING_REVIEW'
  | 'RESTRICTED';

export interface TenantDTO {
  id: string;
  name: string;
  slug: string;
  plan: 'ENTERPRISE' | 'GROWTH' | 'SANDBOX';
  status: 'ACTIVE' | 'SUSPENDED';
  primaryJurisdiction: string;
  dataResidencyRegion: string;
  createdAt: string;
}

export interface UserDTO {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  tenantId: string | null;
  tenantName: string | null;
  permissions: string[];
}

export interface PolicyRuleDTO {
  id: string;
  code: string;
  description: string;
  category: 'CHECK' | 'UBO' | 'DOCUMENT' | 'SCREENING' | 'DECISION' | 'RETENTION';
  mandatory: boolean;
  configJson: Record<string, unknown>;
}

export interface PolicyPackDTO {
  id: string;
  code: string;
  name: string;
  jurisdiction: string;
  entityType: 'BUSINESS' | 'INDIVIDUAL' | 'ALL';
  version: string;
  isExamplePrototype: boolean;
  effectiveDate: string;
  uboThresholdPercent: number;
  allowAutomatedApproval: boolean;
  retentionDays: number;
  requiredChecks: CheckType[];
  requiredDocuments: string[];
  rules: PolicyRuleDTO[];
  status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
}

export interface VerificationSubjectDTO {
  id: string;
  caseId: string;
  subjectType: 'INDIVIDUAL' | 'REPRESENTATIVE' | 'DIRECTOR' | 'SHAREHOLDER' | 'UBO';
  fullName: string;
  dateOfBirth?: string;
  nationality?: string;
  residentialAddress?: string;
  idDocumentType?: string;
  idDocumentNumberMasked?: string;
  idExpiryDate?: string;
  email?: string;
  isAuthorizedRepresentative: boolean;
  authorityVerified: boolean;
}

export interface BusinessEntityDTO {
  id: string;
  caseId: string;
  legalName: string;
  registrationNumber: string;
  incorporationCountry: string;
  legalForm: string;
  registeredAddress: string;
  operatingCountries: string[];
  businessActivity: string;
  industryRiskCode: string;
  registryIdentifier?: string;
  expectedSaasUse?: string;
  registryVerifiedStatus?: 'ACTIVE' | 'DISSOLVED' | 'UNAVAILABLE' | 'PENDING';
  registrySnapshotJson?: Record<string, unknown> | null;
}

export interface OwnershipNodeDTO {
  id: string;
  caseId: string;
  nodeType: 'TARGET_COMPANY' | 'INTERMEDIATE_ENTITY' | 'INDIVIDUAL';
  name: string;
  jurisdiction: string;
  registrationOrId?: string;
  isDirector: boolean;
  isAuthorizedRep: boolean;
}

export interface OwnershipEdgeDTO {
  id: string;
  caseId: string;
  sourceNodeId: string;
  targetNodeId: string;
  ownershipPercent: number;
  votingRightsPercent: number;
  controlType: 'EQUITY' | 'VOTING_CONTROL' | 'BOARD_APPOINTMENT' | 'SENIOR_MANAGING_OFFICIAL';
  evidenceRef?: string;
  validFrom: string;
}

export interface ComputedUboDTO {
  nodeId: string;
  name: string;
  nodeType: string;
  jurisdiction: string;
  effectiveEconomicOwnershipPercent: number;
  maxVotingControlPercent: number;
  hasLegalControl: boolean;
  qualifiesAsUbo: boolean;
  qualificationBasis: string[];
  paths: Array<{ pathNames: string[]; pathPercent: number }>;
}

export interface VerificationCheckDTO {
  id: string;
  caseId: string;
  checkType: CheckType;
  providerId: string;
  providerName: string;
  isSimulatedProvider: boolean;
  state: CheckState;
  mandatory: boolean;
  attemptCount: number;
  summary: string;
  evidenceJson: Record<string, unknown>;
  startedAt?: string;
  completedAt?: string;
  errorCode?: string;
}

export interface VerificationDocumentDTO {
  id: string;
  caseId: string;
  subjectId?: string;
  documentType: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  sha256Hash: string;
  malwareScanStatus: 'CLEAN' | 'PENDING' | 'FLAGGED';
  classification: string;
  extractedFieldsJson?: Record<string, unknown> | null;
  discrepanciesJson?: Array<{
    field: string;
    submittedValue: string;
    extractedValue: string;
    severity: 'HIGH' | 'MEDIUM' | 'LOW';
    explanation: string;
  }> | null;
  aiTaskId?: string;
  aiModel?: string;
  aiPromptVersion?: string;
  uploadedAt: string;
}

export interface ScreeningMatchDTO {
  id: string;
  caseId: string;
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
  isSimulatedProvider: boolean;
  resolvedBy?: string;
  resolutionReason?: string;
  resolvedAt?: string;
}

export interface RiskFactorDTO {
  code: string;
  label: string;
  category: string;
  points: number;
  maxPoints: number;
  explanation: string;
}

export interface RiskAssessmentDTO {
  id: string;
  caseId: string;
  score: number;
  level: RiskLevel;
  factors: RiskFactorDTO[];
  calculatedAt: string;
}

export interface VerificationDecisionDTO {
  id: string;
  caseId: string;
  outcome: DecisionOutcome;
  reasonCodes: string[];
  evidenceReferences: string[];
  policyPackCode: string;
  policyVersion: string;
  ruleIdentifiers: string[];
  riskAssessmentId: string;
  decidedBy: string;
  isAutomated: boolean;
  notes?: string;
  decidedAt: string;
}

export interface AuditEventDTO {
  id: string;
  tenantId: string;
  caseId?: string;
  actorId: string;
  actorRole: string;
  eventCategory: 'AUDIT' | 'DECISION' | 'DATA_ACCESS' | 'SECURITY';
  action: string;
  targetType: string;
  targetId: string;
  correlationId: string;
  metadataJson: Record<string, unknown>;
  createdAt: string;
}

export interface VerificationCaseSummaryDTO {
  id: string;
  tenantId: string;
  externalRef: string;
  caseType: CaseType;
  state: CaseState;
  jurisdiction: string;
  subjectTitle: string;
  policyPackCode: string;
  policyVersion: string;
  riskLevel?: RiskLevel;
  riskScore?: number;
  latestDecision?: DecisionOutcome;
  openMatchesCount: number;
  checksPassed: number;
  checksTotal: number;
  createdAt: string;
  updatedAt: string;
}

export interface VerificationCaseDetailDTO {
  caseInfo: VerificationCaseSummaryDTO;
  policySnapshot: PolicyPackDTO;
  businessEntity: BusinessEntityDTO | null;
  subjects: VerificationSubjectDTO[];
  ownershipNodes: OwnershipNodeDTO[];
  ownershipEdges: OwnershipEdgeDTO[];
  computedUbos: ComputedUboDTO[];
  checks: VerificationCheckDTO[];
  documents: VerificationDocumentDTO[];
  screeningMatches: ScreeningMatchDTO[];
  riskAssessment: RiskAssessmentDTO | null;
  decisions: VerificationDecisionDTO[];
  auditEvents: AuditEventDTO[];
  agentRuns: AgentRunDTO[];
  aiTasks: AiTaskDTO[];
}

export interface AiTaskDTO {
  id: string;
  tenantId: string;
  caseId?: string;
  taskType: string;
  modelProvider: string;
  modelName: string;
  promptVersion: string;
  schemaVersion: string;
  status: 'PENDING' | 'COMPLETED' | 'FAILED' | 'VALIDATION_FAILED';
  tokenUsage: number;
  estimatedCostUsd: number;
  outputJson?: Record<string, unknown> | null;
  errorMessage?: string;
  createdAt: string;
  completedAt?: string;
}

export interface AgentToolCallDTO {
  id: string;
  toolName: string;
  inputJson: Record<string, unknown>;
  outputSummary: string;
  allowed: boolean;
  durationMs: number;
  createdAt: string;
}

export interface AgentRunDTO {
  id: string;
  tenantId: string;
  caseId: string;
  goal: string;
  status: 'COMPLETED' | 'BLOCKED' | 'FAILED' | 'BUDGET_EXCEEDED';
  modelName: string;
  toolCallsCount: number;
  maxToolCalls: number;
  totalTokens: number;
  summaryReport: string;
  recommendedNextAction: string;
  citations: Array<{ sourceId: string; title: string; version: string; excerpt: string }>;
  promptInjectionDetected: boolean;
  toolCalls: AgentToolCallDTO[];
  createdAt: string;
}

export interface KnowledgeDocumentDTO {
  id: string;
  title: string;
  jurisdiction: string;
  sourceType: 'REGULATORY_PUBLICATION' | 'INTERNAL_PROCEDURE' | 'POLICY_GUIDANCE' | 'OPERATIONAL_MANUAL';
  version: string;
  effectiveDate: string;
  approvalStatus: 'APPROVED' | 'DRAFT' | 'SUPERSEDED';
  policyId?: string;
  sourceRef: string;
  content: string;
  chunkCount: number;
}

export interface WebhookEndpointDTO {
  id: string;
  tenantId: string;
  url: string;
  events: string[];
  active: boolean;
  secretPrefix: string;
  createdAt: string;
}

export interface WebhookDeliveryDTO {
  id: string;
  endpointId: string;
  tenantId: string;
  eventId: string;
  eventType: string;
  caseId: string;
  status: 'DELIVERED' | 'FAILED' | 'RETRY_SCHEDULED';
  httpStatus: number;
  signatureHeader: string;
  payloadJson: Record<string, unknown>;
  attempts: number;
  createdAt: string;
}

export interface ApiKeyDTO {
  id: string;
  tenantId: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  revoked: boolean;
  lastUsedAt?: string;
  createdAt: string;
}

export interface ProviderHealthDTO {
  id: string;
  name: string;
  category: 'IDENTITY' | 'DOCUMENT' | 'BUSINESS_REGISTRY' | 'SANCTIONS' | 'PEP_ADVERSE_MEDIA' | 'AI_LLM';
  isSimulated: boolean;
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  simulateFailure: boolean;
  avgLatencyMs: number;
  successRatePercent: number;
  totalCalls: number;
  failedCalls: number;
  lastCheckedAt: string;
}

export interface AiEvaluationCaseDTO {
  id: string;
  name: string;
  category: 'EXTRACTION' | 'DISCREPANCY' | 'PROMPT_INJECTION' | 'AMBIGUOUS_MATCH';
  passed: boolean;
  deterministicScore: number;
  notes: string;
  lastRunAt: string;
}

export const CASE_STATE_TRANSITIONS: Record<CaseState, CaseState[]> = {
  CREATED: ['COLLECTING_DATA', 'READY_FOR_VERIFICATION', 'CANCELLED'],
  COLLECTING_DATA: ['READY_FOR_VERIFICATION', 'ACTION_REQUIRED', 'CANCELLED'],
  READY_FOR_VERIFICATION: ['VERIFYING', 'CANCELLED'],
  VERIFYING: ['EVALUATING', 'ACTION_REQUIRED', 'PENDING_REVIEW', 'CANCELLED'],
  EVALUATING: ['APPROVED', 'REJECTED', 'PENDING_REVIEW', 'ACTION_REQUIRED'],
  PENDING_REVIEW: ['APPROVED', 'REJECTED', 'ACTION_REQUIRED', 'VERIFYING', 'SUSPENDED'],
  ACTION_REQUIRED: ['COLLECTING_DATA', 'READY_FOR_VERIFICATION', 'VERIFYING', 'CANCELLED', 'EXPIRED'],
  APPROVED: ['SUSPENDED', 'EXPIRED', 'VERIFYING'],
  REJECTED: ['VERIFYING'],
  SUSPENDED: ['VERIFYING', 'APPROVED', 'REJECTED', 'CANCELLED'],
  EXPIRED: ['COLLECTING_DATA', 'VERIFYING'],
  CANCELLED: [],
};

export const CHECK_STATE_TRANSITIONS: Record<CheckState, CheckState[]> = {
  PENDING: ['RUNNING', 'CANCELLED'],
  RUNNING: ['PASSED', 'FAILED', 'REVIEW_REQUIRED', 'UNAVAILABLE', 'RETRY_PENDING'],
  RETRY_PENDING: ['RUNNING', 'UNAVAILABLE', 'FAILED', 'CANCELLED'],
  UNAVAILABLE: ['RETRY_PENDING', 'RUNNING', 'CANCELLED'],
  REVIEW_REQUIRED: ['PASSED', 'FAILED', 'RUNNING'],
  PASSED: ['RUNNING'],
  FAILED: ['RUNNING'],
  CANCELLED: [],
};
