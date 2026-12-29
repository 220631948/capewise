/**
 * ============================================================
 * FILE: src/components/deals/dossier/dealDossierDerivations.ts
 * PURPOSE:
 *   Shared deal dossier types, ZAR currency formatting options, and
 *   pure derivation helpers for statutory underwriting (coctFY2025),
 *   fail-closed DMS 2015 zoning resolution, and due-diligence verification counts.
 *
 * RESPONSIBILITIES:
 *   - Define the extended DossierDealRecord type shared by drawer and memo
 *   - Export canonical DEAL_DOSSIER_ZAR_OPTIONS for ZAR currency display
 *   - Derive statutory underwriting rates from frozen snapshots or coctFY2025()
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
 *   - @/services/municipalRatesService (coctFY2025)
 *   - ../dealZoningUtils (resolveDossierZoningInfo, ResolvedDossierZoningInfo, UNVERIFIED_ZONING_CODE)
 *
 * DATA FLOW:
 *   Input:
 *     DossierDealRecord or DealEvidenceDossier
 *   Output:
 *     Normalized underwriting rates, fail-closed zoning envelope, and checklist summary
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Switched coctFY2025 import to Turf-free @/services/municipalRatesService.
 *   - 2026-12-27: Extracted shared derivations from DealDossierDrawer.tsx and
 *     DealMemoPDFReport.tsx to eliminate duplicate underwriting and zoning logic.
 *   - 2026-12-27: Aligned with master's fail-closed dealZoningUtils (removed GR4
 *     fabrication; uses UNVERIFIED_ZONING_CODE and resolveDossierZoningInfo).
 *
 * AI AGENT NOTES:
 *   - Zero hardcoded CoCT rate factors — delegate fallback math to coctFY2025()
 *   - Fail-closed zoning: never fabricate GR4 defaults; preserve empty-checklist semantics (isAllVerified === false)
 * ============================================================
 */

import type {
  DealEvidenceDossier,
  DealRecord,
  SpatialFindingSnapshot,
  UnderwritingChecklistItem,
} from '@/types/domain';
import { coctFY2025 } from '@/services/municipalRatesService';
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
 * the canonical City of Cape Town FY2025 MPRA calculation.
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

  const valuationZar = deal.value || 0;
  const structuredZoning =
    deal.evidenceDossier?.zoningEnvelope?.zoningCode ||
    deal.zoningCode ||
    deal.zoning ||
    UNVERIFIED_ZONING_CODE;
  const matrix = coctFY2025(valuationZar, structuredZoning);
  const factor = matrix.isCommercial
    ? matrix.band.commercialRateFactor
    : matrix.band.residentialRateFactor;

  return {
    valuationZar,
    taxableValuationZar: matrix.taxableValueZar,
    rebateDeductionZar: matrix.exemptValueZar,
    rateFactor: factor,
    monthlyRatesZar: matrix.monthlyPropertyRatesZar,
    waterCharge: matrix.monthlyWaterBaseZar,
    electricityCharge: matrix.monthlyElectricityBaseZar,
    refuseCharge: matrix.monthlyRefuseBaseZar,
    totalMonthlyOverhead: matrix.totalMonthlyUtilityEstimateZar,
    formulaRef: `CoCT MPRA FY2025 (${matrix.band.tier})`,
    fiscalYear: 'FY2025',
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
