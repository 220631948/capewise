/**
 * ============================================================
 * FILE: src/components/deals/dealZoningUtils.ts
 * PURPOSE:
 *   Structured DMS 2015 zoning resolution, envelope construction,
 *   deal pipeline enrichment, and fail-closed dossier zoning lookup
 *   for CapeWise property deals. Never infers zoning from free-text
 *   deal notes and never fabricates General Residential 4 defaults.
 *
 * RESPONSIBILITIES:
 *   - Normalize structured zoning codes from evidenceDossier.zoningEnvelope or DealRecord.zoningCode
 *   - Build ZoningEnvelopeSnapshot records from explicit COCT DMS 2015 selections (returning undefined when unverified)
 *   - Enrich DealRecord items with deterministic floorFactor, capRate, CoCT FY2025 rates, and netAnnualYield
 *   - Resolve fail-closed dossier zoning info for DealDossierDrawer and DealMemoPDFReport
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-logic module consumed by DealsPage, AddDealDialog,
 *   DealDossierDrawer, and DealMemoPDFReport. Delegates all municipal
 *   rate calculations to computeValuationMatrix in municipalRatesService.
 *
 * KEY ELEMENTS:
 *   - UNVERIFIED_ZONING_CODE
 *   - normalizeStructuredZoningCode()
 *   - buildZoningEnvelopeFromCode()
 *   - enrichDealWithStructuredZoning()
 *   - resolveDossierZoningInfo()
 *
 * DEPENDENCIES:
 *   - @/types/domain (DealPriority, DealRecord, ZoningEnvelopeSnapshot)
 *   - @/types/confidence (DataConfidenceTier)
 *   - @/utils/zoningLookup (COCT_DMS_ZONING_OPTIONS, getZoningDetails)
 *   - @/services/municipalRatesService (computeValuationMatrix)
 *
 * DATA FLOW:
 *   Input:
 *     DealRecord or explicit DMS 2015 zoningCode string
 *   Output:
 *     Structured ZoningEnvelopeSnapshot, enriched deal metrics, or fail-closed DossierZoningInfo
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Switched FY2025 tariff import to Turf-free @/services/municipalRatesService.
 *   - 2026-12-27: Created to replace unanchored deal.notes substring matching and hardcoded GR4 fallbacks.
 *
 * AI AGENT NOTES:
 *   - Never read deal.notes to infer zoning, floorFactor, capRate, or CoCT tariff class.
 *   - Never fabricate GR4 height (15m), coverage (60%), or permitted uses when zoningEnvelope is absent.
 * ============================================================
 */

import { DataConfidenceTier } from '@/types/confidence';
import { computeValuationMatrix } from '@/services/municipalRatesService';
import type { DealPriority, DealRecord, ZoningEnvelopeSnapshot } from '@/types/domain';
import { COCT_DMS_ZONING_OPTIONS, getZoningDetails } from '@/utils/zoningLookup';

export const UNVERIFIED_ZONING_CODE = 'UNVERIFIED';

const KNOWN_DMS_CODES = new Set(COCT_DMS_ZONING_OPTIONS.map((opt) => opt.code.toUpperCase()));

const STRUCTURED_ZONING_FLOOR_FACTORS: Record<string, number> = {
  SR1: 1.0,
  SR2: 1.0,
  GR1: 0.9,
  GR2: 1.0,
  GR4: 1.5,
  GB1: 1.5,
  GB3: 3.0,
  GB5: 4.0,
  MU1: 2.0,
  MU2: 2.5,
  LB1: 1.0,
  CO1: 1.2,
  OS1: 0.05,
  GI1: 2.0,
  AG: 0.2,
};

