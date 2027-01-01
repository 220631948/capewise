/**
 * ============================================================
 * FILE: src/agent-core/tools/osmQuery.ts
 * PURPOSE:
 *   Overpass-powered OpenStreetMap feature query tool for the
 *   CapeWise agent-core. Runs arbitrary Overpass QL against the
 *   public Overpass API (primary plus a fallback mirror) and
 *   compacts the returned OSM elements into small, evidence-bound
 *   JSON rows for downstream planner steps.
 *
 * RESPONSIBILITIES:
 *   - Expose a single registered tool `osm_query` (tier 1 evidence).
 *   - POST Overpass QL as application/x-www-form-urlencoded, cap the
 *     element count, and collapse nodes/ways/relations to compact rows.
 *   - Emit a Tier-1 EvidenceItem tagged source 'osm' with ODbL
 *     attribution in the assertions.
 *   - Declare its egress hosts so the server-side proxy allowlist can
 *     be kept in sync.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by the agent-core tool registry and, transitively, the
 *   execution loop and the server.ts /api/agent/gateway surface. Pure
 *   TypeScript with injected fetch so the module stays buildable for
 *   Cloud Run (Phase 4) without server-only imports.
 *
 * KEY ELEMENTS:
 *   - createOsmQueryTool(deps) -> CapeWiseTool<OsmQueryInput>
 *   - OsmQueryInput { query, timeoutSeconds?, maxElements? }
 *   - Internal OverpassElement / OverpassResponse types + fallback
 *     endpoint list.
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, EvidenceItem, AgentToolContext,
 *     AgentEngineDeps) -- type-only imports
 *   - External service: public Overpass API (overpass-api.de) with
 *     fallback mirror overpass.kumi.systems
 *
 * DATA FLOW:
 *   Input:
 *     Overpass QL string (and optional timeout / element cap) from the
 *     planner or gateway request.
 *   Output:
 *     ToolResult with { count, elements, remark? } JSON plus a human
 *     summary, and a Tier-1 EvidenceItem (source 'osm').
 *
 * CHANGE NOTES:
 *   - 2026-09-06: Initial Overpass tool for Phase 2.1 osint-capability-map.
 *   - Query failures are retried once against the fallback mirror; both
 *     hosts are registered egress, so the /api/proxy allowlist must list
 *     them for the browser-gateway path.
 *
 * AI AGENT NOTES:
 *   - OSM data is ODbL licensed: attribution (c) OpenStreetMap
 *     contributors belongs in evidence assertions.
 *   - Overpass can answer slowly; always clamp timeoutSeconds to <= 180
 *     and maxElements to <= 500 so the loop budget stays bounded.
 *   - Deps are injected (no global fetch): never reference the Node or
 *     browser fetch directly.
 *   - Never fabricate coordinates: every returned element keeps its own
 *     lat/lon from the Overpass payload.
 * ============================================================
 */
import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import { buildCombinedSignal, readBoundedJson } from './boundedFetch';

export interface OsmQueryInput {
  query: string;
  timeoutSeconds?: number;
  maxElements?: number;
}

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  version?: number;
  generator?: string;
  remark?: string;
  elements?: OverpassElement[];
}

const OVERPASS_ENDPOINTS: readonly string[] = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const DEFAULT_TIMEOUT_SECONDS = 30;
const MAX_TIMEOUT_SECONDS = 60;
const DEFAULT_MAX_ELEMENTS = 50;
const MAX_ELEMENTS = 500;
export const MAX_OVERPASS_QUERY_LENGTH = 2_000;

export const OSM_QUERY_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    query: { type: 'string', maxLength: MAX_OVERPASS_QUERY_LENGTH },
    timeoutSeconds: { type: 'number', minimum: 1, maximum: MAX_TIMEOUT_SECONDS },
    maxElements: { type: 'number', minimum: 1, maximum: MAX_ELEMENTS },
  },
  required: ['query'],
};

const CAPE_TOWN_LAT_MIN = -34.6;
const CAPE_TOWN_LAT_MAX = -33.3;
const CAPE_TOWN_LNG_MIN = 18.1;
const CAPE_TOWN_LNG_MAX = 19.3;
const MAX_AROUND_RADIUS_METERS = 50_000;

function isWithinCapeTownLat(lat: number): boolean {
  return Number.isFinite(lat) && lat >= CAPE_TOWN_LAT_MIN && lat <= CAPE_TOWN_LAT_MAX;
}

function isWithinCapeTownLng(lng: number): boolean {
  return Number.isFinite(lng) && lng >= CAPE_TOWN_LNG_MIN && lng <= CAPE_TOWN_LNG_MAX;
}

