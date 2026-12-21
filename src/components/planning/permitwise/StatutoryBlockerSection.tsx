/**
 * ============================================================
 * FILE: src/components/planning/permitwise/StatutoryBlockerSection.tsx
 * PURPOSE:
 *   Stateful drawer container that evaluates statutory hard blockers and
 *   conditional regulatory gates for the selected parcel via the authenticated
 *   POST /api/permitwise/parcels/:sg26/blockers endpoint and renders
 *   StatutoryBlockerAlertCard across all core UI states.
 *
 * RESPONSIBILITIES:
 *   - Extract SG26 key and attested spatial context from ErfRecord
 *   - Obtain Firebase ID token from AuthContext (falling back to Firebase auth)
 *   - Execute debounced evaluation on parcel/age changes and explicit user re-screen
 *   - Handle Loading (with slow-network hint), Success, Empty (missing SG26),
 *     Error, Unauthorized (401 / unauthenticated), Forbidden (403), Offline, and Retry
 *   - Preserve fail-closed INSUFFICIENT_EVIDENCE when parcel data is partial
 *
 * ARCHITECTURE ROLE:
 *   Stateful container mounted inside ParcelPlanningTab.tsx; StatutoryBlockerAlertCard
 *   remains a pure presenter.
 *
 * KEY ELEMENTS:
 *   - StatutoryBlockerSection (exported React.FC)
 *   - StatutoryBlockerSectionProps (exported interface)
 *
 * DEPENDENCIES:
 *   - react (useCallback, useContext, useEffect, useMemo, useRef, useState)
 *   - lucide-react (Lock, RefreshCw, ShieldAlert, WifiOff)
 *   - @/contexts/AuthContext (AuthContext)
 *   - @/components/ui/Button (Button)
 *   - @/services/permitwise/StatutoryHardBlockerService (StatutoryBlockerAssessment)
 *   - @/services/permitwise/statutoryBlockerClient
 *   - ./StatutoryBlockerAlertCard
 *
 * CHANGE NOTES:
 *   - 2026-12-11: Created for PermitWise statutory blocker drawer integration.
 *
 * AI AGENT NOTES:
 *   - Keep this container bound strictly to POST /api/permitwise/parcels/:sg26/blockers;
 *     never mount synthetic job-runner polling cards here.
 *   - Never emit or synthesize a "CLEAR" verdict.
 *   - Adhere strictly to surface-50..900, primary-*, state-*, focus-ring tokens.
 * ============================================================
 */

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import { AuthContext } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import type { StatutoryBlockerAssessment } from '@/services/permitwise/StatutoryHardBlockerService';
import {
  buildBlockerSpatialContext,
  extractBlockerSg26,
  fetchStatutoryBlockers,
  type StatutoryBlockerClientDeps,
} from '@/services/permitwise/statutoryBlockerClient';
import { StatutoryBlockerAlertCard } from './StatutoryBlockerAlertCard';

export type BlockerSectionState =
  | { kind: 'loading'; slow: boolean }
  | { kind: 'ready'; assessment: StatutoryBlockerAssessment }
  | { kind: 'empty' }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'forbidden'; message: string }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

export interface StatutoryBlockerSectionProps {
  feature: ErfRecord;
  constructionYear?: number | null;
  clientDeps?: StatutoryBlockerClientDeps;
  debounceMs?: number;
  onSignIn?: () => void;
}

const SLOW_NETWORK_MS = 3000;
const DEFAULT_DEBOUNCE_MS = 250;

