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
 *   TypeScript with injected fetch so the module stays buildable for
 *   Cloud Run (Phase 4) without server-only imports.
 *
 * KEY ELEMENTS:
 *   - createOsmGeocoderTool(deps) -> CapeWiseTool<OsmGeocoderInput>
 *   - OsmGeocoderInput { query?, lat?, lon?, limit? }
 *   - assertValidLngLat(lng, lat) guard with Null-Island rejection
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, EvidenceItem, AgentToolContext,
 *     AgentEngineDeps) -- type-only imports
 *   - External service: public Nominatim (nominatim.openstreetmap.org)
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
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat as assertValidLngLatGuard,
  isValidLngLat,
} from '../../utils/coordinateGuards';
import {
  buildCadastralWhereClause,
  extractValidFeatureCentroid,
  formatCadastralParcelLabel,
  parseCadastralQuery,
  queryCoctPropertyByWhere,
} from '../../utils/cadastralQuery';
import { CCT_OPEN_DATA_CONFIG } from '../../config/cctOpenDataConfig';
import { buildCombinedSignal, readBoundedJson } from './boundedFetch';

export interface OsmGeocoderInput {
  query?: string;
  lat?: number;
  lon?: number;
  limit?: number;
}

interface NominatimResult {
  place_id: number;
  osm_type: string;
  osm_id: number;
  lat: string;
  lon: string;
  display_name: string;
  category: string;
  type: string;
  importance?: number;
  error?: string;
}

const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const DEFAULT_LIMIT = 3;
const MAX_LIMIT = 5;
const TIMEOUT_MS = 15000;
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

function compactResult(r: NominatimResult) {
  return {
    display_name: r.display_name,
    lat: Number(r.lat),
    lon: Number(r.lon),
    osm_type: r.osm_type,
    osm_id: r.osm_id,
    category: r.category,
    type: r.type,
    ...(typeof r.importance === 'number' ? { importance: r.importance } : {}),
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

    let endpoint: string;
    let mode: 'forward' | 'reverse';
    if (hasQuery) {
      if (query.length > MAX_GEOCODER_QUERY_LENGTH) {
        throw new Error(
          `osm_geocoder query exceeds maximum length of ${MAX_GEOCODER_QUERY_LENGTH} characters`
        );
      }

      if (ctx.signal?.aborted) {
        const abortErr = new Error('osm_geocoder aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      // Cadastral pre-pass: resolve Cape Town Erf / SG21 / SG26 queries via CoCT Property FeatureServer
      const cadastral = parseCadastralQuery(query);
      if (cadastral) {
        const where = buildCadastralWhereClause(cadastral);
        if (where) {
          try {
            const fc = await queryCoctPropertyByWhere(where, deps.fetch, {
              limit,
              signal: buildCombinedSignal(TIMEOUT_MS, ctx.signal),
            });
            const cadastralCompact = [];
            for (const feature of fc.features.slice(0, limit)) {
              const centroid = extractValidFeatureCentroid(feature);
              if (!centroid) continue;
              const [lng, lat] = centroid;
              if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
              const props = (feature.properties ?? {}) as Record<string, unknown>;
              cadastralCompact.push({
                display_name: formatCadastralParcelLabel(props, query),
                lat,
                lon: lng,
                source: 'cct-cadastre',
                category: 'cadastre',
                type: 'parcel',
                ...(typeof props.SG26_CODE === 'string' && props.SG26_CODE.trim()
                  ? { sg26_code: props.SG26_CODE.trim() }
                  : {}),
                ...(props.PRTY_NMBR != null && String(props.PRTY_NMBR).trim()
                  ? { erf_no: String(props.PRTY_NMBR).trim() }
                  : {}),
                ...(typeof props.OFC_SBRB_NAME === 'string' && props.OFC_SBRB_NAME.trim()
                  ? { suburb: props.OFC_SBRB_NAME.trim() }
                  : {}),
              });
            }

            if (cadastralCompact.length > 0) {
              const top = cadastralCompact[0];
              const evidence: EvidenceItem = {
                id: `${ctx.traceId}:osm_geocoder`,
                source: 'cct-open-data',
                sourceUrl: CCT_OPEN_DATA_CONFIG.parcelsEndpoint,
                toolName: 'osm_geocoder',
                capturedAt: deps.now().toISOString(),
                geometryType: 'point',
                confidence: 'high',
                tier: 1,
                assertions: [
                  `Resolved cadastral query "${query}" to "${top.display_name}" via CoCT Property FeatureServer`,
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
                    data: {
                      mode: 'forward',
                      source: 'cct-cadastre',
                      count: cadastralCompact.length,
                      results: cadastralCompact,
                    },
                  },
                ],
                evidence: [evidence],
              };
            }
          } catch (err: unknown) {
            if (ctx.signal?.aborted) {
              throw err;
            }
            // Fall through to Nominatim if CoCT Property FeatureServer is unavailable
          }
        }
      }
      endpoint = `${NOMINATIM_BASE}/search?format=jsonv2&limit=${limit}&q=${encodeURIComponent(query)}`;
      mode = 'forward';
    } else {
      assertValidLngLat({ lat: input.lat as number, lon: input.lon as number });
      endpoint = `${NOMINATIM_BASE}/reverse?format=jsonv2&lat=${input.lat}&lon=${input.lon}`;
      mode = 'reverse';
    }

    if (ctx.signal?.aborted) {
      const abortErr = new Error('osm_geocoder aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const res = await deps.fetch(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'CapeWiseAgent/0.1 (urban-intelligence-agent)',
        Referer: 'https://capewise-fd-dev.web.app',
      },
      signal: buildCombinedSignal(TIMEOUT_MS, ctx.signal),
    });
    if (!res.ok) {
      throw new Error(`Nominatim HTTP ${res.status} (${mode} geocode)`);
    }
    const raw = await readBoundedJson<
      NominatimResult | NominatimResult[] | { error: string }
    >(res, {
      label: 'Nominatim response',
    });

    const results =
      mode === 'forward'
        ? (raw as NominatimResult[]).slice(0, limit)
        : ((raw as NominatimResult).error
            ? []
            : [raw as NominatimResult]);

    if (results.length === 0) {
      throw new Error(
        mode === 'forward'
          ? `Nominatim found no matches for "${query}"`
          : `Nominatim could not reverse-geocode [${input.lon}, ${input.lat}]`
      );
    }

    const compact = results.map(compactResult);
    const top = compact[0];

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:osm_geocoder`,
      source: 'osm',
      sourceUrl: `${NOMINATIM_BASE}/`,
      toolName: 'osm_geocoder',
      capturedAt: new Date().toISOString(),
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

  return {
    name: 'osm_geocoder',
    description:
      'Resolve a place name or address (forward) or an EPSG:4326 lng/lat pair (reverse) to OpenStreetMap location rows via Nominatim.',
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
    egress: ['nominatim.openstreetmap.org', 'services6.arcgis.com'],
    handler,
  };
}