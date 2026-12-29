/**
 * ============================================================
 * FILE: src/utils/cadastralQuery.ts
 * PURPOSE:
 *   Shared, framework-free Cape Town cadastral query parser, ArcGIS REST
 *   WHERE-clause sanitizer, and CoCT Property FeatureServer lookup helper.
 *   Detects SG26 (26-char), SG21 (21-char), and "Erf <N> [in <Suburb>]"
 *   inputs for geocoder pre-passes and agent parcel lookups.
 *
 * RESPONSIBILITIES:
 *   - Extract SG26_CODE, SG21 prefix, or Erf number + optional suburb via
 *     lightweight regex matching with zero false positives on street addresses.
 *   - Sanitize allowed characters and escape single quotes for ArcGIS REST
 *     WHERE clauses targeting SG26_CODE, PRTY_NMBR, and OFC_SBRB_NAME.
 *   - Compute and validate EPSG:4326 [lng, lat] centroids from GeoJSON
 *     features using coordinateGuards (rejecting Null Island [0, 0]).
 *   - Query CoCT Property FeatureServer using an injected fetch function.
 *
 * ARCHITECTURE ROLE:
 *   Leaf utility imported by src/server/routes/geocodeRoutes.ts,
 *   src/agent-core/tools/osmGeocoder.ts, src/server/routes/agentStreamRoutes.ts,
 *   and src/source_connectors/cctOpenDataClient.ts. Strictly free of Express,
 *   Firebase, Turf, and Node-only APIs.
 *
 * KEY ELEMENTS:
 *   - parseCadastralQuery, buildCadastralWhereClause, escapeArcGisLiteral
 *   - extractValidFeatureCentroid, formatCadastralParcelLabel
 *   - queryCoctPropertyByWhere, queryCoctPropertyByPoint
 *
 * DEPENDENCIES:
 *   - geojson (type-only: Feature, FeatureCollection, Position)
 *   - ../config/cctOpenDataConfig (CCT_OPEN_DATA_CONFIG)
 *   - ./coordinateGuards (NULL_ISLAND_EPSILON_EXACT, isValidLngLat)
 *
 * DATA FLOW:
 *   Input: Raw natural-language query string or structured cadastral fields.
 *   Output: Parsed cadastral descriptor, safe ArcGIS WHERE clause, or
 *     validated EPSG:4326 GeoJSON features / centroids.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial implementation for cadastral pre-pass in geocoders
 *     and wired parcel_lookup in agentStreamRoutes.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of Express, Firebase, and Node-only APIs.
 *   - Always pass an injected fetch implementation; never call global fetch
 *     unconditionally inside shared helpers.
 *   - All coordinates are EPSG:4326 [lng, lat] validated against Null Island.
 * ============================================================
 */

import type { Feature, FeatureCollection, Position } from 'geojson';
import { CCT_OPEN_DATA_CONFIG } from '../config/cctOpenDataConfig';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isValidLngLat,
} from './coordinateGuards';

export const COCT_PROPERTY_OUT_FIELDS =
  'OBJECTID,SG26_CODE,SL_LAND_PRCL_KEY,ADR_NO,ADR_NO_SFX,STR_NAME,LU_STR_NAME_TYPE,OFC_SBRB_NAME,ALT_NAME,WARD_NAME,PRTY_NMBR,ZONING,Shape__Area';

export type ParsedCadastralQuery =
  | { kind: 'sg26'; sg26Code: string }
  | { kind: 'sg21'; sg21Code: string }
  | { kind: 'erf'; erfNo: string; suburb?: string };

// South African Surveyor-General keys:
// - SG26: 1 province letter + 3 major region digits + 4 minor region alphanumeric + 18 digits (26 chars)
// - SG21: 1 province letter + 3 major region digits + 4 minor region alphanumeric + 13 digits (21 chars)
const SG26_REGEX = /\b([A-Z]\d{3}[A-Z0-9]{4}\d{18})\b/i;
const SG21_REGEX = /\b([A-Z]\d{3}[A-Z0-9]{4}\d{13})\b/i;

