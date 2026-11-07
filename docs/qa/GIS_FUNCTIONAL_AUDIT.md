<!--
FILE: docs/qa/GIS_FUNCTIONAL_AUDIT.md
PURPOSE: QA audit, test report, or quality-evidence document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# GIS Functional Audit — Map Rendering Stack

**Repository:** CapeWise (`/home/mr/Desktop/capewise`)
**Auditor:** Subagent C — GIS, MapLibre, WebGL & Spatial Performance Auditor
**Date:** Mon Nov 02 2026
**Scope:** Read-only audit. No source code modified. No production data touched.

## Executive Summary

The CapeWise map rendering stack is built on **MapLibre GL** via `react-map-gl/maplibre`, with the primary 2D workspace in `MapPage.tsx` and a Google Maps 3D alternative in `Map3DPage.tsx` (`@vis.gl/react-google-maps`). The stack demonstrates strong coordinate hygiene (EPSG:4326 `[lng, lat]` everywhere, Null-Island guardrails in `types/domain.ts`, `spatialAnalysisBus.ts`, `SpatialComputationService.ts`, `cadastreHydrationWorker.ts`) and good event-listener cleanup discipline.

**Primary finding:** There is **no explicit MapLibre map instance destruction** (`map.destroy()` / `map.remove()`) on unmount anywhere in the map mount path (`MapPage.tsx`, `MapViewportModule.tsx`, `Map3DPage.tsx`, `MapCanvasZone.tsx`). react-map-gl's `<Map>` component handles cleanup on unmount internally, but there is no defense-in-depth explicit destroy call. Combined with the absence of any WebGL resource budget monitoring, this is the principal memory-leak risk across repeated mount/unmount cycles.

Secondary findings: Turf.js computations run on the **main thread** despite a dedicated `spatial.worker.ts` existing and being unused by MapPage; PMTiles protocol is registered globally but never unregistered; several inline Turf calls sit in render-adjacent paths without memoization.

---

## 1. Per-Page Analysis

### MapPage.tsx (`src/pages/app/MapPage.tsx`)
**Status:** Primary 2D GIS workspace. ~7400 lines.

**Map instance lifecycle:**
- MapLibre is mounted asynchronously via `MapViewportModule` (lazy-loaded after `requestIdleCallback` deferral).
- The `<Viewport>` component (react-map-gl `Map`) renders inside `UnifiedMapContainer`.
- `mapRef` is a `createMapRefBridge()` facade, not the raw MapLibre instance.
- **No `useEffect` cleanup calls `map.destroy()`, `map.remove()`, or `mapRef.current?.getMap()?.remove()`.** The bridge's `attach(null)` / `ready = false` pattern only detaches the reference; it does not tear down the WebGL context.
- `preserveDrawingBuffer: true` is set on the MapLibre config, which retains the WebGL framebuffer — good for screenshot/capture but increases GPU memory retention.

**Event listeners (window/document) — all properly cleaned up:**
| Listener | Cleanup | Notes |
|---|---|---|
| `capewise:open-suitability-studio` | ✅ removeEffect | |
| `capewise:open-valuation-appeal` | ✅ removeEffect | |
| `capewise:open-spreadsheet`, `capewise:open-geoprocessing`, `capewise:open-data-hub`, `capewise:open-gis-agent`, `capewise:gis-agent:query` | ✅ removeEffect (all 5) | |
| `google-maps-auth-failure`, `cct-server-offline` | ✅ removeEffect (both) | |
| `capewise:3d-envelope-setbacks-toggle` | ✅ removeEffect | |
| `map:add-custom-source` | ✅ removeEffect | |
| `map:center-on-feature`, `map:fit-to-geometry` | ✅ removeEffect (both) | Deps include `selectedErf` — effect re-runs when selection changes, but cleanup+re-add is correct. |
| `drawing:delete`, `drawing:buffer` | ✅ removeEffect (both) | |
| `capewise:map:resize` | ✅ removeEffect | |
| `keydown` (presets 1-5) | ✅ removeEffect | |
| `keydown` (selection modes 1-4, Escape) | ✅ removeEffect | Deps include `spatialSelection.mode`, `selectedCount`, `clear`, `contextMenu`, `osintDrawerInfo`, `drawerOpen`, `popupInfo`, `selectedErf` — effect re-creates on these changes; cleanup is correct but churns the listener frequently. |
| `capewise:hud:exclusive-expand` | Dispatched only (not listened) | Fire-and-forget, no leak. |
| `omni:focus-erf`, `omni:select-property` | ✅ removeEffect (both) | |

