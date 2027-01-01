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
 *   Output: isEntitled, entitlementSource, entitlementToken, expiresAt, creditBalance, checkStatus(), startCheckout()
 *
 * CHANGE NOTES:
 *   - Exposed creditBalance from useBillingEntitlementCore for prepaid credit pack UX.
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
import {
  DEFAULT_DOSSIER_PRIVACY_MODE,
  normalizeDossierPrivacyMode,
  type DossierPrivacyMode,
} from '@/services/dossierPrivacyMode';

export interface UseDossierEntitlementProps {
  sg26: string;
  profile: DossierProfile;
  erfNumber?: string;
  suburb?: string;
  privacyMode?: DossierPrivacyMode;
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
  creditBalance: number | null;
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
  privacyMode = DEFAULT_DOSSIER_PRIVACY_MODE,
}: UseDossierEntitlementProps): DossierEntitlementState {
  const normalizedPrivacyMode = normalizeDossierPrivacyMode(privacyMode);

  const buildCheckoutPayload = useCallback(
    ({ returnUrl, cancelUrl }: BillingCheckoutUrls) => ({
      sg26,
      erfNumber,
      suburb,
      profile,
      privacyMode: normalizedPrivacyMode,
      returnUrl,
      cancelUrl,
    }),
    [sg26, erfNumber, suburb, profile, normalizedPrivacyMode]
  );

  const buildMockCompletePayload = useCallback(
    ({ sessionId, amountZar }: BillingMockCompleteSession) => ({
      sessionId,
      sg26,
      erfNumber,
      suburb,
      profile,
      privacyMode: normalizedPrivacyMode,
      amountZar,
    }),
    [sg26, erfNumber, suburb, profile, normalizedPrivacyMode]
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
