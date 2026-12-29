/**
 * ============================================================
 * FILE: src/services/strYieldService.ts
 * PURPOSE:
 *   Fail-closed seasonal short-term rental (STR) hospitality yield underwriting
 *   engine alongside src/services/rentalService.ts. Computes seasonal gross
 *   revenue, operating expenses, CoCT municipal rates impact (Residential vs
 *   Business/Commercial), net annual income, net yield percentage, and
 *   break-even occupancy strictly from explicit user-supplied assumptions.
 *
 * RESPONSIBILITIES:
 *   - Preserve fail-closed discipline: return INPUTS_REQUIRED when nightly ADR
 *     or seasonal occupancy percentages are absent, non-positive, or out of bounds
 *   - Model Cape Town 3-season hospitality calendar (Peak Dec-Mar, Shoulder Apr-May/Oct-Nov, Off-Peak Jun-Sep)
 *   - Delegate all municipal rates math strictly to computeStrRatesReclassificationDelta()
 *   - Compute side-by-side Residential-rated vs Commercial-rated net annual income,
 *     net yield %, and break-even occupancy %
 *   - Label all outputs explicitly as indicative user-supplied assumptions
 *
 * ARCHITECTURE ROLE:
 *   Pure, Turf-free financial underwriting utility consumed by
 *   StrHospitalityWorkbenchTab and unit test suites. Does not alter
 *   calculateRentalEstimate() in src/services/rentalService.ts.
 *
 * KEY ELEMENTS:
 *   - CAPE_TOWN_SEASONAL_NIGHTS
 *   - StrSeasonalYieldInput, StrYieldScenarioResult, StrSeasonalYieldResult
 *   - calculateStrSeasonalYield()
 *   - STR_YIELD_ASSUMPTION_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - ./municipalRatesService (computeStrRatesReclassificationDelta, StrRatesReclassificationDelta)
 *
 * DATA FLOW:
 *   Input:
 *     { marketValueZar, nightlyAdrZar, peakOccupancyPct, shoulderOccupancyPct,
 *       offPeakOccupancyPct, operatingExpenseRatioPct, annualFixedOperatingCostsZar? }
 *   Output:
 *     StrSeasonalYieldResult (status 'COMPUTED' with side-by-side scenarios, or 'INPUTS_REQUIRED')
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created alongside rentalService.ts for STR seasonal yield underwriting.
 *
 * AI AGENT NOTES:
 *   - Never fabricate default ADR or occupancy benchmarks when user inputs are missing.
 *   - Never hardcode CoCT municipal rates factors; delegate to computeStrRatesReclassificationDelta().
 * ============================================================
 */

import {
  computeStrRatesReclassificationDelta,
  type StrRatesReclassificationDelta,
} from './municipalRatesService';

export const CAPE_TOWN_SEASONAL_NIGHTS = {
  peak: 121, // Dec-Mar
  shoulder: 122, // Apr-May, Oct-Nov
  offPeak: 122, // Jun-Sep
  total: 365,
} as const;

export const STR_YIELD_ASSUMPTION_DISCLAIMER =
  'Indicative user assumption only: nightly ADR, seasonal occupancy percentages, and operating expense ratios are user-supplied inputs and do not represent verified Cape Town market comparables or guaranteed returns.';

export interface StrSeasonalYieldInput {
  marketValueZar: number;
  nightlyAdrZar: number | null;
  peakOccupancyPct: number | null;
  shoulderOccupancyPct: number | null;
  offPeakOccupancyPct: number | null;
  operatingExpenseRatioPct: number;
  annualFixedOperatingCostsZar?: number;
}

export interface StrYieldScenarioResult {
  ratingCategory: 'residential' | 'commercial';
  annualMunicipalRatesZar: number;
  monthlyMunicipalRatesZar: number;
  netAnnualIncomeZar: number;
  netMonthlyIncomeZar: number;
  netYieldPct: number | null;
  breakEvenOccupancyPct: number | null;
}

