/**
 * ============================================================
 * FILE: src/components/ui/ConfidenceBadge.tsx
 * PURPOSE: Render data confidence provenance.
 * ============================================================
 */
import React from 'react';
import { cn } from '@/lib/utils';
import { DataConfidenceTier } from '@/types/confidence';

interface ConfidenceBadgeProps {
  tier: DataConfidenceTier;
  source?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export const ConfidenceBadge: React.FC<ConfidenceBadgeProps> = ({ tier, source, size = 'sm', className }) => {
  const getTierStyles = (t: DataConfidenceTier) => {
    switch (t) {
      case DataConfidenceTier.VERIFIED:
        return 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
      case DataConfidenceTier.COMPUTED:
        return 'border-blue-500/20 bg-blue-500/10 text-blue-700 dark:text-blue-300';
      case DataConfidenceTier.ESTIMATED:
        return 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300';
      case DataConfidenceTier.UNAVAILABLE:
        return 'border-gray-500/20 bg-gray-500/10 text-gray-700 dark:text-gray-300';
      default:
        return 'border-gray-500/20 bg-gray-500/10 text-gray-700 dark:text-gray-300';
    }
  };

  const getSizeStyles = (s: 'sm' | 'md') => {
    return s === 'md' ? 'px-2 py-0.5 text-xs' : 'px-1 py-0 text-[9px]';
  };

  return (
    <span
      role="status"
      aria-label={`Confidence tier: ${tier}`}
      title={source ? `Source: ${source}` : `Tier: ${tier}`}
      className={cn(
        'inline-flex items-center justify-center rounded-full border font-bold uppercase tracking-wider',
        getTierStyles(tier),
        getSizeStyles(size),
        className
      )}
    >
      {tier}
    </span>
  );
};
