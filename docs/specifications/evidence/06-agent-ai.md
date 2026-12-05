<!--
FILE: docs/specifications/evidence/06-agent-ai.md
PURPOSE: Forensic evidence pack from the 2026-10-07 repository audit that underpins the docs/specifications/ suite.
LAST-VERIFIED: 2026-10-07 (imported verbatim from the /tmp/capewise-spec forensic scratch tree on 2026-10-07; secret values redacted at import, nothing else altered.)
CHANGE NOTES: No secret patterns found; unchanged.
  - 2026-11-30: repository-location line rewritten to "this repository's working tree". It previously named `/home/mr/Desktop/firebase-project`, an unrelated checkout that is not present on this machine. Wording only — no citation, line number, probe result or verdict was re-run or changed.
-->

# Evidence Pack 06 — DOMAIN: agent-ai (AI integration + agent engine)

Forensic, read-only pass over the CapeWise repository. All line numbers were observed by the
author in this session. Repo root: this repository's working tree (all citations below are repository-relative).
Evidence precedence applied: executable code > schema > tests > config > types > UI > docs > comments.

Tagging: **FACT** = cited file:line or command actually run. **INFERRED** = stated chain.
**TBD** = not resolvable from the repo.

---

## 1. Scope

Covered (read in full or in relevant part):

- `src/agent-core/**` — `index.ts`, `loop.ts`, `types.ts`, `governor/BudgetGovernor.ts`,
  `planner/{index,deterministicPlanner,hybridPlanner,llmPlanner,dagValidator}.ts`,
  `tools/{registry,arcGisQuery,cctFeatureTools,parcelLookup,spatialBuffer,spatialIntersection,osmQuery,osmGeocoder,stacSentinelNdvi,envSolar,envAirQuality,geminiAreaSummary,neighborhoodProfile,taxUdzSimulator,evidenceCompile}.ts`
- `server.ts` AI/agent surface: `/api/gemini` (1373–1894), `/api/spatial-analyze` (1896–1997),
  `/api/gisAgent` (4745–4875), `/api/agent/run` (4877–4928), `/api/agent/stream` (4958–5129),
  MCP transport endpoints (5131–5212), `/api/analytics/area-summary` (5319–5415),
  `/api/analytics/bigquery` (5419+), `/api/proxy` allowlist (664–690), `/api/planning/agent/execute`
  (6197–6212), limiters (244–268, 2000–2008, 5936), `requireAuth` (502)
- `src/services/geminiService.ts` (416 lines, full), `src/lib/firebaseAi.ts` (499, full),
  `src/lib/agentSkills.ts` (151, exports)
- `src/mcp/capewiseMcpServer.ts` (583, full), `bin/capewise-mcp.ts` (61, full)
- `scripts/poc6-demo.ts` (105, full)
- Client consumers: `src/components/agent/UnifiedIntelligenceRail.tsx` (659),
  `src/components/map/ai/EmbeddedAiIntelligenceView.tsx`, AI panel mount graph
- Second agent runtime: `src/services/planning/PlanningAgentRuntime.ts` (338)
- Duplicate serverless agent: `functions/src/gisAgent.ts`, `src/functions/gisAgent.ts`
- Analytics: `src/services/analytics/{ga4AnalyticsHelper,ga4EventCatalog,parcelHashSalt}.ts`,
  `src/main.tsx`, `src/pages/app/TenantSettingsPage.tsx`
- Docs treated as claims-to-verify: `docs/ai/gemini-integration.md`,
  `docs/architecture/provenance-model.md`, `docs/agent/mcp-tool-inventory.md`, `AGENTS.md` §13/§14
- Tests: `src/services/planning/capewise-quality.regression.test.ts` (agent checks 17–19),
  `scripts/{test-stream-and-mcp,test-gemini-auth,test-phase3,test_capewise_mcp_server,test_evidence_engine}.ts`
- `package.json` (deps/scripts), `firebase.json` (functions block), `firestore.rules` (AI collections),
  `.env.example` (variable NAMES only — values never read)

Two runtime probes were executed (read-only, no file writes):
`npx tsx -e` constructing the tool registry, and `npx tsx -e` exercising the DAG validator +
deterministic planner. Their tails are pasted in §3 (Budget / VERIFIED RESULT entries).

Not covered (other domains): Firestore rules detail, Drizzle/Postgres schema, MapLibre rendering,
billing/tenant admin, `src/services/planning/*` beyond the agent runtime.

---

## 2. Inventories (exhaustive)

### 2.1 agent-core tool registry — 15 tools (VERIFIED by runtime construction)

Probe output (command in §3): `COUNT=15`, `TOTAL_COST_CENT=0`.
Construction site: `src/agent-core/tools/registry.ts:91-105` (12 literal entries +
`...createCctFeatureTools(deps.fetch)` which returns exactly 3 tools —
`src/agent-core/tools/cctFeatureTools.ts:271-275`).

| # | name | declared tier | requiresAuth | costEstimateCent | egress (declared) | what it actually calls upstream | status |
|---|---|---|---|---|---|---|---|
| 1 | `spatial_buffer` | spatial | true | 0 | *(none)* | local Turf `buffer()` — `spatialBuffer.ts:110` | real |
| 2 | `spatial_intersection` | spatial | true | 0 | *(none)* | local Turf `booleanIntersects` — `spatialIntersection.ts:86` | real |
| 3 | `cct_parcels` | spatial | true | 0 | services6.arcgis.com | CoCT Property FeatureServer `/query` — `cctFeatureTools.ts:147`, endpoint `arcGisQuery.ts:58-59` | real |
| 4 | `cct_zoning` | spatial | true | 0 | services6.arcgis.com | CoCT Zoning FeatureServer `/query` — `cctFeatureTools.ts:194` | real |
| 5 | `cct_valuations` | planning | true | 0 | services6.arcgis.com | **same Property FeatureServer** (not a valuation roll) — `cctFeatureTools.ts:240` | real but mis-named; by design returns no valuation (`:224`, `:254`) |
| 6 | `parcel_lookup` | spatial | true | 0 | services6.arcgis.com, esapqa.capetown.gov.za | injected `deps.parcelLookup` callback — `parcelLookup.ts:87` | **unwired**: server never passes `parcelLookup` (`server.ts:4898-4902`, `5061-5065`) → throws `parcel_lookup is not wired` (`parcelLookup.ts:81-83`) |
| 7 | `osm_query` | spatial | true | 0 | overpass-api.de, overpass.kumi.systems | Overpass POST, primary→mirror failover — `osmQuery.ts:155-163`, endpoints `:93-97` | real, 30 s default / 180 s max timeout (`:98-99`) |
| 8 | `osm_geocoder` | spatial | true | 0 | nominatim.openstreetmap.org | Nominatim `/search` + `/reverse` — `osmGeocoder.ts:154,158` | real, fixed 15 000 ms timeout (`:88`) |
| 9 | `stac_sentinel_ndvi` | spatial | true | 0 | earth-search.aws.element84.com, planetarycomputer.microsoft.com | earth-search `/v1/search` only, **global fetch** — `stacSentinelNdvi.ts:117,131` | real search, **fabricated NDVI value** (see §5 R2) |
| 10 | `env_solar` | spatial | **false** | 0 | solar.googleapis.com | **nothing** — returns `{note: 'Resolve via POST /api/maps/solar at runtime'}` — `envSolar.ts:74` | **STUB** |
| 11 | `env_airquality` | spatial | **false** | 0 | air-quality-api.open-meteo.com, api.openaq.org | **nothing** — returns `{note: 'Resolve via GET /api/context/air-quality at runtime'}` — `envAirQuality.ts:71` | **STUB** |
| 12 | `gemini_area_summary` | analytics | true | 0 | *(none)* | **nothing** — returns `{note: 'Resolve via POST /api/gemini action=areaSummary'}` — `geminiAreaSummary.ts:90-100` | **STUB** (by design, per header `:6-11`) |
| 13 | `neighborhood_profile` | spatial | true | 0 | places.googleapis.com | `deps.fetch('/api/places/nearbySearch', …)` — **relative URL**, `neighborhoodProfile.ts:174-186`; on throw falls back to `CAPE_TOWN_RECORDED_PLACES` fixture (`:196-204`) | **fixture-backed**, declared egress never touched |
| 14 | `tax_udz_simulator` | spatial | **false** | 0 | *(none)* | local `UdzTaxService.calculateAmortization` + `checkEligibility` — `taxUdzSimulator.ts:120,123` | real (Tier-0 computed) |
| 15 | `evidence_compile` | evidence | true | 0 | *(none)* | pure dedupe of `input.items` — `evidenceCompile.ts:79-97` | **no-op**: every planner passes `items: []` (`deterministicPlanner.ts:277`, `:296-298`) → "Compiled 0 evidence items" |

Distinct union of declared egress hosts (11, probe-verified):
`air-quality-api.open-meteo.com, api.openaq.org, earth-search.aws.element84.com,
esapqa.capetown.gov.za, nominatim.openstreetmap.org, overpass-api.de, overpass.kumi.systems,
places.googleapis.com, planetarycomputer.microsoft.com, services6.arcgis.com, solar.googleapis.com`

### 2.2 Egress contract: `tool.egress` vs `/api/proxy` `allowedDomains`

`/api/proxy` allowlist — `server.ts:664-682`, **17 hosts, verbatim**:
`gis.westerncape.gov.za, citymaps.capetown.gov.za, services6.arcgis.com, esapqa.capetown.gov.za,
opendata.arcgis.com, arcgis.com, nominatim.openstreetmap.org, overpass-api.de,
overpass.kumi.systems, api.opencagedata.com, earth-search.aws.element84.com,
planetarycomputer.microsoft.com, api.open-meteo.com, air-quality-api.open-meteo.com,
api.openaq.org, earthquake.usgs.gov, firms.modaps.eosdis.nasa.gov`

- In agent `tool.egress` but **absent from the proxy allowlist** (2): `solar.googleapis.com`,
  `places.googleapis.com`. → AGENTS.md §13 "egress allowlist dual-write" is currently unsatisfied.
- In the proxy allowlist but used by **no agent tool** (8): `gis.westerncape.gov.za`,
  `citymaps.capetown.gov.za`, `opendata.arcgis.com`, `arcgis.com`, `api.opencagedata.com`,
  `api.open-meteo.com`, `earthquake.usgs.gov`, `firms.modaps.eosdis.nasa.gov`.
- **The proxy is not the enforcement boundary for the agent.** Agent tools fetch upstream directly
  with the injected Node `fetch` (`server.ts:4899`, `4900` = `globalThis.fetch.bind(globalThis)`;
  used at `arcGisQuery.ts:129`, `osmQuery.ts:112`, `osmGeocoder.ts:166`) or with global `fetch`
  (`stacSentinelNdvi.ts:131`). `tool.egress` is read by **no enforcement code anywhere**
  (grep for `.egress` consumers returns only the declarations). → contradicts
  `registry.ts:55-57` ("the egress allowlist in server.ts /api/proxy is the enforcement boundary").

### 2.3 Planner: deterministic vs LLM split

