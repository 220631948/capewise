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
 * LAST-VERIFIED: 2026-10-16 (current-state and source-boundary review)
 *   - 2026-09-07: Synchronized with D2 (Azure App Service host) and D16 (SSE stream).
 *
 * AI AGENT NOTES:
 *   - Do not import Express or Firebase inside src/agent-core/ (keep pure TS).
 * ============================================================
-->

# CapeWise Agent Architecture

> **Current-state boundary (2026-10-16):** This page describes target roles and mechanisms; it does not certify durable provenance storage or paid tenant-budget enforcement. The current loop uses an in-process estimated cost budget, not a commercial entitlement ledger. See [CURRENT_STATE_AUDIT.md](../audits/CURRENT_STATE_AUDIT.md) and [IMPLEMENTATION_VERIFICATION_MATRIX.md](../audits/IMPLEMENTATION_VERIFICATION_MATRIX.md).

## 1. Multi-Agent Role Model
- **Orchestrator (Planner)**: Receives queries, determines intent, formulates execution DAG, supervises progress, synthesizes final answer.
- **Analyst (Executor)**: Invokes spatial compute tools (buffers, intersections, cadastre queries, raster sampling).
- **Evidence Guardian (Observer)**: Validates geometry integrity, checks Null-Island rejection, ensures EPSG:4326 compliance, links assertions to EvidenceItems.
- **Provenance Ledger (target design):** records bi-temporal metadata and promotes findings; current audit has not verified a durable ledger across processes.

## 2. The Deterministic Execution Loop
The loop runs in `src/agent-core/loop.ts` and enforces:
- Max bounded iterations: `MAX_STEPS = 8`.
- DAG dependency resolution: steps declare inputs referencing earlier outputs (e.g. `{ parcels: { $step: "2" }, buffer: { $step: "1", field: "geometry" } }`).
- Early convergence: when all required assertions are satisfied, execution terminates immediately.
- Cost budgeting: checks an in-process estimate against the run budget before tool execution; it is not a paid entitlement or durable tenant billing ledger.

## 3. Streaming Protocol (Server-Sent Events)
The runtime exposes `POST /api/agent/stream` in `server.ts`:
- Event `step_start`: `{ stepId, toolName, rationale }`
- Event `step_complete`: `{ stepId, ok, durationMs, costCent }`
- Event `evidence`: `{ evidenceItem }`
- Event `token`: `{ textChunk }` (streamed LLM reasoning)
- Event `done`: `{ runResult }`
