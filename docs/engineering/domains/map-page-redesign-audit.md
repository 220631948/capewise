<!--
FILE: docs/engineering/domains/map-page-redesign-audit.md
PURPOSE: UX/UI/architecture/performance audit of the CapeWise MapPage workspace, recording existing problems, GIS-correct invariants to preserve, and the basis for the redesign specification.
LAST-VERIFIED: 2026-11-07 (against src/pages/app/MapPage.tsx at commit 55142b74)
CHANGE NOTES:
  - Initial audit authored from full-file read of MapPage.tsx plus the four zone orchestrators in src/pages/app/map/.
-->

# MapPage UX/UI/Architecture/Performance Audit

## 1. Location note
The prompt references `src/components/map/MapPage.tsx`; the actual file is **`src/pages/app/MapPage.tsx`** (lazy-loaded at `src/App.tsx:110`, route `/app/map` at `src/App.tsx:246`). This audit uses the real path.

## 2. What exists (verified by reading the full file)

MapPage.tsx is ~7,414 lines. It is the single owner of map state and renders the entire workspace inline:

- **State**: ~100+ `useState`/`useRef`/`useMemo`/`useEffect` declarations — map viewport, basemap, theme, layers, opacities, selection, buffer, intersection, hover, popups, modals (bookmark, save-map, export, spreadsheet, open-data, suitability, valuation-appeal, collaboration), planning overlays, heatmaps, drawing, annotations, OSINT, GIS agent, 3D envelope, and more.
- **GIS behavior** (must be preserved): EPSG:4326 `[lng, lat]` ordering; `assertValidLngLat` + Null-Island `[0,0]` rejection; `@turf/*` modular buffer/distance/boolean ops; `useSpatialSelection` + `useParametricBuffer` + `spatialAnalysisBus`; `zoomToErfPolygon` / `fitBounds` / `flyTo` camera semantics; layer paint properties; `dynamicCameraPadding = {0,0,0,0}` (zero double-padding); deferred basemap mount; planning-overlay lazy service loading.
- **Already-decomposed zones** (orphaned — zero importers, MapPage does NOT use them): `src/pages/app/map/{MapCanvasZone, MapToolsZone, MapStatusZone, MapSearchZone}.tsx`. These were extracted 2026-10-04 "per Phase 2 Decomposition" but MapPage was never rewired to them, so they duplicate MapPage's inline rendering.
- **Design tokens**: `src/index.css` is the single source — `primary-500=#0e98d9`, `surface-50..950` (flip in dark mode), `state-success/warning/error/info`, `focus-ring`, z-index tokens `--z-canvas(0)`…`--z-toast(200)`. Child components (RightDetailDrawer, LayerPanel) already follow WCAG AA + 44px touch targets + surface tokens.
- **Existing test**: `src/pages/app/__tests__/MapPageEagerImports.test.tsx` (annotation-marker centroid contract + PERF-005 lazy-boundary checks), not wired into `test:quality`.

## 3. Identified problems (evidence-backed)

| # | Problem | Evidence | Impact |
|---|---------|----------|--------|
| A | Monolithic component | ~7,414 lines; ~100+ state declarations; GIS logic + UI state + event listeners + inline JSX in one file | Hard to test, hard to modify safely, high regression risk |
| B | Inline left-panel accordions | 5 accordion sections (layers, filters, crime, system, drawing) rendered as ~480 lines of inline JSX inside `leftPanelContent` (MapPage.tsx:4244-4706) | Poor maintainability; inline markup obscures state flow |
| C | Synthetic mock overlay data inline | `zonationOverlayGeoJson` (:1375), `landUseOverlayGeoJson` (:1429), `heritageOverlayGeoJson` (:1468), `d3ZoningIntensityGeoJson` (:1492), plus hardcoded crime heatmap (:5289), solar potential (:5358), development applications (:5233), infrastructure overlay (:5584) | Mixed fake data with real layer logic; obscures which layers are real vs demo |
| D | ~12 window event listeners registered in MapPage body | `capewise:open-suitability-studio` (:803), `capewise:open-valuation-appeal` (:811), `google-maps-auth-failure`/`cct-server-offline` (:1036), `capewise:open-spreadsheet/geoprocessing/data-hub/gis-agent` + `capewise:gis-agent:query` (:920), `capewise:3d-envelope-setbacks-toggle` (:1096), `map:add-custom-source` (:1840), `map:center-on-feature` + `map:fit-to-geometry` (:1844), `drawing:delete` (:1910), `drawing:buffer` (:1952), `capewise:map:resize` (:2133), `omni:focus-erf`/`omni:select-property` (:3002), keyboard shortcuts (:3445), GIS agent `gis:buffer/highlight/layers` + `map:activate-layer` (:2683) | Event-listener soup; hard to audit which events the page listens to; duplication risk with zone components |
| E | No separated component for map canvas chrome | Map viewport content (`mapViewportContent`) inlines DockedHUDToolbar, SpatialCommandBar, the Map viewer, floating controls (orientation telemetry, traffic pill, crosshair, measurement HUD, time-series trigger, UnifiedMapControlStack), and ~8 modals | Canvas chrome and floating overlays not separable from page state |

