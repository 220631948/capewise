/**
 * ============================================================
 * FILE: src/utils/wayleaveScreenerHelpers.ts
 * PURPOSE:
 *   Pure domain helpers for the public /wayleave-screener route and
 *   in-map CorridorWayleavePanel B2B lead handoff: preset Cape Town
 *   EPSG:4326 corridors, coordinate input parsing with fail-closed
 *   validation, sanitized POST /api/leads/interest payload construction,
 *   and prefilled /pilot URL generation.
 *
 * RESPONSIBILITIES:
 *   - Provide realistic Cape Town EPSG:4326 [longitude, latitude] corridor presets
 *   - Parse GeoJSON LineString, Feature<LineString>, JSON coordinate arrays,
 *     and newline-separated "lng, lat" text into validated LineString tuples
 *   - Delegate coordinate validation to validateCorridorLineString()
 *   - Build sanitized lead payloads for POST /api/leads/interest with
 *     source="wayleave-screener", trench length, and conflict count metadata
 *   - Build prefilled /pilot links for B2B Team and Enterprise upgrades
 *
 * ARCHITECTURE ROLE:
 *   Framework-free utility module consumed by WayleaveScreenerPage,
 *   CorridorB2BUpgradeCard, CorridorWayleavePanel, and unit tests.
 *
 * KEY ELEMENTS:
 *   - WAYLEAVE_CORRIDOR_PRESETS
 *   - parseCorridorCoordinatesInput
 *   - formatCorridorCoordinatesText
 *   - sanitizeWayleaveLeadSource
 *   - buildWayleaveLeadPayload
 *   - buildCorridorPilotUrl
 *
 * DEPENDENCIES:
 *   - @/services/corridor/corridorWayleaveService (validateCorridorLineString, types)
 *
 * DATA FLOW:
 *   Input: Preset selection, pasted coordinate text, or CorridorWayleaveScreeningResult
 *   Output: Validated [lng, lat][] coordinates, sanitized lead JSON payload, or /pilot URL
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Included truncated layers in unverifiedLayerCount, added
 *     truncatedLayerCount and statutoryTriggerCount metadata, and noted partial
 *     coverage in the 600-character capped lead summary.
 *   - 2026-12-31: Initial implementation for public /wayleave-screener B2B funnel.
 *
 * AI AGENT NOTES:
 *   - Never bypass validateCorridorLineString() when parsing coordinates.
 *   - Keep lead notes capped at 600 characters to match server.ts /api/leads/interest.
 * ============================================================
 */

import {
  DEFAULT_CORRIDOR_HALF_WIDTH_METERS,
  validateCorridorLineString,
  type CorridorLngLat,
  type CorridorWayleaveScreeningResult,
} from '@/services/corridor/corridorWayleaveService';

export interface WayleaveCorridorPreset {
  id: string;
  name: string;
  suburb: string;
  summary: string;
  halfWidthMeters: number;
  coordinates: readonly CorridorLngLat[];
}

export const WAYLEAVE_SCREENER_LEAD_SOURCE = 'wayleave-screener' as const;

/**
 * Representative Cape Town EPSG:4326 [longitude, latitude] street-trench presets
 * for instant public wayleave screening without requiring a map draw session.
 */
export const WAYLEAVE_CORRIDOR_PRESETS: readonly WayleaveCorridorPreset[] = Object.freeze([
  {
    id: 'rondebosch-claremont',
    name: 'Rondebosch – Claremont Main Rd',
    suburb: 'Rondebosch / Claremont',
    summary: '~1.0 km southern suburbs fibre feeder corridor near rail & heritage overlays',
    halfWidthMeters: DEFAULT_CORRIDOR_HALF_WIDTH_METERS,
    coordinates: [
      [18.47, -33.96],
      [18.47, -33.9645],
      [18.47, -33.969],
    ],
  },
  {
    id: 'century-city-montague',
    name: 'Century City – Montague Gardens',
    suburb: 'Century City',
    summary: '~1.3 km commercial ducting route near wetlands and substation infrastructure',
    halfWidthMeters: 20,
    coordinates: [
      [18.5095, -33.8925],
      [18.5155, -33.8895],
      [18.522, -33.8865],
    ],
  },
  {
    id: 'sea-point-green-point',
    name: 'Sea Point – Green Point Main Rd',
    suburb: 'Sea Point',
    summary: '~1.2 km high-density Atlantic Seaboard FTTH distribution route',
    halfWidthMeters: 15,
    coordinates: [
      [18.3875, -33.9165],
      [18.394, -33.9125],
      [18.3995, -33.909],
    ],
  },
]);