function assertBoundedCapeTownOverpassQuery(query: string): void {
  if (query.length > MAX_OVERPASS_QUERY_LENGTH) {
    throw new Error(
      `osm_query Overpass QL exceeds maximum length of ${MAX_OVERPASS_QUERY_LENGTH} characters`
    );
  }

  let hasValidCapeTownScope = false;

  const bboxPatterns = [
    /\[bbox\s*:\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\]/gi,
    /\(\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\)/g,
  ];

  for (const pattern of bboxPatterns) {
    for (const match of query.matchAll(pattern)) {
      const south = Number(match[1]);
      const west = Number(match[2]);
      const north = Number(match[3]);
      const east = Number(match[4]);

      if (
        !Number.isFinite(south) ||
        !Number.isFinite(west) ||
        !Number.isFinite(north) ||
        !Number.isFinite(east) ||
        south >= north ||
        west >= east
      ) {
        throw new Error(
          'osm_query bounding box must contain ordered finite coordinates (south < north, west < east)'
        );
      }

      if (
        !isWithinCapeTownLat(south) ||
        !isWithinCapeTownLat(north) ||
        !isWithinCapeTownLng(west) ||
        !isWithinCapeTownLng(east)
      ) {
        throw new Error(
          'osm_query bounding box must fall within the Cape Town metro envelope'
        );
      }

      hasValidCapeTownScope = true;
    }
  }

  const aroundPattern =
    /\(\s*around\s*:\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\)/gi;
  for (const match of query.matchAll(aroundPattern)) {
    const radius = Number(match[1]);
    const lat = Number(match[2]);
    const lon = Number(match[3]);

    if (!Number.isFinite(radius) || radius <= 0 || radius > MAX_AROUND_RADIUS_METERS) {
      throw new Error(
        `osm_query around radius must be between 1 and ${MAX_AROUND_RADIUS_METERS} meters`
      );
    }
    if (!isWithinCapeTownLat(lat) || !isWithinCapeTownLng(lon)) {
      throw new Error(
        'osm_query around filter coordinates must fall within the Cape Town metro envelope'
      );
    }
    hasValidCapeTownScope = true;
  }

  const hasCapeTownArea =
    /\barea\s*\[[^\]]*(?:cape\s+town|city\s+of\s+cape\s+town)[^\]]*\]/i.test(query) ||
    /\barea\s*\(\s*3600079604\s*\)/.test(query);
  if (hasCapeTownArea) {
    hasValidCapeTownScope = true;
  }

  if (!hasValidCapeTownScope) {
    throw new Error(
      'osm_query requires a Cape Town bounding box, around filter, or Cape Town area clause'
    );
  }
}

async function overpassFetch(
  fetcher: typeof fetch,
  endpoint: string,
  query: string,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<OverpassResponse> {
  const res = await fetcher(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': 'CapeWiseAgent/0.1 (urban-intelligence-agent)',
    },
    body: new URLSearchParams({ data: query }).toString(),
    signal: buildCombinedSignal(timeoutMs, parentSignal),
  });
  if (!res.ok) {
    throw new Error(`Overpass HTTP ${res.status} from ${endpoint}`);
  }
  return readBoundedJson<OverpassResponse>(res, {
    label: 'Overpass response',
  });
}

export function createOsmQueryTool(deps: AgentEngineDeps): CapeWiseTool<OsmQueryInput> {
  const handler = async (
    input: OsmQueryInput,
    ctx: AgentToolContext
  ): Promise<ToolResult> => {
    const query = typeof input.query === 'string' ? input.query.trim() : '';
    if (!query) {
      throw new Error('osm_query requires a non-empty Overpass QL `query` string');
    }

    assertBoundedCapeTownOverpassQuery(query);

    if (ctx.signal?.aborted) {
      const abortErr = new Error('osm_query aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const timeoutSeconds = Math.min(
      Math.max(input.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS, 1),
      MAX_TIMEOUT_SECONDS
    );
    const maxElements = Math.min(
      Math.max(input.maxElements ?? DEFAULT_MAX_ELEMENTS, 1),
      MAX_ELEMENTS
    );
    const timeoutMs = timeoutSeconds * 1000;

    let payload: OverpassResponse | undefined;
    let sourceUrl = '';
    let lastError: Error | undefined;

    for (const endpoint of OVERPASS_ENDPOINTS) {
      if (ctx.signal?.aborted) {
        const abortErr = new Error('osm_query aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      try {
        payload = await overpassFetch(
          deps.fetch,
          endpoint,
          query,
          timeoutMs,
          ctx.signal
        );
        sourceUrl = endpoint;
        break;
      } catch (err) {
        if (ctx.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw err;
        }
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }

    if (!payload) {
      throw lastError ?? new Error('Overpass query failed with no diagnostics');
    }

    if (typeof payload.remark === 'string' && !Array.isArray(payload.elements)) {
      throw new Error(`Overpass runtime remark: ${payload.remark}`);
    }

    const elements = Array.isArray(payload.elements)
      ? payload.elements.slice(0, maxElements)
      : [];

    const compact = elements.map((el) => ({
      type: el.type,
      id: el.id,
      ...(typeof el.lat === 'number' && typeof el.lon === 'number'
        ? { lat: el.lat, lon: el.lon }
        : {}),
      ...(el.center ? { center: el.center } : {}),
      ...(el.tags && Object.keys(el.tags).length > 0 ? { tags: el.tags } : {}),
    }));

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:osm_query`,
      source: 'osm',
      sourceUrl,
      toolName: 'osm_query',
      capturedAt: new Date().toISOString(),
      geometryType: 'point',
      confidence: 'high',
      tier: 1,
      assertions: [
        `Returned ${elements.length} OpenStreetMap element(s) via Overpass (${sourceUrl})`,
        ...(typeof payload.remark === 'string'
          ? [`Overpass remark: ${payload.remark}`]
          : ['OSM data is © OpenStreetMap contributors (ODbL)']),
      ],
    };

    return {
      content: [
        {
          type: 'text',
          text: `osm_query returned ${elements.length} element(s) under ${ctx.traceId}.`,
        },
        {
          type: 'json',
          data: { count: elements.length, elements: compact, remark: payload.remark },
        },
      ],
      evidence: [evidence],
    };
  };

  return {
    name: 'osm_query',
    description:
      'Query OpenStreetMap features (amenities, land-use, buildings, roads) via Overpass QL. Input is a raw Overpass QL query string.',
    inputSchema: OSM_QUERY_INPUT_SCHEMA,
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['overpass-api.de', 'overpass.kumi.systems'],
    handler,
  };
}