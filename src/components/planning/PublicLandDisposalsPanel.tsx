/**
 * ============================================================
 * FILE: src/components/planning/PublicLandDisposalsPanel.tsx
 * PURPOSE:
 *   Public-facing municipal land auctions screener panel mounted on
 *   /land-disposals under PublicLayout. Lets unauthenticated Cape Town
 *   investors filter live City of Cape Town MATR property disposals
 *   (`cct-property-disposals`) for free, inspect indicative MyCiTi PT2
 *   and Section 13quat UDZ teaser badges, purchase a sealed Tier 2
 *   Feasibility Dossier via lazy-loaded CommercialSnapshotCheckoutModal,
 *   or promote shortlisted lots into /app/deals (Pro/Team workspace funnel).
 *
 * RESPONSIBILITIES:
 *   - Load live `cct-property-disposals` rows via queryOpenDatasetTable
 *   - Handle all 10 core UI states (loading, success, empty, error,
 *     unauthorized, forbidden, offline, slow, retry, partial)
 *   - Filter by debounced search (>= 300ms), suburb, disposal method,
 *     and reserve price band with shareable URL sync callback
 *   - Display free public auction attributes + indicative MyCiTi PT2
 *     and Section 13quat UDZ teaser badges; show Unavailable for missing
 *     fields or UNMATCHED_CADASTRE lots without fabricating data
 *   - Gate proprietary deep underwriting (permissible bulk GFA, reserve
 *     price per bulk m², FY2025 rates schedule, MCDA suitability score)
 *     behind a conversion card launching lazy CommercialSnapshotCheckoutModal
 *     pre-selected to TIER_2_FEASIBILITY
 *   - Provide secondary Push to Deals CTA referencing PLAN_CATALOG Pro &
 *     Team tiers (routes guests to /sign-up with erf/suburb query params;
 *     opens lazy AddDealDialog or /app/map handoff for signed-in users)
 *   - Comply with COCT_COMMERCIAL_CLEARANCE_APPROVED=false,
 *     ANNEXURE6_FIXED_UTILITIES_VERIFIED=false, and WD_STAT_01_NO_PI_CLEARED=false
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition & underwriting screener panel for /land-disposals.
 *
 * KEY ELEMENTS:
 *   - PublicLandDisposalsPanel (exported React.FC)
 *   - PublicLandDisposalsPanelProps, LandDisposalsStateSnapshot
 *   - LandDisposalsUiState, deriveLandDisposalsUiState
 *
 * DEPENDENCIES:
 *   - @/services/openDataCatalogService
 *   - @/services/planning/municipalDisposalService
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/services/billing/planCatalog (PLAN_CATALOG)
 *   - @/config/complianceFlags
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/mapNavigationState (buildParcelFocusHandoff)
 *   - @/utils/landDisposalsUrl (buildSignUpWithLotPath)
 *   - Lazy: CommercialSnapshotCheckoutModal, AddDealDialog
 *
 * DATA FLOW:
 *   Input: Initial URL filter params and optional test dependency overrides
 *   Output: Live filterable CoCT auction board, URL sync callbacks,
 *           guest Tier 2 checkout modal, and Pro/Team deal pipeline handoff
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for public /land-disposals municipal auctions launch.
 *
 * AI AGENT NOTES:
 *   - Never hardcode dossier or subscription prices; read from DOSSIER_TIERS and PLAN_CATALOG.
 *   - Keep CommercialSnapshotCheckoutModal and AddDealDialog lazy-loaded.
 *   - Use semantic Tailwind CSS v4 tokens only; never emit raw hex or §N markers.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  Car,
  CheckCircle2,
  Clock,
  FileCheck2,
  Info,
  Landmark,
  Lock,
  MapPin,
  Percent,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  TrainFront,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  getOpenDatasetById,
  OpenDataQueryError,
  queryOpenDatasetTable,
} from '@/services/openDataCatalogService';
import {
  buildDealInitialDataFromDisposal,
  filterDisposalRecords,
  parseDisposalRow,
  screenMunicipalDisposalParcel,
  type MunicipalDisposalRecord,
  type MunicipalDisposalScreeningResult,
  type ReservePriceBand,
} from '@/services/planning/municipalDisposalService';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import {
  ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import { buildParcelFocusHandoff } from '@/lib/mapNavigationState';
import { buildSignUpWithLotPath } from '@/utils/landDisposalsUrl';
import { cn } from '@/lib/utils';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const AddDealDialog = lazy(() =>
  import('@/components/deals/AddDealDialog').then((m) => ({
    default: m.AddDealDialog,
  }))
);

export type LandDisposalsUiState =
  | 'loading'
  | 'success'
  | 'empty'
  | 'error'
  | 'unauthorized'
  | 'forbidden'
  | 'offline'
  | 'slow'
  | 'retry'
  | 'partial';

export interface LandDisposalsUiStateInput {
  isLoading: boolean;
  isOffline: boolean;
  isSlow: boolean;
  isRetrying: boolean;
  errorKind: 'error' | 'unauthorized' | 'forbidden' | 'offline' | null;
  isEmpty: boolean;
  hasPartialFailure: boolean;
}

/**
 * Pure state-machine classifier covering all 10 mandatory UI states.
 */
