/**
 * ============================================================
 * FILE: src/services/branding/enterpriseEligibility.ts
 * PURPOSE:
 *   Server-side helpers to determine whether a tenant is eligible for
 *   Enterprise white-label branding removal and to resolve authoritative
 *   server-side PDF branding from TenantBrandingStore.
 *
 * RESPONSIBILITIES:
 *   - Check /subscriptions/{tenantId} for an active Enterprise subscription
 *   - Combine TenantBrandingStore.getBranding with Enterprise eligibility
 *   - Fail closed to canonical CapeWise branding on missing db or non-Enterprise tier
 *
 * ARCHITECTURE ROLE:
 *   Server-only domain helper consumed by tenant branding API routes and
 *   server-side PDF report generators (planning dossier, solar dossier,
 *   valuation appeal packet).
 *
 * KEY ELEMENTS:
 *   - isTenantEnterpriseEligible(db, tenantId)
 *   - resolveServerTenantBranding(db, tenantId)
 *
 * DEPENDENCIES:
 *   - ./TenantBrandingStore.js
 *   - ./pdfBrandingAdapter.js
 *   - ../billing/SubscriptionStore.js
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed /tenants/{tenantId}.tier fallback; trust only active /subscriptions/{tenantId}.
 *   - 2026-12-26: Created for unified Enterprise branding enforcement.
 * ============================================================
 */

import { TenantBrandingStore } from './TenantBrandingStore.js';
import { resolvePdfBranding } from './pdfBrandingAdapter.js';
import type { ResolvedPdfBranding } from './types.js';
import { SubscriptionStore } from '../billing/SubscriptionStore.js';

export async function isTenantEnterpriseEligible(
  db: any,
  tenantId?: string | null
): Promise<boolean> {
  if (!db || !tenantId) {
    return false;
  }

  try {
    const subStore = new SubscriptionStore({ db });
    const subscription = await subStore.getSubscription(tenantId);
    const planTier =
      subscription?.planId ??
      (subscription as { plan?: unknown } | null)?.plan;
    return Boolean(
      subscription &&
      planTier === 'enterprise' &&
      subscription.status === 'active'
    );
  } catch {
    return false;
  }
}

export async function resolveServerTenantBranding(
  db: any,
  tenantId?: string | null
): Promise<ResolvedPdfBranding> {
  if (!db || !tenantId) {
    return resolvePdfBranding(null, { enterpriseEligible: false });
  }

  try {
    const [enterpriseEligible, brandingResult] = await Promise.all([
      isTenantEnterpriseEligible(db, tenantId),
      new TenantBrandingStore({ db }).getBranding(tenantId),
    ]);

    if (!enterpriseEligible || brandingResult.isDefault) {
      return resolvePdfBranding(null, { enterpriseEligible });
    }

    return resolvePdfBranding(brandingResult.config, { enterpriseEligible });
  } catch {
    return resolvePdfBranding(null, { enterpriseEligible: false });
  }
}
