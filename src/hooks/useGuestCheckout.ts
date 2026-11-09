/**
 * ============================================================
 * FILE: src/hooks/useGuestCheckout.ts
 * PURPOSE:
 *   Client-side hook for guest checkout on the CapeWise landing page.
 *   Allows unauthenticated property professionals to purchase
 *   R199/R450 due-diligence dossiers via Stripe Checkout without
 *   pre-registering an account.
 *
 * RESPONSIBILITIES:
 *   - Call POST /api/billing/guest-checkout to create a Stripe checkout session
 *   - Open Stripe Checkout in a popup window
 *   - Poll GET /api/billing/guest-entitlements/status for payment completion
 *   - Return entitlement state without requiring Firebase Auth
 *
 * ARCHITECTURE ROLE:
 *   Client-side guest checkout state provider consumed by landing page
 *   PricingSection and CTA components. Mirrors useDossierEntitlement but
 *   without Firebase Auth dependency.
 *
 * KEY ELEMENTS:
 *   - useGuestCheckout: hook returning guest checkout state and controls
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/hooks/usePaymentPolling (shared polling logic)
 *
 * DATA FLOW:
 *   Input:  { profile, erfNumber, suburb, buyerEmail }
 *   Output: { isEntitled, entitlementToken, expiresAt, isLoading, isCheckingOut, checkoutError, startCheckout }
 *
 * CHANGE NOTES:
 *   - 2026-11-09: Created per EGM design document Stage 7.
 * ============================================================
 */

import { useState, useCallback } from 'react';
import { resolveApiUrl } from '@/utils/apiConfig';
import { usePaymentPolling } from '@/hooks/usePaymentPolling';
import type { DossierProfile } from '@/services/permitwise/FeasibilityDossierService';

export interface UseGuestCheckoutProps {
  profile: DossierProfile;
  erfNumber?: string;
  suburb?: string;
  buyerEmail?: string;
}

export interface UseGuestCheckoutState {
  isEntitled: boolean;
  entitlementToken: string | null;
  expiresAt: string | null;
  isLoading: boolean;
  isCheckingOut: boolean;
  checkoutError: string | null;
  startCheckout: () => Promise<boolean>;
}

export function useGuestCheckout({
  profile,
  erfNumber = '1042',
  suburb = 'Cape Town',
  buyerEmail,
}: UseGuestCheckoutProps): UseGuestCheckoutState {
  const [isEntitled, setIsEntitled] = useState(false);
  const [entitlementToken, setEntitlementToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  // Check guest entitlement status on server (no auth required)
  const checkGuestEntitlement = useCallback(async (): Promise<boolean> => {
    if (!buyerEmail) return false;

    try {
      setIsLoading(true);
      const url = resolveApiUrl(
        `/api/billing/guest-entitlements/status?email=${encodeURIComponent(buyerEmail)}&sg26=${encodeURIComponent(erfNumber)}&profile=${encodeURIComponent(profile)}`
      );

      const resp = await fetch(url);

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
      console.warn('[useGuestCheckout] checkGuestEntitlement error:', err);
      setIsLoading(false);
      return false;
    }
  }, [buyerEmail, erfNumber, profile]);

  const {
    isCheckingOut: pollingIsCheckingOut,
    startPolling,
    openPopup,
  } = usePaymentPolling({
    pollFn: checkGuestEntitlement,
    intervalMs: 2000,
    maxAttempts: 30,
    onEntitled: () => {
      setIsEntitled(true);
    },
    onExhausted: () => {
      // Polling exhausted without entitlement
    },
  });

  // Start guest checkout flow
  const startCheckout = useCallback(async (): Promise<boolean> => {
    setCheckoutError(null);

    if (!buyerEmail) {
      setCheckoutError('Buyer email is required.');
      return false;
    }

    try {
      const url = resolveApiUrl('/api/billing/guest-checkout');
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          profile,
          erfNumber,
          suburb,
          buyerEmail,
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
          },
          body: JSON.stringify({
            sessionId: session.sessionId,
            sg26: erfNumber,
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
        return true;
      }

      // Live Stripe: open payment popup window via shared hook
      openPopup(
        session.checkoutUrl,
        'stripe_checkout',
        'width=650,height=750,menubar=no,toolbar=no,location=no,status=no'
      );

      // Start polling for payment completion via shared hook
      return new Promise<boolean>((resolve) => {
        startPolling();

        const completionInterval = setInterval(() => {
          if (!pollingIsCheckingOut) {
            clearInterval(completionInterval);
            resolve(isEntitled);
          }
        }, 500);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Checkout failed';
      setCheckoutError(msg);
      return false;
    }
  }, [buyerEmail, profile, erfNumber, suburb, checkGuestEntitlement, startPolling, pollingIsCheckingOut, openPopup]);

  return {
    isEntitled,
    entitlementToken,
    expiresAt,
    isLoading,
    isCheckingOut: pollingIsCheckingOut,
    checkoutError,
    startCheckout,
  };
}
