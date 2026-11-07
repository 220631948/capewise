<!--
FILE: docs/plans/2026-11-07-pbi-055-urban-incident-rail-tdd-plan.md
PURPOSE: PRAR-X Level A TDD implementation plan for PBI-055 (Real-Time Urban Incident &
         Alert Rail, FEAT-INTEL-001). Governs a greenfield build whose first gate is a
         licensed incident feed; records the verified absence of any incident code, the
         SSE precedent to reuse, and the POPIA/persistence decisions that must precede
         schema work.
LAST-VERIFIED: 2026-11-07
AUTHORITY: High (Implementation Plan) once the owner decisions in §4 are recorded. This
         plan authorizes no code until then; it records verified baseline facts and open
         gates only.
CHANGE NOTES:
  - 2026-11-07: Plan authored, closing the plan-coverage gap for PBI-055. Greenfield
    verified against origin/master 9a1e9bd5. No product code, route, migration, test,
    or queue row changed.
-->

# PBI-055 — Real-Time Urban Incident & Alert Rail: PRAR-X TDD Implementation Plan

> **Status:** `PLAN_DRAFT` — greenfield; no implementation exists
> **Planning authority:** feature spec [`FEAT-INTEL-001`](features/geoint-intelligence-module.md); no PBI-055-specific QDR exists
> **Backlog:** `PBI-055`, `P1`, registered in [`05-PRODUCT-BACKLOG.md`](../planning/05-PRODUCT-BACKLOG.md) and [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) §1.B `NEXT` #13
> **Queue status:** `NEXT` — not dispatchable. Stated prerequisites `PBI-052` and `PBI-054` are themselves `PLAN_DRAFT` with open owner gates (see §3.6).

---

## 1. Executive Summary & Problem Statement

A buyer or facility manager wants to know that a water main burst, a feeder trip, or a road closure is affecting the suburb they are assessing — now, not in tomorrow's report. The feature spec describes ingesting municipal notices, geocoding them to a suburb or erf, scoring them with temporal decay, persisting them, and streaming them to a MapLibre rail over Server-Sent Events.

None of that exists. A repository-wide search for `UrbanIncident` or `intelligence/events` returns nothing; there is no events table, no ingestion service, no route, and no component. This plan is therefore a build plan, not a residual-completion plan, and its first phase is not code.

The blocking reality is the feed. The feature spec names "Municipal RSS / Twitter Alerts / CoCT Service Notices" as the source. X/Twitter API access is paid, redistribution terms are unclear, and CoCT service notices have no verified machine-readable contract or reuse licence in this repository. Designing a parser before the source is licensed would produce a pipeline that either scrapes something it may not use or fabricates incidents to look complete. Neither is acceptable.

## 2. Verified Baseline (FACT, 2026-11-07, read from `origin/master` `9a1e9bd5`)

| Element | Path / evidence |
|---|---|
| Feature spec | `docs/plans/features/geoint-intelligence-module.md` — `Status: Planned` (`:12`), data contract (`:41-62`), AC-1..AC-3 (`:67-69`) |
| Existing code | **None.** `rg -e 'UrbanIncident' -e 'intelligence/events' src server.ts` returns no match |
| Existing tables | `src/db/migrations/` contains only `environmental_hazards.sql`, `sectional_title_schema.sql`, `energy_schema.sql` — no incident/event table |
| Route mounts | `server.ts:6657-6659` mount the environmental-risk, accessibility, and NDVI routers; no incident router |
| Rate limiter | `server.ts:6650` — `planningLimiter` (60 requests/min, structured `RATE_LIMITED` response) |
| Auth contract | `server.ts:6658-6659` — `requireAuth()` on every planning router |
| SSE precedent | `server.ts:5629` `POST /api/agent/stream`; headers `:5649-5652` (`text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`); `flushHeaders` `:5654-5656`; `Last-Event-ID` replay `:5641-5646`; 15 s keep-alive `:5666-5670` |
| Test wiring | `package.json:15` — `test:quality` is the wired regression entry point; a new suite must be added there |
| Prerequisite state | `PBI-052` and `PBI-054` are §1.B `NEXT` rows with `PLAN_DRAFT` plans and open §4 owner decisions |

## 3. What is NOT built (verified absence)

1. **Feed ingestion.** No source adapter, no fetch, no scheduler, no normaliser. The spec's pipeline diagram describes intent, not implementation.
2. **Geocoding and spatial assignment.** No suburb/erf matching for free-text notices.
3. **Persistence.** No `events` table, no migration, no retention policy, no archive state.
4. **Read API.** No `GET /api/intelligence/events`, no bbox/category/severity filtering.
5. **Streaming.** No `/api/intelligence/events/stream`; the SSE pattern exists only for the agent stream.
6. **Provenance and decay.** No `expiresAt` sweeper, no archive transition (AC-3), and the spec's `provenance: 'Tier 1' | 'Tier 2'` vocabulary does not match the numeric tiers used by root `AGENTS.md` §13.
7. **Client rail.** No component, no map layer, no empty/unavailable state.

