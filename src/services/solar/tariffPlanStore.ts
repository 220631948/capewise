/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/services/solar/tariffPlanStore.ts
 * PURPOSE:
 *   Dated tariff schedules, TOU period resolvers, and VAT reconciliation
 *   for City of Cape Town and Eskom Direct electricity distribution branches (PBI-048).
 *
 * RESPONSIBILITIES:
 *   - Store dated tariff plans for CoCT and Eskom across residential and commercial classes
 *   - Resolve high/low season and peak/standard/off-peak TOU intervals
 *   - Resolve active energy import and export rates for any timestamp
 *   - Enforce D-25 VAT reconciliation: flag discrepancies without silently altering published figures
 *   - Provide deterministic lookup helpers for two-branch comparison
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by SolarDispatchEngine and TwoBranchComparisonService.
 *
 * KEY ELEMENTS:
 *   - TARIFF_PLANS_REGISTRY: Record of canonical dated tariff plans
 *   - resolveElectricitySeason, resolveTouPeriod, resolveActiveEnergyRate
 *   - reconcileTariffVat, getTariffPlanById, getPlansByDistributor, getDefaultPlanForBranch
 *
 * DEPENDENCIES:
 *   - src/types/solarDispatch.ts (TariffPlan, TouPeriod, ElectricitySeason, DistributorBranch)
 *
 * DATA FLOW:
 *   Input:  Distributor branch, timestamp, and optional tariff class
 *   Output: TariffPlan with active rate resolution and TOU tagging
 *
 * CHANGE NOTES:
 *   - Authored for FEAT-SOL-001 (PBI-048).
 *   - CoCT rates aligned with FY2024/2025 published tariff schedules.
 *   - Eskom Direct rates aligned with Schedule of Standard Energy Tariffs.
 *
 * AI AGENT NOTES:
 *   - Never silently alter published figures; flag discrepancies when published != ex-VAT * 1.15.
 * ============================================================
 */

import {
  TariffPlan,
  DistributorBranch,
  CustomerTariffClass,
  TouPeriod,
  ElectricitySeason,
} from '../../types/solarDispatch';

const COCT_ELECTRICITY_2026_27_SOURCE_URL =
  'https://www.capetown.gov.za/media/jm1duvwu/budget-2026-27_ann06-25-electricitygenerationanddistribution-consumptionandgeneration.pdf';

const ESKOM_2026_27_SOURCE_URL =
  'https://www.eskom.co.za/distribution/wp-content/uploads/2026/03/20260226-Schedule-of-standard-prices-for-01-April-2026-Public-1.pdf';

export const COCT_RESIDENTIAL_HOME_USER_2026_27: TariffPlan = {
  id: 'coct-residential-home-user-2026-2027',
  distributor: 'CITY_OF_CAPE_TOWN',
  tariffName: 'City of Cape Town Home User (SSEG Ready)',
  tariffClass: 'RESIDENTIAL',
  effectiveFiscalYear: '2026/2027',
  effectiveFrom: '2026-07-01',
  effectiveTo: '2027-06-30',
  fixedDailyChargeZar: 12.13, // R368.96/month Service & Wires charge excl. VAT / (365/12)
  isTimeOfUse: false,
  flatEnergyRateZarPerKwh: 3.0952, // Block 1 (0-600 kWh): 309.52 c/kWh excl. VAT
  exportTariffZarPerKwh: 1.3298, // Residential SSEG Feed-in 107.98 c/kWh + 25.00 c/kWh Council incentive excl. VAT
  exportApproved: true,
  publishedExVatZar: 3.0952,
  publishedInclVatZar: 3.5595, // 355.95 c/kWh incl. 15% VAT
  vatDiscrepancyFlagged: false,
  sourceCitation:
    'City of Cape Town 2026/27 Budget (June 2026) Annexure 6 — Section 25: Electricity Generation and Distribution',
  sourceUrl: COCT_ELECTRICITY_2026_27_SOURCE_URL,
};

