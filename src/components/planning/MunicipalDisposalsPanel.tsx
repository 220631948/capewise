/**
 * ============================================================
 * FILE: src/components/planning/MunicipalDisposalsPanel.tsx
 * PURPOSE:
 *   Embedded Municipal Land Disposal Screening workbench mounted inside
 *   /app/planning. Lists, searches, and filters live City of Cape Town
 *   `cct-property-disposals` records by suburb, disposal method, and
 *   reserve price, resolves a single selected erf on demand via
 *   cctOpenDataClient, and displays live DevelopmentRightsService,
 *   UdzTaxService, FY2026/27 post-SAPOA computeCoctRates(), and HousingSuitabilityService
 *   results with 1-click promotion into AddDealDialog (/app/deals).
 *
 * RESPONSIBILITIES:
 *   - Load `cct-property-disposals` via queryOpenDatasetTable (f=json)
 *   - Handle all 10 core UI states (Loading, Success, Empty, Error,
 *     Unauthorized, Forbidden, Offline, Slow network, Retry, Partial failure)
 *   - Filter by debounced search (>=300ms), SUBURB, DISPOSAL_METHOD, and RESERVE_PRICE_ZAR
 *   - Resolve selected erf on demand, mark unmatched erven as UNMATCHED_CADASTRE
 *     with Unavailable metrics, and guard against out-of-order async responses
 *   - Render permissible GFA (blocking public-zone fallback bulk), parking relief,
 *     Section 13quat UDZ eligibility, FY2026/27 post-SAPOA rates strictly on verified
 *     GV roll valuations, reserve price per bulk m², MFMA s14 / MATR gates, and MCDA breakdown
 *   - Open pre-filled AddDealDialog wired to useDeals for /app/deals persistence
 *   - Display City of Cape Town Open Data Policy attribution and FY2026/27 post-SAPOA / MATR disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Embedded studio panel inside src/pages/app/PlanningPage.tsx (no new routes).
 *
 * KEY ELEMENTS:
 *   - MunicipalDisposalsPanel (exported React.FC)
 *   - MunicipalDisposalsPanelProps
 *
 * DEPENDENCIES:
 *   - @/services/openDataCatalogService (getOpenDatasetById, queryOpenDatasetTable, OpenDataQueryError)
 *   - @/services/planning/municipalDisposalService
 *   - @/components/deals/AddDealDialog
 *   - @/components/ui/Button, @/components/ui/Skeleton
 *   - @/lib/mapNavigationState (buildParcelFocusHandoff)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input:
 *     Optional selectedGeography, housingWeights, and onOpenOnMap callback
 *   Output:
 *     Live disposal table, single-parcel underwriting card, and pre-filled DealRecord creation
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Updated rates KPI tile, banner, and footer disclaimers to FY2026/27
 *     post-SAPOA tariffs strictly on verified GV roll values; added Rezoning Required
 *     (Public Zone) bulk display and MFMA Section 14(2) / MATR 2008 statutory gate summary.
 *   - Created 2026-12-29 for embedded municipal disposal screening in /app/planning and /app/deals.
 *
 * AI AGENT NOTES:
 *   - Use only semantic Tailwind CSS v4 tokens from src/index.css.
 *   - Never emit raw hex, white/black/slate/zinc surfaces, or internal engineering jargon.
 *   - Always render Unavailable when erf match, zoning code, or reserve price is missing.
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router';
import {
  Building2,
  Search,
  RefreshCw,
  AlertTriangle,
  WifiOff,
  Lock,
  ShieldAlert,
  Clock,
  CheckCircle2,
  MapPin,
  Plus,
  TrainFront,
  Car,
  Percent,
  Landmark,
  Info,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { AddDealDialog } from '@/components/deals/AddDealDialog';
import {
  getOpenDatasetById,
  queryOpenDatasetTable,
  OpenDataQueryError,
} from '@/services/openDataCatalogService';
import {
  parseDisposalRow,
  filterDisposalRecords,
  screenMunicipalDisposalParcel,
  buildDealInitialDataFromDisposal,
  type MunicipalDisposalRecord,
  type MunicipalDisposalScreeningResult,
  type ReservePriceBand,
} from '@/services/planning/municipalDisposalService';
import type { HousingSuitabilityWeights } from '@/types/planning';
import { buildParcelFocusHandoff } from '@/lib/mapNavigationState';
import { cn } from '@/lib/utils';

export interface MunicipalDisposalsPanelProps {
  /** Current suburb selected in PlanningPage header (optional quick-filter aid). */
  selectedGeography?: string;
  /** Current MCDA weights from PlanningPage so suitability reflects user preferences. */
  housingWeights?: HousingSuitabilityWeights;
}

type LoadErrorKind = 'error' | 'unauthorized' | 'forbidden' | 'offline';

