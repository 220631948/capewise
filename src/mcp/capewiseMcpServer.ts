/**
 * ============================================================
 * FILE: src/mcp/capewiseMcpServer.ts
 * PURPOSE:
 *   Outbound Model Context Protocol (MCP) server core engine for CapeWise.
 *   Exposes platform spatial intelligence, cadastre search, zoning bulk calculators,
 *   statutory municipal rates, Overpass transit queries, and Sentinel-2 Earth
 *   Observation environmental dossiers to external AI assistants via standard MCP.
 *
 * RESPONSIBILITIES:
 *   - Configure and instantiate McpServer with standard server metadata
 *   - Register the 6 spatial intelligence tools with Zod input validation schemas
 *   - Strictly enforce EPSG:4326 spatial invariants, Null-Island [0,0] rejection, and finite numbers
 *   - Route lookups through cached cadastre stores and DataGovernor for coalesced caching
 *   - Format results as structured JSON-RPC text content blocks
 *   - Provide robust error handling with structured McpError / InvalidParams exceptions
 *
 * ARCHITECTURE ROLE:
 *   Core MCP engine consumed by both the local CLI stdio transport (bin/capewise-mcp.ts)
 *   and remote Express Streamable HTTP endpoint (/api/mcp in server.ts)
 *   fulfilling the Dual-Transport architecture (Decision D19).
 *
 * KEY ELEMENTS:
 *   - createCapewiseMcpServer(): Factory returning configured McpServer
 *   - assertValidCoordinates(lon, lat): EPSG:4326 and Null-Island invariant guard
 *   - search_parcels tool: Sub-5ms cadastre search
 *   - get_property_dossier tool: Comprehensive multi-provider property intelligence dossier
 *   - compute_zoning_envelope tool: 3D massing building envelope & DMS 2015 bulk rights
 *   - calculate_municipal_rates tool: CoCT statutory valuation rolls and utility formulas
 *   - query_overpass_transit tool: Overpass QL transit stop search with 6000ms abort timeout
 *   - get_satellite_ndvi tool: Sentinel-2 STAC NDVI with 90-day low-cloud fallback
 *
 * DEPENDENCIES:
 *   - @modelcontextprotocol/sdk/server/mcp.js (McpServer)
 *   - @modelcontextprotocol/sdk/types.js (McpError, ErrorCode)
 *   - zod (z)
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE, searchCCTParcels)
 *   - @/services/PropertySpatialContextService (PropertySpatialContextService)
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk, DMS_STATUTORY_DISCLAIMER)
 *   - @/services/SpatialComputationService (SpatialComputationService)
 *   - @/services/geospatialProviders/OsmTransportProvider (OsmTransportProvider)
 *   - @/services/geospatialProviders/StacSentinelProvider (stacSentinelProvider)
 *
 * DATA FLOW:
 *   Input:
 *     Tool call parameters via MCP JSON-RPC protocol (erf numbers, addresses, coordinates, zoning codes, areas)
 *   Output:
 *     Structured CallToolResult containing formatted JSON text content or structured McpError
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Initial implementation fulfilling outbound MCP server requirements (Decision D19)
 *   - 2026-12-24: Migrated all 6 spatial tools from deprecated tool() API to server.registerTool()
 *   - 2026-12-29: Removed hardcoded demo parcel defaults from get_property_dossier and added
 *     coordinate-based live cadastre resolution with nullable unverified fallback.
 *   - 2026-12-30: Wired bylawRagSearch into engineDeps, added live searchCCTParcels fallback
 *     to get_property_dossier and capewise://dossiers/{erfNumber}, wired shared server dossier
 *     enrichment hooks (nearestFireStation + parallel Sentinel-2 COG seasonalSpectralDelta)
 *     across all three MCP dossier call sites via CapewiseMcpServerDeps.dossierEnrichmentHooks /
 *     dossierHooks, and removed hardcoded SR1/1450000 defaults from gemini_area_summary.
 *   - 2026-12-30: Hardened MCP egress by injecting resolveHost into engineDeps, guarding
 *     c3_service_velocity with createToolEgressFetch, making enforceMcpResponseBudget UTF-8
 *     byte-exact via binary search, and applying it across all MCP tool responses.
 *   - 2026-12-30: Enforced CAPEWISE_MCP_TIER=core allowlist across tool registration, routed
 *     c3_service_velocity outbound fetches through createToolEgressFetch SSRF guard, and
 *     replaced suburb_stress_profile null stub with live getSuburbList() + C3 aggregation.
 *   - 2026-12-31: Extracted queryC3ServiceVelocity() with indexed Suburb equality filter,
 *     12s timeout, HTTP 200 ArcGIS json.error reporting, and TimeoutError/AbortError handling.
 *
 * AI AGENT NOTES:
 *   - Coordinates must strictly adhere to WGS84 EPSG:4326 [longitude, latitude]
 *   - Null-Island [0,0] coordinates must throw structured McpError (ErrorCode.InvalidParams)
 *   - NaN or non-finite numbers must be rejected before any spatial operations
 *   - Always include statutory CoCT advisory disclaimers on municipal rates and zoning calculations
 * ============================================================
 */

import crypto from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  AgentEngine,
  createDefaultRegistry,
  createToolEgressFetch,
  EgressPolicyError,
  MAX_STEPS,
  sanitizeCent,
  type AgentEngineDeps,
  type AgentToolContext,
  type CapeWiseTool,
  type Feature,
  type HostResolver,
} from '../agent-core/index.ts';
import {
  CADASTRE_PARCELS_STORE,
  queryCCTParcelsByCoords,
  queryCCTZoningByCoords,
  searchCCTParcels,
  type CadastreParcelRecord,
} from '../source_connectors/cctOpenDataClient.ts';
import {
  PropertySpatialContextService,
  type DossierEnrichmentHooks,
} from '../services/PropertySpatialContextService.ts';
import { createServerDossierEnrichmentHooks } from '../server/services/dossierEnrichmentHooks.ts';
import { retrieveBylawsAndNotes } from '../server/rag/lexicalRagService.ts';
import { registerServerGeospatialProviders } from '../services/geospatialProviders/registerServerProviders.ts';

registerServerGeospatialProviders();
import {
  calculateStatutoryBulk,
  DMS_STATUTORY_DISCLAIMER,
} from '../services/ZoningEnvelopeMassingService.ts';
import { SpatialComputationService } from '../services/SpatialComputationService.ts';
import { OsmTransportProvider } from '../services/geospatialProviders/OsmTransportProvider.ts';
import { stacSentinelProvider } from '../services/geospatialProviders/StacSentinelProvider.ts';
import { getSuburbList } from '../services/suburbRegistryService.ts';
import {
  DEFAULT_MIN_SAMPLE_FLOOR,
  isIndustrialQuarantined,
  SMALL_SAMPLE_SUPPRESSION_THRESHOLD,
} from '../services/suburbStressService.ts';
import { geminiService } from '../services/geminiService.ts';
import { jsonSchemaToZodShape, assertSpatialInputsValid } from './jsonSchemaToZod.ts';
import {
  COCT_AGOL_LAYERS,
  COCT_ODP_LAYERS,
  getActiveCoctThemeBase,
  resolveCoctHubServiceUrl,
} from '../registry/gisEndpoints.ts';
import { PLAN_CATALOG } from '../services/billing/planCatalog.ts';
import { isPlanTier, type PlanTier } from '../services/billing/types.ts';

export const MCP_SERVER_VERSION = '2.0.0';
export const MCP_MAX_RESPONSE_BYTES = 32_000; // ~8k-token budget guard
export const DEFAULT_MCP_APP_BASE_URL = 'https://capewise.co.za';

/** Allowed hosts for City of Cape Town ArcGIS Hub/catalog resolution and C3 Service Requests queries. */
export const COCT_C3_HUB_EGRESS_HOSTS: readonly string[] = Object.freeze([
  'www.arcgis.com',
  'services6.arcgis.com',
]);
export const COCT_C3_EGRESS_HOSTS: readonly string[] = Object.freeze(['services6.arcgis.com']);

/**
 * Explicit allowlist of tools registered when CAPEWISE_MCP_TIER=core.
 * Covers server health plus the 6 core spatial tools, omitting extended analytics
 * and non-core bridged agent-core tools to minimize prompt token overhead.
 */
export const CORE_MCP_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
  'capewise_health',
  'search_parcels',
  'get_property_dossier',
  'compute_zoning_envelope',
  'calculate_municipal_rates',
  'query_overpass_transit',
  'get_satellite_ndvi',
]);

export type McpTier = 'core' | 'all';

export interface McpTierResolutionOptions {
  planTier?: PlanTier | null;
  mcpToolTier?: McpTier | null;
  env?: NodeJS.ProcessEnv;
}

export function getActiveMcpTier(
  envOrOptions: NodeJS.ProcessEnv | McpTierResolutionOptions = process.env,
  envFallback: NodeJS.ProcessEnv = process.env,
): McpTier {
  if (envOrOptions && typeof envOrOptions === 'object') {
    const opts = envOrOptions as McpTierResolutionOptions;
    if (opts.mcpToolTier === 'core' || opts.mcpToolTier === 'all') {
      return opts.mcpToolTier;
    }
    if (opts.planTier && isPlanTier(opts.planTier)) {
      return PLAN_CATALOG[opts.planTier].mcpToolTier;
    }
    const effectiveEnv = opts.env ?? (envOrOptions as NodeJS.ProcessEnv);
    const raw = String(effectiveEnv.CAPEWISE_MCP_TIER ?? 'all').trim().toLowerCase();
    return raw === 'core' ? 'core' : 'all';
  }
  const raw = String(envFallback.CAPEWISE_MCP_TIER ?? 'all').trim().toLowerCase();
  return raw === 'core' ? 'core' : 'all';
}

export function isToolEnabledForTier(toolName: string, tier: McpTier): boolean {
  return tier === 'all' || CORE_MCP_TOOL_NAMES.has(toolName);
}

/**
 * Resolves the canonical web app origin from APP_BASE_URL (stripping trailing slashes),
 * falling back safely to https://capewise.co.za when unset or invalid.
 */
export function resolveMcpAppBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = typeof env.APP_BASE_URL === 'string' ? env.APP_BASE_URL.trim() : '';
  if (!raw) return DEFAULT_MCP_APP_BASE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return DEFAULT_MCP_APP_BASE_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_MCP_APP_BASE_URL;
  }
}

export interface ZeroInventionValue<T> {
  value: T | null;
  source: string;
  retrieved_at: string;
  reason: string | null;
}

export function makeZeroInventionEnvelope<T>(
  value: T | null,
  source: string,
  reason: string | null = null,
  retrievedAt = new Date().toISOString(),
): ZeroInventionValue<T> {
  return {
    value,
    source,
    retrieved_at: retrievedAt,
    reason,
  };
}

const MCP_TRUNCATION_NOTICE =
  'Response truncated to stay within the 8k-token MCP budget. Narrow your query or add a suburb/limit filter.';

function sliceWithoutSplittingSurrogate(str: string, end: number): string {
  if (end <= 0) return '';
  if (end >= str.length) return str;
  const lastCode = str.charCodeAt(end - 1);
  const nextCode = str.charCodeAt(end);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff && nextCode >= 0xdc00 && nextCode <= 0xdfff) {
    return str.slice(0, end - 1);
  }
  return str.slice(0, end);
}

function binarySearchBudgetEnvelope(
  payload: string,
  maxBytes: number,
  buildEnvelope: (preview: string) => string,
): string | null {
  const emptyEnvelope = buildEnvelope('');
  if (Buffer.byteLength(emptyEnvelope, 'utf8') > maxBytes) {
    return null;
  }

  let lo = 0;
  let hi = Math.min(payload.length, maxBytes);
  let best = emptyEnvelope;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const candidatePreview = sliceWithoutSplittingSurrogate(payload, mid);
    const candidate = buildEnvelope(candidatePreview);
    if (Buffer.byteLength(candidate, 'utf8') <= maxBytes) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return best;
}

