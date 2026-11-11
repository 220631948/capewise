<!--
FILE: docs/archive/2026-09-04-performance-track-hardening.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# PERF TRACK — Performance + Architecture Hardening (2026-09-03)

Additive-only track. Preserve + add-only, no deletions, no behavior changes.
Ownership: `vite.config.ts` (manualChunks only), `src/components/map/workspace/**`
(memo guards), `src/utils/**` (new helpers), `src/components/ui/Table.tsx`
(note only), `docs/performance*.md` (new). Landing files, App/Sidebar,
MapPage logic, DealsPage, ParcelDetailPage, server.ts, registry, and
valuation math are NOT touched by this track.

## 1. Vite build chunk verification (fresh `npx vite build`, Vite ^8.3.5)

| Chunk | Size (min) | Gzip | Status |
| --- | --- | --- | --- |
| `vendor-firebase-*.js` | 3,018 kB | 896 kB | EMITS (all `firebase*` ids) |
| `vendor-gis-*.js` | 1,410 kB | 371 kB | EMITS (`maplibre-gl`, `@vis.gl`, `@turf`) |
| `index-*.js` (initial) | 445 kB | 114 kB | Entry shell; GIS excluded |
| `MapPage-*.js` (lazy route) | 414 kB | 110 kB | Code-split, includes full `d3` |
| `AnalyticsPreview-*.js` (lazy) | 7.3 kB | 2.6 kB | Lazy via `Landing.tsx` |
| `LiveMvpGisCard-*.js` (lazy) | 20 kB | 4.8 kB | Lazy via `HeroSection` |
| `LandingMiniMap-*.js` (lazy) | 4.8 kB | 2.0 kB | Lazy via `CustomerSolutionsSection` |
| `CadastreDataTableModal-*.js` (lazy) | 38 kB | 9.4 kB | Lazy via `MapPage` line 169 |

`manualChunks` function form is the supported Vite ^8.3.5 API. The
`advancedChunks` object form is Rolldown/Vite-7 era and NOT applicable;
no migration without a Vite major bump.

Finding: `vendor-charts` / `vendor-icons` / `vendor-ui` did not emit as
separate files in this build (recharts, lucide, radix, router stay in
entry/page chunks). Additive fix applied: `vendor-ui` condition now also
matches the `motion` package (`node_modules/motion`) and `@react-spring`,
since 40+ files import `motion/react` while the old condition only matched
`framer-motion`. Rebuild pending to confirm `vendor-ui` emission and the
index-chunk delta. If charts/icons still do not split, the follow-up is a
bundle-visualizer pass (rollup-plugin-visualizer), not config churn.

## 2. Turf modularization

Landing leaves already compliant — no action taken (landing track owns them):

- `src/components/landing/LandingMiniMap.tsx`: `import { point, circle }`
- `src/components/landing/AnalyticsPreview.tsx`:
  `import { point, circle, booleanPointInPolygon, area }`

Backlog (documented, not rewritten this run — MapPage logic is frozen):
`import * as turf` remains in ~13 source modules (services, hooks,
MapPage, BufferAnalysisTool, ArcGisSpatialGeoprocessingHUD,
RadiusResultsPanel, RightDetailDrawer, capeTownMunicipalSearch,
spatialFilter, mockParcelFixtures, ComparableSalesFinder,
cctOpenDataClient). All `@turf/*` submodules route to `vendor-gis`
regardless, so this is tree-shaking hygiene, not a chunk leak. Migrate
per-module to named imports when each owner is touched; never blanket-edit.

`d3`: `MapPage.tsx` line 136 uses full `import * as d3 from "d3"`. It rides
inside the lazy MapPage chunk (not initial), so impact is deferred-load
only. Next step: modularize to `d3-scale`/`d3-array`/etc. or dynamic
`import()` inside the chart path. Not done this run (MapPage frozen).

## 3. Callback stabilization

- `LiveMvpGisCard` `onMetrics`: already `useCallback` (lines 154-157),
  with the ref-pattern on the `LandingMiniMap` side (`onMetricsRef`) so an
  inline parent callback cannot retrigger the metrics effect loop. Verified,
  no edit needed.
- `LandingMiniMap`: single Turf compute per center (`buffer circle 500m
  steps 64` + erf placeholder + latency in one `useMemo` keyed by
  `centerKey`), metrics emitted via ref. Verified, no edit needed.
- New additive helper `src/utils/memoSpatial.ts` (pure, React-free):
  `parseGeometrySafe`, `bboxKey` (stable `useMemo` dep key),
  `getCentroidCached` (WeakMap by geometry identity — entries die with
  their objects, no eviction needed), `filterVisibleByBBox` (fail-open:
  unparseable geometry stays visible, preserving current MapPage filter
  semantics). Intended consumers: `visibleDrawings`/`visibleAnnotations`
  bbox memos and `drawingAnnotationMarkers` centroid mapping in MapPage,
  plus `useProjectHeatmap` (currently `turf.centroid` per drawing per
  recompute). Adoption is a follow-up with the MapPage owner; the helper
  itself changes no behavior.

