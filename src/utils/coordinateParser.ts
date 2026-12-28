/**
 * ============================================================
 * FILE: src/utils/coordinateParser.ts
 * PURPOSE:
 *   Pure, zero-dependency client-side coordinate parser for CapeWise search.
 *   Recognizes WGS84 decimal degrees, Degrees-Minutes-Seconds (DMS / DDM),
 *   and South African Hartebeesthoek94 Lo19 (Y westing / X southing) pairs,
 *   validating every result against EPSG:4326 bounds and Null-Island guards.
 *
 * RESPONSIBILITIES:
 *   - Parse WGS84 decimal degrees (comma or space separated, signed or N/S/E/W).
 *   - Parse DMS and DDM strings with Unicode or ASCII symbols.
 *   - Parse Hartebeesthoek94 Lo19 Y/X metre pairs and convert via reprojectLoToWgs84.
 *   - Validate every coordinate with isValidLngLat and NULL_ISLAND_EPSILON_1E4.
 *   - Return a 3-state discriminated union (valid | invalid | none) so callers
 *     can immediately navigate, show inline validation hints, or fall through
 *     to normal text search.
 *   - Format WGS84 [lat, lng] and Lo19 metadata for search result cards.
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility imported by useErfSearch, useOmniSearchController, and
 *   OmniSearchPalette. Free of Node-only APIs and external runtime dependencies.
 *
 * KEY ELEMENTS:
 *   - CoordinateFormat, CoordinateInvalidReason
 *   - ParsedCoordinateValid, ParsedCoordinateInvalid, ParsedCoordinateNone
 *   - CoordinateParseResult
 *   - parseCoordinateQuery(input)
 *   - isCoordinateLikeQuery(input)
 *   - formatWgs84Display(lat, lng), formatLo19Summary(y, x)
 *
 * DEPENDENCIES:
 *   - ./coordinateGuards (isValidLngLat, isNullIsland, isWithinWgs84Bounds, NULL_ISLAND_EPSILON_1E4)
 *   - ./lo19Projection (reprojectLoToWgs84)
 *   - ../services/coordinateTransformService (wgs84ToLo19, formatLoDisplay)
 *
 * DATA FLOW:
 *   Input: Raw search query string
 *   Output: CoordinateParseResult (valid with EPSG:4326 [lng, lat] & Lo19 metadata,
 *           invalid with user-facing validation message, or none)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial client coordinate parser supporting decimal degrees,
 *     DMS/DDM, and Hartebeesthoek94 Lo19 Y/X coordinates.
 *
 * AI AGENT NOTES:
 *   - Keep strictly free of Node-only APIs and external runtime dependencies.
 *   - All internal coordinate tuples use EPSG:4326 [lng, lat] ordering.
 *   - Always validate with isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4).
 * ============================================================
 */

import {
  isNullIsland,
  isValidLngLat,
  isWithinWgs84Bounds,
  NULL_ISLAND_EPSILON_1E4,
} from './coordinateGuards';
import { reprojectLoToWgs84 } from './lo19Projection';
import { wgs84ToLo19, formatLoDisplay } from '../services/coordinateTransformService';

export type CoordinateFormat = 'dd' | 'dms' | 'lo19';

export type CoordinateInvalidReason =
  | 'null_island'
  | 'out_of_bounds'
  | 'invalid_dms'
  | 'invalid_lo19'
  | 'ambiguous_hemisphere';

export interface ParsedLo19Metadata {
  y: number;
  x: number;
  centralMeridian: 19;
  crs: 'EPSG:2048';
  formatted: string;
}

export interface ParsedCoordinateValid {
  kind: 'valid';
  /** EPSG:4326 longitude in degrees [-180, 180]. */
  lng: number;
  /** EPSG:4326 latitude in degrees [-90, 90]. */
  lat: number;
  /** Canonical EPSG:4326 [longitude, latitude] tuple. */
  coords: [number, number];
  format: CoordinateFormat;
  /** Formatted WGS84 display string in [lat, lng] order, e.g. "-33.92490, 18.42410". */
  formattedWgs84: string;
  /** Hemisphere-annotated WGS84 string, e.g. "33.9249° S, 18.4241° E". */
  formattedWgs84Hemisphere: string;
  /** Hartebeesthoek94 Lo19 coordinates (original when parsed as Lo19, or computed from WGS84). */
  lo19: ParsedLo19Metadata | null;
  rawInput: string;
}