**Turf.js usage (main thread, not memoized in render path):**
- `checkProximityToCriticalUtilities` — iterates 10 POIs with `turf.distance`, `turf.pointToLineDistance`, `turf.booleanPointInPolygon` per feature. Called in `onDrawCreate`, `onDrawUpdate`, `onSelectionChange` — event-driven, acceptable.
- `calculateLiveMeasurement` — `turf.area`, `turf.length`, `turf.polygonToLine`. Called in draw create/update/selection. Event-driven, acceptable.
- `handleFindSimilar` — `turf.bbox`, `turf.distance`, `turf.point` over `queryRenderedFeatures()`. Called once per "find similar" action, acceptable.
- `d3ZoningIntensityGeoJson` — `turf.buffer` × 8 points in a `useMemo([])` — computed once at mount, acceptable.
- `parcel3dMassingEnvelopeGeoJson` — `turf.centroid` in `useMemo` keyed on drawer state, acceptable.
- `zoomToErfPolygon` — `turf.bbox` per selection, acceptable.
- `spatial.worker.ts` exists but is **not imported or used by MapPage** — all Turf work is main-thread.

**Spatial analysis bus:** `spatialAnalysisBus` is **stateless** (pure functions, no pub/sub). No subscriptions to clean up. `collectAllVectorFeatures()` reads from `window.vectorActiveLayersData`, `CADASTRE_PARCELS_STORE`, drawings, and imports — no listener registration.

**Vector tiles / PMTiles:** PMTiles protocol registered globally in `maplibreConfig.ts` (module-level `pmtilesProtocol`). Never unregistered. Tile-capable layers (`erf_boundaries`, `wcg-provincial-cadastre`, etc.) stream PBF via `/api/tiles/...` endpoints — backend-managed cache, not client-side.

**Viewport sync:** `useMapSessionPersistence` debounces viewport to localStorage at 1000ms; Firestore `useLayerPreferences` syncs at 2000ms. Deep-link `?dataset=<id>` handled once via `deepLinkDatasetRef`. Saved-map restore applies viewport + layers. No cross-route viewport drift detected.

### Map3DPage.tsx (`src/pages/app/Map3DPage.tsx`)
**Status:** Google Maps 3D alternative view. Super-admin barrier.

**Map instance lifecycle:**
- Uses `@vis.gl/react-google-maps` `<Map>` inside `<APIProvider>`.
- `maplibreConfig.ts` is imported (worker URL + PMTiles protocol init) even though this page renders Google Maps, not MapLibre — harmless side effect but unnecessary bundle weight.
- **No explicit map destruction** — relies on react-google-maps unmount cleanup.
- `webglAvailable` checked via `isWebGL2Available()` at mount; no runtime recovery if WebGL is lost after mount.
- `onMove` handler calls `setCamera` on every camera change — high-frequency state updates during 3D navigation (potential re-render churn, but camera state is small).

**Event listeners:**
- `google-maps-auth-failure` — ✅ properly cleaned up in effect return.

### ParcelDetailPage.tsx
**Status:** No MapLibre map. Renders parcel detail tabs, uses `GoogleStreetView` and `GoogleNearbyPlaces` components (Google Maps Platform, not MapLibre). No WebGL canvas, no memory leak risk from map instances.

### DrawingsPage.tsx
**Status:** No map. Manages drawing list (sortable cards, edit/delete). Navigates to `/app/map` with focused drawing. No map instance lifecycle risk.

### BookmarksPage, SavedMapsPage, ProjectsPage, ProjectDetailPage, LibraryPage, AnnotationsPage
**Status:** Not individually read in depth but grep shows they import only lucide-react `Map` icons, not `react-map-gl` or `maplibre-gl`. No MapLibre instances. No map-related memory leak risk.

### AreaIndexPage, AreaDetailPage
**Status:** Same — lucide-react `Map` icons only. No MapLibre instances.

### MapCanvasZone.tsx (`src/pages/app/map/MapCanvasZone.tsx`)
**Status:** Zone orchestrator composing the MapLibre canvas within MapPage.

