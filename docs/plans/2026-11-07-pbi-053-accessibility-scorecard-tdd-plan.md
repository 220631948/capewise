<!--
FILE: docs/plans/2026-11-07-pbi-053-accessibility-scorecard-tdd-plan.md
PURPOSE: PRAR-X Level A TDD implementation plan for PBI-053 (15-Minute City & Transit
         Accessibility Engine, FEAT-URB-001). Governs the residual work needed to satisfy
         AC-1..AC-3: routed network contours, server-side amenity ingestion, measured
         latency evidence, and canonical ownership against FifteenMinuteCityService.
LAST-VERIFIED: 2026-11-07
AUTHORITY: High (Implementation Plan) once the owner decisions in §4 are recorded. This
         plan authorizes no code until then; it records verified baseline facts and open
         gates only.
CHANGE NOTES:
  - 2026-11-07: Plan authored, closing the plan-coverage gap flagged by the 2026-11-06
    eligibility audit (code landed with no dedicated docs/plans/ plan). No product code,
    route, migration, test, or queue row changed.
  - 2026-11-07 (implementation, SPEC-UPDATE-087): Phase 1 truth-model labelling only.
    `FifteenMinuteCityService` bands and GeoJSON features now carry
    `geometryKind: 'straight-line-estimate'` and `type: 'straight_line_estimate_band'`.
    No routed provider, amenity ingestion, or canonical-owner consolidation landed;
    §4.1–§4.5 remain open.
-->

# PBI-053 — 15-Minute City & Transit Accessibility Engine: PRAR-X TDD Implementation Plan

