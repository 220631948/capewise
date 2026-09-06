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
export { createDefaultRegistry, findTool } from './tools/registry';
export { createOsmQueryTool } from './tools/osmQuery';
export { createOsmGeocoderTool } from './tools/osmGeocoder';
export { plan, classifyIntent, extractRadiusMeters } from './planner/deterministicPlanner';
export * from './types';
export type { AgentEngineDeps };