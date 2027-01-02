/**
 * ============================================================
 * FILE: src/components/infrastructure/GridCapacitySection.tsx
 * PURPOSE:
 *   Stateful 10-state container fetching live City of Cape Town electrical
 *   grid capacity (Transmission & Distribution) for the selected parcel.
 *
 * RESPONSIBILITIES:
 *   - Extract sg26 and [lng, lat] center from ErfRecord.
 *   - Delegate 7-state async fetch lifecycle, slow-network timer, stale guard,
 *     and AbortController cleanup to useParcelIntelligenceQuery.
 *   - Render GridCapacityCard on ready (with UPSTREAM_UNAVAILABLE retry) and
 *     delegate non-ready status cards to ParcelSectionStatusCard.
 *
 * ARCHITECTURE ROLE:
 *   Stateful wrapper mounted inside ParcelPlanningTab beneath
 *   DevelopmentPipelineSection.
 *
 * KEY ELEMENTS:
 *   - GridCapacitySection
 *
 * DEPENDENCIES:
 *   - react, lucide-react, @/components/ui/Button
 *   - @/hooks/useParcelIntelligenceQuery
 *   - @/components/ui/ParcelSectionStatusCard
 *   - ./GridCapacityCard
 *   - @/services/infrastructure/gridCapacityClient
 *   - @/types/spatial, @/types/gridCapacity
 *
 * DATA FLOW:
 *   Input: ErfRecord
 *   Output: rendered GridCapacityCard or explicit fallback state
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Upgraded signed-out guest path to fetch bounded public preview
 *     (GET /api/public/infrastructure/grid-capacity) and render GridCapacityPublicPreviewCard
 *     with /grid-capacity, sign-in, and R450 TIER_2_FEASIBILITY checkout CTAs.
 *   - 2026-12-30: Refactored to reuse useParcelIntelligenceQuery and ParcelSectionStatusCard.
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import React, { lazy, Suspense, useContext, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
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
import { ParcelSectionStatusCard } from '@/components/ui/ParcelSectionStatusCard';
import { useParcelIntelligenceQuery } from '@/hooks/useParcelIntelligenceQuery';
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

type GridCapacityPreviewPayload =
  | { mode: 'teaser'; summary: GridCapacityTeaserSummary }
  | { mode: 'public'; preview: PublicGridCapacityPreview };

const GRID_STATUS_MESSAGES = {
  empty: 'Grid capacity lookup is unavailable because valid coordinates are missing for this parcel.',
  slow: 'The municipal electricity capacity register is responding slowly — still working…',
  unauthorized: 'Sign in to view electrical grid capacity zones for this parcel.',
  forbidden: 'Your account does not have access to electrical grid capacity data.',
  offline: 'You appear to be offline. Electrical grid capacity will load once your connection returns.',
};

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
  const [checkoutOpen, setCheckoutOpen] = useState(false);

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

  const resolvedGetToken =
    clientDeps?.getToken ??
    (authContext
      ? async () => (authUser ? ((await authUser.getIdToken()) ?? null) : null)
      : undefined);

  const { state, retry } = useParcelIntelligenceQuery<
    GridCapacityResult,
    GridCapacityPreviewPayload
  >({
    enabled: lng !== null && lat !== null,
    pending: authLoading && !clientDeps?.getToken,
    deps: [sg26, lng, lat, authUid, Boolean(authContext)],
    fetcher: async (signal) => {
      const requestIdentity = { sg26, center: [lng as number, lat as number] as [number, number] };
      const outcome = await fetchGridCapacity(requestIdentity, {
        ...clientDeps,
        signal,
        getToken: resolvedGetToken,
      });
      if (outcome.kind === 'unauthorized') {
        const publicOutcome = await fetchPublicGridCapacity(requestIdentity, {
          fetchImpl: clientDeps?.fetchImpl,
          timeoutMs: clientDeps?.timeoutMs,
          signal,
        });
        switch (publicOutcome.kind) {
          case 'ok':
          case 'unavailable':
            return {
              kind: 'preview',
              summary: { mode: 'public', preview: publicOutcome.preview },
            };
          case 'offline':
            return { kind: 'offline' };
          case 'error':
            return { kind: 'unauthorized' };
        }
      }
      if (outcome.kind === 'preview') {
        return {
          kind: 'preview',
          summary: { mode: 'teaser', summary: outcome.summary },
        };
      }
      return outcome;
    },
    fallbackErrorMessage: 'Electrical grid capacity could not be loaded.',
  });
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
    if (state.summary.mode === 'public') {
      return (
        <div className="space-y-2">
          <GridCapacityPublicPreviewCard
            preview={state.summary.preview}
            erfNumber={parcelLabels.erfNumber}
            suburb={parcelLabels.suburb}
            screenerHref={screenerHref}
            showSignInLink
            onOrderFeasibilityDossier={
              parcelLabels.erfNumber ? () => setCheckoutOpen(true) : undefined
            }
          />
          {state.summary.preview.energizabilityTier === 'UPSTREAM_UNAVAILABLE' && (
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

    return (
      <ProgressiveAuthGateCard
        title="Electrical Grid Capacity"
        description="Sign in to view switching-station details, installed and firm MVA headroom, spare breakers, and fault levels."
        teaserMetrics={buildGridTeaserMetrics(state.summary.summary)}
        teaserNotice={state.summary.summary.statutoryNotice}
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onExportDossier={onExportDossier}
        testId="grid-capacity-gate"
      />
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

  return (
    <ParcelSectionStatusCard
      state={state}
      onRetry={retry}
      messages={GRID_STATUS_MESSAGES}
      forbiddenTestId="grid-capacity-forbidden"
    />
  );
};