export const COCT_COMMERCIAL_SMALL_TOU_2026_27: TariffPlan = {
  id: 'coct-commercial-small-tou-2026-2027',
  distributor: 'CITY_OF_CAPE_TOWN',
  tariffName: 'City of Cape Town Low Voltage TOU',
  tariffClass: 'COMMERCIAL_SMALL',
  effectiveFiscalYear: '2026/2027',
  effectiveFrom: '2026-07-01',
  effectiveTo: '2027-06-30',
  fixedDailyChargeZar: 82.85, // R2,519.88/month Service charge excl. VAT / (365/12)
  isTimeOfUse: true,
  highDemandTouRates: {
    peakRateZarPerKwh: 7.797, // 779.70 c/kWh excl. VAT (896.66 c/kWh incl. VAT)
    standardRateZarPerKwh: 2.4492, // 244.92 c/kWh excl. VAT (281.66 c/kWh incl. VAT)
    offPeakRateZarPerKwh: 1.8549, // 185.49 c/kWh excl. VAT (213.31 c/kWh incl. VAT)
  },
  lowDemandTouRates: {
    peakRateZarPerKwh: 3.6258, // 362.58 c/kWh excl. VAT (416.97 c/kWh incl. VAT)
    standardRateZarPerKwh: 2.3302, // 233.02 c/kWh excl. VAT (267.97 c/kWh incl. VAT)
    offPeakRateZarPerKwh: 1.8549, // 185.49 c/kWh excl. VAT (213.31 c/kWh incl. VAT)
  },
  exportTariffZarPerKwh: 1.2118, // Non-Residential SSEG Feed-in Tariff 1 (96.18 c/kWh + 25.00 c/kWh incentive excl. VAT)
  exportApproved: true,
  publishedExVatZar: 7.797,
  publishedInclVatZar: 8.9666,
  vatDiscrepancyFlagged: false,
  sourceCitation:
    'City of Cape Town 2026/27 Budget (June 2026) Annexure 6 — Section 25: Electricity Generation and Distribution',
  sourceUrl: COCT_ELECTRICITY_2026_27_SOURCE_URL,
};

export const ESKOM_DIRECT_HOMEPOWER_2026_27: TariffPlan = {
  id: 'eskom-direct-homepower-2026-2027',
  distributor: 'ESKOM_DIRECT',
  tariffName: 'Eskom Homepower Standard (Homepower 4)',
  tariffClass: 'RESIDENTIAL',
  effectiveFiscalYear: '2026/2027',
  effectiveFrom: '2026-04-01',
  effectiveTo: '2027-03-31',
  fixedDailyChargeZar: 15.53, // Homepower 4: R9.08 network capacity + R5.74 service & admin + R0.71 generation capacity (excl. VAT)
  isTimeOfUse: false,
  flatEnergyRateZarPerKwh: 3.0918, // 280.05 energy + 0.45 ancillary + 28.68 network demand = 309.18 c/kWh excl. VAT
  exportTariffZarPerKwh: 0.0, // Eskom residential feed-in is unapproved by default
  exportApproved: false,
  publishedExVatZar: 3.0918,
  publishedInclVatZar: 3.5556, // 322.06 + 0.52 + 32.98 = 355.56 c/kWh incl. 15% VAT
  vatDiscrepancyFlagged: false,
  sourceCitation: 'Eskom Schedule of Standard Prices 2026/2027 (Table 12: Homepower Non-Local Authority)',
  sourceUrl: ESKOM_2026_27_SOURCE_URL,
};

