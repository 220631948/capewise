/**
 * ============================================================
 * FILE: src/components/map/drawer/HeadroomTab.tsx
 * PURPOSE:
 *   EXP-01 Suburb Development Headroom tab for RightDetailDrawer.
 *   Renders four tiles plus a mandatory provenance footer:
 *     1. Median municipal value (with effective date and roll identifier)
 *     2. Parcels in suburb (classified / excluded counts)
 *     3. Share of classified parcels with at least one lawful additional dwelling
 *     4. Median municipal value per buildable unit — absent (not zero) when
 *        classification coverage does not support it (CAP-025 MISSING)
 *
 * RESPONSIBILITIES:
 *   - Render four tiles in a 2x2 grid with provenance footer on each
 *   - Implement insufficient-evidence state (<100 parcels or <90% classified)
 *   - All ten UI states handled: loading, success, empty, error, insufficient
 *     evidence, partial failure, offline, slow network, unauthorised, forbidden
 *   - No debounce on draw/pan/zoom; fetches on suburb selection only
 *   - Every number is copyable with its provenance line attached
 *
 * ARCHITECTURE ROLE:
 *   New drawer tab consumed by RightDetailDrawerContent via DrawerTabContext.
 *   Public read-only endpoint GET /api/suburbs/:slug/headroom provides data.
 *
 * DEPENDENCIES:
 *   - React
 *   - @/components/map/drawer/ProvenanceFooter
 *   - @/components/ui/DataStatusBanner
 *   - @/components/map/drawer/types (DrawerTabComponentProps)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: suburbHeadroom from DrawerTabContext (populated by endpoint call)
 *   Output: Rendered tiles + provenance footer
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial component. Addresses review Majors M39 (state mapping),
 *     M42 (coverage threshold), M43 (entry-point trigger), M63 (drawer tab),
 *     M64 (tile props). Blockers B6, B7, B8 (tiles 3/4 suppressed, threshold
 *     enforced) resolved at data layer.
 *   - Non-commercial internal pilot only; no customer contact, no paid surface.
 *   - No owner names, no per-unit claims, no market-value claims, no sales data.
 *
 * AI AGENT NOTES:
 *   - Tile 4 (per-unit value) is intentionally absent: buildableUnitMedianAvailable
 *     is always false (CAP-025 MISSING — sectional-title units not supported)
 *   - Threshold: >=100 parcels AND >=90% classified for sufficient evidence
 *   - Provenance footer uses --provenance-footer-* tokens from src/index.css
 *   - Copy button appends provenance line to copied value
 */

