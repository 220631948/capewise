<!--
FILE: docs/decisions/ADR-009-extract-then-style.md
PURPOSE: Architectural decision codifying the MapPage extract-then-style decomposition, the
         per-layer rights-record gate for configurable symbology, and the invariants that keep
         the Spatial Intelligence Expansion a pure extension of the existing platform.
LAST-VERIFIED: 2026-11-30
CHANGE NOTES: 2026-11-30: Approved and accepted for Slice 1 of the Spatial Intelligence
         Expansion (design doc 2026-11-30-cadastral-symbology-and-map-furniture).
-->

# ADR-009: Extract-Then-Style & Per-Layer Rights Records as the Gate

- **Status:** Approved (2026-11-30)
- **Decision date:** 2026-11-30
- **Owners:** CapeWise Spatial Engineering (product owner; execution by Hermes agent + concurrent Claude Code workstream)
- **Related issues/specs:** `docs/superpowers/specs/2026-11-29-spatial-intelligence-expansion-phase0-reconciliation.md`, `docs/superpowers/specs/2026-11-30-cadastral-symbology-and-map-furniture-design.md`
- **Evidence:** commits `11885b20`–`b2e2811a` (Stage 1: ten hook extractions), `test:quality` 708/708, `npx eslint src/` exit 0

---

## 1. Context

The 29-section Spatial Intelligence Expansion brief lands on a platform where most machinery
already exists: `mapLayerRegistry.ts` holds 64 layer definitions, `SymbologyPanel.tsx` is a working
editor, and `ActiveVectorLayer.tsx` already builds `match`/`step`/`interpolate` expressions. Two
facts block the slice: (1) every configurable renderer is gated off for every layer because
`layerDataRights()` approves nothing (0 approved / 1 restricted / 63 unverified-by-default), and
(2) the styling host `src/pages/app/MapPage.tsx` is a 6,504-line component with 56 inline
`useState` hooks — no styling change has a file to live in. Meanwhile a concurrent multi-agent
workstream edits the same tree, so blast-radius discipline is not optional.

## 2. Decision Drivers

- **No rebuild:** the expansion extends the existing platform; no new route, second registry,
  second coordinator, second persistence system, or second mapping engine.
- **Rights before paint:** styling is gated by recorded licence determinations, not by code
  convenience. Absent record ⇒ `unverified` ⇒ fail-closed, in both the editor and the renderer.
- **Decompose before styling:** a pure-move extraction (hooks return state + setters; handlers and
  effects stay in the host) gives each later change a reviewable diff and an independently
  revertible commit.
- **One writer per concept:** duplicated state (e.g. the same flag in a Zustand store and a
  component local) is recorded as a defect, never silently merged mid-slice.
- **Gate honesty:** a gate that did not run is not green; wrappers that exit 0 on crash
  (tsx IPC EPERM) are distrusted; proof is pass counts in actual output.

## 3. Considered Options

|| Option | Benefits | Costs and risks | Consequences |
|---|---|---|---|---|
| **A. Style first, decompose later** | Visible progress immediately. | Every styling change lands in a 6,504-line file beside a concurrent workstream; reviews become impossible; revert granularity is the whole file. | Rejected. |
| **B. Rewrite MapPage as a composition root** | Clean end-state. | A rewrite of the map workspace is the highest-blast-radius change available on a live tree with concurrent writers; violates "preserve uncommitted work". | Rejected. |
| **C. Extract-then-style, per-layer rights records as the gate (Chosen)** | Ten pure-move commits, each independently revertible, gates green at each; the rights record is a dated licence determination a reviewer can audit; Stage 2+ then lands in small files. | The extraction itself ships no user-visible feature; ten commits of overhead. | **Accepted and implemented** (Stage 1 complete 2026-11-30). |

## 4. Decision

We adopt **Option C**:

1. **Extract-then-style.** MapPage's inline state moves verbatim into `src/pages/app/map/`
   hooks (ten landed: `useMapChromeState`, `useParcelSelection`, `useMapRuntime`,
   `useSuburbIntelligence`, `useOpenDataRuntime`, `useDrawSession`, `useBufferAnalysis`,
   `useGisAgentShell`, `useMapSessionBinding`, `useMapViewportState`). Hooks return state +
   setters only; each extraction carries a unit test proving shape and initial values.
2. **Per-layer rights records are the gate.** `rights: 'approved'` is a licence determination
   recorded per registry row with its source instrument (publisher terms URL, retrieval date,
   ArcGIS item id where applicable). The absent default stays `unverified`. The gate is enforced
   in both the editor and the renderer; tests cover both paths.
3. **No second registry, no imperative paint.** `MAP_LAYER_REGISTRY` + `useLayerPreferences` +
   `useLayerSymbology` remain the three-part layer-state owner; symbology reaches the canvas
   only as declarative `<Layer paint>` expressions. `setPaintProperty` stays at zero occurrences.
4. **One writer per concept.** Where a duplicated flag is discovered (store field + component
   local), Stage 1 preserves it as a recorded finding; reconciliation is its own slice with its
   own test — never a silent mid-slice merge.
5. **Gate honesty.** Per-commit proof is the exact commands and their counts; "same four
   pre-existing errors, zero new ones" is the recorded baseline rule while out-of-ownership files
   are red.

## 5. Invariants & Guardrails

1. **Pure move:** an extraction changes no prop, state name, render output or persistence path
   (Stage-1 acceptance was measured: 56 → 11 inline `useState`, zero behavioural diff).
2. **Fail-closed rights:** absent or unverified record blocks configured symbology in the editor
   *and* the renderer (the renderer's silent fallback must stay covered by test).
3. **Single session read:** `useMapSessionBinding` is the only reader of the persisted session
   seed; the viewport hook receives it as input rather than re-reading localStorage.
4. **Coordinate contract unchanged:** EPSG:4326 `[longitude, latitude]`, Null-Island rejected.
5. **No governance markers in user-reachable output** — enforced by `npm run governance:gate`.
6. **Concurrent-writer discipline:** explicit-path staging and pathspec commits; never
   `git add -A`; the other workstream's files are left for it to commit.

## 6. Verification & Evidence

- Stage 1: ten extraction commits `11885b20`, `bdf8f65f`, `cdda2408`, `d71234c9`, `e7674637`,
  `78e3549f`, `b16829d5`, `73579da3`, `3e0aa7ca`, `b2e2811a` (+ hook-1 test `20d9da95` by the
  concurrent workstream).
- Per-hook unit tests: 3–4 assertions each, all passing; whole suite `test:quality` 708/708
  (pass counts verified in output, not exit codes).
- `npx eslint src/` exit 0; `npx tsc --noEmit` held to the four pre-existing out-of-ownership
  errors at every commit.
- Design doc Goldfish cold review: 0 Blockers, 13 Majors, 14 Nits — all dispositions recorded in
  the design doc §13 (`.ai-memory/goldfish-review-2026-11-30-p3.md`).

## 7. Consequences & Rollout

- **Positive:** Stage 2 (rights records + fixture rewrite + copy unification) and Stage 3 (map
  furniture) now land as small diffs in owned files; the critical path is a data decision, not
  engineering.
- **Trade-off:** MapPage remains a large composition root (JSX-heavy; 11 inline `useState` are
  owner-scoped modal flags) — further decomposition is incremental, not planned.
- **Rollback:** every Stage-1 commit is independently revertible (`git revert <hash>`); the
  pure-move invariant means a revert restores byte-identical behaviour.