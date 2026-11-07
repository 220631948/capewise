<!--
FILE: docs/refactoring/01-places-extraction.md
PURPOSE: Implementation ledger for Slice A — extraction of the /api/places/* route family from server.ts into src/server/routes/placesRoutes.ts.
LAST-VERIFIED: 2026-11-05
CHANGE NOTES:
  - 2026-11-05: Slice A completed (behavior-preserving extraction). See verification table below.
-->

# Refactoring Ledger — Slice A: `/api/places/*` route extraction

## Objective
Extract the inline `/api/places/*` route family (`GET /api/places/nearby`, `POST /api/places/nearbySearch`, `GET /api/places/details/:placeId`) out of `server.ts` (lines 2221–2779) into a new module `src/server/routes/placesRoutes.ts` without changing URLs, methods, middleware order, validation, response/error contracts, or registration position.

## Baseline status
- `server.ts`: 9,875 lines; tsclean `tsc --noEmit` pass; eslint pass; test:quality 411/411 pass; test:authz 68/68 pass
- Pre-existing uncommitted changes (preserved, not overwritten): `ndviRoutes.ts`, `server.ts` (environmentalRisk/accessibility/ndvi imports + mounts), `scripts/pbi054.ndvi.test.ts`
- Branch: `feat/refactor-server-plances` created off `origin/master` (trunk resolved dynamically); uncommitted changes carried over; no trunk commits/pushes

## Files changed
- **Created** `src/server/routes/placesRoutes.ts` — `createPlacesRouter(deps): Router` factory; `PlacesRouteDependencies` (getDb + adminApp) injected; places constants imported directly from `src/services/neighborhood/{categoryMap,fixtures}.ts`; shared `types/neighborhood.ts` types; behavior verbatim from original block
- **Edited** `server.ts` — added `import { createPlacesRouter } from './src/server/routes/placesRoutes.ts';` (line 358); replaced inline block (lines 2221–2779) with `app.use(mapsLimiter, createPlacesRouter({ getDb, adminApp }));` (line 2222); line count 9,875 → 9,319 (~556 lines removed from server.ts)
- **Created** `src/server/routes/placesRoutes.test.ts` — 13 characterization tests (routes mounted + methods, mapsLimiter/rate-limit, Null-Island + coordinate validation 400s, missing-key 200[] / 503 provider_unavailable, fixture-mode provider-tier places, auth-optional semantics); no network calls

## Tests added/modified
- `src/server/routes/placesRoutes.test.ts` — 13 tests, all passing
- No existing tests deleted/disabled/weakened (per §4 test-migration rule)

## Verification results
| Gate | Command | Result |
|------|---------|--------|
| Type check | `npx tsc --noEmit` | PASS (0 errors) |
| Lint | `npx eslint "src/" --quiet` | PASS (0 errors) |
| Quality regression | `npm run test:quality` | 411/411 PASS |
| Auth/authorization | `npm run test:authz` | 68/68 PASS (incl. route-auth-parity reading server.ts source) |
| Characterization | `npx tsx --test src/server/routes/placesRoutes.test.ts` | 13/13 PASS |
| Production build (client) | `npm run build` (vite) | PASS |
| Server bundle | `esbuild server.ts` → dist/server.cjs | pre-existing FAIL (db/index.ts:106 top-level await, untouched by this slice) |

## Dependencies & architectural decisions
- Followed existing `src/server/routes/surveyRoutes.ts` pattern (`createXxxRouter(deps): Router`)
- `getDb`/`adminApp` injected as typed dependencies (closure-scoped in startServer); shared constants imported directly
- `mapsLimiter` + registration position preserved in server.ts (mount directly before `/api/streetview/static`)
- Auth left optional/non-fatal (matches original: no requireAuth on places routes)
- No service containers, DI libraries, or generic route frameworks added

## Risks & blockers
- esbuild `server.cjs` failure is pre-existing (`src/db/index.ts:106` top-level await), unrelated to this slice; does not block the refactor
- Several tests read `server.ts` source text via `readFileSync`; route-auth-parity passed because places routes were not in its assertion arrays
- `test:domain` has 3 pre-existing failures (sectional-title scheme ingestion + valuation rate factors), unrelated to places

## Remaining work
- Slice B: MapPage.tsx bounded extractions — **DONE** (see docs/refactoring/02-map-page-extraction.md: planningOverlayLoader.ts, mapDrawModeControl.ts created; drawingAnnotationMarkers.ts already existed)
- Multi-agent review reconciliation (security, performance, API contract, test coverage) + documentation synchronization (`.ai-memory/`)
- Possible further MapPage bounded extractions (selection/buffer system) only on explicit request

## Verification tail (commands actually run)
`npx tsc --noEmit` → 0 errors; `npx eslint "src/" --quiet` → 0; `npm run test:quality` → 411/411; `npm run test:authz` → 68/68; `npx tsx --test src/server/routes/placesRoutes.test.ts` → 13/13; `npm run build` → client PASS
