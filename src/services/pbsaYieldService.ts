/**
 * ============================================================
 * FILE: src/services/pbsaYieldService.ts
 * PURPOSE:
 *   Fail-closed Purpose-Built Student Accommodation (PBSA) academic-year
 *   per-bed yield underwriting engine alongside src/services/strYieldService.ts.
 *   Computes academic-year gross rent, operating expenses, CoCT municipal rates
 *   impact (Residential vs Commercial), net operating income (NOI), per-bed net
 *   yield, implied cap rate, cap-rate sensitivity, and variance against a
 *   user-configured NSFAS annual accommodation cap.
 *
 * RESPONSIBILITIES:
 *   - Preserve fail-closed discipline: return INPUTS_REQUIRED when bed count,
 *     monthly rent per bed, academic occupancy months, or operating expense
 *     ratio are missing or invalid
 *   - Never fabricate default NSFAS rent caps, bed counts, or yields
 *   - Delegate all municipal rates math strictly to computeStrRatesReclassificationDelta()
 *   - Compute Residential-rated vs Commercial-rated NOI, per-bed net yield, and
 *     implied cap rate sensitivity schedule
 *   - Attach explicit statutory & NSFAS user-supplied cap disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Pure, Turf-free financial underwriting utility consumed by
 *   PbsaStudentWorkbenchTab and unit test suites.
 *
 * KEY ELEMENTS:
 *   - PbsaYieldInput, PbsaYieldResult, PbsaYieldComputed, PbsaYieldMissingInputs
 *   - PbsaNsfasComparison, PbsaCapRateSensitivityRow
 *   - calculatePbsaBedYield()
 *   - PBSA_NSFAS_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - ./municipalRatesService (computeStrRatesReclassificationDelta, StrRatesReclassificationDelta)
 *
 * DATA FLOW:
 *   Input:
 *     { marketValueZar, bedCount, monthlyRentPerBedZar, academicMonths,
 *       operatingExpenseRatioPct, nsfasAnnualCapZar?, annualFixedOperatingCostsZar? }
 *   Output:
 *     PbsaYieldResult ('COMPUTED' with NOI/cap-rate/NSFAS variance, or 'INPUTS_REQUIRED')
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created mirroring strYieldService.ts for PBSA per-bed NSFAS underwriting.
 *
 * AI AGENT NOTES:
 *   - Never fabricate a default NSFAS annual accommodation cap when user input is blank.
 *   - Never hardcode CoCT municipal rates factors; delegate to municipalRatesService.
 * ============================================================
 */

import {
  computeStrRatesReclassificationDelta,
  type StrRatesReclassificationDelta,
} from './municipalRatesService';

export const PBSA_NSFAS_DISCLAIMER =
  'Indicative user-supplied underwriting only: bed count, monthly rent per bed, academic occupancy months, operating expense ratio, and any configured NSFAS annual accommodation cap are user-supplied assumptions and must be verified against the official gazetted NSFAS accommodation cap and institutional accreditation criteria before investment decisions.';

const CAP_RATE_SENSITIVITY_BANDS = [8, 9, 10, 11, 12] as const;

export interface PbsaYieldInput {
  marketValueZar: number;
  bedCount: number | null;
  monthlyRentPerBedZar: number | null;
  academicMonths: number | null;
  operatingExpenseRatioPct: number | null;
  nsfasAnnualCapZar?: number | null;
  annualFixedOperatingCostsZar?: number;
}

export interface PbsaYieldScenarioResult {
  ratingCategory: 'residential' | 'commercial';
  annualMunicipalRatesZar: number;
  monthlyMunicipalRatesZar: number;
  netOperatingIncomeZar: number;
  perBedNetAnnualIncomeZar: number;
  perBedNetMonthlyIncomeZar: number;
  impliedCapRatePct: number | null;
}

export interface PbsaNsfasComparisonConfigured {
  status: 'CONFIGURED';
  configuredCapZar: number;
  annualRentPerBedZar: number;
  variancePerBedZar: number;
  variancePct: number;
  withinCap: boolean;
  cappedGrossAcademicRevenueZar: number;
}

export interface PbsaNsfasComparisonUnconfigured {
  status: 'UNCONFIGURED';
  configuredCapZar: null;
  annualRentPerBedZar: number;
  variancePerBedZar: null;
  variancePct: null;
  withinCap: null;
  cappedGrossAcademicRevenueZar: null;
}

export type PbsaNsfasComparison =
  | PbsaNsfasComparisonConfigured
  | PbsaNsfasComparisonUnconfigured;

