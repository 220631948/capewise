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
 *   - Provide a per-row Compare toggle backed by CompareContext (capped at MAX_COMPARE_ITEMS)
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
 *   - @/contexts/CompareContext (useCompareState, MAX_COMPARE_ITEMS)
 *   - @/types/suburb (SuburbListItem)
 *   - @/utils/areaSlug (toAreaSlug)
 *   - lucide-react (Info, MapPin, ArrowUpRight, Scale, Check)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added per-row Compare toggle button using toAreaSlug and
 *     useCompareState with GV2025 payload hydration and MAX_COMPARE_ITEMS cap feedback.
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
import { Info, MapPin, ArrowUpRight, Scale, Check } from 'lucide-react';
import { useCompareState, MAX_COMPARE_ITEMS } from '@/contexts/CompareContext';
import { SuburbListItem } from '@/types/suburb';
import { cn } from '@/lib/utils';
import { toAreaSlug } from '@/utils/areaSlug';

const DEFAULT_COCT_GV2025_SOURCE =
  'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)';

interface SuburbRowProps {
  suburb: SuburbListItem;
  source?: string | null;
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

function useOptionalCompareState(): ReturnType<typeof useCompareState> | null {
  try {
    return useCompareState();
  } catch {
    return null;
  }
}

export const SuburbRow: React.FC<SuburbRowProps> = ({ suburb, source }) => {
  const areaSlug = toAreaSlug(suburb.suburb);
  const areaHref = `/app/areas/${areaSlug}`;
  const mapHref = `/app/map?allotmentArea=${encodeURIComponent(suburb.suburb)}`;
  const compareState = useOptionalCompareState();

  const isComparingRow = compareState ? compareState.isComparing(areaSlug) : false;
  const compareCount = compareState ? compareState.compareItems.length : 0;
  const isCompareFull = !isComparingRow && compareCount >= MAX_COMPARE_ITEMS;
  const compareDisabled = !compareState || isCompareFull;

  const handleCompareToggle = () => {
    if (!compareState) return;
    if (isComparingRow) {
      compareState.removeFromCompare(areaSlug);
      return;
    }
    if (compareState.compareItems.length >= MAX_COMPARE_ITEMS) {
      return;
    }
    compareState.addToCompare({
      id: areaSlug,
      type: 'area',
      title: suburb.suburb,
      projectId: null,
      data: {
        suburb: suburb.suburb,
        municipality: 'City of Cape Town',
        medianValueZar: suburb.medianValueZar,
        marketValuation: suburb.medianValueZar,
        valuationZar: suburb.medianValueZar,
        zarPerSqm: suburb.zarPerSqm,
        propertyCount: suburb.propertyCount,
        valueChangePct: suburb.valueChangePct,
        provenanceBadge: suburb.provenanceBadge,
        provenance: {
          sourceId: 'coct-valuations-suburbs-gv2025',
          sourceName: source || DEFAULT_COCT_GV2025_SOURCE,
          retrievalTimestamp: new Date().toISOString(),
          verificationStatus: 'verified-source-record',
        },
      },
    });
  };

  const compareAriaLabel = isComparingRow
    ? `Remove ${suburb.suburb} from compare`
    : isCompareFull
      ? `Compare limit reached (${MAX_COMPARE_ITEMS} of ${MAX_COMPARE_ITEMS} selected) — cannot add ${suburb.suburb}`
      : `Add ${suburb.suburb} to compare`;

  return (
    <tr className="hover:bg-muted/50 transition-colors">
      <td className="py-1.5 px-4 font-medium text-fg-primary">
        <SafeRouterLink
          to={areaHref}
          className="inline-flex items-center gap-1.5 min-h-[44px] py-2 font-medium text-primary-700 dark:text-primary-400 hover:text-primary-800 dark:hover:text-primary-300 hover:underline rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
        >
          <span>{suburb.suburb}</span>
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
        </SafeRouterLink>
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-fg-secondary">
        <div className="flex items-center gap-2">
          {suburb.medianValueZar != null ? `R ${suburb.medianValueZar.toLocaleString()}` : <span className="text-surface-400 italic">—</span>}
          <span
            className={cn(
              "inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-bold uppercase",
              "bg-primary-100 text-primary-700"
            )}
            title="Median value from CCT Open Data Portal — municipal valuation roll GV2025"
          >
            <Info className="h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
            Provenance
          </span>
        </div>
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-fg-secondary">
        <div className="flex items-center gap-2">
          {suburb.zarPerSqm != null ? `R ${Math.round(suburb.zarPerSqm).toLocaleString()}` : <span className="text-surface-400 italic">—</span>}
          <span
            className={cn(
              "inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-bold uppercase",
              "bg-primary-100 text-primary-700"
            )}
            title="ZAR/m² from CCT Open Data Portal — municipal valuation roll GV2025"
          >
            <Info className="h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
            Provenance
          </span>
        </div>
      </td>
      <td className="py-3 px-4 tabular-nums font-mono text-fg-secondary">
        <div className="flex items-center gap-2">
          {suburb.propertyCount.toLocaleString()}
          <span
            className={cn(
              "inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-bold uppercase",
              "bg-state-success-bg text-state-success"
            )}
            title="Factual parcel count from CCT Open Data Portal — municipal valuation roll GV2025"
          >
            <Info className="h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
            Factual
          </span>
        </div>
      </td>
      <td className="py-1.5 px-4 whitespace-nowrap">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCompareToggle}
            disabled={compareDisabled}
            aria-pressed={isComparingRow}
            aria-label={compareAriaLabel}
            title={
              isCompareFull
                ? `Compare tray is full (${MAX_COMPARE_ITEMS}/${MAX_COMPARE_ITEMS}). Remove an item to add another.`
                : isComparingRow
                  ? `Remove ${suburb.suburb} from compare`
                  : `Compare ${suburb.suburb}`
            }
            className={cn(
              "inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2",
              isComparingRow
                ? "border-primary-300 bg-primary-100 text-primary-700 dark:border-primary-700 dark:bg-primary-900/30 dark:text-primary-300 hover:bg-primary-200/70"
                : "border-border-default bg-elevated text-fg-secondary hover:bg-muted hover:text-primary-700 dark:hover:text-primary-300",
              compareDisabled && "opacity-50 cursor-not-allowed hover:bg-elevated hover:text-fg-secondary"
            )}
          >
            {isComparingRow ? (
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Scale className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{isComparingRow ? 'Comparing' : 'Compare'}</span>
          </button>
          <SafeRouterLink
            to={mapHref}
            aria-label={`View on map: ${suburb.suburb}`}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-border-default bg-elevated text-xs font-medium text-fg-secondary hover:bg-muted hover:text-primary-700 dark:hover:text-primary-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
          >
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>View on map</span>
          </SafeRouterLink>
        </div>
      </td>
    </tr>
  );
};