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
  pspReference?: string;
}

export interface ActiveUpgradeReservationState {
  reference: string;
  checkoutUrl: string | null;
  sessionId: string | null;
  expiresAt: string;
}

export interface UpgradeCreditState {
  eligible: boolean;
  amountZar: number;
  priorPaidAmountZar: number;
  upgradeFromOrderId: string | null;
  activeReservation: ActiveUpgradeReservationState | null;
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
  upgradeCredit: UpgradeCreditState | null;
  isLoading: boolean;
  isCheckingOut: boolean;
  isCancellingReservation: boolean;
  checkoutError: string | null;
  checkStatus: () => Promise<boolean>;
  startCheckout: () => Promise<boolean>;
  cancelPendingReservation: () => Promise<boolean>;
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
}: UseBillingEntitlementCoreOptions): BillingEntitlementState {
  const [isEntitled, setIsEntitled] = useState(false);
  const [entitlementSource, setEntitlementSource] = useState<EntitlementSource | null>(null);
  const [entitlementToken, setEntitlementToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [planId, setPlanId] = useState<string | null>(null);
  const [exportsUsed, setExportsUsed] = useState<number | null>(null);
  const [exportQuota, setExportQuota] = useState<number | null>(null);
  const [quotaExhausted, setQuotaExhausted] = useState(false);
  const [upgradeCredit, setUpgradeCredit] = useState<UpgradeCreditState | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [isCancellingReservation, setIsCancellingReservation] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const popupRef = useRef<Window | null>(null);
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
    return () => {
      clearPolling();
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close();
      }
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
      upgradeCredit?: UpgradeCreditState | null;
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
      setUpgradeCredit(subscriptionMeta?.upgradeCredit ?? null);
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

      const rawUpgradeCredit =
        data.upgradeCredit && typeof data.upgradeCredit === 'object' ? data.upgradeCredit : null;
      const parsedUpgradeCredit: UpgradeCreditState | null = rawUpgradeCredit
        ? {
            eligible: Boolean(rawUpgradeCredit.eligible),
            amountZar:
              typeof rawUpgradeCredit.amountZar === 'number' ? rawUpgradeCredit.amountZar : 450,
            priorPaidAmountZar:
              typeof rawUpgradeCredit.priorPaidAmountZar === 'number'
                ? rawUpgradeCredit.priorPaidAmountZar
                : 0,
            upgradeFromOrderId:
              typeof rawUpgradeCredit.upgradeFromOrderId === 'string'
                ? rawUpgradeCredit.upgradeFromOrderId
                : null,
            activeReservation:
              rawUpgradeCredit.activeReservation &&
              typeof rawUpgradeCredit.activeReservation === 'object' &&
              typeof rawUpgradeCredit.activeReservation.reference === 'string'
                ? {
                    reference: rawUpgradeCredit.activeReservation.reference,
                    checkoutUrl:
                      typeof rawUpgradeCredit.activeReservation.checkoutUrl === 'string'
                        ? rawUpgradeCredit.activeReservation.checkoutUrl
                        : null,
                    sessionId:
                      typeof rawUpgradeCredit.activeReservation.sessionId === 'string'
                        ? rawUpgradeCredit.activeReservation.sessionId
                        : null,
                    expiresAt: String(rawUpgradeCredit.activeReservation.expiresAt || ''),
                  }
                : null,
          }
        : null;

      if (data.entitled && (source === 'subscription' || Boolean(data.token))) {
        setIsEntitled(true);
        setEntitlementSource(source);
        setEntitlementToken(typeof data.token === 'string' ? data.token : null);
        setExpiresAt(data.expiresAt || null);
        setPlanId(parsedPlanId);
        setExportsUsed(parsedExportsUsed);
        setExportQuota(parsedExportQuota);
        setQuotaExhausted(false);
        setUpgradeCredit(null);
        return true;
      }
      if (source === 'subscription' && isQuotaExhausted) {
        return applyDenied({
          entitlementSource: 'subscription',
          planId: parsedPlanId,
          exportsUsed: parsedExportsUsed,
          exportQuota: parsedExportQuota,
          quotaExhausted: true,
          upgradeCredit: parsedUpgradeCredit,
        });
      }
      return applyDenied({ upgradeCredit: parsedUpgradeCredit });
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
        if (resp.status === 409 && errJson.code === 'UPGRADE_RESERVATION_ACTIVE') {
          setUpgradeCredit((prev) => ({
            eligible: true,
            amountZar: prev?.amountZar ?? 251,
            priorPaidAmountZar: prev?.priorPaidAmountZar ?? 199,
            upgradeFromOrderId: prev?.upgradeFromOrderId ?? null,
            activeReservation: {
              reference: String(errJson.reference || ''),
              checkoutUrl: typeof errJson.checkoutUrl === 'string' ? errJson.checkoutUrl : null,
              sessionId: null,
              expiresAt: String(errJson.reservationExpiresAt || ''),
            },
          }));
        }
        throw new Error(errJson.error || `Checkout failed (HTTP ${resp.status})`);
      }

      const session = await resp.json();

      if (session.isUpgrade && session.pspReference && session.reservationExpiresAt) {
        setUpgradeCredit((prev) => ({
          eligible: true,
          amountZar: typeof session.amountZar === 'number' ? session.amountZar : (prev?.amountZar ?? 251),
          priorPaidAmountZar: prev?.priorPaidAmountZar ?? 199,
          upgradeFromOrderId:
            typeof session.upgradeFromOrderId === 'string'
              ? session.upgradeFromOrderId
              : (prev?.upgradeFromOrderId ?? null),
          activeReservation: {
            reference: String(session.pspReference),
            checkoutUrl: typeof session.checkoutUrl === 'string' ? session.checkoutUrl : null,
            sessionId: typeof session.sessionId === 'string' ? session.sessionId : null,
            expiresAt: String(session.reservationExpiresAt),
          },
        }));
      }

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
              pspReference: typeof session.pspReference === 'string' ? session.pspReference : undefined,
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
        setUpgradeCredit(null);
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

  const cancelPendingReservation = useCallback(async (): Promise<boolean> => {
    const reference = upgradeCredit?.activeReservation?.reference;
    if (!reference) return false;

    setIsCancellingReservation(true);
    setCheckoutError(null);
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) {
        setCheckoutError(unauthenticatedError);
        return false;
      }

      const resp = await fetch(resolveApiUrl('/api/billing/checkout/cancel'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ reference }),
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.error || `Failed to cancel pending session (HTTP ${resp.status})`);
      }

      clearPolling();
      setUpgradeCredit((prev) =>
        prev ? { ...prev, activeReservation: null } : null
      );
      await checkStatus();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to cancel pending session';
      setCheckoutError(msg);
      return false;
    } finally {
      setIsCancellingReservation(false);
    }
  }, [upgradeCredit?.activeReservation?.reference, unauthenticatedError, clearPolling, checkStatus]);

  return {
    isEntitled,
    entitlementSource,
    entitlementToken,
    expiresAt,
    planId,
    exportsUsed,
    exportQuota,
    quotaExhausted,
    upgradeCredit,
    isLoading,
    isCheckingOut,
    isCancellingReservation,
    checkoutError,
    checkStatus,
    startCheckout,
    cancelPendingReservation,
  };
}
