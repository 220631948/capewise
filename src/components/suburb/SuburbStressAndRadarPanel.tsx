/**
 * ============================================================
 * FILE: src/components/suburb/SuburbStressAndRadarPanel.tsx
 * PURPOSE:
 *   Quiet, semantic-token-only dual-tab intelligence panel mounted in
 *   SuburbIndexPage (/app/suburbs):
 *   1) Suburb & Infrastructure Stress 360° (n >= 200 floor, n < 5 suppression,
 *      industrial bulk quarantine).
 *   2) Acquisition & Disposal Radar ("Paper Bulk vs Energizable Bulk", public
 *      top-3 per suburb preview for guests; uncapped ranked list for signed-in
 *      users via GET /api/planning/acquisition-radar).
 *   Supports dev-only `?data=worst|empty|one|1000` break-ui stress harness
 *   strictly gated behind `import.meta.env.DEV`.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Decoupled Stress 360° and Acquisition Radar fetch/loading/error/retry
 *     lifecycles, wired searchQuery forwarding and Radar suburb filtering with Clear search,
 *     mapped raw unavailableReason codes to plain-language copy with 44px Retry controls,
 *     and rewrote internal/statistical jargon into plain user-facing language.
 *   - 2026-12-31: Connected Acquisition Radar to dual-mode GET /api/planning/acquisition-radar
 *     with Bearer token auth via useOptionalAuth(), auth-readiness guard, 401/token fallback
 *     to public preview, ?tab=radar URL sync, blurred locked teaser rows + tab-preserving
 *     Sign-Up/Sign-In CTAs, unlocked status label, and router-safe /app/areas/:slug +
 *     /app/map?allotmentArea=... drill-down links in both tables.
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillars 1 & 4.
 *   - 2026-12-30: Handled HTTP 503 upstream-unavailable snapshots cleanly,
 *     added explicit C3/100 unavailable indicator and feed provenance pills.
 *   - 2026-12-31: Render fail-closed unavailable banner when Acquisition Radar
 *     is upstream-unavailable, fix SARS Section 13quat UDZ spelling, render
 *     neutral UNSCORED stress badges, and update attribution footers.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Link, useInRouterContext, useSearchParams, type SetURLSearchParams } from 'react-router';
import { ShieldAlert, TrendingUp, Activity, Lock, Unlock, RefreshCw, X, ArrowUpRight, MapPin } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { getApiBaseUrl } from '@/utils/apiConfig';
import { buildAreaDetailPath, buildAreaMapPath } from '@/utils/areaSlug';
import { formatZar } from '@/utils/formatters';
import { buildAuthRouteUrl } from '@/utils/returnPath';
import type { SuburbStressRow, SuburbStressSnapshot } from '@/services/suburbStressService';
import type {
  AcquisitionRadarItem,
  AcquisitionRadarLockedTeaser,
  AcquisitionRadarResult,
} from '@/services/planning/acquisitionRadarService';
import type { BreakUiMode } from '@/utils/breakUiFixtures';

const BREAK_MODES: ReadonlyArray<BreakUiMode> = ['live', 'worst', 'empty', 'one', '1000'];

export interface SuburbStressAndRadarPanelProps {
  searchQuery?: string;
  onClearSearch?: () => void;
}

/**
 * Maps backend `unavailableReason` codes from `suburbStressService` into
 * plain user-facing sentences without exposing raw status or error identifiers.
 */