## 4. Owner Decisions Required Before Any Code (this plan invents none)

1. **Incident feed and licensing (blocking everything).** Options: (a) a licensed CoCT service-notice feed or official RSS/API with documented reuse terms; (b) a commercial incident provider with a redistribution clause; (c) no live feed this wave — build the contract and normaliser against a licensed-or-synthetic fixture set, with the route returning an explicit unavailable state until a feed is contracted. Recommend (c) only if it is labelled as a non-production state; do not design around scraping an unlicensed source. A `DATA-*` row plus licence check is required for (a) and (b).
2. **Persistence.** Options: (a) a PostGIS `intelligence` schema table (needed for AC-3 archive and multi-instance consistency); (b) in-memory only (AC-3 cannot survive a restart; unsuitable for multi-instance); (c) no persistence — recompute from the feed on every request (latency and rate-limit risk). Recommend (a) if the feed is contracted, (c) otherwise.
3. **Transport.** Options: (a) SSE, reusing the `POST /api/agent/stream` pattern including `Last-Event-ID` replay and keep-alive; (b) short polling; (c) both. SSE matches AC-2's `<2000ms` intent, but note that the existing implementation keeps its replay buffer **in process memory** (`agentRunSessions`), so it does not fan out across instances. Decide whether a single instance is acceptable or a shared bus is required.
4. **Retention and POPIA.** Incident records carry coordinates, sometimes protest locations. Decide the retention window, whether precise coordinates are stored or generalised to suburb centroids, whether the archive is queryable by tenants, and who can read cross-tenant incidents. POPIA minimisation and the tenant-isolation triangle (root `AGENTS.md` §6) apply to every read path.
5. **Delivery surface.** Is the rail a map overlay, a dossier section, a standalone page, or several? This decides whether the first UI phase belongs to this PBI or to the dossier owner (`PBI-032` Phase 2).
6. **Prerequisite reinterpretation.** `PBI-052` (wildfire) and `PBI-054` (NDVI) are stated prerequisites, but an incident rail reads neither service. Confirm whether the dependency is a wave-order artifact that should be retired, or state the actual technical dependency. Do not implement against an unconfirmed dependency claim.
7. **Provenance vocabulary.** The spec uses `'Tier 1' | 'Tier 2'`; root `AGENTS.md` §13 uses numeric tiers. Decide the canonical encoding before the type is written; do not introduce a second vocabulary.

## 5. Build Phases (TDD, greenfield)

**Phase 0 — Gates and contracts (no product code).** Answer §4.1–§4.7. Register the feed, licence, and retention decisions in `07`/`08` and `DECISION-RECORDS.md`. Done criterion: a named feed (or an explicitly deferred one) and a recorded persistence/retention decision.

**Phase 1 — Domain contract (red first).** Red: type-level and runtime tests for `UrbanIncidentEvent` — id, category allowlist, severity allowlist, ISO-8601 timestamps, coordinate range and Null-Island rejection, provenance encoding, expiry ordering (`expiresAt > reportedAt`). Green: `src/types/urbanIncident.ts`. No I/O in this phase.

**Phase 2 — Normaliser (pure, fixture-driven).** Red: fixture tests over representative notices — category mapping, whitespace/HTML stripping, timestamp normalisation to SAST-aware ISO, unknown-category rejection, unparseable location producing an explicit `unlocated` state rather than a guessed coordinate. Green: a pure `normaliseIncident()` in `src/services/intelligence/`. No network in unit tests; fixtures live beside the suite.

**Phase 3 — Persistence (only if §4.2 chooses it).** Red: migration-shape tests asserting additive `CREATE SCHEMA/TABLE IF NOT EXISTS`, a GiST index on geometry, and a documented downgrade. Green: `src/db/migrations/intelligence_schema.sql` modelled on `environmental_hazards.sql`. Never apply it to an environment without the owner's named target and rollback.

**Phase 4 — Read API (AC-1).** Red: route tests for bbox validation (EPSG:4326, increasing bounds, area cap), category and minimum-severity filters, bounded `LIMIT`, expired-event exclusion, tenant scoping, `401` without auth, and the explicit unavailable state when no feed is configured. Green: `src/server/routes/intelligenceRoutes.ts`, mounted with `planningLimiter` + `requireAuth()` beside `server.ts:6659`.

**Phase 5 — Streaming (AC-2).** Red: SSE contract tests — `text/event-stream` headers, monotonic event ids, `Last-Event-ID` replay, keep-alive cadence, clean termination on client disconnect, and no cross-tenant leakage in the stream. Green: reuse the `server.ts:5629-5670` pattern; state explicitly whether the replay buffer is process-local.