function parseLeadingNumber(raw?: string): number | undefined {
  if (!raw) return undefined;
  const match = raw.match(/\d+(?:\.\d+)?/);
  if (!match) return undefined;
  const parsed = Number.parseFloat(match[0]);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Normalizes an explicit structured zoning code (never free-text notes).
 * Returns '' when absent or explicitly UNVERIFIED.
 */
export function normalizeStructuredZoningCode(rawCode?: string | null): string {
  const trimmed = String(rawCode ?? '').trim().toUpperCase();
  if (!trimmed || trimmed === UNVERIFIED_ZONING_CODE) {
    return '';
  }
  return trimmed;
}

/**
 * Builds a ZoningEnvelopeSnapshot for an explicitly selected DMS 2015 zoning code.
 * Returns undefined when zoning is unverified so downstream views remain fail-closed.
 */
export function buildZoningEnvelopeFromCode(rawCode?: string | null): ZoningEnvelopeSnapshot | undefined {
  const code = normalizeStructuredZoningCode(rawCode);
  if (!code) return undefined;

  if (KNOWN_DMS_CODES.has(code)) {
    const details = getZoningDetails(code);
    return {
      zoningCode: details.code,
      description: details.name,
      category: details.category,
      floorFactor: parseLeadingNumber(details.far),
      maxHeightMeters: parseLeadingNumber(details.maxHeight),
      maxCoveragePercent: parseLeadingNumber(details.maxCoverage),
      primaryPermittedUses: [...details.primaryUses],
      riskTier: DataConfidenceTier.ESTIMATED,
    };
  }

  const floorFactor = STRUCTURED_ZONING_FLOOR_FACTORS[code];
  return {
    zoningCode: code,
    floorFactor,
    riskTier: DataConfidenceTier.ESTIMATED,
  };
}

function getStructuredFloorFactor(code: string, envelopeFloorFactor?: number): number {
  if (typeof envelopeFloorFactor === 'number' && Number.isFinite(envelopeFloorFactor)) {
    return envelopeFloorFactor;
  }
  return STRUCTURED_ZONING_FLOOR_FACTORS[code] ?? 0;
}

function computeNetAnnualYieldFromSchedule(deal: DealRecord): number | null {
  const schedule = deal.evidenceDossier?.underwritingIncomeSchedule;
  if (!schedule) return null;

  const grossAnnualRentZar = Number(schedule.grossAnnualRentZar);
  const acquisitionValue = Number(deal.value) || 0;
  if (!Number.isFinite(grossAnnualRentZar) || grossAnnualRentZar < 0 || acquisitionValue <= 0) {
    return null;
  }

  const rawVacancy = Number(schedule.vacancyRatePercent);
  const vacancyRate = Number.isFinite(rawVacancy)
    ? Math.min(100, Math.max(0, rawVacancy)) / 100
    : 0;

  const totalOpex =
    Math.max(0, Number(schedule.annualMunicipalRatesZar) || 0) +
    Math.max(0, Number(schedule.annualLeviesZar) || 0) +
    Math.max(0, Number(schedule.annualInsuranceZar) || 0) +
    Math.max(0, Number(schedule.annualRepairsZar) || 0) +
    Math.max(0, Number(schedule.annualManagementFeesZar) || 0);

  const noi = grossAnnualRentZar * (1 - vacancyRate) - totalOpex;
  return Number.parseFloat(((noi / acquisitionValue) * 100).toFixed(1));
}

export type EnrichedDealRecord = DealRecord & {
  zoning: string;
  floorFactor: number;
  monthlyRatesZar: number;
  priority: DealPriority;
  netAnnualYield: number | null;
};

/**
 * Enriches a DealRecord using ONLY structured zoning fields
 * (evidenceDossier.zoningEnvelope.zoningCode -> deal.zoningCode -> UNVERIFIED),
 * canonical SpatialComputationService.computeValuationMatrix FY2025 rates,
 * and explicit evidenceDossier.underwritingIncomeSchedule NOI (failing closed to null).
 */
export function enrichDealWithStructuredZoning(deal: DealRecord): EnrichedDealRecord {
  const structuredCode =
    normalizeStructuredZoningCode(deal.evidenceDossier?.zoningEnvelope?.zoningCode) ||
    normalizeStructuredZoningCode(deal.zoningCode);

  const zoning = structuredCode || UNVERIFIED_ZONING_CODE;
  const floorFactor = structuredCode
    ? getStructuredFloorFactor(structuredCode, deal.evidenceDossier?.zoningEnvelope?.floorFactor)
    : 0;

  const coct = computeValuationMatrix(deal.value || 0, zoning, '2025');
  const monthlyRatesZar = coct.monthlyPropertyRatesZar;
  const netAnnualYield = computeNetAnnualYieldFromSchedule(deal);

  return {
    ...deal,
    zoning,
    floorFactor,
    monthlyRatesZar,
    priority: ((deal as unknown as { priority?: DealPriority }).priority || 'Medium') as DealPriority,
    netAnnualYield,
  };
}

export interface ResolvedDossierZoningInfo {
  isVerified: boolean;
  zoningCode: string;
  category: string | null;
  floorFactor: number | null;
  maxHeightMeters: number | null;
  maxCoveragePercent: number | null;
  primaryPermittedUses: string[];
}

/**
 * Resolves zoning display data for DealDossierDrawer and DealMemoPDFReport.
 * Fail-closed: never fabricates General Residential 4, 15m, 60%, or GR4 uses
 * when evidenceDossier.zoningEnvelope is absent.
 */
export function resolveDossierZoningInfo(
  deal: DealRecord & { zoning?: string },
): ResolvedDossierZoningInfo {
  const envelope = deal.evidenceDossier?.zoningEnvelope;
  if (envelope) {
    const code = normalizeStructuredZoningCode(envelope.zoningCode) || normalizeStructuredZoningCode(deal.zoningCode) || UNVERIFIED_ZONING_CODE;
    return {
      isVerified: true,
      zoningCode: code,
      category: envelope.category || envelope.description || null,
      floorFactor: typeof envelope.floorFactor === 'number' && Number.isFinite(envelope.floorFactor) ? envelope.floorFactor : null,
      maxHeightMeters: typeof envelope.maxHeightMeters === 'number' && Number.isFinite(envelope.maxHeightMeters) ? envelope.maxHeightMeters : null,
      maxCoveragePercent: typeof envelope.maxCoveragePercent === 'number' && Number.isFinite(envelope.maxCoveragePercent) ? envelope.maxCoveragePercent : null,
      primaryPermittedUses: Array.isArray(envelope.primaryPermittedUses) ? envelope.primaryPermittedUses : [],
    };
  }

  const structuredCode =
    normalizeStructuredZoningCode(deal.zoningCode) ||
    normalizeStructuredZoningCode(deal.zoning);

  return {
    isVerified: false,
    zoningCode: structuredCode || UNVERIFIED_ZONING_CODE,
    category: null,
    floorFactor: null,
    maxHeightMeters: null,
    maxCoveragePercent: null,
    primaryPermittedUses: [],
  };
}
