/**
 * ============================================================
 * FILE: src/components/ui/ConfidenceBadge.tsx
 * PURPOSE: Render data confidence provenance badge with visual tier icons,
 *          accessible screen reader labels, and WCAG AA contrast.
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
          styles: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
          icon: ShieldCheck,
        };
      case DataConfidenceTier.COMPUTED:
      case 'COMPUTED':
        return {
          styles: 'border-blue-500/30 bg-blue-500/10 text-blue-800 dark:text-blue-300',
          icon: Cpu,
        };
      case DataConfidenceTier.ESTIMATED:
      case 'ESTIMATED':
        return {
          styles: 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
          icon: AlertTriangle,
        };
      case DataConfidenceTier.UNAVAILABLE:
      case 'UNAVAILABLE':
      default:
        return {
          styles: 'border-surface-300 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-300',
          icon: HelpCircle,
        };
    }
  };

  const getSizeStyles = (s: string) => {
    return s === 'md' ? 'px-2 py-0.5 text-xs gap-1' : 'px-1.5 py-0.5 text-[9px] gap-0.5';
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
        'inline-flex items-center justify-center rounded-full border font-bold uppercase tracking-wider shadow-xs transition-colors',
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
