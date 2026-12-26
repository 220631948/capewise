/**
 * ============================================================
 * FILE: src/components/deals/dealEditUtils.ts
 * PURPOSE:
 *   Pure form-state initialization and update-payload builder for inline
 *   deal editing inside DealDossierDrawer. Recalculates statutory municipal
 *   rates via coctFY2025() whenever valuation or zoning changes, and omits
 *   immutable provenance fields (ownerUid, tenantId, id, createdAt).
 *
 * RESPONSIBILITIES:
 *   - Convert a DealRecord into controlled DealEditFormValues
 *   - Build sanitized Partial<DealRecord> update payloads for updateDeal()
 *   - Recalculate StatutoryUnderwritingSnapshot via coctFY2025() when value
 *     or zoning changes
 *   - Parse optional numeric fields without fabricating silent defaults
 *
 * ARCHITECTURE ROLE:
 *   Pure domain/form helper consumed by DealDossierDrawer.tsx and unit tested
 *   independently of React DOM.
 *
 * KEY ELEMENTS:
 *   - DealEditFormValues (interface)
 *   - createInitialEditValues, buildDealUpdatePayload, computeStatutorySnapshot
 *
 * DEPENDENCIES:
 *   - @/services/SpatialComputationService (coctFY2025)
 *   - @/types/domain (DealRecord, DealPriority, DealEvidenceDossier, StatutoryUnderwritingSnapshot, ZoningEnvelopeSnapshot)
 *   - @/types/confidence (DataConfidenceTier)
 *
 * DATA FLOW:
 *   Input: existing DealRecord + DealEditFormValues
 *   Output: Partial<DealRecord> with recalculated coctFY2025 underwriting
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for inline dossier editing and statutory recalculation.
 *
 * AI AGENT NOTES:
 *   - Never hardcode CoCT rates — always delegate to coctFY2025().
 *   - Never include ownerUid or tenantId in returned update payloads.
 * ============================================================
 */

import { coctFY2025 } from '@/services/SpatialComputationService';
import { DataConfidenceTier } from '@/types/confidence';
import type {
  DealEvidenceDossier,
  DealPriority,
  DealRecord,
  StatutoryUnderwritingSnapshot,
  ZoningEnvelopeSnapshot,
} from '@/types/domain';

export interface DealEditFormValues {
  projectName: string;
  value: string;
  priority: DealPriority;
  expectedCloseDate: string;
  notes: string;
  assignedTo: string[];
  netAnnualYield: string;
  zoningCode: string;
  zoningCategory: string;
  floorFactor: string;
  maxHeightMeters: string;
  maxCoveragePercent: string;
  primaryPermittedUses: string;
}

function parseOptionalFiniteNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function computeStatutorySnapshot(
  valuationZar: number,
  zoningCode: string | undefined,
  existingTier?: DataConfidenceTier,
): StatutoryUnderwritingSnapshot {
  const safeVal = Number.isFinite(valuationZar) && valuationZar >= 0 ? valuationZar : 0;
  const matrix = coctFY2025(safeVal, zoningCode?.trim() || 'Single Residential 1');
  const rateFactor = matrix.isCommercial
    ? matrix.band.commercialRateFactor
    : matrix.band.residentialRateFactor;

  return {
    valuationZar: safeVal,
    valuationTier: existingTier ?? DataConfidenceTier.COMPUTED,
    rateFactor,
    taxableValuationZar: matrix.taxableValueZar,
    rebateDeductionZar: matrix.exemptValueZar,
    monthlyRatesZar: matrix.monthlyPropertyRatesZar,
    fixedWaterTariffZar: matrix.monthlyWaterBaseZar,
    fixedElectricityServiceZar: matrix.monthlyElectricityBaseZar,
    fixedRefuseChargeZar: matrix.monthlyRefuseBaseZar,
    totalMonthlyMunicipalCostZar: matrix.totalMonthlyUtilityEstimateZar,
    formulaReference: `CoCT MPRA FY2025 (${matrix.band.tier})`,
    fiscalYear: 'FY2025',
  };
}

export function createInitialEditValues(
  deal: DealRecord & {
    netAnnualYield?: number | null;
    zoning?: string;
    floorFactor?: number;
  },
): DealEditFormValues {
  const env = deal.evidenceDossier?.zoningEnvelope;
  const rawYield =
    typeof deal.netAnnualYield === 'number' && Number.isFinite(deal.netAnnualYield)
      ? String(deal.netAnnualYield)
      : '';

  return {
    projectName: deal.projectName ?? '',
    value: Number.isFinite(deal.value) ? String(deal.value) : '',
    priority: deal.priority ?? 'Medium',
    expectedCloseDate: typeof deal.expectedCloseDate === 'string' ? deal.expectedCloseDate.slice(0, 10) : '',
    notes: deal.notes ?? '',
    assignedTo: Array.isArray(deal.assignedTo) ? [...deal.assignedTo] : [],
    netAnnualYield: rawYield,
    zoningCode: env?.zoningCode ?? '',
    zoningCategory: env?.category ?? '',
    floorFactor: typeof env?.floorFactor === 'number' && Number.isFinite(env.floorFactor) ? String(env.floorFactor) : '',
    maxHeightMeters:
      typeof env?.maxHeightMeters === 'number' && Number.isFinite(env.maxHeightMeters)
        ? String(env.maxHeightMeters)
        : '',
    maxCoveragePercent:
      typeof env?.maxCoveragePercent === 'number' && Number.isFinite(env.maxCoveragePercent)
        ? String(env.maxCoveragePercent)
        : '',
    primaryPermittedUses: Array.isArray(env?.primaryPermittedUses)
      ? env.primaryPermittedUses.join(', ')
      : '',
  };
}

