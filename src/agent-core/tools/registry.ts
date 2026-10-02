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
 *
 * DEPENDENCIES:
 *   - ./spatialBuffer (spatialBufferTool)
 *   - ./spatialIntersection (spatialIntersectionTool)
 *   - ./cctFeatureTools (createCctFeatureTools)
 *   - ./parcelLookup (createParcelLookupTool)
 *   - ./osmQuery (createOsmQueryTool)
 *   - ./osmGeocoder (createOsmGeocoderTool)
 *   - ./evidenceCompile (evidenceCompileTool)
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
 *   - 2026-10-01 (F1): Registered the 4 planning intelligence tools
 *     (planning_prescreen, parcel_potential, accessibility_isochrones,
 *     climate_resilience) so findTool matches dagValidator ALLOWED_TOOL_NAMES.
 *
 * AI AGENT NOTES:
 *   - Every tool that opens an egress channel must declare egress hosts in its
 *     tool.egress field; the egress allowlist in server.ts /api/proxy is the
 *     enforcement boundary.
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
import { planningPrescreenTool } from './planningPrescreen';
import { parcelPotentialTool } from './parcelPotential';
import { accessibilityIsochronesTool } from './accessibilityIsochrones';
import { climateResilienceTool } from './climateResilience';

export type {
  CapeWiseTool,
  AgentEngineDeps,
} from '../types';

function widen<TSchema>(
  tool: CapeWiseTool<TSchema>
): CapeWiseTool {
  return tool as unknown as CapeWiseTool;
}

export function createDefaultRegistry(
  deps: AgentEngineDeps
): CapeWiseTool[] {
  return [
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
    widen(planningPrescreenTool),
    widen(parcelPotentialTool),
    widen(accessibilityIsochronesTool),
    widen(climateResilienceTool),
    widen(evidenceCompileTool),
  ];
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