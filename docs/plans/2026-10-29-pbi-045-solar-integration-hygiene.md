<!--
FILE: docs/plans/2026-10-29-pbi-045-solar-integration-hygiene.md
PURPOSE: Implementation-ready TDD plan for PBI-045 (Solar integration hygiene batch, SECURITY, Complexity S).
<<<<<<< HEAD
<<<<<<< HEAD
LAST-VERIFIED: 2026-10-30 (re-checked by the verification-honesty audit; see §Verification basis below. Prior: 2026-10-29 every claim re-derived from source; the four inherited backlog claims were individually checked and two were found false, one stale)
AUTHORITY: High (TDD Implementation Plan — IMPLEMENTED 2026-10-29, verified locally)
CHANGE NOTES:
  - 2026-10-30: added the "Verification basis (honesty block)" and a dated status line below; no existing prose altered. Facts confirmed by direct run: `pbi045.solarHygiene.test.ts` → `tests 30 / suites 14 / pass 30 / fail 0`, exactly as §G and §H.2 report; the shipped code is genuinely live in `server.ts` (resolver imported at `:229-231`, both call sites now `quality: 'HIGH'` at `:1746` and `:4617`). Facts corrected: the 30/30 suite is executed by **no wired command**, and neither is `scripts/test-phase3.ts`; `npm run test:quality` 134/134 is real but excludes this plan's own test. §C's own disclosure that five ACs are static-text assertions stands and is the model the other four PBI-04x plans should have followed.
=======
LAST-VERIFIED: 2026-10-29 (every claim re-derived from source; the four inherited backlog claims were individually checked and two were found false, one stale)
AUTHORITY: High (TDD Implementation Plan — IMPLEMENTED 2026-10-29, verified locally)
CHANGE NOTES:
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
=======
LAST-VERIFIED: 2026-10-29 (every claim re-derived from source; the four inherited backlog claims were individually checked and two were found false, one stale)
AUTHORITY: High (TDD Implementation Plan — IMPLEMENTED 2026-10-29, verified locally)
CHANGE NOTES:
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
  - 2026-10-29: authored. The parent backlog's problem statement was falsified on three of four points during authoring; §B records the corrected defect list and the evidence for each correction.
  - 2026-10-29: implemented. Test `scripts/pbi045.solarHygiene.test.ts` 30/30, `poc6-demo`, `test-phase3.ts` 25/25, `tsc`, `eslint`, `test:quality` 134/134, `docs:links`, `docs:mermaid`, `governance:gate` all PASS. §H records two plan-time designs that changed during implementation and the residual risks that remain open.
-->

# Implementation Plan — `PBI-045`: Solar Integration Hygiene Batch

> **Backlog Work Item:** `PBI-045` (Solar integration hygiene batch)
<<<<<<< HEAD
<<<<<<< HEAD
> **Plan Status:** `IMPLEMENTED` (2026-10-29; local gates green, awaiting deployment approval) — *as authored 2026-10-29; re-examined by the verification-honesty audit 2026-10-30 → see [`docs/plans/2026-10-30-verification-honesty-pbi041-045-residue.md`](2026-10-30-verification-honesty-pbi041-045-residue.md). Status lines here are internally consistent and NOT rewritten; "local gates green" is qualified below, because the green gate omits this plan's own test.*
> **Plan Status (2026-10-30, additive):** `CODE LIVE AND REACHABLE · TEST PASSES UNWIRED`. The fix is in the running server path. The regression guard for it is not in any command that CI, `npm run gates`, or a git hook executes — so the hygiene batch can silently regress with every gate still green.
=======
> **Plan Status:** `IMPLEMENTED` (2026-10-29; local gates green, awaiting deployment approval)
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
=======
> **Plan Status:** `IMPLEMENTED` (2026-10-29; local gates green, awaiting deployment approval)
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
> **Parent Specification:** [`docs/features/solar/FEAT-SOL-001-solar-storage-intelligence.md`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md)
> **Complexity:** `S` · **Priority:** `P1` · **Type:** `SECURITY`
> **Provider term cited:** Google Maps Platform Service Specific Terms **§20.2 (Solar API — Caching)**, https://cloud.google.com/maps-platform/terms/maps-service-terms — current version, last modified 2026-10-28, retrieved 2026-10-29.