export interface StrSeasonalYieldComputed {
  status: 'COMPUTED';
  isIndicativeUserAssumption: true;
  disclaimer: string;
  marketValueZar: number;
  nightlyAdrZar: number;
  bookedNights: {
    peak: number;
    shoulder: number;
    offPeak: number;
    total: number;
  };
  blendedOccupancyPct: number;
  grossAnnualRevenueZar: number;
  variableOperatingExpensesZar: number;
  annualFixedOperatingCostsZar: number;
  totalOperatingExpensesExRatesZar: number;
  ratesDelta: StrRatesReclassificationDelta;
  residentialRatesCase: StrYieldScenarioResult;
  commercialRatesCase: StrYieldScenarioResult;
  annualNetIncomeImpactZar: number;
}

export interface StrSeasonalYieldMissingInputs {
  status: 'INPUTS_REQUIRED';
  isIndicativeUserAssumption: true;
  reason: string;
  missingFields: string[];
  disclaimer: string;
  residentialRatesCase: null;
  commercialRatesCase: null;
}

export type StrSeasonalYieldResult =
  | StrSeasonalYieldComputed
  | StrSeasonalYieldMissingInputs;

function isValidPct(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

function computeBreakEvenOccupancyPct(
  annualFixedPlusRatesZar: number,
  nightlyAdrZar: number,
  operatingExpenseRatioPct: number
): number | null {
  const netMarginFraction = 1 - operatingExpenseRatioPct / 100;
  if (netMarginFraction <= 0 || nightlyAdrZar <= 0) {
    return null;
  }
  const maxAnnualNetBeforeFixed =
    CAPE_TOWN_SEASONAL_NIGHTS.total * nightlyAdrZar * netMarginFraction;
  if (maxAnnualNetBeforeFixed <= 0) {
    return null;
  }
  return Number(((annualFixedPlusRatesZar / maxAnnualNetBeforeFixed) * 100).toFixed(1));
}

/**
 * Computes seasonal short-term rental net yield under both Residential and Commercial
 * CoCT municipal rates schedules. Fails closed until the user enters valid positive
 * nightly ADR and seasonal occupancy percentages.
 */
export function calculateStrSeasonalYield(
  input: StrSeasonalYieldInput
): StrSeasonalYieldResult {
  const missingFields: string[] = [];

  if (
    typeof input.nightlyAdrZar !== 'number' ||
    !Number.isFinite(input.nightlyAdrZar) ||
    input.nightlyAdrZar <= 0
  ) {
    missingFields.push('nightlyAdrZar');
  }

  if (!isValidPct(input.peakOccupancyPct)) {
    missingFields.push('peakOccupancyPct');
  }
  if (!isValidPct(input.shoulderOccupancyPct)) {
    missingFields.push('shoulderOccupancyPct');
  }
  if (!isValidPct(input.offPeakOccupancyPct)) {
    missingFields.push('offPeakOccupancyPct');
  }

  if (!isValidPct(input.operatingExpenseRatioPct)) {
    missingFields.push('operatingExpenseRatioPct');
  }

  if (
    typeof input.marketValueZar !== 'number' ||
    !Number.isFinite(input.marketValueZar) ||
    input.marketValueZar < 0
  ) {
    missingFields.push('marketValueZar');
  }

  if (missingFields.length > 0) {
    return {
      status: 'INPUTS_REQUIRED',
      isIndicativeUserAssumption: true,
      reason:
        'Enter a positive nightly ADR (ZAR) and valid seasonal occupancy percentages (0-100%) to compute indicative seasonal yield.',
      missingFields,
      disclaimer: STR_YIELD_ASSUMPTION_DISCLAIMER,
      residentialRatesCase: null,
      commercialRatesCase: null,
    };
  }

  const nightlyAdrZar = input.nightlyAdrZar as number;
  const peakPct = input.peakOccupancyPct as number;
  const shoulderPct = input.shoulderOccupancyPct as number;
  const offPeakPct = input.offPeakOccupancyPct as number;

  if (peakPct === 0 && shoulderPct === 0 && offPeakPct === 0) {
    return {
      status: 'INPUTS_REQUIRED',
      isIndicativeUserAssumption: true,
      reason:
        'At least one seasonal occupancy percentage must be greater than 0% to project revenue.',
      missingFields: ['peakOccupancyPct', 'shoulderOccupancyPct', 'offPeakOccupancyPct'],
      disclaimer: STR_YIELD_ASSUMPTION_DISCLAIMER,
      residentialRatesCase: null,
      commercialRatesCase: null,
    };
  }

  const fixedCosts =
    typeof input.annualFixedOperatingCostsZar === 'number' &&
    Number.isFinite(input.annualFixedOperatingCostsZar) &&
    input.annualFixedOperatingCostsZar > 0
      ? Math.round(input.annualFixedOperatingCostsZar)
      : 0;

  const peakNights = Number(((CAPE_TOWN_SEASONAL_NIGHTS.peak * peakPct) / 100).toFixed(1));
  const shoulderNights = Number(
    ((CAPE_TOWN_SEASONAL_NIGHTS.shoulder * shoulderPct) / 100).toFixed(1)
  );
  const offPeakNights = Number(
    ((CAPE_TOWN_SEASONAL_NIGHTS.offPeak * offPeakPct) / 100).toFixed(1)
  );
  const totalBookedNights = Number((peakNights + shoulderNights + offPeakNights).toFixed(1));
  const blendedOccupancyPct = Number(
    ((totalBookedNights / CAPE_TOWN_SEASONAL_NIGHTS.total) * 100).toFixed(1)
  );

  const grossAnnualRevenueZar = Math.round(totalBookedNights * nightlyAdrZar);
  const variableOperatingExpensesZar = Math.round(
    grossAnnualRevenueZar * (input.operatingExpenseRatioPct / 100)
  );
  const totalOperatingExpensesExRatesZar = variableOperatingExpensesZar + fixedCosts;

  const ratesDelta = computeStrRatesReclassificationDelta(input.marketValueZar);
  const resAnnualRates = ratesDelta.fy2026_27.residential.annualRatesZar;
  const resMonthlyRates = ratesDelta.fy2026_27.residential.monthlyRatesZar;
  const comAnnualRates = ratesDelta.fy2026_27.commercial.annualRatesZar;
  const comMonthlyRates = ratesDelta.fy2026_27.commercial.monthlyRatesZar;

  const resNetAnnual =
    grossAnnualRevenueZar - totalOperatingExpensesExRatesZar - resAnnualRates;
  const comNetAnnual =
    grossAnnualRevenueZar - totalOperatingExpensesExRatesZar - comAnnualRates;

  const residentialRatesCase: StrYieldScenarioResult = {
    ratingCategory: 'residential',
    annualMunicipalRatesZar: resAnnualRates,
    monthlyMunicipalRatesZar: resMonthlyRates,
    netAnnualIncomeZar: resNetAnnual,
    netMonthlyIncomeZar: Math.round(resNetAnnual / 12),
    netYieldPct:
      input.marketValueZar > 0
        ? Number(((resNetAnnual / input.marketValueZar) * 100).toFixed(2))
        : null,
    breakEvenOccupancyPct: computeBreakEvenOccupancyPct(
      fixedCosts + resAnnualRates,
      nightlyAdrZar,
      input.operatingExpenseRatioPct
    ),
  };

  const commercialRatesCase: StrYieldScenarioResult = {
    ratingCategory: 'commercial',
    annualMunicipalRatesZar: comAnnualRates,
    monthlyMunicipalRatesZar: comMonthlyRates,
    netAnnualIncomeZar: comNetAnnual,
    netMonthlyIncomeZar: Math.round(comNetAnnual / 12),
    netYieldPct:
      input.marketValueZar > 0
        ? Number(((comNetAnnual / input.marketValueZar) * 100).toFixed(2))
        : null,
    breakEvenOccupancyPct: computeBreakEvenOccupancyPct(
      fixedCosts + comAnnualRates,
      nightlyAdrZar,
      input.operatingExpenseRatioPct
    ),
  };

  return {
    status: 'COMPUTED',
    isIndicativeUserAssumption: true,
    disclaimer: STR_YIELD_ASSUMPTION_DISCLAIMER,
    marketValueZar: input.marketValueZar,
    nightlyAdrZar,
    bookedNights: {
      peak: peakNights,
      shoulder: shoulderNights,
      offPeak: offPeakNights,
      total: totalBookedNights,
    },
    blendedOccupancyPct,
    grossAnnualRevenueZar,
    variableOperatingExpensesZar,
    annualFixedOperatingCostsZar: fixedCosts,
    totalOperatingExpensesExRatesZar,
    ratesDelta,
    residentialRatesCase,
    commercialRatesCase,
    annualNetIncomeImpactZar: resNetAnnual - comNetAnnual,
  };
}
