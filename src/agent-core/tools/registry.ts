/**
 * ============================================================
 * FILE: src/agent-core/tools/registry.ts
 * PURPOSE:
 *   Assembles the runnable CapeWiseTool[] for the agent from the individual
 *   tool modules, binding injected dependencies (fetch, optional parcel store).
 *   Exposes lookup helpers so the execution loop can resolve a tool by name
 *   and total-cost accounting stays in one place.
 *
 * RESPONSIBILITIES:
 *   - createDefaultRegistry(deps): build all core tools with deps bound.
 *   - findTool(registry, name): locate a tool or throw a structured error.
 *   - RegistryMetadata: per-tool cost/schema surface for cost governance (D10)
 *     and observability traces.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by AgentEngine in loop.ts; the server /api/agent/run adapter
 *   creates one registry per engine instance. Keeping construction explicit
 *   prevents tools from leaking config or ambient globals.
 *
 * KEY ELEMENTS:
 *   - CapeWiseTool export aliases (re-export for convenience)
 *   - createDefaultRegistry
 *   - findTool
 *   - Phase 3 env + AI tools (env_solar, env_airquality, gemini_area_summary)
 *   - tax_udz_simulator (SARS Section 13quad tax amortization tool)
 *
 * DEPENDENCIES:
 *   - ./spatialBuffer (spatialBufferTool)
 *   - ./spatialIntersection (spatialIntersectionTool)
 *   - ./cctFeatureTools (createCctFeatureTools)
 *   - ./parcelLookup (createParcelLookupTool)
 *   - ./osmQuery (createOsmQueryTool)
 *   - ./osmGeocoder (createOsmGeocoderTool)
 *   - ./evidenceCompile (evidenceCompileTool)
 *   - ./taxUdzSimulator (createTaxUdzSimulatorTool)
 *   - ./coctMunicipalRates (createCoctMunicipalRatesTool)
 *   - ../types (CapeWiseTool, AgentEngineDeps)
 *
 * DATA FLOW:
 *   Input:
 *     AgentEngineDeps (fetch, now, newId, parcelLookup?)
 *   Output:
 *     CapeWiseTool[] (registered tool table)
 *
 * CHANGE NOTES:
 *   - 2026-09-06: V0 registry exposes the POC 6 must-have tool set. Tool
 *     registration order matters for cost sorting; keep cheap tools first.
 *   - 2026-09-06: Registered Phase 2 OSM tools (osm_query from Overpass,
 *     osm_geocoder from Nominatim); both are zero-cent Tier-1 egress tools.
 *   - 2026-09-12 (Phase 3): Registered env_solar, env_airquality (Tier-1,
 *     zero-cent), gemini_area_summary (Tier-2, zero-cent, auth-gated).
 *   - 2026-09-14: Registered tax_udz_simulator (Tier-0, zero-cent, statutory SARS 13quad).
 *   - 2026-11-06: Registered cct_comparables (CoCT Property FeatureServer neighbour
 *     lookup, Tier-1) and flood_risk (local flood/coastal pre-screen, Tier-0).
 *   - 2026-12-06: Registered development_precedent (CoCT Building Plan Approvals
 *     DATA-021, Tier-1) and heritage_lookup (live CoCT ODP_SPLIT_3 HPOZ DATA-022
 *     with static seed fallback + NHRA Section 34).
 *   - 2026-12-28: Added per-tool hostname-only HTTPS egress fetch guard in
 *     createDefaultRegistry enforcing tool.egress allowlists.
 *   - 2026-12-29: Upgraded createDefaultRegistry per-tool egress guard to
 *     createToolEgressFetch (SSRF private-IP DNS validation via resolveHost,
 *     embedded credential rejection, and manual 3xx redirect blocking).
 *   - 2026-12-29: Registered thin underwriting adapter pack (valuation_estimate,
 *     site_assembly_evaluate, parcel_mcda_compare; all Tier-0, zero-cent, zero egress).
 *   - 2026-12-29: Registered coct_municipal_rates (Tier-0, zero-cent, zero-egress
 *     CoCT FY2026/27 post-SAPOA and FY2025 municipal rates calculator).
 *   - 2026-12-30: Removed unused legacy hostname-only egress wrapper helper
 *     superseded by createToolEgressFetch.
 *   - 2027-01-01: Added missing static inputSchema entry for
 *     infrastructure_siting_screen in TOOL_INPUT_SCHEMAS to resolve registry
 *     schema drift after PR #1984 / PR #2001 merge.
 *   - 2027-01-01: Replaced 17 inlined factory tool schemas in TOOL_INPUT_SCHEMAS
 *     with direct imports of exported *_INPUT_SCHEMA constants from each factory
 *     tool module to maintain a single source of truth.
 *
 * AI AGENT NOTES:
 *   - Every tool that opens an egress channel must declare egress hosts in its
 *     tool.egress field. Browser-gateway hosts must also appear in the
 *     server.ts /api/proxy allowlist; direct server-side hosts stay out of that
 *     list and are inventoried in docs/engineering/domains/agent-core.md.
 *   - New tools MUST be appended here AND documented in
 *     docs/agent/mcp-tool-inventory.md.
 * ============================================================
 */
