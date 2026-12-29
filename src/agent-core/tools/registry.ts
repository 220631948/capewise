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
 *     createDefaultRegistry enforcing tool.egress allowlists (blocks non-HTTPS,
 *     relative URLs, unallowlisted hosts, and empty egress tools). Note: does
 *     not disable HTTP redirects (redirect: 'manual') or resolve DNS to block
 *     private IPs; redirect pivots and DNS rebinding remain residual risks.
 *   - 2026-12-29: Registered thin underwriting adapter pack (valuation_estimate,
 *     site_assembly_evaluate, parcel_mcda_compare; all Tier-0, zero-cent, zero egress).
 *   - 2026-12-29: Registered coct_municipal_rates (Tier-0, zero-cent, zero-egress
 *     CoCT FY2026/27 post-SAPOA and FY2025 municipal rates calculator).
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
import { createStacSentinelNdviTool } from './stacSentinelNdvi';
import { envSolarTool } from './envSolar';
import { envAirQualityTool } from './envAirQuality';
import { geminiAreaSummaryTool } from './geminiAreaSummary';
import { createNeighborhoodProfileTool } from './neighborhoodProfile';
import { createTaxUdzSimulatorTool } from './taxUdzSimulator';
import { createCctComparablesTool } from './cctComparables';
import { floodRiskTool } from './floodRisk';
import { createDevelopmentPrecedentTool } from './developmentPrecedent';
import { createHeritageLookupTool } from './heritageLookup';
import { valuationEstimateTool } from './valuationEstimate';
import { siteAssemblyEvaluateTool } from './siteAssemblyEvaluate';
import { parcelMcdaCompareTool } from './parcelMcdaCompare';
import { createCoctMunicipalRatesTool } from './coctMunicipalRates';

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
  'valuation_estimate',
  'site_assembly_evaluate',
  'parcel_mcda_compare',
  'coct_municipal_rates',
]);

function widen<TSchema>(
  tool: CapeWiseTool<TSchema>
): CapeWiseTool {
  return tool as unknown as CapeWiseTool;
}

function extractRequestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  if (
    typeof input === 'object' &&
    input !== null &&
    'url' in input &&
    typeof input.url === 'string'
  ) {
    return input.url;
  }
  throw new Error('Egress policy blocked request: unsupported fetch target');
}

/**
 * Wraps a fetch implementation to enforce a tool's hostname-only HTTPS egress
 * allowlist (`tool.egress`).
 *
 * Enforces:
 * - Target URL must parse as an absolute URL (relative URLs fail cleanly).
 * - Protocol must be `https:`.
 * - Tools declaring an empty `egress` array are blocked from all fetches.
 * - Target hostname must be an exact case-insensitive match in `allowedHosts`.
 *
 * Residual risks (intentional minimal guard):
 * - Does NOT disable HTTP redirects (`redirect: 'manual'`), so a compromised
 *   or redirecting allowlisted host could still pivot via 3xx responses.
 * - Does NOT perform DNS resolution or private/link-local IP blocking, so DNS
 *   rebinding against allowlisted hostnames remains a residual risk.
 */
export function createEgressGuardedFetch(
  baseFetch: typeof fetch,
  allowedHosts: readonly string[],
  toolName: string
): typeof fetch {
  const normalizedAllowlist = new Set(
    allowedHosts
      .map((host) => host.trim().toLowerCase())
      .filter((host) => host.length > 0)
  );

  return (input, init) => {
    const rawUrl = extractRequestUrl(input);

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      throw new Error(
        `Egress policy blocked "${toolName}": invalid or relative URL "${rawUrl}"`
      );
    }

    if (parsedUrl.protocol !== 'https:') {
      throw new Error(
        `Egress policy blocked "${toolName}": non-HTTPS protocol "${parsedUrl.protocol}" is not permitted`
      );
    }

    if (normalizedAllowlist.size === 0) {
      throw new Error(
        `Egress policy blocked "${toolName}": tool declares no allowed egress hosts`
      );
    }

    const hostname = parsedUrl.hostname.toLowerCase();
    if (!normalizedAllowlist.has(hostname)) {
      throw new Error(
        `Egress policy blocked "${toolName}": host "${hostname}" is not in tool.egress`
      );
    }

    return baseFetch(input, init);
  };
}

function buildToolWithEgressGuard<TSchema>(
  deps: AgentEngineDeps,
  factory: (guardedDeps: AgentEngineDeps) => CapeWiseTool<TSchema>
): CapeWiseTool {
  const holder: { fetch?: typeof fetch } = {};
  const lazyGuardedFetch: typeof fetch = (input, init) => {
    if (!holder.fetch) {
      throw new Error(
        'Egress policy blocked request: tool fetch called before registration completed'
      );
    }
    return holder.fetch(input, init);
  };
  const tool = factory({ ...deps, fetch: lazyGuardedFetch });
  holder.fetch = createEgressGuardedFetch(deps.fetch, tool.egress, tool.name);
  return widen(tool);
}

function buildToolsWithEgressGuard(
  deps: AgentEngineDeps,
  factory: (guardedDeps: AgentEngineDeps) => CapeWiseTool[]
): CapeWiseTool[] {
  const holder: { fetch?: typeof fetch } = {};
  const lazyGuardedFetch: typeof fetch = (input, init) => {
    if (!holder.fetch) {
      throw new Error(
        'Egress policy blocked request: tool fetch called before registration completed'
      );
    }
    return holder.fetch(input, init);
  };
  const tools = factory({ ...deps, fetch: lazyGuardedFetch });
  const sharedHosts =
    tools.length === 0
      ? []
      : [
          ...tools
            .map((t) => new Set(t.egress.map((h) => h.trim().toLowerCase())))
            .reduce(
              (acc, next) => new Set([...acc].filter((host) => next.has(host)))
            ),
        ];
  const label = tools.map((t) => t.name).join('/') || 'unknown';
  holder.fetch = createEgressGuardedFetch(deps.fetch, sharedHosts, label);
  return tools;
}

export function createDefaultRegistry(
  deps: AgentEngineDeps
): CapeWiseTool[] {
  const registry: CapeWiseTool[] = [
    widen(spatialBufferTool),
    widen(spatialIntersectionTool),
    ...buildToolsWithEgressGuard(deps, (guardedDeps) =>
      createCctFeatureTools(guardedDeps.fetch)
    ),
    buildToolWithEgressGuard(deps, createParcelLookupTool),
    buildToolWithEgressGuard(deps, createOsmQueryTool),
    buildToolWithEgressGuard(deps, createOsmGeocoderTool),
    buildToolWithEgressGuard(deps, createStacSentinelNdviTool),
    widen(envSolarTool),
    widen(envAirQualityTool),
    widen(geminiAreaSummaryTool),
    buildToolWithEgressGuard(deps, createNeighborhoodProfileTool),
    buildToolWithEgressGuard(deps, createTaxUdzSimulatorTool),
    widen(evidenceCompileTool),
    buildToolWithEgressGuard(deps, (guardedDeps) =>
      createCctComparablesTool(guardedDeps.fetch)
    ),
    widen(floodRiskTool),
    buildToolWithEgressGuard(deps, createDevelopmentPrecedentTool),
    buildToolWithEgressGuard(deps, createHeritageLookupTool),
    widen(valuationEstimateTool),
    widen(siteAssemblyEvaluateTool),
    widen(parcelMcdaCompareTool),
    buildToolWithEgressGuard(deps, createCoctMunicipalRatesTool),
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