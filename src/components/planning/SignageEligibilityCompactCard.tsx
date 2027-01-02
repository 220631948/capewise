/**
 * ============================================================
 * FILE: src/components/planning/SignageEligibilityCompactCard.tsx
 * PURPOSE:
 *   Compact Signage Eligibility summary row and expandable statutory
 *   blocker list rendered inside the Planning section of
 *   RightDetailDrawer.tsx on MapPage.tsx (Single Erf Mode).
 *
 * RESPONSIBILITIES:
 *   - Render a compact Area of Control badge and blocker summary row
 *     without inflating drawer scroll height by default.
 *   - Expand on click to reveal statutory blockers with provenance,
 *     nearest road/SANRAL frontage status, UNKNOWN_COVERAGE / static
 *     HPOZ fallback disclosures, safe-harbor disclaimer, and a direct
 *     link to the full ParcelDetailPage view.
 *   - Reset expansion and async state cleanly whenever the selected
 *     parcel changes (via useParcelAsyncFetch + parcelKey effect).
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside ParcelPlanningTab (inside the lazy PlanningTab chunk
 *   of RightDetailDrawer.tsx).
 *
 * KEY ELEMENTS:
 *   - SignageEligibilityCompactCard (named export)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link), lucide-react
 *   - @/types/spatial (ErfRecord)
 *   - @/hooks/useParcelAsyncFetch
 *   - @/services/planning/ParcelSignageScreenerService
 *   - ./SignageEligibilityCard (getControlAreaPresentation)
 *   - @/components/ui/Button, @/components/ui/SkeletonBlock
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:  feature: ErfRecord, optional evaluateFn
 *   Output: Compact badge row + expandable blocker checklist + link to /app/parcel/:id
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Aligned guest local screening with unified Schedule 1
 *     MAXIMUM_CONTROL hard blocker and public-park overlay provenance while
 *     preserving zero live network requests for unauthenticated sessions.
 *   - 2026-12-31: Gated live /api/proxy GIS overlay fetches behind AuthContext
 *     user presence so guest visitors in ParcelPlanningTab receive synchronous
 *     local DMS + coastal screening with zero HTTP requests/401s and an optional
 *     Sign in CTA to verify live overlays.
 *   - 2026-12-31: Initial release for MapPage RightDetailDrawer Planning section.
 *
 * AI AGENT NOTES:
 *   - Design tokens: surface-*, primary-*, state-*, elevated/muted/fg-* only.
 *   - Never claim a parcel is cleared for signage.
 * ============================================================
 */