import type { AgentEngineDeps, CapeWiseTool } from '../types';
import { createToolEgressFetch } from '../security/egressGuard';
import { spatialBufferTool } from './spatialBuffer';
import { spatialCorridorBufferTool } from './spatialCorridorBuffer';
import { spatialIntersectionTool } from './spatialIntersection';
import {
  CCT_PARCELS_INPUT_SCHEMA,
  CCT_VALUATIONS_INPUT_SCHEMA,
  CCT_ZONING_INPUT_SCHEMA,
  createCctFeatureTools,
} from './cctFeatureTools';
import { createParcelLookupTool, PARCEL_LOOKUP_INPUT_SCHEMA } from './parcelLookup';
import { createOsmQueryTool, OSM_QUERY_INPUT_SCHEMA } from './osmQuery';
import { createOsmGeocoderTool, OSM_GEOCODER_INPUT_SCHEMA } from './osmGeocoder';
import { evidenceCompileTool } from './evidenceCompile';
import {
  createStacSentinelNdviTool,
  STAC_SENTINEL_NDVI_INPUT_SCHEMA,
} from './stacSentinelNdvi';
import { envSolarTool } from './envSolar';
import { envAirQualityTool } from './envAirQuality';
import { geminiAreaSummaryTool } from './geminiAreaSummary';
import {
  createNeighborhoodProfileTool,
  NEIGHBORHOOD_PROFILE_INPUT_SCHEMA,
} from './neighborhoodProfile';
import {
  createTaxUdzSimulatorTool,
  TAX_UDZ_SIMULATOR_INPUT_SCHEMA,
} from './taxUdzSimulator';
import {
  CCT_COMPARABLES_INPUT_SCHEMA,
  createCctComparablesTool,
} from './cctComparables';
import { floodRiskTool } from './floodRisk';
import {
  createDevelopmentPrecedentTool,
  DEVELOPMENT_PRECEDENT_INPUT_SCHEMA,
} from './developmentPrecedent';
import {
  createHeritageLookupTool,
  HERITAGE_LOOKUP_INPUT_SCHEMA,
} from './heritageLookup';
import {
  createDevelopmentPipelineTool,
  DEVELOPMENT_PIPELINE_INPUT_SCHEMA,
} from './developmentPipeline';
import { createGridCapacityTool, GRID_CAPACITY_INPUT_SCHEMA } from './gridCapacity';
import {
  createInfrastructureSitingTool,
  INFRASTRUCTURE_SITING_SCREEN_INPUT_SCHEMA,
} from './infrastructureSiting';
import {
  COCT_MUNICIPAL_RATES_INPUT_SCHEMA,
  createCoctMunicipalRatesTool,
} from './coctMunicipalRates';
import {
  BYLAW_RAG_SEARCH_INPUT_SCHEMA,
  createBylawRagSearchTool,
} from './bylawRagSearch';
import { valuationEstimateTool } from './valuationEstimate';
import { siteAssemblyEvaluateTool } from './siteAssemblyEvaluate';
import { parcelMcdaCompareTool } from './parcelMcdaCompare';
import { coctDevelopmentChargesTool } from './coctDevelopmentCharges';
import { permitwisePrescreenTool } from './permitwisePrescreen';
import { parcelPotentialScoreTool } from './parcelPotentialScore';

