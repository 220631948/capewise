/**
 * ============================================================
 * FILE: src/services/feasibility/developmentFeasibilityEngine.ts
 * PURPOSE:
 *   Pure deterministic South African Rand (ZAR) property development
 *   feasibility engine computing Gross Development Value (GDV) from
 *   editable use-mix rates, full development cost stacks (including
 *   PT1/PT2 parking capex relief and versioned editable CoCT Development
 *   Charges), holding-period statutory municipal rates via
 *   SpatialComputationService.coctFY2025(), Residual Land Value (RLV),
 *   Development Margin, Return on Cost, stabilized Yield-on-Cost,
 *   Equity Multiple, Newton-Raphson IRR, and a 3x3 sensitivity matrix.
 *
 * RESPONSIBILITIES:
 *   - Compute GDV and stabilized annual NOI from editable use-mix sales
 *     or capitalized rental rates per square meter
 *   - Quantify structured/basement parking capex and PT1/PT2 savings via
 *     OpportunityScoringService.calculateParkingRelief
 *   - Quantify City of Cape Town Development Charges by engineering
 *     service class using versioned, user-editable advisory tariff tables
 *   - Compute holding-period municipal property rates exclusively through
 *     SpatialComputationService.coctFY2025()
 *   - Derive Residual Land Value from target margin on GDV or target
 *     profit on cost, plus Development Margin, Return on Cost, Yield-on-Cost,
 *     Equity Multiple, and Newton-Raphson IRR with convergence guards
 *   - Compute a 3x3 sensitivity matrix across construction cost and GDV
 *     rate shocks (-10%, Base, +10%)
 *
 * ARCHITECTURE ROLE:
 *   Pure domain calculation service consumed by DevelopmentProformaPanel,
 *   SiteAssemblyStudio, ParcelPlanningTab, and proformaExportService.
 *
 * KEY ELEMENTS:
 *   - DevelopmentFeasibilityEngine.evaluate(input)
 *   - DevelopmentFeasibilityEngine.solveNewtonRaphsonIrr(cashFlows, periodsPerYear)
 *   - DevelopmentFeasibilityEngine.runSensitivityMatrix(input)
 *   - createDefaultFeasibilityInput(params)
 *   - COCT_DC_TARIFF_SCHEDULE_ADVISORY
 *
 * DEPENDENCIES:
 *   - @/services/SpatialComputationService (SpatialComputationService.coctFY2025)
 *   - @/services/permitwise/OpportunityScoringService (OpportunityScoringService.calculateParkingRelief)
 *   - @/services/dossierStatutoryConstants (DOSSIER_STATUTORY_DISCLAIMER)
 *
 * DATA FLOW:
 *   Input:  DevelopmentFeasibilityInput (site/bulk metrics, use-mix, cost, DC, finance assumptions)
 *   Output: DevelopmentFeasibilityResult (GDV, cost stack, RLV, returns, IRR, 3x3 sensitivity)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial deterministic ZAR RLV & IRR proforma engine.
 *
 * AI AGENT NOTES:
 *   - Never hardcode municipal property rate factors; delegate exclusively
 *     to SpatialComputationService.coctFY2025().
 *   - Keep CoCT Development Charge tariffs strictly advisory and user-editable
 *     with explicit provenance while commercial clearance is pending.
 * ============================================================
 */

import { SpatialComputationService } from '@/services/SpatialComputationService';
import {
  OpportunityScoringService,
  type ParkingZone,
  type ProposedLandUseClass,
} from '@/services/permitwise/OpportunityScoringService';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';

export type GdvValuationMode = 'sales' | 'rental_income';
export type TargetProfitMode = 'margin_on_gdv' | 'profit_on_cost';

export type CoctDevelopmentChargeClassId =
  | 'roads_transport'
  | 'water'
  | 'sanitation'
  | 'stormwater'
  | 'solid_waste'
  | 'electricity';

export interface CoctDevelopmentChargeTariffLine {
  classId: CoctDevelopmentChargeClassId;
  label: string;
  ratePerSqmZar: number;
  unitBasis: string;
}

export interface CoctDevelopmentChargeSchedule {
  version: string;
  effectivePeriod: string;
  provenance: 'ADVISORY_EDITABLE_TABLE';
  commercialClearanceApproved: false;
  citation: string;
  classes: CoctDevelopmentChargeTariffLine[];
}

export interface DevelopmentUseMixItem {
  category: string;
  allocationPercent: number;
  /** Sale price per square meter (ZAR/m2) used in 'sales' mode. */
  salesRatePerSqmZar: number;
  /** Gross monthly rental per square meter (ZAR/m2/month) used for NOI & Yield-on-Cost. */
  monthlyRentalPerSqmZar: number;
  /** Operating expense ratio as a percentage of gross rental income (e.g. 22 = 22%). */
  opexRatioPercent: number;
  /** Exit capitalization rate (%) used to capitalize NOI in 'rental_income' mode. */
  exitCapRatePercent: number;
}

