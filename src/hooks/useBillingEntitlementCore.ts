/**
 * ============================================================
 * FILE: src/hooks/useBillingEntitlementCore.ts
 * PURPOSE:
 *   Internal shared React hook implementing the billing entitlement
 *   state machine, PBI-039 fail-closed/stale-response guards, checkout
 *   session creation, mock auto-completion, same-tab redirect checkout,
 *   and bounded post-return entitlement polling.
 *
 * RESPONSIBILITIES:
 *   - Own the entitlement/checkout React state and unmount cleanup
 *   - Query /api/billing/entitlements/status with monotonic request ID and
 *     active key guards so stale responses and errors fail closed
 *   - Initiate checkout via /api/billing/create-checkout-session with explicit
 *     return and cancel query parameters
 *   - Handle mock completion via /api/billing/mock-complete or live same-tab
 *     redirect via window.location.assign after persisting minimal return state
 *   - Resume bounded status polling on mount when returning from checkout
 *
 * ARCHITECTURE ROLE:
 *   Internal billing entitlement core delegated to by public hooks
 *   (useDossierEntitlement and useEntitlement) to prevent guard drift.
 *
 * KEY ELEMENTS:
 *   - useBillingEntitlementCore
 *   - buildCheckoutReturnUrl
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
 *   - 2026-12-27: Replaced window.open popup checkout with same-tab
 *     window.location.assign redirect, explicit checkout_status return/cancel
 *     query parameters, sessionStorage return state persistence, and bounded
 *     return polling on mount.
 *   - Extracted from useDossierEntitlement and useEntitlement to unify
 *     PBI-039 fail-closed state handling and checkout polling logic.
 *
 * AI AGENT NOTES:
 *   - Keep the activeKeyRef synchronization effect declared before the
 *     checkStatus query effect so key switches update activeKeyRef first.
 *   - Always verify Bearer token from Firebase Auth before querying billing
 *     endpoints and clear polling timers on unmount.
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
  /** @deprecated Kept optional for caller compatibility; live checkout uses same-tab redirect. */
  popupName?: string;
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

export const CHECKOUT_RETURN_PARAM = 'checkout_status';
export const CHECKOUT_RETURN_STORAGE_KEY = 'capewise_checkout_return';
export const RETURN_POLL_INTERVAL_MS = 2000;
export const RETURN_POLL_MAX_ATTEMPTS = 30;
const RETURN_STATE_TTL_MS = 15 * 60 * 1000;

interface StoredCheckoutReturnState {
  requestKey: string;
  sessionId: string | null;
  timestamp: number;
}

export function buildCheckoutReturnUrl(
  baseUrl: string,
  status: 'success' | 'cancelled'
): string {
  try {
    const parsed = new URL(baseUrl);
    parsed.searchParams.set(CHECKOUT_RETURN_PARAM, status);
    return parsed.toString();
  } catch {
    const hashIndex = baseUrl.indexOf('#');
    const base = hashIndex >= 0 ? baseUrl.slice(0, hashIndex) : baseUrl;
    const hash = hashIndex >= 0 ? baseUrl.slice(hashIndex) : '';
    const separator = base.includes('?') ? '&' : '?';
    return `${base}${separator}${CHECKOUT_RETURN_PARAM}=${status}${hash}`;
  }
}

function readStoredCheckoutReturnState(): StoredCheckoutReturnState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage?.getItem(CHECKOUT_RETURN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredCheckoutReturnState>;
    if (typeof parsed.requestKey !== 'string' || typeof parsed.timestamp !== 'number') {
      return null;
    }
    if (Date.now() - parsed.timestamp > RETURN_STATE_TTL_MS) {
      window.sessionStorage?.removeItem(CHECKOUT_RETURN_STORAGE_KEY);
      return null;
    }
    return {
      requestKey: parsed.requestKey,
      sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : null,
      timestamp: parsed.timestamp,
    };
  } catch {
    return null;
  }
}

function persistCheckoutReturnState(state: StoredCheckoutReturnState): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.setItem(CHECKOUT_RETURN_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private browsing or restricted storage: continue redirect without blocking checkout.
  }
}

