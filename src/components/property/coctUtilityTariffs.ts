/**
 * ============================================================
 * FILE: src/components/property/coctUtilityTariffs.ts
 * PURPOSE:
 *   Dated City of Cape Town municipal utility tariff constants for
 *   water, sanitation, refuse and electricity, effective
 *   2024-07-01 to 2025-06-30. Extracted from TariffEstimator.tsx so
 *   the tariff vintage is explicit and refreshable in one place.
 *
 * RESPONSIBILITIES:
 *   - Hold water, sanitation, refuse and electricity tariff constants
 *   - Carry the fiscal year, effective dates and published source label
 *   - Serve as the single dated source consumed by TariffEstimator
 *
 * ARCHITECTURE ROLE:
 *   Data-only module under src/components/property/. Statutory property
 *   rates are deliberately absent: those come from the canonical
 *   SpatialComputationService.coctFY2025() bands (AGENTS.md §5), never here.
 *
 * KEY ELEMENTS:
 *   - COCT_TARIFF_CONFIG: dated tariff configuration object (FY2024/2025)
 *   - COCT_ANNEXURE6_2026_27_METER_CHARGES: complete meter-size matrix (15..150mm)
 *
 * DEPENDENCIES:
 *   - ../../config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *
 * DATA FLOW:
 *   Input:  none (compile-time constants)
 *   Output: COCT_TARIFF_CONFIG consumed by TariffEstimator;
 *           COCT_ANNEXURE6_2026_27_METER_CHARGES consumed by computeCoctRates()
 *
 * CHANGE NOTES:
 *   - Values in COCT_TARIFF_CONFIG are the FY2024/2025 tariff book figures;
 *     they remain intact for TariffEstimator.tsx.
 *   - 2026-11-11: Added FY2026/27 CoCT Annexure 6 meter-size fixed charge table
 *     covering all 9 standard meter diameters (15..150mm) and refuse bins.
 *     Portal figures remain marked PORTAL_PROVISIONAL_REQUIRES_PDF while
 *     ANNEXURE6_FIXED_UTILITIES_VERIFIED === false.
 *
 * AI AGENT NOTES:
 *   - Never add property-rate factors here; delegate to coctFY2025() or computeCoctRates().
 *   - When refreshing a fiscal year, update fiscalYear and effectiveTo together.
 *   - These figures are ESTIMATES for product display, not a billing authority.
 * ============================================================
 */

import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '../../config/complianceFlags';

export type CoctWaterMeterSizeMm = 15 | 20 | 25 | 32 | 40 | 50 | 80 | 100 | 150;

export type Annexure6EntryStatus =
  | 'VERIFIED'
  | 'PORTAL_PROVISIONAL_REQUIRES_PDF'
  | 'PENDING_ANNEXURE6_PDF_VERIFICATION';

export interface Annexure6ChargeEntry {
  readonly exVat: number | null;
  readonly inclVat: number | null;
  readonly status: Annexure6EntryStatus;
}

const VERIFIED_STATUS: Annexure6EntryStatus = ANNEXURE6_FIXED_UTILITIES_VERIFIED
  ? 'VERIFIED'
  : 'PORTAL_PROVISIONAL_REQUIRES_PDF';

export const COCT_ANNEXURE6_2026_27_SOURCE_URLS = {
  budgetPortal:
    'https://www.capetown.gov.za/family-and-home/meet-the-city/the-city-budget/the-citys-budget-2026-2027',
  water:
    'https://www.capetown.gov.za/_documents/resource.capetown.gov.za/documentcentre/Documents/Financial%20documents/Budget-2026-27_Ann06-55-WSS-WaterLevelWaterWise-NoRestriction.pdf',
  sanitation:
    'https://www.capetown.gov.za/_documents/resource.capetown.gov.za/documentcentre/Documents/Financial%20documents/Budget-2026-27_Ann06-60-WSS-SanitationLevelWaterWise-NoRestriction.pdf',
  refuse:
    'https://www.capetown.gov.za/_documents/resource.capetown.gov.za/documentcentre/Documents/Financial%20documents/Budget-2026-27_Ann06-53-UrbanWastemanagement-Consumptive.pdf',
  electricity:
    'https://www.capetown.gov.za/media/jm1duvwu/budget-2026-27_ann06-25-electricitygenerationanddistribution-consumptionandgeneration.pdf',
} as const;

