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

export type OsmElementType = 'node' | 'way' | 'relation';

export interface OsmTagFilter {
  key: string;
  value?: string;
  negate?: boolean;
}

export interface OsmAroundFilter {
  /** EPSG:4326 [longitude, latitude] center within Cape Town metro envelope */
  center: [number, number];
  /** Search radius in meters (1..50_000) */
  radiusMeters: number;
}

export interface OsmQueryInput {
  elementTypes?: OsmElementType[];
  tagFilters: OsmTagFilter[];
  /** EPSG:4326 [minLng, minLat, maxLng, maxLat] within Cape Town metro envelope */
  bbox?: [number, number, number, number];
  around?: OsmAroundFilter;
  capeTownArea?: boolean;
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
export const MAX_OVERPASS_MAXSIZE_BYTES = 2_000_000;

const ALLOWED_ELEMENT_TYPES: ReadonlySet<string> = new Set<OsmElementType>([
  'node',
  'way',
  'relation',
]);
const DEFAULT_ELEMENT_TYPES: readonly OsmElementType[] = ['node', 'way'];
const MAX_TAG_FILTERS = 8;
const MAX_TAG_VALUE_LENGTH = 128;
const TAG_KEY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,63}$/;
const CAPE_TOWN_OVERPASS_AREA_ID = 3600079604;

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

function escapeOverpassString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function compileTagFilters(tagFilters: unknown): string {
  if (!Array.isArray(tagFilters) || tagFilters.length === 0) {
    throw new Error('osm_query requires a non-empty `tagFilters` array');
  }
  if (tagFilters.length > MAX_TAG_FILTERS) {
    throw new Error(`osm_query allows at most ${MAX_TAG_FILTERS} tagFilters`);
  }

  const clauses: string[] = [];
  for (const rawFilter of tagFilters) {
    if (!rawFilter || typeof rawFilter !== 'object' || Array.isArray(rawFilter)) {
      throw new Error('osm_query tagFilters items must be objects with a valid `key`');
    }
    const filter = rawFilter as Record<string, unknown>;
    if (typeof filter.key !== 'string' || !TAG_KEY_PATTERN.test(filter.key)) {
      throw new Error(
        `osm_query invalid tag key "${String(filter.key)}": must match ${TAG_KEY_PATTERN.source}`
      );
    }

    if (filter.negate !== undefined && typeof filter.negate !== 'boolean') {
      throw new Error(`osm_query tag filter "${filter.key}" negate must be a boolean`);
    }
    const negate = filter.negate === true;

    if (filter.value === undefined) {
      clauses.push(negate ? `[!"${filter.key}"]` : `["${filter.key}"]`);
    } else {
      if (typeof filter.value !== 'string') {
        throw new Error(`osm_query tag filter "${filter.key}" value must be a string`);
      }
      if (filter.value.length > MAX_TAG_VALUE_LENGTH) {
        throw new Error(
          `osm_query tag filter "${filter.key}" value exceeds maximum length of ${MAX_TAG_VALUE_LENGTH} characters`
        );
      }
      if (/[\r\n\0]/.test(filter.value)) {
        throw new Error(
          `osm_query tag filter "${filter.key}" value must not contain control or newline characters`
        );
      }
      const escaped = escapeOverpassString(filter.value);
      clauses.push(negate ? `["${filter.key}"!="${escaped}"]` : `["${filter.key}"="${escaped}"]`);
    }
  }

  return clauses.join('');
}

function normalizeElementTypes(elementTypes: unknown): OsmElementType[] {
  if (elementTypes === undefined) {
    return [...DEFAULT_ELEMENT_TYPES];
  }
  if (!Array.isArray(elementTypes) || elementTypes.length === 0) {
    throw new Error('osm_query `elementTypes` must be a non-empty array of node, way, or relation');
  }
  const unique: OsmElementType[] = [];
  for (const item of elementTypes) {
    if (typeof item !== 'string' || !ALLOWED_ELEMENT_TYPES.has(item)) {
      throw new Error(
        `osm_query invalid elementType "${String(item)}": allowed values are node, way, relation`
      );
    }
    const typed = item as OsmElementType;
    if (!unique.includes(typed)) {
      unique.push(typed);
    }
  }
  return unique;
}

