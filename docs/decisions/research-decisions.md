<!--
FILE: docs/decisions/research-decisions.md
PURPOSE: Architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Research Decision Register — CapeWise Spatial Intelligence

Mandate section 29 register. Each entry: Decision / Evidence / Alternatives / Reason / Confidence / Date / Revisit condition.
Source of "Interview" evidence: structured stakeholder interview, 26 answers, 2026-09-06 (this session).
Source of "Repo" evidence: direct code inspection this session (see geo-intelligence-research.md).

---

## D1 — MCP operates in BOTH directions
- **Decision:** CapeWise consumes external MCP servers (CARTO first) AND will later expose a governed `capewise-mcp` server.
- **Evidence:** Interview answer #1. Repo: no MCP infrastructure exists today (FACT).
- **Alternatives:** consumer-only (simpler trust boundary); server-only (product surface only).
- **Reason:** consuming unlocks CARTO now; server exposure is a post-demo product play.
- **Confidence:** High. **Date:** 2026-09-06. **Revisit:** if demo feedback shows no external-agent demand, defer server track indefinitely.

## D2 — Agent orchestration lives in existing Azure App Service Express API
- **Decision:** Multi-step agent loop runs natively inside the existing Express API host on Azure App Service (`POST /api/agent/run` and `/api/agent/stream`). The shared `src/agent-core` package compiles into `dist/server.cjs` for production and runs under `tsx server.ts` in local dev.
- **Evidence:** User alignment (2026-09-07 Grill-Me Question 1). Repo truth: Azure App Service (`https://capewise-fd-dev-api.azurewebsites.net/`) is already the active 24/7 host for Express `/api/*`, client is already wired via `VITE_API_BASE_URL` in `src/utils/apiConfig.ts`, and zero extra cloud services or cross-cloud latency are introduced.
- **Alternatives:** Cloud Run microservice (cross-cloud egress latency, extra billing/ops overhead); Cloud Functions (cold starts, 9-min cap, Firestore polling churn).
- **Reason:** Maximum architectural efficiency, single-host operational simplicity, zero new billing infrastructure, and perfect parity between local development and production.
- **Confidence:** Absolute. **Date:** 2026-09-07. **Revisit:** Only if CPU/memory profiling on Azure App Service demonstrates sustained memory exhaustion from massive concurrent raster processing.

## D3 — H2: CARTO is a specialized, delegable engine — CapeWise stays system of record
- **Decision:** optimize architecture for H2; CARTO handles delegable analytics (workflows, heavy spatial SQL); all evidence, tenancy, orchestration, persistence stay in CapeWise.
- **Evidence:** Interview answer #3. CARTO docs (2026-09, current): MCP server with OAuth M2M full unattended surface; API-token tier is read/discovery only; workflows publishable as MCP tools; org-level "CARTO AI" switch required.
- **Alternatives:** H1 CARTO-primary (lock-in), H3 experiment-only (slow to value).
- **Reason:** best capability/portability balance for a time-limited subscription.
- **Confidence:** High. **Date:** 2026-09-06. **Revisit:** written renewal memo from Phase-4 benchmarks (cost/perf vs PostGIS/BQ).

## D4 — PostGIS provisioned and expanding; BigQuery keeps batch/historical role
- **Decision:** PostGIS is the operational/interactive spatial store (buffers, joins, zonal prep near parcels); BigQuery holds batch/historical/open-data aggregates. Hybrid by data gravity.
- **Evidence:** Interview answers #4+batch3. Repo: `src/db/postgres-planning-schema.sql`, `spatial-validation.service.ts`, `docs/gis/postgis.md` reference PostGIS; deep-init recorded Postgres as non-spatial — CONTRADICTION resolved by owner confirmation.
- **Alternatives:** BQ-primary (duplicate stack/egress cost), Turf/Firestore-only (scale ceiling), DuckDB-edge (novel ops).
- **Reason:** one operational spatial engine to govern; BQ strength retained where data already lands.
- **Confidence:** Medium-High (PostGIS extension presence MUST be verified in Phase 0 — see unresolved-questions.md). **Date:** 2026-09-06. **Revisit:** if PostGIS is NOT actually enabled in any environment.

## D5 — Three-tier evidence model
- **Decision:** Tier 0 ephemeral cited claims (logged, unsealed); Tier 1 persisted Analysis Objects (full provenance, bi-temporal); Tier 2 sealed Evidence Findings (existing ADR-0004) via explicit human promotion only.
- **Evidence:** Interview answer batch 2 #1. Repo: `EvidenceFindingService` + ADR-0004 sealing exists (FACT).
- **Alternatives:** seal-everything (unusable), cite-only (no re-verification), async seal-all (acts-before-sealed risk).
- **Reason:** promotion is the trust gate; cost lands where stakes are.
- **Confidence:** High. **Date:** 2026-09-06. **Revisit:** if legal review demands stronger sealing for municipal submission use-cases.

