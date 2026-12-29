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
  UnderwritingIncomeBasis,
  UnderwritingIncomeSchedule,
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
  netAnnualYield?: number | null;
};

export const DEAL_DOSSIER_ZAR_OPTIONS = { fallback: 'R 0' } as const;

export const ALLOWED_DUE_DILIGENCE_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
] as const;

export const MAX_DUE_DILIGENCE_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export const UNDERWRITING_INCOME_BASIS_LABELS: Record<UnderwritingIncomeBasis, string> = {
  actual_lease: 'Actual Lease',
  market_comparable: 'Market Comparable',
  pro_forma: 'Pro Forma',
};

export type NormalizedChecklistStatus =
  | 'pending'
  | 'self_attested'
  | 'document_backed'
  | 'waived';

export type NormalizedChecklistItem = Omit<UnderwritingChecklistItem, 'status'> & {
  status: NormalizedChecklistStatus;
};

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
  dueDiligenceList: NormalizedChecklistItem[];
  documentBackedCount: number;
  selfAttestedCount: number;
  waivedCount: number;
  pendingCount: number;
  unbackedCount: number;
  /** Strictly equals documentBackedCount (never counts self-attested items). */
  verifiedCount: number;
  /** True only when checklist is non-empty and every item is document_backed. */
  isDocumentBackedComplete: boolean;
  /** Alias for isDocumentBackedComplete. */
  isAllVerified: boolean;
}

export interface UnderwritingNoiSummary {
  schedule: UnderwritingIncomeSchedule;
  incomeBasis: UnderwritingIncomeBasis;
  incomeBasisLabel: string;
  grossAnnualRentZar: number;
  vacancyRatePercent: number;
  vacancyAllowanceZar: number;
  effectiveGrossIncomeZar: number;
  annualMunicipalRatesZar: number;
  annualLeviesZar: number;
  annualInsuranceZar: number;
  annualRepairsZar: number;
  annualManagementFeesZar: number;
  totalOperatingExpensesZar: number;
  netOperatingIncomeZar: number;
  netAnnualYield: number | null;
}

export interface AttachmentValidationResult {
  valid: boolean;
  error: string | null;
}

/**
 * Validates uploaded primary-source due-diligence files against allowed MIME types
 * (PDF, PNG, JPEG) and maximum size limits before storing references on DealRecord.attachments.
 */
export function validateDueDiligenceAttachmentFile(file: {
  type: string;
  size: number;
  name?: string;
}): AttachmentValidationResult {
  const mime = String(file.type ?? '').trim().toLowerCase();
  if (!(ALLOWED_DUE_DILIGENCE_MIME_TYPES as readonly string[]).includes(mime)) {
    return {
      valid: false,
      error: 'Only PDF, PNG, and JPEG primary-source documents are allowed.',
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      error: 'Uploaded file is empty.',
    };
  }
  if (file.size > MAX_DUE_DILIGENCE_ATTACHMENT_BYTES) {
    return {
      valid: false,
      error: 'File exceeds the 10 MB maximum size limit.',
    };
  }
  return { valid: true, error: null };
}

/**
 * Checks whether a checklist item carries complete primary-source document metadata.
 */
export function hasValidChecklistEvidence(item: UnderwritingChecklistItem): boolean {
  const ev = item.evidence;
  if (!ev) return false;
  return (
    typeof ev.attachmentId === 'string' &&
    ev.attachmentId.trim().length > 0 &&
    typeof ev.issuingAuthority === 'string' &&
    ev.issuingAuthority.trim().length > 0 &&
    typeof ev.documentReference === 'string' &&
    ev.documentReference.trim().length > 0 &&
    typeof ev.issueDate === 'string' &&
    ev.issueDate.trim().length > 0 &&
    typeof ev.attestedByUid === 'string' &&
    ev.attestedByUid.trim().length > 0
  );
}

/**
 * Read-normalizes a checklist item so legacy `status: 'verified'` (or malformed
 * `document_backed`) without attachment metadata always normalizes to `'self_attested'`.
 */
export function normalizeChecklistItem(
  item: UnderwritingChecklistItem,
): NormalizedChecklistItem {
  const hasEvidence = hasValidChecklistEvidence(item);
  let normalizedStatus: NormalizedChecklistStatus;

  if (item.status === 'document_backed') {
    normalizedStatus = hasEvidence ? 'document_backed' : 'self_attested';
  } else if (item.status === 'verified') {
    normalizedStatus = hasEvidence ? 'document_backed' : 'self_attested';
  } else if (item.status === 'self_attested') {
    normalizedStatus = 'self_attested';
  } else if (item.status === 'waived') {
    normalizedStatus = 'waived';
  } else {
    normalizedStatus = 'pending';
  }

  return {
    ...item,
    status: normalizedStatus,
  };
}