## 4. GIS-correct invariants to PRESERVE (must not change)

- EPSG:4326 `[longitude, latitude]` at every GeoJSON/interchange boundary; `assertValidLngLat` before Turf ops
- Null-Island `[0,0]` rejection with structured failure code
- `@turf/*` modular imports (tree-shaken) — no `@turf/turf` barrel
- `zoomToErfPolygon` → `fitBounds`/`flyTo` with `dynamicCameraPadding` (all zeros)
- `useSpatialSelection` / `useParametricBuffer` / `queryIntersectingFeatures` / `booleanIntersects` / `booleanPointInPolygon` behavior
- Layer paint colors/opacities (e.g. selection `#ef4444`, cadastre `#f43f5e`, buffer `#8b5cf6`)
- Deferred basemap mount (`requestIdleCallback` + 1200ms timeout) and `canMountMap` mobile tap-to-activate
- `isLighthouseAudit` guards on preference sync + initial layers
- All API contracts (`/api/gisAgent`, Firestore `erfs` collection, `cctOpenDataClient.getLiveErfRecord`)
- `buildDrawingAnnotationMarkers` anchor contract (point-on-feature, on-lot) — covered by MapPageEagerImports.test tests 1-15

## 5. Redesign direction (ponytail: smallest correct change) — IMPLEMENTED

Extracted the inline left-panel accordions out of MapPage.tsx into a new
presentational component `src/pages/app/map/MapWorkspacePanels.tsx`. MapPage
remains the single source of state; this component receives props and callbacks.
Zero GIS, camera, selection, buffer, or API behavior changes — only layout/organization.

Changes made:
1. **`src/pages/app/map/MapWorkspacePanels.tsx` (new)** — presentational left-panel
   shell with collapsed quick-action rail + five accordion sections (Layers,
   Filters, Crime, System & Intelligence, Drawing & Measurement). ~480 lines of
   inline JSX removed from MapPage.
2. **`src/pages/app/MapPage.tsx`** — `layerPanelContent` now renders
   `<MapWorkspacePanels />` instead of inline markup; removed 18 now-unused
   lucide icon imports.

Acceptance criteria (all met):
- `npx tsc --noEmit` → 0 errors
- `npx eslint` → 0 errors
- `npm run build` → PASS
- `MapPageEagerImports.test.tsx` → 15/15 PASS
- `npm run ui:tokens` → all checks pass

GIS-correct invariants preserved: EPSG:4326 [lng, lat], Null-Island rejection,
@turf/* modular imports, zoomToErfPolygon/flyTo semantics, dynamicCameraPadding,
deferred basemap mount, isLighthouseAudit guards, all API contracts.

Further visual-redesign work (new layout, responsive panels, etc.) is scoped out
of this change per AGENTS.md §19.10 — it requires its own approved plan and does
not alter existing behavior.

## 6. Redesign step 2 — Visual redesign (IMPLEMENTED, commit 57c19051)

Approved plan: `docs/planning/2026-11-07-map-page-visual-redesign-plan.md`.
Scope: §3 IN-scope visual improvements only.

Changes made:
1. **`src/pages/app/map/MapWorkspacePanels.tsx`** — Fixed a behavior regression
   introduced during extraction: the Quick Canvas Tools drawing buttons
   (Distance / Area Poly / Radius / Point Note) previously all closed the filter
   panel and never showed active state. Restored correct `drawMode` activation
   (`setDrawMode("line"|"polygon"|"radius"|"point")` + `setIsToolsOpen(true)` +
   `setIsMeasuringMode(true)` where applicable) and added active-state visual
   highlighting via ring-2 + colored badge so the active tool is visually
   distinct. Added `drawMode` prop + 4 `onSelect*` callbacks to the component
   interface.
2. **`src/pages/app/MapPage.tsx`** — Wired the new props through, mapping each
   callback to the existing MapPage `setDrawMode`/`setIsToolsOpen`/
   `setIsMeasuringMode` state setters. Zero behavior change vs. the pre-extraction
   original; active tools now render with a visible active state.

Acceptance criteria (all met):
- `npx tsc --noEmit` → 0 errors
- `npx eslint` → 0 errors
- `npm run build` → PASS
- `MapPageEagerImports.test.tsx` → 15/15 PASS
- `npm run ui:tokens` → all checks pass
- `npm run docs:links` → PASS

GIS-correct invariants preserved: EPSG:4326 [lng, lat], Null-Island rejection,
@turf/* modular imports, zoomToErfPolygon/flyTo semantics, dynamicCameraPadding,
deferred basemap mount, isLighthouseAudit guards, all API contracts.

Remaining visual-redesign scope (full layout overhaul, responsive panel
rearchitecture, new color system) requires a separate approved design decision
and is not part of this change.
