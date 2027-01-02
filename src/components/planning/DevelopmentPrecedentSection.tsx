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
import React, { useContext, useMemo } from 'react';
import type { ErfRecord } from '@/types/spatial';
import type {
  DevelopmentPrecedentResult,
  DevelopmentPrecedentTeaserSummary,
} from '@/types/developmentPrecedent';
import { AuthContext } from '@/contexts/AuthContext';
import {
  ProgressiveAuthGateCard,
  type ProgressiveAuthGateMetric,
} from '@/components/auth/ProgressiveAuthGateCard';
import { ParcelSectionStatusCard } from '@/components/ui/ParcelSectionStatusCard';
import { useParcelIntelligenceQuery } from '@/hooks/useParcelIntelligenceQuery';
import { DevelopmentPrecedentCard } from './DevelopmentPrecedentCard';
import {
  extractParcelIdentity,
  fetchDevelopmentPrecedent,
  type DevelopmentPrecedentClientDeps,
} from '@/services/planning/developmentPrecedentClient';

const PRECEDENT_STATUS_MESSAGES = {
  empty: "Approval history is unavailable because this parcel's erf number or suburb is not present in the cadastral record.",
  slow: 'The municipal register is responding slowly — still working…',
  unauthorized: 'Sign in to view this parcel’s official approval history.',
  forbidden: 'Your account does not have access to this parcel’s approval history.',
  offline: 'You appear to be offline. The approval history will load when your connection returns.',
};

export interface DevelopmentPrecedentSectionProps {
  feature: ErfRecord;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onExportDossier?: () => void;
  clientDeps?: DevelopmentPrecedentClientDeps;
}

function buildPrecedentTeaserMetrics(
  summary: DevelopmentPrecedentTeaserSummary,
): ProgressiveAuthGateMetric[] {
  const activityLabel =
    summary.latestActivityWindow === 'recent'
      ? 'Last 5 yrs'
      : summary.latestActivityWindow === 'historical'
        ? 'Older'
        : 'None';

  return [
    {
      label: 'Recorded plans',
      value: summary.recordCountBand === 'none' ? 'None recorded' : summary.recordCountBand,
      tone: summary.hasRecords ? 'info' : 'neutral',
    },
    {
      label: 'Completed works',
      value: summary.hasCompletedWorks ? 'Yes' : 'None recorded',
      tone: summary.hasCompletedWorks ? 'success' : 'neutral',
    },
    {
      label: 'Latest activity',
      value: activityLabel,
      tone: 'neutral',
    },
  ];
}
export const DevelopmentPrecedentSection: React.FC<DevelopmentPrecedentSectionProps> = ({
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
  const identity = useMemo(() => extractParcelIdentity(feature), [feature]);
  const hasRequiredIdentity = Boolean(identity.erfNumber && identity.suburb);

  const resolvedGetToken =
    clientDeps?.getToken ??
    (authContext
      ? async () => (authUser ? ((await authUser.getIdToken()) ?? null) : null)
      : undefined);

  const { state, retry } = useParcelIntelligenceQuery<
    DevelopmentPrecedentResult,
    DevelopmentPrecedentTeaserSummary
  >({
    enabled: hasRequiredIdentity,
    pending: authLoading && !clientDeps?.getToken,
    deps: [identity.sg26, identity.erfNumber, identity.suburb, authUid, Boolean(authContext)],
    fetcher: (signal) =>
      fetchDevelopmentPrecedent(identity, {
        ...clientDeps,
        signal,
        getToken: resolvedGetToken,
      }),
    fallbackErrorMessage: 'Development precedent could not be loaded.',
  });

  if (state.kind === 'ready') {
    return <DevelopmentPrecedentCard result={state.result} />;
  }

  if (state.kind === 'preview') {
    return (
      <ProgressiveAuthGateCard
        title="Building-Plan Approval History"
        description="Sign in to inspect full municipal case records, approval dates, floor areas, and declared work values for this parcel."
        teaserMetrics={buildPrecedentTeaserMetrics(state.summary)}
        teaserNotice={state.summary.statutoryNotice}
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onExportDossier={onExportDossier}
        testId="development-precedent-gate"
      />
    );
  }

  if (state.kind === 'unauthorized') {
    return (
      <ProgressiveAuthGateCard
        title="Building-Plan Approval History"
        description="Sign in to view this parcel’s official approval history."
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onExportDossier={onExportDossier}
        testId="development-precedent-gate"
      />
    );
  }
  return (
    <ParcelSectionStatusCard
      state={state}
      onRetry={retry}
      messages={PRECEDENT_STATUS_MESSAGES}
      forbiddenTestId="development-precedent-forbidden"
    />
  );
};