export const COCT_ANNEXURE6_2026_27_METER_CHARGES: {
  readonly fiscalYear: '2026/2027';
  readonly effectiveFrom: '2026-07-01';
  readonly effectiveTo: '2027-06-30';
  readonly verifiedByPrimaryPdf: boolean;
  readonly sourceUrls: typeof COCT_ANNEXURE6_2026_27_SOURCE_URLS;
  readonly water: {
    readonly domestic: Record<CoctWaterMeterSizeMm, Annexure6ChargeEntry>;
    readonly nonDomestic: Record<CoctWaterMeterSizeMm, Annexure6ChargeEntry>;
  };
  readonly sanitation: {
    readonly domestic: Record<CoctWaterMeterSizeMm, Annexure6ChargeEntry>;
    readonly nonDomestic: Record<CoctWaterMeterSizeMm, Annexure6ChargeEntry>;
  };
  readonly refuse: {
    readonly domestic240L: Annexure6ChargeEntry;
    readonly nonDomestic: Annexure6ChargeEntry;
  };
} = {
  fiscalYear: '2026/2027',
  effectiveFrom: '2026-07-01',
  effectiveTo: '2027-06-30',
  verifiedByPrimaryPdf: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  sourceUrls: COCT_ANNEXURE6_2026_27_SOURCE_URLS,
  water: {
    // Source: CoCT 2026/27 Budget Annexure 6 Doc 55 (Water Level Water Wise) Section 11.2
    domestic: {
      15: { exVat: 90.13, inclVat: 103.65, status: VERIFIED_STATUS },
      20: { exVat: 90.13, inclVat: 103.65, status: VERIFIED_STATUS },
      25: { exVat: 251.09, inclVat: 288.75, status: VERIFIED_STATUS },
      32: { exVat: 251.09, inclVat: 288.75, status: VERIFIED_STATUS },
      40: { exVat: 643.82, inclVat: 740.39, status: VERIFIED_STATUS },
      50: { exVat: 1005.96, inclVat: 1156.85, status: VERIFIED_STATUS },
      80: { exVat: 2575.27, inclVat: 2961.56, status: VERIFIED_STATUS },
      100: { exVat: 4023.87, inclVat: 4627.45, status: VERIFIED_STATUS },
      150: { exVat: 9053.71, inclVat: 10411.77, status: VERIFIED_STATUS },
    },
    // Source: CoCT 2026/27 Budget Annexure 6 Doc 55 (Water Level Water Wise) Section 11.1
    nonDomestic: {
      15: { exVat: 160.93, inclVat: 185.07, status: VERIFIED_STATUS },
      20: { exVat: 286.45, inclVat: 329.42, status: VERIFIED_STATUS },
      25: { exVat: 447.37, inclVat: 514.48, status: VERIFIED_STATUS },
      32: { exVat: 447.37, inclVat: 514.48, status: VERIFIED_STATUS },
      40: { exVat: 1142.58, inclVat: 1313.96, status: VERIFIED_STATUS },
      50: { exVat: 1786.28, inclVat: 2054.22, status: VERIFIED_STATUS },
      80: { exVat: 4586.40, inclVat: 5274.36, status: VERIFIED_STATUS },
      100: { exVat: 7145.12, inclVat: 8216.89, status: VERIFIED_STATUS },
      150: { exVat: 16092.62, inclVat: 18506.52, status: VERIFIED_STATUS },
    },
  },
  sanitation: {
    // Source: CoCT 2026/27 Budget Annexure 6 Doc 60 (Sanitation Level Water Wise) Section 6.3
    domestic: {
      15: { exVat: 49.27, inclVat: 56.66, status: VERIFIED_STATUS },
      20: { exVat: 49.27, inclVat: 56.66, status: VERIFIED_STATUS },
      25: { exVat: 137.25, inclVat: 157.84, status: VERIFIED_STATUS },
      32: { exVat: 137.25, inclVat: 157.84, status: VERIFIED_STATUS },
      40: { exVat: 351.91, inclVat: 404.70, status: VERIFIED_STATUS },
      50: { exVat: 549.86, inclVat: 632.34, status: VERIFIED_STATUS },
      80: { exVat: 1407.64, inclVat: 1618.79, status: VERIFIED_STATUS },
      100: { exVat: 2199.44, inclVat: 2529.36, status: VERIFIED_STATUS },
      150: { exVat: 4948.76, inclVat: 5691.07, status: VERIFIED_STATUS },
    },
    // Source: CoCT 2026/27 Budget Annexure 6 Doc 60 (Sanitation Level Water Wise) Section 6.2
    nonDomestic: {
      15: { exVat: 115.67, inclVat: 133.03, status: VERIFIED_STATUS },
      20: { exVat: 205.90, inclVat: 236.79, status: VERIFIED_STATUS },
      25: { exVat: 321.57, inclVat: 369.81, status: VERIFIED_STATUS },
      32: { exVat: 321.57, inclVat: 369.81, status: VERIFIED_STATUS },
      40: { exVat: 821.29, inclVat: 944.48, status: VERIFIED_STATUS },
      50: { exVat: 1283.98, inclVat: 1476.58, status: VERIFIED_STATUS },
      80: { exVat: 3296.71, inclVat: 3791.22, status: VERIFIED_STATUS },
      100: { exVat: 5135.93, inclVat: 5906.32, status: VERIFIED_STATUS },
      150: { exVat: 11567.42, inclVat: 13302.53, status: VERIFIED_STATUS },
    },
  },
  refuse: {
    // Source: CoCT 2026/27 Budget Annexure 6 Doc 53 (Urban Waste Management) Sections 1.1.1.1 & 1.1.5.2.1
    domestic240L: { exVat: 185.22, inclVat: 213.00, status: VERIFIED_STATUS },
    nonDomestic: { exVat: 221.30, inclVat: 254.50, status: VERIFIED_STATUS },
  },
};

