<!--
FILE: docs/refactoring/05-mappage-duplicate-collapse.md
PURPOSE: Implementation ledger for Slice E — collapsing the MapPage.tsx / map-module duplication that ledger 02 claimed was already done but never was.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - 2026-11-06: Slice E. Corrects a false completion claim in docs/refactoring/02-map-page-extraction.md.
-->

# Refactoring Ledger — Slice E: collapse MapPage ↔ map-module duplication

## Why this slice instead of another route extraction
Two things were checked before picking work:

1. The remaining trivial public routes (`/api/map/style-config`, 
   `/api/layers/udz`, `/api/tiles/traffic/:z/:x/:y`) total ~25 lines of static
   responses, and `/api/layers/udz` sits in the parity test's public array.
   Giving them a new module would cut almost nothing while adding a file and a
   live-source coupling — not the smallest correct change. Skipped.
2. Surveying `MapPage.tsx` for module-level helpers turned up a **discrepancy
   between ledger 02 and the working tree.** That was the higher-value target.

## The discrepancy (FACT, verified in source)
`docs/refactoring/02-map-page-extraction.md` records Slice B as **DONE**,
claiming `planningOverlayLoader.ts` and `mapDrawModeControl.ts` were extracted,
that MapPage's bodies were "replaced with import + re-export", that MapPage
went 7,281 → 7,203, and that all gates passed.

None of that was true for these two modules:

| Claim | Actual state before this slice |
|---|---|
| MapPage imports `planningOverlayLoader` | **No import anywhere in MapPage** — the loader was still inline (interface + 2 module vars + `peek` + `load`, ~41 lines) |
| MapPage imports `mapDrawModeControl` | **No import** — `function applyDrawModeToControl` still defined inline at `MapPage.tsx:559` (~31 lines) |
| "MapPage keeps re-exporting the three symbols" | Only `drawingAnnotationMarkers` was actually wired (`MapPage.tsx:541/549`); the other two were never touched |
| Both modules in use | **`grep` across all of `src` found zero references** to either file. They were dead, duplicated copies |

So the repo carried **two live copies of each implementation** — the inline one
MapPage actually executes, and an orphan module claiming to be the canonical
extracted version. That is the AGENTS.md §I red flag "diverging duplicate
logic": a future edit to `planningOverlayLoader.ts` would have changed nothing
at runtime while looking authoritative.

I confirmed the duplication was safe to collapse by diffing the orphan
`applyDrawModeToControl` against the inline one: identical except one trailing
blank line.

## What changed
`src/pages/app/MapPage.tsx`:
- Removed the inline `PlanningOverlayServices` interface, the two module-level
  cache variables, and the inline `peek`/`load` bodies. Replaced with an import
  of `loadPlanningOverlayServices` plus a re-export of `load`, `peek`, and the
  `PlanningOverlayServices` type from `./map/planningOverlayLoader` — matching
  the pattern already used for `drawingAnnotationMarkers`.
- Removed the inline `applyDrawModeToControl`. Replaced with an import from
  `./map/mapDrawModeControl`.
- Call sites untouched: `loadPlanningOverlayServices()` at 2346/2369/2392 and
  `applyDrawModeToControl(...)` at 3136/3164 resolve to the same names.
- No React hook, effect, or render-order change: both were module scope,
  outside the component body.
- Net of my edits: **−72 lines removed, +29 added (−43)**.
  Post-slice `MapPage.tsx` is 7,231 lines; I cannot attribute its absolute
  count to this slice because other writers are actively editing this file
  (see the concurrent-writer note in ledger 03).
- `planningOverlayLoader.ts` / `mapDrawModeControl.ts` were **not modified** —
  they already matched; MapPage now actually uses them.

## Test-compat constraint honored
`MapPageEagerImports.test.tsx` imports `buildDrawingAnnotationMarkers`,
`deferredMapChrome`, `loadPlanningOverlayServices`, and
`peekPlanningOverlayServices` from `@/pages/app/MapPage`. The re-export keeps
every one of those import paths valid. **No test was edited, weakened, or
re-owned.**

Consequence worth naming: the loader's cache and shared-promise state now live
in one module instance rather than in MapPage's own scope. Semantics are
unchanged (still null before trigger, cached after load, retryable after
failure, concurrent callers share one promise) — and that is exactly what
tests 10 and 11 assert through MapPage's re-export, so the contract is proven,
not assumed.

## Verification results
| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | PASS (0 errors) |
| Lint | `npx eslint "src/" server.ts --quiet` | 4 errors, all pre-existing HEAD debt. **NOT GREEN** |
| MapPage eager-import + geometry | `npx tsx --test src/pages/app/__tests__/MapPageEagerImports.test.tsx` | 15/15 PASS |
| Quality regression | `npm run test:quality` | 411/411 PASS |
| Production build | `npm run build` | PASS — client + `dist/server.cjs` |

A self-inflicted lint error appeared mid-slice (I imported `peekPlanningOverlayServices`
which MapPage does not call internally) and was fixed; it was never left in.

## Findings
1. **A ledger can record a completed slice that never landed.** Ledger 02
   asserted file contents, line counts, and passing gates for edits that were
   not in the tree. Treat ledger claims as claims; verify against source before
   building on them. Ledger 02 is now partially false as written — its Slice B
   claims for these two modules must be read as superseded by this document.
2. **The absolute line counts in these ledgers are unreliable on this branch.**
   `MapPage.tsx` was 7,203 at session start and is 7,231 now despite my removing
   43 net lines, because concurrent writers are editing the same file. Report
   edit deltas, not totals, while that continues.

## Remaining work
1. Amend `docs/refactoring/02-map-page-extraction.md` to mark its Slice B
   claims corrected-by-05 (documentation ownership respected; not done here to
   avoid rewriting another agent's record wholesale).
2. `MapPage.tsx` still has essentially no remaining **module-level pure**
   helpers to extract — the four that existed are now either wired (this slice)
   or already done. Further reduction requires touching hook/closure code,
   which §5 of the brief explicitly defers.
3. Backend: `/api/admin/*` remains the meaningful next extraction, and it needs
   a genuine test migration, not a relocation.

## Verification tail (commands actually run)
`grep -c` reference check → 0 consumers of either orphan module · diff of
orphan vs inline `applyDrawModeToControl` → identical modulo a blank line ·
`npx tsc --noEmit` → 0 · `npx eslint "src/" server.ts --quiet` → 4 pre-existing ·
`npx tsx --test MapPageEagerImports.test.tsx` → 15/15 ·
`npm run test:quality` → 411/411 · `npm run build` → PASS ·
duplicate-definition grep after edits → 0 leftover inline copies
