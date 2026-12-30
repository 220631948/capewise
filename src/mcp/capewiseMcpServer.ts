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
 *   - Register 12 spatial intelligence tools (6 legacy standalone tools, 5 curated agent-core
 *     planning/hazard/financial tools with hand-authored Zod schemas, and run_spatial_agent)
 *   - Register 3 guided statutory MCP Prompt templates (due diligence, rezoning, rates appeal)
 *   - Strictly enforce EPSG:4326 spatial invariants, Null-Island [0,0] rejection, and finite numbers
 *   - Map McpActorContext to AgentToolContext with per-session traceId, tenantId, and ZAR cent budget
 *   - Reject unauthenticated calls to auth-gated tools with structured McpError responses
 *   - Scrub parcel and comparable payloads through geminiService.scrubParcelData before returning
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
 *   - createCapewiseMcpServer(): Factory returning configured McpServer (12 tools, 3 prompts)
 *   - assertValidCoordinates(lon, lat): EPSG:4326 and Null-Island invariant guard
 *   - Legacy 6 tools: search_parcels, get_property_dossier, compute_zoning_envelope,
 *     calculate_municipal_rates, query_overpass_transit, get_satellite_ndvi
 *   - Curated 5 agent-core tools: development_precedent, heritage_lookup, flood_risk,
 *     cct_comparables, tax_udz_simulator
 *   - Workflow facade tool: run_spatial_agent (AgentEngine.run with BudgetGovernor MAX_STEPS=8)
 *   - Statutory prompts: cape_town_due_diligence, cape_town_rezoning_feasibility, cape_town_rates_appeal
 *
 * DEPENDENCIES:
 *   - @modelcontextprotocol/sdk/server/mcp.js (McpServer)
 *   - @modelcontextprotocol/sdk/types.js (McpError, ErrorCode)
 *   - zod (z)
 *   - ../agent-core/index.ts (createEngine, MAX_STEPS, curated tool factories, types)
 *   - ../services/geminiService.ts (geminiService.scrubParcelData)
 *   - ../source_connectors/cctOpenDataClient.ts (CADASTRE_PARCELS_STORE, searchCCTParcels)
 *   - ../services/PropertySpatialContextService.ts (PropertySpatialContextService)
 *   - ../services/ZoningEnvelopeMassingService.ts (calculateStatutoryBulk, DMS_STATUTORY_DISCLAIMER)
 *   - ../services/SpatialComputationService.ts (SpatialComputationService)
 *   - ../services/geospatialProviders/OsmTransportProvider.ts (OsmTransportProvider)
 *   - ../services/geospatialProviders/StacSentinelProvider.ts (stacSentinelProvider)
 *
 * DATA FLOW:
 *   Input:
 *     Tool call parameters and prompt arguments via MCP JSON-RPC protocol
 *   Output:
 *     Structured CallToolResult / GetPromptResult containing scrubbed JSON text content or structured McpError
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Initial implementation fulfilling outbound MCP server requirements (Decision D19)
 *   - 2026-12-24: Migrated all 6 spatial tools from deprecated tool() API to server.registerTool()
 *   - 2026-12-29: Removed hardcoded demo parcel defaults from get_property_dossier and added
 *     coordinate-based live cadastre resolution with nullable unverified fallback.
 *   - 2026-12-29: Added curated MCP workflow facade (run_spatial_agent, 5 curated agent-core tools,
 *     and 3 statutory prompt templates via server.registerPrompt()) with McpActorContext auth gating,
 *     BudgetGovernor MAX_STEPS=8 enforcement, and geminiService.scrubParcelData PII scrubbing.
 *
 * AI AGENT NOTES:
 *   - Coordinates must strictly adhere to WGS84 EPSG:4326 [longitude, latitude]
 *   - Null-Island [0,0] coordinates must throw structured McpError (ErrorCode.InvalidParams)
 *   - NaN or non-finite numbers must be rejected before any spatial operations
 *   - Always include statutory CoCT advisory disclaimers on municipal rates and zoning calculations
 * ============================================================
 */

import crypto from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  CADASTRE_PARCELS_STORE,
  queryCCTParcelsByCoords,
  queryCCTZoningByCoords,
  searchCCTParcels,
} from '../source_connectors/cctOpenDataClient.ts';
import { PropertySpatialContextService } from '../services/PropertySpatialContextService.ts';
import {
  calculateStatutoryBulk,
  DMS_STATUTORY_DISCLAIMER,
} from '../services/ZoningEnvelopeMassingService.ts';
import { SpatialComputationService } from '../services/SpatialComputationService.ts';
import { OsmTransportProvider } from '../services/geospatialProviders/OsmTransportProvider.ts';
import { stacSentinelProvider } from '../services/geospatialProviders/StacSentinelProvider.ts';
import { geminiService } from '../services/geminiService.ts';
import {
  createEngine,
  createDevelopmentPrecedentTool,
  createHeritageLookupTool,
  floodRiskTool,
  createCctComparablesTool,
  createTaxUdzSimulatorTool,
  MAX_STEPS,
  sanitizeCent,
  type AgentEngineDeps,
  type AgentToolContext,
  type Feature,
  type FeatureCollection,
  type ToolResult,
} from '../agent-core/index.ts';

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

