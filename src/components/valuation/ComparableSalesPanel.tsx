/**
 * ============================================================
 * FILE: src/components/valuation/ComparableSalesPanel.tsx
 * PURPOSE:
 *   Canonical Comparable Market Analysis (CMA) panel for CapeWise.
 *   Surfaces cadastre-backed nearby comparable parcels, median ZAR/m²,
 *   distance-weighted municipal roll benchmarks, and roll variance
 *   (% deviation vs CoCT FY2025 roll) inside parcel analytics pages.
 *
 * RESPONSIBILITIES:
 *   - Consume the shared useCadastreComparables engine (offline cadastre
 *     index + non-blocking CoCT FeatureServer spatial fallback).
 *   - Render interactive radius, zoning match, and recency filter controls
 *     (disabling recency filtering when verified Deeds transfer dates are absent).
 *   - Display explicit ConfidenceBadge provenance on every comparable row
 *     (COMPUTED for CoCT FY2025 roll values, UNAVAILABLE for Deeds Office prices).
 *   - Coordinate map navigation via 'map:center-on-feature' on comparable click.
 *   - Gracefully support direct prop injection or active parcel via ParcelDetailContext,
 *     strictly rejecting Null Island coordinates without Retreat demo fallbacks.
 *
 * ARCHITECTURE ROLE:
 *   Canonical CMA panel in src/components/valuation/ consumed by ParcelDetailPage
 *   and re-exported by src/components/property/ and src/components/map/.
 *
 * KEY ELEMENTS:
 *   - ComparableSalesPanel React component
 *   - ComparableSalesPanelProps interface
 *   - useCadastreComparables integration
 *   - ConfidenceBadge provenance display
 *
 * DEPENDENCIES:
 *   - lucide-react (TrendingUp, Filter, AlertCircle, Building2, MapPin, Check, X)
 *   - @/hooks/useCadastreComparables (useCadastreComparables, extractParcelLngLat, dispatchCenterOnComparable)
 *   - @/components/ui/ConfidenceBadge (ConfidenceBadge)
 *   - @/types/confidence (DataConfidenceTier)
 *   - @/types/valuation (ComparableSale)
 *   - @/contexts/ParcelDetailContext (useOptionalParcelDetail)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     parcelId, erfNumber, parcelCoordinates, parcelAreaSqm, zoning, suburb,
 *     municipalValuationZar, optional sampleSales (or active parcel from ParcelDetailContext).
 *   Output:
 *     Interactive CMA card with summary metrics, filters, provenance-badged
 *     comparable parcel rows, empty states, and map:center-on-feature dispatch.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Decoupled live slider display and local filtering radius from
 *     the committed remote query radius so dragging the radius slider updates
 *     local matches immediately and dispatches remote queries only on commit
 *     (pointer release, keyboard commit, blur, or short settle timer).
 *   - 2026-12-28: Added optional Escape dismissal and shared useFocusRestoration
 *     when onClose is passed, keeping inline ParcelDetailPage mounts unchanged.
 *   - 2026-12-27: Migrated from useSiteReport() to useOptionalParcelDetail() so
 *     ParcelDetailPage child mounts share one strict parcel lookup while preserving
 *     optional prop overrides for standalone callers.
 *   - 2026-12-24: Removed MOCK_CBD_SOUTHERN_SUBURBS_SALES, hardcoded Retreat
 *     coordinates [18.4735, -34.0510], R 3,100,000 default valuation, and static
 *     Demo badge. Wired shared useCadastreComparables engine and added explicit
 *     ConfidenceBadge provenance (COMPUTED / UNAVAILABLE) on every row.
 *   - 2026-09-22: Consolidated canonical CMA engine unifying 3 duplicate implementations.
 *
 * AI AGENT NOTES:
 *   - Do not hardcode raw hex colors; use Tailwind primary-*, surface-*, state-* tokens.
 *   - All coordinates in [lng, lat] order per EPSG:4326 mandate; reject Null Island.
 *   - Never fabricate Deeds Office sale prices, transfer dates, or street addresses.
 * ============================================================
 */

