/**
 * ============================================================
 * FILE: src/components/planning/DevelopmentPrecedentSection.tsx
 * PURPOSE: Drawer container that fetches the statutory development-precedent
 *          history for the selected parcel and renders
 *          DevelopmentPrecedentCard across all core UI states, plus pre-filled
 *          R199/R450 dossier checkout hooks and a shareable /building-plans link.
 * RESPONSIBILITIES:
 *   - Extract the parcel identity from the selected ErfRecord.
 *   - Fetch official approval history (via the public screener for guests or
 *     authenticated parcel endpoint for signed-in users) and hold loading /
 *     success / empty / error / unauthorized / forbidden / offline / slow /
 *     retry states.
 *   - Delegate presentation of the result to DevelopmentPrecedentCard.
 *   - Offer pre-filled R199 (TIER_1_FACTUAL) and R450 (TIER_2_FEASIBILITY)
 *     checkout modal triggers (lazy-loaded) and a shareable /building-plans link.
 * ARCHITECTURE ROLE:
 *   Stateful container; the card stays a pure presenter and the checkout modal
 *   stays lazy-loaded to preserve RightDetailDrawer chunk boundaries.
 * KEY ELEMENTS:
 *   - DevelopmentPrecedentSection (exported component)
 * DEPENDENCIES:
 *   - ./DevelopmentPrecedentCard
 *   - @/services/planning/developmentPrecedentClient
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *   - @/contexts/AuthContext (optional read)
 *   - @/components/ui/Button
 *   - @/types/spatial
 * DATA FLOW:
 *   Input:  ErfRecord of the selected parcel.
 *   Output: rendered card, conversion actions, or explicit fallback state.
 * CHANGE NOTES:
 *   - 2026-12-01: Initial release; mounted in ParcelPlanningTab.
 *   - 2026-12-28: Unlocked guest /app/map building-plan summaries via the
 *     public screener endpoint, added lazy-loaded pre-filled R199/R450
 *     dossier checkout hooks, and added shareable /building-plans deep link.
 * AI AGENT NOTES:
 *   - Never collapse an error or an upstream outage into the card's
 *     "no approval history on record" state — those are different claims.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve
 *     verify-lazy-chunk-boundaries.mjs.
 * ============================================================
 */
import React, { Suspense, lazy, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { RefreshCw, WifiOff, Lock, FileText, ExternalLink } from 'lucide-react';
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

const SLOW_NETWORK_MS = 6000;

export interface DevelopmentPrecedentSectionProps {
  feature: ErfRecord;
  clientDeps?: DevelopmentPrecedentClientDeps;
}

export const DevelopmentPrecedentSection: React.FC<DevelopmentPrecedentSectionProps> = ({
  feature,
  clientDeps,
}) => {
  const authContext = useContext(AuthContext);
  const user = authContext?.user ?? null;
  const identity = useMemo(() => extractParcelIdentity(feature), [feature]);
  const identityKey = `${identity.sg26 ?? ''}|${identity.erfNumber ?? ''}|${identity.suburb ?? ''}`;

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

  const resolvedErf =
    (state.kind === 'ready' ? state.result.erfNumber : null) ?? identity.erfNumber ?? '';
  const resolvedSuburb =
    (state.kind === 'ready' ? state.result.suburb : null) ?? identity.suburb ?? '';

  const screenerHref = useMemo(() => {
    const params = new URLSearchParams();
    if (resolvedErf) params.set('erf', resolvedErf);
    if (resolvedSuburb) params.set('suburb', resolvedSuburb);
    const qs = params.toString();
    return qs ? `/building-plans?${qs}` : '/building-plans';
  }, [resolvedErf, resolvedSuburb]);

  const checkoutModal =
    checkoutProfile !== null ? (
      <Suspense fallback={null}>
        <CommercialSnapshotCheckoutModal
          isOpen={true}
          onClose={() => setCheckoutProfile(null)}
          erfNumber={resolvedErf}
          suburb={resolvedSuburb}
          user={user}
          initialProfile={checkoutProfile}
        />
      </Suspense>
    ) : null;

  if (state.kind === 'ready') {
    return (
      <div className="space-y-3" data-testid="development-precedent-section">
        <DevelopmentPrecedentCard result={state.result} />

        <div className="rounded-xl border border-border-default bg-elevated p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-fg-primary">
                Need a full pre-purchase due-diligence dossier?
              </p>
              <p className="text-xs text-fg-secondary">
                Order a sealed PDF dossier pre-filled for Erf {resolvedErf || 'this parcel'}
                {resolvedSuburb ? `, ${resolvedSuburb}` : ''}.
              </p>
            </div>
            {state.result.evidenceTier === 'UPSTREAM_UNAVAILABLE' && (
              <Button variant="secondary" size="sm" className="min-h-[44px]" onClick={run}>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry register
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              className="min-h-[44px]"
              onClick={() => setCheckoutProfile('TIER_1_FACTUAL')}
            >
              <FileText className="h-4 w-4 mr-1.5" aria-hidden="true" />
              Factual Dossier (R199)
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-[44px]"
              onClick={() => setCheckoutProfile('TIER_2_FEASIBILITY')}
            >
              <FileText className="h-4 w-4 mr-1.5" aria-hidden="true" />
              Feasibility Dossier (R450)
            </Button>
            <Link
              to={screenerHref}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-default bg-muted px-3 py-2 text-xs font-medium text-fg-primary hover:bg-elevated transition-colors focus-ring"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              Shareable screener
            </Link>
          </div>
        </div>

        {checkoutModal &&
          (typeof document !== 'undefined' ? createPortal(checkoutModal, document.body) : checkoutModal)}
      </div>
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
