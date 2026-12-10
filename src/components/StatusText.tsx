import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MinusCircle,
  ShieldAlert,
  XCircle,
} from 'lucide-react';

interface StatusTextProps {
  value: string;
}

export const StatusText: React.FC<StatusTextProps> = ({ value }) => {
  const upper = value.toUpperCase();

  if (
    upper === 'APPROVED' ||
    upper === 'PASSED' ||
    upper === 'ACTIVE' ||
    upper === 'CLEAN' ||
    upper === 'CLEARED_MATCH' ||
    upper === 'DELIVERED' ||
    upper === 'CLOSED' ||
    upper === 'LOW'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span>{upper.replace(/_/g, ' ')}</span>
      </span>
    );
  }

  if (
    upper === 'REJECTED' ||
    upper === 'FAILED' ||
    upper === 'CONFIRMED_MATCH' ||
    upper === 'HIGH' ||
    upper === 'BLOCKED' ||
    upper === 'FLAGGED' ||
    upper === 'DISSOLVED' ||
    upper === 'OPEN'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
        <span>{upper.replace(/_/g, ' ')}</span>
      </span>
    );
  }

  if (
    upper === 'PENDING_REVIEW' ||
    upper === 'REVIEW_REQUIRED' ||
    upper === 'ACTION_REQUIRED' ||
    upper === 'POTENTIAL_MATCH' ||
    upper === 'MATCH_UNDER_REVIEW' ||
    upper === 'MEDIUM' ||
    upper === 'UNAVAILABLE' ||
    upper === 'RETRY_PENDING' ||
    upper === 'RETRY_SCHEDULED'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
        <span>{upper.replace(/_/g, ' ')}</span>
      </span>
    );
  }

  if (upper === 'RESTRICTED' || upper === 'SUSPENDED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
        <ShieldAlert className="w-3.5 h-3.5 text-red-600 shrink-0" />
        <span>{upper.replace(/_/g, ' ')}</span>
      </span>
    );
  }

  if (upper === 'CANCELLED' || upper === 'EXPIRED' || upper === 'NO_MATCH') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 whitespace-nowrap">
        <MinusCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        <span>{upper.replace(/_/g, ' ')}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
      <span>{upper.replace(/_/g, ' ')}</span>
    </span>
  );
};