const PAGE_SIZE = 25;
const SLOW_NETWORK_THRESHOLD_MS = 4000;

const PRICE_BAND_OPTIONS: Array<{ value: ReservePriceBand; label: string }> = [
  { value: 'all', label: 'All reserve prices' },
  { value: 'under_1m', label: 'Under R 1,000,000' },
  { value: '1m_to_5m', label: 'R 1,000,000 – R 5,000,000' },
  { value: '5m_to_20m', label: 'R 5,000,000 – R 20,000,000' },
  { value: 'over_20m', label: 'Over R 20,000,000' },
  { value: 'unavailable', label: 'Reserve price unavailable' },
];

function formatZar(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    return 'Unavailable';
  }
  return `R ${Math.round(amount).toLocaleString('en-ZA')}`;
}

function formatCriterionLabel(key: string): string {
  return key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

export const MunicipalDisposalsPanel: React.FC<MunicipalDisposalsPanelProps> = ({
  selectedGeography,
  housingWeights,
}) => {
  const navigate = useNavigate();

  // Remote list state (10 core UI states)
  const [records, setRecords] = useState<MunicipalDisposalRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSlowNetwork, setIsSlowNetwork] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [loadError, setLoadError] = useState<{ kind: LoadErrorKind; message: string } | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);

  // Filter controls (debounced search >= 300ms)
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [suburbFilter, setSuburbFilter] = useState<string>('all');
  const [methodFilter, setMethodFilter] = useState<string>('all');
  const [priceBand, setPriceBand] = useState<ReservePriceBand>('all');
  const [page, setPage] = useState<number>(1);

  // Selected row + on-demand single-parcel screening state
  const [selectedRecord, setSelectedRecord] = useState<MunicipalDisposalRecord | null>(null);
  const [screeningResult, setScreeningResult] = useState<MunicipalDisposalScreeningResult | null>(null);
  const [isScreening, setIsScreening] = useState<boolean>(false);
  const [isScreeningSlow, setIsScreeningSlow] = useState<boolean>(false);
  const [screeningError, setScreeningError] = useState<string | null>(null);

  // Add to Pipeline modal state
  const [isAddDealOpen, setIsAddDealOpen] = useState<boolean>(false);

  const listAbortRef = useRef<AbortController | null>(null);
  const screenAbortRef = useRef<AbortController | null>(null);
  const screenSeqRef = useRef<number>(0);

  // Track browser online/offline transitions
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Debounce search query (>= 300ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(1);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Load live `cct-property-disposals` table rows
  const loadDisposals = useCallback(async () => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOffline(true);
      setIsLoading(false);
      setIsSlowNetwork(false);
      setLoadError({
        kind: 'offline',
        message: 'You appear to be offline. Reconnect to load live City of Cape Town disposal records.',
      });
      return;
    }

    const dataset = getOpenDatasetById('cct-property-disposals');
    if (!dataset) {
      setIsLoading(false);
      setLoadError({
        kind: 'error',
        message: 'Municipal property disposals dataset configuration is unavailable.',
      });
      return;
    }

    setIsLoading(true);
    setIsSlowNetwork(false);
    setLoadError(null);

    const slowTimer = window.setTimeout(() => {
      setIsSlowNetwork(true);
    }, SLOW_NETWORK_THRESHOLD_MS);

    try {
      const payload = await queryOpenDatasetTable(dataset, {
        limit: 500,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      const parsed = payload.rows.map((row, idx) => parseDisposalRow(row, idx));
      setRecords(parsed);
      setFetchedAt(payload.fetchedAt);
      setPage(1);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (controller.signal.aborted) return;

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOffline(true);
        setLoadError({
          kind: 'offline',
          message: 'Connection lost while loading municipal disposals. Check your network and retry.',
        });
      } else if (err instanceof OpenDataQueryError && err.status === 401) {
        setLoadError({
          kind: 'unauthorized',
          message: 'Your session is not signed in or has expired. Sign in again to access municipal disposal data.',
        });
      } else if (err instanceof OpenDataQueryError && err.status === 403) {
        setLoadError({
          kind: 'forbidden',
          message: 'Your workspace account does not have permission to query this municipal dataset.',
        });
      } else {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to load City of Cape Town municipal disposal records.';
        setLoadError({ kind: 'error', message });
      }
    } finally {
      window.clearTimeout(slowTimer);
      if (!controller.signal.aborted) {
        setIsLoading(false);
        setIsSlowNetwork(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadDisposals();
    return () => {
      listAbortRef.current?.abort();
      screenAbortRef.current?.abort();
    };
  }, [loadDisposals]);

  // Dynamic dropdown options derived from live rows
  const suburbOptions = useMemo(() => {
    const unique = new Set<string>();
    for (const r of records) {
      if (r.suburb) unique.add(r.suburb);
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [records]);

  const methodOptions = useMemo(() => {
    const unique = new Set<string>();
    for (const r of records) {
      if (r.disposalMethod) unique.add(r.disposalMethod);
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [records]);

  const filteredRecords = useMemo(
    () =>
      filterDisposalRecords(records, {
        searchQuery: debouncedSearch,
        suburb: suburbFilter,
        disposalMethod: methodFilter,
        priceBand,
      }),
    [records, debouncedSearch, suburbFilter, methodFilter, priceBand]
  );

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedRecords = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredRecords.slice(start, start + PAGE_SIZE);
  }, [filteredRecords, safePage]);

  // On-demand single-parcel resolution & underwriting
  const runParcelScreening = useCallback(
    async (record: MunicipalDisposalRecord) => {
      screenAbortRef.current?.abort();
      const controller = new AbortController();
      screenAbortRef.current = controller;
      const reqId = ++screenSeqRef.current;

      setSelectedRecord(record);
      setScreeningResult(null);
      setScreeningError(null);
      setIsScreening(true);
      setIsScreeningSlow(false);

      const slowTimer = window.setTimeout(() => {
        if (screenSeqRef.current === reqId) {
          setIsScreeningSlow(true);
        }
      }, SLOW_NETWORK_THRESHOLD_MS);

      try {
        const result = await screenMunicipalDisposalParcel(record, {
          weights: housingWeights,
          signal: controller.signal,
        });
        if (controller.signal.aborted || screenSeqRef.current !== reqId) return;
        setScreeningResult(result);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (controller.signal.aborted || screenSeqRef.current !== reqId) return;
        setScreeningError(
          err instanceof Error
            ? err.message
            : 'Unable to complete single-parcel feasibility screening.'
        );
      } finally {
        window.clearTimeout(slowTimer);
        if (screenSeqRef.current === reqId) {
          setIsScreening(false);
          setIsScreeningSlow(false);
        }
      }
    },
    [housingWeights]
  );

  const hasActiveFilters =
    Boolean(searchInput.trim()) ||
    suburbFilter !== 'all' ||
    methodFilter !== 'all' ||
    priceBand !== 'all';

  const handleResetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setSuburbFilter('all');
    setMethodFilter('all');
    setPriceBand('all');
    setPage(1);
  };

  const dealInitialData = useMemo(() => {
    if (!selectedRecord) return undefined;
    return buildDealInitialDataFromDisposal(selectedRecord, screeningResult);
  }, [selectedRecord, screeningResult]);

  const matchingHeaderSuburb = useMemo(() => {
    if (!selectedGeography) return null;
    const match = suburbOptions.find(
      (s) => s.toLowerCase() === selectedGeography.trim().toLowerCase()
    );
    return match ?? null;
  }, [selectedGeography, suburbOptions]);

  return (
    <div className="space-y-6">
      {/* Header & Refresh */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <Landmark className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            Municipal Land Disposals Screening (MATR)
          </h2>
          <p className="text-xs text-fg-secondary mt-0.5">
            Inspect City of Cape Town auction and leasehold land releases, run on-demand single-parcel
            bulk rights and UDZ feasibility checks, and promote targets directly into Deals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {matchingHeaderSuburb && suburbFilter !== matchingHeaderSuburb && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setSuburbFilter(matchingHeaderSuburb);
                setPage(1);
              }}
              className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Filter to {matchingHeaderSuburb}
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void loadDisposals()}
            disabled={isLoading}
            className="min-h-[44px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', isLoading && 'animate-spin')} aria-hidden="true" />
            <span>{isLoading ? 'Refreshing…' : 'Refresh Disposals'}</span>
          </Button>
        </div>
      </div>

      {/* Provenance & Mandatory Attribution / Disclaimers Banner */}
      <div className="px-4 py-3 rounded-xl border border-border-default bg-elevated text-xs space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold uppercase font-mono px-2 py-0.5 rounded border bg-state-success/10 text-state-success border-state-success/20">
              Live Municipal Feed
            </span>
            <span className="font-semibold text-fg-primary">
              City of Cape Town — Property Management Directorate (2025–2026 Disposals)
            </span>
          </div>
          <span className="font-mono text-[10px] text-fg-secondary">
            License: City of Cape Town Open Data Policy (approved 3 Dec 2020)
            {fetchedAt ? ` • Synced ${new Date(fetchedAt).toLocaleTimeString('en-ZA')}` : ''}
          </span>
        </div>
        <p className="text-[11px] text-fg-secondary leading-relaxed">
          <strong>MFMA Section 14(2), MATR 2008 &amp; FY2026/27 Rates Notice:</strong> Municipal land
          disposals remain subject to MFMA Act 56 of 2003 Section 14(2) Council determinations and
          Municipal Asset Transfer Regulations (MATR 2008, GN R.878) public-participation gates.
          Municipal rates estimates apply City of Cape Town FY2026/27 post-SAPOA uniform tariffs
          strictly to verified General Valuation Roll values (never auction reserve prices) and do
          not constitute an official valuation certificate or bid confirmation.
        </p>
      </div>

      {/* Offline Banner */}
      {isOffline && (
        <div
          role="alert"
          className="p-3.5 rounded-xl border border-state-warning/30 bg-state-warning/10 text-xs text-fg-primary flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-state-warning shrink-0" aria-hidden="true" />
            <span>You are currently offline. Live disposal records and parcel lookups require connectivity.</span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void loadDisposals()}
            className="min-h-[44px] text-xs font-semibold cursor-pointer"
          >
            Retry
          </Button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="p-4 rounded-xl border border-border-default bg-elevated grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div>
          <label htmlFor="disposal-search-input" className="block text-[11px] font-semibold text-fg-secondary mb-1">
            Search Erf, Suburb, or Method
          </label>
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-fg-secondary absolute left-3 pointer-events-none" aria-hidden="true" />
            <input
              id="disposal-search-input"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="e.g. Erf 1029, Woodstock, Auction…"
              className="w-full pl-8 pr-8 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-xs text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear disposal search"
                className="absolute right-1.5 p-2 rounded text-fg-secondary hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="disposal-suburb-filter" className="block text-[11px] font-semibold text-fg-secondary mb-1">
            Suburb
          </label>
          <select
            id="disposal-suburb-filter"
            value={suburbFilter}
            onChange={(e) => {
              setSuburbFilter(e.target.value);
              setPage(1);
            }}
            className="w-full px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-xs font-medium text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <option value="all">All Suburbs ({suburbOptions.length})</option>
            {suburbOptions.map((sub) => (
              <option key={sub} value={sub}>
                {sub}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="disposal-method-filter" className="block text-[11px] font-semibold text-fg-secondary mb-1">
            Disposal Method
          </label>
          <select
            id="disposal-method-filter"
            value={methodFilter}
            onChange={(e) => {
              setMethodFilter(e.target.value);
              setPage(1);
            }}
            className="w-full px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-xs font-medium text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <option value="all">All Methods ({methodOptions.length})</option>
            {methodOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="disposal-price-filter" className="block text-[11px] font-semibold text-fg-secondary mb-1">
            Reserve Price (ZAR)
          </label>
          <select
            id="disposal-price-filter"
            value={priceBand}
            onChange={(e) => {
              setPriceBand(e.target.value as ReservePriceBand);
              setPage(1);
            }}
            className="w-full px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-xs font-medium text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {PRICE_BAND_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Slow network indicator */}
      {isLoading && isSlowNetwork && (
        <div
          role="status"
          aria-live="polite"
          className="p-3 rounded-xl border border-state-info/30 bg-state-info/10 text-xs text-fg-primary flex items-center gap-2"
        >
          <Clock className="w-4 h-4 text-state-info shrink-0" aria-hidden="true" />
          <span>The municipal data service is responding slowly. Still waiting for disposal records…</span>
        </div>
      )}

      {/* Main Two-Column Split: Disposals Table + Selected-Row Feasibility Detail Card */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Disposals List */}
        <div className="xl:col-span-7 rounded-xl border border-border-default bg-elevated overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-border-default flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
              Municipal Disposals ({filteredRecords.length} of {records.length})
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold text-primary-600 dark:text-primary-400 hover:bg-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Reset filters
              </button>
            )}
          </div>

          {/* Loading state */}
          {isLoading ? (
            <div role="status" aria-live="polite" className="p-4 space-y-3">
              <span className="sr-only">Loading City of Cape Town municipal property disposals…</span>
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={`disposal-skel-${idx}`} className="flex items-center justify-between gap-3 py-2 border-b border-border-default last:border-b-0">
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-4 w-24" />
                </div>
              ))}
            </div>
          ) : loadError ? (
            /* Error / Unauthorized / Forbidden / Offline states */
            <div role="alert" className="p-6 text-center space-y-3">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-state-error-bg text-state-error">
                {loadError.kind === 'unauthorized' ? (
                  <Lock className="w-5 h-5" aria-hidden="true" />
                ) : loadError.kind === 'forbidden' ? (
                  <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                ) : loadError.kind === 'offline' ? (
                  <WifiOff className="w-5 h-5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-5 h-5" aria-hidden="true" />
                )}
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-fg-primary">
                  {loadError.kind === 'unauthorized'
                    ? 'Sign-In Required'
                    : loadError.kind === 'forbidden'
                      ? 'Access Restricted'
                      : loadError.kind === 'offline'
                        ? 'Offline'
                        : 'Could Not Load Municipal Disposals'}
                </p>
                <p className="text-xs text-fg-secondary max-w-md mx-auto">{loadError.message}</p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void loadDisposals()}
                className="min-h-[44px] text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                Retry Loading Disposals
              </Button>
            </div>
          ) : filteredRecords.length === 0 ? (
            /* Empty state */
            <div role="status" className="p-6 text-center space-y-3">
              <p className="text-sm font-semibold text-fg-primary">
                {records.length === 0
                  ? 'No municipal disposal records returned.'
                  : 'No disposal parcels match your current filters.'}
              </p>
              <p className="text-xs text-fg-secondary">
                {records.length === 0
                  ? 'The City of Cape Town disposals register returned zero rows. Try refreshing later.'
                  : 'Try clearing the suburb, disposal method, or reserve price filter.'}
              </p>
              {hasActiveFilters ? (
                <Button size="sm" variant="secondary" onClick={handleResetFilters} className="min-h-[44px] text-xs font-semibold cursor-pointer">
                  Clear All Filters
                </Button>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => void loadDisposals()} className="min-h-[44px] text-xs font-semibold cursor-pointer">
                  Retry
                </Button>
              )}
            </div>
          ) : (
            /* Success state: Accessible table + pagination */
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[600px]">
                  <caption className="sr-only">
                    City of Cape Town municipal land disposals with Erf number, suburb, disposal method, reserve price, and feasibility screening action
                  </caption>
                  <thead className="bg-muted/60 border-b border-border-default text-[10px] uppercase font-bold text-fg-secondary">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">Erf No.</th>
                      <th scope="col" className="px-4 py-2.5">Suburb</th>
                      <th scope="col" className="px-4 py-2.5">Disposal Method</th>
                      <th scope="col" className="px-4 py-2.5 text-right">Reserve Price</th>
                      <th scope="col" className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-default">
                    {paginatedRecords.map((rec) => {
                      const isSelected = selectedRecord?.id === rec.id;
                      return (
                        <tr
                          key={rec.id}
                          className={cn(
                            'transition-colors',
                            isSelected ? 'bg-primary-500/10' : 'hover:bg-muted/60'
                          )}
                        >
                          <td className="px-4 py-2.5 font-mono font-semibold text-fg-primary">
                            {rec.erfNumber ? `Erf ${rec.erfNumber}` : 'Unavailable'}
                          </td>
                          <td className="px-4 py-2.5 text-fg-primary">{rec.suburb}</td>
                          <td className="px-4 py-2.5">
                            <span className="inline-flex px-2 py-0.5 rounded bg-muted text-fg-secondary text-[11px] font-medium">
                              {rec.disposalMethod}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-fg-primary">
                            {formatZar(rec.reservePriceZar)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <Button
                              size="sm"
                              variant={isSelected ? 'primary' : 'outline'}
                              onClick={() => void runParcelScreening(rec)}
                              className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                            >
                              {isSelected ? 'Selected' : 'Screen Parcel'}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="px-4 py-3 border-t border-border-default flex items-center justify-between gap-2 text-xs text-fg-secondary">
                  <span className="font-mono">
                    Page {safePage} of {totalPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="min-h-[44px] text-xs cursor-pointer"
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="min-h-[44px] text-xs cursor-pointer"
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Right: On-Demand Single-Parcel Feasibility Detail Card */}
        <section
          aria-label="Selected municipal disposal feasibility card"
          className="xl:col-span-5 rounded-xl border border-border-default bg-elevated p-5 space-y-4 shadow-xs"
        >
          {!selectedRecord ? (
            <div className="py-10 text-center space-y-2">
              <Building2 className="w-8 h-8 text-fg-secondary mx-auto" aria-hidden="true" />
              <h3 className="text-sm font-bold text-fg-primary">Select a Disposal Parcel to Screen</h3>
              <p className="text-xs text-fg-secondary max-w-sm mx-auto">
                Click <strong>Screen Parcel</strong> on any row to resolve that erf in the City of
                Cape Town cadastre, check nearby MyCiTi transit and parking zones, compute bulk
                rights and Section 13quat UDZ eligibility, and promote to Deals.
              </p>
            </div>
          ) : (
            <>
              {/* Selected Parcel Header */}
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-border-default">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-fg-primary">
                      {selectedRecord.erfNumber
                        ? `Erf ${selectedRecord.erfNumber} — ${selectedRecord.suburb}`
                        : selectedRecord.suburb}
                    </h3>
                    {screeningResult && (
                      <span
                        className={cn(
                          'text-[10px] font-bold uppercase font-mono px-2 py-0.5 rounded border',
                          screeningResult.matchStatus === 'MATCHED'
                            ? 'bg-state-success/10 text-state-success border-state-success/30'
                            : 'bg-state-warning/10 text-state-warning border-state-warning/30'
                        )}
                      >
                        {screeningResult.matchStatus === 'MATCHED'
                          ? 'Cadastre Matched'
                          : 'UNMATCHED_CADASTRE'}
                      </span>
                    )}
                    {screeningResult?.parcel?.isDemoFixture && (
                      <span className="text-[10px] font-bold uppercase font-mono px-2 py-0.5 rounded border bg-state-warning/10 text-state-warning border-state-warning/30">
                        DEMO FIXTURE
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-fg-secondary mt-0.5">
                    Method: {selectedRecord.disposalMethod}
                    {selectedRecord.auctionDate ? ` • Date: ${selectedRecord.auctionDate}` : ''}
                  </p>
                </div>

                <Button
                  size="sm"
                  onClick={() => setIsAddDealOpen(true)}
                  disabled={isScreening}
                  className="min-h-[44px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add to Pipeline</span>
                </Button>
              </div>

              {/* Screening Loading State */}
              {isScreening && (
                <div role="status" aria-live="polite" className="space-y-3 py-2">
                  <p className="text-xs text-fg-secondary">
                    Resolving erf cadastre, nearby MyCiTi stations, parking zones, and Section 13quat UDZ status…
                  </p>
                  {isScreeningSlow && (
                    <p className="text-xs text-state-info flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      Spatial lookup is taking longer than usual. Still waiting…
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <Skeleton className="h-16 w-full rounded-lg" />
                    <Skeleton className="h-16 w-full rounded-lg" />
                    <Skeleton className="h-16 w-full rounded-lg" />
                    <Skeleton className="h-16 w-full rounded-lg" />
                  </div>
                </div>
              )}

              {/* Screening Error State */}
              {!isScreening && screeningError && (
                <div role="alert" className="p-3.5 rounded-xl border border-state-error/30 bg-state-error-bg text-xs space-y-2">
                  <p className="font-bold text-state-error">Screening failed: {screeningError}</p>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void runParcelScreening(selectedRecord)}
                    className="min-h-[44px] text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                    Retry Screening
                  </Button>
                </div>
              )}

              {/* Screening Result */}
              {!isScreening && screeningResult && (
                <div className="space-y-4">
                  {/* Unmatched Cadastre Banner */}
                  {screeningResult.matchStatus === 'UNMATCHED_CADASTRE' && (
                    <div
                      role="status"
                      className="p-3 rounded-xl border border-state-warning/30 bg-state-warning/10 text-xs text-fg-primary space-y-1"
                    >
                      <p className="font-bold flex items-center gap-1.5 text-state-warning">
                        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                        UNMATCHED_CADASTRE — Spatial Metrics Unavailable
                      </p>
                      <p className="text-fg-secondary">{screeningResult.unmatchedReason}</p>
                    </div>
                  )}

                  {/* Partial Failure Banner */}
                  {screeningResult.partialFailures.length > 0 && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl border border-state-warning/30 bg-state-warning/10 text-xs space-y-1"
                    >
                      <p className="font-bold text-state-warning flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                        Partial Spatial Data Unavailable
                      </p>
                      <ul className="list-disc pl-5 text-fg-secondary space-y-0.5">
                        {screeningResult.partialFailures.map((msg, idx) => (
                          <li key={idx}>{msg}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Key Underwriting KPIs */}
                  {(() => {
                    const isPublicZoneBlocked = Boolean(
                      screeningResult.developmentRights &&
                        (screeningResult.developmentRights.requiresRezoning ||
                          screeningResult.developmentRights.rightsSource === 'fallback_unverified')
                    );
                    return (
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div className="p-3 rounded-lg border border-border-default bg-muted/40">
                          <span className="text-[10px] uppercase font-bold text-fg-secondary block">
                            Reserve Price
                          </span>
                          <span className="text-sm font-bold font-mono tabular-nums text-fg-primary">
                            {formatZar(selectedRecord.reservePriceZar)}
                          </span>
                        </div>

                        <div className="p-3 rounded-lg border border-border-default bg-muted/40">
                          <span className="text-[10px] uppercase font-bold text-fg-secondary block">
                            Reserve / Bulk m²
                          </span>
                          <span className="text-sm font-bold font-mono tabular-nums text-primary-600 dark:text-primary-400">
                            {screeningResult.reservePricePerBulkSqmZar
                              ? `${formatZar(screeningResult.reservePricePerBulkSqmZar)} / m²`
                              : 'Unavailable'}
                          </span>
                          {isPublicZoneBlocked && (
                            <span className="text-[10px] text-state-warning block">
                              Omitted — rezoning required
                            </span>
                          )}
                        </div>

                        <div className="p-3 rounded-lg border border-border-default bg-muted/40">
                          <span className="text-[10px] uppercase font-bold text-fg-secondary block">
                            Permissible GFA ({screeningResult.zoningCode || 'Zoning Unavailable'})
                          </span>
                          <span
                            className={cn(
                              'text-sm font-bold font-mono tabular-nums',
                              isPublicZoneBlocked ? 'text-state-warning' : 'text-fg-primary'
                            )}
                          >
                            {isPublicZoneBlocked
                              ? 'Rezoning Required (Public Zone)'
                              : screeningResult.developmentRights
                                ? `${screeningResult.developmentRights.maxGfaSqm.toLocaleString('en-ZA')} m²`
                                : 'Unavailable'}
                          </span>
                          {screeningResult.extentM2 && (
                            <span className="text-[10px] text-fg-secondary block font-mono">
                              Erf extent: {screeningResult.extentM2.toLocaleString('en-ZA')} m²
                            </span>
                          )}
                        </div>

                        <div className="p-3 rounded-lg border border-border-default bg-muted/40">
                          <span className="text-[10px] uppercase font-bold text-fg-secondary block">
                            Est. Monthly Rates (FY2026/27)
                          </span>
                          <span className="text-sm font-bold font-mono tabular-nums text-fg-primary">
                            {screeningResult.municipalRates
                              ? `${formatZar(screeningResult.municipalRates.monthlyRatesZar)} / mo`
                              : 'Unavailable (GV roll required)'}
                          </span>
                          <span className="text-[10px] text-fg-secondary block">
                            {screeningResult.municipalRates
                              ? `GV Roll ${formatZar(screeningResult.municipalRates.marketValueZar)} • ${screeningResult.municipalRates.category} (post-SAPOA)`
                              : 'Requires GV roll valuation & zoning'}
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Statutory Transfer Gates (MFMA s14(2) & MATR 2008) */}
                  <div className="p-3 rounded-lg border border-border-default bg-elevated text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-fg-primary flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-state-warning shrink-0" aria-hidden="true" />
                        Statutory Transfer Gates (MFMA Section 14(2) &amp; MATR 2008)
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-fg-secondary">
                      <div>
                        <span className="font-medium text-fg-primary">MFMA s14(2) Council:</span>{' '}
                        <span
                          className={cn(
                            'font-mono uppercase text-[10px] font-bold',
                            screeningResult.statutoryGates.mfmaSection14CouncilDetermination === 'confirmed'
                              ? 'text-state-success'
                              : 'text-state-warning'
                          )}
                        >
                          {screeningResult.statutoryGates.mfmaSection14CouncilDetermination}
                        </span>
                        {screeningResult.statutoryGates.councilResolutionRef
                          ? ` (${screeningResult.statutoryGates.councilResolutionRef})`
                          : ''}
                      </div>
                      <div>
                        <span className="font-medium text-fg-primary">MATR Public Part.:</span>{' '}
                        <span
                          className={cn(
                            'font-mono uppercase text-[10px] font-bold',
                            screeningResult.statutoryGates.matrPublicParticipation === 'confirmed'
                              ? 'text-state-success'
                              : 'text-state-warning'
                          )}
                        >
                          {screeningResult.statutoryGates.matrPublicParticipation}
                        </span>
                      </div>
                      {screeningResult.statutoryGates.publicPlaceClosureStatus !== 'not_applicable' && (
                        <div className="sm:col-span-2">
                          <span className="font-medium text-fg-primary">Public-Place Closure &amp; Rezoning:</span>{' '}
                          <span
                            className={cn(
                              'font-mono uppercase text-[10px] font-bold',
                              screeningResult.statutoryGates.publicPlaceClosureStatus === 'confirmed'
                                ? 'text-state-success'
                                : 'text-state-warning'
                            )}
                          >
                            {screeningResult.statutoryGates.publicPlaceClosureStatus}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Transit, Parking Relief & UDZ Section 13quat */}
                  <div className="space-y-2 text-xs">
                    <div className="p-3 rounded-lg border border-border-default bg-elevated flex items-start gap-2.5">
                      <TrainFront className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <span className="font-semibold text-fg-primary block">MyCiTi Transit Proximity</span>
                        <span className="text-fg-secondary">
                          {screeningResult.transit.status === 'available' &&
                          screeningResult.transit.nearestDistanceMeters !== null
                            ? `${screeningResult.transit.nearestStationName ?? 'MyCiTi Stop'} — ${screeningResult.transit.nearestDistanceMeters.toLocaleString('en-ZA')}m away (${screeningResult.transit.stopsWithin800m} stop(s) within 800m)`
                            : 'Unavailable'}
                        </span>
                      </div>
                    </div>

                    <div className="p-3 rounded-lg border border-border-default bg-elevated flex items-start gap-2.5">
                      <Car className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <span className="font-semibold text-fg-primary block">Parking Zone &amp; Relief</span>
                        <span className="text-fg-secondary">
                          {screeningResult.developmentRights
                            ? `${screeningResult.developmentRights.parkingStandard.zone} (${screeningResult.developmentRights.parkingStandard.totalBaysRequired} bay(s) baseline)${
                                screeningResult.parking.matchedZoneName
                                  ? ` — ${screeningResult.parking.matchedZoneName}`
                                  : ''
                              }`
                            : 'Unavailable'}
                        </span>
                      </div>
                    </div>

                    <div className="p-3 rounded-lg border border-border-default bg-elevated flex items-start gap-2.5">
                      <Percent className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <span className="font-semibold text-fg-primary block">
                          SARS Section 13quat UDZ Eligibility
                        </span>
                        <span className="text-fg-secondary">
                          {screeningResult.udzEligibility ? (
                            screeningResult.udzEligibility.isEligible ? (
                              <span className="text-state-success font-semibold inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                Eligible — {screeningResult.udzEligibility.zoneName}
                              </span>
                            ) : (
                              `Outside UDZ (${screeningResult.udzEligibility.distanceMeters.toLocaleString('en-ZA')}m to ${screeningResult.udzEligibility.nearestZoneName})`
                            )
                          ) : (
                            'Unavailable'
                          )}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Housing Suitability Breakdown */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold uppercase tracking-wider text-fg-secondary text-[11px]">
                        Housing Suitability Breakdown
                      </span>
                      {screeningResult.suitabilityScore ? (
                        <span className="font-mono font-bold text-primary-600 dark:text-primary-400">
                          {screeningResult.suitabilityScore.compositeScore}/100 ({screeningResult.suitabilityScore.tier})
                        </span>
                      ) : (
                        <span className="font-mono text-fg-secondary">Unavailable</span>
                      )}
                    </div>

                    {screeningResult.suitabilityScore ? (
                      <ul className="divide-y divide-border-default rounded-lg border border-border-default text-[11px]">
                        {screeningResult.suitabilityScore.breakdown.map((item) => (
                          <li key={item.criterion} className="px-3 py-2 flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-semibold text-fg-primary block">
                                {formatCriterionLabel(item.criterion)}
                              </span>
                              <span className="text-fg-secondary block">{item.contributionNote}</span>
                            </div>
                            <span
                              className={cn(
                                'shrink-0 font-mono font-bold px-2 py-0.5 rounded text-[10px]',
                                item.status === 'unavailable'
                                  ? 'bg-muted text-fg-secondary'
                                  : item.status === 'favourable'
                                    ? 'bg-state-success/10 text-state-success'
                                    : item.status === 'restrictive'
                                      ? 'bg-state-error-bg text-state-error'
                                      : 'bg-state-warning/10 text-state-warning'
                              )}
                            >
                              {item.status === 'unavailable' ? 'Unavailable' : `${item.rawScore}/100`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-fg-secondary">
                        Suitability metrics are unavailable for unmatched cadastre parcels.
                      </p>
                    )}
                  </div>

                  {/* Map Handoff Action */}
                  {screeningResult.parcel && screeningResult.coordinates && (
                    <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-fg-secondary">
                        WGS84: {screeningResult.coordinates[0].toFixed(5)}, {screeningResult.coordinates[1].toFixed(5)}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          if (!screeningResult.parcel) return;
                          navigate('/app/map', {
                            state: buildParcelFocusHandoff({
                              parcel: {
                                id: screeningResult.parcel.parcelId,
                                erfNumber: screeningResult.parcel.erfNumber,
                                allotmentArea: screeningResult.parcel.suburb,
                                suburb: screeningResult.parcel.suburb,
                                address: screeningResult.parcel.address,
                                center: screeningResult.parcel.center,
                              },
                              isVerifiedDemoFixture: screeningResult.parcel.isDemoFixture,
                            }),
                          });
                        }}
                        className="min-h-[44px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Inspect on Map</span>
                      </Button>
                    </div>
                  )}

                  {/* Detail Card Mandatory Attribution & Disclaimers */}
                  <div className="pt-3 border-t border-border-default text-[11px] text-fg-secondary flex items-start gap-2">
                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-fg-secondary" aria-hidden="true" />
                    <p>
                      Attribution: City of Cape Town Open Data Policy. FY2026/27 post-SAPOA rates
                      estimates (derived strictly from General Valuation Roll values per MPRA
                      Sections 30 &amp; 46) and MFMA Section 14(2) / MATR 2008 indicators are
                      advisory only and must be verified against official municipal auction packs
                      and title deeds.
                    </p>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* Reused AddDealDialog wired to tenant-scoped useDeals */}
      <AddDealDialog
        isOpen={isAddDealOpen}
        onClose={() => setIsAddDealOpen(false)}
        initialData={dealInitialData}
      />
    </div>
  );
};

export default MunicipalDisposalsPanel;
