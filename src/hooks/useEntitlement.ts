/**
 * ============================================================
 * FILE: src/hooks/useEntitlement.ts
 * PURPOSE:
 *   General-purpose React hook for commercial entitlement checking,
 *   checkout initiation, and payment polling. Provides client-side
 *   defense-in-depth for commercial features (ENAB-005), complementing
 *   the server-side requireEntitlement middleware.
 *
 * RESPONSIBILITIES:
 *   - Query /api/billing/entitlements/status for tenant + feature entitlement
 *   - Initiate checkout sessions via /api/billing/create-checkout-session
 *   - Poll for payment completion and update entitlement state
 *   - Store active entitlement token in memory for feature access
 *
 * ARCHITECTURE ROLE:
 *   Client-side entitlement state provider consumed by feature components
 *   that require paid access (dossier export, commercial features, etc.).
 *   Complements server-side requireEntitlement middleware for defense-in-depth.
 *
 * KEY ELEMENTS:
 *   - useEntitlement: Main hook
 *   - EntitlementState: Typed state interface
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - @/utils/apiConfig (resolveApiUrl)
 *
 * DATA FLOW:
 *   Input: sg26, featureKey, featureSlug
 *   Output: isEntitled, entitlementToken, expiresAt, startCheckout()
 *
 * CHANGE NOTES:
 *   - Created for ENAB-005 (server-side entitlement & quota guard middleware).
 *   - Provides client-side entitlement enforcement to complement server-side
 *     requireEntitlement middleware (defense-in-depth).
 *
 * AI AGENT NOTES:
 *   - Always verify Bearer token from Firebase Auth before querying billing
 *     endpoints.
 *   - Clean up polling timers on unmount to prevent React memory leaks.
 *   - This hook is client-side only; server-side enforcement via
 *     src/server/requireEntitlement.ts is the authoritative gate.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { auth } from '@/lib/firebase';
import { resolveApiUrl } from '@/utils/apiConfig';

export interface UseEntitlementProps {
  sg26: string;
  featureKey: string;
  featureSlug?: string;
}

export interface EntitlementState {
  isEntitled: boolean;
  entitlementToken: string | null;
  expiresAt: string | null;
  isLoading: boolean;
  isCheckingOut: boolean;
  checkoutError: string | null;
  checkStatus: () => Promise<boolean>;
  startCheckout: () => Promise<boolean>;
}

export function useEntitlement({
  sg26,
  featureKey,
  featureSlug = featureKey,
}: UseEntitlementProps): EntitlementState {
  const [isEntitled, setIsEntitled] = useState(false);
  const [entitlementToken, setEntitlementToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const popupRef = useRef<Window | null>(null);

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
    if (!sg26 || !featureKey) return false;

    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!idToken) {
      setIsEntitled(false);
      setEntitlementToken(null);
      setExpiresAt(null);
      return false;
    }

    try {
      setIsLoading(true);
      const url = resolveApiUrl(
        `/api/billing/entitlements/status?sg26=${encodeURIComponent(sg26)}&feature=${encodeURIComponent(featureKey)}`
      );

      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });

      if (!resp.ok) {
        setIsLoading(false);
        return false;
      }

      const data = await resp.json();
      if (data.entitled && data.token) {
        setIsEntitled(true);
        setEntitlementToken(data.token);
        setExpiresAt(data.expiresAt || null);
        setIsLoading(false);
        return true;
      } else {
        setIsEntitled(false);
        setEntitlementToken(null);
        setExpiresAt(null);
        setIsLoading(false);
        return false;
      }
    } catch (err) {
      console.warn('[useEntitlement] checkStatus error:', err);
      setIsLoading(false);
      return false;
    }
  }, [sg26, featureKey]);

  // Check on mount or when parcel/feature changes
  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  // Start checkout flow
  const startCheckout = useCallback(async (): Promise<boolean> => {
    setCheckoutError(null);
    setIsCheckingOut(true);

    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!idToken) {
      setCheckoutError('Authentication required to purchase.');
      setIsCheckingOut(false);
      return false;
    }

    try {
      const url = resolveApiUrl('/api/billing/create-checkout-session');
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          sg26,
          featureKey,
          featureSlug,
          returnUrl:
            typeof window !== 'undefined' ? window.location.href : 'https://capewise.co.za/app/map',
          cancelUrl:
            typeof window !== 'undefined' ? window.location.href : 'https://capewise.co.za/app/map',
        }),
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
          body: JSON.stringify({
            sessionId: session.sessionId,
            sg26,
            featureKey,
            featureSlug,
            amountZar: session.amountZar,
          }),
        });

        if (!completeResp.ok) {
          throw new Error('Mock payment auto-completion failed');
        }

        const completeData = await completeResp.json();
        setIsEntitled(true);
        setEntitlementToken(completeData.entitlementToken);
        setIsCheckingOut(false);
        return true;
      }

      // Live provider: open payment popup window
      const popup = window.open(
        session.checkoutUrl,
        'checkout_checkout',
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
  }, [sg26, featureKey, featureSlug, checkStatus, clearPolling]);

  return {
    isEntitled,
    entitlementToken,
    expiresAt,
    isLoading,
    isCheckingOut,
    checkoutError,
    checkStatus,
    startCheckout,
  };
}