| Aspect | Finding |
|---|---|
| Entry point | `planHybrid(request)` — `hybridPlanner.ts:53-69`, called at `loop.ts:93` |
| Routing rule | `classifyIntent(query)`; if intent ≠ `unknown` → deterministic plan **synchronously, no LLM** (`hybridPlanner.ts:57-61`); only `unknown` calls `planWithLlm` (`:63`) |
| Classifier | keyword scoring, 4 intents — `deterministicPlanner.ts:68-111`. `parcels_in_buffer` keywords include the bare substring `'within '` (`:71`) — near-universal; `valuation_lookup` includes `'rates'` (`:78`) |
| Intent → plan shapes | VERIFIED (probe): `parcels_in_buffer` → `spatial_buffer → cct_parcels → spatial_intersection → evidence_compile`; `zoning_at_point` → `cct_zoning → evidence_compile`; `valuation_lookup` → `cct_valuations → evidence_compile`; `tax_udz_inquiry` → `tax_udz_simulator → evidence_compile`; `unknown` → single `evidence_compile({items:[],notes:'No supported intent matched.'})` |
| LLM model | `gemini-3-flash-preview` — `llmPlanner.ts:108` |
| LLM key source | `apiKey` arg **never passed by the loop** (`loop.ts:93` calls `planHybrid(request)`); falls to `process.env.GEMINI_API_KEY` — `llmPlanner.ts:82-84`. Missing key → `return null` (`:86-88`) → deterministic fallback |
| Output gate | `validateDagPlan(parsed)` — `llmPlanner.ts:159`; invalid → `null` → deterministic fallback (`hybridPlanner.ts:64-68`) |
| Deterministic plans | **never validated** by `validateDagPlan` (validator is only invoked on the LLM branch) |
| Error handling | every LLM failure path collapses to `catch { return null }` — `llmPlanner.ts:165-167`; no log, no metric, no distinction between quota/auth/parse |
| Timeout | **none** on the planner LLM call (`llmPlanner.ts:107` — no AbortSignal, no `httpOptions.timeout`) |
| Cost accounting | the planner LLM call is **outside** `BudgetGovernor` entirely (governor is constructed after planning, `loop.ts:101`) |

### 2.4 DAG validator surface — `dagValidator.ts`

`ALLOWED_TOOL_NAMES` (9) — `dagValidator.ts:48-58`: `spatial_buffer, cct_parcels, cct_zoning,
cct_valuations, spatial_intersection, osm_query, osm_geocoder, stac_sentinel_ndvi, evidence_compile`.

Probe result: **6 of 15 registered tools are unreachable by any LLM-produced plan** —
`UNREACHABLE_BY_LLM=parcel_lookup,env_solar,env_airquality,gemini_area_summary,neighborhood_profile,tax_udz_simulator`;
`ALLOWED_NOT_REGISTERED=` (empty — allowlist contains no phantom names).

Other rules: step count 1…8 (`:141-147`), duplicate `stepId` reject (`:162`), strict forward-only
`$step` refs (`:180-195`), coordinate scan for out-of-range + Null-Island within 1e-7 (`:66-77`,
`:79-108`). **No validation of `step.input` against `tool.inputSchema`** — `inputSchema` has zero
consumers repo-wide (grep: only declarations in `src/agent-core/tools/*` and `types.ts:119`).

### 2.5 MAX_STEPS and budget enforcement (what `budgetRemainingCent` actually gates)

| Item | Evidence |
|---|---|
| `MAX_STEPS = 8` | `BudgetGovernor.ts:28`; imported at `loop.ts:60` |
| Applied 3× | `loop.ts:112` `planned.steps.slice(0, MAX_STEPS)`; `:134` `governor.checkStep(stepResults.length, …)`; `BudgetGovernor.ts:93` also compares internal `stepCount`; `dagValidator.ts:145` rejects LLM plans > 8 steps |
| `> MAX_STEPS` overflow badge | `loop.ts:189-191` pushes `'partial'` (note: unreachable — the plan is already sliced, and the validator caps at 8) |
| Server budget | **hardcoded `budgetRemainingCent: 200`** (= R2.00) at `server.ts:4919` (`/api/agent/run`) and `server.ts:5106` (`/api/agent/stream`); demo uses `200` (`scripts/poc6-demo.ts:70`). No per-tenant lookup, no env override, no Firestore read |
| Cost per tool | **all 15 tools declare `costEstimateCent: 0`** (16 literal occurrences, one per tool + `totalCostCent` reducer at `registry.ts:120`); probe: `TOTAL_COST_CENT=0` |
| Consequence | `reserve()`/`commit()` move 0 cents (`loop.ts:141,148`); `runResult.totalCostCent` is **always 0** (`loop.ts:201`); `checkStep` can only fail on the step cap (`BudgetGovernor.ts:103` never trips with cost 0) |
| Only live effect of budget | `isExhausted()` returns true when `remainingBudgetCents <= 0` (`BudgetGovernor.ts:207`). With budget 0 the loop still executes **one** step, then breaks with badge `budget-limited` (`loop.ts:183-186`). At the server's `200` it never trips |
| Ignored reservation result | `loop.ts:141` discards `reservation.allowed`/`reason`; `governor.rollback()` (`BudgetGovernor.ts:169-174`) has **no caller** → a failed reserved step leaks `pendingReservationCents` (latent, masked by zero costs) |
| Defaults never used | `DEFAULT_STEP_COST_CENTS = 50`, `DEFAULT_BUDGET_CENTS = 5000` — `BudgetGovernor.ts:29-30`; the loop always passes an explicit budget, so the defaults are dead |
| Tests lock in zero cost | `scripts/test-neighborhood-slice5.ts:80` and `scripts/test-udz-tax.ts:253` assert `costEstimateCent === 0` |

### 2.6 SSE event protocol as actually emitted

Declared union `AgentStreamEvent` — `types.ts:179-233`, **7 variants**:
`run_start`, `step_start`, `step_complete`, `evidence_captured`, `reasoning_token`, `done`, `error`.

Emitted by the engine — `loop.ts`: `run_start` (`:103`), `step_start` (`:119`), `evidence_captured`
(`:153`, only for dedupe-novel ids), `step_complete` (`:170`, carries full `result`), `done`
(`:206`), `error` (`:216`, code `LOOP_EXECUTION_FAILURE`). **`reasoning_token` is emitted by
nothing** — grep across `src/` + `server.ts` finds it only at `types.ts:46` (comment) and
`types.ts:216` (declaration).

Wire format — `server.ts:4985` and `:5076`:
`id: <seq>\nevent: <type>\ndata: <JSON>\n\n`; keep-alive comment `: keep-alive` every 15 000 ms
(`:4991-4997`); headers `text/event-stream`, `no-cache, no-transform`, `X-Accel-Buffering: no`
(`:4973-4978`).

Server-side resume/replay: in-memory ring `agentRunSessions` (`:4947`), buffered events
(`:5069-5074`), replay by `Last-Event-ID` / `?lastEventId` / `body.lastEventId` (`:4966-4971`,
`:5002-5006`), live fan-out to secondary listeners (`:5013-5021`), TTL prune 5 min
(`:5049-5056`) executed **only** on a fresh stream request that creates a new run (`:5036`) —
a replay-only request never prunes.

Client — `UnifiedIntelligenceRail.tsx:213-317`: manual `ReadableStream` reader splitting on `\n\n`,
reads **only `data:` lines** (`:231-232`), ignores `event:` and `id:`; no reconnect logic; sets
`activeRunId` (`:242`) which is **never read** (`:122` is its only other occurrence) → the
`runId`/`Last-Event-ID` resume capability is fully implemented server-side and unwired client-side.

### 2.7 Gemini model strings per call site (grep `gemini-[0-9]`, code only)

| Model | Call site | Route / role |
|---|---|---|
| `gemini-3-flash-preview` | `server.ts:1437` | `/api/gemini` action `parseQuery` |
| `gemini-3-flash-preview` | `server.ts:1790` | `/api/gemini` action `areaSummary` (inside 2-attempt retry loop `:1786`) |
| `gemini-3-flash-preview` (string only, echoed) | `server.ts:1852`, `:1862` | cache payload / response `model` field |
| `gemini-3-flash-preview` | `src/agent-core/planner/llmPlanner.ts:108` | hybrid planner DAG fallback |
| `gemini-3-flash-preview` | `functions/src/gisAgent.ts:157` | deployed Cloud Function `gisAgent` (`functions/src/index.ts:81`) |
| `gemini-2.5-flash` | `server.ts:1460` | `/api/gemini` chat/insights **default** (`payload.model \|\| "gemini-2.5-flash"`) |
| `gemini-2.5-flash` | `server.ts:1983` | `/api/spatial-analyze` |
| `gemini-2.5-flash` | `server.ts:5390` | `/api/analytics/area-summary` (Gemini step of the EE+BigQuery pipeline) |
| `gemini-2.5-flash` | `src/lib/firebaseAi.ts:111,155,200,231,434` | client default; `434` = `VITE_FIREBASE_AI_DEFAULT_MODEL` fallback; `gemini-2.5-flash-lite` is the only other permitted literal (`:64`, `:435`) |
| `gemini-3.5-flash` | `server.ts:1463` | chat/insights when `payload.enableSearch` (adds `tools:[{googleSearch:{}}]` `:1464`) |
| `gemini-3.5-flash` | `server.ts:4804` | `/api/gisAgent` (Express) — **diverges from the Cloud Function copy** |
| `gemini-3.1-pro-preview` | `server.ts:1468` | chat/insights when `payload.enableThinking`; `thinkingConfig:{thinkingBudgetTokens:1024, thinkingLevel:"HIGH"}` (`:1469`), `maxOutputTokens` deleted (`:1471`) |
| `gemini-2.5-pro` | **no call site** | confirmed by the model grep above; matches AGENTS.md §14 |

Note the comment at `server.ts:1983` labels `gemini-2.5-flash` "high-performance" while the
documentation tier calls it the default/latency tier — comment-level noise, not a fact conflict.

### 2.8 AI-surface HTTP endpoints: auth, throttle, bounds

