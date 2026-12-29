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
 *   - 2026-12-28: Added query length cap, Cape Town spatial bounds checks,
 *     60s MAX_TIMEOUT_SECONDS cap, ctx.signal propagation via AbortSignal.any,
 *     and 2 MB bounded JSON parsing.
 *   - Query failures are retried once against the fallback mirror; both
 *     hosts are registered egress, so the /api/proxy allowlist must list
 *     them for the browser-gateway path.
 *
 * AI AGENT NOTES:
 *   - OSM data is ODbL licensed: attribution (c) OpenStreetMap
 *     contributors belongs in evidence assertions.
 *   - Overpass can answer slowly; always clamp timeoutSeconds to <= 60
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
const MAX_QUERY_LENGTH = 2_000;
const MAX_RESPONSE_BYTES = 2_000_000;
const MAX_AROUND_RADIUS_METERS = 50_000;

const CAPE_TOWN_BOUNDS = {
  minLat: -34.5,
  maxLat: -33.4,
  minLng: 18.2,
  maxLng: 19.2,
} as const;

class OverpassResponseSizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OverpassResponseSizeError';
  }
}

function createAbortError(message: string): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function buildBoundedSignal(timeoutMs: number, parentSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!parentSignal) {
    return timeoutSignal;
  }
  return AbortSignal.any([parentSignal, timeoutSignal]);
}

function assertCapeTownOverpassBounds(query: string): void {
  const bboxRegex =
    /(?:\[bbox:\s*|\(\s*)(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*(?:\]|\))/gi;
  let bboxCount = 0;
  for (const match of query.matchAll(bboxRegex)) {
    bboxCount++;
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
      throw new Error('osm_query bounding box must satisfy south < north and west < east');
    }
    if (
      south < CAPE_TOWN_BOUNDS.minLat ||
      north > CAPE_TOWN_BOUNDS.maxLat ||
      west < CAPE_TOWN_BOUNDS.minLng ||
      east > CAPE_TOWN_BOUNDS.maxLng
    ) {
      throw new Error('osm_query bounding box must stay within Cape Town geographic bounds');
    }
  }

  const aroundRegex =
    /\(\s*around\s*:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/gi;
  let aroundCount = 0;
  for (const match of query.matchAll(aroundRegex)) {
    aroundCount++;
    const radius = Number(match[1]);
    const lat = Number(match[2]);
    const lon = Number(match[3]);
    if (
      !Number.isFinite(radius) ||
      radius <= 0 ||
      radius > MAX_AROUND_RADIUS_METERS
    ) {
      throw new Error(
        `osm_query around radius must be between 1 and ${MAX_AROUND_RADIUS_METERS} meters`
      );
    }
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < CAPE_TOWN_BOUNDS.minLat ||
      lat > CAPE_TOWN_BOUNDS.maxLat ||
      lon < CAPE_TOWN_BOUNDS.minLng ||
      lon > CAPE_TOWN_BOUNDS.maxLng
    ) {
      throw new Error('osm_query around coordinates must stay within Cape Town geographic bounds');
    }
  }

  const hasCapeTownArea = /area\s*\[[^\]]*["']?Cape Town["']?[^\]]*\]/i.test(query);

  if (bboxCount === 0 && aroundCount === 0 && !hasCapeTownArea) {
    throw new Error(
      'osm_query requires a Cape Town bounding box, around filter, or Cape Town area scope'
    );
  }
}

async function readBoundedOverpassJson(res: Response): Promise<OverpassResponse> {
  const contentLengthHeader = res.headers?.get?.('content-length');
  if (
    contentLengthHeader !== null &&
    contentLengthHeader !== undefined &&
    contentLengthHeader.trim() !== ''
  ) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
      throw new OverpassResponseSizeError(
        `Overpass response exceeded ${MAX_RESPONSE_BYTES} byte limit`
      );
    }
  }
  const text = await res.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
    throw new OverpassResponseSizeError(
      `Overpass response exceeded ${MAX_RESPONSE_BYTES} byte limit`
    );
  }
  return JSON.parse(text) as OverpassResponse;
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
    signal: buildBoundedSignal(timeoutMs, parentSignal),
  });
  if (!res.ok) {
    throw new Error(`Overpass HTTP ${res.status} from ${endpoint}`);
  }
  return readBoundedOverpassJson(res);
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
    if (query.length > MAX_QUERY_LENGTH) {
      throw new Error(
        `osm_query Overpass QL exceeds maximum length of ${MAX_QUERY_LENGTH} characters`
      );
    }
    assertCapeTownOverpassBounds(query);

    if (ctx.signal?.aborted) {
      throw createAbortError('osm_query aborted');
    }

    const rawTimeout =
      typeof input.timeoutSeconds === 'number' && Number.isFinite(input.timeoutSeconds)
        ? input.timeoutSeconds
        : DEFAULT_TIMEOUT_SECONDS;
    const timeoutSeconds = Math.min(Math.max(rawTimeout, 1), MAX_TIMEOUT_SECONDS);
    const rawMaxElements =
      typeof input.maxElements === 'number' && Number.isFinite(input.maxElements)
        ? Math.trunc(input.maxElements)
        : DEFAULT_MAX_ELEMENTS;
    const maxElements = Math.min(Math.max(rawMaxElements, 1), MAX_ELEMENTS);
    const timeoutMs = timeoutSeconds * 1000;

    let payload: OverpassResponse | undefined;
    let sourceUrl = '';
    let lastError: Error | undefined;

    for (const endpoint of OVERPASS_ENDPOINTS) {
      if (ctx.signal?.aborted) {
        throw createAbortError('osm_query aborted');
      }
      try {
        payload = await overpassFetch(deps.fetch, endpoint, query, timeoutMs, ctx.signal);
        sourceUrl = endpoint;
        break;
      } catch (err) {
        if (
          ctx.signal?.aborted ||
          err instanceof OverpassResponseSizeError ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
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
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: MAX_QUERY_LENGTH },
        timeoutSeconds: { type: 'number', minimum: 1, maximum: MAX_TIMEOUT_SECONDS },
        maxElements: { type: 'number', minimum: 1, maximum: MAX_ELEMENTS },
      },
      required: ['query'],
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['overpass-api.de', 'overpass.kumi.systems'],
    handler,
  };
}