import React, { useContext, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Info,
  LogIn,
  RefreshCw,
  Route,
  ShieldAlert,
} from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import { AuthContext } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import { cn } from '@/lib/utils';
import { COCT_ODP_LAYERS } from '@/registry/gisEndpoints';
import {
  extractValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';
import {
  classifyBaseZoningControlArea,
  evaluateCoastalSignageOverlay,
  evaluateParcelSignageControl,
  SIGNAGE_STATUTORY_DISCLAIMER,
  type SignageControlArea,
  type SignageControlEvaluationResult,
  type SignageEvaluationDeps,
  type SignageEvaluationInput,
  type SignageStatutoryBlocker,
} from '@/services/planning/ParcelSignageScreenerService';
import { getControlAreaPresentation } from './SignageEligibilityCard';

export interface SignageEligibilityCompactCardProps {
  feature: ErfRecord;
  className?: string;
  /** Optional sign-in trigger displayed when guest users expand live overlay coverage details. */
  onSignIn?: () => void;
  /** Injectable evaluator for deterministic testing. */
  evaluateFn?: (
    input: SignageEvaluationInput,
    deps?: SignageEvaluationDeps,
  ) => Promise<SignageControlEvaluationResult>;
}

function buildGuestLocalSignageResult(
  lngLat: [number, number] | null,
  zoningCode: string | null,
): SignageControlEvaluationResult {
  const validCoords = extractValidLngLat(lngLat, NULL_ISLAND_EPSILON_1E4);
  const baseZoning = classifyBaseZoningControlArea(zoningCode);
  const coastal = validCoords
    ? evaluateCoastalSignageOverlay(validCoords)
    : { triggered: false, matchedHazards: [] };

  const blockers: SignageStatutoryBlocker[] = [];
  let controlArea: SignageControlArea = baseZoning.controlArea;
  let escalatedByOverlay = false;

  if (coastal.triggered) {
    if (controlArea !== 'MAXIMUM') {
      escalatedByOverlay = true;
    }
    controlArea = 'MAXIMUM';
    const reachList = coastal.matchedHazards.map((h) => h.reach).join(', ');
    blockers.push({
      code: 'COASTAL_SETBACK_PROHIBITION',
      severity: 'HARD_BLOCKER',
      title: `Inside Coastal Setback / 100m High-Water Mark (${reachList})`,
      detail:
        coastal.matchedHazards[0]?.regulatoryNotice ??
        'Parcel falls within a promulgated City of Cape Town coastal setback or 100m High-Water Mark zone.',
      statutoryRef: 'CoCT Outdoor Advertising & Signage By-law (Section 12 & Coastal Overlay)',
      provenance: `Local statutory coastal polygons (${coastal.matchedHazards.map((h) => h.gazetteRef).join('; ')})`,
    });
  }

  if (baseZoning.controlArea === 'MAXIMUM') {
    blockers.push({
      code: 'MAXIMUM_CONTROL_ZONE',
      severity: 'HARD_BLOCKER',
      title: `Area of Maximum Control Base Zone (${baseZoning.resolvedZoneCode ?? 'Sensitive Zone'})`,
      detail: baseZoning.rationale,
      statutoryRef: baseZoning.bylawRef,
      provenance: 'CoCT DMS 2015 Statutory Schedule',
    });
  }

  const hasHardBlocker = blockers.some((b) => b.severity === 'HARD_BLOCKER');

  return {
    controlArea,
    baseControlArea: baseZoning.controlArea,
    overallVerdict: hasHardBlocker ? 'PROHIBITED_OR_RESTRICTED' : 'UNKNOWN_COVERAGE',
    escalatedByOverlay,
    hasUnverifiedOverlays: true,
    baseZoning,
    blockers,
    roadFrontage: {
      status: 'UNKNOWN_COVERAGE',
      roadName: null,
      roadClassCode: null,
      speedLimitKmh: null,
      maintenanceAuthority: null,
      ownership: null,
      distanceMeters: null,
      isSanral: false,
      isFreewayOrNational: false,
      sourceUrl: COCT_ODP_LAYERS.roadCenterline.url,
      provenanceNote: 'Sign in to verify live CoCT Road Centerline & SANRAL frontage.',
    },
    scenicMatches: [],
    overlayChecks: [
      {
        id: 'coastal',
        label: 'Coastal Setback & 100m High-Water Mark',
        status: !validCoords
          ? 'UNKNOWN_COVERAGE'
          : coastal.triggered
            ? 'TRIGGERED'
            : 'VERIFIED_CLEAR',
        source: 'CoCT Promulgated Coastal Setback Polygons',
        detail: !validCoords
          ? 'Coordinates unavailable for coastal polygon check.'
          : coastal.triggered
            ? `Inside ${coastal.matchedHazards.map((h) => h.reach).join(', ')}.`
            : 'Outside promulgated coastal setback / 100m HWM polygons.',
      },
      {
        id: 'hpoz',
        label: 'Heritage Protection Overlay (HPOZ)',
        status: 'UNKNOWN_COVERAGE',
        source: 'CoCT ODP_SPLIT_3/3 (Sign in required)',
        detail: 'Live HPOZ overlay query requires an authenticated session.',
      },
      {
        id: 'scenicDrives',
        label: 'Scenic Drives Overlay',
        status: 'UNKNOWN_COVERAGE',
        source: 'CoCT ODP_SPLIT_12/34 (Sign in required)',
        detail: 'Live Scenic Drives proximity query requires an authenticated session.',
      },
      {
        id: 'scenicRoutes',
        label: 'Scenic Routes Overlay',
        status: 'UNKNOWN_COVERAGE',
        source: 'CoCT ODP_SPLIT_6/5 (Sign in required)',
        detail: 'Live Scenic Routes proximity query requires an authenticated session.',
      },
      {
        id: 'parks',
        label: 'Public Parks & Open Space (ODP_SPLIT_2/3)',
        status: 'UNKNOWN_COVERAGE',
        source: 'CoCT ODP_SPLIT_2/3 (Sign in required)',
        detail: 'Live Public Parks proximity query requires an authenticated session.',
      },
      {
        id: 'roadCenterline',
        label: 'Road Centerline & SANRAL Frontage',
        status: 'UNKNOWN_COVERAGE',
        source: 'CoCT ODP_SPLIT_6/8 (Sign in required)',
        detail: 'Live road centerline & SANRAL query requires an authenticated session.',
      },
    ],
    hpozDataSource: 'unavailable',
    hpozFallbackReason: 'Sign in to run live overlay verification.',
    statutoryDisclaimer: SIGNAGE_STATUTORY_DISCLAIMER,
    evaluatedAt: new Date().toISOString(),
    coordinates: validCoords,
  };
}

function resolveFeatureLngLat(
  feature: ErfRecord,
): [number, number] | null {
  const featAny = feature as unknown as Record<string, unknown>;
  const center = feature.center as { lng?: number; lat?: number } | undefined;
  if (
    center &&
    typeof center.lng === 'number' &&
    typeof center.lat === 'number' &&
    Number.isFinite(center.lng) &&
    Number.isFinite(center.lat)
  ) {
    return [center.lng, center.lat];
  }
  if (
    Array.isArray(featAny.lngLat) &&
    featAny.lngLat.length >= 2 &&
    typeof featAny.lngLat[0] === 'number' &&
    typeof featAny.lngLat[1] === 'number'
  ) {
    return [featAny.lngLat[0], featAny.lngLat[1]];
  }
  if (
    typeof featAny.centroidLng === 'number' &&
    typeof featAny.centroidLat === 'number'
  ) {
    return [featAny.centroidLng, featAny.centroidLat];
  }
  return null;
}

export const SignageEligibilityCompactCard: React.FC<SignageEligibilityCompactCardProps> = ({
  feature,
  className,
  onSignIn,
  evaluateFn = evaluateParcelSignageControl,
}) => {
  const authContext = useContext(AuthContext);
  const isAuthLoading = Boolean(authContext?.loading);
  const isGuest = Boolean(authContext && !authContext.loading && !authContext.user);
  const shouldRunLiveFetch = !isAuthLoading && !isGuest;

  const [isExpanded, setIsExpanded] = useState(false);

  const lngLat = useMemo(() => resolveFeatureLngLat(feature), [feature]);
  const parcelId = feature.id ? String(feature.id) : null;
  const erfNumber = feature.erfNumber ? String(feature.erfNumber) : null;
  const zoningCode =
    feature.zoning ||
    ((feature.properties as Record<string, unknown> | undefined)?.zoning as string | undefined) ||
    null;

  const parcelKey = useMemo(
    () =>
      `${parcelId ?? ''}|${erfNumber ?? ''}|${zoningCode ?? ''}|${lngLat ? `${lngLat[0]},${lngLat[1]}` : 'none'}`,
    [parcelId, erfNumber, zoningCode, lngLat],
  );

  // Reset expanded UI state cleanly whenever selected parcel changes
  useEffect(() => {
    setIsExpanded(false);
  }, [parcelKey]);

  const { data: liveResult, isLoading: isLiveLoading, error, refetch } = useParcelAsyncFetch<SignageControlEvaluationResult>({
    parcelKey,
    enabled: shouldRunLiveFetch,
    deps: [zoningCode ?? '', lngLat ? `${lngLat[0]},${lngLat[1]}` : 'none'],
    fetcher: (signal) =>
      evaluateFn(
        {
          lngLat,
          zoningCode,
          erfNumber,
          parcelId,
        },
        { signal },
      ),
  });

  const guestLocalResult = useMemo(
    () => (isGuest ? buildGuestLocalSignageResult(lngLat, zoningCode) : null),
    [isGuest, lngLat, zoningCode],
  );

  const isLoading = isAuthLoading || (shouldRunLiveFetch && isLiveLoading);
  const result = isGuest ? guestLocalResult : liveResult;

  const detailHref = parcelId ? `/app/parcel/${encodeURIComponent(parcelId)}` : null;

  if (isLoading) {
    return (
      <div
        data-testid="signage-compact-card"
        aria-busy="true"
        className={cn(
          'rounded-xl border border-border-default bg-elevated p-3.5 space-y-2 shadow-xs',
          className,
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            Signage Eligibility
          </span>
          <span className="text-[11px] font-mono text-fg-secondary">Screening…</span>
        </div>
        <SkeletonBlock className="h-6 w-full rounded" />
      </div>
    );
  }

  if (error || !result) {
    return (
      <div
        data-testid="signage-compact-card"
        className={cn(
          'rounded-xl border border-border-default bg-elevated p-3.5 space-y-2.5 shadow-xs',
          className,
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-state-warning" aria-hidden="true" />
            Signage Eligibility
          </span>
          <span className="inline-flex items-center rounded-full border border-border-default bg-muted px-2 py-0.5 text-[10px] font-mono font-semibold text-fg-secondary">
            UNKNOWN_COVERAGE
          </span>
        </div>
        <p className="text-xs text-fg-secondary" role="alert">
          Could not verify signage overlays ({error?.message ?? 'upstream error'}).
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-[44px] text-xs"
          onClick={refetch}
        >
          <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
          Retry
        </Button>
      </div>
    );
  }

  const areaMeta = getControlAreaPresentation(result.controlArea);
  const hardCount = result.blockers.filter((b) => b.severity === 'HARD_BLOCKER').length;

  return (
    <section
      aria-label="Signage Eligibility Summary"
      data-testid="signage-compact-card"
      data-control-area={result.controlArea}
      data-overall-verdict={result.overallVerdict}
      className={cn(
        'rounded-xl border border-border-default bg-elevated shadow-xs overflow-hidden',
        className,
      )}
    >
      {/* Compact summary row / toggle */}
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        aria-controls="signage-compact-details"
        className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-muted/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        <div className="min-w-0 flex items-center gap-2">
          <ShieldAlert
            className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div className="text-xs font-bold text-fg-primary truncate">
              Signage Eligibility
            </div>
            <div className="text-[11px] text-fg-secondary truncate">
              {hardCount > 0
                ? `${hardCount} statutory ${hardCount === 1 ? 'blocker' : 'blockers'}`
                : result.hasUnverifiedOverlays
                  ? 'Unverified overlays (UNKNOWN_COVERAGE)'
                  : 'Conditional — municipal approval required'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            data-testid="signage-compact-badge"
            className={cn(
              'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
              areaMeta.badgeClass,
            )}
          >
            {areaMeta.shortLabel}
          </span>
          {isExpanded ? (
            <ChevronUp className="w-4 h-4 text-fg-secondary" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4 text-fg-secondary" aria-hidden="true" />
          )}
        </div>
      </button>

      {/* Expandable blocker list + provenance + full parcel link */}
      {isExpanded && (
        <div
          id="signage-compact-details"
          data-testid="signage-compact-details"
          className="border-t border-border-default px-3.5 py-3 space-y-3 bg-surface-50/50"
        >
          {result.hasUnverifiedOverlays && (
            <div className="rounded-lg border border-state-warning-border bg-state-warning-bg px-2.5 py-2 flex items-start gap-2 text-[11px] text-state-warning">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1.5">
                <p className="font-semibold">UNKNOWN_COVERAGE</p>
                <p className="leading-snug">
                  {isGuest
                    ? 'Sign in to verify live HPOZ, Scenic Drive/Route, and SANRAL road-frontage overlays; do not treat as cleared.'
                    : 'One or more overlays could not be verified live; do not treat as cleared.'}
                  {!isGuest && result.hpozDataSource === 'cct-hpoz-static-seed'
                    ? ' HPOZ evaluated via static fallback seed.'
                    : ''}
                </p>
                {isGuest && onSignIn && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="signage-compact-sign-in"
                    className="min-h-[44px] text-xs"
                    onClick={onSignIn}
                  >
                    <LogIn className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                    Sign in to verify live overlays
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Blocker list */}
          {result.blockers.length > 0 ? (
            <ul className="space-y-1.5" data-testid="signage-compact-blockers">
              {result.blockers.map((blocker) => (
                <li
                  key={blocker.code}
                  className={cn(
                    'rounded-lg border px-2.5 py-2 text-xs space-y-0.5',
                    blocker.severity === 'HARD_BLOCKER'
                      ? 'border-state-error-border bg-state-error-bg/40'
                      : 'border-state-warning-border bg-state-warning-bg/40',
                  )}
                >
                  <div
                    className={cn(
                      'font-semibold',
                      blocker.severity === 'HARD_BLOCKER'
                        ? 'text-state-error'
                        : 'text-state-warning',
                    )}
                  >
                    {blocker.title}
                  </div>
                  <div className="text-[11px] text-fg-secondary leading-snug">
                    {blocker.statutoryRef} · {blocker.provenance}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-fg-secondary leading-relaxed">
              No statutory prohibition blockers detected in verified layers. Formal CoCT signage approval is still required.
            </p>
          )}

          {/* Nearest road frontage */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default/70 bg-muted/50 px-2.5 py-2 text-[11px]">
            <span className="flex items-center gap-1.5 text-fg-secondary">
              <Route className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              Road Frontage:
              <strong className="text-fg-primary font-semibold">
                {result.roadFrontage.status === 'UNKNOWN_COVERAGE'
                  ? 'UNKNOWN_COVERAGE'
                  : result.roadFrontage.isSanral
                    ? 'SANRAL Controlled'
                    : result.roadFrontage.roadClassCode
                      ? `Class ${result.roadFrontage.roadClassCode}`
                      : 'Municipal'}
              </strong>
            </span>
            {result.roadFrontage.speedLimitKmh != null && (
              <span className="font-mono text-fg-secondary">
                {result.roadFrontage.speedLimitKmh} km/h
              </span>
            )}
          </div>

          {/* Link to full parcel view */}
          {detailHref && (
            <Link
              to={detailHref}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-primary-200 dark:border-primary-800 bg-primary-50/70 dark:bg-primary-950/30 px-3 py-2 text-xs font-semibold text-primary-700 dark:text-primary-300 hover:bg-primary-100/70 dark:hover:bg-primary-900/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Open Full Parcel View
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          )}

          {/* Safe-harbor disclaimer */}
          <p className="flex items-start gap-1.5 text-[10px] text-fg-secondary leading-relaxed border-t border-border-default/60 pt-2">
            <Info className="w-3 h-3 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <span>{SIGNAGE_STATUTORY_DISCLAIMER}</span>
          </p>
        </div>
      )}
    </section>
  );
};
