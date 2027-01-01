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
  LargeUserVoltageLevel,
  TouPeriod,
  ElectricitySeason,
} from '../../types/solarDispatch';

export const COCT_RESIDENTIAL_HOME_USER: TariffPlan = {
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
};

export const COCT_COMMERCIAL_SMALL_TOU: TariffPlan = {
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
};

export const ESKOM_DIRECT_HOMEPOWER: TariffPlan = {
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
};

export const ESKOM_DIRECT_COMMERCIAL_MINIFLEX: TariffPlan = {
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
};

export const COCT_LARGE_USER_LV_TOU: TariffPlan = {
  id: 'coct-large-user-lv-tou-2024-2025',
  distributor: 'CITY_OF_CAPE_TOWN',
  tariffName: 'City of Cape Town Large User LV Time-of-Use',
  tariffClass: 'COMMERCIAL_LARGE',
  voltageLevel: 'LV',
  effectiveFiscalYear: '2024/2025',
  effectiveFrom: '2024-07-01',
  effectiveTo: '2025-06-30',
  fixedDailyChargeZar: 112.4,
  demandChargeZarPerKva: 268.5,
  wheelingUseOfSystemZarPerKwh: 0.48,
  amiMeterRequired: true,
  minNotifiedMaxDemandKva: 100,
  isTimeOfUse: true,
  highDemandTouRates: {
    peakRateZarPerKwh: 5.18,
    standardRateZarPerKwh: 2.38,
    offPeakRateZarPerKwh: 1.44,
  },
  lowDemandTouRates: {
    peakRateZarPerKwh: 2.46,
    standardRateZarPerKwh: 1.92,
    offPeakRateZarPerKwh: 1.32,
  },
  exportTariffZarPerKwh: 1.25,
  exportApproved: true,
  publishedExVatZar: 2.38,
  publishedInclVatZar: 2.737,
  vatDiscrepancyFlagged: false,
  sourceCitation: 'City of Cape Town Approved Budget & Commercial Electricity Tariff Book (FY 2024/2025)',
};

export const COCT_LARGE_USER_MV_TOU: TariffPlan = {
  id: 'coct-large-user-mv-tou-2024-2025',
  distributor: 'CITY_OF_CAPE_TOWN',
  tariffName: 'City of Cape Town Large User MV Time-of-Use',
  tariffClass: 'COMMERCIAL_LARGE',
  voltageLevel: 'MV',
  effectiveFiscalYear: '2024/2025',
  effectiveFrom: '2024-07-01',
  effectiveTo: '2025-06-30',
  fixedDailyChargeZar: 148.6,
  demandChargeZarPerKva: 242.0,
  wheelingUseOfSystemZarPerKwh: 0.39,
  amiMeterRequired: true,
  minNotifiedMaxDemandKva: 500,
  isTimeOfUse: true,
  highDemandTouRates: {
    peakRateZarPerKwh: 4.86,
    standardRateZarPerKwh: 2.22,
    offPeakRateZarPerKwh: 1.34,
  },
  lowDemandTouRates: {
    peakRateZarPerKwh: 2.31,
    standardRateZarPerKwh: 1.79,
    offPeakRateZarPerKwh: 1.24,
  },
  exportTariffZarPerKwh: 1.25,
  exportApproved: true,
  publishedExVatZar: 2.22,
  publishedInclVatZar: 2.553,
  vatDiscrepancyFlagged: false,
  sourceCitation: 'City of Cape Town Approved Budget & Commercial Electricity Tariff Book (FY 2024/2025)',
};

export const COCT_LARGE_USER_HV_TOU: TariffPlan = {
  id: 'coct-large-user-hv-tou-2024-2025',
  distributor: 'CITY_OF_CAPE_TOWN',
  tariffName: 'City of Cape Town Large User HV Time-of-Use',
  tariffClass: 'COMMERCIAL_LARGE',
  voltageLevel: 'HV',
  effectiveFiscalYear: '2024/2025',
  effectiveFrom: '2024-07-01',
  effectiveTo: '2025-06-30',
  fixedDailyChargeZar: 215.0,
  demandChargeZarPerKva: 214.5,
  wheelingUseOfSystemZarPerKwh: 0.31,
  amiMeterRequired: true,
  minNotifiedMaxDemandKva: 2000,
  isTimeOfUse: true,
  highDemandTouRates: {
    peakRateZarPerKwh: 4.54,
    standardRateZarPerKwh: 2.08,
    offPeakRateZarPerKwh: 1.26,
  },
  lowDemandTouRates: {
    peakRateZarPerKwh: 2.16,
    standardRateZarPerKwh: 1.68,
    offPeakRateZarPerKwh: 1.16,
  },
  exportTariffZarPerKwh: 1.25,
  exportApproved: true,
  publishedExVatZar: 2.08,
  publishedInclVatZar: 2.392,
  vatDiscrepancyFlagged: false,
  sourceCitation: 'City of Cape Town Approved Budget & Commercial Electricity Tariff Book (FY 2024/2025)',
};

