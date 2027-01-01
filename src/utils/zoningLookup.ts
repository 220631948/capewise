/**
 * ============================================================
 * FILE: src/utils/zoningLookup.ts
 * PURPOSE:
 *   Thin adapter over the canonical City of Cape Town DMS 2015 schedule
 *   repository (`dmsScheduleRepository` / `data/statutory/coct-dms-2015.json`)
 *   that resolves any zoning code or descriptive string into the legacy
 *   `ZoningRestrictionDetails` interface consumed by map popups, deals,
 *   watchlists, and PDF property reports.
 *
 * RESPONSIBILITIES:
 *   - Preserve the `ZoningRestrictionDetails` and `ZoningCodeOption` contracts
 *   - Expose `COCT_DMS_ZONING_OPTIONS` across all 28 canonical DMS 2015 zones
 *   - Delegate all statutory limits (FAR, height, coverage, setbacks, uses)
 *     to `dmsScheduleRepository` with O(1) bounded caching
 *
 * ARCHITECTURE ROLE:
 *   Adapter layer over `src/services/permitwise/DmsScheduleRepository.ts`
 *   ensuring uniform statutory parameters across `pdfGenerator.ts`,
 *   `FeaturePopup.tsx`, `dealZoningUtils.ts`, `AddDealDialog.tsx`, and
 *   `WatchlistsPage.tsx`.
 *
 * KEY ELEMENTS:
 *   - ZoningRestrictionDetails, ZoningCodeOption interfaces
 *   - COCT_DMS_ZONING_OPTIONS list (all 28 DMS 2015 zones)
 *   - getZoningDetails()
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/DmsScheduleRepository
 *
 * DATA FLOW:
 *   Input:
 *     zoningRaw: string (code or descriptive name)
 *   Output:
 *     ZoningRestrictionDetails derived from canonical `DmsZoneRules`
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Merged master industrial/RI token-boundary matching and keyword
 *     fallbacks (GI1, GI2, RI) into the canonical 28-zone `dmsScheduleRepository` adapter.
 *   - 2026-12-30: Replaced hardcoded 12-code ZONING_DATABASE with a thin adapter
 *     over `dmsScheduleRepository` covering all canonical CoCT DMS 2015 zones
 *     and fixing drifted FAR values (GR4 1.5, GB3 2.0, MU1 1.5, MU2 4.0, GB7 12.0).
 *   - 2026-12-24: Exported COCT_DMS_ZONING_OPTIONS and ZoningCodeOption for structured zoning pickers.
 *
 * AI AGENT NOTES:
 *   - Never hardcode statutory FAR, height, coverage, or setback tables here;
 *     all values must flow from `data/statutory/coct-dms-2015.json` via
 *     `dmsScheduleRepository`.
 * ============================================================
 */

import {
  dmsScheduleRepository,
  normalizeDmsZoneCode,
  type DmsZoneCategory,
  type DmsZoneRules,
} from '@/services/permitwise/DmsScheduleRepository';

export interface ZoningRestrictionDetails {
  code: string;
  name: string;
  category: 'Residential' | 'Commercial' | 'Mixed Use' | 'Industrial' | 'Community' | 'Open Space' | 'Transport' | 'Other';
  primaryUses: string[];
  consentUses: string[];
  maxHeight: string;
  maxCoverage: string;
  far: string; // Floor Area Ratio
  setbacks: {
    street: string;
    side: string;
    rear: string;
  };
  restrictionsSummary: string[];
  developmentOpportunityScore: number; // 0 - 100
}

export interface ZoningCodeOption {
  code: string;
  name: string;
  category: ZoningRestrictionDetails['category'];
}

function mapDmsCategory(category: DmsZoneCategory): ZoningRestrictionDetails['category'] {
  switch (category) {
    case 'RESIDENTIAL':
      return 'Residential';
    case 'COMMERCIAL':
      return 'Commercial';
    case 'MIXED_USE':
      return 'Mixed Use';
    case 'INDUSTRIAL':
      return 'Industrial';
    case 'COMMUNITY':
      return 'Community';
    case 'OPEN_SPACE':
      return 'Open Space';
    default:
      return 'Other';
  }
}

