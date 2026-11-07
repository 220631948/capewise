<!--
FILE: docs/refactoring/04-earth-engine-extraction.md
PURPOSE: Implementation ledger for Slice D — extraction of the public /api/earth-engine/* handlers from server.ts into src/server/routes/earthEngineRoutes.ts.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - 2026-11-06: Slice D implemented and verified. Records a positive-control finding that the tile route's array-path alias is not load-bearing.
-->

# Refactoring Ledger — Slice D: `/api/earth-engine/*` handler extraction

## Objective
Move the three public Earth Engine handlers (`status`, `catalog`, tile proxy)
out of `server.ts` into `src/server/routes/earthEngineRoutes.ts` without
changing URLs, param semantics, response shapes, headers, credential handling,
or registration position.

## Baseline (carried from Slice C, re-measured at entry)
- `server.ts`: 8,991 lines
- `npx tsc --noEmit` → 0 errors
- `npm run test:quality` → 411/411 · `npm run test:authz` → 68/68
- `npx eslint "src/" server.ts --quiet` → 4 pre-existing errors
  (`generateManifest`, `assessPermissions`, `checkTariffStaleness`,
  `generateDossierPdf` — dead at HEAD, left untouched per AGENTS.md §9)
- Route/characterization bundle → 58/58

No test or source-text assertion references `/api/earth-engine/*` (verified:
zero hits across all 9 tests that read `server.ts` as text), so this family
carried no migration hazard.

## Slice D — what moved
| Handler | server.ts lines (pre) | Export | Dependencies |
|---|---|---|---|
| GET `/api/earth-engine/status` | 5034–5053 | `createEarthEngineStatusHandler()` | env `GOOGLE_EARTH_ENGINE_API`, `EE_SERVICE_ACCOUNT` |
| GET `/api/earth-engine/catalog` | 5056–5091 | `createEarthEngineCatalogHandler()` | none (static data) |
| GET tile proxy (aliased array path) | 5094–5128 | `createEarthEngineTileHandler()` | global fetch, env `GOOGLE_EARTH_ENGINE_API` |

## Files changed
- **Created** `src/server/routes/earthEngineRoutes.ts` (165 lines) — three
  handler factories, bodies verbatim.
- **Created** `src/server/routes/earthEngineRoutes.test.ts` (355 lines) — 14
  characterization tests, offline.
- **Edited** `server.ts`:
  - +1 import block (3 factories)
  - 97-line inline block replaced by three one-line registrations in place,
    tile route keeping its array-path form
  - one CHANGE NOTES entry in the `FILE:` header
  - 8,991 → 8,916 lines; **−1,016 / +63 vs HEAD** across Slices C+D

## Verification results
| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | PASS (0 errors) |
| Lint | `npx eslint "src/" server.ts --quiet` | unchanged — 4 errors, all pre-existing HEAD debt. **NOT GREEN** |
| Quality regression | `npm run test:quality` | 411/411 PASS |
| Auth/authorization | `npm run test:authz` | 68/68 PASS |
| Earth-engine characterization | `npx tsx --test src/server/routes/earthEngineRoutes.test.ts` | 14/14 PASS |
| Full route + parity bundle | combined `tsx --test` (earth-engine, context, places, health, cadastre-tiles-health, MapPage eager, route-auth-parity) | 72/72 PASS |
| Production build | `npm run build` | PASS — client and `dist/server.cjs` 23.4mb |

## Findings
1. **The tile route's array-path alias is not load-bearing.** `:layerOrYear`
   and `:layerId` are single-segment patterns differing only in param NAME, so
   they are structurally equivalent; removing the second changes nothing
   observable. A positive control confirmed it — a single-pattern app and an
   alias-pair app answered the identical request identically.
   **Consequence:** my first draft had a test titled "tiles still routes
   through the `:layerId` alias path" that claimed to detect the alias being
   lost. It could not have. I replaced it with two honest tests: one asserting
   the tile path shape still routes, and one that binds `:layerId` alone to
   exercise the handler's real `layerOrYear || layerId` fallback branch. The
   module header now records the alias's actual (nil) protective value rather
   than repeating the original claim.
2. Tests were again proven red before green: the first run failed 1/14 (a
   `$`-anchored URL regex ignoring the `?key=` suffix). The handler was not
   touched to chase the pass.
3. Status reports credential **presence only**; a dedicated test asserts the
   actual key value never appears in the response body.

## Security and invariants preserved
- No auth guard added or removed; all three routes stay public (tested,
  including with a bogus bearer token).
- Fail-closed: without a key the tile route returns 503 and issues **zero**
  upstream calls (asserted via recorded call count).
- No credential is logged or serialized.
- Middleware and registration order unchanged; registration position unchanged.

## Risks and blockers
- The lint gate remains red on 4 pre-existing imports (unchanged since Slice C).
- Tile success path is characterized against a stubbed fetch, not real GEE.
- `server.ts` has concurrent writers on this branch (see Slice C ledger);
  ownership is not exclusive.

## Remaining work (prioritized)
1. Clear the 4 pre-existing HEAD lint errors (needs separate authorization).
2. Tighten `scripts/route-auth-parity.test.ts` capture regex (security test —
   owner approval required; see Slice C Findings).
3. Next extraction candidates: `/api/map/style-config`, `/api/layers/udz`,
   `/api/tiles/traffic/:z/:x/:y` — small, public, no test coupling.
4. Higher risk, needs real test migration: `/api/admin/*` (guarded inline, in
   the parity private array).

## Verification tail (commands actually run)
`npx tsc --noEmit` → 0 · `npx eslint "src/" server.ts --quiet` → 4 pre-existing
errors · `npm run test:quality` → 411/411 · `npm run test:authz` → 68/68 ·
`npx tsx --test src/server/routes/earthEngineRoutes.test.ts` → 14/14 ·
combined route+parity bundle → 72/72 · `npm run build` → PASS ·
positive control on alias discrimination → alias shown non-load-bearing