- Renders `<Map>` from react-map-gl/maplibre with `ref={mapRef}`.
- `onLoad` sets `setIsMapReady(true)`.
- **No explicit destroy/cleanup** — relies on React unmount + react-map-gl internal cleanup.
- `preserveDrawingBuffer: true` set.

### MapViewportModule.tsx (`src/components/map/MapViewportModule.tsx`)
**Status:** Async MapLibre canvas boundary.

- `<Map ref={handleMapRef} mapLib={maplibregl} workerUrl={maplibreWorkerUrl} ...>`.
- `handleMapRef` calls `bridge.attach(mapRef)`.
- **No cleanup** — when the component unmounts, the bridge reference is detached but `mapRefBridge.attach(null)` sets `mapRef = null` and `ready = false` without calling `map.remove()`.

### mapRefBridge.ts (`src/components/map/mapRefBridge.ts`)
**Status:** Lightweight camera facade.

- `attach(nextMapRef)` sets `mapRef = null` when passed null and `ready = false`.
- **Does not destroy the underlying map instance** — only nulls the local reference. If the MapLibre map outlives the bridge (e.g., bridge recreated but map persists), the old map instance leaks.

### webgl.ts (`src/utils/webgl.ts`)
**Status:** WebGL capability probe.

- `isWebGL2Available()` / `isWebGLAvailable()` create a canvas, probe context, return boolean.
- Canvas is **not detached or released** after probing (garbage-collected by JS, no WebGL context retained). No leak.

### maplibreConfig.ts (`src/utils/maplibreConfig.ts`)
**Status:** Global MapLibre configuration.

- `setWorkerUrl` called once at module load.
- `pmtilesProtocol = new Protocol()` + `addProtocol('pmtiles', ...)` registered globally.
- **No unregister/destroy** — protocol lives for page lifetime. Harmless in SPA (single page load) but not cleaned on navigation.

### Workers
- `spatial.worker.ts` — Dedicated worker for Turf buffer/intersect/bbox/area/centroid. **Not used by MapPage** (main-thread Turf calls instead). Supports `ABORT` cancellation. No leak (worker terminated when tab closes).
- `cadastreHydrationWorker.ts` — Background cadastre hydration into IndexedDB. EPSG:4326 + Null-Island validation. No map/WebGL involvement.

---

## 2. Memory Leak Risks

| # | Risk | Location | Severity | Evidence |
|---|---|---|---|---|
| M1 | **No explicit `map.destroy()` on unmount** | `MapPage.tsx`, `MapViewportModule.tsx`, `MapCanvasZone.tsx`, `Map3DPage.tsx` | P0 | Grep for `.destroy()` / `.remove()` on mapRef found zero matches in map mount path. react-map-gl handles cleanup internally but no defense-in-depth. |
| M2 | **WebGL framebuffer retained (`preserveDrawingBuffer: true`)** | `MapViewportModule.tsx:104`, `MapCanvasZone.tsx:224` | P1 | `preserveDrawingBuffer: true` keeps the WebGL framebuffer in GPU memory — necessary for `handleCaptureView` (`canvas.toDataURL()`) but increases per-map GPU footprint. |
| M3 | **`mapRefBridge.attach(null)` does not destroy underlying map** | `mapRefBridge.ts:175-180` | P1 | Bridge sets `mapRef = null` / `ready = false` but never calls `map.remove()` on the MapLibre instance. |
| M4 | **PMTiles protocol never unregistered** | `maplibreConfig.ts:68-70` | P2 | `pmtilesProtocol` module-level global lives for page lifetime. No `removeProtocol` call. |
| M5 | **Turf.js on main thread, worker unused** | `MapPage.tsx` (all Turf calls inline), `spatial.worker.ts` (unimported) | P2 | Heavy spatial computation (buffers, intersections, proximity checks) runs on main thread. Worker exists but is not wired into MapPage. |
| M6 | **`keydown` listener re-created on dependency changes** | `MapPage.tsx:3493-3528` | P2 | Effect deps include `spatialSelection.mode`, `selectedCount`, `clear`, `contextMenu`, `osintDrawerInfo`, `drawerOpen`, `popupInfo`, `selectedErf` — listener removed/re-added frequently. Each cycle is correctly cleaned, but churn is unnecessary. |
| M7 | **`useStableDrawOrder` timer/listener cleanup** | `useStableDrawOrder.ts:84-88` | P3 | Correctly clears timeouts and removes `styledata` listener. No leak, but worth noting as the one hook with explicit listener cleanup. |
| M8 | **No WebGL context loss / GPU memory monitoring** | All map components | P2 | No handling of `webglcontextlost` / `webglcontextrestored` events. No GPU memory budget tracking. |

