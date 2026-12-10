import React, { useState } from 'react';
import { ComputedUboDTO, OwnershipEdgeDTO, OwnershipNodeDTO } from '../shared/types';
import { Building2, Plus, ShieldCheck, UserCheck } from 'lucide-react';

interface OwnershipGraphProps {
  caseId: string;
  nodes: OwnershipNodeDTO[];
  edges: OwnershipEdgeDTO[];
  computedUbos: ComputedUboDTO[];
  uboThresholdPercent: number;
  onAddEdge: (payload: {
    ownerName: string;
    ownerType: 'INDIVIDUAL' | 'INTERMEDIATE_ENTITY';
    jurisdiction: string;
    targetNodeId: string;
    ownershipPercent: number;
    votingRightsPercent: number;
    controlType: 'EQUITY' | 'VOTING_CONTROL' | 'BOARD_APPOINTMENT' | 'SENIOR_MANAGING_OFFICIAL';
    isDirector: boolean;
  }) => Promise<void>;
}

export const OwnershipGraph: React.FC<OwnershipGraphProps> = ({
  nodes,
  edges,
  computedUbos,
  uboThresholdPercent,
  onAddEdge,
}) => {
  const [ownerName, setOwnerName] = useState('');
  const [ownerType, setOwnerType] = useState<'INDIVIDUAL' | 'INTERMEDIATE_ENTITY'>('INDIVIDUAL');
  const [jurisdiction, setJurisdiction] = useState('DE');
  const [targetNodeId, setTargetNodeId] = useState(
    nodes.find((n) => n.nodeType === 'TARGET_COMPANY')?.id ?? '',
  );
  const [ownershipPercent, setOwnershipPercent] = useState(25);
  const [votingRightsPercent, setVotingRightsPercent] = useState(25);
  const [controlType, setControlType] = useState<
    'EQUITY' | 'VOTING_CONTROL' | 'BOARD_APPOINTMENT' | 'SENIOR_MANAGING_OFFICIAL'
  >('EQUITY');
  const [isDirector, setIsDirector] = useState(false);
  const [saving, setSaving] = useState(false);

  const individuals = nodes.filter((n) => n.nodeType === 'INDIVIDUAL');
  const intermediates = nodes.filter((n) => n.nodeType === 'INTERMEDIATE_ENTITY');
  const targets = nodes.filter((n) => n.nodeType === 'TARGET_COMPANY');

  // Compute SVG layout positions across 3 tiers (Top: Individuals, Mid: Holdings, Bottom: Target)
  const width = 820;
  const height = intermediates.length > 0 ? 340 : 250;
  const pos = new Map<string, { x: number; y: number }>();

  const placeRow = (items: OwnershipNodeDTO[], y: number) => {
    const step = width / (items.length + 1);
    items.forEach((item, i) => {
      pos.set(item.id, { x: step * (i + 1), y });
    });
  };

  placeRow(individuals, 48);
  if (intermediates.length > 0) {
    placeRow(intermediates, 170);
    placeRow(targets, 290);
  } else {
    placeRow(targets, 195);
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerName.trim() || !targetNodeId) return;
    setSaving(true);
    try {
      await onAddEdge({
        ownerName: ownerName.trim(),
        ownerType,
        jurisdiction,
        targetNodeId,
        ownershipPercent,
        votingRightsPercent,
        controlType,
        isDirector,
      });
      setOwnerName('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Corporate Ownership & Control Graph
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Multi-layer DAG traversal deduplicates converging indirect paths · Policy threshold:{' '}
              <span className="font-mono font-medium text-slate-700 tabular-nums">
                {uboThresholdPercent}%
              </span>
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-slate-500">
            <span>Natural Person</span>
            <span aria-hidden="true">·</span>
            <span>Intermediate Holding</span>
            <span aria-hidden="true">·</span>
            <span>Target Legal Entity</span>
          </div>
        </div>

        <div className="p-4 bg-slate-50/50 overflow-x-auto">
          {nodes.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              No ownership entities recorded for this verification case yet.
            </div>
          ) : (
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="w-full max-w-[820px] mx-auto block"
              role="img"
              aria-label="Ownership and beneficial control graph"
            >
              <defs>
                <marker
                  id="arrow-equity"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                </marker>
              </defs>

              {edges.map((edge) => {
                const from = pos.get(edge.sourceNodeId);
                const to = pos.get(edge.targetNodeId);
                if (!from || !to) return null;
                const midX = (from.x + to.x) / 2;
                const midY = (from.y + to.y) / 2;
                const isControl = edge.controlType !== 'EQUITY';
                return (
                  <g key={edge.id}>
                    <line
                      x1={from.x}
                      y1={from.y + 24}
                      x2={to.x}
                      y2={to.y - 26}
                      stroke={isControl ? '#1d4ed8' : '#94a3b8'}
                      strokeWidth={isControl ? 2 : 1.5}
                      strokeDasharray={isControl ? '5 3' : undefined}
                      markerEnd="url(#arrow-equity)"
                    />
                    <rect
                      x={midX - 38}
                      y={midY - 10}
                      width="76"
                      height="20"
                      rx="4"
                      fill="#ffffff"
                      stroke="#cbd5e1"
                    />
                    <text
                      x={midX}
                      y={midY + 4}
                      textAnchor="middle"
                      className="text-[10px] font-mono fill-slate-700"
                    >
                      {edge.ownershipPercent}%{isControl ? ' · CTRL' : ''}
                    </text>
                  </g>
                );
              })}

              {nodes.map((node) => {
                const p = pos.get(node.id);
                if (!p) return null;
                const isTarget = node.nodeType === 'TARGET_COMPANY';
                const isPerson = node.nodeType === 'INDIVIDUAL';
                const uboInfo = computedUbos.find((u) => u.nodeId === node.id);
                const boxWidth = 178;
                const boxHeight = 46;

                return (
                  <g key={node.id} transform={`translate(${p.x - boxWidth / 2}, ${p.y - boxHeight / 2})`}>
                    <rect
                      width={boxWidth}
                      height={boxHeight}
                      rx="6"
                      fill={isTarget ? '#0f172a' : isPerson && uboInfo?.qualifiesAsUbo ? '#eff6ff' : '#ffffff'}
                      stroke={isTarget ? '#0f172a' : isPerson && uboInfo?.qualifiesAsUbo ? '#1d4ed8' : '#cbd5e1'}
                      strokeWidth={isPerson && uboInfo?.qualifiesAsUbo ? 1.5 : 1}
                    />
                    <text
                      x={10}
                      y={19}
                      className={`text-[11px] font-semibold ${
                        isTarget ? 'fill-white' : 'fill-slate-900'
                      }`}
                    >
                      {node.name.length > 22 ? node.name.slice(0, 21) + '…' : node.name}
                    </text>
                    <text
                      x={10}
                      y={35}
                      className={`text-[10px] font-mono ${
                        isTarget ? 'fill-slate-300' : 'fill-slate-500'
                      }`}
                    >
                      {node.jurisdiction}
                      {isPerson && uboInfo
                        ? ` · ${uboInfo.effectiveEconomicOwnershipPercent}% eff.`
                        : isTarget
                          ? ' · TARGET'
                          : ' · HOLDING'}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </div>

      {/* Deduplicated UBO Analysis Table */}
      <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Ultimate Beneficial Owners (UBO) & Control Determination
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Natural Person</th>
                <th className="py-2.5 px-4">Jurisdiction</th>
                <th className="py-2.5 px-4 text-right">Deduplicated Equity</th>
                <th className="py-2.5 px-4 text-right">Max Voting Control</th>
                <th className="py-2.5 px-4">Qualification Basis & Paths</th>
                <th className="py-2.5 px-4">UBO Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {computedUbos.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500 text-xs">
                    No natural person ownership paths calculated.
                  </td>
                </tr>
              ) : (
                computedUbos.map((u) => (
                  <tr key={u.nodeId} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-medium text-slate-900">
                      <div className="flex items-center gap-2">
                        <UserCheck className="w-4 h-4 text-slate-400 shrink-0" />
                        <span>{u.name}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">{u.jurisdiction}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                      {u.effectiveEconomicOwnershipPercent.toFixed(2)}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {u.maxVotingControlPercent.toFixed(1)}%
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div>{u.qualificationBasis.join(' · ') || 'Minority shareholder'}</div>
                      {u.paths.length > 0 && (
                        <div className="text-[11px] font-mono text-slate-400 mt-1">
                          {u.paths
                            .map((p) => `${p.pathNames.join(' -> ')} (${p.pathPercent}%)`)
                            .join(' | ')}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {u.qualifiesAsUbo ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          QUALIFYING UBO
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500">BELOW THRESHOLD</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Ownership / Control Relationship */}
      {nodes.length > 0 && (
        <form
          onSubmit={handleCreate}
          className="border border-slate-200 bg-white rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Building2 className="w-4 h-4 text-slate-500" />
            <span>Add Ownership or Legal Control Relationship</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-6 gap-3">
            <input
              type="text"
              required
              placeholder="Owner full name or holding co."
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              className="md:col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <select
              value={ownerType}
              onChange={(e) =>
                setOwnerType(e.target.value as 'INDIVIDUAL' | 'INTERMEDIATE_ENTITY')
              }
              className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="INDIVIDUAL">Natural Person</option>
              <option value="INTERMEDIATE_ENTITY">Holding Entity</option>
            </select>
            <select
              value={targetNodeId}
              onChange={(e) => setTargetNodeId(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {nodes
                .filter((n) => n.nodeType !== 'INDIVIDUAL')
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    Owns: {n.name}
                  </option>
                ))}
            </select>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={ownershipPercent}
              onChange={(e) => setOwnershipPercent(Number(e.target.value))}
              placeholder="Equity %"
              className="px-3 py-2 text-sm border border-slate-300 rounded-md font-mono tabular-nums"
            />
            <select
              value={controlType}
              onChange={(e) =>
                setControlType(
                  e.target.value as
                    | 'EQUITY'
                    | 'VOTING_CONTROL'
                    | 'BOARD_APPOINTMENT'
                    | 'SENIOR_MANAGING_OFFICIAL',
                )
              }
              className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="EQUITY">Equity Share</option>
              <option value="VOTING_CONTROL">Voting Control</option>
              <option value="BOARD_APPOINTMENT">Board Appointment</option>
              <option value="SENIOR_MANAGING_OFFICIAL">Senior Managing Official</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <label className="inline-flex items-center gap-1.5">
                <span>Jurisdiction:</span>
                <input
                  type="text"
                  maxLength={5}
                  value={jurisdiction}
                  onChange={(e) => setJurisdiction(e.target.value.toUpperCase())}
                  className="w-16 px-2 py-1 border border-slate-300 rounded font-mono uppercase"
                />
              </label>
              <label className="inline-flex items-center gap-1.5">
                <span>Voting Rights %:</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={votingRightsPercent}
                  onChange={(e) => setVotingRightsPercent(Number(e.target.value))}
                  className="w-20 px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDirector}
                  onChange={(e) => setIsDirector(e.target.checked)}
                />
                <span>Registered Director</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{saving ? 'Adding...' : 'Add Relationship'}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
