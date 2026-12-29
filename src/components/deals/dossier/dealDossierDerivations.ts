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
 *   Single source of truth consumed by DealDossierDrawer.tsx,
 *   DealMemoPDFReport.tsx, and dealMemoPdfBuilder.ts so interactive,
 *   printable, and vector PDF views stay synchronized.
 *
 * KEY ELEMENTS:
 *   - DossierDealRecord (exported type)
 *   - DEAL_DOSSIER_ZAR_OPTIONS (exported constant)
 *   - deriveDealRatesData, deriveDealZoningInfo, deriveDueDiligenceSummary
 *   - formatDossierSnapshotLabel, deriveDueDiligenceBanner, deriveDealYieldDisplay
 *
 * DEPENDENCIES:
 *   - @/types/domain (DealRecord, DealEvidenceDossier, DealYieldBasis, SpatialFindingSnapshot, UnderwritingChecklistItem)
 *   - @/services/municipalRatesService (coctFY2025)
 *   - ../dealZoningUtils (resolveDossierZoningInfo, ResolvedDossierZoningInfo, UNVERIFIED_ZONING_CODE)
 *
 * DATA FLOW:
 *   Input:
 *     DossierDealRecord or DealEvidenceDossier
 *   Output:
 *     Normalized underwriting rates, fail-closed zoning envelope, user-attested checklist summary,
 *     synchronized banner copy, and fail-closed yield display metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added checklistCompletionMode: 'user_attested' and isAllUserAttested,
 *     plus shared formatDossierSnapshotLabel, deriveDueDiligenceBanner, and deriveDealYieldDisplay
 *     to remove false Audit-Proof / CoCT title-deed claims and hardcoded 8.5% yield fallbacks.
 *   - 2026-12-28: Switched coctFY2025 import to Turf-free @/services/municipalRatesService.
 *   - 2026-12-27: Extracted shared derivations from DealDossierDrawer.tsx and
 *     DealMemoPDFReport.tsx to eliminate duplicate underwriting and zoning logic.
 *   - 2026-12-27: Aligned with master's fail-closed dealZoningUtils (removed GR4
 *     fabrication; uses UNVERIFIED_ZONING_CODE and resolveDossierZoningInfo).
 *
 * AI AGENT NOTES:
 *   - Zero hardcoded CoCT rate factors — delegate fallback math to coctFY2025()
 *   - Fail-closed zoning: never fabricate GR4 defaults; preserve empty-checklist semantics (isAllUserAttested === false)
 *   - Never claim "Audit-Proof" status or Deeds Office / City of Cape Town API verification
 *   - Never default missing yields to 8.5% or any synthetic constant
 * ============================================================
 */

import type {
  DealEvidenceDossier,
  DealRecord,
  DealYieldBasis,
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
  capRate?: number | null;
  monthlyRatesZar?: number;
  netAnnualYield?: number | null;
  yieldBasis?: DealYieldBasis;
};

export const DEAL_DOSSIER_ZAR_OPTIONS = { fallback: 'R 0' } as const;

export const INDICATIVE_YIELD_EXCLUDED_OPEX_FOOTNOTE =
  'Indicative Yield (Rates Only): excludes levies, insurance, repairs, management fees, and vacancy.';

export const UNAVAILABLE_YIELD_FOOTNOTE =
  'Yield unavailable: verified rental income and operating expense inputs are absent.';

export const USER_ENTERED_YIELD_FOOTNOTE =
  'User-entered yield figure; verify lease schedule and full operating expenses externally.';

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
  checklistCompletionMode: 'user_attested';
  isAllUserAttested: boolean;
  /** @deprecated Paired alias for backward compatibility; reflects user-attested checklist completion, not registry verification. */
  isAllVerified: boolean;
}

export interface DealDueDiligenceBanner {
  tone: 'info' | 'warning';
  title: string;
  detail: string;
  drawerSummary: string;
  badgeLabel: string;
  pdfBadgeLabel: string;
  sectionHeading: string;
}

export interface DealYieldDisplay {
  isAvailable: boolean;
  isIndicativeRatesOnly: boolean;
  label: string;
  pdfLabel: string;
  formattedValue: string;
  footnote: string;
}

/**
 * Formats the frozen snapshot label without false "(Audit-Proof)" claims.
 */
