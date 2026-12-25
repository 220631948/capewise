/**
 * ============================================================
 * FILE: src/components/suburb/SuburbRow.tsx
 * PURPOSE:
 *   Single suburb row with provenance badge.
 *   Renders median value, ZAR/m², and property count.
 *
 * RESPONSIBILITIES:
 *   - Render one suburb's metrics
 *   - Show provenance badge on estimated values (median, ZAR/m²)
 *   - Show factual badge on property count
 *
 * ARCHITECTURE ROLE:
 *   Presentational component consumed by SuburbTable.
 *
 * KEY ELEMENTS:
 *   - SuburbRow component
 *
 * DEPENDENCIES:
 *   - react
 *   - @/types/suburb (SuburbListItem)
 *   - lucide-react (Info)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *
 * AI AGENT NOTES:
 *   - medianValueZar and zarPerSqm carry provenance badge.
 *   - propertyCount carries factual badge (not estimated).
 *   - Design tokens: surface-*, primary-*, state-*, focus-ring.
 *   - Tabular numerals for monetary values.
 * ============================================================
 */

import React from 'react';
import { Link, useInRouterContext } from 'react-router';
import { Info, ArrowUpRight } from 'lucide-react';
import { SuburbListItem } from '@/types/suburb';
import { cn } from '@/lib/utils';
import { buildAreaDetailPath } from '@/utils/areaSlug';

interface SuburbRowProps {
  suburb: SuburbListItem;
}

export const SuburbRow: React.FC<SuburbRowProps> = ({ suburb }) => {
  const inRouter = useInRouterContext();
  const areaPath = buildAreaDetailPath(suburb.suburb);
  const linkClassName =
    'inline-flex items-center gap-1.5 min-h-[44px] py-1 font-medium text-primary-700 hover:text-primary-800 dark:text-primary-400 dark:hover:text-primary-300 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-sm';

  return (
    <tr className="hover:bg-surface-100/50 dark:hover:bg-surface-800/50 transition-colors">
      <td className="py-1.5 px-4 font-medium text-surface-900 dark:text-surface-100">
        {inRouter ? (
          <Link to={areaPath} className={linkClassName}>
            <span>{suburb.suburb}</span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
          </Link>
        ) : (
          <a href={areaPath} className={linkClassName}>
            <span>{suburb.suburb}</span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
          </a>
        )}
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-surface-700 dark:text-surface-300 flex items-center gap-2">
        {suburb.medianValueZar != null ? `R ${suburb.medianValueZar.toLocaleString()}` : <span className="text-surface-400 italic">—</span>}
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-[9px] font-bold uppercase",
            "bg-primary-100 text-primary-700"
          )}
          title="Median value from CCT Open Data Portal — municipal valuation roll GV2025"
        >
          <Info className="h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
          Provenance
        </span>
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-surface-700 dark:text-surface-300 flex items-center gap-2">
        {suburb.zarPerSqm != null ? `R ${Math.round(suburb.zarPerSqm).toLocaleString()}` : <span className="text-surface-400 italic">—</span>}
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-[9px] font-bold uppercase",
            "bg-primary-100 text-primary-700"
          )}
          title="ZAR/m² from CCT Open Data Portal — municipal valuation roll GV2025"
        >
          <Info className="h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
          Provenance
        </span>
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-surface-700 dark:text-surface-300 flex items-center gap-2">
        {suburb.propertyCount.toLocaleString()}
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-[9px] font-bold uppercase",
            "bg-state-success/10 text-state-success"
          )}
          title="Factual parcel count from CCT Open Data Portal — municipal valuation roll GV2025"
        >
          <Info className="h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
          Factual
        </span>
      </td>
    </tr>
  );
};