function clearStoredCheckoutReturnState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(CHECKOUT_RETURN_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors.
  }
}

function clearCheckoutReturnQueryParam(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    const parsed = new URL(window.location.href);
    if (!parsed.searchParams.has(CHECKOUT_RETURN_PARAM)) return;
    parsed.searchParams.delete(CHECKOUT_RETURN_PARAM);
    const nextUrl = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    window.history.replaceState(window.history.state, '', nextUrl);
  } catch {
    // Ignore history API errors in restricted environments.
  }
}

export function useBillingEntitlementCore({
  requestKey,
  hasRequiredKeys,
  statusQuery,
  buildCheckoutPayload,
  buildMockCompletePayload,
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

  const pollIntervalRef = useRef<number | null>(null);
  // Monotonic id for the latest status request. A response that arrives after a
  // newer request started (parcel/profile/feature switch, unmount) must not write state.
  const statusRequestIdRef = useRef(0);
  // Active key the UI currently shows. A response for any other key is
  // stale even if it is the newest in-flight request (an old closure called
  // directly, e.g. by a poll timer, must not write or report a grant).
  const activeKeyRef = useRef('');

  const clearPolling = useCallback(() => {
    if (pollIntervalRef.current !== null) {
      if (typeof window !== 'undefined') {
        window.clearInterval(pollIntervalRef.current);
      } else {
        clearInterval(pollIntervalRef.current);
      }
      pollIntervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPolling();
    };
  }, [clearPolling]);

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

  // Query on mount or when key inputs change
  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  // Resume bounded entitlement polling when returning from a same-tab checkout redirect
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const searchParams = new URLSearchParams(window.location.search);
    const returnStatus = searchParams.get(CHECKOUT_RETURN_PARAM);
    if (returnStatus !== 'success' && returnStatus !== 'cancelled') return;

    const storedState = readStoredCheckoutReturnState();
    if (storedState && storedState.requestKey && storedState.requestKey !== requestKey) {
      return;
    }

    if (returnStatus === 'cancelled') {
      clearStoredCheckoutReturnState();
      clearCheckoutReturnQueryParam();
      clearPolling();
      setIsCheckingOut(false);
      setCheckoutError('Payment was cancelled before completion. No charge was applied.');
      return;
    }

    if (!hasRequiredKeys) return;

    clearStoredCheckoutReturnState();
    clearCheckoutReturnQueryParam();

    let cancelled = false;
    let attempts = 0;

    setCheckoutError(null);
    setIsCheckingOut(true);
    clearPolling();

    const runPollAttempt = async (): Promise<boolean> => {
      attempts += 1;
      const entitled = await checkStatus();
      if (cancelled) return true;

      if (entitled || attempts >= RETURN_POLL_MAX_ATTEMPTS) {
        clearPolling();
        setIsCheckingOut(false);
        return true;
      }
      return false;
    };

    void runPollAttempt().then((done) => {
      if (done || cancelled) return;
      pollIntervalRef.current = window.setInterval(() => {
        void runPollAttempt();
      }, RETURN_POLL_INTERVAL_MS);
    });

    return () => {
      cancelled = true;
      clearPolling();
      setIsCheckingOut(false);
    };
  }, [hasRequiredKeys, requestKey, checkStatus, clearPolling]);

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
      const returnUrl = buildCheckoutReturnUrl(currentHref, 'success');
      const cancelUrl = buildCheckoutReturnUrl(currentHref, 'cancelled');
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

      // Live provider: persist minimal return state and redirect in the same tab
      if (typeof session.checkoutUrl !== 'string' || !session.checkoutUrl.trim()) {
        throw new Error('Payment provider did not return a checkout URL');
      }

      persistCheckoutReturnState({
        requestKey,
        sessionId: typeof session.sessionId === 'string' ? session.sessionId : null,
        timestamp: Date.now(),
      });

      clearPolling();
      window.location.assign(session.checkoutUrl);
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Checkout failed';
      setCheckoutError(msg);
      setIsCheckingOut(false);
      return false;
    }
  }, [
    buildCheckoutPayload,
    buildMockCompletePayload,
    requestKey,
    unauthenticatedError,
    clearPolling,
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
