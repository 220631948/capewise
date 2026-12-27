/**
 * ============================================================
 * FILE: src/components/deals/dossier/dealDossierDerivations.ts
 * PURPOSE:
 *   Shared deal dossier types, ZAR currency formatting options, and
 *   pure derivation helpers for statutory underwriting (coctFY2025),
 *   DMS 2015 zoning defaults, and due-diligence verification counts.
 *
 * RESPONSIBILITIES:
 *   - Define the extended DossierDealRecord type shared by drawer and memo
 *   - Export canonical DEAL_DOSSIER_ZAR_OPTIONS for ZAR currency display
 *   - Derive statutory underwriting rates from frozen snapshots or coctFY2025()
 *   - Derive DMS 2015 zoning envelope with GR4 and permitted-use fallbacks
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
 *   - @/types/domain (DealRecord, DealEvidenceDossier, SpatialFindingSnapshot, UnderwritingChecklistItem, ZoningEnvelopeSnapshot)
 *   - @/services/SpatialComputationService (coctFY2025)
 *
 * DATA FLOW:
 *   Input:
 *     DossierDealRecord or DealEvidenceDossier
 *   Output:
 *     Normalized underwriting rates, zoning envelope, and checklist summary
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Extracted shared derivations from DealDossierDrawer.tsx and
 *     DealMemoPDFReport.tsx to eliminate duplicate underwriting and zoning logic.
 *
 * AI AGENT NOTES:
 *   - Zero hardcoded CoCT rate factors — delegate fallback math to coctFY2025()
 *   - Preserve exact GR4 defaults and empty-checklist semantics (isAllVerified === false)
 * ============================================================
 */

import type {
  DealEvidenceDossier,
  DealRecord,
  SpatialFindingSnapshot,
  UnderwritingChecklistItem,
  ZoningEnvelopeSnapshot,
} from '@/types/domain';
import { coctFY2025 } from '@/services/SpatialComputationService';

export type DossierDealRecord = DealRecord & {
  zoning?: string;
  floorFactor?: number;
  capRate?: number;
  monthlyRatesZar?: number;
  netAnnualYield?: number;
};

export const DEAL_DOSSIER_ZAR_OPTIONS = { fallback: 'R 0' } as const;

const DEFAULT_PRIMARY_PERMITTED_USES = [
  'Dwelling house',
  'Second dwelling',
  'Boarding house',
  'Flats',
] as const;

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

export interface DealZoningInfo extends Omit<ZoningEnvelopeSnapshot, 'primaryPermittedUses'> {
  primaryPermittedUses: string[];
}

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
  const matrix = coctFY2025(valuationZar, deal.zoning || 'Single Residential 1');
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
 * Resolve DMS 2015 zoning development envelope from the frozen dossier or
 * standard GR4 residential defaults.
 */
export function deriveDealZoningInfo(deal: DossierDealRecord): DealZoningInfo {
  const zoningEnvelope = deal.evidenceDossier?.zoningEnvelope;
  if (zoningEnvelope) {
    return {
      ...zoningEnvelope,
      primaryPermittedUses: zoningEnvelope.primaryPermittedUses ?? [...DEFAULT_PRIMARY_PERMITTED_USES],
    };
  }

  return {
    zoningCode: deal.zoning || 'GR4',
    category: 'General Residential 4',
    floorFactor: deal.floorFactor ?? 1.5,
    maxHeightMeters: 15,
    maxCoveragePercent: 60,
    primaryPermittedUses: [...DEFAULT_PRIMARY_PERMITTED_USES],
  };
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