export interface DevelopmentFeasibilityInput {
  /** Combined or single-parcel land extent in square meters. */
  siteAreaSqm: number;
  /** Permissible or proposed Gross Lettable / Floor Area in square meters. */
  permissibleGlaSqm: number;
  /** Existing As-Is GLA in square meters used to compute incremental DC-liable GLA (optional, defaults to 0). */
  existingGlaSqm?: number;
  /** Zoning code for statutory holding rates lookup via coctFY2025(). */
  zoningCode: string;
  /** Estimated residential units (informational / pre-populated from bulk engine). */
  estimatedUnits?: number;
  /** Municipal valuation or asking land price used for holding-period municipal rates & surplus comparison. */
  existingMunicipalValuationZar: number;
  /** Optional explicit asking land price (ZAR). When omitted, return metrics evaluate at derived RLV (clamped >= 0). */
  askingLandPriceZar?: number | null;
  /** Valuation methodology for GDV derivation. */
  valuationMode: GdvValuationMode;
  /** Editable use-mix allocations and pricing/rental rates. */
  useMix: DevelopmentUseMixItem[];
  /** Base hard construction cost per square meter of GLA (ZAR/m2). */
  constructionCostPerSqmZar: number;
  /** Public transport parking zone (STANDARD, PT1, PT2). */
  parkingZone: ParkingZone;
  /** Primary land use class for DMS Table 13 parking relief lookup. */
  proposedLandUseClass: ProposedLandUseClass;
  /** Optional distance to transit stop in meters (for OpportunityScoringService). */
  transitDistanceM?: number;
  /** Cost per structured or basement parking bay (ZAR/bay). */
  parkingBayCostZar: number;
  /** Professional fees (% of hard construction + parking capex). */
  professionalFeesPercent: number;
  /** Construction cost escalation (% of hard construction + parking capex). */
  escalationPercent: number;
  /** Construction contingency (% of hard construction + parking capex). */
  contingencyPercent: number;
  /** Marketing & sales brokerage commission (% of GDV). */
  marketingSalesPercent: number;
  /** Pre-construction & rezoning approval holding duration (months). */
  preConstructionMonths: number;
  /** Active construction period (months). */
  constructionMonths: number;
  /** Post-completion sales / lease-up absorption period (months). */
  salesAbsorptionMonths: number;
  /** Debt funding ratio (% of total non-land + land development cost, 0-90). */
  debtLtvPercent: number;
  /** Annual senior development debt interest rate (% p.a., e.g. 11.75). */
  debtInterestRatePercent: number;
  /** Target profit basis for Residual Land Value derivation. */
  targetProfitMode: TargetProfitMode;
  /** Target developer margin on GDV (%) or target profit on cost (%). */
  targetProfitPercent: number;
  /** Editable CoCT Development Charges schedule (defaults to COCT_DC_TARIFF_SCHEDULE_ADVISORY). */
  dcSchedule?: CoctDevelopmentChargeSchedule;
}

export interface UseMixValuationBreakdown {
  category: string;
  allocationPercent: number;
  allocatedGlaSqm: number;
  salesRatePerSqmZar: number;
  monthlyRentalPerSqmZar: number;
  grossSalesValueZar: number;
  annualStabilizedNoiZar: number;
  capitalizedRentalValueZar: number;
  effectiveGdvZar: number;
}

export interface CoctDevelopmentChargeBreakdownItem {
  classId: CoctDevelopmentChargeClassId;
  label: string;
  ratePerSqmZar: number;
  chargeableGlaSqm: number;
  chargeZar: number;
  unitBasis: string;
}

export interface CoctDevelopmentChargeSummary {
  version: string;
  effectivePeriod: string;
  provenance: 'ADVISORY_EDITABLE_TABLE';
  commercialClearanceApproved: false;
  citation: string;
  chargeableGlaSqm: number;
  totalDevelopmentChargesZar: number;
  breakdown: CoctDevelopmentChargeBreakdownItem[];
}

export interface ParkingCapexReliefSummary {
  parkingZone: ParkingZone;
  proposedLandUseClass: ProposedLandUseClass;
  standardBayRequirement: number;
  effectiveBayRequirement: number;
  baysSaved: number;
  reliefFactor: number;
  costPerBayZar: number;
  standardParkingCapexZar: number;
  effectiveParkingCapexZar: number;
  parkingReliefSavingsZar: number;
  citation: string;
}

export interface DevelopmentCostStack {
  baseConstructionCapexZar: number;
  parkingCapexZar: number;
  hardConstructionSubtotalZar: number;
  professionalFeesZar: number;
  escalationZar: number;
  contingencyZar: number;
  coctDevelopmentChargesZar: number;
  holdingMunicipalRatesZar: number;
  monthlyMunicipalRatesZar: number;
  totalHoldingMonths: number;
  marketingAndSalesZar: number;
  financeInterestZar: number;
  totalNonLandDevelopmentCostZar: number;
  landCostBasisZar: number;
  totalDevelopmentCostZar: number;
}

export interface DevelopmentFeasibilityMetrics {
  grossDevelopmentValueZar: number;
  blendedGdvRatePerSqmZar: number;
  annualStabilizedNoiZar: number;
  targetDeveloperProfitZar: number;
  residualLandValueZar: number;
  residualLandValuePerSqmZar: number;
  askingLandPriceZar: number | null;
  landBidSurplusZar: number | null;
  netDevelopmentProfitZar: number;
  developmentMarginPercent: number;
  returnOnCostPercent: number;
  yieldOnCostPercent: number;
  equityInvestedZar: number;
  debtDrawnZar: number;
  equityMultiple: number | null;
  annualizedIrrPercent: number | null;
  quarterlyCashFlowsZar: number[];
  isFeasibleAtTarget: boolean;
}

