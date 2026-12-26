/**
 * ============================================================
 * FILE: src/lib/dealDossierVersioning.ts
 * PURPOSE:
 *   Pure, deterministic helpers for building and versioning
 *   DealEvidenceDossier snapshots whenever underwriting or zoning
 *   inputs change on a property acquisition deal.
 *
 * RESPONSIBILITIES:
 *   - Increment semantic snapshot versions (e.g. "1.0" -> "2.0")
 *   - Detect whether underwriting or zoning parameters changed
 *   - Compute statutory CoCT FY2025 rates via canonical coctFY2025()
 *   - Preserve prior verified snapshots in DealRecord.dossierHistory
 *     for Investment Committee audit review (bounded to 20 snapshots)
 *
 * ARCHITECTURE ROLE:
 *   Pure domain helper consumed by EditDealDialog.tsx, AddDealDialog.tsx,
 *   and unit tests. Free of React/Firestore dependencies.
 *
 * KEY ELEMENTS:
 *   - DealUnderwritingEditInput
 *   - incrementSnapshotVersion
 *   - hasUnderwritingOrZoningChanged
 *   - versionDealEvidenceDossier
 *
 * DEPENDENCIES:
 *   - @/services/SpatialComputationService (coctFY2025)
 *   - @/types/domain (DealRecord, DealEvidenceDossier, StatutoryUnderwritingSnapshot, ZoningEnvelopeSnapshot)
 *   - @/types/confidence (DataConfidenceTier)
 *
 * DATA FLOW:
 *   Input: existing DealRecord + updated underwriting/zoning inputs + actorUid
 *   Output: updated evidenceDossier, bounded dossierHistory, and versionIncremented flag
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for real-time collaborative pipeline with versioned
 *     dossier snapshots and removal of hardcoded GR4/8.5% fallbacks.
 *
 * AI AGENT NOTES:
 *   - Never hardcode CoCT rate factors — always delegate to coctFY2025().
 *   - Never assign `undefined` to object keys written to Firestore.
 * ============================================================
 */

import { coctFY2025 } from '@/services/SpatialComputationService';
import { DataConfidenceTier } from '@/types/confidence';
import type {
  DealEvidenceDossier,
  DealRecord,
  StatutoryUnderwritingSnapshot,
  ZoningEnvelopeSnapshot,
} from '@/types/domain';

const MAX_DOSSIER_HISTORY_LENGTH = 20;

export interface DealUnderwritingEditInput {
  parcelId: string;
  address?: string;
  valuationZar: number;
  targetNetYieldPercent?: number | null;
  zoningCode?: string;
  zoningCategory?: string;
  floorFactor?: number | null;
  maxHeightMeters?: number | null;
  maxCoveragePercent?: number | null;
  primaryPermittedUses?: string[];
  changeSummary?: string;
}

export interface VersionedDossierResult {
  evidenceDossier: DealEvidenceDossier;
  dossierHistory: DealEvidenceDossier[];
  versionIncremented: boolean;
  monthlyRatesZar: number;
}

/**
 * Increments a dossier snapshot version string cleanly ("1.0" -> "2.0").
 * If no prior version exists, returns "1.0".
 */
export function incrementSnapshotVersion(currentVersion?: string | null): string {
  if (!currentVersion || !currentVersion.trim()) {
    return '1.0';
  }
  const match = currentVersion.trim().match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) {
    return '2.0';
  }
  const major = Number.parseInt(match[1], 10);
  if (!Number.isFinite(major) || major < 1) {
    return '2.0';
  }
  return `${major + 1}.0`;
}