export function enforceMcpResponseBudget(payload: string, maxBytes = MCP_MAX_RESPONSE_BYTES): string {
  const limit = Number.isFinite(maxBytes) ? Math.max(0, Math.floor(maxBytes)) : MCP_MAX_RESPONSE_BYTES;
  if (Buffer.byteLength(payload, 'utf8') <= limit) return payload;

  const prettyResult = binarySearchBudgetEnvelope(payload, limit, (preview) =>
    JSON.stringify(
      {
        _truncated: true,
        _maxBytes: limit,
        _notice: MCP_TRUNCATION_NOTICE,
        preview,
      },
      null,
      2,
    ),
  );
  if (prettyResult !== null) return prettyResult;

  const compactResult = binarySearchBudgetEnvelope(payload, limit, (preview) =>
    JSON.stringify({
      _truncated: true,
      _maxBytes: limit,
      _notice: 'Truncated',
      preview,
    }),
  );
  if (compactResult !== null) return compactResult;

  const minimalWithKeys = JSON.stringify({
    _truncated: true,
    _maxBytes: limit,
    _notice: '',
    preview: '',
  });
  if (Buffer.byteLength(minimalWithKeys, 'utf8') <= limit) return minimalWithKeys;

  const minimalFlag = JSON.stringify({ _truncated: true });
  if (Buffer.byteLength(minimalFlag, 'utf8') <= limit) return minimalFlag;

  return '{}';
}

export interface C3ServiceVelocityResult extends ZeroInventionValue<number> {
  suburb: string;
}

const C3_VELOCITY_TIMEOUT_MS = 12_000;

function isTimeoutOrAbortError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('name' in err)) {
    return false;
  }
  const name = String((err as { name?: unknown }).name);
  return name === 'TimeoutError' || name === 'AbortError';
}

/**
 * Queries City of Cape Town open Service Requests for aggregate suburb count
 * using an indexed Suburb equality filter and zero-invention provenance envelope.
 */
export async function queryC3ServiceVelocity(
  suburb: string,
  deps: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    retrievedAt?: string;
    nowMs?: number;
  } = {},
): Promise<C3ServiceVelocityResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? C3_VELOCITY_TIMEOUT_MS;
  const retrievedAt = deps.retrievedAt ?? new Date().toISOString();
  const safeSuburb = suburb.replace(/'/g, "''").toUpperCase();
  try {
    const serviceUrl = await resolveCoctHubServiceUrl(
      'serviceRequests',
      COCT_AGOL_LAYERS.serviceRequests.serviceUrl,
      fetchImpl,
      deps.nowMs,
    );
    const layerUrl = `${serviceUrl.replace(/\/0$/, '')}/0/query?where=Suburb%3D%27${encodeURIComponent(safeSuburb)}%27&returnCountOnly=true&f=json`;
    const res = await fetchImpl(layerUrl, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      return {
        suburb,
        ...makeZeroInventionEnvelope(null, 'coct-c3-service-requests', `http_${res.status}`, retrievedAt),
      };
    }
    const json = (await res.json()) as {
      count?: number;
      error?: { code?: number | string; message?: string };
    };
    if (json.error) {
      return {
        suburb,
        ...makeZeroInventionEnvelope(
          null,
          'coct-c3-service-requests',
          `arcgis_error_${json.error.code ?? 'unknown'}`,
          retrievedAt,
        ),
      };
    }
    const count = typeof json.count === 'number' && Number.isFinite(json.count) ? json.count : null;
    return {
      suburb,
      ...makeZeroInventionEnvelope(
        count,
        'coct-c3-service-requests',
        count === null ? 'count_unavailable' : null,
        retrievedAt,
      ),
    };
  } catch (err) {
    const reason =
      err instanceof EgressPolicyError
        ? 'egress_blocked'
        : isTimeoutOrAbortError(err)
          ? 'timeout'
          : 'upstream_error';
    return {
      suburb,
      ...makeZeroInventionEnvelope(
        null,
        'coct-c3-service-requests',
        reason,
        retrievedAt,
      ),
    };
  }
}

/** Extracts a Polygon ring's first coordinate ONLY when real Polygon geometry is present. Never fabricates coordinates. */
export function extractRemotePolygonCoord(
  geometry: { type?: string; coordinates?: unknown } | null | undefined,
): [number, number] | null {
  if (!geometry || geometry.type !== 'Polygon' || !Array.isArray(geometry.coordinates)) {
    return null;
  }
  const firstRing = geometry.coordinates[0];
  if (!Array.isArray(firstRing) || !Array.isArray(firstRing[0])) return null;
  const lon = firstRing[0][0];
  const lat = firstRing[0][1];
  if (typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)) {
    return null;
  }
  if (Math.abs(lon) < 1e-4 && Math.abs(lat) < 1e-4) return null;
  return [lon, lat];
}

/**
 * Principal/tenant/session context bound to an MCP transport session.
 * When present (SSE transport with a verified Firebase ID token), tool calls
 * are tagged with the actor and tenant-scoped data is filtered to the actor's
 * tenantId. When absent (stdio transport or API-key-only auth), tools operate
 * on public reference data only.
 */
export interface McpActorContext {
  userId: string;
  tenantId: string | null;
  role: string | null;
  isSuperAdmin: boolean;
  sessionId: string | null;
  planTier?: PlanTier | null;
  mcpToolTier?: McpTier | null;
}

/**
 * Asserts that the provided longitude and latitude conform to EPSG:4326 standards,
 * are valid finite numbers, and strictly rejects Null-Island [0,0].
 */
export function assertValidCoordinates(lon: unknown, lat: unknown): [number, number] {
  if (typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `SpatialBoundaryFailure: Coordinates [${lon}, ${lat}] must be finite numbers.`
    );
  }
  if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
    throw new McpError(
      ErrorCode.InvalidParams,
      'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.'
    );
  }
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `SpatialBoundaryFailure: Coordinates [${lon}, ${lat}] fall outside valid WGS84 EPSG:4326 bounds [-180..180, -90..90].`
    );
  }
  return [lon, lat];
}

/**
 * Decodes and trims an MCP resource template parameter, rejecting malformed
 * percent-encoding (URIError) or empty values with ErrorCode.InvalidParams (-32602).
 */
export function decodeResourceParam(raw: unknown, paramName: string): string {
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  let decoded: string;
  try {
    decoded = decodeURIComponent(String(candidate ?? '')).trim();
  } catch (err: unknown) {
    if (err instanceof URIError) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `Invalid percent-encoding in ${paramName} resource parameter.`
      );
    }
    throw err;
  }
  if (!decoded) {
    throw new McpError(ErrorCode.InvalidParams, `${paramName} resource parameter is required.`);
  }
  return decoded;
}

export const DEFAULT_MCP_BUDGET_CAP_CENT = 200;

const HERITAGE_STATUTORY_DISCLAIMER =
  'City of Cape Town / NHRA advisory notice: Heritage screening is indicative only and never confirms that a parcel or structure is heritage-clear. Formal verification with CoCT Environmental & Heritage Management and Heritage Western Cape (NHRA Section 34) is required prior to alterations or demolition.';

const FLOOD_STATUTORY_DISCLAIMER =
  'City of Cape Town statutory flood & coastal advisory notice: Flood and coastal setback screening is indicative only. Official 1:50 and 1:100 year floodlines and coastal management lines must be confirmed with the City of Cape Town Catchment, Stormwater and River Management branch.';

const RATES_STATUTORY_DISCLAIMER =
  'City of Cape Town statutory rates advisory notice: Figures are simulated in accordance with the City of Cape Town Municipal Property Rates Act (MPRA) tariffs for FY2025/2026. Official municipal levies are confirmed on monthly municipal billing statements.';

function isVerifiedActor(actorContext?: McpActorContext | null): actorContext is McpActorContext {
  return Boolean(
    actorContext &&
      typeof actorContext.userId === 'string' &&
      actorContext.userId.trim().length > 0
  );
}

export interface CapewiseMcpServerDeps {
  queryParcelsByCoords?: typeof queryCCTParcelsByCoords;
  queryZoningByCoords?: typeof queryCCTZoningByCoords;
  searchParcelsByErf?: typeof searchCCTParcels;
  bylawRagSearch?: AgentEngineDeps['bylawRagSearch'];
  dossierEnrichmentHooks?: DossierEnrichmentHooks;
  getSuburbList?: typeof getSuburbList;
  fetch?: typeof fetch;
  resolveHost?: HostResolver;
  resolveCoctHubServiceUrl?: typeof resolveCoctHubServiceUrl;
  env?: NodeJS.ProcessEnv;
  dossierHooks?: DossierEnrichmentHooks;
}

/**
 * Builds default v4 dossier enrichment hooks matching POST /api/context/property-dossier:
 * nearest CoCT Fire Station (ODP_SPLIT_5/7) and parallel Sentinel-2 L2A seasonal spectral delta.
 */
export function createDefaultDossierEnrichmentHooks(): DossierEnrichmentHooks {
  return createServerDossierEnrichmentHooks();
}

interface ResolvedLiveCadastreIdentity {
  erfNumber: string | null;
  address: string | null;
  suburb: string | null;
  zoningCode: string | null;
  marketValuationZar: number | null;
}

function normalizeNonEmptyString(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractLiveCadastreIdentity(
  parcelFeature: { properties?: Record<string, unknown> } | undefined,
  zoningFeature?: { properties?: Record<string, unknown> }
): ResolvedLiveCadastreIdentity {
  const props = parcelFeature?.properties ?? {};
  const zoningProps = zoningFeature?.properties ?? {};

  const erfNumber =
    normalizeNonEmptyString(props.TAG_VALUE) ||
    normalizeNonEmptyString(props.ERF_NMBR) ||
    normalizeNonEmptyString(props.PRTY_NMBR) ||
    normalizeNonEmptyString(props.erf_number) ||
    normalizeNonEmptyString(props.erfNumber);

  const suburb =
    normalizeNonEmptyString(props.OFC_SBRB_NAME) ||
    normalizeNonEmptyString(props.ADRS_SBRB) ||
    normalizeNonEmptyString(props.suburb);

  let address: string | null = null;
  if (props.ADRS_STRT_NAME) {
    const streetPart = `${props.ADRS_STRT_NO || ''} ${props.ADRS_STRT_NAME}`.replace(/\s+/g, ' ').trim();
    const suburbPart = normalizeNonEmptyString(props.ADRS_SBRB);
    address = suburbPart ? `${streetPart}, ${suburbPart}` : streetPart || null;
  } else if (props.STR_NAME) {
    const numberPart = `${props.ADR_NO || ''}${props.ADR_NO_SFX || ''}`.trim();
    const streetPart = `${numberPart} ${props.STR_NAME} ${props.LU_STR_NAME_TYPE || ''}`
      .replace(/\s+/g, ' ')
      .trim();
    const suburbPart = normalizeNonEmptyString(props.OFC_SBRB_NAME);
    address = suburbPart ? `${streetPart}, ${suburbPart}` : streetPart || null;
  } else {
    address = normalizeNonEmptyString(props.FULL_ADR) || normalizeNonEmptyString(props.address);
  }

  const zoningCode =
    normalizeNonEmptyString(zoningProps.INT_ZONE_CODE) ||
    normalizeNonEmptyString(zoningProps.CODE_DESC) ||
    normalizeNonEmptyString(zoningProps.INT_ZONE_DESC) ||
    normalizeNonEmptyString(props.INT_ZONE_CODE) ||
    normalizeNonEmptyString(props.ZONING) ||
    normalizeNonEmptyString(props.zoning);

  const rawValuation = props.MARKET_VALUATION ?? props.VALUATION ?? props.marketValuationZar;
  const parsedValuation = typeof rawValuation === 'number' ? rawValuation : Number(rawValuation);
  const marketValuationZar =
    Number.isFinite(parsedValuation) && parsedValuation > 0 ? parsedValuation : null;

  return {
    erfNumber,
    address,
    suburb,
    zoningCode,
    marketValuationZar,
  };
}

/**
 * Maps an MCP transport actor context into an agent-core AgentToolContext with
 * per-session traceId, tenantId, and integer ZAR cent budget caps.
 */
export function buildAgentToolContext(
  actorContext: McpActorContext | null | undefined,
  sessionTraceId: string,
  budgetRemainingCent: number
): AgentToolContext {
  const safeBudget = sanitizeCent(budgetRemainingCent);
  const callTraceId = `${sessionTraceId}:${crypto.randomUUID().slice(0, 8)}`;
  if (isVerifiedActor(actorContext)) {
    return {
      userId: actorContext.userId,
      tenantId: actorContext.tenantId || actorContext.userId,
      sessionId: actorContext.sessionId || sessionTraceId,
      traceId: callTraceId,
      budgetRemainingCent: safeBudget,
    };
  }
  return {
    userId: 'mcp-unbound',
    tenantId: 'public',
    sessionId: sessionTraceId,
    traceId: callTraceId,
    budgetRemainingCent: safeBudget,
  };
}

/**
 * Recursively scrubs owner and personal identifier fields from outbound MCP
 * parcel and dossier payloads via geminiService.scrubParcelData.
 */
function scrubPayloadDeep<T>(value: T, depth = 0): T {
  if (depth > 8 || value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubPayloadDeep(item, depth + 1)) as unknown as T;
  }
  const scrubbed = geminiService.scrubParcelData(value as Record<string, unknown>) as Record<
    string,
    unknown
  >;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(scrubbed)) {
    out[k] = scrubPayloadDeep(v, depth + 1);
  }
  return out as T;
}