export function formatChecklistStatusLabel(status: NormalizedChecklistStatus): string {
  switch (status) {
    case 'document_backed':
      return 'Document-Backed';
    case 'self_attested':
      return 'Self-Attested (No Document)';
    case 'waived':
      return 'Waived';
    case 'pending':
    default:
      return 'Pending';
  }
}

export function formatNetAnnualYield(yieldPct: number | null | undefined): string {
  if (typeof yieldPct !== 'number' || !Number.isFinite(yieldPct)) {
    return 'Unavailable';
  }
  return `${yieldPct.toFixed(1)}%`;
}

/**
 * Computes transparent NOI and net annual yield strictly from an explicit
 * `underwritingIncomeSchedule`. Fails closed to `null` when absent.
 */
export function deriveUnderwritingNoiSummary(
  deal: Pick<DealRecord, 'value' | 'evidenceDossier'>,
): UnderwritingNoiSummary | null {
  const schedule = deal.evidenceDossier?.underwritingIncomeSchedule;
  if (!schedule) return null;

  const grossAnnualRentZar = Number(schedule.grossAnnualRentZar);
  if (!Number.isFinite(grossAnnualRentZar) || grossAnnualRentZar < 0) {
    return null;
  }

  const rawVacancy = Number(schedule.vacancyRatePercent);
  const vacancyRatePercent = Number.isFinite(rawVacancy)
    ? Math.min(100, Math.max(0, rawVacancy))
    : 0;
  const vacancyRate = vacancyRatePercent / 100;

  const annualMunicipalRatesZar = Math.max(0, Number(schedule.annualMunicipalRatesZar) || 0);
  const annualLeviesZar = Math.max(0, Number(schedule.annualLeviesZar) || 0);
  const annualInsuranceZar = Math.max(0, Number(schedule.annualInsuranceZar) || 0);
  const annualRepairsZar = Math.max(0, Number(schedule.annualRepairsZar) || 0);
  const annualManagementFeesZar = Math.max(0, Number(schedule.annualManagementFeesZar) || 0);

  const vacancyAllowanceZar = grossAnnualRentZar * vacancyRate;
  const effectiveGrossIncomeZar = grossAnnualRentZar * (1 - vacancyRate);
  const totalOperatingExpensesZar =
    annualMunicipalRatesZar +
    annualLeviesZar +
    annualInsuranceZar +
    annualRepairsZar +
    annualManagementFeesZar;
  const netOperatingIncomeZar = effectiveGrossIncomeZar - totalOperatingExpensesZar;

  const acquisitionValue = Number(deal.value) || 0;
  const netAnnualYield =
    acquisitionValue > 0
      ? Number.parseFloat(((netOperatingIncomeZar / acquisitionValue) * 100).toFixed(1))
      : null;

  const incomeBasis: UnderwritingIncomeBasis =
    schedule.incomeBasis === 'actual_lease' ||
    schedule.incomeBasis === 'market_comparable' ||
    schedule.incomeBasis === 'pro_forma'
      ? schedule.incomeBasis
      : 'pro_forma';

  return {
    schedule,
    incomeBasis,
    incomeBasisLabel: UNDERWRITING_INCOME_BASIS_LABELS[incomeBasis],
    grossAnnualRentZar,
    vacancyRatePercent,
    vacancyAllowanceZar,
    effectiveGrossIncomeZar,
    annualMunicipalRatesZar,
    annualLeviesZar,
    annualInsuranceZar,
    annualRepairsZar,
    annualManagementFeesZar,
    totalOperatingExpensesZar,
    netOperatingIncomeZar,
    netAnnualYield,
  };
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
 * Normalizes legacy `status: 'verified'` items without attachment metadata to `'self_attested'`
 * and gates `isDocumentBackedComplete` / `isAllVerified` strictly on all items reaching `'document_backed'`.
 */
export function deriveDueDiligenceSummary(
  dossier?: DealEvidenceDossier | null,
): DealDueDiligenceSummary {
  const spatialFindings = dossier?.spatialFindings ?? [];
  const rawList = dossier?.dueDiligenceChecklist ?? [];
  const dueDiligenceList = rawList.map(normalizeChecklistItem);

  let documentBackedCount = 0;
  let selfAttestedCount = 0;
  let waivedCount = 0;
  let pendingCount = 0;

  for (const item of dueDiligenceList) {
    if (item.status === 'document_backed') documentBackedCount += 1;
    else if (item.status === 'self_attested') selfAttestedCount += 1;
    else if (item.status === 'waived') waivedCount += 1;
    else pendingCount += 1;
  }

  const unbackedCount = dueDiligenceList.length - documentBackedCount;
  const isDocumentBackedComplete =
    dueDiligenceList.length > 0 && documentBackedCount === dueDiligenceList.length;

  return {
    spatialFindings,
    dueDiligenceList,
    documentBackedCount,
    selfAttestedCount,
    waivedCount,
    pendingCount,
    unbackedCount,
    verifiedCount: documentBackedCount,
    isDocumentBackedComplete,
    isAllVerified: isDocumentBackedComplete,
  };
}
