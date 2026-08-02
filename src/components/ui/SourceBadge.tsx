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
