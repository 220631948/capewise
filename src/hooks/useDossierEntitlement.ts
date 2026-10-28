/**
 * ============================================================
 * FILE: src/hooks/useDossierEntitlement.ts
 * PURPOSE:
 *   React hook for managing commercial dossier purchase entitlements,
 *   PayFast checkout sessions, polling, and 24-hour token verification (PBI-039).
 *
 * RESPONSIBILITIES:
 *   - Query /api/billing/entitlements/status for current parcel & profile
 *   - Initiate PayFast or Mock checkout session via /api/billing/create-checkout-session
 *   - Poll for payment completion and update entitlement state without losing map context
 *   - Store active entitlement token in memory/sessionStorage for export requests
 *
 * ARCHITECTURE ROLE:
 *   Client-side commercial entitlement state provider consumed by FeasibilityDossierExportModal.
 *
 * KEY ELEMENTS:
 *   - useDossierEntitlement
 *   - DossierEntitlementState
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/services/permitwise/FeasibilityDossierService (DossierProfile)
 *
 * DATA FLOW:
 *   Input: sg26, profile, erfNumber, suburb
 *   Output: isEntitled, entitlementToken, expiresAt, startCheckout()
 *
 * CHANGE NOTES:
 *   - 2026-10-28 (PBI-039): Created for R199/R450 commercial wedge entitlement management.
 *
 * AI AGENT NOTES:
 *   - Always verify Bearer token from Firebase Auth before querying billing endpoints.
 *   - Clean up polling timers on unmount to prevent React memory leaks.
 * ============================================================
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { auth } from '@/lib/firebase';
import { resolveApiUrl } from '@/utils/apiConfig';
import { DossierProfile } from '@/services/permitwise/FeasibilityDossierService';

export interface UseDossierEntitlementProps {
  sg26: string;
  profile: DossierProfile;
  erfNumber?: string;
  suburb?: string;
}

export interface DossierEntitlementState {
  isEntitled: boolean;
  entitlementToken: string | null;
  expiresAt: string | null;
  isLoading: boolean;
  isCheckingOut: boolean;
  checkoutError: string | null;
  checkStatus: () => Promise<boolean>;
  startCheckout: () => Promise<boolean>;
}

export function useDossierEntitlement({
  sg26,
  profile,
  erfNumber = '1042',
  suburb = 'Cape Town',
}: UseDossierEntitlementProps): DossierEntitlementState {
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
    if (!sg26) return false;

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
        `/api/billing/entitlements/status?sg26=${encodeURIComponent(sg26)}&profile=${encodeURIComponent(profile)}`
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
      console.warn('[useDossierEntitlement] checkStatus error:', err);
      setIsLoading(false);
      return false;
    }
  }, [sg26, profile]);

  // Query on mount or when parcel/profile changes
  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  // Start checkout flow
  const startCheckout = useCallback(async (): Promise<boolean> => {
    setCheckoutError(null);
    setIsCheckingOut(true);

    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!idToken) {
      setCheckoutError('Authentication required to purchase property dossier.');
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
          erfNumber,
          suburb,
          profile,
          returnUrl: typeof window !== 'undefined' ? window.location.href : 'https://capewise.co.za/app/map',
          cancelUrl: typeof window !== 'undefined' ? window.location.href : 'https://capewise.co.za/app/map',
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
            erfNumber,
            suburb,
            profile,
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

      // Live PayFast: open payment popup window
      const popup = window.open(
        session.checkoutUrl,
        'payfast_checkout',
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
  }, [sg26, erfNumber, suburb, profile, checkStatus, clearPolling]);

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
