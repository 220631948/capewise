/**
 * ============================================================
 * FILE: src/agent-core/tools/osmGeocoder.ts
 * PURPOSE:
 *   Nominatim-powered place/address geocoder for the CapeWise
 *   agent-core. Resolves a human place name (forward) or an
 *   EPSG:4326 lng/lat pair (reverse) into structured, evidence-bound
 *   OSM location rows that downstream spatial tools can consume.
 *
 * RESPONSIBILITIES:
 *   - Expose a single registered tool `osm_geocoder` (tier 1 evidence).
 *   - Forward mode: Nominatim /search jsonv2 by free-text query.
 *   - Reverse mode: Nominatim /reverse jsonv2 from a validated lng/lat.
 *   - Compact each hit to { display_name, lat, lon, osm_type, osm_id,
 *     category, type, importance } and attach ODbL attribution.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by the agent-core tool registry and, transitively, the
 *   execution loop and the server.ts /api/agent/gateway surface. Pure
 *   TypeScript with injected deps.geocoder so the module stays buildable for
 *   Cloud Run (Phase 4) without server-only imports.
 *
 * KEY ELEMENTS:
 *   - createOsmGeocoderTool(deps) -> CapeWiseTool<OsmGeocoderInput>
 *   - OsmGeocoderInput { query?, lat?, lon?, limit? }
 *   - assertValidLngLat(lng, lat) guard with Null-Island rejection
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, EvidenceItem, AgentToolContext,
 *     AgentEngineDeps, AgentGeocoderRecord) -- type-only imports
 *   - ../../utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *
 * DATA FLOW:
 *   Input:
 *     Either a free-text `query` (forward) or a `lat` + `lon` pair
 *     (reverse), with an optional result `limit` (1-5).
 *   Output:
 *     ToolResult with { mode, count, results[] } JSON plus a human
 *     summary, and a Tier-1 EvidenceItem (source 'osm').
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Decoupled from src/server/services/geocodingAdapter.ts and
 *     process.env by injecting deps.geocoder via AgentEngineDeps with egress: [].
 *   - 2026-12-30: Migrated from hardcoded public nominatim.openstreetmap.org
 *     to shared provider-agnostic geocodingAdapter.ts (OpenCage / private
 *     GEOCODER_NOMINATIM_BASE_URL) backed by nominatimGateway.ts (shared
 *     1 req/s pacing, compliant User-Agent + Referer, TTL caching + in-flight
 *     coalescing).
 *   - 2026-09-06: Initial Nominatim geocoder for Phase 2.2
 *     osint-capability-map.
 *   - Nominatim is OSM ODbL data; the tool always identifies itself with
 *     a descriptive User-Agent + Referer per the Nominatim usage policy.
 *   - Reverse mode rejects the [0,0] null island and out-of-range pairs
 *     before any network call, matching the spatial invariants mandate.
 *
 * AI AGENT NOTES:
 *   - Forward and reverse modes are mutually exclusive: passing both, or
 *     neither, is a structured validation error, not a guess.
 *   - The result limit is clamped to 5 so evidence stays small.
 *   - Deps are injected (no global fetch); never call fetch directly.
 *   - Do not drop ODbL attribution from the evidence assertions.
 * ============================================================
 */
import type {
  AgentEngineDeps,
  AgentGeocoderRecord,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat as assertValidLngLatGuard,
} from '../../utils/coordinateGuards';

export interface OsmGeocoderInput {
  query?: string;
  lat?: number;
  lon?: number;
  limit?: number;
}

const DEFAULT_LIMIT = 3;
const MAX_LIMIT = 5;
export const MAX_GEOCODER_QUERY_LENGTH = 200;

interface LngLatInput {
  lat: number;
  lon: number;
}

function assertValidLngLat(input: LngLatInput): void {
  const { lat, lon } = input;
  assertValidLngLatGuard([lon, lat], {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    messages: {
      nonFinite: () => 'osm_geocoder requires finite numeric lat and lon',
      outOfBounds: (lng, latitude) =>
        `osm_geocoder lat/lon out of EPSG:4326 range: provided [${lng}, ${latitude}]`,
      nullIsland: () =>
        'osm_geocoder refuses to reverse-geocode the Null-Island [0, 0] coordinate',
    },
  });
}

