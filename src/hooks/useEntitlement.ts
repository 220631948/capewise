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
 *   - @/hooks/useBillingEntitlementCore (useBillingEntitlementCore)
 *
 * DATA FLOW:
 *   Input: sg26, featureKey, featureSlug
 *   Output: isEntitled, entitlementSource, entitlementToken, expiresAt, creditBalance, checkStatus(), startCheckout()
 *
 * CHANGE NOTES:
 *   - Exposed creditBalance from useBillingEntitlementCore for prepaid credit pack UX.
 *   - Created for ENAB-005 (server-side entitlement & quota guard middleware).
 *   - Provides client-side entitlement enforcement to complement server-side
 *     requireEntitlement middleware (defense-in-depth).
 *   - Refactored to thin wrapper over useBillingEntitlementCore with PBI-039
 *     fail-closed and stale-response guards.
 *
 * AI AGENT NOTES:
 *   - Always verify Bearer token from Firebase Auth before querying billing
 *     endpoints.
 *   - Clean up polling timers on unmount to prevent React memory leaks.
 *   - This hook is client-side only; server-side enforcement via
 *     src/server/requireEntitlement.ts is the authoritative gate.
 */

import { useCallback } from 'react';
import {
  useBillingEntitlementCore,
  type BillingCheckoutUrls,
  type BillingMockCompleteSession,
  type EntitlementSource,
} from '@/hooks/useBillingEntitlementCore';

export interface UseEntitlementProps {
  sg26: string;
  featureKey: string;
  featureSlug?: string;
}

export interface EntitlementState {
  isEntitled: boolean;
  entitlementSource: EntitlementSource | null;
  entitlementToken: string | null;
  expiresAt: string | null;
  planId: string | null;
  exportsUsed: number | null;
  exportQuota: number | null;
  quotaExhausted: boolean;
  creditBalance: number | null;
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
  const buildCheckoutPayload = useCallback(
    ({ returnUrl, cancelUrl }: BillingCheckoutUrls) => ({
      sg26,
      featureKey,
      featureSlug,
      returnUrl,
      cancelUrl,
    }),
    [sg26, featureKey, featureSlug]
  );

  const buildMockCompletePayload = useCallback(
    ({ sessionId, amountZar }: BillingMockCompleteSession) => ({
      sessionId,
      sg26,
      featureKey,
      featureSlug,
      amountZar,
    }),
    [sg26, featureKey, featureSlug]
  );

  return useBillingEntitlementCore({
    requestKey: `${sg26}::${featureKey}`,
    hasRequiredKeys: Boolean(sg26 && featureKey),
    statusQuery: `sg26=${encodeURIComponent(sg26)}&feature=${encodeURIComponent(featureKey)}`,
    buildCheckoutPayload,
    buildMockCompletePayload,
    popupName: 'checkout_checkout',
    unauthenticatedError: 'Authentication required to purchase.',
    logTag: 'useEntitlement',
  });
}