import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  TrendingUp,
  Filter,
  AlertCircle,
  Building2,
  MapPin,
  Check,
  X,
} from 'lucide-react';
import type { ComparableSale } from '@/types/valuation';
import { useOptionalParcelDetail } from '@/contexts/ParcelDetailContext';
import {
  useCadastreComparables,
  extractParcelLngLat,
  isValidCapeTownCoord,
  dispatchCenterOnComparable,
  type CadastreComparable,
  type ComparableCandidateInput,
} from '@/hooks/useCadastreComparables';
import { useFocusRestoration } from '@/hooks/useFocusRestoration';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { NonModalDrawer, NonModalDrawerTitle } from '@/components/ui/Sheet';
import { cn } from '@/lib/utils';
import { formatCurrency } from '@/utils/formatters';

const OPEN_MODAL_SELECTOR = '[role="dialog"][aria-modal="true"],[role="alertdialog"],[aria-modal="true"]';
const SLIDER_COMMIT_SETTLE_MS = 250;

export interface ComparableSalesPanelProps {
  className?: string;
  isOpen?: boolean;
  parcelId?: string;
  erfNumber?: string;
  parcelCoordinates?: [number, number]; // [lng, lat] EPSG:4326
  parcelAreaSqm?: number;
  zoning?: string;
  suburb?: string;
  municipalValuationZar?: number | null;
  sampleSales?: ComparableSale[];
  onSelectCandidate?: (candidate: ComparableSale) => void;
  onClose?: () => void;
  fallbackFocusSelector?: string;
}

function toExternalCandidates(sales: ComparableSale[]): ComparableCandidateInput[] {
  const mapped: ComparableCandidateInput[] = [];
  for (const s of sales) {
    if (!isValidCapeTownCoord(s.coordinates)) continue;
    mapped.push({
      id: s.id,
      erfNumber: s.erfNumber || s.id,
      address: s.address?.trim() || null,
      suburb: null,
      zoningCode: s.zoning?.trim() || null,
      zoningDescription: s.zoning?.trim() || null,
      areaSqm: typeof s.areaSqm === 'number' && s.areaSqm > 0 ? s.areaSqm : null,
      valuationZar: typeof s.price === 'number' && s.price > 0 ? s.price : null,
      lastSalePrice: typeof s.price === 'number' && s.price > 0 ? s.price : null,
      transferDate: s.date?.trim() || null,
      lng: s.coordinates[0],
      lat: s.coordinates[1],
      source: 'external_sales',
    });
  }
  return mapped;
}

