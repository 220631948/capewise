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

import React, { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import type {
  DevelopmentPipelineResult,
  PipelineRadiusOption,
} from '@/types/developmentPipeline';
import { Button } from '@/components/ui/Button';
import { ParcelSectionStatusCard } from '@/components/ui/ParcelSectionStatusCard';
import { useParcelIntelligenceQuery } from '@/hooks/useParcelIntelligenceQuery';
import { DevelopmentPipelineCard } from './DevelopmentPipelineCard';
import {
  extractPipelineIdentity,
  fetchDevelopmentPipeline,
} from '@/services/planning/developmentPipelineClient';

const PIPELINE_STATUS_MESSAGES = {
  empty: 'Development pipeline lookup is unavailable because valid coordinates are missing for this parcel.',
  slow: 'The municipal submitted-case register is responding slowly — still working…',
  unauthorized: 'Sign in to inspect active BDM and Land Use applications for this parcel.',
  forbidden: 'Your account does not have access to this parcel’s development pipeline.',
  offline: 'You appear to be offline. Submitted BDM and Land Use applications will load once your connection returns.',
};

export const DevelopmentPipelineSection: React.FC<{ feature: ErfRecord }> = ({ feature }) => {
  const identity = useMemo(() => extractPipelineIdentity(feature), [feature]);
  const sg26 = identity.sg26;
  const lng = identity.center?.[0] ?? null;
  const lat = identity.center?.[1] ?? null;
  const parcelKey = identity.parcelKey;
  const [radiusMeters, setRadiusMeters] = useState<PipelineRadiusOption>(250);

  const { state, retry } = useParcelIntelligenceQuery<DevelopmentPipelineResult>({
    enabled: lng !== null && lat !== null,
    deps: [sg26, lng, lat, parcelKey, radiusMeters],
    fetcher: (signal) =>
      fetchDevelopmentPipeline(
        { sg26, center: [lng as number, lat as number], parcelKey },
        radiusMeters,
        { signal },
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

  return (
    <ParcelSectionStatusCard
      state={state}
      onRetry={retry}
      messages={PIPELINE_STATUS_MESSAGES}
    />
  );
};
