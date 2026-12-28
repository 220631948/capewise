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
 *     popup polling every 2000ms up to 30 attempts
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
import {
  BILLING_SAME_TAB_RETURN_PARAM,
  buildPopupBridgeReturnUrl,
  buildSameTabRelativeReturnPath,
  buildSameTabReturnUrl,
  isBillingPopupReturnMessage,
  shouldUseSameTabCheckout,
} from '@/utils/billingPopupBridge';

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
  navigateToUrl?: (url: string) => void;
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

export const CHECKOUT_POLL_INTERVAL_MS = 2000;
export const CHECKOUT_POLL_MAX_ATTEMPTS = 30;

export function useBillingEntitlementCore({
  requestKey,
  hasRequiredKeys,
  statusQuery,
  buildCheckoutPayload,
  buildMockCompletePayload,
  popupName,
  unauthenticatedError,
  logTag,
  navigateToUrl,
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

  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const popupRef = useRef<Window | null>(null);
  const messageListenerRef = useRef<((event: MessageEvent) => void) | null>(null);
  // Monotonic id for the latest status request. A response that arrives after a
  // newer request started (parcel/profile/feature switch, unmount) must not write state.
  const statusRequestIdRef = useRef(0);
  // Active key the UI currently shows. A response for any other key is
  // stale even if it is the newest in-flight request (an old closure called
  // directly, e.g. by a poll timer, must not write or report a grant).
  const activeKeyRef = useRef('');

  const clearPolling = useCallback(() => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
  }, []);

  const clearMessageListener = useCallback(() => {
    if (messageListenerRef.current && typeof window !== 'undefined') {
      window.removeEventListener('message', messageListenerRef.current);
      messageListenerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPolling();
      clearMessageListener();
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close();
      }
    };
  }, [clearPolling, clearMessageListener]);

  // Check entitlement status on server
  const checkStatus = useCallback(async (): Promise<boolean> => {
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
    if (!idToken) return applyDenied();

    try {
      setIsLoading(true);
      const url = resolveApiUrl(`/api/billing/entitlements/status?${statusQuery}`);

      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });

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
      console.warn(`[${logTag}] checkStatus error:`, err);
      setIsLoading(false);
      // Same regression: an offline/failed check must not retain entitlement.
      return applyDenied();
    }
  }, [requestKey, hasRequiredKeys, statusQuery, logTag]);

  // Track the parcel/profile/feature key the UI currently shows so stale
  // responses are recognised. Declared before the query effect so a re-render
  // with a new key updates activeKeyRef before that key's own check starts.
  useEffect(() => {
    activeKeyRef.current = requestKey;
  });

  // Query on mount or when key inputs change; resume bounded polling after same-tab checkout return
  useEffect(() => {
    let cancelled = false;

    const runInitialAndResume = async () => {
      const initiallyEntitled = await checkStatus();
      if (cancelled || initiallyEntitled || !hasRequiredKeys || typeof window === 'undefined') {
        return;
      }

      const returnParam = new URLSearchParams(window.location.search).get(BILLING_SAME_TAB_RETURN_PARAM);
      if (returnParam !== 'success') {
        return;
      }

      let attempts = 0;
      clearPolling();
      pollIntervalRef.current = setInterval(async () => {
        if (cancelled) {
          clearPolling();
          return;
        }
        attempts += 1;
        const entitled = await checkStatus();
        if (entitled || attempts >= CHECKOUT_POLL_MAX_ATTEMPTS) {
          clearPolling();
        }
      }, CHECKOUT_POLL_INTERVAL_MS);
    };

    void runInitialAndResume();

    return () => {
      cancelled = true;
      clearPolling();
    };
  }, [checkStatus, hasRequiredKeys, clearPolling]);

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
      const hasWindow = typeof window !== 'undefined';
      const currentHref = hasWindow ? window.location.href : DEFAULT_RETURN_URL;
      const useSameTab = hasWindow ? shouldUseSameTabCheckout(window) : false;

      let returnUrl: string;
      let cancelUrl: string;
      if (!hasWindow || useSameTab) {
        returnUrl = buildSameTabReturnUrl(currentHref, 'success');
        cancelUrl = buildSameTabReturnUrl(currentHref, 'cancelled');
      } else {
        const nextSuccessPath = buildSameTabRelativeReturnPath(
          window.location.pathname,
          window.location.search,
          window.location.hash,
          'success'
        );
        const nextCancelPath = buildSameTabRelativeReturnPath(
          window.location.pathname,
          window.location.search,
          window.location.hash,
          'cancelled'
        );
        returnUrl = buildPopupBridgeReturnUrl(window.location.origin, 'success', {
          requestKey,
          nextPath: nextSuccessPath,
        });
        cancelUrl = buildPopupBridgeReturnUrl(window.location.origin, 'cancelled', {
          requestKey,
          nextPath: nextCancelPath,
        });
      }

      const url = resolveApiUrl('/api/billing/create-checkout-session');
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(
          buildCheckoutPayload({
            returnUrl,
            cancelUrl,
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

      const redirectSameTab = (checkoutUrl: string): false => {
        clearPolling();
        clearMessageListener();
        popupRef.current = null;
        setIsCheckingOut(false);
        if (navigateToUrl) {
          navigateToUrl(checkoutUrl);
        } else {
          window.location.assign(checkoutUrl);
        }
        return false;
      };

      // Mobile viewports / user agents fall back immediately to same-tab checkout
      if (useSameTab) {
        return redirectSameTab(session.checkoutUrl);
      }

      // Live desktop provider: open payment popup window
      const popup = window.open(
        session.checkoutUrl,
        popupName,
        'width=650,height=750,menubar=no,toolbar=no,location=no,status=no'
      );

      // Blocked popup: fall back immediately to same-tab checkout instead of stalling
      if (!popup || popup.closed) {
        return redirectSameTab(session.checkoutUrl);
      }

      popupRef.current = popup;

      // Listen for verified same-origin bridge messages while retaining bounded polling backup
      return new Promise<boolean>((resolve) => {
        let settled = false;
        let receivedSuccessReturn = false;
        let attempts = 0;

        const finish = (result: boolean, closePopup = false) => {
          if (settled) return;
          settled = true;
          clearPolling();
          clearMessageListener();
          if (closePopup && popupRef.current && !popupRef.current.closed) {
            popupRef.current.close();
          }
          setIsCheckingOut(false);
          resolve(result);
        };

        const handleReturnMessage = (event: MessageEvent) => {
          if (event.origin !== window.location.origin) return;
          if (!isBillingPopupReturnMessage(event.data)) return;
          if (event.data.requestKey && event.data.requestKey !== requestKey) return;

          if (event.data.status === 'cancelled') {
            finish(false, true);
            return;
          }

          receivedSuccessReturn = true;
          void checkStatus().then((entitled) => {
            if (entitled) {
              finish(true, true);
            }
          });
        };

        clearMessageListener();
        messageListenerRef.current = handleReturnMessage;
        window.addEventListener('message', handleReturnMessage);

        clearPolling();
        pollIntervalRef.current = setInterval(async () => {
          if (settled) {
            clearPolling();
            return;
          }
          attempts += 1;
          const entitled = await checkStatus();

          if (entitled) {
            finish(true, true);
            return;
          }

          const popupClosedWithoutSuccess =
            !receivedSuccessReturn && Boolean(popupRef.current && popupRef.current.closed);

          if (attempts >= CHECKOUT_POLL_MAX_ATTEMPTS || popupClosedWithoutSuccess) {
            clearPolling();
            clearMessageListener();
            // One final check in case popup just closed after payment
            const finalCheck = await checkStatus();
            finish(finalCheck, false);
          }
        }, CHECKOUT_POLL_INTERVAL_MS);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Checkout failed';
      setCheckoutError(msg);
      setIsCheckingOut(false);
      return false;
    }
  }, [
    requestKey,
    buildCheckoutPayload,
    buildMockCompletePayload,
    popupName,
    unauthenticatedError,
    navigateToUrl,
    checkStatus,
    clearPolling,
    clearMessageListener,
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