export type {
  CapeWiseTool,
  AgentEngineDeps,
} from '../types';

/**
 * Every tool name the registry can build.
 *
 * SINGLE SOURCE OF TRUTH for "which tools exist" — the DAG planner's allowlist
 * imports this rather than keeping its own list. A duplicated list is what let
 * 8 registered tools drift out of planner reach (parcel_lookup, cct_comparables,
 * flood_risk, neighborhood_profile and others were rejected as "not allowed" for
 * any LLM-built plan, while the deterministic and hybrid planners could still
 * call them).
 *
 * Names only: this needs no AgentEngineDeps, so validation stays cheap and
 * importable from any runtime. createDefaultRegistry asserts at construction
 * that every tool it builds appears here, so a tool added to the registry
 * without updating this set fails loudly at engine creation rather than
 * silently never being plannable.
 */
export const REGISTERED_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
  'spatial_buffer',
  'spatial_corridor_buffer',
  'spatial_intersection',
  // createCctFeatureTools(deps) builds three tools sharing one factory
  'cct_parcels',
  'cct_zoning',
  'cct_valuations',
  'parcel_lookup',
  'osm_query',
  'osm_geocoder',
  'stac_sentinel_ndvi',
  'env_solar',
  'env_airquality',
  'gemini_area_summary',
  'neighborhood_profile',
  'tax_udz_simulator',
  'evidence_compile',
  'cct_comparables',
  'flood_risk',
  'development_precedent',
  'heritage_lookup',
  'development_pipeline',
  'grid_capacity',
  'infrastructure_siting_screen',
  'coct_municipal_rates',
  'bylaw_rag_search',
  'valuation_estimate',
  'site_assembly_evaluate',
  'parcel_mcda_compare',
  'coct_development_charges',
  'permitwise_prescreen',
  'parcel_potential_score',
]);

/**
 * Dependency-free static inputSchema registry for every tool in
 * REGISTERED_TOOL_NAMES. Consumed by validateDagPlan so static DAG
 * validation enforces the exact same schema contract as AgentEngine without
 * requiring AgentEngineDeps. createDefaultRegistry verifies bidirectional
 * key parity and structural schema equality at engine construction.
 */
export const TOOL_INPUT_SCHEMAS: Readonly<Record<string, Record<string, unknown>>> = {
  spatial_buffer: spatialBufferTool.inputSchema,
  spatial_corridor_buffer: spatialCorridorBufferTool.inputSchema,
  spatial_intersection: spatialIntersectionTool.inputSchema,
  cct_parcels: CCT_PARCELS_INPUT_SCHEMA,
  cct_zoning: CCT_ZONING_INPUT_SCHEMA,
  cct_valuations: CCT_VALUATIONS_INPUT_SCHEMA,
  parcel_lookup: PARCEL_LOOKUP_INPUT_SCHEMA,
  osm_query: OSM_QUERY_INPUT_SCHEMA,
  osm_geocoder: OSM_GEOCODER_INPUT_SCHEMA,
  stac_sentinel_ndvi: STAC_SENTINEL_NDVI_INPUT_SCHEMA,
  env_solar: envSolarTool.inputSchema,
  env_airquality: envAirQualityTool.inputSchema,
  gemini_area_summary: geminiAreaSummaryTool.inputSchema,
  neighborhood_profile: NEIGHBORHOOD_PROFILE_INPUT_SCHEMA,
  tax_udz_simulator: TAX_UDZ_SIMULATOR_INPUT_SCHEMA,
  evidence_compile: evidenceCompileTool.inputSchema,
  cct_comparables: CCT_COMPARABLES_INPUT_SCHEMA,
  flood_risk: floodRiskTool.inputSchema,
  development_precedent: DEVELOPMENT_PRECEDENT_INPUT_SCHEMA,
  heritage_lookup: HERITAGE_LOOKUP_INPUT_SCHEMA,
  development_pipeline: DEVELOPMENT_PIPELINE_INPUT_SCHEMA,
  grid_capacity: GRID_CAPACITY_INPUT_SCHEMA,
  infrastructure_siting_screen: INFRASTRUCTURE_SITING_SCREEN_INPUT_SCHEMA,
  coct_municipal_rates: COCT_MUNICIPAL_RATES_INPUT_SCHEMA,
  bylaw_rag_search: BYLAW_RAG_SEARCH_INPUT_SCHEMA,
  valuation_estimate: valuationEstimateTool.inputSchema,
  site_assembly_evaluate: siteAssemblyEvaluateTool.inputSchema,
  parcel_mcda_compare: parcelMcdaCompareTool.inputSchema,
  coct_development_charges: coctDevelopmentChargesTool.inputSchema,
  permitwise_prescreen: permitwisePrescreenTool.inputSchema,
  parcel_potential_score: parcelPotentialScoreTool.inputSchema,
};