| Route | Line | Rate limiter | Auth | Input bound | Cost/latency bound |
|---|---|---|---|---|---|
| `POST /api/gemini` | 1373 | `geminiLimiter` 60 / 15 min (`:254-258`) | none at route level; per-action Bearer gate for `chat`+`insights` (`:1392-1402`) and `areaSummary` (`:1496-1505`); **`parseQuery` explicitly public** (`:1388-1391`) | `parseQuery` ≤2000 (`:1379`), `chat` ≤4000 (`:1383`); `insights` **no length bound** (`:1455-1478`); `payload.model` client-supplied (`:1460`) | tenant quota **only** for `areaSummary`: 50/day (`:1748-1766`) |
| `POST /api/spatial-analyze` | 1896 | **none** | Bearer ID token (`:1899-1906`) | `userPrompt` only checked non-empty (`:1919-1921`) — **no max length**; `boundingBox`/`activeLayerIds` type-checked (`:1923-1929`) | none |
| `POST /api/gisAgent` | 4745 | `mapsLimiter` 100 / min (`:2000-2008`) | **none** (`userId` taken from body `:4748`) | query ≤2000 (`:4752`) | none; fire-and-forget async block (`:4771-4874`) writes `gis_reports` |
| `POST /api/agent/run` | 4877 | **none** | **none** (`userId`/`tenantId`/`sessionId` taken verbatim from body `:4915-4917`) | query ≤2000 (`:4884`), control chars stripped (`:4887`) | `budgetRemainingCent: 200` hardcoded (`:4919`) — inert (§2.5) |
| `POST /api/agent/stream` | 4958 | **none** | **none** (`:5102-5106`) | query ≤2000 (`:5039`) | same inert budget (`:5106`) |
| `GET /api/mcp/sse` | 5167 | **none** | `authenticateMcp` (`:5134-5165`) | n/a | n/a |
| `POST /api/mcp/messages` + `/message` | 5211-5212 | **none** | `authenticateMcp` | n/a | n/a |
| `POST /api/analytics/area-summary` | 5319 | **none** | **none** | `bbox` only `length!==4` checked (`:5322`) — elements untyped | BigQuery scan + Gemini per call |
| `POST /api/analytics/bigquery` | 5419 | **none** | **none** | `query` string passed straight to `bqClient.createQueryJob` (`:5478-5483`) | unbounded BQ job |
| `POST /api/planning/agent/execute` | 6197 | `planningLimiter` (`:5936`) | `resolvePlanningTenant(req)` — roles from verified token (`:6196` comment, `:6206`) | toolName ≤64 (`:6200`), params ≤20 KB (`:6203`) | tool allowlist + deny-pattern (`PlanningAgentRuntime.ts:181`) |
| `GET/POST /api/context/air-quality`, `/api/maps/solar`, `/api/places/nearbySearch` | 3588 / 4030 / 2098 | solar+places use `mapsLimiter`; `/api/context/*` none | none | per-route | none |

`requireAuth()` middleware (`server.ts:502`) is applied to 20 routes
(`:1037, 1078, 5549, 5602, 5634, 5654, 5673, 5731, 5750, 5778, 5797, 5825, 5875, 6984, 7086, 7235,
7309, 7335, 7418, 7419`) — **none of them is an AI/agent endpoint.**

### 2.9 MCP surface (outbound server)

`createCapewiseMcpServer()` — `src/mcp/capewiseMcpServer.ts:107-583`. Server metadata
`{name: 'capewise-mcp', version: '1.0.0'}` (`:108-111`). **6 tools**, all Zod-validated:

| Tool | Line | Inputs (Zod) | Upstream actually touched | Hardcoded/fabricated defaults |
|---|---|---|---|---|
| `search_parcels` | 116-235 | `query` min1, `limit` ≤50 default 10 | in-memory `CADASTRE_PARCELS_STORE` linear scan (`:156`); on zero matches `searchCCTParcels(cleanQuery)` (`:184`) | fallback `objectId 0`, `zoningCode 'SR1'`, `valuationZar: 1450000`, `extentM2 540`, coordinate fallback `[18.472,-34.058]` (`:190-204`) |
| `get_property_dossier` | 240-312 | `erfNumber?/address?/coordinates?/suburb?/zoningCode?/marketValuationZar?` | `PropertySpatialContextService.assemblePropertyDossier` (`:287`) — weather, FIRMS, USGS, OSM, STAC, rates | **identity invented when unresolved**: `erf '1029'`, `addr 'Erf 1029, Cape Town'`, `suburb 'Cafda Village, Retreat'`, `zoning 'SR1'`, `valuation 1450000` (`:280-284`) |
| `compute_zoning_envelope` | 317-384 | `zoningCode` min1, `parcelAreaM2` >0, `coordinates?`, `erfNumber?`, `heightOption enum` | local `calculateStatutoryBulk` (`:349`) | `erfNumber` inferred as `'1029'` when `parcelAreaM2===540` (`:357`); emits `DMS_STATUTORY_DISCLAIMER` (`:365`) |
| `calculate_municipal_rates` | 389-469 | `marketValueZar` ≥0, `zoningCode` default `'SR1'`, `propertyType` enum, `pensionerRebate` bool, `fiscalYear` default `'2025'` | `SpatialComputationService.computeValuationMatrix` (`:421`) | pensioner rebate hardcoded 50 % (`:426`); advisory disclaimer text inline (`:458-459`) |
| `query_overpass_transit` | 474-520 | `longitude`,`latitude`, `radiusMeters` ≤5000 default 800 | `OsmTransportProvider.getPropertyTransitSummary` (`:493`) | — |
| `get_satellite_ndvi` | 525-580 | `longitude`,`latitude`, `maxCloudCoverPercent` 0-100 default 15, `maxLookbackDays` ≤365 default 90 | `stacSentinelProvider.getParcelObservation` (`:550`) | — |

Coordinate guard `assertValidCoordinates` — `:81-101`: finite, Null-Island reject at |·|<0.001,
WGS84 range; throws `McpError(ErrorCode.InvalidParams)`. Applied in tools 2,5,6 (`:259,489,547`)
and 3 conditionally (`:342`); **not** applied to `search_parcels` (no coordinate input).
Dossier/rates/envelope/NDVI errors are re-thrown as `InternalError` with the raw upstream message
(`:309, 381, 517, 577`) → upstream detail leaks to the MCP client.

Transports:
1. **stdio** — `bin/capewise-mcp.ts:46-54`, `StdioServerTransport`, diagnostics to `stderr` only.
   **No auth of any kind** (local trust). **Not registered as an npm `bin`** — `package.json` has no
   `bin` field (grep) and no `mcp` script (scripts list: dev, build, start, preview, seed, clean,
   lint, test:quality, security:scan, security:protect, prepare, deploy:hosting, deploy:azure,
   deploy:all, smoke). It is a raw `.ts` file with a shebang → only runnable via `npx tsx`.
2. **SSE** — `GET /api/mcp/sse` (`server.ts:5167-5188`) using `SSEServerTransport` bound to
   `/api/mcp/messages`; per-connection `new McpServer` (`:5176`); session map
   `mcpSseTransports` (`:5132`) deleted on `req.on('close')` (`:5179-5181`).
   Auth `authenticateMcp` (`:5134-5165`): accepts `x-capewise-api-key` header **or** `?apiKey=`
   query param (`:5135`), compared to `process.env.CAPEWISE_MCP_API_KEY` (`:5143`); or a Firebase
   ID token via `adminApp.auth().verifyIdToken` (`:5147-5158`). **In non-production, requests with
   neither credential are allowed outright, and a plaintext hardcoded dev key literal is accepted**
   (`:5138-5141`). The key is also accepted in a URL query string → logged by intermediaries.
   No tenant scoping inside any MCP tool; results are global.

### 2.10 Client AI components (mount status)

| Component | Mounted by | Notes |
|---|---|---|
| `src/components/agent/UnifiedIntelligenceRail.tsx` | `src/components/map/rail/MapRightRail.tsx:73-74` (lazy) → `:166`; `MapRightRail` ← `src/pages/app/MapPage.tsx` | the only `/api/agent/stream` consumer (`:195`) |
| `src/components/map/ai/EmbeddedAiIntelligenceView.tsx` | `src/components/map/drawer/IntelligenceTab.tsx:53,113`; `src/components/map/RightDetailDrawer.tsx:199,1585` | scrubs then calls `streamMarketChat` (`:131,146-149`) |
| `src/components/ai/InsightPanel.tsx` | `IntelligenceTab`, `RightDetailDrawer`, `AIStreamingText`, `src/pages/app/ParcelDetailPage.tsx` | `streamParcelInsights` / `streamLocalParcelInsights` (`:145-146`) |
| `src/components/ai/MarketChatPanel.tsx` | `MapRightRail`, `MapPage` | `:113-114` |
| `src/components/ai/SpatialCommandBar.tsx` | `src/pages/app/map/MapSearchZone.tsx`, `MapPage` | `parseSpatialQuery` (`:89`) |
| `src/components/ai/GisAgentPanel.tsx` | `MapPage`, `src/contexts/OverlayRegistryContext.tsx` | `POST /api/gisAgent` (`:108`) + Firestore `gis_reports` polling |
| `src/components/ai/AreaSummaryPanel.tsx` | `RightDetailDrawer` | `action:'areaSummary'` (`:132`) |
| `src/components/ai/AiProviderBadge.tsx` | `InsightPanel` | reads `firebaseAi.getMetadata()` (`:85`) |
| `src/components/map/ReportGeneratorPanel.tsx` | `IntelligenceTab`, `RightDetailDrawer` | `generateAdvancedReport(prompt, true, true)` (`:88`) → forces 3.5-search + 3.1-pro-thinking |
| `src/components/compare/AIComparisonSummary.tsx` | `src/pages/app/ComparePage.tsx` | `generateText` (`:73`) |
| `src/pages/app/AnalyticsPage.tsx` | route | `generateText` (`:977`) |
| `src/hooks/useGeminiQuery.ts` | — | `parseSpatialQuery` (`:48`) |
| `src/components/search/OmniSearchPalette.tsx` | — | `parseSpatialQuery` (`:667`) |

### 2.11 Dead / orphan / unwired AI surfaces (all verified by zero external references)

- `src/lib/agentSkills.ts` — exports `SPATIAL_ANALYST_RULES`, `URBAN_PLANNER_RULES`,
  `DATA_INTEGRITY_SPECIALIST_RULES`, `AGENT_SKILLS_REGISTRY` (`:54,76,96,114`). **No importer
  anywhere.** Also defines a *second*, incompatible `AgentRole` union (`:39`) vs
  `src/agent-core/types.ts:70-73`.
- `src/functions/gisAgent.ts` (`onCall`, `@ts-nocheck` at `:44`, writes `agentState/{userId}`) +
  `src/functions/phases.ts` — **no importer**; not the deployed Functions root (`firebase.json`
  `"functions": {"source": "functions"}`); duplicate of `functions/src/gisAgent.ts`.
- `POST /api/agent/run` (`server.ts:4877`) — **no client consumer** (only `/api/agent/stream`).
- `POST /api/spatial-analyze` (`server.ts:1896`) — **no client consumer**; referenced only by
  `scripts/test_security_tenant_isolation.ts:137-138` (a file-content assertion).
- `src/lib/firebaseAi.ts`: `syncConfigToFirestore` (`:328`), `generateOnDeviceText` (`:283`,
  the `window.ai` Gemini Nano path), `callViaFirebaseAi` (`:452`), `callViaProxy` (`:464`),
  `callGemini25Flash` (`:476`) — **zero call sites** outside the file itself.
- `reasoning_token` SSE variant — declared, never emitted, never consumed.
- SSE resume (`runId` + `Last-Event-ID`) — server-implemented, client-ignored.
- `tool.inputSchema` (15 tools) — declared, never validated against.
- `tool.requiresAuth` — declared on all 15 tools; **never read** by `loop.ts`,
  `capewiseMcpServer.ts` or `server.ts` (grep: zero occurrences in those files). 12 tools claim
  `auth: true`, 3 claim `false` — no enforcement either way.