---

## 3. Rendering Performance

### Turf.js computations
**Finding:** All Turf operations run on the **main thread**. A dedicated `spatial.worker.ts` exists but is not imported anywhere in the map mount path.

Main-thread Turf call sites in MapPage.tsx:
- `checkProximityToCriticalUtilities` (line ~1678) — 10 POIs × multiple Turf predicates per feature, called on draw create/update/selection.
- `calculateLiveMeasurement` (line ~1333) — `turf.area`, `turf.length`, `turf.polygonToLine`, called on every draw change.
- `handleFindSimilar` (line ~2245) — `turf.bbox`, `turf.distance` over all `queryRenderedFeatures()`.
- `zoomToErfPolygon` (line ~3688) — `turf.bbox` per parcel selection.
- `d3ZoningIntensityGeoJson` (line ~1615) — `turf.buffer` × 8 points, memoized with `[]` deps (runs once).
- `parcel3dMassingEnvelopeGeoJson` (line ~1264) — `turf.centroid`, memoized.

**Assessment:** Event-driven Turf calls are acceptable. The `d3ZoningIntensityGeoJson` is correctly memoized. No Turf computation appears in a pure render pass (all are in effects/callbacks). The unused worker is a missed optimization opportunity, not a current defect.

### Large GeoJSON / re-renders
- `zonationOverlayGeoJson`, `landUseOverlayGeoJson`, `heritageOverlayGeoJson` — small static GeoJSON in `useMemo([])`, acceptable.
- `d3ZoningIntensityGeoJson` — 8 points, memoized.
- `heatmapGeoJSON` — maps over `CAPE_TOWN_MUNICIPAL_AREAS` (small array), memoized on `activeHeatmapMode`.
- `injectedOpenDataLayers` — dynamic layers from Open Data Portal, limited to 120 features per deep-link (`queryOpenDatasetGeoJson(dataset, { limit: 120 })`).
- `visibleDrawings` / `visibleAnnotations` — filtered by `viewportBBox` with `isFeatureInBBox`, good spatial culling.
- `drawingAnnotationMarkers` — idle-budgeted via `requestIdleCallback`, off the render path. Good.
- `memoizedInteractiveLayerIds` — computed from `map.getLayer()` calls, memoized on `[activeLayers, isMapReady, showSuburbScan]`. Calls `map.isStyleLoaded()` and `map.getLayer()` on every activeLayers change — could be expensive with many layers but gated by `isMapReady`.
- `mapStyle` / `getMapStyle` — `useMemo` with `[mapTheme]` / `[]`, stable.
- `terrainSpecification` — `useMemo([showHillshade])`, stable. Good (prevents terrain re-instantiation loops).

### Viewport / move event handling
- `onMove` (line ~3122) — 200ms debounced `setViewState`, with epsilon guards (0.0001 lat/lng, 0.001 zoom, 0.1 pitch/bearing). Good — prevents continuous re-renders from sub-pixel drift.
- `onMoveEnd` — immediate `setViewState` with same epsilon guards.
- `handleMapMouseMove` — `requestAnimationFrame` coalescing. Good.
- `handleViewportClick` — async `getLiveErfRecord`, `setTimeout` 800ms for buffer analysis. Acceptable.
- Opacity slider — `pendingOpacityRef` + `opacityRafRef` coalesced via `requestAnimationFrame` (line ~787, 229-232). Good — single setState flush per frame.

### Map mounting performance
- `canMountMap` deferred via double `requestIdleCallback` (desktop) or user tap (mobile). Good for LCP.
- Basemap raster mount deferred one idle beat after `isMapReady` (line ~1426). Good — avoids ~48 zoom-15 JPEG tile requests competing with React hydration.
- Four chrome overlays lazy-loaded (MapLegend, ParcelHoverTooltip, SpatialDiagnosticsOverlay, MapRightRail). Good.
- DrawControl lazy-loaded on first draw-tool activation (~187KB chunk). Good.
- RightDetailDrawer gated on `drawerMounted` latch. Good.

---

## 4. Tile Loading Strategy & PMTiles