export const StatutoryBlockerSection: React.FC<StatutoryBlockerSectionProps> = ({
  feature,
  constructionYear,
  clientDeps,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  onSignIn,
}) => {
  const authContext = useContext(AuthContext);
  const authUser = authContext?.user ?? null;
  const authLoading = Boolean(authContext?.loading);

  const sg26 = useMemo(() => extractBlockerSg26(feature), [feature]);
  const spatialContext = useMemo(
    () => buildBlockerSpatialContext(feature, constructionYear),
    [feature, constructionYear]
  );

  const [state, setState] = useState<BlockerSectionState>(() =>
    sg26 ? { kind: 'loading', slow: false } : { kind: 'empty' }
  );
  const runIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (slowTimerRef.current) {
      clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
  }, []);

  const executeScreen = useCallback(async () => {
    const runId = ++runIdRef.current;

    if (!sg26) {
      setState({ kind: 'empty' });
      return;
    }

    if (authLoading && !clientDeps?.getToken) {
      setState({ kind: 'loading', slow: false });
      return;
    }

    setState({ kind: 'loading', slow: false });
    if (slowTimerRef.current) clearTimeout(slowTimerRef.current);
    slowTimerRef.current = setTimeout(() => {
      if (runIdRef.current === runId) {
        setState({ kind: 'loading', slow: true });
      }
    }, SLOW_NETWORK_MS);

    const getToken =
      clientDeps?.getToken ??
      (authUser
        ? async () => (authUser.getIdToken ? await authUser.getIdToken() : null)
        : authContext !== undefined
          ? async () => null
          : undefined);

    try {
      const outcome = await fetchStatutoryBlockers(
        sg26,
        { spatialContext },
        {
          ...clientDeps,
          getToken,
        }
      );

      if (slowTimerRef.current) {
        clearTimeout(slowTimerRef.current);
        slowTimerRef.current = null;
      }
      if (runIdRef.current !== runId) return;

      switch (outcome.kind) {
        case 'missing_sg26':
          setState({ kind: 'empty' });
          break;
        case 'ok':
          setState({ kind: 'ready', assessment: outcome.assessment });
          break;
        case 'unauthorized':
          setState({ kind: 'unauthorized', message: outcome.message });
          break;
        case 'forbidden':
          setState({ kind: 'forbidden', message: outcome.message });
          break;
        case 'offline':
          setState({ kind: 'offline' });
          break;
        case 'error':
          setState({ kind: 'error', message: outcome.message });
          break;
      }
    } catch {
      if (slowTimerRef.current) {
        clearTimeout(slowTimerRef.current);
        slowTimerRef.current = null;
      }
      if (runIdRef.current !== runId) return;
      setState({
        kind: 'error',
        message: 'Statutory blocker screening could not be completed. Please retry.',
      });
    }
  }, [sg26, spatialContext, authLoading, authUser, authContext, clientDeps]);

  useEffect(() => {
    clearTimers();

    if (!sg26) {
      setState({ kind: 'empty' });
      return () => {
        runIdRef.current += 1;
        clearTimers();
      };
    }

    if (authLoading && !clientDeps?.getToken) {
      setState({ kind: 'loading', slow: false });
      return () => {
        runIdRef.current += 1;
        clearTimers();
      };
    }

    if (debounceMs <= 0) {
      void executeScreen();
    } else {
      setState({ kind: 'loading', slow: false });
      timerRef.current = setTimeout(() => {
        void executeScreen();
      }, debounceMs);
    }

    return () => {
      runIdRef.current += 1;
      clearTimers();
    };
  }, [sg26, authLoading, debounceMs, executeScreen, clearTimers, clientDeps?.getToken]);

  const handleManualRescreen = () => {
    clearTimers();
    void executeScreen();
  };

  if (state.kind === 'empty') {
    return (
      <div className="space-y-2" data-testid="statutory-blocker-empty">
        <StatutoryBlockerAlertCard
          verdict="INSUFFICIENT_EVIDENCE"
          hasUnverifiedCoreLayers={true}
          evidenceStatus="USER_SUPPLIED_UNVERIFIED"
          statutoryNotices={[
            'A valid 18 to 26 character SG26 cadastral key is absent from this parcel record. Statutory blocker screening remains fail-closed until a verified SG26 identifier is available.',
          ]}
        />
      </div>
    );
  }

  if (state.kind === 'loading') {
    return (
      <div
        className="rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 p-4 space-y-2.5"
        aria-busy="true"
        aria-live="polite"
        data-testid="statutory-blocker-loading"
      >
        <div className="flex items-center gap-2 text-xs font-semibold text-surface-700 dark:text-surface-200">
          <ShieldAlert className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
          <span>Screening statutory blocker gates…</span>
        </div>
        <div className="h-3.5 w-2/5 rounded bg-surface-200 dark:bg-surface-700 animate-pulse" />
        <div className="h-3 w-4/5 rounded bg-surface-200 dark:bg-surface-700 animate-pulse" />
        <div className="h-3 w-3/5 rounded bg-surface-200 dark:bg-surface-700 animate-pulse" />
        {state.slow && (
          <p className="text-xs text-surface-600 dark:text-surface-300 pt-1">
            Statutory blocker evaluation is taking longer than expected — still working…
          </p>
        )}
      </div>
    );
  }

  if (state.kind === 'unauthorized') {
    return (
      <div
        className="rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 p-4 space-y-3"
        data-testid="statutory-blocker-unauthorized"
      >
        <div className="flex items-start gap-3">
          <Lock className="mt-0.5 h-4 w-4 text-surface-600 dark:text-surface-300 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <h4 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-50">
              Statutory Blocker Screening
            </h4>
            <p className="text-xs text-surface-700 dark:text-surface-200 leading-relaxed">
              {state.message}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onSignIn && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={onSignIn}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              Sign in to evaluate blockers
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={handleManualRescreen}
            className="min-h-[44px] text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (state.kind === 'forbidden') {
    return (
      <div
        className="rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 p-4 flex items-start gap-3"
        data-testid="statutory-blocker-forbidden"
      >
        <Lock className="mt-0.5 h-4 w-4 text-surface-600 dark:text-surface-300 shrink-0" aria-hidden="true" />
        <p className="text-xs text-surface-700 dark:text-surface-200 leading-relaxed">{state.message}</p>
      </div>
    );
  }

  if (state.kind === 'offline') {
    return (
      <div
        className="rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 p-4 space-y-3"
        data-testid="statutory-blocker-offline"
      >
        <div className="flex items-start gap-3">
          <WifiOff className="mt-0.5 h-4 w-4 text-surface-600 dark:text-surface-300 shrink-0" aria-hidden="true" />
          <p className="text-xs text-surface-700 dark:text-surface-200 leading-relaxed">
            You appear to be offline. Statutory blocker screening requires an active connection.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={handleManualRescreen}
          className="min-h-[44px] text-xs font-semibold cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
          Retry
        </Button>
      </div>
    );
  }

  if (state.kind === 'error') {
    return (
      <div
        className="rounded-xl border border-state-error/40 bg-surface-50 dark:bg-surface-900 p-4 space-y-3"
        role="alert"
        data-testid="statutory-blocker-error"
      >
        <p className="text-xs font-medium text-state-error leading-relaxed">
          {state.message}
        </p>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={handleManualRescreen}
          className="min-h-[44px] text-xs font-semibold cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
          Retry screening
        </Button>
      </div>
    );
  }

  const isInsufficient = state.assessment.verdict === 'INSUFFICIENT_EVIDENCE';

  return (
    <div className="space-y-2" data-testid="statutory-blocker-ready">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-600 dark:text-surface-300">
          Statutory Blocker Screening
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={handleManualRescreen}
          className="min-h-[44px] text-xs font-semibold cursor-pointer"
        >
          <RefreshCw className="h-3 w-3 mr-1" aria-hidden="true" />
          Re-screen
        </Button>
      </div>
      <StatutoryBlockerAlertCard
        assessment={state.assessment}
        hasUnverifiedCoreLayers={isInsufficient}
      />
    </div>
  );
};
