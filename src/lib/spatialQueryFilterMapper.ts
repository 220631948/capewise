/**
 * ============================================================
 * FILE: src/lib/spatialQueryFilterMapper.ts
 * PURPOSE:
 *   Pure mapper translating Gemini SpatialQueryFilters into the canonical
 *   UnifiedMapFilters contract consumed by mapFilterStore, useMapFilters,
 *   FilterPanel, and the MapLibre filter engine.
 *
 * RESPONSIBILITIES:
 *   - Normalize municipality and suburb names against known Western Cape
 *     locations so unrecognized free text never wipes out rendered parcels
 *   - Map DMS zoning codes and category labels into canonical filter values
 *   - Translate site area (propertyExtentsMin/Max) and valuation (priceMin/Max)
 *     bounds with finite non-negative guards
 *   - Infer canonical parcel types from keywords without storing owner PII
 *
 * ARCHITECTURE ROLE:
 *   Framework-free pure utility shared by OmniSearchPalette and tests.
 *
 * KEY ELEMENTS:
 *   - mapSpatialQueryFiltersToMapFilters(filters, availableMunicipalities)
 *   - hasMappedSpatialFilters(filters)
 *   - normalizeSpatialMunicipality(raw, availableMunicipalities)
 *   - normalizeSpatialZonings(rawZones)
 *
 * DEPENDENCIES:
 *   - @/services/geminiService (type SpatialQueryFilters)
 *   - @/store/mapFilterStore (UnifiedMapFilters, DEFAULT_MUNICIPALITIES,
 *     ZONING_OPTIONS, normalizeMapFilters, filterKnownWesternCapeLocations,
 *     countActiveMapFilters)
 *
 * DATA FLOW:
 *   Input:  SpatialQueryFilters from geminiService.parseSpatialQuery
 *   Output: Normalized UnifiedMapFilters ready for mapFilterStore.replaceFilters
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Explicitly mapped short codes (COM, RES, IND, MIX, AGRI) in
 *     normalizeSpatialZonings and anchored CoCT community DMS regex to
 *     /^(co\d+|community\b)/i to prevent COM -> Community Use misclassification.
 *   - 2026-12-31: Created to wire OmniSearchPalette AI spatial queries directly
 *     into mapFilterStore and URL search params without dead window events.
 *   - Strict zero-PII contract: only allowlisted municipalities, suburbs,
 *     zoning categories, parcel types, and numeric bounds are emitted.
 * ============================================================
 */

import type { SpatialQueryFilters } from '@/services/geminiService';
import {
  countActiveMapFilters,
  DEFAULT_MUNICIPALITIES,
  filterKnownWesternCapeLocations,
  normalizeMapFilters,
  ZONING_OPTIONS,
  type UnifiedMapFilters,
} from '@/store/mapFilterStore';

/**
 * Normalizes a municipality or suburb string from an AI spatial query to a
 * canonical Western Cape municipality name where possible.
 */
export function normalizeSpatialMunicipality(
  raw: string,
  availableMunicipalities: readonly string[] = DEFAULT_MUNICIPALITIES,
): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower === 'cape town' || lower === 'coct' || lower === 'city of cape town') {
    return 'City of Cape Town';
  }
  const exact = availableMunicipalities.find((m) => m.toLowerCase() === lower);
  if (exact) return exact;
  const partial = availableMunicipalities.find((m) => m.toLowerCase().includes(lower));
  return partial ?? trimmed;
}

/**
 * Normalizes raw zoning codes or category names into canonical filter values
 * recognized by FilterPanel and compileMapFilterExpression.
 */
