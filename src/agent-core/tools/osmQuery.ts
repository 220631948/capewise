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
import {
  MAX_RESPONSE_BYTES,
  buildCombinedSignal,
  readBoundedJson,
} from './boundedFetch';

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
export const MAX_OVERPASS_MAXSIZE_BYTES = MAX_RESPONSE_BYTES;

const CAPE_TOWN_LAT_MIN = -34.6;
const CAPE_TOWN_LAT_MAX = -33.3;
const CAPE_TOWN_LNG_MIN = 18.1;
const CAPE_TOWN_LNG_MAX = 19.3;
const MAX_AROUND_RADIUS_METERS = 50_000;

const STRING_TOKEN_START = '\u0001';
const STRING_TOKEN_END = '\u0002';
const CAPE_TOWN_AREA_TAG_KEYS = new Set([
  'name',
  'name:en',
  'official_name',
  'alt_name',
  'int_name',
]);
const ELEMENT_QUERY_PREFIX_RE = /^(?:node|way|relation|nwr|nw|nr|wr)\b/i;
const SET_ASSIGNMENT_RE = /->\s*\.([A-Za-z_][A-Za-z0-9_]*)\s*$/;
const BBOX_FILTER_RE =
  /\(\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\)/g;
const AROUND_FILTER_RE =
  /\(\s*around\s*:\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\)/gi;
const AREA_REF_RE = /\(\s*area(?:\s*\.\s*([A-Za-z_][A-Za-z0-9_]*))?\s*\)/gi;

interface ScannedOverpassQuery {
  sanitized: string;
  origOffsets: number[];
  strings: string[];
}

function isWithinCapeTownLat(lat: number): boolean {
  return Number.isFinite(lat) && lat >= CAPE_TOWN_LAT_MIN && lat <= CAPE_TOWN_LAT_MAX;
}

function isWithinCapeTownLng(lng: number): boolean {
  return Number.isFinite(lng) && lng >= CAPE_TOWN_LNG_MIN && lng <= CAPE_TOWN_LNG_MAX;
}

function assertCapeTownBbox(
  south: number,
  west: number,
  north: number,
  east: number
): void {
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
}

function assertCapeTownAround(radius: number, lat: number, lon: number): void {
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
}