export function deriveLandDisposalsUiState(input: LandDisposalsUiStateInput): LandDisposalsUiState {
  if (input.isOffline || input.errorKind === 'offline') return 'offline';
  if (input.errorKind === 'unauthorized') return 'unauthorized';
  if (input.errorKind === 'forbidden') return 'forbidden';
  if (input.isRetrying) return 'retry';
  if (input.isLoading && input.isSlow) return 'slow';
  if (input.isLoading) return 'loading';
  if (input.errorKind === 'error') return 'error';
  if (input.isEmpty) return 'empty';
  if (input.hasPartialFailure) return 'partial';
  return 'success';
}

export interface LandDisposalsStateSnapshot {
  q: string;
  suburb: string;
  method: string;
  price: ReservePriceBand;
  erf: string | null;
}

export interface PublicLandDisposalsPanelProps {
  initialQuery?: string;
  initialSuburb?: string;
  initialMethod?: string;
  initialPriceBand?: ReservePriceBand;
  initialErf?: string;
  onStateChange?: (state: LandDisposalsStateSnapshot) => void;
  /** Optional dependency override for deterministic unit testing. */
  loadDisposalsFn?: (signal: AbortSignal) => Promise<{
    records: MunicipalDisposalRecord[];
    fetchedAt: string | null;
  }>;
  /** Optional dependency override for deterministic parcel screening in tests. */
  screenParcelFn?: (
    record: MunicipalDisposalRecord,
    signal: AbortSignal
  ) => Promise<MunicipalDisposalScreeningResult>;
}

type LoadErrorKind = 'error' | 'unauthorized' | 'forbidden' | 'offline';

const PAGE_SIZE = 20;
const SLOW_NETWORK_THRESHOLD_MS = 4000;

const PRICE_BAND_OPTIONS: ReadonlyArray<{ value: ReservePriceBand; label: string }> = [
  { value: 'all', label: 'All reserve prices' },
  { value: 'under_1m', label: 'Under R 1,000,000' },
  { value: '1m_to_5m', label: 'R 1,000,000 – R 5,000,000' },
  { value: '5m_to_20m', label: 'R 5,000,000 – R 20,000,000' },
  { value: 'over_20m', label: 'Over R 20,000,000' },
  { value: 'unavailable', label: 'Reserve price unavailable' },
];

const LOCKED_UNDERWRITING_ITEMS: ReadonlyArray<{ title: string; subtitle: string }> = [
  {
    title: 'Permissible Bulk GFA & DMS 2015 Envelope',
    subtitle: 'Floor factor, coverage ceiling, and maximum buildable bulk area in m²',
  },
  {
    title: 'Reserve Price per Bulk m² (ZAR / m²)',
    subtitle: 'Land cost normalized per permissible buildable square metre',
  },
  {
    title: 'FY2025 / GV2025 Municipal Rates Schedule',
    subtitle: 'Indicative monthly & annual CoCT rates breakdown by zoning category',
  },
  {
    title: 'MCDA Housing & Development Suitability Score',
    subtitle: 'Weighted multi-criteria breakdown across transit, bulk, and UDZ upside',
  },
];

function formatZar(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    return 'Unavailable';
  }
  return `R ${Math.round(amount).toLocaleString('en-ZA')}`;
}