export const ComparableSalesPanel: React.FC<ComparableSalesPanelProps> = ({
  className,
  isOpen = true,
  parcelId: propParcelId,
  erfNumber: propErfNumber,
  parcelCoordinates: propCoords,
  parcelAreaSqm: propArea,
  zoning: propZoning,
  suburb: propSuburb,
  municipalValuationZar: propValuation,
  sampleSales,
  onSelectCandidate,
  onClose,
  fallbackFocusSelector,
}) => {
  const detailContext = useOptionalParcelDetail();
  const parcel = detailContext?.parcel ?? null;
  const contextError = detailContext?.error ?? null;

  const resolvedCoords = useMemo<[number, number] | null>(() => {
    if (propCoords !== undefined) {
      return isValidCapeTownCoord(propCoords) ? propCoords : null;
    }
    return extractParcelLngLat(parcel);
  }, [propCoords, parcel]);

  const resolvedAreaSqm = useMemo<number | null>(() => {
    const raw =
      propArea ??
      parcel?.areaSqm ??
      parcel?.extentM2 ??
      parcel?.properties?.['SHAPE.STArea()'] ??
      parcel?.properties?.SHAPE_Area;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  }, [propArea, parcel]);

  const resolvedZoning = useMemo<string | null>(() => {
    const raw = propZoning ?? parcel?.zoning ?? parcel?.zoningCategory;
    return raw ? String(raw).trim() : null;
  }, [propZoning, parcel]);

  const resolvedSuburb = useMemo<string | null>(() => {
    const raw = propSuburb ?? parcel?.allotmentArea ?? parcel?.suburb;
    return raw ? String(raw).trim() : null;
  }, [propSuburb, parcel]);

  const resolvedValuation = useMemo<number | null>(() => {
    const raw =
      propValuation !== undefined
        ? propValuation
        : detailContext?.officialRollValue !== undefined
          ? detailContext.officialRollValue
          : typeof parcel?.lastValuation === 'number'
            ? parcel.lastValuation
            : typeof parcel?.properties?.OFFICIAL_VALUE === 'number'
              ? parcel.properties.OFFICIAL_VALUE
              : null;
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
  }, [propValuation, detailContext?.officialRollValue, parcel]);

  const [radiusMeters, setRadiusMeters] = useState<number>(1000);
  const [committedRadiusMeters, setCommittedRadiusMeters] = useState<number>(1000);
  const [maxRecencyMonths, setMaxRecencyMonths] = useState<number | null>(24);
  const [sameZoningOnly, setSameZoningOnly] = useState<boolean>(false);

  const isDraggingSliderRef = useRef<boolean>(false);
  const latestRadiusRef = useRef<number>(1000);
  const commitSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCommitSettleTimer = useCallback(() => {
    if (commitSettleTimerRef.current !== null) {
      clearTimeout(commitSettleTimerRef.current);
      commitSettleTimerRef.current = null;
    }
  }, []);

  const commitRadiusNow = useCallback(
    (nextValue?: number) => {
      clearCommitSettleTimer();
      const target = nextValue ?? latestRadiusRef.current;
      latestRadiusRef.current = target;
      setCommittedRadiusMeters(target);
    },
    [clearCommitSettleTimer]
  );

  const handleSliderDragStart = useCallback(() => {
    isDraggingSliderRef.current = true;
    clearCommitSettleTimer();
  }, [clearCommitSettleTimer]);

  const handleSliderChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const nextRadius = Number(e.target.value);
      latestRadiusRef.current = nextRadius;
      setRadiusMeters(nextRadius);
      clearCommitSettleTimer();
      if (!isDraggingSliderRef.current) {
        commitSettleTimerRef.current = setTimeout(() => {
          commitSettleTimerRef.current = null;
          setCommittedRadiusMeters(latestRadiusRef.current);
        }, SLIDER_COMMIT_SETTLE_MS);
      }
    },
    [clearCommitSettleTimer]
  );

  const handleSliderRelease = useCallback(() => {
    isDraggingSliderRef.current = false;
    commitRadiusNow();
  }, [commitRadiusNow]);

  const handleSliderKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        commitRadiusNow();
      }
    },
    [commitRadiusNow]
  );

  useEffect(() => {
    return () => {
      clearCommitSettleTimer();
    };
  }, [clearCommitSettleTimer]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const isDismissible = Boolean(onClose);

  const { restoreFocus } = useFocusRestoration({
    isOpen: Boolean(isOpen && isDismissible),
    containerRef,
    initialFocusRef: headingRef,
    focusOnOpen: 'when-unanchored',
    fallbackFocus: fallbackFocusSelector,
  });

  const handleClose = useCallback(() => {
    if (!onClose) return;
    restoreFocus();
    onClose();
  }, [restoreFocus, onClose]);

  useEffect(() => {
    if (!onClose || !isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (typeof document !== 'undefined' && document.querySelector(OPEN_MODAL_SELECTOR)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      handleClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose, isOpen, handleClose]);

  const externalCandidates = useMemo(
    () => (Array.isArray(sampleSales) ? toExternalCandidates(sampleSales) : null),
    [sampleSales]
  );

  const subjectInput = useMemo(
    () => ({
      id: propParcelId ?? detailContext?.parcelId ?? parcel?.id ?? null,
      erfNumber: propErfNumber ?? parcel?.erfNumber ?? null,
      coordinates: resolvedCoords,
      areaSqm: resolvedAreaSqm,
      zoning: resolvedZoning,
      suburb: resolvedSuburb,
      municipalValuationZar: resolvedValuation,
    }),
    [
      propParcelId,
      propErfNumber,
      detailContext?.parcelId,
      parcel?.id,
      parcel?.erfNumber,
      resolvedCoords,
      resolvedAreaSqm,
      resolvedZoning,
      resolvedSuburb,
      resolvedValuation,
    ]
  );

  const {
    comparables,
    summary,
    hasVerifiedTransferDates,
    isLoadingOffline,
    isHydratingRemote,
    hasValidLocation,
  } = useCadastreComparables({
    subject: subjectInput,
    radiusKm: radiusMeters / 1000,
    remoteRadiusKm: committedRadiusMeters / 1000,
    zoningMatchOnly: sameZoningOnly,
    dateWindowMonths: maxRecencyMonths,
    externalCandidates,
  });

  const salesFallbackOptions = { fallback: 'R --' } as const;

  const handleSelectComparable = useCallback(
    (comp: CadastreComparable) => {
      if (onSelectCandidate) {
        onSelectCandidate({
          id: comp.id,
          price: comp.lastSalePrice ?? comp.valuationZar ?? 0,
          areaSqm: comp.areaSqm ?? 0,
          date: comp.transferDate ?? '',
          distanceMeter: comp.distanceMeter,
          zoning: comp.zoning,
          address: comp.displayLabel,
          erfNumber: comp.erfNumber,
          coordinates: [comp.lng, comp.lat],
        });
      }
      dispatchCenterOnComparable(comp);
    },
    [onSelectCandidate]
  );

  const handleWidenFilters = useCallback(() => {
    const nextRadius = latestRadiusRef.current < 2000 ? 2000 : 5000;
    latestRadiusRef.current = nextRadius;
    setRadiusMeters(nextRadius);
    commitRadiusNow(nextRadius);
    setSameZoningOnly(false);
  }, [commitRadiusNow]);

  if (contextError && propCoords === undefined && !Array.isArray(sampleSales)) {
    return (
      <div
        className={cn(
          'p-5 rounded-xl bg-elevated border border-state-error-border space-y-2 text-center',
          className
        )}
        role="alert"
        aria-label="Comparable Market Analysis unavailable"
      >
        <AlertCircle className="w-5 h-5 text-state-error mx-auto" aria-hidden="true" />
        <p className="text-xs font-semibold text-fg-primary">
          Comparable Market Analysis Unavailable
        </p>
        <p className="text-xs text-fg-secondary">{contextError}</p>
      </div>
    );
  }

  const headingElement = (
    <h3
      ref={headingRef}
      tabIndex={isDismissible ? -1 : undefined}
      className="text-sm font-semibold text-fg-primary outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
    >
      Comparable Market Analysis (CMA)
    </h3>
  );

  const panelInner = (
    <>
      {/* Header */}
      <div className="flex items-center justify-between pb-2 border-b border-border-default gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-primary-500/10 text-primary-600 dark:text-primary-400">
            <TrendingUp className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            {onClose ? (
              <NonModalDrawerTitle asChild>{headingElement}</NonModalDrawerTitle>
            ) : (
              headingElement
            )}
            <p className="text-xs text-fg-secondary">
              Cadastre-backed nearby parcel benchmark &amp; CoCT FY2025 roll variance
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {summary.comparableCount > 0 && (
            <span
              className={cn(
                'px-2.5 py-0.5 text-xs font-medium rounded-full tabular-nums',
                summary.confidenceCategory === 'High'
                  ? 'bg-state-success/10 text-state-success border border-state-success/20'
                  : summary.confidenceCategory === 'Moderate'
                    ? 'bg-state-warning/10 text-state-warning border border-state-warning/20'
                    : 'bg-muted text-fg-secondary'
              )}
            >
              {summary.confidenceCategory} ({summary.confidenceScore}%)
            </span>
          )}

          {onClose && (
            <button
              type="button"
              onClick={handleClose}
              className="p-1 rounded-lg text-fg-secondary hover:text-fg-primary transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Close comparable sales panel"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Filter Bar */}
      <div className="p-3 rounded-lg bg-muted/60 space-y-3 text-xs">
        <div className="flex items-center justify-between text-fg-secondary font-medium">
          <span className="flex items-center gap-1">
            <Filter className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" /> Filter Criteria
          </span>
          <span className="text-surface-500 tabular-nums font-mono">
            {summary.comparableCount} of {summary.totalEvaluated} parcels matching
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* Radius Selector */}
          <div className="min-w-0">
            <label htmlFor="comp-panel-radius" className="block text-fg-secondary mb-1">
              Radius:{' '}
              <span className="font-semibold font-mono tabular-nums text-fg-primary">
                {radiusMeters >= 1000 ? `${(radiusMeters / 1000).toFixed(1)} km` : `${radiusMeters} m`}
              </span>
            </label>
            <input
              id="comp-panel-radius"
              type="range"
              min="250"
              max="5000"
              step="250"
              value={radiusMeters}
              onChange={handleSliderChange}
              onPointerDown={handleSliderDragStart}
              onMouseDown={handleSliderDragStart}
              onTouchStart={handleSliderDragStart}
              onPointerUp={handleSliderRelease}
              onPointerCancel={handleSliderRelease}
              onMouseUp={handleSliderRelease}
              onTouchEnd={handleSliderRelease}
              onKeyDown={handleSliderKeyDown}
              onBlur={handleSliderRelease}
              className="w-full min-h-[44px] accent-primary-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Search radius in meters"
            />
          </div>

          {/* Recency Selector */}
          <div className="min-w-0">
            <label htmlFor="comp-panel-recency" className="block text-fg-secondary mb-1">
              Max Recency
            </label>
            <select
              id="comp-panel-recency"
              value={maxRecencyMonths ?? 'all'}
              onChange={(e) => setMaxRecencyMonths(e.target.value === 'all' ? null : Number(e.target.value))}
              disabled={!hasVerifiedTransferDates}
              title={
                hasVerifiedTransferDates
                  ? 'Filter comparables by verified transfer recency'
                  : 'Date filtering disabled: verified Deeds Office transfer dates are not yet available'
              }
              className={cn(
                'w-full px-2.5 py-1.5 rounded-lg bg-elevated border border-border-control text-fg-primary min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                hasVerifiedTransferDates ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
              )}
              aria-label="Transaction recency filter"
            >
              <option value="6">Last 6 Months</option>
              <option value="12">Last 12 Months</option>
              <option value="24">Last 24 Months</option>
              <option value="all">All Dates</option>
            </select>
          </div>

          {/* Same Zoning Toggle */}
          <div className="flex items-end pb-0.5 min-w-0">
            <button
              type="button"
              onClick={() => setSameZoningOnly(!sameZoningOnly)}
              className={cn(
                'w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                sameZoningOnly
                  ? 'bg-primary-fill text-fg-on-primary border-primary-700'
                  : 'bg-elevated border-border-control text-fg-secondary hover:bg-muted'
              )}
              aria-pressed={sameZoningOnly}
            >
              {sameZoningOnly && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
              <span className="truncate">
                Same Zoning{resolvedZoning ? ` (${resolvedZoning})` : ''}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3 rounded-lg bg-muted/70 border border-border-default">
          <div className="text-xs text-fg-secondary font-medium">
            Peer Roll Benchmark
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-primary-600 dark:text-primary-400 mt-0.5">
            {formatCurrency(summary.distanceWeightedEstimateZar, salesFallbackOptions)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-surface-500 mt-0.5">
            Median: {summary.medianPricePerSqm != null ? `${formatCurrency(summary.medianPricePerSqm, salesFallbackOptions)}/m²` : '—'}
          </div>
        </div>

        <div className="p-3 rounded-lg bg-muted/70 border border-border-default">
          <div className="text-xs text-fg-secondary font-medium">
            CoCT Statutory Roll (GV2025)
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-fg-primary mt-0.5">
            {formatCurrency(summary.municipalValuationZar, salesFallbackOptions)}
          </div>
          <div className="text-[11px] text-surface-500 mt-0.5">
            Ref: FY2025 Statutory Valuation
          </div>
        </div>

        <div className="p-3 rounded-lg bg-muted/70 border border-border-default">
          <div className="text-xs text-fg-secondary font-medium">
            Roll Variance
          </div>
          <div className="flex items-center gap-1.5 mt-0.5">
            {summary.municipalValuationVariancePct !== null ? (
              <span
                className={cn(
                  'text-base font-bold font-mono tabular-nums',
                  summary.municipalValuationVariancePct >= 0
                    ? 'text-state-success'
                    : 'text-state-warning'
                )}
              >
                {summary.municipalValuationVariancePct >= 0 ? '+' : ''}
                {summary.municipalValuationVariancePct}%
              </span>
            ) : (
              <span className="text-base font-bold font-mono text-fg-secondary">N/A</span>
            )}
          </div>
          <div className="text-[11px] text-surface-500 mt-0.5">
            Peer Roll vs Subject Roll
          </div>
        </div>
      </div>

      {/* Comparable Parcels List */}
      <div>
        <h4 className="text-xs font-semibold text-fg-secondary mb-2 flex items-center justify-between">
          <span>Ranked Comparable Parcels ({summary.comparableCount})</span>
          <span className="text-[11px] font-normal text-surface-500">
            {isHydratingRemote ? 'Hydrating CoCT neighbors...' : 'Sorted by similarity score'}
          </span>
        </h4>

        {!hasValidLocation ? (
          <div className="p-4 text-center rounded-lg bg-muted/60 text-surface-500 text-xs flex flex-col items-center gap-1.5">
            <AlertCircle className="w-4 h-4 text-state-warning" aria-hidden="true" />
            <span>Valid Cape Town parcel coordinates are required to run comparable analysis.</span>
          </div>
        ) : comparables.length === 0 ? (
          <div className="p-4 text-center rounded-lg bg-muted/60 text-surface-500 text-xs flex flex-col items-center gap-2">
            <AlertCircle className="w-4 h-4 text-state-warning" aria-hidden="true" />
            <span>
              {isLoadingOffline || isHydratingRemote
                ? 'Searching nearby cadastre records...'
                : 'No comparable parcels matched the current filter options.'}
            </span>
            {!isLoadingOffline && (
              <button
                type="button"
                onClick={handleWidenFilters}
                className="inline-flex items-center justify-center min-h-[44px] px-3 py-1.5 rounded-lg border border-primary-500/30 bg-primary-500/10 text-primary-700 dark:text-primary-300 hover:bg-primary-500/20 text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Widen filters ({radiusMeters < 2000 ? '2.0 km' : '5.0 km'}, Any Zoning)
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1" role="list" aria-label="Comparable parcels">
            {comparables.map((comp) => (
              <button
                key={comp.id}
                type="button"
                role="listitem"
                onClick={() => handleSelectComparable(comp)}
                className="w-full p-3 rounded-lg bg-muted/70 border border-border-control flex flex-col gap-2 text-left text-xs hover:border-primary-500/50 hover:bg-muted/40 transition-colors cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <div className="flex items-start justify-between gap-2 w-full">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="font-semibold text-fg-primary flex items-center gap-1.5 flex-wrap">
                      <span className="truncate">{comp.displayLabel}</span>
                      <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-muted text-fg-secondary">
                        {comp.zoningCode || comp.zoning}
                      </span>
                      <span className="text-[10px] font-mono text-primary-700 dark:text-primary-300 font-semibold">
                        {comp.score}% match
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-fg-secondary flex-wrap font-mono tabular-nums">
                      <span>ERF {comp.erfNumber}</span>
                      <span className="flex items-center gap-0.5">
                        <MapPin className="w-3 h-3 text-primary-500" aria-hidden="true" />
                        {comp.distanceMeter >= 1000
                          ? `${(comp.distanceMeter / 1000).toFixed(2)} km`
                          : `${comp.distanceMeter} m`}
                      </span>
                      <span className="flex items-center gap-0.5">
                        <Building2 className="w-3 h-3" aria-hidden="true" />
                        {comp.areaSqm != null ? `${comp.areaSqm.toLocaleString()} m²` : 'Area N/A'}
                      </span>
                    </div>
                  </div>

                  <div className="text-right shrink-0 space-y-0.5">
                    <div className="flex items-center justify-end gap-1">
                      <span className="font-bold font-mono tabular-nums text-fg-primary whitespace-nowrap">
                        {formatCurrency(comp.valuationZar, salesFallbackOptions)}
                      </span>
                      <ConfidenceBadge
                        tier={comp.valuationProvenance.tier}
                        source={comp.valuationProvenance.source}
                        size="sm"
                      />
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-surface-500">
                      {comp.pricePerSqm != null ? `R ${comp.pricePerSqm.toLocaleString()}/m²` : 'Rate/m² unavailable'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-border-default/70 text-[10px] text-fg-secondary w-full">
                  <span className="inline-flex items-center gap-1">
                    <span>Deeds Sale Price:</span>
                    <ConfidenceBadge
                      tier={comp.deedsProvenance.tier}
                      source={comp.deedsProvenance.source}
                      size="sm"
                    />
                  </span>
                  <span className="font-mono text-surface-500">
                    {comp.source === 'coct_featureserver' ? 'CoCT FeatureServer' : 'CoCT Cadastre'}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );

  if (onClose) {
    return (
      <NonModalDrawer
        ref={containerRef}
        open={isOpen}
        onOpenChange={(open) => {
          if (!open) handleClose();
        }}
        portal={false}
        showOverlay={false}
        fallbackFocusSelector={fallbackFocusSelector}
        className={cn(
          'p-4 rounded-xl bg-elevated border border-border-default space-y-4',
          className
        )}
      >
        {panelInner}
      </NonModalDrawer>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        'p-4 rounded-xl bg-elevated border border-border-default space-y-4',
        className
      )}
      role="region"
      aria-label="Comparable Market Analysis Studio"
    >
      {panelInner}
    </div>
  );
};