function scanOverpassQuery(query: string): ScannedOverpassQuery {
  const outChars: string[] = [];
  const origOffsets: number[] = [];
  const strings: string[] = [];

  const pushChar = (ch: string, offset: number): void => {
    outChars.push(ch);
    origOffsets.push(offset);
  };

  let i = 0;
  while (i < query.length) {
    const ch = query[i];
    const next = i + 1 < query.length ? query[i + 1] : '';

    if (ch === '/' && next === '/') {
      const start = i;
      i += 2;
      while (i < query.length && query[i] !== '\n') {
        i += 1;
      }
      pushChar(' ', start);
      continue;
    }

    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      let closed = false;
      while (i + 1 < query.length) {
        if (query[i] === '*' && query[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new Error('osm_query Overpass QL contains an unclosed block comment');
      }
      pushChar(' ', start);
      continue;
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let decoded = '';
      let closed = false;
      while (i < query.length) {
        const c = query[i];
        if (c === '\\') {
          if (i + 1 >= query.length) {
            break;
          }
          const escaped = query[i + 1];
          if (escaped === 'n') {
            decoded += '\n';
          } else if (escaped === 't') {
            decoded += '\t';
          } else if (escaped === 'r') {
            decoded += '\r';
          } else {
            decoded += escaped;
          }
          i += 2;
          continue;
        }
        if (c === quote) {
          i += 1;
          closed = true;
          break;
        }
        decoded += c;
        i += 1;
      }
      if (!closed) {
        throw new Error('osm_query Overpass QL contains an unclosed string literal');
      }
      const tokenIndex = strings.length;
      strings.push(decoded);
      const token = `${STRING_TOKEN_START}${tokenIndex}${STRING_TOKEN_END}`;
      for (let t = 0; t < token.length; t += 1) {
        pushChar(token[t], -1);
      }
      continue;
    }

    pushChar(ch, i);
    i += 1;
  }

  const sanitized = outChars.join('');

  const stack: string[] = [];
  for (let idx = 0; idx < sanitized.length; idx += 1) {
    const c = sanitized[idx];
    if (c === '(' || c === '[' || c === '{') {
      stack.push(c);
    } else if (c === ')' || c === ']' || c === '}') {
      const expected = c === ')' ? '(' : c === ']' ? '[' : '{';
      if (stack.pop() !== expected) {
        throw new Error('osm_query Overpass QL has unbalanced delimiters');
      }
    }
  }
  if (stack.length > 0) {
    throw new Error('osm_query Overpass QL has unbalanced delimiters');
  }

  return { sanitized, origOffsets, strings };
}

function resolveTokenOrIdentifier(raw: string, strings: readonly string[]): string {
  const trimmed = raw.trim();
  if (
    trimmed.startsWith(STRING_TOKEN_START) &&
    trimmed.endsWith(STRING_TOKEN_END)
  ) {
    const idx = Number(trimmed.slice(1, -1));
    return Number.isInteger(idx) && idx >= 0 && idx < strings.length
      ? strings[idx]
      : '';
  }
  return trimmed;
}

function extractBracketBlocks(segment: string): string[] {
  const blocks: string[] = [];
  let i = 0;
  while (i < segment.length) {
    if (segment[i] === '[') {
      const closeIdx = segment.indexOf(']', i + 1);
      if (closeIdx === -1) {
        break;
      }
      blocks.push(segment.slice(i + 1, closeIdx));
      i = closeIdx + 1;
    } else {
      i += 1;
    }
  }
  return blocks;
}

function isCapeTownAreaStatement(
  stmt: string,
  strings: readonly string[]
): boolean {
  const withoutAssignment = stmt.replace(SET_ASSIGNMENT_RE, '').trim();

  if (/^area\s*\(\s*3600079604\s*\)$/i.test(withoutAssignment)) {
    return true;
  }

  if (!/^area\s*\[/i.test(withoutAssignment)) {
    return false;
  }

  const blocks = extractBracketBlocks(withoutAssignment);
  if (blocks.length === 0) {
    return false;
  }

  let hasPositiveCapeTownMatch = false;

  for (const block of blocks) {
    const match = block.match(/^\s*([^\s!=~]+)\s*(!=|!~|=|~)\s*(.+?)\s*$/);
    if (!match) {
      continue;
    }
    const key = resolveTokenOrIdentifier(match[1], strings).trim().toLowerCase();
    const operator = match[2];
    const value = resolveTokenOrIdentifier(match[3], strings).trim();

    if (!CAPE_TOWN_AREA_TAG_KEYS.has(key)) {
      continue;
    }
    if (operator === '!=' || operator === '!~') {
      return false;
    }
    if (operator === '=') {
      if (/^(?:city\s+of\s+)?cape\s+town$/i.test(value)) {
        hasPositiveCapeTownMatch = true;
      }
    } else if (operator === '~') {
      if (/^\^?(?:city\s+of\s+)?cape\s+town\$?$/i.test(value)) {
        hasPositiveCapeTownMatch = true;
      }
    }
  }

  return hasPositiveCapeTownMatch;
}

function trimUnmatchedTrailingClosers(stmt: string): string {
  let out = stmt.trim();
  while (out.length > 0) {
    const last = out[out.length - 1];
    if (last === ')' || last === '}') {
      const open = last === ')' ? '(' : '{';
      let openCount = 0;
      let closeCount = 0;
      for (let i = 0; i < out.length; i += 1) {
        if (out[i] === open) openCount += 1;
        else if (out[i] === last) closeCount += 1;
      }
      if (closeCount > openCount) {
        out = out.slice(0, -1).trimEnd();
        continue;
      }
    }
    break;
  }
  return out;
}

export function assertBoundedCapeTownOverpassQuery(
  query: string,
  defaultTimeoutSeconds: number = DEFAULT_TIMEOUT_SECONDS
): string {
  if (query.length > MAX_OVERPASS_QUERY_LENGTH) {
    throw new Error(
      `osm_query Overpass QL exceeds maximum length of ${MAX_OVERPASS_QUERY_LENGTH} characters`
    );
  }

  const { sanitized, origOffsets, strings } = scanOverpassQuery(query);

  let pos = 0;
  while (pos < sanitized.length && /\s/.test(sanitized[pos])) {
    pos += 1;
  }

  let hasGlobalCapeTownBbox = false;
  let hasTimeoutDirective = false;
  let hasMaxsizeDirective = false;
  let headerSemicolonOrigIndex: number | null = null;
  let bodyStart = 0;

  if (pos < sanitized.length && sanitized[pos] === '[') {
    let cursor = pos;
    while (cursor < sanitized.length) {
      while (cursor < sanitized.length && /\s/.test(sanitized[cursor])) {
        cursor += 1;
      }
      if (sanitized[cursor] !== '[') {
        break;
      }
      const closeIdx = sanitized.indexOf(']', cursor + 1);
      if (closeIdx === -1) {
        throw new Error('osm_query Overpass QL header contains an unclosed directive');
      }
      const directiveBody = sanitized.slice(cursor + 1, closeIdx);
      const colonIdx = directiveBody.indexOf(':');
      if (colonIdx === -1) {
        throw new Error('osm_query Overpass QL header directive must use [key:value] syntax');
      }
      const key = directiveBody.slice(0, colonIdx).trim().toLowerCase();
      const rawVal = directiveBody.slice(colonIdx + 1).trim();
      const resolvedVal = resolveTokenOrIdentifier(rawVal, strings).trim();

      if (key === 'timeout') {
        if (!/^[+-]?\d+(?:\.\d+)?$/.test(resolvedVal)) {
          throw new Error(
            `osm_query [timeout:...] directive must be a numeric value between 1 and ${MAX_TIMEOUT_SECONDS} seconds`
          );
        }
        const parsedTimeout = Number(resolvedVal);
        if (
          !Number.isFinite(parsedTimeout) ||
          parsedTimeout <= 0 ||
          parsedTimeout > MAX_TIMEOUT_SECONDS
        ) {
          throw new Error(
            `osm_query [timeout:...] directive must be between 1 and ${MAX_TIMEOUT_SECONDS} seconds`
          );
        }
        hasTimeoutDirective = true;
      } else if (key === 'maxsize') {
        if (!/^[+-]?\d+$/.test(resolvedVal)) {
          throw new Error(
            `osm_query [maxsize:...] directive must be an integer between 1 and ${MAX_OVERPASS_MAXSIZE_BYTES} bytes`
          );
        }
        const parsedMaxsize = Number(resolvedVal);
        if (
          !Number.isFinite(parsedMaxsize) ||
          parsedMaxsize <= 0 ||
          parsedMaxsize > MAX_OVERPASS_MAXSIZE_BYTES
        ) {
          throw new Error(
            `osm_query [maxsize:...] directive must be between 1 and ${MAX_OVERPASS_MAXSIZE_BYTES} bytes`
          );
        }
        hasMaxsizeDirective = true;
      } else if (key === 'bbox') {
        const parts = resolvedVal.split(',').map((p) => p.trim());
        if (parts.length !== 4 || parts.some((p) => !/^[+-]?\d+(?:\.\d+)?$/.test(p))) {
          throw new Error(
            'osm_query [bbox:...] directive must contain four finite coordinates (south,west,north,east)'
          );
        }
        assertCapeTownBbox(
          Number(parts[0]),
          Number(parts[1]),
          Number(parts[2]),
          Number(parts[3])
        );
        hasGlobalCapeTownBbox = true;
      }

      cursor = closeIdx + 1;
    }

    while (cursor < sanitized.length && /\s/.test(sanitized[cursor])) {
      cursor += 1;
    }
    if (sanitized[cursor] !== ';') {
      throw new Error('osm_query Overpass QL header directives must terminate with ";"');
    }
    headerSemicolonOrigIndex = origOffsets[cursor] >= 0 ? origOffsets[cursor] : null;
    bodyStart = cursor + 1;
  }

  const body = sanitized.slice(bodyStart);

  // Reject any inline [timeout:...], [maxsize:...], or [bbox:...] directives outside the header.
  for (const block of extractBracketBlocks(body)) {
    const inlineDirective = block.match(/^\s*(timeout|maxsize|bbox)\s*:/i);
    if (inlineDirective) {
      throw new Error(
        `osm_query [${inlineDirective[1].toLowerCase()}:...] directive is only allowed in the query header`
      );
    }
  }

  const boundCapeTownAreas = new Set<string>();
  let elementQueryCount = 0;

  for (const rawSegment of body.split(';')) {
    let stmt = rawSegment.trim();
    while (
      stmt.length > 0 &&
      (stmt[0] === '(' || stmt[0] === '{' || stmt[0] === '}' || stmt[0] === '-' || stmt[0] === '+')
    ) {
      stmt = stmt.slice(1).trimStart();
    }

    if (stmt.length === 0) {
      continue;
    }

    // Closing a union block: e.g. ")" or ")->.set"
    if (stmt.startsWith(')')) {
      const unionAssign = stmt.match(SET_ASSIGNMENT_RE);
      boundCapeTownAreas.delete(unionAssign ? unionAssign[1] : '_');
      continue;
    }

    stmt = trimUnmatchedTrailingClosers(stmt);
    if (stmt.length === 0) {
      continue;
    }

    const assignMatch = stmt.match(SET_ASSIGNMENT_RE);
    const targetSet = assignMatch ? assignMatch[1] : '_';

    let hasValidBboxInStmt = false;
    for (const match of stmt.matchAll(BBOX_FILTER_RE)) {
      assertCapeTownBbox(
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        Number(match[4])
      );
      hasValidBboxInStmt = true;
    }

    let hasValidAroundInStmt = false;
    for (const match of stmt.matchAll(AROUND_FILTER_RE)) {
      assertCapeTownAround(
        Number(match[1]),
        Number(match[2]),
        Number(match[3])
      );
      hasValidAroundInStmt = true;
    }

    if (/^area(?:\s|\[|\()/i.test(stmt)) {
      if (isCapeTownAreaStatement(stmt, strings)) {
        boundCapeTownAreas.add(targetSet);
      } else {
        boundCapeTownAreas.delete(targetSet);
      }
      continue;
    }

    if (ELEMENT_QUERY_PREFIX_RE.test(stmt)) {
      elementQueryCount += 1;

      let hasBoundCapeTownAreaInStmt = false;
      for (const match of stmt.matchAll(AREA_REF_RE)) {
        const refSet = match[1] ?? '_';
        if (boundCapeTownAreas.has(refSet)) {
          hasBoundCapeTownAreaInStmt = true;
        }
      }

      if (
        !hasGlobalCapeTownBbox &&
        !hasValidBboxInStmt &&
        !hasValidAroundInStmt &&
        !hasBoundCapeTownAreaInStmt
      ) {
        throw new Error(
          'osm_query requires a Cape Town bounding box, bounded around filter, or bound Cape Town area clause on every element query statement'
        );
      }

      boundCapeTownAreas.delete(targetSet);
      continue;
    }

    // Non-output statements that write to a set clear any prior area binding on that set.
    if (!/^out\b/i.test(stmt)) {
      boundCapeTownAreas.delete(targetSet);
    }
  }

  if (!hasGlobalCapeTownBbox && elementQueryCount === 0) {
    throw new Error(
      'osm_query requires a Cape Town bounding box, around filter, or Cape Town area clause'
    );
  }

  const clampedDefaultTimeout = Math.min(
    Math.max(Math.round(defaultTimeoutSeconds), 1),
    MAX_TIMEOUT_SECONDS
  );
  const injectedDirectives =
    `${hasTimeoutDirective ? '' : `[timeout:${clampedDefaultTimeout}]`}` +
    `${hasMaxsizeDirective ? '' : `[maxsize:${MAX_OVERPASS_MAXSIZE_BYTES}]`}`;

  if (injectedDirectives.length === 0) {
    return query;
  }

  if (headerSemicolonOrigIndex !== null) {
    return (
      query.slice(0, headerSemicolonOrigIndex) +
      injectedDirectives +
      query.slice(headerSemicolonOrigIndex)
    );
  }

  return `${injectedDirectives};${query}`;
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

    const timeoutSeconds = Math.min(
      Math.max(input.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS, 1),
      MAX_TIMEOUT_SECONDS
    );
    const maxElements = Math.min(
      Math.max(input.maxElements ?? DEFAULT_MAX_ELEMENTS, 1),
      MAX_ELEMENTS
    );
    const timeoutMs = timeoutSeconds * 1000;

    const normalizedQuery = assertBoundedCapeTownOverpassQuery(query, timeoutSeconds);

    if (ctx.signal?.aborted) {
      const abortErr = new Error('osm_query aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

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
          normalizedQuery,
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
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: MAX_OVERPASS_QUERY_LENGTH },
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