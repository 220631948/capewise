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
 *   rate calculations to SpatialComputationService.computeValuationMatrix.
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
 *   - @/services/SpatialComputationService (SpatialComputationService)
 *
 * DATA FLOW:
 *   Input:
 *     DealRecord or explicit DMS 2015 zoningCode string
 *   Output:
 *     Structured ZoningEnvelopeSnapshot, enriched deal metrics, or fail-closed DossierZoningInfo
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to replace unanchored deal.notes substring matching and hardcoded GR4 fallbacks.
 *
 * AI AGENT NOTES:
 *   - Never read deal.notes to infer zoning, floorFactor, capRate, or CoCT tariff class.
 *   - Never fabricate GR4 height (15m), coverage (60%), or permitted uses when zoningEnvelope is absent.
 * ============================================================
 */

import { DataConfidenceTier } from '@/types/confidence';
import { classifyZoningToRatesCategory, computeCoctRates } from '@/services/SpatialComputationService';
import type { DealPriority, DealRecord, ZoningEnvelopeSnapshot } from '@/types/domain';
import { COCT_DMS_ZONING_OPTIONS, getZoningDetails } from '@/utils/zoningLookup';

export const UNVERIFIED_ZONING_CODE = 'UNVERIFIED';

const KNOWN_DMS_CODES = new Set(COCT_DMS_ZONING_OPTIONS.map((opt) => opt.code.toUpperCase()));

interface StructuredZoningMetrics {
  floorFactor: number;
  capRate: number;
}

const STRUCTURED_ZONING_METRICS: Record<string, StructuredZoningMetrics> = {
  SR1: { floorFactor: 1.0, capRate: 8.2 },
  SR2: { floorFactor: 1.0, capRate: 8.2 },
  GR1: { floorFactor: 0.9, capRate: 8.8 },
  GR2: { floorFactor: 1.0, capRate: 8.8 },
  GR4: { floorFactor: 1.5, capRate: 8.8 },
  GB1: { floorFactor: 1.5, capRate: 9.8 },
  GB3: { floorFactor: 3.0, capRate: 9.8 },
  GB5: { floorFactor: 4.0, capRate: 9.8 },
  MU1: { floorFactor: 2.0, capRate: 10.4 },
  MU2: { floorFactor: 2.5, capRate: 10.4 },
  LB1: { floorFactor: 1.0, capRate: 9.8 },
  CO1: { floorFactor: 1.2, capRate: 8.2 },
  OS1: { floorFactor: 0.05, capRate: 6.5 },
  GI1: { floorFactor: 2.0, capRate: 9.8 },
  AG: { floorFactor: 0.2, capRate: 6.5 },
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

  const metrics = STRUCTURED_ZONING_METRICS[code];
  return {
    zoningCode: code,
    floorFactor: metrics?.floorFactor,
    riskTier: DataConfidenceTier.ESTIMATED,
  };
}

function getStructuredMetrics(code: string, envelopeFloorFactor?: number): StructuredZoningMetrics {
  const known = STRUCTURED_ZONING_METRICS[code];
  const fallbackCapRate =
    code.startsWith('MU')
      ? 10.4
      : code.startsWith('GB') || code.startsWith('LB') || code.startsWith('GI')
        ? 9.8
        : code.startsWith('GR')
          ? 8.8
          : code === 'AG' || code.startsWith('OS')
            ? 6.5
            : 8.2;

  const floorFactor =
    typeof envelopeFloorFactor === 'number' && Number.isFinite(envelopeFloorFactor)
      ? envelopeFloorFactor
      : known?.floorFactor ?? 0;

  return {
    floorFactor,
    capRate: known?.capRate ?? fallbackCapRate,
  };
}

export type EnrichedDealRecord = DealRecord & {
  zoning: string;
  floorFactor: number;
  capRate: number;
  monthlyRatesZar: number;
  priority: DealPriority;
  netAnnualYield: number;
};

/**
 * Enriches a DealRecord using ONLY structured zoning fields
 * (evidenceDossier.zoningEnvelope.zoningCode -> deal.zoningCode -> UNVERIFIED)
 * and canonical SpatialComputationService.computeValuationMatrix FY2025 rates.
 */
export function enrichDealWithStructuredZoning(deal: DealRecord): EnrichedDealRecord {
  const structuredCode =
    normalizeStructuredZoningCode(deal.evidenceDossier?.zoningEnvelope?.zoningCode) ||
    normalizeStructuredZoningCode(deal.zoningCode);

  const zoning = structuredCode || UNVERIFIED_ZONING_CODE;
  const metrics = structuredCode
    ? getStructuredMetrics(structuredCode, deal.evidenceDossier?.zoningEnvelope?.floorFactor)
    : { floorFactor: 0, capRate: 8.2 };

  const coct = computeCoctRates({
    marketValueZar: Math.max(0, Number.isFinite(deal.value) ? deal.value : 0),
    category: classifyZoningToRatesCategory(zoning),
  });
  const monthlyRatesZar = coct.monthlyRatesZar;
  const estimatedGrossAnnualRent = Math.round((deal.value || 0) * (metrics.capRate / 100));
  const netAnnualYield =
    (deal.value || 0) > 0
      ? ((estimatedGrossAnnualRent - monthlyRatesZar * 12) / deal.value) * 100
      : 0;

  return {
    ...deal,
    zoning,
    floorFactor: metrics.floorFactor,
    capRate: metrics.capRate,
    monthlyRatesZar,
    priority: ((deal as unknown as { priority?: DealPriority }).priority || 'Medium') as DealPriority,
    netAnnualYield: Number.parseFloat(Number(netAnnualYield).toFixed(1)),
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