## D6 — Analysis Object is the primary durable artifact
- **Decision:** every agent answer produces a persistable Analysis (params + geometry refs + tool runs + claims + provenance, bi-temporal); map state is a derived VIEW of it.
- **Evidence:** Interview batch 2 #2. Repo: current `gis:buffer/gis:highlight/gis:layers` window-event model has no durable artifact (FACT) — superseded by this decision for new flows.
- **Alternatives:** live map mutations only; report-first; pin-later dual.
- **Reason:** reproducibility/audit/sharing require a first-class artifact.
- **Confidence:** High. **Date:** 2026-09-06. **Revisit:** never for schema spine; fields may extend.

## D7 — Egress: allowlist + geometry-only, human-gated
- **Decision:** only allowlisted providers callable; tool gateway strips tenant attributes (geometry + opaque IDs only); any egress call requires explicit human approval (the ONE approved human gate).
- **Evidence:** Interview batch 2 #3 + #4 (only "external data egress" selected as approval gate).
- **Alternatives:** full-context (compliance risk), no-egress (kills CARTO-on-tenant-data patterns), per-tenant configurable (deferred).
- **Reason:** policy in code (gateway), never in prompts.
- **Confidence:** High. **Date:** 2026-09-06. **Revisit:** first enterprise tenant negotiation may force per-tenant policy.

## D8 — Cost governance: per-tenant budgets + pre-execution estimator
- **Decision:** deterministic estimator checks every tool call against tenant budget before execution; near-zero/free-tier design center for build phase.
- **Evidence:** Interview batch 3 #1 + batch 7 #2 (near-zero ceiling).
- **Alternatives:** rate-limits only (a single big GEE export slips through), alert-only (spend happens first), MVP allowlist-of-cheap (too limiting).
- **Reason:** no human gate on expensive compute was accepted, so the gate must be mechanical.
- **Confidence:** High. **Date:** 2026-09-06. **Revisit:** calibrate estimator on real GEE/CARTO metrics in Phase 5.

## D9 — Answer discipline: evidence-or-labeled-general-knowledge
- **Decision:** every spatial measurement/claim requires tool-produced evidence; general knowledge answers allowed but visually badged "unverified general knowledge" and forbidden from carrying coordinates/values/valuations.
- **Evidence:** Interview batch 3 #4.
- **Alternatives:** strict evidence-only (rejected for UX), pragmatic hybrid (weak audit).
- **Reason:** matches "trustworthy workbench" mission without crippling conversation.
- **Confidence:** High. **Date:** 2026-09-06. **Revisit:** if analytics show users misread badges, tighten to strict for numeric claims.

