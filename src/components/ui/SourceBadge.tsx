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
 *
 * DEPENDENCIES:
 *   - @/hooks/useSourceCatalog (SourceRecord type)
 *   - lucide-react (Shield, ShieldAlert, Server)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     source (SourceRecord) + showIcon + className
 *   Output:
 *     Themed status pill span
 *
 * CHANGE NOTES:
 *   - Public + verified => "Public Auth"; pending => "Pending"; else "Contextual"
 *
 * AI AGENT NOTES:
 *   - Keep badge semantics aligned with DataStatusBanner labels
 * ============================================================
 */
import React from 'react';
import { Shield, ShieldAlert, Server } from 'lucide-react';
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
      <span className={cn("inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-emerald-500/15 text-emerald-400 border-emerald-500/30 shadow-sm", className)} title="Authoritative Public Source">
        {showIcon && <Shield className="h-3 w-3" />}
        Public Auth
      </span>
    );
  }

  if (isPending) {
    return (
      <span className={cn("inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-amber-500/15 text-amber-400 border-amber-500/30", className)} title="Pending System Integration">
        {showIcon && <ShieldAlert className="h-3 w-3" />}
        Pending
      </span>
    );
  }

  return (
    <span className={cn("inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-cyan-500/15 text-cyan-400 border-cyan-500/30", className)} title="Contextual Source">
      {showIcon && <Server className="h-3 w-3" />}
      Contextual
    </span>
  );
};

export const PlaceholderSourceBadge: React.FC<{ className?: string }> = ({ className }) => (
  <span className={cn("inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-amber-500/15 text-amber-400 border-amber-500/30", className)} title="Not Live">
    <ShieldAlert className="h-3 w-3" />
    Placeholder
  </span>
);
