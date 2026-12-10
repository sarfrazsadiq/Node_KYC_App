import {
  AgentRunDTO,
  AiEvaluationCaseDTO,
  ApiKeyDTO,
  AuditEventDTO,
  KnowledgeDocumentDTO,
  PolicyPackDTO,
  ProviderHealthDTO,
  TenantDTO,
  UserDTO,
  VerificationCaseDetailDTO,
  VerificationCaseSummaryDTO,
  WebhookDeliveryDTO,
  WebhookEndpointDTO,
} from '../shared/types';

let activeUserId = 'usr_finflow_comp';

export function setActiveUserId(userId: string): void {
  activeUserId = userId;
}

export function getActiveUserId(): string {
  return activeUserId;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('X-User-Id', activeUserId);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`/api/v1${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) message = errBody.error.message;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getHealth: () =>
    apiFetch<{ status: string; aiConfigured: boolean; timestamp: string }>('/health'),

  getContext: () =>
    apiFetch<{
      currentUser: UserDTO;
      availableUsers: UserDTO[];
      tenants: Array<TenantDTO & { settings: Record<string, unknown> }>;
    }>('/context'),

  listCases: (params?: { state?: string; jurisdiction?: string; caseType?: string; search?: string }) => {
    const q = new URLSearchParams();
    if (params?.state) q.set('state', params.state);
    if (params?.jurisdiction) q.set('jurisdiction', params.jurisdiction);
    if (params?.caseType) q.set('caseType', params.caseType);
    if (params?.search) q.set('search', params.search);
    const qs = q.toString();
    return apiFetch<{ cases: VerificationCaseSummaryDTO[]; total: number }>(
      `/cases${qs ? `?${qs}` : ''}`,
    );
  },

  getCase: (caseId: string) =>
    apiFetch<{ case: VerificationCaseDetailDTO }>(`/cases/${caseId}`),

  createCase: (payload: Record<string, unknown>, idempotencyKey?: string) =>
    apiFetch<{ case: VerificationCaseDetailDTO }>('/cases', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify(payload),
    }),

  addOwnershipEdge: (caseId: string, payload: Record<string, unknown>) =>
    apiFetch<{ case: VerificationCaseDetailDTO }>(`/cases/${caseId}/ownership`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadDocument: (caseId: string, payload: Record<string, unknown>) =>
    apiFetch<{ documentId: string; aiExtractionError: string | null; case: VerificationCaseDetailDTO }>(
      `/cases/${caseId}/documents`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  getDocumentContent: async (docId: string): Promise<string> => {
    const res = await fetch(`/api/v1/documents/${docId}/content`, {
      headers: { 'X-User-Id': activeUserId },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data?.error?.message || `Failed to load document (${res.status})`);
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.startsWith('text/') || ct.includes('json')) {
      return res.text();
    }
    return `[Binary object stored privately: ${ct}]`;
  },

  runAiExtraction: (caseId: string, documentId: string) =>
    apiFetch<{ extraction: unknown; case: VerificationCaseDetailDTO }>(
      `/cases/${caseId}/ai/extract`,
      {
        method: 'POST',
        body: JSON.stringify({ documentId }),
      },
    ),

  submitCase: (caseId: string) =>
    apiFetch<{ case: VerificationCaseDetailDTO }>(`/cases/${caseId}/submit`, {
      method: 'POST',
    }),

  retryCheck: (caseId: string, checkId: string) =>
    apiFetch<{ case: VerificationCaseDetailDTO }>(`/cases/${caseId}/checks/${checkId}/retry`, {
      method: 'POST',
    }),

  resolveScreeningMatch: (
    caseId: string,
    matchId: string,
    outcome: 'CLEARED_MATCH' | 'CONFIRMED_MATCH' | 'MATCH_UNDER_REVIEW',
    reason: string,
  ) =>
    apiFetch<{ case: VerificationCaseDetailDTO }>(
      `/cases/${caseId}/screening/${matchId}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ outcome, reason }),
      },
    ),

  submitManualReview: (
    caseId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'ACTION_REQUIRED' | 'SUSPENDED',
    notes: string,
  ) =>
    apiFetch<{ case: VerificationCaseDetailDTO }>(`/cases/${caseId}/review`, {
      method: 'POST',
      body: JSON.stringify({ outcome, notes }),
    }),

  runAgentInvestigation: (caseId: string, goal: string) =>
    apiFetch<{ agentRun: AgentRunDTO; case: VerificationCaseDetailDTO }>(
      `/cases/${caseId}/ai/investigate`,
      {
        method: 'POST',
        body: JSON.stringify({ goal }),
      },
    ),

  getPolicies: () => apiFetch<{ policies: PolicyPackDTO[] }>('/policies'),
  createPolicy: (payload: Record<string, unknown>) =>
    apiFetch<{ policy: PolicyPackDTO }>('/policies', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getProviders: () => apiFetch<{ providers: ProviderHealthDTO[] }>('/providers'),
  toggleProviderFailure: (providerId: string) =>
    apiFetch<{ id: string; simulateFailure: boolean }>(`/providers/${providerId}/toggle-failure`, {
      method: 'POST',
    }),

  getRagDocuments: () => apiFetch<{ documents: KnowledgeDocumentDTO[] }>('/rag/documents'),
  createRagDocument: (payload: Record<string, unknown>) =>
    apiFetch<{ id: string; chunkCount: number }>('/rag/documents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  queryRag: (query: string, jurisdiction?: string) =>
    apiFetch<{
      answer: string;
      citations: Array<{
        documentId: string;
        title: string;
        jurisdiction: string;
        version: string;
        sourceRef: string;
        excerpt: string;
        score: number;
      }>;
      uncertainOrMissing: boolean;
      tokens: number;
    }>('/rag/query', {
      method: 'POST',
      body: JSON.stringify({ query, jurisdiction: jurisdiction || undefined }),
    }),

  getApiKeys: () => apiFetch<{ apiKeys: ApiKeyDTO[] }>('/api-keys'),
  createApiKey: (name: string, scopes: string[]) =>
    apiFetch<{
      id: string;
      name: string;
      keyPrefix: string;
      plaintextSecretOnce: string;
      scopes: string[];
      createdAt: string;
    }>('/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name, scopes }),
    }),
  revokeApiKey: (id: string) =>
    apiFetch<{ id: string; revoked: boolean }>(`/api-keys/${id}/revoke`, { method: 'POST' }),

  getWebhooks: () =>
    apiFetch<{ endpoints: WebhookEndpointDTO[]; deliveries: WebhookDeliveryDTO[] }>('/webhooks'),
  createWebhook: (url: string, events: string[]) =>
    apiFetch<{ id: string; url: string; events: string[]; secretOnce: string }>(
      '/webhooks',
      {
        method: 'POST',
        body: JSON.stringify({ url, events }),
      },
    ),
  testWebhook: () => apiFetch<{ dispatchedCount: number }>('/webhooks/test', { method: 'POST' }),

  updateTenantSettings: (payload: Record<string, unknown>) =>
    apiFetch<{ tenantId: string; settings: Record<string, unknown> }>('/tenants/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getAuditEvents: () => apiFetch<{ events: AuditEventDTO[] }>('/audit-events'),
  getAnalytics: () =>
    apiFetch<{
      totalCases: number;
      byState: Record<string, number>;
      approvedRatePercent: number;
      pendingReviewCount: number;
      aiTotalTasks: number;
      aiTotalTokens: number;
      aiEstimatedCostUsd: number;
      aiFailedTasks: number;
      webhookTotal: number;
      webhookDelivered: number;
    }>('/analytics'),

  getAiEvaluations: () => apiFetch<{ evaluations: AiEvaluationCaseDTO[] }>('/ai-evaluations'),
  runAiEvaluations: () =>
    apiFetch<{ evaluations: AiEvaluationCaseDTO[] }>('/ai-evaluations/run', { method: 'POST' }),
};