export interface ParsedCoordinateInvalid {
  kind: 'invalid';
  format: CoordinateFormat;
  reason: CoordinateInvalidReason;
  message: string;
  rawInput: string;
}

export interface ParsedCoordinateNone {
  kind: 'none';
}

export type CoordinateParseResult =
  | ParsedCoordinateValid
  | ParsedCoordinateInvalid
  | ParsedCoordinateNone;

export function formatWgs84Display(lat: number, lng: number, precision = 5): string {
  return `${lat.toFixed(precision)}, ${lng.toFixed(precision)}`;
}

export function formatWgs84Hemisphere(lat: number, lng: number, precision = 4): string {
  const latHemi = lat < 0 ? 'S' : 'N';
  const lngHemi = lng < 0 ? 'W' : 'E';
  return `${Math.abs(lat).toFixed(precision)}° ${latHemi}, ${Math.abs(lng).toFixed(precision)}° ${lngHemi}`;
}

export function formatLo19Summary(y: number, x: number): string {
  return formatLoDisplay({ y, x, centralMeridian: 19, crs: 'EPSG:2048' });
}

function buildLo19Metadata(
  lng: number,
  lat: number,
  explicitLo19?: { y: number; x: number },
): ParsedLo19Metadata | null {
  if (explicitLo19 && Number.isFinite(explicitLo19.y) && Number.isFinite(explicitLo19.x)) {
    const y = Math.round(explicitLo19.y * 100) / 100;
    const x = Math.round(explicitLo19.x * 100) / 100;
    return {
      y,
      x,
      centralMeridian: 19,
      crs: 'EPSG:2048',
      formatted: formatLo19Summary(y, x),
    };
  }
  // Avoid tan(+-90 deg) singularity at the poles
  if (Math.abs(lat) >= 89.5) return null;
  try {
    const projected = wgs84ToLo19(lng, lat);
    if (!Number.isFinite(projected.y) || !Number.isFinite(projected.x)) return null;
    return {
      ...projected,
      formatted: formatLoDisplay(projected),
    };
  } catch {
    return null;
  }
}

function validateAndBuildResult(
  lng: number,
  lat: number,
  format: CoordinateFormat,
  rawInput: string,
  explicitLo19?: { y: number; x: number },
): ParsedCoordinateValid | ParsedCoordinateInvalid {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return {
      kind: 'invalid',
      format,
      reason: 'out_of_bounds',
      message: 'Coordinates must be finite numbers within latitude [-90, 90] and longitude [-180, 180].',
      rawInput,
    };
  }

  if (!isWithinWgs84Bounds(lng, lat)) {
    return {
      kind: 'invalid',
      format,
      reason: 'out_of_bounds',
      message: `Coordinates (${lat.toFixed(4)}, ${lng.toFixed(4)}) are out of range. Latitude must be between -90° and 90°, and longitude between -180° and 180°.`,
      rawInput,
    };
  }

  if (isNullIsland(lng, lat, NULL_ISLAND_EPSILON_1E4) || !isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    return {
      kind: 'invalid',
      format,
      reason: 'null_island',
      message: 'Coordinates near (0, 0) are not valid map locations. Enter valid WGS84, DMS, or Lo19 coordinates.',
      rawInput,
    };
  }

  return {
    kind: 'valid',
    lng,
    lat,
    coords: [lng, lat],
    format,
    formattedWgs84: formatWgs84Display(lat, lng),
    formattedWgs84Hemisphere: formatWgs84Hemisphere(lat, lng),
    lo19: buildLo19Metadata(lng, lat, explicitLo19),
    rawInput,
  };
}

// ---------------------------------------------------------------------------
// 1. Hartebeesthoek94 Lo19 parser
// ---------------------------------------------------------------------------

const LO19_MAX_ABS_Y = 600_000;
const LO19_MIN_ABS_X = 1_000_000;
const LO19_MAX_ABS_X = 9_500_000;

