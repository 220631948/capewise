<!--
 * ============================================================
 * FILE: docs/architecture/agent-architecture.md
 * PURPOSE:
 *   Architectural specification for the CapeWise agent core runtime.
 *   Defines the 4-role design, execution loop, state machine, evidence
 *   capture, and error degradation protocols.
 *
 * RESPONSIBILITIES:
 *   - Define agent roles: Orchestrator, Analyst, Evidence Guardian, Ledger
 *   - Specify the Plan -> Execute -> Observe -> Reflect state machine
 *   - Detail the Dual-Mode Hybrid Planner (Deterministic + Gemini 3 Flash Preview)
 *   - Detail per-tenant budget estimation and cost governance
 *
 * ARCHITECTURE ROLE:
 *   Core reference for src/agent-core/ implementation and testing.
 *
 * KEY ELEMENTS:
 *   - AgentRole, AgentPlan, AgentPlanStep, AgentStepResult, AgentRunResult
 *   - MAX_STEPS = 8 execution loop with step-parameter resolution ($step.field)
 *   - Server-Sent Events (SSE) streaming protocol
 *
 * DEPENDENCIES:
 *   - src/agent-core/types.ts, src/agent-core/loop.ts, server.ts
 *
 * DATA FLOW:
 *   Input: Natural-language query string, center coordinates, radius, tenant ID
 *   Output: AgentRunResult with steps, evidence, total cost, badges, and answer
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Synchronized with D2 (Azure App Service host) and D16 (SSE stream).
 *
 * AI AGENT NOTES:
 *   - Do not import Express or Firebase inside src/agent-core/ (keep pure TS).
 * ============================================================
 -->

# CapeWise Agent Architecture

## 1. Multi-Agent Role Model
- **Orchestrator (Planner)**: Receives queries, determines intent, formulates execution DAG, supervises progress, synthesizes final answer.
- **Analyst (Executor)**: Invokes spatial compute tools (buffers, intersections, cadastre queries, raster sampling).
- **Evidence Guardian (Observer)**: Validates geometry integrity, checks Null-Island rejection, ensures EPSG:4326 compliance, links assertions to EvidenceItems.
- **Provenance Ledger**: Records durable bi-temporal metadata, promotes ephemeral findings to Tier 1 Analysis Objects or Tier 2 Sealed Findings.

## 2. The Deterministic Execution Loop
The loop runs in `src/agent-core/loop.ts` and enforces:
- Max bounded iterations: `MAX_STEPS = 8`.
- DAG dependency resolution: steps declare inputs referencing earlier outputs (e.g. `{ parcels: { $step: "2" }, buffer: { $step: "1", field: "geometry" } }`).
- Early convergence: when all required assertions are satisfied, execution terminates immediately.
- Cost budgeting: verifies `tenantBudget >= tool.costEstimateCent` before every step.

## 3. Streaming Protocol (Server-Sent Events)
The runtime exposes `POST /api/agent/stream` in `server.ts`:
- Event `step_start`: `{ stepId, toolName, rationale }`
- Event `step_complete`: `{ stepId, ok, durationMs, costCent }`
- Event `evidence`: `{ evidenceItem }`
- Event `token`: `{ textChunk }` (streamed LLM reasoning)
- Event `done`: `{ runResult }`
