/**
 * ============================================================
 * FILE: src/components/suburb/SuburbRow.tsx
 * PURPOSE:
 *   One row of the suburb comparison table.
 *
 * RESPONSIBILITIES:
 *   - Render median value, value density, 2022→2025 change, property count
 *   - Carry provenance/estimation cues without overstating precision
 *
 * ARCHITECTURE ROLE:
 *   Presentational child of SuburbTable. No data fetching, no state.
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Info)
 *   - @/types/suburb
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-11-11: Replaced the per-cell "Provenance" pill with one quiet marker,
 *     added the GV2022→GV2025 change cell, and relabelled ZAR/m² as an
 *     indicative value density (ratio of medians).
 *
 * AI AGENT NOTES:
 *   - zarPerSqm is a ratio of medians. The tooltip text is contractual:
 *     do not shorten it into a per-parcel R/m² claim.
 *   - Design tokens only (surface-*, primary-*, state-*).
 * ============================================================
 */

import React from 'react';
import { Info } from 'lucide-react';
import type { SuburbListItem } from '@/types/suburb';

interface SuburbRowProps {
  suburb: SuburbListItem;
}

const VALUE_DENSITY_HINT =
  'Indicative value density: median valuation ÷ median land extent. A ratio of two medians, not a median of per-parcel rates.';

function formatZar(value: number | null): React.ReactNode {
  if (value == null) return <span className="text-surface-400 italic">—</span>;
  return `R ${value.toLocaleString('en-ZA')}`;
}

export const SuburbRow: React.FC<SuburbRowProps> = ({ suburb }) => {
  const change = suburb.valueChangePct;
  return (
    <tr className="hover:bg-surface-100/50 dark:hover:bg-surface-800/50 transition-colors">
      <td className="py-3 px-4 font-medium text-surface-900 dark:text-surface-100 sticky left-0 bg-surface-100 dark:bg-surface-900 z-10">
        {suburb.suburb}
        <div className="text-[10px] text-surface-500 dark:text-surface-400 mt-0.5">
          {suburb.provenanceBadge}
        </div>
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-surface-700 dark:text-surface-300">
        {formatZar(suburb.medianValueZar)}
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-surface-700 dark:text-surface-300">
        <span className="inline-flex items-center gap-1">
          {formatZar(suburb.zarPerSqm)}
          <Info
            className="h-3 w-3 text-surface-400 shrink-0"
            aria-label={VALUE_DENSITY_HINT}
          >
            <title>{VALUE_DENSITY_HINT}</title>
          </Info>
        </span>
      </td>
      <td className="py-3 px-4 tabular-nums text-surface-700 dark:text-surface-300">
        {change == null ? (
          <span className="text-surface-400 italic">—</span>
        ) : (
          <>
            <span
              className={
                change > 0
                  ? 'text-state-success font-medium'
                  : change < 0
                    ? 'text-state-error font-medium'
                    : 'text-surface-500'
              }
            >
              {change > 0 ? '+' : ''}
              {change.toFixed(1)}%
            </span>
            <div className="text-[10px] text-surface-500 dark:text-surface-400 mt-0.5">
              Computed: GV2022 → GV2025
            </div>
          </>
        )}
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-surface-700 dark:text-surface-300">
        {suburb.propertyCount == null ? '—' : suburb.propertyCount.toLocaleString('en-ZA')}
      </td>
    </tr>
  );
};