export interface PbsaCapRateSensitivityRow {
  capRatePct: number;
  impliedAssetValueResidentialZar: number;
  impliedAssetValueCommercialZar: number;
  impliedValuePerBedCommercialZar: number;
}

export interface PbsaYieldComputed {
  status: 'COMPUTED';
  isIndicativeUserAssumption: true;
  disclaimer: string;
  marketValueZar: number;
  bedCount: number;
  monthlyRentPerBedZar: number;
  academicMonths: number;
  operatingExpenseRatioPct: number;
  annualRentPerBedZar: number;
  grossAcademicRevenueZar: number;
  variableOperatingExpensesZar: number;
  annualFixedOperatingCostsZar: number;
  totalOperatingExpensesExRatesZar: number;
  ratesDelta: StrRatesReclassificationDelta;
  residentialRatesCase: PbsaYieldScenarioResult;
  commercialRatesCase: PbsaYieldScenarioResult;
  annualNetIncomeImpactZar: number;
  nsfasComparison: PbsaNsfasComparison;
  capRateSensitivity: PbsaCapRateSensitivityRow[];
}

export interface PbsaYieldMissingInputs {
  status: 'INPUTS_REQUIRED';
  isIndicativeUserAssumption: true;
  reason: string;
  missingFields: string[];
  disclaimer: string;
  residentialRatesCase: null;
  commercialRatesCase: null;
  nsfasComparison: null;
  capRateSensitivity: [];
}

export type PbsaYieldResult = PbsaYieldComputed | PbsaYieldMissingInputs;