export interface CompiledOverpassQuery {
  query: string;
  timeoutSeconds: number;
  maxElements: number;
}

/**
 * Validates structured Cape Town OSM query inputs and compiles them into
 * bounded Overpass QL with fixed [out:json][timeout:...][maxsize:...] headers.
 */
export function compileStructuredOverpassQuery(
  rawInput: OsmQueryInput
): CompiledOverpassQuery {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new Error('osm_query input must be a structured object');
  }

  const record = rawInput as unknown as Record<string, unknown>;
  if ('query' in record && record.query !== undefined) {
    throw new Error(
      'osm_query does not accept raw Overpass QL `query` strings; provide structured `tagFilters` and a Cape Town spatial scope (`bbox`, `around`, or `capeTownArea`)'
    );
  }

  if (
    rawInput.timeoutSeconds !== undefined &&
    (typeof rawInput.timeoutSeconds !== 'number' || !Number.isFinite(rawInput.timeoutSeconds))
  ) {
    throw new Error('osm_query `timeoutSeconds` must be a finite number');
  }
  if (
    rawInput.maxElements !== undefined &&
    (typeof rawInput.maxElements !== 'number' || !Number.isFinite(rawInput.maxElements))
  ) {
    throw new Error('osm_query `maxElements` must be a finite number');
  }

  const timeoutSeconds = Math.floor(
    Math.min(Math.max(rawInput.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS, 1), MAX_TIMEOUT_SECONDS)
  );
  const maxElements = Math.floor(
    Math.min(Math.max(rawInput.maxElements ?? DEFAULT_MAX_ELEMENTS, 1), MAX_ELEMENTS)
  );

  const elementTypes = normalizeElementTypes(rawInput.elementTypes);
  const tagClause = compileTagFilters(rawInput.tagFilters);

  const hasBbox = rawInput.bbox !== undefined;
  const hasAround = rawInput.around !== undefined;
  const hasCapeTownArea = rawInput.capeTownArea === true;

  if (rawInput.capeTownArea !== undefined && typeof rawInput.capeTownArea !== 'boolean') {
    throw new Error('osm_query `capeTownArea` must be a boolean');
  }

  const scopeCount = Number(hasBbox) + Number(hasAround) + Number(hasCapeTownArea);
  if (scopeCount === 0) {
    throw new Error(
      'osm_query requires a Cape Town spatial scope: provide one of `bbox`, `around`, or `capeTownArea: true`'
    );
  }
  if (scopeCount > 1) {
    throw new Error(
      'osm_query accepts only one spatial scope at a time (`bbox`, `around`, or `capeTownArea: true`)'
    );
  }

  let areaPrefix = '';
  let spatialClause = '';

  if (hasBbox) {
    const bbox = rawInput.bbox;
    if (!Array.isArray(bbox) || bbox.length !== 4) {
      throw new Error('osm_query `bbox` must be a 4-element array [minLng, minLat, maxLng, maxLat]');
    }
    const [minLng, minLat, maxLng, maxLat] = bbox;
    if (
      typeof minLng !== 'number' ||
      typeof minLat !== 'number' ||
      typeof maxLng !== 'number' ||
      typeof maxLat !== 'number' ||
      !Number.isFinite(minLng) ||
      !Number.isFinite(minLat) ||
      !Number.isFinite(maxLng) ||
      !Number.isFinite(maxLat) ||
      minLng >= maxLng ||
      minLat >= maxLat
    ) {
      throw new Error(
        'osm_query bounding box must contain ordered finite coordinates (minLng < maxLng, minLat < maxLat)'
      );
    }
    if (
      !isWithinCapeTownLat(minLat) ||
      !isWithinCapeTownLat(maxLat) ||
      !isWithinCapeTownLng(minLng) ||
      !isWithinCapeTownLng(maxLng)
    ) {
      throw new Error(
        'osm_query bounding box must fall within the Cape Town metro envelope'
      );
    }
    // Overpass QL bbox order is (south,west,north,east)
    spatialClause = `(${minLat},${minLng},${maxLat},${maxLng})`;
  } else if (hasAround) {
    const around = rawInput.around;
    if (!around || typeof around !== 'object' || Array.isArray(around)) {
      throw new Error('osm_query `around` must be an object with `center` and `radiusMeters`');
    }
    const { center, radiusMeters } = around;
    if (!Array.isArray(center) || center.length !== 2) {
      throw new Error('osm_query `around.center` must be a [lng, lat] array');
    }
    const [lng, lat] = center;
    if (typeof lng !== 'number' || typeof lat !== 'number' || !isWithinCapeTownLat(lat) || !isWithinCapeTownLng(lng)) {
      throw new Error(
        'osm_query around filter coordinates must fall within the Cape Town metro envelope'
      );
    }
    if (
      typeof radiusMeters !== 'number' ||
      !Number.isFinite(radiusMeters) ||
      radiusMeters <= 0 ||
      radiusMeters > MAX_AROUND_RADIUS_METERS
    ) {
      throw new Error(
        `osm_query around radius must be between 1 and ${MAX_AROUND_RADIUS_METERS} meters`
      );
    }
    // Overpass QL around syntax is (around:radius,lat,lon)
    spatialClause = `(around:${radiusMeters},${lat},${lng})`;
  } else {
    areaPrefix = `area(${CAPE_TOWN_OVERPASS_AREA_ID})->.ct;`;
    spatialClause = '(area.ct)';
  }

  const statements = elementTypes
    .map((elType) => `${elType}${tagClause}${spatialClause};`)
    .join('');
  const compiled = `[out:json][timeout:${timeoutSeconds}][maxsize:${MAX_OVERPASS_MAXSIZE_BYTES}];${areaPrefix}(${statements});out center ${maxElements};`;

  if (compiled.length > MAX_OVERPASS_QUERY_LENGTH) {
    throw new Error(
      `osm_query compiled Overpass QL exceeds maximum length of ${MAX_OVERPASS_QUERY_LENGTH} characters`
    );
  }

  return {
    query: compiled,
    timeoutSeconds,
    maxElements,
  };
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
    const { query, timeoutSeconds, maxElements } = compileStructuredOverpassQuery(input);

    if (ctx.signal?.aborted) {
      const abortErr = new Error('osm_query aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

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
      'Query OpenStreetMap features (amenities, land-use, buildings, roads) in Cape Town via a structured Overpass query builder. Compiles safe Overpass QL with bounded timeout and maxsize headers.',
    inputSchema: {
      type: 'object',
      properties: {
        elementTypes: {
          type: 'array',
          items: { type: 'string', enum: ['node', 'way', 'relation'] },
          minItems: 1,
          maxItems: 3,
          description: 'OSM element types to query (default: ["node", "way"])',
        },
        tagFilters: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_TAG_FILTERS,
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', pattern: TAG_KEY_PATTERN.source },
              value: { type: 'string', maxLength: MAX_TAG_VALUE_LENGTH },
              negate: { type: 'boolean' },
            },
            required: ['key'],
          },
          description: 'One or more validated OSM tag filters',
        },
        bbox: {
          type: 'array',
          items: { type: 'number' },
          minItems: 4,
          maxItems: 4,
          description: 'EPSG:4326 [minLng, minLat, maxLng, maxLat] within Cape Town metro envelope',
        },
        around: {
          type: 'object',
          properties: {
            center: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
            radiusMeters: { type: 'number', minimum: 1, maximum: MAX_AROUND_RADIUS_METERS },
          },
          required: ['center', 'radiusMeters'],
          description: 'Cape Town radial search filter { center: [lng, lat], radiusMeters }',
        },
        capeTownArea: {
          type: 'boolean',
          description: 'Set true to scope query to City of Cape Town administrative area',
        },
        timeoutSeconds: { type: 'number', minimum: 1, maximum: MAX_TIMEOUT_SECONDS },
        maxElements: { type: 'number', minimum: 1, maximum: MAX_ELEMENTS },
      },
      required: ['tagFilters'],
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['overpass-api.de', 'overpass.kumi.systems'],
    handler,
  };
}