// Matches "Erf 1234", "Erf 1234-RE", "Erf 1234 Sea Point", "Erf 1234, Sea Point",
// "Erf 1234 in Sea Point", "Erf 1234, Bo-Kaap, Cape Town".
const ERF_REGEX =
  /\berf\s+(\d{1,8}(?:-re)?)(?:\b(?:\s*,\s*|\s+(?:in|at)\s+|\s+)([A-Za-z][A-Za-z0-9\s'-]{1,50}?))?(?=\s*(?:,\s*(?:cape\s+town|western\s+cape|south\s+africa)\b|[.,;?!]|$))/i;

const GEO_SUFFIXES = ['CAPE TOWN', 'WESTERN CAPE', 'SOUTH AFRICA'] as const;

function stripTrailingGeoSuffix(normalizedUpper: string): string {
  let result = normalizedUpper;
  let stripped = true;
  while (stripped) {
    stripped = false;
    for (const suffix of GEO_SUFFIXES) {
      if (result === suffix) {
        return '';
      }
      if (result.endsWith(` ${suffix}`)) {
        result = result.slice(0, -(suffix.length + 1)).trim();
        stripped = true;
      }
    }
  }
  return result;
}

/**
 * Escapes single quotes for ArcGIS REST SQL string literals (`'` -> `''`).
 */
export function escapeArcGisLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

/**
 * Sanitizes an SG26 or SG21 key to strictly uppercase ASCII alphanumerics.
 */
export function sanitizeSgKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Sanitizes an erf / property number (`PRTY_NMBR`) to uppercase alphanumerics and hyphen.
 */
export function sanitizeErfNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^0-9A-Z-]/g, '');
}

/**
 * Sanitizes a suburb name (`OFC_SBRB_NAME`) to allowed characters `[A-Z0-9\s'-]`
 * and escapes single quotes for ArcGIS SQL string literals.
 */
export function sanitizeSuburbForWhere(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s'-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return escapeArcGisLiteral(cleaned);
}

/**
 * Lightweight regex pre-pass that extracts a Cape Town SG26 key, SG21 prefix,
 * or `Erf <number>` (with optional suburb) from natural-language input.
 * Returns `null` for regular street addresses and landmarks.
 */
export function parseCadastralQuery(raw: string): ParsedCadastralQuery | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const sg26Match = SG26_REGEX.exec(trimmed);
  if (sg26Match) {
    const sg26Code = sanitizeSgKey(sg26Match[1]);
    if (sg26Code.length === 26) {
      return { kind: 'sg26', sg26Code };
    }
  }

  const sg21Match = SG21_REGEX.exec(trimmed);
  if (sg21Match) {
    const sg21Code = sanitizeSgKey(sg21Match[1]);
    if (sg21Code.length === 21) {
      return { kind: 'sg21', sg21Code };
    }
  }

  const erfMatch = ERF_REGEX.exec(trimmed);
  if (erfMatch) {
    const erfNo = sanitizeErfNumber(erfMatch[1]);
    if (!erfNo) return null;

    let suburb: string | undefined;
    if (erfMatch[2]) {
      const normalized = erfMatch[2]
        .replace(/[^A-Za-z0-9\s'-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();
      const candidate = stripTrailingGeoSuffix(normalized);
      if (candidate.length >= 2) {
        suburb = candidate;
      }
    }

    return suburb ? { kind: 'erf', erfNo, suburb } : { kind: 'erf', erfNo };
  }

  return null;
}

/**
 * Builds a sanitized ArcGIS REST `WHERE` clause for CoCT Property FeatureServer
 * targeting `SG26_CODE`, `PRTY_NMBR`, and `OFC_SBRB_NAME`.
 */
export function buildCadastralWhereClause(
  parsed: ParsedCadastralQuery
): string | null {
  if (parsed.kind === 'sg26') {
    const key = sanitizeSgKey(parsed.sg26Code);
    if (key.length !== 26) return null;
    return `SG26_CODE = '${escapeArcGisLiteral(key)}'`;
  }

  if (parsed.kind === 'sg21') {
    const key = sanitizeSgKey(parsed.sg21Code);
    if (key.length !== 21) return null;
    return `SG26_CODE LIKE '${escapeArcGisLiteral(key)}%'`;
  }

  const erfNo = sanitizeErfNumber(parsed.erfNo);
  if (!erfNo) return null;
  const escapedErf = escapeArcGisLiteral(erfNo);

  if (parsed.suburb) {
    const escapedSuburb = sanitizeSuburbForWhere(parsed.suburb);
    if (escapedSuburb.length >= 2) {
      return `PRTY_NMBR = '${escapedErf}' AND OFC_SBRB_NAME LIKE '${escapedSuburb}%'`;
    }
  }

  return `PRTY_NMBR = '${escapedErf}'`;
}

function ringCentroid(ring: Position[]): [number, number] | null {
  if (!Array.isArray(ring) || ring.length === 0) return null;
  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  // Exclude duplicate closing vertex if present
  const len =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.length - 1
      : ring.length;

  for (let i = 0; i < len; i += 1) {
    const pt = ring[i];
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    sumLng += lng;
    sumLat += lat;
    count += 1;
  }
  if (count === 0) return null;
  const lng = sumLng / count;
  const lat = sumLat / count;
  return isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_EXACT) ? [lng, lat] : null;
}