---

## A. Identity & Authority

| Field | Value |
|---|---|
| Work item | `PBI-045` |
| Queue position | `15-NEXT-WORK-QUEUE.md:110` (§1.B #6) |
| Owned files | `server.ts`, `src/agent-core/tools/envSolar.ts`, `src/components/env/SolarPotentialPanel.tsx`, `src/types/environmental.ts` (comment only) |
| New files | `src/services/solar/solarProviderKey.ts`, `scripts/pbi045.solarHygiene.test.ts` |
| Regression risk | `POST /api/maps/solar`, `POST /api/gemini` (`insights`/`areaSummary`), `SolarPotentialPanel` consumers (`RightDetailDrawer`, `EnvironmentalSummaryCard`) |

**Not in scope:** the Solar API permitted-use question (§E R-3), Google attribution compliance for the Solar API (§E R-4), PMTiles baking (`SolarCoverageBoundary`), and any change to the `/api/proxy` browser allowlist.

---

## B. Current Implementation State

> Line numbers in this section describe the **pre-implementation** revision audited on 2026-10-29. Three lines were added to `server.ts`'s import block by this batch, so current line numbers are ~3 higher; §H describes the post-implementation state.

### B.1 The inherited problem statement does not survive inspection

`05-PRODUCT-BACKLOG.md:531-543` asserts four defects. Each was checked against source on 2026-10-29.

| # | Backlog claim | Verdict | Evidence |
|---|---|---|---|
| 1 | Two credentials serve one provider (`GOOGLE_MAPS_PLATFORM_KEY` `server.ts:4336`, `GOOGLE_SOLAR_API_KEY` `server.ts:1700`) | **CONFIRMED — understated** | The defect is real but the cited lines are wrong, and there are **three** names, not two. See B.2. |
| 2 | `solar.googleapis.com` declared in `envSolar.ts:64` but absent from the `/api/proxy` allowlist, breaching `AGENTS.md` §13 dual-write | **FALSE** | `src/agent-core/AGENTS.md` § *Egress declarations* separates **browser gateway** (needs `tool.egress` **and** `allowedDomains`) from **direct server-side egress** (`tool.egress` only, deliberately absent from the allowlist). `solar.googleapis.com` is fetched by dedicated `/api/*` routes, so its absence from the allowlist is the documented contract, not a breach. `IMPLEMENTATION_VERIFICATION_MATRIX.md:54` already records this row as `RESOLVED (documentation) 2026-10-28`. Nothing to fix. |
| 3 | Cache is 30 days against a "25-day provider ToS bound" (`src/types/environmental.ts:155-162`) | **FALSE bound, real gap elsewhere** | The ToS bound is **30 consecutive calendar days**, not 25 — Service Specific Terms §20.2. `environmental.ts:158` is an unsourced code comment on `SolarCoverageBoundary.validUntil` ("typically bakedAt + 25 days per ToS") which contradicts the 30-day constant at `environmental.ts:169`. The actual compliance gap is different: **expired records are never deleted** (§20.2 requires deletion). See B.3. |
| 4 | `SolarPotentialPanel.tsx:131-148` badges an invented number `Tier-0 · CoCT Solar Model` | **STALE** | That badge and the 5.6 kW / 8.4 MWh fallback were removed on 2026-10-27 — `SolarPotentialPanel.tsx:32-34`, and the current branch at `:132-149` renders an explicit no-coverage card with no numbers. A different label defect exists at `:164`. See B.4. |

### B.2 Defect 1 — three env names for one provider, one path silently dead

| Site | Variable | Consequence |
|---|---|---|
| `server.ts:4561` (`POST /api/maps/solar`) | `GOOGLE_MAPS_PLATFORM_KEY` | Canonical route |
| `server.ts:2104,2377,2570,2664,2903,4500,4529,4639,4689,4774,4820,4867,4893,4944,4968` | `GOOGLE_MAPS_PLATFORM_KEY` | 15 further Maps routes — same name |
| `server.ts:4437-4438` (`POST /api/maps/session`) | `GOOGLE_MAPS_PLATFORM_KEY \|\| GOOGLE_MAPS_API_KEY` | Second name as fallback |
| `server.ts:1735` (inside `POST /api/gemini`, opened `:1474`) | `GOOGLE_SOLAR_API_KEY` | **Third name** — and the only reader |

FACT: a deployment that sets `GOOGLE_MAPS_PLATFORM_KEY` — required by 17 other routes and mirroring the client's `VITE_GOOGLE_MAPS_PLATFORM_KEY` — leaves the `/api/gemini` environmental block permanently at `status: 'unavailable', reason: 'GOOGLE_SOLAR_API_KEY not configured'` (`server.ts:1757`). The reverse also holds: setting only `GOOGLE_SOLAR_API_KEY` breaks every Maps route.

FACT: the two solar call sites also diverge on request parameters and caching, so they return different data for the same coordinate:

| | `/api/maps/solar` (`:4561`) | inline `/api/gemini` (`:1735`) |
|---|---|---|
| `requiredQuality` | `HIGH` (`:4602`) | `LOW` (`:1737`) |
| Cache | Firestore `_api_cache`, 30 d (`:4589-4597`) | **none** |
| Response shape | raw provider payload | re-shaped subset (`:1741-1748`) |
| Sub-totals | — | no `maxSunshineHoursPerYear` cache reuse |

INFERENCE: `requiredQuality=LOW` returns lower-confidence building insights than `HIGH` for identical coordinates, so a user comparing the Environment tab against an AI insight can see different panel counts for one erf. That is an evidence-integrity defect, not only a hygiene one.

### B.3 Defect 2 — expired Solar Data is never deleted

`server.ts:4589-4597` reads `_api_cache/solar_{lat}_{lng}` and, if `timestamp` is younger than the window, serves it. If older, it falls through to a fresh fetch and **overwrites** on success (`:4622`).

Provider term, verbatim — Service Specific Terms §20.2:

> "Customer may temporarily cache the 'Building Insights' and 'Data Layers' from the Solar API ('Solar Data') for up to 30 consecutive calendar days, **after which Customer must delete the cached Solar Data.** The deletion obligation does not apply to Solar Data incorporated into fixed media (e.g. energy system design, feasibility study, commercial proposal, marketing materials) for use in a Downstream Transaction."

Overwrite-on-refetch is not deletion. For any coordinate never queried again, the expired document persists indefinitely. The window itself is correctly **30** days, so the code comment at `server.ts:2489` / `:2641` ("30 days per Google Maps Platform Terms") misattributes the source — the operative text is in the **Service Specific Terms**, which the main ToS §3.2.3(b) expressly defers to ("except as expressly permitted under the Maps Service Specific Terms").

The fixed-media carve-out is not used by this batch: the cache stores raw provider payloads, never a rendered dossier.

### B.4 Defect 3 — the panel badge names the wrong provider and leaks internal vocabulary

`SolarPotentialPanel.tsx:164` renders, on every successful response:

> `Tier-1 · Google Maps API`

Two problems:

1. **Wrong product.** The data comes from the **Solar API** (`solar.googleapis.com/v1/buildingInsights:findClosest`). The Google Maps **JavaScript** API is a different service with different terms and pricing.
2. **Internal vocabulary in user-reachable text.** `Tier-1` is the evidence-tier label defined in `AGENTS.md` §13 and `src/agent-core/AGENTS.md`. `AGENTS.md` §18.10 requires the mechanism to be stated, not the internal marker. The other two states already show `Tier-1 · unavailable` (`:116`) and `Tier-1 · no coverage` (`:140`), so the badge is a systemic leak across all three states, not one line.

### B.5 Defect 4 (new, not in the backlog) — `envSolar` emits Tier-1 evidence without a lookup

`src/agent-core/tools/envSolar.ts:65-87`:

- `handler` accepts `(_ctx)` and performs **no fetch**;
- returns a static note: `'Resolve via POST /api/maps/solar at runtime; agent-core stays fetch-injected.'` (`:74`);
- and nonetheless emits an evidence item with `tier: 1`, `confidence: 'medium'`, and the assertion `'Solar lookup routed via server proxy; unavailable maps to partial, never invented.'` (`:84`).

D9 (`AGENTS.md` §13) forbids asserting numeric valuations, zoning codes, areas or coordinates without verifiable tier-0/tier-1 evidence. A tier-1 evidence item for a lookup that never happened is the inverse of that prohibition: the agent can cite solar evidence it did not obtain. This is the most serious of the five defects and the backlog does not mention it.

`egress: ['solar.googleapis.com']` (`:64`) is **correct** for an inventory entry and should be kept — the host is genuinely reached by the Express routes.

---

## C. Falsifiable Acceptance Criteria (TDD Test Matrix)

Test file: `scripts/pbi045.solarHygiene.test.ts`, run with `npx tsx`.

| ID | Criterion | Assertion (fails before, passes after) |
|---|---|---|
| `AC-045-01` | One credential name resolves all solar paths | `resolveSolarProviderKey({ GOOGLE_MAPS_PLATFORM_KEY: 'k' })` returns `'k'`. The function must **not** consult `GOOGLE_SOLAR_API_KEY`. |
| `AC-045-02` | Legacy name is tolerated but reported, not silently ignored | `resolveSolarProviderKey({ GOOGLE_SOLAR_API_KEY: 'legacy' })` returns `{ key: 'legacy', source: 'legacy-env', deprecated: true }` so the server can log a deprecation warning. |
| `AC-045-03` | Placeholder and blank values are rejected as absent | `{ GOOGLE_MAPS_PLATFORM_KEY: 'YOUR_KEY' }` and `{ GOOGLE_MAPS_PLATFORM_KEY: '   ' }` both resolve to absent — matching the existing `apiKey.includes('YOUR_')` guard. |
| `AC-045-04` | Legacy name is read in exactly one place — the resolver | Source-text assertion: `process.env.GOOGLE_SOLAR_API_KEY` appears **zero** times in `server.ts` (it appears once today, `:1735`); the only reader is `solarProviderKey.ts`. |
| `AC-045-05` | Both solar call sites use the same key resolution | Source-text assertion: every `process.env.GOOGLE_*` read inside the `/api/maps/solar` route and inside the `/api/gemini` environmental block is the shared helper call, not a bare `process.env` read. |
| `AC-045-06` | Both solar call sites request the same quality | `server.ts` contains no `requiredQuality=LOW`; both paths build the URL through `buildSolarInsightsUrl({ lat, lng, key, quality })` with `quality: 'HIGH'`. |
| `AC-045-07` | Cache freshness is a pure predicate with an exact 30-day boundary | `isSolarCacheFresh({ ageMs: 30 * 864e5 - 1 })` → `true`; `ageMs: 30 * 864e5` → `false`. Guards the "30 consecutive calendar days" upper bound at both edges. |
| `AC-045-08` | An expired cache record is deleted, not merely overwritten | Source-text assertion that the `/api/maps/solar` cache-read path calls `snap.ref.delete()` on a stale document and cites Service Specific Terms §20.2 at that site. *Plan-time design was a pure `expireSolarCacheEntry(store, key, now)` helper; replaced during implementation by the inline delete because the route holds the `DocumentSnapshot` and a helper would have needed a Firestore-shaped adapter for one call site.* |
| `AC-045-09` | The cache TTL constant cites the operative clause | `EVIDENCE_CLASS_TTL_MS.solar` is `30 * 864e5`, and `src/types/environmental.ts` contains no `25 days` string. |
| `AC-045-10` | `envSolar` does not claim tier-1 evidence | Calling `envSolarTool.handler({ center: [18.42, -33.92] }, anything)` returns **no** `evidence` array entry with `tier >= 1`, and its `content[0].data.status` is `'not-executed'` with the proxy endpoint named. |
| `AC-045-11` | `envSolar` still rejects Null-Island and out-of-range input | `[0, 0]` throws `SpatialThresholdFailure`; `[181, 0]` throws `SpatialBoundaryFailure`. Preserved behaviour, asserted so the AC-045-10 change cannot quietly drop the guards. |
| `AC-045-12` | The panel badge names the Solar API | `SolarPotentialPanel.tsx` contains no `Google Maps API` literal and no `Tier-0` / `Tier-1` literal in rendered text. |
| `AC-045-13` | All three panel states carry a consistent source string | `solarBadgeLabel(state)` returns one label per state, every label names the Solar API, and the `unavailable` and `no-coverage` labels stay distinguishable. *Plan-time name was `solarSourceLabel()`; renamed on implementation.* |
| `AC-045-14` | The `/api/maps/session` error names the key it actually read | `server.ts:4441` message no longer names `GOOGLE_MAPS_API_KEY` alone; it names the resolved variable. Source-text assertion. |

Static-text assertions (`AC-045-04`, `-05`, `-06`, `-12`, `-14`) are disclosed as weaker than behavioural tests: they cannot prove runtime wiring. `AC-045-01..03`, `-07`, `-08`, `-10`, `-11`, `-13` are behavioural and run without network or Firestore.

---

## D. Test Execution DAG & Verification Commands

```bash
# 1. NEW test — write FIRST, confirm RED (expect 14 failures), then implement
npx tsx scripts/pbi045.solarHygiene.test.ts

# 2. Existing agent-core smoke — envSolar shape changed
npx tsx scripts/poc6-demo.ts

# 3. Type check
npx tsc --noEmit

# 4. Lint the touched surfaces
npx eslint --quiet src/agent-core server.ts src/components/env src/services/solar

# 5. Full quality suite
npm run test:quality

# 6. Documentation gates (this plan adds links)
npm run docs:links
npm run docs:mermaid
```

### Test DAG

```
AC-045-01..03  resolveSolarProviderKey      (pure, no deps)
      |
      +--> AC-045-04..06  server.ts wiring  (static assertion)
      |
AC-045-07..09  cache predicate + sweep     (pure + in-memory fake)
      |
AC-045-10..11  envSolar evidence contract  (pure handler call)
      |
AC-045-12..13  panel label contract        (static + pure helper)
      |
AC-045-14      session error message       (static assertion)
      |
      +--> poc6-demo smoke --> tsc --> eslint --> test:quality
```

---

## E. Dependencies & Preconditions

**Blockers:** none. No migration, no schema change, no new dependency, no queue membership change.

| ID | Risk | Handling |
|---|---|---|
| `R-1` | `GOOGLE_SOLAR_API_KEY` may be the only key set in the current Azure App Service configuration. Removing it would break production solar. | Resolve in order `GOOGLE_MAPS_PLATFORM_KEY` → `GOOGLE_SOLAR_API_KEY`, log `deprecated: true` on the legacy branch (AC-045-02). Removal is a later, separate change after the deployment environment is confirmed. This plan does **not** delete the variable. Azure configuration is not inspected here and is NOT RUN. |
| `R-2` | `envSolar` may be consumed by the planner expecting a populated result, so marking it `not-executed` could regress a green path. | Grep every `envSolarTool` consumer before implementing; if the planner branches on `data.solarPotential`, it must be given the explicit `not-executed` status rather than an empty object. Handler currently returns a note, so no numeric field can be read anyway. |
| `R-3` | Solar API **permitted use** (§20.1) restricts the service to energy-system feasibility, design/install, or a Downstream Transaction. An environmental "Solar Potential" card is plausibly (a) but is not documented as such anywhere in the repo. | Out of scope for this batch, recorded as an open governance question. If the founder intends the widget as generic property intelligence, the permitted-use basis must be written down before wider use. Not a code change. |
| `R-4` | Attribution: Service Specific Terms §A.2 requires attribution "in accordance with the Documentation" for all Services. The panel's `Source: Google Solar API via server proxy` is a text note, not a verified Google attribution treatment. | Verdict UNKNOWN — the Solar API attribution requirement was not read. Do not claim compliance in either direction. Resolve before any public/commercial solar surface ships. |
| `R-5` | Delete-on-read cannot guarantee deletion at day 30 for coordinates never re-queried. | `_api_cache.timestamp` is a numeric epoch (`server.ts:4624`), so a Firestore TTL policy cannot be attached to it. Residual risk accepted and recorded. Complete fix requires a scheduled sweeper, which does not exist in this repo (no Cloud Scheduler surface) — explicitly out of scope. |

**Preconditions before implementation:**
1. Confirm which Google env vars are set on the Azure App Service (operator action; not readable from the repo).
2. Confirm no consumer of `envSolarTool` depends on a populated `solarPotential`.
3. Explicit authorization for the IMPLEMENT mode transition (`AGENTS.md` §21.3).

---

## F. Risk & Rollback

| Surface | Blast radius | Rollback |
|---|---|---|
| `resolveSolarProviderKey` / `buildSolarInsightsUrl` | New pure module; no existing caller changes shape | Revert the two new files; no state |
| `server.ts` solar route | One route + one inline block | `git revert` — no migration, no data written |
| `_api_cache` deletion | Removes expired cache documents only | Cache is regenerable from the provider on next request |
| `SolarPotentialPanel` labels | Cosmetic, three states | Revert |
| `envSolar` evidence | Agent may stop emitting a fake tier-1 item; downstream evidence lists get shorter | Revert |

No destructive operation, no history rewrite, no dependency change, no deploy authorized by this plan.

---

## G. Release Readiness

### Definition of Done

- [x] `scripts/pbi045.solarHygiene.test.ts` — 14/14 suites, 30/30 assertions PASS
- [x] `npx tsx scripts/poc6-demo.ts` PASS
- [x] `npx tsx scripts/test-phase3.ts` — 25/25 PASS (its solar assertions updated with the fix)
- [x] `npx tsc --noEmit` — 0 errors
- [x] `npx eslint --quiet src/agent-core server.ts src/components/env src/services/solar` — 0 errors
- [x] `npm run test:quality` — 134/134, no regression
- [x] `npm run docs:links` — PASS (0 gating failures)
- [x] `npm run docs:mermaid` — 0 failures
- [x] `npm run governance:gate -- --dir .` — PASS
- [x] The ToS clause is cited in the code comment that implements the 30-day window (not just in this plan)
- [x] `05-PRODUCT-BACKLOG.md:531-543` problem statement corrected to match §B of this plan
- [x] `.ai-memory` note recording the three falsified inherited claims

### Explicitly deferred

- Removal of `GOOGLE_SOLAR_API_KEY` from the deployment environment (needs operator confirmation, `R-1`).
- Solar API permitted-use documentation (`R-3`).
- Solar API attribution verification (`R-4`).
- Guaranteed day-30 deletion via scheduled sweeper (`R-5`).
- Any change to `_api_cache` for zoning, OSM, or environmental TTLs.

### Next Step

Done locally. Deploy is a separate, explicitly authorized action (§12 deploy ordering). Nothing in this batch changes `firebase.json`, env names on Azure, or the proxy allowlist, so deployment is a normal Express build (`npm run build`) and App Service release.

---

## H. Implementation Record (2026-10-29)

### H.1 What shipped

| File | Change |
|---|---|
| `src/services/solar/solarProviderKey.ts` | **New.** `resolveSolarProviderKey(env)`, `buildSolarInsightsUrl({lat,lng,key,quality})`, `isSolarCacheFresh(cachedAtMs, nowMs)`, `SOLAR_CACHE_TTL_MS`. Pure: no env read at import, no network, no Firestore. |
| `server.ts` | Resolver imported once; both solar call sites now read `resolveSolarProviderKey(process.env)` and build through `buildSolarInsightsUrl` at `quality: 'HIGH'`. Stale `_api_cache` documents are deleted on read, with §20.2 cited at the deletion site. `/api/maps/session` error names both variable names it actually reads. |
| `src/agent-core/tools/envSolar.ts` | Handler returns `status: 'not-executed'` + `endpoint: '/api/maps/solar'` and an **empty** evidence list. Guards and the `egress` declaration unchanged. |
| `src/components/env/SolarPotentialPanel.tsx` | `solarBadgeLabel(state)` exported; all three badges route through it (`Solar API · modelled estimate` / `Solar API · unavailable` / `Solar API · no coverage`). Internal tier vocabulary and the wrong-product literal removed. |
| `src/types/environmental.ts` | `SolarCoverageBoundary.validUntil` comment corrected from the unsourced "25 days" to 30 days with the §20.2 citation. `EVIDENCE_CLASS_TTL_MS.solar` was already correct and is unchanged. |
| `scripts/test-phase3.ts` | The two solar assertions that encoded the bug (`evidence[0].tier === 1`) replaced with the not-executed contract. |
| `scripts/pbi045.solarHygiene.test.ts` | **New.** 14 suites / 30 assertions, `npx tsx`. |

Also corrected in the same change (same defect class, within owned files): the two `/api/maps/solar` response `message` strings that told the client to render a "Tier-0" badge. The panel renders `json.message` verbatim in its unavailable card, so those strings were the last user-reachable copies of the internal vocabulary after the badge fix.

### H.2 Verification — actually run

| Command | Result |
|---|---|
| `npx tsx scripts/pbi045.solarHygiene.test.ts` | 30/30 assertions, 14/14 suites — PASS (RED before the module existed: `ERR_MODULE_NOT_FOUND`) |
| `npx tsx scripts/poc6-demo.ts` | `CONVERGED: true`, `Compiled 0 evidence items` (was 1 — the fake solar item) |
| `npx tsx scripts/test-phase3.ts` | 25/25 PASS |
| `npx tsc --noEmit` | 0 errors |
| `npx eslint --quiet src/agent-core server.ts src/components/env src/services/solar scripts/pbi045.solarHygiene.test.ts scripts/test-phase3.ts` | 0 errors |
| `npm run test:quality` | 134/134 PASS |
| `npm run docs:links` | PASS, 0 gating failures (3 pre-existing advisory anchors) |
| `npm run docs:mermaid` | 637 files, 82 blocks, 0 failures |
| `npm run governance:gate -- --dir .` | PASS, 649 source files scanned |

### H.3 Two plan-time designs changed during implementation

1. **AC-045-08** was specified as a pure `expireSolarCacheEntry(store, key, now)` helper. The route already holds the `DocumentSnapshot` inside a `try/catch` that deliberately swallows cache failures, so a helper would have needed a Firestore-shaped adapter for exactly one call site. Implemented as an inline `await snap.ref.delete()` inside the existing guard; the predicate that decides freshness (`isSolarCacheFresh`) is still pure and unit-tested at both edges.
2. **AC-045-13** named the helper `solarSourceLabel()`. Shipped as `solarBadgeLabel(state)` because it labels a specific badge state, not a source string.

### H.4 Residual risks (unchanged from §E, restated after implementation)

- **`R-1`** — `GOOGLE_SOLAR_API_KEY` is still tolerated as a deprecated fallback. Azure configuration was not inspected. Removal needs operator confirmation that `GOOGLE_MAPS_PLATFORM_KEY` is set there.
- **`R-3` / `R-4`** — Solar API permitted use (§20.1) and attribution (§A.2) remain unverified. This batch changed no claim about either; do not describe the widget as compliant.
- **`R-5`** — delete-on-read cannot guarantee day-30 deletion for a coordinate never queried again. `_api_cache.timestamp` is a numeric epoch (`server.ts` cache write), so no Firestore TTL policy can be attached. A scheduled sweeper remains out of scope and does not exist in this repo.
- **Structured `tier: 1` fields** inside the `/api/maps/solar` and `/api/gemini` JSON payloads were deliberately left in place: no consumer renders them, and removing fields from two API responses widens the blast radius past this batch. The user-reachable text is clean; the machine-readable field name is a follow-up.
- The `Tier-2`/`Tier-0` wording at `server.ts:1882` is an instruction inside an LLM prompt, not user-reachable output, and correctly stays.
<<<<<<< HEAD
<<<<<<< HEAD

---

## Verification basis (honesty block) — added 2026-10-30

Re-checked against the working tree at `7ce0d0f` on 2026-10-30. Full evidence: [`2026-10-30-verification-honesty-pbi041-045-residue.md`](2026-10-30-verification-honesty-pbi041-045-residue.md) §A.2, §C, §D.

- **CONFIRMED by command:** `npx tsx --test --test-reporter=spec scripts/pbi045.solarHygiene.test.ts` → `ℹ tests 30 / suites 14 / pass 30 / fail 0`. This matches §G and §H.2 **exactly**, including the suite count — one of the very few published counts in the ledger that reproduces as stated, in both number and shape.
- **CONFIRMED live and reachable — the distinction that matters most here.** Unlike `PBI-044`, this batch's code is on the running server path: `resolveSolarProviderKey`, `buildSolarInsightsUrl`, `isSolarCacheFresh` are imported at `server.ts:229-231`, and **both** solar call sites now build at `quality: 'HIGH'` (`:1746` inline `/api/gemini`, `:4617` `/api/maps/solar`), with the freshness predicate gating the cache read at `:4605`. The `requiredQuality=LOW` path this plan removed is gone. §H's line-number drift warning at §B is honest and the remaining cites hold — `server.ts:1882` still lands on the `Tier-2`/`Tier-0` prompt instruction.
- **AUTHORED BUT UNWIRED — the residue.** `scripts/pbi045.solarHygiene.test.ts` appears in none of `package.json:15` (`test:quality`), `:17` (`test:authz`), `:18` (`test:domain`), `:19` (`test:unit`), nor in `.github/workflows/*` or `.githooks/*`. The same is true of `scripts/test-phase3.ts`, the second suite §G relies on — it exists but has **zero** references in any wired surface. So neither of the two figures §G checks off (`30/30`, `25/25`) will re-run when someone reintroduces a second credential name or flips `requiredQuality` back to `LOW`.
- **"`npm run test:quality` — 134/134" (§G, §H.2) is real but does not cover PBI-045.** Reproduced on 2026-10-30 (exit 0). `package.json:15` enumerates eleven paths and none is `pbi045.solarHygiene.test.ts`. The one adjacent coverage inside the wired suite is check #39 `environmental/solar-panel-no-invented-yield`, which asserts against `SolarPotentialPanel.tsx` **source text**, not against the AC-045-10/13 contracts this batch introduced. Pairing "134/134" with the PBI-045 claim in `15-NEXT-WORK-QUEUE.md` invites the inference that the batch is gated; it is not.
- **`test-phase3.ts` 25/25 — NOT RUN this session.** Reported as claimed by §H.2, not re-confirmed here. It is the one §G item left unverified by this audit, alongside the two below.
- **§C's own disclosure stands and is the model for the other four plans.** §C states plainly that `AC-045-04`, `-05`, `-06`, `-12`, `-14` are static-text assertions "weaker than behavioural tests: they cannot prove runtime wiring." That disclosure is accurate — those five ACs read `server.ts`/`SolarPotentialPanel.tsx` as strings (`readFileSync` import at `:23`, reader at `:36`; text assertions at `:114`, `:157`, `:216`, `:226`, `:230-231`, `:255`, `:262`). The remaining nine ACs are genuinely behavioural: `resolveSolarProviderKey` is exercised at test `:51-90`, `isSolarCacheFresh` at both TTL edges `:138-142`, `solarBadgeLabel` imported from the panel at `:32`. `PBI-041`, `-043` and `-044` each assert process, database, or render behavior **without** disclosing that they only read text; this file did.
- **What remains unverified (unchanged from §E/§H.4):** Azure App Service env configuration (`R-1` — **NOT RUN**, not readable from the repo), Solar API permitted use §20.1 (`R-3`) and attribution §A.2 (`R-4`) — both still UNKNOWN, so the widget must not be described as compliant either way, and guaranteed day-30 deletion (`R-5`) — no sweeper exists.
- **Status lines are internally consistent** and were not rewritten: §E item 3 names the IMPLEMENT-mode authorization precondition, §H records the implementation. The only qualification is "local gates green" → green locally, on a gate that excludes this plan's tests.
=======
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
=======
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
