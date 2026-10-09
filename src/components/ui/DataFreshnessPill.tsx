/**
 * ============================================================
 * FILE: src/components/ui/DataFreshnessPill.tsx
 * PURPOSE:
 *   Small status pill indicating whether the current dataset is
 *   live/connected or not yet connected.
 *
 * RESPONSIBILITIES:
 *   - Render a "Not Yet Connected" pill when isLive is false
 *   - Render a "Live" pill with the last-updated date when connected
 *
 * ARCHITECTURE ROLE:
 *   Lightweight status indicator used inside data/source panels.
 *
 * KEY ELEMENTS:
 *   - DataFreshnessPill component
 *   - DataFreshnessPillProps interface (isLive, className, lastUpdated, status)
 *
 * DEPENDENCIES:
 *   - lucide-react (WifiOff, HardDriveDownload)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     isLive, lastUpdated, className props
 *   Output:
 *     Themed pill span
 *
 * CHANGE NOTES:
 *   - Formats optional status prop for descriptive labels when not live
 *   - Dark-mode surface/emerald contrast AA tokens and border styling
 *   - Added role="status", aria-label, title, and live pulse dot indicator
 *
 * AI AGENT NOTES:
 *   - Keep pill accessible (text labels are descriptive on their own)
 * ============================================================
 */
import React from 'react';
import { cn } from '@/lib/utils';
import { WifiOff, HardDriveDownload } from 'lucide-react';

interface DataFreshnessPillProps {
  isLive?: boolean;
  className?: string;
  lastUpdated?: Date;
  status?: string;
}

export const DataFreshnessPill: React.FC<DataFreshnessPillProps> = ({
  isLive = false,
  className,
  lastUpdated,
  status,
}) => {
  const formattedStatus = status
    ? status
        .replace(/-/g, ' ')
        .replace(/\b\w/g, (char) => char.toUpperCase())
    : null;

  if (!isLive) {
    const label = formattedStatus || 'Not Yet Connected';
    return (
      <span
        role="status"
        aria-live="polite"
        aria-label={`Data freshness status: ${label}`}
        title={`Status: ${label}`}
        className={cn(
          "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-300 border border-surface-200 dark:border-surface-700/60 transition-colors",
          className
        )}
      >
        <WifiOff className="h-3 w-3 shrink-0 text-surface-400 dark:text-surface-400" />
        {label}
      </span>
    );
  }

  const dateLabel = lastUpdated ? `Updated ${lastUpdated.toLocaleDateString()}` : 'Live System';
  const fullLabel = `Live - ${dateLabel}`;

  return (
    <span
      role="status"
      aria-live="polite"
      aria-label={`Data freshness status: ${fullLabel}`}
      title={fullLabel}
      className={cn(
        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/50 transition-colors",
        className
      )}
    >
      <span className="relative flex h-2 w-2 shrink-0">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
      </span>
      <HardDriveDownload className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
      {fullLabel}
    </span>
  );
};
