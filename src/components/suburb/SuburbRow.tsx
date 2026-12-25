/**
 * ============================================================
 * FILE: src/components/suburb/SuburbRow.tsx
 * PURPOSE:
 *   Single suburb row with provenance badge.
 *   Renders median value, ZAR/m², and property count.
 *
 * RESPONSIBILITIES:
 *   - Render one suburb's metrics
 *   - Link suburb name directly to its live AreaDetailPage profile (/app/areas/:slug)
 *   - Provide a per-row map action linking to /app/map?allotmentArea=<suburb>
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
 *   - react-router (Link, useInRouterContext)
 *   - @/types/suburb (SuburbListItem)
 *   - @/utils/areaSlug (toAreaSlug)
 *   - lucide-react (Info, MapPin, ArrowUpRight)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Linked suburb names to /app/areas/:slug and added per-row Map action
 *     linking to /app/map?allotmentArea=<suburb> with 44px touch targets and focus rings.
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
import { Info, MapPin, ArrowUpRight } from 'lucide-react';
import { SuburbListItem } from '@/types/suburb';
import { cn } from '@/lib/utils';
import { toAreaSlug } from '@/utils/areaSlug';

interface SuburbRowProps {
  suburb: SuburbListItem;
}

interface SafeRouterLinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  to: string;
}

const SafeRouterLink: React.FC<SafeRouterLinkProps> = ({ to, children, ...rest }) => {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return (
      <Link to={to} {...rest}>
        {children}
      </Link>
    );
  }
  return (
    <a href={to} {...rest}>
      {children}
    </a>
  );
};

export const SuburbRow: React.FC<SuburbRowProps> = ({ suburb }) => {
  const areaHref = `/app/areas/${toAreaSlug(suburb.suburb)}`;
  const mapHref = `/app/map?allotmentArea=${encodeURIComponent(suburb.suburb)}`;

  return (
    <tr className="hover:bg-surface-100/50 dark:hover:bg-surface-800/50 transition-colors">
      <td className="py-1.5 px-4 font-medium text-surface-900 dark:text-surface-100">
        <SafeRouterLink
          to={areaHref}
          className="inline-flex items-center gap-1.5 min-h-[44px] py-2 font-medium text-primary-700 dark:text-primary-400 hover:text-primary-800 dark:hover:text-primary-300 hover:underline rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
        >
          <span>{suburb.suburb}</span>
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
        </SafeRouterLink>
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-surface-700 dark:text-surface-300">
        <div className="flex items-center gap-2">
          {suburb.medianValueZar != null ? (
            `R ${suburb.medianValueZar.toLocaleString()}`
          ) : (
            <span className="text-surface-400 italic">—</span>
          )}
          <span
            className={cn(
              'inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-bold uppercase',
              'bg-primary-100 text-primary-700'
            )}
            title="Median value from CCT Open Data Portal — municipal valuation roll GV2025"
          >
            <Info className="h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
            Provenance
          </span>
        </div>
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-surface-700 dark:text-surface-300">
        <div className="flex items-center gap-2">
          {suburb.zarPerSqm != null ? (
            `R ${Math.round(suburb.zarPerSqm).toLocaleString()}`
          ) : (
            <span className="text-surface-400 italic">—</span>
          )}
          <span
            className={cn(
              'inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-bold uppercase',
              'bg-primary-100 text-primary-700'
            )}
            title="ZAR/m² from CCT Open Data Portal — municipal valuation roll GV2025"
          >
            <Info className="h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
            Provenance
          </span>
        </div>
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-surface-700 dark:text-surface-300">
        <div className="flex items-center gap-2">
          {suburb.propertyCount.toLocaleString()}
          <span
            className={cn(
              'inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-bold uppercase',
              'bg-state-success/10 text-state-success'
            )}
            title="Factual parcel count from CCT Open Data Portal — municipal valuation roll GV2025"
          >
            <Info className="h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
            Factual
          </span>
        </div>
      </td>
      <td className="py-1.5 px-4 whitespace-nowrap">
        <SafeRouterLink
          to={mapHref}
          aria-label={`View on map: ${suburb.suburb}`}
          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-xs font-medium text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-primary-700 dark:hover:text-primary-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
        >
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>View on map</span>
        </SafeRouterLink>
      </td>
    </tr>
  );
};
