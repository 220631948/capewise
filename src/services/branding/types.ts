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
  themeAccent?: string;
  logoUrl?: string;
  whiteLabeling?: boolean;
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

export interface BrandingResolutionInput {
  agencyName?: string | null;
  primaryColorHex?: string | null;
  secondaryColorHex?: string | null;
  themeAccent?: string | null;
  logoUrl?: string | null;
  whiteLabeling?: boolean | null;
  customDisclaimer?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  websiteUrl?: string | null;
  /** Optional pre-fetched PNG bytes for deterministic PDF embedding. */
  logoPngBytes?: Uint8Array | null;
}

export interface ResolvedPdfBranding {
  isWhiteLabeled: boolean;
  displayName: string;
  displayNameUpper: string;
  badgeText: string;
  primaryColorHex: string;
  primaryRgb: BrandingResolvedColors;
  primaryDarkRgb: BrandingResolvedColors;
  /** WCAG 2.1 AA (>= 4.5:1) foreground ink resolved for surfaces painted with primaryRgb. */
  primaryOnColorRgb: BrandingResolvedColors;
  /** WCAG 2.1 AA (>= 4.5:1) secondary/subtitle ink resolved for surfaces painted with primaryRgb. */
  primaryOnColorMutedRgb: BrandingResolvedColors;
  /** WCAG 2.1 AA (>= 4.5:1) foreground ink resolved for surfaces painted with primaryDarkRgb. */
  primaryDarkOnColorRgb: BrandingResolvedColors;
  /** WCAG 2.1 AA (>= 4.5:1) secondary/subtitle ink resolved for surfaces painted with primaryDarkRgb. */
  primaryDarkOnColorMutedRgb: BrandingResolvedColors;
  secondaryColorHex: string;
  logoUrl?: string;
  logoPngBytes?: Uint8Array | null;
  customDisclaimer?: string;
  filenamePrefix: string;
}