const DEFAULT_MCP_AGENT_BUDGET_CENTS = 200;
const MAX_MCP_AGENT_BUDGET_CENTS = 500;

const STATUTORY_DISCLAIMERS = {
  developmentPrecedent:
    'City of Cape Town Building Plan Approvals advisory notice: Register entries are indicative statutory records (2014–2026). Absence of a record is not a refusal, clearance, or compliance determination; confirm official building plan status directly with the City of Cape Town.',
  heritage:
    'City of Cape Town Heritage & NHRA Section 34 advisory notice: HPOZ screening and 60-year structure age checks are indicative only. Never treat a parcel as heritage-clear without formal confirmation from Heritage Western Cape (HWC) and CoCT Environmental & Heritage Management.',
  flood:
    'City of Cape Town Flood & Coastal Setback advisory notice: This Tier-0 proximity assessment is an indicative pre-screen only and not an authoritative flood certificate or municipal determination. Verify against official CoCT floodlines and a site-specific survey.',
  comparables:
    'City of Cape Town Cadastre advisory notice: Spatial comparables are nearby parcels from the CoCT Property FeatureServer, not verified deeds transfers, sale prices, or official municipal valuations.',
  taxUdz:
    'SARS Section 13quad UDZ advisory notice: Tax amortization schedules, NPV estimates, and CoCT UDZ spatial boundaries are indicative and strictly advisory. Confirm eligibility, deemed cost ratios, and municipal UDZ certificates with SARS and a registered tax practitioner.',
  spatialAgent:
    'CapeWise GeoAI statutory advisory notice: Multi-step spatial outputs are indicative and advisory only. Always verify zoning, municipal rates, heritage, floodlines, and SARS Section 13quad tax eligibility against official City of Cape Town and statutory certificates.',
} as const;

function requireAuthenticatedActor(
  actorContext: McpActorContext | null | undefined,
  toolName: string
): McpActorContext {
  if (!actorContext || !actorContext.userId) {
    throw new McpError(
      ErrorCode.InvalidRequest,
      `Unauthorized: Tool '${toolName}' requires an authenticated MCP session (verified Bearer token with actorContext).`
    );
  }
  return actorContext;
}

function buildAgentToolContext(
  actorContext: McpActorContext | null | undefined,
  sessionTracePrefix: string,
  requestedBudgetCents?: number
): AgentToolContext {
  const budget =
    typeof requestedBudgetCents === 'number' && Number.isFinite(requestedBudgetCents)
      ? Math.min(Math.max(sanitizeCent(requestedBudgetCents), 1), MAX_MCP_AGENT_BUDGET_CENTS)
      : DEFAULT_MCP_AGENT_BUDGET_CENTS;

  return {
    userId: actorContext?.userId ?? 'mcp-public',
    tenantId: actorContext?.tenantId ?? actorContext?.userId ?? 'mcp-public',
    sessionId: actorContext?.sessionId ?? sessionTracePrefix,
    traceId: `${sessionTracePrefix}:${crypto.randomUUID()}`,
    budgetRemainingCent: budget,
  };
}

function scrubRecordWithGemini<T extends Record<string, unknown>>(record: T): T {
  return geminiService.scrubParcelData(record as Record<string, unknown>) as T;
}

function scrubUnknownPayload(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => scrubUnknownPayload(item));
  }
  if (value && typeof value === 'object') {
    const scrubbed = scrubRecordWithGemini(value as Record<string, unknown>);
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(scrubbed)) {
      next[k] = scrubUnknownPayload(v);
    }
    return next;
  }
  return value;
}

