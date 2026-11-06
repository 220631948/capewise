<!--
FILE: docs/refactoring/03-context-routes-extraction.md
PURPOSE: Implementation ledger for Slice C — extraction of the six public /api/context/* handlers from server.ts into src/server/routes/contextRoutes.ts, plus re-verification of the in-flight Slice A (places) and health slices.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - 2026-11-06: Slice C implemented and verified. Records a verification defect found in the Slice A ledger (eslint never covered server.ts).
-->

# Refactoring Ledger — Slice C: `/api/context/*` handler extraction

## Objective
Move the six public environmental/geospatial context handlers (`weather`,
`air-quality`, `fires`, `seismic`, `earth-observation` GET + POST) out of
`server.ts` into `src/server/routes/contextRoutes.ts` without changing URLs,
methods, validation order, error strings, cache/provenance headers, response
shapes, auth posture, or registration position.

## Baseline status (re-measured 2026-11-06, not inherited from Slice A/B ledgers)
| Gate | Command | Baseline result |
|---|---|---|
| Type check | `npx tsc --noEmit` | PASS (0 errors) |
| Lint (src only) | `npx eslint "src/" --quiet` | PASS (0 errors) |
| Lint (incl. server.ts) | `npx eslint "src/" server.ts --quiet` | **FAIL — 15 unused-import errors in server.ts** (see Findings) |
| Quality regression | `npm run test:quality` | 411/411 PASS |
| Auth/authorization | `npm run test:authz` | 68/68 PASS |
| Route auth parity | `npx tsx --test scripts/route-auth-parity.test.ts` | 4/4 PASS |
| Places characterization | `npx tsx --test src/server/routes/placesRoutes.test.ts` | 13/13 PASS |
| Health characterization | `npx tsx --test src/server/routes/healthRoute.test.ts` | 2/2 PASS |
| MapPage eager imports | `npx tsx --test src/pages/app/__tests__/MapPageEagerImports.test.tsx` | 15/15 PASS |

Pre-existing uncommitted work (Slice A places, Slice B MapPage, NDVI, health)
was **verified, not overwritten**. `server.ts` was 9,311 lines at entry.

## Slice C — what moved
| Handler | server.ts lines (pre) | Export | Dependencies |
|---|---|---|---|
| GET `/api/context/weather` | 3640–3667 | `createWeatherHandler()` | global fetch, NODE_ENV |
| GET `/api/context/air-quality` | 3669–3798 | `createAirQualityHandler()` | global fetch, `OPENAQ_API_KEY` |
| GET `/api/context/fires` | 3800–3865 | `createFiresHandler()` | global fetch, `FIRMS_MAP_KEY` |
| GET `/api/context/seismic` | 3867–3899 | `createSeismicHandler()` | global fetch |
| GET `/api/context/earth-observation` | 3901–3930 | `createEarthObservationGetHandler(deps)` | injected STAC provider |
| POST `/api/context/earth-observation` | 3932–3974 | `createEarthObservationPostHandler(deps)` | injected STAC provider |

`/api/context/property-dossier` (POST, `requireAuth()`) deliberately **stayed
inline**: it is a guarded private route named in the parity test's private
array, so moving it is a separate, higher-risk slice.

## Files changed
- **Created** `src/server/routes/contextRoutes.ts` (420 lines) — six handler
  factories, `ContextRouteDependencies` + `StacObservationProvider` types.
  Handler bodies moved verbatim; no logic edits.
- **Created** `src/server/routes/contextRoutes.test.ts` (509 lines) — 18
  characterization tests, fully offline.
- **Edited** `server.ts`:
  - +1 import block (6 factories) and `const contextRouteDeps = { stacProvider: stacSentinelProvider };`
  - 336-line inline block replaced by six one-line registrations **in the same
    order and at the same position**
  - one CHANGE NOTES entry in the `FILE:` header
  - removed 11 orphaned imports left dead by Slice A (see Findings)
  - 9,311 → 8,991 lines (−320 this slice; −878 net vs HEAD)

## Key architectural decision: handler extraction, not registration relocation
`scripts/route-auth-parity.test.ts` reads `server.ts` as text and asserts that
`GET /api/context/weather` and `GET /api/context/air-quality` **exist in
server.ts** and carry **no** `requireAuth(`/adminRequireRole(`. Moving the
`app.get(...)` call into a router module would have made that assertion fail —
and the tempting "fix" is to delete or soften the test, which is prohibited.

Instead the handlers moved and the **registrations stayed in `server.ts`**, the
same pattern the health slice used. Consequences:
- Parity test passes unchanged: 4/4. No test deleted, disabled, or weakened.
- The source-text assertion keeps its real protective value (it still detects
  someone adding auth to a public route, or dropping the route entirely).
- Middleware order and registration position are byte-for-byte preserved.
- Runtime behaviour is identical: factories return `RequestHandler`s created
  once at startup, exactly as the inline closures were.

The brittle part of the parity test is the *"must exist in server.ts"*
assumption, not the security assertion. It is retained deliberately for now;
when a slice genuinely requires relocating registrations, pair it with an
executable HTTP behavior test (the pattern `contextRoutes.test.ts` establishes)
rather than dropping the assertion.

## Tests added
22 characterization tests (`npx tsx --test src/server/routes/contextRoutes.test.ts`):
- all six routes mounted; none answers 401/403; a bogus bearer token still
  yields 400, proving the family stays public
- weather bounds + Null-Island 400 bodies verbatim
- air-quality distinct bounds string + Null-Island string
- weather passthrough, `cache-control: public, max-age=300`, Open-Meteo URL
  shape (`latitude=…,longitude=…`, Johannesburg tz), upstream 503 surfaced
- air-quality modelled tier-1 evidence: `center` is `[lon, lat]`,
  `dominantPollutant` = highest finite, `evidenceBadge`, empty `warnings`,
  attribution wording; degraded case with warning; upstream **throw** case
- fires: keyless baseline with **zero** upstream calls; VIIRS CSV → Point
  `[lon, lat]`, malformed row skipped, `max-age=1800`; unreachable FIRMS →
  empty FeatureCollection (no invented fires)
- seismic: Southern Africa envelope filter keeps 2/5, `max-age=900`, count
  matches; unreachable USGS → 502 without invented events
- earth-observation GET/POST: provider called as `(lon, lat)`; provenance
  header; all five body-shape/bounds/Null-Island 400s; rejected requests never
  reach the provider; `Spatial*Failure` → 400, other errors → 500

Tests are proven to fail, not just to pass. The first run produced 15/18; the
three reds were all real signals (two wrong assertions of mine, one genuine
behaviour discovery — below), then went green only after the **tests** were
corrected. Handlers were never edited to chase a green.

## Behaviour discovery (documented, not "fixed")
The air-quality handler's Open-Meteo call sits in its own `try/catch`, so a
transport throw becomes `openMeteoError` and the response is **200 `unavailable`
with a warning** — the outer `503 / reason:'timeout'` branch is unreachable via
a fetch throw. That is pre-existing behaviour, preserved verbatim; changing it
is out of scope for a behavior-preserving extraction and should be its own
decision.

## Verification results (post-slice)
| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | PASS (0 errors) |
| Lint | `npx eslint "src/" server.ts --quiet` | 15 → **4** errors; all 4 pre-existing at HEAD (`server.ts:269–272` solar imports). **NOT GREEN** — see Findings |
| Quality regression | `npm run test:quality` | 411/411 PASS |
| Auth/authorization | `npm run test:authz` | 68/68 PASS |
| Route auth parity | `npx tsx --test scripts/route-auth-parity.test.ts` | 4/4 PASS (test file unmodified) |
| Context characterization | `npx tsx --test src/server/routes/contextRoutes.test.ts` | 22/22 PASS |
| Places + health + MapPage + parity | combined `tsx --test` run | 58/58 PASS |
| Production build | `npm run build` | PASS — client `built in 6.60s` **and** `dist/server.cjs` 23.4mb built |

**Correction to Slice A/B ledgers:** both recorded the esbuild `dist/server.cjs`
step as a *pre-existing FAIL* (`src/db/index.ts:106` top-level await). In the
current working tree it **builds successfully**. The ledgers' claim is stale;
`src/db/index.ts` is modified in this tree and is the likely cause.

## Findings
1. **Slice A/B ledgers over-reported the lint gate.** They cite
   `npx eslint "src/" --quiet` as "eslint PASS", but `src/` excludes `server.ts`
   — the file being refactored. Linting `server.ts` at Slice A's baseline
   surfaces 15 errors. `docs/refactoring/01` and `02` both make this claim.
2. **11 of the 15 are Slice A's own fallout.** `CATEGORY_PLACE_TYPES`,
   `NEARBY_FIELD_MASK`, `DETAILS_FIELD_MASK`, `ALLOWED_RADII`,
   `MAX_RESULTS_PER_CATEGORY`, `MAX_CATEGORY_REQUEST_BUDGET`, `isAllowedRadius`,
   `AmenityCategory`, `getRecordedPlacesForCategory`, `PlaceRecord`,
   `NeighborhoodErrorResponse` were live at HEAD inside the places block
   (`server.ts:2359–2512`) and went dead when it moved. Removed in this slice.
   `CAPE_TOWN_RECORDED_PLACES` is still used at `server.ts:3961` and was kept.
3. **4 are trunk debt, left alone.** `generateManifest`, `assessPermissions`,
   `checkTariffStaleness`, `generateDossierPdf` (`server.ts:269–272`) are
   unused at HEAD itself — this branch did not create them. Removing them is
   unrelated cleanup under AGENTS.md §9 (opportunistic → needs explicit ask),
   so they remain and the lint gate is honestly reported as not green.

## Risks and blockers
- `npx eslint server.ts` still fails on the 4 pre-existing solar imports. Any
  gate that lints `server.ts` (AGENTS.md §11 pre-push, §13 agent-core gate)
  will stay red until that trunk debt is cleared by its owner.
- No live provider calls were made; Open-Meteo/OpenAQ/FIRMS/USGS/STAC success
  paths are characterized against stubs, not real upstreams.
- The app was not booted; runtime verification is unit/HTTP-harness level.

## Remaining work (prioritized)
1. Clear the 4 pre-existing solar import errors (separate authorization).
2. Slice D candidates, all currently inline and unauthenticated:
   `/api/earth-engine/*` (status, catalog, tiles) and
   `/api/map/style-config` — small, similar dependency shape.
3. Higher-risk, needs a real test migration first: `/api/admin/*` family
   (`adminRequireRole` inline in server.ts, asserted by the parity private
   array — relocation would break the source-text assertion).
4. Optional MapPage slice: only pure helpers; selection/buffer extraction
   excluded per §5 of the brief.

## Independent review (adversarial, read-only subagent)
A separate agent was briefed to try to **disprove** behavior preservation by
diffing the working tree against `git show HEAD:server.ts`. Verdict: **no
behavior divergence found.** Its evidence and my responses:

| # | Finding | Severity | Action |
|---|---|---|---|
| 1 | All six handler bodies byte-identical to HEAD except the wrapper and `stacSentinelProvider` → `deps.stacProvider`; no operator, boundary (`0.001`, ±180/±90, `<=10`, 24 h, `max-age`), default, `await`, string, or validation-order change | OK | none needed |
| 2 | Registrations had no middleware arg at HEAD and still have none; same neighbouring routes before/after; no context path lost | OK | none needed |
| 3 | `stacSentinelProvider` is `const`, never reassigned → eager vs late binding cannot diverge | OK | none needed |
| 4 | Tests are not vacuous — positive control proved a stubbed global still lets a bogus path reach the app (404) while `realFetch` client calls work | OK | confirmed by design |
| 5 | **`OPENAQ_API_KEY` was only ever deleted, never set** → the entire measured-station merge block (distance ≤10 km, 24 h freshness, `µg/m³`, badge promotion) had zero coverage — the most operator-dense code in the family | **MAJOR** | **FIXED.** Added 4 tests: fresh nearby station merges (coords `[lon,lat]`, badge → `measured`, 3 upstream calls, exact OpenAQ URLs), station beyond 10 km dropped, station past 24 h dropped, OpenAQ outage swallowed while modelled data still answers. 18 → 22 tests |
| 6 | Parity regex `([\s\S]*?)(?:=>\|function)` now captures ~455 chars for weather (vs 19 at HEAD) because the registration no longer contains an inline `=>`, so it spans sibling registrations; it passed today only because the next `=>` lands in `style-config` | MINOR | **Accepted, not modified.** Editing `scripts/route-auth-parity.test.ts` is a change to a PBI-001 security test and needs its owner's approval. Consequence stated plainly: the source-text check can no longer see an auth guard added *inside* `contextRoutes.ts` — that is now covered executively by the "none demands authentication" test, which is the stronger guarantee. Tightening the regex is a prioritized next step |
| 7 | Stub index clamping replays the last canned response for unexpected extra calls instead of failing | MINOR | Noted; merge test asserts `calls.length === 3`, which bounds it for the path that matters |
| 8 | Outer `503 reason:'timeout'` unreachable via fetch throw | MINOR | Documented above as preserved pre-existing behaviour |
| 9 | Test app is bare `express()`, lacking production `compression()`/`cors()`/`urlencoded` | MINOR | Noted; registration order is what's under test here, not global middleware |
| 10 | Seam type `Promise<unknown>` and omits the real optional `options` param | MINOR | Noted; widening the seam's fidelity is a separate decision |
| 11 | Confirmed the 4 `server.ts:269–272` solar imports are dead at HEAD too | OK | corroborates Findings 3 |

Also independently confirmed by the reviewer: `esbuild server.ts --bundle`
emits `app2.get("/api/context/weather", createWeatherHandler())`, so the new
module resolves in the production bundle.

## Concurrent-writer incident (2026-11-06 ~07:05Z)
Mid-slice an `Edit` returned "File does not exist" and one `git status --short`
came back **empty** while `server.ts` was demonstrably modified — an
inconsistent snapshot. `ps` confirms live concurrent agents on this same
working tree (`opencode` pid 10458, `claude` pid 10722) plus 20 stashes and 26
registered worktrees; the reflog shows a `reset: moving to HEAD` during the
run. An atomic re-snapshot confirmed **nothing was lost** — all Slice C files,
registrations, and prior slices are intact; the blank status was a transient
race. The failed edit was simply re-applied.

Operational consequence for this repo: single-instant reads of `git status` or
directory listings are not trustworthy here. Ownership of `server.ts` is
contested by other writers, which directly conflicts with the "exclusive
ownership" requirement of the refactoring brief. Verify state atomically and
re-run gates rather than trusting an earlier read.

## Verification tail (commands actually run)
`npx tsc --noEmit` → exit 0 · `npx eslint "src/" server.ts --quiet` → exit 1,
4 errors (269–272, all pre-existing) · `npm run test:quality` → 411/411 ·
`npm run test:authz` → 68/68 · `npx tsx --test scripts/route-auth-parity.test.ts`
→ 4/4 (file unmodified) ·
`npx tsx --test src/server/routes/contextRoutes.test.ts` → 22/22 ·
`npx tsx --test contextRoutes placesRoutes healthRoute cadastreTilesHealthRoute
MapPageEagerImports route-auth-parity` → 58/58 · `npm run build` → client PASS,
`dist/server.cjs` PASS · `npm run docs:links` → PASS (0 gating failures) ·
`npm run governance:gate -- --dir .` → PASS (775 candidates, 736 sources)
