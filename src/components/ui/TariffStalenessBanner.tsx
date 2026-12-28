/**
 * ============================================================
 * FILE: src/components/ui/TariffStalenessBanner.tsx
 * PURPOSE:
 *   Explicit, design-token-compliant staleness banner rendered across solar
 *   and municipal utility views whenever FY2024/25 tariff schedules are past
 *   their effectiveTo date and numeric outputs are paused pending FY2026/27
 *   NERSA and City of Cape Town verification.
 *
 * RESPONSIBILITIES:
 *   - Display each expired schedule name and expiry date (effectiveTo)
 *   - Clearly state that numeric outputs are paused pending FY2026/27 NERSA
 *     and City of Cape Town verification
 *   - Use semantic design tokens (state-warning-bg, state-warning-border,
 *     state-warning, surface-*) with accessible role="status"
 *
 * ARCHITECTURE ROLE:
 *   Shared UI component consumed by ScreenTab, InsightsTab, and
 *   RatesServicesScorecard.
 *
 * KEY ELEMENTS:
 *   - TariffStalenessBannerEntry
 *   - TariffStalenessBannerProps
 *   - TariffStalenessBanner
 *
 * DEPENDENCIES:
 *   - react, lucide-react (AlertTriangle), @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:  title, entries (scheduleName + effectiveTo), optional notice & className
 *   Output: Accessible warning banner JSX
 * ============================================================
 */

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface TariffStalenessBannerEntry {
  scheduleName: string;
  effectiveTo: string;
  distributorLabel?: string;
}

export interface TariffStalenessBannerProps {
  title?: string;
  entries: TariffStalenessBannerEntry[];
  notice?: string;
  className?: string;
  testId?: string;
}

export const TariffStalenessBanner: React.FC<TariffStalenessBannerProps> = ({
  title = 'Expired Tariff Schedule — Numeric Outputs Paused',
  entries,
  notice = 'Numeric estimates are paused pending FY2026/27 NERSA and City of Cape Town tariff verification.',
  className,
  testId = 'tariff-staleness-banner',
}) => {
  if (entries.length === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={testId}
      className={cn(
        'rounded-xl border border-state-warning-border bg-state-warning-bg p-4 text-left shadow-sm',
        className
      )}
    >
      <div className="flex items-start gap-3">
        <AlertTriangle
          className="h-4 w-4 text-state-warning shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="space-y-1.5 min-w-0 flex-1">
          <p className="text-sm font-semibold text-surface-900">{title}</p>
          <p className="text-xs text-surface-700 leading-relaxed">{notice}</p>
          <ul className="mt-1.5 space-y-1 text-xs text-surface-700">
            {entries.map((entry) => (
              <li
                key={`${entry.scheduleName}-${entry.effectiveTo}`}
                className="flex flex-wrap items-center gap-x-2 gap-y-0.5"
              >
                <span className="font-medium text-surface-900">
                  {entry.distributorLabel ? `${entry.distributorLabel}: ` : ''}
                  {entry.scheduleName}
                </span>
                <span className="font-mono text-[11px] text-state-warning">
                  Expired {entry.effectiveTo}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};