export interface DevelopmentSensitivityCell {
  costShockPercent: number;
  gdvShockPercent: number;
  adjustedConstructionCostPerSqmZar: number;
  adjustedGdvZar: number;
  residualLandValueZar: number;
  developmentMarginPercent: number;
  returnOnCostPercent: number;
  yieldOnCostPercent: number;
  annualizedIrrPercent: number | null;
}

export interface DevelopmentSensitivityMatrix {
  costShocksPercent: readonly [number, number, number];
  gdvShocksPercent: readonly [number, number, number];
  cells: DevelopmentSensitivityCell[];
}

export interface DevelopmentFeasibilityResult {
  inputs: DevelopmentFeasibilityInput;
  useMixBreakdown: UseMixValuationBreakdown[];
  parkingRelief: ParkingCapexReliefSummary;
  developmentCharges: CoctDevelopmentChargeSummary;
  costStack: DevelopmentCostStack;
  metrics: DevelopmentFeasibilityMetrics;
  sensitivity: DevelopmentSensitivityMatrix;
  provenance: 'MODELLED_ADVISORY';
  statutoryDisclaimer: string;
}

/**
 * Versioned advisory CoCT Development Charges schedule by engineering service class.
 * User-editable in the UI; never scraped from web1.capetown.gov.za while
 * COCT_COMMERCIAL_CLEARANCE_APPROVED=false.
 */
export const COCT_DC_TARIFF_SCHEDULE_ADVISORY: CoctDevelopmentChargeSchedule = {
  version: 'coct-dc-advisory-fy2025-v1',
  effectivePeriod: 'FY2025/26 Advisory Editable Schedule',
  provenance: 'ADVISORY_EDITABLE_TABLE',
  commercialClearanceApproved: false,
  citation:
    'Advisory editable CoCT Development Charges Policy (2020) engineering service classes. Confirm exact erf-specific DC assessment with CoCT Urban Mobility and Water & Sanitation before land commitment.',
  classes: [
    {
      classId: 'roads_transport',
      label: 'Roads & Public Transport',
      ratePerSqmZar: 420,
      unitBasis: 'ZAR / incremental m2 GLA',
    },
    {
      classId: 'water',
      label: 'Bulk Water Reticulation',
      ratePerSqmZar: 185,
      unitBasis: 'ZAR / incremental m2 GLA',
    },
    {
      classId: 'sanitation',
      label: 'Sanitation & Wastewater',
      ratePerSqmZar: 210,
      unitBasis: 'ZAR / incremental m2 GLA',
    },
    {
      classId: 'stormwater',
      label: 'Stormwater Management',
      ratePerSqmZar: 95,
      unitBasis: 'ZAR / incremental m2 GLA',
    },
    {
      classId: 'solid_waste',
      label: 'Solid Waste Infrastructure',
      ratePerSqmZar: 65,
      unitBasis: 'ZAR / incremental m2 GLA',
    },
    {
      classId: 'electricity',
      label: 'Electrical Grid Contribution',
      ratePerSqmZar: 240,
      unitBasis: 'ZAR / incremental m2 GLA',
    },
  ],
};

export interface DefaultFeasibilityInputParams {
  siteAreaSqm: number;
  permissibleGlaSqm: number;
  existingGlaSqm?: number;
  zoningCode?: string;
  estimatedUnits?: number;
  existingMunicipalValuationZar?: number;
  askingLandPriceZar?: number | null;
  parkingZone?: ParkingZone;
}

function inferDefaultLandUseClass(zoningCode: string): ProposedLandUseClass {
  const code = zoningCode.toUpperCase();
  if (code.startsWith('GI') || code.startsWith('IND')) return 'industry';
  if (code.startsWith('GB') || code.startsWith('LB')) return 'office';
  if (code.startsWith('SR')) return 'dwelling_house';
  return 'flats';
}

function createDefaultUseMix(zoningCode: string): DevelopmentUseMixItem[] {
  const code = zoningCode.toUpperCase();
  if (code.startsWith('GB') || code.startsWith('LB')) {
    return [
      {
        category: 'Commercial Office',
        allocationPercent: 60,
        salesRatePerSqmZar: 40_000,
        monthlyRentalPerSqmZar: 245,
        opexRatioPercent: 24,
        exitCapRatePercent: 8.75,
      },
      {
        category: 'Ground-Floor Retail',
        allocationPercent: 40,
        salesRatePerSqmZar: 44_000,
        monthlyRentalPerSqmZar: 290,
        opexRatioPercent: 22,
        exitCapRatePercent: 8.5,
      },
    ];
  }

  if (code.startsWith('MU')) {
    return [
      {
        category: 'Residential Apartments',
        allocationPercent: 75,
        salesRatePerSqmZar: 42_500,
        monthlyRentalPerSqmZar: 265,
        opexRatioPercent: 20,
        exitCapRatePercent: 8.25,
      },
      {
        category: 'Ground-Floor Retail',
        allocationPercent: 25,
        salesRatePerSqmZar: 39_500,
        monthlyRentalPerSqmZar: 280,
        opexRatioPercent: 22,
        exitCapRatePercent: 8.5,
      },
    ];
  }

  if (code.startsWith('GI') || code.startsWith('IND')) {
    return [
      {
        category: 'Light Industrial / Logistics',
        allocationPercent: 100,
        salesRatePerSqmZar: 21_500,
        monthlyRentalPerSqmZar: 135,
        opexRatioPercent: 18,
        exitCapRatePercent: 9.0,
      },
    ];
  }

  return [
    {
      category: 'Residential Apartments',
      allocationPercent: 100,
      salesRatePerSqmZar: 41_500,
      monthlyRentalPerSqmZar: 255,
      opexRatioPercent: 20,
      exitCapRatePercent: 8.25,
    },
  ];
}