function tryParseLo19(trimmed: string): ParsedCoordinateValid | ParsedCoordinateInvalid | null {
  // Pattern A: Explicit Y and X labels in either order, with optional Lo19 / EPSG:2048 prefix
  // Examples:
  //   "Y +53240.12 X +3755123.45"
  //   "Lo19 Y 45803.28, X 3742119.36"
  //   "Lo19: Y=53240.12m, X=3755123.45m"
  //   "X 3755123.45 Y 53240.12"
  const labeledPattern =
    /^(?:(?:LO\s*19|EPSG\s*:\s*2048)\s*[,;:\s]\s*)?([YX])\s*[:=]?\s*([+-]?\d+(?:\.\d+)?)\s*m?\s*[,;\s]+\s*([YX])\s*[:=]?\s*([+-]?\d+(?:\.\d+)?)\s*m?(?:\s*\(?\s*LO\s*19\s*\)?)?$/i;
  const labeledMatch = trimmed.match(labeledPattern);
  if (labeledMatch) {
    const firstAxis = labeledMatch[1].toUpperCase();
    const firstVal = Number(labeledMatch[2]);
    const secondAxis = labeledMatch[3].toUpperCase();
    const secondVal = Number(labeledMatch[4]);

    if (firstAxis === secondAxis) {
      return {
        kind: 'invalid',
        format: 'lo19',
        reason: 'invalid_lo19',
        message: 'Lo19 coordinates require one Y (westing) and one X (southing) value.',
        rawInput: trimmed,
      };
    }

    const y = firstAxis === 'Y' ? firstVal : secondVal;
    const x = firstAxis === 'X' ? firstVal : secondVal;
    return finalizeLo19(y, x, trimmed);
  }

  // Pattern B: Explicit "Lo19" prefix with two numeric values (Y, X order)
  // Examples: "Lo19 53240.12, 3755123.45", "Lo19 +45803.28 +3742119.36"
  const prefixPattern =
    /^(?:LO\s*19|EPSG\s*:\s*2048)\s*[:=]?\s*([+-]?\d+(?:\.\d+)?)\s*m?\s*[,;\s]+\s*([+-]?\d+(?:\.\d+)?)\s*m?$/i;
  const prefixMatch = trimmed.match(prefixPattern);
  if (prefixMatch) {
    const y = Number(prefixMatch[1]);
    const x = Number(prefixMatch[2]);
    return finalizeLo19(y, x, trimmed);
  }

  // Pattern C: Unlabeled large-metre pair unmistakably in South African Lo19 range
  // e.g. "45803.28, 3742119.36" or "+53240.12, +3755123.45"
  const unlabeledLoPattern =
    /^([+-]?\d+(?:\.\d+)?)\s*m?\s*[,;\s]+\s*([+-]?\d+(?:\.\d+)?)\s*m?$/i;
  const unlabeledMatch = trimmed.match(unlabeledLoPattern);
  if (unlabeledMatch) {
    const a = Number(unlabeledMatch[1]);
    const b = Number(unlabeledMatch[2]);
    if (
      Number.isFinite(a) &&
      Number.isFinite(b) &&
      Math.abs(a) <= LO19_MAX_ABS_Y &&
      Math.abs(b) >= LO19_MIN_ABS_X &&
      Math.abs(b) <= LO19_MAX_ABS_X &&
      b > 0
    ) {
      return finalizeLo19(a, b, trimmed);
    }
  }

  return null;
}

function finalizeLo19(
  y: number,
  x: number,
  rawInput: string,
): ParsedCoordinateValid | ParsedCoordinateInvalid {
  if (!Number.isFinite(y) || !Number.isFinite(x)) {
    return {
      kind: 'invalid',
      format: 'lo19',
      reason: 'invalid_lo19',
      message: 'Lo19 Y and X values must be valid numbers in metres.',
      rawInput,
    };
  }

  if (y === 0 && x === 0) {
    return {
      kind: 'invalid',
      format: 'lo19',
      reason: 'null_island',
      message: 'Lo19 origin coordinates (0, 0) are not valid map locations. Enter valid Y (westing) and X (southing) metres.',
      rawInput,
    };
  }

  if (Math.abs(y) > LO19_MAX_ABS_Y || Math.abs(x) > LO19_MAX_ABS_X || (Math.abs(y) <= 180 && Math.abs(x) <= 90)) {
    return {
      kind: 'invalid',
      format: 'lo19',
      reason: 'invalid_lo19',
      message: 'Lo19 coordinates are out of expected South African metre bounds (e.g. Y +53240.12 X +3755123.45).',
      rawInput,
    };
  }

  const projected = reprojectLoToWgs84(y, x, 19);
  if (!projected) {
    return {
      kind: 'invalid',
      format: 'lo19',
      reason: 'invalid_lo19',
      message: 'Could not convert Lo19 coordinates to valid WGS84 bounds.',
      rawInput,
    };
  }

  const [lng, lat] = projected;
  return validateAndBuildResult(lng, lat, 'lo19', rawInput, { y, x });
}

