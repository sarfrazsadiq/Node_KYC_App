import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { ApiKeyDTO, UserDTO, WebhookDeliveryDTO, WebhookEndpointDTO } from '../shared/types';
import { StatusText } from './StatusText';
import { Key, Plus, Send, Settings, Webhook } from 'lucide-react';

interface TenantAdminViewProps {
  currentUser: UserDTO;
}

export const TenantAdminView: React.FC<TenantAdminViewProps> = ({ currentUser }) => {
  const [tab, setTab] = useState<'analytics' | 'apikeys' | 'webhooks' | 'settings'>('analytics');
  const [analytics, setAnalytics] = useState<{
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
  } | null>(null);
  const [apiKeys, setApiKeys] = useState<ApiKeyDTO[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [createdKeySecret, setCreatedKeySecret] = useState<string | null>(null);

  const [endpoints, setEndpoints] = useState<WebhookEndpointDTO[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryDTO[]>([]);
  const [newWebhookUrl, setNewWebhookUrl] = useState('https://sandbox.tenant.io/hooks/aegis');

  const [stricterUbo, setStricterUbo] = useState(25);
  const [disableAutoApprove, setDisableAutoApprove] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    try {
      const [an, ak, wh] = await Promise.all([
        api.getAnalytics(),
        api.getApiKeys(),
        api.getWebhooks(),
      ]);
      setAnalytics(an);
      setApiKeys(ak.apiKeys);
      setEndpoints(wh.endpoints);
      setDeliveries(wh.deliveries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tenant administration data');
    }
  };

  useEffect(() => {
    loadAll();
  }, [currentUser.id]);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    setError(null);
    try {
      const res = await api.createApiKey(newKeyName.trim(), [
        'cases:write',
        'cases:read',
        'documents:write',
      ]);
      setCreatedKeySecret(res.plaintextSecretOnce);
      setNewKeyName('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create API key');
    }
  };

  const handleRevokeKey = async (id: string) => {
    setError(null);
    try {
      await api.revokeApiKey(id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke key');
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.createWebhook(newWebhookUrl, ['*']);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create webhook');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedMsg(null);
    try {
      await api.updateTenantSettings({
        stricterUboThresholdPercent: stricterUbo,
        disableAutomatedApproval: disableAutoApprove,
      });
      setSavedMsg('Tenant onboarding constraints updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update settings');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Tenant Administration {currentUser.tenantName ? `· ${currentUser.tenantName}` : ''}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Scoped API credentials, HMAC-signed webhook endpoints, processing analytics, and stricter
            onboarding controls.
          </p>
        </div>
      </div>

      {error && (
        <div className="p-3 border border-red-200 bg-red-50 rounded text-xs text-red-800">
          {error}
        </div>
      )}

      <div className="flex items-center gap-1 border-b border-slate-200">
        {[
          ['analytics', 'Usage & Analytics'],
          ['apikeys', 'API Keys'],
          ['webhooks', 'Webhooks & Deliveries'],
          ['settings', 'Policy Constraints'],
        ].map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id as typeof tab)}
            className={`px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === id
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'analytics' && analytics && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              ['Total Verification Cases', String(analytics.totalCases)],
              ['Approval Rate', `${analytics.approvedRatePercent}%`],
              ['Pending Human Review', String(analytics.pendingReviewCount)],
              [
                'AI Tasks & Est. Cost',
                `${analytics.aiTotalTasks} ($${analytics.aiEstimatedCostUsd.toFixed(4)})`,
              ],
            ].map(([label, val]) => (
              <div key={label} className="border border-slate-200 bg-white rounded-lg p-4">
                <div className="text-xs text-slate-500">{label}</div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                  {val}
                </div>
              </div>
            ))}
          </div>

          <div className="border border-slate-200 bg-white rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">
              Case Distribution by Lifecycle State
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              {Object.entries(analytics.byState).map(([state, cnt]) => (
                <div
                  key={state}
                  className="p-3 border border-slate-200 rounded flex items-center justify-between"
                >
                  <StatusText value={state} />
                  <span className="font-mono font-semibold tabular-nums text-slate-900">{cnt}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'apikeys' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateKey}
            className="border border-slate-200 bg-white rounded-lg p-5 flex flex-wrap items-end gap-3"
          >
            <label className="flex-1 min-w-[240px] text-xs font-medium text-slate-700">
              New Scoped API Key Name
              <input
                type="text"
                required
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="e.g. Production Onboarding Backend"
                className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md"
              />
            </label>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Generate API Key</span>
            </button>
          </form>

          {createdKeySecret && (
            <div className="p-4 border border-emerald-200 bg-emerald-50 rounded-lg text-xs space-y-1">
              <div className="font-semibold text-emerald-900">
                API Key Created — Copy Secret Now (Shown Once)
              </div>
              <div className="font-mono text-emerald-950 select-all">{createdKeySecret}</div>
            </div>
          )}

          <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 px-4">Key Name</th>
                  <th className="py-2.5 px-4">Prefix</th>
                  <th className="py-2.5 px-4">Scopes</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {apiKeys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-3 px-4 font-medium text-slate-900">
                      <div className="flex items-center gap-2">
                        <Key className="w-3.5 h-3.5 text-slate-400" />
                        <span>{k.name}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">{k.keyPrefix}…</td>
                    <td className="py-3 px-4 font-mono text-slate-500">{k.scopes.join(', ')}</td>
                    <td className="py-3 px-4">
                      <StatusText value={k.revoked ? 'CANCELLED' : 'ACTIVE'} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      {!k.revoked && (
                        <button
                          onClick={() => handleRevokeKey(k.id)}
                          className="px-2.5 py-1 text-red-700 border border-red-200 rounded hover:bg-red-50"
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'webhooks' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateWebhook}
            className="border border-slate-200 bg-white rounded-lg p-5 flex flex-wrap items-end gap-3"
          >
            <label className="flex-1 min-w-[260px] text-xs font-medium text-slate-700">
              HTTPS Webhook Endpoint URL
              <input
                type="url"
                required
                value={newWebhookUrl}
                onChange={(e) => setNewWebhookUrl(e.target.value)}
                className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
              />
            </label>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
            >
              <Webhook className="w-3.5 h-3.5" />
              <span>Add Endpoint</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await api.testWebhook();
                await loadAll();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-blue-700 border border-blue-200 bg-blue-50 rounded-md hover:bg-blue-100 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Dispatch Signed Test Event</span>
            </button>
          </form>

          <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
              Configured Endpoints ({endpoints.length})
            </div>
            <div className="divide-y divide-slate-200 text-xs">
              {endpoints.map((ep) => (
                <div key={ep.id} className="p-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-mono font-medium text-slate-900">{ep.url}</div>
                    <div className="text-slate-500 mt-0.5">
                      Events: {ep.events.join(', ')} · Secret: {ep.secretPrefix}…
                    </div>
                  </div>
                  <StatusText value={ep.active ? 'ACTIVE' : 'SUSPENDED'} />
                </div>
              ))}
            </div>
          </div>

          <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
              Recent HMAC-SHA256 Webhook Deliveries
            </div>
            <div className="divide-y divide-slate-200 text-xs">
              {deliveries.map((d) => (
                <div key={d.id} className="p-4 space-y-1">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900">
                        {d.eventType}
                      </span>
                      <StatusText value={d.status} />
                    </div>
                    <span className="font-mono text-slate-400 tabular-nums">
                      HTTP {d.httpStatus} · {new Date(d.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 truncate">
                    X-Aegis-Signature: {d.signatureHeader}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'settings' && (
        <form
          onSubmit={handleSaveSettings}
          className="border border-slate-200 bg-white rounded-lg p-6 max-w-xl space-y-4 text-xs"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Settings className="w-4 h-4 text-slate-500" />
            <span>Tenant Onboarding Strictness Overrides</span>
          </div>
          <p className="text-slate-500">
            Tenants may impose stricter verification thresholds or disable automated approvals, but
            cannot weaken mandatory legal checks defined in the platform Policy Pack.
          </p>
          <label className="block font-medium text-slate-700">
            Stricter UBO Ownership Threshold (%) — Max 25%
            <input
              type="number"
              min={1}
              max={25}
              value={stricterUbo}
              onChange={(e) => setStricterUbo(Number(e.target.value))}
              className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-md font-mono tabular-nums"
            />
          </label>
          <label className="flex items-center gap-2 cursor-pointer text-slate-700">
            <input
              type="checkbox"
              checked={disableAutoApprove}
              onChange={(e) => setDisableAutoApprove(e.target.checked)}
            />
            <span>Require mandatory human sign-off (disable automated approvals)</span>
          </label>
          {savedMsg && <div className="text-emerald-700 font-medium">{savedMsg}</div>}
          <button
            type="submit"
            className="px-4 py-2 font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800"
          >
            Save Policy Constraints
          </button>
        </form>
      )}
    </div>
  );
};