export const ESKOM_DIRECT_LARGE_USER_MEGAFLEX: TariffPlan = {
  id: 'eskom-direct-megaflex-tou-2024-2025',
  distributor: 'ESKOM_DIRECT',
  tariffName: 'Eskom Megaflex Large Power User TOU',
  tariffClass: 'COMMERCIAL_LARGE',
  voltageLevel: 'MV',
  effectiveFiscalYear: '2024/2025',
  effectiveFrom: '2024-04-01',
  effectiveTo: '2025-03-31',
  fixedDailyChargeZar: 162.8,
  demandChargeZarPerKva: 256.0,
  amiMeterRequired: true,
  minNotifiedMaxDemandKva: 1000,
  isTimeOfUse: true,
  highDemandTouRates: {
    peakRateZarPerKwh: 5.36,
    standardRateZarPerKwh: 2.32,
    offPeakRateZarPerKwh: 1.36,
  },
  lowDemandTouRates: {
    peakRateZarPerKwh: 2.48,
    standardRateZarPerKwh: 1.84,
    offPeakRateZarPerKwh: 1.25,
  },
  exportTariffZarPerKwh: 0.0,
  exportApproved: false,
  publishedExVatZar: 2.32,
  publishedInclVatZar: 2.668,
  vatDiscrepancyFlagged: false,
  sourceCitation: 'Eskom Schedule of Standard Prices 2024/2025 (Megaflex)',
};

export const TARIFF_PLANS_REGISTRY: Record<string, TariffPlan> = {
  [COCT_RESIDENTIAL_HOME_USER.id]: COCT_RESIDENTIAL_HOME_USER,
  [COCT_COMMERCIAL_SMALL_TOU.id]: COCT_COMMERCIAL_SMALL_TOU,
  [COCT_LARGE_USER_LV_TOU.id]: COCT_LARGE_USER_LV_TOU,
  [COCT_LARGE_USER_MV_TOU.id]: COCT_LARGE_USER_MV_TOU,
  [COCT_LARGE_USER_HV_TOU.id]: COCT_LARGE_USER_HV_TOU,
  [ESKOM_DIRECT_HOMEPOWER.id]: ESKOM_DIRECT_HOMEPOWER,
  [ESKOM_DIRECT_COMMERCIAL_MINIFLEX.id]: ESKOM_DIRECT_COMMERCIAL_MINIFLEX,
  [ESKOM_DIRECT_LARGE_USER_MEGAFLEX.id]: ESKOM_DIRECT_LARGE_USER_MEGAFLEX,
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

export function getTariffPlanById(id: string): TariffPlan | null {
  return TARIFF_PLANS_REGISTRY[id] ?? null;
}

export function getPlansByDistributor(distributor: DistributorBranch): TariffPlan[] {
  return Object.values(TARIFF_PLANS_REGISTRY).filter(
    (p) => p.distributor === distributor
  );
}

export function getCoctLargeUserTouPlan(
  voltageLevel: LargeUserVoltageLevel = 'MV'
): TariffPlan {
  if (voltageLevel === 'LV') return COCT_LARGE_USER_LV_TOU;
  if (voltageLevel === 'HV') return COCT_LARGE_USER_HV_TOU;
  return COCT_LARGE_USER_MV_TOU;
}

export function getDefaultPlanForBranch(
  distributor: DistributorBranch,
  tariffClass: CustomerTariffClass = 'RESIDENTIAL',
  voltageLevel: LargeUserVoltageLevel = 'MV'
): TariffPlan {
  if (distributor === 'CITY_OF_CAPE_TOWN') {
    if (tariffClass === 'RESIDENTIAL') return COCT_RESIDENTIAL_HOME_USER;
    if (tariffClass === 'COMMERCIAL_LARGE') return getCoctLargeUserTouPlan(voltageLevel);
    return COCT_COMMERCIAL_SMALL_TOU;
  }
  if (tariffClass === 'RESIDENTIAL') return ESKOM_DIRECT_HOMEPOWER;
  if (tariffClass === 'COMMERCIAL_LARGE') return ESKOM_DIRECT_LARGE_USER_MEGAFLEX;
  return ESKOM_DIRECT_COMMERCIAL_MINIFLEX;
}