export const PublicLandDisposalsPanel: React.FC<PublicLandDisposalsPanelProps> = ({
  initialQuery = '',
  initialSuburb = 'all',
  initialMethod = 'all',
  initialPriceBand = 'all',
  initialErf = '',
  onStateChange,
  loadDisposalsFn,
  screenParcelFn,
}) => {
  const navigate = useNavigate();
  const user = useOptionalAuth()?.user ?? null;

  const tier2 = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const proPlan = PLAN_CATALOG.pro;
  const teamPlan = PLAN_CATALOG.team;
  const popiaNotice = getPopiaWarrantyNotice(WD_STAT_01_NO_PI_CLEARED);

  // Remote list state (10 core UI states)
  const [records, setRecords] = useState<MunicipalDisposalRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRetrying, setIsRetrying] = useState<boolean>(false);
  const [isSlowNetwork, setIsSlowNetwork] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
      ? !navigator.onLine
      : false
  );
  const [loadError, setLoadError] = useState<{ kind: LoadErrorKind; message: string } | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);

  // Filter controls (debounced search >= 300ms)
  const [searchInput, setSearchInput] = useState<string>(initialQuery);
  const [debouncedSearch, setDebouncedSearch] = useState<string>(initialQuery);
  const [suburbFilter, setSuburbFilter] = useState<string>(initialSuburb || 'all');
  const [methodFilter, setMethodFilter] = useState<string>(initialMethod || 'all');
  const [priceBand, setPriceBand] = useState<ReservePriceBand>(initialPriceBand);
  const [page, setPage] = useState<number>(1);

  // Selected lot & on-demand screening state
  const [selectedRecord, setSelectedRecord] = useState<MunicipalDisposalRecord | null>(null);
  const [screeningResult, setScreeningResult] = useState<MunicipalDisposalScreeningResult | null>(null);
  const [isScreening, setIsScreening] = useState<boolean>(false);
  const [isScreeningSlow, setIsScreeningSlow] = useState<boolean>(false);
  const [screeningError, setScreeningError] = useState<string | null>(null);

  // Lazy modal states
  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [isAddDealOpen, setIsAddDealOpen] = useState<boolean>(false);

  const listAbortRef = useRef<AbortController | null>(null);
  const screenAbortRef = useRef<AbortController | null>(null);
  const screenSeqRef = useRef<number>(0);
  const autoSelectedErfRef = useRef<boolean>(false);

  // Track online/offline transitions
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

  // Sync URL query params whenever filters or selected erf change
  useEffect(() => {
    onStateChange?.({
      q: debouncedSearch,
      suburb: suburbFilter,
      method: methodFilter,
      price: priceBand,
      erf: selectedRecord?.erfNumber ?? (autoSelectedErfRef.current ? null : initialErf || null),
    });
  }, [debouncedSearch, suburbFilter, methodFilter, priceBand, selectedRecord, initialErf, onStateChange]);

  // Load live `cct-property-disposals` table rows
  const loadDisposals = useCallback(
    async (retryAttempt = false) => {
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setIsOffline(true);
        setIsLoading(false);
        setIsRetrying(false);
        setIsSlowNetwork(false);
        setLoadError({
          kind: 'offline',
          message:
            'You appear to be offline. Reconnect to load live City of Cape Town municipal land disposal records.',
        });
        return;
      }

      setIsLoading(true);
      setIsRetrying(retryAttempt);
      setIsSlowNetwork(false);
      setLoadError(null);

      const slowTimer = window.setTimeout(() => {
        setIsSlowNetwork(true);
      }, SLOW_NETWORK_THRESHOLD_MS);

      try {
        if (loadDisposalsFn) {
          const result = await loadDisposalsFn(controller.signal);
          if (controller.signal.aborted) return;
          setRecords(result.records);
          setFetchedAt(result.fetchedAt);
          setPage(1);
        } else {
          const dataset = getOpenDatasetById('cct-property-disposals');
          if (!dataset) {
            setLoadError({
              kind: 'error',
              message: 'Municipal property disposals dataset configuration is unavailable.',
            });
            return;
          }
          const payload = await queryOpenDatasetTable(dataset, {
            limit: 500,
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          const parsed = payload.rows.map((row, idx) => parseDisposalRow(row, idx));
          setRecords(parsed);
          setFetchedAt(payload.fetchedAt);
          setPage(1);
        }
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (controller.signal.aborted) return;

        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setIsOffline(true);
          setLoadError({
            kind: 'offline',
            message:
              'Connection lost while loading municipal land disposals. Check your network and retry.',
          });
        } else if (err instanceof OpenDataQueryError && err.status === 401) {
          setLoadError({
            kind: 'unauthorized',
            message:
              'The municipal open data proxy returned an authorization error. Retry or sign in to continue.',
          });
        } else if (err instanceof OpenDataQueryError && err.status === 403) {
          setLoadError({
            kind: 'forbidden',
            message:
              'Access to this municipal dataset is currently restricted by the upstream service.',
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
          setIsRetrying(false);
          setIsSlowNetwork(false);
        }
      }
    },
    [loadDisposalsFn]
  );

  useEffect(() => {
    void loadDisposals(false);
    return () => {
      listAbortRef.current?.abort();
      screenAbortRef.current?.abort();
    };
  }, [loadDisposals]);

  // On-demand single-parcel screening for selected lot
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
        const result = screenParcelFn
          ? await screenParcelFn(record, controller.signal)
          : await screenMunicipalDisposalParcel(record, { signal: controller.signal });
        if (controller.signal.aborted || screenSeqRef.current !== reqId) return;
        setScreeningResult(result);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (controller.signal.aborted || screenSeqRef.current !== reqId) return;
        setScreeningError(
          err instanceof Error
            ? err.message
            : 'Unable to complete parcel screening for the selected lot.'
        );
      } finally {
        window.clearTimeout(slowTimer);
        if (screenSeqRef.current === reqId) {
          setIsScreening(false);
          setIsScreeningSlow(false);
        }
      }
    },
    [screenParcelFn]
  );

  // Auto-select lot from ?erf= URL parameter once live records arrive
  useEffect(() => {
    if (autoSelectedErfRef.current || !initialErf || records.length === 0) return;
    const targetErf = initialErf.trim().toLowerCase();
    const targetSuburb = initialSuburb && initialSuburb !== 'all' ? initialSuburb.toLowerCase() : '';
    const matched =
      records.find(
        (r) =>
          (r.erfNumber ?? '').toLowerCase() === targetErf &&
          (!targetSuburb || r.suburb.toLowerCase() === targetSuburb)
      ) ?? records.find((r) => (r.erfNumber ?? '').toLowerCase() === targetErf);

    autoSelectedErfRef.current = true;
    if (matched) {
      void runParcelScreening(matched);
    }
  }, [initialErf, initialSuburb, records, runParcelScreening]);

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

  const uiState = deriveLandDisposalsUiState({
    isLoading,
    isOffline,
    isSlow: isSlowNetwork,
    isRetrying,
    errorKind: loadError?.kind ?? null,
    isEmpty: !isLoading && !loadError && filteredRecords.length === 0,
    hasPartialFailure: Boolean(screeningResult && screeningResult.partialFailures.length > 0),
  });

  const dealInitialData = useMemo(() => {
    if (!selectedRecord) return undefined;
    return buildDealInitialDataFromDisposal(selectedRecord, screeningResult);
  }, [selectedRecord, screeningResult]);

  const signUpHref = useMemo(
    () =>
      buildSignUpWithLotPath({
        erfNumber: selectedRecord?.erfNumber ?? null,
        suburb: selectedRecord?.suburb ?? null,
      }),
    [selectedRecord]
  );

  const handleOpenMap = () => {
    if (!screeningResult?.parcel) return;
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
  };

  const isUnmatched = screeningResult?.matchStatus === 'UNMATCHED_CADASTRE';

  return (
    <div className="space-y-6" data-ui-state={uiState}>
      {/* Mandatory CoCT Open Data Policy Attribution & MATR / GV2025 Board Banner */}
      <div className="px-4 py-3.5 rounded-xl border border-border-default bg-elevated text-xs space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold uppercase font-mono px-2 py-0.5 rounded border bg-state-success/10 text-state-success border-state-success/30">
              Free Public Open Data Board
            </span>
            <span className="font-semibold text-fg-primary">
              City of Cape Town — Property Management Directorate (2025–2026 Disposals)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-[10px] text-fg-secondary">
              Attribution: City of Cape Town Open Data Policy (approved 3 Dec 2020)
              {fetchedAt ? ` • Synced ${new Date(fetchedAt).toLocaleTimeString('en-ZA')}` : ''}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void loadDisposals(true)}
              disabled={isLoading}
              className="min-h-[44px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', isLoading && 'animate-spin')} aria-hidden="true" />
              <span>{isRetrying ? 'Retrying…' : isLoading ? 'Loading…' : 'Refresh Feed'}</span>
            </Button>
          </div>
        </div>
        <p className="text-[11px] text-fg-secondary leading-relaxed">
          <strong>Advisory Notice (MATR &amp; GV2025):</strong> Raw City of Cape Town municipal
          land disposal listings are free to browse under the City of Cape Town Open Data Policy
          {COCT_COMMERCIAL_CLEARANCE_APPROVED ? '' : ' (CapeWise monetizes only proprietary underwriting and sealed feasibility dossiers)'}
          . Disposals remain subject to the Municipal Asset Transfer Regulations (MATR) and
          Council approval; GV2025 valuation indicators are advisory only
          {ANNEXURE6_FIXED_UTILITIES_VERIFIED
            ? '.'
            : ' and exclude unverified Annexure 6 fixed utility charges.'}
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
            <span>
              You are currently offline. Live municipal auction listings and cadastre lookups require connectivity.
            </span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void loadDisposals(true)}
            className="min-h-[44px] text-xs font-semibold cursor-pointer"
          >
            Retry
          </Button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="p-4 rounded-xl border border-border-default bg-elevated grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div>
          <label htmlFor="public-disposal-search" className="block text-[11px] font-semibold text-fg-secondary mb-1">
            Search Erf, Suburb, or Method
          </label>
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-fg-secondary absolute left-3 pointer-events-none" aria-hidden="true" />
            <input
              id="public-disposal-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="e.g. Erf 1029, Woodstock, Auction…"
              className="w-full pl-8 pr-9 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-xs text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear auction search"
                className="absolute right-1.5 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded text-fg-secondary hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="public-disposal-suburb" className="block text-[11px] font-semibold text-fg-secondary mb-1">
            Suburb
          </label>
          <select
            id="public-disposal-suburb"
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
          <label htmlFor="public-disposal-method" className="block text-[11px] font-semibold text-fg-secondary mb-1">
            Disposal Method
          </label>
          <select
            id="public-disposal-method"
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
          <label htmlFor="public-disposal-price" className="block text-[11px] font-semibold text-fg-secondary mb-1">
            Reserve Price Band (ZAR)
          </label>
          <select
            id="public-disposal-price"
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

      {/* Slow Network Status Banner */}
      {isLoading && isSlowNetwork && (
        <div
          role="status"
          aria-live="polite"
          className="p-3 rounded-xl border border-state-info/30 bg-state-info/10 text-xs text-fg-primary flex items-center gap-2"
        >
          <Clock className="w-4 h-4 text-state-info shrink-0" aria-hidden="true" />
          <span>
            The City of Cape Town open data service is responding slowly. Still waiting for auction lots…
          </span>
        </div>
      )}

      {/* Main Split: Auction Lot Board + Selected Lot Teaser & Conversion Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Live Municipal Auction Lots Board */}
        <div className="xl:col-span-7 rounded-xl border border-border-default bg-elevated overflow-hidden">
          <div className="px-4 py-3 border-b border-border-default flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
              Municipal Auction Lots ({filteredRecords.length} of {records.length})
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="min-h-[44px] px-3 py-1 rounded-lg text-xs font-semibold text-primary-400 hover:bg-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Reset filters
              </button>
            )}
          </div>

          {isLoading ? (
            <div role="status" aria-live="polite" className="p-4 space-y-3">
              <span className="sr-only">Loading City of Cape Town municipal land disposal lots…</span>
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={`public-disposal-skel-${idx}`}
                  className="flex items-center justify-between gap-3 py-2 border-b border-border-default last:border-b-0"
                >
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-4 w-24" />
                </div>
              ))}
            </div>
          ) : loadError ? (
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
                    ? 'Authorization Required'
                    : loadError.kind === 'forbidden'
                      ? 'Dataset Access Restricted'
                      : loadError.kind === 'offline'
                        ? 'Offline'
                        : 'Could Not Load Municipal Auction Lots'}
                </p>
                <p className="text-xs text-fg-secondary max-w-md mx-auto">{loadError.message}</p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void loadDisposals(true)}
                className="min-h-[44px] text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                Retry Loading Lots
              </Button>
            </div>
          ) : filteredRecords.length === 0 ? (
            <div role="status" className="p-6 text-center space-y-3">
              <p className="text-sm font-semibold text-fg-primary">
                {records.length === 0
                  ? 'No municipal disposal lots returned.'
                  : 'No auction lots match your current filters.'}
              </p>
              <p className="text-xs text-fg-secondary">
                {records.length === 0
                  ? 'The City of Cape Town disposals register returned zero rows. Try refreshing later.'
                  : 'Try clearing the suburb, disposal method, or reserve price filter.'}
              </p>
              {hasActiveFilters ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleResetFilters}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer"
                >
                  Clear All Filters
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void loadDisposals(true)}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer"
                >
                  Retry
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[620px]">
                  <caption className="sr-only">
                    City of Cape Town municipal land disposal lots with Erf number, suburb, disposal method, auction date, reserve price, and screen lot action
                  </caption>
                  <thead className="bg-muted/60 border-b border-border-default text-[10px] uppercase font-bold text-fg-secondary">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">Erf No.</th>
                      <th scope="col" className="px-4 py-2.5">Suburb</th>
                      <th scope="col" className="px-4 py-2.5">Method</th>
                      <th scope="col" className="px-4 py-2.5">Auction Date</th>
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
                            isSelected ? 'bg-primary-500/10' : 'hover:bg-muted/50'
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
                          <td className="px-4 py-2.5 font-mono text-fg-secondary">
                            {rec.auctionDate ?? 'Unavailable'}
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
                              {isSelected ? 'Selected' : 'Screen Lot'}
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

        {/* Right: Selected Lot Detail, Free Teasers & R450 / Pro-Team Conversion Panel */}
        <section
          aria-label="Selected municipal auction lot details and feasibility checkout"
          className="xl:col-span-5 rounded-xl border border-border-default bg-elevated p-5 space-y-5"
        >
          {!selectedRecord ? (
            <div className="py-10 text-center space-y-3">
              <Landmark className="w-8 h-8 text-primary-400 mx-auto" aria-hidden="true" />
              <h2 className="text-base font-bold text-fg-primary">
                Select an Auction Lot to Screen
              </h2>
              <p className="text-xs text-fg-secondary max-w-sm mx-auto leading-relaxed">
                Click <strong>Screen Lot</strong> on any municipal disposal to preview free
                MyCiTi PT2 parking relief and Section 13quat UDZ eligibility signals, then unlock
                a sealed {tier2.shortLabel} feasibility dossier or push the lot to your team pipeline.
              </p>
            </div>
          ) : (
            <>
              {/* Selected Lot Header */}
              <div className="space-y-2 pb-4 border-b border-border-default">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-fg-primary">
                    {selectedRecord.erfNumber
                      ? `Erf ${selectedRecord.erfNumber} — ${selectedRecord.suburb}`
                      : selectedRecord.suburb}
                  </h2>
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
                </div>

                {/* Free Public Auction Attributes Grid */}
                <dl className="grid grid-cols-2 gap-2.5 pt-1 text-xs">
                  <div className="p-2.5 rounded-lg border border-border-default bg-muted/40">
                    <dt className="text-[10px] uppercase font-bold text-fg-secondary">Disposal Method</dt>
                    <dd className="font-semibold text-fg-primary mt-0.5">{selectedRecord.disposalMethod}</dd>
                  </div>
                  <div className="p-2.5 rounded-lg border border-border-default bg-muted/40">
                    <dt className="text-[10px] uppercase font-bold text-fg-secondary">Reserve Price</dt>
                    <dd className="font-mono font-bold tabular-nums text-fg-primary mt-0.5">
                      {formatZar(selectedRecord.reservePriceZar)}
                    </dd>
                  </div>
                  <div className="p-2.5 rounded-lg border border-border-default bg-muted/40">
                    <dt className="text-[10px] uppercase font-bold text-fg-secondary flex items-center gap-1">
                      <Calendar className="w-3 h-3" aria-hidden="true" />
                      Auction Date
                    </dt>
                    <dd className="font-mono text-fg-primary mt-0.5">
                      {selectedRecord.auctionDate ?? 'Unavailable'}
                    </dd>
                  </div>
                  <div className="p-2.5 rounded-lg border border-border-default bg-muted/40">
                    <dt className="text-[10px] uppercase font-bold text-fg-secondary">Land Extent</dt>
                    <dd className="font-mono text-fg-primary mt-0.5">
                      {screeningResult?.extentM2
                        ? `${screeningResult.extentM2.toLocaleString('en-ZA')} m²`
                        : selectedRecord.extentM2
                          ? `${selectedRecord.extentM2.toLocaleString('en-ZA')} m²`
                          : 'Unavailable'}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Screening Loading State */}
              {isScreening && (
                <div role="status" aria-live="polite" className="space-y-3 py-1">
                  <p className="text-xs text-fg-secondary">
                    Checking City of Cape Town cadastre, MyCiTi PT2 parking relief, and Section 13quat UDZ boundaries…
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
                  </div>
                </div>
              )}

              {/* Screening Error State */}
              {!isScreening && screeningError && (
                <div role="alert" className="p-3.5 rounded-xl border border-state-error/30 bg-state-error-bg text-xs space-y-2">
                  <p className="font-bold text-state-error">Parcel check failed: {screeningError}</p>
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

              {/* Screening Results: Unmatched Banner + Partial Failures + Free Teaser Badges */}
              {!isScreening && screeningResult && (
                <div className="space-y-4">
                  {isUnmatched && (
                    <div
                      role="status"
                      className="p-3 rounded-xl border border-state-warning/30 bg-state-warning/10 text-xs text-fg-primary space-y-1"
                    >
                      <p className="font-bold flex items-center gap-1.5 text-state-warning">
                        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                        UNMATCHED_CADASTRE — Spatial Metrics Unavailable
                      </p>
                      <p className="text-fg-secondary">
                        {screeningResult.unmatchedReason ??
                          'This erf could not be matched to a verified cadastre polygon; spatial metrics are shown as Unavailable.'}
                      </p>
                    </div>
                  )}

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

                  {/* Free Indicative Teaser Signals (MyCiTi PT2 & Section 13quat UDZ) */}
                  <div className="space-y-2.5">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                      Free Indicative Spatial Signals
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      {/* MyCiTi / PT2 Parking Relief Teaser Badge */}
                      <div className="p-3 rounded-lg border border-border-default bg-muted/40 space-y-1">
                        <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                          <Car className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                          <span>MyCiTi &amp; PT2 Parking Relief</span>
                        </div>
                        {isUnmatched || screeningResult.parking.status === 'unavailable' ? (
                          <p className="font-mono text-fg-secondary">Unavailable</p>
                        ) : (
                          <div className="space-y-1">
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[11px] font-bold border',
                                screeningResult.parking.zone === 'PT2'
                                  ? 'bg-state-success/10 text-state-success border-state-success/30'
                                  : screeningResult.parking.zone === 'PT1'
                                    ? 'bg-primary-500/10 text-primary-400 border-primary-500/30'
                                    : 'bg-muted text-fg-secondary border-border-default'
                              )}
                            >
                              {screeningResult.parking.zone === 'PT2'
                                ? 'PT2 Zero-Bay Relief Signal'
                                : screeningResult.parking.zone === 'PT1'
                                  ? 'PT1 Reduced Parking Zone'
                                  : 'Standard Parking Zone'}
                            </span>
                            <p className="text-[11px] text-fg-secondary flex items-center gap-1">
                              <TrainFront className="w-3 h-3 shrink-0" aria-hidden="true" />
                              {screeningResult.transit.status === 'available' &&
                              screeningResult.transit.nearestDistanceMeters !== null
                                ? `${screeningResult.transit.nearestStationName ?? 'MyCiTi Stop'} (${screeningResult.transit.nearestDistanceMeters.toLocaleString('en-ZA')}m)`
                                : 'MyCiTi stop: Unavailable'}
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Section 13quat UDZ Teaser Badge */}
                      <div className="p-3 rounded-lg border border-border-default bg-muted/40 space-y-1">
                        <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                          <Percent className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                          <span>Section 13quat UDZ Tax</span>
                        </div>
                        {isUnmatched || !screeningResult.udzEligibility ? (
                          <p className="font-mono text-fg-secondary">Unavailable</p>
                        ) : screeningResult.udzEligibility.isEligible ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[11px] font-bold border bg-state-success/10 text-state-success border-state-success/30">
                            <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                            UDZ Eligible — {screeningResult.udzEligibility.zoneName}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded font-mono text-[11px] font-medium border bg-muted text-fg-secondary border-border-default">
                            Outside UDZ ({screeningResult.udzEligibility.distanceMeters.toLocaleString('en-ZA')}m)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Gated Proprietary Deep Underwriting Conversion Card (R450 Tier 2 Dossier) */}
              <div className="rounded-xl border border-primary-500/40 bg-primary-500/5 p-4 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider font-mono text-primary-400">
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      Proprietary CapeWise Underwriting
                    </span>
                    <h3 className="text-sm font-bold text-fg-primary">
                      Unlock Full Bulk-m² &amp; Rates Feasibility Dossier
                    </h3>
                  </div>
                  <span className="inline-flex items-center rounded-lg border border-primary-500/30 bg-primary-500/10 px-2.5 py-1 font-mono text-xs font-bold text-primary-400">
                    R{tier2.priceZar} once-off
                  </span>
                </div>

                <ul className="space-y-2 text-xs">
                  {LOCKED_UNDERWRITING_ITEMS.map((item) => (
                    <li
                      key={item.title}
                      className="flex items-start justify-between gap-2 rounded-lg border border-border-default bg-elevated/80 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-fg-primary block">{item.title}</span>
                        <span className="text-[11px] text-fg-secondary block">{item.subtitle}</span>
                      </div>
                      <span className="shrink-0 inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-mono text-[10px] font-semibold text-fg-secondary">
                        <Lock className="w-3 h-3" aria-hidden="true" />
                        Locked
                      </span>
                    </li>
                  ))}
                </ul>

                <Button
                  type="button"
                  variant="primary"
                  onClick={() => setIsCheckoutOpen(true)}
                  className="w-full min-h-[44px] font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <FileCheck2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Order Sealed Feasibility Dossier ({tier2.shortLabel})
                  </span>
                </Button>

                <p className="text-[11px] text-fg-secondary leading-relaxed">
                  Guest PayFast checkout — no account required. {popiaNotice}
                </p>
              </div>

              {/* Secondary CTA: Push to Deals (Pro & Team Workspace Funnel) */}
              <div className="rounded-xl border border-border-default bg-muted/40 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider font-mono text-fg-secondary">
                      <Users className="w-3 h-3 text-primary-400" aria-hidden="true" />
                      Multi-Lot Acquisition Pipeline
                    </span>
                    <h3 className="text-sm font-bold text-fg-primary">
                      Track auction lots across your team
                    </h3>
                  </div>
                </div>

                <p className="text-xs text-fg-secondary leading-relaxed">
                  Save shortlisted municipal auction parcels into a shared deal pipeline with{' '}
                  <strong className="text-fg-primary">
                    {proPlan.name} (R{proPlan.monthlyPriceZar}/mo, {proPlan.maxUsers} seats)
                  </strong>{' '}
                  or{' '}
                  <strong className="text-fg-primary">
                    {teamPlan.name} (R{teamPlan.monthlyPriceZar}/mo, {teamPlan.maxUsers} seats)
                  </strong>
                  .
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  {user ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setIsAddDealOpen(true)}
                        disabled={isScreening}
                        className="min-h-[44px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Push to Deals</span>
                      </Button>
                      <Link
                        to="/app/deals"
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-default bg-elevated px-3 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Open Deals</span>
                      </Link>
                      {screeningResult?.parcel && screeningResult?.coordinates && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={handleOpenMap}
                          className="min-h-[44px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Inspect on Map</span>
                        </Button>
                      )}
                    </>
                  ) : (
                    <Link
                      to={signUpHref}
                      className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-lg border border-border-control bg-elevated px-4 py-2 text-xs font-bold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <span>Push to Deals — Start Pro or Team</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </div>
              </div>

              {/* Detail Panel Mandatory CoCT Attribution & Advisory Disclaimer */}
              <div className="pt-3 border-t border-border-default text-[11px] text-fg-secondary flex items-start gap-2">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-fg-secondary" aria-hidden="true" />
                <p>
                  Attribution: City of Cape Town Open Data Policy. MATR disposal listings,
                  indicative MyCiTi PT2 / Section 13quat UDZ signals, and GV2025 estimates are
                  advisory only and must be verified against official municipal auction packs and
                  title deeds before bidding.
                </p>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Lazy-Loaded Guest-Capable Tier 2 Dossier Checkout Modal */}
      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            user={user}
            erfNumber={selectedRecord?.erfNumber ?? ''}
            suburb={selectedRecord?.suburb ?? ''}
            initialProfile="TIER_2_FEASIBILITY"
          />
        </Suspense>
      )}

      {/* Lazy-Loaded AddDealDialog for Authenticated Users */}
      {user && isAddDealOpen && (
        <Suspense fallback={null}>
          <AddDealDialog
            isOpen={isAddDealOpen}
            onClose={() => setIsAddDealOpen(false)}
            initialData={dealInitialData}
          />
        </Suspense>
      )}
    </div>
  );
};

export default PublicLandDisposalsPanel;
