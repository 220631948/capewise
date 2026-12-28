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
  IncliningBlockTier,
} from '../../types/solarDispatch';

export const COCT_RESIDENTIAL_HOME_USER: TariffPlan = {
  id: 'coct-residential-home-user-2026-2027',
  distributor: 'CITY_OF_CAPE_TOWN',
  tariffName: 'City of Cape Town Home User (SSEG Ready)',
  tariffClass: 'RESIDENTIAL',
  effectiveFiscalYear: '2026/2027',
  effectiveFrom: '2026-07-01',
  effectiveTo: '2027-06-30',
  fixedDailyChargeZar: 12.85, // Daily service charge excl VAT (FY 2026/2027)
  isTimeOfUse: false,
  flatEnergyRateZarPerKwh: 3.45, // Block 1 reference rate excl VAT
  incliningBlocks: [
    { maxMonthlyKwh: 600, rateZarPerKwh: 3.45 }, // Block 1: 0 - 600 kWh/month (excl VAT)
    { maxMonthlyKwh: null, rateZarPerKwh: 4.20 }, // Block 2: > 600 kWh/month (excl VAT)
  ],
  exportTariffZarPerKwh: 1.25, // CoCT SSEG feed-in tariff credit (excl VAT)
  exportApproved: false, // Caller must opt in after SSEG approval
  netBillingCreditCap: true, // CoCT SSEG net-billing credit cap: annual credits <= annual electricity charges
  publishedExVatZar: 3.45,
  publishedInclVatZar: 3.968, // 3.45 * 1.15 = 3.9675
  vatDiscrepancyFlagged: false,
  sourceCitation: 'City of Cape Town Approved Budget & Tariff Book (FY 2026/2027)',
};

export const COCT_COMMERCIAL_SMALL_TOU: TariffPlan = {
  id: 'coct-commercial-small-tou-2026-2027',
  distributor: 'CITY_OF_CAPE_TOWN',
  tariffName: 'City of Cape Town Small Power TOU',
  tariffClass: 'COMMERCIAL_SMALL',
  effectiveFiscalYear: '2026/2027',
  effectiveFrom: '2026-07-01',
  effectiveTo: '2027-06-30',
  fixedDailyChargeZar: 32.8,
  isTimeOfUse: true,
  highDemandTouRates: {
    peakRateZarPerKwh: 6.25,
    standardRateZarPerKwh: 3.75,
    offPeakRateZarPerKwh: 2.25,
  },
  lowDemandTouRates: {
    peakRateZarPerKwh: 4.48,
    standardRateZarPerKwh: 3.14,
    offPeakRateZarPerKwh: 2.05,
  },
  exportTariffZarPerKwh: 1.25,
  exportApproved: false,
  netBillingCreditCap: true,
  sourceCitation: 'City of Cape Town Approved Budget & Tariff Book (FY 2026/2027)',
};

export const ESKOM_DIRECT_HOMEPOWER: TariffPlan = {
  id: 'eskom-direct-homepower-2026-2027',
  distributor: 'ESKOM_DIRECT',
  tariffName: 'Eskom Homepower Standard',
  tariffClass: 'RESIDENTIAL',
  effectiveFiscalYear: '2026/2027',
  effectiveFrom: '2026-04-01',
  effectiveTo: '2027-03-31',
  fixedDailyChargeZar: 10.1, // Network and service charge excl VAT (FY 2026/2027)
  isTimeOfUse: false,
  flatEnergyRateZarPerKwh: 3.68,
  exportTariffZarPerKwh: 0.0, // Eskom residential feed-in is unapproved by default
  exportApproved: false,
  publishedExVatZar: 3.68,
  publishedInclVatZar: 4.232, // 3.68 * 1.15 = 4.232
  vatDiscrepancyFlagged: false,
  sourceCitation: 'Eskom Schedule of Standard Prices 2026/2027',
};

export const ESKOM_DIRECT_COMMERCIAL_MINIFLEX: TariffPlan = {
  id: 'eskom-direct-miniflex-tou-2026-2027',
  distributor: 'ESKOM_DIRECT',
  tariffName: 'Eskom Miniflex Low Voltage TOU',
  tariffClass: 'COMMERCIAL_SMALL',
  effectiveFiscalYear: '2026/2027',
  effectiveFrom: '2026-04-01',
  effectiveTo: '2027-03-31',
  fixedDailyChargeZar: 39.5,
  isTimeOfUse: true,
  highDemandTouRates: {
    peakRateZarPerKwh: 6.75,
    standardRateZarPerKwh: 3.95,
    offPeakRateZarPerKwh: 2.1,
  },
  lowDemandTouRates: {
    peakRateZarPerKwh: 4.75,
    standardRateZarPerKwh: 3.29,
    offPeakRateZarPerKwh: 1.94,
  },
  exportTariffZarPerKwh: 0.0,
  exportApproved: false,
  sourceCitation: 'Eskom Schedule of Standard Prices 2026/2027',
};