export function buildDealUpdatePayload(
  deal: DealRecord,
  values: DealEditFormValues,
): Partial<DealRecord> {
  const nextProjectName = values.projectName.trim() || deal.projectName || deal.parcelId;
  const parsedValue = Number(values.value);
  const nextValue = Number.isFinite(parsedValue) && parsedValue >= 0 ? parsedValue : deal.value || 0;
  const nextNetYield = parseOptionalFiniteNumber(values.netAnnualYield);

  const zoningCode = values.zoningCode.trim();
  const zoningCategory = values.zoningCategory.trim();
  const floorFactor = parseOptionalFiniteNumber(values.floorFactor);
  const maxHeightMeters = parseOptionalFiniteNumber(values.maxHeightMeters);
  const maxCoveragePercent = parseOptionalFiniteNumber(values.maxCoveragePercent);
  const permittedUses = values.primaryPermittedUses
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  const existingDossier = deal.evidenceDossier;
  const existingZoningCode = existingDossier?.zoningEnvelope?.zoningCode ?? '';
  const hasAnyZoningInput = Boolean(
    zoningCode ||
      zoningCategory ||
      floorFactor !== undefined ||
      maxHeightMeters !== undefined ||
      maxCoveragePercent !== undefined ||
      permittedUses.length > 0,
  );

  let nextZoningEnvelope: ZoningEnvelopeSnapshot | undefined = existingDossier?.zoningEnvelope;
  if (hasAnyZoningInput) {
    nextZoningEnvelope = {
      ...(existingDossier?.zoningEnvelope ?? {}),
      zoningCode,
      ...(zoningCategory ? { category: zoningCategory } : {}),
      ...(floorFactor !== undefined ? { floorFactor } : {}),
      ...(maxHeightMeters !== undefined ? { maxHeightMeters } : {}),
      ...(maxCoveragePercent !== undefined ? { maxCoveragePercent } : {}),
      ...(permittedUses.length > 0 ? { primaryPermittedUses: permittedUses } : {}),
    };
  } else {
    nextZoningEnvelope = undefined;
  }

  const valueChanged = nextValue !== (deal.value || 0);
  const zoningChanged = zoningCode !== existingZoningCode;
  const needsRecalc = valueChanged || zoningChanged || !existingDossier?.statutoryUnderwriting;

  const statutoryUnderwriting = needsRecalc
    ? computeStatutorySnapshot(
        nextValue,
        zoningCode || existingZoningCode || undefined,
        existingDossier?.statutoryUnderwriting?.valuationTier,
      )
    : existingDossier.statutoryUnderwriting;

  const nextDossier: DealEvidenceDossier = {
    snapshotVersion: existingDossier?.snapshotVersion ?? '1.0',
    capturedAt: existingDossier?.capturedAt ?? new Date().toISOString(),
    capturedByUid: existingDossier?.capturedByUid ?? deal.ownerUid,
    parcelId: existingDossier?.parcelId ?? deal.parcelId,
    ...(existingDossier?.erfNumber ? { erfNumber: existingDossier.erfNumber } : {}),
    ...(existingDossier?.address ?? deal.address ? { address: existingDossier?.address ?? deal.address } : {}),
    ...(existingDossier?.coordinates ?? deal.coordinates
      ? { coordinates: existingDossier?.coordinates ?? deal.coordinates }
      : {}),
    ...(existingDossier?.areaSqm !== undefined ? { areaSqm: existingDossier.areaSqm } : {}),
    ...(existingDossier?.areaTier ? { areaTier: existingDossier.areaTier } : {}),
    statutoryUnderwriting,
    ...(nextZoningEnvelope ? { zoningEnvelope: nextZoningEnvelope } : {}),
    spatialFindings: existingDossier?.spatialFindings ?? [],
    dueDiligenceChecklist: existingDossier?.dueDiligenceChecklist ?? [],
  };

  const uniqueAssignees = Array.from(
    new Set(values.assignedTo.map((uid) => uid.trim()).filter(Boolean)),
  );

  const payload: Partial<DealRecord> = {
    projectName: nextProjectName,
    value: nextValue,
    priority: values.priority,
    expectedCloseDate: values.expectedCloseDate.trim() || '',
    notes: values.notes.trim(),
    assignedTo: uniqueAssignees,
    netAnnualYield: nextNetYield !== undefined ? nextNetYield : null,
    evidenceDossier: nextDossier,
  };

  return payload;
}
