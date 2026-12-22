/**
 * ============================================================
 * FILE: src/components/map/selection/MultiParcelPortfolioSummary.tsx
 * PURPOSE:
 *   Aggregate portfolio summary panel for multi-parcel spatial selections
 *   in CapeWise. When analysts select multiple properties (via box, lasso,
 *   or buffer catchment), this panel replaces the single-property dossier
 *   with portfolio-scale economics, zoning distribution, and bulk deal actions.
 *
 * RESPONSIBILITIES:
 *   - Compute aggregate valuation (ZAR sum) across selected parcels
 *   - Compute total land extent (m² / ha) and blended average rate / m²
 *   - Calculate and render base zoning distribution breakdown
 *   - Provide interactive parcel picker list with 1-click focus and remove
 *   - Offer bulk export (CSV/GeoJSON) and bulk CRM deal pipeline conversion
 *   - Provide 1-click selection clearance
 *   - Send the selection into the comparison tray (CompareContext), bounded by
 *     MAX_COMPARE_ITEMS, reporting exactly how many parcels were added and how
 *     many were not
 *
 * ARCHITECTURE ROLE:
 *   Dual-state right-panel view mounted inside RightDetailDrawer / ContextIntelligencePanel
 *   whenever selectedIds.length > 1.
 *
 * KEY ELEMENTS:
 *   - MultiParcelPortfolioSummary (exported functional component)
 *   - MultiParcelPortfolioSummaryProps (interface contract)
 *   - Aggregate KPI cards, Zoning distribution chips, Parcel list, Bulk actions
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Layers, Download, Plus, Trash2, X, Scale)
 *   - @/lib/utils (cn)
 *   - @/types/domain (ParcelRecord)
 *   - @/utils/formatters (formatZar, formatExtent)
 *   - @/contexts/CompareContext (useCompareState)
 *   - @/components/ui/useToast (useToast)
 *
 * DATA FLOW:
 *   Input:
 *     selectedParcels: ParcelRecord[], onSelectParcel, onRemoveParcel, onClearAll,
 *     onBulkExport, onBulkAddDeal, onLaunchSiteAssembly.
 *   Output:
 *     Aggregate analytics display, portfolio action triggers, and
 *     CompareItem additions pushed into CompareContext via useCompareState.
 *
 * CHANGE NOTES:
 *   - 2026-09-15: Initial implementation per CapeWise Spatial UI Evolution
 *     Blueprint (Phase 5, Dual-State Context).
 *   - 2026-10-10: Refactored currency and extent formatting to use centralized
 *     `@/utils/formatters` (formatZar, formatExtent).
 *   - 2026-10-28: Remediated DEFECT-A11Y-002 (elevated muted metric subtitle contrast from surface-400 to surface-600/dark:surface-300 for WCAG AA >= 4.5:1 ratio) and DEFECT-A11Y-004 (added explicit aria-label to remove button).
 *   - 2026-11-30: Compare CTA added (originally noted 2026-11-29). The tray cap
 *     now comes from CompareContext's exported MAX_COMPARE_ITEMS rather than a
 *     local literal, so the reported counts cannot drift from the guard that
 *     actually drops additions. Context drops silently both at the cap and on
 *     duplicates, so the handler pre-filters and pre-slices and reports the
 *     exact added / not-added counts. No placeholder parcels are ever
 *     synthesised to fill a comparison column.
 *
 * AI AGENT NOTES:
 *   - All ZAR formatting uses the centralized South African currency formatter (`formatZar`).
 *   - Do not mutate input records array; compute aggregates with useMemo
 *   - Use design system tokens only (primary-*, surface-*, state-*)
 *   - Never tell the user more parcels were compared than actually were added —
 *     the tray's silent cap means the toast must be computed, not asserted.
 * ============================================================
 */

import React, { useCallback, useMemo } from 'react';
import { Download, Plus, Trash2, Layers, Scale, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ParcelRecord } from '@/types/domain';
import { formatZar, formatExtent } from '@/utils/formatters';
import { useCompareState, MAX_COMPARE_ITEMS } from '@/contexts/CompareContext';
import { useToast } from '@/components/ui/useToast';