// ---------------------------------------------------------------------------
// 2. DMS / DDM parser
// ---------------------------------------------------------------------------

interface ParsedDmsPart {
  value: number;
  hemisphere: 'N' | 'S' | 'E' | 'W' | null;
  invalidReason?: string;
}

/**
 * Matches a single DMS or DDM component such as:
 * - 33°55'29"S
 * - 33°55'29.6"S
 * - S 33° 55' 29"
 * - 33d 55m 29s S
 * - 33 55 29 S
 * - 33°55.49'S
 * - -33°55'29"
 */
const DMS_SINGLE_COMPONENT_REGEX =
  /^(?:([NSEW])\s*)?([+-]?)(\d{1,3})(?:\s*[°º˚d]\s*|\s+)(\d{1,2}(?:\.\d+)?)(?:\s*(?:['′’m]\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|''|s)?)?|\s+(\d{1,2}(?:\.\d+)?)))?(?:\s*([NSEW]))?$/i;

function parseDmsComponent(part: string): ParsedDmsPart | null {
  const cleaned = part.trim();
  if (!cleaned) return null;

  // Must contain either a DMS symbol (°/º/˚/d/'/′/"/″/m/s) OR three space-separated numbers
  const hasDmsSymbol = /[°º˚'′’"″”]|\d\s*[dms](?:\s|$|\d|[NSEW])/i.test(cleaned);
  const hasThreeNumbers = /^(?:[NSEW]\s*)?[+-]?\d{1,3}\s+\d{1,2}\s+\d{1,2}(?:\.\d+)?(?:\s*[NSEW])?$/i.test(cleaned);
  if (!hasDmsSymbol && !hasThreeNumbers) return null;

  const match = cleaned.match(DMS_SINGLE_COMPONENT_REGEX);
  if (!match) return null;

  const prefixHemi = match[1]?.toUpperCase() as 'N' | 'S' | 'E' | 'W' | undefined;
  const signStr = match[2];
  const deg = Number(match[3]);
  const min = Number(match[4]);
  const secStr = match[5] ?? match[6];
  const sec = secStr !== undefined ? Number(secStr) : 0;
  const suffixHemi = match[7]?.toUpperCase() as 'N' | 'S' | 'E' | 'W' | undefined;

  if (prefixHemi && suffixHemi) {
    return {
      value: NaN,
      hemisphere: null,
      invalidReason: 'Specify only one hemisphere indicator (N, S, E, or W) per coordinate.',
    };
  }

  if (!Number.isFinite(deg) || !Number.isFinite(min) || !Number.isFinite(sec)) {
    return null;
  }

  if (min < 0 || min >= 60 || sec < 0 || sec >= 60) {
    return {
      value: NaN,
      hemisphere: prefixHemi ?? suffixHemi ?? null,
      invalidReason: 'DMS minutes and seconds must be between 0 and 59.999.',
    };
  }

  // If minutes has a decimal fraction, seconds must not also be provided
  if (match[4].includes('.') && secStr !== undefined) {
    return {
      value: NaN,
      hemisphere: prefixHemi ?? suffixHemi ?? null,
      invalidReason: 'Cannot combine decimal minutes with seconds in a DMS coordinate.',
    };
  }

  const hemisphere = prefixHemi ?? suffixHemi ?? null;
  let decimal = deg + min / 60 + sec / 3600;
  if (signStr === '-' || hemisphere === 'S' || hemisphere === 'W') {
    decimal = -Math.abs(decimal);
  }

  return { value: decimal, hemisphere };
}

function splitDmsPair(trimmed: string): [string, string] | null {
  // First try explicit comma or semicolon separator
  const commaParts = trimmed.split(/\s*[,;]\s*/).filter(Boolean);
  if (commaParts.length === 2) {
    return [commaParts[0], commaParts[1]];
  }

  // Try splitting after a trailing hemisphere indicator in the first component
  // e.g. `33°55'29"S 18°25'27"E` or `33 55 29 S 18 25 27 E`
  const hemiSplit = trimmed.match(/^(.+?[NSEW])\s+(.+)$/i);
  if (hemiSplit) {
    // Ensure the first part didn't just match a prefix hemisphere like "S 33°55'29""
    if (/\d/.test(hemiSplit[1])) {
      return [hemiSplit[1], hemiSplit[2]];
    }
  }

  // Try splitting before a second prefix hemisphere, e.g. `S33°55'29" E18°25'27"`
  const prefixHemiSplit = trimmed.match(/^(.+?)\s+([NSEW]\s*\d.*)$/i);
  if (prefixHemiSplit && /\d/.test(prefixHemiSplit[1])) {
    return [prefixHemiSplit[1], prefixHemiSplit[2]];
  }

  // Try splitting after seconds symbol (`"`, `″`, `''`, `s`) or minutes symbol (`'`, `′`, `m`)
  const symbolSplit = trimmed.match(/^(.+?(?:["″”]|''|['′’]|[ms]))\s+([+-]?\d.*)$/i);
  if (symbolSplit) {
    return [symbolSplit[1], symbolSplit[2]];
  }

  return null;
}

function assignLatLngFromHemispheres(
  firstVal: number,
  firstHemi: 'N' | 'S' | 'E' | 'W' | null,
  secondVal: number,
  secondHemi: 'N' | 'S' | 'E' | 'W' | null,
  format: CoordinateFormat,
  rawInput: string,
): { lat: number; lng: number } | ParsedCoordinateInvalid {
  const isLatHemi = (h: 'N' | 'S' | 'E' | 'W' | null) => h === 'N' || h === 'S';
  const isLngHemi = (h: 'N' | 'S' | 'E' | 'W' | null) => h === 'E' || h === 'W';

  if (
    (isLatHemi(firstHemi) && isLatHemi(secondHemi)) ||
    (isLngHemi(firstHemi) && isLngHemi(secondHemi))
  ) {
    return {
      kind: 'invalid',
      format,
      reason: 'ambiguous_hemisphere',
      message: 'Coordinates must pair one latitude (N/S) with one longitude (E/W).',
      rawInput,
    };
  }

  if (isLngHemi(firstHemi) || isLatHemi(secondHemi)) {
    return { lat: secondVal, lng: firstVal };
  }

  // Default order: latitude, longitude
  return { lat: firstVal, lng: secondVal };
}

function tryParseDms(trimmed: string): ParsedCoordinateValid | ParsedCoordinateInvalid | null {
  const pair = splitDmsPair(trimmed);
  if (!pair) return null;

  const first = parseDmsComponent(pair[0]);
  const second = parseDmsComponent(pair[1]);
  if (!first || !second) return null;

  if (first.invalidReason || second.invalidReason) {
    return {
      kind: 'invalid',
      format: 'dms',
      reason: 'invalid_dms',
      message: first.invalidReason ?? second.invalidReason ?? 'Invalid DMS coordinate.',
      rawInput: trimmed,
    };
  }

  const assigned = assignLatLngFromHemispheres(
    first.value,
    first.hemisphere,
    second.value,
    second.hemisphere,
    'dms',
    trimmed,
  );
  if ('kind' in assigned) return assigned;

  return validateAndBuildResult(assigned.lng, assigned.lat, 'dms', trimmed);
}

// ---------------------------------------------------------------------------
// 3. WGS84 Decimal Degrees parser
// ---------------------------------------------------------------------------

const DD_COMPONENT_PATTERN =
  /^(?:([NSEW])\s*)?([+-]?\d+(?:\.\d+)?)\s*([°º˚])?\s*([NSEW])?$/i;

function parseDdComponent(part: string): {
  value: number;
  hemisphere: 'N' | 'S' | 'E' | 'W' | null;
  hasSignOrDecimalOrSymbol: boolean;
  invalidReason?: string;
} | null {
  const cleaned = part.trim();
  const match = cleaned.match(DD_COMPONENT_PATTERN);
  if (!match) return null;

  const prefixHemi = match[1]?.toUpperCase() as 'N' | 'S' | 'E' | 'W' | undefined;
  const numStr = match[2];
  const degSym = match[3];
  const suffixHemi = match[4]?.toUpperCase() as 'N' | 'S' | 'E' | 'W' | undefined;

  if (prefixHemi && suffixHemi) {
    return {
      value: NaN,
      hemisphere: null,
      hasSignOrDecimalOrSymbol: true,
      invalidReason: 'Specify only one hemisphere indicator (N, S, E, or W) per coordinate.',
    };
  }

  const num = Number(numStr);
  if (!Number.isFinite(num)) return null;

  const hemisphere = prefixHemi ?? suffixHemi ?? null;
  let value = num;
  if (hemisphere === 'S' || hemisphere === 'W') {
    value = -Math.abs(num);
  } else if (hemisphere === 'N' || hemisphere === 'E') {
    value = Math.abs(num);
  }

  const hasSignOrDecimalOrSymbol = Boolean(
    hemisphere || degSym || numStr.startsWith('-') || numStr.startsWith('+') || numStr.includes('.'),
  );

  return { value, hemisphere, hasSignOrDecimalOrSymbol };
}

function tryParseDecimalDegrees(
  trimmed: string,
): ParsedCoordinateValid | ParsedCoordinateInvalid | null {
  // Split on comma/semicolon OR whitespace
  const hasExplicitDelimiter = /[,;]/.test(trimmed);
  let rawParts: string[];

  if (hasExplicitDelimiter) {
    rawParts = trimmed.split(/\s*[,;]\s*/).filter(Boolean);
  } else {
    // Allow optional space between hemisphere and number like "33.9249 S 18.4241 E" or "S 33.9249 E 18.4241"
    // Each component may carry a prefix OR suffix hemisphere (not both) so "S 33.9249 E 18.4241" splits cleanly.
    const ddToken = '(?:[NSEW]\\s*[+-]?\\d+(?:\\.\\d+)?(?:\\s*[°º˚])?|[+-]?\\d+(?:\\.\\d+)?(?:\\s*[°º˚])?(?:\\s*[NSEW])?)';
    const spacedPair = trimmed.match(new RegExp(`^(${ddToken})\\s+(${ddToken})$`, 'i'));
    if (!spacedPair) return null;
    rawParts = [spacedPair[1], spacedPair[2]];
  }

  if (rawParts.length !== 2) return null;

  const first = parseDdComponent(rawParts[0]);
  const second = parseDdComponent(rawParts[1]);
  if (!first || !second) return null;

  if (first.invalidReason || second.invalidReason) {
    return {
      kind: 'invalid',
      format: 'dd',
      reason: 'ambiguous_hemisphere',
      message: first.invalidReason ?? second.invalidReason ?? 'Invalid decimal-degree coordinate.',
      rawInput: trimmed,
    };
  }

  // Without a comma/semicolon, require at least one coordinate marker (sign, decimal, degree symbol,
  // or hemisphere) so two plain integers like "5 10" are not misclassified as coordinates.
  if (!hasExplicitDelimiter && !first.hasSignOrDecimalOrSymbol && !second.hasSignOrDecimalOrSymbol) {
    return null;
  }

  const assigned = assignLatLngFromHemispheres(
    first.value,
    first.hemisphere,
    second.value,
    second.hemisphere,
    'dd',
    trimmed,
  );
  if ('kind' in assigned) return assigned;

  return validateAndBuildResult(assigned.lng, assigned.lat, 'dd', trimmed);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Parses a user search query for WGS84 decimal degrees, DMS/DDM, or
 * Hartebeesthoek94 Lo19 (Y/X) coordinates.
 *
 * Returns:
 * - `{ kind: 'valid', ... }` with EPSG:4326 `[lng, lat]` validated via `isValidLngLat(..., NULL_ISLAND_EPSILON_1E4)`
 * - `{ kind: 'invalid', ... }` when input is coordinate-like but fails range/Null-Island/DMS/Lo19 guards
 * - `{ kind: 'none' }` when input is not a coordinate query
 */
export function parseCoordinateQuery(input: string): CoordinateParseResult {
  if (typeof input !== 'string') return { kind: 'none' };
  const trimmed = input.trim();
  if (trimmed.length < 3) return { kind: 'none' };

  // Quick bailout for obvious ERF / postal / text queries without coordinate punctuation
  if (/^(?:ERF|PRTY|PARCEL)\b/i.test(trimmed)) return { kind: 'none' };

  // 1. Try Lo19 first (handles explicit Y/X, Lo19 prefix, and large SA metre pairs)
  const lo19Result = tryParseLo19(trimmed);
  if (lo19Result) return lo19Result;

  // 2. Try DMS / DDM strings
  const dmsResult = tryParseDms(trimmed);
  if (dmsResult) return dmsResult;

  // 3. Try WGS84 decimal degrees
  const ddResult = tryParseDecimalDegrees(trimmed);
  if (ddResult) return ddResult;

  return { kind: 'none' };
}

/**
 * True when the query is recognized as either a valid or invalid coordinate string
 * (used to short-circuit remote geocoding, Algolia, and Google Places).
 */
export function isCoordinateLikeQuery(input: string): boolean {
  return parseCoordinateQuery(input).kind !== 'none';
}
