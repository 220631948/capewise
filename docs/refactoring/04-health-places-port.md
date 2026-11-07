<!--
FILE: docs/refactoring/04-health-places-port.md
PURPOSE: Implementation ledger for Slice D — port of the GET /api/health and /api/places/* route extractions from the dirty feature branch onto a clean origin/master branch (fa48a423), with behavior-preserving registration and behavioral characterization tests.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - 2026-11-06: Slice D implemented on branch refactor/server-health-places-20261106 off origin/master. Ports healthRoute.ts + placesRoutes.ts (from prior unverified dirty-branch work) with corrected per-route limiter scoping and registration at original server.ts positions.
-->

# Refactoring Ledger — Slice D: health + places route extraction port to clean master

## Objective
Port the behavior-preserving extraction of `GET /api/health` and the `/api/places/*` family (GET nearby, POST nearbySearch, GET details/:placeId) out of `server.ts` into dedicated route modules, registering them at their original positions in `startServer()` without changing URLs, methods, middleware scope, auth posture, response/error contracts, or GIS invariants.

## Baseline status (clean master origin/master@fa48a423, measured before edits)
- `server.ts`: 9,837 lines; `MapPage.tsx`: 7,418 lines
- Type check `npx tsc --noEmit`: PASS (0 errors)
- Lint `npx eslint "src/" server.ts --quiet`: PASS (0 errors)
- Quality regression `npm run test:quality`: 182/182 PASS
- Auth/authorization `npm run test:authz`: PASS
- Production build `npm run build`: PASS (`dist/server.cjs` bundled)
- Security gate `npm run security:gate`: PASS; Governance gate `npm run governance:gate`: PASS

## Selection rationale (lowest-risk slice)
- `GET /api/health`: public, no auth, no DB, no upstream fetch, trivial JSON payload. Independent of request body.
- `GET /api/places/nearby`, `POST /api/places/nearbySearch`, `GET /api/places/details/:placeId`: public, rate-limited by `mapsLimiter`, no `requireAuth`, tenant defaults to 'default'. No tenant/escalation surface.
- Both sit early/mid in `startServer()` registration order; extracting them does not reorder any remaining route.
- `mapsLimiter` was previously applied via a pathless `app.use(mapsLimiter, router)` which ran the 100 req/min Google-proxy budget on EVERY later request — corrected to per-route application so scope is preserved exactly.

## Files changed
- **Created** `src/server/routes/healthRoute.ts` — `createHealthHandler(getAdminApp): RequestHandler` + `registerHealthRoute(app, deps)`. Body verbatim from inline handler.
- **Created** `src/server/routes/healthRoute.test.ts` — 3 tests: payload shape/status/hasAdmin derivation; missing-admin case; `registerHealthRoute` serves `/api/health` publicly (no auth header, HTTP-level).
- **Created** `src/server/routes/placesRoutes.ts` — `registerPlacesRoutes(app, deps)` registering the 3 routes with per-route `mapsLimiter`; `PlacesRouteDependencies` (getDb, adminApp, mapsLimiter) injected. Handler bodies verbatim.
- **Created** `src/server/routes/placesRoutes.test.ts` — 14 tests: 3 routes mounted + methods, mapsLimiter applied per route (spy; t11 asserts limiter NOT global), Null-Island + coordinate 400s, missing-key 200[]/503, fixture-mode provider-tier places, auth-optional semantics. No network calls.
- **Edited** `server.ts`:
  - +2 imports (`registerPlacesRoutes`, `registerHealthRoute`).
  - Removed categoryMap/fixtures/neighborhood-type imports whose only usages were in the extracted places block (kept `CAPE_TOWN_RECORDED_PLACES`, still used at a remaining fixture branch).
  - Replaced inline `app.get('/api/health', ...)` block with `registerHealthRoute(app, { getAdminApp: () => adminApp });` at the same position.
  - Replaced inline `/api/places/*` block (559 lines) with `registerPlacesRoutes(app, { getDb, adminApp, mapsLimiter });` at the same position (immediately before `/api/streetview/static`).
- **Edited** `scripts/route-auth-parity.test.ts` — removed the now-invalid source-text assertion for `/api/health` (extracted routes are invisible to the server.ts scanner); its public/no-auth contract is now covered by the behavioral test in `healthRoute.test.ts`. §4 test migration: brittle structural assumption replaced by executable behavioral test; no security assertion deleted.

## Tests added/modified
- `src/server/routes/healthRoute.test.ts` — 3 tests, all passing.
- `src/server/routes/placesRoutes.test.ts` — 14 tests, all passing.
- `scripts/route-auth-parity.test.ts` — 1 assertion removed (migrated), no private-guard assertions touched.

## Verification results (commands actually run on clean worktree)
| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | PASS (0 errors) |
| Lint | `npx eslint "src/" server.ts --quiet` | PASS (0 errors) |
| Quality regression | `npm run test:quality` | 182/182 PASS |
| Auth/authorization | `npm run test:authz` | PASS |
| Places characterization | `npx tsx --test src/server/routes/placesRoutes.test.ts` | 14/14 PASS |
| Health characterization | `npx tsx --test src/server/routes/healthRoute.test.ts` | 3/3 PASS |
| Production build | `npm run build` | PASS (client + dist/server.cjs) |
| Security gate | `npm run security:gate` | PASS (staged clean) |
| Governance gate | `npm run governance:gate -- --dir .` | PASS (no governance markers in user text) |

## Dependencies & architectural decisions
- Follows existing `src/server/routes/surveyRoutes.ts` pattern (`registerXxxRoutes(app, deps): void`), not a DI container or generic framework.
- Dependencies injected (`getDb`, `adminApp`, `mapsLimiter`) from `startServer()` closure scope — no new service container.
- `mapsLimiter` applied per route (not pathless app.use) to preserve original middleware scope; this is a behavior fix discovered during port, not a new feature.
- No schema migrations, dependency upgrades, or production infra changes.

## Risks & blockers
- `scripts/route-auth-parity.test.ts` source-text scanner can no longer see guards on extracted routes. Mitigated by per-route behavioral tests (health + places). Remaining extracted private routes (none in this slice) would need the same treatment.
- Several pre-existing tests read `server.ts` source text; none assert on extracted places/health internals beyond what was migrated.
- `test:domain` has pre-existing failures unrelated to this slice (not re-run as they don't touch routes).

## Before/after structural measurements
- server.ts: 9,837 → 9,275 lines (−562 net this slice)
- New route modules: healthRoute.ts (45) + placesRoutes.ts (~630)
- New tests: healthRoute.test.ts (3) + placesRoutes.test.ts (14)

## Remaining work
- Context routes (6 handlers) and cadastre-tiles health are NOT ported: cadastre depends on `PmtilesCadastreService` which is absent from master — separate slice.
- Commit / rebase / push / open PR against origin/master; CI gates must run on the PR before merge.
- Merge + production deploy (Azure + Firebase) pending separate confirmation; env vars sourced from local .env (gitignored, not invented).

## Verification tail (commands actually run)
`npx tsc --noEmit` → 0; `npx eslint "src/" server.ts --quiet` → 0; `npm run test:quality` → 182/182; `npm run test:authz` → PASS; `npx tsx --test src/server/routes/placesRoutes.test.ts src/server/routes/healthRoute.test.ts` → 17/17; `npm run build` → PASS; `npm run security:gate` → PASS; `npm run governance:gate` → PASS.
