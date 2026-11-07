<!--
FILE: docs/refactoring/02-map-page-extraction.md
PURPOSE: Implementation ledger for Slice B — bounded extraction of pure drawing/planning modules from MapPage.tsx into src/pages/app/map/.
LAST-VERIFIED: 2026-11-05
CHANGE NOTES:
  - 2026-11-05: Slice B completed (behavior-preserving extraction). See verification table below.
-->

# Refactoring Ledger — Slice B: MapPage.tsx bounded extraction

## Objective
Extract pure, hook-free concerns out of `MapPage.tsx` (7,281 lines) into `src/pages/app/map/` without changing React hook ordering, lazy-loading boundaries, viewport persistence, rendering order, or exported interfaces. Preserve all MapPageEagerImports.test.tsx assertions (15 tests).

## Baseline status
- `MapPage.tsx`: 7,281 lines; tsc clean; eslint clean; test:quality 411/411; test:authz 68/68
- `src/pages/app/map/drawingAnnotationMarkers.ts` already existed from prior work (151 lines, pure annotation-anchor builder)
- `mapDrawModeControl.ts` and `planningOverlayLoader.ts` did NOT exist
- Branch: `feat/refactor-server-places`; uncommitted pre-existing changes (`ndviRoutes.ts`, `server.ts`, `scripts/pbi054.ndvi.test.ts`) preserved, not overwritten

## Slice B — what was extracted
| Module | Source in MapPage.tsx | Lines removed | Nature |
|---|---|---|---|
| `planningOverlayLoader.ts` | module-level `PlanningOverlayServices` + `peekPlanningOverlayServices`/`loadPlanningOverlayServices` (+2 module vars) | ~33 | Pure loader; no hooks; dynamic imports preserved |
| `mapDrawModeControl.ts` | `applyDrawModeToControl(draw, mode, openBufferPanel)` | ~31 | Pure switch; no hooks; takes draw/mode/callback as args |
| `drawingAnnotationMarkers.ts` | already extracted earlier | 151 | Already done; re-exported |

## Files changed
- **Created** `src/pages/app/map/planningOverlayLoader.ts` (85 lines): `PlanningOverlayServices` interface, `peekPlanningOverlayServices()`, `loadPlanningOverlayServices()`, module-level shared-promise cache. Failure clears `planningOverlayServicesRequest` (retryable). Concurrent callers share one promise.
- **Created** `src/pages/app/map/mapDrawModeControl.ts` (83 lines): `applyDrawModeToControl(draw, mode, openBufferPanel)` pure DrawMode→MapboxDraw mapping including the `'edit'` fall-through no-op and `'radius'` buffer-panel side effect.
- **Edited** `src/pages/app/MapPage.tsx`:
  - Removed the `PlanningOverlayServices`/peek/load module block; replaced with `import { loadPlanningOverlayServices }` + re-export of `peekPlanningOverlayServices`, `loadPlanningOverlayServices`, `PlanningOverlayServices` from `./map/planningOverlayLoader`.
  - Removed `applyDrawModeToControl` function; replaced with `import { applyDrawModeToControl }` from `./map/mapDrawModeControl`.
  - All internal call sites (lines ~2393/2416/2439 for load; ~3183/3211 for apply) unchanged — they still reference the same exported names.

## Tests added/modified
- None new — Slice B reuses the existing `MapPageEagerImports.test.tsx` characterization suite (15 tests) which imports `peekPlanningOverlayServices`/`loadPlanningOverlayServices`/`buildDrawingAnnotationMarkers` from `@/pages/app/MapPage` via re-exports. No existing tests deleted/disabled/weakened (per §4 test-migration rule).

## Verification results
| Gate | Command | Result |
|------|---------|--------|
| Characterization (MapPage eager imports) | `npx tsx --test src/pages/app/__tests__/MapPageEagerImports.test.tsx` | 15/15 PASS |
| Type check | `npx tsc --noEmit` | PASS (0 errors) |
| Lint | `npx eslint "src/" --quiet` | PASS (0 errors) |
| Quality regression | `npm run test:quality` | 411/411 PASS |
| Auth/authorization | `npm run test:authz` | 68/68 PASS |
| Production build (client, vite) | `npm run build` | PASS (`built in 4.24s`) |
| Server bundle (esbuild server.cjs) | `esbuild server.ts` | pre-existing FAIL (`src/db/index.ts:106` top-level await — untouched by this slice) |

## Before/after structural measurements
- MapPage.tsx: 7,281 → 7,203 lines (~78 lines of extracted code removed; import/re-export shims added)
- New map/ modules: planningOverlayLoader.ts (85) + mapDrawModeControl.ts (83) + existing drawingAnnotationMarkers.ts (151)

## Dependencies & architectural decisions
- Followed ponytail 'smallest change': extracted only pure, hook-free modules; no React hook ordering affected; no new abstractions/containers
- MapPage keeps re-exporting the three symbols so `MapPageEagerImports.test.tsx` keeps its exact import paths (test preserved off-limits per decision)
- `planningOverlayLoader.ts` keeps dynamic `import()` form — static imports would defeat PERF-005 eager-mount deferral
- `mapDrawModeControl.ts` takes `draw`/`mode`/`openBufferPanel` as params (no closure over component state)

## Risks & blockers
- esbuild `server.cjs` failure is pre-existing (`src/db/index.ts:106` top-level await), unrelated to Slice B; does not block the refactor
- `test:domain` has 3 pre-existing failures (sectional-title scheme ingestion + valuation rate factors), unrelated to MapPage

## Remaining work
- Multi-agent review reconciliation (security, performance, API contract, test coverage) + documentation synchronization (`docs/refactoring/`, `.ai-memory/`)
- Possible further MapPage bounded extractions (selection/buffer system) only on explicit request

## Verification tail (commands actually run)
`npx tsx --test src/pages/app/__tests__/MapPageEagerImports.test.tsx` → 15/15; `npx tsc --noEmit` → 0 errors; `npx eslint "src/" --quiet` → 0; `npm run test:quality` → 411/411; `npm run test:authz` → 68/68; `npm run build` → client PASS
