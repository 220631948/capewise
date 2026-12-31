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

import React, { useMemo } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import type { GridCapacityResult } from '@/types/gridCapacity';
import { Button } from '@/components/ui/Button';
import { ParcelSectionStatusCard } from '@/components/ui/ParcelSectionStatusCard';
import { useParcelIntelligenceQuery } from '@/hooks/useParcelIntelligenceQuery';
import { GridCapacityCard } from './GridCapacityCard';
import {
  extractGridIdentity,
  fetchGridCapacity,
} from '@/services/infrastructure/gridCapacityClient';

const GRID_STATUS_MESSAGES = {
  empty: 'Grid capacity lookup is unavailable because valid coordinates are missing for this parcel.',
  slow: 'The municipal electricity capacity register is responding slowly — still working…',
  unauthorized: 'Sign in to view electrical grid capacity zones for this parcel.',
  forbidden: 'Your account does not have access to electrical grid capacity data.',
  offline: 'You appear to be offline. Electrical grid capacity will load once your connection returns.',
};

export const GridCapacitySection: React.FC<{ feature: ErfRecord }> = ({ feature }) => {
  const identity = useMemo(() => extractGridIdentity(feature), [feature]);
  const sg26 = identity.sg26;
  const lng = identity.center?.[0] ?? null;
  const lat = identity.center?.[1] ?? null;

  const { state, retry } = useParcelIntelligenceQuery<GridCapacityResult>({
    enabled: lng !== null && lat !== null,
    deps: [sg26, lng, lat],
    fetcher: (signal) =>
      fetchGridCapacity(
        { sg26, center: [lng as number, lat as number] },
        { signal },
      ),
    fallbackErrorMessage: 'Electrical grid capacity could not be loaded.',
  });

  if (state.kind === 'ready') {
    return (
      <div className="space-y-2">
        <GridCapacityCard result={state.result} />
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
      messages={GRID_STATUS_MESSAGES}
    />
  );
};