/**
 * Extracts a validated EPSG:4326 `[lng, lat]` centroid from a GeoJSON Feature.
 * Rejects Null Island `[0, 0]`, NaN, and out-of-range coordinates.
 */
export function extractValidFeatureCentroid(
  feature: Feature | null | undefined
): [number, number] | null {
  if (!feature || !feature.geometry) return null;
  const geom = feature.geometry;

  if (geom.type === 'Point') {
    const [lng, lat] = geom.coordinates;
    return isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_EXACT)
      ? [Number(lng), Number(lat)]
      : null;
  }

  if (geom.type === 'Polygon') {
    const outer = geom.coordinates?.[0];
    return outer ? ringCentroid(outer) : null;
  }

  if (geom.type === 'MultiPolygon') {
    const outer = geom.coordinates?.[0]?.[0];
    return outer ? ringCentroid(outer) : null;
  }

  return null;
}

/**
 * Formats a concise human-readable label for a CoCT Property FeatureServer record.
 */
export function formatCadastralParcelLabel(
  props: Record<string, unknown> | null | undefined,
  fallback: string
): string {
  const p = props ?? {};
  const erf = String(p.PRTY_NMBR ?? p.TAG_VALUE ?? '').trim();
  const suburb = String(
    p.OFC_SBRB_NAME ?? p.Town_name ?? p.WARD_NAME ?? ''
  ).trim();
  const streetNum = [p.ADR_NO, p.ADR_NO_SFX].filter(Boolean).join('').trim();
  const streetName = [p.STR_NAME, p.LU_STR_NAME_TYPE]
    .filter(Boolean)
    .join(' ')
    .trim();
  const street = [streetNum, streetName].filter(Boolean).join(' ').trim();

  const parts: string[] = [];
  if (erf) parts.push(`Erf ${erf}`);
  if (street) parts.push(street);
  if (suburb) parts.push(suburb);
  parts.push('Cape Town');

  return parts.length > 1 ? parts.join(', ') : fallback;
}

export interface CoctPropertyQueryOptions {
  limit?: number;
  signal?: AbortSignal;
}

/**
 * Queries CoCT Property FeatureServer with a pre-sanitized ArcGIS `WHERE` clause
 * using an injected `fetch` implementation.
 */
export async function queryCoctPropertyByWhere(
  where: string,
  fetcher: typeof fetch,
  options: CoctPropertyQueryOptions = {}
): Promise<FeatureCollection> {
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 10);
  const params = new URLSearchParams({
    f: 'geojson',
    where,
    outSR: '4326',
    outFields: COCT_PROPERTY_OUT_FIELDS,
    returnGeometry: 'true',
    resultRecordCount: String(limit),
  });
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?${params.toString()}`;
  const res = await fetcher(url, {
    method: 'GET',
    headers: { Accept: 'application/geo+json, application/json' },
    signal: options.signal,
  });
  if (!res.ok) {
    throw new Error(`CoCT Property FeatureServer HTTP ${res.status}`);
  }
  const data = (await res.json()) as FeatureCollection & { error?: unknown };
  if (!data || !Array.isArray(data.features)) {
    return { type: 'FeatureCollection', features: [] };
  }
  return data;
}

/**
 * Queries CoCT Property FeatureServer by validated EPSG:4326 `[lng, lat]` point
 * using an injected `fetch` implementation.
 */
export async function queryCoctPropertyByPoint(
  lngLat: [number, number],
  fetcher: typeof fetch,
  options: CoctPropertyQueryOptions = {}
): Promise<FeatureCollection> {
  const [lng, lat] = lngLat;
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
    throw new Error(
      `Invalid EPSG:4326 coordinate [${lng}, ${lat}]: Null Island or out of range`
    );
  }
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 10);
  const params = new URLSearchParams({
    f: 'geojson',
    geometryType: 'esriGeometryPoint',
    geometry: JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }),
    inSR: '4326',
    outSR: '4326',
    outFields: COCT_PROPERTY_OUT_FIELDS,
    returnGeometry: 'true',
    resultRecordCount: String(limit),
  });
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?${params.toString()}`;
  const res = await fetcher(url, {
    method: 'GET',
    headers: { Accept: 'application/geo+json, application/json' },
    signal: options.signal,
  });
  if (!res.ok) {
    throw new Error(`CoCT Property FeatureServer HTTP ${res.status}`);
  }
  const data = (await res.json()) as FeatureCollection & { error?: unknown };
  if (!data || !Array.isArray(data.features)) {
    return { type: 'FeatureCollection', features: [] };
  }
  return data;
}