export function formatCorridorCoordinatesText(coordinates: readonly CorridorLngLat[]): string {
  return coordinates.map(([lng, lat]) => `${lng.toFixed(6)}, ${lat.toFixed(6)}`).join('\n');
}

function extractCoordinatesFromJson(parsed: unknown): CorridorLngLat[] | null {
  if (Array.isArray(parsed)) {
    return parsed as CorridorLngLat[];
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (obj.type === 'LineString' && Array.isArray(obj.coordinates)) {
      return obj.coordinates as CorridorLngLat[];
    }
    if (
      obj.type === 'Feature' &&
      obj.geometry &&
      typeof obj.geometry === 'object' &&
      (obj.geometry as Record<string, unknown>).type === 'LineString' &&
      Array.isArray((obj.geometry as Record<string, unknown>).coordinates)
    ) {
      return (obj.geometry as Record<string, unknown>).coordinates as CorridorLngLat[];
    }
    if (
      obj.type === 'FeatureCollection' &&
      Array.isArray(obj.features) &&
      obj.features.length > 0
    ) {
      const firstLine = obj.features.find(
        (feature) =>
          feature &&
          typeof feature === 'object' &&
          (feature as Record<string, unknown>).geometry &&
          ((feature as Record<string, unknown>).geometry as Record<string, unknown>).type ===
            'LineString',
      ) as { geometry?: { coordinates?: unknown } } | undefined;
      if (firstLine?.geometry && Array.isArray(firstLine.geometry.coordinates)) {
        return firstLine.geometry.coordinates as CorridorLngLat[];
      }
    }
  }
  return null;
}

/**
 * Parses pasted EPSG:4326 LineString text (GeoJSON Feature/LineString, JSON array
 * of [lng, lat] tuples, or newline-separated "lng, lat" pairs) and validates via
 * validateCorridorLineString().
 */
export function parseCorridorCoordinatesInput(raw: string): [number, number][] {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(
      'Paste at least 2 EPSG:4326 [longitude, latitude] coordinates or pick a preset route.',
    );
  }

  let candidate: CorridorLngLat[] | null = null;

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error(
        'Invalid JSON coordinate input. Paste a GeoJSON LineString, a JSON [[lng, lat], ...] array, or one "lng, lat" pair per line.',
      );
    }
    candidate = extractCoordinatesFromJson(parsed);
    if (!candidate) {
      throw new Error(
        'JSON input must be a GeoJSON LineString, Feature<LineString>, or array of [longitude, latitude] tuples.',
      );
    }
  } else {
    const lines = trimmed
      .split(/[\r\n;]+/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const parsedTuples: CorridorLngLat[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const cleaned = lines[i].replace(/^\[|\]$/g, '').trim();
      const parts = cleaned
        .split(/[,\s]+/)
        .map((part) => part.trim())
        .filter((part) => part.length > 0);

      if (parts.length < 2) {
        throw new Error(
          `Line ${i + 1} must contain a longitude and latitude pair (for example: 18.4700, -33.9600).`,
        );
      }

      const lng = Number(parts[0]);
      const lat = Number(parts[1]);
      parsedTuples.push([lng, lat]);
    }
    candidate = parsedTuples;
  }

  return validateCorridorLineString(candidate);
}

