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
 *   - 2026-12-30: Refactored to reuse useParcelIntelligenceQuery and ParcelSectionStatusCard.
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import React, { useContext, useMemo } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import type {
  GridCapacityBand,
  GridCapacityResult,
  GridCapacityTeaserSummary,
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
import {
  extractGridIdentity,
  fetchGridCapacity,
  type GridCapacityClientDeps,
} from '@/services/infrastructure/gridCapacityClient';

const GRID_STATUS_MESSAGES = {
  empty: 'Grid capacity lookup is unavailable because valid coordinates are missing for this parcel.',
  slow: 'The municipal electricity capacity register is responding slowly — still working…',
  unauthorized: 'Sign in to view electrical grid capacity zones for this parcel.',
  forbidden: 'Your account does not have access to electrical grid capacity data.',
  offline: 'You appear to be offline. Electrical grid capacity will load once your connection returns.',
};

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
  const sg26 = identity.sg26;
  const lng = identity.center?.[0] ?? null;
  const lat = identity.center?.[1] ?? null;
  const resolvedGetToken =
    clientDeps?.getToken ??
    (authContext
      ? async () => (authUser ? ((await authUser.getIdToken()) ?? null) : null)
      : undefined);

  const { state, retry } = useParcelIntelligenceQuery<
    GridCapacityResult,
    GridCapacityTeaserSummary
  >({
    enabled: lng !== null && lat !== null,
    pending: authLoading && !clientDeps?.getToken,
    deps: [sg26, lng, lat, authUid, Boolean(authContext)],
    fetcher: (signal) =>
      fetchGridCapacity(
        { sg26, center: [lng as number, lat as number] },
        { ...clientDeps, signal, getToken: resolvedGetToken },
      ),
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
