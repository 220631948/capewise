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
import type { TariffStalenessWarning } from '../../types/solarReport';
import { evaluateTariffPlanStaleness } from './tariffStalenessMonitor';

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

export interface TariffPlanLookupOptions {
  /** Reference timestamp for expiry evaluation. Defaults to Date.now(). */
  asOfDate?: string | Date | number;
  /**
   * Explicit opt-in to replay expired historical tariffs.
   * Reserved strictly for unit tests and historical audit workflows; never live user defaults.
   */
  allowHistoricalReplay?: boolean;
}

export class ExpiredTariffScheduleError extends Error {
  public readonly code = 'TARIFF_SCHEDULE_EXPIRED' as const;
  public readonly status = 409 as const;
  public readonly plan: TariffPlan;
  public readonly staleness: TariffStalenessWarning;
  public readonly checkedAt: string;

  constructor(plan: TariffPlan, staleness: TariffStalenessWarning, checkedAt: string) {
    super(staleness.message);
    this.name = 'ExpiredTariffScheduleError';
    this.plan = plan;
    this.staleness = staleness;
    this.checkedAt = checkedAt;
  }
}

export function resolveTariffAsOfMs(asOfDate?: string | Date | number): number {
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
    throw new RangeError(`Invalid tariff asOfDate: ${String(asOfDate)}`);
  }
  return ms;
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
  tariffClass: CustomerTariffClass = 'RESIDENTIAL',
  options?: TariffPlanLookupOptions
): TariffPlan {
  const plan =
    distributor === 'CITY_OF_CAPE_TOWN'
      ? tariffClass === 'RESIDENTIAL'
        ? COCT_RESIDENTIAL_HOME_USER
        : COCT_COMMERCIAL_SMALL_TOU
      : tariffClass === 'RESIDENTIAL'
        ? ESKOM_DIRECT_HOMEPOWER
        : ESKOM_DIRECT_COMMERCIAL_MINIFLEX;

  const nowMs = resolveTariffAsOfMs(options?.asOfDate);
  const staleness = evaluateTariffPlanStaleness(plan, nowMs);

  if (!options?.allowHistoricalReplay && staleness?.severity === 'STALE_EXPIRED') {
    throw new ExpiredTariffScheduleError(plan, staleness, new Date(nowMs).toISOString());
  }

  return plan;
}
