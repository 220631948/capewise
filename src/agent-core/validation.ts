/**
 * ============================================================
 * FILE: src/agent-core/validation.ts
 * PURPOSE:
 *   Framework-free spatial context and request payload validators shared by
 *   both the browser rail (UnifiedIntelligenceRail) and the Express streaming
 *   endpoint (agentStreamRoutes). Prevents oversized or invalid AOI geometries,
 *   out-of-bounds WGS84 coordinates, Null-Island anchors, and prototype-polluting
 *   step override keys from reaching AgentEngine.
 *
 * RESPONSIBILITIES:
 *   - Validate AOI Polygon / MultiPolygon geometries for size, vertex count,
 *     WGS84 bounds, and Null-Island rejection.
 *   - Validate visibleBounds [[swLng, swLat], [neLng, neLat]] pairs.
 *   - Sanitize activeLayers, conversationHistory, and stepOverrides.
 *   - Compute a deterministic bounding-box centroid for an AOI geometry.
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript utility inside src/agent-core/ with zero Express/Firebase
 *   imports so client, server, and standalone CLI share one contract.
 *
 * KEY ELEMENTS:
 *   - MAX_AOI_VERTICES, MAX_AOI_BYTES
 *   - validateAoiGeometry, validateVisibleBounds
 *   - sanitizeActiveLayers, sanitizeConversationHistory, sanitizeStepOverrides
 *   - computeGeometryCentroid
 *
 * DEPENDENCIES:
 *   - ./types (ConversationTurn, LngLat, MultiPolygon, Polygon, StepOverrides, VisibleBounds)
 *
 * DATA FLOW:
 *   Input: Untrusted client or server request fields.
 *   Output: Validated/sanitized spatial context structures or explicit errors.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for full spatial context and step overrides.
 * ============================================================
 */

import type {
  ConversationTurn,
  LngLat,
  MultiPolygon,
  Polygon,
  StepOverrides,
  VisibleBounds,
} from './types';

export const MAX_AOI_VERTICES = 500;
export const MAX_AOI_BYTES = 32_768;
export const MAX_ACTIVE_LAYERS = 50;
export const MAX_CONVERSATION_TURNS = 10;
export const MAX_STEP_OVERRIDE_STEPS = 8;
export const MAX_STEP_OVERRIDE_FIELDS = 16;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isFiniteWgs84Position(pos: unknown): pos is [number, number] {
  if (!Array.isArray(pos) || pos.length < 2) return false;
  const lng = Number(pos[0]);
  const lat = Number(pos[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  if (lng === 0 && lat === 0) return false;
  return true;
}

export type AoiValidationResult =
  | { ok: true; geometry: Polygon | MultiPolygon; vertexCount: number }
  | { ok: false; error: string };

/**
 * Validates a GeoJSON Polygon or MultiPolygon for size, vertex count, WGS84
 * coordinate bounds, and Null-Island rejection.
 */
export function validateAoiGeometry(raw: unknown): AoiValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'AOI geometry must be a GeoJSON Polygon or MultiPolygon object.' };
  }

  let serializedBytes = 0;
  try {
    serializedBytes = JSON.stringify(raw).length;
  } catch {
    return { ok: false, error: 'AOI geometry is not JSON-serializable.' };
  }

  if (serializedBytes > MAX_AOI_BYTES) {
    return {
      ok: false,
      error: `AOI geometry exceeds maximum size of ${MAX_AOI_BYTES} bytes.`,
    };
  }

  const candidate = raw as { type?: unknown; coordinates?: unknown };
  if (candidate.type !== 'Polygon' && candidate.type !== 'MultiPolygon') {
    return { ok: false, error: 'AOI geometry type must be Polygon or MultiPolygon.' };
  }

  if (!Array.isArray(candidate.coordinates) || candidate.coordinates.length === 0) {
    return { ok: false, error: 'AOI geometry coordinates must be a non-empty array.' };
  }

  let vertexCount = 0;

  const validateRing = (ring: unknown): [number, number][] | null => {
    if (!Array.isArray(ring) || ring.length < 4) return null;
    const normalized: [number, number][] = [];
    for (const pos of ring) {
      if (!isFiniteWgs84Position(pos)) return null;
      vertexCount += 1;
      if (vertexCount > MAX_AOI_VERTICES) return null;
      normalized.push([Number(pos[0]), Number(pos[1])]);
    }
    return normalized;
  };

  if (candidate.type === 'Polygon') {
    const rings: [number, number][][] = [];
    for (const ring of candidate.coordinates) {
      const validRing = validateRing(ring);
      if (!validRing) {
        return {
          ok: false,
          error:
            vertexCount > MAX_AOI_VERTICES
              ? `AOI geometry exceeds maximum of ${MAX_AOI_VERTICES} vertices.`
              : 'AOI Polygon contains invalid, out-of-bounds WGS84, or Null-Island coordinates.',
        };
      }
      rings.push(validRing);
    }
    return {
      ok: true,
      geometry: { type: 'Polygon', coordinates: rings },
      vertexCount,
    };
  }

  const polygons: [number, number][][][] = [];
  for (const poly of candidate.coordinates) {
    if (!Array.isArray(poly) || poly.length === 0) {
      return { ok: false, error: 'AOI MultiPolygon contains an empty polygon entry.' };
    }
    const rings: [number, number][][] = [];
    for (const ring of poly) {
      const validRing = validateRing(ring);
      if (!validRing) {
        return {
          ok: false,
          error:
            vertexCount > MAX_AOI_VERTICES
              ? `AOI geometry exceeds maximum of ${MAX_AOI_VERTICES} vertices.`
              : 'AOI MultiPolygon contains invalid, out-of-bounds WGS84, or Null-Island coordinates.',
        };
      }
      rings.push(validRing);
    }
    polygons.push(rings);
  }

  return {
    ok: true,
    geometry: { type: 'MultiPolygon', coordinates: polygons },
    vertexCount,
  };
}