## D10 — Agent is a full co-worker for WRITES (with audit)
- **Decision:** the agent may execute any write the user could (projects, annotations, deals) — every write tool passes identical authz checks as UI paths and writes an audit record. Stakeholder overrode the read+propose recommendation knowingly.
- **Evidence:** Interview batch 6 #3 ("Full co-worker").
- **Alternatives:** read+propose only; scoped namespace writes; per-tool tenant toggles.
- **Consequences:** tool-gateway e2e authz tests become Phase-1-critical; Firestore rules unchanged (agent runs server-side under caller's verified token context).
- **Confidence:** Medium (accepted risk, flagged). **Date:** 2026-09-06. **Revisit:** first incident or first enterprise security review.

## D11 — EO order: NDVI → land cover → urban heat → fire/flood; STAC-first for demo
- **Decision:** EO capability ships in that priority order; because EE API is NOT enabled and commercial registration is gating, the DEMO path for imagery/NDVI uses free STAC+COG (Element84 Earth Search / MS Planetary Computer) with GEE as the swappable compute backend.
- **Evidence:** Interview batch 3 #2 (GCP project exists, EE not enabled) + batch 6 #2 ranking. GEE access docs (2024-06 mandatory registration; 2025-09-26 noncommercial verification deadline; commercial = paid Cloud).
- **Alternatives:** GEE-first (blocked by registration/terms), sentinel-hub (new vendor).
- **Reason:** preserves near-zero budget AND proves provider portability in public.
- **Confidence:** High. **Date:** 2026-09-06. **Revisit:** the day EE registration completes.

## D12 — UI converges to a Unified Intelligence Rail
- **Decision:** one right-side rail: conversation thread + collapsible step trace + evidence drawer + saved Analyses tab. SpatialCommandBar remains for quick filters only; GisAgentPanel internals migrate.
- **Evidence:** Interview batch 5 #2. Repo: three separate AI surfaces exist today (`SpatialCommandBar`, `GisAgentPanel`, `EvidenceWorkbench`) (FACT).
- **Alternatives:** full-screen canvas (paradigm split), keep-three (audit sprawl), map-ambient-only (weak narrative).
- **Confidence:** High. **Date:** 2026-09-06. **Revisit:** usability sessions post-demo.

## D13 — Degraded mode: partial answers with honest per-claim badges
- **Decision:** on provider failure deliver what succeeded; every claim carries status (`verified | unavailable | stale | unverified`) plus what failed and what remains unverifiable.
- **Evidence:** Interview batch 4 #4.
- **Alternatives:** hard-fail (wastes 90% successes), silent retry (hides flakiness), queue+notify (wrong for conversational flow).
- **Confidence:** High. **Date:** 2026-09-06. **Revisit:** never for principle; badge UX may iterate.

## D14 — Observability: GCP-native only (for now)
- **Decision:** Cloud Logging/Trace + Firestore run-records rendered in-app for agent tracing; no LangSmith/Langfuse vendor.
- **Evidence:** Interview batch 6 #4.
- **Alternatives:** LLM tracing vendors (new egress/cost), Firestore-only runbooks (weak querying), minimal logs (undebuggable demos).
- **Confidence:** Medium-High. **Date:** 2026-09-06. **Revisit:** if agent debugging pain exceeds threshold, evaluate Langfuse self-host.

## Supplementary locked parameters
- **POPIA:** region-flexible compliance (DPAs + audit), no hard ZA residency. africa-south1 preferred when regions are chosen. (Batch 5 #1)
- **Team shape:** solo + agent fleet, part-time → phases sized ≤2 focused tasks; `docs/` sub-pages are the session-to-session memory (consolidated from `.omg/state/` 2026-09-06). (Batch 5 #3)
- **Anti-scope:** no Esri platform dependency (ArcGIS as DATA SOURCE via existing providers is fine). (Batch 5 #4)
- **Delivery clock:** investor/client demo in 1–3 months → POC 6 (evidence-backed NL query) is the demo spine. (Batch 4 #3, batch 7 #1)
- **NL surface:** English now, i18n-ready slot-schema intents; place-alias table (Kaapstad etc.) in design. (Batch 7 #3)
- **API hosting:** tools compile INTO the agent service; Express `server.ts` stays dev-only until separately prioritized. (Batch 6 #1)


## D16 — Streaming execution via Server-Sent Events (SSE)
- **Decision:** Multi-step agent execution streams live execution progress, active tool states, cost increments, and generated reasoning tokens to the frontend via Server-Sent Events (`POST /api/agent/stream`), writing to Firestore only when an analysis is completed or explicitly saved as a durable Analysis Object (Tier 1).
- **Evidence:** User alignment (2026-09-07 Grill-Me Question 3). Repo truth: Express 5 easily handles SSE headers (`Content-Type: text/event-stream`), avoiding high Firestore write costs for ephemeral execution ticks.
- **Alternatives:** Firestore `onSnapshot` for every step (high write billing, 1s latency); Synchronous blocking HTTP (poor UX for 10-30s runs).
- **Reason:** Sub-second latency, zero intermediate database write churn, native browser streaming support, and fluid real-time feedback in the Unified Intelligence Rail.
- **Confidence:** High. **Date:** 2026-09-07. **Revisit:** Never for core protocol; event schema may extend.


## D17 — Dual-Mode Hybrid Planning Engine
- **Decision:** The spatial agent planner adopts a two-tier hybrid architecture: (1) Instant deterministic regex/slot parser for common high-frequency spatial queries (sub-5ms, zero token cost), with (2) Fallback to `gemini-3-flash-preview` using strict `responseSchema` (emitting a validated `AgentPlan` DAG with `$step` references) for complex, multi-criteria spatial reasoning. If the Gemini API key is unset or unavailable, the system safely falls back to deterministic execution.
- **Evidence:** User alignment (2026-09-07 Grill-Me Question 4). Repo truth: `deterministicPlanner.ts` is already functional for POC 6; `server.ts` already configures `gemini-3-flash-preview` for `parseQuery`.
- **Alternatives:** LLM-only planner (unnecessary latency and token cost for simple erf lookups); Deterministic-only (cannot scale to open-ended urban intelligence queries).
- **Reason:** Best combination of sub-millisecond response time for standard lookups, zero cost for basic operations, and deep semantic intelligence for complex urban planning tasks.
- **Confidence:** High. **Date:** 2026-09-07. **Revisit:** Evaluate planner accuracy metrics and latency in Phase 3.


## D18 — Hybrid Vector Tiling: Static PMTiles for Master Cadastre + geojson-vt for Dynamic Agent Layers
- **Decision:** The platform adopts a hybrid vector tile architecture:
  1. **Static Master Cadastre (~700k parcels + zoning overlays):** Pre-compiled into immutable `.pmtiles` archives and hosted on Azure Blob Storage (`capewisefddev/app-uploads/tiles/`), served directly to MapLibre GL via HTTP Range Requests (`pmtiles` protocol client) with zero backend CPU load and sub-50ms tile delivery.
  2. **Dynamic / Session Layers (Agent buffers, MCDA scoring, custom drawings):** Served dynamically via the existing Express `server.ts` `geojson-vt` + `vt-pbf` pipeline at `/api/tiles/:layerId/:z/:x/:y.pbf`.
- **Evidence:** User alignment (2026-09-07 Grill-Me Question 5). Repo truth: MapLibre GL v5 natively supports PMTiles via `@pmtiles/pmtiles` or custom protocol; Azure Blob Storage is already configured with CORS for range requests.
- **Alternatives:** `server.ts` geojson-vt for everything (memory bottleneck on whole-metro views); Dedicated Martin/pg_tileserv server (unnecessary infrastructure operational burden).
- **Reason:** Best-in-class performance for huge cadastres, zero server compute overhead, and seamless compatibility with real-time agent overlays.
- **Confidence:** High. **Date:** 2026-09-07. **Revisit:** Evaluate tile build automation during quarterly municipal valuation roll updates.


## D19 — Dual-Transport Outbound MCP Server (`capewise-mcp`)
- **Decision:** The outbound CapeWise MCP Server (`capewise-mcp`) is exposed via dual transports powered by `@modelcontextprotocol/sdk`:
  1. **Remote SSE/HTTP Transport (`/api/mcp/sse` + `/api/mcp/messages`):** Hosted on Express in Azure App Service, authenticated via tenant API keys (`Bearer capewise_live_...`), enabling remote AI agents, webhooks, and cloud orchestrators to invoke CapeWise tools and read cadastral resources.
  2. **Local stdio CLI Transport (`scripts/capewise-mcp.ts` / executable `bin/capewise-mcp`):** Connects standard input/output directly to desktop developer AI agents (Claude Desktop, Cursor, local agent runners) via local environment variables.
- **Evidence:** User alignment (2026-09-07 Grill-Me Question 6). Repo truth: `src/agent-core` tools already follow standard schema formats (`name`, `description`, `inputSchema`, `handler`) that map 1:1 to MCP tool specifications.
- **Alternatives:** Remote-only (locks out local Claude Desktop/Cursor developers); Stdio-only (cannot serve cloud-hosted or web-based multi-agent ecosystems).
- **Reason:** Broadest developer adoption, native support for both desktop pair programmers and enterprise multi-agent workflows.
- **Confidence:** High. **Date:** 2026-09-07. **Revisit:** Evaluate transport latency and connection pooling in Phase 7.


## D20 — Pre-execution Budget Estimation with Graceful Degradation
- **Decision:** When an agent plan exceeds a tenant remaining compute quota, the orchestrator performs pre-execution cost estimation and gracefully degrades rather than hard-failing or blocking. Optional high-cost steps (such as extensive raster zonal statistics or remote CARTO workflow jobs) are pruned from the execution DAG. The agent executes the affordable cadastral and open-data operations, delivers a partial answer, and attaches the `[budget-limited]` badge along with a transparent breakdown of pruned steps and their exact ZAR cent cost to unlock.
- **Evidence:** User alignment (2026-09-07 Grill-Me Question 7). Repo truth: `AgentBadge` in `src/agent-core/types.ts` already defines `"budget-limited"` and `"partial"`.
- **Alternatives:** Hard blocking gate / paywall (disrupts analyst UX and conversation flow); Post-execution overage billing (unexpected invoice surprises for public-sector and enterprise tenants).
- **Reason:** Balances predictable fiscal control with continuous user utility, ensuring users always receive valuable cadastral insights even on zero/exhausted budgets.
- **Confidence:** High. **Date:** 2026-09-07. **Revisit:** When tiered enterprise subscription plans are introduced.


## D21 — Threshold-Based Dynamic Spatial Compute Offloading (N <= 250)
- **Decision:** Spatial joins, polygon intersections, and containment checks employ a dynamic dual-engine execution strategy:
  1. **In-Memory Turf.js (N <= 250 features):** Computed synchronously or via local worker inside Node.js/browser, delivering instant sub-50ms responses with zero database network latency.
  2. **Database Pushdown (N > 250 features):** Automatically offloaded to PostgreSQL/PostGIS (`ST_Intersects`, `ST_DWithin`) or Google BigQuery GIS, preventing single-threaded Node.js event-loop starvation and out-of-memory container crashes on metro-scale analyses.
- **Evidence:** User alignment (2026-09-07 Grill-Me Question 8). Repo truth: Turf.js (`@turf/turf@^7.2.0`) is installed and active in `src/agent-core/tools/spatialIntersection.ts`; PostGIS schema is defined in `src/db/postgres-planning-schema.sql`.
- **Alternatives:** Turf.js for everything (event-loop blocking on 10,000+ parcels); Database-first for everything (unnecessary network round-trips for 2-parcel intersections).
- **Reason:** Maximizes client/server responsiveness for everyday lookups while ensuring mathematical scalability for bulk municipal analyses.
- **Confidence:** High. **Date:** 2026-09-07. **Revisit:** Calibrate threshold (N=250 vs N=500) during Phase 2 benchmarking.


## D22 — Bi-Temporal Ledger with Quarterly Snapshot Diffing
- **Decision:** Temporal intelligence (cadastral changes, rezoning records, valuation shifts) is modeled using a bi-temporal architecture combined with geometric snapshot diffing:
  1. **Bi-Temporal Metadata:** All spatial entities and Analysis Objects track both `valid_time` (statutory effective date in the real world) and `transaction_time` (timestamp recorded in the CapeWise ledger).
  2. **Quarterly Delta Ingestion:** Rather than duplicating complete 700k-parcel tables annually, the ingestion engine computes geometric and attribute diffs (split, merged, rezoned, or revalued parcels) on municipal roll releases, persisting delta records (`cadastre_deltas/{erfNo_version}`).
  3. **Temporal Travel Queries:** Analysts can query historical states (e.g. "Zoning scheme in 2024 vs 2026") by replaying delta events against base snapshot geometries.
- **Evidence:** User alignment (2026-09-07 Grill-Me Question 9). Repo truth: `SpatialComputationService.ts` already implements `COCT_TEMPORAL_VALUATION_BANDS` for FY2024, FY2025, and FY2026.
- **Alternatives:** Full table duplication per year (multi-gigabyte database bloat and slow cross-year queries); On-demand live comparison without persistence (cannot audit historical decisions if upstream removes old records).
- **Reason:** Provides exact statutory auditability and rapid time-series analysis while keeping database storage footprint lightweight and performant.
- **Confidence:** High. **Date:** 2026-09-07. **Revisit:** Evaluate diff index performance after first full valuation roll delta import.


## D23 — Risk-Based Human-in-the-Loop (HITL) Approval Gates
- **Decision:** Agent operations strictly adhere to a tiered risk-based approval policy:
  1. **Autonomous Execution (Unblocked):** Read-only data discovery, local vector geometry calculations (buffers, intersections), in-memory spatial aggregations, and creation of draft Tier 0/Tier 1 Analysis Objects execute without interrupting the conversational flow.
  2. **Mandatory Human-in-the-Loop Gates (Interactive Modal):**
     - *External Egress Gate:* Any invocation sending data or geometry outside the secure CapeWise domain boundary to third-party services (e.g. CARTO external workflows or paid external APIs) requires explicit modal confirmation showing the payload, destination host, and estimated cost.
     - *Irreversible Sealing Gate:* Promoting an Analysis Object to a cryptographically sealed Tier 2 Finding (ADR-0004 with SHA-256 attestation) requires explicit authorized user confirmation, displaying the legal declarations, data citations, and sealing hash.
     - *Destructive Mutation Gate:* Deleting or archiving existing user projects, deals, or shared team annotations requires explicit confirmation.
- **Evidence:** User alignment (2026-09-07 Grill-Me Question 10). Repo truth: ADR-0004 already defines human promotion for sealing; AGENTS.md defines Ask-Gate rules.
- **Alternatives:** Gate all writes (excessive friction, destroys vibecoding flow); Fully autonomous (unacceptable legal and compliance risk for statutory municipal filings).
- **Reason:** Strikes the ideal balance between fluid conversational AI assistance and enterprise-grade legal, fiscal, and privacy protection.
- **Confidence:** Absolute. **Date:** 2026-09-07. **Revisit:** Never for principle; confirmation modal UX may refine.