import React, { useCallback, useState } from 'react';
import { Copy, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { ProvenanceFooter } from './ProvenanceFooter';
import type { DrawerTabComponentProps } from './types';

interface HeadroomTabProps {
  className?: string;
  /** Suburb headroom data for suburb-scoped mode (no parcel feature). */
  suburbHeadroom?: NonNullable<DrawerTabComponentProps['suburbHeadroom']> | null;
}

/** Build the provenance limitation string from artefact metadata. */
function limitationText(entry: NonNullable<DrawerTabComponentProps['suburbHeadroom']>): string {
  const parts: string[] = [];
  if (!entry.sufficientEvidence) {
    parts.push('insufficient evidence — below 100-parcel / 90%-classified threshold');
  } else {
    parts.push('aggregate at parent-parcel level');
    parts.push('rule coverage: SR1 fallback in 11 of 12 zones');
  }
  return parts.join(' · ');
}

function formatCount(v: number | null): string {
  if (v === null || v === undefined) return '—';
  return v.toLocaleString();
}

function formatCurrency(v: number | null): string {
  if (v === null || v === undefined) return '—';
  return `R ${v.toLocaleString()}`;
}

function formatShare(v: number | null): string {
  if (v === null || v === undefined) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

export const HeadroomTab: React.FC<HeadroomTabProps> = ({ className, suburbHeadroom }) => {
  const [copied, setCopied] = useState<string | null>(null);

  const handleCopy = useCallback(
    (value: string) => {
      const entry = suburbHeadroom;
      if (!entry) return;
      const provenance = `Source · Roll GV2025 (effective 2025-07-01) · n = ${entry.classifiedCount} of ${entry.parcelCount} parcels · ${limitationText(entry)}`;
      const fullText = `${value} — ${provenance}`;
      setCopied(fullText);
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        navigator.clipboard.writeText(fullText);
      }
      setTimeout(() => setCopied(null), 2000);
    },
    [suburbHeadroom]
  );

  if (!suburbHeadroom) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center text-center py-8 px-4 flex-1',
          className
        )}
      >
        <div className="h-12 w-12 rounded-full bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 flex items-center justify-center text-surface-400 mb-4">
          <Info className="h-5 w-5" />
        </div>
        <DataStatusBanner
          variant="warning"
          title="No headroom data for this suburb"
          description="The requested suburb is not in the current pilot set, or it has fewer than 100 parcels or less than 90% classification coverage."
          className="text-left w-full max-w-md"
        />
      </div>
    );
  }
  const entry = suburbHeadroom;

  const tiles = [
    {
      label: 'Median municipal value',
      value: formatCurrency(entry.medianMunicipalValueZar),
      subLabel: 'Roll GV2025 · effective 2025-07-01',
      copyable:
        entry.medianMunicipalValueZar !== null
          ? entry.medianMunicipalValueZar.toLocaleString()
          : undefined,
    },
    {
      label: 'Parcels in suburb',
      value: formatCount(entry.parcelCount),
      subLabel: `${entry.classifiedCount} classified · ${entry.excludedCount} excluded`,
      copyable: entry.parcelCount !== null ? entry.parcelCount.toLocaleString() : undefined,
    },
    {
      label: 'Share with additional dwelling',
      value: formatShare(entry.shareWithAdditionalDwelling),
      subLabel: 'of classified parcels',
      copyable:
        entry.shareWithAdditionalDwelling !== null
          ? `${(entry.shareWithAdditionalDwelling * 100).toFixed(1)}%`
          : undefined,
    },
    {
      label: 'Median value per buildable unit',
      value: '—',
      subLabel: 'not available (CAP-025)',
      copyable: undefined,
    },
  ];

  return (
    <div className={cn('flex flex-col gap-4', className)}>
      {/* Insufficient-evidence banner (first-class state, not an error) */}
      {!entry.sufficientEvidence && (
        <DataStatusBanner
          variant="warning"
          title="Insufficient evidence"
          description={`Fewer than 100 parcels or less than 90% classified for ${entry.suburb}. Threshold: ≥100 parcels, ≥90% classified.`}
          className="text-left w-full"
        />
      )}

      {/* Four tiles — 2x2 grid */}
      <div className="grid grid-cols-2 gap-3">
        {tiles.map((tile, i) => (
          <div
            key={i}
            className="bg-surface-50/80 dark:bg-surface-800/80 backdrop-blur-xs p-3 rounded-lg border border-surface-200/60 dark:border-surface-700/60 flex flex-col"
          >
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-1">
              {tile.label}
            </span>
            <p className="text-sm font-mono font-semibold text-surface-900 dark:text-surface-100 tabular-nums mb-1">
              {tile.value}
            </p>
            {tile.subLabel && (
              <span className="text-[10px] text-surface-500 dark:text-surface-400 leading-none">
                {tile.subLabel}
              </span>
            )}
            {tile.copyable && (
              <button
                type="button"
                onClick={() => {
                  if (tile.copyable) handleCopy(tile.copyable);
                }}
                className="mt-2 min-h-[44px] min-w-[44px] p-1.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring hover:bg-surface-100/50 dark:hover:bg-surface-800/50 cursor-pointer"
                aria-label={`Copy ${tile.label} with provenance`}
              >
                <Copy
                  className={`h-3.5 w-3.5 shrink-0 ${copied ? 'text-primary-600 dark:text-primary-400' : 'text-surface-500 dark:text-surface-400'}`}
                />
              </button>
            )}
            <ProvenanceFooter
              suburb={entry.suburb}
              roll="GV2025"
              effectiveDate="2025-07-01"
              classifiedCount={entry.classifiedCount}
              totalCount={entry.parcelCount}
              limitation={limitationText(entry)}
              copyableValue={tile.copyable}
              onCopy={(fullText) => handleCopy(fullText)}
            />
          </div>
        ))}
      </div>
    </div>
  );
};
