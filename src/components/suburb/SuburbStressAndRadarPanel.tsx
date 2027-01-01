/**
 * ============================================================
 * FILE: src/components/suburb/SuburbStressAndRadarPanel.tsx
 * PURPOSE:
 *   Interactive, URL-synced, semantic-token-only dual-tab intelligence panel
 *   mounted in SuburbIndexPage (/app/suburbs):
 *   1) Suburb & Infrastructure Stress 360° (n >= 200 floor, n < 5 suppression,
 *      industrial bulk quarantine, stress tier filter, sortable columns, CSV export).
 *   2) Acquisition & Disposal Radar ("Paper Bulk vs Energizable Bulk", live
 *      cross-layer CoCT dataset join; top-3 per suburb public preview for guests
 *      and uncapped ranked list for signed-in users via dual-mode
 *      GET /api/planning/acquisition-radar).
 *   Supports dev-only `?data=worst|empty|one|1000` break-ui stress harness
 *   strictly gated behind `import.meta.env.DEV`.
 *
 * RESPONSIBILITIES:
 *   - Sync tab, search, includeIndustrial, attribute filters, and sort state to URL query params
 *   - Link every Stress 360° and Acquisition Radar suburb to /app/areas/:slug via toAreaSlug
 *   - Provide per-row View on map links to /app/map?allotmentArea=<suburb> matching SuburbRow
 *   - Provide column sorting, attribute filters, client-side UTF-8 CSV export, and independent Retry
 *   - Detect authentication via AuthContext (useOptionalAuth) for full vs preview radar fetching
 *
 * ARCHITECTURE ROLE:
 *   Interactive suburb intelligence panel embedded above SuburbTable on /app/suburbs.
 *
 * KEY ELEMENTS:
 *   - SuburbStressAndRadarPanel component
 *   - SafeRouterLink helper
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useInRouterContext, useSearchParams)
 *   - lucide-react
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/utils/areaSlug (toAreaSlug)
 *   - @/utils/suburbStressRadarCsv (buildStressCsv, buildRadarCsv, exportCsvFile)
 *   - @/utils/apiConfig, @/utils/formatters, @/lib/utils
 *
 * DATA FLOW:
 *   Input: shared searchQuery/onSearchChange props, URL query params, live API responses
 *   Output: Interactive filtered/sorted tables, drilldown links, and UTF-8 CSV downloads
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Connected Acquisition Radar to dual-mode GET /api/planning/acquisition-radar
 *     with Bearer token auth via useOptionalAuth(), auth-readiness guard, 401/token fallback
 *     to public preview, ?tab=radar URL sync, blurred locked teaser rows + tab-preserving
 *     Sign-Up/Sign-In CTAs, unlocked status label, and router-safe /app/areas/:slug +
 *     /app/map?allotmentArea=... drill-down links in both tables.
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillars 1 & 4.
 *   - 2026-12-30: Connected URL-synced search/tab/filter/sort state, added /app/areas/:slug
 *     and /app/map?allotmentArea=<suburb> row drilldowns, column sorting, stress tier &
 *     UDZ/Disposal/Grid filters, UTF-8 CSV export, independent Retry actions, and auth-aware
 *     live Acquisition Radar fetching.
 *   - 2026-12-31: Integrated master UNSCORED stress tier support, neutral UNSCORED badges,
 *     SARS Section 13quat UDZ statutory spelling, and fail-closed unavailable banner text.
 *   - 2026-12-31: Merged dual-mode GET /api/planning/acquisition-radar fetch, 401 session
 *     handling, blurred locked teaser rows, and tab-preserving Sign-Up/Sign-In CTAs (#2080).
 *
 * AI AGENT NOTES:
 *   - All interactive controls must keep min-h-[44px] touch targets and visible focus rings.
 *   - Use semantic design tokens from src/index.css only (never raw hex or banned palettes).
 *   - Never make Deeds Office ownership or title claims in labels or exports.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useInRouterContext, useSearchParams } from 'react-router';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Download,
  Lock,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingUp,
  Unlock,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { getApiBaseUrl } from '@/utils/apiConfig';
import { buildAreaDetailPath, buildAreaMapPath } from '@/utils/areaSlug';
import { formatZar as formatZarCached } from '@/utils/formatters';
import { buildAuthRouteUrl } from '@/utils/returnPath';
import {
  buildRadarCsv,
  buildStressCsv,
  exportCsvFile,
} from '@/utils/suburbStressRadarCsv';
import type {
  StressTier,
  SuburbStressRow,
  SuburbStressSnapshot,
} from '@/services/suburbStressService';
import type {
  AcquisitionRadarItem,
  AcquisitionRadarLockedTeaser,
  AcquisitionRadarResult,
} from '@/services/planning/acquisitionRadarService';
import type { BreakUiMode } from '@/utils/breakUiFixtures';

const BREAK_MODES: ReadonlyArray<BreakUiMode> = ['live', 'worst', 'empty', 'one', '1000'];

type PanelTab = 'stress' | 'radar';
type SortDir = 'asc' | 'desc';
type StressSortKey =
  | 'suburb'
  | 'propertyCount'
  | 'gv2025MedianZar'
  | 'gvDeltaPct'
  | 'c3Per100Properties'
  | 'stressScore';
type RadarSortKey =
  | 'suburb'
  | 'zoningBand'
  | 'pipelineCases12m'
  | 'substationSpareMva'
  | 'energizableStatus'
  | 'radarScore';
type StressTierFilter = 'ALL' | StressTier;
type GridStatusFilter = 'ALL' | AcquisitionRadarItem['energizableStatus'];

const VALID_STRESS_TIERS: ReadonlySet<StressTierFilter> = new Set([
  'ALL',
  'HIGH',
  'ELEVATED',
  'MODERATE',
  'LOW',
  'UNSCORED',
  'SUPPRESSED',
  'QUARANTINED',
]);

const VALID_GRID_STATUSES: ReadonlySet<GridStatusFilter> = new Set([
  'ALL',
  'ENERGIZABLE',
  'CONSTRAINED',
  'UNVERIFIED',
]);

const VALID_STRESS_SORTS: ReadonlySet<StressSortKey> = new Set([
  'suburb',
  'propertyCount',
  'gv2025MedianZar',
  'gvDeltaPct',
  'c3Per100Properties',
  'stressScore',
]);

const VALID_RADAR_SORTS: ReadonlySet<RadarSortKey> = new Set([
  'suburb',
  'zoningBand',
  'pipelineCases12m',
  'substationSpareMva',
  'energizableStatus',
  'radarScore',
]);

const TIER_RANK: Record<StressTier, number> = {
  HIGH: 6,
  ELEVATED: 5,
  MODERATE: 4,
  LOW: 3,
  UNSCORED: 2,
  QUARANTINED: 1,
  SUPPRESSED: 0,
};

const GRID_RANK: Record<AcquisitionRadarItem['energizableStatus'], number> = {
  ENERGIZABLE: 3,
  CONSTRAINED: 2,
  UNVERIFIED: 1,
};

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2';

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

function formatZar(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return formatZarCached(val);
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count.toLocaleString('en-ZA')} ${count === 1 ? singular : plural}`;
}

function compareNullableNumber(a: number | null, b: number | null, dir: SortDir): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return dir === 'asc' ? a - b : b - a;
}

function parseTab(raw: string | null): PanelTab {
  return raw === 'radar' ? 'radar' : 'stress';
}

function parseSortDir(raw: string | null, fallback: SortDir = 'desc'): SortDir {
  if (raw === 'asc' || raw === 'desc') return raw;
  return fallback;
}

function parseStressTier(raw: string | null): StressTierFilter {
  const upper = (raw ?? 'ALL').toUpperCase() as StressTierFilter;
  return VALID_STRESS_TIERS.has(upper) ? upper : 'ALL';
}

function parseGridStatus(raw: string | null): GridStatusFilter {
  const upper = (raw ?? 'ALL').toUpperCase() as GridStatusFilter;
  return VALID_GRID_STATUSES.has(upper) ? upper : 'ALL';
}

function parseStressSort(raw: string | null): StressSortKey {
  if (raw && VALID_STRESS_SORTS.has(raw as StressSortKey)) return raw as StressSortKey;
  return 'stressScore';
}

function parseRadarSort(raw: string | null): RadarSortKey {
  if (raw && VALID_RADAR_SORTS.has(raw as RadarSortKey)) return raw as RadarSortKey;
  return 'radarScore';
}

export interface SuburbStressAndRadarPanelProps {
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
}

interface SuburbStressAndRadarPanelInnerProps extends SuburbStressAndRadarPanelProps {
  urlParams: URLSearchParams;
  updateUrlParams: (updater: (prev: URLSearchParams) => URLSearchParams) => void;
}

const SuburbStressAndRadarPanelInner: React.FC<SuburbStressAndRadarPanelInnerProps> = ({
  searchQuery,
  onSearchChange,
  urlParams,
  updateUrlParams,
}) => {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const isAuthenticated = Boolean(user);
  const isAuthReady = auth ? auth.isAuthReady : true;

  // Derive URL-synced panel state
  const activeTab: PanelTab = parseTab(urlParams.get('tab'));
  const includeIndustrial = urlParams.get('includeIndustrial') === 'true';
  const stressTierFilter: StressTierFilter = parseStressTier(urlParams.get('stressTier'));
  const stressSortBy: StressSortKey = parseStressSort(urlParams.get('stressSort'));
  const stressSortDir: SortDir = parseSortDir(urlParams.get('stressDir'), 'desc');

  const radarUdzOnly = urlParams.get('radarUdz') === 'true';
  const radarDisposalOnly = urlParams.get('radarDisposal') === 'true';
  const radarGridFilter: GridStatusFilter = parseGridStatus(urlParams.get('radarGrid'));
  const radarSortBy: RadarSortKey = parseRadarSort(urlParams.get('radarSort'));
  const radarSortDir: SortDir = parseSortDir(urlParams.get('radarDir'), 'desc');

  const effectiveSearch = searchQuery !== undefined ? searchQuery : (urlParams.get('search') ?? '');

  const handleSearchInputChange = useCallback(
    (nextValue: string) => {
      if (onSearchChange) {
        onSearchChange(nextValue);
      } else {
        updateUrlParams((next) => {
          const trimmed = nextValue.trim();
          if (trimmed) next.set('search', trimmed);
          else next.delete('search');
          return next;
        });
      }
      setPage(0);
    },
    [onSearchChange, updateUrlParams],
  );

  const setParam = useCallback(
    (key: string, value: string | null) => {
      updateUrlParams((next) => {
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
        return next;
      });
      setPage(0);
    },
    [updateUrlParams],
  );
  const [breakMode, setBreakMode] = useState<BreakUiMode>('live');
  const [breakFixtures, setBreakFixtures] = useState<{
    stress: SuburbStressRow[];
    radar: AcquisitionRadarItem[];
  } | null>(null);

  const [stressSnapshot, setStressSnapshot] = useState<SuburbStressSnapshot | null>(null);
  const [radarResult, setRadarResult] = useState<AcquisitionRadarResult | null>(null);
  const [radarAuthFallback, setRadarAuthFallback] = useState(false);
  const [stressError, setStressError] = useState<string | null>(null);
  const [radarError, setRadarError] = useState<string | null>(null);

  const [isStressLoading, setIsStressLoading] = useState(true);
  const [isRadarLoading, setIsRadarLoading] = useState(true);

  const [stressRetryNonce, setStressRetryNonce] = useState(0);
  const [radarRetryNonce, setRadarRetryNonce] = useState(0);

  const [page, setPage] = useState(0);
  const PAGE_SIZE = 25;

  useEffect(() => {
    if (!import.meta.env?.DEV) return;
    let active = true;
    void import('@/utils/breakUiFixtures')
      .then((mod) => {
        if (!active) return;
        const initial = mod.readBreakUiMode();
        setBreakMode(initial);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!import.meta.env?.DEV || breakMode === 'live') {
      setBreakFixtures(null);
      return;
    }
    let active = true;
    void import('@/utils/breakUiFixtures')
      .then((mod) => {
        if (!active) return;
        setBreakFixtures({
          stress: mod.getBreakUiStressRows(breakMode) ?? [],
          radar: mod.getBreakUiRadarItems(breakMode) ?? [],
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [breakMode]);

  // Stress 360° loads independently without waiting on authentication state
  useEffect(() => {
    const controller = new AbortController();
    const base = getApiBaseUrl();
    setIsStressLoading(true);
    setStressError(null);

    fetch(
      `${base}/api/suburbs/stress?includeIndustrial=${includeIndustrial ? 'true' : 'false'}&includeSuppressed=true`,
      { signal: controller.signal },
    )
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((json: { data?: SuburbStressSnapshot }) => {
        if (controller.signal.aborted) return;
        setStressSnapshot(json?.data ?? null);
        setIsStressLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setStressError('Suburb valuation roll benchmarks could not be loaded.');
        setIsStressLoading(false);
      });

    return () => controller.abort();
  }, [includeIndustrial, stressRetryNonce]);

  // Acquisition Radar uses dual-mode GET /api/planning/acquisition-radar (Bearer token for full, unauthenticated for public preview)
  useEffect(() => {
    if (!isAuthReady && !user) {
      setIsRadarLoading(true);
      return;
    }

    const controller = new AbortController();
    const base = getApiBaseUrl();
    setIsRadarLoading(true);
    setRadarError(null);
    setRadarAuthFallback(false);

    const fetchPublicPreview = async (): Promise<AcquisitionRadarResult | null> => {
      const res = await fetch(`${base}/api/planning/acquisition-radar`, {
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const payload = (await res.json()) as { data?: AcquisitionRadarResult };
      return payload.data ?? null;
    };

    const run = async () => {
      try {
        if (user && typeof user.getIdToken === 'function') {
          let idToken: string | null = null;
          try {
            idToken = await user.getIdToken();
          } catch {
            idToken = null;
          }

          if (controller.signal.aborted) return;

          if (typeof idToken === 'string' && idToken.trim().length > 0) {
            const response = await fetch(`${base}/api/planning/acquisition-radar`, {
              signal: controller.signal,
              headers: {
                Authorization: `Bearer ${idToken}`,
              },
            });

            if (controller.signal.aborted) return;

            if (response.status === 401) {
              const previewData = await fetchPublicPreview();
              if (controller.signal.aborted) return;
              setRadarAuthFallback(true);
              setRadarResult(previewData);
              setIsRadarLoading(false);
              return;
            }

            if (!response.ok) {
              throw new Error(`HTTP ${response.status}`);
            }

            const payload = (await response.json()) as { data?: AcquisitionRadarResult };
            if (controller.signal.aborted) return;
            setRadarAuthFallback(false);
            setRadarResult(payload.data ?? null);
            setIsRadarLoading(false);
            return;
          }

          // Token retrieval failed or returned empty: fall back cleanly to public preview
          const previewData = await fetchPublicPreview();
          if (controller.signal.aborted) return;
          setRadarAuthFallback(true);
          setRadarResult(previewData);
          setIsRadarLoading(false);
          return;
        }

        const previewData = await fetchPublicPreview();
        if (controller.signal.aborted) return;
        setRadarAuthFallback(false);
        setRadarResult(previewData);
        setIsRadarLoading(false);
      } catch {
        if (controller.signal.aborted) return;
        setRadarError(
          isAuthenticated
            ? 'Live acquisition radar rankings could not be loaded.'
            : 'Acquisition radar preview could not be loaded.',
        );
        setIsRadarLoading(false);
      }
    };

    void run();
    return () => controller.abort();
  }, [user, isAuthReady, isAuthenticated, radarRetryNonce]);

  const handleToggleStressSort = useCallback(
    (column: StressSortKey) => {
      updateUrlParams((next) => {
        const currentCol = parseStressSort(next.get('stressSort'));
        const currentDir = parseSortDir(next.get('stressDir'), 'desc');
        const nextDir: SortDir =
          currentCol === column
            ? currentDir === 'asc'
              ? 'desc'
              : 'asc'
            : column === 'suburb'
              ? 'asc'
              : 'desc';
        next.set('stressSort', column);
        next.set('stressDir', nextDir);
        return next;
      });
      setPage(0);
    },
    [updateUrlParams],
  );

  const handleToggleRadarSort = useCallback(
    (column: RadarSortKey) => {
      updateUrlParams((next) => {
        const currentCol = parseRadarSort(next.get('radarSort'));
        const currentDir = parseSortDir(next.get('radarDir'), 'desc');
        const nextDir: SortDir =
          currentCol === column
            ? currentDir === 'asc'
              ? 'desc'
              : 'asc'
            : column === 'suburb' || column === 'zoningBand'
              ? 'asc'
              : 'desc';
        next.set('radarSort', column);
        next.set('radarDir', nextDir);
        return next;
      });
      setPage(0);
    },
    [updateUrlParams],
  );

  const normalizedSearch = effectiveSearch.trim().toLowerCase();

  const isRadarUnavailable =
    radarResult?.dataStatus === 'upstream-unavailable' && breakMode === 'live';

  const isRadarUnlocked =
    !radarAuthFallback &&
    radarResult !== null &&
    !radarResult.truncatedForPublic &&
    radarResult.maxPerSuburb === null &&
    !isRadarUnavailable;

  const displayedStressRows = useMemo<SuburbStressRow[]>(() => {
    const raw = breakFixtures !== null ? breakFixtures.stress : (stressSnapshot?.rows ?? []);
    const filtered = raw.filter((row) => {
      if (normalizedSearch && !row.suburb.toLowerCase().includes(normalizedSearch)) {
        return false;
      }
      if (stressTierFilter !== 'ALL' && row.stressTier !== stressTierFilter) {
        return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      switch (stressSortBy) {
        case 'suburb':
          return stressSortDir === 'asc'
            ? a.suburb.localeCompare(b.suburb)
            : b.suburb.localeCompare(a.suburb);
        case 'propertyCount':
          return stressSortDir === 'asc'
            ? a.propertyCount - b.propertyCount
            : b.propertyCount - a.propertyCount;
        case 'gv2025MedianZar':
          return compareNullableNumber(
            a.suppressed ? null : a.gv2025MedianZar,
            b.suppressed ? null : b.gv2025MedianZar,
            stressSortDir,
          );
        case 'gvDeltaPct':
          return compareNullableNumber(a.gvDeltaPct, b.gvDeltaPct, stressSortDir);
        case 'c3Per100Properties':
          return compareNullableNumber(
            a.c3Per100Properties,
            b.c3Per100Properties,
            stressSortDir,
          );
        case 'stressScore':
        default: {
          const scoreCmp = compareNullableNumber(a.stressScore, b.stressScore, stressSortDir);
          if (scoreCmp !== 0) return scoreCmp;
          const tierDiff = TIER_RANK[a.stressTier] - TIER_RANK[b.stressTier];
          if (tierDiff !== 0) return stressSortDir === 'asc' ? tierDiff : -tierDiff;
          return b.propertyCount - a.propertyCount;
        }
      }
    });
  }, [breakFixtures, stressSnapshot, normalizedSearch, stressTierFilter, stressSortBy, stressSortDir]);

  const displayedRadarItems = useMemo<AcquisitionRadarItem[]>(() => {
    const raw = breakFixtures !== null ? breakFixtures.radar : (radarResult?.items ?? []);
    const filtered = raw.filter((item) => {
      if (
        normalizedSearch &&
        !item.suburb.toLowerCase().includes(normalizedSearch) &&
        !item.label.toLowerCase().includes(normalizedSearch)
      ) {
        return false;
      }
      if (radarUdzOnly && !item.udzEligible) return false;
      if (radarDisposalOnly && !item.disposalActive) return false;
      if (radarGridFilter !== 'ALL' && item.energizableStatus !== radarGridFilter) return false;
      return true;
    });

    return [...filtered].sort((a, b) => {
      switch (radarSortBy) {
        case 'suburb':
          return radarSortDir === 'asc'
            ? a.suburb.localeCompare(b.suburb)
            : b.suburb.localeCompare(a.suburb);
        case 'zoningBand':
          return radarSortDir === 'asc'
            ? a.zoningBand.localeCompare(b.zoningBand)
            : b.zoningBand.localeCompare(a.zoningBand);
        case 'pipelineCases12m':
          return compareNullableNumber(a.pipelineCases12m, b.pipelineCases12m, radarSortDir);
        case 'substationSpareMva':
          return compareNullableNumber(a.substationSpareMva, b.substationSpareMva, radarSortDir);
        case 'energizableStatus': {
          const diff = GRID_RANK[a.energizableStatus] - GRID_RANK[b.energizableStatus];
          return radarSortDir === 'asc' ? diff : -diff;
        }
        case 'radarScore':
        default:
          return radarSortDir === 'asc'
            ? a.radarScore - b.radarScore
            : b.radarScore - a.radarScore;
      }
    });
  }, [
    breakFixtures,
    radarResult,
    normalizedSearch,
    radarUdzOnly,
    radarDisposalOnly,
    radarGridFilter,
    radarSortBy,
    radarSortDir,
  ]);

  const handleExportCsv = useCallback(() => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    if (activeTab === 'stress') {
      const filters = [
        normalizedSearch ? `search=${effectiveSearch.trim()}` : null,
        stressTierFilter !== 'ALL' ? `tier=${stressTierFilter}` : null,
        includeIndustrial ? 'includeIndustrial=true' : 'includeIndustrial=false',
        `sort=${stressSortBy}:${stressSortDir}`,
      ]
        .filter(Boolean)
        .join('; ');
      const csv = buildStressCsv(displayedStressRows, {
        attribution: stressSnapshot?.attribution,
        provenance: stressSnapshot?.provenance,
        filterSummary: filters,
      });
      exportCsvFile(csv, `capewise-suburb-stress-${dateStamp}.csv`);
    } else {
      const filters = [
        normalizedSearch ? `search=${effectiveSearch.trim()}` : null,
        radarUdzOnly ? 'udz=true' : null,
        radarDisposalOnly ? 'disposal=true' : null,
        radarGridFilter !== 'ALL' ? `grid=${radarGridFilter}` : null,
        `sort=${radarSortBy}:${radarSortDir}`,
      ]
        .filter(Boolean)
        .join('; ');
      const csv = buildRadarCsv(displayedRadarItems, {
        dataStatus: radarResult?.dataStatus,
        disclaimer: radarResult?.disclaimer,
        filterSummary: filters,
      });
      exportCsvFile(csv, `capewise-acquisition-radar-${dateStamp}.csv`);
    }
  }, [
    activeTab,
    displayedStressRows,
    displayedRadarItems,
    normalizedSearch,
    effectiveSearch,
    stressTierFilter,
    includeIndustrial,
    stressSortBy,
    stressSortDir,
    stressSnapshot,
    radarUdzOnly,
    radarDisposalOnly,
    radarGridFilter,
    radarSortBy,
    radarSortDir,
    radarResult,
  ]);

  const isTruncatedForPublic =
    breakFixtures === null && Boolean(radarResult?.truncatedForPublic);

  const lockedTeasers = useMemo<AcquisitionRadarLockedTeaser[]>(() => {
    if (!isTruncatedForPublic) return [];
    return radarResult?.lockedTeasers ?? [];
  }, [isTruncatedForPublic, radarResult]);

  const lockedCount = useMemo<number>(() => {
    if (!isTruncatedForPublic) return 0;
    return Math.max(
      radarResult?.lockedCount ?? lockedTeasers.length,
      radarResult ? Math.max(0, radarResult.totalMatched - radarResult.items.length) : 0,
    );
  }, [isTruncatedForPublic, radarResult, lockedTeasers.length]);

  const radarReturnTo = useMemo(() => {
    const next = new URLSearchParams(urlParams);
    next.set('tab', 'radar');
    return `/app/suburbs?${next.toString()}`;
  }, [urlParams]);

  const signUpHref = useMemo(
    () =>
      buildAuthRouteUrl('/sign-up', {
        returnTo: radarReturnTo,
        source: 'acquisition_radar',
      }),
    [radarReturnTo],
  );

  const signInHref = useMemo(
    () =>
      buildAuthRouteUrl('/sign-in', {
        returnTo: radarReturnTo,
        source: 'acquisition_radar',
      }),
    [radarReturnTo],
  );

  const activeLoading = activeTab === 'stress' ? isStressLoading : isRadarLoading;
  const activeError = activeTab === 'stress' ? stressError : radarError;
  const activeTotal =
    activeTab === 'stress' ? displayedStressRows.length : displayedRadarItems.length;
  const maxPage = Math.max(0, Math.ceil(activeTotal / PAGE_SIZE) - 1);
  const safePage = Math.min(page, maxPage);
  const pagedStressRows = displayedStressRows.slice(
    safePage * PAGE_SIZE,
    (safePage + 1) * PAGE_SIZE,
  );
  const pagedRadarItems = displayedRadarItems.slice(
    safePage * PAGE_SIZE,
    (safePage + 1) * PAGE_SIZE,
  );
  const showLockedRows =
    isTruncatedForPublic &&
    safePage === maxPage &&
    (lockedTeasers.length > 0 || lockedCount > 0);

  const renderSortIcon = (isActive: boolean, dir: SortDir) => {
    if (!isActive) return <ArrowUpDown className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />;
    return dir === 'asc' ? (
      <ArrowUp className="h-3 w-3 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
    ) : (
      <ArrowDown className="h-3 w-3 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
    );
  };

  return (
    <section
      aria-label="Infrastructure Stress and Acquisition Radar"
      className="rounded-xl border border-border-default bg-elevated overflow-hidden"
    >
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-default px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-fg-primary">
            Suburb Infrastructure Stress &amp; Acquisition Radar
          </h2>
          <p className="text-xs text-fg-secondary">
            Sample floor n &ge; 200 · small samples (n &lt; 5) suppressed · industrial bulk quarantined
          </p>
        </div>

        <div
          className="inline-flex rounded-lg border border-border-default bg-muted p-0.5 shrink-0"
          role="tablist"
          aria-label="Intelligence views"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'stress'}
            onClick={() => setParam('tab', 'stress')}
            className={cn(
              'min-h-[44px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer',
              FOCUS_RING,
              activeTab === 'stress'
                ? 'bg-primary-fill text-fg-on-primary'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Stress 360°</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'radar'}
            onClick={() => setParam('tab', 'radar')}
            className={cn(
              'min-h-[44px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer',
              FOCUS_RING,
              activeTab === 'radar'
                ? 'bg-primary-fill text-fg-on-primary'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <TrendingUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Acquisition Radar</span>
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      {activeTab === 'stress' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-muted/60 border-b border-border-default text-xs text-fg-secondary">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="h-3.5 w-3.5 text-fg-secondary pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={effectiveSearch}
                onChange={(e) => handleSearchInputChange(e.target.value)}
                placeholder="Filter suburbs..."
                aria-label="Filter suburbs across stress and valuation tables"
                className={cn(
                  'min-h-[44px] pl-8 pr-3 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary placeholder:text-fg-secondary w-48 sm:w-56',
                  FOCUS_RING,
                )}
              />
            </div>

            <select
              aria-label="Filter by stress tier"
              value={stressTierFilter}
              onChange={(e) =>
                setParam('stressTier', e.target.value === 'ALL' ? null : e.target.value)
              }
              className={cn(
                'min-h-[44px] px-3 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary cursor-pointer',
                FOCUS_RING,
              )}
            >
              <option value="ALL">All stress tiers</option>
              <option value="HIGH">High stress</option>
              <option value="ELEVATED">Elevated stress</option>
              <option value="MODERATE">Moderate stress</option>
              <option value="LOW">Low stress</option>
              <option value="UNSCORED">Unscored (pending C3/arrears)</option>
              <option value="SUPPRESSED">Suppressed (n &lt; 5)</option>
              <option value="QUARANTINED">Quarantined industrial</option>
            </select>

            <label
              className={cn(
                'inline-flex min-h-[44px] px-2 items-center gap-2 cursor-pointer text-fg-primary rounded-lg',
                FOCUS_RING,
              )}
            >
              <input
                type="checkbox"
                checked={includeIndustrial}
                onChange={(e) =>
                  setParam('includeIndustrial', e.target.checked ? 'true' : null)
                }
                className={cn('h-5 w-5 rounded border-border-control', FOCUS_RING)}
              />
              <span>Include quarantined industrial bulk suburbs</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className="tabular-nums">
              Showing {pluralize(displayedStressRows.length, 'suburb', 'suburbs')}
              {stressSnapshot ? ` · ${stressSnapshot.quarantinedCount} industrial quarantined` : ''}
            </span>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={displayedStressRows.length === 0}
              className={cn(
                'inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-lg border border-border-control bg-elevated text-xs font-medium text-fg-primary hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors',
                FOCUS_RING,
              )}
            >
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>
      )}

      {activeTab === 'radar' && (
        <div className="space-y-2 px-4 py-2.5 bg-muted/60 border-b border-border-default text-xs text-fg-secondary">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {isRadarLoading && user && !radarAuthFallback && radarResult === null ? (
              <span className="inline-flex items-center gap-1.5 text-fg-secondary">
                <span>Loading Acquisition Radar…</span>
              </span>
            ) : isRadarUnavailable ? (
              <span className="inline-flex items-center gap-1.5 min-w-0 whitespace-normal break-words">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Live cross-layer municipal joins not yet active</span>
              </span>
            ) : isRadarUnlocked ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-fg-primary">
                <Unlock className="h-3.5 w-3.5 shrink-0 text-state-success" aria-hidden="true" />
                <span>Full Acquisition Radar unlocked</span>
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-3 min-w-0">
                <span className="inline-flex items-center gap-1.5 min-w-0 whitespace-normal break-words">
                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {radarAuthFallback
                      ? lockedCount > 0
                        ? `Session expired — showing public preview (${pluralize(lockedCount, 'more signal', 'more signals')} locked). Sign in to unlock all rankings.`
                        : 'Session expired — showing public preview. Sign in to unlock full rankings.'
                      : lockedCount > 0
                        ? `Public preview: top 3 opportunity pockets per suburb · ${pluralize(lockedCount, 'more signal', 'more signals')} locked`
                        : 'Public preview: top 3 opportunity pockets per suburb · Sign in for full rankings'}
                  </span>
                </span>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <SafeRouterLink
                    to={signUpHref}
                    className={cn(
                      'inline-flex items-center justify-center min-h-[44px] px-3.5 py-2 rounded-lg bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover text-xs font-medium transition-colors',
                      FOCUS_RING,
                    )}
                  >
                    Sign up to unlock
                  </SafeRouterLink>
                  <SafeRouterLink
                    to={signInHref}
                    className={cn(
                      'inline-flex items-center justify-center min-h-[44px] px-3.5 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary hover:bg-muted text-xs font-medium transition-colors',
                      FOCUS_RING,
                    )}
                  >
                    Sign in
                  </SafeRouterLink>
                </div>
              </div>
            )}

            <div className="flex items-center gap-3 shrink-0">
              <span className="tabular-nums">
                {pluralize(displayedRadarItems.length, 'signal', 'signals')}
              </span>
              {!isRadarUnavailable && (
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={displayedRadarItems.length === 0}
                  className={cn(
                    'inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-lg border border-border-control bg-elevated text-xs font-medium text-fg-primary hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors',
                    FOCUS_RING,
                  )}
                >
                  <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Export CSV</span>
                </button>
              )}
            </div>
          </div>

          {!isRadarUnavailable && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search
                  className="h-3.5 w-3.5 text-fg-secondary pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={effectiveSearch}
                  onChange={(e) => handleSearchInputChange(e.target.value)}
                  placeholder="Filter radar precincts..."
                  aria-label="Filter radar precincts and suburbs"
                  className={cn(
                    'min-h-[44px] pl-8 pr-3 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary placeholder:text-fg-secondary w-48 sm:w-56',
                    FOCUS_RING,
                  )}
                />
              </div>

              <button
                type="button"
                aria-pressed={radarUdzOnly}
                onClick={() => setParam('radarUdz', radarUdzOnly ? null : 'true')}
                className={cn(
                  'min-h-[44px] px-3 rounded-lg border text-xs font-medium cursor-pointer transition-colors',
                  FOCUS_RING,
                  radarUdzOnly
                    ? 'bg-state-info-bg text-state-info border-state-info-border'
                    : 'bg-elevated text-fg-primary border-border-control hover:bg-muted',
                )}
              >
                UDZ Eligible
              </button>

              <button
                type="button"
                aria-pressed={radarDisposalOnly}
                onClick={() => setParam('radarDisposal', radarDisposalOnly ? null : 'true')}
                className={cn(
                  'min-h-[44px] px-3 rounded-lg border text-xs font-medium cursor-pointer transition-colors',
                  FOCUS_RING,
                  radarDisposalOnly
                    ? 'bg-state-success-bg text-state-success border-state-success-border'
                    : 'bg-elevated text-fg-primary border-border-control hover:bg-muted',
                )}
              >
                City Disposal
              </button>

              <select
                aria-label="Filter by grid status"
                value={radarGridFilter}
                onChange={(e) =>
                  setParam('radarGrid', e.target.value === 'ALL' ? null : e.target.value)
                }
                className={cn(
                  'min-h-[44px] px-3 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary cursor-pointer',
                  FOCUS_RING,
                )}
              >
                <option value="ALL">All grid statuses</option>
                <option value="ENERGIZABLE">Energizable</option>
                <option value="CONSTRAINED">Constrained</option>
                <option value="UNVERIFIED">Unverified</option>
              </select>
            </div>
          )}

          {radarResult?.dataStatus === 'partial' && breakMode === 'live' && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-state-warning-border bg-state-warning-bg px-3 py-2 text-state-warning"
            >
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Partial live join: one or more City of Cape Town enrichment layers were temporarily unavailable. Missing fields are left unverified with no fallback figures.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Body */}
      <div className="overflow-x-auto">
        {activeLoading && breakMode === 'live' ? (
          <div className="p-4 space-y-2" role="status" aria-busy="true" aria-label="Loading suburb benchmarks">
            {Array.from({ length: 5 }, (_, idx) => (
              <div key={idx} className="h-9 w-full rounded bg-muted animate-pulse" />
            ))}
          </div>
        ) : activeError && breakMode === 'live' ? (
          <div
            className="p-6 text-xs text-state-error flex flex-wrap items-center justify-between gap-3"
            role="alert"
          >
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{activeError}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                if (activeTab === 'stress') {
                  setStressRetryNonce((n) => n + 1);
                } else {
                  setRadarRetryNonce((n) => n + 1);
                }
              }}
              className={cn(
                'inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-lg border border-state-error-border bg-state-error-bg text-state-error font-medium cursor-pointer hover:opacity-90 transition-opacity',
                FOCUS_RING,
              )}
            >
              <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : activeTab === 'stress' ? (
          stressSnapshot?.provenance === 'upstream-unavailable' && breakMode === 'live' ? (
            <div
              className="p-6 text-xs text-state-warning flex flex-wrap items-center justify-between gap-3 bg-state-warning-bg"
              role="status"
            >
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Live City of Cape Town valuation roll service is temporarily unavailable
                  {stressSnapshot.unavailableReason ? ` (${stressSnapshot.unavailableReason})` : ''}.
                  No fallback estimates are shown.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setStressRetryNonce((n) => n + 1)}
                className={cn(
                  'inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-lg border border-state-warning-border bg-elevated text-state-warning font-medium cursor-pointer',
                  FOCUS_RING,
                )}
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : pagedStressRows.length === 0 ? (
            <div className="p-6 text-xs text-fg-secondary">
              No suburbs match the current sample floor and filter criteria.
            </div>
          ) : (
            <table
              aria-label="Suburb infrastructure stress benchmarks"
              className="w-full text-left border-collapse text-xs"
            >
              <thead>
                <tr className="border-b border-border-default bg-muted text-fg-secondary uppercase tracking-wider text-[10px]">
                  <th
                    scope="col"
                    aria-sort={
                      stressSortBy === 'suburb'
                        ? stressSortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                    className="py-1 px-4 font-semibold"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleStressSort('suburb')}
                      className={cn(
                        'inline-flex items-center gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded',
                        FOCUS_RING,
                      )}
                    >
                      <span>Suburb</span>
                      {renderSortIcon(stressSortBy === 'suburb', stressSortDir)}
                    </button>
                  </th>
                  <th
                    scope="col"
                    aria-sort={
                      stressSortBy === 'propertyCount'
                        ? stressSortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                    className="py-1 px-3 font-semibold text-right"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleStressSort('propertyCount')}
                      className={cn(
                        'inline-flex items-center justify-end gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded ml-auto',
                        FOCUS_RING,
                      )}
                    >
                      <span>Properties</span>
                      {renderSortIcon(stressSortBy === 'propertyCount', stressSortDir)}
                    </button>
                  </th>
                  <th
                    scope="col"
                    aria-sort={
                      stressSortBy === 'gv2025MedianZar'
                        ? stressSortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                    className="py-1 px-3 font-semibold text-right"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleStressSort('gv2025MedianZar')}
                      className={cn(
                        'inline-flex items-center justify-end gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded ml-auto',
                        FOCUS_RING,
                      )}
                    >
                      <span>GV2025 Median</span>
                      {renderSortIcon(stressSortBy === 'gv2025MedianZar', stressSortDir)}
                    </button>
                  </th>
                  <th
                    scope="col"
                    aria-sort={
                      stressSortBy === 'gvDeltaPct'
                        ? stressSortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                    className="py-1 px-3 font-semibold text-right"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleStressSort('gvDeltaPct')}
                      className={cn(
                        'inline-flex items-center justify-end gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded ml-auto',
                        FOCUS_RING,
                      )}
                    >
                      <span>GV Delta</span>
                      {renderSortIcon(stressSortBy === 'gvDeltaPct', stressSortDir)}
                    </button>
                  </th>
                  <th
                    scope="col"
                    aria-sort={
                      stressSortBy === 'c3Per100Properties'
                        ? stressSortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                    className="py-1 px-3 font-semibold text-right"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleStressSort('c3Per100Properties')}
                      className={cn(
                        'inline-flex items-center justify-end gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded ml-auto',
                        FOCUS_RING,
                      )}
                    >
                      <span>C3 / 100</span>
                      {renderSortIcon(stressSortBy === 'c3Per100Properties', stressSortDir)}
                    </button>
                  </th>
                  <th
                    scope="col"
                    aria-sort={
                      stressSortBy === 'stressScore'
                        ? stressSortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                    className="py-1 px-3 font-semibold text-right"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleStressSort('stressScore')}
                      className={cn(
                        'inline-flex items-center justify-end gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded ml-auto',
                        FOCUS_RING,
                      )}
                    >
                      <span>Stress</span>
                      {renderSortIcon(stressSortBy === 'stressScore', stressSortDir)}
                    </button>
                  </th>
                  <th scope="col" className="py-2.5 px-4 font-semibold text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-default">
                {pagedStressRows.map((row) => {
                  const areaHref = buildAreaDetailPath(row.suburb);
                  const mapHref = buildAreaMapPath(row.suburb);
                  return (
                    <tr key={row.suburb} className="hover:bg-muted/40 transition-colors">
                      <td className="py-1.5 px-4 max-w-[280px]">
                        <SafeRouterLink
                          to={areaHref}
                          title={row.suburb}
                          className={cn(
                            'inline-flex items-center gap-1.5 min-h-[44px] py-2 font-medium text-primary-700 dark:text-primary-400 hover:text-primary-800 dark:hover:text-primary-300 hover:underline rounded-md max-w-full',
                            FOCUS_RING,
                          )}
                        >
                          <span className="truncate">{row.suburb}</span>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
                        </SafeRouterLink>
                        {row.suppressed && (
                          <span className="block -mt-1 pb-1 text-[10px] text-state-warning whitespace-nowrap">
                            Suppressed (n &lt; 5)
                          </span>
                        )}
                        {row.industrialQuarantined && (
                          <span className="block -mt-1 pb-1 text-[10px] text-fg-secondary whitespace-nowrap">
                            Industrial bulk quarantined
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                        {row.propertyCount.toLocaleString('en-ZA')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                        {row.suppressed ? '—' : formatZar(row.gv2025MedianZar)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                        {row.gvDeltaPct === null
                          ? '—'
                          : `${row.gvDeltaPct >= 0 ? '+' : ''}${row.gvDeltaPct.toFixed(1)}%`}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                        {row.c3Per100Properties === null ? '—' : row.c3Per100Properties.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <span
                          className={cn(
                            'inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold border tabular-nums',
                            row.stressTier === 'UNSCORED'
                              ? 'bg-muted text-fg-secondary border-border-control'
                              : row.stressTier === 'HIGH'
                                ? 'bg-state-error-bg text-state-error border-state-error-border'
                                : row.stressTier === 'ELEVATED' || row.stressTier === 'SUPPRESSED'
                                  ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
                                  : 'bg-muted text-fg-secondary border-border-control',
                          )}
                        >
                          {row.stressScore !== null
                            ? `${row.stressScore} · ${row.stressTier}`
                            : row.stressTier}
                        </span>
                      </td>
                      <td className="py-1.5 px-4 text-right whitespace-nowrap">
                        <SafeRouterLink
                          to={mapHref}
                          aria-label={`View on map: ${row.suburb}`}
                          className={cn(
                            'inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-medium text-fg-secondary hover:bg-muted hover:text-primary-700 dark:hover:text-primary-300 transition-colors',
                            FOCUS_RING,
                          )}
                        >
                          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>View on map</span>
                        </SafeRouterLink>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        ) : radarResult?.dataStatus === 'upstream-unavailable' && breakMode === 'live' ? (
          <div
            className="p-6 text-xs text-state-warning flex flex-wrap items-center justify-between gap-3 bg-state-warning-bg"
            role="status"
          >
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Acquisition Radar is currently unavailable
                {radarResult.unavailableReason ? ` (${radarResult.unavailableReason})` : ''} —{' '}
                {radarResult.disclaimer ||
                  'live City of Cape Town valuation roll, development pipeline, SARS Section 13quat UDZ, property disposal, and substation capacity records could not be joined. No fallback rankings are shown.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setRadarRetryNonce((n) => n + 1)}
              className={cn(
                'inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-lg border border-state-warning-border bg-elevated text-state-warning font-medium cursor-pointer',
                FOCUS_RING,
              )}
            >
              <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : pagedRadarItems.length === 0 ? (
          <div className="p-6 text-xs text-fg-secondary">
            No acquisition or disposal radar signals match the current filter.
          </div>
        ) : (
          <table
            aria-label="Acquisition and disposal radar opportunities"
            className="w-full text-left border-collapse text-xs"
          >
            <thead>
              <tr className="border-b border-border-default bg-muted text-fg-secondary uppercase tracking-wider text-[10px]">
                <th
                  scope="col"
                  aria-sort={
                    radarSortBy === 'suburb'
                      ? radarSortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-1 px-4 font-semibold"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleRadarSort('suburb')}
                    className={cn(
                      'inline-flex items-center gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded',
                      FOCUS_RING,
                    )}
                  >
                    <span>Precinct / Suburb</span>
                    {renderSortIcon(radarSortBy === 'suburb', radarSortDir)}
                  </button>
                </th>
                <th
                  scope="col"
                  aria-sort={
                    radarSortBy === 'zoningBand'
                      ? radarSortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-1 px-3 font-semibold"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleRadarSort('zoningBand')}
                    className={cn(
                      'inline-flex items-center gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded',
                      FOCUS_RING,
                    )}
                  >
                    <span>Zone</span>
                    {renderSortIcon(radarSortBy === 'zoningBand', radarSortDir)}
                  </button>
                </th>
                <th
                  scope="col"
                  aria-sort={
                    radarSortBy === 'pipelineCases12m'
                      ? radarSortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-1 px-3 font-semibold text-right"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleRadarSort('pipelineCases12m')}
                    className={cn(
                      'inline-flex items-center justify-end gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded ml-auto',
                      FOCUS_RING,
                    )}
                  >
                    <span>Pipeline 12m</span>
                    {renderSortIcon(radarSortBy === 'pipelineCases12m', radarSortDir)}
                  </button>
                </th>
                <th
                  scope="col"
                  aria-sort={
                    radarSortBy === 'substationSpareMva'
                      ? radarSortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-1 px-3 font-semibold text-right"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleRadarSort('substationSpareMva')}
                    className={cn(
                      'inline-flex items-center justify-end gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded ml-auto',
                      FOCUS_RING,
                    )}
                  >
                    <span>Spare MVA</span>
                    {renderSortIcon(radarSortBy === 'substationSpareMva', radarSortDir)}
                  </button>
                </th>
                <th
                  scope="col"
                  aria-sort={
                    radarSortBy === 'energizableStatus'
                      ? radarSortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-1 px-3 font-semibold"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleRadarSort('energizableStatus')}
                    className={cn(
                      'inline-flex items-center gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded',
                      FOCUS_RING,
                    )}
                  >
                    <span>Grid Status</span>
                    {renderSortIcon(radarSortBy === 'energizableStatus', radarSortDir)}
                  </button>
                </th>
                <th
                  scope="col"
                  aria-sort={
                    radarSortBy === 'radarScore'
                      ? radarSortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-1 px-3 font-semibold text-right"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleRadarSort('radarScore')}
                    className={cn(
                      'inline-flex items-center justify-end gap-1 min-h-[44px] uppercase tracking-wider font-semibold text-fg-secondary hover:text-fg-primary cursor-pointer rounded ml-auto',
                      FOCUS_RING,
                    )}
                  >
                    <span>Score</span>
                    {renderSortIcon(radarSortBy === 'radarScore', radarSortDir)}
                  </button>
                </th>
                <th scope="col" className="py-2.5 px-4 font-semibold text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {pagedRadarItems.map((item) => {
                const areaHref = buildAreaDetailPath(item.suburb);
                const mapHref = buildAreaMapPath(item.suburb);
                return (
                  <tr key={item.id} className="hover:bg-muted/40 transition-colors">
                    <td className="py-1.5 px-4 max-w-[300px]">
                      <div className="font-medium text-fg-primary truncate pt-1" title={item.label}>
                        {item.label}
                      </div>
                      <div className="text-[11px] text-fg-secondary flex flex-wrap items-center gap-1.5">
                        <SafeRouterLink
                          to={areaHref}
                          className={cn(
                            'inline-flex items-center gap-1 min-h-[44px] py-2 font-medium text-primary-700 dark:text-primary-400 hover:text-primary-800 dark:hover:text-primary-300 hover:underline rounded-md',
                            FOCUS_RING,
                          )}
                        >
                          <span>{item.suburb}</span>
                          <ArrowUpRight className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                        </SafeRouterLink>
                        {item.udzEligible && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-state-info-bg text-state-info border border-state-info-border whitespace-nowrap">
                            SARS Section 13quat UDZ
                          </span>
                        )}
                        {item.disposalActive && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-state-success-bg text-state-success border border-state-success-border whitespace-nowrap">
                            City Disposal
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-fg-primary whitespace-nowrap">
                      {item.zoningBand}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                      {item.pipelineCases12m === null
                        ? '—'
                        : item.pipelineCases12m.toLocaleString('en-ZA')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                      {item.substationSpareMva === null
                        ? '—'
                        : `${item.substationSpareMva.toFixed(1)} MVA`}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={cn(
                          'inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold border',
                          item.energizableStatus === 'ENERGIZABLE'
                            ? 'bg-state-success-bg text-state-success border-state-success-border'
                            : item.energizableStatus === 'CONSTRAINED'
                              ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
                              : 'bg-muted text-fg-secondary border-border-control',
                        )}
                      >
                        {item.energizableStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-fg-primary">
                      {item.radarScore}
                    </td>
                    <td className="py-1.5 px-4 text-right whitespace-nowrap">
                      <SafeRouterLink
                        to={mapHref}
                        aria-label={`View on map: ${item.suburb}`}
                        className={cn(
                          'inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-medium text-fg-secondary hover:bg-muted hover:text-primary-700 dark:hover:text-primary-300 transition-colors',
                          FOCUS_RING,
                        )}
                      >
                        <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>View on map</span>
                      </SafeRouterLink>
                    </td>
                  </tr>
                );
              })}
              {showLockedRows &&
                lockedTeasers.map((teaser, index) => (
                  <tr
                    key={`locked-${teaser.suburb}-${teaser.zoningBand}-${index}`}
                    data-locked-teaser="true"
                    className="bg-muted/30 select-none"
                  >
                    <td className="py-2.5 px-4 max-w-[300px]">
                      <div
                        aria-hidden="true"
                        className="font-medium text-fg-secondary blur-[4px] select-none pointer-events-none truncate"
                      >
                        Locked opportunity precinct
                      </div>
                      <div className="text-[11px] text-fg-secondary flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className="font-medium text-fg-primary">{teaser.suburb}</span>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-muted text-fg-secondary border border-border-control whitespace-nowrap">
                          <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>Locked</span>
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-fg-secondary whitespace-nowrap">
                      {teaser.zoningBand}
                    </td>
                    <td
                      aria-hidden="true"
                      className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-secondary"
                    >
                      <span className="inline-block blur-[4px] select-none pointer-events-none">
                        •••
                      </span>
                    </td>
                    <td
                      aria-hidden="true"
                      className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-secondary"
                    >
                      <span className="inline-block blur-[4px] select-none pointer-events-none">
                        ••.• MVA
                      </span>
                    </td>
                    <td aria-hidden="true" className="py-2.5 px-3 whitespace-nowrap">
                      <span className="inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold border bg-muted text-fg-secondary border-border-control blur-[4px] select-none pointer-events-none">
                        LOCKED
                      </span>
                    </td>
                    <td
                      aria-hidden="true"
                      className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-fg-secondary"
                    >
                      <span className="inline-block blur-[4px] select-none pointer-events-none">
                        ••
                      </span>
                    </td>
                    <td
                      aria-hidden="true"
                      className="py-2.5 px-4 text-right text-fg-secondary whitespace-nowrap"
                    >
                      <span className="inline-block blur-[4px] select-none pointer-events-none">
                        —
                      </span>
                    </td>
                  </tr>
                ))}
              {showLockedRows && (
                <tr data-radar-unlock-cta="true" className="bg-muted/50">
                  <td colSpan={7} className="py-3 px-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0 text-xs text-fg-primary">
                        <Lock
                          className="h-4 w-4 shrink-0 text-primary-700 dark:text-primary-400"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 whitespace-normal break-words">
                          {pluralize(lockedCount, 'additional precinct is', 'additional precincts are')}{' '}
                          locked in public preview. Create a free account to unlock full scores,
                          pipeline counts, and substation headroom.
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <SafeRouterLink
                          to={signUpHref}
                          className={cn(
                            'inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-lg bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover text-xs font-semibold transition-colors',
                            FOCUS_RING,
                          )}
                        >
                          Create free account
                        </SafeRouterLink>
                        <SafeRouterLink
                          to={signInHref}
                          className={cn(
                            'inline-flex items-center justify-center min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-medium text-fg-primary hover:bg-muted transition-colors',
                            FOCUS_RING,
                          )}
                        >
                          Sign in
                        </SafeRouterLink>
                      </div>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination when > PAGE_SIZE */}
      {maxPage > 0 && (
        <div className="flex items-center justify-between gap-2 px-4 py-2 border-t border-border-default text-xs text-fg-secondary">
          <span className="tabular-nums">
            Page {safePage + 1} of {maxPage + 1}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className={cn(
                'min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary disabled:opacity-40 cursor-pointer',
                FOCUS_RING,
              )}
            >
              Prev
            </button>
            <button
              type="button"
              disabled={safePage >= maxPage}
              onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
              className={cn(
                'min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary disabled:opacity-40 cursor-pointer',
                FOCUS_RING,
              )}
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Attribution Footer */}
      <div className="px-4 py-2.5 border-t border-border-default text-[10px] text-fg-secondary leading-relaxed">
        {activeTab === 'stress'
          ? 'Source: Live City of Cape Town Open Data Portal (Valuations_Suburbs_for_2022_and_2025, Policy 27781 v3). 2024 Household Survey microdata excluded. C3 service request and municipal arrears stress scoring awaits live joins; suburbs display UNSCORED until those feeds are connected. No fabricated fallback figures are shown during upstream outages.'
          : (radarResult?.disclaimer ??
            'Live cross-layer screening built from City of Cape Town Open Data Portal valuation roll (GV2022-GV2025), municipal property disposals, and development pipeline records, plus indicative SARS Section 13quat UDZ zones. Substation spare capacity is marked UNVERIFIED when live feeder capacity data is absent. No Deeds Office title or ownership data is implied.')}
      </div>

      {/* Dev-only break-ui toggle (completely tree-shaken in production builds) */}
      {Boolean(import.meta.env?.DEV) && (
        <div
          className="fixed bottom-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1 rounded-full border border-border-control bg-elevated px-2 py-1 shadow-sm text-[11px]"
          role="group"
          aria-label="Dev break-ui data mode"
        >
          {BREAK_MODES.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setBreakMode(m);
                setPage(0);
              }}
              className={cn(
                'min-h-[44px] px-3 py-1 rounded-full cursor-pointer font-medium',
                FOCUS_RING,
                breakMode === m
                  ? 'bg-primary-fill text-fg-on-primary'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              {m}
            </button>
          ))}
        </div>
      )}
    </section>
  );
};

const RouterSearchParamsBridge: React.FC<SuburbStressAndRadarPanelProps> = (props) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const update = useCallback(
    (updater: (prev: URLSearchParams) => URLSearchParams) => {
      setSearchParams((prev) => updater(new URLSearchParams(prev)), { replace: true });
    },
    [setSearchParams],
  );
  return (
    <SuburbStressAndRadarPanelInner
      {...props}
      urlParams={searchParams}
      updateUrlParams={update}
    />
  );
};

const LocalSearchParamsBridge: React.FC<SuburbStressAndRadarPanelProps> = (props) => {
  const [params, setParams] = useState<URLSearchParams>(() =>
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams(),
  );
  const update = useCallback((updater: (prev: URLSearchParams) => URLSearchParams) => {
    setParams((prev) => updater(new URLSearchParams(prev)));
  }, []);
  return (
    <SuburbStressAndRadarPanelInner
      {...props}
      urlParams={params}
      updateUrlParams={update}
    />
  );
};

export const SuburbStressAndRadarPanel: React.FC<SuburbStressAndRadarPanelProps> = (props) => {
  const inRouter = useInRouterContext();
  return inRouter ? (
    <RouterSearchParamsBridge {...props} />
  ) : (
    <LocalSearchParamsBridge {...props} />
  );
};
