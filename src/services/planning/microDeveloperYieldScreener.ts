/**
 * ============================================================
 * FILE: src/services/planning/microDeveloperYieldScreener.ts
 * PURPOSE:
 *   Deterministic client-side Small-Scale Rental Unit (SSRU) and
 *   PT1/PT2 micro-developer yield screening engine for City of
 *   Cape Town SR1, SR2, and GR1-GR6 residential erven.
 *
 * RESPONSIBILITIES:
 *   - Delegate bulk envelopes, coverage ceilings, and setbacks to
 *     DevelopmentRightsService.evaluateDevelopmentRights
 *   - Compute indicative SSRU unit capacity across SR1, SR2, and GR1-GR6
 *   - Delegate DMS Table 13 (Item 137) parking quotas and PT1/PT2 bay
 *     relief to calculateDmsParkingRequirement (dmsParkingRequirement.ts)
 *   - Delegate six-service FY 2025/26 MPBL Item 139 Development Charges
 *     and ssruOrAffordableExemption rebates to DevelopmentChargesService.estimate
 *   - Compute editable client-side rental yield pro-forma (gross yield,
 *     net yield, payback years) with zero Annexure 6 fixed utility charges
 *     while ANNEXURE6_FIXED_UTILITIES_VERIFIED is false
 *   - Surface compliance guardrails aligned with complianceFlags.ts
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service consumed by MicroDeveloperScreenerPanel (/micro-developer)
 *   and covered by unit tests.
 *
 * KEY ELEMENTS:
 *   - MicroDeveloperScreenerInput, MicroDeveloperScreenerResult
 *   - evaluateMicroDeveloperYield()
 *   - DEFAULT_MICRO_DEVELOPER_INPUT
 *   - SSRU_NET_TO_GROSS_EFFICIENCY, ESTIMATED_PARKING_BAY_CAPEX_ZAR
 *
 * DEPENDENCIES:
 *   - @/services/planning/DevelopmentRightsService
 *   - @/services/permitwise/dmsParkingRequirement
 *   - @/services/planning/DevelopmentChargesService
 *   - @/config/complianceFlags
 *   - @/utils/microDeveloperScreenerUrl
 *
 * DATA FLOW:
 *   Input: MicroDeveloperScreenerInput (zone, erfAreaSqm, existingGfaSqm,
 *          parkingZone, averageUnitSizeSqm, existingUnits, buildCostPerSqmZar,
 *          monthlyRentPerUnitZar, operatingExpenseRatioPct, ssruOrAffordableExemption)
 *   Output: MicroDeveloperScreenerResult (envelope, capacity, parking, dcEstimate,
 *           proForma, compliance)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Switched parking calculation import from OpportunityScoringService
 *     to zero-GIS @/services/permitwise/dmsParkingRequirement to eliminate unused
 *     GIS chunks (vendor-turf, cctOpenDataClient) from /micro-developer.
 *   - 2026-12-31: Created for public /micro-developer SSRU & PT1/PT2 yield screener.
 *
 * AI AGENT NOTES:
 *   - Respect ANNEXURE6_FIXED_UTILITIES_VERIFIED = false: never include unverified
 *     Annexure 6 fixed utility charges in operating expenses or pro-forma totals.
 *   - Respect WD_STAT_01_NO_PI_CLEARED = false: keep outputs explicitly indicative.
 *   - Do not present indicative SSRU counts or DC rebates as municipal approval.
 * ============================================================
 */

