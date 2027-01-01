/**
 * ============================================================
 * FILE: src/components/infrastructure/GridCapacitySection.tsx
 * PURPOSE:
 *   Stateful 10-state container fetching live City of Cape Town electrical
 * grid capacity (Transmission & Distribution) for the selected parcel.
 *
 * RESPONSIBILITIES:
 * - Extract sg26 and [lng, lat] center from ErfRecord.
 * - Handle Loading, Slow network, Success, Empty, Partial, Error, Retry,
 *     Unauthorized, Forbidden, and Offline states.
 * - Cancel AbortController and clear slow-network timer cleanly on unmount.
 *
 * ARCHITECTURE ROLE:
 *   Stateful wrapper mounted inside ParcelPlanningTab beneath
 *   DevelopmentPipelineSection.
 *
 * KEY ELEMENTS:
 * - GridCapacitySection
 *
 * DEPENDENCIES:
 * - react, lucide-react, @/components/ui/Button
 * - ./GridCapacityCard
 * - @/services/infrastructure/gridCapacityClient
 * - @/types/spatial, @/types/gridCapacity
 *
 * DATA FLOW:
 *   Input: ErfRecord
 *   Output: rendered GridCapacityCard or explicit fallback state
 *
 * CHANGE NOTES:
 * - 2026-12-30: Upgraded signed-out guest path to fetch bounded public preview
 *   (GET /api/public/infrastructure/grid-capacity) and render GridCapacityPublicPreviewCard
 *   with /grid-capacity, sign-in, and R450 TIER_2_FEASIBILITY checkout CTAs.
 * - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, RefreshCw, WifiOff } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import type {
  GridCapacityBand,
  GridCapacityResult,
  GridCapacityTeaserSummary,
  PublicGridCapacityPreview,
} from '@/types/gridCapacity';
import { AuthContext } from '@/contexts/AuthContext';
import {
  ProgressiveAuthGateCard,
  type ProgressiveAuthGateMetric,
} from '@/components/auth/ProgressiveAuthGateCard';
import { Button } from '@/components/ui/Button';
import { GridCapacityCard } from './GridCapacityCard';
import { GridCapacityPublicPreviewCard } from './GridCapacityPublicPreviewCard';
import {
  extractGridIdentity,
  fetchGridCapacity,
  fetchPublicGridCapacity,
  type GridCapacityClientDeps,
} from '@/services/infrastructure/gridCapacityClient';
import { buildGridCapacityScreenerPath } from '@/utils/gridCapacityScreenerUrl';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

type SectionState =
  | { kind: 'loading'; slow: boolean }
  | { kind: 'ready'; result: GridCapacityResult }
  | { kind: 'preview'; summary: GridCapacityTeaserSummary }
  | { kind: 'public-preview'; preview: PublicGridCapacityPreview }
  | { kind: 'unauthorized' }
  | { kind: 'empty' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

const SLOW_NETWORK_MS = 6_000;

function extractParcelLabels(feature: ErfRecord): { erfNumber: string; suburb: string } {
  const anyFeat = feature as unknown as Record<string, unknown>;
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const clean = (v: unknown): string =>
    typeof v === 'string' && v.trim() !== '' ? v.trim() : typeof v === 'number' ? String(v) : '';

  const erfNumber =
    clean(anyFeat.erfNumber) ||
    clean(props.erfNumber) ||
    clean(props.ERF_NO) ||
    clean(props.erf_no) ||
    '';

  const suburb =
    clean(anyFeat.suburb) ||
    clean(props.suburb) ||
    clean(props.SUBURB) ||
    clean(props.OFC_SBRB_NAME) ||
    '';

  return { erfNumber, suburb };
}

export interface GridCapacitySectionProps {
  feature: ErfRecord;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onExportDossier?: () => void;
  clientDeps?: GridCapacityClientDeps;
}

function formatCapacityBand(band: GridCapacityBand): string {
  switch (band) {
    case 'available':
      return 'Spare headroom';
    case 'constrained':
      return 'Constrained';
    case 'unmapped':
      return 'Unmapped / Eskom';
    default:
      return 'Indicative';
  }
}

function buildGridTeaserMetrics(
  summary: GridCapacityTeaserSummary,
): ProgressiveAuthGateMetric[] {
  const bandTone =
    summary.capacityBand === 'available'
      ? 'success'
      : summary.capacityBand === 'constrained'
        ? 'warning'
        : 'neutral';

  return [
    {
      label: 'Capacity tier',
      value: formatCapacityBand(summary.capacityBand),
      tone: bandTone,
    },
    {
      label: 'Transmission',
      value: summary.hasTransmissionCoverage ? 'Mapped' : 'Unmapped',
      tone: summary.hasTransmissionCoverage ? 'info' : 'neutral',
    },
    {
      label: 'Distribution',
      value: summary.hasDistributionCoverage ? 'Mapped' : 'Unmapped',
      tone: summary.hasDistributionCoverage ? 'info' : 'neutral',
    },
  ];
}
export const GridCapacitySection: React.FC<GridCapacitySectionProps> = ({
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
  const identity = useMemo(() => extractGridIdentity(feature), [feature]);
  const parcelLabels = useMemo(() => extractParcelLabels(feature), [feature]);
  const sg26 = identity.sg26;
  const lng = identity.center?.[0] ?? null;
  const lat = identity.center?.[1] ?? null;
  const [state, setState] = useState<SectionState>({ kind: 'loading', slow: false });
  const [reloadTick, setReloadTick] = useState(0);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const runIdRef = useRef(0);

  const retry = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  const screenerHref = useMemo(
    () =>
      buildGridCapacityScreenerPath({
        lng,
        lat,
        erf: parcelLabels.erfNumber || null,
        suburb: parcelLabels.suburb || null,
        sg26,
      }),
    [lng, lat, parcelLabels.erfNumber, parcelLabels.suburb, sg26],
  );
  useEffect(() => {
    if (lng === null || lat === null) {
      setState({ kind: 'empty' });
      return;
    }

    if (authLoading && !clientDeps?.getToken) {
      setState({ kind: 'loading', slow: false });
      return;
    }
    const requestIdentity = { sg26, center: [lng, lat] as [number, number] };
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

    fetchGridCapacity(requestIdentity, {
      ...clientDeps,
      signal: controller.signal,
      getToken: resolvedGetToken,
    })
      .then(async (outcome) => {
        if (controller.signal.aborted || runIdRef.current !== runId) return;
        if (outcome.kind === 'unauthorized') {
          const publicOutcome = await fetchPublicGridCapacity(requestIdentity, {
            fetchImpl: clientDeps?.fetchImpl,
            timeoutMs: clientDeps?.timeoutMs,
            signal: controller.signal,
          });
          clearTimeout(slowTimer);
          if (controller.signal.aborted || runIdRef.current !== runId) return;
          switch (publicOutcome.kind) {
            case 'ok':
            case 'unavailable':
              setState({ kind: 'public-preview', preview: publicOutcome.preview });
              break;
            case 'offline':
              setState({ kind: 'offline' });
              break;
            case 'error':
              setState({ kind: 'unauthorized' });
              break;
          }
          return;
        }

        clearTimeout(slowTimer);
        switch (outcome.kind) {
          case 'ok':
          case 'unavailable':
            setState({ kind: 'ready', result: outcome.result });
            break;
          case 'preview':
            setState({ kind: 'preview', summary: outcome.summary });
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
        setState({ kind: 'error', message: 'Electrical grid capacity could not be loaded.' });
      });

    return () => {
      clearTimeout(slowTimer);
      controller.abort();
    };
  }, [sg26, lng, lat, reloadTick, authContext, authUser, authUid, authLoading, clientDeps]);

  if (state.kind === 'ready') {
    const featureZoning =
      feature.zoning ??
      (typeof feature.properties?.zoning === 'string' ? feature.properties.zoning : null);
    return (
      <div className="space-y-2">
        <GridCapacityCard result={state.result} zoning={featureZoning} />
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
        title="Electrical Grid Capacity"
        description="Sign in to view switching-station details, installed and firm MVA headroom, spare breakers, and fault levels."
        teaserMetrics={buildGridTeaserMetrics(state.summary)}
        teaserNotice={state.summary.statutoryNotice}
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onExportDossier={onExportDossier}
        testId="grid-capacity-gate"
      />
    );
  }

  if (state.kind === 'public-preview') {
    return (
      <div className="space-y-2">
        <GridCapacityPublicPreviewCard
          preview={state.preview}
          erfNumber={parcelLabels.erfNumber}
          suburb={parcelLabels.suburb}
          screenerHref={screenerHref}
          showSignInLink
          onOrderFeasibilityDossier={
            parcelLabels.erfNumber ? () => setCheckoutOpen(true) : undefined
          }
        />
        {state.preview.energizabilityTier === 'UPSTREAM_UNAVAILABLE' && (
          <Button variant="secondary" size="sm" className="min-h-[44px]" onClick={retry}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
          </Button>
        )}
        {checkoutOpen && (
          <Suspense fallback={null}>
            <CommercialSnapshotCheckoutModal
              isOpen={checkoutOpen}
              onClose={() => setCheckoutOpen(false)}
              erfNumber={parcelLabels.erfNumber}
              suburb={parcelLabels.suburb}
              initialProfile="TIER_2_FEASIBILITY"
            />
          </Suspense>
        )}
      </div>
    );
  }

  if (state.kind === 'empty') {
    return (
      <div className="rounded-xl border border-border-default bg-elevated p-4 text-sm text-fg-secondary">
        Grid capacity lookup is unavailable because valid coordinates are missing for this parcel.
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
            The municipal electricity capacity register is responding slowly — still working…
          </p>
        )}
      </div>
    );
  }

  if (state.kind === 'unauthorized') {
    return (
      <ProgressiveAuthGateCard
        title="Electrical Grid Capacity"
        description="Sign in to view electrical grid capacity zones for this parcel."
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onExportDossier={onExportDossier}
        testId="grid-capacity-gate"
      />
    );
  }
  if (state.kind === 'forbidden') {
    return (
      <div
        className="rounded-xl border border-border-default bg-elevated p-4 flex items-start gap-3"
        data-testid="grid-capacity-forbidden"
      >
        <Lock className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
        <p className="text-sm text-fg-secondary">
          Your account does not have access to electrical grid capacity data.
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
            You appear to be offline. Electrical grid capacity will load once your connection returns.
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
