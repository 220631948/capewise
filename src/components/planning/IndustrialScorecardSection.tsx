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
 *   - 2027-01-01: Gated automatic fetches with getZoningDetails() so only Industrial,
 *     Mixed Use, and Commercial parcels auto-fetch; residential/other parcels render
 *     a compact on-demand trigger.
 * ============================================================
 */

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Factory, Lock, RefreshCw, WifiOff } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import type { IndustrialSitingScorecard } from '@/types/industrialScorecard';
import { AuthContext } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import { getZoningDetails } from '@/utils/zoningLookup';
import { IndustrialScorecardCard } from './IndustrialScorecardCard';
import {
  extractIndustrialParcelIdentity,
  fetchIndustrialScorecard,
  type IndustrialScorecardClientDeps,
} from '@/services/planning/industrialScorecardClient';

const AUTO_FETCH_ZONING_CATEGORIES = new Set(['Industrial', 'Mixed Use', 'Commercial']);

export function shouldAutoFetchIndustrialScorecard(zoningCode?: string | null): boolean {
  const details = getZoningDetails(zoningCode ?? undefined);
  return AUTO_FETCH_ZONING_CATEGORIES.has(details.category);
}

type SectionState =
  | { kind: 'gated' }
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
  clientDeps?: IndustrialScorecardClientDeps;
}

export const IndustrialScorecardSection: React.FC<IndustrialScorecardSectionProps> = ({
  feature,
  clientDeps,
}) => {
  const authContext = useContext(AuthContext);
  const authUser = authContext?.user ?? null;
  const authUid = authUser?.uid ?? null;
  const authLoading = Boolean(authContext?.loading);

  const identity = useMemo(() => extractIndustrialParcelIdentity(feature), [feature]);
  const parcelId = identity.parcelId;
  const sg26 = identity.sg26;
  const lng = identity.center?.[0] ?? null;
  const lat = identity.center?.[1] ?? null;
  const zoningCode = identity.zoningCode;
  const areaSqm = identity.areaSqm;

  const zoningDetails = useMemo(
    () => getZoningDetails(zoningCode ?? undefined),
    [zoningCode],
  );
  const shouldAutoFetch = useMemo(
    () => AUTO_FETCH_ZONING_CATEGORIES.has(zoningDetails.category),
    [zoningDetails.category],
  );
  const [manualOptInParcelId, setManualOptInParcelId] = useState<string | null>(null);
  const isFetchEnabled = shouldAutoFetch || (parcelId !== null && manualOptInParcelId === parcelId);

  const [state, setState] = useState<SectionState>(() =>
    shouldAutoFetch ? { kind: 'loading', slow: false } : { kind: 'gated' }
  );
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

    if (!isFetchEnabled) {
      setState({ kind: 'gated' });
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
  }, [parcelId, sg26, lng, lat, zoningCode, areaSqm, isFetchEnabled, reloadTick, authUid, authLoading, authUser, authContext, clientDeps]);

  if (state.kind === 'gated') {
    return (
      <div
        data-testid="industrial-scorecard-gated"
        className="rounded-xl border border-border-default bg-elevated px-3.5 py-3 flex items-center justify-between gap-3"
      >
        <div className="min-w-0">
          <p className="text-xs font-semibold text-fg-primary flex items-center gap-1.5">
            <Factory className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            Industrial &amp; Data-Centre Scorecard
          </p>
          <p className="text-xs text-fg-secondary">
            Skipped automatically for {zoningDetails.code} ({zoningDetails.category}) parcels. Run on demand if evaluating industrial conversion.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="min-h-[44px] shrink-0"
          onClick={() => {
            if (parcelId) {
              setManualOptInParcelId(parcelId);
            }
          }}
        >
          Load Scorecard
        </Button>
      </div>
    );
  }

  if (state.kind === 'ready') {
    const hasDegradedUpstream =
      state.scorecard.grid.evidenceTier === 'UPSTREAM_UNAVAILABLE' ||
      state.scorecard.freight.status !== 'available';

    return (
      <div className="space-y-2">
        <IndustrialScorecardCard scorecard={state.scorecard} />
        {hasDegradedUpstream && (
          <Button variant="secondary" size="sm" className="min-h-[44px]" onClick={retry}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Refresh Scorecard
          </Button>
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

  if (state.kind === 'unauthorized' || state.kind === 'forbidden') {
    return (
      <div className="rounded-xl border border-border-default bg-elevated p-4 flex items-start gap-3">
        <Lock className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
        <p className="text-sm text-fg-secondary">
          {state.kind === 'unauthorized'
            ? 'Sign in to view the industrial and data-centre siting scorecard for this parcel.'
            : 'Your account does not have access to industrial siting scorecards.'}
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
