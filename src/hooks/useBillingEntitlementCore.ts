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
  allowGuestCookie?: boolean;
}

export type EntitlementSource = 'per_parcel_token' | 'subscription' | 'guest_cookie';

export interface BillingEntitlementState {
  isEntitled: boolean;
  entitlementSource: EntitlementSource | null;
  entitlementToken: string | null;
  sealId: string | null;
  shortCode: string | null;
  downloadUrl: string | null;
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

export function useBillingEntitlementCore({
  requestKey,
  hasRequiredKeys,
  statusQuery,
  buildCheckoutPayload,
  buildMockCompletePayload,
  popupName,
  unauthenticatedError,
  logTag,
  allowGuestCookie = false,
}: UseBillingEntitlementCoreOptions): BillingEntitlementState {
  const [isEntitled, setIsEntitled] = useState(false);
  const [entitlementSource, setEntitlementSource] = useState<EntitlementSource | null>(null);
  const [entitlementToken, setEntitlementToken] = useState<string | null>(null);
  const [sealId, setSealId] = useState<string | null>(null);
  const [shortCode, setShortCode] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [planId, setPlanId] = useState<string | null>(null);
  const [exportsUsed, setExportsUsed] = useState<number | null>(null);
  const [exportQuota, setExportQuota] = useState<number | null>(null);
  const [quotaExhausted, setQuotaExhausted] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const popupRef = useRef<Window | null>(null);
  const mountedRef = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);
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

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      clearPolling();
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close();
      }
    };
  }, [clearPolling]);

  // Check entitlement status on server
  const checkStatus = useCallback(async (): Promise<boolean> => {
    const requestId = ++statusRequestIdRef.current;

    // A response only counts when the hook is still mounted and it belongs to the request the UI still shows.
    const isCurrent = (): boolean =>
      mountedRef.current &&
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
      setSealId(null);
      setShortCode(null);
      setDownloadUrl(null);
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
    if (!mountedRef.current) return false;
    const wasAuthenticated = Boolean(idToken);
    if (!wasAuthenticated && !allowGuestCookie) return applyDenied();

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      if (isCurrent()) setIsLoading(true);
      const url = resolveApiUrl(`/api/billing/entitlements/status?${statusQuery}`);

      const fetchInit: RequestInit = {
        credentials: 'include',
        signal: controller.signal,
        ...(idToken
          ? {
              headers: {
                Authorization: `Bearer ${idToken}`,
              },
            }
          : {}),
      };

      const resp = await fetch(url, fetchInit);

      if (!mountedRef.current) return false;

      if (!resp.ok) {
        if (isCurrent()) setIsLoading(false);
        // PBI-039 regression (scripts/pbi039.entitlement_state.test.ts): a non-OK
        // status response must not leave a previous grant in place.
        return applyDenied();
      }

      const data = await resp.json();
      if (!mountedRef.current) return false;
      if (isCurrent()) setIsLoading(false);
      // Auth lost while an authenticated request was in flight: a sign-out must
      // never leave an authenticated entitlement grant behind.
      if (wasAuthenticated && !auth.currentUser) return applyDenied();
      if (!isCurrent()) return false;
      const isGranted = Boolean(data.entitled ?? data.isEntitled);
      const source: EntitlementSource | null =
        data.entitlementSource === 'subscription' ||
        data.entitlementSource === 'per_parcel_token' ||
        data.entitlementSource === 'guest_cookie'
          ? data.entitlementSource
          : data.token
            ? 'per_parcel_token'
            : null;
      const parsedSealId =
        typeof data.sealId === 'string' && data.sealId.trim() ? data.sealId.trim() : null;
      const parsedShortCode =
        typeof data.shortCode === 'string' && data.shortCode.trim() ? data.shortCode.trim() : null;
      const parsedDownloadUrl =
        typeof data.downloadUrl === 'string' && data.downloadUrl.trim()
          ? data.downloadUrl.trim()
          : null;
      const parsedPlanId = typeof data.planId === 'string' ? data.planId : null;
      const parsedExportsUsed = typeof data.exportsUsed === 'number' ? data.exportsUsed : null;
      const parsedExportQuota = typeof data.exportQuota === 'number' ? data.exportQuota : null;
      const isQuotaExhausted =
        Boolean(data.quotaExhausted) ||
        data.reason === 'QUOTA_EXHAUSTED' ||
        (parsedExportsUsed !== null && parsedExportQuota !== null && parsedExportsUsed >= parsedExportQuota);

      const hasValidGrantEvidence =
        source === 'subscription' ||
        (source === 'per_parcel_token' && Boolean(data.token)) ||
        (source === 'guest_cookie' && Boolean(parsedSealId || parsedDownloadUrl));

      if (isGranted && hasValidGrantEvidence) {
        setIsEntitled(true);
        setEntitlementSource(source);
        setEntitlementToken(typeof data.token === 'string' ? data.token : null);
        setSealId(parsedSealId);
        setShortCode(parsedShortCode);
        setDownloadUrl(parsedDownloadUrl);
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
      if (controller.signal.aborted || !mountedRef.current) {
        return false;
      }
      console.warn(`[${logTag}] checkStatus error:`, err);
      if (isCurrent()) setIsLoading(false);
      // Same regression: an offline/failed check must not retain entitlement.
      return applyDenied();
    }
  }, [requestKey, hasRequiredKeys, statusQuery, logTag, allowGuestCookie]);

  // Track the parcel/profile/feature key the UI currently shows so stale
  // responses are recognised. Declared before the query effect so a re-render
  // with a new key updates activeKeyRef and clears any prior key's grant
  // before that key's own check starts.
  useEffect(() => {
    if (activeKeyRef.current && activeKeyRef.current !== requestKey) {
      setIsEntitled(false);
      setEntitlementSource(null);
      setEntitlementToken(null);
      setSealId(null);
      setShortCode(null);
      setDownloadUrl(null);
      setExpiresAt(null);
      setPlanId(null);
      setExportsUsed(null);
      setExportQuota(null);
      setQuotaExhausted(false);
    }
    activeKeyRef.current = requestKey;
  }, [requestKey]);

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

      // Start polling for payment completion
      return new Promise<boolean>((resolve) => {
        let attempts = 0;
        const maxAttempts = 30; // 30 * 2s = 60s

        clearPolling();
        pollIntervalRef.current = setInterval(async () => {
          attempts++;
          const entitled = await checkStatus();

          if (entitled) {
            clearPolling();
            if (popupRef.current && !popupRef.current.closed) {
              popupRef.current.close();
            }
            setIsCheckingOut(false);
            resolve(true);
            return;
          }

          if (attempts >= maxAttempts || (popupRef.current && popupRef.current.closed)) {
            clearPolling();
            setIsCheckingOut(false);
            // One final check in case popup just closed after payment
            const finalCheck = await checkStatus();
            resolve(finalCheck);
          }
        }, 2000);
      });
    } catch (err) {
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
  ]);

  return {
    isEntitled,
    entitlementSource,
    entitlementToken,
    sealId,
    shortCode,
    downloadUrl,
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
