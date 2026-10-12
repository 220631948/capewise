/**
 * ============================================================
 * FILE: src/services/branding/types.ts
 * PURPOSE:
 *   Domain models and schemas for Tenant White-Label Corporate Branding (PBI-017 / FEAT-COMM-003).
 * ============================================================
 */

export interface TenantBrandingConfig {
  tenantId: string;
  agencyName: string;
  primaryColorHex: string; // e.g. '#0284c7' or agency corporate hex
  secondaryColorHex?: string;
  logoUrl?: string;
  customDisclaimer?: string;
  contactEmail?: string;
  contactPhone?: string;
  websiteUrl?: string;
  updatedAt: string;
  updatedByUserId?: string;
}

export interface BrandingResolvedColors {
  r: number;
  g: number;
  b: number;
}
