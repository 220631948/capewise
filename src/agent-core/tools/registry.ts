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
 *   - 2026-12-28: Added lazy getToolInputSchema(toolName) helper derived from
 *     createDefaultRegistry so static DAG validation shares the same schemas.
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
import { spatialBufferTool } from './spatialBuffer';
import { spatialIntersectionTool } from './spatialIntersection';
import { createCctFeatureTools } from './cctFeatureTools';
import { createParcelLookupTool } from './parcelLookup';
import { createOsmQueryTool } from './osmQuery';
import { createOsmGeocoderTool } from './osmGeocoder';
import { evidenceCompileTool } from './evidenceCompile';
import { stacSentinelNdviTool } from './stacSentinelNdvi';
import { envSolarTool } from './envSolar';
import { envAirQualityTool } from './envAirQuality';
import { geminiAreaSummaryTool } from './geminiAreaSummary';
import { createNeighborhoodProfileTool } from './neighborhoodProfile';
import { createTaxUdzSimulatorTool } from './taxUdzSimulator';
import { createCctComparablesTool } from './cctComparables';
import { floodRiskTool } from './floodRisk';
import { createDevelopmentPrecedentTool } from './developmentPrecedent';
import { createHeritageLookupTool } from './heritageLookup';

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
]);

function widen<TSchema>(
  tool: CapeWiseTool<TSchema>
): CapeWiseTool {
  return tool as unknown as CapeWiseTool;
}

export function createDefaultRegistry(
  deps: AgentEngineDeps
): CapeWiseTool[] {
  const registry: CapeWiseTool[] = [
    widen(spatialBufferTool),
    widen(spatialIntersectionTool),
    ...createCctFeatureTools(deps.fetch),
    widen(createParcelLookupTool(deps)),
    widen(createOsmQueryTool(deps)),
    widen(createOsmGeocoderTool(deps)),
    widen(stacSentinelNdviTool),
    widen(envSolarTool),
    widen(envAirQualityTool),
    widen(geminiAreaSummaryTool),
    widen(createNeighborhoodProfileTool(deps)),
    widen(createTaxUdzSimulatorTool(deps)),
    widen(evidenceCompileTool),
    widen(createCctComparablesTool(deps.fetch)),
    widen(floodRiskTool),
    widen(createDevelopmentPrecedentTool(deps)),
    widen(createHeritageLookupTool(deps)),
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
  }
  for (const name of REGISTERED_TOOL_NAMES) {
    if (!registry.some((tool) => tool.name === name)) {
      throw new Error(
        `agent registry drift: REGISTERED_TOOL_NAMES lists "${name}" but no registered tool has that name. ` +
          'Remove it from src/agent-core/tools/registry.ts or register the tool.'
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

const SCHEMA_ONLY_DEPS: AgentEngineDeps = {
  fetch: (async () => {
    throw new Error('schema-only registry does not support fetch');
  }) as unknown as typeof fetch,
  now: () => new Date(0),
  newId: () => 'schema-only',
};

let cachedToolInputSchemas: Map<string, Record<string, unknown>> | null = null;

/**
 * Returns the declared JSON Schema (`inputSchema`) for a registered tool name
 * without requiring runtime AgentEngineDeps. Derived lazily from
 * `createDefaultRegistry` so all 19 tools keep a single source of truth.
 */
export function getToolInputSchema(
  toolName: string
): Record<string, unknown> | undefined {
  if (!cachedToolInputSchemas) {
    const registry = createDefaultRegistry(SCHEMA_ONLY_DEPS);
    cachedToolInputSchemas = new Map(
      registry.map((tool) => [tool.name, tool.inputSchema])
    );
  }
  return cachedToolInputSchemas.get(toolName);
}