/**
 * Computes a deterministic bounding-box midpoint [lng, lat] for a validated
 * Polygon or MultiPolygon.
 */
export function computeGeometryCentroid(geometry: Polygon | MultiPolygon): LngLat | undefined {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  const visitRing = (ring: number[][]) => {
    for (const pos of ring) {
      const lng = pos[0];
      const lat = pos[1];
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  };

  if (geometry.type === 'Polygon') {
    for (const ring of geometry.coordinates) {
      visitRing(ring);
    }
  } else {
    for (const poly of geometry.coordinates) {
      for (const ring of poly) {
        visitRing(ring);
      }
    }
  }

  if (
    !Number.isFinite(minLng) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLat)
  ) {
    return undefined;
  }

  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (centerLng === 0 && centerLat === 0) return undefined;
  return [Number(centerLng.toFixed(6)), Number(centerLat.toFixed(6))];
}

/**
 * Validates visible map bounds [[swLng, swLat], [neLng, neLat]] within WGS84.
 */
export function validateVisibleBounds(raw: unknown): VisibleBounds | undefined {
  if (!Array.isArray(raw) || raw.length !== 2) return undefined;
  const sw = raw[0];
  const ne = raw[1];
  if (!Array.isArray(sw) || sw.length < 2 || !Array.isArray(ne) || ne.length < 2) {
    return undefined;
  }
  const swLng = Number(sw[0]);
  const swLat = Number(sw[1]);
  const neLng = Number(ne[0]);
  const neLat = Number(ne[1]);
  if (
    !Number.isFinite(swLng) ||
    !Number.isFinite(swLat) ||
    !Number.isFinite(neLng) ||
    !Number.isFinite(neLat)
  ) {
    return undefined;
  }
  if (
    swLng < -180 ||
    swLng > 180 ||
    neLng < -180 ||
    neLng > 180 ||
    swLat < -90 ||
    swLat > 90 ||
    neLat < -90 ||
    neLat > 90
  ) {
    return undefined;
  }
  return [
    [Number(swLng.toFixed(6)), Number(swLat.toFixed(6))],
    [Number(neLng.toFixed(6)), Number(neLat.toFixed(6))],
  ];
}

/**
 * Sanitizes active layer identifiers into a bounded, deduplicated string list.
 */
export function sanitizeActiveLayers(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 64);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_ACTIVE_LAYERS) break;
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Sanitizes prior conversation turns for multi-turn planning context.
 */
export function sanitizeConversationHistory(raw: unknown): ConversationTurn[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ConversationTurn[] = [];
  for (const entry of raw.slice(-MAX_CONVERSATION_TURNS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const query = typeof rec.query === 'string' ? rec.query.trim().slice(0, 500) : '';
    const answer = typeof rec.answer === 'string' ? rec.answer.trim().slice(0, 1000) : '';
    if (!query && !answer) continue;
    const turn: ConversationTurn = { query, answer };
    if (typeof rec.timestamp === 'string' && rec.timestamp.trim().length > 0) {
      turn.timestamp = rec.timestamp.trim().slice(0, 64);
    }
    out.push(turn);
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeOverrideScalar(value: unknown): unknown {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    return value.trim().slice(0, 200);
  }
  if (Array.isArray(value) && value.length === 2 && isFiniteWgs84Position(value)) {
    return [Number(value[0]), Number(value[1])];
  }
  return undefined;
}

/**
 * Sanitizes per-step parameter overrides with prototype-pollution guards.
 */
export function sanitizeStepOverrides(raw: unknown): StepOverrides | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) return undefined;

  const out: StepOverrides = Object.create(null) as StepOverrides;
  let stepCount = 0;

  for (const [rawStepId, rawFields] of entries) {
    if (stepCount >= MAX_STEP_OVERRIDE_STEPS) break;
    const stepId = rawStepId.trim().slice(0, 64);
    if (!stepId || FORBIDDEN_KEYS.has(stepId)) continue;
    if (!rawFields || typeof rawFields !== 'object' || Array.isArray(rawFields)) continue;

    const cleanFields: Record<string, unknown> = {};
    let fieldCount = 0;
    for (const [rawKey, rawVal] of Object.entries(rawFields as Record<string, unknown>)) {
      if (fieldCount >= MAX_STEP_OVERRIDE_FIELDS) break;
      const key = rawKey.trim().slice(0, 64);
      if (!key || FORBIDDEN_KEYS.has(key)) continue;
      const safeVal = sanitizeOverrideScalar(rawVal);
      if (safeVal === undefined) continue;
      cleanFields[key] = safeVal;
      fieldCount += 1;
    }

    if (fieldCount > 0) {
      out[stepId] = cleanFields;
      stepCount += 1;
    }
  }

  return stepCount > 0 ? { ...out } : undefined;
}