export function sanitizeWayleaveLeadSource(rawSource: string | null | undefined): string {
  const cleaned = (rawSource ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  return cleaned || WAYLEAVE_SCREENER_LEAD_SOURCE;
}

export function sanitizeSingleLineText(raw: string | null | undefined, maxLength: number): string {
  return (raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export type WayleaveLeadIntent = 'team_workspace' | 'single_dossier' | 'general';

export interface WayleaveLeadPayload {
  email: string;
  intent: WayleaveLeadIntent;
  source: string;
  erfNumber: string;
  suburb: string;
  note: string;
  trenchLengthMeters: number | null;
  trenchLengthKm: number | null;
  conflictCount: number;
  unverifiedLayerCount: number;
  truncatedLayerCount: number;
  statutoryTriggerCount: number;
}

export interface BuildWayleaveLeadInput {
  email: string;
  intent: WayleaveLeadIntent;
  source?: string;
  userNote?: string;
  suburb?: string;
  result: CorridorWayleaveScreeningResult | null;
}

export function buildWayleaveLeadPayload(input: BuildWayleaveLeadInput): WayleaveLeadPayload {
  const source = sanitizeWayleaveLeadSource(input.source ?? WAYLEAVE_SCREENER_LEAD_SOURCE);
  const trenchLengthMeters = input.result ? Math.round(input.result.geometry.trenchLengthMeters) : null;
  const trenchLengthKm = input.result ? Number(input.result.geometry.trenchLengthKm.toFixed(2)) : null;
  const conflictCount = input.result
    ? input.result.conflicts.filter((c) => c.status === 'conflict').length
    : 0;
  const truncatedLayerCount = input.result ? input.result.truncatedLayerCount : 0;
  const unverifiedLayerCount = input.result ? input.result.incompleteLayerCount : 0;
  const statutoryTriggerCount = input.result
    ? input.result.statutoryTriggers.filter((t) => t.status === 'triggered').length
    : 0;

  const corridorLabel = sanitizeSingleLineText(
    input.result?.corridorName ?? 'Proposed Trench Corridor',
    80,
  );
  const suburb = sanitizeSingleLineText(input.suburb || corridorLabel, 120);

  const coverageSummary =
    unverifiedLayerCount > 0
      ? truncatedLayerCount > 0
        ? `Partial coverage: ${unverifiedLayerCount} incomplete (${truncatedLayerCount} truncated)`
        : `Partial coverage: ${unverifiedLayerCount} unverified`
      : null;

  const summaryParts: string[] = [
    `Corridor: ${corridorLabel}`,
    trenchLengthMeters !== null && trenchLengthKm !== null
      ? `Trench: ${trenchLengthMeters} m (${trenchLengthKm.toFixed(2)} km, +/-${input.result?.geometry.halfWidthMeters ?? DEFAULT_CORRIDOR_HALF_WIDTH_METERS}m)`
      : 'Trench: not yet screened',
    input.result
      ? input.result.homesPassedStatus === 'verified' && input.result.homesPassedCount !== null
        ? `Homes passed: ${input.result.homesPassedCount}`
        : input.result.homesPassedStatus === 'truncated' && input.result.homesPassedCount !== null
          ? `Homes passed: ${input.result.homesPassedCount}+ (truncated)`
          : 'Homes passed: unverified'
      : null,
    `Conflict layers: ${conflictCount}/${input.result?.conflicts.length ?? 5}`,
    statutoryTriggerCount > 0 ? `Statutory triggers: ${statutoryTriggerCount}` : null,
    coverageSummary,
  ].filter((part): part is string => Boolean(part));

  const cleanedUserNote = sanitizeSingleLineText(input.userNote ?? '', 260);
  if (cleanedUserNote) {
    summaryParts.push(`Notes: ${cleanedUserNote}`);
  }

  return {
    email: input.email.trim().toLowerCase(),
    intent: input.intent,
    source,
    erfNumber: '',
    suburb,
    note: summaryParts.join(' | ').slice(0, 600),
    trenchLengthMeters,
    trenchLengthKm,
    conflictCount,
    unverifiedLayerCount,
    truncatedLayerCount,
    statutoryTriggerCount,
  };
}

export interface BuildCorridorPilotUrlInput {
  source: string;
  intent?: WayleaveLeadIntent;
  corridorName?: string | null;
  trenchLengthMeters?: number | null;
  conflictCount?: number | null;
}

export function buildCorridorPilotUrl(input: BuildCorridorPilotUrlInput): string {
  const params = new URLSearchParams();
  params.set('intent', input.intent ?? 'team_workspace');
  params.set('source', sanitizeWayleaveLeadSource(input.source));

  const contextParts: string[] = [];
  const cleanName = sanitizeSingleLineText(input.corridorName ?? '', 64);
  if (cleanName) {
    contextParts.push(cleanName);
  }
  if (typeof input.trenchLengthMeters === 'number' && Number.isFinite(input.trenchLengthMeters)) {
    contextParts.push(`${Math.round(input.trenchLengthMeters)}m`);
  }
  if (typeof input.conflictCount === 'number' && Number.isFinite(input.conflictCount)) {
    contextParts.push(`${input.conflictCount} conflicts`);
  }

  if (contextParts.length > 0) {
    params.set('suburb', contextParts.join(' · ').slice(0, 120));
  }

  return `/pilot?${params.toString()}`;
}
