/**
 * ============================================================
 * FILE: src/components/ui/SourceBadge.tsx
 * PURPOSE:
 *   Small badge indicating a data source's verification state
 *   (public authoritative, pending integration, or contextual), plus a
 *   placeholder variant for not-yet-live sources.
 *
 * RESPONSIBILITIES:
 *   - Classify and style badges from SourceRecord verificationStatus/isPublic
 *   - Export PlaceholderSourceBadge for placeholder source rows
 *
 * ARCHITECTURE ROLE:
 *   Source-registry status indicator used across data surfaces.
 *
 * KEY ELEMENTS:
 *   - SourceBadge component
 *   - PlaceholderSourceBadge component
 *   - ProvenanceBadge component (Decision D-04: LIVE | SOURCE-BACKED | ESTIMATED | UNAVAILABLE)
 *
 * DEPENDENCIES:
 *   - @/hooks/useSourceCatalog (SourceRecord type)
 *   - lucide-react (Shield, ShieldAlert, Server, AlertCircle)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     source (SourceRecord) or status (ProvenanceStatus) + showIcon + className
 *   Output:
 *     Themed status pill span
 *
 * CHANGE NOTES:
 *   - Public + verified => "Public Auth"; pending => "Pending"; else "Contextual"
 *   - 2026-09-08 (Decision D-04): Added ProvenanceBadge with standardized statuses (LIVE, SOURCE-BACKED, ESTIMATED, UNAVAILABLE) and explicit citations.
 *
 * AI AGENT NOTES:
 *   - Keep badge semantics aligned with DataStatusBanner labels
 * ============================================================
 */
import React from 'react';
import { Shield, ShieldAlert, Server, AlertCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SourceRecord } from '@/hooks/useSourceCatalog';

interface SourceBadgeProps {
  source: SourceRecord;
  className?: string;
  showIcon?: boolean;
}

export const SourceBadge: React.FC<SourceBadgeProps> = ({ source, className, showIcon = true }) => {
  const isPending = source.verificationStatus === 'pending-integration';
  
  if (source.isPublic && !isPending) {
    return (
      <span
        role="status"
        aria-label="Source status: Authoritative Public Source"
        className={cn("inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 shadow-sm", className)}
        title="Authoritative Public Source"
      >
        {showIcon && <Shield className="h-3 w-3" />}
        Public Auth
      </span>
    );
  }

  if (isPending) {
    return (
      <span
        role="status"
        aria-label="Source status: Pending System Integration"
        className={cn("inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30", className)}
        title="Pending System Integration"
      >
        {showIcon && <ShieldAlert className="h-3 w-3" />}
        Pending
      </span>
    );
  }

  return (
    <span
      role="status"
      aria-label="Source status: Contextual Source"
      className={cn("inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border-cyan-500/30", className)}
      title="Contextual Source"
    >
      {showIcon && <Server className="h-3 w-3" />}
      Contextual
    </span>
  );
};

export const PlaceholderSourceBadge: React.FC<{ className?: string }> = ({ className }) => (
  <span
    role="status"
    aria-label="Source status: Placeholder (Not Live)"
    className={cn("inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30", className)}
    title="Not Live"
  >
    <ShieldAlert className="h-3 w-3" />
    Placeholder
  </span>
);

export type ProvenanceStatus = 'LIVE' | 'SOURCE-BACKED' | 'ESTIMATED' | 'UNAVAILABLE';

export interface ProvenanceBadgeProps {
  status: ProvenanceStatus;
  citation?: string;
  className?: string;
  showIcon?: boolean;
}

export const ProvenanceBadge: React.FC<ProvenanceBadgeProps> = ({
  status,
  citation,
  className,
  showIcon = true
}) => {
  const config = {
    LIVE: {
      bg: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
      icon: Shield,
      label: 'LIVE',
      title: citation || 'Live authoritative statutory source'
    },
    'SOURCE-BACKED': {
      bg: 'bg-primary-500/15 text-primary-600 dark:text-primary-400 border-primary-500/30',
      icon: Server,
      label: 'SOURCE-BACKED',
      title: citation || 'Verified open data feed'
    },
    ESTIMATED: {
      bg: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
      icon: ShieldAlert,
      label: 'ESTIMATED',
      title: citation || 'Algorithmic or statistical estimate'
    },
    UNAVAILABLE: {
      bg: 'bg-surface-500/15 text-surface-600 dark:text-surface-400 border-surface-500/30',
      icon: AlertCircle,
      label: 'DATA NOT AVAILABLE',
      title: citation || 'Statutory feed currently unavailable'
    }
  }[status];

  const Icon = config.icon;

  return (
    <span
      role="status"
      aria-label={`Provenance status: ${config.label}`}
      className={cn(
        "inline-flex items-center gap-1 text-[9px] uppercase font-bold font-mono tracking-wider px-2 py-0.5 rounded border shadow-xs transition-colors",
        config.bg,
        className
      )}
      title={config.title}
    >
      {showIcon && <Icon className="h-3 w-3 shrink-0" />}
      {config.label}
    </span>
  );
};
