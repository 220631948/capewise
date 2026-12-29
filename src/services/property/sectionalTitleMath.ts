/**
 * ============================================================
 * FILE: src/services/property/sectionalTitleMath.ts
 * PURPOSE:
 *   Pure, store-free domain math for Sectional Title due diligence:
 *   Participation Quota (PQ) integrity evaluation, CoCT FY2025 municipal
 *   rates delegation, and user-modeled Body Corporate levy & CSOS 10-year
 *   maintenance reserve allocations.
 *
 * RESPONSIBILITIES:
 *   - Export STSMA_EUA_DISCLAIMER and STRATA_BUDGET_ADVISORY_LABEL
 *   - Compute pqSum and pqIntegrityStatus within statutory band [0.9990, 1.0010]
 *   - Calculate unit-level municipal property rates strictly via coctFY2025()
 *   - Calculate user-modeled Body Corporate administrative levies, STSMA
 *     Regulation 2 reserve fund shares, optional special levies, and combined
 *     monthly holding costs
 *
 * ARCHITECTURE ROLE:
 *   Framework-free and storage-free calculation module safe for both browser
 *   bundles (SectionalUnitsTab, dossierModel, PropertyPDFReport) and server
 *   services (SectionalTitleService) without pulling SectionalTitleStore into
 *   client chunks.
 *
 * KEY ELEMENTS:
 *   - STSMA_EUA_DISCLAIMER
 *   - STRATA_BUDGET_ADVISORY_LABEL
 *   - computePqIntegrity()
 *   - calculateUnitRates()
 *   - calculateUnitHoldingCosts()
 *
 * DEPENDENCIES:
 *   - src/types/sectionalTitle
 *   - src/services/SpatialComputationService (coctFY2025)
 *
 * DATA FLOW:
 *   Input:  Unit PQ, valuations, zoning, user-supplied Body Corporate budgets
 *   Output: PQ integrity status, statutory rates, and advisory holding-cost breakdowns
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted store-free strata math and added Body Corporate levy
 *     and CSOS 10-year maintenance reserve modeling for the live strata workbench.
 * ============================================================
 */

import type {
  PqIntegrityStatus,
  RatesProvenance,
  StrataBudgetInputs,
  UnitHoldingCostBreakdown,
} from '@/types/sectionalTitle';
import { coctFY2025 } from '@/services/SpatialComputationService';

export const PQ_TOLERANCE_MIN = 0.9990;
export const PQ_TOLERANCE_MAX = 1.0010;
export const PQ_BALANCED_EPSILON = 0.00005;

export const STSMA_EUA_DISCLAIMER =
  'Sectional title exclusive use areas (EUAs) reflect registered notarial deeds of cession filed at the Deeds Office. ' +
  'Unregistered parking bays or storerooms may be allocated under private Body Corporate Conduct Rules ' +
  '(Section 10 of Sectional Titles Schemes Management Act 8 of 2011) and are not certified.';

export const STRATA_BUDGET_ADVISORY_LABEL =
  'User-modeled advisory estimate — not an audited Body Corporate financial statement.';

export interface PqIntegrityResult {
  pqSum: number;
  pqIntegrityStatus: PqIntegrityStatus;
}

/**
 * Evaluates scheme Participation Quota (PQ) sum against Sectional Titles Act
 * 95 of 1986 Section 32 unity and bounded Deeds Office rounding tolerance
 * [0.9990, 1.0010].
 */
export function computePqIntegrity(
  units: ReadonlyArray<{ participationQuota?: number | null }>,
): PqIntegrityResult {
  const pqSumRaw = units.reduce((acc, u) => {
    const val = Number(u.participationQuota ?? 0);
    return acc + (Number.isFinite(val) ? val : 0);
  }, 0);
  const pqSum = Number(pqSumRaw.toFixed(6));

  let pqIntegrityStatus: PqIntegrityStatus = 'BALANCED';
  if (pqSum < PQ_TOLERANCE_MIN || pqSum > PQ_TOLERANCE_MAX) {
    pqIntegrityStatus = 'PQ_SUM_INTEGRITY_VIOLATION';
  } else if (Math.abs(pqSum - 1.0) > PQ_BALANCED_EPSILON) {
    pqIntegrityStatus = 'PQ_ROUNDING_DISCREPANCY';
  }

  return { pqSum, pqIntegrityStatus };
}

export interface UnitRatesCalculationResult {
  valuationZar: number | null;
  monthlyRatesZar: number | null;
  statutoryExemptionZar: number | null;
  ratesProvenance: RatesProvenance;
  ratesEstimate: {
    monthlyRatesZar: number;
    statutoryExemptionZar: number;
    formula: string;
    advisory: string;
  } | null;
}

/**
 * Computes unit-level municipal property rates strictly delegating to
 * canonical coctFY2025(). Returns PENDING / null when neither unit municipal
 * valuation nor parent erf valuation is available.
 */
