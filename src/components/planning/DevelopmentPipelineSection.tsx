/**
 * ============================================================
 * FILE: src/components/planning/DevelopmentPipelineSection.tsx
 * PURPOSE:
 *   Stateful 10-state container loading live City of Cape Town Submitted
 *   BDM & LUM pipeline cases for the selected parcel with an interactive
 * 100m / 250m (default) / 500m nearby-context radius selector.
 *
 * RESPONSIBILITIES:
 * - Extract sg26, [lng, lat] center, and optional parcelKey from ErfRecord.
 * - Handle Loading, Slow network, Success, Empty, Partial, Error, Retry,
 *     Unauthorized, Forbidden, and Offline states.
 * - Cancel AbortController and clear slow-network timer cleanly on unmount.
 *
 * ARCHITECTURE ROLE:
 *   Stateful wrapper mounted inside ParcelPlanningTab beneath
 *   DevelopmentPrecedentSection.
 *
 * KEY ELEMENTS:
 * - DevelopmentPipelineSection
 *
 * DEPENDENCIES:
 * - react, lucide-react, @/components/ui/Button
 * - ./DevelopmentPipelineCard
 * - @/services/planning/developmentPipelineClient
 * - @/types/spatial, @/types/developmentPipeline
 *
 * DATA FLOW:
 *   Input: ErfRecord
 *   Output: rendered DevelopmentPipelineCard or explicit fallback state
 *
 * CHANGE NOTES:
 * - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, RefreshCw, WifiOff } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import type {
  DevelopmentPipelineResult,
  DevelopmentPipelineTeaserSummary,
  PipelineRadiusOption,
} from '@/types/developmentPipeline';
import { AuthContext } from '@/contexts/AuthContext';
import {
  ProgressiveAuthGateCard,
  type ProgressiveAuthGateMetric,
} from '@/components/auth/ProgressiveAuthGateCard';
import { Button } from '@/components/ui/Button';
import { DevelopmentPipelineCard } from './DevelopmentPipelineCard';
import {
  extractPipelineIdentity,
  fetchDevelopmentPipeline,
  type DevelopmentPipelineClientDeps,
} from '@/services/planning/developmentPipelineClient';

type SectionState =
  | { kind: 'loading'; slow: boolean }
  | { kind: 'ready'; result: DevelopmentPipelineResult }
  | { kind: 'preview'; summary: DevelopmentPipelineTeaserSummary }
  | { kind: 'empty' }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

const SLOW_NETWORK_MS = 6_000;

export interface DevelopmentPipelineSectionProps {
  feature: ErfRecord;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onExportDossier?: () => void;
  clientDeps?: DevelopmentPipelineClientDeps;
}

function buildPipelineTeaserMetrics(
  summary: DevelopmentPipelineTeaserSummary,
): ProgressiveAuthGateMetric[] {
  return [
    {
      label: 'On parcel',
      value: summary.parcelActivityBand === 'none' ? 'None recorded' : summary.parcelActivityBand,
      tone: summary.hasParcelCases ? 'warning' : 'neutral',
    },
    {
      label: `Within ${summary.radiusMeters}m`,
      value: summary.nearbyActivityBand === 'none' ? 'None recorded' : summary.nearbyActivityBand,
      tone: summary.nearbyActivityBand !== 'none' ? 'info' : 'neutral',
    },
    {
      label: 'In circulation',
      value: summary.hasInCirculationCases ? 'Active' : 'None',
      tone: summary.hasInCirculationCases ? 'warning' : 'neutral',
    },
  ];
}
export const DevelopmentPipelineSection: React.FC<DevelopmentPipelineSectionProps> = ({
  feature,
  onSignIn,
  onSignUp,
  onExportDossier,
  clientDeps,
}) => {
  const authContext = useContext(AuthContext);
  const authUser = authContext?.user ?? null;
  const authUid = authUser?.uid ?? null;
  const authLoading = Boolean(authContext?.loading);
  const identity = useMemo(() => extractPipelineIdentity(feature), [feature]);
  const sg26 = identity.sg26;
  const lng = identity.center?.[0] ?? null;
  const lat = identity.center?.[1] ?? null;
  const parcelKey = identity.parcelKey;
  const [radiusMeters, setRadiusMeters] = useState<PipelineRadiusOption>(250);
  const [state, setState] = useState<SectionState>({ kind: 'loading', slow: false });
  const [reloadTick, setReloadTick] = useState(0);
  const runIdRef = useRef(0);

  const retry = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (lng === null || lat === null) {
      setState({ kind: 'empty' });
      return;
    }

    if (authLoading && !clientDeps?.getToken) {
      setState({ kind: 'loading', slow: false });
      return;
    }
    const requestIdentity = { sg26, center: [lng, lat] as [number, number], parcelKey };
    const runId = ++runIdRef.current;
    const controller = new AbortController();
    setState({ kind: 'loading', slow: false });
    const slowTimer = setTimeout(() => {
      if (runIdRef.current === runId) {
        setState({ kind: 'loading', slow: true });
      }
    }, SLOW_NETWORK_MS);

    const resolvedGetToken =
      clientDeps?.getToken ??
      (authContext
        ? async () => (authUser ? ((await authUser.getIdToken()) ?? null) : null)
        : undefined);

    fetchDevelopmentPipeline(requestIdentity, radiusMeters, {
      ...clientDeps,
      signal: controller.signal,
      getToken: resolvedGetToken,
    })
      .then((outcome) => {
        clearTimeout(slowTimer);
        if (controller.signal.aborted || runIdRef.current !== runId) return;
        switch (outcome.kind) {
          case 'ok':
          case 'unavailable':
            setState({ kind: 'ready', result: outcome.result });
            break;
          case 'preview':
            setState({ kind: 'preview', summary: outcome.summary });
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
        setState({ kind: 'error', message: 'Development pipeline could not be loaded.' });
      });

    return () => {
      clearTimeout(slowTimer);
      controller.abort();
    };
  }, [sg26, lng, lat, parcelKey, radiusMeters, reloadTick, authContext, authUser, authUid, authLoading, clientDeps]);

  if (state.kind === 'ready') {
    return (
      <div className="space-y-2">
        <DevelopmentPipelineCard
          result={state.result}
          radiusMeters={radiusMeters}
          onRadiusChange={setRadiusMeters}
        />
        {state.result.evidenceTier === 'UPSTREAM_UNAVAILABLE' && (
          <Button variant="secondary" size="sm" className="min-h-[44px]" onClick={retry}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
          </Button>
        )}
      </div>
    );
  }

  if (state.kind === 'preview') {
    return (
      <ProgressiveAuthGateCard
        title="Submitted BDM & Land Use Pipeline"
        description="Sign in to inspect individual building-plan and land-use case references, statuses, and surrounding applications."
        teaserMetrics={buildPipelineTeaserMetrics(state.summary)}
        teaserNotice={state.summary.statutoryNotice}
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onExportDossier={onExportDossier}
        testId="development-pipeline-gate"
      />
    );
  }

  if (state.kind === 'empty') {
    return (
      <div className="rounded-xl border border-border-default bg-elevated p-4 text-sm text-fg-secondary">
        Development pipeline lookup is unavailable because valid coordinates are missing for this parcel.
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
        <div className="h-4 w-2/5 rounded bg-muted animate-pulse" />
        <div className="mt-3 h-3 w-4/5 rounded bg-muted animate-pulse" />
        <div className="mt-2 h-3 w-3/5 rounded bg-muted animate-pulse" />
        {state.slow && (
          <p className="mt-3 text-xs text-fg-secondary">
            The municipal submitted-case register is responding slowly — still working…
          </p>
        )}
      </div>
    );
  }

  if (state.kind === 'unauthorized') {
    return (
      <ProgressiveAuthGateCard
        title="Submitted BDM & Land Use Pipeline"
        description="Sign in to inspect active BDM and Land Use applications for this parcel."
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onExportDossier={onExportDossier}
        testId="development-pipeline-gate"
      />
    );
  }

  if (state.kind === 'forbidden') {
    return (
      <div
        className="rounded-xl border border-border-default bg-elevated p-4 flex items-start gap-3"
        data-testid="development-pipeline-forbidden"
      >
        <Lock className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
        <p className="text-sm text-fg-secondary">
          Your account does not have access to this parcel’s development pipeline.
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
            You appear to be offline. Submitted BDM and Land Use applications will load once your connection returns.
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
