/**
 * ============================================================
 * FILE: src/hooks/useBillingEntitlementCore.ts
 * PURPOSE:
 *   Internal shared React hook implementing the billing entitlement
 *   state machine, PBI-039 fail-closed/stale-response guards, checkout
 *   session creation, mock auto-completion, popup management, and polling.
 *
 * RESPONSIBILITIES:
 *   - Own the 6-field entitlement/checkout React state and unmount cleanup
 *   - Query /api/billing/entitlements/status with monotonic request ID and
 *     active key guards so stale responses and errors fail closed
 *   - Initiate checkout via /api/billing/create-checkout-session
 *   - Handle mock completion via /api/billing/mock-complete or live payment
 *     popup polling via useVisibilityAwarePoll (sequential setTimeout,
 *     AbortController, visibility pause, bounded backoff up to 8000ms)
 *
 * ARCHITECTURE ROLE:
 *   Internal billing entitlement core delegated to by public hooks
 *   (useDossierEntitlement and useEntitlement) to prevent guard drift.
 *
 * KEY ELEMENTS:
 *   - useBillingEntitlementCore
 *   - UseBillingEntitlementCoreOptions
 *   - BillingEntitlementState
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useCallback, useRef)
 *   - @/hooks/useVisibilityAwarePoll (useVisibilityAwarePoll, isAbortError)
 *   - @/lib/firebase (auth)
 *   - @/utils/apiConfig (resolveApiUrl)
 *
 * DATA FLOW:
 *   Input: UseBillingEntitlementCoreOptions (requestKey, hasRequiredKeys,
 *     statusQuery, buildCheckoutPayload, buildMockCompletePayload,
 *     popupName, unauthenticatedError, logTag)
 *   Output: BillingEntitlementState (isEntitled, entitlementToken, expiresAt,
 *     isLoading, isCheckingOut, checkoutError, checkStatus, startCheckout)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Migrated live checkout polling from setInterval to
 *     useVisibilityAwarePoll to prevent overlapping-request livelocks,
 *     abort in-flight polls on stop/key-switch/unmount, and settle
 *     startCheckout promises cleanly on unmount.
 *   - Extracted from useDossierEntitlement and useEntitlement to unify
 *     PBI-039 fail-closed state handling and checkout polling logic.
 *
 * AI AGENT NOTES:
 *   - Keep the activeKeyRef synchronization effect declared before the
 *     checkStatus query effect so key switches update activeKeyRef first.
 *   - Always verify Bearer token from Firebase Auth before querying billing
 *     endpoints and clear polling timers/popups on unmount.
 * ============================================================
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  useVisibilityAwarePoll,
  isAbortError,
} from '@/hooks/useVisibilityAwarePoll';
import { auth } from '@/lib/firebase';
import { resolveApiUrl } from '@/utils/apiConfig';

export interface BillingCheckoutUrls {
  returnUrl: string;
  cancelUrl: string;
}

export interface BillingMockCompleteSession {
  sessionId: string;
  amountZar: number;
}

export interface UseBillingEntitlementCoreOptions {
  requestKey: string;
  hasRequiredKeys: boolean;
  statusQuery: string;
  buildCheckoutPayload: (urls: BillingCheckoutUrls) => Record<string, unknown>;
  buildMockCompletePayload: (session: BillingMockCompleteSession) => Record<string, unknown>;
  popupName: string;
  unauthenticatedError: string;
  logTag: string;
}

export type EntitlementSource = 'per_parcel_token' | 'subscription';

export interface BillingEntitlementState {
  isEntitled: boolean;
  entitlementSource: EntitlementSource | null;
  entitlementToken: string | null;
  expiresAt: string | null;
  planId: string | null;
  exportsUsed: number | null;
  exportQuota: number | null;
  quotaExhausted: boolean;
  isLoading: boolean;
  isCheckingOut: boolean;
  checkoutError: string | null;
  checkStatus: () => Promise<boolean>;
  startCheckout: () => Promise<boolean>;
}

const DEFAULT_RETURN_URL = 'https://capewise.co.za/app/map';
const CHECKOUT_POLL_BASE_DELAY_MS = 2000;
const CHECKOUT_POLL_MAX_DELAY_MS = 8000;
const CHECKOUT_POLL_MAX_ATTEMPTS = 30;
const CHECKOUT_POLL_MAX_ELAPSED_MS = 60_000;

export function useBillingEntitlementCore({
  requestKey,
  hasRequiredKeys,
  statusQuery,
  buildCheckoutPayload,
  buildMockCompletePayload,
  popupName,
  unauthenticatedError,
  logTag,
}: UseBillingEntitlementCoreOptions): BillingEntitlementState {
  const [isEntitled, setIsEntitled] = useState(false);
  const [entitlementSource, setEntitlementSource] = useState<EntitlementSource | null>(null);
  const [entitlementToken, setEntitlementToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [planId, setPlanId] = useState<string | null>(null);
  const [exportsUsed, setExportsUsed] = useState<number | null>(null);
  const [exportQuota, setExportQuota] = useState<number | null>(null);
  const [quotaExhausted, setQuotaExhausted] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const popupRef = useRef<Window | null>(null);
  const checkoutGrantedRef = useRef(false);
  const popupClosedDuringPollRef = useRef(false);
  const finalCheckControllerRef = useRef<AbortController | null>(null);
  // Monotonic id for the latest status request. A response that arrives after a
  // newer request started (parcel/profile/feature switch, unmount) must not write state.
  const statusRequestIdRef = useRef(0);
  // Active key the UI currently shows. A response for any other key is
  // stale even if it is the newest in-flight request (an old closure called
  // directly, e.g. by a poll timer, must not write or report a grant).
  const activeKeyRef = useRef('');

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (finalCheckControllerRef.current) {
        finalCheckControllerRef.current.abort();
        finalCheckControllerRef.current = null;
      }
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close();
      }
    };
  }, []);

  // Check entitlement status on server (with optional AbortSignal for polling)
  const runCheckStatus = useCallback(async (signal?: AbortSignal): Promise<boolean> => {
    const requestId = ++statusRequestIdRef.current;

    // A response only counts when it belongs to the request the UI still shows.
    const isCurrent = (): boolean =>
      requestId === statusRequestIdRef.current && requestKey === activeKeyRef.current;

    // Deny locally; ignore the write when a newer request has already started.
    const applyDenied = (subscriptionMeta?: {
      planId?: string | null;
      exportsUsed?: number | null;
      exportQuota?: number | null;
      quotaExhausted?: boolean;
      entitlementSource?: EntitlementSource | null;
    }): boolean => {
      if (!isCurrent()) return false;
      setIsEntitled(false);
      setEntitlementToken(null);
      setExpiresAt(null);
      setEntitlementSource(subscriptionMeta?.entitlementSource ?? null);
      setPlanId(subscriptionMeta?.planId ?? null);
      setExportsUsed(subscriptionMeta?.exportsUsed ?? null);
      setExportQuota(subscriptionMeta?.exportQuota ?? null);
      setQuotaExhausted(Boolean(subscriptionMeta?.quotaExhausted));
      return false;
    };

    // Missing required keys: there is nothing to be entitled to, so drop any
    // previous grant rather than leaving it visible.
    if (!hasRequiredKeys) return applyDenied();

    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (signal?.aborted) return false;
    if (!idToken) return applyDenied();

    try {
      setIsLoading(true);
      const url = resolveApiUrl(`/api/billing/entitlements/status?${statusQuery}`);

      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        signal,
      });

      if (signal?.aborted) {
        if (isCurrent() && isMountedRef.current) {
          setIsLoading(false);
        }
        return false;
      }

      if (!resp.ok) {
        setIsLoading(false);
        // PBI-039 regression (scripts/pbi039.entitlement_state.test.ts): a non-OK
        // status response must not leave a previous grant in place.
        return applyDenied();
      }

      const data = await resp.json();
      setIsLoading(false);
      // Auth lost while the request was in flight: a sign-out must never leave
      // an entitlement grant behind.
      if (!auth.currentUser) return applyDenied();
      if (!isCurrent()) return false;
      const source: EntitlementSource | null =
        data.entitlementSource === 'subscription' || data.entitlementSource === 'per_parcel_token'
          ? data.entitlementSource
          : data.token
            ? 'per_parcel_token'
            : null;
      const parsedPlanId = typeof data.planId === 'string' ? data.planId : null;
      const parsedExportsUsed = typeof data.exportsUsed === 'number' ? data.exportsUsed : null;
      const parsedExportQuota = typeof data.exportQuota === 'number' ? data.exportQuota : null;
      const isQuotaExhausted =
        Boolean(data.quotaExhausted) ||
        data.reason === 'QUOTA_EXHAUSTED' ||
        (parsedExportsUsed !== null && parsedExportQuota !== null && parsedExportsUsed >= parsedExportQuota);

      if (data.entitled && (source === 'subscription' || Boolean(data.token))) {
        setIsEntitled(true);
        setEntitlementSource(source);
        setEntitlementToken(typeof data.token === 'string' ? data.token : null);
        setExpiresAt(data.expiresAt || null);
        setPlanId(parsedPlanId);
        setExportsUsed(parsedExportsUsed);
        setExportQuota(parsedExportQuota);
        setQuotaExhausted(false);
        return true;
      }
      if (source === 'subscription' && isQuotaExhausted) {
        return applyDenied({
          entitlementSource: 'subscription',
          planId: parsedPlanId,
          exportsUsed: parsedExportsUsed,
          exportQuota: parsedExportQuota,
          quotaExhausted: true,
        });
      }
      return applyDenied();
    } catch (err) {
      if (isAbortError(err, signal)) {
        if (isCurrent() && isMountedRef.current) {
          setIsLoading(false);
        }
        return false;
      }
      console.warn(`[${logTag}] checkStatus error:`, err);
      setIsLoading(false);
      // Same regression: an offline/failed check must not retain entitlement.
      return applyDenied();
    }
  }, [requestKey, hasRequiredKeys, statusQuery, logTag]);

  const checkStatus = useCallback((): Promise<boolean> => runCheckStatus(), [runCheckStatus]);

  const checkoutPoll = useVisibilityAwarePoll({
    key: requestKey,
    baseDelayMs: CHECKOUT_POLL_BASE_DELAY_MS,
    maxDelayMs: CHECKOUT_POLL_MAX_DELAY_MS,
    maxAttempts: CHECKOUT_POLL_MAX_ATTEMPTS,
    maxElapsedMs: CHECKOUT_POLL_MAX_ELAPSED_MS,
    immediate: false,
    pollFn: async ({ signal }) => {
      const entitled = await runCheckStatus(signal);
      if (signal.aborted) {
        return 'stop';
      }
      if (entitled) {
        checkoutGrantedRef.current = true;
        return 'stop';
      }
      if (popupRef.current && popupRef.current.closed) {
        popupClosedDuringPollRef.current = true;
        return 'stop';
      }
      return 'continue';
    },
  });

  // Track the parcel/profile/feature key the UI currently shows so stale
  // responses are recognised. Declared before the query effect so a re-render
  // with a new key updates activeKeyRef before that key's own check starts.
  useEffect(() => {
    activeKeyRef.current = requestKey;
  });

  // Query on mount or when key inputs change
  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  // Start checkout flow
  const startCheckout = useCallback(async (): Promise<boolean> => {
    setCheckoutError(null);
    setIsCheckingOut(true);

    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!idToken) {
      setCheckoutError(unauthenticatedError);
      setIsCheckingOut(false);
      return false;
    }

    try {
      const currentHref = typeof window !== 'undefined' ? window.location.href : DEFAULT_RETURN_URL;
      const url = resolveApiUrl('/api/billing/create-checkout-session');
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(
          buildCheckoutPayload({
            returnUrl: currentHref,
            cancelUrl: currentHref,
          })
        ),
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.error || `Checkout failed (HTTP ${resp.status})`);
      }

      const session = await resp.json();

      // If mock mode is active, complete immediately
      if (session.isMock) {
        const completeUrl = resolveApiUrl('/api/billing/mock-complete');
        const completeResp = await fetch(completeUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify(
            buildMockCompletePayload({
              sessionId: session.sessionId,
              amountZar: session.amountZar,
            })
          ),
        });

        if (!completeResp.ok) {
          throw new Error('Mock payment auto-completion failed');
        }

        const completeData = await completeResp.json();
        setIsEntitled(true);
        setEntitlementSource('per_parcel_token');
        setEntitlementToken(completeData.entitlementToken);
        setQuotaExhausted(false);
        setIsCheckingOut(false);
        return true;
      }

      // Live provider: open payment popup window
      const popup = window.open(
        session.checkoutUrl,
        popupName,
        'width=650,height=750,menubar=no,toolbar=no,location=no,status=no'
      );
      popupRef.current = popup;

      // Start sequential, visibility-aware polling for payment completion
      checkoutGrantedRef.current = false;
      popupClosedDuringPollRef.current = false;

      const stopReason = await checkoutPoll.start({ immediate: false });

      if (stopReason === 'unmounted' || stopReason === 'key_changed' || stopReason === 'stopped') {
        if (popupRef.current && !popupRef.current.closed) {
          popupRef.current.close();
        }
        if (isMountedRef.current) {
          setIsCheckingOut(false);
        }
        return false;
      }

      if (checkoutGrantedRef.current) {
        if (popupRef.current && !popupRef.current.closed) {
          popupRef.current.close();
        }
        if (isMountedRef.current) {
          setIsCheckingOut(false);
        }
        return true;
      }

      if (popupClosedDuringPollRef.current) {
        // One final check in case popup just closed after payment
        const finalController = new AbortController();
        finalCheckControllerRef.current = finalController;
        const finalCheck = await runCheckStatus(finalController.signal);
        if (finalCheckControllerRef.current === finalController) {
          finalCheckControllerRef.current = null;
        }
        if (isMountedRef.current) {
          setIsCheckingOut(false);
        }
        return finalCheck;
      }

      if (isMountedRef.current) {
        setIsCheckingOut(false);
      }
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Checkout failed';
      if (isMountedRef.current) {
        setCheckoutError(msg);
        setIsCheckingOut(false);
      }
      return false;
    }
  }, [
    buildCheckoutPayload,
    buildMockCompletePayload,
    popupName,
    unauthenticatedError,
    runCheckStatus,
    checkoutPoll,
  ]);

  return {
    isEntitled,
    entitlementSource,
    entitlementToken,
    expiresAt,
    planId,
    exportsUsed,
    exportQuota,
    quotaExhausted,
    isLoading,
    isCheckingOut,
    checkoutError,
    checkStatus,
    startCheckout,
  };
}
