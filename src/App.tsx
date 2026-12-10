import React, { useEffect, useState } from 'react';
import { api, setActiveUserId } from './lib/api';
import {
  UserDTO,
  VerificationCaseDetailDTO,
  VerificationCaseSummaryDTO,
} from './shared/types';
import { StatusText } from './components/StatusText';
import { CaseDetailView } from './components/CaseDetailView';
import { OnboardingWizard } from './components/OnboardingWizard';
import { TenantAdminView } from './components/TenantAdminView';
import { PlatformAdminView } from './components/PlatformAdminView';
import {
  Building2,
  ClipboardList,
  FilePlus2,
  Plus,
  Search,
  Shield,
  Sliders,
} from 'lucide-react';

type ActiveSection = 'queue' | 'onboarding' | 'tenant_admin' | 'platform_admin';

export default function App() {
  const [currentUser, setCurrentUser] = useState<UserDTO | null>(null);
  const [availableUsers, setAvailableUsers] = useState<UserDTO[]>([]);
  const [section, setSection] = useState<ActiveSection>('queue');

  const [cases, setCases] = useState<VerificationCaseSummaryDTO[]>([]);
  const [selectedCase, setSelectedCase] = useState<VerificationCaseDetailDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState('');

  const loadWorkspace = async (preserveSelectedId?: string) => {
    setLoading(true);
    setError(null);
    try {
      const ctx = await api.getContext();
      setCurrentUser(ctx.currentUser);
      setAvailableUsers(ctx.availableUsers);

      const list = await api.listCases({
        state: stateFilter || undefined,
        search: search || undefined,
      });
      setCases(list.cases);

      if (preserveSelectedId) {
        try {
          const detail = await api.getCase(preserveSelectedId);
          setSelectedCase(detail.case);
        } catch {
          setSelectedCase(null);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspace');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkspace();
  }, [stateFilter]);

  const handleSwitchUser = async (userId: string) => {
    setActiveUserId(userId);
    setSelectedCase(null);
    const targetUser = availableUsers.find((u) => u.id === userId);
    if (targetUser?.role !== 'PLATFORM_OPERATOR' && section === 'platform_admin') {
      setSection('queue');
    }
    await loadWorkspace();
  };

  const handleOpenCase = async (caseId: string) => {
    setError(null);
    try {
      const res = await api.getCase(caseId);
      setSelectedCase(res.case);
      setSection('queue');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open case');
    }
  };

  const filteredCases = cases.filter((c) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      c.subjectTitle.toLowerCase().includes(q) ||
      c.externalRef.toLowerCase().includes(q) ||
      c.jurisdiction.toLowerCase().includes(q)
    );
  });

  const breadcrumbLabel = (() => {
    if (section === 'onboarding') return 'Customer Onboarding / New Intake';
    if (section === 'tenant_admin') return 'Tenant Administration';
    if (section === 'platform_admin') return 'Platform Governance';
    if (selectedCase) return `Compliance Queue / ${selectedCase.caseInfo.externalRef}`;
    return 'Compliance Operations / Verification Queue';
  })();

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Sidebar (260px) */}
      <aside className="w-[260px] shrink-0 bg-slate-900 text-slate-200 flex flex-col border-r border-slate-800">
        <div className="px-5 py-4 border-b border-slate-800">
          <div className="text-base font-display font-bold tracking-tight text-white whitespace-nowrap">
            Aegis Verify
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Multi-Country KYC / KYB Platform
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 text-xs font-medium">
          <button
            onClick={() => {
              setSection('queue');
              setSelectedCase(null);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-left transition-colors ${
              section === 'queue'
                ? 'bg-slate-800 text-white'
                : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
            }`}
          >
            <ClipboardList className="w-4 h-4 shrink-0" />
            <span>Verification Queue</span>
          </button>

          <button
            onClick={() => {
              setSection('onboarding');
              setSelectedCase(null);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-left transition-colors ${
              section === 'onboarding'
                ? 'bg-slate-800 text-white'
                : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
            }`}
          >
            <FilePlus2 className="w-4 h-4 shrink-0" />
            <span>Customer Onboarding</span>
          </button>

          {currentUser?.role !== 'COMPLIANCE_OPERATOR' && (
            <button
              onClick={() => {
                setSection('tenant_admin');
                setSelectedCase(null);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-left transition-colors ${
                section === 'tenant_admin'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
              }`}
            >
              <Building2 className="w-4 h-4 shrink-0" />
              <span>Tenant Administration</span>
            </button>
          )}

          {currentUser?.role === 'PLATFORM_OPERATOR' && (
            <button
              onClick={() => {
                setSection('platform_admin');
                setSelectedCase(null);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-left transition-colors ${
                section === 'platform_admin'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
              }`}
            >
              <Sliders className="w-4 h-4 shrink-0" />
              <span>Platform Governance</span>
            </button>
          )}
        </nav>

        {/* Role & Tenant Context Switcher */}
        <div className="p-4 border-t border-slate-800 space-y-2 text-xs">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
            <Shield className="w-3.5 h-3.5" />
            <span>Active Operator Context</span>
          </div>
          <select
            aria-label="Switch active user role and tenant"
            value={currentUser?.id || 'usr_finflow_comp'}
            onChange={(e) => handleSwitchUser(e.target.value)}
            className="w-full px-2.5 py-2 text-xs bg-slate-800 border border-slate-700 text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {availableUsers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName}
              </option>
            ))}
          </select>
          {currentUser && (
            <div className="text-[11px] text-slate-400 font-mono">
              Role: {currentUser.role}
              <br />
              Scope: {currentUser.tenantName ?? 'All Tenants (Platform)'}
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header Bar */}
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-8">
          <div className="text-xs font-medium text-slate-600 truncate">
            {breadcrumbLabel}
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden md:inline text-xs text-slate-500">
              Mocked External Registries &middot; Live Gemini AI
            </span>
            <button
              onClick={() => {
                setSelectedCase(null);
                setSection('onboarding');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Verification Case</span>
            </button>
          </div>
        </header>

        {/* Viewport Body */}
        <main className="flex-1 p-6 max-w-[1320px] w-full mx-auto">
          {error && (
            <div className="mb-4 p-3 border border-red-200 bg-red-50 rounded text-xs text-red-800">
              {error}
            </div>
          )}

          {section === 'onboarding' && (
            <OnboardingWizard
              onCancel={() => setSection('queue')}
              onCompleted={async (created) => {
                await loadWorkspace();
                setSelectedCase(created);
                setSection('queue');
              }}
            />
          )}

          {section === 'tenant_admin' && currentUser && (
            <TenantAdminView currentUser={currentUser} />
          )}

          {section === 'platform_admin' && currentUser?.role === 'PLATFORM_OPERATOR' && (
            <PlatformAdminView />
          )}

          {section === 'queue' && selectedCase && currentUser && (
            <CaseDetailView
              detail={selectedCase}
              currentUser={currentUser}
              onBack={() => {
                setSelectedCase(null);
                loadWorkspace();
              }}
              onCaseUpdated={(updated) => {
                setSelectedCase(updated);
                loadWorkspace(updated.caseInfo.id);
              }}
            />
          )}

          {section === 'queue' && !selectedCase && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
                    Verification Case Queue
                  </h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Tenant-isolated KYB and KYC onboarding evaluations governed by versioned
                    policy snapshots.
                  </p>
                </div>

                {/* Search & Segmented Status Filter */}
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search entity, ref, country..."
                      className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 bg-white rounded-md w-56 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
                    {[
                      ['', 'All'],
                      ['PENDING_REVIEW', 'Pending Review'],
                      ['ACTION_REQUIRED', 'Action Req.'],
                      ['APPROVED', 'Approved'],
                      ['REJECTED', 'Rejected'],
                    ].map(([val, label]) => (
                      <button
                        key={val}
                        onClick={() => setStateFilter(val)}
                        className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                          stateFilter === val
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* High-Density Verification Case Table */}
              <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                        <th className="py-2.5 px-4">Subject / Entity</th>
                        <th className="py-2.5 px-4">Reference</th>
                        <th className="py-2.5 px-4">Type · Jurisd.</th>
                        <th className="py-2.5 px-4">Case State</th>
                        <th className="py-2.5 px-4">Risk</th>
                        <th className="py-2.5 px-4 text-right">Checks</th>
                        <th className="py-2.5 px-4 text-right">Open Hits</th>
                        <th className="py-2.5 px-4 text-right">Updated</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs">
                      {loading ? (
                        Array.from({ length: 4 }).map((_, i) => (
                          <tr key={i}>
                            <td colSpan={8} className="py-3.5 px-4">
                              <div className="h-4 bg-slate-100 rounded w-full" />
                            </td>
                          </tr>
                        ))
                      ) : filteredCases.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-12 text-center space-y-3">
                            <div className="text-sm font-medium text-slate-700">
                              No verification cases match the current filter
                            </div>
                            <p className="text-xs text-slate-500">
                              Create a new KYC/KYB verification case or clear your search filter.
                            </p>
                            <button
                              onClick={() => setSection('onboarding')}
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Start Customer Onboarding</span>
                            </button>
                          </td>
                        </tr>
                      ) : (
                        filteredCases.map((c) => (
                          <tr
                            key={c.id}
                            onClick={() => handleOpenCase(c.id)}
                            className="hover:bg-slate-50 cursor-pointer transition-colors"
                          >
                            <td className="py-3 px-4 font-medium text-slate-900">
                              <div>{c.subjectTitle}</div>
                              <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                                {c.policyPackCode} v{c.policyVersion}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono text-slate-600">{c.externalRef}</td>
                            <td className="py-3 px-4 font-mono text-slate-700">
                              {c.caseType} · {c.jurisdiction}
                            </td>
                            <td className="py-3 px-4">
                              <StatusText value={c.state} />
                            </td>
                            <td className="py-3 px-4">
                              {c.riskLevel ? (
                                <div className="flex items-center gap-2">
                                  <StatusText value={c.riskLevel} />
                                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                    ({c.riskScore})
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400">Pending</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                              {c.checksPassed}/{c.checksTotal}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                              {c.openMatchesCount}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500">
                              {new Date(c.updatedAt).toLocaleDateString()}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
