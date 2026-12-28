/**
 * ============================================================
 * FILE: src/server/services/agentParcelLookup.ts
 * PURPOSE:
 *   Shared server-side parcelLookup adapter for AgentEngineDeps, backed by
 *   live City of Cape Town Property FeatureServer (services6.arcgis.com)
 *   queries by erf number (PRTY_NMBR) or WGS84 [lng, lat] point intersect.
 *   Never falls back to synthetic demo fixtures (D9).
 *
 * RESPONSIBILITIES:
 *   - Validate and sanitize erfNo inputs against safe alphanumeric patterns.
 *   - Validate [lng, lat] coordinates against EPSG:4326 bounds and reject
 *     Null-Island [0, 0].
 *   - Query live CoCT Property FeatureServer with outSR=4326 and lean field
 *     projection, respecting AbortSignal and bounded timeouts.
 *   - Return the matched GeoJSON Feature or null when no live parcel matches.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by POST /api/agent/run in server.ts and POST /api/agent/stream
 *   in src/server/routes/agentStreamRoutes.ts when instantiating AgentEngine.
 *
 * KEY ELEMENTS:
 *   - COCT_PROPERTY_FEATURE_SERVER_URL
 *   - createLiveParcelLookup
 *
 * DEPENDENCIES:
 *   - ../../agent-core/index.ts (AgentEngineDeps, AgentToolContext, Feature, LngLat)
 *   - ../../utils/coordinateGuards.ts (assertValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *
 * DATA FLOW:
 *   Input: { erfNo?: string; lngLat?: LngLat }, AgentToolContext
 *   Output: Promise<Feature | null>
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial live CoCT Property FeatureServer adapter for
 *     production agent routes (D9 grounding enforcement).
 *
 * AI AGENT NOTES:
 *   - Never fall back to CADASTRE_PARCELS_STORE or any demo fixture on miss
 *     or network error; return null on miss and throw on upstream failure.
 *   - Uses services6.arcgis.com which is already allowlisted in server.ts
 *     and declared in parcel_lookup tool.egress.
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  Feature,
  LngLat,
} from '../../agent-core/index.ts';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat,
} from '../../utils/coordinateGuards.ts';

export const COCT_PROPERTY_FEATURE_SERVER_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0';

const PARCEL_LOOKUP_OUT_FIELDS = [
  'OBJECTID',
  'SL_LAND_PRCL_KEY',
  'SG26_CODE',
  'PRTY_NMBR',
  'ZONING',
  'STR_NAME',
  'ADR_NO',
  'ADR_NO_SFX',
  'OFC_SBRB_NAME',
  'WARD_NAME',
  'LU_LGL_STS_DSCR',
  'Shape__Area',
].join(',');

const VALID_ERF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9\-/]{0,31}$/;

function normalizeErfNo(raw: string): string | null {
  const cleaned = raw.trim().replace(/^ERF\s+/i, '').trim().toUpperCase();
  if (!cleaned || !VALID_ERF_PATTERN.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function escapeSqlLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function assertValidLookupPoint(lngLat: LngLat): void {
  assertValidLngLat(lngLat, {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    order: 'null-first',
    messages: {
      nullIsland: () =>
        'Null-Island guardrail: refusing parcel lookup at [0,0]',
      nonFinite: () => 'lngLat must contain finite numbers',
      outOfBounds: (lng, lat) =>
        `lngLat out of range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
    },
  });
}

function buildAbortSignal(
  ctxSignal: AbortSignal | undefined,
  timeoutMs: number
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!ctxSignal) {
    return timeoutSignal;
  }
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([ctxSignal, timeoutSignal]);
  }
  return ctxSignal;
}

export function createLiveParcelLookup(
  fetchImpl: typeof fetch,
  timeoutMs: number = 12_000
): NonNullable<AgentEngineDeps['parcelLookup']> {
  return async (
    input: { erfNo?: string; lngLat?: LngLat },
    ctx: AgentToolContext
  ): Promise<Feature | null> => {
    const params = new URLSearchParams({
      f: 'geojson',
      outSR: '4326',
      inSR: '4326',
      returnGeometry: 'true',
      outFields: PARCEL_LOOKUP_OUT_FIELDS,
      resultRecordCount: '5',
    });

    if (typeof input.erfNo === 'string' && input.erfNo.trim().length > 0) {
      const normalizedErf = normalizeErfNo(input.erfNo);
      if (!normalizedErf) {
        return null;
      }
      params.set('where', `PRTY_NMBR = '${escapeSqlLiteral(normalizedErf)}'`);
    } else if (input.lngLat) {
      assertValidLookupPoint(input.lngLat);
      params.set('where', '1=1');
      params.set('geometryType', 'esriGeometryPoint');
      params.set('spatialRel', 'esriSpatialRelIntersects');
      params.set(
        'geometry',
        JSON.stringify({
          x: input.lngLat[0],
          y: input.lngLat[1],
          spatialReference: { wkid: 4326 },
        })
      );
    } else {
      return null;
    }

    const url = `${COCT_PROPERTY_FEATURE_SERVER_URL}/query?${params.toString()}`;
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/geo+json, application/json' },
      signal: buildAbortSignal(ctx.signal, timeoutMs),
    });

    if (!response.ok) {
      throw new Error(
        `CoCT Property FeatureServer lookup failed (${response.status}): ${response.statusText}`
      );
    }

    const payload = (await response.json()) as {
      error?: { message?: string };
      features?: Feature[];
    };

    if (payload?.error) {
      throw new Error(
        `CoCT Property FeatureServer error: ${payload.error.message || 'upstream error'}`
      );
    }

    if (!Array.isArray(payload?.features) || payload.features.length === 0) {
      return null;
    }

    return payload.features[0] ?? null;
  };
}