function formatFar(floorFactor?: number): string {
  const value = typeof floorFactor === 'number' && Number.isFinite(floorFactor) ? floorFactor : 1.0;
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}

function formatMeters(meters?: number, fallback = 0): string {
  const value = typeof meters === 'number' && Number.isFinite(meters) ? meters : fallback;
  return `${value.toFixed(1)}m`;
}

function deriveOpportunityScore(rules: DmsZoneRules): number {
  const far = rules.maxFloorFactor ?? 1.0;
  if (rules.category === 'OPEN_SPACE') return 20;
  if (rules.category === 'COMMUNITY') return 60;
  if (rules.category === 'COMMERCIAL' || rules.category === 'MIXED_USE') {
    return Math.min(98, Math.max(78, Math.round(78 + Math.min(far, 12) * 1.6)));
  }
  if (rules.category === 'INDUSTRIAL') {
    return Math.min(90, Math.max(80, Math.round(78 + far * 4)));
  }
  return Math.min(92, Math.max(65, Math.round(62 + far * 10)));
}

function toZoningRestrictionDetails(rules: DmsZoneRules): ZoningRestrictionDetails {
  const restrictionsSummary: string[] = [rules.statutoryNotice];
  if (rules.bylawSection) {
    restrictionsSummary.push(`Statutory reference: ${rules.bylawSection}`);
  }
  if (typeof rules.minParkingBaysPerUnit === 'number' && Number.isFinite(rules.minParkingBaysPerUnit)) {
    restrictionsSummary.push(
      `Standard off-street parking baseline: ${rules.minParkingBaysPerUnit} bays/unit (PT1/PT2 concessions subject to DMS Item 137)`,
    );
  }

  return {
    code: rules.code,
    name: rules.name,
    category: mapDmsCategory(rules.category),
    primaryUses: rules.primaryUses.map((u) => u.useName),
    consentUses: rules.consentUses.map((u) => u.useName),
    maxHeight: formatMeters(rules.maxHeightM, 10.0),
    maxCoverage: `${rules.maxCoveragePct ?? 50}%`,
    far: formatFar(rules.maxFloorFactor),
    setbacks: {
      street: formatMeters(rules.streetSetbackM, 3.5),
      side: formatMeters(rules.commonSetbackM, 3.0),
      rear: formatMeters(rules.rearSetbackM ?? rules.commonSetbackM, 3.0),
    },
    restrictionsSummary,
    developmentOpportunityScore: deriveOpportunityScore(rules),
  };
}

// Pre-built lookup map over all 28 canonical DMS 2015 zones
const CANONICAL_ZONING_MAP: Readonly<Record<string, ZoningRestrictionDetails>> = Object.freeze(
  Object.fromEntries(
    dmsScheduleRepository.zoneCodes.map((code) => {
      const rules = dmsScheduleRepository.getZoneRules(code)!;
      return [code, toZoningRestrictionDetails(rules)];
    }),
  ),
);

// Sorted longest-first with token-boundary matchers to prevent substring collisions (e.g. RI inside INDUSTRIAL)
const ZONING_KEYS: readonly string[] = Object.freeze(
  [...dmsScheduleRepository.zoneCodes].sort((a, b) => b.length - a.length),
);
const ZONING_KEY_MATCHERS: ReadonlyArray<{ key: string; regex: RegExp }> = Object.freeze(
  ZONING_KEYS.map((key) => ({
    key,
    regex: new RegExp(`(^|[^A-Z0-9])${key}([^A-Z0-9]|$)`),
  })),
);

export const COCT_DMS_ZONING_OPTIONS: readonly ZoningCodeOption[] = Object.freeze(
  dmsScheduleRepository.zoneCodes.map((code) => {
    const entry = CANONICAL_ZONING_MAP[code];
    return {
      code: entry.code,
      name: entry.name,
      category: entry.category,
    };
  }),
);