function isValidPct(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

/**
 * Computes academic-year PBSA per-bed yield under Residential and Commercial
 * CoCT municipal rates schedules, with optional comparison against a
 * user-configured NSFAS annual accommodation cap.
 * Fails closed to INPUTS_REQUIRED until all required user assumptions are valid.
 */
export function calculatePbsaBedYield(input: PbsaYieldInput): PbsaYieldResult {
  const missingFields: string[] = [];

  if (
    typeof input.bedCount !== 'number' ||
    !Number.isFinite(input.bedCount) ||
    !Number.isInteger(input.bedCount) ||
    input.bedCount < 1
  ) {
    missingFields.push('bedCount');
  }

  if (
    typeof input.monthlyRentPerBedZar !== 'number' ||
    !Number.isFinite(input.monthlyRentPerBedZar) ||
    input.monthlyRentPerBedZar <= 0
  ) {
    missingFields.push('monthlyRentPerBedZar');
  }

  if (
    typeof input.academicMonths !== 'number' ||
    !Number.isFinite(input.academicMonths) ||
    input.academicMonths <= 0 ||
    input.academicMonths > 12
  ) {
    missingFields.push('academicMonths');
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

  if (
    input.nsfasAnnualCapZar !== undefined &&
    input.nsfasAnnualCapZar !== null &&
    (typeof input.nsfasAnnualCapZar !== 'number' ||
      !Number.isFinite(input.nsfasAnnualCapZar) ||
      input.nsfasAnnualCapZar <= 0)
  ) {
    missingFields.push('nsfasAnnualCapZar');
  }

  if (missingFields.length > 0) {
    return {
      status: 'INPUTS_REQUIRED',
      isIndicativeUserAssumption: true,
      reason:
        'Enter bed count, monthly rent per bed (ZAR), academic occupancy months (1–12), and operating expense ratio (0–100%) to compute indicative PBSA bed yield.',
      missingFields,
      disclaimer: PBSA_NSFAS_DISCLAIMER,
      residentialRatesCase: null,
      commercialRatesCase: null,
      nsfasComparison: null,
      capRateSensitivity: [],
    };
  }

  const bedCount = input.bedCount as number;
  const monthlyRentPerBedZar = input.monthlyRentPerBedZar as number;
  const academicMonths = input.academicMonths as number;
  const operatingExpenseRatioPct = input.operatingExpenseRatioPct as number;

  const fixedCosts =
    typeof input.annualFixedOperatingCostsZar === 'number' &&
    Number.isFinite(input.annualFixedOperatingCostsZar) &&
    input.annualFixedOperatingCostsZar > 0
      ? Math.round(input.annualFixedOperatingCostsZar)
      : 0;

  const annualRentPerBedZar = Math.round(monthlyRentPerBedZar * academicMonths);
  const grossAcademicRevenueZar = Math.round(bedCount * monthlyRentPerBedZar * academicMonths);
  const variableOperatingExpensesZar = Math.round(
    grossAcademicRevenueZar * (operatingExpenseRatioPct / 100)
  );
  const totalOperatingExpensesExRatesZar = variableOperatingExpensesZar + fixedCosts;

  const ratesDelta = computeStrRatesReclassificationDelta(input.marketValueZar);
  const resAnnualRates = ratesDelta.fy2026_27.residential.annualRatesZar;
  const resMonthlyRates = ratesDelta.fy2026_27.residential.monthlyRatesZar;
  const comAnnualRates = ratesDelta.fy2026_27.commercial.annualRatesZar;
  const comMonthlyRates = ratesDelta.fy2026_27.commercial.monthlyRatesZar;

  const resNoi = grossAcademicRevenueZar - totalOperatingExpensesExRatesZar - resAnnualRates;
  const comNoi = grossAcademicRevenueZar - totalOperatingExpensesExRatesZar - comAnnualRates;

  const residentialRatesCase: PbsaYieldScenarioResult = {
    ratingCategory: 'residential',
    annualMunicipalRatesZar: resAnnualRates,
    monthlyMunicipalRatesZar: resMonthlyRates,
    netOperatingIncomeZar: resNoi,
    perBedNetAnnualIncomeZar: Math.round(resNoi / bedCount),
    perBedNetMonthlyIncomeZar: Math.round(resNoi / (bedCount * 12)),
    impliedCapRatePct:
      input.marketValueZar > 0
        ? Number(((resNoi / input.marketValueZar) * 100).toFixed(2))
        : null,
  };

  const commercialRatesCase: PbsaYieldScenarioResult = {
    ratingCategory: 'commercial',
    annualMunicipalRatesZar: comAnnualRates,
    monthlyMunicipalRatesZar: comMonthlyRates,
    netOperatingIncomeZar: comNoi,
    perBedNetAnnualIncomeZar: Math.round(comNoi / bedCount),
    perBedNetMonthlyIncomeZar: Math.round(comNoi / (bedCount * 12)),
    impliedCapRatePct:
      input.marketValueZar > 0
        ? Number(((comNoi / input.marketValueZar) * 100).toFixed(2))
        : null,
  };

  const nsfasComparison: PbsaNsfasComparison =
    typeof input.nsfasAnnualCapZar === 'number' &&
    Number.isFinite(input.nsfasAnnualCapZar) &&
    input.nsfasAnnualCapZar > 0
      ? (() => {
          const configuredCapZar = Math.round(input.nsfasAnnualCapZar);
          const variancePerBedZar = annualRentPerBedZar - configuredCapZar;
          const variancePct = Number(((variancePerBedZar / configuredCapZar) * 100).toFixed(1));
          const cappedPerBed = Math.min(annualRentPerBedZar, configuredCapZar);
          return {
            status: 'CONFIGURED',
            configuredCapZar,
            annualRentPerBedZar,
            variancePerBedZar,
            variancePct,
            withinCap: annualRentPerBedZar <= configuredCapZar,
            cappedGrossAcademicRevenueZar: Math.round(cappedPerBed * bedCount),
          };
        })()
      : {
          status: 'UNCONFIGURED',
          configuredCapZar: null,
          annualRentPerBedZar,
          variancePerBedZar: null,
          variancePct: null,
          withinCap: null,
          cappedGrossAcademicRevenueZar: null,
        };

  const capRateSensitivity: PbsaCapRateSensitivityRow[] = CAP_RATE_SENSITIVITY_BANDS.map(
    (capRatePct) => {
      const rate = capRatePct / 100;
      const impliedAssetValueResidentialZar = Math.round(resNoi / rate);
      const impliedAssetValueCommercialZar = Math.round(comNoi / rate);
      return {
        capRatePct,
        impliedAssetValueResidentialZar,
        impliedAssetValueCommercialZar,
        impliedValuePerBedCommercialZar: Math.round(impliedAssetValueCommercialZar / bedCount),
      };
    }
  );

  return {
    status: 'COMPUTED',
    isIndicativeUserAssumption: true,
    disclaimer: PBSA_NSFAS_DISCLAIMER,
    marketValueZar: input.marketValueZar,
    bedCount,
    monthlyRentPerBedZar,
    academicMonths,
    operatingExpenseRatioPct,
    annualRentPerBedZar,
    grossAcademicRevenueZar,
    variableOperatingExpensesZar,
    annualFixedOperatingCostsZar: fixedCosts,
    totalOperatingExpensesExRatesZar,
    ratesDelta,
    residentialRatesCase,
    commercialRatesCase,
    annualNetIncomeImpactZar: resNoi - comNoi,
    nsfasComparison,
    capRateSensitivity,
  };
}