export function formatDossierSnapshotLabel(dossier?: DealEvidenceDossier | null): string {
  if (!dossier) return 'Live Draft';
  const version = dossier.snapshotVersion != null ? String(dossier.snapshotVersion).trim() : '';
  return version ? `Snapshot v${version} (Frozen Record)` : 'Snapshot (Frozen Record)';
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
 * Summarize spatial findings and user-attested due-diligence checklist counts for a dossier.
 */
export function deriveDueDiligenceSummary(
  dossier?: DealEvidenceDossier | null,
): DealDueDiligenceSummary {
  const spatialFindings = dossier?.spatialFindings ?? [];
  const dueDiligenceList = dossier?.dueDiligenceChecklist ?? [];
  const verifiedCount = dueDiligenceList.filter(item => item.status === 'verified').length;
  const isAllUserAttested = dueDiligenceList.length > 0 && verifiedCount === dueDiligenceList.length;

  return {
    spatialFindings,
    dueDiligenceList,
    verifiedCount,
    checklistCompletionMode: 'user_attested',
    isAllUserAttested,
    isAllVerified: isAllUserAttested,
  };
}

/**
 * Derives synchronized fail-closed due-diligence banner copy for DealMemoPDFReport,
 * dealMemoPdfBuilder, and DealDossierDrawer. Explicitly distinguishes user-attested
 * internal checklist progress from primary-source statutory registry verification.
 */
export function deriveDueDiligenceBanner(
  summary: DealDueDiligenceSummary,
): DealDueDiligenceBanner {
  const total = summary.dueDiligenceList.length;
  const completed = summary.verifiedCount;
  const pendingCount = Math.max(0, total - completed);

  if (summary.isAllUserAttested) {
    return {
      tone: 'info',
      title: 'INTERNAL CHECKLIST COMPLETE (USER-ATTESTED)',
      detail:
        'All internal checklist items were manually attested by the analyst (not primary-source verified). CapeWise does not integrate with the Cape Town Deeds Office under the Deeds Registries Act 47 of 1937 or official City of Cape Town zoning certificate APIs; Deeds Office title deeds and City of Cape Town zoning certificates require external verification.',
      drawerSummary:
        'Internal checklist complete (user-attested). Deeds Office title deeds and City of Cape Town zoning certificates still require external verification.',
      badgeLabel: `${completed} / ${total} User-Attested`,
      pdfBadgeLabel: `${completed}/${total} ATTESTED`,
      sectionHeading: `5. INTERNAL DUE DILIGENCE CHECKLIST (${completed}/${total} USER-ATTESTED)`,
    };
  }

  return {
    tone: 'warning',
    title:
      total === 0
        ? 'INTERNAL DUE DILIGENCE CHECKLIST: NO ITEMS RECORDED (EXTERNAL VERIFICATION REQUIRED)'
        : `INTERNAL DUE DILIGENCE CHECKLIST: ADVISORY NOTICE (${pendingCount} PENDING REVIEW)`,
    detail:
      'Checklist progress is user-attested only and does not constitute primary-source verification. CapeWise does not integrate with the Cape Town Deeds Office under the Deeds Registries Act 47 of 1937 or official City of Cape Town zoning certificate APIs; Deeds Office title deeds and City of Cape Town zoning certificates require external verification before commitment.',
    drawerSummary:
      total === 0
        ? 'No internal checklist items recorded. Deeds Office title deeds and City of Cape Town zoning certificates require external verification.'
        : `Advisory Notice: ${pendingCount} internal checklist items pending review (user-attested; external statutory verification required).`,
    badgeLabel: `${completed} / ${total} User-Attested`,
    pdfBadgeLabel: `${completed}/${total} ATTESTED`,
    sectionHeading: `5. INTERNAL DUE DILIGENCE CHECKLIST (${completed}/${total} USER-ATTESTED)`,
  };
}

/**
 * Derives fail-closed yield label, formatted value, and disclosure footnote.
 * Never falls back to 8.5% or any hardcoded percentage when yield inputs are absent.
 */
export function deriveDealYieldDisplay(deal: DossierDealRecord): DealYieldDisplay {
  const hasFiniteYield =
    typeof deal.netAnnualYield === 'number' && Number.isFinite(deal.netAnnualYield);

  if (!hasFiniteYield) {
    return {
      isAvailable: false,
      isIndicativeRatesOnly: false,
      label: 'Net Yield',
      pdfLabel: 'NET YIELD',
      formattedValue: 'Unavailable',
      footnote: UNAVAILABLE_YIELD_FOOTNOTE,
    };
  }

  const hasExplicitRentWithoutFullOpex =
    deal.yieldBasis === 'indicative_rates_only' ||
    (deal.yieldBasis !== 'user_supplied' &&
      ((typeof deal.verifiedAnnualRentZar === 'number' && deal.verifiedAnnualRentZar > 0) ||
        (typeof deal.verifiedMonthlyRentZar === 'number' && deal.verifiedMonthlyRentZar > 0) ||
        (typeof deal.comparableMonthlyRentZar === 'number' && deal.comparableMonthlyRentZar > 0)));

  if (hasExplicitRentWithoutFullOpex) {
    return {
      isAvailable: true,
      isIndicativeRatesOnly: true,
      label: 'Indicative Yield (Rates Only)',
      pdfLabel: 'INDICATIVE YIELD (RATES ONLY)',
      formattedValue: `${deal.netAnnualYield}%`,
      footnote: INDICATIVE_YIELD_EXCLUDED_OPEX_FOOTNOTE,
    };
  }

  return {
    isAvailable: true,
    isIndicativeRatesOnly: false,
    label: 'User-Entered Net Yield',
    pdfLabel: 'USER-ENTERED NET YIELD',
    formattedValue: `${deal.netAnnualYield}%`,
    footnote: USER_ENTERED_YIELD_FOOTNOTE,
  };
}
