<!--
FILE: research/competitive-intelligence/decisions/ai-spatial-assistant-spec.md
PURPOSE: Specification for the CapeWise AI Spatial Assistant — natural-language questions
         over parcel data answered with a verifiable, source-cited trace. Original design;
         no competitor assets, code, or layouts copied.
LAST-VERIFIED: 2026-11-27
CHANGE NOTES: 2026-11-27 initial spec from agent-core source audit plus competitive research.
-->

# CapeWise AI Spatial Assistant — Feature Specification

**Thesis:** a user asks *"what can I build on a 500 m² erf in Observatory?"* and gets an answer
where every figure carries a source, a date, and an evidence tier — or is stated as missing with
a reason. No invented numbers. The assistant is a *planned, audited* retrieval layer, not a
free-chat LLM.

Competitive basis: GoLOOk/Cape Town Open Data MCP (natural language over municipal data),
foncier-mcp (value + source + date + reason-null, "never estimate"), branch (tool-recipe audit
trail). CapeWise already owns the hard part — a typed tool registry over CoCT data — so the
differentiator is *explainability*, not another chat box.

---

## 1. What already exists (verified, not aspirational)

| Asset | Location | State |
|---|---|---|
| Pluggable engine | `src/agent-core/loop.ts` — `AgentEngine`, `BudgetGovernor(budgetRemainingCent, MAX_STEPS)` | Working, server + CLI shared |
| `createEngine(deps)` | `src/agent-core/index.ts:55` | Used by `server.ts` and `scripts/poc6-demo.ts` |
| Step cap | `MAX_STEPS = 8` (`src/agent-core/governor/BudgetGovernor.ts`) | Enforced |
| 16 registered tools | `src/agent-core/tools/*.ts` — `parcel_lookup`, `cct_parcels`, `cct_zoning`, `cct_valuations`, `cct_comparables`, `spatial_buffer`, `spatial_intersection`, `neighborhood_profile`, `flood_risk`, `tax_udz_simulator`, `evidence_compile`, `gemini_area_summary`, `env_airquality`, `env_solar`, `osm_query`, `osm_geocoder` | Registered in `createDefaultRegistry` |
| Three planners | `deterministicPlanner` (intent+radius), `hybridPlanner` (`planHybrid`/`planSync`), `llmPlanner` (`planWithLlm`, gemini-3-flash-preview JSON DAG) | All exported from `index.ts` |
| DAG validator | `src/agent-core/planner/dagValidator.ts` — `validateDagPlan`, `ALLOWED_TOOL_NAMES`, `$step` refs, Null-Island rejection | Working |
| HTTP surface | `POST /api/agent/run`, `POST /api/agent/stream` (`server.ts:4459`, `:4545`) | `requireAuth` + `geminiLimiter`; 2000-char query cap; control-char strip; session ring buffer w/ 5-min prune |
| PII middleware | `src/server/middleware/llmPayloadScrubber.ts` — `scrubLlmPayload`, 10 keys | **Applied to 4 routes, not to the agent routes** |
| MCP server | `src/mcp/capewiseMcpServer.ts` — 6 tools | Working |

### 1.1 Verified defect: 8 of 16 tools cannot be planned

`ALLOWED_TOOL_NAMES` (`src/agent-core/planner/dagValidator.ts:48`) lists 10 names. These 8
registered tools are absent, so any LLM plan naming them is rejected by the DAG validator and
the run fails — while the deterministic and hybrid planners can reach them:

`cct_comparables`, `neighborhood_profile`, `parcel_lookup`, `flood_risk`, `tax_udz_simulator`,
`gemini_area_summary`, `env_airquality`, `env_solar`

This is the single largest blocker for natural-language parcel Q&A: **a question that needs
comparables, flood risk, or neighbourhood context cannot be answered by the LLM planner at all.**

### 1.2 Verified gap: the agent routes are not scrubbed before LLM egress

`scrubLlmPayload` is mounted on `/api/gemini`, `/api/spatial-analyze`, `/api/gisAgent`, and
`/api/analytics/area-summary`. It is **not** mounted on `/api/agent/run` or `/api/agent/stream`.
The request body today carries only a `query` string (plus optional `center`/`erfNo`), so the
immediate exposure is limited — but `gemini_area_summary` fans out to `/api/gemini`, and any
future step that forwards *tool results* (which do contain parcel fields) to the LLM planner or
a synthesis step would ship owner data unscubbed. The rule must be structural, not remembered.

---

## 2. Feature scope

### P0 — must work before anyone can trust an answer

