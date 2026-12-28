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
const MAX_TIMEOUT_SECONDS = 180;
const DEFAULT_MAX_ELEMENTS = 50;
const MAX_ELEMENTS = 500;

async function overpassFetch(
  fetcher: typeof fetch,
  endpoint: string,
  query: string,
  timeoutMs: number
): Promise<OverpassResponse> {
  const res = await fetcher(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': 'CapeWiseAgent/0.1 (urban-intelligence-agent)',
    },
    body: new URLSearchParams({ data: query }).toString(),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Overpass HTTP ${res.status} from ${endpoint}`);
  }
  return (await res.json()) as OverpassResponse;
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
      try {
        payload = await overpassFetch(deps.fetch, endpoint, query, timeoutMs);
        sourceUrl = endpoint;
        break;
      } catch (err) {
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

    const hasElements = elements.length > 0;
    const evidence: EvidenceItem[] = hasElements
      ? [
          {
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
          },
        ]
      : [];

    const claims = hasElements
      ? [
          {
            id: `${ctx.traceId}:osm_query:coordinate`,
            kind: 'coordinate' as const,
            summary: `Returned ${elements.length} OpenStreetMap element(s) via Overpass`,
            value: elements.length,
            unit: 'elements',
            evidenceIds: evidence.map((e) => e.id),
          },
        ]
      : [];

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
      evidence,
      claims,
    };
  };

  return {
    name: 'osm_query',
    description:
      'Query OpenStreetMap features (amenities, land-use, buildings, roads) via Overpass QL. Input is a raw Overpass QL query string.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        timeoutSeconds: { type: 'number', minimum: 1, maximum: 180 },
        maxElements: { type: 'number', minimum: 1, maximum: 500 },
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