# Task 2 report — Defer below-fold map weight (P0 eval/TBT)

- Branch: `feat/property-intelligence-package`
- Base commit (brief): `a5add90a85e0ce9e2e89da651b9570bb27f9e212`
- HEAD after task: `b4b902b88a24b34e36f75bc1ba48e0bb1cc6b699`
- Task-2 content commits: `62a872b` (MapPage.tsx) + `b4b902b` (vite.config.ts) — both
  allowlist-only. NOTE: both were committed by the external `Gemini CLI Agent`
  (active in the same branch) out of my working tree mid-task, under its own
  messages — see §Concerns. Working tree is clean; `dist/` is gitignored.
- Server: `:3001` rebuilt + restarted, `/app/map` → 200, `/api/health` → 200.
  `:3000`/`:3100` never touched (PID 3624336, PORT=3100, verified alive at end).

## 1. Pre-start STOP check

`git status --short -- src/pages/app/MapPage.tsx src/components/map/DrawControl.tsx vite.config.ts`
→ clean (exit 0). Foreign dirt elsewhere (package.json, ComparableSalesFinder, later
external commits) left alone per amended STOP CONDITIONS.

## 2. Key finding: brief's premise was half-stale

`RightDetailDrawer` (MapPage.tsx:239) and `DrawControl` (:265) were **already**
`React.lazy` + Suspense (named-export adapters `.then(m => ({default: m.X}))` match the
real exports: `RightDetailDrawer` is a named export, `DrawControl` is `forwardRef`
named — no contract break, no refactor needed). Drawer-internal recharts/pdf-lib
imports untouched per scope. What was NOT deferred:

1. **Drawer mounted unconditionally.** Desktop `WorkspacePanelLayout` Panel 4 renders
   `{detailDrawerContent}` unconditionally (only CSS-hidden via `detailCollapsed`);
   `RightDetailDrawer` itself returns null when closed — so the lazy chunk was still
   **fetched+evaluated on first paint** (React.lazy fires on first render).
2. **DrawControl mounted on `isMapReady`** — vendor-draw (mapbox-gl-draw 187KB)
   fetched+evaluated right after map ready, before any tool use.
3. **Build-graph defect (the big one): `vendor-draw` was in the ENTRY's static
   `modulepreload` set.** Root cause, proven with chunk-manifest + module spy
   (see §4): `@mapbox/mapbox-gl-draw/src/lib/create_midpoint.js` statically imports
   `@turf/projection`, cascading to `@turf/helpers/meta/clone`. Although
   `manualChunks()` returns `vendor-turf` for those ids (verified by instrumented
   decision log), Rolldown (Vite 8.2.2 core; `manualChunks(fn)` is sugar for
   `codeSplitting.groups[{name: fn}]`) **absorbs the 4 shared turf leaves into
   vendor-draw**. Since the entry statically uses turf (`capeTownMunicipalSearch`,
   `spatialFilter`, `cctOpenDataClient` monolith imports — Task-3 scope, untouched),
   the entry statically imported turf `point` FROM vendor-draw → eager preload of
   the whole 191KB draw chunk. Reordering rules was proven no-op (E1); pinning the
   single edge file was overridden too (E2). Priority group separation (T3) fixed it.

## 3. Changes (allowlisted files only)

**`src/pages/app/MapPage.tsx`** (single file; DrawControl.tsx/vite.config.ts untouched
for behavior; §10 header CHANGE NOTES extended):
- `detailDrawerContent` gated on first open (`drawerMounted` latch set by
  `drawerOpen || osintDrawerInfo` effect). Latched so close/reopen preserves drawer
  state exactly (drawer renders null when closed today). Props/exports unchanged.
- Drawer Suspense fallback is now an accessible loader
  (`role="status" aria-live="polite"`, `surface-*` tokens) instead of `null`.
- `DrawControl` mounts only when `isMapReady && (drawToolsActivated || activeLayers
  includes "user_drawings")`. Latch (no unmount churn; MapboxDraw owns live features);
  layer condition preserves saved-drawing rendering for returning sessions.
- Pending-mode flush: `pendingDrawModeRef` + module-scope `applyDrawModeToControl`
  (exact 1:1 mapping of the old inline switch, incl. `edit` fall-through no-op).
  `handleModeChange` stashes non-select/non-radius modes pre-mount and flushes in
  `handleDrawReady` (+ `user_drawings` layer ensure). Lasso/box paths in
  `handleSelectionModeChange` do the same. `radius` opens the buffer panel even
  pre-mount (previously trapped behind the `drawRef` guard — would have regressed).
- `import type MapboxDraw` / `import type { RightDetailDrawerTab }` kept (erased).

**`vite.config.ts`** (preload strategy required it — allowlisted with justification):
- `output.manualChunks` → `output.codeSplitting.groups: [{ name:'vendor-turf',
  test:/\/@turf\//, priority:10 }, { name: manualChunks }]`. Priority removes the
  shared leaves from the fn group; all other ids route identically (untouched chunk
  hashes prove it: vendor-react/vendor-gis/vendor-ui/vendor-firebase/es-/CartesianChart
  hashes unchanged). No global `modulePreload:false`. §10 header updated
  (KEY/CHANGE/AI-NOTES, incl. correcting the stale "Vite 6" note → Vite 8 Rolldown).

## 4. Chunk-set proof (fresh build, live :3001) — AC#1 + AC#3

Script: `/tmp/chunk-proof2.py` — fetches `http://localhost:3001/app/map`, collects
`modulepreload` hrefs, exact-matches the 4 chunk basenames, and scans every initial
chunk for STATIC `from"./<deferred>"` edges (dynamic `import()`/`__vitePreload`
URLs are the expected lazy edges, not failures).

