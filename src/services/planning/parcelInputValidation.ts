/**
 * ============================================================
 * FILE: src/services/planning/parcelInputValidation.ts
 * PURPOSE:
 *   Shared fail-closed validation and provenance normalization for parcel
 *   suitability evaluation and cryptographic due diligence dossier generation.
 *   Prevents silent substitution of synthetic parcel defaults across server
 *   routes and the offline client fallback engine.
 *
 * RESPONSIBILITIES:
 *   - Reject Null Island [0,0] coordinates before other checks
 *   - Require non-empty erfNumber, suburb, zoningCode, valid extentM2,
 *     valid valuationZar, and valid WGS84 non-zero coordinates
 *   - Block manual user_override provenance on erfNumber or coordinates
 *   - Normalize per-field provenance (cadastral | user_override) and
 *     compute overriddenFields / hasUserOverrides metadata
 *   - Provide deterministic recursive canonical JSON serialization for SHA-256
 *
 * ARCHITECTURE ROLE:
 *   Framework-free domain validator shared by server.ts,
 *   src/server/routes/planningDossierRoutes.ts, and
 *   src/services/suitabilityDossierService.ts.
 *
 * KEY ELEMENTS:
 *   - ParcelValidationError
 *   - validateParcelSuitabilityInput()
 *   - extractValidatedCoordinates()
 *   - canonicalizeForSha256()
 *
 * DEPENDENCIES:
 *   - ../../types/dossier.ts
 *   - ../../utils/coordinateGuards.ts
 *
 * DATA FLOW:
 *   Input: Untrusted client/API parcel payload
 *   Output: Structured ValidatedParcelSuitabilityInput or typed validation error
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initialized to enforce real parcel selection and explicit
 *     provenance-tracked overrides across UI, offline service, and server APIs.
 *
 * AI AGENT NOTES:
 *   - Never substitute default parcel values (Erf 1042, GB1, 750/1250, 3.5M/4.2M).
 *   - Always check NULL_ISLAND before MISSING_PARCEL_ATTRIBUTES to preserve
 *     existing HTTP 400 NULL_ISLAND contracts.
 * ============================================================
 */

import type {
  DossierFieldProvenance,
  DossierFieldProvenanceMap,
  DossierOverridableField,
} from '../../types/dossier.ts';
import {
  isNullIsland,
  isWithinWgs84Bounds,
  NULL_ISLAND_EPSILON_EXACT,
} from '../../utils/coordinateGuards.ts';

export type ParcelValidationErrorCode =
  | 'NULL_ISLAND'
  | 'MISSING_PARCEL_ATTRIBUTES'
  | 'INVALID_PROVENANCE';

export type RequiredParcelField =
  | 'erfNumber'
  | 'suburb'
  | 'zoningCode'
  | 'extentM2'
  | 'valuationZar'
  | 'coordinates';

export const EXTENT_M2_MIN = 10;
export const EXTENT_M2_MAX = 5_000_000;
export const VALUATION_ZAR_MIN = 10_000;
export const VALUATION_ZAR_MAX = 1_000_000_000;

export const OVERRIDABLE_PARCEL_FIELDS: readonly DossierOverridableField[] = [
  'zoningCode',
  'extentM2',
  'valuationZar',
] as const;

export interface ValidatedParcelSuitabilityInput {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  zoningCode: string;
  extentM2: number;
  valuationZar: number;
  coordinates: [number, number];
  provenance: DossierFieldProvenanceMap;
  overriddenFields: DossierOverridableField[];
  hasUserOverrides: boolean;
}

export type ParcelValidationResult =
  | { ok: true; value: ValidatedParcelSuitabilityInput }
  | {
      ok: false;
      code: ParcelValidationErrorCode;
      error: string;
      missingFields: RequiredParcelField[];
    };

export class ParcelValidationError extends Error {
  public readonly status: number = 400;
  public readonly code: ParcelValidationErrorCode;
  public readonly missingFields: RequiredParcelField[];

  constructor(
    code: ParcelValidationErrorCode,
    message: string,
    missingFields: RequiredParcelField[] = []
  ) {
    super(message);
    this.name = 'ParcelValidationError';
    this.code = code;
    this.missingFields = missingFields;
  }
}

export type CoordinateExtractionResult =
  | { ok: true; coordinates: [number, number] }
  | { ok: false; code: 'NULL_ISLAND' | 'MISSING_COORDINATES'; error: string };

/**
 * Parses and validates EPSG:4326 [lng, lat] or { lng, lat } coordinates.
 * Rejects Null Island [0, 0] explicitly before reporting missing/invalid coordinates.
 */
export function extractValidatedCoordinates(rawCoordinates: unknown): CoordinateExtractionResult {
  if (rawCoordinates === undefined || rawCoordinates === null) {
    return {
      ok: false,
      code: 'MISSING_COORDINATES',
      error: 'Valid parcel coordinates [longitude, latitude] are required.',
    };
  }

  let lng = Number.NaN;
  let lat = Number.NaN;

  if (Array.isArray(rawCoordinates) && rawCoordinates.length === 2) {
    lng = Number(rawCoordinates[0]);
    lat = Number(rawCoordinates[1]);
  } else if (typeof rawCoordinates === 'object' && !Array.isArray(rawCoordinates)) {
    const obj = rawCoordinates as Record<string, unknown>;
    const rawLng = obj.lng ?? obj.lon;
    const rawLat = obj.lat;
    if (rawLng !== undefined && rawLng !== null && rawLat !== undefined && rawLat !== null) {
      lng = Number(rawLng);
      lat = Number(rawLat);
    }
  }

  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return {
      ok: false,
      code: 'MISSING_COORDINATES',
      error: 'Parcel coordinates must contain finite longitude and latitude values.',
    };
  }

  if (isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
    return {
      ok: false,
      code: 'NULL_ISLAND',
      error: 'Spatial operations cannot be anchored on Null Island [0,0]',
    };
  }

  if (!isWithinWgs84Bounds(lng, lat)) {
    return {
      ok: false,
      code: 'MISSING_COORDINATES',
      error: 'Parcel coordinates must lie within WGS84 geographic bounds.',
    };
  }

  return { ok: true, coordinates: [lng, lat] };
}