function compactResult(r: AgentGeocoderRecord) {
  return {
    display_name: r.address,
    lat: r.lat,
    lon: r.lng,
    osm_type: r.osm.osmType,
    osm_id: r.osm.osmId,
    category: r.osm.category,
    type: r.osm.type,
    ...(typeof r.osm.importance === 'number' ? { importance: r.osm.importance } : {}),
  };
}

export function createOsmGeocoderTool(
  deps: AgentEngineDeps
): CapeWiseTool<OsmGeocoderInput> {
  const handler = async (
    input: OsmGeocoderInput,
    ctx: AgentToolContext
  ): Promise<ToolResult> => {
    const query = typeof input.query === 'string' ? input.query.trim() : '';
    const hasQuery = query.length > 0;
    const hasLat = typeof input.lat === 'number';
    const hasLon = typeof input.lon === 'number';
    const hasLatLon = hasLat && hasLon;

    if (hasQuery && hasLatLon) {
      throw new Error(
        'osm_geocoder accepts either `query` (forward) or `lat`+`lon` (reverse), not both'
      );
    }
    if (!hasQuery && !hasLatLon) {
      throw new Error(
        'osm_geocoder requires a `query` string or a `lat`+`lon` pair'
      );
    }

    const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

    let mode: 'forward' | 'reverse';
    if (hasQuery) {
      if (query.length > MAX_GEOCODER_QUERY_LENGTH) {
        throw new Error(
          `osm_geocoder query exceeds maximum length of ${MAX_GEOCODER_QUERY_LENGTH} characters`
        );
      }
      mode = 'forward';
    } else {
      assertValidLngLat({ lat: input.lat as number, lon: input.lon as number });
      mode = 'reverse';
    }

    if (ctx.signal?.aborted) {
      const abortErr = new Error('osm_geocoder aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    if (!deps.geocoder) {
      throw new Error('osm_geocoder is not wired: deps.geocoder is missing');
    }

    const response =
      mode === 'forward'
        ? await deps.geocoder.forward({ query, limit }, ctx, {
            fetchImpl: deps.fetch,
          })
        : await deps.geocoder.reverse(
            {
              lat: input.lat as number,
              lng: input.lon as number,
            },
            ctx,
            {
              fetchImpl: deps.fetch,
            }
          );

    const results = response.results.slice(0, limit);

    if (results.length === 0) {
      throw new Error(
        mode === 'forward'
          ? `Geocoder found no matches for "${query}"`
          : `Geocoder could not reverse-geocode [${input.lon}, ${input.lat}]`
      );
    }

    const compact = results.map(compactResult);
    const top = compact[0];
    const sourceUrl = response.providerBaseUrl.endsWith('/')
      ? response.providerBaseUrl
      : `${response.providerBaseUrl}/`;

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:osm_geocoder`,
      source: 'osm',
      sourceUrl,
      toolName: 'osm_geocoder',
      capturedAt: deps.now().toISOString(),
      geometryType: 'point',
      confidence: 'high',
      tier: 1,
      assertions: [
        mode === 'forward'
          ? `Geocoded "${query}" to "${top.display_name}"`
          : `Reverse-geocoded [${input.lon}, ${input.lat}] to "${top.display_name}"`,
        'OSM data is © OpenStreetMap contributors (ODbL)',
      ],
    };

    return {
      content: [
        {
          type: 'text',
          text: `osm_geocoder resolved to "${top.display_name}".`,
        },
        {
          type: 'json',
          data: { mode, count: compact.length, results: compact },
        },
      ],
      evidence: [evidence],
    };
  };

  const egress = Array.from(
    new Set(
      (deps.geocoder?.egressHosts ?? [])
        .map((host) => host.trim().toLowerCase().replace(/\.+$/, ''))
        .filter((host) => host.length > 0)
    )
  );

  return {
    name: 'osm_geocoder',
    description:
      'Resolve a place name or address (forward) or an EPSG:4326 lng/lat pair (reverse) to OpenStreetMap-attributed location rows via the configured geocoding provider.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: MAX_GEOCODER_QUERY_LENGTH },
        lat: { type: 'number' },
        lon: { type: 'number' },
        limit: { type: 'number', minimum: 1, maximum: 5 },
      },
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress,
    handler,
  };
}