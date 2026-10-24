<!--
FILE: docs/plans/2026-10-16-feat-ai-001-spatial-planner-agent.md
PURPOSE: Implementation-ready TDD plan for FEAT-AI-001 / PBI-023 (Autonomous Spatial Planner Agent with Gemini SSE streaming, DAG plan validation, PII scrubbing, and grounded spatial tools).
LAST-VERIFIED: 2026-10-16 (Batch 3 TDD Planning)
AUTHORITY: High (Approved Implementation Plan — Execution Requires Separate Authorization)
-->

# Implementation Plan — `PBI-023`: Autonomous Spatial Planner Agent (`FEAT-AI-001`)

> **For Autonomous Coding Agents:** REQUIRED SUB-SKILL: Use `executing-plans` or `test-driven-development` **only when implementation is explicitly authorized by the user**. Every task follows strict **Red-Green-Refactor** cycles using `node:test` + `node:assert/strict` + `npx tsx`.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-16-FEAT-AI-001-SPATIAL-PLANNER-AGENT` |
| **Backlog Item** | `PBI-023` (Spatial Planner Agent, `CAP-016`) |
| **Parent Specification** | [`docs/features/ai-agent/FEAT-AI-001-spatial-planner-agent.md`](../features/ai-agent/FEAT-AI-001-spatial-planner-agent.md) |
| **Architectural Decision** | [`docs/decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md`](../decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md), [`docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) |
| **Test Runner Mandate** | `npx tsx scripts/test-stream-and-mcp.ts` |
| **AI Contract Mandate** | [`docs/ai/gemini-integration.md`](../ai/gemini-integration.md) (PII `scrubParcelData`, `responseSchema`, `{fallback:true}` handling) |
| **Transport Mandate** | Server-Sent Events (`POST /api/agent/stream`) guarded by `requireAuth()` and `geminiLimiter` |

---

## 1. Goal & Architecture Overview

`FEAT-AI-001` provides CapeWise's autonomous spatial copilot, translating complex municipal planning bylaws, zoning setback tables, and statutory rates into clear, conversational property intelligence summaries.

The agent engine operates under a Dual-Mode Hybrid Architecture:
1. **Deterministic Spatial Planner & DAG Validator (`src/agent-core/`):** Constructs and validates an acyclic task graph of spatial queries before executing any model inference, eliminating speculative execution.
2. **Grounded Multi-Modal Streaming Engine (`server.ts`):** Streams markdown tokens and lifecycle events via Server-Sent Events (`POST /api/agent/stream`) while ensuring complete tenant isolation and PII protection.

---

## 2. Core Technical Invariants & Guardrails

1. **DAG Plan Validation (`validateDagPlan`):**
   - Validates plan structure before execution:
     - Detects and rejects cyclical dependencies (e.g. step 1 referencing output of future step 2).
     - Strictly rejects Null-Island `[0,0]` coordinates within spatial tool inputs.
     - Strictly rejects unregistered or malicious tool execution attempts.
2. **Server-Sent Events Protocol (`AgentStreamEvent`):**
   - Emits structured event stream:
     - `event: plan` (initial validated execution graph)
     - `event: step_start` / `event: step_complete` (lifecycle step tracking)
     - `event: tool_call` (grounded tool invocation)
     - `event: evidence_item` (verified spatial evidence artifact)
     - `event: complete` (final synthesized response)
3. **PII Sanitization Boundary:**
   - Natural person owner names and identity numbers are stripped via `scrubParcelData()` before serialization to Gemini or external prompts.
4. **Statutory Advisory Disclaimer:**
   - Appends mandatory advisory notice: `"AI-generated insights are indicative and advisory. Always verify against official municipal certificates."`
5. **Tenant Identity Context Binding & Security Debt (Audit 2026-10-16):**
   - Current implementation in `server.ts:5411-5412` extracts `userId` and `tenantId` from unverified request body fields (`body.userId`, `body.tenantId`) rather than extracting from `(req as AuthedRequest).auth`.
   - Target TDD Requirement: Refactor `POST /api/agent/stream` to bind `userId: decodedToken.uid` and `tenantId: identity.tenantId || decodedToken.tenantId` directly into `engine.run()`, matching `POST /api/agent/run` (`server.ts:5204-5205`) to prevent cross-tenant attribution.

---

## 3. Grounded Tool Inventory

The agent core registers strictly bounded, deterministic spatial tools:
- `spatial_buffer`: Buffer generation with distance clamping.
- `cct_parcels`: Cadastral parcel intersection queries.
- `dms2015_zoning`: Statutory permitted, additional, and consent use lookups.
- `coct_rates`: Statutory rate calculation via `SpatialComputationService.coctFY2025()`.
- `stac_sentinel_ndvi`: Sentinel-2 Earth Observation vegetation indices.
- `evidence_compile`: Structured dossier artifact compilation.

---

## 4. Test Verification Plan (TDD)

```bash
# 1. Run automated agent streaming and DAG validation test harness
npx tsx scripts/test-stream-and-mcp.ts

# 2. Run quality test suite and verify TypeScript build
npx tsc --noEmit
npm run test:quality
```

### Verification Criteria:
- DAG validator rejects cyclical step references.
- DAG validator rejects Null-Island `[0,0]` coordinates.
- DAG validator rejects unregistered rogue tools.
- Streaming execution emits all required lifecycle events (`plan`, `step_start`, `step_complete`, `tool_call`, `evidence_item`, `complete`).
- STAC Sentinel-2 tool executes correctly and enforces EPSG:4326.