export interface MultiParcelPortfolioSummaryProps {
  /** Array of selected ParcelRecords */
  selectedParcels: ParcelRecord[];
  /** Center and inspect a specific parcel */
  onSelectParcel?: (parcel: ParcelRecord) => void;
  /** Deselect an individual parcel from selection */
  onRemoveParcel?: (erfNumber: string) => void;
  /** Clear entire selection */
  onClearAll: () => void;
  /** Bulk export callback (CSV / GeoJSON) */
  onBulkExport?: () => void;
  /** Bulk add to CRM deals callback */
  onBulkAddDeal?: () => void;
  /** Launch site assembly studio for selected parcels */
  onLaunchSiteAssembly?: () => void;
  className?: string;
}

export const MultiParcelPortfolioSummary: React.FC<MultiParcelPortfolioSummaryProps> = ({
  selectedParcels,
  onSelectParcel,
  onRemoveParcel,
  onClearAll,
  onBulkExport,
  onBulkAddDeal,
  onLaunchSiteAssembly,
  className,
}) => {
  // Aggregate Metrics Memoization
  const stats = useMemo(() => {
    let totalValuation = 0;
    let totalExtent = 0;
    const zoningCounts: Record<string, number> = {};

    for (const p of selectedParcels) {
      if (typeof p.valuationZar === 'number' && !Number.isNaN(p.valuationZar)) {
        totalValuation += p.valuationZar;
      }
      if (typeof p.extentSqm === 'number' && !Number.isNaN(p.extentSqm)) {
        totalExtent += p.extentSqm;
      }

      const zoneRaw = String(p.zoningCode || p.zoning || 'Unzoned')
        .trim()
        .toUpperCase();
      const zoneKey = zoneRaw || 'UNZONED';
      zoningCounts[zoneKey] = (zoningCounts[zoneKey] || 0) + 1;
    }

    const blendedRatePerSqm = totalExtent > 0 ? totalValuation / totalExtent : 0;

    return {
      count: selectedParcels.length,
      totalValuation,
      totalExtent,
      blendedRatePerSqm,
      zoningCounts,
    };
  }, [selectedParcels]);

  const { addToCompare, compareItems } = useCompareState();
  const { toast } = useToast();

  /**
   * Add the current selection to the comparison tray.
   *
   * CompareContext.addToCompare drops silently when the tray is full or when the
   * item is already present, so the eligible set is pre-filtered and pre-sliced
   * here. The reported counts are therefore the counts that will actually land,
   * never the size of the selection.
   */
  const handleCompareSelection = useCallback(() => {
    const slots = MAX_COMPARE_ITEMS - compareItems.length;

    if (slots <= 0) {
      toast({
        title: 'Comparison tray is full',
        description: `The tray already holds ${MAX_COMPARE_ITEMS} items. Remove one before adding more parcels.`,
        variant: 'destructive',
      });
      return;
    }

    const alreadyInTray = selectedParcels.filter((parcel) =>
      compareItems.some((item) => item.id === String(parcel.id))
    ).length;
    const eligible = selectedParcels.filter(
      (parcel) => !compareItems.some((item) => item.id === String(parcel.id))
    );
    const toAdd = eligible.slice(0, slots);
    const overCap = eligible.length - toAdd.length;

    for (const parcel of toAdd) {
      addToCompare({
        id: String(parcel.id),
        type: 'parcel',
        title: parcel.erfNumber ? `ERF ${parcel.erfNumber}` : `Parcel ${parcel.id}`,
        subtitle: parcel.suburb,
        projectId: null,
        data: parcel,
      });
    }

    const notes: string[] = [];
    if (overCap > 0) {
      notes.push(
        `The tray holds a maximum of ${MAX_COMPARE_ITEMS} items, so ${overCap} parcel${overCap === 1 ? '' : 's'} ${overCap === 1 ? 'was' : 'were'} not added.`
      );
    }
    if (alreadyInTray > 0) {
      notes.push(
        `${alreadyInTray} parcel${alreadyInTray === 1 ? ' is' : 's are'} already in the tray.`
      );
    }

    toast({
      title:
        toAdd.length === 1
          ? '1 parcel added to comparison'
          : `${toAdd.length} parcels added to comparison`,
      description: notes.join(' ') || 'Added to the comparison tray.',
      variant: 'default',
    });
  }, [addToCompare, compareItems, selectedParcels, toast]);

  return (
    <div
      className={cn(
        'flex flex-col h-full w-full bg-surface-50 dark:bg-surface-900 overflow-hidden',
        className
      )}
    >
      {/* Header Banner */}
      <div className="px-4 py-3 border-b border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-primary-500/10 text-primary-600 dark:text-primary-400">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-surface-900 dark:text-white uppercase tracking-wider font-display">
              Portfolio Assembly
            </h2>
            <p className="text-meta font-mono text-surface-500">
              {stats.count} parcels selected in current catchment
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCompareSelection}
            className="flex min-h-[44px] items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-primary-500/30 bg-primary-500/10 hover:bg-primary-500/20 text-primary-700 dark:text-primary-300 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            title="Add the selected parcels to the comparison tray"
          >
            <Scale className="w-3.5 h-3.5" />
            <span>Compare</span>
          </button>

          <button
            type="button"
            onClick={onClearAll}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-surface-500 hover:text-state-error hover:bg-state-error/15 dark:hover:bg-state-error-bg transition-colors cursor-pointer"
            title="Clear all selected parcels"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear All</span>
          </button>
        </div>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 overscroll-contain">
        {/* KPI Summary Cards */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="p-3 rounded-xl border border-surface-200/80 bg-surface-100/50 dark:border-surface-800 dark:bg-surface-900/50">
            <span className="text-[11px] font-semibold text-surface-500 uppercase tracking-wider block mb-1">
              Combined Valuation
            </span>
            <span className="text-lg font-bold font-mono text-primary-600 dark:text-primary-400 block truncate">
              {formatZar(stats.totalValuation)}
            </span>
            <span className="text-[10px] text-surface-600 dark:text-surface-300 font-medium">
              City GV2025 roll aggregate
            </span>
          </div>

          <div className="p-3 rounded-xl border border-surface-200/80 bg-surface-100/50 dark:border-surface-800 dark:bg-surface-900/50">
            <span className="text-[11px] font-semibold text-surface-500 uppercase tracking-wider block mb-1">
              Total Land Footprint
            </span>
            <span className="text-lg font-bold font-mono text-surface-900 dark:text-white block truncate">
              {formatExtent(stats.totalExtent)}
            </span>
            <span className="text-[10px] text-surface-600 dark:text-surface-300 font-medium">
              Sum of cadastral polygons
            </span>
          </div>

          <div className="p-3 rounded-xl border border-surface-200/80 bg-surface-100/50 dark:border-surface-800 dark:bg-surface-900/50">
            <span className="text-[11px] font-semibold text-surface-500 uppercase tracking-wider block mb-1">
              Blended Rate / m²
            </span>
            <span className="text-sm font-bold font-mono text-surface-800 dark:text-surface-200 block truncate">
              {stats.blendedRatePerSqm > 0 ? `${formatZar(stats.blendedRatePerSqm)}/m²` : '—'}
            </span>
            <span className="text-[10px] text-surface-600 dark:text-surface-300 font-medium">
              Weighted average value
            </span>
          </div>

          <div className="p-3 rounded-xl border border-surface-200/80 bg-surface-100/50 dark:border-surface-800 dark:bg-surface-900/50">
            <span className="text-[11px] font-semibold text-surface-500 uppercase tracking-wider block mb-1">
              Distinct Base Zones
            </span>
            <span className="text-sm font-bold font-mono text-surface-800 dark:text-surface-200 block truncate">
              {Object.keys(stats.zoningCounts).length} Categories
            </span>
            <span className="text-[10px] text-surface-600 dark:text-surface-300 font-medium">
              DMS 2015 zoning codes
            </span>
          </div>
        </div>

        {/* Zoning Distribution */}
        <div className="p-3 rounded-xl border border-surface-200/80 bg-surface-50 dark:border-surface-800 dark:bg-surface-900/30">
          <span className="text-[11px] font-bold text-surface-900 dark:text-white uppercase tracking-wider block mb-2 font-display">
            Zoning Mix & Land Use
          </span>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(stats.zoningCounts).map(([zone, count]) => {
              const pct = Math.round((count / stats.count) * 100);
              return (
                <div
                  key={zone}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-primary-500/20 bg-primary-500/10 text-primary-700 dark:text-primary-300 text-xs font-medium font-mono"
                >
                  <span className="font-bold">{zone}</span>
                  <span className="text-surface-400 dark:text-surface-500">•</span>
                  <span>
                    {count} ({pct}%)
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Selected Parcels Interactive List */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-surface-900 dark:text-white uppercase tracking-wider font-display">
              Selected Parcels ({stats.count})
            </span>
            <span className="text-[10px] text-surface-600 dark:text-surface-300 font-medium">
              Click parcel to focus on map
            </span>
          </div>

          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {selectedParcels.map((parcel) => (
              <div
                key={parcel.id || parcel.erfNumber}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-surface-200/80 bg-surface-100/40 hover:bg-surface-100 dark:border-surface-800 dark:bg-surface-900/40 dark:hover:bg-surface-800/60 transition-colors group"
              >
                <button
                  type="button"
                  onClick={() => onSelectParcel?.(parcel)}
                  className="flex flex-1 items-center justify-between gap-2 min-w-0 text-left cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-2 h-2 rounded-full bg-primary-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold font-mono text-surface-900 dark:text-surface-100 truncate">
                          Erf {parcel.erfNumber}
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-200 dark:bg-surface-800 text-surface-600 dark:text-surface-300">
                          {String(parcel.zoningCode || parcel.zoning || 'Unzoned')}
                        </span>
                      </div>
                      <p className="text-meta text-surface-500 truncate">
                        {parcel.address || parcel.suburb || 'Cape Town'}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="text-xs font-mono font-bold text-surface-900 dark:text-surface-100 block">
                      {parcel.valuationZar ? formatZar(parcel.valuationZar) : '—'}
                    </span>
                    <span className="text-[10px] font-mono text-surface-600 dark:text-surface-300 font-medium block">
                      {parcel.extentSqm ? `${Math.round(parcel.extentSqm)} m²` : '—'}
                    </span>
                  </div>
                </button>

                {onRemoveParcel && (
                  <button
                    type="button"
                    onClick={() => {
                      onRemoveParcel(parcel.erfNumber);
                    }}
                    className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 p-1 rounded-md text-surface-500 hover:text-state-error hover:bg-state-error/15 dark:hover:bg-state-error-bg transition-[color,background-color,border-color,opacity,transform] focus:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0"
                    title="Remove from selection"
                    aria-label={`Remove Erf ${parcel.erfNumber} from selection`}
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Sticky Bulk Action Footer */}
      <div className="p-3 border-t border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 shrink-0 flex items-center gap-2">
        {onBulkAddDeal && (
          <button
            type="button"
            onClick={onBulkAddDeal}
            className="flex-1 flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Plus className="w-4 h-4" />
            <span>Create Portfolio Deal</span>
          </button>
        )}

        {onLaunchSiteAssembly && (
          <button
            type="button"
            onClick={onLaunchSiteAssembly}
            className="flex min-h-[44px] items-center justify-center gap-1.5 px-3 rounded-xl border border-primary-500/30 bg-primary-500/10 hover:bg-primary-500/20 text-primary-700 dark:text-primary-300 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            title="Launch Site Assembly Studio for selected parcels"
          >
            <Layers className="w-4 h-4" />
            <span>Site Assembly</span>
          </button>
        )}

        {onBulkExport && (
          <button
            type="button"
            onClick={onBulkExport}
            className="flex min-h-[44px] items-center justify-center gap-1.5 px-3 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-900 hover:bg-surface-200 dark:hover:bg-surface-800 text-surface-800 dark:text-surface-200 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            title="Export portfolio as CSV or GeoJSON"
          >
            <Download className="w-4 h-4" />
            <span>Export</span>
          </button>
        )}
      </div>
    </div>
  );
};