export function calculateUnitRates(
  parentValuationZar: number | null | undefined,
  participationQuota: number,
  zoning: string = 'Single Residential 1',
  explicitUnitValuation?: number | null,
): UnitRatesCalculationResult {
  const safeExplicit =
    explicitUnitValuation != null && Number.isFinite(explicitUnitValuation) && explicitUnitValuation > 0
      ? explicitUnitValuation
      : null;
  const safeParent =
    parentValuationZar != null && Number.isFinite(parentValuationZar) && parentValuationZar > 0
      ? parentValuationZar
      : null;
  const safePq = Number.isFinite(participationQuota) ? Math.max(0, participationQuota) : 0;

  let valuationZar: number | null = null;
  let ratesProvenance: RatesProvenance = 'PENDING';

  if (safeExplicit !== null) {
    valuationZar = safeExplicit;
    ratesProvenance = 'PROVENANCE_MUNICIPAL_ROLL';
  } else if (safeParent !== null && safePq > 0) {
    valuationZar = Math.round(safeParent * safePq);
    ratesProvenance = 'PROVENANCE_DERIVED_ESTIMATE';
  }

  if (valuationZar === null || valuationZar <= 0) {
    return {
      valuationZar: null,
      monthlyRatesZar: null,
      statutoryExemptionZar: null,
      ratesProvenance: 'PENDING',
      ratesEstimate: null,
    };
  }

  const matrix = coctFY2025(valuationZar, zoning);
  return {
    valuationZar,
    monthlyRatesZar: matrix.monthlyPropertyRatesZar,
    statutoryExemptionZar: matrix.exemptValueZar,
    ratesProvenance,
    ratesEstimate: {
      monthlyRatesZar: matrix.monthlyPropertyRatesZar,
      statutoryExemptionZar: matrix.exemptValueZar,
      formula: 'computed from the City of Cape Town GV2025 statutory sliding-tier bands',
      advisory: 'Advisory estimate based on City of Cape Town FY2025/26 rates tariff',
    },
  };
}

function roundZar(value: number): number {
  return Math.round(value * 100) / 100;
}

function sanitizeNonNegative(value: number | null | undefined): number {
  if (value == null || !Number.isFinite(value) || value <= 0) return 0;
  return value;
}

/**
 * Calculates per-unit monthly Body Corporate administrative levy, CSOS 10-year
 * maintenance reserve contribution (STSMA Regulation 2), optional special levy
 * share, and combined monthly holding cost alongside canonical coctFY2025()
 * municipal property rates.
 */
export function calculateUnitHoldingCosts(
  participationQuota: number,
  budgetInputs: StrataBudgetInputs,
  options: {
    parentValuationZar?: number | null;
    explicitUnitValuationZar?: number | null;
    zoning?: string;
  } = {},
): UnitHoldingCostBreakdown {
  const safePq = Number.isFinite(participationQuota) ? Math.max(0, participationQuota) : 0;
  const annualAdmin = sanitizeNonNegative(budgetInputs.annualAdminBudgetZar);
  const annualReserve = sanitizeNonNegative(budgetInputs.annualReserveTargetZar);
  const specialLevyTotal = sanitizeNonNegative(budgetInputs.specialLevyTotalZar);
  const specialLevyMonths =
    budgetInputs.specialLevyMonths != null &&
    Number.isFinite(budgetInputs.specialLevyMonths) &&
    budgetInputs.specialLevyMonths >= 1
      ? Math.round(budgetInputs.specialLevyMonths)
      : 12;

  const monthlyAdminLevyZar = roundZar((annualAdmin / 12) * safePq);
  const monthlyReserveContributionZar = roundZar((annualReserve / 12) * safePq);
  const monthlySpecialLevyZar = roundZar((specialLevyTotal / specialLevyMonths) * safePq);
  const totalMonthlyLevyZar = roundZar(
    monthlyAdminLevyZar + monthlyReserveContributionZar + monthlySpecialLevyZar,
  );

  const rates = calculateUnitRates(
    options.parentValuationZar,
    safePq,
    options.zoning || 'Single Residential 1',
    options.explicitUnitValuationZar,
  );

  const monthlyMunicipalRatesZar =
    rates.monthlyRatesZar !== null ? roundZar(rates.monthlyRatesZar) : null;

  const combinedMonthlyHoldingCostZar =
    monthlyMunicipalRatesZar !== null
      ? roundZar(totalMonthlyLevyZar + monthlyMunicipalRatesZar)
      : null;

  return {
    participationQuota: safePq,
    monthlyAdminLevyZar,
    monthlyReserveContributionZar,
    monthlySpecialLevyZar,
    totalMonthlyLevyZar,
    monthlyMunicipalRatesZar,
    ratesProvenance: rates.ratesProvenance,
    effectiveValuationZar: rates.valuationZar,
    combinedMonthlyHoldingCostZar,
    isUserModeled: annualAdmin > 0 || annualReserve > 0 || specialLevyTotal > 0,
    advisoryLabel: STRATA_BUDGET_ADVISORY_LABEL,
  };
}
