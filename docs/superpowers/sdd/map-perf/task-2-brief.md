# Task 2 brief — Defer below-fold map weight (P0 eval/TBT)

## TASK

Remove ~1.1MB of eager JS (drawer + recharts + pdf-lib + draw tools) from the
/app/map initial transfer/eval path by loading it only when the user needs it.

## PURPOSE

Lighthouse: script eval 5108ms. RightDetailDrawer (256KB) statically drags
recharts (273KB) + pdf-lib (~423KB es-chunk via pdfGenerator static import in
the drawer); DrawControl statically drags mapbox-gl-draw (187KB). None is
needed before first map paint.

## USER VALUE

Faster interactive map; drawer/draw features unchanged when invoked.

## SCOPE

- `src/pages/app/MapPage.tsx`: convert RightDetailDrawer (+ any static
  DrawControl import chain) to `React.lazy` + Suspense with the EXISTING
  loading fallback pattern (check file for precedent; keep a11y roles).
  MapPage already uses `import type MapboxDraw` (line ~276, type-only — keep).
- `src/components/map/DrawControl.tsx` (only if statically in MapPage's tree —
  verify with the build graph first): lazy-mount behind draw-tool activation.
- Drawer-internal recharts/pdf-lib imports STAY (they ride the deferred chunk).
- Prove with the FRESH build that drawer/CartesianChart/es(pdf-lib)/vendor-draw
  chunks are ABSENT from the initial transfer set: script it — fetch
  `http://localhost:3001/app/map` HTML, collect `modulepreload` hrefs, plus
  list which of the 4 chunk files are referenced; if vite still preloads a
  deferred chunk, eliminate the eager hint WITHOUT global
  `modulePreload:false` unless measured harmless (it would drop critical
  preloads too — prefer targeted fixes, report the mechanism used).
- Rebuild + restart :3001 (same rules as Task 1: never touch :3000; curl-prove
  200). Gates: tsc, eslint touched files, build, diff-check green.
- Do NOT run Lighthouse or Playwright yourself (controller owns measurement).
- Commit ONLY allowlisted files:
  `perf(map): lazy-load drawer, charts, pdf-lib, draw tools (task 2)`.

## OUT OF SCOPE

firebase/turf deferral, CSS work, compression (Task 1), server.ts (unless an
unavoidable import forces it — then STOP NEEDS_CONTEXT), pushing/merging,
non-allowlisted files. `src/components/map/RightDetailDrawer.tsx` internals:
do not refactor contents (external agent's scope); only its import site.

## FILES / MODULES (allowlist)

- `src/pages/app/MapPage.tsx`
- `src/components/map/DrawControl.tsx` (only if needed per SCOPE)
- `vite.config.ts` (only if preload strategy requires it — justify in report)

## INTERFACES

No prop/route changes. Drawer opens identically, just later-loaded. Draw tools
activate identically.

## DEPENDENCIES

None new.

## ACCEPTANCE CRITERIA

1. Chunk-absence proof: the 4 deferred chunks not in initial transfer set
   (paste the script output).
2. Drawer still opens with full content; draw tool still activates (code-path
   preserved — controller Playwright-verifies; implementer must not break
   imports/props).
3. No eager `modulepreload` for deferred chunks in fresh-build HTML.
4. Gates green; allowlist-only commit.

## TEST / SECURITY / GIS / A11Y / PERFORMANCE

Tests: chunk-set script output (paste). Security: none. GIS: map canvas +
markers + layers first-paint path untouched — assert no change to map init
imports. A11y: keep Suspense fallback accessible (aria-busy or equivalent
existing pattern). Performance: report transfer-delta numbers from the
chunk-set proof.

## EVIDENCE REQUIREMENTS

Chunk-set script + output, :3001 200 proof, gates, SHA.

## STOP CONDITIONS

- Pre-start: `git status --short` must show NO modifications to
  `src/pages/app/MapPage.tsx`, `src/components/map/DrawControl.tsx`, or
  `vite.config.ts`. Foreign dirt elsewhere is expected (external agent active)
  — leave it alone; if any allowlisted file is dirty, STOP BLOCKED.
- If lazy-loading the drawer breaks its export contract (check its exports
  first — default vs named!), STOP NEEDS_CONTEXT rather than refactoring it.
- Never commit outside allowlist; never kill :3000; never push.