export const ESKOM_DIRECT_COMMERCIAL_MINIFLEX_2026_27: TariffPlan = {
  id: 'eskom-direct-miniflex-tou-2026-2027',
  distributor: 'ESKOM_DIRECT',
  tariffName: 'Eskom Miniflex Low Voltage TOU (>900km, <500V)',
  tariffClass: 'COMMERCIAL_SMALL',
  effectiveFiscalYear: '2026/2027',
  effectiveFrom: '2026-04-01',
  effectiveTo: '2027-03-31',
  fixedDailyChargeZar: 15.73, // <=100 kVA: R14.94 service + R0.79 admin per POD/day excl. VAT
  isTimeOfUse: true,
  highDemandTouRates: {
    peakRateZarPerKwh: 7.6146, // 761.46 c/kWh excl. VAT (875.68 c/kWh incl. VAT)
    standardRateZarPerKwh: 1.9036, // 190.36 c/kWh excl. VAT (218.91 c/kWh incl. VAT)
    offPeakRateZarPerKwh: 1.2691, // 126.91 c/kWh excl. VAT (145.95 c/kWh incl. VAT)
  },
  lowDemandTouRates: {
    peakRateZarPerKwh: 3.1602, // 316.02 c/kWh excl. VAT (363.42 c/kWh incl. VAT)
    standardRateZarPerKwh: 1.7767, // 177.67 c/kWh excl. VAT (204.32 c/kWh incl. VAT)
    offPeakRateZarPerKwh: 1.2691, // 126.91 c/kWh excl. VAT (145.95 c/kWh incl. VAT)
  },
  exportTariffZarPerKwh: 0.0,
  exportApproved: false,
  publishedExVatZar: 7.6146,
  publishedInclVatZar: 8.7568,
  vatDiscrepancyFlagged: false,
  sourceCitation: 'Eskom Schedule of Standard Prices 2026/2027 (Table 3: Miniflex Non-Local Authority)',
  sourceUrl: ESKOM_2026_27_SOURCE_URL,
};

// Historical FY2024/25 plans retained solely for explicit historical replay / audit callers.
export const COCT_RESIDENTIAL_HOME_USER_2024_25: TariffPlan = {
  id: 'coct-residential-home-user-2024-2025',
  distributor: 'CITY_OF_CAPE_TOWN',
  tariffName: 'City of Cape Town Home User (SSEG Ready)',
  tariffClass: 'RESIDENTIAL',
  effectiveFiscalYear: '2024/2025',
  effectiveFrom: '2024-07-01',
  effectiveTo: '2025-06-30',
  fixedDailyChargeZar: 11.12, // Daily service charge excl VAT
  isTimeOfUse: false,
  flatEnergyRateZarPerKwh: 3.42, // Average blended rate excl VAT
  exportTariffZarPerKwh: 1.25, // CoCT SSEG feed-in tariff credit (excl VAT)
  exportApproved: true,
  publishedExVatZar: 3.42,
  publishedInclVatZar: 3.933,
  vatDiscrepancyFlagged: false,
  sourceCitation: 'City of Cape Town Approved Budget & Tariff Book (FY 2024/2025)',
  sourceUrl: 'https://www.capetown.gov.za/family-and-home/meet-the-city/the-city-budget',
  isHistorical: true,
};

export const COCT_COMMERCIAL_SMALL_TOU_2024_25: TariffPlan = {
  id: 'coct-commercial-small-tou-2024-2025',
  distributor: 'CITY_OF_CAPE_TOWN',
  tariffName: 'City of Cape Town Small Power TOU',
  tariffClass: 'COMMERCIAL_SMALL',
  effectiveFiscalYear: '2024/2025',
  effectiveFrom: '2024-07-01',
  effectiveTo: '2025-06-30',
  fixedDailyChargeZar: 28.5,
  isTimeOfUse: true,
  highDemandTouRates: {
    peakRateZarPerKwh: 5.42,
    standardRateZarPerKwh: 3.25,
    offPeakRateZarPerKwh: 1.95,
  },
  lowDemandTouRates: {
    peakRateZarPerKwh: 3.88,
    standardRateZarPerKwh: 2.72,
    offPeakRateZarPerKwh: 1.78,
  },
  exportTariffZarPerKwh: 1.25,
  exportApproved: true,
  sourceCitation: 'City of Cape Town Approved Budget & Tariff Book (FY 2024/2025)',
  sourceUrl: 'https://www.capetown.gov.za/family-and-home/meet-the-city/the-city-budget',
  isHistorical: true,
};

