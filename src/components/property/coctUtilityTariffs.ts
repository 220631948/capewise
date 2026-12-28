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

const PROVISIONAL_STATUS: Annexure6EntryStatus = ANNEXURE6_FIXED_UTILITIES_VERIFIED
  ? 'VERIFIED'
  : 'PORTAL_PROVISIONAL_REQUIRES_PDF';

const PENDING_ENTRY: Annexure6ChargeEntry = {
  exVat: null,
  inclVat: null,
  status: 'PENDING_ANNEXURE6_PDF_VERIFICATION',
};

export const COCT_ANNEXURE6_2026_27_METER_CHARGES: {
  readonly fiscalYear: '2026/2027';
  readonly verifiedByPrimaryPdf: boolean;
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
  verifiedByPrimaryPdf: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  water: {
    domestic: {
      15: { exVat: 90.13, inclVat: 103.65, status: PROVISIONAL_STATUS },
      20: { exVat: 90.13, inclVat: 103.65, status: PROVISIONAL_STATUS },
      25: { exVat: 251.09, inclVat: 288.75, status: PROVISIONAL_STATUS },
      32: { exVat: 251.09, inclVat: 288.75, status: PROVISIONAL_STATUS },
      40: { exVat: 643.82, inclVat: 740.39, status: PROVISIONAL_STATUS },
      50: { exVat: 1005.96, inclVat: 1156.85, status: PROVISIONAL_STATUS },
      80: PENDING_ENTRY,
      100: PENDING_ENTRY,
      150: PENDING_ENTRY,
    },
    nonDomestic: {
      15: { exVat: 160.93, inclVat: 185.07, status: PROVISIONAL_STATUS },
      20: { exVat: 286.45, inclVat: 329.42, status: PROVISIONAL_STATUS },
      25: { exVat: 447.37, inclVat: 514.48, status: PROVISIONAL_STATUS },
      32: PENDING_ENTRY,
      40: PENDING_ENTRY,
      50: PENDING_ENTRY,
      80: PENDING_ENTRY,
      100: PENDING_ENTRY,
      150: PENDING_ENTRY,
    },
  },
  sanitation: {
    domestic: {
      15: { exVat: 49.27, inclVat: 56.66, status: PROVISIONAL_STATUS },
      20: { exVat: 49.27, inclVat: 56.66, status: PROVISIONAL_STATUS },
      25: { exVat: 137.25, inclVat: 157.84, status: PROVISIONAL_STATUS },
      32: PENDING_ENTRY,
      40: { exVat: 351.91, inclVat: 404.70, status: PROVISIONAL_STATUS },
      50: PENDING_ENTRY,
      80: PENDING_ENTRY,
      100: PENDING_ENTRY,
      150: PENDING_ENTRY,
    },
    nonDomestic: {
      15: { exVat: 115.67, inclVat: 133.03, status: PROVISIONAL_STATUS },
      20: { exVat: 205.90, inclVat: 236.79, status: PROVISIONAL_STATUS },
      25: PENDING_ENTRY,
      32: PENDING_ENTRY,
      40: PENDING_ENTRY,
      50: PENDING_ENTRY,
      80: PENDING_ENTRY,
      100: PENDING_ENTRY,
      150: PENDING_ENTRY,
    },
  },
  refuse: {
    domestic240L: { exVat: 185.22, inclVat: 213.00, status: PROVISIONAL_STATUS },
    nonDomestic: PENDING_ENTRY,
  },
};

// CoCT FY2024/2025 utility tariff constants (effective 1 July 2024 - 30 June 2025).
// Source: City of Cape Town Approved Budget & Tariff Book (FY 2024/2025).
export const COCT_TARIFF_CONFIG = {
  fiscalYear: '2024/2025',
  effectiveFrom: '2024-07-01',
  effectiveTo: '2025-06-30',
  source: 'City of Cape Town Approved Budget & Tariff Book (FY 2024/2025)',
  water: {
    step1LimitKl: 6, // Step 1 (0 - 6 kl)
    step1RateZarPerKl: 23.36,
    step2LimitKl: 10.5, // Step 2 (6 - 10.5 kl)
    step2RateZarPerKl: 32.41,
    step3LimitKl: 35, // Step 3 (10.5 - 35 kl)
    step3RateZarPerKl: 46.12,
  },
  sanitation: {
    volumetricPercentage: 0.7, // 70% of water consumption billed as sanitation
    step1RateZarPerKl: 19.85,
    step2RateZarPerKl: 28.94,
  },
  refuse: {
    standardBin240LZarMonthly: 174.9, // Standard 240L wheelie bin monthly service
  },
  electricity: {
    domesticStep1LimitKwh: 600,
    domesticStep1RateZarPerKwh: 3.12,
    domesticStep2RateZarPerKwh: 3.98,
  },
} as const;

export type UtilityTariffStalenessSeverity = 'FRESH' | 'STALE_SOON' | 'STALE_EXPIRED';

