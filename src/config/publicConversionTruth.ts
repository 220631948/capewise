/**
 * ============================================================
 * FILE: src/config/publicConversionTruth.ts
 * PURPOSE:
 *   Single compile-time source of truth for public checkout availability
 *   and active City of Cape Town municipal tax-year metadata, shared across
 *   Vite client builds, Node.js server/test runtimes, and CI drift checks.
 *
 * RESPONSIBILITIES:
 *   - Export ONLINE_CHECKOUT_LIVE and PUBLIC_CHECKOUT_MODE so PricingSection,
 *     SupportPage, and PilotInterestPage never contradict each other on
 *     whether PayFast online checkout is live or pilot-request only
 *   - Export ACTIVE_MUNICIPAL_TARIFF metadata aligned with
 *     COCT_POST_SAPOA_2026_27_FACTORS in src/services/municipalRatesService.ts
 *
 * ARCHITECTURE ROLE:
 *   Pure configuration module modeled on src/config/complianceFlags.ts.
 *   Consumed by public conversion pages, landing components, valuation
 *   appeal views, and scripts/qa/verify-public-conversion-truth.mjs.
 *
 * KEY ELEMENTS:
 *   - CheckoutMode
 *   - ONLINE_CHECKOUT_LIVE, PUBLIC_CHECKOUT_MODE
 *   - ACTIVE_MUNICIPAL_TARIFF
 *
 * DEPENDENCIES: none (pure TypeScript constants; zero import.meta.*, DOM, or Turf APIs)
 * ============================================================
 */

export type CheckoutMode = 'pilot_request' | 'live_checkout';

/**
 * Compile-time switch controlling whether self-serve PayFast checkout is live
 * on public conversion pages. Keep `false` until a live PayFast merchant
 * account is configured and end-to-end verified.
 */
export const ONLINE_CHECKOUT_LIVE = false as const;

export const PUBLIC_CHECKOUT_MODE: CheckoutMode = ONLINE_CHECKOUT_LIVE
  ? 'live_checkout'
  : 'pilot_request';

/**
 * Active City of Cape Town municipal property rates schedule metadata.
 * Numeric factors must stay synchronized with COCT_POST_SAPOA_2026_27_FACTORS
 * in src/services/municipalRatesService.ts (enforced by qa:conversion-truth).
 */
export const ACTIVE_MUNICIPAL_TARIFF = {
  taxYearId: '2026_27_POST_SAPOA',
  fiscalYearLabel: 'FY2026/27',
  shortYearLabel: '2026/27',
  scheduleName: 'FY2026/27 post-SAPOA uniform rating factors',
  effectiveWindow: '1 July 2026 to 30 June 2027',
  residentialRateFactor: 0.00701,
  commercialRateFactor: 0.01691,
  residentialExemptionZar: 620_000,
  residentialExemptionFormatted: 'R 620,000',
  residentialExemptionCapZar: 8_000_000,
  advisoryDisclaimer:
    'Advisory estimate under City of Cape Town FY2026/27 post-SAPOA uniform rating factors — confirm current statutory figures with the City of Cape Town.',
} as const;
