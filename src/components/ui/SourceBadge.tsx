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
import { Badge, type BadgeProps } from '@/components/ui/Badge';

interface SourceBadgeProps {
  source: SourceRecord;
  className?: string;
  showIcon?: boolean;
}

export const SourceBadge: React.FC<SourceBadgeProps> = ({ source, className, showIcon = true }) => {
  const isPending = source.verificationStatus === 'pending-integration';

  if (source.isPublic && !isPending) {
    return (
      <Badge
        variant="success"
        size="sm"
        uppercase
        className={cn('shadow-sm', className)}
        title="Authoritative Public Source"
      >
        {showIcon && <Shield className="h-3 w-3" aria-hidden="true" />}
        Public Auth
      </Badge>
    );
  }

  if (isPending) {
    return (
      <Badge
        variant="warning"
        size="sm"
        uppercase
        className={className}
        title="Pending System Integration"
      >
        {showIcon && <ShieldAlert className="h-3 w-3" aria-hidden="true" />}
        Pending
      </Badge>
    );
  }

  return (
    <Badge
      variant="info"
      size="sm"
      uppercase
      className={className}
      title="Contextual Source"
    >
      {showIcon && <Server className="h-3 w-3" aria-hidden="true" />}
      Contextual
    </Badge>
  );
};

export const PlaceholderSourceBadge: React.FC<{ className?: string }> = ({ className }) => (
  <Badge
    variant="warning"
    size="sm"
    uppercase
    className={className}
    title="Not Live"
  >
    <ShieldAlert className="h-3 w-3" aria-hidden="true" />
    Placeholder
  </Badge>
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
  showIcon = true,
}) => {
  const config: Record<
    ProvenanceStatus,
    {
      variant: NonNullable<BadgeProps['variant']>;
      icon: typeof Shield;
      label: string;
      title: string;
    }
  > = {
    LIVE: {
      variant: 'success',
      icon: Shield,
      label: 'LIVE',
      title: citation || 'Live authoritative statutory source',
    },
    'SOURCE-BACKED': {
      variant: 'info',
      icon: Server,
      label: 'SOURCE-BACKED',
      title: citation || 'Verified open data feed',
    },
    ESTIMATED: {
      variant: 'warning',
      icon: ShieldAlert,
      label: 'ESTIMATED',
      title: citation || 'Algorithmic or statistical estimate',
    },
    UNAVAILABLE: {
      variant: 'outline',
      icon: AlertCircle,
      label: 'DATA NOT AVAILABLE',
      title: citation || 'Statutory feed currently unavailable',
    },
  };

  const current = config[status];
  const Icon = current.icon;

  return (
    <Badge
      variant={current.variant}
      size="xs"
      uppercase
      mono
      className={cn('px-2 shadow-xs', className)}
      title={current.title}
    >
      {showIcon && <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />}
      {current.label}
    </Badge>
  );
};