export interface UtilityTariffStalenessStatus {
  scheduleName: string;
  fiscalYear: string;
  effectiveFrom: string;
  effectiveTo: string;
  source: string;
  severity: UtilityTariffStalenessSeverity;
  isExpired: boolean;
  daysUntilExpiry: number | null;
  checkedAt: string;
  message: string;
}

export interface UtilityTariffGuardOptions {
  /** Reference timestamp for expiry evaluation. Defaults to Date.now(). */
  asOfDate?: string | Date | number;
  /**
   * Explicit opt-in to replay expired historical tariffs.
   * Reserved strictly for unit tests and historical audit workflows; never live user defaults.
   */
  allowHistoricalReplay?: boolean;
  /** Look-ahead warning window in days (default: 30). */
  soonDays?: number;
}

export interface ActiveCoctUtilityTariffResult {
  blocked: boolean;
  config: typeof COCT_TARIFF_CONFIG | null;
  staleness: UtilityTariffStalenessStatus;
}

const UTILITY_MS_PER_DAY = 24 * 60 * 60 * 1000;
const UTILITY_STALE_SOON_DAYS_DEFAULT = 30;

function resolveUtilityAsOfMs(asOfDate?: string | Date | number): number {
  if (asOfDate === undefined) {
    return Date.now();
  }
  const ms =
    typeof asOfDate === 'number'
      ? asOfDate
      : asOfDate instanceof Date
        ? asOfDate.getTime()
        : new Date(asOfDate).getTime();
  if (!Number.isFinite(ms)) {
    throw new RangeError(`Invalid utility tariff asOfDate: ${String(asOfDate)}`);
  }
  return ms;
}

/**
 * Checks whether COCT_TARIFF_CONFIG (FY2024/2025, effectiveTo: 2025-06-30) is
 * expired or nearing expiry as of the reference date.
 */
export function checkCoctUtilityTariffStaleness(
  options?: Pick<UtilityTariffGuardOptions, 'asOfDate' | 'soonDays'>
): UtilityTariffStalenessStatus {
  const nowMs = resolveUtilityAsOfMs(options?.asOfDate);
  const soonDays = options?.soonDays ?? UTILITY_STALE_SOON_DAYS_DEFAULT;
  const effectiveToMs = new Date(COCT_TARIFF_CONFIG.effectiveTo).getTime();
  const checkedAt = new Date(nowMs).toISOString();
  const scheduleName = `City of Cape Town Utility Tariff Schedule (FY ${COCT_TARIFF_CONFIG.fiscalYear})`;

  let severity: UtilityTariffStalenessSeverity = 'FRESH';
  let daysUntilExpiry: number | null = null;

  if (Number.isNaN(effectiveToMs)) {
    severity = 'STALE_EXPIRED';
  } else {
    const rawDays = (effectiveToMs - nowMs) / UTILITY_MS_PER_DAY;
    daysUntilExpiry = Number.isFinite(rawDays) ? Math.ceil(rawDays) : null;
    if (nowMs > effectiveToMs) {
      severity = 'STALE_EXPIRED';
    } else if (daysUntilExpiry !== null && daysUntilExpiry <= soonDays && daysUntilExpiry >= 0) {
      severity = 'STALE_SOON';
    }
  }

  const isExpired = severity === 'STALE_EXPIRED';
  const message = isExpired
    ? `${scheduleName} expired on ${COCT_TARIFF_CONFIG.effectiveTo}. Numeric utility estimates are paused pending FY2026/27 NERSA and City of Cape Town verification.`
    : severity === 'STALE_SOON'
      ? `${scheduleName} expires on ${COCT_TARIFF_CONFIG.effectiveTo} (in ${daysUntilExpiry} days).`
      : `${scheduleName} is current through ${COCT_TARIFF_CONFIG.effectiveTo}.`;

  return {
    scheduleName,
    fiscalYear: COCT_TARIFF_CONFIG.fiscalYear,
    effectiveFrom: COCT_TARIFF_CONFIG.effectiveFrom,
    effectiveTo: COCT_TARIFF_CONFIG.effectiveTo,
    source: COCT_TARIFF_CONFIG.source,
    severity,
    isExpired,
    daysUntilExpiry,
    checkedAt,
    message,
  };
}

/**
 * Fail-closed accessor for COCT_TARIFF_CONFIG. Returns blocked: true and config: null
 * when COCT_TARIFF_CONFIG is past effectiveTo (2025-06-30), unless allowHistoricalReplay
 * is explicitly enabled for tests or historical audit workflows.
 */
export function getActiveCoctUtilityTariffConfig(
  options?: UtilityTariffGuardOptions
): ActiveCoctUtilityTariffResult {
  const staleness = checkCoctUtilityTariffStaleness({
    asOfDate: options?.asOfDate,
    soonDays: options?.soonDays,
  });

  if (staleness.isExpired && !options?.allowHistoricalReplay) {
    return {
      blocked: true,
      config: null,
      staleness,
    };
  }

  return {
    blocked: false,
    config: COCT_TARIFF_CONFIG,
    staleness,
  };
}
