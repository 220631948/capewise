/**
 * ============================================================
 * FILE: src/components/ui/ConfidenceBadge.tsx
 * PURPOSE: Render data confidence provenance badge with visual tier icons,
 *          accessible screen reader labels, and WCAG AA contrast.
 *
 * RESPONSIBILITIES:
 *   - Render a pill-shaped badge per confidence tier (VERIFIED / COMPUTED /
 *     ESTIMATED / UNAVAILABLE) with icon, accessible name, and tooltip
 *   - Use semantic state-* / surface-* design tokens only; never raw accent
 *     colors (emerald / blue / amber) which are landing-only (LPD-010)
 *
 * ARCHITECTURE ROLE:
 *   Shared provenance UI primitive; consumed by property detail panels and
 *   map feature popups to communicate data confidence at a glance.
 *
 * KEY ELEMENTS:
 *   - ConfidenceBadge component
 *   - ConfidenceBadgeProps interface (tier, source, size, showIcon, className)
 *
 * DEPENDENCIES:
 *   - @/types/confidence (DataConfidenceTier)
 *   - lucide-react (ShieldCheck, Cpu, AlertTriangle, HelpCircle)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     tier (DataConfidenceTier | string), optional source, size, showIcon
 *   Output:
 *     <span role="status"> with tier-styled border/background/text and icon
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Migrated all tier styles from raw accent colors
 *     (emerald-500/blue-500/amber-500) to semantic state-* tokens
 *     (state-success / state-info / state-warning) so the badge flips
 *     correctly in dark mode and complies with the sanctioned token set.
 *     UNAVAILABLE tier already used surface tokens and is unchanged.
 *
 * AI AGENT NOTES:
 *   - state-warning text on light backgrounds is close to the AA small-text
 *     threshold; verify ESTIMATED tier contrast if badge text shrinks below
 *     text-xs.
 * ============================================================
 */
import React from 'react';
import { cn } from '@/lib/utils';
import { DataConfidenceTier } from '@/types/confidence';
import { ShieldCheck, Cpu, AlertTriangle, HelpCircle } from 'lucide-react';

interface ConfidenceBadgeProps {
  tier: DataConfidenceTier | string;
  source?: string;
  size?: 'sm' | 'md' | string;
  showIcon?: boolean;
  className?: string;
}

export const ConfidenceBadge: React.FC<ConfidenceBadgeProps> = ({
  tier,
  source,
  size = 'sm',
  showIcon = true,
  className,
}) => {
  const normalizedTier = typeof tier === 'string' ? tier.toUpperCase() : tier;

  const getTierConfig = (t: string) => {
    switch (t) {
      case DataConfidenceTier.VERIFIED:
      case 'VERIFIED':
        return {
          styles:
            'border-state-success/30 bg-state-success/10 text-state-success print:border-state-success-border print:bg-state-success-bg print:text-state-success',
          icon: ShieldCheck,
        };
      case DataConfidenceTier.COMPUTED:
      case 'COMPUTED':
        return {
          styles:
            'border-state-info/30 bg-state-info/10 text-state-info print:border-state-info-border print:bg-state-info-bg print:text-state-info',
          icon: Cpu,
        };
      case DataConfidenceTier.ESTIMATED:
      case 'ESTIMATED':
        return {
          styles:
            'border-state-warning/30 bg-state-warning/10 text-state-warning print:border-state-warning-border print:bg-state-warning-bg print:text-state-warning',
          icon: AlertTriangle,
        };
      case DataConfidenceTier.UNAVAILABLE:
      case 'UNAVAILABLE':
      default:
        return {
          styles:
            'border-border-default bg-muted text-fg-secondary print:border-border-default print:bg-muted print:text-fg-secondary',
          icon: HelpCircle,
        };
    }
  };

  const getSizeStyles = (s: string) => {
    return s === 'md' ? 'px-2 py-0.5 text-xs gap-1' : 'px-1.5 py-0.5 text-caption gap-0.5';
  };

  const config = getTierConfig(normalizedTier);
  const Icon = config.icon;
  const iconSize = size === 'md' ? 'h-3.5 w-3.5' : 'h-2.5 w-2.5';

  return (
    <span
      role="status"
      aria-label={`Confidence tier: ${normalizedTier}`}
      title={source ? `Provenance source: ${source} (${normalizedTier})` : `Confidence tier: ${normalizedTier}`}
      className={cn(
        'inline-flex items-center justify-center rounded-full border font-bold uppercase tracking-wider shadow-xs transition-colors print-exact print:shadow-none',
        config.styles,
        getSizeStyles(size),
        className
      )}
    >
      {showIcon && <Icon className={cn('shrink-0', iconSize)} aria-hidden="true" />}
      <span>{tier}</span>
    </span>
  );
};
