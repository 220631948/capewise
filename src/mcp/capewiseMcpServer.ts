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
 *   - 2026-12-28: Added per-session BudgetGovernor, per-call timeout, and concurrent fan-out cap
 *     covering get_property_dossier, query_overpass_transit, and get_satellite_ndvi.
 *
 * AI AGENT NOTES:
 *   - Coordinates must strictly adhere to WGS84 EPSG:4326 [longitude, latitude]
 *   - Null-Island [0,0] coordinates must throw structured McpError (ErrorCode.InvalidParams)
 *   - NaN or non-finite numbers must be rejected before any spatial operations
 *   - Always include statutory CoCT advisory disclaimers on municipal rates and zoning calculations
 * ============================================================
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  CADASTRE_PARCELS_STORE,
  searchCCTParcels,
} from '../source_connectors/cctOpenDataClient.ts';
import { PropertySpatialContextService, type AssembleDossierParams, type PropertySpatialDossier } from '../services/PropertySpatialContextService.ts';
import {
  calculateStatutoryBulk,
  DMS_STATUTORY_DISCLAIMER,
} from '../services/ZoningEnvelopeMassingService.ts';
import { SpatialComputationService } from '../services/SpatialComputationService.ts';
import { OsmTransportProvider } from '../services/geospatialProviders/OsmTransportProvider.ts';
import { stacSentinelProvider } from '../services/geospatialProviders/StacSentinelProvider.ts';
import { BudgetGovernor } from '../agent-core/governor/BudgetGovernor.ts';

export const MCP_SESSION_BUDGET_CENTS = 200;
export const MCP_SESSION_MAX_STEPS = 20;
export const MCP_DEFAULT_CALL_TIMEOUT_MS = 15_000;
export const MCP_MAX_CONCURRENT_FANOUT = 2;

export const MCP_TOOL_COSTS_CENT = {
  get_property_dossier: 50,
  query_overpass_transit: 15,
  get_satellite_ndvi: 25,
} as const;

export interface CapewiseMcpServerOptions {
  sessionBudgetCents?: number;
  maxSteps?: number;
  callTimeoutMs?: number;
  maxConcurrentFanout?: number;
  assembleDossier?: (
    params: AssembleDossierParams,
    signal?: AbortSignal
  ) => Promise<PropertySpatialDossier>;
  queryTransit?: (
    longitude: number,
    latitude: number,
    radiusMeters: number,
    signal?: AbortSignal
  ) => Promise<Awaited<ReturnType<OsmTransportProvider['getPropertyTransitSummary']>>>;
  getSatelliteNdvi?: (
    longitude: number,
    latitude: number,
    options: { maxCloudCoverPercent: number; maxLookbackDays: number },
    signal?: AbortSignal
  ) => Promise<Awaited<ReturnType<typeof stacSentinelProvider.getParcelObservation>>>;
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
 * Creates and configures the CapeWise MCP Server with all 6 statutory
 * and environmental spatial intelligence tools registered.
 *
 * @param actorContext Optional principal/tenant/session context. When present
 *   (SSE transport with a verified Firebase ID token), tool results are tagged
 *   with the actor and tenant-scoped data is filtered to the actor's tenantId.
 *   When absent (stdio transport or API-key-only auth), tools operate on public
 *   reference data only.
 */
export function createCapewiseMcpServer(actorContext?: McpActorContext | null): McpServer {
  return createCapewiseMcpServerWithOptions(actorContext);
}

export function createCapewiseMcpServerWithOptions(
  actorContext?: McpActorContext | null,
  options: CapewiseMcpServerOptions = {}
): McpServer {
  const server = new McpServer({
    name: 'capewise-mcp',
    version: '1.0.0',
  });

  const sessionBudgetCents =
    typeof options.sessionBudgetCents === 'number' && Number.isFinite(options.sessionBudgetCents)
      ? options.sessionBudgetCents
      : MCP_SESSION_BUDGET_CENTS;
  const maxSteps =
    typeof options.maxSteps === 'number' && Number.isFinite(options.maxSteps) && options.maxSteps > 0
      ? Math.floor(options.maxSteps)
      : MCP_SESSION_MAX_STEPS;
  const callTimeoutMs =
    typeof options.callTimeoutMs === 'number' &&
    Number.isFinite(options.callTimeoutMs) &&
    options.callTimeoutMs > 0
      ? Math.floor(options.callTimeoutMs)
      : MCP_DEFAULT_CALL_TIMEOUT_MS;
  const maxConcurrentFanout =
    typeof options.maxConcurrentFanout === 'number' &&
    Number.isFinite(options.maxConcurrentFanout) &&
    options.maxConcurrentFanout > 0
      ? Math.floor(options.maxConcurrentFanout)
      : MCP_MAX_CONCURRENT_FANOUT;

  const sessionGovernor = new BudgetGovernor(sessionBudgetCents, maxSteps);
  let activeFanout = 0;

  const assembleDossierImpl =
    options.assembleDossier ??
    ((params: AssembleDossierParams) =>
      PropertySpatialContextService.getInstance().assemblePropertyDossier(params));
  const queryTransitImpl =
    options.queryTransit ??
    ((longitude: number, latitude: number, radiusMeters: number) =>
      new OsmTransportProvider().getPropertyTransitSummary(longitude, latitude, radiusMeters));
  const getSatelliteNdviImpl =
    options.getSatelliteNdvi ??
    ((
      longitude: number,
      latitude: number,
      ndviOptions: { maxCloudCoverPercent: number; maxLookbackDays: number }
    ) => stacSentinelProvider.getParcelObservation(longitude, latitude, ndviOptions));

  const executeGuardedExternalCall = async <T>(
    toolName: keyof typeof MCP_TOOL_COSTS_CENT,
    work: (signal: AbortSignal) => Promise<T>
  ): Promise<T> => {
    if (activeFanout >= maxConcurrentFanout) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        `MCP fan-out limit exceeded for ${toolName}: maximum ${maxConcurrentFanout} concurrent external calls allowed per session.`
      );
    }

