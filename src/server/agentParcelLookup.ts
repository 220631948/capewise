/**
 * ============================================================
 * FILE: src/server/agentParcelLookup.ts
 * PURPOSE:
 *   Server-side parcelLookup adapter for AgentEngineDeps. Connects the
 *   agent-core `parcel_lookup` tool to the existing three-tier City of
 *   Cape Town cadastre client in src/source_connectors/cctOpenDataClient.ts
 *   (Tier 1 LRU cache, Tier 2 indexed store, Tier 3 CoCT FeatureServer).
 *
 * RESPONSIBILITIES:
 *   - Enforce EPSG:4326 [lng, lat] bounds and Null-Island [0, 0] rejection.
 *   - Resolve single-parcel GeoJSON Features by erfNo or [lng, lat] coordinates.
 *   - Normalize optional "ERF " prefixes before querying the cadastre store.
 *   - Provide an injectable factory for deterministic offline unit tests.
 *
 * ARCHITECTURE ROLE:
 *   Imported by server.ts (/api/agent/run) and src/server/routes/agentStreamRoutes.ts
 *   (/api/agent/stream) so both HTTP and SSE agent routes wire deps.parcelLookup.
 *
 * KEY ELEMENTS:
 *   - ServerParcelLookupDeps
 *   - createServerParcelLookup
 *   - serverParcelLookup
 *
 * DEPENDENCIES:
 *   - ../agent-core/types.ts (AgentEngineDeps, Feature)
 *   - ../source_connectors/cctOpenDataClient.ts (searchCCTParcels, getLiveErfRecord, queryCCTParcelsByCoords, isValidWgs84)
 *
 * DATA FLOW:
 *   Input: { erfNo?: string; lngLat?: [number, number] }, AgentToolContext
 *   Output: Promise<Feature | null>
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to wire deps.parcelLookup into /api/agent/run and
 *     /api/agent/stream using the existing cctOpenDataClient parcel resolvers.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly EPSG:4326 [lng, lat]; Null-Island [0, 0] throws.
 *   - Keep this module in src/server/ so src/agent-core/ stays framework-free.
 * ============================================================
 */

import type { AgentEngineDeps, Feature } from '../agent-core/types.ts';
import {
  getLiveErfRecord,
  isValidWgs84,
  queryCCTParcelsByCoords,
  searchCCTParcels,
} from '../source_connectors/cctOpenDataClient.ts';

export interface ServerParcelLookupDeps {
  searchParcels?: typeof searchCCTParcels;
  getLiveErfRecordByCoords?: typeof getLiveErfRecord;
  queryParcelsByCoords?: typeof queryCCTParcelsByCoords;
}

type ParcelLookupFn = NonNullable<AgentEngineDeps['parcelLookup']>;

function extractFirstFeature(collection: unknown): Feature | null {
  if (!collection || typeof collection !== 'object') return null;
  const candidate = collection as { type?: unknown; features?: unknown };
  if (candidate.type === 'Feature') {
    return candidate as unknown as Feature;
  }
  if (Array.isArray(candidate.features) && candidate.features.length > 0) {
    const first = candidate.features[0];
    if (first && typeof first === 'object') {
      return first as Feature;
    }
  }
  return null;
}

export function createServerParcelLookup(
  deps: ServerParcelLookupDeps = {}
): ParcelLookupFn {
  const searchParcels = deps.searchParcels ?? searchCCTParcels;
  const getLiveErfRecordByCoords = deps.getLiveErfRecordByCoords ?? getLiveErfRecord;
  const queryParcelsByCoords = deps.queryParcelsByCoords ?? queryCCTParcelsByCoords;

  return async (input, _ctx) => {
    if (input.lngLat) {
      const [lng, lat] = input.lngLat;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        throw new Error('SpatialBoundaryFailure: parcel_lookup lngLat coordinates must be finite numbers.');
      }
      if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) {
        throw new Error('SpatialThresholdFailure: Null-Island [0,0] rejected.');
      }
      if (!isValidWgs84(lng, lat)) {
        throw new Error(`SpatialBoundaryFailure: parcel_lookup lngLat [${lng}, ${lat}] out of EPSG:4326 range.`);
      }
    }

    if (typeof input.erfNo === 'string' && input.erfNo.trim().length > 0) {
      const cleanErf = input.erfNo.trim().replace(/^erf\s*/i, '').trim();
      if (cleanErf.length > 0) {
        const fc = await searchParcels(cleanErf);
        const feature = extractFirstFeature(fc);
        if (feature) {
          return feature;
        }
      }
    }

    if (input.lngLat) {
      const [lng, lat] = input.lngLat;
      const liveRecord = await getLiveErfRecordByCoords(lng, lat);
      const fromLiveRecord = extractFirstFeature(liveRecord?.parcelFeature);
      if (fromLiveRecord) {
        return fromLiveRecord;
      }

      const fc = await queryParcelsByCoords(lng, lat);
      const fromCoords = extractFirstFeature(fc);
      if (fromCoords) {
        return fromCoords;
      }
    }

    return null;
  };
}

export const serverParcelLookup: ParcelLookupFn = createServerParcelLookup();
