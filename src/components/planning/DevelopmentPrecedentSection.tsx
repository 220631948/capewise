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
 *   - 2026-12-28: Wired lazy-loaded CommercialSnapshotCheckoutModal pre-filled
 *     with the selected parcel's erfNumber and suburb for R199/R450 dossier
 *     triggers, plus optional secondary sign-in callback for guests.
 *   - 2026-12-01: Initial release; mounted in ParcelPlanningTab.
 * AI AGENT NOTES:
 *   - Never collapse an error or an upstream outage into the card's
 *     "no approval history on record" state — those are different claims.
 *   - CommercialSnapshotCheckoutModal MUST remain lazy-loaded via React.lazy
 *     so RightDetailDrawer and PlanningTab preserve standalone chunk boundaries.
 * ============================================================
 */
import React, { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, WifiOff, Lock } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import type { DevelopmentPrecedentResult } from '@/types/developmentPrecedent';
import type { DossierProfile } from '@/components/commercial/DossierTierComparisonTable';
import { AuthContext } from '@/contexts/AuthContext';
import { DevelopmentPrecedentCard } from './DevelopmentPrecedentCard';
import {
  extractParcelIdentity,
  fetchDevelopmentPrecedent,
  type DevelopmentPrecedentClientDeps,
  type DevelopmentPrecedentFetchOutcome,
} from '@/services/planning/developmentPrecedentClient';
import { Button } from '@/components/ui/Button';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

type SectionState =
  | { kind: 'loading'; slow: boolean }
  | { kind: 'ready'; result: DevelopmentPrecedentResult }
  | { kind: 'empty' }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

export interface DevelopmentPrecedentSectionProps {
  feature: ErfRecord;
  onSignIn?: () => void;
  clientDeps?: DevelopmentPrecedentClientDeps;
}

const SLOW_NETWORK_MS = 6000;

export const DevelopmentPrecedentSection: React.FC<DevelopmentPrecedentSectionProps> = ({
  feature,
  onSignIn,
  clientDeps,
}) => {
  const authContext = useContext(AuthContext);
  const authUser = authContext?.user ?? null;
  const authUid = authUser?.uid ?? '';

  const identity = useMemo(() => extractParcelIdentity(feature), [feature]);
  const identityKey = `${identity.sg26 ?? ''}|${identity.erfNumber ?? ''}|${identity.suburb ?? ''}|${authUid}`;

  const [state, setState] = useState<SectionState>({ kind: 'loading', slow: false });
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile | null>(null);
  const runIdRef = useRef(0);

  const run = useCallback(() => {
    const runId = ++runIdRef.current;
    setState({ kind: 'loading', slow: false });
    const slowTimer = setTimeout(() => {
      if (runIdRef.current === runId) setState({ kind: 'loading', slow: true });
    }, SLOW_NETWORK_MS);

    fetchDevelopmentPrecedent(identity, clientDeps)
      .then((outcome: DevelopmentPrecedentFetchOutcome) => {
        clearTimeout(slowTimer);
        if (runIdRef.current !== runId) return;
        switch (outcome.kind) {
          case 'ok':
          case 'unavailable':
            setState({ kind: 'ready', result: outcome.result });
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
  }, [identity, clientDeps]);

  useEffect(() => {
    run();
  }, [run, identityKey]);

  const canOpenCheckout = Boolean(identity.erfNumber && identity.suburb);
  const handleOpenDossierCheckout = useCallback(
    (profile: DossierProfile) => {
      if (!canOpenCheckout) return;
      setCheckoutProfile(profile);
    },
    [canOpenCheckout],
  );

  if (state.kind === 'ready') {
    return (
      <>
        <DevelopmentPrecedentCard
          result={state.result}
          onOpenDossierCheckout={canOpenCheckout ? handleOpenDossierCheckout : undefined}
          onSignIn={onSignIn}
        />
        {checkoutProfile && canOpenCheckout && (
          <Suspense fallback={null}>
            <CommercialSnapshotCheckoutModal
              isOpen={true}
              onClose={() => setCheckoutProfile(null)}
              erfNumber={identity.erfNumber ?? ''}
              suburb={identity.suburb ?? ''}
              user={authUser}
              initialProfile={checkoutProfile}
            />
          </Suspense>
        )}
      </>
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

  if (state.kind === 'unauthorized' || state.kind === 'forbidden') {
    return (
      <div className="rounded-xl border border-border-default bg-elevated p-4 flex items-start gap-3">
        <Lock className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
        <p className="text-sm text-fg-secondary">
          {state.kind === 'unauthorized'
            ? 'Sign in to view this parcel’s official approval history.'
            : 'Your account does not have access to this parcel’s approval history.'}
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