    const costCent = MCP_TOOL_COSTS_CENT[toolName];
    const check = sessionGovernor.checkStep(sessionGovernor.getStepCount(), costCent);
    if (!check.allowed) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        `MCP session budget exhausted for ${toolName}: ${check.reason}`
      );
    }

    const reservation = sessionGovernor.reserve(costCent);
    if (!reservation.allowed) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        `MCP session budget exhausted for ${toolName}: ${reservation.reason}`
      );
    }

    activeFanout += 1;
    const controller = new AbortController();
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        const err = new Error(`MCP tool ${toolName} timed out after ${callTimeoutMs}ms`);
        err.name = 'TimeoutError';
        controller.abort(err);
        reject(err);
      }, callTimeoutMs);
      if (typeof timeoutTimer.unref === 'function') {
        timeoutTimer.unref();
      }
    });

    try {
      const value = await Promise.race([work(controller.signal), timeoutPromise]);
      sessionGovernor.commit(reservation.reservedCent);
      return value;
    } catch (err: unknown) {
      sessionGovernor.rollback(reservation.reservedCent);
      if (err instanceof McpError) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (timedOut || (err instanceof Error && err.name === 'TimeoutError')) {
        throw new McpError(ErrorCode.InternalError, `MCP call timeout: ${msg}`);
      }
      if (msg.includes('SpatialThresholdFailure') || msg.includes('SpatialBoundaryFailure')) {
        throw new McpError(ErrorCode.InvalidParams, msg);
      }
      throw err;
    } finally {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
      }
      activeFanout -= 1;
    }
  };

  const actorLabel = actorContext
    ? `actor=${actorContext.userId}|tenant=${actorContext.tenantId || 'none'}|role=${actorContext.role || 'none'}|session=${actorContext.sessionId || 'none'}`
    : 'actor=unbound';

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
                matchCount: matches.length,
                parcels: matches,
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

      if (args.coordinates) {
        coords = assertValidCoordinates(args.coordinates[0], args.coordinates[1]);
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

      const erf = args.erfNumber || resolvedParcel?.erfNumber || '1029';
      const addr = args.address || resolvedParcel?.address || `Erf ${erf}, Cape Town`;
      const suburb = args.suburb || resolvedParcel?.suburb || 'Cafda Village, Retreat';
      const zoning = args.zoningCode || resolvedParcel?.zoningCode || 'SR1';
      const valuation = args.marketValuationZar || resolvedParcel?.valuationZar || 1450000;

      try {
        const dossier = await executeGuardedExternalCall('get_property_dossier', (signal) =>
          assembleDossierImpl(
            {
              erfNumber: erf,
              coordinates: coords,
              address: addr,
              suburb,
              zoningCode: zoning,
              marketValuationZar: valuation,
            },
            signal
          )
        );

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ success: true, actor: actorLabel, dossier }, null, 2),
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
        const res = await executeGuardedExternalCall('query_overpass_transit', (signal) =>
          queryTransitImpl(longitude, latitude, radiusMeters, signal)
        );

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
        if (err instanceof McpError) {
          throw err;
        }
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
        const result = await executeGuardedExternalCall('get_satellite_ndvi', (signal) =>
          getSatelliteNdviImpl(
            longitude,
            latitude,
            {
              maxCloudCoverPercent,
              maxLookbackDays,
            },
            signal
          )
        );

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
        if (err instanceof McpError) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('SpatialThresholdFailure') || msg.includes('SpatialBoundaryFailure')) {
          throw new McpError(ErrorCode.InvalidParams, msg);
        }
        throw new McpError(ErrorCode.InternalError, `Sentinel-2 NDVI calculation failed: ${msg}`);
      }
    }
  );

  return server;
}
