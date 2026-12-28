/**
 * ============================================================
 * FILE: src/services/branding/enterpriseEligibility.ts
 * PURPOSE:
 *   Server-side helpers to determine whether a tenant is eligible for
 *   Enterprise white-label branding removal and to resolve authoritative
 *   server-side PDF branding from TenantBrandingStore.
 *
 * RESPONSIBILITIES:
 *   - Check /subscriptions/{tenantId} and /tenants/{tenantId} for Enterprise tier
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
 *   - 2026-12-26: Created for unified Enterprise branding enforcement.
 * ============================================================
 */

import { TenantBrandingStore } from './TenantBrandingStore.js';
import { isManagedBrandingLogoPath, resolvePdfBranding } from './pdfBrandingAdapter.js';
import type { ResolvedPdfBranding } from './types.js';
import type { BrandingLogoBlobStore } from './brandingLogoStore.js';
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
    if (
      subscription &&
      subscription.planId === 'enterprise' &&
      subscription.status === 'active'
    ) {
      return true;
    }
  } catch {
    // Fall through to tenant document check if subscriptions collection is unavailable in a stub.
  }

  try {
    const tenantSnap = await db.collection('tenants').doc(tenantId).get();
    if (tenantSnap?.exists) {
      const data = tenantSnap.data?.() as Record<string, unknown> | undefined;
      if (data?.tier === 'enterprise') {
        return true;
      }
    }
  } catch {
    return false;
  }

  return false;
}

export interface ResolveServerTenantBrandingOptions {
  logoStore?: BrandingLogoBlobStore | null;
}

export async function resolveServerTenantBranding(
  db: any,
  tenantId?: string | null,
  options?: ResolveServerTenantBrandingOptions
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

    const config = brandingResult.config;
    let logoPngBytes: Uint8Array | null = null;
    const managedAssetPath = isManagedBrandingLogoPath(config.logoAssetPath)
      ? config.logoAssetPath.trim()
      : isManagedBrandingLogoPath(config.logoUrl)
        ? config.logoUrl.trim()
        : null;

    if (config.whiteLabeling === true && managedAssetPath && options?.logoStore) {
      try {
        logoPngBytes = await options.logoStore.downloadLogo(managedAssetPath, tenantId);
      } catch {
        logoPngBytes = null;
      }
    }

    return resolvePdfBranding(
      {
        ...config,
        ...(logoPngBytes ? { logoPngBytes } : {}),
      },
      { enterpriseEligible }
    );
  } catch {
    return resolvePdfBranding(null, { enterpriseEligible: false });
  }
}
