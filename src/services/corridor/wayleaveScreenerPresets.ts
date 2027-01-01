/**
 * ============================================================
 * FILE: src/services/corridor/wayleaveScreenerPresets.ts
 * PURPOSE:
 *   Curated Cape Town fibre/civil trenching corridor presets, WGS84 LineString
 *   coordinate parser (delegating strict validation to validateCorridorLineString),
 *   and non-PII URL query parameter builders for the public /wayleave-screener
 *   route.
 *
 * RESPONSIBILITIES:
 *   - Export curated Cape Town WGS84 corridor presets for instant guest screening
 *   - Parse pasted WGS84 coordinates (JSON array, GeoJSON LineString/Feature,
 *     or newline-separated lng,lat pairs) and validate via validateCorridorLineString
 *   - Provide deterministic URL query param parsing and building (preset, halfWidth, name)
 *
 * ARCHITECTURE ROLE:
 *   Pure browser- and Node-safe utility module consumed by WayleaveScreenerPage
 *   and unit tests. Zero network or DOM dependencies.
 *
 * KEY ELEMENTS:
 *   - CorridorPreset, CAPE_TOWN_CORRIDOR_PRESETS
 *   - getCorridorPresetById
 *   - parsePastedCorridorCoordinates
 *   - parseWayleaveHalfWidth, buildWayleaveScreenerSearchParams, buildWayleaveScreenerPath
 *
 * DEPENDENCIES:
 *   - ./corridorWayleaveService (validateCorridorLineString, DEFAULT_CORRIDOR_HALF_WIDTH_METERS, MAX_CORRIDOR_HALF_WIDTH_METERS)
 *
 * DATA FLOW:
 *   Input: Preset ID, pasted WGS84 coordinate text, or URLSearchParams
 *   Output: Validated [lng, lat][] LineString coordinates and canonical URL paths
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for public /wayleave-screener route.
 * ============================================================
 */

import {
  DEFAULT_CORRIDOR_HALF_WIDTH_METERS,
  MAX_CORRIDOR_HALF_WIDTH_METERS,
  validateCorridorLineString,
  type CorridorLngLat,
} from './corridorWayleaveService';

export interface CorridorPreset {
  readonly id: string;
  readonly name: string;
  readonly suburb: string;
  readonly summary: string;
  readonly halfWidthMeters: number;
  readonly coordinates: readonly CorridorLngLat[];
}

export const CAPE_TOWN_CORRIDOR_PRESETS: readonly CorridorPreset[] = Object.freeze([
  {
    id: 'claremont-main-road',
    name: 'Claremont – Rondebosch Main Rd Fibre Backbone',
    suburb: 'Claremont / Rondebosch',
    summary:
      'High-density Southern Suburbs arterial trench crossing the Southern Line rail reserve and heritage precincts.',
    halfWidthMeters: 15,
    coordinates: [
      [18.4648, -33.9806],
      [18.4664, -33.9742],
      [18.4682, -33.9675],
      [18.4701, -33.9608],
    ],
  },
  {
    id: 'century-city-coastal',
    name: 'Century City – Milnerton Coastal Duct',
    suburb: 'Century City / Milnerton',
    summary:
      'Commercial-to-residential distribution corridor bordering Intaka Island wetlands and substation feeders.',
    halfWidthMeters: 20,
    coordinates: [
      [18.5112, -33.8924],
      [18.5048, -33.8886],
      [18.4976, -33.8842],
      [18.4912, -33.8794],
    ],
  },
  {
    id: 'cbd-woodstock-ring',
    name: 'Cape Town CBD – Woodstock Metro Ring',
    suburb: 'Cape Town CBD / Woodstock',
    summary:
      'Inner-city dark-fibre ring traversing heritage overlays, rail yards, and high-voltage municipal feeders.',
    halfWidthMeters: 15,
    coordinates: [
      [18.4241, -33.9249],
      [18.4315, -33.9258],
      [18.4392, -33.9267],
      [18.4465, -33.9278],
    ],
  },
]);

