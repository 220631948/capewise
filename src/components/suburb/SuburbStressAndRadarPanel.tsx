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
import { ShieldAlert, TrendingUp, Activity, Lock, Unlock, MapPin, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { getApiBaseUrl } from '@/utils/apiConfig';
import { buildAreaDetailPath, buildAreaMapPath } from '@/utils/areaSlug';
import { formatZar as formatZarCached } from '@/utils/formatters';
import { buildAuthRouteUrl } from '@/utils/returnPath';
import type { SuburbStressRow, SuburbStressSnapshot } from '@/services/suburbStressService';
import type {
  AcquisitionRadarItem,
  AcquisitionRadarLockedTeaser,
  AcquisitionRadarResult,
} from '@/services/planning/acquisitionRadarService';
import type { BreakUiMode } from '@/utils/breakUiFixtures';

const BREAK_MODES: ReadonlyArray<BreakUiMode> = ['live', 'worst', 'empty', 'one', '1000'];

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

function readTabFromSearchParams(params: URLSearchParams | null): 'stress' | 'radar' {
  const raw = params?.get('tab')?.trim().toLowerCase();
  return raw === 'radar' ? 'radar' : 'stress';
}

interface PanelInnerProps {
  searchParams: URLSearchParams | null;
  setSearchParams?: SetURLSearchParams;
}

const SuburbStressAndRadarPanelInner: React.FC<PanelInnerProps> = ({
  searchParams,
  setSearchParams,
}) => {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const isAuthReady = auth ? auth.isAuthReady : true;
  const urlTab = readTabFromSearchParams(searchParams);
  const [activeTab, setActiveTab] = useState<'stress' | 'radar'>(urlTab);
  const [breakMode, setBreakMode] = useState<BreakUiMode>('live');
  const [breakFixtures, setBreakFixtures] = useState<{
    stress: SuburbStressRow[];
    radar: AcquisitionRadarItem[];
  } | null>(null);
  const [stressSnapshot, setStressSnapshot] = useState<SuburbStressSnapshot | null>(null);
  const [radarResult, setRadarResult] = useState<AcquisitionRadarResult | null>(null);
  const [radarAuthFallback, setRadarAuthFallback] = useState(false);
  const [includeIndustrial, setIncludeIndustrial] = useState(false);
  const [stressError, setStressError] = useState<string | null>(null);
  const [stressOutageReason, setStressOutageReason] = useState<string | null>(null);
  const [radarError, setRadarError] = useState<string | null>(null);
  const [isStressLoading, setIsStressLoading] = useState(true);
  const [isRadarLoading, setIsRadarLoading] = useState(true);
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 25;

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

  // Stress 360° loads independently without waiting on authentication state
  useEffect(() => {
    const controller = new AbortController();
    const base = getApiBaseUrl();
    setIsStressLoading(true);
    setStressError(null);
    setStressOutageReason(null);

    fetch(
      `${base}/api/suburbs/stress?includeIndustrial=${includeIndustrial ? 'true' : 'false'}&includeSuppressed=true`,
      { signal: controller.signal },
    )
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
        setStressError('Suburb valuation roll benchmarks could not be loaded.');
        setIsStressLoading(false);
      });

    return () => controller.abort();
  }, [includeIndustrial]);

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
        setRadarError('Acquisition radar could not be loaded.');
        setIsRadarLoading(false);
      }
    };

    void loadRadar();

    return () => controller.abort();
  }, [user, isAuthReady]);

  const isActiveLoading = activeTab === 'stress' ? isStressLoading : isRadarLoading;
  const activeError = activeTab === 'stress' ? stressError : radarError;

  const isRadarUnavailable =
    radarResult?.dataStatus === 'upstream-unavailable' && breakMode === 'live';

  const isRadarUnlocked =
    !radarAuthFallback &&
    radarResult !== null &&
    !radarResult.truncatedForPublic &&
    !isRadarUnavailable;

  const displayedStressRows = useMemo<SuburbStressRow[]>(() => {
    if (breakFixtures !== null) return breakFixtures.stress;
    return stressSnapshot?.rows ?? [];
  }, [breakFixtures, stressSnapshot]);

  const displayedRadarItems = useMemo<AcquisitionRadarItem[]>(() => {
    if (breakFixtures !== null) return breakFixtures.radar;
    return radarResult?.items ?? [];
  }, [breakFixtures, radarResult]);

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
            onClick={() => handleSelectTab('stress')}
            className={cn(
              'min-h-[44px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer',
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
              'min-h-[44px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer',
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
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-muted/60 border-b border-border-default text-xs text-fg-secondary">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="tabular-nums">
              Showing {pluralize(displayedStressRows.length, 'suburb', 'suburbs')}
              {stressSnapshot ? ` · ${stressSnapshot.quarantinedCount} industrial quarantined` : ''}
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
          <label className="inline-flex min-h-6 items-center gap-2 cursor-pointer text-fg-primary">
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
          <div className="p-4 space-y-2" role="status" aria-busy="true" aria-label="Loading suburb benchmarks">
            {Array.from({ length: 5 }, (_, idx) => (
              <div key={idx} className="h-9 w-full rounded bg-muted animate-pulse" />
            ))}
          </div>
        ) : activeError && breakMode === 'live' ? (
          <div className="p-6 text-xs text-state-error flex items-center gap-2" role="alert">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{activeError}</span>
          </div>
        ) : activeTab === 'stress' ? (
          (stressOutageReason !== null || stressSnapshot?.provenance === 'upstream-unavailable') &&
          breakMode === 'live' ? (
            <div className="p-6 text-xs text-state-warning flex items-center gap-2 bg-state-warning-bg" role="status">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Live City of Cape Town valuation roll service is temporarily unavailable
                {stressOutageReason ?? stressSnapshot?.unavailableReason
                  ? ` (${stressOutageReason ?? stressSnapshot?.unavailableReason})`
                  : ''}
                . No fallback estimates are shown.
              </span>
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
                  <th scope="col" className="py-2.5 px-4 font-semibold">Suburb</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">Properties</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">GV2025 Median</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">GV Delta</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">C3 / 100</th>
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
                          Suppressed (n &lt; 5)
                        </span>
                      )}
                      {row.industrialQuarantined && (
                        <span className="block text-[10px] text-fg-secondary whitespace-nowrap">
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
              className="min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={safePage >= maxPage}
              onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
              className="min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary disabled:opacity-40 cursor-pointer"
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
            : 'Source: Live City of Cape Town Open Data Portal (Valuations_Suburbs_for_2022_and_2025, Policy 27781 v3). 2024 Household Survey microdata excluded. C3 service request and municipal arrears stress scoring awaits live joins; suburbs display UNSCORED until those feeds are connected. No fabricated fallback figures are shown during upstream outages.'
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

const RouterSyncedSuburbStressAndRadarPanel: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  return (
    <SuburbStressAndRadarPanelInner
      searchParams={searchParams}
      setSearchParams={setSearchParams}
    />
  );
};

export const SuburbStressAndRadarPanel: React.FC = () => {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <RouterSyncedSuburbStressAndRadarPanel />;
  }
  const fallbackSearchParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  return <SuburbStressAndRadarPanelInner searchParams={fallbackSearchParams} />;
};
