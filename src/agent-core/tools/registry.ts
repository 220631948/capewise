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
import type { AgentEngineDeps, AgentToolContext, CapeWiseTool } from '../types';
import {
  createToolEgressFetch,
  DEFAULT_EGRESS_MAX_RESPONSE_BYTES,
} from '../security/egressGuard';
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
import { createCoctMunicipalRatesTool } from './coctMunicipalRates';
import { createBylawRagSearchTool } from './bylawRagSearch';
import { valuationEstimateTool } from './valuationEstimate';
import { siteAssemblyEvaluateTool } from './siteAssemblyEvaluate';
import { parcelMcdaCompareTool } from './parcelMcdaCompare';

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
  'coct_municipal_rates',
  'bylaw_rag_search',
  'valuation_estimate',
  'site_assembly_evaluate',
  'parcel_mcda_compare',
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
 * Synchronous hostname-only HTTPS egress allowlist wrapper retained for
 * direct unit-level callers. `createDefaultRegistry` uses the full SSRF-safe
 * `createToolEgressFetch` from `../security/egressGuard` (which additionally
 * enforces credential rejection, `resolveHost` private-IP DNS blocking, and
 * `redirect: 'manual'` 3xx rejection).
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

/**
 * Per-tool response byte ceiling overrides. Tools not listed here inherit
 * DEFAULT_EGRESS_MAX_RESPONSE_BYTES (2 MB).
 * - heritage_lookup: 3 MB, aligned with MAX_RESPONSE_BYTES in
 *   src/services/planning/hpozLiveAdapter.ts for full ODP_SPLIT_3 HPOZ GeoJSON.
 */
export const TOOL_MAX_RESPONSE_BYTES: Readonly<Record<string, number>> = {
  heritage_lookup: 3_000_000,
};

function resolveToolMaxResponseBytes(toolName: string, override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
    return Math.floor(override);
  }
  return TOOL_MAX_RESPONSE_BYTES[toolName] ?? DEFAULT_EGRESS_MAX_RESPONSE_BYTES;
}

function createUninitializedEgressFetch(contextLabel: string): typeof fetch {
  return (() => {
    throw new Error(`Egress fetch guard accessed before ${contextLabel} initialization completed`);
  }) as typeof fetch;
}

function buildToolWithEgressGuard<TSchema>(
  build: (scopedDeps: AgentEngineDeps) => CapeWiseTool<TSchema>,
  baseDeps: AgentEngineDeps,
  options?: { maxResponseBytes?: number }
): CapeWiseTool {
  const templateTool = build({
    ...baseDeps,
    fetch: createUninitializedEgressFetch('tool'),
  });
  const maxResponseBytes = resolveToolMaxResponseBytes(
    templateTool.name,
    options?.maxResponseBytes
  );

  const wrappedTool: CapeWiseTool<TSchema> = {
    ...templateTool,
    handler: async (input: TSchema, ctx: AgentToolContext) => {
      const scopedFetch = createToolEgressFetch({
        toolName: templateTool.name,
        allowedHosts: templateTool.egress,
        baseFetch: baseDeps.fetch,
        resolveHost: baseDeps.resolveHost,
        maxResponseBytes,
        signal: ctx.signal,
      });
      const invocationTool = build({
        ...baseDeps,
        fetch: scopedFetch,
      });
      return invocationTool.handler(input, ctx);
    },
  };

  return widen(wrappedTool);
}

function buildToolsWithSharedEgressGuard(
  build: (scopedFetch: typeof fetch) => CapeWiseTool[],
  baseDeps: AgentEngineDeps,
  options?: { maxResponseBytes?: number }
): CapeWiseTool[] {
  const templateTools = build(createUninitializedEgressFetch('tool group'));
  if (templateTools.length === 0) {
    return templateTools;
  }

  const canonicalEgress = [...templateTools[0].egress].map((h) => h.trim().toLowerCase()).sort();
  for (const tool of templateTools.slice(1)) {
    const candidateEgress = [...tool.egress].map((h) => h.trim().toLowerCase()).sort();
    if (
      candidateEgress.length !== canonicalEgress.length ||
      candidateEgress.some((host, idx) => host !== canonicalEgress[idx])
    ) {
      throw new Error(
        `agent registry egress mismatch: grouped tool "${tool.name}" declares different egress hosts than "${templateTools[0].name}"`
      );
    }
  }

  return templateTools.map((templateTool) => {
    const maxResponseBytes = resolveToolMaxResponseBytes(
      templateTool.name,
      options?.maxResponseBytes
    );
    return {
      ...templateTool,
      handler: async (input: Record<string, unknown>, ctx: AgentToolContext) => {
        const scopedFetch = createToolEgressFetch({
          toolName: templateTool.name,
          allowedHosts: templateTool.egress,
          baseFetch: baseDeps.fetch,
          resolveHost: baseDeps.resolveHost,
          maxResponseBytes,
          signal: ctx.signal,
        });
        const invocationTools = build(scopedFetch);
        const target = invocationTools.find((t) => t.name === templateTool.name);
        if (!target) {
          throw new Error(`tool not built during invocation: ${templateTool.name}`);
        }
        return target.handler(input, ctx);
      },
    };
  });
}

export function createDefaultRegistry(
  deps: AgentEngineDeps
): CapeWiseTool[] {
  const registry: CapeWiseTool[] = [
    widen(spatialBufferTool),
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
    buildToolWithEgressGuard(createCoctMunicipalRatesTool, deps),
    buildToolWithEgressGuard(createBylawRagSearchTool, deps),
    widen(valuationEstimateTool),
    widen(siteAssemblyEvaluateTool),
    widen(parcelMcdaCompareTool),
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