### PMTiles
- Protocol registered globally in `maplibreConfig.ts` via `pmtilesProtocol = new Protocol()` and `addProtocol('pmtiles', pmtilesProtocol.tile)`.
- Registered once at module load; never unregistered.
- `maplibreWorkerUrl = '/maplibre-gl-worker.mjs'` (static public asset, resolved via Vite `?url` in earlier versions; now hardcoded path).
- `workerUrl={maplibreWorkerUrl}` passed to react-map-gl `<Map>` in both `MapViewportModule` and `MapCanvasZone`.

### Vector tile layers (from `mapLayerRegistry.ts`)
Tile-capable layers (`TILE_CAPABLE_LAYERS` in `ActiveVectorLayer.tsx`): `erf_boundaries`, `cadastre`, `properties`, `wcg-provincial-cadastre`, `provincial_cadastre`, `wcg_cadastre`, `cct-udz-boundary`, `udz`.
- Stream PBF via `/api/tiles/{layer}/{z}/{x}/{y}.pbf` endpoints.
- GeoJSON fallback for non-tile-capable layers.
- `wcg-provincial-cadastre` registered with 1.2M features — tile streaming essential to avoid main-thread GeoJSON parse.

### Raster basemaps
- Esri World Imagery (satellite/hybrid), Esri World Street Map, Esri Canvas Light/Dark Gray, OpenTopoMap (terrain).
- All `https://services.arcgisonline.com/...` — external origin, no CDN edge caching controlled by CapeWise.
- Glyphs: `https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf` — external. (Change note 2026-09-08 mentions `fonts.openmaptiles.org` but code still shows `demotiles.maplibre.org`.)

**Assessment:** Tile strategy is sound. PMTiles protocol registered but no evidence of `pmtiles://` URLs being used in active layers — all tile layers use `/api/tiles/...` PBF endpoints proxied through the Express server. PMTiles registration appears to be infrastructure readiness (Decision D18) rather than active usage.

---

## 5. Coordinate Reference System (CRS) Verification

**Finding: EPSG:4326 `[longitude, latitude]` is used consistently throughout the map stack.**

Guardrail implementations:
- `types/domain.ts:157-184` — `isNullIsland()`, `isValidLngLat()` (range + NaN + Null-Island), `assertValidLngLat()` (throws structured error).
- `spatialAnalysisBus.ts:133-153` — `validateLngLat()`, `assertValidLngLat()` re-exported; `queryNearbyFeatures`, `getBufferPolygon`, `createParametricBuffer` all validate center coordinates.
- `SpatialComputationService.ts:411-430` — `toEPSG3857()` / `toEPSG4326()` projection pair; `toEPSG3857` throws on lat beyond ±85.0511 (no clamping, per AGENTS.md §3).
- `SpatialComputationService.ts:436-593` — `validateGeometry()` rejects Null-Island positions, unclosed/short rings, out-of-range coords.
- `cadastreHydrationWorker.ts:80-84` — `isValidLngLat()` with Cape Town BBox ([18.2, 19.1] lon, [-34.4, -33.5] lat) + Null-Island rejection.
- `MapPage.tsx` — `zoomToErfPolygon` (line ~3688) handles both array `[lng, lat]` and object `{lat, lng}` center formats; `selectedParcelCenter` (line ~1772) normalizes `[lat, lng]` vs `[lng, lat]` by sign detection (South Africa heuristic: `a < 0 && b > 0` → `[lat, lng]`).
- `Map3DPage.tsx` — viewpoints use `{lat, lng}` object form, converted to `{latitude, longitude}` for MapLibre `initialViewState`.

**Coordinate direction audit:** All `map.flyTo({ center: [lng, lat] })`, `map.fitBounds([[minLng, minLat], [maxLng, maxLat]])`, `turf.point([lng, lat])`, `turf.buffer([lng, lat])` calls use `[lng, lat]` order. No `[lat, lng]` swaps found in MapLibre/Turf call sites.

---

## 6. Null-Island Guardrail Verification

**Finding: Null-Island [0, 0] guardrails are in place at every critical boundary.**