**Phase 6 — Decay and archive (AC-3).** Red: a sweeper test that an event past `expiresAt` is excluded from the active endpoint and present in the archive endpoint, exactly once, idempotently. Green: scheduled sweep (interval documented) or query-time filtering plus a status column, per §4.2.

**Phase 7 — Client rail (after §4.5).** Red: component tests over the 10 UI states from root `AGENTS.md` §9 §M, including **feed unavailable** rendering as an explicit "no data" state with a reason — never an empty rail that reads as "no incidents". Green: the rail component, `surface-50..900` tokens only, `focus-ring` on interactive elements.

**Phase 8 — Verification gates.** `npx tsc --noEmit`; `npx eslint "src/" --quiet`; `npm run test:quality`; `npm run docs:links`; `npm run governance:gate -- --dir .`; `npm run security:gate -- --staged`. Add the new suite to `package.json` `test:quality` in the same change that creates it.

## 6. File Inventory (anticipated; nothing exists yet)

| File | Change | Why |
|---|---|---|
| `src/types/urbanIncident.ts` | new | domain contract |
| `src/services/intelligence/incidentNormaliser.ts` | new | pure normalisation |
| `src/services/intelligence/incidentStore.ts` | new, only if §4.2 | persistence seam |
| `src/server/routes/intelligenceRoutes.ts` | new | AC-1, AC-2 |
| `src/db/migrations/intelligence_schema.sql` | new, only if §4.2 | AC-3 |
| `scripts/pbi055.incidentRail.test.ts` | new, then wire into `test:quality` | TDD entry point |
| `server.ts` | mount beside `:6659` | route exposure |
| `src/components/**` | new rail | AC-2, §4.5 |
| `docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md` / `08-DATA-AND-LICENSING-BACKLOG.md` | feed/licence/retention rows | §4.1, §4.4 |

## 7. Acceptance Criteria → Verification Mapping

| AC (feature spec) | Evidence required | Current state |
|---|---|---|
| AC-1 — `GET /api/intelligence/events` with bbox/category/severity filters | Route tests + tenant-scoping and auth tests | **NOT MET** — route absent |
| AC-2 — SSE push with `< 2000ms` latency | SSE contract tests + a recorded latency measurement | **NOT MET** — stream absent |
| AC-3 — expired events decay to historical archive | Sweeper/query tests proving exclusion and archive visibility | **NOT MET** — no expiry, no archive |

## 8. Risks

- **Feed licensing (highest).** Shipping a parser for an unlicensed source creates a legal exposure and a data-provenance defect at the same time. Mitigation: §4.1 is a hard gate; Phase 2 uses fixtures only.
- **False negative reads as safety.** An empty rail after a failed ingest reads as "no incidents". Mitigation: Phase 7 requires an explicit unavailable state with a reason; the read API must distinguish `empty` from `unavailable`.
- **POPIA and physical risk.** Precise protest or incident coordinates can identify individuals or sensitive locations. Mitigation: §4.4 decides generalisation and retention before schema work.
- **Multi-instance SSE.** A process-local replay buffer silently loses events behind a load balancer. Mitigation: §4.3 records the deployment assumption.
- **Prerequisite fiction.** Implementing against `PBI-052`/`PBI-054` as if they were delivered would misstate readiness. Mitigation: §4.6 settles it first.
- **Vocabulary drift.** `'Tier 1' | 'Tier 2'` strings versus numeric tiers. Mitigation: §4.7 decides before the type ships.

## 9. Rollback

Greenfield, so rollback is branch reversion. If a migration is applied, the downgrade is the documented `DROP` of the new schema objects, written into the migration header before it is applied. If a feed is contracted and then withdrawn, the route must degrade to the explicit unavailable state — that degradation is part of Phase 4, not an afterthought.

## 10. Definition of Done

- A named, licensed feed (or an explicitly deferred one) recorded with a `DATA-*` row.
- Domain contract, pure normaliser, and route exist with tests; fixtures contain no unlicensed data.
- The read API distinguishes empty from unavailable, and enforces tenant scoping and auth.
- Streaming reuses the established SSE pattern with replay; the deployment assumption is documented.
- Expiry/archive behaviour is proven idempotent.
- The rail renders all 10 UI states, including unavailable-with-reason.
- `tsc` 0, `eslint` 0, `test:quality` green, `docs:links` green, `governance:gate` green, `security:gate` green — outputs pasted in the completion note.
- Queue row and `05-PRODUCT-BACKLOG.md` updated only after implementation is verified.

## 11. Ledger Linkage (deferred to the authorized queue-reconciliation pass)

This plan changes no queue membership. When §4 is answered, add the decision IDs to [`docs/engineering/DECISION-RECORDS.md`](../engineering/DECISION-RECORDS.md), register feed/licence/retention rows in `07`/`08`, append a `SPEC-UPDATE-###` entry for the provenance-vocabulary decision if the feature spec changes, and correct the `15-NEXT-WORK-QUEUE.md` §1.B #13 prerequisite cell once §4.6 is settled.
