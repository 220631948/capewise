<!--
FILE: docs/archive/historical-audits/agents-swarm/teamwork/teamwork_preview_explorer_survey_3/BRIEFING.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# BRIEFING — 2026-09-28T13:36:00Z

## Mission
Survey and investigate the current implementation and requirements for R3 & A3 (Hybrid DAG Spatial Intelligence & Execution Engine), R4 (Contextual UI/UX Integration in RightDetailDrawer & Command Bar), and R5 (Zoom-Gated Performance & LRU Caching).

## 🔒 My Identity
- Archetype: Teamwork explorer
- Roles: Read-only investigation: analyze problems, synthesize findings, produce structured reports
- Working directory: /home/mr/Desktop/firebase-project/.agents/teamwork/teamwork_preview_explorer_survey_3
- Original parent: cfabdec3-d8c4-47a9-8169-e24b8ef2bf0b
- Milestone: Milestone 3 & Milestone 4 Survey

## 🔒 Key Constraints
- Read-only investigation — do NOT implement
- Base analysis on verified file paths and line numbers
- Follow Handoff Protocol (Observation, Logic Chain, Caveats, Conclusion, Verification Method)
- Communicate back to parent agent via send_message

## Current Parent
- Conversation ID: cfabdec3-d8c4-47a9-8169-e24b8ef2bf0b
- Updated: not yet

## Investigation State
- **Explored paths**:
  - `src/agent-core/`: `index.ts`, `types.ts`, `loop.ts`, `planner/` (`hybridPlanner.ts`, `deterministicPlanner.ts`, `llmPlanner.ts`, `dagValidator.ts`), `tools/` (`registry.ts`, `spatialBuffer.ts`, `spatialIntersection.ts`, `evidenceCompile.ts`, `stacSentinelNdvi.ts`, etc.)
  - `server.ts`: `/api/agent/run`, `/api/agent/stream` (SSE), `/api/admin/sync-user-roles`
  - `src/components/`: `RightDetailDrawer.tsx`, `PropertySpatialContextCard.tsx`, `Parcel3DMassingCard.tsx`, `SpatialCommandBar.tsx`, `AgentExecutionDrawer.tsx`, `UnifiedIntelligenceRail.tsx`, `UnifiedMapContainer.tsx`, `MapContainer.tsx`
  - `src/services/`: `DataGovernor.ts`, `tileCacheService.ts`, `ZoningEnvelopeMassingService.ts`, `EvidenceFindingService.ts`
  - `src/registry/mapLayerRegistry.ts`, `src/hooks/useVectorLayer.ts`, `src/lib/arcgis.ts`, `src/hooks/useOfflineTileFallback.ts`
  - Automated tests: `test_zoning_envelope_massing.ts`, `test_spatial_context_providers.ts`, `security-guardrails.test.ts`, `auth-guard.test.ts`, `tsc --noEmit`, `eslint src/`
- **Key findings**:
  - `dagValidator.ts` restricts allowed tools to only 9 names, rejecting newer tools (`env_solar`, `env_airquality`, `gemini_area_summary`, `neighborhood_profile`, `parcel_lookup`) and lacking a zoning envelope massing tool.
  - Deterministic planner aggressively intercepts buffer queries, bypassing the LLM DAG planner even for multi-criteria analytical queries.
  - `RightDetailDrawer.tsx` fragments property context across 12 tabs with a mock demo heritage overlay; needs a unified property intelligence dossier view.
  - `SpatialCommandBar.tsx` only parses basic attribute filters; lacks geocoding, layer discovery, and DAG execution triggering to `UnifiedIntelligenceRail`.
  - `AgentExecutionDrawer.tsx` has hardcoded mock data and is only in `ProjectDetailPage`, whereas `MapPage` uses `UnifiedIntelligenceRail`.
  - Dense vector layers (`erf_boundaries`, `zoning_dms`) are gated at zoom 13 instead of zoom 14+ in `mapLayerRegistry.ts` and `useVectorLayer.ts`.
  - `tileCacheService.ts` (IndexedDB LRU) is only hooked to `MapContainer.tsx`, which is completely unreferenced/orphaned in `src/`. `MapPage.tsx` uses `UnifiedMapContainer.tsx` and never invokes `useOfflineTileFallback()`.
  - `security-guardrails.test.ts` has 1 regression assertion failure due to `/api/admin/sync-user-roles` refactoring in `server.ts`.
- **Unexplored areas**:
  - Full production Azure App Service deployment behavior under high concurrency.

## Key Decisions Made
- Documented findings following the 5-component Handoff Protocol for Milestone 3 & 4 implementation.

## Artifact Index
- DISPATCH.md — Recorded dispatch message
- BRIEFING.md — Persistent context & memory
- progress.md — Liveness heartbeat & task progress
- handoff.md — Final structured handoff report