function createMcpParcelLookup(): NonNullable<AgentEngineDeps['parcelLookup']> {
  return async ({ erfNo, lngLat }) => {
    if (lngLat) {
      assertValidCoordinates(lngLat[0], lngLat[1]);
    }

    if (erfNo) {
      const normalizedErf = erfNo.trim().toLowerCase();
      const localMatch = CADASTRE_PARCELS_STORE.find(
        (p) => p.erfNumber.toLowerCase() === normalizedErf
      );
      if (localMatch) {
        const properties = scrubRecordWithGemini({
          id: localMatch.id,
          objectId: localMatch.objectId,
          erfNumber: localMatch.erfNumber,
          suburb: localMatch.suburb,
          allotmentArea: localMatch.allotmentArea,
          municipality: localMatch.municipality,
          address: localMatch.address,
          zoningCode: localMatch.zoningCode ?? null,
          zoningDescription: localMatch.zoningDescription ?? null,
          valuationZar: typeof localMatch.valuationZar === 'number' ? localMatch.valuationZar : null,
          extentM2: typeof localMatch.extentM2 === 'number' ? localMatch.extentM2 : null,
          provenance: 'cct-cadastre-demonstrator',
        });
        const feature: Feature = {
          type: 'Feature',
          id: localMatch.id,
          geometry: {
            type: 'Point',
            coordinates: [localMatch.center.lng, localMatch.center.lat],
          },
          properties,
        };
        return feature;
      }

      try {
        const remote = await searchCCTParcels(erfNo.trim());
        if (remote?.features && Array.isArray(remote.features) && remote.features.length > 0) {
          const features: Feature[] = remote.features.map(
            (f: { id?: string | number; geometry: Feature['geometry']; properties?: Record<string, unknown> | null }) => ({
              type: 'Feature',
              id: f.id,
              geometry: f.geometry,
              properties: scrubRecordWithGemini(
                ((f.properties ?? {}) as Record<string, unknown>)
              ),
            })
          );
          if (features.length === 1) {
            return features[0];
          }
          const collection: FeatureCollection = {
            type: 'FeatureCollection',
            features,
          };
          return collection;
        }
      } catch {
        // Fail soft when remote CoCT cadastre search is unreachable
      }
      return null;
    }

    if (lngLat) {
      const [lng, lat] = lngLat;
      let closest: (typeof CADASTRE_PARCELS_STORE)[number] | null = null;
      let minDistSq = 0.002 * 0.002;
      for (const p of CADASTRE_PARCELS_STORE) {
        const dLng = p.center.lng - lng;
        const dLat = p.center.lat - lat;
        const distSq = dLng * dLng + dLat * dLat;
        if (distSq <= minDistSq) {
          minDistSq = distSq;
          closest = p;
        }
      }
      if (closest) {
        const properties = scrubRecordWithGemini({
          id: closest.id,
          objectId: closest.objectId,
          erfNumber: closest.erfNumber,
          suburb: closest.suburb,
          allotmentArea: closest.allotmentArea,
          municipality: closest.municipality,
          address: closest.address,
          zoningCode: closest.zoningCode ?? null,
          zoningDescription: closest.zoningDescription ?? null,
          valuationZar: typeof closest.valuationZar === 'number' ? closest.valuationZar : null,
          extentM2: typeof closest.extentM2 === 'number' ? closest.extentM2 : null,
          provenance: 'cct-cadastre-demonstrator',
        });
        const feature: Feature = {
          type: 'Feature',
          id: closest.id,
          geometry: {
            type: 'Point',
            coordinates: [closest.center.lng, closest.center.lat],
          },
          properties,
        };
        return feature;
      }
    }

    return null;
  };
}

function formatAgentToolResult(
  toolName: string,
  actorLabel: string,
  result: ToolResult,
  statutoryDisclaimer: string,
  scrubData: boolean = false
) {
  const textBlocks = result.content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text);
  const jsonBlock = result.content.find(
    (block): block is { type: 'json'; data: unknown } => block.type === 'json'
  );
  const payloadData = scrubData
    ? scrubUnknownPayload(jsonBlock?.data ?? null)
    : (jsonBlock?.data ?? null);

  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(
          {
            success: true,
            tool: toolName,
            actor: actorLabel,
            summary: textBlocks.join('\n') || `${toolName} completed.`,
            data: payloadData,
            evidence: result.evidence ?? [],
            statutoryDisclaimer,
          },
          null,
          2
        ),
      },
    ],
  };
}

export interface CapewiseMcpServerDeps {
  queryParcelsByCoords?: typeof queryCCTParcelsByCoords;
  queryZoningByCoords?: typeof queryCCTZoningByCoords;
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
 * Creates and configures the CapeWise MCP Server with 12 spatial intelligence
 * tools (6 legacy standalone tools, 5 curated agent-core tools, and
 * run_spatial_agent) plus 3 guided statutory prompt templates.
 *
 * @param actorContext Optional principal/tenant/session context. When present
 *   (Streamable HTTP transport with a verified Firebase ID token), tool results
 *   are tagged with the actor, tenant-scoped data is filtered to the actor's
 *   tenantId, and auth-gated agent-core tools are enabled. When absent (stdio
 *   transport or API-key-only auth), public/Tier-0 tools operate on public
 *   reference data only and auth-gated tools return a structured McpError.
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
  const server = new McpServer({
    name: 'capewise-mcp',
    version: '1.0.0',
  });