- `tool.costEstimateCent` — declared, read only by the governor; all zero (§2.5).
- Badge `'general-knowledge'` — declared `types.ts:85`, read `loop.ts:277`, **never pushed**
  anywhere in the repo.
- `ALLOWED_PLANNING_TOOLS` vs implementation (§2.13).
- `agentState` collection — written only by the orphan `src/functions/gisAgent.ts:70-77`; no
  `match /agentState/` block in `firestore.rules`.

### 2.12 Analytics & telemetry inventory

Files: `src/services/analytics/ga4AnalyticsHelper.ts` (239), `ga4EventCatalog.ts` (225),
`parcelHashSalt.ts` (192). Types in `src/types/analytics.ts` (closed `GA4EventName` union `:48`).

Consent gate (helper):
- Bootstrap only when `VITE_GA4_MEASUREMENT_ID` is present (`:11-12`).
- `gtag('consent','default', …)` denial-by-default (`:136`); `config` (`:142`); persisted choice
  restored from storage (`:111-121`, `:146`); `'consent','update'` only on grant (`:147-149`, `:159`).
- `setAnalyticsConsent(granted)` (`:155`), `getAnalyticsConsent()` (`:165`),
  `isAnalyticsEnabled()` (`:171`, requires initialized **and** consented **and** callable gtag).
- Loader injects `https://www.googletagmanager.com/gtag/js?id=…` (`:97`).
- `initAnalytics()` is called at module scope in `src/main.tsx:61` — while the helper's own
  `AI AGENT NOTES` still says "Do NOT auto-wire init() into main.tsx until a consent UI exists"
  (`:39`).

Exports and their consumers (all verified by grep):
`initAnalytics` → `src/main.tsx:55,61` **called**;
`setAnalyticsConsent`/`getAnalyticsConsent`/`isAnalyticsEnabled` →
`src/pages/app/TenantSettingsPage.tsx:80,103,106,755-756` **called** (a real POPIA toggle UI);
`emit` (`:185`), `emitParcelEvent` (`:202`), `setAnalyticsUser` (`:227`) → **zero consumers**;
catalog `PII_PARAM_BLOCKLIST` (`:45`, includes `'ownerName'` at `:72`), `PARCEL_LINKED_EVENTS`
(`:76`), `GA4_EVENT_DEFINITIONS` (`:92`), `scrubEventParams` (`:165`), `zoomBand` (`:201`),
`radiusBandMeters` (`:210`), `lengthBand` (`:219`) → consumed only inside the analytics tree;
`parcelHashSalt` `currentQuarterId`/`readCachedSalt`/`isSaltUsable`/`fetchParcelSalt`/`hashParcelRef`/
`hashParcelRefWithQuarter` (`:62,68,98,124,170,183`) → consumed only by `emitParcelEvent`,
which nothing calls.

**Net: GA4 is consent-gated and correctly defaulted to denied, but no event is ever emitted.**