export function createDefaultFeasibilityInput(
  params: DefaultFeasibilityInputParams
): DevelopmentFeasibilityInput {
  const zoningCode = (params.zoningCode || 'MU2').trim() || 'MU2';
  const siteAreaSqm = Math.max(0, Number.isFinite(params.siteAreaSqm) ? params.siteAreaSqm : 0);
  const permissibleGlaSqm = Math.max(
    0,
    Number.isFinite(params.permissibleGlaSqm) ? params.permissibleGlaSqm : 0
  );
  const existingGlaSqm = Math.max(
    0,
    Number.isFinite(params.existingGlaSqm ?? 0) ? (params.existingGlaSqm ?? 0) : 0
  );
  const existingMunicipalValuationZar = Math.max(
    0,
    Number.isFinite(params.existingMunicipalValuationZar ?? 0)
      ? (params.existingMunicipalValuationZar ?? 0)
      : 0
  );

  return {
    siteAreaSqm,
    permissibleGlaSqm,
    existingGlaSqm,
    zoningCode,
    estimatedUnits: params.estimatedUnits ?? Math.max(0, Math.floor(permissibleGlaSqm / 65)),
    existingMunicipalValuationZar,
    askingLandPriceZar:
      params.askingLandPriceZar !== undefined ? params.askingLandPriceZar : null,
    valuationMode: 'sales',
    useMix: createDefaultUseMix(zoningCode),
    constructionCostPerSqmZar: zoningCode.toUpperCase().startsWith('GI') ? 10_500 : 18_500,
    parkingZone: params.parkingZone ?? 'PT1',
    proposedLandUseClass: inferDefaultLandUseClass(zoningCode),
    parkingBayCostZar: 240_000,
    professionalFeesPercent: 11.5,
    escalationPercent: 5.0,
    contingencyPercent: 5.0,
    marketingSalesPercent: 3.5,
    preConstructionMonths: 6,
    constructionMonths: 18,
    salesAbsorptionMonths: 6,
    debtLtvPercent: 65,
    debtInterestRatePercent: 11.75,
    targetProfitMode: 'margin_on_gdv',
    targetProfitPercent: 20,
    dcSchedule: {
      ...COCT_DC_TARIFF_SCHEDULE_ADVISORY,
      classes: COCT_DC_TARIFF_SCHEDULE_ADVISORY.classes.map((c) => ({ ...c })),
    },
  };
}

