<!--
FILE: docs/qa/AGENT_RUNTIME_AUDIT.md
PURPOSE: Source-only audit of agent planning, tool execution, authorization, budgets, lifecycle, and evidence safety.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Read-only audit across src/agent-core/**, src/mcp/**, src/services/geminiService.ts,
  src/services/spatialAnalysisBus.ts, src/functions/gisAgent.ts, and agent adapters in server.ts.
  No external LLM/API calls, tests that call external providers, database reads, or data writes were
  performed. Complements docs/qa/MCP_SECURITY_AUDIT.md.
-->

# Agent Runtime, Tool Execution, and Safety Audit

**Date:** 2026-11-02  
**Scope:** `src/agent-core/**` (engine, planner, tools, registry, governor), `src/mcp/**, src/services/geminiService.ts`, `src/services/spatialAnalysisBus.ts`, `src/functions/gisAgent.ts`, agent adapters in `server.ts`.  
**Mode:** Source-only read-only audit. No external calls.

---

## 1. Scope and method

Every file under `src/agent-core/` was read in full: `index.ts`, `loop.ts`, `types.ts`, `governor/BudgetGovernor.ts`, all of `planner/` (`hybridPlanner.ts`, `deterministicPlanner.ts`, `llmPlanner.ts`, `dagValidator.ts`, `planner/index.ts`), all of `tools/` (`registry.ts`, `cctFeatureTools.ts`, `arcGisQuery.ts`, `spatialBuffer.ts`, `spatialIntersection.ts`, `evidenceCompile.ts`, `osmQuery.ts`, `osmGeocoder.ts`, `stacSentinelNdvi.ts`, `envSolar.ts`, `envAirQuality.ts`, `geminiAreaSummary.ts`, `parcelLookup.ts`, `neighborhoodProfile.ts`, `taxUdzSimulator.ts`), plus `src/mcp/capewiseMcpServer.ts`, `src/services/geminiService.ts`, `src/services/spatialAnalysisBus.ts`, `src/functions/gisAgent.ts`, and the `/api/agent/*` and `/api/mcp/*` adapters in `server.ts`.

The scoped instruction chain was verified: root `AGENTS.md` §13 governs agent-core; `src/agent-core/AGENTS.md` and `src/mcp/AGENTS.md` add only local scope (no conflicting invariants). Canonical contract lives in `docs/engineering/domains/agent-core.md`.

---

## 2. Runtime map

| Stage | Implementation | Observed behavior |
|---|---|---|
| Request boundary | `POST /api/agent/run` and `/api/agent/stream` (`server.ts:5500-5556,5586-5761`) | Both use `geminiLimiter` + `requireAuth()`; verified UID/tenant placed in `AgentToolContext`; fixed `budgetRemainingCent: 200`. |
| Planner selection | `planHybrid()` (`src/agent-core/planner/hybridPlanner.ts:49-69`) | Deterministic intent path for known intents; `gemini-3-flash-preview` JSON-DAG fallback only when intent is `'unknown'`; invalid/unavailable LLM result falls back to deterministic planning. |
| DAG validation | `validateDagPlan()` (`src/agent-core/planner/dagValidator.ts:130-206`) | Step count [1,8], tool allowlist, unique stepIds, backward-only `$step` refs (targetIndex < step index), coordinate bounds + Null-Island rejection. |
| Tool registry / loop | `createDefaultRegistry()` → `AgentEngine.run()` (`registry.ts:89-107`, `loop.ts:83-225`) | Per-engine tool list; sequential execution up to `MAX_STEPS=8`; per-step budget check; per-event SSE streaming. |
| Step input resolution | `resolveInput`/`resolveReference` (`loop.ts:227-267`) | Resolves `{ $step: 'N' }` and `{ $step: 'N', field: 'x' }` against prior step results; throws (fail fast) on missing/unavailable step. |
| Evidence | `EvidenceItem[]`, `answerFromSteps` (`loop.ts:150-160,193-293`) | Tool evidence collected/deduped by id; advisory footer appended to answer; no provenance validation of evidence origin. |
| Alternate callable | `src/functions/gisAgent.ts` | Firebase callable; authenticates caller, binds to UID, routes phase work against UID's Firestore state doc. Separate from agent-core engine. |

---

## 3. Agent loop and planner analysis

### 3.1 Planner selection — deterministic vs. LLM fallback

**Finding (design intent, confirmed in source).** `planHybrid()` first runs `classifyIntent()` (keyword rules over four intents: `parcels_in_buffer`, `zoning_at_point`, `valuation_lookup`, `tax_udz_inquiry`). For any known intent it returns the deterministic `planDeterministic()`. Only when intent is `'unknown'` does it call `planWithLlm()` (gemini-3-flash-preview JSON-DAG), validate it with `validateDagPlan()`, and fall back to deterministic if the LLM returns null/invalid.

**Assessment.** Sound fail-closed design: LLM output is never handed to the loop without DAG validation, and any LLM failure degrades to the deterministic planner. `planWithLlm()` returns `null` on missing `GEMINI_API_KEY`, invalid JSON, quota, or DAG rejection — so planner failure is silent and graceful, not loud.

**Gap:** The LLM fallback prompt (llmPlanner.ts:46-76) places the raw user query inside a quoted string without an explicit untrusted-input instruction. Tool allowlisting + plan-shape constraints bound the action surface, but prompt text can still influence arguments/rationales/evidence payloads. Treat query and model-produced fields as untrusted at every tool boundary.

### 3.2 DAG validation — cycles rejected

**Finding (confirmed in source).** `validateDagPlan()` enforces:
- step count between 1 and 8 (`dagValidator.ts:145-147`);
- every `toolName` in `ALLOWED_TOOL_NAMES` (`:167-169`);
- unique `stepId`s (`:162-165`);
- `$step` references point strictly backward (`targetIndex < i`, `:189-195`), which eliminates cycles;
- `scanObjectForCoordinates()` rejects non-finite, out-of-range, and Null-Island `[0,0]` coordinates (`:66-107`).

**Assessment.** Strong: cycles and forward references are rejected before any tool handler or egress call. Null-Island guard present. One nuance: the validator does **not** require a terminal `evidence_compile` step despite the SYSTEM_PROMPT instructing the LLM to always emit one (llmPlanner.ts:74). A valid plan could omit evidence compilation.

### 3.3 Step referencing — fail fast on missing input

**Finding (confirmed in source).** `resolveReference` (`loop.ts:250-267`) throws when:
- the referenced step is missing, not ok, or has no result (`:255-257`);
- the step produced no JSON content (`:258-261`);
- the referenced field is absent (returns `undefined`, `:264`).

`loop.ts:130` calls `resolveInput` before any handler dispatch, so a bad `$step` reference fails before tool execution.

**Assessment.** Correct fail-fast behavior; no fabrication of missing input. This matches the contract in `src/agent-core/AGENTS.md`.

### 3.4 MAX_STEPS enforcement

**Finding (confirmed in source).** `MAX_STEPS = 8` (`BudgetGovernor.ts:28`). The loop slices `planned.steps.slice(0, MAX_STEPS)` (`loop.ts:112`) and `BudgetGovernor.checkStep` rejects once `stepIndex >= maxSteps` (`BudgetGovernor.ts:93-101`). If `planned.steps.length > MAX_STEPS`, a `'partial'` badge is added (`loop.ts:189-191`).

**Assessment.** Enforced at both the slice and per-step budget-check layers. No step executes beyond 8.

### 3.5 Tool result handling — validation gaps

**Finding.** Tool results are pushed into `stepResults` with `ok`/`error` (`loop.ts:168`) and evidence is merged with id-dedup (`loop.ts:150-160`). However:
- **No runtime validation of tool input against `inputSchema`** — `loop.ts:142` casts `resolvedInput` to `Record<string, unknown>` and calls `tool.handler` directly. `inputSchema` exists on `CapeWiseTool` (`types.ts:116-128`) but is never consulted by the loop.
- **No result sanitization** — results flow into `answerFromSteps` and SSE events as-is; no HTML/escaping or PII redaction of tool output before display/stream.
- **No evidence provenance validation** — `evidence_compile` tool accepts `input.items` and returns them verbatim (`evidenceCompile.ts:78-97`); the loop does not verify each evidence item's `source`/`tier`/`sourceUrl` against actual captured outputs.

---

## 4. Tool execution analysis

### 4.1 Argument validation

Each tool declares a `inputSchema` (JSON-schema-like) in `CapeWiseTool` (`types.ts:119`). Individual tools validate at handler entry:
- `spatialBuffer`: center range + Null-Island + radius finite/positive (`spatialBuffer.ts:75-112`);
- `cctFeatureTools`: rely on `queryFeatureServer` + ArcGIS (`cctFeatureTools.ts:146-271`);
- `osmQuery`: trims query, clamps timeout to [1,180]s, maxElements to [1,500] (`osmQuery.ts:136-148`);
- `osmGeocoder`: mutually exclusive forward/reverse, Null-Island/range guard, limit clamp to 5 (`osmGeocoder.ts:138-160`);
- `stacSentinelNdvi`: bbox range + Null-Island guard (`stacSentinelNdvi.ts:101-110`);
- `taxUdzSimulator`: capex positive number, projectType enum, coord via `assertValidWgs84Coord` (`taxUdzSimulator.ts:109-120`);
- `neighborhoodProfile`: center guard + allowlisted radius {800,1500,3000} (`neighborhoodProfile.ts:77-165`);
- `envSolar`/`envAirQuality`/`geminiAreaSummary`: EPSG:4326 + Null-Island guards (`envSolar.ts:70-75`, etc.).

**Gap:** The loop never enforces `inputSchema` (noted in §3.5). Handler-level validation is the only enforcement, so any future adapter that bypasses handlers or a planner that emits malformed-but-allowlisted tool names could pass invalid args.

### 4.2 Result sanitization

**Finding.** No sanitization/escaping layer exists between tool results and the answer string or SSE stream. `answerFromSteps` extracts text content from step results and joins them, then appends a generic advisory footer (`loop.ts:269-293`). Tool JSON data is passed through to `stepResults[].result` and streamed in `step_complete` events (`types.ts:197-207`) without redaction.

**Assessment.** Low risk today because tool outputs are structured data (not arbitrary HTML), but there is no guarantee a future tool won't emit caller-controlled text that reaches the UI unaffiliated.

### 4.3 Tool call authorization — metadata only, not enforced in engine

**Finding.** `CapeWiseTool.requiresAuth` (`types.ts:122`) and `egress` (`types.ts:123`) exist as descriptive metadata. `AgentEngine.run()` does **not** inspect `requiresAuth` or `egress` before dispatching (`loop.ts:129-146`). The registry only assembles tools (`registry.ts:89-107`).

**Mitigation in adapters:** `POST /api/agent/run` and `/api/agent/stream` both require `requireAuth()` (`server.ts:5500,5586`), so the current Express surface is authenticated. MCP remote routes use `authenticateMcp` (`server.ts:5809-5854`). Direct engine consumers or future adapters do not inherit a guard from tool metadata.

### 4.4 Excessive / circular tool calls

Cycles are prevented at plan-validation time (backward-only `$step` refs, `dagValidator.ts:189-195`). `MAX_STEPS=8` caps total executions. There is **no** detection of repeated identical calls (e.g., the same tool invoked with identical args across steps) — not a cycle, but a potential waste loop if a planner emits redundant steps.

### 4.5 Failure recovery

**Finding.** Per-step try/catch in `loop.ts:129-165`: failures set `ok=false`, push `'partial'` badge, and continue to the next step. No step aborts the whole run (unless budget exhausted).

**Gap — budget reservation not rolled back on failure.** `BudgetGovernor.reserve()` (`:124-153`) deducts from `remainingBudgetCents` before the handler runs, and `commit()` (`:158-164`) is called only on success. The catch block never calls `rollback()` (`BudgetGovernor.ts:169-174`), despite that API existing. With current zero-cost tools this has no monetary effect, but it is a latent defect once positive `costEstimateCent` values are introduced.

### 4.6 Cancellation

**Finding.** No `AbortSignal`/deadline/retry contract in `AgentEngine.run()` (`loop.ts:83-225`). The stream-close handler in `server.ts:5717-5719` only clears the keep-alive interval; the asynchronous `engine.run()` continues to completion (`server.ts:5721-5756`). Individual providers clamp their own timeouts (osmQuery 180s cap, osmGeocoder 15s, MCP transit 6000ms), but there is no single run-level cancellation.

---

## 5. Data provenance analysis

### 5.1 Evidence tiers labeled

**Finding.** `EvidenceItem.tier` is `0 | 1 | 2` (`types.ts:95`), with the tier table in `src/agent-core/AGENTS.md` (§ Evidence tiers):
- Tier 0 = computed locally (buffer, intersection) — `source: 'computed'`;
- Tier 1 = open data over the wire (CCT ArcGIS, OSM, STAC) — `source: 'cct-open-data'|'osm'|'stac-sentinel2'`;
- Tier 2 = proprietary intelligence (gemini_area_summary) — `source: 'gemini-area-summary'`.

All agent-core tools emit `EvidenceItem[]` with tier, source, sourceUrl, assertions, confidence. External wire data is always Tier 1, never Tier 0 (per `docs/engineering/domains/agent-core.md:53-54`).

**Gap:** `envSolar`/`envAirQuality` handlers previously emitted Tier-1 evidence for lookups they never performed; this was corrected (envSolar.ts:35-38 now emits empty evidence until a real response is obtained; envAirQuality still emits Tier-1 evidence for a lookup it does not perform — see remediation).

### 5.2 Advisory-only labeling on spatial outputs

**Finding.** `answerFromSteps` appends: `"Advisory: AI-generated insights are indicative and advisory. Always verify against official municipal certificates."` (`loop.ts:289-292`), deduplicated if already present. The `geminiAreaSummaryTool` emits a Tier-2 evidence item asserting `"Tier-2 interpretation only; facts must cite Tier-0/1 evidence ids."` (`geminiAreaSummary.ts:110`).

**Assessment.** Advisory labeling present at the answer layer and Tier-2 evidence layer. D9 (agent forbidden from asserting valuations/zoning/areas/coordinates without tier-0/1 evidence) is a design rule; enforcement is via planner/tool contracts rather than a runtime gate that blocks numeric assertions.

### 5.3 Missing GEMINI_API_KEY — graceful degradation

**Finding.**
- `planWithLlm()` returns `null` when no key resolves (`llmPlanner.ts:82-88`), so `planHybrid()` drops to deterministic planning.
- `server.ts /api/gemini` returns `{text: null, fallback: true, warning: ...}` with HTTP 200 when the key is missing (`server.ts:1576-1594`), not an error.
- `geminiService` client paths degrade to local deterministic fallbacks (`streamLocalMarketChat`, `streamLocalParcelInsights`) or return null for guests (`geminiService.ts:162-175,282-320,389-414`).

**Assessment.** Graceful degradation confirmed: missing key is not an error path; the system serves deterministic/local responses.

---

## 6. Failure recovery analysis

| Failure mode | Behavior | Gap |
|---|---|---|
| LLM unavailable / quota | `planWithLlm` returns null → deterministic fallback; `geminiService` returns `fallback:true` 200 or local fallback | None significant — graceful |
| Missing GEMINI_API_KEY | Same as above | None |
| Tool handler error | Per-step catch → `ok=false`, `'partial'` badge, continue | Budget reservation not rolled back (§4.5) |
| Provider timeout | Individual tool timeouts (osm 180s, geocoder 15s); no run-level deadline | No single cancellation/deadline contract (§4.6) |
| Circuit breaker | None found | No failing-tool disablement |

**Circuit breakers:** None implemented. No tool is temporarily disabled after repeated failures.

---

## 7. Prioritized remediation plan

| Priority | Finding | Recommended remediation | Effort |
|---|---|---|---|
| **P0** | Budget reservation not rolled back on tool failure (`loop.ts:162-165` vs `BudgetGovernor.rollback`) | Call `governor.rollback(reservation.reservedCent)` in the catch block; add a unit test | Small |
| **P0** | Tool `inputSchema` never enforced at runtime (`loop.ts:142`) | Validate resolved input against `tool.inputSchema` before dispatch; reject invalid with structured error | Medium |
| **P1** | Stream sessions not bound to authenticated owner (`server.ts:5565-5575,5631-5659`) | Store UID/tenant with each `AgentRunSession`; reject cross-owner attach/replay | Medium |
| **P1** | `evidence_compile` accepts caller/planner-supplied items without provenance verification | Derive compile inputs only from captured prior-step evidence; verify source/tier/id per item | Medium |
| **P1** | No run-level cancellation / deadline / AbortSignal | Propagate an abort signal through the loop; honor client disconnect | Medium |
| **P2** | `envAirQuality` emits Tier-1 evidence for a lookup it does not perform | Emit empty evidence until a real provider response is obtained (mirror envSolar fix) | Small |
| **P2** | No circuit breaker for repeatedly failing tools | Track per-tool failure count; temporarily disable or skip after N failures | Medium |
| **P2** | Result sanitization / PII redaction missing before stream/display | Add output redaction boundary; scrub PII from tool results before SSE/UI | Medium |
| **P3** | No detection of repeated identical tool calls | Optional dedupe of consecutive identical (tool, args) invocations | Small |
| **P3** | `requiresAuth` / `egress` metadata descriptive only | Either enforce in engine or document as adapter-boundary only | Small |

---

## 8. Verification limits

- No external LLM, MCP client, provider, or API call was made.
- `scripts/poc6-demo.ts`, `scripts/test-stream-and-mcp.ts`, `scripts/test_capewise_mcp_server.ts` were inspected but not run (they perform live fetches).
- `npx tsc --noEmit`, `npx eslint`, and `npm run test:quality` were not executed as part of this audit.
- Deployed Functions / server behavior / live session isolation remain unverified.

This document is a source-only finding record. It does not modify any source code.