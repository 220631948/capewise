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
 *   - react, lucide-react (Layers, Download, Plus, Trash2, X)
 *   - @/lib/utils (cn)
 *   - @/hooks/useErfSearch (ErfRecord)
 *   - @/utils/formatters (formatZar, formatExtent)
 *
 * DATA FLOW:
 *   Input:
 *     selectedParcels: ErfRecord[], onSelectParcel, onRemoveParcel, onClearAll,
 *     onBulkExport, onBulkAddDeal.
 *   Output:
 *     Aggregate analytics display and portfolio action triggers.
 *
 * CHANGE NOTES:
 *   - 2026-11-08: Token harmonization: replaced prohibited dark:text-white and text-white with canonical dark:text-surface-100 / text-surface-50 per AGENTS.md §7.
 *   - 2026-09-15: Initial implementation per CapeWise Spatial UI Evolution
 *     Blueprint (Phase 5, Dual-State Context).
 *   - 2026-10-10: Refactored currency and extent formatting to use centralized
 *     `@/utils/formatters` (formatZar, formatExtent).
 *   - 2026-10-28: Remediated DEFECT-A11Y-002 (elevated muted metric subtitle contrast from surface-400 to surface-600/dark:surface-300 for WCAG AA >= 4.5:1 ratio) and DEFECT-A11Y-004 (added explicit aria-label to remove button).
 *
 * AI AGENT NOTES:
 *   - All ZAR formatting uses the centralized South African currency formatter (`formatZar`).
 *   - Do not mutate input records array; compute aggregates with useMemo
 *   - Use design system tokens only (primary-*, surface-*, state-*)
 * ============================================================
 */

import React, { useMemo } from 'react';
import { 
  Download, 
  Plus, 
  Trash2, 
  Layers,
  X
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ErfRecord } from '@/hooks/useErfSearch';
import { formatZar, formatExtent } from '@/utils/formatters';

export interface MultiParcelPortfolioSummaryProps {
  /** Array of selected ErfRecords */
  selectedParcels: ErfRecord[];
  /** Center and inspect a specific parcel */
  onSelectParcel?: (parcel: ErfRecord) => void;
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

      const zoneRaw = String(p.zoningCode || p.zoning || 'Unzoned').trim().toUpperCase();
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

  return (
    <div className={cn('flex flex-col h-full w-full bg-surface-50 dark:bg-surface-900 overflow-hidden', className)}>
      {/* Header Banner */}
      <div className="px-4 py-3 border-b border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-primary-500/10 text-primary-600 dark:text-primary-400">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider font-display">
              Portfolio Assembly
            </h2>
            <p className="text-meta font-mono text-surface-500">
              {stats.count} parcels selected in current catchment
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClearAll}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-surface-500 hover:text-state-error hover:bg-state-error/10 dark:hover:bg-state-error/20 transition-colors cursor-pointer"
          title="Clear all selected parcels"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Clear All</span>
        </button>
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
            <span className="text-[10px] text-surface-600 dark:text-surface-300 font-medium">City GV2025 roll aggregate</span>
          </div>

          <div className="p-3 rounded-xl border border-surface-200/80 bg-surface-100/50 dark:border-surface-800 dark:bg-surface-900/50">
            <span className="text-[11px] font-semibold text-surface-500 uppercase tracking-wider block mb-1">
              Total Land Footprint
            </span>
            <span className="text-lg font-bold font-mono text-surface-900 dark:text-surface-100 block truncate">
              {formatExtent(stats.totalExtent)}
            </span>
            <span className="text-[10px] text-surface-600 dark:text-surface-300 font-medium">Sum of cadastral polygons</span>
          </div>

          <div className="p-3 rounded-xl border border-surface-200/80 bg-surface-100/50 dark:border-surface-800 dark:bg-surface-900/50">
            <span className="text-[11px] font-semibold text-surface-500 uppercase tracking-wider block mb-1">
              Blended Rate / m²
            </span>
            <span className="text-sm font-bold font-mono text-surface-800 dark:text-surface-200 block truncate">
              {stats.blendedRatePerSqm > 0 ? `${formatZar(stats.blendedRatePerSqm)}/m²` : '—'}
            </span>
            <span className="text-[10px] text-surface-600 dark:text-surface-300 font-medium">Weighted average value</span>
          </div>

          <div className="p-3 rounded-xl border border-surface-200/80 bg-surface-100/50 dark:border-surface-800 dark:bg-surface-900/50">
            <span className="text-[11px] font-semibold text-surface-500 uppercase tracking-wider block mb-1">
              Distinct Base Zones
            </span>
            <span className="text-sm font-bold font-mono text-surface-800 dark:text-surface-200 block truncate">
              {Object.keys(stats.zoningCounts).length} Categories
            </span>
            <span className="text-[10px] text-surface-600 dark:text-surface-300 font-medium">DMS 2015 zoning codes</span>
          </div>
        </div>

        {/* Zoning Distribution */}
        <div className="p-3 rounded-xl border border-surface-200/80 bg-surface-50 dark:border-surface-800 dark:bg-surface-900/30">
          <span className="text-[11px] font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider block mb-2 font-display">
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
                  <span>{count} ({pct}%)</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Selected Parcels Interactive List */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider font-display">
              Selected Parcels ({stats.count})
            </span>
            <span className="text-[10px] text-surface-600 dark:text-surface-300 font-medium">Click parcel to focus on map</span>
          </div>

          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {selectedParcels.map((parcel) => (
              <div
                key={parcel.id || parcel.erfNumber}
                className="flex items-center justify-between p-2.5 rounded-xl border border-surface-200/80 bg-surface-100/40 hover:bg-surface-100 dark:border-surface-800 dark:bg-surface-900/40 dark:hover:bg-surface-800/60 transition-colors group cursor-pointer"
                onClick={() => onSelectParcel?.(parcel)}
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

                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <span className="text-xs font-mono font-bold text-surface-900 dark:text-surface-100 block">
                      {parcel.valuationZar ? formatZar(parcel.valuationZar) : '—'}
                    </span>
                    <span className="text-[10px] font-mono text-surface-600 dark:text-surface-300 font-medium block">
                      {parcel.extentSqm ? `${Math.round(parcel.extentSqm)} m²` : '—'}
                    </span>
                  </div>

                  {onRemoveParcel && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveParcel(parcel.erfNumber);
                      }}
                      className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-surface-500 hover:text-state-error hover:bg-state-error/10 dark:hover:bg-state-error/20 transition-all focus:opacity-100 min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                      title="Remove from selection"
                      aria-label={`Remove Erf ${parcel.erfNumber} from selection`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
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
            className="flex-1 flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-surface-50 text-xs font-bold shadow-sm transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