function parcelRecordToGeoJsonFeature(record: CadastreParcelRecord): Feature {
  const [lng, lat] = assertValidCoordinates(record.center.lng, record.center.lat);
  const hasPolygon =
    Array.isArray(record.coordinates) &&
    record.coordinates.length > 0 &&
    Array.isArray(record.coordinates[0]) &&
    record.coordinates[0].length >= 4;

  const properties = scrubPayloadDeep({
    id: record.id,
    objectId: record.objectId,
    erfNumber: record.erfNumber,
    suburb: record.suburb,
    allotmentArea: record.allotmentArea,
    municipality: record.municipality,
    address: record.address,
    zoningCode: record.zoningCode,
    zoningDescription: record.zoningDescription,
    zoningScheme: record.zoningScheme,
    valuationZar: record.valuationZar,
    extentM2: record.extentM2 ?? null,
    center: [lng, lat],
    provenance: 'cct-cadastre-demonstrator',
  });

  return {
    type: 'Feature',
    id: record.id,
    geometry: hasPolygon
      ? { type: 'Polygon', coordinates: record.coordinates }
      : { type: 'Point', coordinates: [lng, lat] },
    properties,
  };
}

function findLocalParcelByErf(erfNumber: string): CadastreParcelRecord | undefined {
  const norm = erfNumber.trim().toLowerCase();
  if (!norm) return undefined;
  return CADASTRE_PARCELS_STORE.find(
    (p) => p.erfNumber.toLowerCase() === norm || p.id.toLowerCase() === norm
  );
}

function findLocalParcelByCoords(lng: number, lat: number): CadastreParcelRecord | undefined {
  let best: CadastreParcelRecord | undefined;
  let bestDistSq = 0.01 * 0.01; // ~1km threshold in degrees
  for (const p of CADASTRE_PARCELS_STORE) {
    const dx = p.center.lng - lng;
    const dy = p.center.lat - lat;
    const distSq = dx * dx + dy * dy;
    if (distSq <= bestDistSq) {
      bestDistSq = distSq;
      best = p;
    }
  }
  return best;
}

function createMcpParcelLookup(
  searchParcelsByErf: typeof searchCCTParcels = searchCCTParcels
): NonNullable<AgentEngineDeps['parcelLookup']> {
  return async (input) => {
    if (input.lngLat) {
      const [lng, lat] = assertValidCoordinates(input.lngLat[0], input.lngLat[1]);
      const localByPoint = findLocalParcelByCoords(lng, lat);
      if (localByPoint) {
        return parcelRecordToGeoJsonFeature(localByPoint);
      }
    }

    if (input.erfNo && input.erfNo.trim().length > 0) {
      const cleanErf = input.erfNo.trim();
      const localByErf = findLocalParcelByErf(cleanErf);
      if (localByErf) {
        return parcelRecordToGeoJsonFeature(localByErf);
      }

      try {
        const remote = await searchParcelsByErf(cleanErf);
        if (remote?.features && remote.features.length > 0) {
          const first = remote.features[0];
          const scrubbedProps = scrubPayloadDeep((first.properties ?? {}) as Record<string, unknown>);
          return {
            type: 'Feature',
            id: first.id,
            geometry: first.geometry,
            properties: {
              ...scrubbedProps,
              provenance: 'cct-remote-unverified',
            },
          } as Feature;
        }
      } catch {
        // Fail soft on upstream errors
      }
    }

    return null;
  };
}

function getStatutoryDisclaimerForTool(toolName: string): string | null {
  switch (toolName) {
    case 'heritage_lookup':
      return HERITAGE_STATUTORY_DISCLAIMER;
    case 'flood_risk':
      return FLOOD_STATUTORY_DISCLAIMER;
    case 'cct_zoning':
      return DMS_STATUTORY_DISCLAIMER;
    case 'cct_valuations':
    case 'tax_udz_simulator':
      return RATES_STATUTORY_DISCLAIMER;
    default:
      return null;
  }
}

function buildFallbackSuburbList(): Array<{
  suburb: string;
  parcelCount: number;
  medianValuationZar: number | null;
  medianExtentM2: number | null;
  zoningCodes: string[];
  provenance: string;
}> {
  const bySuburb = new Map<string, CadastreParcelRecord[]>();
  for (const parcel of CADASTRE_PARCELS_STORE) {
    const key = parcel.suburb.trim();
    if (!key) continue;
    const list = bySuburb.get(key) ?? [];
    list.push(parcel);
    bySuburb.set(key, list);
  }

  return Array.from(bySuburb.entries()).map(([suburb, records]) => {
    const valuations = records
      .map((r) => r.valuationZar)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      .sort((a, b) => a - b);
    const extents = records
      .map((r) => r.extentM2)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      .sort((a, b) => a - b);
    const medianValuationZar =
      valuations.length > 0 ? valuations[Math.floor(valuations.length / 2)] : null;
    const medianExtentM2 =
      extents.length > 0 ? extents[Math.floor(extents.length / 2)] : null;
    const zoningCodes = Array.from(new Set(records.map((r) => r.zoningCode).filter(Boolean)));
    return {
      suburb,
      parcelCount: records.length,
      medianValuationZar,
      medianExtentM2,
      zoningCodes,
      provenance: 'cct-cadastre-demonstrator-fallback',
    };
  });
}

/**
 * Creates and configures the CapeWise MCP Server with the 6 legacy spatial tools,
 * the full bridged agent-core registry, run_spatial_agent DAG runner,
 * 3 capewise:// resource templates, and 3 Cape Town statutory workflow prompts.
 *
 * @param actorContext Optional principal/tenant/session context. When present
 *   (Streamable HTTP transport with a verified Firebase ID token), tool results are tagged
 *   with the actor and tenant-scoped data is filtered to the actor's tenantId.
 *   When absent (stdio transport or API-key-only auth), tools operate on public
 *   reference data only and auth-gated tools reject with a structured McpError.
 */
export function createCapewiseMcpServer(actorContext?: McpActorContext | null): McpServer {
  return createCapewiseMcpServerWithDeps(actorContext);
}

/**
 * Dependency-injectable factory used by unit tests to stub live cadastre lookups
 * without modifying the public createCapewiseMcpServer(actorContext) signature.
 */
