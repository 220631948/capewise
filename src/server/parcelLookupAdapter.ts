/**
 * ============================================================
 * FILE: src/server/parcelLookupAdapter.ts
 * PURPOSE:
 *   Live City of Cape Town (CoCT) Property FeatureServer adapter for
 *   AgentEngineDeps.parcelLookup. Queries services6.arcgis.com directly
 *   in WGS84 (EPSG:4326) with zero demo-fixture fallback so agent-core
 *   parcel_lookup emits Tier 1 evidence only for live municipal records.
 *
 * RESPONSIBILITIES:
 *   - Resolve a single CoCT parcel GeoJSON Feature by sanitized erfNo
 *     (PRTY_NMBR) or validated EPSG:4326 [lng, lat] point geometry.
 *   - Reject Null-Island [0, 0] and out-of-range coordinates before egress.
 *   - Propagate AbortSignal from AgentToolContext to outbound fetch calls.
 *   - Return null on zero-feature responses and throw on upstream HTTP
 *     errors without falling back to static demo fixtures.
 *
 * ARCHITECTURE ROLE:
 *   Server-side adapter injected into createEngine() by POST /api/agent/run
 *   in server.ts and POST /api/agent/stream in src/server/routes/agentStreamRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - COCT_PROPERTY_FEATURE_SERVER_URL
 *   - LIVE_PARCEL_LOOKUP_OUT_FIELDS
 *   - createLiveCoctParcelLookup(fetcher): NonNullable<AgentEngineDeps['parcelLookup']>
 *
 * DEPENDENCIES:
 *   - ../agent-core/types (AgentEngineDeps, AgentToolContext, Feature, FeatureCollection, LngLat)
 *   - ../utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *
 * DATA FLOW:
 *   Input:  { erfNo?: string; lngLat?: LngLat }, AgentToolContext
 *   Output: GeoJSON Feature | null from live CoCT Property FeatureServer
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial live services6.arcgis.com parcelLookup adapter
 *     wired into HTTP and streaming agent routes.
 *
 * AI AGENT NOTES:
 *   - Never fall back to CADASTRE_PARCELS_STORE or demo fixtures here.
 *   - Always sanitize erfNo before building the ArcGIS SQL where clause.
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  Feature,
  FeatureCollection,
  LngLat,
} from '../agent-core/types.ts';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat,
} from '../utils/coordinateGuards.ts';

export const COCT_PROPERTY_FEATURE_SERVER_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0';

export const LIVE_PARCEL_LOOKUP_OUT_FIELDS = [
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
] as const;

function sanitizeErfNo(raw: string): string {
  return raw.trim().replace(/[^A-Za-z0-9\-/ ]/g, '').slice(0, 64);
}

function validatePoint(lngLat: LngLat): void {
  assertValidLngLat(lngLat, {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    order: 'null-first',
    messages: {
      nullIsland: () =>
        'Null-Island guardrail: refusing parcel_lookup centered on [0,0]',
      nonFinite: () => 'lngLat must contain finite numbers',
      outOfBounds: (lng, lat) =>
        `lngLat out of range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
    },
  });
}

export function createLiveCoctParcelLookup(
  fetcher: typeof fetch
): NonNullable<AgentEngineDeps['parcelLookup']> {
  return async (
    input: { erfNo?: string; lngLat?: LngLat },
    ctx: AgentToolContext
  ): Promise<Feature | null> => {
    const query = new URLSearchParams();
    query.set('f', 'geojson');
    query.set('outSR', '4326');
    query.set('inSR', '4326');
    query.set('outFields', LIVE_PARCEL_LOOKUP_OUT_FIELDS.join(','));
    query.set('resultRecordCount', '1');

    if (typeof input.erfNo === 'string' && input.erfNo.trim().length > 0) {
      const cleanErf = sanitizeErfNo(input.erfNo);
      if (!cleanErf) {
        return null;
      }
      query.set('where', `PRTY_NMBR = '${cleanErf}'`);
    } else if (input.lngLat) {
      validatePoint(input.lngLat);
      query.set('where', '1=1');
      query.set('geometryType', 'esriGeometryPoint');
      query.set('spatialRel', 'esriSpatialRelIntersects');
      query.set(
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

    const url = `${COCT_PROPERTY_FEATURE_SERVER_URL}/query?${query.toString()}`;
    const response = await fetcher(url, {
      headers: { Accept: 'application/geo+json, application/json' },
      signal: ctx.signal,
    });

    if (!response.ok) {
      throw new Error(
        `CoCT Property FeatureServer parcelLookup failed (${response.status}): ${response.statusText}`
      );
    }

    const fc = (await response.json()) as Partial<FeatureCollection>;
    if (!Array.isArray(fc.features) || fc.features.length === 0) {
      return null;
    }

    return fc.features[0] ?? null;
  };
}
