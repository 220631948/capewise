/**
 * ============================================================
 * FILE: src/components/planning/DevelopmentPrecedentSection.tsx
 * PURPOSE: Drawer container that fetches the statutory development-precedent
 *          history for the selected parcel and renders
 *          DevelopmentPrecedentCard across all core UI states.
 * RESPONSIBILITIES:
 *   - Extract the parcel identity from the selected ErfRecord.
 *   - Fetch GET /api/planning/parcels/:sg26/development-precedent via the
 *     client service and hold loading / success / empty / error /
 *     unauthorized / forbidden / offline / slow-network / retry states.
 *   - Delegate presentation of the result to DevelopmentPrecedentCard.
 * ARCHITECTURE ROLE:
 *   Stateful container; the card stays a pure presenter.
 * KEY ELEMENTS:
 *   - DevelopmentPrecedentSection (exported component)
 * DEPENDENCIES:
 *   - ./DevelopmentPrecedentCard
 *   - @/services/planning/developmentPrecedentClient
 *   - @/components/ui/Button
 *   - @/types/spatial
 * DATA FLOW:
 *   Input:  ErfRecord of the selected parcel.
 *   Output: rendered card or one of the explicit fallback states.
 * CHANGE NOTES:
 *   - 2026-12-01: Initial release; mounted in ParcelPlanningTab.
 * AI AGENT NOTES:
 *   - Never collapse an error or an upstream outage into the card's
 *     "no approval history on record" state — those are different claims.
 * ============================================================
 */
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, WifiOff, Lock } from 'lucide-react';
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
import { DevelopmentPrecedentCard } from './DevelopmentPrecedentCard';
import {
  extractParcelIdentity,
  fetchDevelopmentPrecedent,
  type DevelopmentPrecedentClientDeps,
  type DevelopmentPrecedentFetchOutcome,
} from '@/services/planning/developmentPrecedentClient';
import { Button } from '@/components/ui/Button';

type SectionState =
  | { kind: 'loading'; slow: boolean }
  | { kind: 'ready'; result: DevelopmentPrecedentResult }
  | { kind: 'preview'; summary: DevelopmentPrecedentTeaserSummary }
  | { kind: 'empty' }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

const SLOW_NETWORK_MS = 6000;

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
  const identityKey = `${identity.sg26 ?? ''}|${identity.erfNumber ?? ''}|${identity.suburb ?? ''}`;

  const [state, setState] = useState<SectionState>({ kind: 'loading', slow: false });
  const runIdRef = useRef(0);

  const run = useCallback(() => {
    const runId = ++runIdRef.current;
    if (authLoading && !clientDeps?.getToken) {
      setState({ kind: 'loading', slow: false });
      return;
    }

    setState({ kind: 'loading', slow: false });
    const slowTimer = setTimeout(() => {
      if (runIdRef.current === runId) setState({ kind: 'loading', slow: true });
    }, SLOW_NETWORK_MS);

    const resolvedGetToken =
      clientDeps?.getToken ??
      (authContext
        ? async () => (authUser ? ((await authUser.getIdToken()) ?? null) : null)
        : undefined);

    fetchDevelopmentPrecedent(identity, {
      ...clientDeps,
      getToken: resolvedGetToken,
    })
      .then((outcome: DevelopmentPrecedentFetchOutcome) => {
        clearTimeout(slowTimer);
        if (runIdRef.current !== runId) return;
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
            if (!identity.erfNumber || !identity.suburb) {
              setState({ kind: 'empty' });
            } else {
              setState({ kind: 'error', message: outcome.message });
            }
            break;
        }
      })
      .catch(() => {
        clearTimeout(slowTimer);
        if (runIdRef.current !== runId) return;
        setState({ kind: 'error', message: 'Development precedent could not be loaded.' });
      });
  }, [identity, authContext, authUser, authLoading, clientDeps]);

  useEffect(() => {
    run();
  }, [run, identityKey, authUid]);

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

  if (state.kind === 'empty') {
    return (
      <div className="rounded-xl border border-border-default bg-elevated p-4 text-sm text-fg-secondary">
        Approval history is unavailable because this parcel's erf number or suburb is not present in the cadastral record.
      </div>
    );
  }

  if (state.kind === 'loading') {
    return (
      <div className="rounded-xl border border-border-default bg-elevated p-4" aria-busy="true" aria-live="polite">
        <div className="h-4 w-2/5 rounded bg-muted animate-pulse" />
        <div className="mt-3 h-3 w-4/5 rounded bg-muted animate-pulse" />
        <div className="mt-2 h-3 w-3/5 rounded bg-muted animate-pulse" />
        {state.slow && (
          <p className="mt-3 text-xs text-fg-secondary">
            The municipal register is responding slowly — still working…
          </p>
        )}
      </div>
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

  if (state.kind === 'forbidden') {
    return (
      <div
        className="rounded-xl border border-border-default bg-elevated p-4 flex items-start gap-3"
        data-testid="development-precedent-forbidden"
      >
        <Lock className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
        <p className="text-sm text-fg-secondary">
          Your account does not have access to this parcel’s approval history.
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
            You appear to be offline. The approval history will load when your connection returns.
          </p>
        </div>
        <Button variant="secondary" size="sm" className="mt-3" onClick={run}>
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-state-error/40 bg-elevated p-4" role="alert">
      <p className="text-sm text-state-error">{state.message}</p>
      <Button variant="secondary" size="sm" className="mt-3" onClick={run}>
        <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
      </Button>
    </div>
  );
};