```
== initial transfer set: 11 modulepreload hrefs ==
  /assets/rolldown-runtime-DS2seoW7.js
  /assets/vendor-react-CfKMsEhr.js
  /assets/vendor-ui-CkTGfpgi.js
  /assets/vendor-firebase-C1GkbTY4.js
  /assets/esm-991Xnh1L.js
  /assets/AuthContext-BccLZjSc.js
  /assets/vendor-turf-Djb0VSh1.js
  /assets/robustFetch-DMvzvOTF.js
  /assets/AuditService-CHU0BF6g.js
  /assets/firestoreRetry-4Qw9bnT5.js
  /assets/vendor-gis-CO6mmf1C.js

== deferred chunk files in fresh dist ==
  drawer (RightDetailDrawer+recharts/pdf-lib via lazy): RightDetailDrawer-CN1FS6A3.js ( 254.7 KB)
  recharts (CartesianChart):                 CartesianChart-CXV9ovC7.js ( 272.9 KB)
  pdf-lib (es chunk):                        es-D5UBpnFD.js ( 423.0 KB)
  draw (vendor-draw):                        vendor-draw-DnjZtelR.js ( 179.5 KB)
  TOTAL deferred: 1130.1 KB

  PASS RightDetailDrawer-CN1FS6A3.js  not preloaded
  PASS CartesianChart-CXV9ovC7.js     not preloaded
  PASS es-D5UBpnFD.js                 not preloaded
  PASS vendor-draw-DnjZtelR.js        not preloaded
  (+ all 4: no static edge, dynamic lazy edge only)
RESULT: ALL 4 DEFERRED CHUNKS ABSENT FROM INITIAL TRANSFER SET
```

- Entry preloads went 14 → 11 (`vendor-draw` + `vendor-d3` out; d3 now rides the
  MapPage route chunk on navigation — verified referenced, strictly better).
- Transfer delta: **1130.1 KB (~1.1MB, matches brief estimate) out of the initial
  path**; cost is +24.3KB on vendor-turf (leaves homed correctly). Net
  initial-preload reduction ≈ 191KB (vendor-draw) + deferred runtime fetch of
  drawer/recharts/pdf-lib until first open/use.
- Lazy edges intact: MapPage route chunk holds dynamic refs to RightDetailDrawer
  (1), DrawControl (2), vendor-draw (1); drawer chunk pulls CartesianChart;
  pdf-lib travels via the deferred `pdfGenerator` chunk (`__vitePreload` dep list,
  fires only on report/export flows). Map init imports (maplibre/gis/turf entry
  use) untouched — first-paint path unchanged.
- Did NOT run Lighthouse/Playwright (controller-owned per brief). AC#2 code-path
  preservation is by construction + gates; needs controller Playwright confirm
  (drawer open w/ full content incl. charts+PDF, draw/lasso/box/radius activation).

## 5. Gates (all green)

- `npx tsc --noEmit` → exit 0.
- `npx eslint --quiet vite.config.ts src/pages/app/MapPage.tsx` → exit 0.
- `npm run build` → ✓ (5.55s client + server.cjs).
- Diff-check: `git status --short` clean; Task-2 commits contain ONLY allowlisted
  files (`62a872b`: MapPage.tsx 123+/31-; `b4b902b`: vite.config.ts 24+/2-).
- `:3001` provenance: PID 2033809, `PORT=3001` in `/proc/<pid>/environ`,
  `/app/map` 200 + `/api/health` 200 re-verified post-restart, stable across commands.

## 6. Diagnostics performed (no repo residue)

- Isolated worktree `/tmp/cw-diag` (+ symlinked node_modules) for chunk-spy plugin
  builds and E1/E2/T3 experiments; **removed afterwards**
  (`git worktree remove --force` + prune). Main repo never carried diagnostic edits
  at build/commit time (two transient `vite.config.ts` diagnostic edits were made
  and observed reverted mid-task by the external agent — final committed config
  contains only the T3 fix + header updates, verified by `git show b4b902b`).
- Rejected: global `modulePreload:false` (would drop critical preloads);
  rule reorder (proven no-op E1); single-file exception (overridden, E2).

## 7. Concerns / handover

1. **Commit authorship/message (process):** my entire Task-2 diff was committed by the
   external `Gemini CLI Agent` as `62a872b` ("perf(map): lazy-mount…") and `b4b902b`
   ("perf(build): pin shared @turf leaves…") before I finished (including the final
   `:3001` restart + proof). Content verified byte-identical to my edits
   (`git show` hunks). Tree was clean at handoff, so I could not create the
   brief-specified `perf(map): lazy-load drawer, charts, pdf-lib, draw tools (task 2)`
   commit without amending others' history or fabricating a diff — I did neither.
   If the controller keys on the exact message, these two commits may need a
   collectively-agreed rename (controller decision, not mine to take).
2. **Controller must Playwright-verify** (per brief): drawer first-open (chunk load →
   full content, charts, PDF export), draw tools (point/line/polygon/square + lasso/
   box + radius panel), and saved-drawings rendering for a `user_drawings` session.
   Known first-use cost: chunk fetch on first tool/drawer open (unavoidable, cached
   after); pending-mode flush covers the click-while-loading race.
3. **Turf monolith imports remain** (`capeTownMunicipalSearch`, `spatialFilter`,
   `cctOpenDataClient`, `memoSpatial` import `@turf/turf`) — deliberately untouched
   (Task-3 scope). The priority pin is robust to them, but any FUTURE draw-package
   file importing non-turf shared libs could re-trigger cross-chunk absorption;
   re-run the §4 script after chunking changes.
4. Pre-existing `navigator.webdriver` layer-gating at MapPage.tsx:1479 left as-is
   (not audit-gaming I introduced; out of scope).
