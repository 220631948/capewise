/**
 * ============================================================
 * FILE: src/components/planning/DevelopmentPipelineSection.tsx
 * PURPOSE:
 *   Stateful 10-state container loading live City of Cape Town Submitted
 *   BDM & LUM pipeline cases for the selected parcel with an interactive
 *   100m / 250m (default) / 500m nearby-context radius selector.
 *
 * RESPONSIBILITIES:
 *   - Extract sg26, [lng, lat] center, and optional parcelKey from ErfRecord.
 *   - Delegate 7-state async fetch lifecycle, slow-network timer, stale guard,
 *     and AbortController cleanup to useParcelIntelligenceQuery.
 *   - Render DevelopmentPipelineCard on ready (with radius selector and
 *     UPSTREAM_UNAVAILABLE retry) and delegate non-ready status cards to
 *     ParcelSectionStatusCard.
 *
 * ARCHITECTURE ROLE:
 *   Stateful wrapper mounted inside ParcelPlanningTab beneath
 *   DevelopmentPrecedentSection.
 *
 * KEY ELEMENTS:
 *   - DevelopmentPipelineSection
 *
 * DEPENDENCIES:
 *   - react, lucide-react, @/components/ui/Button
 *   - @/hooks/useParcelIntelligenceQuery
 *   - @/components/ui/ParcelSectionStatusCard
 *   - ./DevelopmentPipelineCard
 *   - @/services/planning/developmentPipelineClient
 *   - @/types/spatial, @/types/developmentPipeline
 *
 * DATA FLOW:
 *   Input: ErfRecord
 *   Output: rendered DevelopmentPipelineCard or explicit fallback state
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Refactored to reuse useParcelIntelligenceQuery and ParcelSectionStatusCard.
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import React, { useContext, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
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
import { ParcelSectionStatusCard } from '@/components/ui/ParcelSectionStatusCard';
import { useParcelIntelligenceQuery } from '@/hooks/useParcelIntelligenceQuery';
import { DevelopmentPipelineCard } from './DevelopmentPipelineCard';
import {
  extractPipelineIdentity,
  fetchDevelopmentPipeline,
  type DevelopmentPipelineClientDeps,
} from '@/services/planning/developmentPipelineClient';

const PIPELINE_STATUS_MESSAGES = {
  empty: 'Development pipeline lookup is unavailable because valid coordinates are missing for this parcel.',
  slow: 'The municipal submitted-case register is responding slowly — still working…',
  unauthorized: 'Sign in to inspect active BDM and Land Use applications for this parcel.',
  forbidden: 'Your account does not have access to this parcel’s development pipeline.',
  offline: 'You appear to be offline. Submitted BDM and Land Use applications will load once your connection returns.',
};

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
  const resolvedGetToken =
    clientDeps?.getToken ??
    (authContext
      ? async () => (authUser ? ((await authUser.getIdToken()) ?? null) : null)
      : undefined);

  const { state, retry } = useParcelIntelligenceQuery<
    DevelopmentPipelineResult,
    DevelopmentPipelineTeaserSummary
  >({
    enabled: lng !== null && lat !== null,
    pending: authLoading && !clientDeps?.getToken,
    deps: [sg26, lng, lat, parcelKey, radiusMeters, authUid, Boolean(authContext)],
    fetcher: (signal) =>
      fetchDevelopmentPipeline(
        { sg26, center: [lng as number, lat as number], parcelKey },
        radiusMeters,
        { ...clientDeps, signal, getToken: resolvedGetToken },
      ),
    fallbackErrorMessage: 'Development pipeline could not be loaded.',
  });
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

  return (
    <ParcelSectionStatusCard
      state={state}
      onRetry={retry}
      messages={PIPELINE_STATUS_MESSAGES}
      forbiddenTestId="development-pipeline-forbidden"
    />
  );
};