export function normalizeSpatialZonings(rawZones: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of rawZones) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    const matchedChip = ZONING_OPTIONS.find((opt) => opt.toLowerCase() === lower);
    if (matchedChip) {
      out.add(matchedChip);
      continue;
    }
    if (/^(gb\d*|mu\d*|com\b|commercial|business)/i.test(lower)) out.add('Commercial');
    else if (/^(gi\d*|ri\d*|ind\b|industrial)/i.test(lower)) out.add('Industrial');
    else if (/^(sr\d*|gr\d*|res\b|residential)/i.test(lower)) out.add('Residential');
    else if (/^(mix\b|mixed[\s-]*use)/i.test(lower)) out.add('Mixed Use');
    else if (/^(ag\d*|agri\b|ru\d*|agricultur)/i.test(lower)) out.add('Agricultural');
    else if (/^(os\d*|open\s*space)/i.test(lower)) out.add('Open Space');
    else if (/^(tr\d*|transport)/i.test(lower)) out.add('Transport');
    else if (/^(lb\d*|local\s*business)/i.test(lower)) out.add('Local Business');
    else if (/^(co\d+|community\b)/i.test(lower)) out.add('Community Use');
    else out.add(trimmed);
  }
  return Array.from(out);
}

function sanitizeFiniteBound(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

/**
 * Pure mapper translating `SpatialQueryFilters` into `UnifiedMapFilters`.
 * Rejects unrecognized free-text locations so malformed AI output cannot
 * wipe out rendered parcels on the map.
 */
export function mapSpatialQueryFiltersToMapFilters(
  filters: SpatialQueryFilters | null | undefined,
  availableMunicipalities: readonly string[] = DEFAULT_MUNICIPALITIES,
): UnifiedMapFilters {
  if (!filters || typeof filters !== 'object') {
    return normalizeMapFilters({});
  }

  const municipalities =
    availableMunicipalities.length > 0 ? availableMunicipalities : DEFAULT_MUNICIPALITIES;

  const candidateLocations: string[] = [];
  if (typeof filters.municipality === 'string' && filters.municipality.trim()) {
    const normalized = normalizeSpatialMunicipality(filters.municipality, municipalities);
    if (normalized) {
      candidateLocations.push(normalized);
    }
  }

  const normalizedZonings = Array.isArray(filters.zoning)
    ? normalizeSpatialZonings(filters.zoning)
    : [];

  const inferredParcelTypes: string[] = [];
  if (typeof filters.keyword === 'string' && filters.keyword.trim()) {
    const kwLower = filters.keyword.toLowerCase();
    if (/\bfarms?\b/.test(kwLower)) inferredParcelTypes.push('Farm');
    if (/\berf\b|\berven\b/.test(kwLower)) inferredParcelTypes.push('Erf');
    if (/\bpublic\s+place\b/.test(kwLower)) inferredParcelTypes.push('Public Place');
    if (/\bagricultur/.test(kwLower)) inferredParcelTypes.push('Agricultural');

    if (candidateLocations.length === 0) {
      const matchedMuni = municipalities.find((m) => kwLower.includes(m.toLowerCase()));
      if (matchedMuni) {
        candidateLocations.push(matchedMuni);
      } else if (/\bcape\s+town\b/.test(kwLower)) {
        candidateLocations.push('City of Cape Town');
      }
    }
  }

  const validLocations = filterKnownWesternCapeLocations(
    candidateLocations,
    'spatialQueryFilterMapper',
  );

  return normalizeMapFilters({
    locations: validLocations,
    zoning: normalizedZonings,
    zonings: normalizedZonings,
    propertyTypes: inferredParcelTypes,
    areaMin: sanitizeFiniteBound(filters.propertyExtentsMin),
    areaMax: sanitizeFiniteBound(filters.propertyExtentsMax),
    priceMin: sanitizeFiniteBound(filters.priceMin),
    priceMax: sanitizeFiniteBound(filters.priceMax),
  });
}

/**
 * Returns true when at least one mapped spatial filter criterion is active.
 */
export function hasMappedSpatialFilters(filters: UnifiedMapFilters): boolean {
  return countActiveMapFilters(filters) > 0;
}