> **Status:** `PARTIALLY IMPLEMENTED` (Phase 1 labelling only) — routed contours, amenity ingestion, and canonical-owner consolidation remain open
> **Planning authority:** feature spec [`FEAT-URB-001`](features/property-and-urban-intelligence.md); no PBI-053-specific QDR exists
> **Backlog:** `PBI-053`, `P1`, registered in [`05-PRODUCT-BACKLOG.md`](../planning/05-PRODUCT-BACKLOG.md#L664) and [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md#L164) §1.B `NEXT` #11
> **Queue status:** `NEXT` — not dispatchable. A NEXT row is not implementation authorization ([root `AGENTS.md`](../../AGENTS.md) §21.1).

---

## 1. Executive Summary & Problem Statement

Buyers and analysts evaluating residential feasibility need to know what a household can actually reach on foot in 5, 10, and 15 minutes — not a straight-line radius. AC-1 requires routed isochrones, AC-2 requires amenity counting inside those contours, and AC-3 requires EPSG:4326 GeoJSON.

A bounded core landed on master on 2026-11-05: `AccessibilityScorecardService` validates origins, bounds providers by timeout, validates returned polygons, and returns an explicit unavailable state when no routed provider is configured. What it does **not** do is route. The default provider is deterministic and unavailable by design (`AccessibilityScorecardService.ts:56-61`), so every production call returns `status: 'unavailable'` rather than a contour. AC-1 remains unprovable, and two competing implementations now describe accessibility with different truth models.

The single most consequential finding is not the missing pgRouting instance. It is that `FifteenMinuteCityService` generates **radial/octagonal approximations** and presents them as accessibility isochrones (`FifteenMinuteCityService.ts:159`), while the newer service explicitly refuses to do exactly that (`AccessibilityScorecardService.ts:20`, "Never downgrade provider unavailability into radial/Tier-0 data"). Two services, contradictory honesty rules, one product surface. That conflict must be settled before any further code, because the wrong answer silently converts a guess into a statutory-looking score.

## 2. Verified Baseline (FACT, 2026-11-07, read from `origin/master` `9a1e9bd5`)

| Element | Path / evidence |
|---|---|
| Domain service | `src/services/urban/AccessibilityScorecardService.ts` (226 lines) — origin validation, provider timeout, contour validation, batched amenity counting |
| Default timeout | `AccessibilityScorecardService.ts:46` — `DEFAULT_TIMEOUT_MS = 250` |
| Default provider | `AccessibilityScorecardService.ts:49-61` — `DeterministicNetworkProviderAdapter` returns `status: 'unavailable'` when no provider is injected |
| Transport provider | `AccessibilityScorecardService.ts:102` — `void options.transportProvider;` the injected `OsmTransportProvider` is accepted and deliberately unused |
| Available-path provenance | `AccessibilityScorecardService.ts:152-155` — `networkVersion` + `evidenceTier: 'Tier 0'`; no source-attribution field |
| Route | `src/server/routes/accessibilityRoutes.ts` (55 lines) — `POST /api/accessibility/scorecard`, injectable auth middleware |
| Amenity input | `accessibilityRoutes.ts:32-41` — amenities arrive in the request body and are passed straight to the service; the server performs no amenity lookup |
| Mount | `server.ts:6658` — `app.use(planningLimiter, requireAuth(), createAccessibilityRouter())`; `planningLimiter` defined `server.ts:6650` |
| Import | `server.ts:351` |
| Test suite | `scripts/pbi053.accessibility.test.ts` — 5 `test()` blocks (Null-Island/range rejection, unavailable state, contour validation, batched counting, timeout bound) |
| Gate wiring | `package.json:15` — `scripts/pbi053.accessibility.test.ts` is inside `test:quality` |
| Competing implementation | `src/services/planning/FifteenMinuteCityService.ts` (229 lines) — static `computeAccessibilityProfile`, radial/octagonal polygons at `:159`, referenced by the planning surfaces named in its header |
| pgRouting | Absent. `rg -i 'pgrouting\|pgr_driving\|pgr_alpha' src server.ts` returns no match |
| Migrations present | `src/db/migrations/` holds only `environmental_hazards.sql`, `sectional_title_schema.sql`, `energy_schema.sql` — no transport-network schema |

## 3. What is NOT built (verified absence)

1. **Routed contours (AC-1).** No network graph, no pgRouting function, no migration, and no configured provider. The default path is `unavailable`.
2. **Measured latency (AC-1).** `DEFAULT_TIMEOUT_MS = 250` *enforces* the acceptance bound by aborting at exactly 250 ms. That is not a measurement of routing latency, and a provider that needs 251 ms is reported as `timeout` rather than as an AC-1 failure. No benchmark exists.
3. **Server-side amenity ingestion (AC-2).** The service counts amenities the caller supplies. No CoCT/OSM amenity dataset, no repository, and no ingestion path exists; `OsmTransportProvider` is injected-but-ignored at `:102`.
4. **Source attribution.** The scorecard payload carries `networkVersion: 'OSM_COCT_2026_Q4'` but no attribution string for OSM/ODbL or the CoCT source, although the feature spec's contract requires provenance.
5. **Client surface.** Nothing in `src/pages/` or `src/components/` renders this scorecard; only the route and tests reference the service.
6. **Canonical ownership.** `FifteenMinuteCityService` and `AccessibilityScorecardService` both compute 5/10/15-minute accessibility with incompatible geometry semantics.

## 4. Owner Decisions Required Before Any Code (this plan invents none)

1. **Canonical owner and disposition of the radial implementation.** Options: (a) `AccessibilityScorecardService` becomes canonical and `FifteenMinuteCityService` is reduced to a labelled straight-line estimate, deprecated, or retired; (b) `FifteenMinuteCityService` stays canonical and the new service is absorbed into it; (c) both remain, with an explicit documented boundary. Recommend (a): the newer service already enforces the honesty rule that the older one violates. Whichever is chosen must be recorded as a `QDR-###` before either file is edited.
2. **Routing provider and provisioning.** Options: (a) pgRouting + OSM topology in the existing PostgreSQL instance — requires an owner provisioning decision and a new migration; (b) an external routing service (e.g. a hosted OSRM/Valhalla) behind the existing `AccessibilityNetworkProvider` interface; (c) no routed provider this wave, with AC-1 explicitly deferred and the surface limited to the explicit unavailable state. All three keep the current contract; only (a) and (b) can satisfy AC-1. Provisioning must also name who applies the migration and to which environment.
3. **Amenity data source and freshness (AC-2).** Options: (a) server-side ingestion from CoCT/OSM with a derived cache; (b) caller-supplied amenities remain the contract and AC-2 is reworded as "counts caller-supplied amenities"; (c) a static Tier-0 seed dataset with an explicit `source`/`retrievedAt` label. No amenity dataset is licensed or registered today, so (a) needs a `DATA-*` row and a licence check before implementation.
4. **Evidence tier for routed output.** The feature spec fixes `evidenceTier: 'Tier 0'`; root `AGENTS.md` §13 defines Tier 0 as "computed locally" and Tier 1 as "open data (CoCT/OSM, with attribution)". A routed contour derived from an OSM network sits on the boundary. Decide the label and whether an `attribution` field is mandatory in the payload. Do not change the tier vocabulary in code to settle it.
5. **Latency acceptance method.** Is AC-1 satisfied by a recorded benchmark (p50/p95 over N calls against the provisioned provider) or by a live probe? The current timeout is not evidence. If a benchmark is required, name where the measurement artifact is stored.

## 5. Residual TDD Phases

**Phase 0 — Gates and baseline (no product code).** Record §4.1–§4.5 as QDR entries and register the chosen provider/data decisions in `06`/`07`/`08` as applicable. Done criterion: every §4 item has an owner answer or is explicitly deferred with a ledger row.

**Phase 1 — Canonical-owner consolidation (red first).** Write failing assertions that pin the chosen semantics:
- `FifteenMinuteCityService` output is either absent or carries an explicit `geometryKind: 'straight-line-estimate'` discriminator;
- only one service is reachable from any route;
- the surviving service returns `status: 'unavailable'`, never a polygon, when no routed provider is configured.
Then delete or demote the losing implementation. This is a truth-model change, not a refactor: do not preserve radial output under an unchanged name.

**Phase 2 — Routed provider (AC-1, after §4.2).** Red: provider-contract tests for graph version, contour polygon validity, EPSG:4326 output, and explicit failure states (`unavailable`, `timeout`, `invalid-contour`). Green: the adapter behind `AccessibilityNetworkProvider`. No new abstraction beyond the interface that already exists. Add a benchmark script only if §4.5 requires one; the existing 250 ms bound stays as a guard, not as the acceptance proof.

**Phase 3 — Amenity ingestion (AC-2, after §4.3).** Red: fixture-driven tests for source attribution, retrieval timestamp, category allowlist, and the empty/unavailable state. Green: repository + bounded batch query. Never issue per-amenity queries (root `AGENTS.md` §9 §B, NO N+1).

**Phase 4 — Provenance and attribution (AC-3 + §4.4).** Red: payload assertions for the agreed tier label, `networkVersion`, `source`, `retrievedAt`, and attribution text. Green: field additions and route passthrough.

**Phase 5 — Verification gates.** `npx tsc --noEmit`; `npx eslint "src/" --quiet`; `npm run test:quality`; `npm run docs:links`; `npm run governance:gate -- --dir .`; `npm run security:gate -- --staged`. If a migration lands, state the environment it was applied to and the rollback command.

## 6. File Inventory (everything the residual scope touches)

| File | Change | Why |
|---|---|---|
| `scripts/pbi053.accessibility.test.ts` | extend, red first | TDD entry point; already wired into `test:quality` |
| `src/services/urban/AccessibilityScorecardService.ts` | routed provider wiring, provenance fields | AC-1, AC-3, §4.4 |
| `src/services/planning/FifteenMinuteCityService.ts` | demote/deprecate per §4.1 | truth-model conflict |
| `src/server/routes/accessibilityRoutes.ts` | response contract, attribution passthrough | AC-2, AC-3 |
| `src/types/accessibilityScorecard.ts` | provenance/attribution fields | §4.4 |
| `server.ts` | no change expected (mount at `6658` is correct) | — |
| `src/db/migrations/<new>.sql` | only if §4.2 chooses pgRouting | AC-1 |
| `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md` / `08-DATA-AND-LICENSING-BACKLOG.md` | provisioning + data rows | §4.2, §4.3 |

## 7. Acceptance Criteria → Verification Mapping

| AC (feature spec) | Evidence required | Current state |
|---|---|---|
| AC-1 — 5/10/15-minute routed isochrones in < 250 ms | Provider-contract tests + recorded benchmark (method per §4.5) | **NOT MET** — no provider; timeout equals the threshold |
| AC-2 — spatial intersection counts transit stops and amenities per contour | Fixture tests over a licensed amenity source, batched in one pass | **PARTIAL** — counting implemented, ingestion absent; caller supplies the data |
| AC-3 — EPSG:4326 GeoJSON contours | Polygon validation + Null-Island/range rejection tests | **MET for supplied contours**; unverified against a real provider |

## 8. Risks

- **Trust regression risk (highest).** Keeping radial geometry under an accessibility name converts an estimate into a score a buyer may rely on. Mitigation: §4.1 is a hard gate; Phase 1 fails closed.
- **Provisioning drift.** pgRouting applied manually to one environment diverges from trunk. Mitigation: versioned migration + explicit apply/rollback record.
- **Attribution debt.** OSM/ODbL attribution absent from the payload is a licensing exposure, not a cosmetic gap.
- **Acceptance theatre.** A 250 ms timeout that aborts at 250 ms can be mistaken for a passing latency proof. The plan separates the guard from the evidence.

## 9. Rollback

Code paths are additive behind the provider interface; reverting the branch restores the explicit unavailable state, which is safe. If a migration is applied, the rollback is the documented `DROP` of the new topology objects — named in the migration header before it is written, never inferred at rollback time.

## 10. Definition of Done

- One canonical accessibility service; the losing semantics are removed or explicitly labelled.
- AC-1 evidence is a recorded measurement, not a timeout constant.
- AC-2 states plainly whether amenities are ingested or caller-supplied.
- Payload carries the agreed evidence tier, network version, source, retrieval timestamp, and attribution.
- `tsc` 0, `eslint` 0, `test:quality` green, `docs:links` green, `governance:gate` green, `security:gate` green — outputs pasted in the completion note.
- Queue row and `05-PRODUCT-BACKLOG.md` updated only after implementation is verified.

## 11. Ledger Linkage (deferred to the authorized queue-reconciliation pass)

This plan changes no queue membership. When §4 is answered, add the decision IDs to [`docs/engineering/DECISION-RECORDS.md`](../engineering/DECISION-RECORDS.md), register provisioning/data rows in `06`/`07`/`08`, append a `SPEC-UPDATE-###` entry if the feature spec's contract changes, and update the `15-NEXT-WORK-QUEUE.md` §1.B #11 cell so it stops citing the stale "plan authored" phrasing.
