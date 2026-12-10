import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import {
  AiEvaluationCaseDTO,
  AuditEventDTO,
  KnowledgeDocumentDTO,
  PolicyPackDTO,
  ProviderHealthDTO,
  TenantDTO,
} from '../shared/types';
import { StatusText } from './StatusText';
import { BookOpen, Cpu, Play, Plus, Search, ShieldAlert } from 'lucide-react';

export const PlatformAdminView: React.FC = () => {
  const [tab, setTab] = useState<'policies' | 'providers' | 'rag' | 'evals' | 'audit'>('policies');
  const [tenants, setTenants] = useState<TenantDTO[]>([]);
  const [policies, setPolicies] = useState<PolicyPackDTO[]>([]);
  const [providers, setProviders] = useState<ProviderHealthDTO[]>([]);
  const [ragDocs, setRagDocs] = useState<KnowledgeDocumentDTO[]>([]);
  const [evals, setEvals] = useState<AiEvaluationCaseDTO[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventDTO[]>([]);
  const [error, setError] = useState<string | null>(null);

  // RAG query state
  const [ragQuery, setRagQuery] = useState(
    'How should indirect multi-path ownership and potential PEP matches be handled?',
  );
  const [ragJurisdiction, setRagJurisdiction] = useState('EU');
  const [ragAnswer, setRagAnswer] = useState<{
    answer: string;
    citations: Array<{ title: string; version: string; sourceRef: string; excerpt: string }>;
    uncertainOrMissing: boolean;
  } | null>(null);
  const [ragBusy, setRagBusy] = useState(false);

  // New Policy state
  const [polCode, setPolCode] = useState('POLICY_SG_KYB_EXAMPLE');
  const [polName, setPolName] = useState('Singapore ACRA KYB Baseline');
  const [polJur, setPolJur] = useState('SG');
  const [polUbo, setPolUbo] = useState(25);

  const loadData = async () => {
    try {
      const [ctx, pol, prv, rag, ev, aud] = await Promise.all([
        api.getContext(),
        api.getPolicies(),
        api.getProviders(),
        api.getRagDocuments(),
        api.getAiEvaluations(),
        api.getAuditEvents(),
      ]);
      setTenants(ctx.tenants);
      setPolicies(pol.policies);
      setProviders(prv.providers);
      setRagDocs(rag.documents);
      setEvals(ev.evaluations);
      setAuditEvents(aud.events);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load platform controls');
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleRunRag = async (e: React.FormEvent) => {
    e.preventDefault();
    setRagBusy(true);
    setError(null);
    try {
      const res = await api.queryRag(ragQuery, ragJurisdiction || undefined);
      setRagAnswer(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'RAG query failed');
    } finally {
      setRagBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h2 className="text-lg font-semibold text-slate-900">
          Platform Administration & Governance Console
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Manage organizational tenants, versioned policy packs, simulated provider circuit
          breakers, RAG compliance knowledge, and AI evaluations.
        </p>
      </div>

      {error && (
        <div className="p-3 border border-red-200 bg-red-50 rounded text-xs text-red-800">
          {error}
        </div>
      )}

      {/* Tenants Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {tenants.map((t) => (
          <div key={t.id} className="border border-slate-200 bg-white rounded-lg p-4 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900">{t.name}</span>
              <StatusText value={t.status} />
            </div>
            <div className="text-xs text-slate-500 font-mono">
              {t.plan} · {t.primaryJurisdiction} · {t.dataResidencyRegion}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto">
        {[
          ['policies', 'Policy Packs'],
          ['providers', 'Providers & Circuit Breakers'],
          ['rag', 'Compliance Knowledge (RAG)'],
          ['evals', 'AI Evaluation Harness'],
          ['audit', 'Global Audit & Security'],
        ].map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id as typeof tab)}
            className={`px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              tab === id
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'policies' && (
        <div className="space-y-6">
          <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Versioned Policy Packs (Prototype Example Packs)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Prototype policy configurations clearly marked as examples; legal counsel sign-off
                is required before production enforcement.
              </p>
            </div>
            <div className="divide-y divide-slate-200 text-xs">
              {policies.map((p) => (
                <div key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{p.name}</span>
                      <StatusText value={p.status} />
                    </div>
                    <div className="text-slate-500 font-mono">
                      {p.code} · v{p.version} · Jurisdiction: {p.jurisdiction} · UBO &ge;{' '}
                      {p.uboThresholdPercent}% · Auto-Approve:{' '}
                      {p.allowAutomatedApproval ? 'PERMITTED' : 'HUMAN_ONLY'}
                    </div>
                    <div className="text-slate-600">
                      Required Checks: {p.requiredChecks.join(', ')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await api.createPolicy({
                code: polCode,
                name: polName,
                jurisdiction: polJur,
                entityType: 'BUSINESS',
                version: '1.0.0',
                uboThresholdPercent: polUbo,
                allowAutomatedApproval: false,
                retentionDays: 1825,
                requiredChecks: [
                  'BUSINESS_REGISTRY',
                  'OWNERSHIP_UBO',
                  'SANCTIONS_SCREENING',
                  'IDENTITY_VERIFICATION',
                ],
                requiredDocuments: ['CERTIFICATE_OF_INCORPORATION'],
              });
              await loadData();
            }}
            className="border border-slate-200 bg-white rounded-lg p-5 grid grid-cols-1 md:grid-cols-5 gap-3 items-end text-xs"
          >
            <label className="font-medium text-slate-700">
              Policy Code
              <input
                type="text"
                value={polCode}
                onChange={(e) => setPolCode(e.target.value)}
                className="mt-1 w-full px-3 py-2 border border-slate-300 rounded font-mono"
              />
            </label>
            <label className="md:col-span-2 font-medium text-slate-700">
              Policy Pack Name
              <input
                type="text"
                value={polName}
                onChange={(e) => setPolName(e.target.value)}
                className="mt-1 w-full px-3 py-2 border border-slate-300 rounded"
              />
            </label>
            <label className="font-medium text-slate-700">
              Jurisdiction / UBO %
              <div className="mt-1 flex gap-2">
                <input
                  type="text"
                  value={polJur}
                  onChange={(e) => setPolJur(e.target.value.toUpperCase())}
                  className="w-16 px-2 py-2 border border-slate-300 rounded font-mono"
                />
                <input
                  type="number"
                  value={polUbo}
                  onChange={(e) => setPolUbo(Number(e.target.value))}
                  className="w-20 px-2 py-2 border border-slate-300 rounded font-mono tabular-nums"
                />
              </div>
            </label>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 font-medium text-white bg-blue-700 rounded hover:bg-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Publish Pack</span>
            </button>
          </form>
        </div>
      )}

      {tab === 'providers' && (
        <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              External Verification Providers & Failure Simulation
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Toggle simulated outages to verify that provider timeouts transition checks to
              UNAVAILABLE instead of falsely failing or approving cases.
            </p>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4">Provider</th>
                <th className="py-2.5 px-4">Type</th>
                <th className="py-2.5 px-4">Circuit</th>
                <th className="py-2.5 px-4 text-right">Success Rate</th>
                <th className="py-2.5 px-4 text-right">Avg Latency</th>
                <th className="py-2.5 px-4 text-right">Fault Injection</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {providers.map((p) => (
                <tr key={p.id}>
                  <td className="py-3 px-4 font-medium text-slate-900">{p.name}</td>
                  <td className="py-3 px-4 font-mono text-slate-500">
                    {p.isSimulated ? 'SIMULATED MOCK' : 'LIVE SDK'}
                  </td>
                  <td className="py-3 px-4">
                    <StatusText value={p.simulateFailure ? 'UNAVAILABLE' : p.circuitState} />
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {p.successRatePercent}% ({p.totalCalls - p.failedCalls}/{p.totalCalls})
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{p.avgLatencyMs}ms</td>
                  <td className="py-3 px-4 text-right">
                    {p.isSimulated && (
                      <button
                        onClick={async () => {
                          await api.toggleProviderFailure(p.id);
                          await loadData();
                        }}
                        className={`px-3 py-1 rounded border font-medium ${
                          p.simulateFailure
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : 'border-amber-300 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {p.simulateFailure ? 'Restore Healthy' : 'Simulate Timeout'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'rag' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="border border-slate-200 bg-white rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Search className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Compliance Knowledge RAG Query (Citation-Backed)
              </h3>
            </div>
            <p className="text-xs text-slate-500">
              Queries only APPROVED, effective-dated shared compliance documents. Never exposes
              cross-tenant case evidence.
            </p>
            <form onSubmit={handleRunRag} className="space-y-3 text-xs">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={ragQuery}
                  onChange={(e) => setRagQuery(e.target.value)}
                  className="flex-1 px-3 py-2 border border-slate-300 rounded-md"
                />
                <select
                  value={ragJurisdiction}
                  onChange={(e) => setRagJurisdiction(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="EU">EU</option>
                  <option value="UK">UK</option>
                  <option value="">All Jurisdictions</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={ragBusy}
                className="px-4 py-2 font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
              >
                {ragBusy ? 'Retrieving & Synthesizing...' : 'Query Approved Knowledge'}
              </button>
            </form>

            {ragAnswer && (
              <div className="pt-3 border-t border-slate-200 space-y-3 text-xs">
                <p className="text-slate-800 leading-relaxed">{ragAnswer.answer}</p>
                {ragAnswer.citations.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-semibold text-slate-700">Retrieved Citations</div>
                    {ragAnswer.citations.map((c, idx) => (
                      <div key={idx} className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                        <div className="font-medium text-slate-900">
                          [Source {idx + 1}] {c.title} (v{c.version} · {c.sourceRef})
                        </div>
                        <div className="text-slate-600 mt-1">{c.excerpt}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-slate-500" />
              <h3 className="text-sm font-semibold text-slate-900">
                Indexed Knowledge Sources ({ragDocs.length})
              </h3>
            </div>
            <div className="divide-y divide-slate-200 text-xs">
              {ragDocs.map((d) => (
                <div key={d.id} className="p-4 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">{d.title}</span>
                    <StatusText value={d.approvalStatus} />
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    {d.jurisdiction} · v{d.version} · Effective {d.effectiveDate} · {d.chunkCount}{' '}
                    chunks · {d.sourceRef}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'evals' && (
        <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Deterministic AI Safety & Quality Evaluation Suite
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Tests structured schema enforcement, discrepancy recall, prompt-injection blocking,
                and PII redaction without relying on an LLM to grade itself.
              </p>
            </div>
            <button
              onClick={async () => {
                const res = await api.runAiEvaluations();
                setEvals(res.evaluations);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Re-Run Evals</span>
            </button>
          </div>
          <div className="divide-y divide-slate-200 text-xs">
            {evals.map((ev) => (
              <div key={ev.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-slate-400" />
                    <span className="font-semibold text-slate-900">{ev.name}</span>
                    <StatusText value={ev.passed ? 'PASSED' : 'FAILED'} />
                  </div>
                  <p className="text-slate-600">{ev.notes}</p>
                </div>
                <div className="font-mono text-slate-500 tabular-nums">
                  Score: {(ev.deterministicScore * 100).toFixed(0)}%
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-semibold text-slate-900">
              Platform Audit, Decision, Data Access & Security Events
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Tenant</th>
                  <th className="py-2.5 px-4">Actor</th>
                  <th className="py-2.5 px-4">Correlation ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {auditEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500">
                      {new Date(ev.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 font-mono">{ev.eventCategory}</td>
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                      {ev.action}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">{ev.tenantId}</td>
                    <td className="py-2.5 px-4 text-slate-700">{ev.actorId}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-400">{ev.correlationId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
