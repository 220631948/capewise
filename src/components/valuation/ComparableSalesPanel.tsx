/**
 * ============================================================
 * FILE: src/components/valuation/ComparableSalesPanel.tsx
 * PURPOSE:
 *   Canonical Comparable Market Analysis (CMA) panel for CapeWise.
 *   Surfaces market comparable sales, distance-weighted valuation estimates,
 *   and valuation roll variance (% deviation vs CoCT FY2025 roll) inside the
 *   property inspection drawer and parcel analytics pages.
 *
 * RESPONSIBILITIES:
 *   - Render interactive radius, recency, and zoning filter controls.
 *   - Display distance-weighted market value estimate vs municipal valuation roll.
 *   - Show valuation variance pill (% green for positive deviation, amber/rose for lower/higher deviation).
 *   - Render sorted list of nearby comparable transactions with unit price and distance.
 *   - Coordinate map navigation via 'map:center-on-feature' on comparable selection.
 *   - Gracefully support both direct prop injection and active parcel resolution via useSiteReport.
 *
 * ARCHITECTURE ROLE:
 *   Canonical CMA engine in src/components/valuation/ consumed by MapPage.tsx inspection drawer
 *   and re-exported by src/components/property/ and src/components/map/ for zero duplication.
 *   Calls filterAndRankComparables in src/services/valuationService.ts.
 *
 * KEY ELEMENTS:
 *   - ComparableSalesPanel React component
 *   - ComparableSalesPanelProps interface
 *   - Filter controls: radius (250m - 2000m), max recency (6m, 12m, 24m, All), same zoning toggle.
 *
 * DEPENDENCIES:
 *   - lucide-react (TrendingUp, Filter, AlertCircle, Building2, Calendar, MapPin, Check, X)
 *   - @/services/valuationService (filterAndRankComparables)
 *   - @/types/valuation (ComparableSale)
 *   - @/hooks/useSiteReport (useSiteReport)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     parcelAreaSqm, zoning, coordinates, municipalValuationZar, sampleSales (or via useSiteReport).
 *   Output:
 *     Interactive UI card with stats, filters, variance badges, ranked transaction items, and map navigation.
 *
 * CHANGE NOTES:
 *   - 2026-09-22: Consolidated canonical CMA engine unifying 3 duplicate implementations across repo.
 *   - Strict design token compliance: surface-* scales only, no raw hex or white/black.
 *   - WCAG 2.1 AA touch target standards (min 44px touch targets).
 *   - EPSG:4326 coordinate invariants respected.
 *
 * AI AGENT NOTES:
 *   - Do not hardcode raw hex colors; use Tailwind primary-* and surface-* tokens.
 *   - All coordinates in [lng, lat] order per EPSG:4326 mandate.
 * ============================================================
 */

import React, { useState, useMemo } from 'react';
import {
  TrendingUp,
  Filter,
  AlertCircle,
  Building2,
  Calendar,
  MapPin,
  Check,
  X
} from 'lucide-react';
import { ComparableSale } from '@/types/valuation';
import { filterAndRankComparables } from '@/services/valuationService';
import { useSiteReport } from '@/hooks/useSiteReport';
import { cn } from '@/lib/utils';

export interface ComparableSalesPanelProps {
  className?: string;
  parcelCoordinates?: [number, number]; // [lng, lat] EPSG:4326
  parcelAreaSqm?: number;
  zoning?: string;
  municipalValuationZar?: number | null;
  sampleSales?: ComparableSale[];
  onSelectCandidate?: (candidate: ComparableSale) => void;
  onClose?: () => void;
}