function roundCurrency(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

function roundTwoDecimals(value: number): number {
  return Number.isFinite(value) ? Number(value.toFixed(2)) : 0;
}

function clampNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export class DevelopmentFeasibilityEngine {
  public static readonly SENSITIVITY_SHOCKS = [-10, 0, 10] as const;

  /**
   * Solve annualized IRR (%) from periodic cash flows (period 0 = initial outlay)
   * using Newton-Raphson with the same convergence guards as SolarFinancingEngine:
   * maxIterations = 100, tolerance = 1e-5, derivative guard 1e-9, and periodic rate
   * clamp [-0.5, 5.0]. Returns null if inflows do not exceed outflows or solver
   * does not converge.
   */
  public static solveNewtonRaphsonIrr(
    cashFlows: ReadonlyArray<number>,
    periodsPerYear: number = 4
  ): number | null {
    if (cashFlows.length < 2 || !Number.isFinite(periodsPerYear) || periodsPerYear <= 0) {
      return null;
    }

    let totalOutflows = 0;
    let totalInflows = 0;
    for (const cf of cashFlows) {
      if (!Number.isFinite(cf)) {
        return null;
      }
      if (cf < 0) totalOutflows += Math.abs(cf);
      if (cf > 0) totalInflows += cf;
    }

    if (totalOutflows <= 0 || totalInflows <= totalOutflows) {
      return null;
    }

    let rate = 0.05; // Initial periodic guess
    const maxIterations = 100;
    const tolerance = 1e-5;

    for (let iter = 0; iter < maxIterations; iter++) {
      let npv = 0;
      let derivative = 0;

      for (let t = 0; t < cashFlows.length; t++) {
        const cf = cashFlows[t];
        const denom = Math.pow(1 + rate, t);
        if (!Number.isFinite(denom) || denom === 0) {
          return null;
        }
        npv += cf / denom;
        if (t > 0) {
          derivative -= (t * cf) / (denom * (1 + rate));
        }
      }

      if (Math.abs(npv) < tolerance) {
        const annualized = (Math.pow(1 + rate, periodsPerYear) - 1) * 100;
        return Number.isFinite(annualized) ? Number(annualized.toFixed(2)) : null;
      }

      if (Math.abs(derivative) < 1e-9) {
        break; // Avoid division by near-zero derivative
      }

      const newRate = rate - npv / derivative;

      // Clamp periodic rate to realistic bounds [-0.5, 5.0]
      if (newRate < -0.5 || newRate > 5.0 || Number.isNaN(newRate)) {
        break;
      }

      if (Math.abs(newRate - rate) < tolerance) {
        const annualized = (Math.pow(1 + newRate, periodsPerYear) - 1) * 100;
        return Number.isFinite(annualized) ? Number(annualized.toFixed(2)) : null;
      }

      rate = newRate;
    }

    return null;
  }

  /**
   * Core evaluation pass without sensitivity recursion.
   */
  private static evaluateCore(input: DevelopmentFeasibilityInput): {
    useMixBreakdown: UseMixValuationBreakdown[];
    parkingRelief: ParkingCapexReliefSummary;
    developmentCharges: CoctDevelopmentChargeSummary;
    costStack: DevelopmentCostStack;
    metrics: DevelopmentFeasibilityMetrics;
  } {
    const siteAreaSqm = clampNonNegative(input.siteAreaSqm);
    const permissibleGlaSqm = clampNonNegative(input.permissibleGlaSqm);
    const existingGlaSqm = clampNonNegative(input.existingGlaSqm ?? 0);

    // 1. Editable Use-Mix GDV & Stabilized NOI
    const rawMix =
      input.useMix.length > 0 ? input.useMix : createDefaultUseMix(input.zoningCode);
    const totalAlloc = rawMix.reduce(
      (sum, item) => sum + clampNonNegative(item.allocationPercent),
      0
    );
    const allocDivisor = totalAlloc > 0 ? totalAlloc : rawMix.length;

    const useMixBreakdown: UseMixValuationBreakdown[] = rawMix.map((item) => {
      const normalizedAllocPct =
        totalAlloc > 0
          ? (clampNonNegative(item.allocationPercent) / allocDivisor) * 100
          : 100 / rawMix.length;
      const allocatedGlaSqm = permissibleGlaSqm * (normalizedAllocPct / 100);
      const salesRate = clampNonNegative(item.salesRatePerSqmZar);
      const monthlyRent = clampNonNegative(item.monthlyRentalPerSqmZar);
      const opexRatio = Math.min(95, clampNonNegative(item.opexRatioPercent)) / 100;
      const exitCapRate = Math.max(1, clampNonNegative(item.exitCapRatePercent)) / 100;

      const grossSalesValueZar = allocatedGlaSqm * salesRate;
      const annualGrossRentZar = allocatedGlaSqm * monthlyRent * 12;
      const annualStabilizedNoiZar = annualGrossRentZar * (1 - opexRatio);
      const capitalizedRentalValueZar = annualStabilizedNoiZar / exitCapRate;
      const effectiveGdvZar =
        input.valuationMode === 'rental_income'
          ? capitalizedRentalValueZar
          : grossSalesValueZar;

      return {
        category: item.category,
        allocationPercent: roundTwoDecimals(normalizedAllocPct),
        allocatedGlaSqm: roundTwoDecimals(allocatedGlaSqm),
        salesRatePerSqmZar: roundCurrency(salesRate),
        monthlyRentalPerSqmZar: roundTwoDecimals(monthlyRent),
        grossSalesValueZar: roundCurrency(grossSalesValueZar),
        annualStabilizedNoiZar: roundCurrency(annualStabilizedNoiZar),
        capitalizedRentalValueZar: roundCurrency(capitalizedRentalValueZar),
        effectiveGdvZar: roundCurrency(effectiveGdvZar),
      };
    });

    const grossDevelopmentValueZar = roundCurrency(
      useMixBreakdown.reduce((sum, row) => sum + row.effectiveGdvZar, 0)
    );
    const annualStabilizedNoiZar = roundCurrency(
      useMixBreakdown.reduce((sum, row) => sum + row.annualStabilizedNoiZar, 0)
    );
    const blendedGdvRatePerSqmZar =
      permissibleGlaSqm > 0
        ? roundCurrency(grossDevelopmentValueZar / permissibleGlaSqm)
        : 0;

    // 2. Parking Capex with PT1/PT2 relief via OpportunityScoringService
    const parkingReliefRaw = OpportunityScoringService.calculateParkingRelief(
      permissibleGlaSqm,
      input.parkingZone,
      input.transitDistanceM,
      input.proposedLandUseClass,
      siteAreaSqm
    );
    const standardBays = parkingReliefRaw.standardBayRequirement ?? 0;
    const effectiveBays = parkingReliefRaw.effectiveBayRequirement ?? standardBays;
    const baysSaved = Math.max(0, standardBays - effectiveBays);
    const costPerBayZar = clampNonNegative(input.parkingBayCostZar);
    const standardParkingCapexZar = roundCurrency(standardBays * costPerBayZar);
    const effectiveParkingCapexZar = roundCurrency(effectiveBays * costPerBayZar);
    const parkingReliefSavingsZar = Math.max(
      0,
      standardParkingCapexZar - effectiveParkingCapexZar
    );

    const parkingRelief: ParkingCapexReliefSummary = {
      parkingZone: input.parkingZone,
      proposedLandUseClass: input.proposedLandUseClass,
      standardBayRequirement: standardBays,
      effectiveBayRequirement: effectiveBays,
      baysSaved,
      reliefFactor: parkingReliefRaw.reliefFactor ?? 1.0,
      costPerBayZar: roundCurrency(costPerBayZar),
      standardParkingCapexZar,
      effectiveParkingCapexZar,
      parkingReliefSavingsZar,
      citation: parkingReliefRaw.citation,
    };

    // 3. CoCT Development Charges (versioned, editable advisory table)
    const schedule = input.dcSchedule ?? COCT_DC_TARIFF_SCHEDULE_ADVISORY;
    const chargeableGlaSqm = Math.max(0, permissibleGlaSqm - existingGlaSqm);
    const dcBreakdown: CoctDevelopmentChargeBreakdownItem[] = schedule.classes.map((cls) => {
      const rate = clampNonNegative(cls.ratePerSqmZar);
      return {
        classId: cls.classId,
        label: cls.label,
        ratePerSqmZar: roundTwoDecimals(rate),
        chargeableGlaSqm: roundTwoDecimals(chargeableGlaSqm),
        chargeZar: roundCurrency(chargeableGlaSqm * rate),
        unitBasis: cls.unitBasis,
      };
    });
    const totalDevelopmentChargesZar = roundCurrency(
      dcBreakdown.reduce((sum, item) => sum + item.chargeZar, 0)
    );

    const developmentCharges: CoctDevelopmentChargeSummary = {
      version: schedule.version,
      effectivePeriod: schedule.effectivePeriod,
      provenance: schedule.provenance,
      commercialClearanceApproved: schedule.commercialClearanceApproved,
      citation: schedule.citation,
      chargeableGlaSqm: roundTwoDecimals(chargeableGlaSqm),
      totalDevelopmentChargesZar,
      breakdown: dcBreakdown,
    };

    // 4. Holding-Period Municipal Property Rates exclusively via SpatialComputationService.coctFY2025()
    const preConstructionMonths = Math.max(0, Math.round(clampNonNegative(input.preConstructionMonths)));
    const constructionMonths = Math.max(1, Math.round(clampNonNegative(input.constructionMonths) || 1));
    const salesAbsorptionMonths = Math.max(0, Math.round(clampNonNegative(input.salesAbsorptionMonths)));
    const totalHoldingMonths = preConstructionMonths + constructionMonths + salesAbsorptionMonths;

    const ratesValuationBasis = clampNonNegative(input.existingMunicipalValuationZar);
    const statutoryRatesResult = SpatialComputationService.coctFY2025(
      ratesValuationBasis,
      input.zoningCode
    );
    const monthlyMunicipalRatesZar = roundTwoDecimals(statutoryRatesResult.monthlyPropertyRatesZar);
    const holdingMunicipalRatesZar = roundCurrency(monthlyMunicipalRatesZar * totalHoldingMonths);

    // 5. Hard & Soft Construction Cost Stack
    const baseConstructionCapexZar = roundCurrency(
      permissibleGlaSqm * clampNonNegative(input.constructionCostPerSqmZar)
    );
    const hardConstructionSubtotalZar = baseConstructionCapexZar + effectiveParkingCapexZar;
    const professionalFeesZar = roundCurrency(
      hardConstructionSubtotalZar * (clampNonNegative(input.professionalFeesPercent) / 100)
    );
    const escalationZar = roundCurrency(
      hardConstructionSubtotalZar * (clampNonNegative(input.escalationPercent) / 100)
    );
    const contingencyZar = roundCurrency(
      hardConstructionSubtotalZar * (clampNonNegative(input.contingencyPercent) / 100)
    );
    const marketingAndSalesZar = roundCurrency(
      grossDevelopmentValueZar * (clampNonNegative(input.marketingSalesPercent) / 100)
    );

    const preFinanceNonLandCostZar =
      hardConstructionSubtotalZar +
      professionalFeesZar +
      escalationZar +
      contingencyZar +
      totalDevelopmentChargesZar +
      holdingMunicipalRatesZar +
      marketingAndSalesZar;

    // 6. Debt Finance Interest (average 50% drawdown across construction + full balance over half absorption)
    const ltv = Math.min(90, clampNonNegative(input.debtLtvPercent)) / 100;
    const annualInterestRate = clampNonNegative(input.debtInterestRatePercent) / 100;
    const weightedConstructionDebtYears = (constructionMonths / 12) * 0.5;
    const weightedAbsorptionDebtYears = (salesAbsorptionMonths / 12) * 0.5;
    const effectiveCostInterestFactor =
      ltv * annualInterestRate * (weightedConstructionDebtYears + weightedAbsorptionDebtYears);
    const financeInterestZar = roundCurrency(preFinanceNonLandCostZar * effectiveCostInterestFactor);

    const totalNonLandDevelopmentCostZar = preFinanceNonLandCostZar + financeInterestZar;

    // 7. Residual Land Value (RLV)
    const targetPct = clampNonNegative(input.targetProfitPercent) / 100;
    let residualLandValueZar: number;
    let targetDeveloperProfitZar: number;

    if (input.targetProfitMode === 'profit_on_cost') {
      const targetTotalCost = targetPct >= 0 ? grossDevelopmentValueZar / (1 + targetPct) : grossDevelopmentValueZar;
      residualLandValueZar = roundCurrency(targetTotalCost - totalNonLandDevelopmentCostZar);
      targetDeveloperProfitZar = roundCurrency(grossDevelopmentValueZar - targetTotalCost);
    } else {
      targetDeveloperProfitZar = roundCurrency(grossDevelopmentValueZar * targetPct);
      residualLandValueZar = roundCurrency(
        grossDevelopmentValueZar - targetDeveloperProfitZar - totalNonLandDevelopmentCostZar
      );
    }

    const residualLandValuePerSqmZar =
      siteAreaSqm > 0 ? roundCurrency(residualLandValueZar / siteAreaSqm) : 0;

    const askingLandPriceZar =
      input.askingLandPriceZar !== null &&
      input.askingLandPriceZar !== undefined &&
      Number.isFinite(input.askingLandPriceZar)
        ? roundCurrency(Math.max(0, input.askingLandPriceZar))
        : null;

    const landBidSurplusZar =
      askingLandPriceZar !== null ? roundCurrency(residualLandValueZar - askingLandPriceZar) : null;

    // Land cost basis used for deal return metrics
    const landCostBasisZar =
      askingLandPriceZar !== null ? askingLandPriceZar : Math.max(0, residualLandValueZar);
    const totalDevelopmentCostZar = totalNonLandDevelopmentCostZar + landCostBasisZar;
    const netDevelopmentProfitZar = roundCurrency(grossDevelopmentValueZar - totalDevelopmentCostZar);

    const developmentMarginPercent =
      grossDevelopmentValueZar > 0
        ? roundTwoDecimals((netDevelopmentProfitZar / grossDevelopmentValueZar) * 100)
        : 0;
    const returnOnCostPercent =
      totalDevelopmentCostZar > 0
        ? roundTwoDecimals((netDevelopmentProfitZar / totalDevelopmentCostZar) * 100)
        : 0;
    const yieldOnCostPercent =
      totalDevelopmentCostZar > 0
        ? roundTwoDecimals((annualStabilizedNoiZar / totalDevelopmentCostZar) * 100)
        : 0;

    // 8. Equity Multiple & Quarterly Cash Flows for Newton-Raphson IRR
    const debtDrawnZar = roundCurrency(totalDevelopmentCostZar * ltv);
    const equityInvestedZar = Math.max(0, totalDevelopmentCostZar - debtDrawnZar);
    const equityDistributionsZar = Math.max(0, grossDevelopmentValueZar - debtDrawnZar);
    const equityMultiple =
      equityInvestedZar > 0
        ? roundTwoDecimals(equityDistributionsZar / equityInvestedZar)
        : null;

    const quarterlyCashFlowsZar = DevelopmentFeasibilityEngine.buildQuarterlyEquityCashFlows({
      landCostBasisZar,
      totalNonLandDevelopmentCostZar,
      grossDevelopmentValueZar,
      debtLtvRatio: ltv,
      preConstructionMonths,
      constructionMonths,
      salesAbsorptionMonths,
    });

    const annualizedIrrPercent = DevelopmentFeasibilityEngine.solveNewtonRaphsonIrr(
      quarterlyCashFlowsZar,
      4
    );

    const isFeasibleAtTarget =
      residualLandValueZar > 0 &&
      (askingLandPriceZar === null || residualLandValueZar >= askingLandPriceZar);

    return {
      useMixBreakdown,
      parkingRelief,
      developmentCharges,
      costStack: {
        baseConstructionCapexZar,
        parkingCapexZar: effectiveParkingCapexZar,
        hardConstructionSubtotalZar,
        professionalFeesZar,
        escalationZar,
        contingencyZar,
        coctDevelopmentChargesZar: totalDevelopmentChargesZar,
        holdingMunicipalRatesZar,
        monthlyMunicipalRatesZar,
        totalHoldingMonths,
        marketingAndSalesZar,
        financeInterestZar,
        totalNonLandDevelopmentCostZar,
        landCostBasisZar,
        totalDevelopmentCostZar,
      },
      metrics: {
        grossDevelopmentValueZar,
        blendedGdvRatePerSqmZar,
        annualStabilizedNoiZar,
        targetDeveloperProfitZar,
        residualLandValueZar,
        residualLandValuePerSqmZar,
        askingLandPriceZar,
        landBidSurplusZar,
        netDevelopmentProfitZar,
        developmentMarginPercent,
        returnOnCostPercent,
        yieldOnCostPercent,
        equityInvestedZar,
        debtDrawnZar,
        equityMultiple,
        annualizedIrrPercent,
        quarterlyCashFlowsZar,
        isFeasibleAtTarget,
      },
    };
  }

  /**
   * Builds quarterly net equity cash flows for IRR solving:
   * - Period 0: Equity portion of land acquisition
   * - Pre-construction & construction quarters: Equity portion of non-land development costs
   * - Sales absorption quarters: Net equity receipts (GDV inflows less proportional debt repayment)
   */
  private static buildQuarterlyEquityCashFlows(params: {
    landCostBasisZar: number;
    totalNonLandDevelopmentCostZar: number;
    grossDevelopmentValueZar: number;
    debtLtvRatio: number;
    preConstructionMonths: number;
    constructionMonths: number;
    salesAbsorptionMonths: number;
  }): number[] {
    const equityShare = Math.max(0.1, 1 - params.debtLtvRatio);
    const preQuarters = Math.max(0, Math.ceil(params.preConstructionMonths / 3));
    const buildQuarters = Math.max(1, Math.ceil(params.constructionMonths / 3));
    const salesQuarters = Math.max(1, Math.ceil(params.salesAbsorptionMonths / 3));

    const totalQuarters = preQuarters + buildQuarters + salesQuarters;
    const flows = new Array<number>(totalQuarters + 1).fill(0);

    // Period 0: Equity contribution toward land acquisition
    flows[0] -= roundCurrency(params.landCostBasisZar * equityShare);

    // Pre-construction + construction quarters: distribute equity portion of non-land cost
    const spendQuarters = preQuarters + buildQuarters;
    const equityCostPerQuarter = (params.totalNonLandDevelopmentCostZar * equityShare) / spendQuarters;
    for (let q = 1; q <= spendQuarters; q++) {
      flows[q] -= roundCurrency(equityCostPerQuarter);
    }

    // Absorption quarters: distribute net equity proceeds (GDV minus debt repayment)
    const totalDebtRepaid =
      (params.landCostBasisZar + params.totalNonLandDevelopmentCostZar) * params.debtLtvRatio;
    const totalNetEquityReceipts = params.grossDevelopmentValueZar - totalDebtRepaid;
    const receiptPerQuarter = totalNetEquityReceipts / salesQuarters;

    for (let q = spendQuarters + 1; q <= totalQuarters; q++) {
      flows[q] += roundCurrency(receiptPerQuarter);
    }

    return flows;
  }

  /**
   * Execute 3x3 sensitivity analysis across construction cost and GDV rate shocks
   * (-10%, Base, +10%), following the SolarFinancingEngine pattern.
   */
  public static runSensitivityMatrix(
    input: DevelopmentFeasibilityInput
  ): DevelopmentSensitivityMatrix {
    const costShocks = DevelopmentFeasibilityEngine.SENSITIVITY_SHOCKS;
    const gdvShocks = DevelopmentFeasibilityEngine.SENSITIVITY_SHOCKS;
    const cells: DevelopmentSensitivityCell[] = [];

    for (const costShockPercent of costShocks) {
      const costMultiplier = 1 + costShockPercent / 100;
      const adjustedConstructionCost = roundCurrency(
        clampNonNegative(input.constructionCostPerSqmZar) * costMultiplier
      );

      for (const gdvShockPercent of gdvShocks) {
        const gdvMultiplier = 1 + gdvShockPercent / 100;
        const shockedUseMix: DevelopmentUseMixItem[] = input.useMix.map((item) => ({
          ...item,
          salesRatePerSqmZar: roundCurrency(clampNonNegative(item.salesRatePerSqmZar) * gdvMultiplier),
          monthlyRentalPerSqmZar: roundTwoDecimals(
            clampNonNegative(item.monthlyRentalPerSqmZar) * gdvMultiplier
          ),
        }));

        const shockedInput: DevelopmentFeasibilityInput = {
          ...input,
          constructionCostPerSqmZar: adjustedConstructionCost,
          useMix: shockedUseMix,
        };

        const evaluated = DevelopmentFeasibilityEngine.evaluateCore(shockedInput);

        cells.push({
          costShockPercent,
          gdvShockPercent,
          adjustedConstructionCostPerSqmZar: adjustedConstructionCost,
          adjustedGdvZar: evaluated.metrics.grossDevelopmentValueZar,
          residualLandValueZar: evaluated.metrics.residualLandValueZar,
          developmentMarginPercent: evaluated.metrics.developmentMarginPercent,
          returnOnCostPercent: evaluated.metrics.returnOnCostPercent,
          yieldOnCostPercent: evaluated.metrics.yieldOnCostPercent,
          annualizedIrrPercent: evaluated.metrics.annualizedIrrPercent,
        });
      }
    }

    return {
      costShocksPercent: costShocks,
      gdvShocksPercent: gdvShocks,
      cells,
    };
  }

  /**
   * Run full deterministic ZAR development feasibility evaluation including
   * cost stack, PT1/PT2 parking relief, CoCT Development Charges, statutory
   * holding rates, RLV, IRR, and 3x3 sensitivity matrix.
   */
  public static evaluate(input: DevelopmentFeasibilityInput): DevelopmentFeasibilityResult {
    const core = DevelopmentFeasibilityEngine.evaluateCore(input);
    const sensitivity = DevelopmentFeasibilityEngine.runSensitivityMatrix(input);

    return {
      inputs: input,
      useMixBreakdown: core.useMixBreakdown,
      parkingRelief: core.parkingRelief,
      developmentCharges: core.developmentCharges,
      costStack: core.costStack,
      metrics: core.metrics,
      sensitivity,
      provenance: 'MODELLED_ADVISORY',
      statutoryDisclaimer: DOSSIER_STATUTORY_DISCLAIMER,
    };
  }
}
