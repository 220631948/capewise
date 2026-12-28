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
 *   - @/hooks/useBillingEntitlementCore (useBillingEntitlementCore)
 *   - @/services/permitwise/FeasibilityDossierService (DossierProfile)
 *
 * DATA FLOW:
 *   Input: sg26, profile, erfNumber, suburb
 *   Output: isEntitled, entitlementToken, expiresAt, startCheckout()
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Exposed isUpgradeEligible, priorPaidAmountZar, and upgradeAmountZar
 *     on DossierEntitlementState for R251 Tier 2 upgrade display.
 *   - 2026-10-28 (PBI-039): Created for R199/R450 commercial wedge entitlement management.
 *   - Refactored to thin wrapper over useBillingEntitlementCore.
 *
 * AI AGENT NOTES:
 *   - Always verify Bearer token from Firebase Auth before querying billing endpoints.
 *   - Clean up polling timers on unmount to prevent React memory leaks.
 * ============================================================
 */

import { useCallback } from 'react';
import {
  useBillingEntitlementCore,
  type BillingCheckoutUrls,
  type BillingMockCompleteSession,
  type EntitlementSource,
} from '@/hooks/useBillingEntitlementCore';
import type { DossierProfile } from '@/services/permitwise/FeasibilityDossierService';

export interface UseDossierEntitlementProps {
  sg26: string;
  profile: DossierProfile;
  erfNumber?: string;
  suburb?: string;
}

export interface DossierEntitlementState {
  isEntitled: boolean;
  entitlementSource: EntitlementSource | null;
  entitlementToken: string | null;
  expiresAt: string | null;
  planId: string | null;
  exportsUsed: number | null;
  exportQuota: number | null;
  quotaExhausted: boolean;
  isUpgradeEligible: boolean;
  priorPaidAmountZar: number | null;
  upgradeAmountZar: number | null;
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
  const buildCheckoutPayload = useCallback(
    ({ returnUrl, cancelUrl }: BillingCheckoutUrls) => ({
      sg26,
      erfNumber,
      suburb,
      profile,
      returnUrl,
      cancelUrl,
    }),
    [sg26, erfNumber, suburb, profile]
  );

  const buildMockCompletePayload = useCallback(
    ({ sessionId, amountZar }: BillingMockCompleteSession) => ({
      sessionId,
      sg26,
      erfNumber,
      suburb,
      profile,
      amountZar,
    }),
    [sg26, erfNumber, suburb, profile]
  );

  return useBillingEntitlementCore({
    requestKey: `${sg26}::${profile}`,
    hasRequiredKeys: Boolean(sg26),
    statusQuery: `sg26=${encodeURIComponent(sg26)}&profile=${encodeURIComponent(profile)}`,
    buildCheckoutPayload,
    buildMockCompletePayload,
    popupName: 'payfast_checkout',
    unauthenticatedError: 'Authentication required to purchase property dossier.',
    logTag: 'useDossierEntitlement',
  });
}
