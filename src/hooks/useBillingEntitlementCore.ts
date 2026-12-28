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
 *     popup sequential polling every 2000ms up to 30 attempts with abort
 *     cancellation and tab visibility pausing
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
 *   - 2026-12-27: Replaced unguarded setInterval checkout polling with
 *     sequential setTimeout polling, AbortController cancellation, unmount/
 *     supersede promise resolution, and document.hidden visibility pausing.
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
const CHECKOUT_POLL_INTERVAL_MS = 2000;
const CHECKOUT_MAX_POLL_ATTEMPTS = 30;

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: unknown }).name === 'AbortError';
}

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

  const pollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollVisibilityCleanupRef = useRef<(() => void) | null>(null);
  const pollSessionIdRef = useRef(0);
  const statusAbortControllerRef = useRef<AbortController | null>(null);
  const checkoutResolveRef = useRef<((entitled: boolean) => void) | null>(null);
  const isMountedRef = useRef(true);
  const popupRef = useRef<Window | null>(null);
  // Monotonic id for the latest status request. A response that arrives after a
  // newer request started (parcel/profile/feature switch, unmount) must not write state.
  const statusRequestIdRef = useRef(0);
  // Active key the UI currently shows. A response for any other key is
  // stale even if it is the newest in-flight request (an old closure called
  // directly, e.g. by a poll timer, must not write or report a grant).
  const activeKeyRef = useRef('');

  const clearPollTimeout = useCallback(() => {
    if (pollTimeoutRef.current !== null) {
      clearTimeout(pollTimeoutRef.current);
      pollTimeoutRef.current = null;
    }
  }, []);

  const clearPolling = useCallback(() => {
    pollSessionIdRef.current += 1;
    clearPollTimeout();
    if (pollVisibilityCleanupRef.current) {
      pollVisibilityCleanupRef.current();
      pollVisibilityCleanupRef.current = null;
    }
  }, [clearPollTimeout]);

  const abortStatusRequest = useCallback(() => {
    if (statusAbortControllerRef.current) {
      statusAbortControllerRef.current.abort();
      statusAbortControllerRef.current = null;
    }
  }, []);

  const resolvePendingCheckout = useCallback(
    (result: boolean, expectedResolve?: (entitled: boolean) => void) => {
      const resolve = checkoutResolveRef.current;
      if (!resolve) return;
      if (expectedResolve && resolve !== expectedResolve) return;
      checkoutResolveRef.current = null;
      resolve(result);
    },
    []
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearPolling();
      abortStatusRequest();
      resolvePendingCheckout(false);
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close();
      }
    };
  }, [clearPolling, abortStatusRequest, resolvePendingCheckout]);

  // Check entitlement status on server
  const checkStatus = useCallback(async (): Promise<boolean> => {
    // A stale closure from a previous parcel/profile/feature key must never
    // abort the active key's request or write state.
    if (requestKey !== activeKeyRef.current) return false;

    abortStatusRequest();
    const requestId = ++statusRequestIdRef.current;

    // A response only counts when it belongs to the request the UI still shows.
    const isCurrent = (): boolean =>
      isMountedRef.current &&
      requestId === statusRequestIdRef.current &&
      requestKey === activeKeyRef.current;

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
    if (!isCurrent()) return false;
    if (!idToken) return applyDenied();

    const controller = new AbortController();
    statusAbortControllerRef.current = controller;

    try {
      setIsLoading(true);
      const url = resolveApiUrl(`/api/billing/entitlements/status?${statusQuery}`);

      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        signal: controller.signal,
      });

      if (controller.signal.aborted || !isCurrent()) {
        return false;
      }

      if (!resp.ok) {
        setIsLoading(false);
        // PBI-039 regression (scripts/pbi039.entitlement_state.test.ts): a non-OK
        // status response must not leave a previous grant in place.
        return applyDenied();
      }

      const data = await resp.json();
      if (controller.signal.aborted || !isCurrent()) {
        return false;
      }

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
      if (controller.signal.aborted || isAbortError(err)) {
        if (isCurrent()) {
          setIsLoading(false);
        }
        return false;
      }
      console.warn(`[${logTag}] checkStatus error:`, err);
      if (isCurrent()) {
        setIsLoading(false);
      }
      // Same regression: an offline/failed check must not retain entitlement.
      return applyDenied();
    } finally {
      if (statusAbortControllerRef.current === controller) {
        statusAbortControllerRef.current = null;
      }
    }
  }, [requestKey, hasRequiredKeys, statusQuery, logTag, abortStatusRequest]);

  // Track the parcel/profile/feature key the UI currently shows so stale
  // responses are recognised. Declared before the query effect so a re-render
  // with a new key updates activeKeyRef before that key's own check starts.
  useEffect(() => {
    activeKeyRef.current = requestKey;
  });

  // Query on mount or when key inputs change
  useEffect(() => {
    checkStatus();
    return () => {
      clearPolling();
      abortStatusRequest();
      resolvePendingCheckout(false);
      if (isMountedRef.current) {
        setIsCheckingOut(false);
      }
    };
  }, [checkStatus, clearPolling, abortStatusRequest, resolvePendingCheckout]);

  // Start checkout flow
  const startCheckout = useCallback(async (): Promise<boolean> => {
    clearPolling();
    abortStatusRequest();
    resolvePendingCheckout(false);
    setCheckoutError(null);
    setIsCheckingOut(true);

    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!isMountedRef.current) return false;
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

      if (!isMountedRef.current) return false;

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.error || `Checkout failed (HTTP ${resp.status})`);
      }

      const session = await resp.json();
      if (!isMountedRef.current) return false;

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

        if (!isMountedRef.current) return false;

        if (!completeResp.ok) {
          throw new Error('Mock payment auto-completion failed');
        }

        const completeData = await completeResp.json();
        if (!isMountedRef.current) return false;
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

      // Start sequential abortable polling for payment completion
      return new Promise<boolean>((resolve) => {
        clearPolling();
        checkoutResolveRef.current = resolve;

        const sessionId = pollSessionIdRef.current;
        let attempts = 0;
        let inFlight = false;

        const isSessionActive = (): boolean =>
          isMountedRef.current && pollSessionIdRef.current === sessionId;

        const finishCheckout = (entitled: boolean) => {
          if (pollSessionIdRef.current === sessionId) {
            clearPolling();
          }
          if (entitled && popupRef.current && !popupRef.current.closed) {
            popupRef.current.close();
          }
          if (isMountedRef.current) {
            setIsCheckingOut(false);
          }
          resolvePendingCheckout(entitled, resolve);
        };

        const scheduleNext = () => {
          if (!isSessionActive()) return;
          if (typeof document !== 'undefined' && document.hidden) {
            clearPollTimeout();
            return;
          }
          if (inFlight || pollTimeoutRef.current !== null) return;
          pollTimeoutRef.current = setTimeout(() => {
            pollTimeoutRef.current = null;
            void runAttempt();
          }, CHECKOUT_POLL_INTERVAL_MS);
        };

        const runAttempt = async () => {
          if (!isSessionActive() || inFlight) return;
          if (typeof document !== 'undefined' && document.hidden) {
            clearPollTimeout();
            return;
          }

          inFlight = true;
          attempts += 1;
          let entitled = false;
          try {
            entitled = await checkStatus();
          } finally {
            inFlight = false;
          }

          if (!isSessionActive()) return;

          if (entitled) {
            finishCheckout(true);
            return;
          }

          if (attempts >= CHECKOUT_MAX_POLL_ATTEMPTS || (popupRef.current && popupRef.current.closed)) {
            clearPolling();
            if (isMountedRef.current) {
              setIsCheckingOut(false);
            }
            // One final check in case popup just closed after payment
            const finalCheck = await checkStatus();
            if (!isMountedRef.current) {
              resolvePendingCheckout(false, resolve);
              return;
            }
            if (finalCheck && popupRef.current && !popupRef.current.closed) {
              popupRef.current.close();
            }
            resolvePendingCheckout(finalCheck, resolve);
            return;
          }

          scheduleNext();
        };

        if (typeof document !== 'undefined') {
          const handleVisibilityChange = () => {
            if (!isSessionActive()) return;
            if (document.hidden) {
              clearPollTimeout();
            } else {
              clearPollTimeout();
              if (!inFlight) {
                void runAttempt();
              }
            }
          };
          document.addEventListener('visibilitychange', handleVisibilityChange);
          pollVisibilityCleanupRef.current = () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
          };
        }

        scheduleNext();
      });
    } catch (err) {
      if (!isMountedRef.current) return false;
      const msg = err instanceof Error ? err.message : 'Checkout failed';
      setCheckoutError(msg);
      setIsCheckingOut(false);
      return false;
    }
  }, [
    buildCheckoutPayload,
    buildMockCompletePayload,
    popupName,
    unauthenticatedError,
    checkStatus,
    clearPolling,
    clearPollTimeout,
    abortStatusRequest,
    resolvePendingCheckout,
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
