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

## D2 — Agent orchestration lives in a NEW Cloud Run service
- **Decision:** multi-step agent loop runs in a dedicated Cloud Run runtime; tool layer compiles into it; the same `agent-core` package also runs inside dev Express/Functions for local demos.
- **Evidence:** Interview answer #2. Repo: `functions/src/gisAgent.ts` is single-shot pending-report over `gis_reports` (FACT) — unsuited to multi-step loops.
- **Alternatives:** extend Cloud Functions (9-min cap, Firestore round-trips); App Hosting backend; client-orchestrated loop (worst security).
- **Reason:** fixes agent runtime AND gives a real backend host without exploding deployable count.
- **Confidence:** High. **Date:** 2026-09-06. **Revisit:** if App Hosting backend gets provisioned for `/api` anyway, fold the service in.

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