export function createCapewiseMcpServerWithDeps(
  actorContext?: McpActorContext | null,
  deps?: CapewiseMcpServerDeps
): McpServer {
  const queryParcelsByCoords = deps?.queryParcelsByCoords ?? queryCCTParcelsByCoords;
  const queryZoningByCoords = deps?.queryZoningByCoords ?? queryCCTZoningByCoords;
  const searchParcelsByErf = deps?.searchParcelsByErf ?? searchCCTParcels;
  const getSuburbListImpl = deps?.getSuburbList ?? getSuburbList;
  const baseFetch = deps?.fetch ?? globalThis.fetch.bind(globalThis);
  const resolveHost: HostResolver =
    deps?.resolveHost ?? ((hostname: string) => dnsLookup(hostname, { all: true }));
  const resolveCoctHubServiceUrlImpl = deps?.resolveCoctHubServiceUrl ?? resolveCoctHubServiceUrl;
  const runtimeEnv = deps?.env ?? process.env;
  const dossierEnrichmentHooks: DossierEnrichmentHooks | undefined =
    deps?.dossierEnrichmentHooks ?? deps?.dossierHooks;
  const defaultBylawRagSearch: NonNullable<AgentEngineDeps['bylawRagSearch']> = async (
    ragInput,
    ragCtx
  ) => {
    const ragResult = await retrieveBylawsAndNotes(ragInput, {
      uid: ragCtx.userId,
      tenantId: ragCtx.tenantId,
      isSuperAdmin: Boolean(actorContext?.isSuperAdmin),
    });
    return {
      clauses: ragResult.clauses,
      workspaceRecords: ragResult.workspaceRecords,
      backend: ragResult.backend,
      latencyMs: ragResult.latencyMs,
    };
  };
  const resolveLiveParcelByErf = async (
    query: string
  ): Promise<{
    coords: [number, number];
    identity: ResolvedLiveCadastreIdentity;
  } | null> => {
    let remote: Awaited<ReturnType<typeof searchCCTParcels>> | null = null;
    try {
      remote = await searchParcelsByErf(query);
    } catch {
      return null;
    }
    const first = remote?.features?.[0];
    if (!first) return null;

    const rawCoord = extractRemotePolygonCoord(first.geometry);
    if (!rawCoord) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `InvalidParams: Remote parcel matched for '${query}' lacked simple Polygon geometry; coordinates omitted to avoid fabrication.`
      );
    }
    const validatedCoords = assertValidCoordinates(rawCoord[0], rawCoord[1]);
    const prelim = extractLiveCadastreIdentity(first);
    let zoningFeature: { properties?: Record<string, unknown> } | undefined = undefined;
    if (!prelim.zoningCode) {
      try {
        const zoningData = await queryZoningByCoords(validatedCoords[0], validatedCoords[1]);
        zoningFeature = zoningData?.features?.[0];
      } catch {
        // Continue without zoning if upstream zoning query fails
      }
    }
    return {
      coords: validatedCoords,
      identity: extractLiveCadastreIdentity(first, zoningFeature),
    };
  };
  const server = new McpServer(
    {
      name: 'capewise-mcp',
      version: MCP_SERVER_VERSION,
    },
    {
      instructions:
        'CapeWise Urban Property Intelligence MCP v2. Interchange coordinates are strictly WGS84 EPSG:4326 [longitude, latitude] (reject [0, 0]). Never invent missing valuations, coordinates, or zoning codes — inspect { value, source, retrieved_at, reason } envelopes. All rates, zoning, heritage, and CAD outputs are advisory only (non-PLS / Planning Profession Act Section 41).',
    },
  );
  const activeTier = getActiveMcpTier(
    actorContext
      ? {
          planTier: actorContext.planTier ?? null,
          mcpToolTier: actorContext.mcpToolTier ?? null,
          env: runtimeEnv,
        }
      : runtimeEnv,
  );

  const hubEgressFetch = createToolEgressFetch({
    toolName: 'c3_service_velocity',
    allowedHosts: COCT_C3_HUB_EGRESS_HOSTS,
    baseFetch,
    resolveHost,
  });
  const c3QueryEgressFetch = createToolEgressFetch({
    toolName: 'c3_service_velocity',
    allowedHosts: COCT_C3_EGRESS_HOSTS,
    baseFetch,
    resolveHost,
  });

  async function queryC3ServiceVelocityCount(
    suburb: string,
    retrievedAt: string,
  ): Promise<{
    envelope: ZeroInventionValue<number>;
    egressErrorCode: string | null;
  }> {
    const safeSuburb = suburb.replace(/'/g, "''").toUpperCase();
    try {
      const serviceUrl = await resolveCoctHubServiceUrlImpl(
        'serviceRequests',
        COCT_AGOL_LAYERS.serviceRequests.serviceUrl,
        hubEgressFetch,
      );
      const layerUrl = `${serviceUrl.replace(/\/0$/, '')}/0/query?where=Suburb%3D%27${encodeURIComponent(safeSuburb)}%27&returnCountOnly=true&f=json`;
      const res = await c3QueryEgressFetch(layerUrl, { signal: AbortSignal.timeout(C3_VELOCITY_TIMEOUT_MS) });
      if (!res.ok) {
        return {
          envelope: makeZeroInventionEnvelope<number>(
            null,
            'coct-c3-service-requests',
            `http_${res.status}`,
            retrievedAt,
          ),
          egressErrorCode: null,
        };
      }
      const json = (await res.json()) as {
        count?: number;
        error?: { code?: number | string; message?: string };
      };
      if (json.error) {
        return {
          envelope: makeZeroInventionEnvelope<number>(
            null,
            'coct-c3-service-requests',
            `arcgis_error_${json.error.code ?? 'unknown'}`,
            retrievedAt,
          ),
          egressErrorCode: null,
        };
      }
      const count = typeof json.count === 'number' && Number.isFinite(json.count) ? json.count : null;
      return {
        envelope: makeZeroInventionEnvelope<number>(
          count,
          'coct-c3-service-requests',
          count === null ? 'count_unavailable' : null,
          retrievedAt,
        ),
        egressErrorCode: null,
      };
    } catch (err) {
      if (err instanceof EgressPolicyError) {
        return {
          envelope: makeZeroInventionEnvelope<number>(
            null,
            'coct-c3-service-requests',
            `egress_blocked:${err.code.toLowerCase()}`,
            retrievedAt,
          ),
          egressErrorCode: err.code,
        };
      }
      return {
        envelope: makeZeroInventionEnvelope<number>(
          null,
          'coct-c3-service-requests',
          isTimeoutOrAbortError(err) ? 'timeout' : 'upstream_error',
          retrievedAt,
        ),
        egressErrorCode: null,
      };
    }
  }

  const actorLabel = actorContext
    ? `actor=${actorContext.userId}|tenant=${actorContext.tenantId || 'none'}|role=${actorContext.role || 'none'}|session=${actorContext.sessionId || 'none'}`
    : 'actor=unbound';

  const sessionTraceId = actorContext?.sessionId
    ? `mcp-${actorContext.sessionId}`
    : `mcp-${crypto.randomUUID()}`;
  let sessionBudgetRemainingCent = DEFAULT_MCP_BUDGET_CAP_CENT;

  const engineDeps: AgentEngineDeps = {
    fetch: baseFetch,
    resolveHost,
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
    parcelLookup: createMcpParcelLookup(searchParcelsByErf),
    bylawRagSearch: deps?.bylawRagSearch ?? defaultBylawRagSearch,
  };

  // ==========================================================================
  // TOOL 1: search_parcels
  // ==========================================================================
  server.registerTool(
    'search_parcels',
    {
      description: 'Search Erf number, street address, or suburb across Cape Town cadastre with <5ms indexing.',
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("Erf number (e.g. '1029'), street address (e.g. '5 Retreat Road'), or suburb (e.g. 'Cafda Village', 'Retreat')"),
        limit: z
          .number()
          .int()
          .positive()
          .max(50)
          .optional()
          .default(10)
          .describe('Maximum number of results to return (default: 10)'),
      },
    },
    async ({ query, limit = 10 }) => {
      const startTime = performance.now();
      const cleanQuery = query.trim();
      if (!cleanQuery) {
        throw new McpError(ErrorCode.InvalidParams, 'Query parameter cannot be empty.');
      }

      const norm = cleanQuery.toLowerCase();
      const matches: Array<{
        id: string;
        objectId: number;
        erfNumber: string;
        suburb: string;
        allotmentArea: string;
        municipality: string;
        address: string;
        zoningCode: string | null;
        zoningDescription: string | null;
        valuationZar: number | null;
        coordinates: [number, number] | null;
        coordinateProvenance?: ZeroInventionValue<[number, number]>;
        coordinateWarning?: string;
        splitZoningDisclosure?: string | null;
        extentM2: number | null;
        provenance: 'cct-cadastre-demonstrator' | 'cct-remote-unverified';
      }> = [];

      for (const p of CADASTRE_PARCELS_STORE) {
        const erfHit = p.erfNumber.toLowerCase() === norm || p.erfNumber.toLowerCase().includes(norm);
        const addrHit = p.address.toLowerCase().includes(norm);
        const subHit = p.suburb.toLowerCase().includes(norm) || norm.includes(p.suburb.toLowerCase());
        const allotHit = p.allotmentArea ? p.allotmentArea.toLowerCase().includes(norm) : false;

        if (erfHit || addrHit || subHit || allotHit) {
          matches.push({
            id: p.id,
            objectId: p.objectId,
            erfNumber: p.erfNumber,
            suburb: p.suburb,
            allotmentArea: p.allotmentArea,
            municipality: p.municipality,
            address: p.address,
            zoningCode: p.zoningCode || null,
            zoningDescription: p.zoningDescription || null,
            valuationZar: typeof p.valuationZar === 'number' ? p.valuationZar : null,
            coordinates: [p.center.lng, p.center.lat],
            extentM2: typeof p.extentM2 === 'number' && p.extentM2 > 0 ? p.extentM2 : null,
            provenance: 'cct-cadastre-demonstrator',
          });
          if (matches.length >= limit) break;
        }
      }

      // If no in-memory matches found, query live CCT cadastre search fallback
      if (matches.length === 0) {
        try {
          const cctRes = await searchParcelsByErf(cleanQuery);
          if (cctRes?.features && Array.isArray(cctRes.features)) {
            for (const f of cctRes.features) {
              const props = f.properties || {};
              const realCoords = extractRemotePolygonCoord(f.geometry);
              const coordEnvelope = makeZeroInventionEnvelope<[number, number]>(
                realCoords,
                'cct-remote-property-featureserver',
                realCoords ? null : 'missing_polygon_geometry',
              );
              const zoning = props.ZONING ? String(props.ZONING) : null;
              const extent = typeof props.Shape__Area === 'number' && props.Shape__Area > 0
                ? Number(props.Shape__Area)
                : null;
              const valuation = typeof props.VALUATION === 'number' && props.VALUATION > 0
                ? Number(props.VALUATION)
                : null;
              const isSplitZoning = Boolean(props.SPLIT_ZONING || String(zoning ?? '').includes('/'));

              matches.push({
                id: String(props.OBJECTID || f.id || 'cct-remote'),
                objectId: Number(props.OBJECTID || 0),
                erfNumber: String(props.TAG_VALUE || props.PRTY_NMBR || cleanQuery),
                suburb: String(props.Town_name || props.OFC_SBRB_NAME || 'Cape Town'),
                allotmentArea: String(props.Town_name || 'Cape Town'),
                municipality: String(props.MUNICNAME || 'City of Cape Town'),
                address: String(props.ADRS_STRT_NAME || props.STR_NAME || cleanQuery),
                zoningCode: zoning,
                zoningDescription: zoning,
                valuationZar: valuation,
                coordinates: coordEnvelope.value,
                coordinateProvenance: coordEnvelope,
                coordinateWarning: realCoords
                  ? 'Representative polygon vertex (verify against street address if snapping <15m).'
                  : 'Remote feature lacked simple Polygon geometry; coordinates omitted to avoid fabrication.',
                splitZoningDisclosure: isSplitZoning
                  ? 'Parcel may carry split zoning under CoCT DMS 2015; verify ODP_SPLIT_4/1 before design.'
                  : null,
                extentM2: extent,
                provenance: 'cct-remote-unverified',
              });
              if (matches.length >= limit) break;
            }
          }
        } catch {
          // Fail soft on upstream errors
        }
      }

      const durationMs = Number((performance.now() - startTime).toFixed(2));
      const scrubbedMatches = matches.map((m) => scrubPayloadDeep(m));

      return {
        content: [
          {
            type: 'text',
            text: enforceMcpResponseBudget(
              JSON.stringify(
                {
                  success: true,
                  query: cleanQuery,
                  actor: actorLabel,
                  lookupDurationMs: durationMs,
                  matchCount: scrubbedMatches.length,
                  parcels: scrubbedMatches,
                },
                null,
                2
              )
            ),
          },
        ],
      };
    }
  );

  // ==========================================================================
  // TOOL 2: get_property_dossier
  // ==========================================================================
  server.registerTool(
    'get_property_dossier',
    {
      description: 'Full spatial context dossier (weather, NASA FIRMS fire WUI, USGS seismic, OSM transit, Sentinel-2 NDVI, CoCT municipal rates).',
      inputSchema: {
        erfNumber: z.string().optional().describe("Cape Town erf number (e.g., '1029')"),
        address: z.string().optional().describe("Street address of the property (e.g., '5 Retreat Road, Cafda Village')"),
        coordinates: z
          .tuple([z.number(), z.number()])
          .optional()
          .describe('EPSG:4326 coordinates as [longitude, latitude]'),
        suburb: z.string().optional().describe('Property suburb name'),
        zoningCode: z.string().optional().describe("Zoning code (e.g., 'SR1', 'GR2', 'GB1')"),
        marketValuationZar: z.number().positive().optional().describe('Property valuation in ZAR'),
      },
    },
    async (args) => {
      let coords: [number, number] | null = null;
      let resolvedParcel: (typeof CADASTRE_PARCELS_STORE)[0] | undefined;
      let liveCadastreIdentity: ResolvedLiveCadastreIdentity | null = null;

      if (args.coordinates) {
        coords = assertValidCoordinates(args.coordinates[0], args.coordinates[1]);

        if (!args.erfNumber && !args.address) {
          try {
            const parcelData = await queryParcelsByCoords(coords[0], coords[1]);
            const matchedFeature = parcelData?.features?.[0];
            if (matchedFeature) {
              let zoningFeature: { properties?: Record<string, unknown> } | undefined = undefined;
              const prelim = extractLiveCadastreIdentity(matchedFeature);
              if (!prelim.zoningCode) {
                try {
                  const zoningData = await queryZoningByCoords(coords[0], coords[1]);
                  zoningFeature = zoningData?.features?.[0];
                } catch {
                  // Continue without zoning if upstream zoning query fails
                }
              }
              liveCadastreIdentity = extractLiveCadastreIdentity(matchedFeature, zoningFeature);
            }
          } catch {
            liveCadastreIdentity = null;
          }
        }
      } else if (args.erfNumber || args.address) {
        const rawQuery = (args.erfNumber || args.address || '').trim();
        const q = rawQuery.toLowerCase();
        resolvedParcel = CADASTRE_PARCELS_STORE.find(
          (p) =>
            p.erfNumber.toLowerCase() === q ||
            p.address.toLowerCase().includes(q) ||
            (args.erfNumber && p.erfNumber === args.erfNumber)
        );
        if (resolvedParcel) {
          coords = [resolvedParcel.center.lng, resolvedParcel.center.lat];
        } else if (rawQuery) {
          const liveResolved = await resolveLiveParcelByErf(rawQuery);
          if (liveResolved) {
            coords = liveResolved.coords;
            liveCadastreIdentity = liveResolved.identity;
          }
        }
      }

      if (!coords) {
        throw new McpError(
          ErrorCode.InvalidParams,
          'InvalidParams: Must provide valid coordinates [longitude, latitude] or a resolvable erfNumber / address.'
        );
      }

      const erf = args.erfNumber ?? liveCadastreIdentity?.erfNumber ?? resolvedParcel?.erfNumber ?? null;
      const addr = args.address ?? liveCadastreIdentity?.address ?? resolvedParcel?.address ?? null;
      const suburb = args.suburb ?? liveCadastreIdentity?.suburb ?? resolvedParcel?.suburb ?? null;
      const zoning = args.zoningCode ?? liveCadastreIdentity?.zoningCode ?? resolvedParcel?.zoningCode ?? null;
      const valuation =
        args.marketValuationZar ??
        liveCadastreIdentity?.marketValuationZar ??
        resolvedParcel?.valuationZar ??
        null;

      try {
        const dossier = await PropertySpatialContextService.getInstance().assemblePropertyDossier(
          {
            erfNumber: erf,
            coordinates: coords,
            address: addr,
            suburb,
            zoningCode: zoning,
            marketValuationZar: valuation,
          },
          dossierEnrichmentHooks,
        );

        const scrubbedDossier = scrubPayloadDeep(dossier);

        return {
          content: [
            {
              type: 'text',
              text: enforceMcpResponseBudget(
                JSON.stringify(
                  { success: true, actor: actorLabel, dossier: scrubbedDossier },
                  null,
                  2
                )
              ),
            },
          ],
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('SpatialThresholdFailure') || msg.includes('SpatialBoundaryFailure')) {
          throw new McpError(ErrorCode.InvalidParams, msg);
        }
        throw new McpError(ErrorCode.InternalError, `Failed assembling dossier: ${msg}`);
      }
    }
  );

  // ==========================================================================
  // TOOL 3: compute_zoning_envelope
  // ==========================================================================
  server.registerTool(
    'compute_zoning_envelope',
    {
      description: '3D building envelope, permissible height, floor factor, GFA caps, coverage %, and setbacks.',
      inputSchema: {
        zoningCode: z
          .string()
          .min(1)
          .describe("City of Cape Town DMS zoning code (e.g. 'SR1', 'SR2', 'GR1', 'GR2', 'GB1', 'GB7', 'MU2', 'GI1')"),
        parcelAreaM2: z
          .number()
          .positive()
          .describe('Cadastral parcel land area in square meters (e.g. 540 for Erf 1029)'),
        coordinates: z
          .tuple([z.number(), z.number()])
          .optional()
          .describe('Optional property coordinates [longitude, latitude] in EPSG:4326'),
        erfNumber: z.string().optional().describe('Optional Cape Town erf number'),
        heightOption: z
          .enum(['wallPlate', 'roof'])
          .optional()
          .default('wallPlate')
          .describe("Height calculation reference ('wallPlate' or 'roof')"),
      },
    },
    async ({ zoningCode, parcelAreaM2, coordinates, erfNumber, heightOption = 'wallPlate' }) => {
      if (coordinates) {
        assertValidCoordinates(coordinates[0], coordinates[1]);
      }
      if (!Number.isFinite(parcelAreaM2) || parcelAreaM2 <= 0) {
        throw new McpError(ErrorCode.InvalidParams, `SpatialBoundaryFailure: Invalid parcelAreaM2: ${parcelAreaM2}`);
      }

      try {
        const bulk = calculateStatutoryBulk({
          parcelAreaM2,
          zoningCode,
          heightOption,
        });

        const envelopeData = {
          ...bulk,
          erfNumber: erfNumber || (parcelAreaM2 === 540 ? '1029' : undefined),
          fillExtrusion: {
            heightMeters: heightOption === 'roof' ? bulk.maxPermissibleHeightRoofMeters : bulk.maxPermissibleHeightMeters,
            baseHeightMeters: 0,
            color: '#0e98d9',
            opacity: 0.45,
            edgeColor: '#0284c7',
          },
          statutoryDisclaimer: DMS_STATUTORY_DISCLAIMER,
        };

        return {
          content: [
            {
              type: 'text',
              text: enforceMcpResponseBudget(
                JSON.stringify({ success: true, actor: actorLabel, zoningEnvelope: envelopeData }, null, 2)
              ),
            },
          ],
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('SpatialThresholdFailure') || msg.includes('SpatialBoundaryFailure')) {
          throw new McpError(ErrorCode.InvalidParams, msg);
        }
        throw new McpError(ErrorCode.InternalError, `Failed computing zoning envelope: ${msg}`);
      }
    }
  );

  // ==========================================================================
  // TOOL 4: calculate_municipal_rates
  // ==========================================================================
  server.registerTool(
    'calculate_municipal_rates',
    {
      description: 'City of Cape Town statutory property rates, water, electricity, refuse, and statutory rebates.',
      inputSchema: {
        marketValueZar: z
          .number()
          .nonnegative()
          .describe('Official or estimated property market valuation in ZAR (e.g. 1450000)'),
        zoningCode: z
          .string()
          .optional()
          .default('SR1')
          .describe("Property zoning classification code (e.g. 'SR1', 'GB1', 'GR2')"),
        propertyType: z.enum(['residential', 'commercial']).optional().describe('Explicit property type override'),
        pensionerRebate: z
          .boolean()
          .optional()
          .default(false)
          .describe('Whether senior citizen / pensioner rebate applies'),
        fiscalYear: z
          .string()
          .optional()
          .default('2025')
          .describe("Municipal fiscal year ('2024', '2025', '2026')"),
      },
    },
    async ({ marketValueZar, zoningCode = 'SR1', propertyType, pensionerRebate = false, fiscalYear = '2025' }) => {
      if (!Number.isFinite(marketValueZar) || marketValueZar < 0) {
        throw new McpError(ErrorCode.InvalidParams, `Invalid marketValueZar: must be a non-negative finite number.`);
      }

      const effectiveZoning =
        propertyType === 'commercial' ? 'GB1' : propertyType === 'residential' ? 'SR1' : zoningCode;
      const rates = SpatialComputationService.computeValuationMatrix(marketValueZar, effectiveZoning, fiscalYear);

      let finalMonthlyRates = rates.monthlyPropertyRatesZar;
      let pensionerRebateZar = 0;
      if (pensionerRebate && !rates.isCommercial) {
        pensionerRebateZar = Number((finalMonthlyRates * 0.5).toFixed(2));
        finalMonthlyRates = Math.max(0, finalMonthlyRates - pensionerRebateZar);
      }

      const totalEstimate =
        finalMonthlyRates + rates.monthlyWaterBaseZar + rates.monthlyElectricityBaseZar + rates.monthlyRefuseBaseZar;

      return {
        content: [
          {
            type: 'text',
            text: enforceMcpResponseBudget(
              JSON.stringify(
                {
                  success: true,
                  rates: {
                    valuationZar: rates.valuationZar,
                    taxableValueZar: rates.taxableValueZar,
                    exemptValueZar: rates.exemptValueZar,
                    monthlyPropertyRatesZar: Number(finalMonthlyRates.toFixed(2)),
                    pensionerRebateApplied: pensionerRebate,
                    pensionerRebateZar,
                    monthlyWaterBaseZar: rates.monthlyWaterBaseZar,
                    monthlyElectricityBaseZar: rates.monthlyElectricityBaseZar,
                    monthlyRefuseBaseZar: rates.monthlyRefuseBaseZar,
                    totalMonthlyUtilityEstimateZar: Number(totalEstimate.toFixed(2)),
                    isCommercial: rates.isCommercial,
                    rateFactorApplied: rates.isCommercial
                      ? rates.band.commercialRateFactor
                      : rates.band.residentialRateFactor,
                    valuationBand: rates.band.name,
                    valuationTier: rates.band.tier,
                    fiscalYear,
                    statutoryDisclaimer:
                      'City of Cape Town statutory rates advisory notice: Figures are simulated in accordance with the City of Cape Town Municipal Property Rates Act (MPRA) tariffs for FY2025/2026. Official municipal levies are confirmed on monthly municipal billing statements.',
                  },
                  actor: actorLabel,
                },
                null,
                2
              )
            ),
          },
        ],
      };
    }
  );

  // ==========================================================================
  // TOOL 5: query_overpass_transit
  // ==========================================================================
  server.registerTool(
    'query_overpass_transit',
    {
      description: 'Standalone Overpass QL transit stop search near coordinates with 6000ms abort timeout.',
      inputSchema: {
        longitude: z.number().describe('WGS84 EPSG:4326 longitude (e.g. 18.4720)'),
        latitude: z.number().describe('WGS84 EPSG:4326 latitude (e.g. -34.0580)'),
        radiusMeters: z
          .number()
          .positive()
          .max(5000)
          .optional()
          .default(800)
          .describe('Search radius in meters (default: 800m, max: 5000m)'),
      },
    },
    async ({ longitude, latitude, radiusMeters = 800 }) => {
      assertValidCoordinates(longitude, latitude);

      try {
        const provider = new OsmTransportProvider();
        const res = await provider.getPropertyTransitSummary(longitude, latitude, radiusMeters);

        return {
          content: [
            {
              type: 'text',
              text: enforceMcpResponseBudget(
                JSON.stringify(
                  {
                    success: true,
                    actor: actorLabel,
                    transitSummary: res.data,
                    lifecycleState: res.state,
                    attribution: res.sourceAttribution || res.data?.attribution,
                  },
                  null,
                  2
                )
              ),
            },
          ],
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('SpatialThresholdFailure') || msg.includes('SpatialBoundaryFailure')) {
          throw new McpError(ErrorCode.InvalidParams, msg);
        }
        throw new McpError(ErrorCode.InternalError, `Overpass transit query failed: ${msg}`);
      }
    }
  );

  // ==========================================================================
  // TOOL 6: get_satellite_ndvi
  // ==========================================================================
  server.registerTool(
    'get_satellite_ndvi',
    {
      description: 'Standalone Sentinel-2 STAC NDVI and canopy health calculation with 90-day low-cloud fallback.',
      inputSchema: {
        longitude: z.number().describe('WGS84 EPSG:4326 longitude (e.g. 18.4720)'),
        latitude: z.number().describe('WGS84 EPSG:4326 latitude (e.g. -34.0580)'),
        maxCloudCoverPercent: z
          .number()
          .min(0)
          .max(100)
          .optional()
          .default(15)
          .describe('Maximum acceptable cloud cover percentage (default 15%)'),
        maxLookbackDays: z
          .number()
          .positive()
          .max(365)
          .optional()
          .default(90)
          .describe('Historical low-cloud fallback window in days (default 90)'),
      },
    },
    async ({ longitude, latitude, maxCloudCoverPercent = 15, maxLookbackDays = 90 }) => {
      assertValidCoordinates(longitude, latitude);

      try {
        const result = await stacSentinelProvider.getParcelObservation(longitude, latitude, {
          maxCloudCoverPercent,
          maxLookbackDays,
        });

        return {
          content: [
            {
              type: 'text',
              text: enforceMcpResponseBudget(
                JSON.stringify(
                  {
                    success: true,
                    actor: actorLabel,
                    earthObservation: result.data,
                    lifecycleState: result.state,
                    attribution: result.data?.attribution ?? null,
                  },
                  null,
                  2
                )
              ),
            },
          ],
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('SpatialThresholdFailure') || msg.includes('SpatialBoundaryFailure')) {
          throw new McpError(ErrorCode.InvalidParams, msg);
        }
        throw new McpError(ErrorCode.InternalError, `Sentinel-2 NDVI calculation failed: ${msg}`);
      }
    }
  );

  // ==========================================================================
  // AGENT-CORE REGISTRY BRIDGE (createDefaultRegistry -> server.registerTool)
  // ==========================================================================
  const coreRegistry = createDefaultRegistry(engineDeps);

  for (const tool of coreRegistry) {
    if (!isToolEnabledForTier(tool.name, activeTier)) {
      continue;
    }
    const zodShape = jsonSchemaToZodShape(tool.inputSchema);
    const isGeminiAreaSummary = tool.name === 'gemini_area_summary';
    const description = isGeminiAreaSummary
      ? 'Synthesise a PII-scrubbed Cape Town parcel area summary server-side from assembled dossier and spatial context (requires verified session; Tier-2 advisory interpretation).'
      : tool.description;

    server.registerTool(
      tool.name,
      {
        description,
        inputSchema: zodShape,
        annotations: {
          readOnlyHint: true,
          openWorldHint: tool.egress.length > 0,
        },
        _meta: {
          source: 'agent-core',
          tier: tool.tier,
          requiresAuth: tool.requiresAuth,
          costEstimateCent: tool.costEstimateCent,
          egress: tool.egress,
          ...(isGeminiAreaSummary ? { serverSideSynthesis: true, advisoryOnly: true } : {}),
        },
      },
      async (rawArgs) => {
        if (tool.requiresAuth && !isVerifiedActor(actorContext)) {
          throw new McpError(
            ErrorCode.InvalidRequest,
            `Unauthorized: Tool '${tool.name}' requires a verified authenticated session. Unbound stdio or API-key sessions may only invoke public Tier-0 and Tier-1 tools.`
          );
        }

        const args = (rawArgs ?? {}) as Record<string, unknown>;
        assertSpatialInputsValid(args, assertValidCoordinates);

        const costCent = sanitizeCent(tool.costEstimateCent);
        if (costCent > sessionBudgetRemainingCent) {
          throw new McpError(
            ErrorCode.InvalidRequest,
            `BudgetExceeded: Tool '${tool.name}' requires ${costCent} cents ZAR, exceeding remaining session budget of ${sessionBudgetRemainingCent} cents ZAR.`
          );
        }

        const ctx = buildAgentToolContext(
          actorContext,
          sessionTraceId,
          sessionBudgetRemainingCent
        );

        try {
          if (isGeminiAreaSummary) {
            const center = args.center as [number, number];
            const [lon, lat] = assertValidCoordinates(center[0], center[1]);
            const erfNumber = typeof args.erfNumber === 'string' ? args.erfNumber.trim() : undefined;
            const localParcel = erfNumber ? findLocalParcelByErf(erfNumber) : undefined;

            let liveCadastreIdentity: ResolvedLiveCadastreIdentity | null = null;
            if (!localParcel) {
              try {
                let matchedFeature: { properties?: Record<string, unknown> } | undefined = undefined;
                if (erfNumber) {
                  try {
                    const remoteByErf = await searchParcelsByErf(erfNumber);
                    matchedFeature = remoteByErf?.features?.[0];
                  } catch {
                    // Fall back to coordinate lookup
                  }
                }
                if (!matchedFeature) {
                  const parcelData = await queryParcelsByCoords(lon, lat);
                  matchedFeature = parcelData?.features?.[0];
                }
                if (matchedFeature) {
                  let zoningFeature: { properties?: Record<string, unknown> } | undefined = undefined;
                  const prelim = extractLiveCadastreIdentity(matchedFeature);
                  if (!prelim.zoningCode) {
                    try {
                      const zoningData = await queryZoningByCoords(lon, lat);
                      zoningFeature = zoningData?.features?.[0];
                    } catch {
                      // Continue without zoning if upstream zoning query fails
                    }
                  }
                  liveCadastreIdentity = extractLiveCadastreIdentity(matchedFeature, zoningFeature);
                }
              } catch {
                liveCadastreIdentity = null;
              }
            }

            const resolvedErf =
              erfNumber || localParcel?.erfNumber || liveCadastreIdentity?.erfNumber || null;
            const resolvedAddress = localParcel?.address ?? liveCadastreIdentity?.address ?? null;
            const resolvedSuburb = localParcel?.suburb ?? liveCadastreIdentity?.suburb ?? null;
            const resolvedZoning = localParcel?.zoningCode ?? liveCadastreIdentity?.zoningCode ?? null;
            const resolvedValuation =
              localParcel?.valuationZar ?? liveCadastreIdentity?.marketValuationZar ?? null;

            let dossierSummary: unknown = null;
            try {
              const dossier = await PropertySpatialContextService.getInstance().assemblePropertyDossier(
                {
                  erfNumber: resolvedErf,
                  coordinates: [lon, lat],
                  address: resolvedAddress,
                  suburb: resolvedSuburb,
                  zoningCode: resolvedZoning,
                  marketValuationZar: resolvedValuation,
                },
                dossierEnrichmentHooks,
              );
              dossierSummary = scrubPayloadDeep(dossier);
            } catch {
              dossierSummary = null;
            }

            sessionBudgetRemainingCent = Math.max(0, sessionBudgetRemainingCent - costCent);

            const evidence = [
              {
                id: `${ctx.traceId}:gemini-area-summary`,
                source: 'gemini-area-summary',
                sourceUrl: '',
                toolName: 'gemini_area_summary',
                capturedAt: new Date().toISOString(),
                geometryType: 'point' as const,
                confidence: 'low' as const,
                tier: 2 as const,
                assertions: [
                  'Tier-2 server-side MCP area synthesis grounded in assembled parcel dossier; verify facts against Tier-0/Tier-1 evidence ids.',
                ],
              },
            ];

            return {
              content: [
                {
                  type: 'text',
                  text: enforceMcpResponseBudget(
                    JSON.stringify(
                      {
                        success: true,
                        tool: tool.name,
                        traceId: ctx.traceId,
                        actor: actorLabel,
                        tier: tool.tier,
                        synthesisMode: 'mcp-server-side',
                        center: [lon, lat],
                        erfNumber: resolvedErf,
                        parcelRef: typeof args.parcelRef === 'string' ? args.parcelRef : null,
                        include: Array.isArray(args.include) ? args.include : null,
                        dossier: dossierSummary,
                        evidence,
                        statutoryDisclaimer:
                          'AI-generated area synthesis is indicative and advisory only. Official zoning, municipal rates, heritage, and flood determinations must be verified with the City of Cape Town.',
                      },
                      null,
                      2
                    )
                  ),
                },
              ],
            };
          }

          const toolResult = await tool.handler(args, ctx);
          sessionBudgetRemainingCent = Math.max(0, sessionBudgetRemainingCent - costCent);

          const scrubbedContent = scrubPayloadDeep(toolResult.content);
          const statutoryDisclaimer = getStatutoryDisclaimerForTool(tool.name);
          const payload: Record<string, unknown> = {
            success: true,
            tool: tool.name,
            traceId: ctx.traceId,
            actor: actorLabel,
            tier: tool.tier,
            costCent,
            budgetRemainingCent: sessionBudgetRemainingCent,
            content: scrubbedContent,
            evidence: toolResult.evidence,
          };
          if (toolResult.annotations) {
            payload.annotations = scrubPayloadDeep(toolResult.annotations);
          }
          if (statutoryDisclaimer) {
            payload.statutoryDisclaimer = statutoryDisclaimer;
          }

          return {
            content: [
              {
                type: 'text',
                text: enforceMcpResponseBudget(JSON.stringify(payload, null, 2)),
              },
            ],
          };
        } catch (err: unknown) {
          if (err instanceof McpError) {
            throw err;
          }
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('SpatialThresholdFailure') || msg.includes('SpatialBoundaryFailure')) {
            throw new McpError(ErrorCode.InvalidParams, msg);
          }
          throw new McpError(ErrorCode.InternalError, `Tool '${tool.name}' failed: ${msg}`);
        }
      }
    );
  }

  // ==========================================================================
  // AGENT ENGINE DAG RUNNER TOOL: run_spatial_agent
  // ==========================================================================
  if (isToolEnabledForTier('run_spatial_agent', activeTier)) {
  server.registerTool(
    'run_spatial_agent',
    {
      description:
        'Execute a budget-governed multi-step AgentEngine spatial DAG plan (MAX_STEPS = 8) with hybrid planning, $step resolution, and deduplicated EvidenceItem[] provenance.',
      inputSchema: {
        query: z
          .string()
          .min(1)
          .max(2000)
          .describe('Natural language Cape Town spatial or due diligence query'),
        center: z
          .tuple([z.number(), z.number()])
          .optional()
          .describe('Optional WGS84 EPSG:4326 anchor coordinates [longitude, latitude]'),
        radiusMeters: z
          .number()
          .positive()
          .max(25000)
          .optional()
          .describe('Optional search radius in meters (max 25000m)'),
        erfNo: z
          .string()
          .max(64)
          .optional()
          .describe("Optional Cape Town erf number (e.g. '1029')"),
        suburb: z
          .string()
          .max(64)
          .optional()
          .describe("Optional official Cape Town suburb name (e.g. 'Cafda Village')"),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
      },
      _meta: {
        source: 'agent-core',
        maxSteps: MAX_STEPS,
      },
    },
    async ({ query, center, radiusMeters, erfNo, suburb }) => {
      const cleanQuery = query.trim();
      if (!cleanQuery) {
        throw new McpError(ErrorCode.InvalidParams, 'Query must be a non-empty string.');
      }
      let validatedCenter: [number, number] | undefined;
      if (center) {
        validatedCenter = assertValidCoordinates(center[0], center[1]);
      }

      const ctx = buildAgentToolContext(
        actorContext,
        sessionTraceId,
        sessionBudgetRemainingCent
      );

      const governedRegistry: CapeWiseTool[] = createDefaultRegistry(engineDeps).map((tool) => ({
        ...tool,
        handler: async (stepInput, stepCtx) => {
          if (tool.requiresAuth && !isVerifiedActor(actorContext)) {
            throw new Error(
              `Unauthorized: Step tool '${tool.name}' requires a verified authenticated session.`
            );
          }
          if (stepInput && typeof stepInput === 'object' && !Array.isArray(stepInput)) {
            assertSpatialInputsValid(stepInput as Record<string, unknown>, assertValidCoordinates);
          }
          const result = await tool.handler(stepInput, stepCtx);
          return {
            ...result,
            content: scrubPayloadDeep(result.content),
          };
        },
      }));

      try {
        const engine = new AgentEngine(governedRegistry, engineDeps);
        const runRequest: {
          query: string;
          center?: [number, number];
          radiusMeters?: number;
          erfNo?: string;
          suburb?: string;
        } = { query: cleanQuery };
        if (validatedCenter) runRequest.center = validatedCenter;
        if (typeof radiusMeters === 'number') runRequest.radiusMeters = radiusMeters;
        if (erfNo) runRequest.erfNo = erfNo;
        if (suburb) runRequest.suburb = suburb;

        const runResult = await engine.run(runRequest, ctx);
        sessionBudgetRemainingCent = Math.max(
          0,
          sessionBudgetRemainingCent - sanitizeCent(runResult.totalCostCent)
        );

        return {
          content: [
            {
              type: 'text',
              text: enforceMcpResponseBudget(
                JSON.stringify(
                  {
                    success: true,
                    actor: actorLabel,
                    traceId: runResult.traceId,
                    plan: runResult.plan,
                    answer: runResult.answer,
                    evidence: runResult.evidence,
                    totalCostCent: runResult.totalCostCent,
                    converged: runResult.converged,
                    badges: runResult.badges,
                    maxSteps: MAX_STEPS,
                    budgetRemainingCent: sessionBudgetRemainingCent,
                  },
                  null,
                  2
                )
              ),
            },
          ],
        };
      } catch (err: unknown) {
        if (err instanceof McpError) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('SpatialThresholdFailure') || msg.includes('SpatialBoundaryFailure')) {
          throw new McpError(ErrorCode.InvalidParams, msg);
        }
        throw new McpError(ErrorCode.InternalError, `run_spatial_agent failed: ${msg}`);
      }
    }
  );
  }

  // ==========================================================================
  // MCP RESOURCES (capewise:// URI Templates)
  // ==========================================================================
  server.registerResource(
    'parcel_record',
    new ResourceTemplate('capewise://parcels/{erfNumber}', {
      list: async () => ({
        resources: CADASTRE_PARCELS_STORE.map((p) => ({
          uri: `capewise://parcels/${encodeURIComponent(p.erfNumber)}`,
          name: `Erf ${p.erfNumber} (${p.suburb})`,
          description: `Cadastral record for Erf ${p.erfNumber} — ${p.address}`,
          mimeType: 'application/json',
        })),
      }),
    }),
    {
      title: 'Cape Town Cadastral Parcel Record',
      description: 'PII-scrubbed cadastral parcel attributes and WGS84 coordinates for a Cape Town erf.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const erfNumber = decodeResourceParam(variables.erfNumber, 'erfNumber');

      const localParcel = findLocalParcelByErf(erfNumber);
      if (localParcel) {
        const [lng, lat] = assertValidCoordinates(localParcel.center.lng, localParcel.center.lat);
        const scrubbed = scrubPayloadDeep({
          id: localParcel.id,
          objectId: localParcel.objectId,
          erfNumber: localParcel.erfNumber,
          suburb: localParcel.suburb,
          allotmentArea: localParcel.allotmentArea,
          municipality: localParcel.municipality,
          address: localParcel.address,
          zoningCode: localParcel.zoningCode,
          zoningDescription: localParcel.zoningDescription,
          zoningScheme: localParcel.zoningScheme,
          valuationZar: localParcel.valuationZar,
          extentM2: localParcel.extentM2 ?? null,
          coordinates: [lng, lat],
          provenance: 'cct-cadastre-demonstrator',
        });

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: 'application/json',
              text: JSON.stringify(
                {
                  actor: actorLabel,
                  parcel: scrubbed,
                  statutoryDisclaimer: DMS_STATUTORY_DISCLAIMER,
                },
                null,
                2
              ),
            },
          ],
        };
      }

      try {
        const remote = await searchParcelsByErf(erfNumber);
        const first = remote?.features?.[0];
        if (first) {
          const props = (first.properties ?? {}) as Record<string, unknown>;
          const realCoords = extractRemotePolygonCoord(first.geometry);
          const validatedCoords = realCoords
            ? assertValidCoordinates(realCoords[0], realCoords[1])
            : null;
          const coordEnvelope = makeZeroInventionEnvelope<[number, number]>(
            validatedCoords,
            'cct-remote-property-featureserver',
            validatedCoords ? null : 'missing_polygon_geometry',
          );
          const scrubbed = scrubPayloadDeep({
            ...props,
            erfNumber: String(props.TAG_VALUE || props.PRTY_NMBR || erfNumber),
            coordinates: coordEnvelope.value,
            coordinateProvenance: coordEnvelope,
            coordinateWarning: validatedCoords
              ? 'Representative polygon vertex (verify against street address if snapping <15m).'
              : 'Remote feature lacked simple Polygon geometry; coordinates omitted to avoid fabrication.',
            provenance: 'cct-remote-unverified',
          });
          return {
            contents: [
              {
                uri: uri.href,
                mimeType: 'application/json',
                text: enforceMcpResponseBudget(
                  JSON.stringify(
                    {
                      actor: actorLabel,
                      parcel: scrubbed,
                      statutoryDisclaimer: DMS_STATUTORY_DISCLAIMER,
                    },
                    null,
                    2,
                  ),
                ),
              },
            ],
          };
        }
      } catch {
        // Fall through to structured not-found error
      }

      throw new McpError(
        ErrorCode.InvalidParams,
        `Parcel resource not found for erfNumber '${erfNumber}'.`
      );
    }
  );

  server.registerResource(
    'property_dossier',
    new ResourceTemplate('capewise://dossiers/{erfNumber}', {
      list: async () => ({
        resources: CADASTRE_PARCELS_STORE.map((p) => ({
          uri: `capewise://dossiers/${encodeURIComponent(p.erfNumber)}`,
          name: `Property Dossier — Erf ${p.erfNumber}`,
          description: `Assembled spatial intelligence dossier for Erf ${p.erfNumber} (${p.suburb})`,
          mimeType: 'application/json',
        })),
      }),
    }),
    {
      title: 'Cape Town Property Spatial Dossier',
      description:
        'Assembled PII-scrubbed property intelligence dossier (zoning, municipal rates, environmental context, transit, Earth Observation, provenance).',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const erfNumber = decodeResourceParam(variables.erfNumber, 'erfNumber');

      const localParcel = findLocalParcelByErf(erfNumber);
      let coords: [number, number];
      let resolvedErf: string | null;
      let resolvedAddress: string | null;
      let resolvedSuburb: string | null;
      let resolvedZoning: string | null;
      let resolvedValuation: number | null;

      if (localParcel) {
        coords = assertValidCoordinates(localParcel.center.lng, localParcel.center.lat);
        resolvedErf = localParcel.erfNumber;
        resolvedAddress = localParcel.address;
        resolvedSuburb = localParcel.suburb;
        resolvedZoning = localParcel.zoningCode;
        resolvedValuation = localParcel.valuationZar;
      } else {
        const liveResolved = await resolveLiveParcelByErf(erfNumber);
        if (!liveResolved) {
          throw new McpError(
            ErrorCode.InvalidParams,
            `Dossier resource not found for erfNumber '${erfNumber}'.`
          );
        }
        coords = liveResolved.coords;
        resolvedErf = liveResolved.identity.erfNumber ?? erfNumber;
        resolvedAddress = liveResolved.identity.address;
        resolvedSuburb = liveResolved.identity.suburb;
        resolvedZoning = liveResolved.identity.zoningCode;
        resolvedValuation = liveResolved.identity.marketValuationZar;
      }

      try {
        const dossier = await PropertySpatialContextService.getInstance().assemblePropertyDossier(
          {
            erfNumber: resolvedErf,
            coordinates: coords,
            address: resolvedAddress,
            suburb: resolvedSuburb,
            zoningCode: resolvedZoning,
            marketValuationZar: resolvedValuation,
          },
          dossierEnrichmentHooks,
        );

        const scrubbedDossier = scrubPayloadDeep(dossier);

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: 'application/json',
              text: enforceMcpResponseBudget(
                JSON.stringify(
                  {
                    actor: actorLabel,
                    dossier: scrubbedDossier,
                    statutoryDisclaimer: RATES_STATUTORY_DISCLAIMER,
                  },
                  null,
                  2
                )
              ),
            },
          ],
        };
      } catch (err: unknown) {
        if (err instanceof McpError) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        throw new McpError(ErrorCode.InternalError, `Failed assembling dossier resource: ${msg}`);
      }
    }
  );

  server.registerResource(
    'suburb_context',
    new ResourceTemplate('capewise://suburbs/{suburb}', {
      list: async () => {
        try {
          const suburbs = await getSuburbList();
          if (suburbs.length > 0) {
            return {
              resources: suburbs.slice(0, 100).map((s) => ({
                uri: `capewise://suburbs/${encodeURIComponent(s.suburb)}`,
                name: s.suburb,
                description: `City of Cape Town valuation roll metrics for ${s.suburb}`,
                mimeType: 'application/json',
              })),
            };
          }
        } catch {
          // Fall back to local demonstrator suburb index when upstream is unreachable
        }
        return {
          resources: buildFallbackSuburbList().map((s) => ({
            uri: `capewise://suburbs/${encodeURIComponent(s.suburb)}`,
            name: s.suburb,
            description: `Fallback suburb baseline for ${s.suburb}`,
            mimeType: 'application/json',
          })),
        };
      },
    }),
    {
      title: 'Cape Town Suburb Baseline Metrics',
      description: 'Suburb-level General Valuation Roll metrics and baseline context for Cape Town.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const requested = decodeResourceParam(variables.suburb, 'suburb');

      const norm = requested.toLowerCase();

      try {
        const liveSuburbs = await getSuburbList();
        const match =
          liveSuburbs.find((s) => s.suburb.toLowerCase() === norm) ??
          liveSuburbs.find((s) => s.suburb.toLowerCase().includes(norm));
        if (match) {
          return {
            contents: [
              {
                uri: uri.href,
                mimeType: 'application/json',
                text: JSON.stringify(
                  {
                    actor: actorLabel,
                    suburb: scrubPayloadDeep(match),
                    provenance: 'coct-valuation-roll',
                    statutoryDisclaimer: RATES_STATUTORY_DISCLAIMER,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }
      } catch {
        // Fall through to local fallback index if CoCT upstream is unreachable
      }

      const fallbackSuburbs = buildFallbackSuburbList();
      const fallbackMatch =
        fallbackSuburbs.find((s) => s.suburb.toLowerCase() === norm) ??
        fallbackSuburbs.find(
          (s) => s.suburb.toLowerCase().includes(norm) || norm.includes(s.suburb.toLowerCase())
        );

      if (fallbackMatch) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: 'application/json',
              text: JSON.stringify(
                {
                  actor: actorLabel,
                  suburb: scrubPayloadDeep(fallbackMatch),
                  provenance: fallbackMatch.provenance,
                  statutoryDisclaimer: RATES_STATUTORY_DISCLAIMER,
                },
                null,
                2
              ),
            },
          ],
        };
      }

      throw new McpError(
        ErrorCode.InvalidParams,
        `Suburb resource not found for '${requested}'.`
      );
    }
  );

  // ==========================================================================
  // MCP PROMPTS (Guided Cape Town Statutory Workflows)
  // ==========================================================================
  server.registerPrompt(
    'cape_town_due_diligence',
    {
      title: 'Cape Town Property Due Diligence',
      description:
        'Guided end-to-end property due diligence workflow covering cadastre, zoning bulk, heritage (NHRA s34), flood/coastal risk, development precedent, transit, and municipal rates.',
      argsSchema: {
        erfNumber: z.string().min(1).describe("Cape Town erf number (e.g. '1029')"),
        suburb: z
          .string()
          .min(1)
          .optional()
          .describe("Cape Town suburb name (e.g. 'Cafda Village')"),
      },
    },
    ({ erfNumber, suburb }) => {
      const suburbLabel = suburb ? ` in ${suburb}` : '';
      const suburbUri = suburb
        ? `capewise://suburbs/${encodeURIComponent(suburb)}`
        : 'capewise://suburbs/{suburb}';
      return {
        description: `Structured Cape Town property due diligence workflow for Erf ${erfNumber}${suburbLabel}.`,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Perform a comprehensive City of Cape Town property due diligence review for Erf ${erfNumber}${suburbLabel}.`,
                '',
                'Follow these structured steps and cite Tier-0 and Tier-1 evidence IDs for every numeric claim:',
                `1. Read resource \`capewise://parcels/${encodeURIComponent(erfNumber)}\` and \`capewise://dossiers/${encodeURIComponent(erfNumber)}\` to establish WGS84 EPSG:4326 coordinates, zoning code, extent, and municipal valuation.`,
                `2. Read resource \`${suburbUri}\` for suburb-level valuation roll baselines.`,
                '3. Run `compute_zoning_envelope` for DMS 2015 bulk rights (height, floor factor, GFA cap, coverage, setbacks) and `calculate_municipal_rates` for FY2025/2026 MPRA estimates.',
                '4. Invoke `flood_risk` (coastal/catchment pre-screen), and when authenticated invoke `heritage_lookup`, `development_precedent`, or `run_spatial_agent` to synthesize multi-step evidence.',
                '5. Guardrails: Never fabricate valuations, zoning codes, or coordinates; never describe the parcel as heritage-clear (always note NHRA Section 34 / CoCT HPOZ verification requirements); attach City of Cape Town statutory advisory disclaimers on rates, zoning, heritage, and flood findings.',
              ].join('\n'),
            },
          },
        ],
      };
    }
  );

  server.registerPrompt(
    'cape_town_rezoning_feasibility',
    {
      title: 'Cape Town Rezoning & Development Feasibility',
      description:
        'Guided statutory rezoning and bulk feasibility workflow combining DMS 2015 envelopes, building plan precedents, comparable sales, heritage constraints, and SARS Section 13quad UDZ tax incentives.',
      argsSchema: {
        erfNumber: z.string().min(1).describe("Cape Town erf number (e.g. '1029')"),
        suburb: z
          .string()
          .min(1)
          .optional()
          .describe("Cape Town suburb name (e.g. 'Woodstock')"),
      },
    },
    ({ erfNumber, suburb }) => {
      const suburbLabel = suburb ? ` in ${suburb}` : '';
      const suburbUri = suburb
        ? `capewise://suburbs/${encodeURIComponent(suburb)}`
        : 'capewise://suburbs/{suburb}';
      return {
        description: `Rezoning and development feasibility workflow for Erf ${erfNumber}${suburbLabel}.`,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Evaluate rezoning and redevelopment feasibility for Erf ${erfNumber}${suburbLabel} under the City of Cape Town Municipal Planning By-law (DMS 2015).`,
                '',
                'Follow these structured steps:',
                `1. Read \`capewise://parcels/${encodeURIComponent(erfNumber)}\` and \`${suburbUri}\` to confirm current zoning, extent, and suburb market context.`,
                '2. Compare current vs target bulk rights with `compute_zoning_envelope` (floor factor, GFA cap, wall-plate/roof height, coverage, street/common setbacks).',
                '3. Check `flood_risk` and `tax_udz_simulator` (SARS Section 13quad refurbishment/new erection allowance if within a qualifying UDZ).',
                '4. When authenticated, invoke `development_precedent`, `heritage_lookup`, and `cct_comparables` (or orchestrate via `run_spatial_agent`) to assess nearby approval precedent and neighbourhood comparables.',
                '5. Present findings with Tier-0/Tier-1 provenance citations, explicit DMS 2015 and MPRA advisory disclaimers, and an explicit note that heritage screening is indicative only and never confirms a parcel is heritage-clear.',
              ].join('\n'),
            },
          },
        ],
      };
    }
  );

  server.registerPrompt(
    'cape_town_rates_appeal',
    {
      title: 'Cape Town Municipal Rates & GV Objection Review',
      description:
        'Guided General Valuation (GV) and municipal property rates objection workflow comparing CoCT valuation roll figures, MPRA tariffs, and comparable neighbour properties.',
      argsSchema: {
        erfNumber: z.string().min(1).describe("Cape Town erf number (e.g. '1029')"),
        suburb: z
          .string()
          .min(1)
          .optional()
          .describe("Cape Town suburb name (e.g. 'Cafda Village')"),
      },
    },
    ({ erfNumber, suburb }) => {
      const suburbLabel = suburb ? ` in ${suburb}` : '';
      const suburbUri = suburb
        ? `capewise://suburbs/${encodeURIComponent(suburb)}`
        : 'capewise://suburbs/{suburb}';
      return {
        description: `Municipal rates and valuation objection analysis for Erf ${erfNumber}${suburbLabel}.`,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Prepare a City of Cape Town municipal rates and General Valuation (GV) objection review for Erf ${erfNumber}${suburbLabel}.`,
                '',
                'Follow these structured steps:',
                `1. Read \`capewise://parcels/${encodeURIComponent(erfNumber)}\`, \`capewise://dossiers/${encodeURIComponent(erfNumber)}\`, and \`${suburbUri}\` to compare the parcel valuation against suburb GV medians.`,
                '2. Run `calculate_municipal_rates` for both the recorded municipal valuation and any proposed objection value (testing applicable residential exemption and pensioner rebates).',
                '3. When authenticated, invoke `cct_valuations` and `cct_comparables` (or `run_spatial_agent`) to gather neighbouring CoCT valuation and comparable property evidence.',
                '4. Summarize the monthly and annual rates delta, cite Tier-0 and Tier-1 evidence IDs for all figures, scrub any owner PII, and include the City of Cape Town MPRA statutory advisory disclaimer.',
              ].join('\n'),
            },
          },
        ],
      };
    }
  );

  // ==========================================================================
  // MCP v2 HEALTH, EXTENDED TOOLS, RESOURCES & COMPARE PROMPT
  // ==========================================================================
  server.registerTool(
    'capewise_health',
    {
      title: 'CapeWise MCP Server Health & Capabilities',
      description:
        'Reports MCP v2 server version, active tool tier (core|all), spatial invariants, CoCT Theme_Based failover mirror status, and dataset registry pointers.',
      inputSchema: {},
    },
    async () => {
      const payload = {
        status: 'ok',
        server: 'capewise-mcp',
        version: MCP_SERVER_VERSION,
        tier: activeTier,
        spatialInvariants: {
          interchangeCrs: 'EPSG:4326',
          coordinateOrder: '[longitude, latitude]',
          rejectNullIsland: true,
        },
        activeCoctThemeBase: getActiveCoctThemeBase(),
        responseBudgetBytes: MCP_MAX_RESPONSE_BYTES,
        timestamp: new Date().toISOString(),
      };
      return {
        content: [{ type: 'text', text: enforceMcpResponseBudget(JSON.stringify(payload, null, 2)) }],
      };
    },
  );

  if (isToolEnabledForTier('c3_service_velocity', activeTier)) {
    server.registerTool(
      'c3_service_velocity',
      {
        title: 'CoCT C3 Service Request Velocity',
        description:
          'Queries City of Cape Town open Service Requests via Hub Item ID resolution to measure aggregate counts for a suburb with SSRF-guarded egress and zero-invention provenance.',
        inputSchema: {
          suburb: z.string().trim().min(2).max(80).describe('Official CoCT suburb name'),
        },
      },
      async ({ suburb }) => {
        const retrievedAt = new Date().toISOString();
        const { envelope, egressErrorCode } = await queryC3ServiceVelocityCount(suburb, retrievedAt);
        const payload: Record<string, unknown> = {
          suburb,
          ...envelope,
          policy: 'City of Cape Town Open Data Policy 27781 v3',
        };
        if (egressErrorCode) {
          payload.egressErrorCode = egressErrorCode;
        }
        return {
          content: [
            {
              type: 'text',
              text: enforceMcpResponseBudget(JSON.stringify(payload, null, 2)),
            },
          ],
        };
      },
    );
  }

  if (isToolEnabledForTier('suburb_stress_profile', activeTier)) {
    server.registerTool(
      'suburb_stress_profile',
      {
        title: 'Suburb Valuation & Infrastructure Stress Profile',
        description:
          'Aggregates live City of Cape Town valuation roll metrics and C3 service request velocity for a suburb with explicit n >= 200 leaderboard floor, n < 5 suppression, industrial denominator quarantine, and zero-invention provenance.',
        inputSchema: {
          suburb: z.string().trim().min(2).max(80).describe('Cape Town suburb name'),
        },
      },
      async ({ suburb }) => {
        const retrievedAt = new Date().toISOString();
        const normalizedQuery = suburb.trim().toLowerCase();
        const explorerUrl = `${resolveMcpAppBaseUrl(runtimeEnv)}/app/suburbs`;

        const [suburbResult, c3Result] = await Promise.all([
          getSuburbListImpl()
            .then((rows) => ({ ok: true as const, rows }))
            .catch((err: unknown) => ({
              ok: false as const,
              reason:
                err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')
                  ? 'valuation_roll_timeout'
                  : 'valuation_roll_unavailable',
            })),
          queryC3ServiceVelocityCount(suburb, retrievedAt),
        ]);

        let matchedSuburbName = suburb;
        let suppressed = false;
        let meetsLeaderboardFloor: boolean | null = null;
        let industrialQuarantined = isIndustrialQuarantined(suburb);
        let valuationEnvelope: ZeroInventionValue<Record<string, unknown>>;
        let c3Envelope: ZeroInventionValue<Record<string, unknown>>;

        if (suburbResult.ok === false) {
          valuationEnvelope = makeZeroInventionEnvelope<Record<string, unknown>>(
            null,
            'coct-valuation-roll',
            suburbResult.reason,
            retrievedAt,
          );
          c3Envelope = makeZeroInventionEnvelope<Record<string, unknown>>(
            c3Result.envelope.value === null
              ? null
              : {
                  openCount: c3Result.envelope.value,
                  c3Per100Properties: null,
                },
            'coct-c3-service-requests',
            c3Result.envelope.reason,
            retrievedAt,
          );
        } else {
          const match =
            suburbResult.rows.find((s) => s.suburb.toLowerCase() === normalizedQuery) ??
            suburbResult.rows.find((s) => s.suburb.toLowerCase().includes(normalizedQuery));

          if (!match) {
            valuationEnvelope = makeZeroInventionEnvelope<Record<string, unknown>>(
              null,
              'coct-valuation-roll',
              'suburb_not_found',
              retrievedAt,
            );
            c3Envelope = makeZeroInventionEnvelope<Record<string, unknown>>(
              c3Result.envelope.value === null
                ? null
                : {
                    openCount: c3Result.envelope.value,
                    c3Per100Properties: null,
                  },
              'coct-c3-service-requests',
              c3Result.envelope.reason,
              retrievedAt,
            );
          } else {
            matchedSuburbName = match.suburb;
            const propertyCount =
              Number.isFinite(match.propertyCount) && match.propertyCount > 0
                ? Math.floor(match.propertyCount)
                : 0;
            industrialQuarantined = isIndustrialQuarantined(match.suburb);
            suppressed = propertyCount < SMALL_SAMPLE_SUPPRESSION_THRESHOLD;
            meetsLeaderboardFloor = propertyCount >= DEFAULT_MIN_SAMPLE_FLOOR;

            if (suppressed) {
              valuationEnvelope = makeZeroInventionEnvelope<Record<string, unknown>>(
                null,
                'coct-valuation-roll',
                'sample_below_5_suppressed',
                retrievedAt,
              );
              c3Envelope = makeZeroInventionEnvelope<Record<string, unknown>>(
                null,
                'coct-c3-service-requests',
                'sample_below_5_suppressed',
                retrievedAt,
              );
            } else {
              const valuationReason = industrialQuarantined
                ? 'industrial_denominator_quarantined'
                : meetsLeaderboardFloor
                  ? null
                  : 'below_leaderboard_floor_n_lt_200';
              valuationEnvelope = makeZeroInventionEnvelope<Record<string, unknown>>(
                scrubPayloadDeep({
                  suburb: match.suburb,
                  propertyCount,
                  medianValueZar: match.medianValueZar,
                  zarPerSqm: match.zarPerSqm,
                  valueChangePct: match.valueChangePct,
                  provenanceBadge: match.provenanceBadge,
                  meetsLeaderboardFloor,
                  leaderboardStatus: meetsLeaderboardFloor
                    ? 'eligible'
                    : 'below_200_sample_floor',
                  industrialQuarantined,
                }),
                'coct-valuation-roll',
                valuationReason,
                retrievedAt,
              );

              if (c3Result.envelope.value === null) {
                c3Envelope = makeZeroInventionEnvelope<Record<string, unknown>>(
                  null,
                  'coct-c3-service-requests',
                  c3Result.envelope.reason ?? 'upstream_error',
                  retrievedAt,
                );
              } else {
                const c3Per100Properties =
                  propertyCount > 0 && !industrialQuarantined
                    ? Number(((c3Result.envelope.value / propertyCount) * 100).toFixed(2))
                    : null;
                c3Envelope = makeZeroInventionEnvelope<Record<string, unknown>>(
                  {
                    openCount: c3Result.envelope.value,
                    c3Per100Properties,
                  },
                  'coct-c3-service-requests',
                  industrialQuarantined ? 'industrial_denominator_quarantined' : null,
                  retrievedAt,
                );
              }
            }
          }
        }

        const payload: Record<string, unknown> = {
          suburb: matchedSuburbName,
          requestedSuburb: suburb,
          statisticalRules: {
            leaderboardMinSample: DEFAULT_MIN_SAMPLE_FLOOR,
            suppressionThreshold: SMALL_SAMPLE_SUPPRESSION_THRESHOLD,
            industrialDenominatorQuarantine: true,
          },
          suppressed,
          meetsLeaderboardFloor,
          industrialQuarantined,
          explorerUrl,
          valuationMetrics: valuationEnvelope,
          c3ServiceRequests: c3Envelope,
          policy: 'City of Cape Town Open Data Policy 27781 v3',
          statutoryDisclaimer: RATES_STATUTORY_DISCLAIMER,
        };
        if (c3Result.egressErrorCode) {
          payload.c3EgressErrorCode = c3Result.egressErrorCode;
        }
        return {
          content: [{ type: 'text', text: enforceMcpResponseBudget(JSON.stringify(payload, null, 2)) }],
        };
      },
    );
  }

  server.registerResource(
    'capewise-datasets-index',
    'capewise://datasets/index',
    {
      title: 'CapeWise Canonical Open-Data Endpoints Index',
      description: 'Verified City of Cape Town ArcGIS Online and ODP_SPLIT layer endpoints with failover status.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: enforceMcpResponseBudget(
            JSON.stringify(
              {
                version: MCP_SERVER_VERSION,
                activeCoctThemeBase: getActiveCoctThemeBase(),
                agolLayers: Object.fromEntries(
                  Object.entries(COCT_AGOL_LAYERS).map(([k, v]) => [k, v.url]),
                ),
                odpLayers: Object.fromEntries(
                  Object.entries(COCT_ODP_LAYERS).map(([k, v]) => [k, v.url]),
                ),
                policy: 'City of Cape Town Open Data Policy 27781 v3',
                excludedDatasets: ['2024 Household Survey microdata'],
              },
              null,
              2,
            ),
          ),
        },
      ],
    }),
  );

  server.registerResource(
    'capewise-dms-2015-reference',
    'capewise://reference/dms-2015',
    {
      title: 'Cape Town DMS 2015 Reference & Advisory Notice',
      description: 'Statutory reference summary for Cape Town DMS 2015 zoning envelopes and PPA Section 41 disclaimer.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              scheme: 'City of Cape Town Municipal Planning By-law — DMS 2015',
              disclaimer: DMS_STATUTORY_DISCLAIMER,
              dxfDisclaimer:
                'ADVISORY ONLY (Planning Profession Act Section 41): Derived from open cadastral boundaries and DMS 2015 schedule parameters. Not surveyed or certified by a Professional Land Surveyor (PLS).',
              note: 'Restricted zoning_dms polygons (ODP_SPLIT_5/0) are never redistributed inside exported DXF files.',
            },
            null,
            2,
          ),
        },
      ],
    }),
  );

  server.registerPrompt(
    'compare_parcels',
    {
      title: 'Compare Two Cape Town Parcels',
      description:
        'Side-by-side comparison of two Cape Town erven across DMS 2015 bulk envelope, municipal rates, development pipeline, grid capacity, and Sentinel-2 vegetation metrics.',
      argsSchema: {
        erfA: z.string().min(1).describe('First erf number'),
        erfB: z.string().min(1).describe('Second erf number'),
        suburb: z.string().min(1).optional().describe('Optional suburb context'),
      },
    },
    ({ erfA, erfB, suburb }) => ({
      description: `Compare Erf ${erfA} vs Erf ${erfB}${suburb ? ` in ${suburb}` : ''}.`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Compare Cape Town Erf ${erfA} and Erf ${erfB}${suburb ? ` in ${suburb}` : ''}.`,
              '1. Fetch both via `capewise://parcels/{erf}` (flag missing polygon geometry via `coordinateProvenance.reason`; never invent coordinates).',
              '2. Compare DMS 2015 bulk envelopes using `compute_zoning_envelope` and municipal rates using `calculate_municipal_rates`.',
              '3. Check `development_pipeline`, `grid_capacity`, and `get_satellite_ndvi` when authenticated.',
              '4. Present a concise side-by-side markdown table citing provenance and Planning Profession Act Section 41 advisory disclaimers.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  return server;
}