export function getCorridorPresetById(id: string | null | undefined): CorridorPreset | null {
  if (!id) return null;
  const normalized = id.trim().toLowerCase();
  return CAPE_TOWN_CORRIDOR_PRESETS.find((preset) => preset.id === normalized) ?? null;
}

/**
 * Formats coordinates as readable JSON array text for the pasted-coordinates textarea.
 */
export function formatCorridorCoordinatesText(coordinates: readonly CorridorLngLat[]): string {
  return JSON.stringify(
    coordinates.map(([lng, lat]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))]),
    null,
    2,
  );
}

/**
 * Parses user-pasted WGS84 LineString coordinates in any of three formats:
 *   1. JSON array of [lng, lat] tuples: `[[18.46, -33.98], [18.47, -33.96]]`
 *   2. GeoJSON LineString or Feature<LineString>
 *   3. Newline-separated `lng, lat` or `lng lat` coordinate pairs
 *
 * All parsed coordinates are strictly validated by `validateCorridorLineString`.
 */
export function parsePastedCorridorCoordinates(rawText: string): [number, number][] {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error(
      'Paste at least 2 WGS84 [longitude, latitude] coordinate pairs to screen a corridor.',
    );
  }

  let candidate: unknown = null;

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        candidate = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (obj.type === 'LineString' && Array.isArray(obj.coordinates)) {
          candidate = obj.coordinates;
        } else if (
          obj.type === 'Feature' &&
          obj.geometry &&
          typeof obj.geometry === 'object' &&
          (obj.geometry as Record<string, unknown>).type === 'LineString' &&
          Array.isArray((obj.geometry as Record<string, unknown>).coordinates)
        ) {
          candidate = (obj.geometry as Record<string, unknown>).coordinates;
        } else {
          throw new Error(
            'JSON input must be a [[lng, lat], ...] array, a GeoJSON LineString, or a GeoJSON Feature<LineString>.',
          );
        }
      }
    } catch (err) {
      if (err instanceof SyntaxError) {
        throw new Error(
          'Invalid JSON syntax. Paste a [[lng, lat], ...] array, GeoJSON LineString, or one "lng, lat" pair per line.',
        );
      }
      throw err;
    }
  } else {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));

    const tuples: [number, number][] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const parts = lines[i].split(/[\s,;]+/).filter((p) => p.length > 0);
      if (parts.length < 2) {
        throw new Error(
          `Line ${i + 1} must contain a longitude and latitude pair (e.g. "18.4648, -33.9806").`,
        );
      }
      tuples.push([Number(parts[0]), Number(parts[1])]);
    }
    candidate = tuples;
  }

  return validateCorridorLineString(candidate as readonly CorridorLngLat[]);
}

export function parseWayleaveHalfWidth(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > MAX_CORRIDOR_HALF_WIDTH_METERS) {
    return null;
  }
  return Math.round(parsed);
}

export interface WayleaveScreenerUrlParams {
  preset?: string | null;
  halfWidth?: number | null;
  name?: string | null;
}

export function buildWayleaveScreenerSearchParams(
  input: WayleaveScreenerUrlParams,
): URLSearchParams {
  const params = new URLSearchParams();
  if (input.preset && getCorridorPresetById(input.preset)) {
    params.set('preset', input.preset);
  }
  if (
    typeof input.halfWidth === 'number' &&
    Number.isFinite(input.halfWidth) &&
    input.halfWidth >= 1 &&
    input.halfWidth <= MAX_CORRIDOR_HALF_WIDTH_METERS &&
    input.halfWidth !== DEFAULT_CORRIDOR_HALF_WIDTH_METERS
  ) {
    params.set('halfWidth', String(Math.round(input.halfWidth)));
  }
  const trimmedName = input.name?.trim() ?? '';
  if (trimmedName.length > 0 && trimmedName.length <= 120) {
    params.set('name', trimmedName);
  }
  return params;
}

export function buildWayleaveScreenerPath(input: WayleaveScreenerUrlParams): string {
  const query = buildWayleaveScreenerSearchParams(input).toString();
  return query ? `/wayleave-screener?${query}` : '/wayleave-screener';
}
