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
 *   - Enrich DealRecord items with deterministic floorFactor, CoCT FY2025 rates, and fail-closed nullable capRate/netAnnualYield
 *   - Provide deterministic nullable yield sorting and average calculation helpers for pipeline views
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
 *   - compareNullableYields(), computeAverageDealYield()
 *   - resolveDossierZoningInfo()
 *
 * DEPENDENCIES:
 *   - @/types/domain (DealPriority, DealRecord, DealYieldBasis, ZoningEnvelopeSnapshot)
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
 *   - 2026-12-28: Removed hardcoded zoning cap-rate table (6.5%-10.4%) and 8.2% UNVERIFIED
 *     fallback; fail closed to capRate: null and netAnnualYield: null when verified/comparable
 *     rental income is absent. Added compareNullableYields and computeAverageDealYield.
 *   - 2026-12-28: Switched FY2025 tariff import to Turf-free @/services/municipalRatesService.
 *   - 2026-12-27: Created to replace unanchored deal.notes substring matching and hardcoded GR4 fallbacks.
 *
 * AI AGENT NOTES:
 *   - Never read deal.notes to infer zoning, floorFactor, capRate, or CoCT tariff class.
 *   - Never fabricate cap rates, rental income, or synthetic operating expense percentages.
 *   - Never fabricate GR4 height (15m), coverage (60%), or permitted uses when zoningEnvelope is absent.
 * ============================================================
 */

import { DataConfidenceTier } from '@/types/confidence';
import { computeValuationMatrix } from '@/services/municipalRatesService';
import type { DealPriority, DealRecord, DealYieldBasis, ZoningEnvelopeSnapshot } from '@/types/domain';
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

function toPositiveFiniteNumber(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  return raw;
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

function resolveExplicitGrossAnnualRentZar(deal: DealRecord): number | null {
  const annual = toPositiveFiniteNumber(deal.verifiedAnnualRentZar);
  if (annual !== null) return annual;

  const verifiedMonthly = toPositiveFiniteNumber(deal.verifiedMonthlyRentZar);
  if (verifiedMonthly !== null) return verifiedMonthly * 12;

  const comparableMonthly = toPositiveFiniteNumber(deal.comparableMonthlyRentZar);
  if (comparableMonthly !== null) return comparableMonthly * 12;

  return null;
}

export type EnrichedDealRecord = DealRecord & {
  zoning: string;
  floorFactor: number;
  capRate: number | null;
  monthlyRatesZar: number;
  priority: DealPriority;
  netAnnualYield: number | null;
  yieldBasis: DealYieldBasis;
};

/**
 * Enriches a DealRecord using ONLY structured zoning fields
 * (evidenceDossier.zoningEnvelope.zoningCode -> deal.zoningCode -> UNVERIFIED)
 * and canonical municipalRatesService.computeValuationMatrix FY2025 rates.
 *
 * Fail-closed yield underwriting: never fabricates cap rates or rental income
 * from zoning codes. Returns capRate: null and netAnnualYield: null when no
 * verified or comparable rental income (or explicit user-supplied yield) exists.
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

  const explicitGrossAnnualRent = resolveExplicitGrossAnnualRentZar(deal);
  let capRate: number | null = null;
  let netAnnualYield: number | null = null;
  let yieldBasis: DealYieldBasis = 'unavailable';

  if (explicitGrossAnnualRent !== null && (deal.value || 0) > 0) {
    capRate = Number.parseFloat(((explicitGrossAnnualRent / deal.value) * 100).toFixed(1));
    const indicativeNet = ((explicitGrossAnnualRent - monthlyRatesZar * 12) / deal.value) * 100;
    netAnnualYield = Number.parseFloat(indicativeNet.toFixed(1));
    yieldBasis = 'indicative_rates_only';
  } else if (
    deal.yieldBasis === 'user_supplied' &&
    typeof deal.netAnnualYield === 'number' &&
    Number.isFinite(deal.netAnnualYield)
  ) {
    capRate =
      typeof deal.capRate === 'number' && Number.isFinite(deal.capRate)
        ? Number.parseFloat(deal.capRate.toFixed(1))
        : null;
    netAnnualYield = Number.parseFloat(deal.netAnnualYield.toFixed(1));
    yieldBasis = 'user_supplied';
  }

  return {
    ...deal,
    zoning,
    floorFactor,
    capRate,
    monthlyRatesZar,
    priority: ((deal as unknown as { priority?: DealPriority }).priority || 'Medium') as DealPriority,
    netAnnualYield,
    yieldBasis,
  };
}

/**
 * Deterministic comparator for nullable yields: always places null/undefined
 * yields at the bottom regardless of sort direction.
 */
export function compareNullableYields(
  a: number | null | undefined,
  b: number | null | undefined,
  sortOrder: 'asc' | 'desc',
): number {
  const aValid = typeof a === 'number' && Number.isFinite(a);
  const bValid = typeof b === 'number' && Number.isFinite(b);
  if (!aValid && !bValid) return 0;
  if (!aValid) return 1;
  if (!bValid) return -1;
  return sortOrder === 'asc' ? a - b : b - a;
}

/**
 * Computes the mean yield across deals that have a non-null finite yield.
 * Returns null when no deals have an available yield.
 */
export function computeAverageDealYield(
  deals: ReadonlyArray<{ netAnnualYield?: number | null }>,
): string | null {
  let sum = 0;
  let count = 0;
  for (const deal of deals) {
    if (typeof deal.netAnnualYield === 'number' && Number.isFinite(deal.netAnnualYield)) {
      sum += deal.netAnnualYield;
      count += 1;
    }
  }
  if (count === 0) return null;
  return (sum / count).toFixed(1);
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