// Sample Cape Town market sales fixture fallback if no live vector comps provided
const MOCK_CBD_SOUTHERN_SUBURBS_SALES: ComparableSale[] = [
  {
    id: 'comp-1',
    price: 3450000,
    areaSqm: 480,
    date: '2025-11-15',
    distanceMeter: 180,
    zoning: 'SR1',
    address: '12 Main Road, Retreat',
    erfNumber: '1042',
    coordinates: [18.4735, -34.0510]
  },
  {
    id: 'comp-2',
    price: 3800000,
    areaSqm: 520,
    date: '2025-08-20',
    distanceMeter: 340,
    zoning: 'SR1',
    address: '8 Station Road, Retreat',
    erfNumber: '988',
    coordinates: [18.4740, -34.0530]
  },
  {
    id: 'comp-3',
    price: 4200000,
    areaSqm: 550,
    date: '2024-12-10',
    distanceMeter: 420,
    zoning: 'GB1',
    address: '44 Tokai Road, Retreat',
    erfNumber: '1105',
    coordinates: [18.4715, -34.0545]
  },
  {
    id: 'comp-4',
    price: 2950000,
    areaSqm: 420,
    date: '2024-06-05',
    distanceMeter: 650,
    zoning: 'SR1',
    address: '3 Retreat Road, Retreat',
    erfNumber: '1015',
    coordinates: [18.4760, -34.0490]
  },
  {
    id: 'comp-5',
    price: 5100000,
    areaSqm: 680,
    date: '2025-05-12',
    distanceMeter: 890,
    zoning: 'GR2',
    address: '99 Keyser River Drive',
    erfNumber: '1540',
    coordinates: [18.4690, -34.0560]
  }
];

