/**
 * ============================================================
 * FILE: src/agent-core/index.ts
 * PURPOSE:
 *   Public entry point for the agent-core subsystem. Re-exports the engine,
 *   registry factory, planner, and the shared types/contracts so consumers
 *   (Express /api/agent/run adapter, future Cloud Run service, tests) import
 *   from one stable surface rather than reaching into submodules.
 *
 * RESPONSIBILITIES:
 *   - Re-export AgentEngine, createDefaultRegistry, findTool, plan, types.
 *   - Provide createEngine(deps): convenience factory returning a ready
 *     AgentEngine with the default registry bound.
 *
 * ARCHITECTURE ROLE:
 *   The only public face of src/agent-core. Internal modules (tools/*,
 *   planner/*) import between themselves; anything outside this index must
 *   import from here. Keeps module boundaries honest for Phase 4 extraction.
 *
 * KEY ELEMENTS:
 *   - createEngine
 *   - re-exported engine, registry, planner, types
 *
 * DEPENDENCIES:
 *   - ./loop (AgentEngine, plan)
 *   - ./tools/registry (createDefaultRegistry, findTool)
 *   - ./tools/osmQuery (createOsmQueryTool)
 *   - ./tools/osmGeocoder (createOsmGeocoderTool)
 *   - ./types
 *
 * DATA FLOW:
 *   Input:
 *     AgentEngineDeps (injected fetch/now/newId/parcelLookup)
 *   Output:
 *     AgentEngine instance ready for run(request, ctx)
 *
 * CHANGE NOTES:
 *   - 2026-09-06: V0 facade for POC 6 wiring.
 *   - 2026-09-06: Re-exported Phase 2 OSM factories (createOsmQueryTool,
 *     createOsmGeocoderTool) so CLI and future MCP surfaces share one contract.
 *   - 2026-09-07: Re-exported Dual-Mode Hybrid Planner (planHybrid), DAG
 *     validator, and STAC Sentinel-2 NDVI tool.
 *
 * AI AGENT NOTES:
 *   - Do not add server-only (firebase-admin / express) exports here; keep the
 *     surface importable from any Node runtime.
 *   - When the agent grows MCP tools, re-export them from this index too so
 *     the MCP server surface and the CLI share one contract.
 * ============================================================
 */
import { AgentEngine } from './loop';
import { createDefaultRegistry } from './tools/registry';
import type { AgentEngineDeps } from './types';

export function createEngine(deps: AgentEngineDeps): AgentEngine {
  return new AgentEngine(createDefaultRegistry(deps), deps);
}

export { AgentEngine };
export { createDefaultRegistry, findTool, REGISTERED_TOOL_NAMES } from './tools/registry';
export { createOsmQueryTool } from './tools/osmQuery';
export { createOsmGeocoderTool } from './tools/osmGeocoder';
export { createStacSentinelNdviTool, stacSentinelNdviTool } from './tools/stacSentinelNdvi';
export { createBylawRagSearchTool } from './tools/bylawRagSearch';
export { createCoctMunicipalRatesTool } from './tools/coctMunicipalRates';
export { plan, classifyIntent, extractRadiusMeters, extractRatesInputs } from './planner/deterministicPlanner';
export { planHybrid, planSync } from './planner/hybridPlanner';
export { validateDagPlan, ALLOWED_TOOL_NAMES } from './planner/dagValidator';
export { planWithLlm } from './planner/llmPlanner';
export { BudgetGovernor, MAX_STEPS, formatZarCents, sanitizeCent } from './governor/BudgetGovernor';
export {
  createToolEgressFetch,
  isPrivateIpAddress,
  EgressPolicyError,
  type EgressPolicyErrorCode,
  type ToolEgressFetchOptions,
} from './security/egressGuard';
export {
  GEMINI_FLASH_PREVIEW_MODEL,
  GIS_AGENT_MODEL,
  DEFAULT_GIS_AGENT_TIMEOUT_MS,
  GIS_AGENT_MAX_QUERY_LENGTH,
  GIS_AGENT_MAX_PHASE_LENGTH,
  GIS_UNTRUSTED_DATA_OPEN,
  GIS_UNTRUSTED_DATA_CLOSE,
  GIS_AGENT_ACTION_TYPES,
  GIS_AGENT_ERROR_MESSAGES,
  GIS_AGENT_SYSTEM_INSTRUCTION,
  GisAgentError,
  stripControlChars,
  normalizeTenantId,
  normalizeGisQuery,
  normalizeGisPhase,
  serializeUntrustedGisJson,
  buildGisAgentPrompt,
  buildGisAgentResponseSchema,
  parseGisAgentModelOutput,
  buildPendingGisReportDoc,
  buildCompleteGisReportUpdate,
  sanitizeGisAgentError,
  buildErrorGisReportUpdate,
  invokeGisAgentModel,
  startGisAgentJob,
  type GisAgentActionType,
  type GisReportDocRef,
  type GisAgentGenerateContentRequest,
  type GisAgentGenerateContentFn,
  type ParsedGisAgentOutput,
  type InvokeGisAgentOptions,
  type StartGisAgentJobParams,
  type StartGisAgentJobResult,
} from './gis/gisAgentService';
export * from './types';
export type { AgentEngineDeps };