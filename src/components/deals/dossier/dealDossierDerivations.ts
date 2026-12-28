/**
 * ============================================================
 * FILE: src/components/deals/dossier/dealDossierDerivations.ts
 * PURPOSE:
 *   Shared deal dossier types, ZAR currency formatting options, and
 *   pure derivation helpers for statutory underwriting (computeCoctRates),
 *   fail-closed DMS 2015 zoning resolution, and due-diligence verification counts.
 *
 * RESPONSIBILITIES:
 *   - Define the extended DossierDealRecord type shared by drawer and memo
 *   - Export canonical DEAL_DOSSIER_ZAR_OPTIONS for ZAR currency display
 *   - Derive statutory underwriting rates from frozen snapshots or computeCoctRates()
 *   - Derive fail-closed DMS 2015 zoning info via resolveDossierZoningInfo()
 *   - Summarize spatial findings and due-diligence checklist verification state
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth consumed by DealDossierDrawer.tsx and
 *   DealMemoPDFReport.tsx so interactive and printable views match.
 *
 * KEY ELEMENTS:
 *   - DossierDealRecord (exported type)
 *   - DEAL_DOSSIER_ZAR_OPTIONS (exported constant)
 *   - deriveDealRatesData, deriveDealZoningInfo, deriveDueDiligenceSummary
 *
 * DEPENDENCIES:
 *   - @/types/domain (DealRecord, DealEvidenceDossier, SpatialFindingSnapshot, UnderwritingChecklistItem)
 *   - @/services/SpatialComputationService (classifyZoningToRatesCategory, computeCoctRates)
 *   - ../dealZoningUtils (resolveDossierZoningInfo, ResolvedDossierZoningInfo, UNVERIFIED_ZONING_CODE)
 *
 * DATA FLOW:
 *   Input:
 *     DossierDealRecord or DealEvidenceDossier
 *   Output:
 *     Normalized underwriting rates, fail-closed zoning envelope, and checklist summary
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Extracted shared derivations from DealDossierDrawer.tsx and
 *     DealMemoPDFReport.tsx to eliminate duplicate underwriting and zoning logic.
 *   - 2026-12-27: Aligned with master's fail-closed dealZoningUtils (removed GR4
 *     fabrication; uses UNVERIFIED_ZONING_CODE and resolveDossierZoningInfo).
 *   - 2026-12-28: Migrated fallback underwriting calculation from deprecated
 *     coctFY2025() to canonical FY2026/27 post-SAPOA computeCoctRates().
 *
 * AI AGENT NOTES:
 *   - Zero hardcoded CoCT rate factors — delegate fallback math to computeCoctRates()
 *   - Fail-closed zoning: never fabricate GR4 defaults; preserve empty-checklist semantics (isAllVerified === false)
 * ============================================================
 */

import type {
  DealEvidenceDossier,
  DealRecord,
  SpatialFindingSnapshot,
  UnderwritingChecklistItem,
} from '@/types/domain';
import {
  classifyZoningToRatesCategory,
  computeCoctRates,
} from '@/services/SpatialComputationService';
import {
  resolveDossierZoningInfo,
  UNVERIFIED_ZONING_CODE,
  type ResolvedDossierZoningInfo,
} from '../dealZoningUtils';

export type DossierDealRecord = DealRecord & {
  zoning?: string;
  floorFactor?: number;
  capRate?: number;
  monthlyRatesZar?: number;
  netAnnualYield?: number;
};

export const DEAL_DOSSIER_ZAR_OPTIONS = { fallback: 'R 0' } as const;

export interface DealRatesData {
  valuationZar: number;
  taxableValuationZar: number;
  rebateDeductionZar: number;
  rateFactor: number;
  monthlyRatesZar: number;
  waterCharge: number;
  electricityCharge: number;
  refuseCharge: number;
  totalMonthlyOverhead: number;
  formulaRef: string;
  fiscalYear: string;
}

export type DealZoningInfo = ResolvedDossierZoningInfo;

export interface DealDueDiligenceSummary {
  spatialFindings: SpatialFindingSnapshot[];
  dueDiligenceList: UnderwritingChecklistItem[];
  verifiedCount: number;
  isAllVerified: boolean;
}

/**
 * Resolve statutory rates math either from a frozen dossier snapshot or
 * the canonical City of Cape Town FY2026/27 post-SAPOA MPRA calculation.
 */
export function deriveDealRatesData(deal: DossierDealRecord): DealRatesData {
  const statutory = deal.evidenceDossier?.statutoryUnderwriting;
  if (statutory) {
    return {
      valuationZar: statutory.valuationZar,
      taxableValuationZar: statutory.taxableValuationZar,
      rebateDeductionZar: statutory.rebateDeductionZar,
      rateFactor: statutory.rateFactor,
      monthlyRatesZar: statutory.monthlyRatesZar,
      waterCharge: statutory.fixedWaterTariffZar,
      electricityCharge: statutory.fixedElectricityServiceZar,
      refuseCharge: statutory.fixedRefuseChargeZar,
      totalMonthlyOverhead: statutory.totalMonthlyMunicipalCostZar,
      formulaRef: statutory.formulaReference,
      fiscalYear: statutory.fiscalYear,
    };
  }

  const valuationZar = Number.isFinite(deal.value) && deal.value > 0 ? deal.value : 0;
  const structuredZoning =
    deal.evidenceDossier?.zoningEnvelope?.zoningCode ||
    deal.zoningCode ||
    deal.zoning ||
    UNVERIFIED_ZONING_CODE;
  const rates = computeCoctRates({
    marketValueZar: valuationZar,
    category: classifyZoningToRatesCategory(structuredZoning),
    includeFixedUtilities: true,
  });

  return {
    valuationZar,
    taxableValuationZar: rates.rateableValueZar,
    rebateDeductionZar: rates.exemptValueZar,
    rateFactor: rates.rateFactor,
    monthlyRatesZar: rates.monthlyRatesZar,
    waterCharge: rates.utilities.waterFixedInclVatZar ?? 0,
    electricityCharge: 0,
    refuseCharge: rates.utilities.refuseInclVatZar ?? 0,
    totalMonthlyOverhead: rates.totalMonthlyInclVatZar,
    formulaRef: 'CoCT MPRA FY2026/27 Post-SAPOA Uniform',
    fiscalYear: 'FY2026/27',
  };
}

/**
 * Resolve fail-closed DMS 2015 zoning development envelope from the frozen
 * dossier via resolveDossierZoningInfo() without fabricating GR4 defaults.
 */
export function deriveDealZoningInfo(deal: DossierDealRecord): DealZoningInfo {
  return resolveDossierZoningInfo(deal);
}

/**
 * Summarize spatial findings and due-diligence verification counts for a dossier.
 */
export function deriveDueDiligenceSummary(
  dossier?: DealEvidenceDossier | null,
): DealDueDiligenceSummary {
  const spatialFindings = dossier?.spatialFindings ?? [];
  const dueDiligenceList = dossier?.dueDiligenceChecklist ?? [];
  const verifiedCount = dueDiligenceList.filter(item => item.status === 'verified').length;
  const isAllVerified = dueDiligenceList.length > 0 && verifiedCount === dueDiligenceList.length;

  return {
    spatialFindings,
    dueDiligenceList,
    verifiedCount,
    isAllVerified,
  };
}