export const TARIFF_PLANS_REGISTRY: Record<string, TariffPlan> = {
  [COCT_RESIDENTIAL_HOME_USER.id]: COCT_RESIDENTIAL_HOME_USER,
  [COCT_COMMERCIAL_SMALL_TOU.id]: COCT_COMMERCIAL_SMALL_TOU,
  [ESKOM_DIRECT_HOMEPOWER.id]: ESKOM_DIRECT_HOMEPOWER,
  [ESKOM_DIRECT_COMMERCIAL_MINIFLEX.id]: ESKOM_DIRECT_COMMERCIAL_MINIFLEX,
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
 * Calculates energy cost across inclining block tariff (IBT) tiers given
 * prior cumulative consumption in the current billing month.
 */
export function resolveIncliningBlockCost(
  kwh: number,
  cumulativeMonthlyKwhBefore: number,
  blocks: IncliningBlockTier[]
): { costZar: number; effectiveRateZarPerKwh: number } {
  if (kwh <= 0 || !blocks || blocks.length === 0) {
    return { costZar: 0, effectiveRateZarPerKwh: blocks?.[0]?.rateZarPerKwh ?? 0 };
  }

  let remainingKwh = kwh;
  let cursor = Math.max(0, cumulativeMonthlyKwhBefore);
  let totalCostZar = 0;

  for (const tier of blocks) {
    if (remainingKwh <= 0) break;
    if (tier.maxMonthlyKwh === null) {
      totalCostZar += remainingKwh * tier.rateZarPerKwh;
      cursor += remainingKwh;
      remainingKwh = 0;
      break;
    }
    if (cursor < tier.maxMonthlyKwh) {
      const roomInBlock = tier.maxMonthlyKwh - cursor;
      const billedInBlock = Math.min(remainingKwh, roomInBlock);
      totalCostZar += billedInBlock * tier.rateZarPerKwh;
      cursor += billedInBlock;
      remainingKwh -= billedInBlock;
    }
  }

  // Fallback if blocks did not include an unbounded top tier
  if (remainingKwh > 0) {
    const topRate = blocks[blocks.length - 1].rateZarPerKwh;
    totalCostZar += remainingKwh * topRate;
  }

  return {
    costZar: totalCostZar,
    effectiveRateZarPerKwh: totalCostZar / kwh,
  };
}

/**
 * Resolves active energy import rate (ZAR / kWh) for a given TariffPlan and time.
 * For non-TOU inclining block tariffs, optionally accepts cumulative monthly kWh.
 */
export function resolveActiveEnergyRate(
  plan: TariffPlan,
  month: number,
  dayOfWeek: number,
  hourOfDay: number,
  cumulativeMonthlyKwh = 0
): { rateZarPerKwh: number; touPeriod: TouPeriod } {
  if (!plan.isTimeOfUse) {
    const touPeriod = resolveTouPeriod(month, dayOfWeek, hourOfDay);
    if (plan.incliningBlocks && plan.incliningBlocks.length > 0) {
      const { effectiveRateZarPerKwh } = resolveIncliningBlockCost(
        1,
        cumulativeMonthlyKwh,
        plan.incliningBlocks
      );
      return { rateZarPerKwh: effectiveRateZarPerKwh, touPeriod };
    }
    const rate = plan.flatEnergyRateZarPerKwh ?? 3.0;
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

export function getDefaultPlanForBranch(
  distributor: DistributorBranch,
  tariffClass: CustomerTariffClass = 'RESIDENTIAL'
): TariffPlan {
  if (distributor === 'CITY_OF_CAPE_TOWN') {
    return tariffClass === 'RESIDENTIAL'
      ? COCT_RESIDENTIAL_HOME_USER
      : COCT_COMMERCIAL_SMALL_TOU;
  }
  return tariffClass === 'RESIDENTIAL'
    ? ESKOM_DIRECT_HOMEPOWER
    : ESKOM_DIRECT_COMMERCIAL_MINIFLEX;
}