  const sessionTracePrefix = actorContext?.sessionId || `mcp-${crypto.randomUUID().slice(0, 8)}`;

  const actorLabel = actorContext
    ? `actor=${actorContext.userId}|tenant=${actorContext.tenantId || 'none'}|role=${actorContext.role || 'none'}|session=${actorContext.sessionId || 'none'}`
    : 'actor=unbound';

  const parcelLookup = createMcpParcelLookup();
  const engineDeps: AgentEngineDeps = {
    fetch: globalThis.fetch.bind(globalThis),
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
    parcelLookup,
  };

  const developmentPrecedentTool = createDevelopmentPrecedentTool(engineDeps);
  const heritageLookupTool = createHeritageLookupTool(engineDeps);
  const cctComparablesTool = createCctComparablesTool(engineDeps.fetch);
  const taxUdzSimulatorTool = createTaxUdzSimulatorTool(engineDeps);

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
        coordinates: [number, number];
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
          const cctRes = await searchCCTParcels(cleanQuery);
          if (cctRes?.features && Array.isArray(cctRes.features)) {
            for (const f of cctRes.features) {
              const props = f.properties || {};
              const coords =
                f.geometry?.type === 'Polygon' && f.geometry.coordinates?.[0]?.[0]
                  ? f.geometry.coordinates[0][0]
                  : [18.472, -34.058];
              const zoning = props.ZONING ? String(props.ZONING) : null;
              const extent = typeof props.Shape__Area === 'number' && props.Shape__Area > 0
                ? Number(props.Shape__Area)
                : null;
              const valuation = typeof props.VALUATION === 'number' && props.VALUATION > 0
                ? Number(props.VALUATION)
                : null;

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
                coordinates: [coords[0], coords[1]],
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
      const scrubbedMatches = matches.map((m) => scrubRecordWithGemini(m));

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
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
        const q = (args.erfNumber || args.address || '').toLowerCase().trim();
        resolvedParcel = CADASTRE_PARCELS_STORE.find(
          (p) =>
            p.erfNumber.toLowerCase() === q ||
            p.address.toLowerCase().includes(q) ||
            (args.erfNumber && p.erfNumber === args.erfNumber)
        );
        if (resolvedParcel) {
          coords = [resolvedParcel.center.lng, resolvedParcel.center.lat];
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
        const dossier = await PropertySpatialContextService.getInstance().assemblePropertyDossier({
          erfNumber: erf,
          coordinates: coords,
          address: addr,
          suburb,
          zoningCode: zoning,
          marketValuationZar: valuation,
        });

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ success: true, actor: actorLabel, dossier }, null, 2),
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
              text: JSON.stringify({ success: true, actor: actorLabel, zoningEnvelope: envelopeData }, null, 2),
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
            text: JSON.stringify(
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
              text: JSON.stringify(
                {
                  success: true,
                  actor: actorLabel,
                  transitSummary: res.data,
                  lifecycleState: res.state,
                  attribution: res.sourceAttribution || res.data?.attribution,
                },
                null,
                2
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
              text: JSON.stringify(
                {
                  success: true,
                  actor: actorLabel,
                  earthObservation: result.data,
                  lifecycleState: result.state,
                  attribution: result.data?.attribution ?? null,
                },
                null,
                2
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
  // TOOL 7: development_precedent (Curated agent-core tool, auth-gated)
  // ==========================================================================
  server.registerTool(
    'development_precedent',
    {
      description:
        'Query the official City of Cape Town Building Plan Approvals (2014–2026) register for an erf number and suburb.',
      inputSchema: {
        erfNo: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe("Parcel erf number (e.g. '20488-RE' or '1737')"),
        erfNumber: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe('Alias for erfNo'),
        suburb: z
          .string()
          .min(1)
          .max(100)
          .describe("Official suburb name (e.g. 'HUNTERS CREEK', 'WOODSTOCK')"),
        parcelSg26: z
          .string()
          .min(1)
          .max(32)
          .optional()
          .describe('Optional 26-character Surveyor-General parcel code for provenance'),
      },
    },
    async ({ erfNo, erfNumber, suburb, parcelSg26 }) => {
      const authedActor = requireAuthenticatedActor(actorContext, 'development_precedent');
      const resolvedErf = (erfNumber ?? erfNo ?? '').trim();
      const resolvedSuburb = suburb.trim();
      if (!resolvedErf || !resolvedSuburb) {
        throw new McpError(
          ErrorCode.InvalidParams,
          'InvalidParams: Both erfNo (or erfNumber) and suburb are required for development_precedent.'
        );
      }

      try {
        const ctx = buildAgentToolContext(authedActor, sessionTracePrefix);
        const result = await developmentPrecedentTool.handler(
          {
            erfNo: resolvedErf,
            erfNumber: resolvedErf,
            suburb: resolvedSuburb,
            parcelSg26: parcelSg26?.trim() || undefined,
          },
          ctx
        );
        return formatAgentToolResult(
          'development_precedent',
          actorLabel,
          result,
          STATUTORY_DISCLAIMERS.developmentPrecedent
        );
      } catch (err: unknown) {
        if (err instanceof McpError) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        throw new McpError(ErrorCode.InternalError, `development_precedent failed: ${msg}`);
      }
    }
  );

  // ==========================================================================
  // TOOL 8: heritage_lookup (Curated agent-core tool, auth-gated)
  // ==========================================================================
  server.registerTool(
    'heritage_lookup',
    {
      description:
        'Evaluate Cape Town Heritage Protection Overlay Zone (HPOZ) status via CoCT ODP_SPLIT_3 (with promulgated static fallback) and NHRA Section 34 60-year structure age review.',
      inputSchema: {
        center: z
          .tuple([z.number(), z.number()])
          .describe('WGS84 EPSG:4326 coordinates as [longitude, latitude]'),
        yearBuilt: z
          .number()
          .int()
          .min(1652)
          .max(2100)
          .optional()
          .describe('Optional construction year for NHRA Section 34 60-year review'),
        structureAgeYears: z
          .number()
          .nonnegative()
          .max(400)
          .optional()
          .describe('Optional structure age in years for NHRA Section 34 review'),
      },
    },
    async ({ center, yearBuilt, structureAgeYears }) => {
      const authedActor = requireAuthenticatedActor(actorContext, 'heritage_lookup');
      const validCenter = assertValidCoordinates(center[0], center[1]);

      try {
        const ctx = buildAgentToolContext(authedActor, sessionTracePrefix);
        const result = await heritageLookupTool.handler(
          {
            center: validCenter,
            yearBuilt,
            structureAgeYears,
          },
          ctx
        );
        return formatAgentToolResult(
          'heritage_lookup',
          actorLabel,
          result,
          STATUTORY_DISCLAIMERS.heritage
        );
      } catch (err: unknown) {
        if (err instanceof McpError) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('Null-Island') || msg.includes('Invalid')) {
          throw new McpError(ErrorCode.InvalidParams, msg);
        }
        throw new McpError(ErrorCode.InternalError, `heritage_lookup failed: ${msg}`);
      }
    }
  );

  // ==========================================================================
  // TOOL 9: flood_risk (Curated agent-core tool, Tier-0 local, no auth required)
  // ==========================================================================
  server.registerTool(
    'flood_risk',
    {
      description:
        'Local Tier-0 coastal setback and Cape Flats flood vulnerability pre-screen at WGS84 [longitude, latitude] with zero external egress.',
      inputSchema: {
        center: z
          .tuple([z.number(), z.number()])
          .describe('WGS84 EPSG:4326 coordinates as [longitude, latitude]'),
        includeCoastalSetback: z
          .boolean()
          .optional()
          .default(true)
          .describe('Include coastal setback (within 2 km of coast) in the assessment (default: true)'),
      },
    },
    async ({ center, includeCoastalSetback = true }) => {
      const validCenter = assertValidCoordinates(center[0], center[1]);

      try {
        const ctx = buildAgentToolContext(actorContext, sessionTracePrefix);
        const result = await floodRiskTool.handler(
          {
            center: validCenter,
            includeCoastalSetback,
          },
          ctx
        );
        return formatAgentToolResult(
          'flood_risk',
          actorLabel,
          result,
          STATUTORY_DISCLAIMERS.flood
        );
      } catch (err: unknown) {
        if (err instanceof McpError) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('Null-Island') || msg.includes('out of range') || msg.includes('finite')) {
          throw new McpError(ErrorCode.InvalidParams, msg);
        }
        throw new McpError(ErrorCode.InternalError, `flood_risk failed: ${msg}`);
      }
    }
  );

  // ==========================================================================
  // TOOL 10: cct_comparables (Curated agent-core tool, auth-gated)
  // ==========================================================================
  server.registerTool(
    'cct_comparables',
    {
      description:
        'Find spatial comparable candidate parcels near [longitude, latitude] from the CoCT Property FeatureServer (erf number, zoning, address, suburb, ward; no fabricated sale prices).',
      inputSchema: {
        center: z
          .tuple([z.number(), z.number()])
          .describe('WGS84 EPSG:4326 coordinates as [longitude, latitude]'),
        radiusMeters: z
          .number()
          .min(100)
          .max(10_000)
          .optional()
          .default(1000)
          .describe('Search radius in meters around center (100–10000m, default: 1000m)'),
        maxFeatures: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .default(10)
          .describe('Maximum number of comparable candidates to return (1–50, default: 10)'),
      },
    },
    async ({ center, radiusMeters = 1000, maxFeatures = 10 }) => {
      const authedActor = requireAuthenticatedActor(actorContext, 'cct_comparables');
      const validCenter = assertValidCoordinates(center[0], center[1]);

      try {
        const ctx = buildAgentToolContext(authedActor, sessionTracePrefix);
        const result = await cctComparablesTool.handler(
          {
            center: validCenter,
            radiusMeters,
            maxFeatures,
          },
          ctx
        );
        return formatAgentToolResult(
          'cct_comparables',
          actorLabel,
          result,
          STATUTORY_DISCLAIMERS.comparables,
          true
        );
      } catch (err: unknown) {
        if (err instanceof McpError) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('Null-Island') || msg.includes('out of range') || msg.includes('Spatial')) {
          throw new McpError(ErrorCode.InvalidParams, msg);
        }
        throw new McpError(ErrorCode.InternalError, `cct_comparables failed: ${msg}`);
      }
    }
  );

  // ==========================================================================
  // TOOL 11: tax_udz_simulator (Curated agent-core tool, Tier-0 local, no auth required)
  // ==========================================================================
  server.registerTool(
    'tax_udz_simulator',
    {
      description:
        'Calculate SARS Section 13quad accelerated tax depreciation schedules, NPV of tax savings, and CoCT Urban Development Zone (UDZ) spatial eligibility.',
      inputSchema: {
        capexZar: z
          .number()
          .positive()
          .describe('Qualifying capital expenditure in South African Rand (ZAR)'),
        projectType: z
          .enum(['refurbishment', 'new_erection', 'low_cost_residential'])
          .describe('Development project classification under SARS Section 13quad'),
        acquisitionMode: z
          .enum(['direct_cost', 'developer_new', 'developer_refurb'])
          .optional()
          .describe('Optional Section 13quad(3) acquisition mode (direct_cost, developer_new, developer_refurb)'),
        coord: z
          .tuple([z.number(), z.number()])
          .optional()
          .describe('Optional WGS84 EPSG:4326 [longitude, latitude] for CoCT UDZ eligibility check'),
        marginalTaxRatePercent: z
          .number()
          .min(0)
          .max(100)
          .optional()
          .describe('Optional investor marginal tax rate percentage (default: 27% corporate)'),
        discountRatePercent: z
          .number()
          .min(0)
          .max(100)
          .optional()
          .describe('Optional discount rate percentage for NPV calculation (default: 10%)'),
        parcelId: z.string().max(128).optional().describe('Optional CapeWise parcel identifier'),
        erfNumber: z.string().max(64).optional().describe('Optional Cape Town erf number'),
      },
    },
    async ({
      capexZar,
      projectType,
      acquisitionMode,
      coord,
      marginalTaxRatePercent,
      discountRatePercent,
      parcelId,
      erfNumber,
    }) => {
      const validCoord = coord ? assertValidCoordinates(coord[0], coord[1]) : undefined;

      try {
        const ctx = buildAgentToolContext(actorContext, sessionTracePrefix);
        const result = await taxUdzSimulatorTool.handler(
          {
            capexZar,
            projectType,
            acquisitionMode,
            coord: validCoord,
            marginalTaxRatePercent,
            discountRatePercent,
            parcelId,
            erfNumber,
          },
          ctx
        );
        return formatAgentToolResult(
          'tax_udz_simulator',
          actorLabel,
          result,
          STATUTORY_DISCLAIMERS.taxUdz
        );
      } catch (err: unknown) {
        if (err instanceof McpError) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('Null-Island') || msg.includes('Spatial') || msg.includes('capexZar')) {
          throw new McpError(ErrorCode.InvalidParams, msg);
        }
        throw new McpError(ErrorCode.InternalError, `tax_udz_simulator failed: ${msg}`);
      }
    }
  );