function sanitizePlainText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const raw = String(value);
  let cleaned = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    cleaned += code < 0x20 || code === 0x7f ? ' ' : raw[i];
  }
  return cleaned.trim().slice(0, maxLen);
}

function parseBoundedNumber(value: unknown, min: number, max: number): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  const rounded = Math.floor(parsed);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

/**
 * Validates required parcel attributes and provenance metadata without
 * substituting any synthetic defaults.
 */
export function validateParcelSuitabilityInput(
  rawInput: unknown,
  options?: { sanitizeSuburb?: (value: string, maxLen?: number) => string }
): ParcelValidationResult {
  const raw =
    rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
      ? (rawInput as Record<string, unknown>)
      : {};

  // 1. Check Null Island first to preserve existing HTTP 400 NULL_ISLAND contract
  const coordResult = extractValidatedCoordinates(raw.coordinates);
  if (coordResult.ok === false && coordResult.code === 'NULL_ISLAND') {
    return {
      ok: false,
      code: 'NULL_ISLAND',
      error: coordResult.error,
      missingFields: ['coordinates'],
    };
  }

  // 2. Reject manual overrides for anchor geometry / identity fields
  const rawProvenance =
    raw.provenance && typeof raw.provenance === 'object' && !Array.isArray(raw.provenance)
      ? (raw.provenance as Record<string, unknown>)
      : null;

  if (rawProvenance) {
    if (rawProvenance.erfNumber === 'user_override' || rawProvenance.coordinates === 'user_override') {
      return {
        ok: false,
        code: 'INVALID_PROVENANCE',
        error: 'Manual overrides are not permitted for erfNumber or coordinates; select a real cadastral parcel.',
        missingFields: [],
      };
    }
  }

  const missingFields: RequiredParcelField[] = [];

  const rawErf = sanitizePlainText(raw.erfNumber ?? raw.parcelId, 64)
    .replace(/^erf\s*/i, '')
    .trim();
  if (!rawErf) {
    missingFields.push('erfNumber');
  }

  const rawSuburbBase = sanitizePlainText(raw.suburb, 80);
  const suburb = options?.sanitizeSuburb
    ? options.sanitizeSuburb(rawSuburbBase, 80).trim()
    : rawSuburbBase;
  if (!suburb) {
    missingFields.push('suburb');
  }

  const zoningCode = sanitizePlainText(raw.zoningCode, 40).toUpperCase();
  if (!zoningCode) {
    missingFields.push('zoningCode');
  }

  const extentM2 = parseBoundedNumber(raw.extentM2, EXTENT_M2_MIN, EXTENT_M2_MAX);
  if (extentM2 === null) {
    missingFields.push('extentM2');
  }

  const valuationZar = parseBoundedNumber(raw.valuationZar, VALUATION_ZAR_MIN, VALUATION_ZAR_MAX);
  if (valuationZar === null) {
    missingFields.push('valuationZar');
  }

  if (coordResult.ok === false) {
    missingFields.push('coordinates');
  }

  if (missingFields.length > 0 || coordResult.ok === false || extentM2 === null || valuationZar === null) {
    return {
      ok: false,
      code: 'MISSING_PARCEL_ATTRIBUTES',
      error: `Missing or invalid required parcel attributes: ${missingFields.join(', ')}. Select a valid parcel and supply any missing attributes explicitly.`,
      missingFields,
    };
  }

  const normalizeFieldProvenance = (field: DossierOverridableField): DossierFieldProvenance =>
    rawProvenance?.[field] === 'user_override' ? 'user_override' : 'cadastral';

  const provenance: DossierFieldProvenanceMap = {
    coordinates: 'cadastral',
    erfNumber: 'cadastral',
    extentM2: normalizeFieldProvenance('extentM2'),
    suburb: 'cadastral',
    valuationZar: normalizeFieldProvenance('valuationZar'),
    zoningCode: normalizeFieldProvenance('zoningCode'),
  };

  const overriddenFields = OVERRIDABLE_PARCEL_FIELDS.filter(
    (field) => provenance[field] === 'user_override'
  );

  const parcelId = sanitizePlainText(raw.parcelId, 128) || `erf-${rawErf}`;

  return {
    ok: true,
    value: {
      parcelId,
      erfNumber: rawErf,
      suburb,
      zoningCode,
      extentM2,
      valuationZar,
      coordinates: coordResult.coordinates,
      provenance,
      overriddenFields,
      hasUserOverrides: overriddenFields.length > 0,
    },
  };
}

/**
 * Recursively sorts object keys for deterministic canonical JSON hashing
 * so nested structures such as `provenance` are always serialized and hashed.
 */
export function canonicalizeForSha256(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeForSha256(item));
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort();
    for (const key of keys) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeForSha256(entry);
      }
    }
    return sorted;
  }
  return value;
}