## 4. Animation library standard (documented, nothing uninstalled)

Canonical: `motion/react` (package `motion`, Motion v12) — used in 40+
files. Legacy-preserved: `framer-motion` v12 — used in exactly
`ParcelIntelligenceDashboard.tsx`, `DeveloperConsole.tsx`, and one mixed
import in `SignInPage.tsx` (`AnimatePresence` from framer-motion + `motion`
from motion/react). Both packages now route to the `vendor-ui` chunk.
Do NOT uninstall either (preserve rule); migrate the three legacy usages
to `motion/react` opportunistically, one file per owner change.

## 5. Attribute table (lazy + live region + windowing plan)

- `CadastreDataTableModal` is lazy-loaded in MapPage (line 169) and emits
  its own 38 kB chunk. Confirmed.
- Gap: no `aria-live`/`role="status"` inside the modal for async result
  counts and filter latency (only 2 live regions app-wide per `docs/ui-ux/audit.md`:
  EmptyState, ErrorState; map-layer status patterns exist in
  ActiveVectorLayer/MapCanvas/SelectionToolbar as the reference pattern).
  Next step (modal owner): add a `role="status" aria-live="polite"` footer
  announcer for "N of M parcels, filtered in X ms" following the
  ActiveVectorLayer pattern. Not added this run (file outside track
  ownership; primitives in `Table.tsx` intentionally stay neutral — see
  its header note).
- Windowing: no virtualization this run. `Table.tsx` header records the
  plan: adopt a row-windowed renderer inside `CadastreDataTableModal`
  (which already memoizes filtered+sorted rows and debounces search +
  per-column filters at 250 ms) when parcel sets exceed ~500 rows, keeping
  the `Table.tsx` primitives API-stable.

## 6. MapPage risk audit (read-only; no edits this run)

- `JSON.parse` per feature in `visibleDrawings`/`visibleAnnotations`:
  already inside `useMemo` keyed by `[drawings|annotations, viewportBBox]`
  with 400 ms viewport debounce. Mitigated; `filterVisibleByBBox` is the
  additive extraction path for later.
- `turf.centroid` per drawing in `drawingAnnotationMarkers`: already
  memoized; per-object caching available via `getCentroidCached`.
- `queryRenderedFeatures` unfiltered (lines ~1249, ~1563, ~1634, ~2214,
  ~3436, ~5382, ~5651): each call site filters by geometry type/zoning
  immediately after; the residual risk is unbounded feature counts on
  dense zooms. Next step: pass `layers` + `filter` options at call sites
  (owner change, not this track).
- `window` listeners: all MapPage registrations pair
  add/removeEventListener with stable handler refs. Verified clean.
- `isMapMoving` "dead" flag: actually live — drives
  `UnifiedMapContainer` class + overlay dimming (lines ~3377, ~4961).
  No action.

## 7. Verification

- `npx vite build`: PASS (21.2 s, 76 JS assets).
- `npx tsc --noEmit`: must be 0 errors (repo baseline per mission).
- Rebuild after the `vendor-ui` condition change still pending at time of
  writing — confirm `vendor-ui-*.js` emission + index-chunk delta.
- Lighthouse: not run (no headless Chrome facility in this lane);
  artifacts/lighthouse/report.html holds the last report. Re-run on the
  preview deployment for LCP/CLS numbers.

## 8. Risks

- `id.includes('d3')` is a broad substring (matches any path containing
  "d3"); harmless today (all such modules belong in charts) but prefer an
  allowlist (`/d3-array`, `/d3-scale`, …) if unrelated `*d3*` paths ever
  appear in the graph.
- Full `@turf/turf` barrel imports keep parse/eval cost inside
  `vendor-gis`; chunk isolation bounds the damage to GIS routes only.
- `motion` + `framer-motion` ship two runtimes until the 3 legacy usages
  migrate; both are chunked out of the entry path.

## 9. Dependencies / skills consulted

- Skills loaded: `agy-nextjs-app-router-performance`,
  `agy-react-state-rendering-tuner`, `agy-tailwind-design-system-tokens`
  (thin wrappers; applied as code-split + memo + token discipline above).
- Design tokens: no new colors introduced; docs only. Source of truth
  remains `src/index.css` (AGENTS.md Sec. 9).

## 10. Next actions

1. Rebuild + record `vendor-ui` emission and index delta.
2. Bundle-visualizer pass for per-module attribution (charts/icons split).
3. Adopt `memoSpatial` helpers in MapPage memos with the MapPage owner.
4. Modularize `d3` + per-module Turf named imports with file owners.
5. `aria-live` result announcer in `CadastreDataTableModal` (modal owner).
6. Row windowing in `CadastreDataTableModal` past ~500 rows (modal owner).
7. Migrate 3 legacy `framer-motion` usages to `motion/react`.
8. Lighthouse re-run on preview deployment.