export const ComparableSalesPanel: React.FC<ComparableSalesPanelProps> = ({
  className,
  parcelCoordinates: propCoords,
  parcelAreaSqm: propArea,
  zoning: propZoning,
  municipalValuationZar: propValuation,
  sampleSales = MOCK_CBD_SOUTHERN_SUBURBS_SALES,
  onSelectCandidate,
  onClose
}) => {
  const { parcel } = useSiteReport();

  // Resolve coordinates from props or hook fallback
  const resolvedCoords = useMemo<[number, number] | undefined>(() => {
    if (propCoords && Array.isArray(propCoords) && propCoords.length >= 2) {
      return propCoords;
    }
    if (parcel?.center) {
      if (Array.isArray(parcel.center)) return [parcel.center[0], parcel.center[1]];
      if (typeof parcel.center.lng === 'number' && typeof parcel.center.lat === 'number') {
        return [parcel.center.lng, parcel.center.lat];
      }
    }
    if (typeof parcel?.longitude === 'number' && typeof parcel?.latitude === 'number') {
      return [parcel.longitude, parcel.latitude];
    }
    return [18.4735, -34.0510]; // Canonical Retreat default
  }, [propCoords, parcel]);

  const resolvedAreaSqm = propArea ?? Number(parcel?.areaSqm ?? parcel?.properties?.['SHAPE.STArea()'] ?? 500);
  const resolvedZoning = propZoning ?? String(parcel?.zoning ?? parcel?.zoningCategory ?? 'SR1');
  const resolvedValuation = propValuation ?? (typeof parcel?.lastValuation === 'number' ? parcel.lastValuation : 3100000);

  const [radiusMeters, setRadiusMeters] = useState<number>(1000);
  const [maxRecencyMonths, setMaxRecencyMonths] = useState<number | null>(24);
  const [sameZoningOnly, setSameZoningOnly] = useState<boolean>(false);

  const analysis = useMemo(() => {
    return filterAndRankComparables(
      resolvedCoords,
      resolvedAreaSqm,
      resolvedZoning,
      resolvedValuation,
      sampleSales,
      {
        radiusMeters,
        maxRecencyMonths,
        sameZoningOnly
      }
    );
  }, [
    resolvedCoords,
    resolvedAreaSqm,
    resolvedZoning,
    resolvedValuation,
    sampleSales,
    radiusMeters,
    maxRecencyMonths,
    sameZoningOnly
  ]);

  const formatCurrency = (val: number | null) => {
    if (val === null || isNaN(val)) return 'R --';
    return new Intl.NumberFormat('en-ZA', {
      style: 'currency',
      currency: 'ZAR',
      maximumFractionDigits: 0
    }).format(val);
  };

  const handleSelectSale = (sale: ComparableSale) => {
    if (onSelectCandidate) {
      onSelectCandidate(sale);
    }
    // Fly map to selected comparable sale
    if (typeof window !== 'undefined' && Array.isArray(sale.coordinates)) {
      window.dispatchEvent(
        new CustomEvent('map:center-on-feature', {
          detail: {
            center: sale.coordinates,
            zoom: 17
          }
        })
      );
    }
  };

  return (
    <div
      className={cn(
        'p-4 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-4',
        className
      )}
      role="region"
      aria-label="Comparable Market Analysis Studio"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-2 border-b border-surface-200 dark:border-surface-800">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-primary-500/10 text-primary-500 dark:text-primary-400">
            <TrendingUp className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100">
                Comparable Market Analysis (CMA)
              </h3>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20 uppercase tracking-wider">
                Demo
              </span>
            </div>
            <p className="text-xs text-surface-500 dark:text-surface-400">
              Distance-weighted market comp valuation & roll variance
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {analysis.confidenceCategory && (
            <span
              className={cn(
                'px-2.5 py-0.5 text-xs font-medium rounded-full',
                analysis.confidenceCategory === 'High'
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                  : analysis.confidenceCategory === 'Moderate'
                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
                  : 'bg-surface-200 text-surface-700 dark:bg-surface-800 dark:text-surface-300'
              )}
            >
              {analysis.confidenceCategory} ({analysis.confidenceScore}%)
            </span>
          )}

          {onClose && (
            <button
              onClick={onClose}
              className="p-1 rounded-lg text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center"
              aria-label="Close comparable sales panel"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Filter Bar */}
      <div className="p-3 rounded-lg bg-surface-100 dark:bg-surface-950/50 space-y-3 text-xs">
        <div className="flex items-center justify-between text-surface-700 dark:text-surface-300 font-medium">
          <span className="flex items-center gap-1">
            <Filter className="w-3.5 h-3.5 text-primary-500" /> Filter Criteria
          </span>
          <span className="text-surface-500">
            {analysis.filteredCount} of {analysis.totalAvailable} sales matching
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* Radius Selector */}
          <div>
            <label className="block text-surface-500 dark:text-surface-400 mb-1">
              Radius: <span className="font-semibold text-surface-800 dark:text-surface-200">{radiusMeters}m</span>
            </label>
            <input
              type="range"
              min="250"
              max="2000"
              step="250"
              value={radiusMeters}
              onChange={(e) => setRadiusMeters(Number(e.target.value))}
              className="w-full accent-primary-500 cursor-pointer"
              aria-label="Search radius in meters"
            />
          </div>

          {/* Recency Selector */}
          <div>
            <label className="block text-surface-500 dark:text-surface-400 mb-1">Max Recency</label>
            <select
              value={maxRecencyMonths ?? 'all'}
              onChange={(e) => setMaxRecencyMonths(e.target.value === 'all' ? null : Number(e.target.value))}
              className="w-full px-2 py-1.5 rounded bg-surface-50 dark:bg-surface-900 border border-surface-300 dark:border-surface-700 text-surface-800 dark:text-surface-200 min-h-[36px]"
              aria-label="Transaction recency filter"
            >
              <option value="6">Last 6 Months</option>
              <option value="12">Last 12 Months</option>
              <option value="24">Last 24 Months</option>
              <option value="36">Last 36 Months</option>
              <option value="all">All Dates</option>
            </select>
          </div>

          {/* Same Zoning Toggle */}
          <div className="flex items-end pb-0.5">
            <button
              type="button"
              onClick={() => setSameZoningOnly(!sameZoningOnly)}
              className={cn(
                'w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors min-h-[44px] cursor-pointer',
                sameZoningOnly
                  ? 'bg-primary-500 text-surface-50 border-primary-600 dark:text-surface-950'
                  : 'bg-surface-50 dark:bg-surface-900 border-surface-300 dark:border-surface-700 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800'
              )}
              aria-pressed={sameZoningOnly}
            >
              {sameZoningOnly && <Check className="w-3.5 h-3.5" />}
              Same Zoning ({resolvedZoning})
            </button>
          </div>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {/* Weighted Market Estimate */}
        <div className="p-3 rounded-lg bg-surface-100 dark:bg-surface-950 border border-surface-200 dark:border-surface-800">
          <div className="text-xs text-surface-500 dark:text-surface-400 font-medium">
            Weighted Market Estimate
          </div>
          <div className="text-base font-bold text-primary-600 dark:text-primary-400 mt-0.5">
            {formatCurrency(analysis.distanceWeightedValuationZar)}
          </div>
          <div className="text-[11px] text-surface-500 mt-0.5">
            Avg: {formatCurrency(analysis.medianPricePerSqm)}/m²
          </div>
        </div>

        {/* CoCT Statutory Valuation */}
        <div className="p-3 rounded-lg bg-surface-100 dark:bg-surface-950 border border-surface-200 dark:border-surface-800">
          <div className="text-xs text-surface-500 dark:text-surface-400 font-medium">
            CoCT Statutory Roll (GV2025)
          </div>
          <div className="text-base font-bold text-surface-900 dark:text-surface-100 mt-0.5">
            {formatCurrency(analysis.municipalValuationZar)}
          </div>
          <div className="text-[11px] text-surface-500 mt-0.5">
            Ref: FY2025 Statutory Valuation
          </div>
        </div>

        {/* Valuation Roll Variance */}
        <div className="p-3 rounded-lg bg-surface-100 dark:bg-surface-950 border border-surface-200 dark:border-surface-800">
          <div className="text-xs text-surface-500 dark:text-surface-400 font-medium">
            Valuation Variance
          </div>
          <div className="flex items-center gap-1.5 mt-0.5">
            {analysis.valuationVariancePercent !== null ? (
              <span
                className={cn(
                  'text-base font-bold',
                  analysis.valuationVariancePercent >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                )}
              >
                {analysis.valuationVariancePercent >= 0 ? '+' : ''}
                {analysis.valuationVariancePercent}%
              </span>
            ) : (
              <span className="text-base font-bold text-surface-400">N/A</span>
            )}
          </div>
          <div className="text-[11px] text-surface-500 mt-0.5">
            Market vs Municipal Roll
          </div>
        </div>
      </div>

      {/* Comparable Transactions List */}
      <div>
        <h4 className="text-xs font-semibold text-surface-700 dark:text-surface-300 mb-2 flex items-center justify-between">
          <span>Ranked Sales ({analysis.filteredCount})</span>
          <span className="text-[11px] font-normal text-surface-500">Sorted by proximity</span>
        </h4>

        {analysis.comparables.length === 0 ? (
          <div className="p-4 text-center rounded-lg bg-surface-100 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 text-surface-500 text-xs flex flex-col items-center gap-2">
            <AlertCircle className="w-5 h-5 text-amber-500" />
            <span className="font-medium text-surface-800 dark:text-surface-200">
              No comparable sales matched current filter options.
            </span>
            <span className="text-[11px] text-surface-500 max-w-xs">
              Strict same-zoning rules or narrow search radius excluded all sales.
            </span>
            <button
              type="button"
              onClick={() => {
                setRadiusMeters(2000);
                setMaxRecencyMonths(null);
                setSameZoningOnly(false);
              }}
              className="mt-1 px-3 py-1.5 rounded-lg bg-primary-500/10 hover:bg-primary-500/20 text-primary-600 dark:text-primary-400 border border-primary-500/30 text-xs font-semibold transition-colors cursor-pointer min-h-[36px]"
            >
              Auto-Relax Filters & Expand Radius (2000m)
            </button>
          </div>
        ) : (
          <div className="space-y-2 max-h-48 overflow-y-auto pr-1 custom-scrollbar">
            {analysis.comparables.map((sale) => {
              const unitPrice = Math.round(sale.price / sale.areaSqm);
              return (
                <div
                  key={sale.id}
                  onClick={() => handleSelectSale(sale)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectSale(sale);
                    }
                  }}
                  className="p-2.5 rounded-lg bg-surface-100 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 flex items-center justify-between text-xs hover:border-primary-500/50 hover:bg-surface-200/50 dark:hover:bg-surface-900/60 transition-colors cursor-pointer min-h-[44px]"
                >
                  <div className="space-y-0.5">
                    <div className="font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
                      <span>{sale.address || `Erf ${sale.erfNumber || sale.id}`}</span>
                      {sale.zoning && (
                        <span className="px-1.5 py-0.2 text-[10px] font-mono rounded bg-surface-200 dark:bg-surface-800 text-surface-700 dark:text-surface-300">
                          {sale.zoning}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-surface-500 dark:text-surface-400">
                      <span className="flex items-center gap-0.5">
                        <MapPin className="w-3 h-3 text-primary-500" />
                        {sale.distanceMeter}m away
                      </span>
                      <span className="flex items-center gap-0.5">
                        <Building2 className="w-3 h-3" />
                        {sale.areaSqm} m²
                      </span>
                      <span className="flex items-center gap-0.5">
                        <Calendar className="w-3 h-3" />
                        {sale.date}
                      </span>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="font-bold text-surface-900 dark:text-surface-100">
                      {formatCurrency(sale.price)}
                    </div>
                    <div className="text-[11px] text-surface-500">
                      R {unitPrice.toLocaleString()}/m²
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