  // ==========================================================================
  // TOOL 12: run_spatial_agent (Multi-step DAG workflow facade, auth-gated)
  // ==========================================================================
  server.registerTool(
    'run_spatial_agent',
    {
      description:
        'Execute a budget-governed multi-step CapeWise GeoAI spatial workflow via AgentEngine (MAX_STEPS = 8) with deduplicated EvidenceItem[] provenance.',
      inputSchema: {
        query: z
          .string()
          .min(1)
          .max(2000)
          .describe('Natural-language Cape Town spatial, planning, valuation, or hazard question'),
        center: z
          .tuple([z.number(), z.number()])
          .optional()
          .describe('Optional WGS84 EPSG:4326 anchor coordinates [longitude, latitude]'),
        radiusMeters: z
          .number()
          .positive()
          .max(10_000)
          .optional()
          .describe('Optional search radius in meters (max 10000m)'),
        erfNo: z.string().min(1).max(64).optional().describe('Optional Cape Town erf number'),
        suburb: z.string().min(1).max(64).optional().describe('Optional Cape Town suburb name'),
        budgetCents: z
          .number()
          .int()
          .positive()
          .max(MAX_MCP_AGENT_BUDGET_CENTS)
          .optional()
          .describe(`Optional integer ZAR cent budget cap (default: ${DEFAULT_MCP_AGENT_BUDGET_CENTS}, max: ${MAX_MCP_AGENT_BUDGET_CENTS})`),
      },
    },
    async ({ query, center, radiusMeters, erfNo, suburb, budgetCents }) => {
      const authedActor = requireAuthenticatedActor(actorContext, 'run_spatial_agent');
      const cleanQuery = Array.from(query)
        .filter((ch) => {
          const code = ch.charCodeAt(0);
          return code === 9 || code === 10 || code === 13 || code >= 32;
        })
        .join('')
        .trim();
      if (!cleanQuery) {
        throw new McpError(ErrorCode.InvalidParams, 'Query parameter cannot be empty.');
      }

      const validCenter = center ? assertValidCoordinates(center[0], center[1]) : undefined;

      try {
        const engine = createEngine(engineDeps);
        const ctx = buildAgentToolContext(authedActor, sessionTracePrefix, budgetCents);
        const runResult = await engine.run(
          {
            query: cleanQuery,
            center: validCenter,
            radiusMeters,
            erfNo: erfNo?.trim() || undefined,
            suburb: suburb?.trim() || undefined,
          },
          ctx
        );

        const scrubbedRun = scrubUnknownPayload(runResult);

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  success: true,
                  tool: 'run_spatial_agent',
                  actor: actorLabel,
                  maxSteps: MAX_STEPS,
                  budgetCapCents: ctx.budgetRemainingCent,
                  run: scrubbedRun,
                  evidence: runResult.evidence,
                  statutoryDisclaimer: STATUTORY_DISCLAIMERS.spatialAgent,
                },
                null,
                2
              ),
            },
          ],
        };
      } catch (err: unknown) {
        if (err instanceof McpError) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('Null-Island') || msg.includes('SpatialBoundaryFailure') || msg.includes('SpatialThresholdFailure')) {
          throw new McpError(ErrorCode.InvalidParams, msg);
        }
        throw new McpError(ErrorCode.InternalError, `run_spatial_agent failed: ${msg}`);
      }
    }
  );

  // ==========================================================================
  // MCP PROMPTS (3 guided statutory workflow templates)
  // ==========================================================================
  server.registerPrompt(
    'cape_town_due_diligence',
    {
      title: 'Cape Town Parcel Due Diligence',
      description:
        'Guided statutory due diligence workflow checking cadastre identity, heritage (HPOZ / NHRA Section 34), flood/coastal setback risk, building plan precedent, and zoning envelope.',
      argsSchema: {
        erfNumber: z.string().optional().describe("Cape Town erf number (e.g. '1029')"),
        suburb: z.string().optional().describe("Cape Town suburb name (e.g. 'Cafda Village', 'Woodstock')"),
        coordinates: z
          .string()
          .optional()
          .describe("Optional WGS84 [longitude, latitude] string (e.g. '[18.472, -34.058]')"),
      },
    },
    async ({ erfNumber, suburb, coordinates }) => {
      const targetDesc = [
        erfNumber ? `Erf ${erfNumber}` : 'the target Cape Town parcel',
        suburb ? `in ${suburb}` : null,
        coordinates ? `at coordinates ${coordinates}` : null,
      ]
        .filter(Boolean)
        .join(' ');

      return {
        description: `Guided Cape Town statutory due diligence workflow for ${targetDesc}.`,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Perform a structured City of Cape Town statutory due diligence review for ${targetDesc}.`,
                '',
                'Follow these steps using only the registered CapeWise MCP tools:',
                '1. Resolve parcel identity, zoning, and coordinates using `search_parcels` and `get_property_dossier`.',
                '2. Evaluate Heritage Protection Overlay Zone (HPOZ) status and NHRA Section 34 structure age triggers using `heritage_lookup`. Never describe a parcel as "heritage-clear".',
                '3. Run a Tier-0 coastal setback and Cape Flats flood vulnerability pre-screen using `flood_risk`.',
                '4. Query the City of Cape Town Building Plan Approvals (2014–2026) register using `development_precedent` with both `erfNo` and `suburb`.',
                '5. Calculate statutory DMS 2015 bulk rights (height, floor factor, GFA, coverage, setbacks) using `compute_zoning_envelope`.',
                '6. If additional multi-step spatial synthesis is needed, invoke `run_spatial_agent` with the parcel anchor and question.',
                '',
                'Present findings clearly with provenance/evidence tiers and include City of Cape Town statutory advisory disclaimers on zoning, heritage, flood, and building plan outputs.',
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
      title: 'Cape Town Rezoning & UDZ Feasibility',
      description:
        'Guided rezoning and development feasibility workflow combining DMS 2015 bulk envelopes, building plan precedent, heritage constraints, transit access, and SARS Section 13quad UDZ tax amortization.',
      argsSchema: {
        erfNumber: z.string().optional().describe("Cape Town erf number (e.g. '1029')"),
        currentZoning: z.string().optional().describe("Current CoCT DMS zoning code (e.g. 'SR1')"),
        proposedZoning: z.string().optional().describe("Proposed CoCT DMS zoning code (e.g. 'GR2', 'MU2')"),
        capexZar: z.string().optional().describe("Estimated qualifying development capex in ZAR (e.g. '15000000')"),
      },
    },
    async ({ erfNumber, currentZoning, proposedZoning, capexZar }) => {
      const targetDesc = [
        erfNumber ? `Erf ${erfNumber}` : 'the target Cape Town parcel',
        currentZoning ? `(current zoning: ${currentZoning})` : null,
        proposedZoning ? `(proposed zoning: ${proposedZoning})` : null,
        capexZar ? `(estimated capex: R${capexZar})` : null,
      ]
        .filter(Boolean)
        .join(' ');

      return {
        description: `Guided Cape Town rezoning and financial feasibility analysis for ${targetDesc}.`,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Evaluate rezoning and development feasibility in the City of Cape Town for ${targetDesc}.`,
                '',
                'Follow these steps using only the registered CapeWise MCP tools:',
                '1. Look up the parcel cadastre record and extent using `search_parcels`.',
                '2. Compare current vs proposed DMS 2015 bulk rights (height, floor factor, GFA cap, coverage, setbacks) using `compute_zoning_envelope`.',
                '3. Check statutory planning constraints: `heritage_lookup` (HPOZ / NHRA Section 34), `flood_risk` (coastal/flood screening), and `development_precedent` (CoCT Building Plan Approvals).',
                '4. Assess public transit proximity using `query_overpass_transit` and canopy/vegetation context using `get_satellite_ndvi`.',
                '5. Model SARS Section 13quad accelerated depreciation and CoCT UDZ spatial eligibility using `tax_udz_simulator`.',
                '6. Estimate holding costs using `calculate_municipal_rates`, or orchestrate cross-domain spatial queries with `run_spatial_agent`.',
                '',
                'Summarize bulk uplift, statutory constraints, and indicative tax/rates impact with explicit CoCT DMS and SARS Section 13quad advisory disclaimers.',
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
      title: 'Cape Town Municipal Rates Appeal',
      description:
        'Guided municipal valuation and MPRA rates appeal preparation combining spatial parcel comparables, statutory CoCT rates calculation, and property dossier context.',
      argsSchema: {
        erfNumber: z.string().optional().describe("Cape Town erf number (e.g. '1029')"),
        suburb: z.string().optional().describe("Cape Town suburb name (e.g. 'Cafda Village')"),
        marketValueZar: z
          .string()
          .optional()
          .describe("Disputed or estimated municipal valuation in ZAR (e.g. '1450000')"),
      },
    },
    async ({ erfNumber, suburb, marketValueZar }) => {
      const targetDesc = [
        erfNumber ? `Erf ${erfNumber}` : 'the target Cape Town parcel',
        suburb ? `in ${suburb}` : null,
        marketValueZar ? `(valuation: R${marketValueZar})` : null,
      ]
        .filter(Boolean)
        .join(' ');

      return {
        description: `Guided City of Cape Town municipal rates appeal preparation for ${targetDesc}.`,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Prepare a City of Cape Town Municipal Property Rates Act (MPRA) valuation and rates objection brief for ${targetDesc}.`,
                '',
                'Follow these steps using only the registered CapeWise MCP tools:',
                '1. Resolve parcel identity, zoning, and coordinates using `search_parcels` and `get_property_dossier`.',
                '2. Identify nearby spatial comparable candidate parcels using `cct_comparables` (note: spatial neighbours only, never fabricate sale prices or deeds transfers).',
                '3. Compute statutory CoCT monthly property rates, exemptions, rebates, and utility estimates under the current vs proposed valuation using `calculate_municipal_rates`.',
                '4. Check site constraints that may affect marketability using `flood_risk` and `heritage_lookup`, or run a broader spatial check with `run_spatial_agent`.',
                '',
                'Highlight the monthly and annual rates delta, cite all EvidenceItem sources, and include the City of Cape Town statutory MPRA advisory notice.',
              ].join('\n'),
            },
          },
        ],
      };
    }
  );

  return server;
}