| ID | Feature | Notes |
|---|---|---|
| **A-P0-1** | Repair `ALLOWED_TOOL_NAMES` to the full registered set | One line + test. Unblocks everything else. |
| **A-P0-2** | Mount `scrubLlmPayload` on `/api/agent/run` and `/api/agent/stream` | Defence in depth; see §4. |
| **A-P0-3** | Provenance on every answer value | Reuse existing `evidence` arrays that tools already emit (`calculateNeighborhoodProfile` returns tier 0/1/2/'provider' items). No new format. |
| **A-P0-4** | "I don't know" as a first-class answer | If the plan yields no tier-0/1 evidence for a claim, the answer states the gap and its reason — never a filled-in number. Matches foncier-mcp. |
| **A-P0-5** | Null-Island + CRS discipline end to end | Already in the DAG validator; assert it in tests. |

### P1 — makes it usable

| ID | Feature |
|---|---|
| **A-P1-1** | Streaming trace UI: show each planned step, tool, and evidence item as it lands (the ring buffer already exists). |
| **A-P1-2** | Suggested-question chips derived from `classifyIntent` categories, so users learn what is answerable. |
| **A-P1-3** | Cited answer rendering: inline `[source · date · tier]` markers, click through to the parcel drawer. |

### P2 — leverage

| ID | Feature |
|---|---|
| **A-P2-1** | Expose `ask_capewise` over the MCP server (6 tools today; StreetSignal/Regrid both ship MCP). |
| **A-P2-2** | Recipe reuse: persist successful plans keyed by intent and replay them (branch pattern). |

---

## 3. Data sources and tools the assistant may use

All through the existing registry — no new egress:

- `parcel_lookup` — erf/address/SG26 → parcel record
- `cct_zoning` / `cct_valuations` — CoCT zoning polygons, valuation roll
- `cct_comparables` — comparable sales (needs A-P0-1 to be plannable)
- `neighborhood_profile` — amenity categories at 800/1500/3000 m
- `flood_risk`, `env_airquality`, `env_solar` — hazard/environment context
- `tax_udz_simulator` — UDZ eligibility, statutory disclaimer kept
- `spatial_buffer`, `spatial_intersection`, `osm_query`, `osm_geocoder`
- `evidence_compile` — assemble the tiered evidence array
- `gemini_area_summary` — prose synthesis, tier 2

**Egress all already declared per tool.** No new hosts are added by this feature.

---

## 4. Security constraints (binding)

1. `scrubLlmPayload` on **any** route that can reach an LLM, including the agent routes.
   The middleware's own header states the rule: "Add this middleware BEFORE the route handler
   for any LLM endpoint."
2. `scrubParcelData` semantics preserved: the 10 keys (`ownerName`, `ownerType`,
   `ownershipCategory`, `idNumber`, `owner_id`, `owner_email`, `titleDeedNumber`, `bondAmount`,
   `marketValue`, `purchasePrice`) must never reach Gemini. Tool *results* are in scope, not
   just request bodies.
3. Never log scrubbed values (middleware invariant).
4. Query cap 2000 chars + control-char stripping already present — keep.
5. `requireAuth` on every agent route; `budgetRemainingCent` bounds spend per run.
6. CoCT data is rights-UNVERIFIED for commercial redistribution; the assistant inherits the
   same gate as the suburb dashboard and the zoning screen. Indicative, never authoritative.

---

## 5. Acceptance criteria

- [ ] **A-P0-1:** a DAG plan naming each of the 16 registered tools validates; a plan naming an
      unregistered tool is rejected. Covered by a unit test over `validateDagPlan`.
- [ ] **A-P0-2:** `scrubLlmPayload` is mounted on `/api/agent/run` and `/api/agent/stream`,
      proven by a test that an owner-bearing payload is stripped before the handler runs.
- [ ] **A-P0-3:** every derived value in an agent run response carries `{source, date, tier}`.
- [ ] **A-P0-4:** a question with no supporting data returns an explicit "insufficient
      evidence" answer with the missing dataset named — never a fabricated figure.
- [ ] **A-P0-5:** `[0,0]` and non-WGS84 inputs are rejected with the structured codes the
      validator already emits.
- [ ] Gates: `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`.
- [ ] No new dependencies. No new egress hosts. FILE: header on every new source file.

## 6. Open questions for the owner

1. Is the assistant free (trust feature) or paid (tier)? It gates §4.6 rights exposure.
2. Should `gemini_area_summary` stay the synthesis step, or should synthesis be local template
   assembly over `evidence_compile` (cheaper, zero PII egress, but less fluent)?
3. Recipe reuse (A-P2-2) persists user plans — is that acceptable under POPIA for a
   tenant-scoped product?