import {
  ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import {
  DevelopmentRightsService,
  type DevelopmentRightsResult,
} from '@/services/planning/DevelopmentRightsService';
import {
  DevelopmentChargesService,
  inferDcLandUseFromZoning,
} from '@/services/planning/DevelopmentChargesService';
import {
  calculateDmsParkingRequirement,
  type ParkingZone,
} from '@/services/permitwise/dmsParkingRequirement';
import type { DevelopmentChargesEstimate } from '@/types/planning';
import {
  MAX_SSRU_UNIT_SIZE_SQM,
  MIN_SSRU_UNIT_SIZE_SQM,
  isGeneralResidentialZone,
  type MicroDeveloperZone,
} from '@/utils/microDeveloperScreenerUrl';

/** Net-to-gross efficiency factor (15% circulation, stairs, and external walls). */
export const SSRU_NET_TO_GROSS_EFFICIENCY = 0.85;

/** Indicative Cape Town surface/structured parking bay construction allowance (ZAR/bay). */
export const ESTIMATED_PARKING_BAY_CAPEX_ZAR = 85_000;

export interface MicroDeveloperScreenerInput {
  zoningCode: MicroDeveloperZone;
  erfAreaSqm: number;
  existingGfaSqm?: number;
  existingUnits?: number;
  parkingZone: ParkingZone;
  averageUnitSizeSqm?: number;
  buildCostPerSqmZar?: number;
  monthlyRentPerUnitZar?: number;
  operatingExpenseRatioPct?: number;
  ssruOrAffordableExemption?: boolean;
}

export const DEFAULT_MICRO_DEVELOPER_INPUT: Readonly<Required<MicroDeveloperScreenerInput>> = {
  zoningCode: 'GR2',
  erfAreaSqm: 500,
  existingGfaSqm: 0,
  existingUnits: 0,
  parkingZone: 'PT2',
  averageUnitSizeSqm: 35,
  buildCostPerSqmZar: 12_500,
  monthlyRentPerUnitZar: 5_500,
  operatingExpenseRatioPct: 25,
  ssruOrAffordableExemption: true,
};

export interface MicroDeveloperCapacitySummary {
  zoningCode: MicroDeveloperZone;
  isGeneralResidential: boolean;
  erfAreaSqm: number;
  maxCoverageSqm: number;
  coveragePct: number;
  maxPermissibleGfaSqm: number;
  existingGfaSqm: number;
  availableAdditionalGfaSqm: number;
  netUsableAdditionalGfaSqm: number;
  averageUnitSizeSqm: number;
  existingUnits: number;
  indicativeNewUnits: number;
  totalProposedUnits: number;
  plannedBuildGfaSqm: number;
  setbacks: DevelopmentRightsResult['setbacks'];
  dmsScheduleVersion?: string;
  pathwayAdvisory: string;
}

export interface MicroDeveloperParkingSummary {
  parkingZone: ParkingZone;
  landUseBasis: 'flats' | 'dwelling_house_and_second_dwelling';
  standardBayRequirement: number;
  effectiveBayRequirement: number;
  baysSaved: number;
  reliefFactor: number;
  estimatedParkingCapexSavedZar: number;
  citation: string;
}

export interface MicroDeveloperYieldProForma {
  buildCostPerSqmZar: number;
  monthlyRentPerUnitZar: number;
  operatingExpenseRatioPct: number;
  constructionCostZar: number;
  netDevelopmentChargesExclVatZar: number;
  netDevelopmentChargesInclVatZar: number;
  ssruDcSavingsInclVatZar: number;
  totalProjectCapexZar: number;
  grossAnnualRentZar: number;
  annualOperatingExpensesZar: number;
  netAnnualOperatingIncomeZar: number;
  grossYieldPct: number;
  netYieldPct: number;
  paybackYears: number | null;
  paybackYearsWithoutSsruRebate: number | null;
  includesAnnexure6FixedUtilities: boolean;
}

export interface MicroDeveloperComplianceGuardrails {
  annexure6FixedUtilitiesVerified: boolean;
  annexure6ExclusionNotice: string;
  wdStat01NoPiCleared: boolean;
  indicativeStatutoryDisclaimer: string;
}

export interface MicroDeveloperScreenerResult {
  capacity: MicroDeveloperCapacitySummary;
  parking: MicroDeveloperParkingSummary;
  dcEstimate: DevelopmentChargesEstimate;
  proForma: MicroDeveloperYieldProForma;
  compliance: MicroDeveloperComplianceGuardrails;
}

function clampNonNegative(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function toDevelopmentRightsParkingZone(zone: ParkingZone): 'Standard' | 'PT1' | 'PT2' {
  if (zone === 'PT1') return 'PT1';
  if (zone === 'PT2') return 'PT2';
  return 'Standard';
}

/**
 * Evaluates indicative SSRU capacity, DMS Table 13 PT1/PT2 parking relief,
 * six-service FY 2025/26 MPBL Item 139 Development Charges, and client-side
 * rental yield payback for City of Cape Town SR1, SR2, and GR1-GR6 erven.
 */
export function evaluateMicroDeveloperYield(
  input: MicroDeveloperScreenerInput
): MicroDeveloperScreenerResult {
  const zoningCode = input.zoningCode;
  const isGr = isGeneralResidentialZone(zoningCode);
  const parkingZone: ParkingZone = input.parkingZone ?? 'STANDARD';

  const erfAreaSqm = Math.round(clampNonNegative(input.erfAreaSqm, 0));
  const existingGfaSqm = Math.round(
    clampNonNegative(input.existingGfaSqm, DEFAULT_MICRO_DEVELOPER_INPUT.existingGfaSqm)
  );
  const existingUnits = Math.round(
    clampNonNegative(input.existingUnits, isGr ? 0 : 1)
  );
  const rawUnitSize = clampNonNegative(
    input.averageUnitSizeSqm,
    DEFAULT_MICRO_DEVELOPER_INPUT.averageUnitSizeSqm
  );
  const averageUnitSizeSqm = Math.round(
    Math.min(MAX_SSRU_UNIT_SIZE_SQM, Math.max(MIN_SSRU_UNIT_SIZE_SQM, rawUnitSize))
  );

  const buildCostPerSqmZar = Math.round(
    clampNonNegative(input.buildCostPerSqmZar, DEFAULT_MICRO_DEVELOPER_INPUT.buildCostPerSqmZar)
  );
  const monthlyRentPerUnitZar = Math.round(
    clampNonNegative(
      input.monthlyRentPerUnitZar,
      DEFAULT_MICRO_DEVELOPER_INPUT.monthlyRentPerUnitZar
    )
  );
  const operatingExpenseRatioPct = Math.min(
    100,
    roundTo(
      clampNonNegative(
        input.operatingExpenseRatioPct,
        DEFAULT_MICRO_DEVELOPER_INPUT.operatingExpenseRatioPct
      ),
      1
    )
  );
  const ssruOrAffordableExemption =
    input.ssruOrAffordableExemption ?? DEFAULT_MICRO_DEVELOPER_INPUT.ssruOrAffordableExemption;

  // 1. Resolve DMS 2015 bulk envelope & setbacks via DevelopmentRightsService
  const devRights = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode,
    erfAreaSqm,
    existingGfaSqm: existingGfaSqm > 0 ? existingGfaSqm : undefined,
    parkingZone: toDevelopmentRightsParkingZone(parkingZone),
  });

  const availableAdditionalGfaSqm = Math.max(0, devRights.maxGfaSqm - existingGfaSqm);
  const netUsableAdditionalGfaSqm = Math.round(
    availableAdditionalGfaSqm * SSRU_NET_TO_GROSS_EFFICIENCY
  );
  const indicativeNewUnits =
    erfAreaSqm > 0 && netUsableAdditionalGfaSqm >= averageUnitSizeSqm
      ? Math.floor(netUsableAdditionalGfaSqm / averageUnitSizeSqm)
      : 0;
  const totalProposedUnits = existingUnits + indicativeNewUnits;
  const plannedBuildGfaSqm =
    indicativeNewUnits > 0
      ? Math.min(
          availableAdditionalGfaSqm,
          Math.round((indicativeNewUnits * averageUnitSizeSqm) / SSRU_NET_TO_GROSS_EFFICIENCY)
        )
      : 0;

  const pathwayAdvisory = isGr
    ? `${zoningCode} General Residential permits multi-unit flats and small-scale rental development within the DMS floor-factor and coverage envelope, subject to building plan approval and municipal bulk service checks.`
    : `${zoningCode} Single Residential grants one automatic second dwelling (up to 120m²) under MPBL §35. Multi-unit Small-Scale Rental Units (SSRUs) beyond one second dwelling require applicable municipal overlay/departure or building plan approval.`;

  const capacity: MicroDeveloperCapacitySummary = {
    zoningCode,
    isGeneralResidential: isGr,
    erfAreaSqm,
    maxCoverageSqm: devRights.maxCoverageSqm,
    coveragePct: devRights.coveragePct,
    maxPermissibleGfaSqm: devRights.maxGfaSqm,
    existingGfaSqm,
    availableAdditionalGfaSqm,
    netUsableAdditionalGfaSqm,
    averageUnitSizeSqm,
    existingUnits,
    indicativeNewUnits,
    totalProposedUnits,
    plannedBuildGfaSqm,
    setbacks: devRights.setbacks,
    dmsScheduleVersion: devRights.dmsScheduleVersion,
    pathwayAdvisory,
  };

  // 2. Calculate DMS Table 13 parking quotas & PT1/PT2 relief via dmsParkingRequirement
  let parking: MicroDeveloperParkingSummary;
  if (totalProposedUnits === 0) {
    parking = {
      parkingZone,
      landUseBasis: isGr ? 'flats' : 'dwelling_house_and_second_dwelling',
      standardBayRequirement: 0,
      effectiveBayRequirement: 0,
      baysSaved: 0,
      reliefFactor: parkingZone === 'PT2' ? 0 : 1,
      estimatedParkingCapexSavedZar: 0,
      citation: 'DMS Table 13 (Item 137): Enter a positive erf area and unit configuration to evaluate parking quotas.',
    };
  } else if (isGr || totalProposedUnits > 2) {
    // calculateDmsParkingRequirement derives flat unit count as Math.max(1, Math.floor(maxPermissibleGfaSqm / 80))
    const calibratedFlatsGfa = Math.max(80, totalProposedUnits * 80);
    const dmsParking = calculateDmsParkingRequirement(
      'flats',
      erfAreaSqm,
      calibratedFlatsGfa,
      parkingZone
    );
    const baysSaved = Math.max(
      0,
      dmsParking.standardBayRequirement - dmsParking.effectiveBayRequirement
    );
    parking = {
      parkingZone,
      landUseBasis: 'flats',
      standardBayRequirement: dmsParking.standardBayRequirement,
      effectiveBayRequirement: dmsParking.effectiveBayRequirement,
      baysSaved,
      reliefFactor: dmsParking.reliefFactor,
      estimatedParkingCapexSavedZar: baysSaved * ESTIMATED_PARKING_BAY_CAPEX_ZAR,
      citation: dmsParking.citation,
    };
  } else {
    const mainParking = calculateDmsParkingRequirement(
      'dwelling_house',
      erfAreaSqm,
      devRights.maxGfaSqm,
      parkingZone
    );
    const hasSecondUnit = totalProposedUnits >= 2;
    const secondParking = hasSecondUnit
      ? calculateDmsParkingRequirement(
          'second_dwelling',
          erfAreaSqm,
          devRights.maxGfaSqm,
          parkingZone
        )
      : null;

    const standardBayRequirement =
      mainParking.standardBayRequirement + (secondParking?.standardBayRequirement ?? 0);
    const effectiveBayRequirement =
      mainParking.effectiveBayRequirement + (secondParking?.effectiveBayRequirement ?? 0);
    const baysSaved = Math.max(0, standardBayRequirement - effectiveBayRequirement);
    const reliefFactor =
      standardBayRequirement > 0
        ? roundTo(effectiveBayRequirement / standardBayRequirement, 2)
        : 1;

    parking = {
      parkingZone,
      landUseBasis: 'dwelling_house_and_second_dwelling',
      standardBayRequirement,
      effectiveBayRequirement,
      baysSaved,
      reliefFactor,
      estimatedParkingCapexSavedZar: baysSaved * ESTIMATED_PARKING_BAY_CAPEX_ZAR,
      citation: secondParking
        ? `${mainParking.citation} ${secondParking.citation}`
        : mainParking.citation,
    };
  }

  // 3. Calculate six-service FY 2025/26 MPBL Item 139 Development Charges & SSRU rebate
  const landUseCategory = inferDcLandUseFromZoning(zoningCode);
  const dcEstimate = DevelopmentChargesService.estimate({
    landUseCategory,
    baselineUnits: existingUnits,
    proposedUnits: totalProposedUnits,
    ssruOrAffordableExemption,
  });

  // Compute unexempted DC total (incl. VAT) to quantify SSRU rebate impact on payback
  const unexemptedDcEstimate = ssruOrAffordableExemption
    ? DevelopmentChargesService.estimate({
        landUseCategory,
        baselineUnits: existingUnits,
        proposedUnits: totalProposedUnits,
        ssruOrAffordableExemption: false,
      })
    : dcEstimate;

  // 4. Client-side Rental Yield Pro-Forma (strictly excluding unverified Annexure 6 fixed utilities)
  const constructionCostZar = Math.round(plannedBuildGfaSqm * buildCostPerSqmZar);
  const netDevelopmentChargesExclVatZar = dcEstimate.netPayableZar;
  const netDevelopmentChargesInclVatZar = dcEstimate.netPayableInclVatZar;
  const ssruDcSavingsInclVatZar = roundTo(
    Math.max(0, unexemptedDcEstimate.netPayableInclVatZar - dcEstimate.netPayableInclVatZar),
    2
  );
  const totalProjectCapexZar = roundTo(constructionCostZar + netDevelopmentChargesInclVatZar, 2);

  const grossAnnualRentZar = Math.round(indicativeNewUnits * monthlyRentPerUnitZar * 12);
  // Annexure 6 fixed utility charges are excluded while ANNEXURE6_FIXED_UTILITIES_VERIFIED === false
  const annualOperatingExpensesZar = Math.round(
    grossAnnualRentZar * (operatingExpenseRatioPct / 100)
  );
  const netAnnualOperatingIncomeZar = Math.max(0, grossAnnualRentZar - annualOperatingExpensesZar);

  const grossYieldPct =
    totalProjectCapexZar > 0 ? roundTo((grossAnnualRentZar / totalProjectCapexZar) * 100, 2) : 0;
  const netYieldPct =
    totalProjectCapexZar > 0
      ? roundTo((netAnnualOperatingIncomeZar / totalProjectCapexZar) * 100, 2)
      : 0;

  const paybackYears =
    netAnnualOperatingIncomeZar > 0 && totalProjectCapexZar > 0
      ? roundTo(totalProjectCapexZar / netAnnualOperatingIncomeZar, 1)
      : null;

  const unexemptedCapexZar = roundTo(
    constructionCostZar + unexemptedDcEstimate.netPayableInclVatZar,
    2
  );
  const paybackYearsWithoutSsruRebate =
    netAnnualOperatingIncomeZar > 0 && unexemptedCapexZar > 0
      ? roundTo(unexemptedCapexZar / netAnnualOperatingIncomeZar, 1)
      : null;

  const proForma: MicroDeveloperYieldProForma = {
    buildCostPerSqmZar,
    monthlyRentPerUnitZar,
    operatingExpenseRatioPct,
    constructionCostZar,
    netDevelopmentChargesExclVatZar,
    netDevelopmentChargesInclVatZar,
    ssruDcSavingsInclVatZar,
    totalProjectCapexZar,
    grossAnnualRentZar,
    annualOperatingExpensesZar,
    netAnnualOperatingIncomeZar,
    grossYieldPct,
    netYieldPct,
    paybackYears,
    paybackYearsWithoutSsruRebate,
    includesAnnexure6FixedUtilities: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  };

  const compliance: MicroDeveloperComplianceGuardrails = {
    annexure6FixedUtilitiesVerified: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
    annexure6ExclusionNotice:
      'Unverified City of Cape Town Annexure 6 fixed utility availability charges are excluded from operating expense projections until primary tariff verification is complete.',
    wdStat01NoPiCleared: WD_STAT_01_NO_PI_CLEARED,
    indicativeStatutoryDisclaimer:
      'Indicative planning and financial screening only — SSRU unit counts, PT1/PT2 parking reductions, MPBL Item 139 Development Charge rebates, and rental yield estimates do not constitute municipal approval, a zoning certificate, a formal civil engineering assessment, or financial advice.',
  };

  return {
    capacity,
    parking,
    dcEstimate,
    proForma,
    compliance,
  };
}