export const ESKOM_DIRECT_HOMEPOWER_2024_25: TariffPlan = {
  id: 'eskom-direct-homepower-2024-2025',
  distributor: 'ESKOM_DIRECT',
  tariffName: 'Eskom Homepower Standard',
  tariffClass: 'RESIDENTIAL',
  effectiveFiscalYear: '2024/2025',
  effectiveFrom: '2024-04-01',
  effectiveTo: '2025-03-31',
  fixedDailyChargeZar: 8.75, // Network and service charge
  isTimeOfUse: false,
  flatEnergyRateZarPerKwh: 3.18,
  exportTariffZarPerKwh: 0.0, // Eskom residential feed-in is unapproved by default
  exportApproved: false,
  publishedExVatZar: 3.18,
  publishedInclVatZar: 3.657,
  vatDiscrepancyFlagged: false,
  sourceCitation: 'Eskom Schedule of Standard Prices 2024/2025',
  sourceUrl: 'https://www.eskom.co.za/distribution/wp-content/uploads/2024/02/Schedule-of-standard-prices-2024_25-V1.pdf',
  isHistorical: true,
};

export const ESKOM_DIRECT_COMMERCIAL_MINIFLEX_2024_25: TariffPlan = {
  id: 'eskom-direct-miniflex-tou-2024-2025',
  distributor: 'ESKOM_DIRECT',
  tariffName: 'Eskom Miniflex Low Voltage TOU',
  tariffClass: 'COMMERCIAL_SMALL',
  effectiveFiscalYear: '2024/2025',
  effectiveFrom: '2024-04-01',
  effectiveTo: '2025-03-31',
  fixedDailyChargeZar: 34.2,
  isTimeOfUse: true,
  highDemandTouRates: {
    peakRateZarPerKwh: 5.85,
    standardRateZarPerKwh: 3.42,
    offPeakRateZarPerKwh: 1.82,
  },
  lowDemandTouRates: {
    peakRateZarPerKwh: 4.12,
    standardRateZarPerKwh: 2.85,
    offPeakRateZarPerKwh: 1.68,
  },
  exportTariffZarPerKwh: 0.0,
  exportApproved: false,
  sourceCitation: 'Eskom Schedule of Standard Prices 2024/2025',
  sourceUrl: 'https://www.eskom.co.za/distribution/wp-content/uploads/2024/02/Schedule-of-standard-prices-2024_25-V1.pdf',
  isHistorical: true,
};

// Canonical active default aliases point to verified FY2026/27 schedules.
export const COCT_RESIDENTIAL_HOME_USER: TariffPlan = COCT_RESIDENTIAL_HOME_USER_2026_27;
export const COCT_COMMERCIAL_SMALL_TOU: TariffPlan = COCT_COMMERCIAL_SMALL_TOU_2026_27;
export const ESKOM_DIRECT_HOMEPOWER: TariffPlan = ESKOM_DIRECT_HOMEPOWER_2026_27;
export const ESKOM_DIRECT_COMMERCIAL_MINIFLEX: TariffPlan = ESKOM_DIRECT_COMMERCIAL_MINIFLEX_2026_27;

export const TARIFF_PLANS_REGISTRY: Record<string, TariffPlan> = {
  [COCT_RESIDENTIAL_HOME_USER_2026_27.id]: COCT_RESIDENTIAL_HOME_USER_2026_27,
  [COCT_COMMERCIAL_SMALL_TOU_2026_27.id]: COCT_COMMERCIAL_SMALL_TOU_2026_27,
  [ESKOM_DIRECT_HOMEPOWER_2026_27.id]: ESKOM_DIRECT_HOMEPOWER_2026_27,
  [ESKOM_DIRECT_COMMERCIAL_MINIFLEX_2026_27.id]: ESKOM_DIRECT_COMMERCIAL_MINIFLEX_2026_27,
  [COCT_RESIDENTIAL_HOME_USER_2024_25.id]: COCT_RESIDENTIAL_HOME_USER_2024_25,
  [COCT_COMMERCIAL_SMALL_TOU_2024_25.id]: COCT_COMMERCIAL_SMALL_TOU_2024_25,
  [ESKOM_DIRECT_HOMEPOWER_2024_25.id]: ESKOM_DIRECT_HOMEPOWER_2024_25,
  [ESKOM_DIRECT_COMMERCIAL_MINIFLEX_2024_25.id]: ESKOM_DIRECT_COMMERCIAL_MINIFLEX_2024_25,
};