| Guardrail | Location | Coverage |
|---|---|---|
| `isNullIsland(coords)` | `types/domain.ts:157-159` | Canonical check, used everywhere |
| `isValidLngLat()` range check | `types/domain.ts:162-167` | NaN + Null-Island + [-180,180]/[-90,90] |
| `assertValidLngLat()` throws | `types/domain.ts:173-184` | Used before Turf ops |
| `validateLngLat()` in bus | `spatialAnalysisBus.ts:133-148` | Bus entry points |
| `isValidBufferRadiusMeters()` | `spatialAnalysisBus.ts:126-131` | Radius >0 && <50000m |
| `validateGeometry()` Null-Island | `SpatialComputationService.ts:465-469` | Ring position validation |
| `calculateBuffer()` Null-Island | `SpatialComputationService.ts:863-864` | Buffer center rejection |
| Worker `isValidLngLat()` | `cadastreHydrationWorker.ts:80-84` | Cadastre hydration |
| Cape Town BBox in worker | `cadastreHydrationWorker.ts:73-78` | [18.2, 19.1] × [-34.4, -33.5] |
| `MapPage.tsx` Null-Island | `buildDrawingAnnotationMarkers` line ~617-623 | Structured `NULL_ISLAND_REJECTED` failure |
| `MapPage.tsx` center validation | line ~2800 | `!(lng === 0 && lat === 0) && lng >= -180 && ...` |
| `MapPage.tsx` context menu | line ~3013 | `assertValidLngLat([lng, lat])` before buffer |

No unguarded `[0, 0]` passthrough found in MapLibre or Turf call sites.

---

## 7. Map Viewport Synchronization Across Route Changes

**Mechanisms:**
1. `useMapSessionPersistence` — debounced (1000ms) localStorage write of `{center, zoom, pitch, bearing, activeLayers, baseMap}`.
2. `useLayerPreferences` — Firestore `userPreferences/{uid}` sync at 2000ms (conflict winner over localStorage).
3. `getSavedMapSessionState()` — reads localStorage on mount, migrates legacy layer aliases via `resolveCanonicalId`.
4. `useAutoSaveProjectMap` — auto-saves current viewport (called at line ~1890).
5. Deep-link `?dataset=<id>` — one-time layer injection on first mount.
6. `location.state` handling — `focusErf`, `focusDrawing`, `savedMapId`, `targetCoordinates`, `activateLayers` from Planning Studio transitions (lines ~2894-3047).
7. `handledFocusErfIdRef` / `handledSavedMapIdRef` / `handledDrawingIdRef` / `lastProcessedLocationStateRef` — ref guards prevent reprocessing same state.

**Assessment:** Viewport sync is well-implemented with debounce guards, cancellation refs, and legacy alias migration. No cross-route viewport drift detected in code.

---

## 8. Event Listener Audit Summary

All `window.addEventListener` calls in MapPage.tsx have matching `window.removeEventListener` in effect cleanup functions. No orphaned listeners detected within MapPage.

**List of all window event listeners in MapPage.tsx:**
1. `capewise:open-suitability-studio` (line ~915) ✅ cleaned
2. `capewise:open-valuation-appeal` (line ~933) ✅ cleaned
3. `capewise:open-spreadsheet` (line ~1044) ✅ cleaned
4. `capewise:open-geoprocessing` (line ~1045) ✅ cleaned
5. `capewise:open-data-hub` (line ~1046) ✅ cleaned
6. `capewise:open-gis-agent` (line ~1047) ✅ cleaned
7. `capewise:gis-agent:query` (line ~1048) ✅ cleaned
8. `google-maps-auth-failure` + `cct-server-offline` (lines ~1159-1160) ✅ cleaned both
9. `capewise:3d-envelope-setbacks-toggle` (line ~1219) ✅ cleaned
10. `map:add-custom-source` (line ~1914) ✅ cleaned
11. `map:center-on-feature` + `map:fit-to-geometry` (lines ~1947, 1965) ✅ cleaned both
12. `drawing:delete` (line ~1984) ✅ cleaned
13. `drawing:buffer` (line ~2026) ✅ cleaned
14. `keydown` presets 1-5 (line ~2116) ✅ cleaned
15. `capewise:map:resize` (line ~2207) ✅ cleaned
16. `gis:buffer`, `gis:highlight`, `gis:layers`, `map:activate-layer` (lines ~2757-2760) ✅ cleaned all 4
17. `keydown` selection modes (line ~3526) ✅ cleaned
18. `omni:focus-erf`, `omni:select-property` (lines ~3063-3064) ✅ cleaned

**Map3DPage.tsx:** `google-maps-auth-failure` (line ~169) ✅ cleaned.

