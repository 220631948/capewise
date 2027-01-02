/**
 * ============================================================
 * FILE: src/components/planning/IndustrialScorecardSection.tsx
 * PURPOSE:
 *   Stateful 10-state container fetching the Industrial & Data-Centre
 *   Parcel Siting Scorecard for the selected parcel from
 *   `GET /api/planning/parcel/:id/industrial-scorecard`.
 *
 * RESPONSIBILITIES:
 *   - Extract validated parcel identity, zoning, area, and [lng, lat] from ErfRecord
 *   - Handle Loading, Slow network, Success, Empty, Unauthorized, Forbidden,
 *     Offline, Error, Retry, and Partial-failure (unmapped grid / unavailable routing) states
 *   - Abort in-flight requests and clear timers cleanly on unmount
 *
 * ARCHITECTURE ROLE:
 *   Stateful wrapper mounted inside ParcelPlanningTab next to GridCapacitySection.
 *
 * KEY ELEMENTS:
 *   - IndustrialScorecardSection
 *
 * DEPENDENCIES:
 *   - react, lucide-react, @/components/ui/Button, @/contexts/AuthContext
 *   - ./IndustrialScorecardCard
 *   - @/services/planning/industrialScorecardClient
 *   - @/types/spatial, @/types/industrialScorecard
 *
 * DATA FLOW:
 *   Input: ErfRecord
 *   Output: Rendered IndustrialScorecardCard or explicit fallback state
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for Industrial and Data-Centre Parcel Scorecard.
 *   - 2026-12-31: Wired AuthContext token resolution so guest views skip network
 *     requests and trigger zero HTTP 401s while signed-in sessions auto-refresh.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router';
import { ArrowRight, Lock, RefreshCw, ShieldCheck, WifiOff } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import type { IndustrialSitingScorecard } from '@/types/industrialScorecard';
import { AuthContext } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import { ProgressiveAuthGateCard } from '@/components/auth/ProgressiveAuthGateCard';
import { IndustrialScorecardCard } from './IndustrialScorecardCard';
import {
  extractIndustrialParcelIdentity,
  fetchIndustrialScorecard,
  type IndustrialScorecardClientDeps,
} from '@/services/planning/industrialScorecardClient';
import {
  INDUSTRIAL_DMS_STATUTORY_NOTICE,
} from '@/services/planning/IndustrialSitingScorecardService';
import {
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_UNMAPPED_SUPPLY_NOTE,
} from '@/services/infrastructure/gridCapacityService';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

type SectionState =
  | { kind: 'loading'; slow: boolean }
  | { kind: 'ready'; scorecard: IndustrialSitingScorecard }
  | { kind: 'empty' }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

const SLOW_NETWORK_MS = 6_000;

export interface IndustrialScorecardSectionProps {
  feature: ErfRecord;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onExportDossier?: () => void;
  clientDeps?: IndustrialScorecardClientDeps;
}

export const IndustrialScorecardSection: React.FC<IndustrialScorecardSectionProps> = ({
  feature,
  onSignIn,
  onSignUp,
  onExportDossier,
  clientDeps,
}) => {
  const inRouter = useInRouterContext();
  const authContext = useContext(AuthContext);
  const authUser = authContext?.user ?? null;
  const authUid = authUser?.uid ?? null;
  const authLoading = Boolean(authContext?.loading);
  const [qualificationModalOpen, setQualificationModalOpen] = useState(false);

  const parcelLabels = useMemo(() => {
    const anyFeat = feature as unknown as Record<string, unknown>;
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const clean = (v: unknown): string =>
      typeof v === 'string' && v.trim() !== '' ? v.trim() : typeof v === 'number' ? String(v) : '';
    return {
      erfNumber:
        clean(anyFeat.erfNumber) ||
        clean(props.erfNumber) ||
        clean(props.ERF_NO) ||
        clean(feature.id) ||
        '',
      suburb:
        clean(anyFeat.suburb) ||
        clean(props.suburb) ||
        clean(props.SUBURB) ||
        clean(props.OFC_SBRB_NAME) ||
        'Cape Town',
    };
  }, [feature]);

  const identity = useMemo(() => extractIndustrialParcelIdentity(feature), [feature]);
  const parcelId = identity.parcelId;
  const sg26 = identity.sg26;
  const lng = identity.center?.[0] ?? null;
  const lat = identity.center?.[1] ?? null;
  const zoningCode = identity.zoningCode;
  const areaSqm = identity.areaSqm;

  const [state, setState] = useState<SectionState>({ kind: 'loading', slow: false });
  const [reloadTick, setReloadTick] = useState(0);
  const runIdRef = useRef(0);

  const retry = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!parcelId || lng === null || lat === null) {
      setState({ kind: 'empty' });
      return;
    }

    if (authLoading && !clientDeps?.getToken) {
      setState({ kind: 'loading', slow: false });
      return;
    }

    const requestIdentity = {
      parcelId,
      sg26,
      center: [lng, lat] as [number, number],
      zoningCode,
      areaSqm,
    };
    const runId = ++runIdRef.current;
    const controller = new AbortController();
    setState({ kind: 'loading', slow: false });

    const slowTimer = setTimeout(() => {
      if (runIdRef.current === runId) {
        setState({ kind: 'loading', slow: true });
      }
    }, SLOW_NETWORK_MS);

    const getToken =
      clientDeps?.getToken ??
      (authUser
        ? async () => (authUser.getIdToken ? await authUser.getIdToken() : null)
        : authContext !== undefined
          ? async () => null
          : undefined);

    fetchIndustrialScorecard(requestIdentity, {
      ...clientDeps,
      getToken,
      signal: controller.signal,
    })
      .then((outcome) => {
        clearTimeout(slowTimer);
        if (controller.signal.aborted || runIdRef.current !== runId) return;
        switch (outcome.kind) {
          case 'ok':
            setState({ kind: 'ready', scorecard: outcome.result });
            break;
          case 'unauthorized':
            setState({ kind: 'unauthorized' });
            break;
          case 'forbidden':
            setState({ kind: 'forbidden' });
            break;
          case 'offline':
            setState({ kind: 'offline' });
            break;
          case 'error':
            setState({ kind: 'error', message: outcome.message });
            break;
        }
      })
      .catch(() => {
        clearTimeout(slowTimer);
        if (controller.signal.aborted || runIdRef.current !== runId) return;
        setState({
          kind: 'error',
          message: 'Industrial siting scorecard could not be loaded.',
        });
      });

    return () => {
      clearTimeout(slowTimer);
      controller.abort();
    };
  }, [parcelId, sg26, lng, lat, zoningCode, areaSqm, reloadTick, authUid, authLoading, authUser, authContext, clientDeps]);

  if (state.kind === 'ready') {
    const hasDegradedUpstream =
      state.scorecard.grid.evidenceTier === 'UPSTREAM_UNAVAILABLE' ||
      state.scorecard.freight.status !== 'available';

    return (
      <div className="space-y-2">
        <IndustrialScorecardCard
          scorecard={state.scorecard}
          onOrderQualificationPack={() => setQualificationModalOpen(true)}
          onExportDossier={onExportDossier}
        />
        {hasDegradedUpstream && (
          <Button variant="secondary" size="sm" className="min-h-[44px]" onClick={retry}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Refresh Scorecard
          </Button>
        )}
        {qualificationModalOpen && (
          <Suspense fallback={null}>
            <CommercialSnapshotCheckoutModal
              isOpen={qualificationModalOpen}
              onClose={() => setQualificationModalOpen(false)}
              user={authUser}
              erfNumber={parcelLabels.erfNumber || state.scorecard.parcelId}
              suburb={parcelLabels.suburb}
              sg26={state.scorecard.parcelSg26 ?? sg26 ?? undefined}
              initialProfile="SITE_SITING_QUALIFICATION"
              metadata={{ sitingVertical: 'data_centre_power' }}
            />
          </Suspense>
        )}
      </div>
    );
  }

  if (state.kind === 'empty') {
    return (
      <div className="rounded-xl border border-border-default bg-elevated p-4 text-sm text-fg-secondary">
        Industrial siting scorecard is unavailable because valid parcel coordinates are missing.
      </div>
    );
  }

  if (state.kind === 'loading') {
    return (
      <div
        className="rounded-xl border border-border-default bg-elevated p-4"
        aria-busy="true"
        aria-live="polite"
      >
        <div className="h-4 w-1/2 rounded bg-muted animate-pulse" />
        <div className="mt-3 h-3 w-4/5 rounded bg-muted animate-pulse" />
        <div className="mt-2 h-3 w-3/5 rounded bg-muted animate-pulse" />
        {state.slow && (
          <p className="mt-3 text-xs text-fg-secondary">
            Evaluating industrial power, freight, and environmental compliance — still working…
          </p>
        )}
      </div>
    );
  }

  if (state.kind === 'unauthorized') {
    const publicScreenerLinkClass =
      'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-control bg-muted hover:bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]';
    return (
      <div className="space-y-2.5" data-testid="industrial-scorecard-guest-preview">
        <ProgressiveAuthGateCard
          testId="industrial-scorecard-auth-gate"
          title="Industrial & Data-Centre Siting Scorecard"
          description="Sign in to unlock full substation MVA capacity, spare breaker counts, truck freight drive-time tables, and NEMA EIA thresholds for this parcel."
          teaserMetrics={[
            {
              label: 'DMS Zoning',
              value: zoningCode ?? 'Unmapped',
              tone: zoningCode && /^(GI|RI)/i.test(zoningCode) ? 'success' : 'info',
            },
            {
              label: 'Substation MVA',
              value: 'Sign in to view',
              tone: 'warning',
            },
            {
              label: 'Freight & EIA',
              value: 'Locked preview',
              tone: 'neutral',
            },
          ]}
          teaserNotice={`${INDUSTRIAL_DMS_STATUTORY_NOTICE} ${GRID_CAPACITY_STATUTORY_NOTICE} ${GRID_UNMAPPED_SUPPLY_NOTE}`}
          onSignIn={onSignIn}
          onSignUp={onSignUp}
          onExportDossier={onExportDossier}
          exportDossierLabel="Order Siting Pack"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-default bg-elevated px-3.5 py-2.5">
          <p className="flex items-center gap-1.5 text-xs text-fg-secondary">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <span>Want a quick guest teaser across all 5 B2B siting verticals?</span>
          </p>
          {inRouter ? (
            <Link
              to="/infrastructure-siting"
              data-testid="industrial-public-screener-link"
              className={publicScreenerLinkClass}
            >
              <span>Open Public Siting Screener</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          ) : (
            <a
              href="/infrastructure-siting"
              data-testid="industrial-public-screener-link"
              className={publicScreenerLinkClass}
            >
              <span>Open Public Siting Screener</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    );
  }

  if (state.kind === 'forbidden') {
    return (
      <div className="rounded-xl border border-border-default bg-elevated p-4 flex items-start gap-3">
        <Lock className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
        <p className="text-sm text-fg-secondary">
          Your account does not have access to industrial siting scorecards.
        </p>
      </div>
    );
  }

  if (state.kind === 'offline') {
    return (
      <div className="rounded-xl border border-border-default bg-elevated p-4">
        <div className="flex items-start gap-3">
          <WifiOff className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
          <p className="text-sm text-fg-secondary">
            You appear to be offline. The industrial siting scorecard will load once your connection returns.
          </p>
        </div>
        <Button variant="secondary" size="sm" className="mt-3 min-h-[44px]" onClick={retry}>
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-state-error/40 bg-elevated p-4" role="alert">
      <p className="text-sm text-state-error">{state.message}</p>
      <Button variant="secondary" size="sm" className="mt-3 min-h-[44px]" onClick={retry}>
        <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
      </Button>
    </div>
  );
};