// CoCT FY2026/2027 utility tariff constants (effective 1 July 2026 - 30 June 2027, incl. 15% VAT).
// Source: City of Cape Town 2026/27 Budget (June 2026) Annexure 6 (Docs 25, 53, 55, 60).
export const COCT_TARIFF_CONFIG = {
  fiscalYear: '2026/2027',
  effectiveFrom: '2026-07-01',
  effectiveTo: '2027-06-30',
  source: 'City of Cape Town Approved Budget & Tariff Book (FY 2026/2027, Annexure 6)',
  sourceUrl: COCT_ANNEXURE6_2026_27_SOURCE_URLS.budgetPortal,
  water: {
    // Domestic Full - Non Indigent, Level Water Wise (No Restriction), incl. 15% VAT (Ann06-55 p. 1)
    step1LimitKl: 6, // Step 1 (0 - 6 kl)
    step1RateZarPerKl: 25.05, // R21.78 ex VAT
    step2LimitKl: 10.5, // Step 2 (6 - 10.5 kl)
    step2RateZarPerKl: 34.42, // R29.93 ex VAT
    step3LimitKl: 35, // Step 3 (10.5 - 35 kl)
    step3RateZarPerKl: 54.60, // R47.48 ex VAT
  },
  sanitation: {
    // Domestic Full - Non Indigent, Level Water Wise (No Restriction), incl. 15% VAT (Ann06-60 p. 1)
    volumetricPercentage: 0.7, // 70% of water consumption billed as sanitation (up to 35 kl max)
    step1RateZarPerKl: 18.28, // R15.90 ex VAT (0 - 4.2 kl)
    step2RateZarPerKl: 25.11, // R21.84 ex VAT (>4.2 - 7.35 kl)
  },
  refuse: {
    // Basic 240L once-per-week residential wheelie bin, incl. 15% VAT (Ann06-53 Section 1.1.1.1)
    standardBin240LZarMonthly: 213.0, // R185.22 ex VAT
  },
  electricity: {
    // Home User Block 1 & Block 2, incl. 15% VAT (Ann06-25 p. 1)
    domesticStep1LimitKwh: 600,
    domesticStep1RateZarPerKwh: 3.5595, // 309.52 c/kWh ex VAT; 355.95 c/kWh incl. 15% VAT
    domesticStep2RateZarPerKwh: 4.6906, // 407.88 c/kWh ex VAT; 469.06 c/kWh incl. 15% VAT
  },
} as const;

export class UtilityTariffExpiredError extends Error {
  public readonly code = 'UTILITY_TARIFF_EXPIRED' as const;
  public readonly fiscalYear: string;
  public readonly effectiveTo: string;
  public readonly referenceDate: string;

  constructor(fiscalYear: string, effectiveTo: string, nowMs: number) {
    const referenceDate = new Date(nowMs).toISOString();
    super(
      `City of Cape Town utility tariff schedule (${fiscalYear}) expired on ${effectiveTo} (reference date: ${referenceDate}).`
    );
    this.name = 'UtilityTariffExpiredError';
    this.fiscalYear = fiscalYear;
    this.effectiveTo = effectiveTo;
    this.referenceDate = referenceDate;
  }
}

export function isCoctTariffConfigExpired(nowMs: number = Date.now()): boolean {
  const effectiveToMs = new Date(COCT_TARIFF_CONFIG.effectiveTo).getTime();
  if (Number.isNaN(effectiveToMs)) return true;
  return nowMs > effectiveToMs;
}

/**
 * Resolves the active City of Cape Town utility tariff configuration and fails
 * closed with a structured UtilityTariffExpiredError if nowMs exceeds effectiveTo.
 */
export function getActiveCoctTariffConfig(
  nowMs: number = Date.now()
): typeof COCT_TARIFF_CONFIG {
  if (isCoctTariffConfigExpired(nowMs)) {
    throw new UtilityTariffExpiredError(
      COCT_TARIFF_CONFIG.fiscalYear,
      COCT_TARIFF_CONFIG.effectiveTo,
      nowMs
    );
  }
  return COCT_TARIFF_CONFIG;
}