---

## 9. Prioritized Remediation Plan

### P0 — Immediate (memory safety)

**P0-1: Add explicit `map.destroy()` on unmount in the MapLibre mount path**
- In `MapViewportModule.tsx` (or `MapCanvasZone.tsx`), add a `useEffect` cleanup that calls `mapRef.current?.getMap()?.remove()` when the component unmounts or when `canMountMap` becomes false.
- In `mapRefBridge.ts`, add a `destroy()` method that calls `mapRef?.remove()` and nulls the reference; call it from `attach(null)`.
- *Risk:* react-map-gl already cleans up on unmount; explicit destroy is defense-in-depth. Verify no double-destroy errors.

### P1 — High (GPU memory / listener churn)

**P1-1: Review `preserveDrawingBuffer: true` necessity**
- Confirmed needed for `handleCaptureView` (`canvas.toDataURL()` at line ~3983). Keep, but document GPU memory trade-off.
- Consider making it configurable (only enable when capture tool is active).

**P1-2: Wire `spatial.worker.ts` into MapPage**
- Offload `checkProximityToCriticalUtilities`, `calculateLiveMeasurement`, and `handleFindSimilar` Turf calls to the worker via `spatialWorkerBridge`.
- Worker already supports `BUFFER`, `INTERSECT`, `BBOX`, `AREA`, `CENTROID` types with `ABORT` cancellation.

**P1-3: Reduce `keydown` listener churn**
- The selection-mode `keydown` effect (line ~3493) has 9 dependencies causing frequent re-registration. Consider ref splitting for `spatialSelection.clear`, `contextMenu`, etc. to stabilize callback identity.

### P2 — Medium (WebGL lifecycle / resource visibility)

**P2-1: Unregister PMTiles protocol on page unload**
- Add `window.addEventListener('beforeunload', ...)` or React cleanup to call `maplibregl.removeProtocol('pmtiles')` if available.
- Low risk in SPA (single lifetime) but good hygiene.

**P2-2: Add WebGL context loss handling**
- Listen for `webglcontextlost` / `webglcontextrestored` on the MapLibre canvas.
- Surface graceful degradation UI when WebGL is lost.

**P2-3: Glyphs endpoint check**
- Code uses `https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf` (line ~4029, 4069). Change note 2026-09-08 says migrated to `fonts.openmaptiles.org` — verify which is actually in use. 404 glyphs cause console errors and fallback rendering.

### P3 — Low (polish / monitoring)

**P3-1: Add GPU memory / WebGL resource budget monitoring**
- Log `canvas.getContext('webgl').getParameter(...)` for texture/buffer limits on map mount.
- Alert when approaching limits.

**P3-2: Confirm PMTiles active usage**
- Verify whether `pmtiles://` URLs are used anywhere in active layers. If not, the protocol registration is dead code (harmless but removable).

**P3-3: Audit `useStableDrawOrder` debounce timer**
- 320ms debounce + 600ms initial timer. Reasonable, but verify no timer leaks on rapid basemap switches (cleanup correctly clears both timers).

---

## 10. Summary of Findings by Category

| Category | Status | Key Details |
|---|---|---|
| Map instance cleanup | ⚠️ Risk | No explicit `map.destroy()` / `map.remove()` anywhere in mount path |
| Event listeners | ✅ Good | All `window.addEventListener` calls have matching cleanup |
| WebGL resources | ⚠️ Risk | `preserveDrawingBuffer: true` retains framebuffer; no GPU monitoring |
| PMTiles / tiles | ✅ Good | Protocol registered; tile layers use `/api/tiles/` PBF; no active `pmtiles://` URLs |
| Worker usage | ⚠️ Risk | `spatial.worker.ts` exists but unused; all Turf on main thread |
| CRS (EPSG:4326) | ✅ Excellent | Consistent `[lng, lat]` everywhere; guards at all boundaries |
| Null-Island guards | ✅ Excellent | Guards in domain.ts, bus, computation service, worker, MapPage |
| Turf memoization | ✅ Good | Event-driven calls acceptable; static GeoJSON memoized |
| Viewport sync | ✅ Good | Debounced localStorage + Firestore, cancellation refs, deep-link support |
| Spatial bus subscriptions | ✅ N/A | Stateless bus (no pub/sub); no subscriptions to clean |

---

**Read-only audit complete. No source code modified. No production data accessed.**