function canonicalizeSchema(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeSchema(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeSchema(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function widen<TSchema>(
  tool: CapeWiseTool<TSchema>
): CapeWiseTool {
  return tool as unknown as CapeWiseTool;
}

function buildToolWithEgressGuard<TSchema>(
  build: (scopedDeps: AgentEngineDeps) => CapeWiseTool<TSchema>,
  baseDeps: AgentEngineDeps
): CapeWiseTool {
  let boundFetch: typeof fetch | null = null;
  const lazyFetch = ((
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
  ) => {
    if (!boundFetch) {
      throw new Error('Egress fetch guard accessed before tool initialization completed');
    }
    return boundFetch(input, init);
  }) as typeof fetch;

  const tool = build({
    ...baseDeps,
    fetch: lazyFetch,
  });

  boundFetch = createToolEgressFetch({
    toolName: tool.name,
    allowedHosts: tool.egress,
    baseFetch: baseDeps.fetch,
    resolveHost: baseDeps.resolveHost,
  });

  return widen(tool);
}

function buildToolsWithSharedEgressGuard(
  build: (scopedFetch: typeof fetch) => CapeWiseTool[],
  baseDeps: AgentEngineDeps
): CapeWiseTool[] {
  let boundFetch: typeof fetch | null = null;
  const lazyFetch = ((
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
  ) => {
    if (!boundFetch) {
      throw new Error('Egress fetch guard accessed before tool group initialization completed');
    }
    return boundFetch(input, init);
  }) as typeof fetch;

  const tools = build(lazyFetch);
  if (tools.length === 0) {
    return tools;
  }

  const canonicalEgress = [...tools[0].egress].map((h) => h.trim().toLowerCase()).sort();
  for (const tool of tools.slice(1)) {
    const candidateEgress = [...tool.egress].map((h) => h.trim().toLowerCase()).sort();
    if (
      candidateEgress.length !== canonicalEgress.length ||
      candidateEgress.some((host, idx) => host !== canonicalEgress[idx])
    ) {
      throw new Error(
        `agent registry egress mismatch: grouped tool "${tool.name}" declares different egress hosts than "${tools[0].name}"`
      );
    }
  }

  boundFetch = createToolEgressFetch({
    toolName: tools.map((t) => t.name).join('/'),
    allowedHosts: tools[0].egress,
    baseFetch: baseDeps.fetch,
    resolveHost: baseDeps.resolveHost,
  });

  return tools;
}

export function createDefaultRegistry(
  deps: AgentEngineDeps
): CapeWiseTool[] {
  const registry: CapeWiseTool[] = [
    widen(spatialBufferTool),
    widen(spatialCorridorBufferTool),
    widen(spatialIntersectionTool),
    ...buildToolsWithSharedEgressGuard(createCctFeatureTools, deps),
    buildToolWithEgressGuard(createParcelLookupTool, deps),
    buildToolWithEgressGuard(createOsmQueryTool, deps),
    buildToolWithEgressGuard(createOsmGeocoderTool, deps),
    buildToolWithEgressGuard(createStacSentinelNdviTool, deps),
    widen(envSolarTool),
    widen(envAirQualityTool),
    widen(geminiAreaSummaryTool),
    buildToolWithEgressGuard(createNeighborhoodProfileTool, deps),
    buildToolWithEgressGuard(createTaxUdzSimulatorTool, deps),
    widen(evidenceCompileTool),
    buildToolWithEgressGuard((scopedDeps) => createCctComparablesTool(scopedDeps.fetch), deps),
    widen(floodRiskTool),
    buildToolWithEgressGuard(createDevelopmentPrecedentTool, deps),
    buildToolWithEgressGuard(createHeritageLookupTool, deps),
    buildToolWithEgressGuard(createDevelopmentPipelineTool, deps),
    buildToolWithEgressGuard(createGridCapacityTool, deps),
    buildToolWithEgressGuard(createInfrastructureSitingTool, deps),
    buildToolWithEgressGuard(createCoctMunicipalRatesTool, deps),
    buildToolWithEgressGuard(createBylawRagSearchTool, deps),
    widen(valuationEstimateTool),
    widen(siteAssemblyEvaluateTool),
    widen(parcelMcdaCompareTool),
    widen(coctDevelopmentChargesTool),
    widen(permitwisePrescreenTool),
    widen(parcelPotentialScoreTool),
  ];

  // Drift guard both directions. A tool built here but missing from
  // REGISTERED_TOOL_NAMES would be unreachable to the DAG planner; a name in the
  // set that no tool builds would make the planner accept plans that then throw
  // "tool not registered". Fail at engine construction, not mid-run.
  for (const tool of registry) {
    if (!REGISTERED_TOOL_NAMES.has(tool.name)) {
      throw new Error(
        `agent registry drift: tool "${tool.name}" is registered but missing from REGISTERED_TOOL_NAMES; ` +
          'the DAG planner will never be able to plan it. Add it to src/agent-core/tools/registry.ts.'
      );
    }
    if (
      !Object.prototype.hasOwnProperty.call(TOOL_INPUT_SCHEMAS, tool.name) ||
      !TOOL_INPUT_SCHEMAS[tool.name]
    ) {
      throw new Error(
        `agent registry schema drift: tool "${tool.name}" is registered but missing from TOOL_INPUT_SCHEMAS; ` +
          'add its static inputSchema to src/agent-core/tools/registry.ts.'
      );
    }
    if (canonicalizeSchema(TOOL_INPUT_SCHEMAS[tool.name]) !== canonicalizeSchema(tool.inputSchema)) {
      throw new Error(
        `agent registry schema drift: TOOL_INPUT_SCHEMAS["${tool.name}"] does not match built tool inputSchema; ` +
          'keep static schemas synchronized in src/agent-core/tools/registry.ts.'
      );
    }
  }
  for (const name of REGISTERED_TOOL_NAMES) {
    if (!registry.some((tool) => tool.name === name)) {
      throw new Error(
        `agent registry drift: REGISTERED_TOOL_NAMES lists "${name}" but no registered tool has that name. ` +
          'Remove it from src/agent-core/tools/registry.ts or register the tool.'
      );
    }
  }
  for (const schemaName of Object.keys(TOOL_INPUT_SCHEMAS)) {
    if (!REGISTERED_TOOL_NAMES.has(schemaName)) {
      throw new Error(
        `agent registry schema drift: TOOL_INPUT_SCHEMAS lists "${schemaName}" which is not in REGISTERED_TOOL_NAMES; ` +
          'remove it from src/agent-core/tools/registry.ts or register the tool.'
      );
    }
  }

  return registry;
}

export function findTool(
  registry: CapeWiseTool[],
  name: string
): CapeWiseTool {
  const tool = registry.find((candidate) => candidate.name === name);
  if (!tool) {
    throw new Error(`tool not registered: ${name}`);
  }
  return tool;
}

export function totalCostCent(registry: CapeWiseTool[]): number {
  return registry.reduce((sum, tool) => sum + tool.costEstimateCent, 0);
}