function normalizeOptionalString(value?: string | null): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeOptionalNumber(value?: number | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeUses(uses?: string[]): string[] {
  if (!Array.isArray(uses)) return [];
  return uses.map((u) => u.trim()).filter(Boolean);
}

/**
 * Determines whether underwriting or zoning values changed relative to the
 * existing deal / active evidence dossier.
 */
export function hasUnderwritingOrZoningChanged(
  existingDeal: DealRecord,
  input: DealUnderwritingEditInput,
): boolean {
  const existingDossier = existingDeal.evidenceDossier;
  const existingValuation =
    existingDossier?.statutoryUnderwriting?.valuationZar ?? existingDeal.value ?? 0;
  if (Math.round(existingValuation * 100) !== Math.round(input.valuationZar * 100)) {
    return true;
  }

  const existingYield = normalizeOptionalNumber(
    existingDossier?.statutoryUnderwriting?.targetNetYieldPercent ??
      (typeof existingDeal.capRate === 'number' ? existingDeal.capRate : null),
  );
  const nextYield = normalizeOptionalNumber(input.targetNetYieldPercent);
  if (existingYield !== nextYield) {
    return true;
  }

  const existingZoning = existingDossier?.zoningEnvelope;
  if (normalizeOptionalString(existingZoning?.zoningCode) !== normalizeOptionalString(input.zoningCode)) {
    return true;
  }
  if (normalizeOptionalString(existingZoning?.category) !== normalizeOptionalString(input.zoningCategory)) {
    return true;
  }
  if (normalizeOptionalNumber(existingZoning?.floorFactor) !== normalizeOptionalNumber(input.floorFactor)) {
    return true;
  }
  if (normalizeOptionalNumber(existingZoning?.maxHeightMeters) !== normalizeOptionalNumber(input.maxHeightMeters)) {
    return true;
  }
  if (
    normalizeOptionalNumber(existingZoning?.maxCoveragePercent) !==
    normalizeOptionalNumber(input.maxCoveragePercent)
  ) {
    return true;
  }

  if (input.primaryPermittedUses !== undefined) {
    const prevUses = normalizeUses(existingZoning?.primaryPermittedUses);
    const nextUses = normalizeUses(input.primaryPermittedUses);
    if (prevUses.length !== nextUses.length || prevUses.some((u, idx) => u !== nextUses[idx])) {
      return true;
    }
  }

  return false;
}

/**
 * Builds an updated DealEvidenceDossier and preserves the previous snapshot in
 * dossierHistory whenever underwriting or zoning parameters change.
 */
export function versionDealEvidenceDossier(
  existingDeal: DealRecord,
  input: DealUnderwritingEditInput,
  actorUid: string,
  nowIso: string = new Date().toISOString(),
): VersionedDossierResult {
  const existingDossier = existingDeal.evidenceDossier;
  const existingHistory = Array.isArray(existingDeal.dossierHistory)
    ? [...existingDeal.dossierHistory]
    : [];

  const zoningCode = normalizeOptionalString(input.zoningCode);
  const zoningCategory = normalizeOptionalString(input.zoningCategory);
  const floorFactor = normalizeOptionalNumber(input.floorFactor);
  const maxHeightMeters = normalizeOptionalNumber(input.maxHeightMeters);
  const maxCoveragePercent = normalizeOptionalNumber(input.maxCoveragePercent);
  const targetNetYieldPercent = normalizeOptionalNumber(input.targetNetYieldPercent);
  const primaryPermittedUses =
    input.primaryPermittedUses !== undefined
      ? normalizeUses(input.primaryPermittedUses)
      : existingDossier?.zoningEnvelope?.primaryPermittedUses;

  const changed = !existingDossier || hasUnderwritingOrZoningChanged(existingDeal, input);

  // If no underwriting or zoning fields changed and an existing dossier exists,
  // keep the active snapshot version untouched while updating basic address/parcel metadata.
  if (!changed && existingDossier) {
    const preservedDossier: DealEvidenceDossier = {
      ...existingDossier,
      parcelId: input.parcelId.trim() || existingDossier.parcelId,
      ...(input.address !== undefined ? { address: input.address.trim() } : {}),
    };
    return {
      evidenceDossier: preservedDossier,
      dossierHistory: existingHistory,
      versionIncremented: false,
      monthlyRatesZar: existingDossier.statutoryUnderwriting.totalMonthlyMunicipalCostZar,
    };
  }

  const matrix = coctFY2025(input.valuationZar || 0, zoningCode || 'Single Residential 1');
  const rateFactor = matrix.isCommercial
    ? matrix.band.commercialRateFactor
    : matrix.band.residentialRateFactor;

  const statutoryUnderwriting: StatutoryUnderwritingSnapshot = {
    valuationZar: input.valuationZar,
    valuationTier:
      input.valuationZar > 0
        ? DataConfidenceTier.VERIFIED
        : DataConfidenceTier.UNAVAILABLE,
    rateFactor,
    taxableValuationZar: matrix.taxableValueZar,
    rebateDeductionZar: matrix.exemptValueZar,
    monthlyRatesZar: matrix.monthlyPropertyRatesZar,
    fixedWaterTariffZar: matrix.monthlyWaterBaseZar,
    fixedElectricityServiceZar: matrix.monthlyElectricityBaseZar,
    fixedRefuseChargeZar: matrix.monthlyRefuseBaseZar,
    totalMonthlyMunicipalCostZar: matrix.totalMonthlyUtilityEstimateZar,
    ...(targetNetYieldPercent !== null ? { targetNetYieldPercent } : { targetNetYieldPercent: null }),
    formulaReference: `CoCT Municipal Property Rates Act (MPRA) FY2025 via coctFY2025() (${matrix.band.tier})`,
    fiscalYear: 'FY2025',
  };

  const hasAnyZoning =
    Boolean(zoningCode) ||
    Boolean(zoningCategory) ||
    floorFactor !== null ||
    maxHeightMeters !== null ||
    maxCoveragePercent !== null ||
    Boolean(primaryPermittedUses && primaryPermittedUses.length > 0);

  const zoningEnvelope: ZoningEnvelopeSnapshot | undefined = hasAnyZoning
    ? {
        zoningCode: zoningCode || existingDossier?.zoningEnvelope?.zoningCode || '',
        ...(zoningCategory ? { category: zoningCategory } : {}),
        ...(floorFactor !== null ? { floorFactor } : {}),
        ...(maxHeightMeters !== null ? { maxHeightMeters } : {}),
        ...(maxCoveragePercent !== null ? { maxCoveragePercent } : {}),
        ...(primaryPermittedUses && primaryPermittedUses.length > 0
          ? { primaryPermittedUses }
          : {}),
        riskTier: DataConfidenceTier.VERIFIED,
      }
    : undefined;

  const nextVersion = existingDossier
    ? incrementSnapshotVersion(existingDossier.snapshotVersion)
    : '1.0';

  const nextDossier: DealEvidenceDossier = {
    snapshotVersion: nextVersion,
    capturedAt: nowIso,
    capturedByUid: actorUid || 'analyst',
    ...(input.changeSummary ? { changeSummary: input.changeSummary } : {}),
    ...(existingDossier?.coordinates
      ? { coordinates: existingDossier.coordinates }
      : existingDeal.coordinates
        ? { coordinates: existingDeal.coordinates }
        : {}),
    ...(existingDossier?.erfNumber
      ? { erfNumber: existingDossier.erfNumber }
      : existingDeal.erfNumber
        ? { erfNumber: existingDeal.erfNumber }
        : {}),
    parcelId: input.parcelId.trim() || existingDeal.parcelId,
    ...(input.address !== undefined
      ? { address: input.address.trim() }
      : existingDossier?.address
        ? { address: existingDossier.address }
        : {}),
    ...(existingDossier?.areaSqm !== undefined ? { areaSqm: existingDossier.areaSqm } : {}),
    ...(existingDossier?.areaTier !== undefined ? { areaTier: existingDossier.areaTier } : {}),
    statutoryUnderwriting,
    ...(zoningEnvelope ? { zoningEnvelope } : {}),
    spatialFindings: existingDossier?.spatialFindings ?? [],
    dueDiligenceChecklist: existingDossier?.dueDiligenceChecklist ?? [],
  };

  const nextHistory = existingDossier
    ? [existingDossier, ...existingHistory].slice(0, MAX_DOSSIER_HISTORY_LENGTH)
    : existingHistory;

  return {
    evidenceDossier: nextDossier,
    dossierHistory: nextHistory,
    versionIncremented: true,
    monthlyRatesZar: statutoryUnderwriting.totalMonthlyMunicipalCostZar,
  };
}