export function formatStressUnavailableReason(reason: string | null | undefined): string {
  if (!reason) {
    return 'The City of Cape Town valuation service is temporarily unavailable.';
  }
  const normalized = reason.trim().toLowerCase();
  if (normalized === 'timeout') {
    return 'The City of Cape Town valuation service took too long to respond.';
  }
  if (normalized === 'empty_upstream') {
    return 'The City of Cape Town valuation service returned no suburb records.';
  }
  if (normalized.startsWith('http_')) {
    return 'The City of Cape Town valuation service returned an unexpected server response.';
  }
  if (normalized.startsWith('arcgis_error_')) {
    return 'The City of Cape Town valuation service reported a temporary data error.';
  }
  if (normalized === 'upstream_error') {
    return 'The City of Cape Town valuation service could not be reached right now.';
  }
  return 'The City of Cape Town valuation service is temporarily unavailable.';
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

function pluralize(count: number, singular: string, plural: string): string {
  return `${count.toLocaleString('en-ZA')} ${count === 1 ? singular : plural}`;
}

function readTabFromSearchParams(params: URLSearchParams | null): 'stress' | 'radar' {
  const raw = params?.get('tab')?.trim().toLowerCase();
  return raw === 'radar' ? 'radar' : 'stress';
}

interface PanelInnerProps extends SuburbStressAndRadarPanelProps {
  searchParams: URLSearchParams | null;
  setSearchParams?: SetURLSearchParams;
}

const SuburbStressAndRadarPanelInner: React.FC<PanelInnerProps> = ({
  searchParams,
  setSearchParams,
  searchQuery = '',
  onClearSearch,
}) => {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const isAuthReady = auth ? auth.isAuthReady : true;
  const normalizedSearch = searchQuery.trim();
  const urlTab = readTabFromSearchParams(searchParams);
  const [activeTab, setActiveTab] = useState<'stress' | 'radar'>(urlTab);
  const [breakMode, setBreakMode] = useState<BreakUiMode>('live');
  const [breakFixtures, setBreakFixtures] = useState<{
    stress: SuburbStressRow[];
    radar: AcquisitionRadarItem[];
  } | null>(null);

  // Independent Stress 360° state
  const [stressSnapshot, setStressSnapshot] = useState<SuburbStressSnapshot | null>(null);
  const [includeIndustrial, setIncludeIndustrial] = useState(false);
  const [isStressLoading, setIsStressLoading] = useState(true);
  const [stressError, setStressError] = useState<string | null>(null);
  const [stressOutageReason, setStressOutageReason] = useState<string | null>(null);
  const [stressRetryNonce, setStressRetryNonce] = useState(0);

  // Independent Acquisition Radar state
  const [radarResult, setRadarResult] = useState<AcquisitionRadarResult | null>(null);
  const [radarAuthFallback, setRadarAuthFallback] = useState(false);
  const [isRadarLoading, setIsRadarLoading] = useState(true);
  const [radarError, setRadarError] = useState<string | null>(null);
  const [radarRetryNonce, setRadarRetryNonce] = useState(0);

  const [page, setPage] = useState(0);
  const PAGE_SIZE = 25;

  useEffect(() => {
    setPage(0);
  }, [normalizedSearch, includeIndustrial]);

  useEffect(() => {
    setActiveTab(urlTab);
  }, [urlTab]);

  const handleSelectTab = (nextTab: 'stress' | 'radar') => {
    setActiveTab(nextTab);
    setPage(0);
    if (setSearchParams) {
      const next = new URLSearchParams(searchParams ?? undefined);
      if (nextTab === 'radar') {
        next.set('tab', 'radar');
      } else {
        next.delete('tab');
      }
      setSearchParams(next, { replace: true });
    }
  };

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

  // Independent Stress 360° fetch lifecycle (loads immediately without waiting on authentication state)
  useEffect(() => {
    const controller = new AbortController();
    const base = getApiBaseUrl();
    const params = new URLSearchParams({
      includeIndustrial: includeIndustrial ? 'true' : 'false',
      includeSuppressed: 'true',
    });
    if (normalizedSearch) {
      params.set('search', normalizedSearch);
    }

    setIsStressLoading(true);
    setStressError(null);
    setStressOutageReason(null);

    fetch(`${base}/api/suburbs/stress?${params.toString()}`, {
      signal: controller.signal,
    })
      .then(async (r) => {
        if (r.ok) {
          return { status: r.status, body: (await r.json()) as { data?: SuburbStressSnapshot } };
        }
        if (r.status === 502 || r.status === 503 || r.status === 504) {
          try {
            const body = (await r.json()) as { data?: SuburbStressSnapshot };
            return { status: r.status, body };
          } catch {
            return { status: r.status, body: {} as { data?: SuburbStressSnapshot } };
          }
        }
        throw new Error(`HTTP ${r.status}`);
      })
      .then(({ status, body }) => {
        if (controller.signal.aborted) return;
        const snapshot = body.data ?? null;
        if (
          status === 502 ||
          status === 503 ||
          status === 504 ||
          snapshot?.provenance === 'upstream-unavailable'
        ) {
          setStressSnapshot(snapshot);
          setStressOutageReason(snapshot?.unavailableReason ?? `http_${status}`);
        } else {
          setStressSnapshot(snapshot);
          setStressOutageReason(null);
        }
        setIsStressLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setStressError('Suburb stress benchmarks could not be loaded right now. Please try again.');
        setIsStressLoading(false);
      });

    return () => controller.abort();
  }, [includeIndustrial, normalizedSearch, stressRetryNonce]);

  // Independent Acquisition Radar fetch lifecycle (dual-mode GET /api/planning/acquisition-radar; never re-fetched on Stress filter toggles)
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
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        const payload = (await res.json().catch(() => ({}))) as {
          data?: AcquisitionRadarResult;
        };
        if (payload.data) {
          return payload.data;
        }
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const payload = (await res.json()) as { data?: AcquisitionRadarResult };
      return payload.data ?? null;
    };

    const loadRadar = async () => {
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

            if (response.status === 502 || response.status === 503 || response.status === 504) {
              const payload = (await response.json().catch(() => ({}))) as {
                data?: AcquisitionRadarResult;
              };
              if (controller.signal.aborted) return;
              if (payload.data) {
                setRadarAuthFallback(false);
                setRadarResult(payload.data);
                setIsRadarLoading(false);
                return;
              }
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
        setRadarError('Acquisition radar could not be loaded right now. Please try again.');
        setIsRadarLoading(false);
      }
    };

    void loadRadar();

    return () => controller.abort();
  }, [user, isAuthReady, radarRetryNonce]);

  const isActiveLoading = activeTab === 'stress' ? isStressLoading : isRadarLoading;
  const activeError = activeTab === 'stress' ? stressError : radarError;

  const handleRetryActiveTab = () => {
    if (activeTab === 'stress') {
      setStressRetryNonce((n) => n + 1);
    } else {
      setRadarRetryNonce((n) => n + 1);
    }
  };

  const handleRetryStress = () => {
    setStressRetryNonce((n) => n + 1);
  };

  const isRadarUnavailable =
    radarResult?.dataStatus === 'upstream-unavailable' && breakMode === 'live';

  const isRadarUnlocked =
    !radarAuthFallback &&
    radarResult !== null &&
    !radarResult.truncatedForPublic &&
    !isRadarUnavailable;

  const displayedStressRows = useMemo<SuburbStressRow[]>(() => {
    if (breakFixtures !== null) {
      if (!normalizedSearch) return breakFixtures.stress;
      const needle = normalizedSearch.toLowerCase();
      return breakFixtures.stress.filter((row) => row.suburb.toLowerCase().includes(needle));
    }
    return stressSnapshot?.rows ?? [];
  }, [breakFixtures, stressSnapshot, normalizedSearch]);

  const displayedRadarItems = useMemo<AcquisitionRadarItem[]>(() => {
    const baseItems = breakFixtures !== null ? breakFixtures.radar : (radarResult?.items ?? []);
    if (!normalizedSearch) return baseItems;
    const needle = normalizedSearch.toLowerCase();
    return baseItems.filter((item) => item.suburb.toLowerCase().includes(needle));
  }, [breakFixtures, radarResult, normalizedSearch]);

  const isTruncatedForPublic =
    breakFixtures === null && Boolean(radarResult?.truncatedForPublic);

  const lockedTeasers = useMemo<AcquisitionRadarLockedTeaser[]>(() => {
    if (!isTruncatedForPublic) return [];
    const baseTeasers = radarResult?.lockedTeasers ?? [];
    if (!normalizedSearch) return baseTeasers;
    const needle = normalizedSearch.toLowerCase();
    return baseTeasers.filter((teaser) => teaser.suburb.toLowerCase().includes(needle));
  }, [isTruncatedForPublic, radarResult, normalizedSearch]);

  const lockedCount = useMemo<number>(() => {
    if (!isTruncatedForPublic) return 0;
    if (normalizedSearch) return lockedTeasers.length;
    return Math.max(
      radarResult?.lockedCount ?? lockedTeasers.length,
      radarResult ? Math.max(0, radarResult.totalMatched - radarResult.items.length) : 0,
    );
  }, [isTruncatedForPublic, radarResult, lockedTeasers.length, normalizedSearch]);

  const radarReturnTo = useMemo(() => {
    const next = new URLSearchParams(searchParams ?? undefined);
    next.set('tab', 'radar');
    return `/app/suburbs?${next.toString()}`;
  }, [searchParams]);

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

  const activeTotal = activeTab === 'stress' ? displayedStressRows.length : displayedRadarItems.length;
  const maxPage = Math.max(0, Math.ceil(activeTotal / PAGE_SIZE) - 1);
  const safePage = Math.min(page, maxPage);
  const pagedStressRows = displayedStressRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const pagedRadarItems = displayedRadarItems.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const showLockedRows = isTruncatedForPublic && safePage === maxPage && (lockedTeasers.length > 0 || lockedCount > 0);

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
            Includes suburbs with 200 or more properties · very small suburbs (fewer than 5 properties) hidden for privacy · industrial areas separated by default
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
            onClick={() => handleSelectTab('stress')}
            className={cn(
              'min-h-[44px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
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
            onClick={() => handleSelectTab('radar')}
            className={cn(
              'min-h-[44px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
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

      {/* Active Search Filter Banner */}
      {normalizedSearch && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-primary-tint/40 border-b border-border-default text-xs text-fg-primary"
          role="status"
          aria-live="polite"
        >
          <span>
            Filtering intelligence by suburb search:{' '}
            <strong className="font-semibold">{normalizedSearch}</strong>
          </span>
          {onClearSearch && (
            <button
              type="button"
              onClick={onClearSearch}
              className="min-h-[44px] px-3 rounded-md border border-border-control bg-elevated text-fg-primary hover:bg-muted inline-flex items-center gap-1.5 font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Clear search</span>
            </button>
          )}
        </div>
      )}

      {/* Controls Bar */}
      {activeTab === 'stress' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-muted/60 border-b border-border-default text-xs text-fg-secondary">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="tabular-nums">
              Showing {pluralize(displayedStressRows.length, 'suburb', 'suburbs')}
              {stressSnapshot ? ` · ${stressSnapshot.quarantinedCount} industrial areas separated` : ''}
            </span>
            {stressSnapshot?.dimensionProvenance && (
              <span className="inline-flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="rounded-full border border-border-control bg-elevated px-2 py-0.5 text-fg-secondary">
                  C3 feed: {stressSnapshot.dimensionProvenance.c3ServiceRequests.status}
                </span>
                <span className="rounded-full border border-border-control bg-elevated px-2 py-0.5 text-fg-secondary">
                  Water feed: {stressSnapshot.dimensionProvenance.waterBilling.status}
                </span>
              </span>
            )}
          </div>
          <label className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-2 py-1 cursor-pointer text-fg-primary">
            <input
              type="checkbox"
              checked={includeIndustrial}
              onChange={(e) => setIncludeIndustrial(e.target.checked)}
              className="h-6 w-6 rounded border-border-control"
            />
            <span>Include quarantined industrial bulk suburbs</span>
          </label>
        </div>
      )}

      {activeTab === 'radar' && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-muted/60 border-b border-border-default text-xs text-fg-secondary">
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
                  className="inline-flex items-center justify-center min-h-[44px] px-3.5 py-2 rounded-lg bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                >
                  Sign up to unlock
                </SafeRouterLink>
                <SafeRouterLink
                  to={signInHref}
                  className="inline-flex items-center justify-center min-h-[44px] px-3.5 py-2 rounded-lg border border-border-control bg-elevated text-fg-primary hover:bg-muted text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                >
                  Sign in
                </SafeRouterLink>
              </div>
            </div>
          )}
          <span className="tabular-nums shrink-0">
            {pluralize(displayedRadarItems.length, 'signal', 'signals')}
          </span>
        </div>
      )}

      {/* Body */}
      <div className="overflow-x-auto">
        {isActiveLoading && breakMode === 'live' ? (
          <div
            className="p-4 space-y-2"
            role="status"
            aria-busy="true"
            aria-label={activeTab === 'stress' ? 'Loading suburb stress benchmarks' : 'Loading acquisition radar'}
          >
            {Array.from({ length: 5 }, (_, idx) => (
              <div key={idx} className="h-9 w-full rounded bg-muted animate-pulse" />
            ))}
          </div>
        ) : activeError && breakMode === 'live' ? (
          <div
            className="p-6 text-xs text-state-error flex flex-wrap items-center justify-between gap-3"
            role="alert"
          >
            <div className="flex items-center gap-2 min-w-0">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{activeError}</span>
            </div>
            <button
              type="button"
              onClick={handleRetryActiveTab}
              className="min-h-[44px] px-3.5 rounded-md border border-state-error-border bg-elevated text-state-error hover:bg-state-error-bg inline-flex items-center gap-1.5 font-medium shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : activeTab === 'stress' ? (
          (stressOutageReason !== null || stressSnapshot?.provenance === 'upstream-unavailable') &&
          breakMode === 'live' ? (
            <div
              className="p-6 text-xs text-state-warning flex flex-wrap items-center justify-between gap-3 bg-state-warning-bg"
              role="status"
            >
              <div className="flex items-center gap-2 min-w-0">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {formatStressUnavailableReason(
                    stressOutageReason ?? stressSnapshot?.unavailableReason,
                  )}{' '}
                  No fallback valuation estimates are shown.
                </span>
              </div>
              <button
                type="button"
                onClick={handleRetryStress}
                className="min-h-[44px] px-3.5 rounded-md border border-state-warning-border bg-elevated text-state-warning hover:bg-muted inline-flex items-center gap-1.5 font-medium shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : pagedStressRows.length === 0 ? (
            <div className="p-6 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
              <span>
                {normalizedSearch
                  ? `No suburbs matching "${normalizedSearch}" were found in the infrastructure stress benchmarks.`
                  : 'No suburb stress benchmarks are currently available.'}
              </span>
              {normalizedSearch && onClearSearch && (
                <button
                  type="button"
                  onClick={onClearSearch}
                  className="min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary hover:bg-muted inline-flex items-center gap-1.5 font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  Clear search
                </button>
              )}
            </div>
          ) : (
            <table
              aria-label="Suburb infrastructure stress benchmarks"
              className="w-full text-left border-collapse text-xs"
            >
              <thead>
                <tr className="border-b border-border-default bg-muted text-fg-secondary uppercase tracking-wider text-[10px]">
                  <th scope="col" className="py-2.5 px-4 font-semibold">Suburb</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">Properties</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">2025 Median Value</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">2022–2025 Change</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">Service requests per 100 properties</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">Stress</th>
                  <th scope="col" className="py-2.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-default">
                {pagedStressRows.map((row) => (
                  <tr key={row.suburb} className="hover:bg-muted/40 transition-colors">
                    <td className="py-1.5 px-4 max-w-[260px]">
                      <SafeRouterLink
                        to={buildAreaDetailPath(row.suburb)}
                        title={row.suburb}
                        className="inline-flex items-center gap-1.5 min-h-[44px] py-2 max-w-full font-medium text-primary-700 dark:text-primary-400 hover:text-primary-800 dark:hover:text-primary-300 hover:underline rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                      >
                        <span className="truncate">{row.suburb}</span>
                        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
                      </SafeRouterLink>
                      {row.suppressed && (
                        <span className="block text-[10px] text-state-warning whitespace-nowrap">
                          Hidden (fewer than 5 properties)
                        </span>
                      )}
                      {row.industrialQuarantined && (
                        <span className="block text-[10px] text-fg-secondary whitespace-nowrap">
                          Industrial area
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
                      {row.gvDeltaPct === null ? '—' : `${row.gvDeltaPct >= 0 ? '+' : ''}${row.gvDeltaPct.toFixed(1)}%`}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                      {row.suppressed ? (
                        '—'
                      ) : row.c3Per100Properties === null ? (
                        <span className="font-sans text-fg-secondary">Unavailable</span>
                      ) : (
                        row.c3Per100Properties.toFixed(1)
                      )}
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
                        {row.stressScore !== null ? `${row.stressScore} · ${row.stressTier}` : row.stressTier}
                      </span>
                    </td>
                    <td className="py-1.5 px-4 text-right whitespace-nowrap">
                      <SafeRouterLink
                        to={buildAreaMapPath(row.suburb)}
                        aria-label={`View on map: ${row.suburb}`}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-border-default bg-elevated text-xs font-medium text-fg-secondary hover:bg-muted hover:text-primary-700 dark:hover:text-primary-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                      >
                        <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Map</span>
                      </SafeRouterLink>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : radarResult?.dataStatus === 'upstream-unavailable' && breakMode === 'live' ? (
          <div className="p-6 text-xs text-state-warning flex items-center gap-2 bg-state-warning-bg" role="status">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {radarResult.disclaimer ||
                'Acquisition Radar is currently unavailable — live cross-layer joins against City of Cape Town valuation roll, development pipeline, SARS Section 13quat UDZ, property disposal, and substation capacity records are not yet active. No fallback rankings are shown.'}
            </span>
          </div>
        ) : pagedRadarItems.length === 0 ? (
          <div className="p-6 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
            <span>
              {normalizedSearch
                ? `No acquisition or disposal preview signals match "${normalizedSearch}".`
                : 'No acquisition or disposal preview signals are currently available.'}
            </span>
            {normalizedSearch && onClearSearch && (
              <button
                type="button"
                onClick={onClearSearch}
                className="min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary hover:bg-muted inline-flex items-center gap-1.5 font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          <table
            aria-label="Acquisition and disposal radar opportunities"
            className="w-full text-left border-collapse text-xs"
          >
            <thead>
              <tr className="border-b border-border-default bg-muted text-fg-secondary uppercase tracking-wider text-[10px]">
                <th scope="col" className="py-2.5 px-4 font-semibold">Precinct</th>
                <th scope="col" className="py-2.5 px-3 font-semibold">Zone</th>
                <th scope="col" className="py-2.5 px-3 font-semibold text-right">Pipeline 12m</th>
                <th scope="col" className="py-2.5 px-3 font-semibold text-right">Spare MVA</th>
                <th scope="col" className="py-2.5 px-3 font-semibold">Grid Status</th>
                <th scope="col" className="py-2.5 px-3 font-semibold text-right">Score</th>
                <th scope="col" className="py-2.5 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {pagedRadarItems.map((item) => (
                <tr key={item.id} className="hover:bg-muted/40 transition-colors">
                  <td className="py-1.5 px-4 max-w-[280px]">
                    <div className="font-medium text-fg-primary truncate" title={item.label}>
                      {item.label}
                    </div>
                    <div className="text-[10px] text-fg-secondary flex flex-wrap items-center gap-1.5 mt-0.5">
                      <SafeRouterLink
                        to={buildAreaDetailPath(item.suburb)}
                        className="inline-flex items-center gap-1 min-h-[44px] py-2 font-medium text-primary-700 dark:text-primary-400 hover:text-primary-800 dark:hover:text-primary-300 hover:underline rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                      >
                        <span>{item.suburb}</span>
                        <ArrowUpRight className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                      </SafeRouterLink>
                      {item.udzEligible && (
                        <span className="px-1.5 py-0.5 rounded bg-state-info-bg text-state-info border border-state-info-border whitespace-nowrap">
                          SARS Section 13quat UDZ
                        </span>
                      )}
                      {item.disposalActive && (
                        <span className="px-1.5 py-0.5 rounded bg-state-success-bg text-state-success border border-state-success-border whitespace-nowrap">
                          City Disposal
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-fg-primary whitespace-nowrap">
                    {item.zoningBand}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                    {item.pipelineCases12m.toLocaleString('en-ZA')}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                    {item.substationSpareMva === null ? '—' : `${item.substationSpareMva.toFixed(1)} MVA`}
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
                      to={buildAreaMapPath(item.suburb)}
                      aria-label={`View on map: ${item.suburb}`}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-border-default bg-elevated text-xs font-medium text-fg-secondary hover:bg-muted hover:text-primary-700 dark:hover:text-primary-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                    >
                      <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Map</span>
                    </SafeRouterLink>
                  </td>
                </tr>
              ))}
              {showLockedRows &&
                lockedTeasers.map((teaser, index) => (
                  <tr
                    key={`locked-${teaser.suburb}-${teaser.zoningBand}-${index}`}
                    data-locked-teaser="true"
                    className="bg-muted/30 select-none"
                  >
                    <td className="py-2.5 px-4 max-w-[280px]">
                      <div
                        aria-hidden="true"
                        className="font-medium text-fg-secondary blur-[4px] select-none pointer-events-none truncate"
                      >
                        Locked opportunity precinct
                      </div>
                      <div className="text-[10px] text-fg-secondary flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className="font-medium text-fg-primary">{teaser.suburb}</span>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-muted text-fg-secondary border border-border-control whitespace-nowrap">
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
                        <Lock className="h-4 w-4 shrink-0 text-primary-700 dark:text-primary-400" aria-hidden="true" />
                        <span className="min-w-0 whitespace-normal break-words">
                          {pluralize(lockedCount, 'additional precinct is', 'additional precincts are')}{' '}
                          locked in public preview. Create a free account to unlock full scores, pipeline counts, and substation headroom.
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <SafeRouterLink
                          to={signUpHref}
                          className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-lg bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                        >
                          Create free account
                        </SafeRouterLink>
                        <SafeRouterLink
                          to={signInHref}
                          className="inline-flex items-center justify-center min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-medium text-fg-primary hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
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

      {/* Pagination when > PAGE_SIZE (e.g. 1,000-row break-ui stress fixture) */}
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
              className="min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={safePage >= maxPage}
              onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
              className="min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Attribution Footer */}
      <div className="px-4 py-2.5 border-t border-border-default text-[10px] text-fg-secondary leading-relaxed">
        {activeTab === 'stress'
          ? stressSnapshot?.dimensionProvenance?.c3ServiceRequests.status === 'live'
            ? stressSnapshot.attribution
            : 'Source: City of Cape Town Open Data Portal (2022 and 2025 Valuation Rolls). C3 service request and municipal arrears stress scoring awaits live joins; suburbs display UNSCORED until those feeds are connected. No fallback valuation figures are shown when the municipal service is unavailable.'
          : (radarResult?.disclaimer ??
            'Acquisition Radar is currently unavailable while live cross-layer joins against City of Cape Town valuation roll, development pipeline, SARS Section 13quat UDZ, property disposal, and substation capacity records are pending. No fallback rankings or Deeds Office title or ownership data is implied.')}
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

const RouterSyncedSuburbStressAndRadarPanel: React.FC<SuburbStressAndRadarPanelProps> = (props) => {
  const [searchParams, setSearchParams] = useSearchParams();
  return (
    <SuburbStressAndRadarPanelInner
      {...props}
      searchParams={searchParams}
      setSearchParams={setSearchParams}
    />
  );
};

export const SuburbStressAndRadarPanel: React.FC<SuburbStressAndRadarPanelProps> = (props) => {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <RouterSyncedSuburbStressAndRadarPanel {...props} />;
  }
  const fallbackSearchParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  return <SuburbStressAndRadarPanelInner {...props} searchParams={fallbackSearchParams} />;
};
