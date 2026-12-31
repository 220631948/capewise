/**
 * ============================================================
 * FILE: src/components/planning/DevelopmentPrecedentSection.tsx
 * PURPOSE: Drawer container that fetches the statutory development-precedent
 *          history for the selected parcel and renders
 *          DevelopmentPrecedentCard across all core UI states.
 * RESPONSIBILITIES:
 *   - Extract the parcel identity from the selected ErfRecord.
 *   - Delegate 7-state async fetch lifecycle, slow-network timer, stale guard,
 *     and AbortController cleanup to useParcelIntelligenceQuery.
 *   - Delegate presentation of ready results to DevelopmentPrecedentCard and
 *     non-ready fallback states to ParcelSectionStatusCard.
 * ARCHITECTURE ROLE:
 *   Stateful container; the card stays a pure presenter.
 * KEY ELEMENTS:
 *   - DevelopmentPrecedentSection (exported component)
 * DEPENDENCIES:
 *   - ./DevelopmentPrecedentCard
 *   - @/hooks/useParcelIntelligenceQuery
 *   - @/components/ui/ParcelSectionStatusCard
 *   - @/services/planning/developmentPrecedentClient
 *   - @/types/spatial
 * DATA FLOW:
 *   Input:  ErfRecord of the selected parcel.
 *   Output: rendered card or one of the explicit fallback states.
 * CHANGE NOTES:
 *   - 2026-12-30: Refactored to reuse useParcelIntelligenceQuery and
 *     ParcelSectionStatusCard (adds AbortController cleanup and min-h-[44px]
 *     touch targets on Retry buttons).
 *   - 2026-12-01: Initial release; mounted in ParcelPlanningTab.
 * AI AGENT NOTES:
 *   - Never collapse an error or an upstream outage into the card's
 *     "no approval history on record" state — those are different claims.
 * ============================================================
 */
import React, { useMemo } from 'react';
import type { ErfRecord } from '@/types/spatial';
import type { DevelopmentPrecedentResult } from '@/types/developmentPrecedent';
import { ParcelSectionStatusCard } from '@/components/ui/ParcelSectionStatusCard';
import { useParcelIntelligenceQuery } from '@/hooks/useParcelIntelligenceQuery';
import { DevelopmentPrecedentCard } from './DevelopmentPrecedentCard';
import {
  extractParcelIdentity,
  fetchDevelopmentPrecedent,
} from '@/services/planning/developmentPrecedentClient';

const PRECEDENT_STATUS_MESSAGES = {
  empty: "Approval history is unavailable because this parcel's erf number or suburb is not present in the cadastral record.",
  slow: 'The municipal register is responding slowly — still working…',
  unauthorized: 'Sign in to view this parcel’s official approval history.',
  forbidden: 'Your account does not have access to this parcel’s approval history.',
  offline: 'You appear to be offline. The approval history will load when your connection returns.',
};

export const DevelopmentPrecedentSection: React.FC<{ feature: ErfRecord }> = ({ feature }) => {
  const identity = useMemo(() => extractParcelIdentity(feature), [feature]);
  const hasRequiredIdentity = Boolean(identity.erfNumber && identity.suburb);

  const { state, retry } = useParcelIntelligenceQuery<DevelopmentPrecedentResult>({
    enabled: hasRequiredIdentity,
    deps: [identity.sg26, identity.erfNumber, identity.suburb],
    fetcher: (signal) => fetchDevelopmentPrecedent(identity, { signal }),
    fallbackErrorMessage: 'Development precedent could not be loaded.',
  });

  if (state.kind === 'ready') {
    return <DevelopmentPrecedentCard result={state.result} />;
  }

  return (
    <ParcelSectionStatusCard
      state={state}
      onRetry={retry}
      messages={PRECEDENT_STATUS_MESSAGES}
    />
  );
};