/**
 * Resolves season for South African electricity tariffs.
 * High Demand = June, July, August (months 6, 7, 8).
 * Low Demand = All other months (1..5, 9..12).
 */
export function resolveElectricitySeason(month: number): ElectricitySeason {
  if (month >= 6 && month <= 8) {
    return 'HIGH_DEMAND';
  }
  return 'LOW_DEMAND';
}

/**
 * Resolves South African TOU period based on month, day of week, and hour of day.
 * dayOfWeek: 0 = Sunday, 1 = Monday, ..., 6 = Saturday.
 * hourOfDay: 0..23.
 */
export function resolveTouPeriod(
  month: number,
  dayOfWeek: number,
  hourOfDay: number
): TouPeriod {
  // Sunday is always Off-Peak
  if (dayOfWeek === 0) {
    return 'OFF_PEAK';
  }

  const isHighDemand = month >= 6 && month <= 8;

  // Saturday schedule
  if (dayOfWeek === 6) {
    if ((hourOfDay >= 7 && hourOfDay < 12) || (hourOfDay >= 18 && hourOfDay < 20)) {
      return 'STANDARD';
    }
    return 'OFF_PEAK';
  }

  // Weekdays (Monday through Friday)
  if (isHighDemand) {
    // High Demand / Winter:
    // Peak: 06:00-09:00 and 17:00-19:00
    if ((hourOfDay >= 6 && hourOfDay < 9) || (hourOfDay >= 17 && hourOfDay < 19)) {
      return 'PEAK';
    }
    // Standard: 09:00-17:00 and 19:00-22:00
    if ((hourOfDay >= 9 && hourOfDay < 17) || (hourOfDay >= 19 && hourOfDay < 22)) {
      return 'STANDARD';
    }
    // Off-Peak: 22:00-06:00
    return 'OFF_PEAK';
  }

  // Low Demand / Summer:
  // Peak: 07:00-10:00 and 18:00-20:00
  if ((hourOfDay >= 7 && hourOfDay < 10) || (hourOfDay >= 18 && hourOfDay < 20)) {
    return 'PEAK';
  }
  // Standard: 06:00-07:00, 10:00-18:00, 20:00-22:00
  if (
    (hourOfDay >= 6 && hourOfDay < 7) ||
    (hourOfDay >= 10 && hourOfDay < 18) ||
    (hourOfDay >= 20 && hourOfDay < 22)
  ) {
    return 'STANDARD';
  }
  // Off-Peak: 22:00-06:00
  return 'OFF_PEAK';
}

/**
 * Resolves active energy import rate (ZAR / kWh) for a given TariffPlan and time.
 */
export function resolveActiveEnergyRate(
  plan: TariffPlan,
  month: number,
  dayOfWeek: number,
  hourOfDay: number
): { rateZarPerKwh: number; touPeriod: TouPeriod } {
  if (!plan.isTimeOfUse) {
    const rate = plan.flatEnergyRateZarPerKwh ?? 3.0;
    const touPeriod = resolveTouPeriod(month, dayOfWeek, hourOfDay);
    return { rateZarPerKwh: rate, touPeriod };
  }

  const season = resolveElectricitySeason(month);
  const touPeriod = resolveTouPeriod(month, dayOfWeek, hourOfDay);
  const schedule =
    season === 'HIGH_DEMAND'
      ? plan.highDemandTouRates ?? plan.lowDemandTouRates
      : plan.lowDemandTouRates ?? plan.highDemandTouRates;

  if (!schedule) {
    return { rateZarPerKwh: plan.flatEnergyRateZarPerKwh ?? 3.0, touPeriod };
  }

  let rate = schedule.standardRateZarPerKwh;
  if (touPeriod === 'PEAK') {
    rate = schedule.peakRateZarPerKwh;
  } else if (touPeriod === 'OFF_PEAK') {
    rate = schedule.offPeakRateZarPerKwh;
  }

  return { rateZarPerKwh: rate, touPeriod };
}