Error reporting: **no crash/exception service anywhere** — grep for `sentry|Sentry|crashlytics|
Crashlytics` across `src/`, `server.ts`, `package.json`, `firebase.json` returns nothing. Client
side has only two global handlers that *swallow* websocket errors for HMR noise
(`src/main.tsx:64-80`). Server side uses `console.error` (71 occurrences in `server.ts`) and
`console.warn` for classified Gemini failures (`server.ts:1873-1877`). No structured log sink,
no `traceId` propagation into the agent routes (`traceId` is generated at `server.ts:4918/5105`
and only echoed in the response/SSE). `/api/health` is not defined in `server.ts` AI paths
(verified absence of `/api/health` in the agent/gemini route blocks; the repo's AGENTS.md §11
claims a "dependency-free `/api/health`" — TBD, outside this domain's read set).

### 2.13 Second agent runtime: `PlanningAgentRuntime` (deterministic, non-LLM)

`src/services/planning/PlanningAgentRuntime.ts` (338 lines) — static class, **no LLM call at all**.
Allowlist 12 tools (`:82-95`): `retrieve_parcel, retrieve_dataset_metadata, query_registered_layer,
calculate_spatial_buffer, calculate_accessibility_isochrones, run_development_prescreen,
calculate_hotspot_statistics, evaluate_housing_suitability, simulate_infrastructure_demand,
assess_climate_resilience, save_planning_evidence, synthesize_planning_explanation`.
`switch` implements **4** (`:216, 221, 227, 239`); the other **8 fall through to
`default: result = { executed: toolName, params, acknowledged: true }` (`:245-247`)** — reported as
`success:true` (§4 G1).
`DENIED_AGENT_CAPABILITIES` 9 entries (`:99-109`); `DENIED_TOOL_PATTERN`
`/shell|exec|sql|query_raw|fetch|http|write_unrestricted|role|approve|enforce|private/i` (`:115`).
Context guards: `tenantId` required, `userRole` ∈ {super_admin, tenant_admin, standard_user},
`userId` required, params ≤20 KB (`:199-210`). Caps: buffer 5000 m, query limit 100, evidence 50
(`:111-113`). `sanitizeEvidenceText` redacts instruction/claim phrases (`:117-125`).
`activityLog` is a **statically growing, unbounded array** (`:161`, `unshift` at `:191, 250, 263`,
no trim) exposed only via `getActivityLog()` (`:166`), which `server.ts` never calls → per-process
memory growth on the shared Express host with no reader.
Tested: `capewise-quality.regression.test.ts:456-495` (`agent/tool-policy-denial`,
`agent/prompt-injection-resistance`, `agent/empty-evidence-advisory`) + `FORBIDDEN_CLAIMS` regex.

### 2.14 Fallback behaviour when `GEMINI_API_KEY` is absent

| Path | Observed behaviour |
|---|---|
| `/api/gemini` `areaSummary` | HTTP **200** `{fallback:true, warning:'…key not configured…', facts:<template>, interpretation, unavailable:['ai-synthesis'], evidenceTable:[], evidenceHash}` — `server.ts:1405-1415` |
| `/api/gemini` other actions | HTTP **200** `{text:null, fallback:true, warning}` — `server.ts:1417-1421` |
| `/api/gemini` mid-flow (areaSummary after derive) | second key check → 200 template, `model:'template-fallback'` — `server.ts:1733-1745` |
| `/api/spatial-analyze` | 200 `{analysis:'…local deterministic fallback mode…', fallback:true}` — `server.ts:1911-1917` |
| `/api/gisAgent` | **throws** inside the async block → `gis_reports.status='error'`, `error:'Gemini API key missing'` — `server.ts:4776`, `:4868-4873` (client polls forever until it reads `error`) |
| `/api/analytics/area-summary` | `aiSummary = 'Gemini API Key missing, AI analysis skipped.'`, still 200 — `server.ts:5398-5400` |
| agent-core planner | `planWithLlm` returns `null` → deterministic plan — `llmPlanner.ts:86-88`, `hybridPlanner.ts:63-68`; if `planHybrid` itself throws, `loop.ts:92-96` re-plans with `planSync` |
| `functions/src/gisAgent.ts` | throws `'GEMINI_API_KEY environment variable is not set'` — `:145` region |
| Quota/overload mapping | 429→`isQuotaExceeded`, 503→`isUnavailable`, **anything else → HTTP 200 with `fallback:true` + raw `err.message`** — `server.ts:1869-1892` |

### 2.15 AI-related environment variable NAMES only (no values read)

`.env.example` (names matched, values masked): `GEMINI_API_KEY` (`:4`),
`GOOGLE_EARTH_ENGINE_API` (`:22`), `VITE_EARTH_ENGINE_PRIVATE_KEY` (`:23`),
`VITE_EARTH_ENGINE_CLIENT_EMAIL` (`:24`), `VITE_ALGOLIA_APP_ID/SEARCH_KEY/INDEX_NAME` (`:30-32`),
`ALGOLIA_APP_ID/ADMIN_KEY/INDEX_NAME` (`:33-35`), `VITE_GOOGLE_MAPS_PLATFORM_KEY` (`:41`),
`VITE_FIREBASE_AI_PROVIDER` (`:45`), `VITE_FIREBASE_AI_INITIALIZATION_MODE` (`:47`),
`VITE_FIREBASE_AI_DEFAULT_MODEL` (`:48`).
Server-only names observed in `server.ts`: `GEMINI_API_KEY` (`:1375, 1732, 1909, 4775, 5377`),
`GOOGLE_MAPS_PLATFORM_KEY` (many), `GOOGLE_SOLAR_API_KEY` (`:1634`), `OPENAQ_API_KEY` (`:3617`),
`FIRMS_MAP_KEY` (`:3721`), `GOOGLE_EARTH_ENGINE_API`/`EE_SERVICE_ACCOUNT` (`:5223-5224`),
`CAPEWISE_MCP_API_KEY` (`:5143`), `GOOGLE_APPLICATION_CREDENTIALS`/`BIGQUERY_PROJECT_ID`
(`:5424`), `PLACES_FIXTURE_MODE` (`:2198, 2446, 4170`), `VITE_GA4_MEASUREMENT_ID`
(client, `ga4AnalyticsHelper.ts:11`).
`VITE_EARTH_ENGINE_PRIVATE_KEY` / `VITE_EARTH_ENGINE_CLIENT_EMAIL` are referenced **nowhere in code**
(grep over `src/`, `server.ts`, `functions/`) — they exist only as an example-file invitation to put
a private key in a client-exposed `VITE_` var.

### 2.16 AI-relevant Firestore collections and rules coverage

Written by AI paths: `areaSummaries` (`server.ts:1518` read, `:1847` write), `tenantQuotas`
(`:1752` read, `:1826` write), `gis_reports` (`:4759-4766`, `:4858-4867`),
`ai_configurations` (`firebaseAi.ts:331-339`, **dead**), `agentState` (`src/functions/gisAgent.ts:70`,
**orphan**).
`firestore.rules`: `match /ai_configurations/{docId}` read `isAuth()`, write super/tenant_admin
(`:403-406`); `match /gis_reports/{reportId}` owner-scoped (`:417-422`). **No `match` block for
`areaSummaries`, `tenantQuotas`, or `agentState`** → default-deny for clients (correct for
Admin-SDK-only writes; noted as intentional-by-inference, TBD whether deliberate).

---

## 3. Facts (each with `file:line` or a command actually run)

**Engine / loop**
1. FACT `AgentEngine.run` plans → executes sequentially → merges evidence → emits `done`;
   `src/agent-core/loop.ts:83-225`.
2. FACT Step cap enforced by slice: `loop.ts:112` `planned.steps.slice(0, MAX_STEPS)`.
3. FACT `MAX_STEPS = 8`, `src/agent-core/governor/BudgetGovernor.ts:28`.
4. FACT Budget governor constructed **after** planning: `loop.ts:101`.
5. FACT Evidence de-duplicated by `EvidenceItem.id` across the run: `loop.ts:150-151`.
6. FACT Evidence ids are `${traceId}:${toolName}` (`cctFeatureTools.ts:74` via `:164`,
   `osmQuery.ts:188`, `osmGeocoder.ts:206`, `parcelLookup.ts:100`, `spatialBuffer.ts:132`) →
   a second call to the same tool in one run produces a colliding id and its evidence is dropped
   silently (`loop.ts:151`).
7. FACT Answer text = newline-joined first `text` content per successful step +
   `[badge,…]` suffix; tools with no `text` block degrade to `"<toolName> completed"` —
   `loop.ts:273-289`. Affects `gemini_area_summary` (`geminiAreaSummary.ts:90-100` json-only),
   `parcel_lookup` success path (`parcelLookup.ts:113` json-only).
8. FACT `$step` resolution fails fast when the referenced step is absent/not-ok/json-less —
   `loop.ts:254-266`; matches AGENTS.md §13 "never fabricate input".
9. FACT `engine.run` never catches per-step errors into `error` events; step failure pushes badge
   `'partial'` and continues — `loop.ts:162-165`.
10. FACT `createEngine(deps)` builds a fresh registry per request — `src/agent-core/index.ts:55-57`,
    invoked per HTTP call at `server.ts:4898` and `:5061`.
11. FACT Server never injects `parcelLookup` → the `parcel_lookup` tool always throws
    (`server.ts:4898-4902` deps vs `parcelLookup.ts:81-83`).

**VERIFIED RESULT — registry probe** (command run in this session):
```
npx tsx -e "…createDefaultRegistry(deps)…"
COUNT=15
NAMES=spatial_buffer,spatial_intersection,cct_parcels,cct_zoning,cct_valuations,parcel_lookup,osm_query,osm_geocoder,stac_sentinel_ndvi,env_solar,env_airquality,gemini_area_summary,neighborhood_profile,tax_udz_simulator,evidence_compile
TOTAL_COST_CENT=0
EGRESS=air-quality-api.open-meteo.com,api.openaq.org,earth-search.aws.element84.com,esapqa.capetown.gov.za,nominatim.openstreetmap.org,overpass-api.de,overpass.kumi.systems,places.googleapis.com,planetarycomputer.microsoft.com,services6.arcgis.com,solar.googleapis.com
```
12. VERIFIED RESULT Every registered tool costs 0 ZAR cents → `runResult.totalCostCent` is always
    0 (`loop.ts:201` + probe) → `budgetRemainingCent` gates **step count only, and only when 0**.

**VERIFIED RESULT — planner/validator probe**:
```
UNREACHABLE_BY_LLM=parcel_lookup,env_solar,env_airquality,gemini_area_summary,neighborhood_profile,tax_udz_simulator
ALLOWED_NOT_REGISTERED=
ALLOWED_SIZE=9
INTENT[parcels_in_buffer] steps=spatial_buffer({center,radiusMeters:500}) -> cct_parcels({polygonJson:{$step:'1',field:'geometry'},maxFeatures:200}) -> spatial_intersection({parcels:{$step:'2'},buffer:{$step:'1'}}) -> evidence_compile({items:[],notes:'Intents plan for …'})
INTENT[unknown] steps=evidence_compile({items:[],notes:'No supported intent matched.'})
LLM_SHAPE_PLAN_VALID=true
```
13. VERIFIED RESULT `unknown` intent produces a **one-step plan whose only step is
    `evidence_compile({items:[]})`**, so the user-visible answer for any unclassified query is
    `"Compiled 0 evidence items"` — chain: `deterministicPlanner.ts:284-303` → `evidenceCompile.ts:94`.
14. VERIFIED RESULT The validator accepts an LLM plan whose `osm_query.input` is `{overpassQl}` and
    whose `evidence_compile.input` is `{query}` (the shapes described in the planner system prompt,
    `llmPlanner.ts:61,67`) — `LLM_SHAPE_PLAN_VALID=true` — and both then fail at execution
    (`osmQuery.ts:136-139` expects `input.query`; `evidenceCompile.ts:81` iterates undefined
    `input.items`).

**Server / endpoints**
15. FACT `POST /api/agent/run` — `server.ts:4877`; no limiter, no `requireAuth`, budget hardcoded
    `200` (`:4919`), `userId`/`tenantId`/`sessionId` taken verbatim from the body (`:4915-4917`).
16. FACT `POST /api/agent/stream` — `server.ts:4958`; SSE headers `:4973-4978`; wire format
    `:4985`/`:5076`; keep-alive 15 s `:4991-4997`; replay `:4999-5027`; budget `200` `:5106`.
17. FACT A client-supplied `runId` reattaches to an existing session with no ownership check
    (`server.ts:4962-4964`, `:4999`, `:5013-5021`) — see risk R6.
18. FACT `pruneAgentSessions()` runs only in the new-run branch (`server.ts:5036`), never on the
    replay branch (`:4999-5028`).
19. FACT `/api/gemini` action dispatch: `parseQuery` `:1435`, `chat|insights` `:1455`,
    `areaSummary` `:1481`, unknown → 400 `:1867`.
20. FACT `chat`/`insights` require a Firebase ID token (`:1392-1402`) but `parseQuery` does not
    (`:1388-1391`); `insights` input has no length cap (contrast `:1379`, `:1383`).
21. FACT `payload.model` is client-controlled for chat/insights (`server.ts:1460`).
22. FACT `payload.systemInstruction` is client-controlled (`server.ts:1457`).
23. FACT Tenant AI quota exists only on `areaSummary`: 50/day, key `${tenantId}_${YYYY-MM-DD}`,
    collection `tenantQuotas` (`server.ts:1748-1766`, audit-time pin; gate now at `server.ts:~2170`),
    incremented **only after** a successful validated Gemini call (`:1826-1834`).
    **Superseded in part (VQ-004, `dae28217`):** the lookup/increment no longer swallow Firestore
    errors — the gate fails closed via `src/server/quota/tenantQuotaGuard.ts` (503
    `TENANT_QUOTA_UNAVAILABLE` on unreadable counter, 503 `TENANT_QUOTA_RECORD_FAILED` on failed
    increment). Cap, key shape, and increment-after-success semantics are unchanged.
24. FACT `areaSummary` retry loop performs up to 2 billed calls (`:1786-1807`) but increments the
    quota once (`:1826`); on total validation failure it returns 200 `quarantined:true`
    (`:1809-1822`) and **does not** increment the quota.
25. FACT `areaSummary` PII scrub is an inline key-name denylist —
    `['ownerName','ownerType','ownershipCategory','idNumber','userId','tenantId']` + 500-char string
    truncation (`server.ts:1726-1730`).
26. FACT `/api/spatial-analyze` verifies the ID token (`:1899-1906`) but applies no limiter and no
    `userPrompt` length cap (`:1919-1921`); model `gemini-2.5-flash` `:1983`.
27. FACT `/api/gisAgent` writes a `gis_reports` doc **before** the LLM work and answers immediately
    (`server.ts:4759-4768`), then runs Gemini fire-and-forget (`:4771-4874`).
28. FACT MCP auth accepts a key from header **or query string** (`server.ts:5135`) and in
    non-production admits unauthenticated connections and a hardcoded dev key literal
    (`:5138-5141`); production path compares to `CAPEWISE_MCP_API_KEY` (`:5143`).
29. FACT `/api/proxy` allowlist = 17 hosts (`server.ts:664-682`), suffix-match
    `hostname === domain || hostname.endsWith('.'+domain)` (`:684`), credentials-in-URL rejected
    (`:688-690`), blocked → 403 `{error, features:[], fallback:true}` (`:686`).
30. FACT `/api/analytics/area-summary` interpolates `bbox[0..3]` directly into a BigQuery SQL
    template (`server.ts:5352-5365`) after only a `length !== 4` check (`:5322`); no auth, no
    limiter; Earth Engine results are honestly reported unimplemented
    (`:5332-5345`, provenance `earth-engine-not-implemented`).
31. FACT `/api/analytics/bigquery` passes the client `query`+`params` to
    `bqClient.createQueryJob` (`server.ts:5419`, `:5478-5483`) with no auth/limiter/allowlist, and
    on failure returns fabricated "simulated" rows (`:5428-5436`, `:5495-5505`).
32. FACT `app.set('trust proxy', 1)` at `server.ts:270` while all limiters set
    `validate:{trustProxy:false, forwardedHeader:false}` (`:249-252`, `:259-262`, `:2004-2007`).

**Tools**
33. FACT `cct_*` tools query only two FeatureServers — `arcGisQuery.ts:57-62` (`Property/0`,
    `Zoning/0`); `cct_valuations` uses the **Property** layer (`cctFeatureTools.ts:240`) and
    explicitly states valuations are unavailable (`:254`, `:263`).
34. FACT `queryFeatureServer` clamps `resultRecordCount` to `min(maxFeatures ?? 50, 200)`
    (`arcGisQuery.ts:113-117`) and defaults `outFields` to `*` (`:113`).
35. FACT Null-Island/range validation happens **only** on the point branch (`arcGisQuery.ts:123-127`);
    the `polygonJson` branch never validates coordinates (`:119-122`).
36. FACT `queryFeatureServer` has no timeout/AbortSignal (`arcGisQuery.ts:129-131`).
37. FACT Only `osm_query` and `osm_geocoder` implement fetch timeouts (`osmQuery.ts:109-128`
    30 s default / 180 s cap `:98-99`; `osmGeocoder.ts:162-185` fixed 15 s `:88`).
38. FACT `stac_sentinel_ndvi` uses **global `fetch`** (`stacSentinelNdvi.ts:131`), not `deps.fetch` —
    the only bare `fetch(` inside `src/agent-core` (grep).
39. FACT `stac_sentinel_ndvi` **synthesises** the NDVI number from solar elevation and cloud cover
    (`stacSentinelNdvi.ts:165-168`, comment `:162-164`) and reports it as Tier-1,
    `confidence:'high'` (or `medium` if cloud >15 %) with the assertion
    `"Mean 10m NDVI: …"` (`:193`, `:199-209`). No raster is sampled.
40. FACT `planetarycomputer.microsoft.com` appears in `stacSentinelNdvi.ts:95` egress but nowhere
    else in the file (grep).
41. FACT `env_solar` / `env_airquality` / `gemini_area_summary` perform no network I/O — they return
    a JSON `note` telling a runtime to call a different endpoint, plus pre-crafted Tier-1/Tier-2
    evidence (`envSolar.ts:73-86`, `envAirQuality.ts:70-83`, `geminiAreaSummary.ts:90-111`).
42. FACT `neighborhood_profile` requests the **relative** path `/api/places/nearbySearch` from
    Node-side `deps.fetch` (`neighborhoodProfile.ts:174`), which throws on an invalid URL, is caught
    (`:195-199`), and falls back to `getFixturePlaces()` → `CAPE_TOWN_RECORDED_PLACES` (`:92-115`).
    Its declared egress host (`:156`) is never contacted by this file.
43. FACT `evidence_compile` dedupes only the array it is handed (`evidenceCompile.ts:79-86`); it has
    no access to prior-step evidence, so real collection is done by the loop (`loop.ts:150-161`).
44. FACT `tax_udz_simulator` is the only tool with `requiresAuth:false` that emits ZAR monetary
    assertions (capex/savings/NPV) as Tier-0 high-confidence evidence (`taxUdzSimulator.ts:131-152`).
45. FACT `osm_query` clamps `maxElements` to 1..500 (`osmQuery.ts:145-148`), slices the payload to
    that cap (`:173-175`), and the evidence assertion count (`:197`) therefore reflects the clamped
    length — correct, but the returned `remark` is passed through verbatim from Overpass (`:212`),
    i.e. untrusted upstream text enters the evidence `assertions` list (`:199-200`).

**Client AI paths**
46. FACT `scrubParcelData` shallow-copies and deletes exactly 4 keys —
    `src/services/geminiService.ts:122-129`.
47. FACT `streamParcelInsights` serialises `JSON.stringify(safeData)` **and**
    `JSON.stringify(context.valuationResult/riskAssessment/solarPotential/nearbyPlaces)` into the
    prompt (`geminiService.ts:338-350`); only the parcel object is scrubbed.
48. FACT `streamMarketChat` serialises `JSON.stringify(viewportStats)` into the prompt
    (`geminiService.ts:194`) with no scrub inside the function.
49. FACT `EmbeddedAiIntelligenceView` scrubs (`:131`) then passes the scrubbed object as
    `viewportStats` (`:146-149`) — shallow scrub only (risk R3).
50. FACT Guests are degraded to local deterministic streams: `geminiService.ts:181-186` (chat),
    `:224-225` (`generateText` → null), `:249-251` (report → null), `:390-394`+`:410-413`
    (parcel insights → local).
51. FACT `firebaseAi` PATH B sends **no `Authorization` header** for `action:'chat'`
    (`src/lib/firebaseAi.ts:203-210` non-stream, `:234-241` stream) while `server.ts:1392-1402`
    requires a Bearer token for `chat` → both proxy helpers always receive 401.
52. FACT `firebaseAi.streamContent` defaults `provider` to `'proxy'` (`:391`) but
    `generateContent` also defaults to `'proxy'` (`:366`) — the module comment "on-device-preferred"
    applies only when callers pass `provider:'firebase-ai'` (`geminiService.ts:362-368`).
53. FACT `src/lib/firebaseAi.ts:328` `syncConfigToFirestore` is never called (grep).
54. FACT `UnifiedIntelligenceRail` sends `POST /api/agent/stream` with only `Content-Type`
    (`:196-205`) — no ID token; hence `tenantId:'default'` server-side (`server.ts:5103`).
55. FACT Evidence tier badges are rendered as `Tier 0|1|2` with `confidence` text and a raw
    `sourceUrl` anchor; the answer block is headed "Synthesized Spatial Insight" with no AI-label or
    advisory disclaimer — `src/components/agent/UnifiedIntelligenceRail.tsx:526-596`.
56. FACT `AI-generated` labeling exists in 4 client files only:
    `RadiusResultsPanel.tsx`, `components/ai/AIStreamingText.tsx`, `pages/app/AnalyticsPage.tsx`,
    `pages/app/ComparePage.tsx` (grep `AI-generated`). Not in the agent rail.
57. FACT `/api/spatial-analyze` carries the strongest advisory rule set in-repo — a hard ban list
    ("Approved/Compliant/Safe to proceed/No permit required/Legally allowed/Guaranteed") at
    `server.ts:1978`. `/api/gemini` `chat`/`insights` and `/api/gisAgent` and the agent-core engine
    have **no equivalent ban** (`gisAgent` relies on a prompt-level "treat as UNTRUSTED" sentence,
    `server.ts:4790`).

**MCP**
58. FACT 6 MCP tools, single source of truth `src/mcp/capewiseMcpServer.ts:107-583`; both transports
    construct a fresh `McpServer` via the same factory (`server.ts:5176`, `bin/capewise-mcp.ts:51`).
59. FACT `get_property_dossier` invents identity defaults `erf '1029'` / `suburb 'Cafda Village,
    Retreat'` / `valuation 1450000` when unresolvable (`:280-284`) and `search_parcels` injects
    `valuationZar: 1450000` + `zoningCode 'SR1'` for remote hits (`:200-204`).
60. FACT `calculate_municipal_rates` delegates to `SpatialComputationService.computeValuationMatrix`
    (`:421`) — consistent with AGENTS.md §5 canonical delegation; the pensioner 50 % rebate is a
    local hardcode (`:426`).
61. FACT `package.json` has no `bin` field and no MCP script → `bin/capewise-mcp.ts` is not a
    registered command.

**Analytics**
62. FACT `initAnalytics()` executes at `src/main.tsx:61` module scope; consent defaults denied
    (`ga4AnalyticsHelper.ts:136`), gtag only loaded when the measurement id env var is set
    (`:11-12`, `:97`).
63. FACT A real POPIA toggle exists at `src/pages/app/TenantSettingsPage.tsx:755-756`.
64. FACT No event emitter (`emit`/`emitParcelEvent`/`setAnalyticsUser`) has any caller — grep.
65. FACT No Sentry/Crashlytics/error-reporting dependency or call site exists — grep over
    `src/`, `server.ts`, `package.json`, `firebase.json`.

**Tests**
66. FACT `npm run test:quality` = `tsx src/services/planning/capewise-quality.regression.test.ts`
    (`package.json:14`). Its three `agent/*` checks (`:456-495`) exercise
    **`PlanningAgentRuntime`**, not `src/agent-core`.
67. FACT **No automated test constructs `AgentEngine` or asserts MAX_STEPS/budget/egress/planner
    behaviour.** `scripts/poc6-demo.ts` is a manual live-network harness (`:51-101`) and is not an
    npm script; `scripts/test-stream-and-mcp.ts` covers `validateDagPlan` cases (`:80-103`);
    `scripts/test-phase3.ts` asserts stub semantics (e.g. Null-Island rejection `:84-91`,
    `gemini_area_summary` source `:125`); `scripts/test_capewise_mcp_server.ts` covers the 6 MCP
    tools; `scripts/test-gemini-auth.ts:43` explicitly states it makes "file-content assertions
    only … never real tokens" — i.e. it greps source rather than exercising the gate.

---

## 4. Partially implemented / stubs / scaffolded-but-unwired

| ID | Item | Evidence |
|---|---|---|
| S1 | `env_solar`, `env_airquality`, `gemini_area_summary` are **directive stubs** — zero I/O, pre-authored evidence, `note` strings telling a runtime to call another endpoint | `envSolar.ts:73-86`, `envAirQuality.ts:70-83`, `geminiAreaSummary.ts:90-111` |
| S2 | `parcel_lookup` is structurally wired but **dependency-unwired** in both server paths → guaranteed throw | `parcelLookup.ts:81-83` vs `server.ts:4898-4902`, `:5061-5065` |
| S3 | `neighborhood_profile` is **fixture-backed**: relative-URL fetch always fails in Node, falls back to recorded fixture POIs labelled `source:'fixture'`, `tier:'provider'`→1 | `neighborhoodProfile.ts:174`, `:195-204`, `:92-115` |
| S4 | `evidence_compile` terminal step is a **no-op** (always `items: []`) | `deterministicPlanner.ts:277`, `:296-298` |
| S5 | `stac_sentinel_ndvi` is **half-implemented**: real STAC scene search, computed-not-measured NDVI | `stacSentinelNdvi.ts:131-158` vs `:165-168` |
| S6 | 6 of 15 tools are unreachable from the LLM planner (allowlist gap) | probe `UNREACHABLE_BY_LLM=…` |
| S7 | `reasoning_token` streaming variant declared, never produced | `types.ts:213-219` |
| S8 | SSE resume/replay implemented server-side, unused client-side (`activeRunId` write-only) | `server.ts:4966-5027`; `UnifiedIntelligenceRail.tsx:122,242` |
| S9 | `tool.inputSchema`, `tool.requiresAuth`, `tool.costEstimateCent`, `tool.tier` are metadata with **no enforcement consumer** | grep §2.11 |
| S10 | Badge `'general-knowledge'` never emitted → D14 "evidence-or-[general knowledge]" is unimplemented in the engine | `types.ts:85`, `loop.ts:277` |
| S11 | `POST /api/agent/run` — endpoint exists, no consumer, unauthenticated | `server.ts:4877` |
| S12 | `POST /api/spatial-analyze` — endpoint exists, no consumer | `server.ts:1896` |
| S13 | `firebaseAi` helpers dead: `syncConfigToFirestore`, `generateOnDeviceText` (window.ai Nano), `callViaFirebaseAi`, `callViaProxy`, `callGemini25Flash` | `firebaseAi.ts:283,328,452,464,476` + zero-ref grep |
| S14 | `firebaseAi` proxy path is **broken by the TD-1 auth gate** (no Bearer sent) → silently degrades to local engines | `firebaseAi.ts:203-210`/`:234-241` vs `server.ts:1392-1402` |
| S15 | GA4 is consent-gated and bootstrapped but emits **no events**; the salted-parcel pipeline is unreachable | `ga4AnalyticsHelper.ts:185,202,227` zero callers; `parcelHashSalt.ts` reachable only via `emitParcelEvent` |
| S16 | `PlanningAgentRuntime`: 8 of 12 allowlisted tools unimplemented yet return `{acknowledged:true}` with `success:true` | `:82-95` vs `:216-247` |
| S17 | Three divergent "GIS agent" implementations: `server.ts:4745` (3.5-flash), `functions/src/gisAgent.ts` (3-flash-preview, deployed), `src/functions/gisAgent.ts` (v2 `onCall`, orphan, `@ts-nocheck`) | §2.11 |
| S18 | `src/lib/agentSkills.ts` — 3 role rule-sets + registry, zero consumers; conflicting `AgentRole` vocabulary vs agent-core | `agentSkills.ts:39` vs `types.ts:70-73` |
| S19 | Earth Engine terrain computation intentionally unimplemented (honest) but the route still bills BigQuery + Gemini | `server.ts:5332-5345`, `:5350-5366`, `:5389` |
| S20 | `areaSummaries` response cache is effectively dead (wrong keys) — see R5 | `server.ts:1514` vs `:1847`, `:1535` |
| S21 | Three parallel evidence models: `agent-core EvidenceItem{tier:0|1|2}` (`types.ts:87-97`), `src/types/areaSummary.ts:118-124` `EvidenceTier`, `src/types/evidence.ts:47-49` `EvidenceType`/`FindingCategory` (no numeric tier) + `EvidenceEngine.ts:136` `minTier?: number` | as cited |
| S22 | Provenance-model doc's Tier-1 durable Firestore layer (`analysis_objects/{id}`, bi-temporal) does not exist | grep `analysis_objects` → 0 hits in `src/`, `server.ts`, `functions/` |

---

## 5. Risks & weaknesses

**R1 — Unauthenticated, unthrottled LLM spend through the agent (highest severity).**
`POST /api/agent/stream` (`server.ts:4958`) and `POST /api/agent/run` (`:4877`) carry **no rate
limiter and no `requireAuth()`** (contrast `:1373` geminiLimiter, `:6197` planningLimiter). Any
query the keyword classifier cannot score becomes `unknown` (`deterministicPlanner.ts:110`) →
`planHybrid` calls `planWithLlm` (`hybridPlanner.ts:63`) → a billed `gemini-3-flash-preview`
request with the **server's** key (`llmPlanner.ts:82-84,107`). INFERRED chain: attacker sends
arbitrary single-token queries with no `'within '`, `'zoning'`, `'rates'`, `'tax'` substrings →
100 % LLM-planner hit rate → unbounded Gemini spend, 8 tool executions per run, no per-tenant
attribution (`tenantId` is body-supplied, `server.ts:5103`). The `budgetRemainingCent: 200`
"guard" cannot stop it because every tool costs 0 (§2.5) and the planner call sits outside the
governor (`loop.ts:101`).

**R2 — Fabricated numeric evidence.** `stac_sentinel_ndvi` returns a **modelled** NDVI
(`stacSentinelNdvi.ts:165-168`) as a Tier-1, `confidence:'high'` evidence item asserting
"Mean 10m NDVI: X" (`:193`, `:199-209`) with no raster sampling. Stub tools assert retrieval they
never performed: `env_airquality` claims "Current modelled AQI via Open-Meteo" (`:81`) and
`env_solar` claims a solar lookup (`:84`) while making no call. `neighborhood_profile` presents
hard-coded fixture POIs as amenity evidence with `geometryType`/`confidence` derived from
distance (`:223-233`). INFERRED: this violates the D9 rule AGENTS.md §13 quotes ("forbidden from
asserting numeric … values without verifiable evidence") and provenance-model.md's own AI AGENT NOTE
("Never allow an LLM to invent coordinates or property valuations").

**R3 — PII reaches an LLM despite the scrubber.** `scrubParcelData` is a **shallow** delete of 4
top-level keys (`geminiService.ts:122-129`). The canonical record carries `properties?: ParcelProperties
& Record<string, unknown>` — the **raw open-data attribute bag** (`src/types/domain.ts:259`) — and
`[key: string]: unknown` (`:297`). `src/components/map/FeaturePopup.tsx:165` proves owner identity
lives inside that bag under provider spellings `OWNER_TYPE`, `OWNERSHIP_CATEGORY`, `OWNER_NAME`,
`OWNER`, none of which the scrubber strips; `ownerName`/`ownerType`/`ownershipCategory` are also
rendered from `feature` in `PropertyTab.tsx:144-150` and `RightDetailDrawer.tsx:1101-1102,1274-1277`,
i.e. the field is populated in practice. `lastOwnershipChangeDate` (`domain.ts:266`) is likewise
unscrubbed. That whole object is `JSON.stringify`'d into prompts at `geminiService.ts:349`
(parcel insights) and `:194` (market chat, via `EmbeddedAiIntelligenceView.tsx:146-149`). Separately,
the `insights` action has **no** server-side scrub and **no** length cap (`server.ts:1455-1478`), so
server-side PII protection for chat/insights is zero. `idNumber` — one of the 4 scrub targets — does
not exist on the canonical type at all, so the denylist was written against a different shape.

**R4 — Client-controlled model + system instruction on a metered key.** `server.ts:1460` uses
`payload.model` verbatim and `:1457` uses `payload.systemInstruction` verbatim. A token-holding
client can select the most expensive tier (`enableThinking` alone already forces
`gemini-3.1-pro-preview` with `thinkingLevel:"HIGH"` and no `maxOutputTokens`, `:1467-1471`) and can
replace the guardrail system prompt that mandates `'AI-generated insight'` labelling
(`geminiService.ts:83`) with its own. No server-side model allowlist, no output cap, no quota for
chat/insights (`:1748` quota is `areaSummary`-only).

**R5 — `areaSummary` cache never hits; every cacheable request re-derives and re-bills.**
Read key = `${tenantId}_${sha256(center,erfNumber,parcelRef,include)}` (`server.ts:1509-1514`);
write key = `${tenantId}_${sha256(evidencePack)}` = `finalHash` (`:1847`). Different hashes →
miss forever. Two independent bugs: (a) the guard at `:1535` compares the stored **hex string** to
`inputHash`, an **ArrayBuffer**, so it can never be true; (b) `evidencePack` embeds
`retrievedAt`/`capturedAt` timestamps (`:1648`, `:1703`) so even a corrected key would be
per-request unique. Impact: the tenant 50/day quota (`:1755`) is consumed by repeats, and 5
upstream fetches (2 ArcGIS, Overpass, Solar, Open-Meteo) run per request, all without timeouts
(`:1570, 1593, 1607, 1637, 1664`).

**R6 — Cross-session SSE hijack / event replay.** `runId` is client-chosen
(`server.ts:4962-4964`) and any POST presenting an existing `runId` is attached as a live listener
on that session and receives its full buffered event history (`:4999-5027`) — including complete
tool results with parcel geometry (`loop.ts:177`). No ownership binding, no auth (§2.8).
INFERRED: enumerate/guess `runId` → read another user's agent run.

**R7 — Rate limiters keyed on a spoofable IP.** `app.set('trust proxy', 1)` (`server.ts:270`) makes
`req.ip` derive from the right-most `X-Forwarded-For` entry, which the caller controls; the limiters
disable the library's proxy validation (`:249-252`, `:259-262`, `:2004-2007`) and define no custom
`keyGenerator`. INFERRED (stack: Express 5 on Azure App Service behind its front end): rotating XFF
values defeat `geminiLimiter` (60/15 min) and `mapsLimiter` (100/min). TBD without a live probe.

**R8 — Unparameterized BigQuery SQL from an unauthenticated body.** `server.ts:5352-5365`
interpolates `bbox` values (validated only for array length at `:5322`) into a query string;
`/api/analytics/bigquery` (`:5419`) accepts a full client `query`. Both are unauthenticated and
unthrottled. Contradicts AGENTS.md §G "parameterized … SQL" / "server-side schema validation".
On failure both return fabricated rows marked `simulated:true` (`server.ts:5472` `connectionFailed`,
`:5496` `queryFailed`).

**R9 — Unbounded in-process memory.** (a) `PlanningAgentRuntime.activityLog` static array, `unshift`
per call, never trimmed, never read server-side (`PlanningAgentRuntime.ts:161,191,250,263`).
(b) `agentRunSessions` is pruned only when a new run starts (`server.ts:5036`), each session holding
all serialized tool results (`:5069-5074`). (c) `express.json()` limit is default (`:635`) while the
stream route buffers full `step_complete` payloads per event.

**R10 — No timeouts on most upstream calls.** Missing on `arcGisQuery.ts:129`, `stacSentinelNdvi.ts:131`,
`neighborhoodProfile.ts:174`, and all inline `/api/gemini` derive fetches (`server.ts:1570, 1593, 1607,
1637, 1664`), plus every `@google/genai` call (`llmPlanner.ts:107`, `server.ts:1436, 1474, 1789, 1982,
4803, 5389`). AGENTS.md §A requires "timeouts on all upstream fetch". Worst case per agent run:
8 untimed egress calls behind one untimed LLM call, all on one shared Express process (`loop.ts:112`).

**R11 — Silent failure class.** `llmPlanner.ts:165` `catch { return null }`;
`hybridPlanner.ts:63-68` undifferentiated fallback; `server.ts:1880` maps **any** non-429/503 Gemini
error to HTTP **200** `fallback:true` while echoing `err.message` (`:1891`) — upstream detail leaks
to the browser, and CI/monitoring sees success. Combined with R15 (no error reporting) these
failures are invisible.

**R12 — MCP admits anonymous clients outside production** and accepts the shared key in a query
string (`server.ts:5135, 5138-5141`). The stdio transport has no auth at all
(`bin/capewise-mcp.ts:49-55`). No MCP tool takes or filters by `tenantId` (`capewiseMcpServer.ts:116-580`)
→ the "tenant isolation triangle" (§G) is absent on this surface, and R13's fabricated valuations are
exposed to any connected desktop assistant.

**R13 — MCP fabricates property identity and value.** `capewiseMcpServer.ts:280-284`
(`erf '1029'`, `suburb 'Cafda Village, Retreat'`, `zoning 'SR1'`, `valuation 1450000`) and
`:190-204` (`valuationZar: 1450000`, `coordinates [18.472,-34.058]` fallback). These are returned as
`success:true` dossier/parcel records with **no** `unavailable` marker — precisely the numeric-claim
failure D9 targets.

**R14 — Planning agent reports success for tools it does not implement.**
`PlanningAgentRuntime.ts:245-247` — `retrieve_parcel`, `calculate_accessibility_isochrones`,
`run_development_prescreen`, `calculate_hotspot_statistics`, `evaluate_housing_suitability`,
`simulate_infrastructure_demand`, `assess_climate_resilience`, `save_planning_evidence` all return
`{executed, params, acknowledged:true}` with `success:true` (`:260-270`). `save_planning_evidence`
in particular writes **nothing** while implying a durable evidence save.

**R15 — No observability on the AI surface.** No error-reporting service (§2.12); no metric on
planner-fallback rate, token spend, tool failure rate, or egress latency; `traceId` generated per
request (`server.ts:4918, 5105`) is never attached to logs (grep of the agent route bodies shows no
`traceId` logging). AGENTS.md §K asks for `ctx.traceId` propagation.

**R16 — Advisory/labeling guardrails are inconsistent across surfaces.** Only
`/api/spatial-analyze` carries a banned-claims list (`server.ts:1978`); only
`PlanningAgentRuntime.sanitizeEvidenceText` machine-redacts approval words (`:117-125`); only
`capewiseMcpServer` attaches statutory disclaimers (`:365`, `:458-459`) and only via `compute_zoning_envelope`
/ `calculate_municipal_rates` — not `get_property_dossier`. The agent rail's answer panel
("Synthesized Spatial Insight") carries neither an `AI-generated` label nor an advisory disclaimer
(`UnifiedIntelligenceRail.tsx:586-594`), while `AI-generated` text is present in only 4 other client
files (§1 fact 56).

**R17 — Minor.** `UnifiedIntelligenceRail.tsx:530` uses `slate-*` for a status badge, which AGENTS.md
§7 forbids for surfaces/borders. `item.sourceUrl` is rendered as an anchor `href` without an
allowlist (`:556-566`) — low risk today because sources are compile-time constants, but
`neighborhood_profile`/`evidence` paths could carry provider strings (TBD for React 19's
`javascript:` handling). `arcGisQuery.ts:113` defaults `outFields` to `*` (wide municipal payloads).

---

## 6. Doc-vs-reality divergences

| # | Claim (source) | Reality (code) |
|---|---|---|
| D1 | `registry.ts:55-57` + AGENTS.md §13: "`tool.egress` … the egress allowlist in server.ts /api/proxy is the **enforcement boundary**" (dual-write) | Agent tools fetch upstream **directly** (`arcGisQuery.ts:129`, `osmQuery.ts:112`, `osmGeocoder.ts:166`, `stacSentinelNdvi.ts:131`) with Node/global fetch; `/api/proxy` (`server.ts:640-700`) is never in that path; no code reads `tool.egress`. 2 agent hosts (`solar.googleapis.com`, `places.googleapis.com`) are absent from the proxy list (`:664-682`) |
| D2 | AGENTS.md §13: "Pure TypeScript under `src/agent-core/` (**no global fetch**; never import Express/Firebase)" | No Express/Firebase import (verified: agent-core import set = geojson, @turf/turf, local modules) — **but** `stacSentinelNdvi.ts:131` calls global `fetch`, and `llmPlanner.ts:84` reads `process.env.GEMINI_API_KEY` ambiently, against the injected-`deps` contract (`types.ts:162-170`) |
| D3 | AGENTS.md §13 / `index.ts:45-49`: agent-core is a standalone boundary extractable for Cloud Run | It imports **upward** into app services: `../../services/neighborhood/categoryMap`, `…/neighborhood/fixtures`, `…/services/neighborhoodProfile`, `…/services/tax/UdzTaxService`, `../../types/neighborhood`, `../../types/tax` (`registry.ts` chain, `neighborhoodProfile.ts:57-68`, `taxUdzSimulator.ts` imports) |
| D4 | `registry.ts:58-59`: "New tools MUST be … documented in `docs/agent/mcp-tool-inventory.md`" | That doc lists **route-based pseudo-tools** (`parcel_pre_screen`, `gemini_generate`, …) and a "**proposed**" `CapeWiseTool` shape with `costEstimate` / `budgetRemaining` — the code uses `costEstimateCent` / `budgetRemainingCent` (`types.ts:113,121`). None of the 15 real tools is inventoried; `parcels_in_buffer` is documented as a tool name but is an **intent** (`deterministicPlanner.ts:70`) |
| D5 | `docs/agent/mcp-tool-inventory.md:§4`: allowlist = 10 hosts | 17 hosts in code (`server.ts:664-682`); doc omits earth-search, planetarycomputer, both open-meteo hosts, openaq, usgs, NASA FIRMS |
| D6 | `provenance-model.md:§2 Tier 1`: "First-class durable Firestore documents (`analysis_objects/{id}`)" with bi-temporal `valid_time`/`transaction_time` | `analysis_objects` appears **nowhere** in code; `EvidenceItem` has only `capturedAt` (`types.ts:87-97`) — no bi-temporal fields; Tier 2 sealing exists (`server.ts:6302`, `:6514`) but nothing promotes Tier 1→2 |
| D7 | `docs/ai/gemini-integration.md:§3`: "The route is auth-gated (`requireAuth()`)" | `/api/gemini` has **no** `requireAuth()` (`:1373` — only `geminiLimiter`); `chat`/`insights`/`areaSummary` do per-action Bearer checks (`:1392-1402`, `:1496-1505`) and **`parseQuery` is deliberately public** (`:1388-1391`) |
| D8 | `gemini-integration.md:§2` "All model strings … re-verified against `server.ts` on 2026-10-02", with line refs `1333, 1310, 1663, 1735, 1336-1337, 1341-1344, 1273-1354, 1740, 1743-1763` | Every cited line is wrong (actual `:1460, :1437, :1474-1478, :1463-1464, :1468-1471, :1374-1509, :1867, :1869-1892`), and the doc **mis-locates the planner in server.ts** — the agent planner model call is `src/agent-core/planner/llmPlanner.ts:108`. It also **omits 2 live call sites**: `server.ts:4804` (`/api/gisAgent`, 3.5-flash) and `server.ts:5390` (`/api/analytics/area-summary`, 2.5-flash). `scrubParcelData` cited as `:99`, actually `:122`; `@google/generative-ai` cited as `package.json:32`, actually `:30` |
| D9 | `gemini-integration.md:§4` + AGENTS.md §6: "`scrubParcelData` … strips owner name/type/category/id … **Never** send raw owner fields to an LLM"; `ADR-0004:77` adds "identityNumber and phone contacts" | Code strips exactly `ownerName, ownerType, ownershipCategory, idNumber` (`geminiService.ts:124-127`) — **no** phone; `idNumber` is not on the canonical type (`domain.ts:263-266`); the nested raw `properties` bag (`domain.ts:259`, provider keys `OWNER_NAME`/`OWNER_TYPE` per `FeaturePopup.tsx:165`) and `lastOwnershipChangeDate` survive → claim is materially overstated (R3) |
| D10 | `docs/product/open-questions.md:45`: "Strict PII scrubbing via `PropertyTab.tsx` and `geminiService.scrubParcelData`" | `PropertyTab.tsx` calls only `scrubPopiaData` for **display** (`:146-147`); it never calls `scrubParcelData` (grep of callers: `EmbeddedAiIntelligenceView.tsx:131` and `geminiService.ts:338` only) |
| D11 | AGENTS.md §14: Firebase AI Logic client path is "**on-device-preferred**"; `firebaseAi.ts:37-40` header notes the `VITE_FIREBASE_AI_*` trio | The explicit `window.ai` Nano implementation is dead code (`:283-313`); the live default for both `generateContent` and `streamContent` is `provider:'proxy'` (`:366`, `:391`) — on-device is only reached when a caller passes `'firebase-ai'` (`geminiService.ts:362-368`) — and that proxy call omits the Bearer header, so it 401s against `server.ts:1392` (S14) |
| D19 | `src/lib/firebaseAi.ts:16-17`: "Core AI client service consumed by GIS Agent, Market Chat, and Spatial Command Bar across the CapeWise application" | None of those three imports it. Its only consumers are `src/services/geminiService.ts:80-81` (used in one branch of `streamParcelInsights`) and `src/components/ai/AiProviderBadge.tsx:50,85` (metadata read). Market Chat (`MarketChatPanel.tsx:113`) and Spatial Command Bar (`SpatialCommandBar.tsx:89`) call `geminiService` directly; the GIS agent panel calls `/api/gisAgent` (`GisAgentPanel.tsx:108`) |
| D12 | `ga4AnalyticsHelper.ts:39`: "Do NOT auto-wire `init()` into main.tsx until a consent UI exists" | `initAnalytics()` **is** called at `src/main.tsx:61`; a consent UI now exists (`TenantSettingsPage.tsx:755-756`) — behaviourally fine, but the in-file note is stale |
| D13 | `deterministicPlanner.ts:20-22` + `poc6-demo.ts:40-42`: the unknown-intent fallback lets the loop "answer with a general-knowledge badge (D14) … not a bug" | No code path ever pushes the `'general-knowledge'` badge (`types.ts:85`, read-only at `loop.ts:277`); the actual user-visible answer for an unclassified query is `"Compiled 0 evidence items"` (probe, §3 fact 13) |
| D14 | AGENTS.md §13: streaming is "SSE `POST /api/agent/stream` … Streaming via SSE to `UnifiedIntelligenceRail.tsx` (D16)" | Token-level streaming does not exist: the engine emits only 6 lifecycle events, `reasoning_token` never fires (S7); the client parses `data:` lines only and ignores `event:`/`id:`, so the documented resume capability is unreachable (S8). `/api/gemini` never streams either — `firebaseAi.streamViaProxy` (`:228-273`) reads an SSE body that `server.ts:1480` sends as a single `res.json` |
| D15 | AGENTS.md §13 "`/api/proxy` … (~line 610)"; §11/`AGENTS.md` §13 tool count "15 tools as of 2026-10-06" | Allowlist is at `server.ts:664-682` (line drift). The **tool count 15 is CONFIRMED** by runtime construction (§3 probe) — the doc's caution against line-counting was well-founded, but the count itself is correct |
| D16 | AGENTS.md §12 "Cloud Functions deploy separately (`--only functions`, runtime `nodejs24`)" | `firebase.json:8-15` confirms `source: "functions"`, `runtime: "nodejs24"`, and `functions/src/index.ts:81` exports `gisAgent` → the deployed GIS agent is the **3-flash-preview** copy, while the SPA actually calls the Express `4804` **3.5-flash** copy. Two live divergent agents |
| D17 | `capewiseMcpServer.ts:30` header: `query_overpass_transit` has a "6000ms abort timeout" | The timeout belongs to `OsmTransportProvider` (imported at `:492-493`), not the MCP tool; the tool file sets no timeout. Header claim is a pointer to unseen code — treated as **TBD-verified** rather than fact |
| D18 | `AGENTS.md:6` claims `test:security`/`test:cct`/`test:planning` were phantom | Confirmed still absent: `package.json` scripts contain no such names (§2.7 scripts list) — consistent with the disclosed debt |

---

## 7. Open questions (not resolvable from the repo)

1. **Is `GEMINI_API_KEY` actually set in the Azure App Service environment?** `server.ts:298` logs a
   boolean `HAS_GEMINI_KEY`; without a live probe it is unknown whether R1's unauthenticated LLM path
   is spend-capable today or already neutralised by a missing key (it would silently fall back —
   `llmPlanner.ts:86-88`).
2. **Does Azure's front end overwrite `X-Forwarded-For`?** Decides whether R7's limiter-spoofing is
   exploitable in production or only in local `tsx server.ts` runs.
3. **Was `areaSummary`'s cache (R5) ever working?** No migration/backfill for `areaSummaries` exists,
   and nothing reads the collection other than `server.ts:1518` — unverifiable whether the intended
   key was the input hash or the pack hash.
4. **Was the `insights` action's missing length cap and missing scrub (R3/R4) intended, or an
   oversight relative to the `chat`/`parseQuery` caps at `server.ts:1379, 1383`?**
5. **Is `tool.requiresAuth` meant to be enforced by the engine, by the server adapter, or by a future
   gateway?** `types.ts:42` mentions a "gateway" module in the architecture note but
   `src/agent-core/` contains no gateway directory — the intended enforcement point is unclear.
6. **Which `costEstimateCent` values are intended for the paid tools** (solar, Places, Gemini) —
   `BudgetGovernor.ts:29` suggests a 50-cent default that is never applied anywhere; no ticket
   indicates a planned cost table.
7. **Is the third GIS agent (`src/functions/gisAgent.ts`, `agentState/{uid}`, `@ts-nocheck`)
   deprecated or a pending v2?** It has no consumer, no rules entry, and no deploy path.
8. **Should `PlanningAgentRuntime`'s unimplemented allowlist entries throw rather than return
   `acknowledged:true`** (R14)? The test at `capewise-quality.regression.test.ts:456-473` only
   exercises implemented + denied tools, so the stub contract is untested.
9. **Is `firestore.rules`' silence on `areaSummaries`/`tenantQuotas`/`agentState` an intentional
   default-deny or an omission?** The rules header (`:49-51`) enumerates covered AI collections
   without them.
10. **Are on-device Gemini (`InferenceMode.PREFER_ON_DEVICE`, `firebaseAi.ts:112-126`) and
    `GoogleAIBackend` actually enabled for `capewise-fd-dev`?** Requires the live Firebase project;
    nothing in the repo asserts it, and the fallback from that path lands on a 401-prone proxy (S14).