// Bounded Map cache for O(1) zoning detail lookup during repeated spatial/property evaluations
const CACHE_LIMIT = 500;
const zoningLookupCache = new Map<string, ZoningRestrictionDetails>();

function resolveByKeywordOrFallback(zoningRaw: string, normalized: string): ZoningRestrictionDetails {
  if (normalized.includes('RISK INDUSTRY') || normalized.includes('RISK-INDUSTRY') || normalized.includes('NOXIOUS')) {
    return CANONICAL_ZONING_MAP.RI;
  }
  if (
    normalized.includes('GENERAL INDUSTRIAL 2') ||
    normalized.includes('GI 2') ||
    normalized.includes('GI-2') ||
    normalized.includes('HEAVY INDUSTRY')
  ) {
    return CANONICAL_ZONING_MAP.GI2;
  }
  if (normalized.includes('GENERAL INDUSTRIAL 1') || normalized.includes('GI 1') || normalized.includes('GI-1')) {
    return CANONICAL_ZONING_MAP.GI1;
  }
  if (normalized.includes('BUSINESS') || normalized.includes('RETAIL') || normalized.includes('COMMERCIAL')) {
    return CANONICAL_ZONING_MAP.GB1;
  }
  if (normalized.includes('MIXED')) {
    return CANONICAL_ZONING_MAP.MU1;
  }
  if (normalized.includes('FLAT') || normalized.includes('APARTMENT') || normalized.includes('GENERAL RES')) {
    return CANONICAL_ZONING_MAP.GR2;
  }
  if (normalized.includes('INDUSTRIAL') || normalized.includes('FACTORY')) {
    return CANONICAL_ZONING_MAP.GI1;
  }
  if (normalized.includes('SCHOOL') || normalized.includes('COMMUNITY') || normalized.includes('CIVIC')) {
    return CANONICAL_ZONING_MAP.CO1;
  }
  if (normalized.includes('PARK') || normalized.includes('OPEN SPACE') || normalized.includes('CONSERVATION')) {
    return CANONICAL_ZONING_MAP.OS1;
  }

  return {
    ...CANONICAL_ZONING_MAP.SR1,
    name: zoningRaw.length > 3 ? zoningRaw : `Zoning Code (${zoningRaw})`,
    code: normalized.slice(0, 6) || 'SR1',
  };
}

/**
 * Resolves comprehensive City of Cape Town statutory zoning details from any zoning string or code
 * using the canonical 28-zone `dmsScheduleRepository` (`data/statutory/coct-dms-2015.json`).
 */
export function getZoningDetails(zoningRaw?: string): ZoningRestrictionDetails {
  if (!zoningRaw) {
    return CANONICAL_ZONING_MAP.SR1;
  }

  const cached = zoningLookupCache.get(zoningRaw);
  if (cached) {
    return cached;
  }

  const normalized = normalizeDmsZoneCode(zoningRaw);
  let result: ZoningRestrictionDetails | undefined;

  // 1. Direct canonical repository match (handles all 28 zones + R1/R2 aliases)
  const directRules = dmsScheduleRepository.getZoneRules(normalized);
  if (directRules) {
    result = CANONICAL_ZONING_MAP[directRules.code];
  }

  // 2. Token-boundary match for composite GIS strings (e.g. "GB7 - General Business", "SR2-Commercial")
  //    without letting short codes like RI collide with words like INDUSTRIAL.
  if (!result) {
    for (const { key, regex } of ZONING_KEY_MATCHERS) {
      if (regex.test(normalized)) {
        result = CANONICAL_ZONING_MAP[key];
        break;
      }
    }
  }

  // 3. Descriptive keyword fallback
  if (!result) {
    result = resolveByKeywordOrFallback(zoningRaw, normalized);
  }

  if (zoningLookupCache.size >= CACHE_LIMIT) {
    zoningLookupCache.clear();
  }
  zoningLookupCache.set(zoningRaw, result);

  return result;
}