/**
 * Reconciles published VAT numbers against canonical ex-VAT rate * 1.15.
 * Flags discrepancies without altering published figures.
 */
export function reconcileTariffVat(
  exVatRate: number,
  publishedInclVatRate?: number
): {
  exVat: number;
  calculatedInclVat: number;
  publishedInclVat: number | undefined;
  discrepancyFlagged: boolean;
} {
  const calculatedInclVat = Math.round(exVatRate * 1.15 * 1000) / 1000;
  if (publishedInclVatRate === undefined) {
    return {
      exVat: exVatRate,
      calculatedInclVat,
      publishedInclVat: publishedInclVatRate,
      discrepancyFlagged: false,
    };
  }

  const delta = Math.abs(calculatedInclVat - publishedInclVatRate);
  const discrepancyFlagged = delta > 0.01;

  return {
    exVat: exVatRate,
    calculatedInclVat,
    publishedInclVat: publishedInclVatRate,
    discrepancyFlagged,
  };
}

export class TariffExpiredError extends Error {
  public readonly code = 'TARIFF_EXPIRED' as const;
  public readonly tariffPlanId: string;
  public readonly distributor: DistributorBranch;
  public readonly effectiveTo: string;
  public readonly referenceDate: string;

  constructor(plan: TariffPlan, nowMs: number) {
    const referenceDate = new Date(nowMs).toISOString();
    super(
      `Tariff plan "${plan.tariffName}" (${plan.id}) expired on ${plan.effectiveTo} (reference date: ${referenceDate}).`
    );
    this.name = 'TariffExpiredError';
    this.tariffPlanId = plan.id;
    this.distributor = plan.distributor;
    this.effectiveTo = plan.effectiveTo;
    this.referenceDate = referenceDate;
  }
}

export interface TariffLookupOptions {
  nowMs?: number;
  allowExpired?: boolean;
}

/**
 * Checks whether a tariff plan is expired relative to nowMs (aligned with TariffStalenessMonitor).
 */
export function isTariffPlanExpired(plan: TariffPlan, nowMs: number = Date.now()): boolean {
  const effectiveToMs = new Date(plan.effectiveTo).getTime();
  if (Number.isNaN(effectiveToMs)) return true;
  return nowMs > effectiveToMs;
}

export function getTariffPlanById(
  id: string,
  options?: TariffLookupOptions
): TariffPlan | null {
  const plan = TARIFF_PLANS_REGISTRY[id] ?? null;
  if (!plan) return null;
  const nowMs = options?.nowMs ?? Date.now();
  if (!options?.allowExpired && isTariffPlanExpired(plan, nowMs)) {
    throw new TariffExpiredError(plan, nowMs);
  }
  return plan;
}

export function getPlansByDistributor(
  distributor: DistributorBranch,
  options?: { includeHistorical?: boolean }
): TariffPlan[] {
  return Object.values(TARIFF_PLANS_REGISTRY).filter(
    (p) => p.distributor === distributor && (options?.includeHistorical || !p.isHistorical)
  );
}

export function getDefaultPlanForBranch(
  distributor: DistributorBranch,
  tariffClass: CustomerTariffClass = 'RESIDENTIAL',
  options?: { nowMs?: number }
): TariffPlan {
  const plan =
    distributor === 'CITY_OF_CAPE_TOWN'
      ? tariffClass === 'RESIDENTIAL'
        ? COCT_RESIDENTIAL_HOME_USER_2026_27
        : COCT_COMMERCIAL_SMALL_TOU_2026_27
      : tariffClass === 'RESIDENTIAL'
        ? ESKOM_DIRECT_HOMEPOWER_2026_27
        : ESKOM_DIRECT_COMMERCIAL_MINIFLEX_2026_27;

  const nowMs = options?.nowMs ?? Date.now();
  if (isTariffPlanExpired(plan, nowMs)) {
    throw new TariffExpiredError(plan, nowMs);
  }
  return plan;
}
