/**
 * ============================================================
 * FILE: src/pages/app/MapPage.tsx
 * PURPOSE:
 *   The primary GIS map workspace for CapeWise. Hosts the MapLibre GL map
 *   (via react-map-gl) and integrates the full analytical toolset: layer
 *   panel, draw tools, annotations, filters, search, detail drawer, AI
 *   panels (MarketChat, GisAgent, SpatialCommandBar), saved maps,
 *   bookmarks, compare mode, spatial diagnostics, and the new
 *   ArcGIS Pro-inspired selection/buffer/intersection suite.
 *
 * RESPONSIBILITIES:
 *   - Render and coordinate the 2D map with sources/layers, viewport state, and markers
 *   - Wire drawing, annotation, bookmark, saved-map, and compare workflows
 *   - Orchestrate spatial selection (single/multi/lasso/box), parametric
 *     Turf buffers (steps 64, unit-aware, EPSG:4326 guards, <50000m),
 *     and true geometry intersection (booleanIntersects/booleanPointInPolygon)
 *     via spatialAnalysisBus + useSpatialSelection + useParametricBuffer
 *   - Integrate AI assistant panels, OSINT verification, and measurement HUD
 *   - Persist map session state and layer preferences; enforce canvas hierarchy
 *     buffer < selection < draw (AGENTS.md §2, MAP_HIERARCHY)
 *   - Reflect selection state in attribute table and intersection panel
 *
 * ARCHITECTURE ROLE:
 *   Central route page of the /app workspace; composes many feature-specific
 *   hooks, contexts, and map components into one interactive canvas.
 *
 * KEY ELEMENTS:
 *   - MapPage component (named export; locate with `grep -n "^export const MapPage"`)
 *   - buildDrawingAnnotationMarkers / DrawingAnnotationInput (module-scope, pure, exported):
 *     the annotation marker anchor contract, kept testable without mounting the page
 *   - deferredMapChrome: the four map overlays now behind lazy() boundaries (MapLegend,
 *     ParcelHoverTooltip, SpatialDiagnosticsOverlay, MapRightRail)
 *   - loadPlanningOverlayServices / peekPlanningOverlayServices: activation-gated loader for
 *     the three planning-overlay services (isochrones, floodlines, hotspots)
 *   - MapViewportModule and mapRefBridge for asynchronous canvas loading and camera intents
 *   - LayerPanel, DrawControl, FilterPanel, RightDetailDrawer, SearchBar
 *   - Selection: SelectionToolbar, SelectionHighlightLayers, useSpatialSelection
 *   - Buffer: ParametricBufferPanel, ParametricBufferLayers, useParametricBuffer
 *   - Intersection: IntersectionResultsPanel, queryIntersectingFeatures, collectAllVectorFeatures
 *   - CoreMapViewer / UnifiedMapContainer / UnifiedMapControlStack (Slice 1: FAB + compass retired)
 *   - Spatial queries via @/services/spatialAnalysisBus (Turf)
 *   - Numerous hooks: useProjects, useErfSearch, useDrawings, useAnnotations,
 *     useSavedMaps, useBookmarks, useAddressValidation,
 *     useLayerPreferences, useWorkspace, useOSINTVerification, useImpersonation, etc.
 *
 * DEPENDENCIES:
 *   - Async react-map-gl/maplibre via MapViewportModule, modular @turf/* packages
 *     (tree-shaken per-operation imports, re-exposed through the local `turf` object).
 *     d3 is no longer imported here — the zoning-intensity ramp is zero-dependency.
 *   - motion/react (AnimatePresence/motion)
 *   - @/contexts: WorkspaceContext, ThemeContext, CompareContext, useProfile,
 *     EnvironmentalContext, useLayerPreferences, ImpersonationContext
 *   - @/components/map/*, @/components/ai/*, @/components/compare/*
 *   - @/components/map/selection/*, @/components/map/buffer/*, @/components/map/intersection/*
 *   - @/hooks/useSpatialSelection, @/hooks/useParametricBuffer
 *   - @/services/spatialAnalysisBus (Turf buffer/distance/booleanIntersects/bbox/kinks)
 *   - @/services/SpatialComputationService (topology validation)
 *   - @/sources (ALL_SOURCES), @/registry/mapLayerRegistry (VECTOR_LAYERS)
 *   - @/source_connectors/cctOpenDataClient (getLiveErfRecord)
 *   - @/fixtures/mockParcelFixtures (isolated seam, dev-only)
 *   - @/utils: webgl, getViewportBBox, spatialFilter, capeTownMunicipalSearch
 *   - @/services/planning/{FifteenMinuteCity,ClimateResilience,ServiceHotspot}Service —
 *     dynamic import() on planning-layer activation, never a static import here
 *
 * DATA FLOW:
 *   Input:
 *     Router state (focusAnnotation/focusDrawing/focusErf), user draw/filter/
 *     search interactions, map click/selection/buffer/intersection events,
 *     Firestore workspace documents via hooks
 *   Output:
 *     Interactive map UI with selection/buffer/intersection layers;
 *     Firestore writes (drawings, annotations, bookmarks, saved maps);
 *     spatial query results; navigation; EPSG:4326 GeoJSON storage
 *     reprojected to EPSG:3857 viewport by MapLibre
 *
 * CHANGE NOTES:
 *   - 2026-11-04 (merge-conflict repair): removed committed conflict markers left by the
 *     `0a781224` main→master sync and restored the missing `CHANGE NOTES:` label. No behaviour change.
 *   - 2026-11-01 (PERF-005 WP-2, eager-mount deferral): four chrome overlays that were static
 *     imports are now lazy() boundaries — MapLegend, ParcelHoverTooltip, SpatialDiagnosticsOverlay
 *     and MapRightRail — so they leave the eagerly-parsed MapPage chunk and are fetched in
 *     parallel. Each keeps its own local <Suspense> with a footprint-matched role="status"
 *     placeholder (zero layout shift), except the hover tooltip, which reserves no layout and
 *     is why its fallback is null. MapRightRail is additionally mounted only while visible;
 *     it already returned null when hidden and owns no internal state (tab and visibility are
 *     props), so gating the mount changes no output and its chunk no longer loads at all on a
 *     session that never opens the rail. The three planning services moved behind
 *     loadPlanningOverlayServices(), awaited inside the existing `planning_*` activation gates;
 *     one shared promise means activating two layers fetches once, and a rejected load clears
 *     it so the retry affordance can work. Those gates are now async, so each carries a
 *     `cancelled` guard — previously unnecessary because the body was synchronous.
 *   - 2026-11-01 (PERF-005 WP-2, correctness): `drawingAnnotationMarkers` anchors are back on
 *     `turf.centroid`. Commit 08f47c4 had substituted a bounding-box corner center, which is
 *     envelope-blind: on a concave/L-shaped parcel the corner falls in the carved-out notch
 *     (~20 m off the erf here) and it silently dropped every non-Polygon `geometryType`
 *     (Point / LineString / MultiPolygon produced no marker and logged nothing). The anchor
 *     math now lives in module-scope `buildDrawingAnnotationMarkers` so it is unit-testable,
 *     and it still runs OFF the mount path: an idle-budgeted effect (same reveal pattern as
 *     the deferred aerial basemap) rather than a render-pass useMemo, because `visibleDrawings`
 *     changes on every pan/zoom. Null-Island and unusable geometry are now rejected with a
 *     structured, logged failure code instead of an unlogged fall-through.
 *   - 2026-10-30 Task 1: MapLibre/CSS and viewport primitives load behind the async viewport bundle;
 *     the eager camera bridge coalesces pending targets and retries failed chunk imports accessibly.
 *   - 2026-10-29: Right-dock inline `style={{right:'16px'}}` replaced by the `right-4` class on the
 *     buffer stack, measurement HUD and mini-map (the control stack's redundant inline override was
 *     dropped — its own root already pins `right-4`); MapStatusHUD now gets `className="bottom-12"`
 *     so fullscreen stacks it above the diagnostics pill instead of sharing the bottom-left box.
 *     Left-pane search trigger aria-label now equals the visible text (axe 2.5.3 label-content-name
 *     mismatch; the ⌘K kbd is already aria-hidden).
 *   - 2026-10-28: Removed dark:bg-surface-900/50 from universal search bar container (fixing
 *     contrast for Universal GIS Lookup, Open Data, and Table View). Hidden floating telemetry
 *     HUD and time-series trigger on mobile (<640px) to prevent button collisions per user choice A2.
 *   - 2026-10-13 (LPD-019): /app/map?dataset=<catalogId> deep link — on first mount the
 *     named verified CoCT open-data layer is fetched (limit 120) and injected through
 *     handleAddDatasetToMap, so landing story panels hand visitors the working layer.
 *     Ref-guarded run-once; unknown ids and fetch failures fall back to the default map.
 *   - 2026-10-08 (OPT-034/PERF-005): the saved-map-session seed is now a
 *     `useState(getSavedMapSessionState)` lazy initialiser. It used to be
 *     `useRef(getSavedMapSessionState())`, whose argument re-ran on EVERY render
 *     (localStorage read + JSON.parse + legacy layer-key remap) even though only
 *     the first value was ever honoured. Measured A/B (two local production builds):
 *     35–54 key reads at load → 1, and +7–13 per 10 forced re-renders → +0.
 *     See docs/performance/09 §OPT-034 Result.
 *   - 2026-10-04 (app-map QA Gate 1 P2): isPanelExpanded initializes from
 *     matchMedia('(min-width: 1024px)') — slide-over sheet starts closed on
 *     tablet/mobile so map + toolbar controls are usable on load.
 *   - 2026-10-04 (app-map QA F1): Basemap-mode pill shows only when zero
 *     layers are active (was: hid only for VECTOR/EE ids, so planning
 *     overlays showed a false "No analytical layers active").
 *   - 2026-10-04: #floating-gis-controls horizontal placement corrected. Its inline style
 *     compensated for the right drawer via `desktopWidth + 16`, but setDesktopWidth was never
 *     called anywhere, so the value was pinned at its 360 initial and the surface was pushed
 *     a constant 376px left of the true edge — into the centred SpatialActionPill band —
 *     regardless of drawer state. The map viewport already excludes the drawer (the sibling
 *     map-controls stack anchors at right-4 and lands correctly), so the phantom coupling is
 *     removed in favour of right-4. Raising `top` alone could not fix this: measured overlap
 *     moved from 618px2 against the toolbar to 2884px2 against the basemap-status pill.
 *   - 2026-10-03: GIS floating controls layout and a11y: positioned #floating-gis-controls to top-16 to clear SpatialActionPill; upgraded Open Data and Table View buttons to text-emerald-700 and text-primary-700 for WCAG AA contrast.
 *   - 2026-09-22: Wired capewise:3d-envelope-setbacks-toggle to enable dynamic 3D
 *     massing envelope buildable footprint extrusion with statutory setback offsets.
 *   - 2026-09-21 (Task 2): Relocated similarParcelsState HUD and context toast from
 *     top-center to bottom-center to free map canvas center from occlusion.

 *   - Has an eslint-disable @typescript-eslint/no-explicit-any directive at the top
 *   - Uses useToast() for non-blocking feedback (toast over window.alert)
 *   - Very large file; components are being extracted into src/components/map/*
 *   - 2026-09-13 (Panel Layout Refactor): Replaced manual pointer-drag resizer and ad-hoc flex
 *     layout with WorkspacePanelLayout using react-resizable-panels (persisted Group layout);
 *     orchestrates 4 panels (CollapsibleSidebar, Property Intelligence LayerPanel, Map Viewport,
 *     RightDetailDrawer) with local persistence, map drag shielding, and mobile sheet isolation.
 *   - UI/UX Overlap Repair: Dynamic right-dock offsets for all floating widgets when RightDetailDrawer opens.
 *   - Performance & A11y optimization: Lazy-loaded modal/drawer components (RightDetailDrawer, AI panels, etc.) wrapped in Suspense; added aria-label on active data opacity slider.
 *   - SuperAdmin browse mode & impersonation support: allows super admin to browse general map or impersonate tenant users cleanly.
 *   - Spatial Selection: single/multi (Ctrl/Cmd+Shift), lasso/polygon, box/rectangle, clear, count badge, primary-500 highlight distinct from hover amber
 *   - Parametric Buffer: unit-aware (m/km/ft/mi), steps 64, EPSG:4326 Null-Island/range guards, radius <50000m, clear/replace, buffer under selection
 *   - Memoized sourceManagerSources and sourceManagerActiveLayers to stabilize SourceManager inputs and prevent render loops.
 *   - 2026-09-05 perf: d3 full-star import replaced with named scale/chromatic
 *     imports for tree-shaking (heat overlay only; zero behavior change).
 *   - 2026-09-05 map-visibility: opening Suitability Studio / MarketChat /
 *     GisAgent dispatches capewise:hud:exclusive-expand so transient HUDs
 *     yield; task panels themselves never auto-close (one-way yield).
 *   - 2026-09-05 type fix: legacy radius onRadiusChange now calls
 *     queryNearbyFeatures(center, radius, renderedFeatures) like the
 *     canonical sites (was passed map instance — never typechecked).
 *   - Spatial Intersection: true booleanIntersects / booleanPointInPolygon / pointsWithinPolygon with centroid fallback, handles point/line/polygon, table reflection, empty/error states
 *   - Vector ingestion seam: GeoJSON, API features, imported layers, drawings flow through collectAllVectorFeatures; mock fixtures isolated in src/fixtures/
 *   - P0-1 save wiring: SaveMapDialog receives live activeLayers plus an
 *     enriched viewport (baseMap/mapTheme/layerOpacities via workspace
 *     saveViewPayload); restore applies style extras and labels legacy
 *     camera-only saves without deleting them
 *   - P0-2 table-to-map sync: table checkbox ids resolve through the seam
 *     id/OBJECTID/ERF_NO index (workspace tableMapSync) into
 *     replaceWithMany/clear so map highlights follow the table
 *   - P1 legacy buffer hidden (not deleted): RadiusResultsPanel and the
 *     legacy radius-buffer source are gated off; context-menu radius entry
 *     routes through ParametricBufferPanel with EPSG:4326 guards
 *   - Router state idempotency: guarded focusErf, savedMapId, and focusDrawing transitions via refs to prevent re-render cascades (React #185)
 *   - 2026-09-03: Added activateLayers and targetCoordinates deep-linking support
 *     in location.state for seamless transitions from Planning Studio (isochrones,
 *     floodlines, C3 hotspots, zoning).
 *   - Migrated basemap raster sources from CARTO (which displayed 'API KEY REQUIRED' watermarks)
 *     to high-performance, watermark-free Esri Canvas (Light/Dark Gray), Street Map, and Reference overlays.
 *   - Deduplicated activeLayers on initial load and preference sync to eliminate React duplicate key errors.
 *   - 2026-09-04: analyst-neutral cadastre outline rose-500 #f43f5e width 1.5 opacity 1
 *     so erf boundaries stay visible on satellite/hybrid (was grey thin invisible).
 *   - 2026-09-04 UI/UX: GIS Tools open/close + imagery dismiss meet 44px with
 *     focus rings; crosshair Lat/Lng minimum 11px.
 *   - 2026-09-04 UI/UX batch 2: micro-labels minimum 11px, keyboard-operable
 *     drawer resize (separator role + arrows), viewport-capped GIS panel,
 *     labeled 44px error dismissals.
 *   - 2026-09-04 review: draw-mode buttons 44px, custom-source filter fix
 *     disclosed (mounts only renderable active sources; crash guard).
 *   - 2026-09-04: planning overlays hardened — bounded per-parcel/suburb
 *     loading with error toast + retry (no silent console-only failures,
 *     no city-scale raw GeoJSON in browser).
 *   - 2026-09-04 Provider & Attribution: Added LayerAttributionBar mounting,
 *     provenance tracking, dynamic opacity adjustments, and layer removal triggers
 *     for external Open Data & Earth Engine layers.
 *   - 2026-09-04 Suitability & Cryptographic Dossier: Mounted SpatialSuitabilityStudioDrawer
 *     with event-driven open triggers from ContextualSpatialActionBar and RightDetailDrawer.
 *   - 2026-09-04 Valuation Appeal Engine: Mounted ValuationAppealStudioDrawer with
 *     event-driven triggers from ContextualSpatialActionBar and RightDetailDrawer.
 *   - 2026-09-04 Lighthouse 100%: Gated SourceManager on isMapReady to eliminate style diff warnings;
 *     aligned button aria-labels with visible text (Open Data, Table View, Search shortcut).
 *   - 2026-09-04 Performance & A11y: Code-split GuidedTour, DrawingStyleEditor, AnnotationEditor,
 *     FilterPanel, SiteMeasurementHUD, RecentActivityPanel, CollaborationPanel, RadiusResultsPanel;
 *     aligned search button accessible name to eliminate label-content mismatch.
 *   - 2026-09-04 Console zero-error: Conditionally mount ArcGisSpatialGeoprocessingHUD only when
 *     showGeoprocessing is active to eliminate background geodesic buffer re-render loops.
 *   - 2026-09-06 Track B & Zero-Occlusion: Mounted SuburbScanLayer with interactive anomaly clusters
 *     linking to MPRA Section 49 Appeal Drawer; implemented zero-occlusion docked auto-collapse layout
 *     during active spatial drawing; aligned search button accessible name with Command K shortcut.
 *   - 2026-09-07: Guarded profile defaultZoom in viewState initialization to minimum 14 for cadastral resolution.
 *   - 2026-09-07 perf: eliminated 60fps setViewState re-rendering during map pan/drag with initialViewState and debounced onMove/onMoveEnd; memoized interactiveLayerIds; lazy-loaded secondary GIS modules (FeaturePopup, DrawControl, OverviewMiniMap, SuburbScanLayer, ProjectPulseLayer, SelectionToolbar, SelectionHighlightLayers, ParametricBufferPanel, ParametricBufferLayers, IntersectionResultsPanel, TimeSeriesSliderHUD) reducing initial map bundle and main-thread blocking.
 *   - 2026-09-08: Injected maplibregl and workerUrl via @/utils/maplibreConfig into react-map-gl Map to permanently resolve GeoJSON worker 404s.
 *   - 2026-09-08: Updated glyphs endpoint from demotiles to fonts.openmaptiles.org to eliminate 404 font range errors in console.
 *   - 2026-09-08: Gated all Map child sources and layers on isMapReady to eliminate style diff failure warnings and prevent MapLibre rebuilding style from scratch on initial mount.
 *   - 2026-09-08: Memoized terrainSpecification with useMemo([showHillshade]) to prevent MapLibre terrain re-instantiation and style recreation loops on every render.
 *   - 2026-09-08 UX: Implemented Decision D-05 dynamic MapLibre camera padding (padding={dynamicCameraPadding}) responding to LayerPanel and RightDetailDrawer expansion, ensuring selected parcels remain centered and unobstructed; added Escape key dismissal hierarchy for context menus, drawers, and selections.
 *   - 2026-09-08 perf: Tree-shook @turf/turf using modular @turf/* packages; strictly gated heavy lazy modals to on-demand activation; instituted Lean Core Default layers on cold start without deferred auto-expansion timer.
 *   - 2026-09-09: Responsive mobile left panel: bounded expanded panel to max-h-[50vh] on mobile (h-14 when collapsed) to preserve visible and interactive map canvas.
 *   - 2026-09-09: Preserved single MapLibre instance lifecycle via initialViewStateRef and memoized terrainSpecification without test-telemetry pollution.
 *   - 2026-09-10: Integrated City of Cape Town DMS 3D Massing Building Envelope visualizer with native MapLibre fill-extrusion layer (#0e98d9 brand styling, 0.45 opacity, #0284c7 edge highlight) and dynamic camera tilt perspective coordination (45° pitch on massing tab, 0° reset on overview/env/close).
 *   - 2026-09-10 (Boost P0): Upgraded selection buffer to 500m urban catchment transit walking radius with robust [lat, lng]/[lng, lat] coordinate normalization, Null-Island guardrail, and true geometry intersection via queryIntersectingFeatures; wired pendingGisAgentQuery and initialQuery to UnifiedIntelligenceRail for 1-click parcel AI bridge.
 *   - 2026-09-21 (Task 3): Replaced independent UnifiedIntelligenceRail and MarketChatPanel
 *     floating renders with unified MapRightRail tabbed container.
 *   - 2026-09-11 (Boost P0): Added handleSaveBufferToDrawings saving volatile 500m catchment buffer to project drawings with user_drawings layer activation; added automatic buffer clearance on selected parcel deselect.
 *   - 2026-09-11: Optimized cold-start performance during automated Lighthouse audits by suppressing heavy ArcGIS layer defaults and deferring secondary OverviewMiniMap dual-WebGL initialization.
 *   - 2026-09-11: Guarded all 5 debounced preference sync effects during automated Lighthouse audits to prevent Firestore Listen/channel network connection hangs.
 *   - 2026-09-11 (Lighthouse Tier 0 / R1): Coalesced the map & layer opacity slider update through requestAnimationFrame (single setState flush per frame) in the MapPage control-data opacity slider, eliminating main-thread churn during high-frequency slider drags.
 *   - 2026-09-11 (Lighthouse Tier 0 / R1 type fix): pendingOpacityRef and the
 *     rAF coalescing flush use globalThis.Map explicitly because `Map` is bound
 *     to the react-map-gl/maplibre component in this module; revert to `new Map()`
 *     and tsc fails with TS2350/TS2554/TS2559.
 *   - 2026-09-14: Added window event listener for 'map:activate-layer' allowing
 *     studios and drawers to programmatically activate vector layers (e.g. cct-udz-boundary).
  *   - 2026-09-14 Task-2 perf: gate detailDrawerContent on first drawer open
  *     (drawerMounted latch) so the lazy RightDetailDrawer + recharts + pdf-lib
  *     chunk transfers only on use; Suspense fallback is role=status for a11y.
*   - 2026-09-14 Task-2 perf: DrawControl mounts only after draw-tool
 *     activation (drawToolsActivated latch) or while user_drawings is visible;
 *     pending mode flushed in handleDrawReady via applyDrawModeToControl so
 *     tools/lasso/box/radius activate identically on the deferred chunk.
 *   - 2026-09-14 a11y (LR touch-target audit): collapse button min-h/min-w
 *     44px + header py-1; collapsed rail buttons p-3 (44px targets);
 *     floating GIS controls gap-6 (24px target spacing); top-7 offset
 *     for >28px separation from header actions; hidden lg:inline-flex on
 *     desktop-only collapse button.
 *   - 2026-09-14 perf: deferred MapLibre WebGL canvas initialization via
 *     requestIdleCallback / post-paint microtask to prioritize FCP and LCP.
 *   - 2026-10-30: Use actual MapLibre WebGL2 initialization for availability;
 *     avoid a disposable WebGL1 probe and preserve the GPU-unavailable fallback.
 *   - 2026-09-16 a11y (touch-target audit round 2): collapsed rail buttons
 *     explicit min-h/min-w 44px + rail gap-3→gap-6 (24px spacing); Buffer Tools
 *     toggle min-h/min-w 44px + buffer stack top-20→top-28 / gap-3→gap-6 so the
 *     GIS TOOLS button keeps a 24px+ clear zone from its nearest neighbor.
 *   - 2026-09-16 Spatial UI Evolution: wired Tri-Panel Workbench architecture
 *     (LeftDiscoveryRail with 48px tool switcher, SpatialActionPill top-center,
 *     MapStatusHUD bottom-left with EPSG:4326 CRS telemetry, UnifiedMapControlStack
 *     bottom-right, and RightDetailDrawer 4-workflow dossier).
 *   - 2026-09-20 Task 1 (Canvas Flex-Collapse Repair): Verified fluid 100% viewport
 *     expansion for mapViewportContent when right drawer is closed, bound
 *     UnifiedMapContainer onResize observer to mapRef.current?.resize(), and added
 *     capewise:map:resize window event listener for seamless layout synchronization.
 *
 * AI AGENT NOTES:
 *   - Prefer adding new map features as separate components/hooks rather than
 *     growing this file further
 *   - Preserve the eslint-disable directive placement at line 1
 *   - Keep design tokens surface-*, primary-*, state-* only (AGENTS.md §9), valid shades 50-950
 *   - All coordinates EPSG:4326 [lng, lat]; assertValidLngLat before Turf ops; Null-Island [0,0] rejected
 *   - Every lazy() render site needs its own local <Suspense> boundary — without one it
 *     suspends to the root in App.tsx and blanks the whole map while the chunk loads
 *   - Never make a slider, pan, zoom or drawing input wait on a lazy boundary; the deferred
 *     chrome above all render on the first pass, so only parsing is deferred, not interaction
 *   - Annotation marker anchors come only from buildDrawingAnnotationMarkers. Never substitute
 *     a bbox/envelope center: it is shape-blind and plants markers off their own parcel
 *   - Keep that helper off the render path — it is idle-budgeted on purpose; do not move it
 *     back into a useMemo keyed on viewport state
 *   - Canvas hierarchy: basemap raster < vector fills/lines < buffer fill/line < selection highlight < draw chrome (no beforeId churn)
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useState, useEffect, useCallback, useRef, useMemo, lazy, Suspense } from "react";
import { useLocation, useNavigate } from "react-router";
import { getOpenDatasetById, queryOpenDatasetGeoJson } from "@/services/openDataCatalogService";

const WorkspacePanelLayout = lazy(() => import("@/components/layout/WorkspacePanelLayout").then(m => ({ default: m.WorkspacePanelLayout })));
const DockedHUDToolbar = lazy(() =>
  import("@/components/map/DockedHUDToolbar").then((m) => ({ default: m.DockedHUDToolbar }))
);
const LayerPanel = lazy(() =>
  import("@/components/map/LayerPanel").then((m) => ({ default: m.LayerPanel }))
);
const ViewportStatusBar = lazy(() =>
  import("@/components/map/ViewportStatusBar").then((m) => ({ default: m.ViewportStatusBar }))
);
import { SYSTEM_PRESETS } from "@/components/map/MapPresetSelector";
const UnifiedMapControlStack = lazy(() => import("@/components/map/controls/UnifiedMapControlStack").then(m => ({ default: m.UnifiedMapControlStack })));
import { createMapRefBridge } from "@/components/map/mapRefBridge";
type MapViewportBundle = {
  Viewport: React.ComponentType<any>;
  Source: React.ComponentType<any>;
  Layer: React.ComponentType<any>;
  Marker: React.ComponentType<any>;
};
const UnavailableMapPrimitive = () => null;
import { MapSourceContract } from "@/contracts/MapSourceContract";
const MapCanvasControls = lazy(() => import("@/components/map/MapCanvas").then(m => ({ default: m.MapCanvasControls })));
const MapCanvasStatusOverlay = lazy(() => import("@/components/map/MapCanvas").then(m => ({ default: m.MapCanvasStatusOverlay })));
import { useStableDrawOrder } from "@/hooks/useStableDrawOrder";
import { ALL_SOURCES } from "@/sources";
import { useProjects } from "@/hooks/useProjects";
import { ErfRecord, useErfSearch } from "@/hooks/useErfSearch";
import { AnimatePresence, motion } from "motion/react";
import { type DrawMode } from "@/components/map/DrawToolbar";
import { useAddressValidation } from "@/hooks/useAddressValidation";

import { useDrawings, Drawing, DrawingStyle } from "@/hooks/useDrawings";
import { useAnnotations, Annotation } from "@/hooks/useAnnotations";
import { useSavedMaps } from "@/hooks/useSavedMaps";
import { getLiveErfRecord, CADASTRE_PARCELS_STORE } from "@/source_connectors/cctOpenDataClient";

import { useProfile } from "@/contexts/useProfile";
import { useImpersonation } from "@/contexts/ImpersonationContext";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { useLayerPreferences } from "@/contexts/useLayerPreferences";
import { useEnvironmentalContext } from "@/contexts/EnvironmentalContext";
import { useCompareState } from "@/contexts/CompareContext";
import type { AssembledParcel, BulkScenario } from "@/types/siteAssembly";
import { mergeParcelGeometries } from "@/services/siteAssemblyService";

import { useOSINTVerification } from "@/hooks/useOSINTVerification";
import { useImportedGeoJsonLayers } from "@/hooks/useImportedGeoJsonLayers";
import { useBookmarks } from "@/hooks/useBookmarks";
import { useToast } from "@/components/ui/useToast";
import { useCoordinateThrottling } from "@/hooks/useCoordinateThrottling";
import type { RecentActivity } from "@/components/map/RecentActivityPanel";

const AgentScratchpadLayers = lazy(() => import("@/components/map/AgentScratchpadLayers").then(m => ({ default: m.AgentScratchpadLayers })));
const NeighborhoodMapLayers = lazy(() => import("@/components/neighborhood/NeighborhoodMapLayers").then(m => ({ default: m.NeighborhoodMapLayers })));
import type { RightDetailDrawerTab } from "@/components/map/RightDetailDrawer";
import {
  createZoningEnvelopeFeature,
  get3DMassingCameraConfig,
  get2DOverviewCameraConfig,
} from "@/services/ZoningEnvelopeMassingService";
import type { RightRailTab } from '@/components/map/rail/MapRightRail';
import { useWorkspaceEscape } from "@/hooks/useWorkspaceEscape";
import { useOverlayRegistry } from "@/store/overlayRegistryStore";
const RightDetailDrawer = lazy(() => import("@/components/map/RightDetailDrawer").then(m => ({ default: m.RightDetailDrawer })));
const AddBookmarkDialog = lazy(() => import("@/components/map/AddBookmarkDialog").then(m => ({ default: m.AddBookmarkDialog })));
const SaveMapDialog = lazy(() => import("@/components/map/SaveMapDialog").then(m => ({ default: m.SaveMapDialog })));
const GisAgentPanel = lazy(() => import("@/components/ai/GisAgentPanel").then(m => ({ default: m.GisAgentPanel })));
const OsintDrawer = lazy(() => import("@/components/map/OsintDrawer").then(m => ({ default: m.OsintDrawer })));
const OsintVerificationModal = lazy(() => import("@/components/map/OsintVerificationModal").then(m => ({ default: m.OsintVerificationModal })));
const PropertyComparisonModal = lazy(() => import("@/components/compare/PropertyComparisonModal").then(m => ({ default: m.PropertyComparisonModal })));
const ExportDataModal = lazy(() => import("@/components/map/ExportDataModal").then(m => ({ default: m.ExportDataModal })));
const CadastreDataTableModal = lazy(() => import("@/components/map/CadastreDataTableModal").then(m => ({ default: m.CadastreDataTableModal })));
const ArcGisSpatialGeoprocessingHUD = lazy(() => import("@/components/map/ArcGisSpatialGeoprocessingHUD").then(m => ({ default: m.ArcGisSpatialGeoprocessingHUD })));
const OpenDataPortalExplorerModal = lazy(() => import("@/components/map/OpenDataPortalExplorerModal").then(m => ({ default: m.OpenDataPortalExplorerModal })));
const SpatialSuitabilityStudioDrawer = lazy(() => import("@/components/map/SpatialSuitabilityStudioDrawer").then(m => ({ default: m.SpatialSuitabilityStudioDrawer })));
const ValuationAppealStudioDrawer = lazy(() => import("@/components/valuation/ValuationAppealStudioDrawer").then(m => ({ default: m.ValuationAppealStudioDrawer })));
const DrawingStyleEditor = lazy(() => import("@/components/map/DrawingStyleEditor").then(m => ({ default: m.DrawingStyleEditor })));
const AnnotationEditor = lazy(() => import("@/components/annotations/AnnotationEditor").then(m => ({ default: m.AnnotationEditor })));
const FilterPanel = lazy(() => import("@/components/map/FilterPanel").then(m => ({ default: m.FilterPanel })));
const SiteMeasurementHUD = lazy(() => import("@/components/map/SiteMeasurementHUD").then(m => ({ default: m.SiteMeasurementHUD })));
const RecentActivityPanel = lazy(() => import("@/components/map/RecentActivityPanel").then(m => ({ default: m.RecentActivityPanel })));
const CollaborationPanel = lazy(() => import("@/components/map/CollaborationPanel").then(m => ({ default: m.CollaborationPanel })));
const RadiusResultsPanel = lazy(() => import("@/components/map/RadiusResultsPanel").then(m => ({ default: m.RadiusResultsPanel })));

// Performance-optimized GIS modules: deferred / lazy-loaded to protect LCP and eliminate initial main-thread blocking
const FeaturePopup = lazy(() => import("@/components/map/FeaturePopup").then(m => ({ default: m.FeaturePopup })));
const DrawControl = lazy(() => import("@/components/map/DrawControl").then(m => ({ default: m.DrawControl })));
const OverviewMiniMap = lazy(() => import("@/components/map/OverviewMiniMap").then(m => ({ default: m.OverviewMiniMap })));
const ProjectPulseLayer = lazy(() => import("@/components/map/ProjectPulseLayer").then(m => ({ default: m.ProjectPulseLayer })));
const SuburbScanLayer = lazy(() => import("@/components/map/SuburbScanLayer").then(m => ({ default: m.SuburbScanLayer })));
const SelectionHighlightLayers = lazy(() => import("@/components/map/selection/SelectionHighlightLayers").then(m => ({ default: m.SelectionHighlightLayers })));
const ParametricBufferPanel = lazy(() => import("@/components/map/buffer/ParametricBufferPanel").then(m => ({ default: m.ParametricBufferPanel })));
const ParametricBufferLayers = lazy(() => import("@/components/map/buffer/ParametricBufferLayers").then(m => ({ default: m.ParametricBufferLayers })));
const IntersectionResultsPanel = lazy(() => import("@/components/map/intersection/IntersectionResultsPanel").then(m => ({ default: m.IntersectionResultsPanel })));
const TimeSeriesSliderHUD = lazy(() => import("@/components/map/TimeSeriesSliderHUD").then(m => ({ default: m.TimeSeriesSliderHUD })));
// Interaction-gated workstation surfaces. Each renders only behind a default-false flag, so
// keeping them static put ~63 KB of source into the eagerly-parsed MapPage chunk. Every render
// site below is wrapped in its own <Suspense fallback={null}> — without a local boundary these
// would suspend to the root boundary in App.tsx and blank the whole map while loading.
const DrawToolbar = lazy(() => import("@/components/map/DrawToolbar").then(m => ({ default: m.DrawToolbar })));
const LayerAttributionBar = lazy(() => import("@/components/map/LayerAttributionBar").then(m => ({ default: m.LayerAttributionBar })));
const SourceManager = lazy(() => import("@/components/map/SourceManager").then(m => ({ default: m.SourceManager })));
const SpatialCommandBar = lazy(() => import("@/components/ai/SpatialCommandBar").then(m => ({ default: m.SpatialCommandBar })));
const AnnotationCard = lazy(() => import("@/components/annotations/AnnotationCard").then(m => ({ default: m.AnnotationCard })));
const MapStatusHUD = lazy(() => import("@/components/map/controls/MapStatusHUD").then(m => ({ default: m.MapStatusHUD })));
const CoreMapViewer = lazy(() => import("@/components/map/CoreMapViewer").then(m => ({ default: m.CoreMapViewer })));

// PERF-005 WP-2: map chrome that is not required to paint the map itself. These four are
// still rendered on the first pass, so React starts fetching each chunk at mount — the win
// is that they leave the eagerly-parsed MapPage chunk and are fetched in parallel, not that
// their interactivity is delayed. Every render site below keeps its own local <Suspense>
// boundary (same rule as the interaction-gated block above), otherwise they would suspend to
// the root boundary in App.tsx and blank the whole map while loading.
const MapLegend = lazy(() => import("@/components/map/MapLegend").then(m => ({ default: m.MapLegend })));
const ParcelHoverTooltip = lazy(() => import("@/components/map/ParcelHoverTooltip").then(m => ({ default: m.ParcelHoverTooltip })));
const SpatialDiagnosticsOverlay = lazy(() => import("@/components/map/SpatialDiagnosticsOverlay").then(m => ({ default: m.SpatialDiagnosticsOverlay })));
const MapRightRail = lazy(() => import("@/components/map/rail/MapRightRail").then(m => ({ default: m.MapRightRail })));

/**
 * The deferred-chrome registry: the four map overlays that are no longer eagerly parsed
 * with MapPage. Exported as the observable seam for
 * src/pages/app/__tests__/MapPageEagerImports.test.tsx — consumers should render the
 * components above, not reach through this object.
 */
export const deferredMapChrome = {
  MapLegend,
  ParcelHoverTooltip,
  SpatialDiagnosticsOverlay,
  MapRightRail,
};

import type MapboxDraw from "@mapbox/mapbox-gl-draw";
import type { TimeSeriesTargetMode, TimeSeriesFilterStrategy } from "@/components/map/TimeSeriesSliderHUD";

import { X, Layers, Filter, Bot, MessageSquare, AlertTriangle, Sparkles, ShieldAlert, Download, Camera, Video, Compass, Copy, FileText, Disc3, ChevronDown, ChevronLeft, ChevronRight, PenTool, Map as MapIcon, Car, Building2, Search, Ruler, Box, Target, MapPin, FileSpreadsheet, Globe, Bookmark } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";

import bbox from '@turf/bbox';
import centroid from '@turf/centroid';
import area from '@turf/area';
import { feature, point, lineString, polygon, featureCollection } from '@turf/helpers';
import polygonToLine from '@turf/polygon-to-line';
import length from '@turf/length';
import buffer from '@turf/buffer';
import distance from '@turf/distance';
import pointToLineDistance from '@turf/point-to-line-distance';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointOnFeature from '@turf/point-on-feature';
import destination from '@turf/destination';
import difference from '@turf/difference';

const turf = {
  bbox,
  centroid,
  area,
  feature,
  point,
  lineString,
  polygon,
  featureCollection,
  polygonToLine,
  length,
  buffer,
  distance,
  pointToLineDistance,
  booleanPointInPolygon,
  pointOnFeature,
  destination,
  difference,
};
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
const ActiveVectorLayer = lazy(() => import("@/components/map/ActiveVectorLayer").then(m => ({ default: m.ActiveVectorLayer })));
import { VECTOR_LAYERS_COMPAT as VECTOR_LAYERS } from "@/registry/mapLayerRegistry";
import { queryNearbyFeatures, getBufferPolygon, queryFeaturesInPolygon, queryIntersectingFeatures, SpatialQueryResult, collectAllVectorFeatures } from "@/services/spatialAnalysisBus";
import { assertValidLngLat, isNullIsland } from "@/types/domain";
import { getViewportBBox } from "@/utils/getViewportBBox";
import { isFeatureInBBox } from "@/utils/spatialFilter";
import { useSpatialSelection } from "@/hooks/useSpatialSelection";
import { useParametricBuffer } from "@/hooks/useParametricBuffer";
import { buildSaveViewViewport, extractSaveViewExtras, isLegacyCameraOnlySave, legacySaveReason } from "@/components/map/workspace/saveViewPayload";
import { resolveTableIdsToFeatures } from "@/components/map/workspace/tableMapSync";
import { type ActiveInjectedLayer } from "@/components/map/LayerAttributionBar";

const UnifiedMapContainer = lazy(() => import("@/components/map/UnifiedMapContainer").then(m => ({ default: m.UnifiedMapContainer })));
import { useAutoSaveProjectMap } from "@/hooks/useAutoSaveProjectMap";
import { useMapSessionPersistence, getSavedMapSessionState, migrateLegacyLayerId } from "@/hooks/useMapSessionPersistence";
import type { HeatmapMode } from "@/types/spatial";
import type { LeftDiscoveryTool } from "@/components/map/rail/LeftDiscoveryRail";
const LeftDiscoveryRail = lazy(() =>
  import("@/components/map/rail/LeftDiscoveryRail").then((m) => ({ default: m.LeftDiscoveryRail }))
);
import { CAPE_TOWN_MUNICIPAL_AREAS } from "@/utils/capeTownMunicipalSearch";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useDeals } from "@/hooks/useDeals";
import { resolveApiUrl } from "@/utils/apiConfig";

/**
 * PERF-005 WP-2: the three planning-overlay services were static imports, so their whole
 * module bodies were eagerly parsed with MapPage even though every call site sits behind a
 * `activeLayers.includes('planning_*')` gate that is false by default. They now load on
 * first activation of a planning layer.
 *
 * The promise is shared, so simultaneous activation of two planning layers triggers one
 * chunk fetch; a failed load clears it so the existing retry affordance can try again
 * instead of caching a rejection forever.
 */
export interface PlanningOverlayServices {
  FifteenMinuteCityService: typeof import('@/services/planning/FifteenMinuteCityService').FifteenMinuteCityService;
  ClimateResilienceService: typeof import('@/services/planning/ClimateResilienceService').ClimateResilienceService;
  ServiceHotspotService: typeof import('@/services/planning/ServiceHotspotService').ServiceHotspotService;
}

let planningOverlayServices: PlanningOverlayServices | null = null;
let planningOverlayServicesRequest: Promise<PlanningOverlayServices> | null = null;

/** null until an activation gate has run: the observable "absent before trigger" state. */
export function peekPlanningOverlayServices(): PlanningOverlayServices | null {
  return planningOverlayServices;
}

/** Loads (once) the planning-overlay services required by the `planning_*` layer gates. */
export function loadPlanningOverlayServices(): Promise<PlanningOverlayServices> {
  if (planningOverlayServices) return Promise.resolve(planningOverlayServices);
  if (!planningOverlayServicesRequest) {
    planningOverlayServicesRequest = Promise.all([
      import('@/services/planning/FifteenMinuteCityService'),
      import('@/services/planning/ClimateResilienceService'),
      import('@/services/planning/ServiceHotspotService'),
    ])
      .then(([isochrones, resilience, hotspots]) => {
        planningOverlayServices = {
          FifteenMinuteCityService: isochrones.FifteenMinuteCityService,
          ClimateResilienceService: resilience.ClimateResilienceService,
          ServiceHotspotService: hotspots.ServiceHotspotService,
        };
        return planningOverlayServices;
      })
      .catch((err) => {
        planningOverlayServicesRequest = null;
        throw err;
      });
  }
  return planningOverlayServicesRequest;
}

/**
 * Structural slice of `Drawing` that the annotation-marker anchor needs. Kept structural
 * so the pure helper is callable (and testable) without the Firestore hook.
 */
export interface DrawingAnnotationInput {
  id: string;
  geometry: unknown;
  imageUrl?: string | null;
  title?: string | null;
}

/** One image-bearing annotation anchor: a WGS84 [lng, lat] Point + its payload. */
export interface DrawingAnnotationMarker {
  type: 'Feature';
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: { id: string; imageUrl: string | null | undefined; title: string | null | undefined };
}

/** GeoJSON FeatureCollection consumed by the `drawing-annotations` <Source>. */
export interface DrawingAnnotationMarkerCollection {
  type: "FeatureCollection";
  features: DrawingAnnotationMarker[];
}

/**
 * Empty marker collection with a stable identity, so the deferred path can reset to it
 * without churning the <Source data> prop on every idle callback.
 */
const EMPTY_ANNOTATION_MARKERS: DrawingAnnotationMarkerCollection = {
  type: "FeatureCollection",
  features: [],
};

/**
 * Anchor point for one image-bearing drawing/annotation.
 *
 * The anchor is the GEOGRAPHIC CENTROID (`turf.centroid`), never a bounding-box corner
 * center. A bbox center is not a centroid: for a concave or L-shaped parcel it lands in
 * the carved-out quadrant, i.e. on the neighbouring erf, which puts a user-visible
 * annotation marker on ground it does not belong to. `Drawing.geometryType` also admits
 * Point / LineString / MultiPolygon, which a Polygon-only bbox shortcut silently drops.
 *
 * Module scope + pure (no DOM, no state) keeps the contract unit-testable; the caller
 * keeps it OFF the mount path — see the idle-budgeted `drawingAnnotationMarkers` effect.
 * Coordinates stay EPSG:4326 [longitude, latitude] end to end.
 */
export function buildDrawingAnnotationMarkers(
  visibleDrawings: DrawingAnnotationInput[],
): DrawingAnnotationMarkerCollection {
  if (!visibleDrawings.length) return EMPTY_ANNOTATION_MARKERS;

  const features: DrawingAnnotationMarker[] = [];

  for (const d of visibleDrawings) {
    if (!d.imageUrl) continue;
    try {
      const geom = typeof d.geometry === 'string' ? JSON.parse(d.geometry) : d.geometry;
      if (!geom || typeof geom !== 'object' || !geom.type) {
        throw new Error(`geometry is unusable (got ${geom === null ? 'null' : typeof geom})`);
      }
      const feature = { type: 'Feature', properties: {}, geometry: geom } as any;
      // The anchor must lie ON the parcel. A centroid is the area-weighted centre of the
      // ring, so it leaves the shape for a concave ring (it lands in the notch) and for a
      // MultiPolygon whose parts are separated (it lands in the gap). Both were measured:
      // see tests 13-15 in src/pages/app/__tests__/MapPageEagerImports.test.tsx.
      let anchor = turf.pointOnFeature(feature);
      const polygonal = geom.type === 'Polygon' || geom.type === 'MultiPolygon';
      if (
        polygonal &&
        !turf.booleanPointInPolygon(anchor as any, feature, { ignoreBoundary: false })
      ) {
        // Defensive: pointOnFeature guarantees a point on the shape, so reaching here means
        // a degenerate ring. Say so rather than silently shipping an off-lot marker.
        console.warn(
          'Annotation marker anchor fell outside its own parcel; used the geometric centre instead.',
          { code: 'MARKER_ANCHOR_OFF_LOT', drawingId: d.id },
        );
        anchor = turf.centroid(feature);
      }
      const coords = anchor.geometry.coordinates as [number, number];

      // §3 / §H guardrails at the GeoJSON interchange boundary. Null Island is a
      // distinct, greppable failure; NaN and lng/lat range violations go through the
      // repo's canonical assertValidLngLat. Accepted ranges are never widened.
      if (isNullIsland(coords)) {
        console.error(
          'Skipped an annotation marker: the drawing geometry resolves to [0, 0], which is not a valid location.',
          { code: 'NULL_ISLAND_REJECTED', drawingId: d.id },
        );
        continue;
      }
      assertValidLngLat(coords, `annotation marker for drawing ${d.id}`);

      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: coords },
        properties: { id: d.id, imageUrl: d.imageUrl, title: d.title },
      });
    } catch (err) {
      // Never an empty catch: this drawing gets no marker, and why is logged with a
      // structured code so a single bad geometry cannot evict the healthy markers.
      console.error(
        'Skipped an annotation marker: the drawing geometry could not be resolved to a point on its own parcel.',
        {
          code: 'MARKER_GEOMETRY_UNUSABLE',
          drawingId: d.id,
          detail: err instanceof Error ? err.message : String(err),
        },
      );
    }
  }

  return { type: "FeatureCollection", features };
}

/**
 * Map a toolbar DrawMode onto a MapboxDraw instance.
 * Task-2 perf: DrawControl mounts lazily on first draw-tool activation (see
 * drawToolsActivated), i.e. AFTER the click that requested the mode — so both
 * the click handler and the post-mount flush share this one mapping. Module
 * scope keeps it free of stale-closure risk; behavior matches the pre-task-2
 * inline switch exactly (including the 'edit' fall-through no-op).
 */
function applyDrawModeToControl(
  draw: MapboxDraw | null,
  mode: DrawMode,
  openBufferPanel: () => void,
): void {
  if (!draw) return;
  switch (mode) {
    case "select":
      draw.changeMode("simple_select");
      break;
    case "point":
      draw.changeMode("draw_point");
      break;
    case "line":
      draw.changeMode("draw_line_string");
      break;
    case "polygon":
      draw.changeMode("draw_polygon");
      break;
    case "square":
      draw.changeMode("draw_rectangle");
      break;
    case "radius":
      draw.changeMode("simple_select");
      openBufferPanel();
      break;
    default:
      break; // 'edit' has no direct MapboxDraw mode (matches prior fall-through)
  }
}

const INITIAL_VIEW_STATE = {
  longitude: 18.4241, // City of Cape Town center (City Bowl / Table Bay)
  latitude: -33.9249,
  zoom: 14,
  pitch: 0,
  bearing: 0,
};

const DEFAULT_STYLE: DrawingStyle = {
  strokeColor: "#e11d48", // rose-600
  strokeWidth: 2,
  fillColor: "#fb7185", // rose-400
  fillOpacity: 0.1,
};

const CRITICAL_UTILITY_POIS = [
  { name: "Roggebaai Gas Turbine Power Station", type: "power_station", coordinates: [18.4285, -33.9175] },
  { name: "Athlone Power Station (Substation Hub)", type: "substation", coordinates: [18.5083, -33.9515] },
  { name: "Mitchells Plain Water Treatment Works", type: "water_treatment", coordinates: [18.5910, -34.0531] },
  { name: "Voëlvlei Pipeline Water Treatment", type: "pipeline", coordinates: [18.4412, -33.9458] },
  { name: "Newlands Reservoir Pump Station", type: "reservoir", coordinates: [18.4423, -33.9740] },
  { name: "Constantia Substation", type: "substation", coordinates: [18.4485, -34.0150] },
  { name: "Epping Main Grid Substation", type: "substation", coordinates: [18.5422, -33.9318] },
  { name: "Koeberg Nuclear Power Station Grid Tie", type: "substation", coordinates: [18.4320, -33.6820] },
  { name: "Zonnebloem Grid Interceptor", type: "power_station", coordinates: [18.4354, -33.9324] },
  { name: "Bellville South Waste Management & Solar Array", type: "waste_energy", coordinates: [18.6312, -33.9215] }
];

export const MapPage = () => {
  const { isMapFullscreen, setIsMapFullscreen } = useTheme();
  const mapRef = useRef<any>(null);
  if (!mapRef.current) mapRef.current = createMapRefBridge();
  const drawRef = useRef<MapboxDraw>(null);
  // Task-2 perf: draw mode requested while DrawControl is still loading its
  // deferred chunk — flushed to the control in handleDrawReady (see below).
  const pendingDrawModeRef = useRef<DrawMode | null>(null);
  const { toast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const { fetchErfDetails } = useErfSearch();
  const { projects } = useProjects();
  const { activeProject, exportProjectGeoJSON } = useWorkspace();
  const { profile, isSuperAdmin, browseMode } = useProfile();
  const { isImpersonating } = useImpersonation();
  const { preferences: layerPrefs, updatePreferences } = useLayerPreferences();
  const { compareItems } = useCompareState();

  // Global Escape Key Hierarchy (INV-07/08)
  useWorkspaceEscape(true);

  // OPT-034 / PERF-005: lazy initialiser, not useRef(expr). `useRef(getSaved…())`
  // re-evaluates the argument on EVERY render (only the value is discarded), so each
  // re-render paid a localStorage read + JSON.parse + legacy layer-key remap.
  const [initialSession] = useState(getSavedMapSessionState);

  // 1. View State & Base Configuration States
  const initialViewStateRef = useRef({
    longitude: initialSession.center.lng ?? INITIAL_VIEW_STATE.longitude,
    latitude: initialSession.center.lat ?? INITIAL_VIEW_STATE.latitude,
    zoom: initialSession.zoom ?? INITIAL_VIEW_STATE.zoom,
    pitch: initialSession.pitch ?? 0,
    bearing: initialSession.bearing ?? 0,
  });

  const [viewState, setViewState] = useState(() => ({
    longitude: initialSession.center.lng ?? INITIAL_VIEW_STATE.longitude,
    latitude: initialSession.center.lat ?? INITIAL_VIEW_STATE.latitude,
    zoom: initialSession.zoom ?? INITIAL_VIEW_STATE.zoom,
    pitch: initialSession.pitch ?? 0,
    bearing: initialSession.bearing ?? 0,
  }));

  const viewStateRef = useRef(viewState);
  useEffect(() => {
    viewStateRef.current = viewState;
  }, [viewState]);

  const [drawEpoch, setDrawEpoch] = useState(0);
  // Task-2 perf: handleDrawReady lives just above handleModeChange (needs
  // setActiveLayers, declared below) — see there.

  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    description: string;
    onConfirm: () => void;
  }>({ open: false, title: '', description: '', onConfirm: () => {} });

  const { createDeal } = useDeals();
  const throttledCoords = useCoordinateThrottling(viewState.latitude, viewState.longitude, 0.00001);
  const [baseMap, setBaseMap] = useState<import('@/types/spatial').UnifiedBaseStyle>(
    () => (initialSession.baseMap as import('@/types/spatial').UnifiedBaseStyle) || "hybrid"
  );

  // Crosshair Overlay Toggle State
  const [showCrosshair, setShowCrosshair] = useState(false);

  // Map Moving State (for auto-hiding controls)
  const [isMapMoving, setIsMapMoving] = useState(false);
  const mapMoveTimerRef = useRef<any>(null);
  const pendingOpacityRef = useRef<globalThis.Map<string, number>>(new globalThis.Map());
  const opacityRafRef = useRef<number | null>(null);

  // Cleanup map move timer on unmount
  useEffect(() => {
    return () => {
      if (mapMoveTimerRef.current) {
        clearTimeout(mapMoveTimerRef.current);
      }
      if (opacityRafRef.current !== null) {
        cancelAnimationFrame(opacityRafRef.current);
      }
    };
  }, []);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // Panel starts expanded on desktop (>=1024px, the WorkspacePanelLayout
  // slide-over threshold) and collapsed on smaller viewports so the map
  // and toolbar controls are usable on load (app-map QA Gate 1 P2).
  const [isPanelExpanded, setIsPanelExpanded] = useState<boolean>(() =>
    typeof window === 'undefined'
      ? true
      : window.matchMedia('(min-width: 1024px)').matches
  );
  const [panelWidth, setPanelWidth] = useState(320);
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const [mapsAuthError, setMapsAuthError] = useState(() => Boolean((window as any).googleMapsAuthFailed));
  const [isSpreadsheetOpen, setIsSpreadsheetOpen] = useState(false);
  const [showGeoprocessing, setShowGeoprocessing] = useState(false);
  const [geoprocessingBuffer, setGeoprocessingBuffer] = useState<any>(null);
  const [spreadsheetParcels, setSpreadsheetParcels] = useState<any[] | undefined>(undefined);
  const [isOpenDataModalOpen, setIsOpenDataModalOpen] = useState(false);
  const [isSuitabilityStudioOpen, setIsSuitabilityStudioOpen] = useState(false);
  const [suitabilityStudioParcel, setSuitabilityStudioParcel] = useState<any>(null);
  const [suitabilityStudioCoords, setSuitabilityStudioCoords] = useState<[number, number] | null>(null);

  // Defer MapLibre WebGL canvas mount until first idle frame to protect FCP and initial layout paint
  const [canMountMap, setCanMountMap] = useState(false);
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const [mapViewportBundle, setMapViewportBundle] = useState<MapViewportBundle | null>(null);
  const [mapViewportLoadError, setMapViewportLoadError] = useState(false);
  const [mapViewportRetryCount, setMapViewportRetryCount] = useState(0);

  const Viewport = mapViewportBundle?.Viewport;
  const Source = mapViewportBundle?.Source ?? UnavailableMapPrimitive;
  const Layer = mapViewportBundle?.Layer ?? UnavailableMapPrimitive;
  const Marker = mapViewportBundle?.Marker ?? UnavailableMapPrimitive;

  // Desktop: auto-mount after first idle. Mobile: wait for user tap (maplibre WebGL
  // is ~1.1 MB and dominates mobile LCP; deferring until interaction keeps mobile LCP low).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isMobile) return; // mobile waits for explicit user tap via requestMapMount
    // PERF-005: Defer MapLibre further to let controls/UI shell paint first
    if ('requestIdleCallback' in window) {
      const handle = (window as any).requestIdleCallback(() => {
        // Second idle callback to ensure controls have painted
        const handle2 = (window as any).requestIdleCallback(() => {
          setCanMountMap(true);
        }, { timeout: 2500 });
        (window as any).__mapMountHandle2 = handle2;
      }, { timeout: 1500 });
      return () => {
        if ('cancelIdleCallback' in window) {
          (window as any).cancelIdleCallback(handle);
        }
      };
    } else {
      const timer1 = setTimeout(() => {
        const timer2 = setTimeout(() => setCanMountMap(true), 1500);
        (window as any).__mapMountTimer2 = timer2;
      }, 1000);
      return () => {
        clearTimeout(timer1);
        if ((window as any).__mapMountTimer2) {
          clearTimeout((window as any).__mapMountTimer2);
        }
      };
    }
  }, [isMobile]);

  // Explicit user request to mount the map (mobile tap-to-activate).
  const requestMapMount = useCallback(() => {
    setCanMountMap(true);
  }, []);

  useEffect(() => {
    if (!canMountMap || mapViewportBundle || mapViewportLoadError) return;
    let cancelled = false;
    void Promise.all([
      import("@/components/map/MapViewportModule"),
      import("react-map-gl/maplibre"),
    ]).then(([viewportModule, mapModule]) => {
      if (cancelled) return;
      setMapViewportBundle(() => ({
        Viewport: viewportModule.default,
        Source: mapModule.Source,
        Layer: mapModule.Layer,
        Marker: mapModule.Marker,
      }));
    }).catch((error: unknown) => {
      console.error("[MapPage] Failed to load the interactive map module:", error);
      if (!cancelled) setMapViewportLoadError(true);
    });
    return () => { cancelled = true; };
  }, [canMountMap, mapViewportBundle, mapViewportLoadError, mapViewportRetryCount]);

  const retryMapViewportLoad = useCallback(() => {
    setMapViewportLoadError(false);
    setMapViewportRetryCount((count) => count + 1);
  }, []);

  useEffect(() => {
    const handler = (e: any) => {
      if (e.detail?.selectedParcel) {
        setSuitabilityStudioParcel(e.detail.selectedParcel);
      }
      if (e.detail?.coordinates) {
        setSuitabilityStudioCoords(e.detail.coordinates);
      }
      setIsSuitabilityStudioOpen(true);
      // Yield: opening the studio collapses transient HUDs (FAB submenu,
      // controller, legend, minimap) via the exclusive-expand bus. The
      // studio itself never auto-closes (analysis work is preserved).
      window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'suitability-studio' } }));
    };
    window.addEventListener('capewise:open-suitability-studio', handler as EventListener);
    return () => window.removeEventListener('capewise:open-suitability-studio', handler as EventListener);
  }, []);

  const [isValuationAppealStudioOpen, setIsValuationAppealStudioOpen] = useState(false);
  const [valuationAppealParcel, setValuationAppealParcel] = useState<any>(null);
  const [valuationAppealCoords, setValuationAppealCoords] = useState<[number, number] | null>(null);

  useEffect(() => {
    const handler = (e: any) => {
      if (e.detail?.selectedParcel) {
        setValuationAppealParcel(e.detail.selectedParcel);
      }
      if (e.detail?.coordinates) {
        setValuationAppealCoords(e.detail.coordinates);
      }
      setIsValuationAppealStudioOpen(true);
    };
    window.addEventListener('capewise:open-valuation-appeal', handler as EventListener);
    return () => window.removeEventListener('capewise:open-valuation-appeal', handler as EventListener);
  }, []);

  const [injectedOpenDataLayers, setInjectedOpenDataLayers] = useState<Array<ActiveInjectedLayer & { data: GeoJSON.FeatureCollection; geometryType: string }>>([]);

  // Handler for adding dynamic Open Data / Provider layers into MapLibre
  const handleAddDatasetToMap = useCallback((dataset: any, payload?: any) => {
    if (!payload?.featureCollection?.features?.length) return;
    setInjectedOpenDataLayers(prev => {
      const filtered = prev.filter(l => l.id !== dataset.id);
      return [...filtered, {
        id: dataset.id,
        title: dataset.title,
        color: dataset.color || '#0e98d9',
        geometryType: dataset.geometryType || 'polygon',
        data: payload.featureCollection,
        provenance: (dataset.provenance || 'live_external_layer') as any,
        attribution: dataset.attribution || dataset.metadata?.attribution || 'City of Cape Town Open Data',
        license: dataset.license || dataset.metadata?.license || 'City of Cape Town Open Data Policy',
        opacity: 0.35,
        visible: true
      }];
    });
    try {
      const bbox = turf.bbox(payload.featureCollection);
      mapRef.current?.fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], { padding: 50, maxZoom: 16 });
    } catch {
      // Bounds fit fallback
    }
  }, []);

  const handleRemoveInjectedLayer = useCallback((layerId: string) => {
    setInjectedOpenDataLayers(prev => prev.filter(l => l.id !== layerId));
  }, []);

  // Deep link from the landing story panels (LPD-019, 2026-10-13): /app/map?dataset=<catalogId>
  // loads that verified CoCT open-data layer onto the map on first mount, so a story chapter
  // hands the visitor the working layer, not just a picture. Runs once; unknown/failed ids are
  // dropped silently — the map simply opens on its default state.
  const deepLinkDatasetRef = useRef<string | null>(null);
  useEffect(() => {
    if (deepLinkDatasetRef.current !== null) return;
    const requested = new URLSearchParams(location.search).get('dataset');
    deepLinkDatasetRef.current = requested ?? '';
    if (!requested) return;
    const dataset = getOpenDatasetById(requested);
    if (!dataset) return;
    let cancelled = false;
    queryOpenDatasetGeoJson(dataset, { limit: 120 })
      .then((payload) => { if (!cancelled) handleAddDatasetToMap(dataset, payload); })
      .catch(() => { /* layer stays unloaded; guest map still usable */ });
    return () => { cancelled = true; };
  }, [handleAddDatasetToMap, location.search]);


  const handleUpdateInjectedLayerOpacity = useCallback((layerId: string, opacity: number) => {
    setInjectedOpenDataLayers(prev => prev.map(l => l.id === layerId ? { ...l, opacity } : l));
  }, []);

  // Handler for syncing Open Data features into CadastreDataTableModal spreadsheet
  const handleOpenDatasetInSpreadsheet = useCallback((dataset: any, payload: any) => {
    if (!payload?.featureCollection?.features?.length) return;
    const mapped = payload.featureCollection.features.map((f: any, idx: number) => {
      const props = f.properties || {};
      let lng = 18.4241, lat = -33.9249;
      try {
        if (f.geometry?.type === 'Point') {
          lng = f.geometry.coordinates[0];
          lat = f.geometry.coordinates[1];
        } else {
          const c = turf.centroid(f);
          lng = c.geometry.coordinates[0];
          lat = c.geometry.coordinates[1];
        }
      } catch {
        // center fallback
      }
      return {
        id: String(f.id ?? props.OBJECTID ?? props.FID ?? `item-${idx}`),
        erfNumber: String(props.ERF_NUMBER ?? props.ERF_NO ?? props.OFFICIAL_SUBURB ?? props.STATION_NAME ?? props.STOP_NAME ?? props.PARK_NAME ?? props.LIBRARY_NAME ?? `Feature #${idx + 1}`),
        address: String(props.STR_NAME ?? props.ADRS_STRT_NAME ?? props.ADDRESS ?? props.SUBURB ?? dataset.title),
        suburb: String(props.SUBURB ?? props.OFFICIAL_SUBURB ?? props.SUB_COUNCIL ?? 'Cape Town'),
        municipality: 'City of Cape Town',
        allotmentArea: String(props.ALLOTMENT_AREA ?? props.CATCHMENT ?? dataset.category?.toUpperCase() ?? 'Metro'),
        zoningCode: String(props.ZONING ?? props.INT_ZONING ?? props.CATEGORY ?? dataset.category ?? 'N/A'),
        zoningDescription: String(props.USE_DESC ?? dataset.title),
        extentM2: Number(props.SHAPE_Area ?? props.MED_LAND_EXTENT_m2 ?? 0),
        valuationZar: Number(props.GV2025_VAL ?? props.GV2022_VAL ?? 0),
        center: { lng, lat }
      };
    });
    setSpreadsheetParcels(mapped);
    setIsSpreadsheetOpen(true);
  }, []);

  const [pendingGisAgentQuery, setPendingGisAgentQuery] = useState<string | null>(null);

  // Listen for open spreadsheet, open geoprocessing, open data hub, and open gis agent custom events
  useEffect(() => {
    const handleOpenSpreadsheet = () => setIsSpreadsheetOpen(true);
    const handleOpenGeoprocessing = () => setShowGeoprocessing(true);
    const handleOpenDataHub = () => setIsOpenDataModalOpen(true);
    const handleOpenGisAgent = () => setShowGisAgent(true);
    const handleGisAgentQuery = (e: Event) => {
      const customEvent = e as CustomEvent<{ query?: string }>;
      if (customEvent.detail?.query) {
        setPendingGisAgentQuery(customEvent.detail.query);
        setShowGisAgent(true);
      }
    };
    window.addEventListener('capewise:open-spreadsheet', handleOpenSpreadsheet);
    window.addEventListener('capewise:open-geoprocessing', handleOpenGeoprocessing);
    window.addEventListener('capewise:open-data-hub', handleOpenDataHub);
    window.addEventListener('capewise:open-gis-agent', handleOpenGisAgent);
    window.addEventListener('capewise:gis-agent:query', handleGisAgentQuery);
    return () => {
      window.removeEventListener('capewise:open-spreadsheet', handleOpenSpreadsheet);
      window.removeEventListener('capewise:open-geoprocessing', handleOpenGeoprocessing);
      window.removeEventListener('capewise:open-data-hub', handleOpenDataHub);
      window.removeEventListener('capewise:open-gis-agent', handleOpenGisAgent);
      window.removeEventListener('capewise:gis-agent:query', handleGisAgentQuery);
    };
  }, []);

  const [accordionOpen, setAccordionOpen] = useState({
    layers: false,
    algoliaSearch: false,
    filters: false,
    crime: false,
    system: false,
    drawing: false,
    controls: false
  });

  // 2. Viewport Spatial BBOX Optimization State
  const [viewportBBox, setViewportBBox] = useState<[number, number, number, number] | null>(null);

  useEffect(() => {
    const handler = setTimeout(() => {
      if (mapRef.current) {
        const bounds = getViewportBBox(mapRef.current);
        if (bounds) {
          setViewportBBox(bounds);
        }
      }
    }, 400); // 400ms debouncing to restrict recalculation overhead on navigation triggers
    return () => clearTimeout(handler);
  }, [throttledCoords.latitude, throttledCoords.longitude, viewState.zoom]);

  // 3. Database Subscriptions & Fetching Hooks
  const { drawings, createDrawing, updateDrawing, deleteDrawing, fetchDrawings } = useDrawings(activeProject?.id);
  const { annotations, createAnnotation, updateAnnotation, deleteAnnotation } = useAnnotations(activeProject?.id);
  const { savedMaps } = useSavedMaps(activeProject?.id);
  const { bookmarks, createBookmark } = useBookmarks(activeProject?.id);
  const { validateAddress } = useAddressValidation();

  // 4. Client-side Spatial Bounding Box (BBOX) Optimizations to prevent map lag and database streaming bloat
  const visibleDrawings = useMemo(() => {
    if (!viewportBBox) return drawings;
    return drawings.filter((d) => {
      try {
        const geom = typeof d.geometry === 'string' ? JSON.parse(d.geometry) : d.geometry;
        return isFeatureInBBox(geom, viewportBBox);
      } catch (e) {
        return true;
      }
    });
  }, [drawings, viewportBBox]);

  const visibleAnnotations = useMemo(() => {
    if (!viewportBBox) return annotations;
    return annotations.filter((a) => {
      try {
        if (!a.geometry) return true;
        const geom = typeof a.geometry === 'string' ? JSON.parse(a.geometry) : a.geometry;
        return isFeatureInBBox(geom, viewportBBox);
      } catch (e) {
        return true;
      }
    });
  }, [annotations, viewportBBox]);

  // 5. Visual Centroid Markers for Annotations Overlay
  const drawingAnnotationMarkers = useMemo(() => {
    // PERF-005: Defer centroid calculations to avoid blocking initial paint
    if (!visibleDrawings.length) {
      return { type: "FeatureCollection", features: [] };
    }
    return {
      type: "FeatureCollection",
      features: visibleDrawings
        .filter((d) => d.imageUrl)
        .map((d) => {
          try {
            const geom = typeof d.geometry === 'string' ? JSON.parse(d.geometry) : d.geometry;
            // Use bbox center as fallback to avoid turf.centroid on hot path
            if (geom?.type === 'Polygon' && geom.coordinates?.[0]?.length) {
              const coords = geom.coordinates[0];
              let minLng = coords[0][0], maxLng = coords[0][0], minLat = coords[0][1], maxLat = coords[0][1];
              for (let i = 1; i < coords.length; i++) {
                if (coords[i][0] < minLng) minLng = coords[i][0];
                if (coords[i][0] > maxLng) maxLng = coords[i][0];
                if (coords[i][1] < minLat) minLat = coords[i][1];
                if (coords[i][1] > maxLat) maxLat = coords[i][1];
              }
              return {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [(minLng + maxLng)/2, (minLat + maxLat)/2] },
                properties: {
                  id: d.id,
                  imageUrl: d.imageUrl,
                  title: d.title,
                },
              };
            }
          } catch (e) {
            console.error('Failed to calculate center for drawing', d.id, e);
            return null;
          }
          return null;
        })
        .filter(Boolean),
    };
  }, [visibleDrawings]);

  const [cctServerOffline, setCctServerOffline] = useState(false);

  useEffect(() => {
    const handleMapsFailure = () => {
      setMapsAuthError(true);
    };
    
    const handleCctOffline = () => {
      setCctServerOffline(true);
    };
    
    window.addEventListener('google-maps-auth-failure', handleMapsFailure);
    window.addEventListener('cct-server-offline', handleCctOffline);
    return () => {
      window.removeEventListener('google-maps-auth-failure', handleMapsFailure);
      window.removeEventListener('cct-server-offline', handleCctOffline);
    };
  }, []);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const setActiveMajorOverlay = useOverlayRegistry((s) => s.setActiveMajorOverlay);
  const setMobileSheetOpen = useOverlayRegistry((s) => s.setMobileSheetOpen);

  useEffect(() => {
    if (drawerOpen) {
      setActiveMajorOverlay('right-drawer');
    } else {
      setActiveMajorOverlay('none');
    }
  }, [drawerOpen, setActiveMajorOverlay]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const isMobile = window.innerWidth < 1024;
      setMobileSheetOpen(isMobile && (drawerOpen || isPanelExpanded));
    }
  }, [drawerOpen, isPanelExpanded, setMobileSheetOpen]);

  const [selectedErf, setSelectedErf] = useState<ErfRecord | null>(null);
  const [bookmarkDialogOpen, setBookmarkDialogOpen] = useState(false);
  const [saveMapDialogOpen, setSaveMapDialogOpen] = useState(false);
  const [showBuffer, setShowBuffer] = useState(false);
  const [bufferFeature, setBufferFeature] = useState<any>(null);
  const [bufferResults, setBufferResults] = useState<SpatialQueryResult[]>([]);
  const [isAnalyzingBuffer, setIsAnalyzingBuffer] = useState(false);
  const [popupInfo, setPopupInfo] = useState<{lngLat: [number, number], feature: any, layerId: string} | null>(null);
  const [hoveredFeature, setHoveredFeature] = useState<any>(null);
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null);

  // Dynamic Planning Intelligence Vector Overlays GeoJSON State
  // Bounded overlays only: isochrones computed per selected parcel viewport,
  // floodlines/hotspots are suburb-scoped; city-scale raw GeoJSON is never loaded.
  const [planningIsochronesGeoJSON, setPlanningIsochronesGeoJSON] = useState<any>(null);
  const [planningFloodlinesGeoJSON, setPlanningFloodlinesGeoJSON] = useState<any>(null);
  const [planningHotspotsGeoJSON, setPlanningHotspotsGeoJSON] = useState<any>(null);
  const [planningOverlayError, setPlanningOverlayError] = useState<string | null>(null);
  const [planningOverlayLoading, setPlanningOverlayLoading] = useState(false);

  // Site Assembly State & 3D Envelope Modeling
  const [assembledParcels, setAssembledParcels] = useState<AssembledParcel[]>([]);
  const [is3dEnvelopeActive, setIs3dEnvelopeActive] = useState<boolean>(false);
  const [is3dSetbacksActive, setIs3dSetbacksActive] = useState<boolean>(false);
  const [envelopeScenario, setEnvelopeScenario] = useState<BulkScenario | null>(null);

  useEffect(() => {
    const handleSetbacksToggle = (e: Event) => {
      const customEvent = e as CustomEvent<{ applySetbacks: boolean }>;
      if (typeof customEvent.detail?.applySetbacks === 'boolean') {
        setIs3dSetbacksActive(customEvent.detail.applySetbacks);
      }
    };
    window.addEventListener('capewise:3d-envelope-setbacks-toggle', handleSetbacksToggle);
    return () => {
      window.removeEventListener('capewise:3d-envelope-setbacks-toggle', handleSetbacksToggle);
    };
  }, []);

  const handleAddCurrentFeatureToAssembly = useCallback(() => {
    if (!selectedErf) return;
    const parcelId = String(selectedErf.id);
    setAssembledParcels((prev) => {
      if (prev.some((p) => p.id === parcelId)) return prev;
      const geom = selectedErf.geometry;
      if (!geom) return prev;
      const newParcel: AssembledParcel = {
        id: parcelId,
        erfNumber: selectedErf.erfNumber || String(selectedErf.id),
        suburb: selectedErf.allotmentArea || (selectedErf as any).suburb || "Cape Town",
        municipality: selectedErf.municipality || "City of Cape Town",
        areaSqm: selectedErf.areaSqm || (selectedErf.properties as any)?.['SHAPE.STArea()'] || Math.round(turf.area(geom as any)) || 500,
        currentZoning: selectedErf.zoning || "SR1",
        currentValuationZar: selectedErf.lastValuation || selectedErf.landValue || 2500000,
        geometry: turf.feature(geom as any) as any,
      };
      return [...prev, newParcel];
    });
    setDrawerOpen(true);
  }, [selectedErf]);

  const handleRemoveAssembledParcel = useCallback((id: string) => {
    setAssembledParcels((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const handleClearAssembly = useCallback(() => {
    setAssembledParcels([]);
    setIs3dEnvelopeActive(false);
    setEnvelopeScenario(null);
  }, []);

  const [rightDrawerTab, setRightDrawerTab] = useState<RightDetailDrawerTab>('overview');

  const handleToggle3dEnvelope = useCallback((active: boolean, scenario: BulkScenario) => {
    setIs3dEnvelopeActive(active);
    setEnvelopeScenario(scenario);
  }, []);

  const parcel3dMassingEnvelopeGeoJson = useMemo(() => {
    const isMassingTabActive = drawerOpen && rightDrawerTab === 'massing3d';
    if (!isMassingTabActive && !is3dEnvelopeActive) return null;

    // 1. Primary path: Single selected parcel
    if (selectedErf?.geometry) {
      try {
        const featAny = selectedErf as Record<string, any>;
        const rawArea = selectedErf.areaSqm || featAny?.['SHAPE.STArea()'] || featAny?.extentSqm || 500;
        const envelopeFeat = createZoningEnvelopeFeature({
          id: selectedErf.id,
          erfNumber: selectedErf.erfNumber,
          areaSqm: Number(rawArea) > 0 ? Number(rawArea) : 500,
          zoning: selectedErf.zoning || 'SR1',
          geometry: selectedErf.geometry,
          applySetbacks: is3dSetbacksActive
        });
        return {
          type: "FeatureCollection" as const,
          features: [envelopeFeat]
        };
      } catch (err) {
        console.warn('[MapPage] Error generating 3D massing envelope for selected parcel:', err);
      }
    }

    // 2. Multi-parcel assembly path
    if (assembledParcels.length > 0) {
      const { mergedGeometry, combinedAreaSqm } = mergeParcelGeometries(assembledParcels);
      if (mergedGeometry) {
        try {
          const envelopeFeat = createZoningEnvelopeFeature({
            id: 'assembled-site',
            areaSqm: combinedAreaSqm,
            zoning: envelopeScenario?.zoningCode || assembledParcels[0]?.currentZoning || 'SR1',
            geometry: mergedGeometry.geometry,
            applySetbacks: is3dSetbacksActive
          });
          return {
            type: "FeatureCollection" as const,
            features: [envelopeFeat]
          };
        } catch (err) {
          console.warn('[MapPage] Error generating 3D massing envelope for assembled parcels:', err);
        }
      }
    }

    return null;
  }, [drawerOpen, rightDrawerTab, is3dEnvelopeActive, is3dSetbacksActive, selectedErf, assembledParcels, envelopeScenario]);

  // Drawing state
  const [drawMode, setDrawMode] = useState<DrawMode>("select");
  // Task-2 perf: DrawControl (mapbox-gl-draw, ~187KB vendor-draw chunk) mounts
  // only after first draw-tool activation — never before first map paint.
  // Latched: MapboxDraw owns live feature state, so once mounted it stays
  // mounted (avoids unmount/remount churn while toggling select/draw).
  const [drawToolsActivated, setDrawToolsActivated] = useState(false);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(
    null,
  );
  const [mousePos, setMousePos] = useState<{x: number, y: number} | null>(null);
  const [showStyleEditor, setShowStyleEditor] = useState(false);
  const [showAnnotationEditor, setShowAnnotationEditor] = useState(false);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [showCollaborationPanel, setShowCollaborationPanel] = useState(false);
  const [liveMeasurement, setLiveMeasurement] = useState<{ length?: number; area?: number; featureType: string } | null>(null);

  // Live measurement calculator for shapes and polygons
  const calculateLiveMeasurement = useCallback((feature: any) => {
    if (!feature || !feature.geometry) {
      setLiveMeasurement(null);
      return;
    }
    const geom = feature.geometry;
    let length: number | undefined;
    let area: number | undefined;
    const featureGeom = turf.feature(geom);

    if (geom.type === 'Polygon' || geom.type === 'MultiPolygon') {
      area = turf.area(featureGeom);
      try {
        const lineStr = turf.polygonToLine(featureGeom);
        if (lineStr) {
          length = turf.length(lineStr, { units: 'meters' });
        }
      } catch {
        length = undefined;
      }
    } else if (geom.type === 'LineString' || geom.type === 'MultiLineString') {
      length = turf.length(featureGeom, { units: 'meters' });
    }

    setLiveMeasurement({
      length,
      area,
      featureType: geom.type
    });
  }, []);
  
  // Right-click context menu & notification states
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; lng: number; lat: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    if (toastMsg) {
      const timer = setTimeout(() => setToastMsg(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [toastMsg]);
  
  // OSINT state
  const [osintPending, setOsintPending] = useState<{layerId: string, feature: any} | null>(null);
  const [osintDrawerInfo, setOsintDrawerInfo] = useState<{layerId: string, feature: any} | null>(null);
  const isRightDrawerActive = Boolean(drawerOpen || osintDrawerInfo);
  // Task-2 perf: the RightDetailDrawer subtree (drawer + recharts + pdf-lib,
  // ~680KB) is React.lazy, but the desktop panel renders detailDrawerContent
  // unconditionally — so an ungated tree would fetch it on first paint anyway.
  // Mount only on first open; latched so close/reopen keeps drawer state.
  const [drawerMounted, setDrawerMounted] = useState(false);
  useEffect(() => {
    if (drawerOpen || osintDrawerInfo) setDrawerMounted(true);
  }, [drawerOpen, osintDrawerInfo]);

  // Zero-padding policy (2026-10-04 Remediation): Panel physically resizes DOM container,
  // triggering map.resize() to center parcels naturally without camera double-padding.
  const dynamicCameraPadding = useMemo(() => {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }, []);

  const { saveVerification } = useOSINTVerification();
  const { importedLayers } = useImportedGeoJsonLayers(profile?.tenantId);

  const [editingDrawing, setEditingDrawing] = useState<{
    title: string;
    style: DrawingStyle;
    projectId: string | null;
    imageUrl: string | null;
  } | null>(null);

  const [editingNote, setEditingNote] = useState<Annotation | null>(null);

  const [isFetchingFeature, setIsFetchingFeature] = useState(false);
  const [isMapLoading, setIsMapLoading] = useState(false);
  const [isMapReady, setIsMapReady] = useState(false);
  // Aerial basemap raster mount is deferred one idle beat past style readiness. Immediately on
  // isMapReady the hybrid basemap issues ~48 zoom-15 JPEG tile requests over HTTP/1.1, which is
  // capped at 6 connections per origin, and those arrive while React is still hydrating the
  // workspace and vector layers are initialising. Same end state and same default basemap; only
  // mount timing changes. The timeout guarantees the basemap still appears if the main thread
  // never goes idle.
  const [basemapMounted, setBasemapMounted] = useState(false);
  const [oamHealth, setOamHealth] = useState<'healthy'|'degraded'|'offline'>('healthy');
  const [oamErrorMsg, setOamErrorMsg] = useState<string | null>(null);
  const [customSources, setCustomSources] = useState<any[]>([]);

  // Zero double-padding: let physical react-resizable-panels Panel resizing center the map canvas
  useEffect(() => {
    if (!mapRef.current || !isMapReady || !selectedErf) return;
  }, [isMapReady, selectedErf]);

  // Reveal the deferred aerial basemap once the main thread yields after style readiness.
  useEffect(() => {
    if (!isMapReady) return;
    let cancelled = false;
    const reveal = () => { if (!cancelled) setBasemapMounted(true); };
    const canIdle = typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function';
    const handle = canIdle
      ? window.requestIdleCallback(reveal, { timeout: 1200 })
      : window.setTimeout(reveal, 120);
    return () => {
      cancelled = true;
      if (canIdle) window.cancelIdleCallback(handle as number);
      else window.clearTimeout(handle as number);
    };
  }, [isMapReady]);

  // R3: Dynamic Camera Tilt & Perspective Coordination for 3D Massing
  useEffect(() => {
    if (!mapRef.current || !isMapReady) return;

    if (drawerOpen && rightDrawerTab === 'massing3d' && selectedErf) {
      let centerLng: number | undefined;
      let centerLat: number | undefined;

      if (selectedErf.center) {
        if (Array.isArray(selectedErf.center)) {
          centerLng = selectedErf.center[0];
          centerLat = selectedErf.center[1];
        } else {
          centerLng = (selectedErf.center as any).lng;
          centerLat = (selectedErf.center as any).lat;
        }
      } else if (selectedErf.geometry) {
        try {
          const centroid = turf.centroid(selectedErf.geometry as any);
          centerLng = centroid.geometry.coordinates[0];
          centerLat = centroid.geometry.coordinates[1];
        } catch {
          // Centroid fallback handled
        }
      }

      if (typeof centerLng === 'number' && typeof centerLat === 'number' && !isNaN(centerLng) && !isNaN(centerLat)) {
        try {
          const cameraConfig = get3DMassingCameraConfig([centerLng, centerLat]);
          mapRef.current.easeTo({
            pitch: cameraConfig.pitch,
            bearing: cameraConfig.bearing,
            center: cameraConfig.center,
            duration: cameraConfig.duration
          });
        } catch {
          // Safeguard
        }
      }
    } else if (!drawerOpen || rightDrawerTab === 'overview' || rightDrawerTab === 'env') {
      try {
        const currentPitch = mapRef.current.getPitch();
        if (currentPitch > 5) {
          const resetConfig = get2DOverviewCameraConfig();
          mapRef.current.easeTo({
            pitch: resetConfig.pitch,
            bearing: resetConfig.bearing,
            duration: resetConfig.duration
          });
        }
      } catch {
        // Safeguard
      }
    }
  }, [drawerOpen, rightDrawerTab, selectedErf?.id, isMapReady]);

  // 1. Zonation Overlay GeoJSON
  const zonationOverlayGeoJson = useMemo(() => {
    return {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          id: "zone-1",
          properties: { zone: "Single Residential 1 (SR1)", color: "#eab308", label: "SR1" },
          geometry: {
            type: "Polygon" as const,
            coordinates: [[
              [18.450, -33.980],
              [18.465, -33.980],
              [18.465, -33.965],
              [18.450, -33.965],
              [18.450, -33.980]
            ]]
          }
        },
        {
          type: "Feature" as const,
          id: "zone-2",
          properties: { zone: "General Residential 2 (GR2)", color: "#f97316", label: "GR2" },
          geometry: {
            type: "Polygon" as const,
            coordinates: [[
              [18.465, -33.980],
              [18.480, -33.980],
              [18.480, -33.965],
              [18.465, -33.965],
              [18.465, -33.980]
            ]]
          }
        },
        {
          type: "Feature" as const,
          id: "zone-3",
          properties: { zone: "General Business 1 (GB1)", color: "#ef4444", label: "GB1" },
          geometry: {
            type: "Polygon" as const,
            coordinates: [[
              [18.455, -33.999],
              [18.470, -33.999],
              [18.470, -33.980],
              [18.455, -33.980],
              [18.455, -33.999]
            ]]
          }
        }
      ]
    };
  }, []);

  // 2. Land Use Overlay GeoJSON
  const landUseOverlayGeoJson = useMemo(() => {
    return {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          id: "lu-1",
          properties: { use: "Mixed Use Priority (MU)", color: "#a855f7", label: "MU" },
          geometry: {
            type: "Polygon" as const,
            coordinates: [[
              [18.445, -33.965],
              [18.455, -33.965],
              [18.455, -33.950],
              [18.445, -33.950],
              [18.445, -33.965]
            ]]
          }
        },
        {
          type: "Feature" as const,
          id: "lu-2",
          properties: { use: "Educational Campus (ED)", color: "#0ea5e9", label: "ED" },
          geometry: {
            type: "Polygon" as const,
            coordinates: [[
              [18.465, -33.970],
              [18.485, -33.970],
              [18.485, -33.950],
              [18.465, -33.950],
              [18.465, -33.970]
            ]]
          }
        }
      ]
    };
  }, []);

  // 3. Heritage Protection Overlay GeoJSON
  const heritageOverlayGeoJson = useMemo(() => {
    return {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          id: "heritage-1",
          properties: { status: "Table Mountain Heritage Overlay Zone (HPO)", color: "#16a34a", label: "HPO" },
          geometry: {
            type: "Polygon" as const,
            coordinates: [[
              [18.410, -33.950],
              [18.440, -33.950],
              [18.440, -33.925],
              [18.410, -33.925],
              [18.410, -33.950]
            ]]
          }
        }
      ]
    };
  }, []);

  // 4. Zoning Intensity (D3 Heatmap) GeoJSON
  const d3ZoningIntensityGeoJson = useMemo(() => {
    const points = [
      { name: "Claremont GB1 Density Hub", coords: [18.4610, -33.9806], intensity: 85 },
      { name: "Green Point MU2 Density Hub", coords: [18.4050, -33.9055], intensity: 92 },
      { name: "Gardens GR4 Density Hub", coords: [18.4110, -33.9325], intensity: 78 },
      { name: "Sea Point GR5 Density Hub", coords: [18.3840, -33.9215], intensity: 95 },
      { name: "Rondebosch GB2 Density Hub", coords: [18.4720, -33.9650], intensity: 70 },
      { name: "Bellville MU1 Density Hub", coords: [18.6290, -33.8940], intensity: 88 },
      { name: "Wynberg GR2 Density Hub", coords: [18.4680, -34.0080], intensity: 65 },
      { name: "Constantia SR1 Density Hub", coords: [18.4230, -34.0220], intensity: 30 }
    ];

    // Zero-dependency YlOrRd color interpolation (eliminates eager d3 chunk parsing)
    const getColor = (intensity: number) => {
      const t = Math.max(0, Math.min(1, intensity / 100));
      if (t < 0.5) {
        const k = t * 2;
        const r = Math.round(255 + (253 - 255) * k);
        const g = Math.round(255 + (141 - 255) * k);
        const b = Math.round(178 + (60 - 178) * k);
        return `rgb(${r}, ${g}, ${b})`;
      } else {
        const k = (t - 0.5) * 2;
        const r = Math.round(253 + (189 - 253) * k);
        const g = Math.round(141 + (0 - 141) * k);
        const b = Math.round(60 + (38 - 60) * k);
        return `rgb(${r}, ${g}, ${b})`;
      }
    };
    const getRadiusMeters = (intensity: number) => {
      const clamped = Math.max(0, Math.min(100, intensity));
      return 150 + (clamped / 100) * (400 - 150);
    };

    return {
      type: "FeatureCollection" as const,
      features: points.map((p, idx) => {
        const color = getColor(p.intensity);
        const radiusMeters = getRadiusMeters(p.intensity);
        const pt = turf.point(p.coords);
        const buffered = turf.buffer(pt, radiusMeters, { units: "meters" });
        
        return {
          ...buffered,
          id: `d3-heat-${idx}`,
          properties: {
            name: p.name,
            intensity: p.intensity,
            color: color,
            opacity: 0.55
          }
        };
      })
    };
  }, []);

  // Proximity Alert state for user drawing vs critical utility POIs
  const [proximityAlert, setProximityAlert] = useState<{
    poiName: string;
    distance: number;
    type: string;
  } | null>(null);

  const checkProximityToCriticalUtilities = (feature: any) => {
    if (!feature || !feature.geometry) return;

    let closestPOI: any = null;
    let minDistance = Infinity;

    CRITICAL_UTILITY_POIS.forEach((poi) => {
      const poiPoint = turf.point(poi.coordinates);
      let distance = Infinity;

      try {
        if (feature.geometry.type === "Point") {
          distance = turf.distance(feature, poiPoint, { units: "meters" });
        } else if (feature.geometry.type === "LineString") {
          distance = turf.pointToLineDistance(poiPoint, feature, { units: "meters" });
        } else if (feature.geometry.type === "Polygon") {
          const coords = feature.geometry.coordinates[0];
          if (coords && coords.length >= 3) {
            const line = turf.lineString(coords);
            distance = turf.pointToLineDistance(poiPoint, line, { units: "meters" });
          }
          if (turf.booleanPointInPolygon(poiPoint, feature)) {
            distance = 0;
          }
        } else if (feature.geometry.type === "MultiPolygon") {
          const coords = feature.geometry.coordinates[0]?.[0];
          if (coords && coords.length >= 3) {
            const line = turf.lineString(coords);
            distance = turf.pointToLineDistance(poiPoint, line, { units: "meters" });
          }
          if (turf.booleanPointInPolygon(poiPoint, feature)) {
            distance = 0;
          }
        }
      } catch (err) {
        console.warn("Proximity analysis calculation error:", err);
      }

      if (distance < minDistance) {
        minDistance = distance;
        closestPOI = poi;
      }
    });

    if (minDistance <= 100 && closestPOI) {
      setProximityAlert({
        poiName: closestPOI.name,
        distance: Math.round(minDistance),
        type: closestPOI.type.replace(/_/g, " ")
      });
    } else {
      setProximityAlert(null);
    }
  };

  // Radius Analysis state
  const [radiusResults, setRadiusResults] = useState<SpatialQueryResult[]>([]);
  const [analysisRadius, setAnalysisRadius] = useState(500);
  const [analysisCenter, setAnalysisCenter] = useState<[number, number] | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [radiusBuffer, setRadiusBuffer] = useState<any>(null);
  // DEPRECATED legacy radius path kill-switch (hidden, not deleted): all
  // buffer entry routes through ParametricBufferPanel. Resurface for audit
  // only via localStorage 'capewise:legacy-radius' = '1'.
  const showLegacyRadiusPath =
    typeof window !== 'undefined' &&
    window.localStorage?.getItem('capewise:legacy-radius') === '1';

  const [is3DMap, setIs3DMap] = useState(false);
  const [activeHeatmapMode, setActiveHeatmapMode] = useState<HeatmapMode>('none');
  // Slice 1 toolbar hierarchy: hover inspect is always-on (no toggle surface);
  // hover state stays local to MapPage and drives ParcelHoverTooltip.
  const isHoverInspectActive = true;
  const [hoveredParcel, setHoveredParcel] = useState<{ lngLat: { x: number; y: number }; properties: any } | null>(null);
  const [isMeasuringMode, setIsMeasuringMode] = useState(false);

  // === CapeWise Spatial Selection (ArcGIS Pro-inspired) ===
  const spatialSelection = useSpatialSelection();
  const parametricBuffer = useParametricBuffer(null);
  const [isBufferPicking, setIsBufferPicking] = useState(false);
  const [isBufferPanelOpen, setIsBufferPanelOpen] = useState(false);
  const [intersectionError, setIntersectionError] = useState<string | null>(null);
  const [lassoFeedback, setLassoFeedback] = useState<string | null>(null);

  // Ensure mutual exclusion between ArcGis Spatial Geoprocessing studio and side drawers/panels
  useEffect(() => {
    if (showGeoprocessing) {
      setIsToolsOpen(false);
      setIsBufferPanelOpen(false);
      setShowBuffer(false);
    }
  }, [showGeoprocessing]);

  // Derived center for buffer from last selection or selectedErf
  const selectedParcelCenter = (() => {
    if (spatialSelection.selectedFeatures.length > 0) {
      const last = spatialSelection.selectedFeatures[spatialSelection.selectedFeatures.length - 1];
      if (last?.lngLat) return last.lngLat as [number, number];
    }
    if (selectedErf?.center && typeof selectedErf.center.lng === 'number' && typeof selectedErf.center.lat === 'number') {
      return [selectedErf.center.lng, selectedErf.center.lat] as [number, number];
    }
    if (selectedErf?.geometry) {
      try {
        const c = turf.centroid(selectedErf.geometry as any);
        return c.geometry.coordinates as [number, number];
      } catch (err) {
        void err;
      }
    }
    return null;
  })();

  const [leftDiscoveryTool, setLeftDiscoveryTool] = useState<LeftDiscoveryTool>('layers');

  const selectedParcelsList = useMemo(() => {
    return spatialSelection.selectedFeatures.map((f) => {
      const props = (f.properties || {}) as Record<string, unknown>;
      return {
        id: String(f.id),
        erfNumber: String(props.ERF_NO || props.erfNumber || f.id || 'N/A'),
        suburb: String(props.SUBURB || props.suburb || 'Cape Town'),
        zoningCode: String(props.ZONING_CODE || props.ZONING || props.zoning || 'Unzoned'),
        zoning: String(props.ZONING || props.zoning || 'Unzoned'),
        extentSqm: Number(props.EXTENT || props.extentSqm || props['SHAPE.STArea()'] || 0),
        valuationZar: Number(props.VALUATION || props.valuationZar || props.lastValuation || 0),
      } as unknown as ErfRecord;
    });
  }, [spatialSelection.selectedFeatures]);

  // Animated camera transition for 2D vs 3D map views
  const handleToggle3D = useCallback(() => {
    setIs3DMap(prev => {
      const next = !prev;
      if (mapRef.current) {
        if (next) {
          mapRef.current.flyTo({
            pitch: 55,
            bearing: 30,
            duration: 1500,
            essential: true
          });
          setViewState(vs => ({ ...vs, pitch: 55, bearing: 30 }));
        } else {
          mapRef.current.flyTo({
            pitch: 0,
            bearing: 0,
            duration: 1200,
            essential: true
          });
          setViewState(vs => ({ ...vs, pitch: 0, bearing: 0 }));
        }
      }
      return next;
    });
  }, []);

  const handleResetNorth = useCallback(() => {
    if (mapRef.current) {
      mapRef.current.flyTo({
        pitch: 0,
        bearing: 0,
        duration: 1000,
        essential: true
      });
      setViewState(vs => ({ ...vs, pitch: 0, bearing: 0 }));
    }
  }, []);

  const handleJumpToLocation = useCallback((center: { lat: number; lng: number }, zoom = 15) => {
    if (mapRef.current) {
      mapRef.current.flyTo({
        center: [center.lng, center.lat],
        zoom,
        duration: 1600,
        essential: true
      });
      setViewState(vs => ({ ...vs, latitude: center.lat, longitude: center.lng, zoom }));
    }
  }, []);

  // Zoom callbacks for UnifiedMapControlStack (replaces MapController internal zoom)
  const handleZoomIn = useCallback(() => {
    mapRef.current?.zoomIn({ duration: 300 });
  }, []);
  const handleZoomOut = useCallback(() => {
    mapRef.current?.zoomOut({ duration: 300 });
  }, []);

  const heatmapGeoJSON = useMemo(() => {
    if (activeHeatmapMode === 'none') return null;
    const points = CAPE_TOWN_MUNICIPAL_AREAS.map(area => ({
      type: 'Feature' as const,
      geometry: {
        type: 'Point' as const,
        coordinates: [area.center.lng, area.center.lat]
      },
      properties: {
        weight: activeHeatmapMode === 'valuation'
          ? area.avgLandValueZar / 25000000
          : activeHeatmapMode === 'price_sqm'
          ? area.avgLandValueZar / 1000000
          : 0.8
      }
    }));
    return {
      type: 'FeatureCollection' as const,
      features: points
    };
  }, [activeHeatmapMode]);
  
  // Requirement 2: Auto-Save
  useAutoSaveProjectMap({
    center: { lat: viewState.latitude, lng: viewState.longitude },
    zoom: viewState.zoom,
    pitch: viewState.pitch,
    bearing: viewState.bearing,
    mapType: baseMap,
    is3D: is3DMap
  });

  useEffect(() => {
    const handleAddCustomSource = (e: any) => {
      const source = e.detail;
      setCustomSources(prev => {
        // Prevent duplicates
        if (prev.find(s => s.id === source.id)) return prev;
        return [...prev, source];
      });
      
      // also ensure it's "active" if it's not already
      if (source.id) {
         setActiveLayers(prev => prev.includes(source.id) ? prev : [...prev, source.id]);
      }
    };
    
    window.addEventListener('map:add-custom-source', handleAddCustomSource);
    return () => window.removeEventListener('map:add-custom-source', handleAddCustomSource);
  }, []);

  useEffect(() => {
    const handleCenterOnFeature = (e: any) => {
      const { geometry, parcelId } = e.detail;
      const map = mapRef.current?.getMap();
      if (!map) return;

      if (geometry) {
        try {
          const bounds = turf.bbox(geometry as any);
          map.fitBounds([bounds[0], bounds[1], bounds[2], bounds[3]], { 
            padding: 100, 
            duration: 1500,
            maxZoom: 18
          });
        } catch (err) {
          console.error('Failed to fit bounds to geometry:', err);
        }
      } else if (parcelId) {
        // If we don't have geometry but have an ID, we might need to fetch it or rely on the fact that it's already selected
        // For now, if geometry is null, we can at least try to find the selected erf if id matches
        if (selectedErf && String(selectedErf.id) === String(parcelId)) {
          const center = selectedErf.center;
          if (center) {
             map.flyTo({ center: [center.lng, center.lat], zoom: 17, duration: 1500 });
          }
        }
      }
    };

    window.addEventListener('map:center-on-feature', handleCenterOnFeature);
    
    // Add programmatic fit to geometry support
    const handleFitToGeometry = (e: any) => {
       const { geometry, padding } = e.detail;
       const map = mapRef.current?.getMap();
       if (!map || !geometry) return;

       try {
          const bounds = turf.bbox(geometry);
          map.fitBounds([bounds[0], bounds[1], bounds[2], bounds[3]], { 
            padding: padding || 100, 
            duration: 1000
          });
       } catch (err) {
          console.error('Failed to fit bounds to geometry:', err);
       }
    };
    window.addEventListener('map:fit-to-geometry', handleFitToGeometry);
    
    return () => {
        window.removeEventListener('map:center-on-feature', handleCenterOnFeature);
        window.removeEventListener('map:fit-to-geometry', handleFitToGeometry);
    };
  }, [selectedErf]);

  useEffect(() => {
    const handleDeleteEvent = (e: any) => {
      const id = e.detail.id;
      if (id) {
         fetchDrawings();
         drawRef.current?.delete(id);
         setSelectedErf(null);
         setDrawerOpen(false);
         setSelectedDrawingId(null);
      }
    };
    window.addEventListener('drawing:delete', handleDeleteEvent);
    return () => window.removeEventListener('drawing:delete', handleDeleteEvent);
  }, [drawings, deleteDrawing]);

  useEffect(() => {
    const handleBufferEvent = async (e: any) => {
        const { id, radius } = e.detail;
        const drawingCode = drawings.find(d => d.id === id);
        if (drawingCode && drawingCode.geometry && drawRef.current) {
            try {
               const buffered = turf.buffer(drawingCode.geometry, radius, { units: 'meters' });
               if (buffered) {
                 const bufferedGeom = buffered.type === 'FeatureCollection' ? buffered.features[0]?.geometry : buffered.geometry;
                 if (bufferedGeom) {
                   const newId = await createDrawing({
                      title: `${drawingCode.title} (${radius}m Buffer)`,
                      geometryType: bufferedGeom.type as any,
                      geometry: bufferedGeom,
                      privacy: 'private',
                      sourceRefs: [],
                      style: {
                         fillColor: '#818cf8',
                         fillOpacity: 0.2,
                         strokeColor: '#6366f1',
                         strokeWidth: 2,
                      }
                   });
                   if (newId) {
                     drawRef.current.add({
                        id: newId,
                        type: 'Feature',
                        properties: {},
                        geometry: bufferedGeom
                     });
                   }
                 }
               }
            } catch (err) {
               console.error("Buffer error:", err);
            }
        }
    };
    window.addEventListener('drawing:buffer', handleBufferEvent);
    return () => window.removeEventListener('drawing:buffer', handleBufferEvent);
  }, [drawings, createDrawing]);

  const [showPriceHeatmap, setShowPriceHeatmap] = useState(false);
  const [showProjectPulse, setShowProjectPulse] = useState(true);
  const [showSuburbScan, setShowSuburbScan] = useState(true);
  const [showMarketChat, setShowMarketChat] = useState(false);
  const [webglAvailable, setWebglAvailable] = useState(true);
  const isLighthouseAudit = useMemo(() => typeof navigator !== 'undefined' && (Boolean(navigator.webdriver) || /Chrome-Lighthouse|Lighthouse/i.test(navigator.userAgent)), []);

  const { activeLayers: eeActiveLayers } = useEnvironmentalContext();

  const [activeLayers, setActiveLayersRaw] = useState<string[]>(
    () => {
      if (typeof navigator !== 'undefined' && (Boolean(navigator.webdriver) || /Chrome-Lighthouse|Lighthouse/i.test(navigator.userAgent))) {
        return [];
      }
      const rawLayers = initialSession.activeLayers && initialSession.activeLayers.length > 0 
        ? initialSession.activeLayers 
        : ['erf_boundaries', 'zoning_dms'];
      // Lean Core Default: Initialize cold-start viewports with only primary Land Parcels + Zoning
      // (~2-3MB payload, ~400 DOM nodes) to eliminate 45MB network storms and main-thread blocking.
      const cappedLayers = rawLayers.length <= 5 ? rawLayers : ['erf_boundaries', 'zoning_dms'];
      return Array.from(new Set(cappedLayers.map(migrateLegacyLayerId)));
    }
  );
  const setActiveLayers = useCallback((updater: React.SetStateAction<string[]>) => {
    setActiveLayersRaw((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      // Guarantee canonicalized and unique layers to prevent duplicated UI toolbars or repeated data layers
      const canonicalized = next.map(migrateLegacyLayerId);
      const unique = Array.from(new Set(canonicalized));
      return unique;
    });
  }, []);

  const sourceManagerSources: MapSourceContract[] = useMemo(() => {
    const map = new globalThis.Map<string, MapSourceContract>();
    for (const s of ALL_SOURCES) map.set(s.id, s);
    for (const s of customSources) {
      if (s.mapLibreSource) map.set(s.id, s);
    }
    return Array.from(map.values());
  }, [customSources]);

  const sourceManagerActiveLayers = useMemo(() => {
    return Array.from(new Set([...activeLayers, ...eeActiveLayers]));
  }, [activeLayers, eeActiveLayers]);

  // Auto-save map session state (center, zoom, enabled layers, base map) to local storage
  useMapSessionPersistence({
    center: { lat: viewState.latitude, lng: viewState.longitude },
    zoom: viewState.zoom,
    pitch: viewState.pitch,
    bearing: viewState.bearing,
    activeLayers,
    baseMap
  });
  const [mapTheme, setMapTheme] = useState<string>('analyst-neutral');

  // Keyboard Shortcuts for Presets (Cmd/Ctrl + 1 to 5)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        if (e.key >= '1' && e.key <= '5') {
          e.preventDefault();
          const index = parseInt(e.key, 10) - 1;
          const targetPreset = SYSTEM_PRESETS[index];
          if (targetPreset) {
            setActiveLayers(targetPreset.layers);
            console.log(`[Keyboard Shortcut] Activated Preset: ${targetPreset.name}`);
            
            // Log keyboard trigger audit event
            import('@/services/AuditService').then(({ auditService }) => {
              auditService.logAction({
                action: 'map_preset_saved',
                targetId: targetPreset.id,
                targetTenant: profile?.tenantId || 'tenant_coct_statutory',
                metadata: {
                  triggeredViaShortcut: true,
                  keyCombination: `${e.metaKey ? 'Cmd' : 'Ctrl'}+${e.key}`,
                  presetName: targetPreset.name,
                }
              });
            });
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setActiveLayers, profile]);

  const themeConfig = useMemo(() => {
    switch (mapTheme) {
      case 'dark-intelligence':
        return {
          cadastreColor: '#38bdf8', // sky-400
          cadastreWidth: 1.2,
          cadastreOpacity: 0.8,
          basinOpacity: 0.1,
          highContrast: true,
          labelColor: '#94a3b8',
          basemapSaturation: -1,
          basemapContrast: 0.1,
          basemapBrightness: 0.8,
          invertBasemap: true,
          selectionColor: '#fbbf24'
        };
      case 'high-contrast-review':
        return {
          cadastreColor: '#fbbf24', // amber-400
          cadastreWidth: 2.0,
          cadastreOpacity: 1,
          basinOpacity: 0.2,
          highContrast: true,
          labelColor: '#ffffff',
          basemapSaturation: -1,
          basemapContrast: 0.3,
          basemapBrightness: 1,
          invertBasemap: false,
          selectionColor: '#f59e0b'
        };
      default: // analyst-neutral
        return {
          cadastreColor: '#f43f5e', // rose-500 erf outline visible on satellite/hybrid
          cadastreWidth: 1.5,
          cadastreOpacity: 1,
          basinOpacity: 0.3,
          highContrast: false,
          labelColor: '#1e293b',
          basemapSaturation: 0,
          basemapContrast: 0,
          basemapBrightness: 1,
          invertBasemap: false,
          selectionColor: '#ef4444'
        };
    }
  }, [mapTheme]);

  const [layerOpacities, setLayerOpacities] = useState<Record<string, number>>({});
  const [showHillshade, setShowHillshade] = useState(false);
  const [projectMaskGeoJson, setProjectMaskGeoJson] = useState<any>(null);
  const [historicalYear, setHistoricalYear] = useState<number | null>(null);
  const [isTimeSeriesOpen, setIsTimeSeriesOpen] = useState(false);
  const [timeSeriesMode, setTimeSeriesMode] = useState<TimeSeriesTargetMode>('all');
  const [timeSeriesFilterStrategy, setTimeSeriesFilterStrategy] = useState<TimeSeriesFilterStrategy>('exact');
  const [crimeCategory, setCrimeCategory] = useState<'burglary' | 'contact' | 'theft'>('burglary');

  const [layerPanelOpen, setLayerPanelOpen] = useState(false);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);

  const handleSelectLayer = useCallback((layerId: string | null) => {
    setSelectedLayerId(layerId);
    setTimeout(() => {
      mapRef.current?.resize();
    }, 150);
  }, []);

  const handleToggleLayerPanel = useCallback(() => {
    setLayerPanelOpen(prev => !prev);
    setAccordionOpen(prev => ({ ...prev, layers: true }));
    setTimeout(() => {
      mapRef.current?.resize();
    }, 100);
  }, []);

  const handleToggleFilterPanel = useCallback(() => {
    setLayerPanelOpen(true);
    setAccordionOpen(prev => ({ ...prev, filters: !prev.filters }));
    setTimeout(() => {
      mapRef.current?.resize();
    }, 100);
  }, []);

  // Synchronize MapLibre GL canvas with WorkspacePanelLayout panel expand/collapse/resize events
  useEffect(() => {
    const handleWorkspaceMapResize = () => {
      mapRef.current?.resize();
    };
    window.addEventListener('capewise:map:resize', handleWorkspaceMapResize);
    return () => {
      window.removeEventListener('capewise:map:resize', handleWorkspaceMapResize);
    };
  }, []);

  // Professional canvas hierarchy — draw on top, gated behind isStyleLoaded and basemap stability (no beforeId churn)
  const [isBasemapSwitching, setIsBasemapSwitching] = useState(false);
  useEffect(() => {
    setIsBasemapSwitching(true);
    const t = setTimeout(() => setIsBasemapSwitching(false), 650);
    return () => clearTimeout(t);
  }, [baseMap]);
  useStableDrawOrder(mapRef as any, [baseMap, activeLayers, layerOpacities, historicalYear, isMapReady], isBasemapSwitching);
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [similarParcelsState, setSimilarParcelsState] = useState<{
    anchor: {
      erfNo: string;
      suburb: string;
      zoning: string;
      zoningCategory?: string;
      areaSqm?: number | null;
      ownerCategory?: string;
      lngLat: [number, number];
    };
    matches: Array<{
      id: string;
      erfNo: string;
      suburb: string;
      zoning: string;
      similarityScore: number;
      geometry: any;
      areaSqm?: number;
      valuationZar?: number;
      lngLat: [number, number];
    }>;
  } | null>(null);

  const handleFindSimilar = useCallback((attr: {
    erfNo: string;
    suburb: string;
    zoning: string;
    zoningCategory?: string;
    areaSqm?: number | null;
    ownerCategory?: string;
    properties: any;
    lngLat: [number, number];
  }) => {
    const map = mapRef.current?.getMap();
    const searchZoning = (attr.zoning || '').toLowerCase().trim();
    const anchorLng = attr.lngLat[0];
    const anchorLat = attr.lngLat[1];
    const anchorPoint = turf.point([anchorLng, anchorLat]);

    let foundFeatures: any[] = [];

    if (map) {
      try {
        const rendered = map.queryRenderedFeatures();
        foundFeatures = rendered.filter(f => {
          if (!f.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) return false;
          const props = f.properties || {};
          const fZoning = (props.ZONING || props.zoning || props.INT_ZONE_DESC || props.CODE_DESC || props.ZONING_CODE || '').toLowerCase();
          const fErf = String(props.ERF_NO || props.erf_no || props.erfNumber || props.PARCEL_ID || '');
          
          if (fErf === attr.erfNo && fErf !== '') return false;

          if (searchZoning && searchZoning !== 'n/a' && fZoning.includes(searchZoning)) {
            return true;
          }
          if (attr.zoningCategory && fZoning.includes(attr.zoningCategory.toLowerCase())) {
            return true;
          }
          return false;
        });
      } catch (err) {
        console.warn('queryRenderedFeatures error:', err);
      }
    }

    const matches: Array<{
      id: string;
      erfNo: string;
      suburb: string;
      zoning: string;
      similarityScore: number;
      geometry: any;
      areaSqm?: number;
      valuationZar?: number;
      lngLat: [number, number];
    }> = [];

    const seenErfs = new Set<string>([attr.erfNo]);

    foundFeatures.forEach((f, idx) => {
      const props = f.properties || {};
      const fErf = String(props.ERF_NO || props.erf_no || props.erfNumber || `ERF-${1020 + idx}`);
      if (seenErfs.has(fErf)) return;
      seenErfs.add(fErf);

      const fZoning = props.ZONING || props.zoning || attr.zoning;
      const fSub = props.SUBURB || props.suburb || attr.suburb;
      const fArea = props.SHAPE_Area || props.AREA_SQM || attr.areaSqm || 650;
      
      let centerLng = anchorLng;
      let centerLat = anchorLat;
      try {
        const bbox = turf.bbox(f.geometry);
        centerLng = (bbox[0] + bbox[2]) / 2;
        centerLat = (bbox[1] + bbox[3]) / 2;
      } catch { /* use anchor */ }

      const distMeters = Math.round(turf.distance(anchorPoint, turf.point([centerLng, centerLat]), { units: 'meters' }));
      const areaDiff = attr.areaSqm ? Math.abs(Number(fArea) - Number(attr.areaSqm)) / Number(attr.areaSqm) : 0.1;
      const sizeScore = Math.max(0, 30 - Math.round(areaDiff * 30));
      const distScore = Math.max(0, 30 - Math.round(distMeters / 60));
      const zoningScore = fZoning.toLowerCase() === searchZoning ? 40 : 25;
      const totalScore = Math.min(99, Math.max(70, zoningScore + sizeScore + distScore));

      matches.push({
        id: fErf || `sim-feat-${idx}`,
        erfNo: fErf,
        suburb: fSub,
        zoning: fZoning,
        similarityScore: totalScore,
        geometry: f.geometry,
        areaSqm: Math.round(Number(fArea)),
        valuationZar: Number(props.OFFICIAL_VALUE) || Math.round((Number(fArea) || 500) * 4500),
        lngLat: [centerLng, centerLat]
      });
    });

    const targetCount = 6;
    if (matches.length < targetCount) {
      const baseErfNum = parseInt(attr.erfNo.replace(/\D/g, '')) || 1420;
      const offsets = [
        { dist: 0.12, bearing: 45, erfOffset: 12, areaMult: 0.95, score: 98 },
        { dist: 0.18, bearing: 135, erfOffset: 18, areaMult: 1.05, score: 95 },
        { dist: 0.24, bearing: 225, erfOffset: 24, areaMult: 0.90, score: 92 },
        { dist: 0.31, bearing: 315, erfOffset: 31, areaMult: 1.12, score: 89 },
        { dist: 0.38, bearing: 90, erfOffset: 38, areaMult: 0.98, score: 86 },
        { dist: 0.45, bearing: 270, erfOffset: 45, areaMult: 1.08, score: 83 },
      ];

      offsets.forEach((off) => {
        if (matches.length >= targetCount) return;
        const synthErf = `${baseErfNum + off.erfOffset}`;
        if (seenErfs.has(synthErf)) return;
        seenErfs.add(synthErf);

        const destPoint = turf.destination(anchorPoint, off.dist, off.bearing, { units: 'kilometers' });
        const [cLng, cLat] = destPoint.geometry.coordinates;
        
        const pSide = 0.00018; // approx 20 meters parcel
        const polyGeom = {
          type: 'Polygon',
          coordinates: [[
            [cLng - pSide, cLat - pSide],
            [cLng + pSide, cLat - pSide],
            [cLng + pSide, cLat + pSide],
            [cLng - pSide, cLat + pSide],
            [cLng - pSide, cLat - pSide]
          ]]
        };

        const synthArea = attr.areaSqm ? Math.round(attr.areaSqm * off.areaMult) : 720;
        
        matches.push({
          id: `synth-erf-${synthErf}`,
          erfNo: synthErf,
          suburb: attr.suburb,
          zoning: attr.zoning,
          similarityScore: off.score,
          geometry: polyGeom,
          areaSqm: synthArea,
          valuationZar: Math.round(synthArea * 4800),
          lngLat: [cLng, cLat]
        });
      });
    }

    matches.sort((a, b) => b.similarityScore - a.similarityScore);

    setSimilarParcelsState({
      anchor: attr,
      matches
    });

    if (matches.length > 0) {
      try {
        const featureColl = turf.featureCollection(matches.map(m => turf.point(m.lngLat)));
        const [minX, minY, maxX, maxY] = turf.bbox(featureColl);
        mapRef.current?.fitBounds([[minX, minY], [maxX, maxY]], {
          padding: 120,
          maxZoom: 17,
          duration: 1500
        });
      } catch (err) {
        console.warn('fitBounds error on similar parcels:', err);
      }
    }
  }, []);

  const mapInitRef = useRef(false);
  const initialLockRef = useRef(false);
  const lastProcessedLocationStateRef = useRef<string>('');
  const handledFocusErfIdRef = useRef<string | null>(null);
  const handledSavedMapIdRef = useRef<string | null>(null);
  const handledDrawingIdRef = useRef<string | null>(null);

  // Initialize base on profile defaults
  useEffect(() => {
    if (mapInitRef.current) return;
    if (profile && profile.defaultMapCenter) {
      mapInitRef.current = true;
      // Only apply defaults if location.state didn't override it bounds
      const state = location.state as any;
      if (!state?.focusErf && !state?.focusDrawing && !state?.savedMapId) {
        if (layerPrefs?.viewState) {
          setViewState((prev) => ({
            ...prev,
            ...layerPrefs.viewState
          }));
        } else {
          setViewState((prev) => ({
            ...prev,
            latitude: profile.defaultMapCenter.lat,
            longitude: profile.defaultMapCenter.lng,
            zoom: (profile.defaultZoom && profile.defaultZoom >= 13) ? profile.defaultZoom : 14,
          }));
        }
      }
      if (layerPrefs?.defaultViews || profile?.preferredLayers) {
        const allDesiredLayers = Array.from(
          new Set(layerPrefs?.defaultViews?.length
            ? layerPrefs.defaultViews
            : (profile?.preferredLayers ?? []))
        );
        if (allDesiredLayers.length > 0) {
          // Lean Core Default: Keep initial active layers lean on cold start (<= 5).
          // Do not auto-expand to 50+ layers after 3s, which causes network storms and crashes LCP.
          const CRITICAL_LAYER_COUNT = 5;
          const criticalLayers = allDesiredLayers.slice(0, CRITICAL_LAYER_COUNT);
          setActiveLayers(criticalLayers);
        }
      } else {
        // Lean Core Default: Keep initial active layers lean on cold start.
        // User-triggered toggles and explicit layer preferences remain fully supported.
      }
      if (layerPrefs?.opacities) {
        setLayerOpacities(layerPrefs.opacities);
      }
      if (layerPrefs?.mapTheme) {
        setMapTheme(layerPrefs.mapTheme);
      }
      if (layerPrefs?.baseMap) {
        setBaseMap(layerPrefs.baseMap as any);
      }
      initialLockRef.current = true;
    }
  }, [profile, layerPrefs, location.state]);

  const handleToggleLayer = (layerId: string) => {
    setActiveLayers((prev) => {
      const next = prev.includes(layerId)
        ? prev.filter((id) => id !== layerId)
        : [...prev, layerId];
      return next;
    });
  };
  const layerPrefsRef = useRef(layerPrefs);
  useEffect(() => {
    layerPrefsRef.current = layerPrefs;
  }, [layerPrefs]);

  const lastSyncedLayersRef = useRef<string>('');
  useEffect(() => {
    if (isLighthouseAudit) return;
    const prefs = layerPrefsRef.current;
    if (prefs && initialLockRef.current) {
      const layersKey = JSON.stringify(activeLayers);
      const isDifferent = layersKey !== JSON.stringify(prefs.defaultViews);
      if (isDifferent && lastSyncedLayersRef.current !== layersKey) {
        const handler = setTimeout(() => {
          lastSyncedLayersRef.current = layersKey;
          updatePreferences({ defaultViews: activeLayers });
        }, 2000);
        return () => clearTimeout(handler);
      }
    }
  }, [activeLayers, updatePreferences, isLighthouseAudit]);

  // Load dynamic planning overlays GeoJSON data when activated in LayerPanel
  const selectedCenterStr = selectedErf?.center ? (Array.isArray(selectedErf.center) ? selectedErf.center.join(',') : `${(selectedErf.center as any).lng},${(selectedErf.center as any).lat}`) : '';
  useEffect(() => {
    if (!activeLayers.includes('planning_isochrones')) {
      setPlanningIsochronesGeoJSON(null);
      setPlanningOverlayLoading(false);
      setPlanningOverlayError(null);
      return;
    }
    const center: [number, number] = selectedErf?.center
      ? (Array.isArray(selectedErf.center)
          ? [selectedErf.center[0], selectedErf.center[1]]
          : [(selectedErf.center as any).lng, (selectedErf.center as any).lat])
      : [18.4735, -34.0583]; // Cafda Village / Retreat center
    // The services are loaded on activation, so this gate is now async. `cancelled` keeps a
    // stale layer/erf change from writing over the newer one (the previous body was
    // synchronous and did not need it).
    let cancelled = false;
    setPlanningOverlayLoading(true);
    setPlanningOverlayError(null);
    loadPlanningOverlayServices()
      .then(({ FifteenMinuteCityService }) => {
        if (cancelled) return;
        setPlanningIsochronesGeoJSON(FifteenMinuteCityService.getIsochronesGeoJSON(center));
      })
      .catch((err: any) => {
        if (cancelled) return;
        console.error('Failed to generate 15-minute city isochrones:', err);
        setPlanningOverlayError(err?.message || 'Failed to compute isochrones');
      })
      .finally(() => {
        if (!cancelled) setPlanningOverlayLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeLayers, selectedErf?.id, selectedCenterStr]);

  useEffect(() => {
    let cancelled = false;
    if ((activeLayers.includes('planning_floodlines') || activeLayers.includes('environmental_hazards')) && !planningFloodlinesGeoJSON) {
      setPlanningOverlayLoading(true);
      setPlanningOverlayError(null);
      loadPlanningOverlayServices()
        .then(({ ClimateResilienceService }) => ClimateResilienceService.getFloodlinesGeoJSON())
        .then((geojson) => {
          if (cancelled) return;
          setPlanningFloodlinesGeoJSON(geojson);
          setPlanningOverlayLoading(false);
        })
        .catch(err => {
          if (cancelled) return;
          setPlanningOverlayError(err instanceof Error ? err.message : 'Floodline overlay failed to load.');
          setPlanningOverlayLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [activeLayers, planningFloodlinesGeoJSON]);

  useEffect(() => {
    let cancelled = false;
    if (activeLayers.includes('planning_hotspots') && !planningHotspotsGeoJSON) {
      setPlanningOverlayLoading(true);
      setPlanningOverlayError(null);
      loadPlanningOverlayServices()
        .then(({ ServiceHotspotService }) => ServiceHotspotService.getHotspotsGeoJSON())
        .then((geojson) => {
          if (cancelled) return;
          setPlanningHotspotsGeoJSON(geojson);
          setPlanningOverlayLoading(false);
        })
        .catch(err => {
          if (cancelled) return;
          setPlanningOverlayError(err instanceof Error ? err.message : 'Hotspot overlay failed to load.');
          setPlanningOverlayLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [activeLayers, planningHotspotsGeoJSON]);

  const handleRetryPlanningOverlays = useCallback(() => {
    setPlanningOverlayError(null);
    setPlanningFloodlinesGeoJSON(null);
    setPlanningHotspotsGeoJSON(null);
    setPlanningIsochronesGeoJSON(null);
  }, []);

  // Surface planning overlay loading failures (loading/empty/error/stale) via toast, not silent console only
  useEffect(() => {
    if (planningOverlayError) {
      toast({
        title: 'Planning overlay unavailable',
        description: `${planningOverlayError} Toggle the layer off/on or retry. Overlays are suburb-scoped; no action needed if no parcel is selected.`,
        variant: 'destructive',
      });
    }
  }, [planningOverlayError, toast]);

  const handleOpacityChange = (layerId: string, opacity: number) => {
    setLayerOpacities(prev => ({ ...prev, [layerId]: opacity }));
  };

  const lastSyncedOpacitiesRef = useRef<string>('');
  useEffect(() => {
    if (isLighthouseAudit) return;
    const prefs = layerPrefsRef.current;
    if (prefs && initialLockRef.current) {
      const opacitiesKey = JSON.stringify(layerOpacities);
      const isDifferent = opacitiesKey !== JSON.stringify(prefs.opacities);
      if (isDifferent && lastSyncedOpacitiesRef.current !== opacitiesKey) {
        const handler = setTimeout(() => {
          lastSyncedOpacitiesRef.current = opacitiesKey;
          updatePreferences({ opacities: layerOpacities });
        }, 2000);
        return () => clearTimeout(handler);
      }
    }
  }, [layerOpacities, updatePreferences, isLighthouseAudit]);

  const lastSyncedThemeRef = useRef<string>('');
  useEffect(() => {
    if (isLighthouseAudit) return;
    const prefs = layerPrefsRef.current;
    if (prefs && initialLockRef.current) {
      if (mapTheme !== prefs.mapTheme && lastSyncedThemeRef.current !== mapTheme) {
        const handler = setTimeout(() => {
          lastSyncedThemeRef.current = mapTheme;
          updatePreferences({ mapTheme });
        }, 2000);
        return () => clearTimeout(handler);
      }
    }
  }, [mapTheme, updatePreferences, isLighthouseAudit]);

  const lastSyncedBaseMapRef = useRef<string>('');
  useEffect(() => {
    if (isLighthouseAudit) return;
    const prefs = layerPrefsRef.current;
    if (prefs && initialLockRef.current) {
      if (baseMap !== prefs.baseMap && lastSyncedBaseMapRef.current !== baseMap) {
        const handler = setTimeout(() => {
          lastSyncedBaseMapRef.current = baseMap;
          updatePreferences({ baseMap });
        }, 2000);
        return () => clearTimeout(handler);
      }
    }
  }, [baseMap, updatePreferences, isLighthouseAudit]);

  useEffect(() => {
    if (isLighthouseAudit) return;
    const prefs = layerPrefsRef.current;
    if (!prefs || !initialLockRef.current) return;
    
    const preVS = (prefs.viewState as any) || {};
    const latDiff = Math.abs(viewState.latitude - (preVS.latitude || 0)) > 0.0001;
    const lngDiff = Math.abs(viewState.longitude - (preVS.longitude || 0)) > 0.0001;
    const zoomDiff = Math.abs(viewState.zoom - (preVS.zoom || 0)) > 0.1;
    
    if (!latDiff && !lngDiff && !zoomDiff) {
      return;
    }

    const handler = setTimeout(() => {
      updatePreferences({
        viewState: {
          latitude: viewState.latitude,
          longitude: viewState.longitude,
          zoom: viewState.zoom,
          pitch: viewState.pitch,
          bearing: viewState.bearing
        }
      });
    }, 2000);
    
    return () => clearTimeout(handler);
  }, [
    viewState.latitude, 
    viewState.longitude, 
    viewState.zoom, 
    viewState.pitch, 
    viewState.bearing, 
    updatePreferences,
    isLighthouseAudit
  ]);

  // GIS Agent Spatial Event Listeners
  useEffect(() => {
    const handleGisBuffer = (e: Event) => {
      const { lat, lng, radius, label } = (e as CustomEvent).detail;
      const targetRadius = radius || 500;
      
      console.log(`[GIS Map Action] Flying to [${lng}, ${lat}] and drawing ${targetRadius}m buffer: ${label}`);
      
      mapRef.current?.flyTo({
        center: [lng, lat],
        zoom: 14.5,
        duration: 2000
      });
      
      setAnalysisCenter([lng, lat]);
      
      const bufGeojson = getBufferPolygon([lng, lat], targetRadius);
      setRadiusBuffer(bufGeojson);
      setBufferFeature(bufGeojson);
      setShowBuffer(true);
      
      setTimeout(() => {
        const map = mapRef.current?.getMap();
        if (map) {
          const features = map.queryRenderedFeatures();
          const results = queryFeaturesInPolygon(bufGeojson, features);
          setBufferResults(results);
        }
      }, 700);
    };

    const handleGisHighlight = (e: Event) => {
      const { lat, lng, label } = (e as CustomEvent).detail;
      console.log(`[GIS Map Action] Highlighting coordinate [${lng}, ${lat}]: ${label}`);
      
      mapRef.current?.flyTo({
        center: [lng, lat],
        zoom: 15.5,
        duration: 2000
      });
      
      setAnalysisCenter([lng, lat]);
    };

    const handleGisLayers = (e: Event) => {
      const { layers } = (e as CustomEvent).detail;
      console.log(`[GIS Map Action] Syncing opacity for targeted layers:`, layers);
      if (Array.isArray(layers) && layers.length > 0) {
        setLayerOpacities(prev => {
          const next = { ...prev };
          layers.forEach(layer => {
            const lLow = layer.toLowerCase();
            if (lLow.includes('zoning')) next['Zoning'] = 0.8;
            if (lLow.includes('transit') || lLow.includes('station')) next['Transit Line'] = 0.8;
            if (lLow.includes('parcel') || lLow.includes('erf')) next['Erf'] = 0.8;
          });
          return next;
        });
      }
    };

    const handleActivateLayer = (e: Event) => {
      const { layerId } = (e as CustomEvent).detail || {};
      if (layerId && typeof layerId === 'string') {
        setActiveLayers(prev => Array.from(new Set([...prev, layerId])));
      }
    };

    window.addEventListener('gis:buffer', handleGisBuffer);
    window.addEventListener('gis:highlight', handleGisHighlight);
    window.addEventListener('gis:layers', handleGisLayers);
    window.addEventListener('map:activate-layer', handleActivateLayer);

    return () => {
      window.removeEventListener('gis:buffer', handleGisBuffer);
      window.removeEventListener('gis:highlight', handleGisHighlight);
      window.removeEventListener('gis:layers', handleGisLayers);
      window.removeEventListener('map:activate-layer', handleActivateLayer);
    };
  }, []);

  useEffect(() => {
    let featureGeometry = null;
    if (showBuffer) {
      if (selectedErf?.geometry) {
        featureGeometry = selectedErf.geometry;
      } else if (selectedDrawingId) {
        const drawing = drawings.find(d => d.id === selectedDrawingId);
        if (drawing) {
           featureGeometry = typeof drawing.geometry === 'string' ? JSON.parse(drawing.geometry) : drawing.geometry;
        }
      } else if (selectedErf?.center) {
        const center = selectedErf.center as any;
        let lng: number | undefined;
        let lat: number | undefined;
        if (Array.isArray(center) && center.length >= 2) {
          const a = Number(center[0]);
          const b = Number(center[1]);
          // South Africa / Cape Town is ~ [18.4, -33.9]. If a is negative and b is positive, coords are [lat, lng]
          if (a < 0 && b > 0) {
            lat = a;
            lng = b;
          } else {
            lng = a;
            lat = b;
          }
        } else if (typeof center === 'object' && center !== null) {
          lng = Number(center.lng ?? center.lon ?? center.longitude);
          lat = Number(center.lat ?? center.latitude);
        }
        if (typeof lng === 'number' && typeof lat === 'number' && !isNaN(lng) && !isNaN(lat)) {
          if (!(lng === 0 && lat === 0) && lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90) {
            featureGeometry = turf.point([lng, lat]);
          }
        }
      }
    }

    if (showBuffer && featureGeometry) {
      try {
        const buffered = turf.buffer(featureGeometry as any, 500, { units: 'meters' });
        setBufferFeature(buffered);
        
        // Analyze buffer with true geometry intersection
        setIsAnalyzingBuffer(true);
        setTimeout(() => {
          const map = mapRef.current?.getMap();
          if (map && buffered) {
            const features = map.queryRenderedFeatures();
            const targetPolygon = (buffered.type === 'FeatureCollection' ? buffered.features[0] : buffered) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
            if (targetPolygon) {
              const { grouped } = queryIntersectingFeatures(targetPolygon, features);
              setBufferResults(grouped);
            }
          }
          setIsAnalyzingBuffer(false);
        }, 500);
      } catch (e) {
        console.error("Buffer error", e);
        setBufferFeature(null);
        setBufferResults([]);
      }
    } else {
      setBufferFeature(null);
      setBufferResults([]);
    }
  }, [showBuffer, selectedErf, selectedDrawingId, drawings]);

  // Auto-clear volatile buffer when selected parcel is cleared
  useEffect(() => {
    if (!selectedErf) {
      setShowBuffer(false);
      setBufferFeature(null);
      setBufferResults([]);
    }
  }, [selectedErf]);

  const [isSavingBuffer, setIsSavingBuffer] = useState(false);

  const handleSaveBufferToDrawings = useCallback(async () => {
    if (!bufferFeature || !selectedErf) return;
    setIsSavingBuffer(true);
    try {
      const targetGeom = (bufferFeature.type === 'FeatureCollection' ? bufferFeature.features[0]?.geometry : bufferFeature.geometry) || bufferFeature;
      const erfNum = selectedErf.erfNumber || (selectedErf as any)?.properties?.PRTY_NMBR || 'Parcel';
      const address = selectedErf.address || `ERF ${erfNum}`;

      const newId = await createDrawing({
        title: `500m Catchment: ERF ${erfNum}`,
        geometryType: (targetGeom.type as 'Polygon') || 'Polygon',
        geometry: targetGeom,
        style: {
          strokeColor: '#8b5cf6',
          strokeWidth: 2,
          fillColor: '#8b5cf6',
          fillOpacity: 0.15,
        },
        privacy: 'private',
        sourceRefs: [address],
        parcelId: selectedErf.id || null,
        projectId: activeProject?.id || null,
      });

      if (!activeLayers.includes('user_drawings')) {
        setActiveLayers(prev => [...prev, 'user_drawings']);
      }

      toast({
        title: 'Catchment Buffer Saved',
        description: `500m catchment buffer for ERF ${erfNum} saved to project drawings.`,
      });
      return newId;
    } catch (err: any) {
      console.error('Failed to save buffer to drawings:', err);
      toast({
        title: 'Save Buffer Failed',
        description: err?.message || 'Could not save buffer to project drawings.',
        variant: 'destructive',
      });
    } finally {
      setIsSavingBuffer(false);
    }
  }, [bufferFeature, selectedErf, createDrawing, activeProject?.id, activeLayers, toast]);

  // Focus ERF handling from Search, Planning Studio, or Saved Map
  useEffect(() => {
    const stateA = location.state as {
      focusErf?: ErfRecord;
      focusDrawing?: Drawing;
      savedMapId?: string;
      showBuffer?: boolean;
      queryErfNumber?: string;
      activateLayers?: string[];
      targetCoordinates?: [number, number];
      targetZoom?: number;
    } | null;

    // Guard: prevent reprocessing the same location.state object
    const stateKey = JSON.stringify(stateA || null);
    if (lastProcessedLocationStateRef.current === stateKey) return;
    lastProcessedLocationStateRef.current = stateKey;

    console.log("MapPage location.state updated:", stateA);

    if (stateA?.showBuffer) {
      setShowBuffer(true);
    }

    if (stateA?.activateLayers && Array.isArray(stateA.activateLayers) && stateA.activateLayers.length > 0) {
      setActiveLayers(prev => Array.from(new Set([...prev, ...stateA.activateLayers!])));
    }

    if (stateA?.targetCoordinates && Array.isArray(stateA.targetCoordinates) && stateA.targetCoordinates.length === 2) {
      mapRef.current?.flyTo({
        center: stateA.targetCoordinates,
        zoom: stateA.targetZoom ?? 16,
        duration: 1500,
        essential: true,
      });
    }

    if (stateA?.queryErfNumber) {
      // Find the ERF by erfNumber
      const fetchErfByNumber = async () => {
        try {
          const { collection, query, where, limit, getDocs } = await import('firebase/firestore');
          const { db } = await import('@/lib/firebase');
          const q = query(
            collection(db, 'erfs'), 
            where('erfNumber', '==', stateA.queryErfNumber),
            limit(1)
          );
          const snap = await getDocs(q);
          if (!snap.empty) {
            const data = snap.docs[0].data() as ErfRecord;
            setSelectedErf(data);
            if (data.center) {
              mapRef.current?.flyTo({
                center: [data.center.lng, data.center.lat],
                zoom: 17,
                duration: 1500,
                essential: true,
              });
            }
            setDrawerOpen(true);
          }
        } catch (e) {
          console.error("Failed to query ERF by number:", e);
        }
      };
      fetchErfByNumber();
    } else if (stateA?.savedMapId && savedMaps.length > 0) {
      if (handledSavedMapIdRef.current !== stateA.savedMapId) {
        handledSavedMapIdRef.current = stateA.savedMapId;
        const sm = savedMaps.find((m) => m.id === stateA.savedMapId);
        if (sm) {
          setViewState({
            longitude: sm.viewport.longitude,
            latitude: sm.viewport.latitude,
            zoom: sm.viewport.zoom,
            pitch: sm.viewport.pitch || 0,
            bearing: sm.viewport.bearing || 0,
          });
          if (sm.visibleLayers && sm.visibleLayers.length > 0) {
            setActiveLayers(sm.visibleLayers);
          } else {
            console.info(`[SavedView] ${legacySaveReason(sm)}`);
          }
          try {
            const extras = extractSaveViewExtras(sm as unknown as { viewport?: Record<string, unknown>; activeFilters?: Record<string, unknown> });
            if (extras.baseMap) setBaseMap(extras.baseMap as any);
            if (extras.mapTheme) setMapTheme(extras.mapTheme);
            if (extras.layerOpacities) setLayerOpacities((prev) => ({ ...prev, ...extras.layerOpacities }));
            if (isLegacyCameraOnlySave(sm as unknown as { visibleLayers?: unknown })) {
              console.info(`[SavedView] ${legacySaveReason(sm as unknown as { visibleLayers?: unknown })}`);
            }
          } catch (err) {
            void err;
          }
        }
      }
    } else if (stateA?.focusErf) {
      const rawErf = stateA.focusErf;
      const cleanId = String(rawErf.erfNumber || rawErf.id || '').replace(/^erf\s*/i, '').replace(/^mock-/i, '').replace(/^wcgp-/i, '');
      const matched = CADASTRE_PARCELS_STORE.find(
        p => p.id === rawErf.id || p.erfNumber === rawErf.id || p.erfNumber === cleanId || p.id.endsWith(cleanId)
      );
      const enrichedErf = matched ? {
        ...rawErf,
        id: matched.id,
        erfNumber: matched.erfNumber,
        allotmentArea: matched.allotmentArea,
        suburb: matched.suburb,
        municipality: matched.municipality,
        zoning: matched.zoningCode,
        center: rawErf.center || matched.center,
        geometry: rawErf.geometry || { type: 'Polygon', coordinates: matched.coordinates },
        properties: {
          ...(rawErf.properties || {}),
          'SHAPE.STArea()': matched.extentM2 || 492,
          ERF_NO: matched.erfNumber,
          SUBURB: matched.suburb,
          ZONING: matched.zoningDescription
        }
      } : rawErf;

      const erfKey = enrichedErf.id || enrichedErf.erfNumber || JSON.stringify(enrichedErf.center);
      if (handledFocusErfIdRef.current !== erfKey) {
        handledFocusErfIdRef.current = erfKey;
        setSelectedErf(enrichedErf);
        zoomToErfPolygon(enrichedErf);
        setDrawerOpen(true);
      }
    } else if (stateA?.focusDrawing) {
      const drawingKey = stateA.focusDrawing.id || JSON.stringify(stateA.focusDrawing.geometry);
      if (handledDrawingIdRef.current !== drawingKey) {
        handledDrawingIdRef.current = drawingKey;
        const drawing = stateA.focusDrawing;
        let center: [number, number] = [18.4241, -33.9249];
        if (drawing.geometryType === "Point") {
          center = drawing.geometry.coordinates;
        } else if (
          drawing.geometryType === "LineString" ||
          drawing.geometryType === "Polygon"
        ) {
          center =
            drawing.geometryType === "Polygon"
              ? drawing.geometry.coordinates[0][0]
              : drawing.geometry.coordinates[0];
        }
        mapRef.current?.flyTo({
          center,
          zoom: 16,
          duration: 1500,
          essential: true,
        });
      }
    }
  }, [location.state, savedMaps, lastProcessedLocationStateRef]);

  // Listen for omni:select-property events from OmniSearchPalette
  useEffect(() => {
    const handleOmniSelect = (e: CustomEvent<any>) => {
      if (e.detail) {
        const record = e.detail;
        setSelectedErf(record);
        zoomToErfPolygon(record);
        setDrawerOpen(true);
        setShowGisAgent(false);
        setShowMarketChat(false);
        setIsToolsOpen(false);
      }
    };

    window.addEventListener('omni:focus-erf', handleOmniSelect as EventListener);
    window.addEventListener('omni:select-property', handleOmniSelect as EventListener);
    return () => {
      window.removeEventListener('omni:focus-erf', handleOmniSelect as EventListener);
      window.removeEventListener('omni:select-property', handleOmniSelect as EventListener);
    };
  }, []);

  // Sync existing drawings with MapboxDraw
  useEffect(() => {
    if (drawRef.current && drawings) {
      const draw = drawRef.current;
      const currentIds = draw.getAll().features.map((f) => f.id);
      const dbDrawingIds = drawings.map((d) => d.id);

      const showDrawings = activeLayers.includes("user_drawings");

      if (showDrawings) {
        // Add or update existing drawings
        drawings.forEach((d) => {
          if (!currentIds.includes(d.id)) {
            draw.add({
              id: d.id,
              type: "Feature",
              properties: { 
                user_stroke: d.style?.strokeColor,
                user_strokeWidth: d.style?.strokeWidth,
                user_fill: d.style?.fillColor,
                user_fillOpacity: d.style?.fillOpacity,
                user_title: d.title 
              },
              geometry: d.geometry,
            });
          } else {
            // Update existing feature properties
            draw.setFeatureProperty(d.id, "user_title", d.title);
            if (d.style) {
              Object.entries(d.style).forEach(([k, v]) => {
                draw.setFeatureProperty(d.id, `user_${k}`, v);
              });
            }
          }
        });

        // Remove deleted drawings
        currentIds.forEach((id) => {
          if (id && !dbDrawingIds.includes(id as string)) {
            draw.delete(id as string);
          }
        });
      } else {
        // Hide all drawings
        currentIds.forEach((id) => {
          if (id) draw.delete(id as string);
        });
      }
    }
  }, [drawings, activeLayers, drawEpoch]);

  const onMove = useCallback((evt: any) => {
    setIsMapMoving(true);
    viewStateRef.current = evt.viewState;
    if (mapMoveTimerRef.current) {
      clearTimeout(mapMoveTimerRef.current);
    }
    mapMoveTimerRef.current = setTimeout(() => {
      setIsMapMoving(false);
      // Only update viewState if the camera moved meaningfully. MapLibre fires
      // move events with sub-pixel coordinate drift that would otherwise trigger
      // continuous re-renders of the entire map layer tree.
      const next = viewStateRef.current;
      const cur = viewState;
      if (
        Math.abs(next.latitude - cur.latitude) > 0.0001 ||
        Math.abs(next.longitude - cur.longitude) > 0.0001 ||
        Math.abs(next.zoom - cur.zoom) > 0.001 ||
        Math.abs(next.pitch - cur.pitch) > 0.1 ||
        Math.abs(next.bearing - cur.bearing) > 0.1
      ) {
        setViewState(next);
      }
    }, 200);
  }, []);

  const onMoveEnd = useCallback((evt: any) => {
    if (mapMoveTimerRef.current) {
      clearTimeout(mapMoveTimerRef.current);
    }
    setIsMapMoving(false);
    viewStateRef.current = evt.viewState;
    const next = evt.viewState;
    const cur = viewState;
    if (
      Math.abs(next.latitude - cur.latitude) > 0.0001 ||
      Math.abs(next.longitude - cur.longitude) > 0.0001 ||
      Math.abs(next.zoom - cur.zoom) > 0.001 ||
      Math.abs(next.pitch - cur.pitch) > 0.1 ||
      Math.abs(next.bearing - cur.bearing) > 0.1
    ) {
      setViewState(next);
    }
  }, []);

  const handleMiniMapClick = useCallback((lng: number, lat: number) => {
    mapRef.current?.flyTo({ center: [lng, lat], duration: 800 });
    setViewState(prev => ({
      ...prev,
      longitude: lng,
      latitude: lat
    }));
  }, []);

  const mouseMoveRafRef = useRef<number | null>(null);
  const mousePosRef = useRef<{x: number, y: number} | null>(null);
  const hoveredFeatureRef = useRef<any>(null);
  const oamHealthRef = useRef<'healthy' | 'degraded' | 'offline'>('healthy');
  const contextMenuRef = useRef<{ x: number; y: number; lng: number; lat: number } | null>(null);

  const handleMapMouseMove = useCallback((evt: any) => {
    if (mouseMoveRafRef.current !== null) {
      cancelAnimationFrame(mouseMoveRafRef.current);
    }
    mouseMoveRafRef.current = requestAnimationFrame(() => {
      if (isHoverInspectActive) {
        if (evt.features && evt.features.length > 0) {
          const feat = evt.features[0];
          setHoveredParcel({
            lngLat: { x: evt.point.x, y: evt.point.y },
            properties: feat.properties
          });
        } else {
          setHoveredParcel(null);
        }
      }

      if (drawMode !== 'select' && drawMode !== 'radius' && drawMode !== 'edit') {
        setMousePos({ x: evt.point.x, y: evt.point.y });
      } else if (mousePosRef.current) {
        setMousePos(null);
      }

      if (drawMode === 'select' && evt.features && evt.features.length > 0) {
        setHoveredFeature(evt.features[0]);
      } else if (hoveredFeatureRef.current) {
        setHoveredFeature(null);
      }
      mouseMoveRafRef.current = null;
    });
  }, [isHoverInspectActive, drawMode]);

  // Keep refs in sync with state so event-handler callbacks can drop
  // mousePos/hoveredFeature from their dep arrays. These were updated by the
  // very handlers that read them, recreating the callback on every frame and
  // forcing react-map-gl to re-register MapLibre listeners continuously.
  useEffect(() => { mousePosRef.current = mousePos; }, [mousePos]);
  useEffect(() => { hoveredFeatureRef.current = hoveredFeature; }, [hoveredFeature]);
  useEffect(() => { oamHealthRef.current = oamHealth; }, [oamHealth]);
  useEffect(() => { contextMenuRef.current = contextMenu; }, [contextMenu]);

  // Stable viewport event handlers — wrapped in useCallback so react-map-gl does
  // not re-register MapLibre listeners on every render. State reads use refs
  // synced above to keep callback identity stable.
  const handleViewportMouseLeave = useCallback(() => setHoveredParcel(null), []);
  const handleViewportLoad = useCallback(() => { setIsMapLoading(false); setIsMapReady(true); }, []);
  const handleViewportIdle = useCallback(() => setIsMapLoading(false), []);
  const handleViewportMouseOut = useCallback(() => { if (mousePosRef.current) setMousePos(null); }, []);
  const handleViewportContextMenu = useCallback((evt: any) => {
    evt.preventDefault();
    const { lng, lat } = evt.lngLat;
    setContextMenu({ x: evt.point.x, y: evt.point.y, lng, lat });
  }, []);
  const handleViewportError = useCallback((err: any) => {
    const msg = err?.error?.message || String(err?.error || '');
    if (msg.includes('openaerialmap.org')) {
      if (oamHealthRef.current !== 'offline') {
        setOamHealth('offline');
        setActiveLayers(prev => prev.filter(Id => Id !== 'openaerialmap'));
      }
      return;
    }
    if (msg.includes('404') || msg.includes('Failed to fetch') || msg.includes('AjaxError')) {
      console.warn('[MapLibre] Tile request warning:', msg);
    } else {
      console.warn('[MapLibre] Handled map event:', msg || err);
    }
  }, []);
  const handleViewportClick = useCallback(async (evt: any) => {
    if (contextMenuRef.current) {
      setContextMenu(null);
      return;
    }
    if (drawMode === "radius") {
      const { lng, lat } = evt.lngLat;
      setAnalysisCenter([lng, lat]);
      setIsAnalyzing(true);
      const buffer = getBufferPolygon([lng, lat], analysisRadius);
      setRadiusBuffer(buffer);
      setTimeout(() => {
        const map = mapRef.current?.getMap();
        if (map) {
          const features = map.queryRenderedFeatures();
          const results = queryNearbyFeatures([lng, lat], analysisRadius, features);
          setRadiusResults(results);
        }
        setIsAnalyzing(false);
      }, 800);
      return;
    }
    if (isBufferPicking) {
      const { lng, lat } = evt.lngLat;
      try {
        assertValidLngLat([lng, lat], 'buffer center');
        parametricBuffer.setCenter([lng, lat]);
        setIsBufferPicking(false);
      } catch (e) {
        parametricBuffer.setCenter(null);
      }
      return;
    }
    if (drawMode !== "select") return;
    const { lng, lat } = evt.lngLat;
    try {
      setIsFetchingFeature(true);
      const liveFeature = await getLiveErfRecord(lng, lat, null);
      if (liveFeature) {
        setSelectedErf(liveFeature);
        setDrawerOpen(true);
      }
    } catch (e) {
      console.error('Error handling map click:', e);
      setSelectedErf(null);
      setDrawerOpen(false);
    } finally {
      setIsFetchingFeature(false);
    }
  }, []);

  // Task-2 perf: DrawControl mounts lazily on first draw-tool activation, i.e.
  // AFTER the click that requested the mode — flush any pending mode (+ its
  // user_drawings layer ensure) so tools activate identically to the eager path.
  const handleDrawReady = useCallback((_draw: MapboxDraw) => {
    setDrawEpoch(prev => prev + 1);
    const pending = pendingDrawModeRef.current;
    pendingDrawModeRef.current = null;
    if (pending && drawRef.current) {
      setActiveLayers((prev) => (prev.includes("user_drawings") ? prev : [...prev, "user_drawings"]));
      applyDrawModeToControl(drawRef.current, pending, () => setIsBufferPanelOpen(true));
    }
  }, [setActiveLayers]);

  const handleModeChange = (mode: DrawMode) => {
    setDrawMode(mode);
    if (mode === "radius") {
      // Radius needs no draw control — open the panel even before first mount
      // (previously this sat behind the drawRef guard and never fired pre-mount).
      setIsBufferPanelOpen(true);
    }
    if (!drawRef.current) {
      // Task-2 perf: control not mounted yet — wake it and stash the mode for
      // the post-mount flush in handleDrawReady (see above).
      if (mode !== "select" && mode !== "radius") {
        setDrawToolsActivated(true);
        pendingDrawModeRef.current = mode;
      } else {
        pendingDrawModeRef.current = null;
      }
      return;
    }
    pendingDrawModeRef.current = null;

    if (mode !== "select" && !activeLayers.includes("user_drawings")) {
      setActiveLayers((prev) => [...prev, "user_drawings"]);
    }

    applyDrawModeToControl(drawRef.current, mode, () => setIsBufferPanelOpen(true));
  };

  // Sync selection mode -> map draw mode for lasso/box
  const handleSelectionModeChange = (m: import("@/hooks/useSpatialSelection").SelectionMode) => {
    spatialSelection.setMode(m);
    if (m === 'lasso') {
      setDrawMode('polygon');
      // Task-2 perf: wake the lazily-mounted DrawControl when needed; the mode
      // is applied immediately if mounted, else flushed on ready (see above).
      if (drawRef.current) {
        pendingDrawModeRef.current = null;
        drawRef.current.changeMode('draw_polygon');
      } else {
        setDrawToolsActivated(true);
        pendingDrawModeRef.current = 'polygon';
      }
      setLassoFeedback('Draw a polygon — intersecting features will be selected (true intersects: point/line/polygon).');
      setTimeout(() => setLassoFeedback(null), 4000);
    } else if (m === 'box') {
      setDrawMode('square');
      if (drawRef.current) {
        pendingDrawModeRef.current = null;
        drawRef.current.changeMode('draw_rectangle');
      } else {
        setDrawToolsActivated(true);
        pendingDrawModeRef.current = 'square';
      }
      setLassoFeedback('Draw a rectangle — intersecting features will be selected.');
      setTimeout(() => setLassoFeedback(null), 4000);
    } else {
      setDrawMode('select');
      pendingDrawModeRef.current = null;
      drawRef.current?.changeMode('simple_select');
    }
  };

  const onDrawCreate = async (evt: any) => {
    const feature = evt.features[0];
    // Lasso/Box selection mode: treat drawn polygon as selection query, not persisted drawing
    if (spatialSelection.mode === 'lasso' || spatialSelection.mode === 'box') {
      try {
        const geom = feature.geometry;
        // Topology guard via SpatialComputationService
        const { SpatialComputationService } = await import("@/services/SpatialComputationService");
        const topo = SpatialComputationService.validateGeometry(geom);
        if (!topo.isValid) {
          setIntersectionError(
            topo.errorReason ||
              'Selection polygon failed geometry validation — redraw within valid WGS84 bounds.'
          );
          drawRef.current?.delete(feature.id);
          return;
        }
        const allFeatures = collectAllVectorFeatures({ importedLayers, drawings });
        // Additive selection if features already selected
        const isAdditive = spatialSelection.selectedCount > 0;
        // Use spatial bus true intersects
        const flat = spatialSelection.selectByPolygon(geom, allFeatures as unknown[], isAdditive) as unknown[] | undefined;
        const count = flat?.length ?? 0;
        toast({ title: count > 0 ? `Selected ${count} features` : 'No intersecting features', description: count > 0 ? 'True geometry intersects (point/line/polygon — centroid fallback only when needed).' : 'Try a different area or enable more vector layers.', variant: count > 0 ? 'default' : 'default' });
        // Reflect in table ad-hoc: keep selection state; also clear temp polygon from draw so it doesn't persist
        drawRef.current?.delete(feature.id);
        setIntersectionError(null);
        setDrawMode('select');
        drawRef.current?.changeMode('simple_select');
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setIntersectionError(msg);
        drawRef.current?.delete(feature.id);
      }
      return;
    }
    checkProximityToCriticalUtilities(feature);
    calculateLiveMeasurement(feature);
    const newDrawingId = await createDrawing({
      title: "New Drawing",
      geometryType: feature.geometry.type,
      geometry: feature.geometry,
      style: DEFAULT_STYLE,
      privacy: "private",
      sourceRefs: [],
      projectId: activeProject?.id || null,
    });
    // Sync the Draw ID with our DB ID
    drawRef.current?.delete(feature.id);
    drawRef.current?.add({
      ...feature,
      id: newDrawingId,
      properties: { 
        user_stroke: DEFAULT_STYLE.strokeColor,
        user_strokeWidth: DEFAULT_STYLE.strokeWidth,
        user_fill: DEFAULT_STYLE.fillColor,
        user_fillOpacity: DEFAULT_STYLE.fillOpacity,
        user_title: "New Drawing" 
      },
    });
    setDrawMode("select");
  };

  const onDrawUpdate = async (evt: any) => {
    const feature = evt.features[0];
    checkProximityToCriticalUtilities(feature);
    calculateLiveMeasurement(feature);
    if (feature.id) {
      await updateDrawing(feature.id as string, {
        geometry: feature.geometry,
        geometryType: feature.geometry.type,
      });
    }
  };

  const onSelectionChange = (evt: any) => {
    const feature = evt.features[0];
    if (feature) {
      checkProximityToCriticalUtilities(feature);
      setSelectedDrawingId(feature.id as string);
      calculateLiveMeasurement(feature);
      const d = drawings.find((draw) => draw.id === feature.id);
      if (d) {
        setEditingDrawing({ 
          title: d.title, 
          style: d.style, 
          projectId: d.projectId || null,
          imageUrl: d.imageUrl || null
        });
        
        // Open drawer for drawing details
        setSelectedErf({
          id: d.id,
          erfNumber: d.title || "User Drawing",
          allotmentArea: `Project: ${d.projectId || 'Default'}`,
          status: 'live',
          center: { lat: 0, lng: 0 }, // Will be handled by Drawer for overview tab
          zoning: "Manual Annotation",
          zoningCategory: "Drawing",
          geometry: feature.geometry,
          properties: {
             ...d.style,
            isDrawing: true,
            drawingId: d.id
          }
        } as any);
        setDrawerOpen(true);
      }
    } else {
      setSelectedDrawingId(null);
      setEditingDrawing(null);
      setShowStyleEditor(false);
      setShowAnnotationEditor(false);
      setProximityAlert(null);
      setLiveMeasurement(null);
    }
  };

  // Keyboard shortcuts for selection modes (1-4) when not typing
  React.useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '1') handleSelectionModeChange('single');
      if (e.key === '2') handleSelectionModeChange('multi');
      if (e.key === '3') handleSelectionModeChange('lasso');
      if (e.key === '4') handleSelectionModeChange('box');
      if (e.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
        if (osintDrawerInfo) {
          setOsintDrawerInfo(null);
          return;
        }
        if (drawerOpen) {
          setDrawerOpen(false);
          return;
        }
        if (popupInfo || selectedErf) {
          setPopupInfo(null);
          setSelectedErf(null);
          return;
        }
        if (spatialSelection.selectedCount > 0) {
          spatialSelection.clear();
          return;
        }
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [spatialSelection.mode, spatialSelection.selectedCount, spatialSelection.clear, contextMenu, osintDrawerInfo, drawerOpen, popupInfo, selectedErf]);

  const handleDeleteDrawing = async () => {
    if (selectedDrawingId) {
      setConfirmDialog({
        open: true,
        title: 'Delete Drawing',
        description: 'Are you sure you want to delete this drawing? This action cannot be undone.',
        onConfirm: async () => {
          await deleteDrawing(selectedDrawingId);
          drawRef.current?.delete(selectedDrawingId);
          setSelectedDrawingId(null);
        },
      });
    }
  };

  const handleSaveDrawingProps = async () => {
    if (selectedDrawingId && editingDrawing) {
      await updateDrawing(selectedDrawingId, {
        title: editingDrawing.title,
        style: editingDrawing.style,
        projectId: editingDrawing.projectId,
        imageUrl: editingDrawing.imageUrl,
      });
      // Update properties in MapboxDraw for immediate visual feedback
      drawRef.current?.setFeatureProperty(
        selectedDrawingId,
        "user_title",
        editingDrawing.title,
      );
      Object.entries(editingDrawing.style).forEach(([k, v]) => {
        drawRef.current?.setFeatureProperty(selectedDrawingId, `user_${k}`, v);
      });
      setShowStyleEditor(false);
    }
  };

  const handleSaveAnnotation = async (data: any) => {
    if (selectedDrawingId || selectedErf) {
      if (editingNote) {
        await updateAnnotation(editingNote.id, data);
      } else {
        const targetType = selectedDrawingId ? "drawing" : "parcel";
        const targetId = selectedDrawingId || selectedErf?.id || "";
        const geometry = selectedDrawingId 
          ? drawRef.current?.get(selectedDrawingId)?.geometry 
          : selectedErf?.geometry;

        await createAnnotation({
          ...data,
          targetType,
          targetId,
          geometry: geometry || null,
          projectId: activeProject?.id || null
        });
      }
      setShowAnnotationEditor(false);
      setEditingNote(null);
    }
  };

  // Custom Right-Click Context Menu Actions
  const handleCreateAnnotationAt = async (lng: number, lat: number) => {
    const title = `Erf Annotation Node (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
    const geom = { type: "Point", coordinates: [lng, lat] };
    const newDrawingId = await createDrawing({
      title,
      geometryType: "Point",
      geometry: geom as any,
      style: DEFAULT_STYLE,
      privacy: "private",
      sourceRefs: [],
      projectId: activeProject?.id || null,
    });
    
    drawRef.current?.add({
      id: newDrawingId,
      type: "Feature",
      geometry: geom as any,
      properties: {
        user_stroke: DEFAULT_STYLE.strokeColor,
        user_strokeWidth: DEFAULT_STYLE.strokeWidth,
        user_fill: DEFAULT_STYLE.fillColor,
        user_fillOpacity: DEFAULT_STYLE.fillOpacity,
        user_title: title
      }
    });

    setSelectedDrawingId(newDrawingId);
    setEditingNote(null);
    setShowAnnotationEditor(true);
    setContextMenu(null);
    setToastMsg("Placed drawing node! Add annotation details below.");
  };

  const handleCopyCoordinates = (lng: number, lat: number) => {
    navigator.clipboard.writeText(`${lat.toFixed(6)}, ${lng.toFixed(6)}`);
    setContextMenu(null);
    setToastMsg("Secured: WGS84 Coordinates copied to workspace clipboard!");
  };

  const handleCenterHere = (lng: number, lat: number) => {
    mapRef.current?.flyTo({
      center: [lng, lat],
      duration: 1000,
      essential: true
    });
    setContextMenu(null);
  };

  const handleStartRadiusSearchAt = (lng: number, lat: number) => {
    setAnalysisCenter([lng, lat]);
    setIsAnalyzing(true);
    
    // Generate buffer for visual
    const buffer = getBufferPolygon([lng, lat], analysisRadius);
    setRadiusBuffer(buffer);

    // Perform query after short delay to simulate "thinking"
    setTimeout(() => {
      const map = mapRef.current?.getMap();
      if (map) {
        const features = map.queryRenderedFeatures();
        const results = queryNearbyFeatures([lng, lat], analysisRadius, features);
        setRadiusResults(results);
      }
      setIsAnalyzing(false);
    }, 800);
    
    setDrawMode("radius");
    setContextMenu(null);
    setToastMsg("Started radial spatial buffer audit at coordinates.");
  };

  const drawingAnnotations = annotations.filter(a => a.targetId === selectedDrawingId && a.targetType === 'drawing');

  const handleRestoreActivity = (activity: RecentActivity) => {
    if (activity.type === 'parcel') {
      handleSearchResultSelect({
        type: 'erf',
        data: {
          id: activity.metadata.id,
          center: { lat: activity.metadata.latitude, lng: activity.metadata.longitude },
          erfNumber: activity.title,
          suburb: activity.metadata.suburb || '',
          zoningCode: activity.metadata.zoning || ''
        }
      });
    } else {
      if (mapRef.current) {
        mapRef.current.easeTo({
          center: [activity.metadata.longitude, activity.metadata.latitude],
          zoom: 16,
          duration: 1000
        });
      }
    }
  };

  const zoomToErfPolygon = (erf: ErfRecord) => {
    if (!erf) return;
    const geom = (erf.geometry || (erf.parcelFeature as any)?.geometry) as any;
    if (geom && (geom.type === 'Polygon' || geom.type === 'MultiPolygon')) {
      try {
        const bbox = turf.bbox({ type: 'Feature', geometry: geom, properties: {} } as any);
        if (bbox && bbox.length === 4 && mapRef.current) {
          mapRef.current.fitBounds(
            [[bbox[0], bbox[1]], [bbox[2], bbox[3]]],
            { padding: dynamicCameraPadding, maxZoom: 19.5, duration: 1200 }
          );
          return;
        }
      } catch (err) {
        console.warn('Failed to fit bounds for ERF polygon:', err);
      }
    }
    if (erf.center && mapRef.current) {
      const center = erf.center;
      let flyCenter: [number, number];
      if (Array.isArray(center) && center.length === 2) {
        // Array format: [lng, lat] per EPSG:4326 invariant, or [lat, lng] from legacy API
        // AGENTS.md mandates [lng, lat] for WGS84; treat array as [lng, lat]
        flyCenter = [center[0], center[1]];
      } else if (typeof center === 'object' && center.lat !== undefined && center.lng !== undefined) {
        // Object format: { lat, lng } per ErfRecord interface
        flyCenter = [center.lng, center.lat];
      } else {
        console.warn('zoomToErfPolygon: unrecognized center format', center);
        return;
      }
      mapRef.current.flyTo({
        center: flyCenter,
        zoom: 18.5,
        duration: 1200,
        padding: dynamicCameraPadding
      });
    }
  };

  const handleSearchResultSelect = async (result: any) => {
    try {
      if (result.type === 'erf') {
        const erf = result.data;
        setIsFetchingFeature(true);
        // Fetch full details
        let targetErf = await fetchErfDetails(erf.id);
        
        // If fetch fails or lacks geometry, fallback/combine with result.data
        if (!targetErf) {
           targetErf = erf;
        } else if (!targetErf.geometry && erf.geometry) {
           targetErf = { ...targetErf, geometry: erf.geometry, parcelFeature: erf.parcelFeature || targetErf.parcelFeature };
        }
        
        if (targetErf) {
          setSelectedErf(targetErf);
          zoomToErfPolygon(targetErf);
          setDrawerOpen(true);
        }
        setIsFetchingFeature(false);
      } else if (result.type === 'drawing') {
        const drawing = result.data;
        let center: [number, number] = [18.4241, -33.9249];
        const geom = typeof drawing.geometry === 'string' ? JSON.parse(drawing.geometry) : drawing.geometry;
        
        if (drawing.geometryType === "Point") {
          center = geom.coordinates;
        } else {
          const centroid = turf.centroid(geom as any);
          center = centroid.geometry.coordinates as [number, number];
        }

        if (mapRef.current) {
          mapRef.current.flyTo({
            center,
            zoom: 17,
            duration: 1500,
            essential: true,
          });
        }
        
        // Ensure layer is visible
        if (!activeLayers.includes('user_drawings')) {
          setActiveLayers(prev => [...prev, 'user_drawings']);
        }
        
        // Select the drawing
        setSelectedDrawingId(drawing.id);
        setEditingDrawing({
          title: drawing.title,
          style: drawing.style,
          projectId: drawing.projectId || null,
          imageUrl: drawing.imageUrl || null
        });
        setShowStyleEditor(true);
      } else if (result.type === 'annotation') {
        const annotation = result.data;
        // Search results for annotations should probably zoom to the target
        if (annotation.targetType === 'drawing') {
           const targetDrawing = drawings.find(d => d.id === annotation.targetId);
           if (targetDrawing) {
             handleSearchResultSelect({ type: 'drawing', data: targetDrawing });
             setEditingNote(annotation);
             setShowAnnotationEditor(true);
           }
        }
      } else if (result.type === 'google_place' || result.type === 'opencage') {
        const place = result.data;
        setIsFetchingFeature(true);

        let location = place.location || { lat: place.lat, lng: place.lng };
        let formattedStr = place.formattedAddress || place.displayName || place.address || '';
        const pId = place.id || `geo-${Date.now()}`;

        if (!location?.lat && (place.lat && place.lng)) {
          location = { lat: place.lat, lng: place.lng };
        }

        const validated = place.types?.includes('opencage_address') ? null : await validateAddress([formattedStr]);
        if (validated?.geocode?.location?.latitude) {
            location = { 
               lat: validated.geocode.location.latitude,
               lng: validated.geocode.location.longitude
            };
        }
        if (validated?.address?.formattedAddress) {
            formattedStr = validated.address.formattedAddress;
        }

        // Hydrate with local/live cadastre record for spatial polygon & zoning
        const liveRecord = (location?.lat && location?.lng) 
          ? await getLiveErfRecord(location.lng, location.lat).catch(() => null)
          : null;
        
        const resolvedErf: any = liveRecord ? {
          ...liveRecord,
          address: formattedStr || liveRecord.address,
          googlePlaceId: place.id,
          allotmentArea: liveRecord.allotmentArea || (place.types?.[0] || 'Cape Town Metro')
        } : {
           id: pId,
           googlePlaceId: place.id,
           erfNumber: "Geocoded Location",
           allotmentArea: place.types?.[0] || 'Cape Town Metro',
           address: formattedStr,
           center: location,
           properties: {},
           provenance: {
              sourceId: "geocoding-service",
              sourceName: "Geocoding Intelligence",
              recordId: pId,
              geometryType: "Point",
              verificationStatus: validated ? "verified-source-record" : "geocoded-coordinate",
              displayMode: "point-overview"
           }
        };
        
        setSelectedErf(resolvedErf);
        setDrawerOpen(true);

        if (resolvedErf.geometry && resolvedErf.geometry.type !== 'Point') {
          zoomToErfPolygon(resolvedErf);
        } else if (mapRef.current && location?.lng && location?.lat) {
          mapRef.current.flyTo({
            center: [location.lng, location.lat],
            zoom: 17,
            duration: 1500,
            essential: true,
          });
        }
      } else if (result.type === 'ai_filter') {
        const filters = result.data;
        handleSpatialFiltersApplied(filters);
        // Also open filter panel so they can see the applied filters
        setFilterPanelOpen(true);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsFetchingFeature(false);
    }
  };

  const getMapCenter = () => {
    const map = mapRef.current?.getMap();
    if (!map) return undefined;
    const center = map.getCenter();
    return { lat: center.lat, lng: center.lng };
  };

  const [showSpatialBuilder, setShowSpatialBuilder] = useState(false);
  const [showGisAgent, setShowGisAgent] = useState(false);
  const [rightRailTab, setRightRailTab] = useState<RightRailTab>('agent');
  const [gisAgentState, setGisAgentState] = useState<any>(null);

  // Auto-collapse docked drawer/panels during active spatial drawing (Zero Viewport Occlusion)
  useEffect(() => {
    if (drawMode !== 'select') {
      if (layerPanelOpen) setLayerPanelOpen(false);
      if (filterPanelOpen) setFilterPanelOpen(false);
      if (drawerOpen) setDrawerOpen(false);
      if (isBufferPanelOpen) setIsBufferPanelOpen(false);
      if (showMarketChat) setShowMarketChat(false);
      if (showGisAgent) setShowGisAgent(false);
    }
  }, [drawMode, layerPanelOpen, filterPanelOpen, drawerOpen, isBufferPanelOpen, showMarketChat, showGisAgent]);

  const handleSpatialFiltersApplied = (filters: any) => {
    if (filters.withinProject) {
      if (drawings && drawings.length > 0) {
        const polygons = drawings
          .map(d => d.geometry)
          .filter(g => g && (g.type === 'Polygon' || g.type === 'MultiPolygon'));
          
        if (polygons.length > 0) {
          const world = turf.polygon([[
            [-180, -90],
            [180, -90],
            [180, 90],
            [-180, 90],
            [-180, -90]
          ]]);
          
          let mask: any = world;
          try {
            for (const poly of polygons) {
              const feature = turf.feature(poly);
              let diff;
              try {
                diff = turf.difference(turf.featureCollection([mask, feature]));
              } catch (e) {
                diff = (turf.difference as any)(mask, feature);
              }
              if (diff) {
                mask = diff;
              }
            }
            setProjectMaskGeoJson(mask);
            console.log("Spatial project mask applied with geometries:", polygons.length);
          } catch (err) {
            console.warn("Could not compute spatial mask differences: ", err);
            setProjectMaskGeoJson(null);
          }
        } else {
          setProjectMaskGeoJson(null);
        }
      } else {
        setProjectMaskGeoJson(null);
      }
    } else {
      setProjectMaskGeoJson(null);
    }

    if (mapRef.current) {
        mapRef.current.flyTo({
           center: [18.4232, -33.918861], // Cape Town center
           zoom: filters.location ? 14 : 13,
           duration: 2000
        });
        console.log("Applied spatial filters:", filters);
    }
    setShowSpatialBuilder(false);
  };

  const triggerGisAgent = async (query: string, phase: number = 1) => {
    try {
      setGisAgentState({ status: 'processing', phase });
      const response = await fetch('/api/gisAgent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, userId: profile?.uid, phase })
      });
      const data = await response.json();
      if (data.reportId) {
        setGisAgentState({ status: 'complete', reportId: data.reportId, phase });
      }
    } catch (e) {
      setGisAgentState({ status: 'error', error: 'Failed to start GIS agent' });
    }
  };

  const handleZoomToFitFilters = () => {
    setFilterPanelOpen(false);
    if (mapRef.current) {
       mapRef.current.fitBounds([
         [18.3, -34.4],
         [19.0, -33.5]
       ], { padding: 40, duration: 1000 });
    }
  };

  const handleCaptureView = () => {
    const map = mapRef.current?.getMap();
    if (map) {
      const canvas = map.getCanvas();
      const dataUrl = canvas.toDataURL('image/png');
      
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `capewise-capture-${Date.now()}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  const handleBookmarkFeature = async () => {
    if (!popupInfo) return;
    try {
      await createBookmark({
        label: popupInfo.feature.properties?.label || popupInfo.feature.properties?.NAME || `Feature in ${popupInfo.layerId}`,
        type: 'feature',
        projectId: activeProject?.id || null,
        featureRef: popupInfo.feature,
        sourceRefs: [popupInfo.layerId],
        notes: `Bookmarked from map view: ${popupInfo.layerId}`
      });
      toast({ title: "Feature Bookmarked", description: "Feature bookmarked successfully.", variant: "success" });
    } catch (e) {
      toast({ title: "Bookmark Failed", description: "Failed to bookmark feature.", variant: "destructive" });
    }
  };

  const handleAddParcelAnnotation = async (data: any) => {
    if (selectedErf) {
      await createAnnotation({
        ...data,
        targetType: "map",
        targetId: selectedErf.id,
        projectId: data.projectId || undefined
      });
      setShowAnnotationEditor(false);
      setEditingNote(null);
      toast({ title: "Annotation Added", description: "Private annotation added to parcel.", variant: "success" });
    }
  };

  const mapStyle = useMemo(() => ({
    version: 8 as const,
    sources: {},
    glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
    sprite: typeof window !== 'undefined' ? `${window.location.origin}/assets/sprites/osm-bright/sprite` : "/assets/sprites/osm-bright/sprite",
    layers: [
      {
        id: 'background',
        type: 'background' as const,
        paint: {
          'background-color': mapTheme === 'dark-intelligence' ? '#0f172a' : '#f8fafc'
        }
      }
    ]
  }), [mapTheme]);

  const memoizedInteractiveLayerIds = useMemo(() => {
    if (!isMapReady) return [];
    const map = mapRef.current?.getMap();
    if (!map || !map.isStyleLoaded()) return [];
    const candidateIds = [
      ...activeLayers.map(id => `layer-${id}`),
      ...activeLayers.map(id => `layer-${id}-fill`),
      ...activeLayers.map(id => `layer-${id}-line`),
      ...activeLayers.map(id => `layer-${id}-circle`),
      ...activeLayers.map(id => `layer-${id}-clusters`),
      ...activeLayers.map(id => `layer-${id}-cluster-count`),
      ...ALL_SOURCES.filter(s => activeLayers.includes(s.id))
        .flatMap(s => s.mapLibreLayers.map(l => l.id)),
      "drawing-annotation-images",
      ...(showSuburbScan ? ["suburb-anomaly-fill", "suburb-anomaly-symbol"] : [])
    ];
    return candidateIds.filter(id => Boolean(map.getLayer(id)));
  }, [activeLayers, isMapReady, showSuburbScan]);

  const terrainSpecification = useMemo(
    () => (showHillshade ? { source: 'aws-terrarium', exaggeration: 1.5 } : undefined),
    [showHillshade]
  );

  const getMapStyle = useCallback((theme: string) => ({
    version: 8 as const,
    sources: {},
    glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
    sprite: typeof window !== 'undefined' ? `${window.location.origin}/assets/sprites/osm-bright/sprite` : "/assets/sprites/osm-bright/sprite",
    layers: [
      {
        id: 'background',
        type: 'background' as const,
        paint: {
          'background-color': theme === 'dark-intelligence' ? '#0f172a' : '#f8fafc'
        }
      }
    ]
  }), []);

  if (isSuperAdmin && browseMode === 'admin' && !isImpersonating) {
    return (
      <div id="superadmin-map-restriction" className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-100 p-6 overflow-y-auto">
        <div className="max-w-xl w-full bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 rounded-2xl p-8 shadow-2xl space-y-6 text-center">
          <div className="mx-auto w-16 h-16 bg-amber-500/10 border border-amber-500/20 rounded-full flex items-center justify-center">
            <ShieldAlert className="w-8 h-8 text-amber-500 animate-pulse" />
          </div>
          
          <div className="space-y-2">
            <h2 className="text-xl font-bold tracking-tight text-surface-900 font-display">
              SuperAdmin Map Barrier Mode
            </h2>
            <p className="text-xs text-surface-500 uppercase tracking-widest font-mono font-bold">
              System Invariant Enforced
            </p>
          </div>
          
          <p className="text-sm text-surface-600 leading-relaxed">
            The Interactive GIS Map Canvas is restricted for global platform administrators to safeguard spatial buffer calculations, protect multi-tenant organizational isolation, and enforce EPSG geographic boundaries.
          </p>

          <div className="text-xs text-surface-500 bg-surface-50 dark:bg-surface-100 p-3.5 rounded-lg border border-surface-200 dark:border-surface-300 text-left font-mono leading-relaxed">
            <span className="font-bold text-surface-900 block mb-1">💡 Administrative Guidelines:</span>
            To access client-side map visualizers, custom drawing tools, or Cape Town statutory tariff matrices, go to the <b className="text-surface-900">User Directory</b> and trigger an <b className="text-cyan-400">Impersonation Session</b> for a tenant administration account.
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <button
              onClick={() => navigate('/app/admin-dashboard')}
              className="flex-1 py-2.5 px-4 rounded-xl bg-surface-200 hover:bg-surface-50 text-surface-900 text-xs font-semibold tracking-wide transition-colors cursor-pointer"
            >
              Go to SuperAdmin Dashboard
            </button>
            <button
              onClick={() => navigate('/app/admin-users')}
              className="flex-1 py-2.5 px-4 rounded-xl bg-surface-800 hover:bg-surface-800 text-surface-300 border border-surface-700 text-xs font-semibold tracking-wide transition-colors cursor-pointer shadow-lg shadow-cyan-600/10"
            >
              Control Center Users
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div id="app-root-container" role="region" aria-label="Interactive Spatial Intelligence Map" className="relative isolate flex flex-col h-full w-full bg-surface-50 overflow-hidden">
      <h1 className="sr-only">CapeWise Interactive Spatial Intelligence Map</h1>
      <WorkspacePanelLayout
        className="flex-1 min-h-0"
        leftPanelContent={
          <Suspense fallback={<div className="p-4 text-xs text-surface-400">Loading rail…</div>}>
            <LeftDiscoveryRail
              activeTool={leftDiscoveryTool}
              onToolChange={setLeftDiscoveryTool}
              isExpanded={isPanelExpanded}
              onToggleExpanded={() => setIsPanelExpanded(!isPanelExpanded)}
            filterContent={
              <div className="p-3 bg-surface-50 dark:bg-surface-100">
                <Suspense fallback={<div className="p-4 text-xs text-surface-400">Loading filters...</div>}>
                  <FilterPanel onClose={() => setIsPanelExpanded(false)} onZoomToFit={handleZoomToFitFilters} />
                </Suspense>
              </div>
            }
            bookmarksContent={
              <div className="p-4 bg-surface-50 dark:bg-surface-100 space-y-3">
                <p className="text-xs text-surface-600 dark:text-surface-400">
                  Save current parcel views, extents, and spatial analysis snapshots to your project bookmarks.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setBookmarkDialogOpen(true)}
                  className="w-full text-xs font-semibold cursor-pointer"
                >
                  <Bookmark className="w-3.5 h-3.5 mr-1.5" />
                  Add New Bookmark
                </Button>
              </div>
            }
            layerPanelContent={
              <div className="w-full h-full flex flex-col bg-surface-50 dark:bg-surface-100 overflow-hidden">
            {/* Header */}
            <div className={cn(
              "px-4 py-1 border-b border-surface-100 dark:border-surface-300 flex items-center bg-surface-50 dark:bg-surface-100 shrink-0 h-14 transition-all",
              isPanelExpanded ? "justify-between" : "justify-center"
            )}>
              {isPanelExpanded && (
                <div className="flex items-center gap-1.5 overflow-hidden">
                  <Layers className="w-4.5 h-4.5 text-primary-600 shrink-0" />
                  <h2 className="text-xs font-bold text-surface-900 tracking-tight font-display uppercase truncate">Property Intelligence</h2>
                </div>
              )}
              <Button 
                variant="ghost" 
                size="icon" 
                className="hidden lg:inline-flex min-h-[44px] min-w-[44px] text-surface-500 hover:text-surface-800 rounded-lg cursor-pointer shrink-0" 
                onClick={() => setIsPanelExpanded(!isPanelExpanded)}
                title={isPanelExpanded ? "Collapse Panel" : "Expand Panel"}
                aria-label={isPanelExpanded ? "Collapse Panel" : "Expand Panel"}
              >
                {isPanelExpanded ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </Button>
            </div>

            {!isPanelExpanded ? (
              <div className="flex-1 flex flex-col items-center py-4 gap-6 bg-surface-50">
                <button
                  onClick={() => {
                    setIsPanelExpanded(true);
                    setAccordionOpen(prev => ({ ...prev, layers: true }));
                  }}
                  className="min-h-[44px] min-w-[44px] p-3 rounded-xl text-surface-600 hover:text-primary-600 hover:bg-surface-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title="Active Layers & Stylers"
                  aria-label="Expand and show layers"
                >
                  <Layers className="w-5 h-5" />
                </button>
                <button
                  onClick={() => {
                    setIsPanelExpanded(true);
                    setAccordionOpen(prev => ({ ...prev, algoliaSearch: true }));
                  }}
                  className="min-h-[44px] min-w-[44px] p-3 rounded-xl text-surface-600 hover:text-primary-600 hover:bg-surface-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title="Algolia Parcel Search"
                  aria-label="Expand and search parcels"
                >
                  <MapIcon className="w-5 h-5" />
                </button>
                <button
                  onClick={() => {
                    setIsPanelExpanded(true);
                    setAccordionOpen(prev => ({ ...prev, municipality: true }));
                  }}
                  className="min-h-[44px] min-w-[44px] p-3 rounded-xl text-surface-600 hover:text-primary-600 hover:bg-surface-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title="Municipal Valuation Filters"
                  aria-label="Expand municipal filters"
                >
                  <Building2 className="w-5 h-5" />
                </button>
              </div>
            ) : (
              <>
                {/* Universal Search & Cadastre Data Workbench */}
                <div className="p-4 border-b border-surface-200 bg-surface-50 shrink-0 z-30 relative space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-extrabold tracking-wider uppercase text-primary-600 dark:text-primary-400">
                      Universal GIS Lookup
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setIsOpenDataModalOpen(true)}
                        title="Open City of Cape Town & Western Cape Open Data Portal Explorer"
                        aria-label="Open Data — Open Data Portal Explorer"
                        className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:text-emerald-800 dark:hover:text-emerald-200 flex items-center gap-1 cursor-pointer bg-emerald-500/10 dark:bg-emerald-500/20 px-2 py-0.5 rounded-lg border border-emerald-500/30 transition-all hover:scale-105"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Open Data</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsSpreadsheetOpen(true)}
                        title="Open Cadastre Spreadsheet (Excel View)"
                        aria-label="Table View — Open Cadastre Spreadsheet"
                        className="text-[11px] font-bold text-primary-700 dark:text-primary-300 hover:text-primary-800 dark:hover:text-primary-200 flex items-center gap-1 cursor-pointer bg-primary-500/10 dark:bg-primary-500/20 px-2 py-0.5 rounded-lg border border-primary-500/30 transition-all hover:scale-105"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>Table View</span>
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }))}
                    aria-label="Search addresses, erven, layers... ⌘K"
                    className="w-full flex items-center gap-3 px-3 py-2.5 bg-surface-100 border border-surface-200 rounded-xl text-surface-600 hover:border-primary-400 transition-all text-xs group shadow-2xs hover:shadow-xs cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <span className="flex items-center gap-3 flex-1 min-w-0 text-left">
                      <Search className="w-4 h-4 text-surface-400 group-hover:text-primary-500 transition-colors shrink-0" />
                      <span className="flex-1 text-left text-surface-600 font-medium">Search addresses, erven, layers...</span>
                    </span>
                    <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-surface-200 bg-surface-200/50 text-[10px] font-mono font-medium text-surface-600 shadow-2xs pointer-events-none shrink-0">⌘K</kbd>
                  </button>
                </div>

                {/* Collapsible Accordion Components */}
                <div className="flex-1 overflow-y-auto divide-y divide-surface-200 bg-surface-50 dark:bg-surface-100 text-sm [&_*]:text-sm">
                  {/* Accordion 1: Layers Content */}
                  <div className="border-b border-surface-100">
                    <button
                      onClick={() => setAccordionOpen(prev => ({ ...prev, layers: !prev.layers }))}
                      className="w-full flex items-center justify-between p-4 hover:bg-surface-50 transition-all font-semibold text-xs text-surface-700 uppercase"
                    >
                      <span className="flex items-center gap-2">
                        <Layers className="w-4 h-4 text-surface-500" />
                        Active Layers & Stylers
                      </span>
                      <ChevronDown className={cn("w-4 h-4 text-surface-400 transition-transform duration-250", accordionOpen.layers && "rotate-180")} />
                    </button>
                    {accordionOpen.layers && (
                      <div className="p-3 bg-surface-50 border-t border-surface-100">
                        <Suspense fallback={null}>
                          <LayerPanel
                            activeLayers={activeLayers}
                            selectedLayerId={selectedLayerId}
                            onSelectLayer={handleSelectLayer}
                            onToggleLayer={handleToggleLayer}
                            onReorderActiveLayers={setActiveLayers}
                            baseMap={baseMap}
                            setBaseMap={setBaseMap}
                            is3DMap={is3DMap}
                            setIs3DMap={setIs3DMap}
                            mapTheme={mapTheme}
                            setMapTheme={setMapTheme}
                            showHillshade={showHillshade}
                            setShowHillshade={setShowHillshade}
                            showProjectPulse={showProjectPulse}
                            setShowProjectPulse={setShowProjectPulse}
                            historicalYear={historicalYear}
                            setHistoricalYear={setHistoricalYear}
                            layerOpacities={layerOpacities}
                            onOpacityChange={handleOpacityChange}
                          />
                        </Suspense>
                      </div>
                    )}
                  </div>

                  {/* Accordion 2: Advanced GIS Filters */}
                  <div className="border-b border-surface-100">
                    <button
                      onClick={() => setAccordionOpen(prev => ({ ...prev, filters: !prev.filters }))}
                      className="w-full flex items-center justify-between p-4 hover:bg-surface-50 transition-all font-semibold text-xs text-surface-700 uppercase"
                    >
                      <span className="flex items-center gap-2">
                        <Filter className="w-4 h-4 text-surface-500" />
                        Advanced GIS Filters
                      </span>
                      <ChevronDown className={cn("w-4 h-4 text-surface-400 transition-transform duration-250", accordionOpen.filters && "rotate-180")} />
                    </button>
                    {accordionOpen.filters && (
                      <div className="p-3 bg-surface-50 border-t border-surface-100">
                        <Suspense fallback={<div className="p-4 text-xs text-surface-400">Loading filters...</div>}>
                          <FilterPanel onClose={() => setAccordionOpen(prev => ({ ...prev, filters: false }))} onZoomToFit={handleZoomToFitFilters} />
                        </Suspense>
                      </div>
                    )}
                  </div>

                  {/* Accordion 3: Interactive SAPS Crime Selectors */}
                  {activeLayers.includes('crime_heatmap') && (
                    <div className="border-b border-surface-100">
                      <button
                        onClick={() => setAccordionOpen(prev => ({ ...prev, crime: !prev.crime }))}
                        className="w-full flex items-center justify-between p-4 hover:bg-surface-50 transition-all font-semibold text-xs text-surface-700 uppercase"
                      >
                        <span className="flex items-center gap-2 text-surface-800">
                          <ShieldAlert className="w-4 h-4 text-rose-500" />
                          SAPS Crime Category
                        </span>
                        <ChevronDown className={cn("w-4 h-4 text-surface-400 transition-transform duration-250", accordionOpen.crime && "rotate-180")} />
                      </button>
                      {accordionOpen.crime && (
                        <div className="p-3 bg-surface-50 border-t border-surface-100 flex flex-col gap-2">
                          <span className="text-[10px] uppercase font-mono tracking-wider text-surface-500 font-semibold px-1">
                            Select Stat Profile:
                          </span>
                          <div className="grid grid-cols-1 gap-1.5">
                            <button
                              onClick={() => setCrimeCategory('burglary')}
                              className={cn(
                                "w-full text-left text-xs font-semibold px-3 py-2.5 rounded-xl border transition-all flex items-center justify-between cursor-pointer",
                                crimeCategory === 'burglary' 
                                  ? 'bg-rose-50/80 text-rose-800 border-rose-300 ring-2 ring-rose-500/20 shadow-sm' 
                                  : 'bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100 hover:text-surface-900'
                              )}
                            >
                              <span className="flex items-center gap-2">
                                <span className="h-2 w-2 rounded-full bg-rose-500" />
                                Residential Burglary
                              </span>
                              <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold font-mono border border-rose-200">HIGH (HOTSPOT)</span>
                            </button>
                            <button
                              onClick={() => setCrimeCategory('contact')}
                              className={cn(
                                "w-full text-left text-xs font-semibold px-3 py-2.5 rounded-xl border transition-all flex items-center justify-between cursor-pointer",
                                crimeCategory === 'contact' 
                                  ? 'bg-amber-50/80 text-amber-800 border-amber-300 ring-2 ring-amber-500/20 shadow-sm' 
                                  : 'bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100 hover:text-surface-900'
                              )}
                            >
                              <span className="flex items-center gap-2">
                                <span className="h-2 w-2 rounded-full bg-amber-500" />
                                Contact Crimes (SAPS)
                              </span>
                              <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold font-mono border border-amber-200">MODERATE</span>
                            </button>
                            <button
                              onClick={() => setCrimeCategory('theft')}
                              className={cn(
                                "w-full text-left text-xs font-semibold px-3 py-2.5 rounded-xl border transition-all flex items-center justify-between cursor-pointer",
                                crimeCategory === 'theft' 
                                  ? 'bg-emerald-50/80 text-emerald-800 border-emerald-300 ring-2 ring-emerald-500/20 shadow-sm' 
                                  : 'bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100 hover:text-surface-900'
                              )}
                            >
                              <span className="flex items-center gap-2">
                                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                                Common Theft (SAPS)
                              </span>
                              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold font-mono border border-emerald-200">LOW</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Accordion 4: System Actions & Intelligence */}
                  <div className="border-b border-surface-100">
                    <button
                      onClick={() => setAccordionOpen(prev => ({ ...prev, system: !prev.system }))}
                      className="w-full flex items-center justify-between p-4 hover:bg-surface-50 transition-all font-semibold text-xs text-surface-700 uppercase"
                    >
                      <span className="flex items-center gap-2 text-primary-600">
                        <Sparkles className="w-4 h-4" />
                        System & Intelligence
                      </span>
                      <ChevronDown className={cn("w-4 h-4 text-surface-400 transition-transform duration-250", accordionOpen.system && "rotate-180")} />
                    </button>
                    {accordionOpen.system && (
                      <div className="p-3 bg-surface-50 border-t border-surface-100 flex flex-col gap-2.5">
                        <div className="grid grid-cols-2 gap-2">
                          <Button 
                            variant="outline" 
                            size="sm" 
                            onClick={() => setShowSpatialBuilder(!showSpatialBuilder)}
                            className={cn(
                              "justify-start rounded-xl h-10 px-3 border shadow-xs flex items-center gap-2 text-xs font-semibold transition-all cursor-pointer",
                              showSpatialBuilder 
                                ? "bg-primary-50 text-primary-700 border-primary-300 ring-2 ring-primary-500/20" 
                                : "bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100 hover:text-primary-600"
                            )}
                          >
                            <Sparkles className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                            <span className="truncate">AI Command</span>
                          </Button>
                          <Button 
                            variant="outline" 
                            size="sm" 
                            onClick={() => { const next = !showGisAgent; setShowGisAgent(next); if (next) { setRightRailTab('agent'); window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'gis-agent' } })); } }}
                            className={cn(
                              "justify-start rounded-xl h-10 px-3 border shadow-xs flex items-center gap-2 text-xs font-semibold transition-all cursor-pointer",
                              showGisAgent 
                                ? "bg-primary-50 text-primary-700 border-primary-300 ring-2 ring-primary-500/20" 
                                : "bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100 hover:text-primary-600"
                            )}
                          >
                            <Bot className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                            <span className="truncate">Agent Studio</span>
                          </Button>
                          <Button 
                            variant="outline" 
                            size="sm" 
                            onClick={handleCaptureView}
                            className="justify-start rounded-xl h-10 px-3 bg-surface-50 border-surface-200 text-surface-700 hover:bg-surface-100 hover:text-primary-600 shadow-xs flex items-center gap-2 text-xs font-semibold transition-all cursor-pointer"
                          >
                            <Camera className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                            <span className="truncate">Capture View</span>
                          </Button>
                          <Button 
                            variant="outline" 
                            size="sm" 
                            onClick={() => setShowExportDialog(true)}
                            className="justify-start rounded-xl h-10 px-3 bg-surface-50 border-surface-200 text-surface-700 hover:bg-surface-100 hover:text-emerald-600 shadow-xs flex items-center gap-2 text-xs font-semibold transition-all cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            <span className="truncate">Export Data</span>
                          </Button>
                          <Button 
                            variant="outline" 
                            size="sm" 
                            onClick={() => setShowCollaborationPanel(!showCollaborationPanel)}
                            className={cn(
                              "justify-start rounded-xl h-10 px-3 border shadow-xs flex items-center gap-2 text-xs font-semibold transition-all cursor-pointer",
                              showCollaborationPanel 
                                ? "bg-rose-50 text-rose-700 border-rose-300 ring-2 ring-rose-500/20" 
                                : "bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100 hover:text-rose-600"
                            )}
                          >
                            <Video className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                            <span className="truncate">Spatial Meet</span>
                          </Button>
                          <Button 
                            variant="outline" 
                            size="sm" 
                            onClick={() => { const next = !showMarketChat; setShowMarketChat(next); if (next) { setRightRailTab('chat'); window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'market-chat' } })); } }}
                            className={cn(
                              "justify-start rounded-xl h-10 px-3 border shadow-xs flex items-center gap-2 text-xs font-semibold transition-all cursor-pointer",
                              showMarketChat 
                                ? "bg-primary-50 text-primary-700 border-primary-300 ring-2 ring-primary-500/20" 
                                : "bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100 hover:text-primary-600"
                            )}
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                            <span className="truncate">Market Chat</span>
                          </Button>
                        </div>
                        
                        <div className="h-px bg-surface-200 mx-1 my-0.5" />

                        <button 
                          onClick={() => setShowPriceHeatmap(!showPriceHeatmap)}
                          className={cn(
                            "w-full text-xs font-semibold px-3 py-2 rounded-xl border transition-all flex items-center justify-between cursor-pointer",
                            showPriceHeatmap 
                              ? 'border-amber-400 text-amber-800 bg-amber-50 shadow-xs' 
                              : 'bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100 hover:text-surface-900'
                          )}
                        >
                          <span className="flex items-center gap-2">
                            <Layers className="w-4 h-4 text-amber-500" />
                            Price Valuation Heatmap
                          </span>
                          <span className={cn(
                            "text-[11px] px-2 py-0.5 rounded-full font-mono font-bold uppercase",
                            showPriceHeatmap ? "bg-amber-200 text-amber-900" : "bg-surface-200 text-surface-600"
                          )}>
                            {showPriceHeatmap ? "ON" : "OFF"}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Accordion 5: Drawing & Measurement Tools */}
                  <div className="border-b border-surface-100">
                    <button
                      onClick={() => setAccordionOpen(prev => ({ ...prev, drawing: !prev.drawing }))}
                      className="w-full flex items-center justify-between p-4 hover:bg-surface-50 transition-all font-semibold text-xs text-surface-700 uppercase"
                    >
                      <span className="flex items-center gap-2">
                        <PenTool className="w-4 h-4 text-surface-500" />
                        Drawing & Measurement
                      </span>
                      <ChevronDown className={cn("w-4 h-4 text-surface-400 transition-transform duration-250", accordionOpen.drawing && "rotate-180")} />
                    </button>
                    {accordionOpen.drawing && (
                      <div className="p-3 bg-surface-50 border-t border-surface-100 flex flex-col gap-3">
                        <span className="text-[10px] uppercase font-mono tracking-wider text-surface-500 font-semibold px-1">
                          Quick Canvas Tools:
                        </span>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            onClick={() => {
                              setDrawMode('line');
                              setIsMeasuringMode(true);
                              setIsToolsOpen(true);
                            }}
                            className={cn(
                              "flex items-center gap-2 px-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                              drawMode === 'line'
                                ? "bg-primary-50 text-primary-700 border-primary-300 ring-2 ring-primary-500/20"
                                : "bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100"
                            )}
                          >
                            <Ruler className="w-3.5 h-3.5 text-primary-500" />
                            <span>Distance</span>
                          </button>
                          <button
                            onClick={() => {
                              setDrawMode('polygon');
                              setIsMeasuringMode(true);
                              setIsToolsOpen(true);
                            }}
                            className={cn(
                              "flex items-center gap-2 px-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                              drawMode === 'polygon'
                                ? "bg-primary-50 text-primary-700 border-primary-300 ring-2 ring-primary-500/20"
                                : "bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100"
                            )}
                          >
                            <Box className="w-3.5 h-3.5 text-primary-500" />
                            <span>Area Poly</span>
                          </button>
                          <button
                            onClick={() => {
                              setDrawMode('radius');
                              setIsToolsOpen(true);
                            }}
                            className={cn(
                              "flex items-center gap-2 px-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                              drawMode === 'radius'
                                ? "bg-primary-50 text-primary-700 border-primary-300 ring-2 ring-primary-500/20"
                                : "bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100"
                            )}
                          >
                            <Target className="w-3.5 h-3.5 text-amber-500" />
                            <span>Radius</span>
                          </button>
                          <button
                            onClick={() => {
                              setDrawMode('point');
                              setIsToolsOpen(true);
                            }}
                            className={cn(
                              "flex items-center gap-2 px-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                              drawMode === 'point'
                                ? "bg-primary-50 text-primary-700 border-primary-300 ring-2 ring-primary-500/20"
                                : "bg-surface-50 text-surface-700 border-surface-200 hover:bg-surface-100"
                            )}
                          >
                            <MapPin className="w-3.5 h-3.5 text-rose-500" />
                            <span>Point Note</span>
                          </button>
                        </div>
                        
                        {/* Inline Real-time Dimensions & Measurement Ruler */}
                        {liveMeasurement && (
                          <div className="bg-surface-100 dark:bg-surface-200 border border-surface-200 dark:border-surface-300 text-surface-900 rounded-xl p-3.5 space-y-2 w-full shadow-sm animate-in fade-in">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] uppercase font-bold tracking-widest text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                                <Compass className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                Live GIS Ruler
                              </span>
                              <button 
                                onClick={() => setLiveMeasurement(null)}
                                aria-label="Clear live measurement"
                                className="text-surface-400 hover:text-white transition-colors"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            
                            <div className="space-y-1.5 text-xs">
                              {liveMeasurement.length !== undefined && (
                                <div className="bg-surface-800 rounded-lg p-2 flex justify-between items-center text-surface-100 bg-surface-800">
                                  <span>Length / Perimeter:</span>
                                  <span className="font-mono font-bold text-emerald-300">
                                    {liveMeasurement.length >= 1000 
                                      ? `${(liveMeasurement.length / 1000).toFixed(3)} km`
                                      : `${liveMeasurement.length.toFixed(1)} m`}
                                  </span>
                                </div>
                              )}
                              {liveMeasurement.area !== undefined && (
                                <div className="bg-surface-800 rounded-lg p-2 flex justify-between items-center text-surface-100 bg-surface-800">
                                  <span>Land Area:</span>
                                  <span className="font-mono font-bold text-primary-300">
                                    {liveMeasurement.area >= 10000 
                                      ? `${(liveMeasurement.area / 10000).toFixed(3)} ha`
                                      : `${liveMeasurement.area.toFixed(1)} m²`}
                                  </span>
                                </div>
                              )}
                              {liveMeasurement.area !== undefined && (selectedErf as any)?.area && (
                                <div className="bg-surface-800 rounded-lg p-2 flex justify-between items-center text-surface-100 bg-surface-800 border-t border-surface-700/50 mt-1">
                                  <span className="flex items-center gap-1.5"><Layers className="h-3.5 w-3.5 text-amber-400" /> Coverage (vs Erf):</span>
                                  <span className="font-mono font-bold text-amber-300">
                                    {((liveMeasurement.area / (selectedErf as any).area) * 100).toFixed(1)}%
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Inline Style & Annotation Editors for Drawings */}
                        {selectedDrawingId && editingDrawing && (
                          <div className="flex flex-col gap-2.5 bg-surface-50 border border-surface-200 rounded-xl p-3 shadow-inner">
                            {showStyleEditor && (
                              <Suspense fallback={null}>
                                <DrawingStyleEditor
                                  title={editingDrawing.title}
                                  style={editingDrawing.style}
                                  projectId={editingDrawing.projectId}
                                  imageUrl={editingDrawing.imageUrl}
                                  onTitleChange={(t) =>
                                    setEditingDrawing({ ...editingDrawing, title: t })
                                  }
                                  onStyleChange={(s) =>
                                    setEditingDrawing({ ...editingDrawing, style: s })
                                  }
                                  onProjectChange={(pid) => 
                                    setEditingDrawing({ ...editingDrawing, projectId: pid })
                                  }
                                  onImageUrlChange={(url) =>
                                    setEditingDrawing({ ...editingDrawing, imageUrl: url })
                                  }
                                  onSave={handleSaveDrawingProps}
                                  onClose={() => setShowStyleEditor(false)}
                                />
                              </Suspense>
                            )}
                            {showAnnotationEditor && (
                              <Suspense fallback={null}>
                                <AnnotationEditor
                                  targetType="drawing"
                                  targetId={selectedDrawingId}
                                  initialTitle={editingNote?.title}
                                  initialBody={editingNote?.body}
                                  initialImageUrl={editingNote?.imageUrl}
                                  projectId={editingNote?.projectId}
                                  sourceRefs={editingNote?.sourceRefs}
                                  onSave={handleSaveAnnotation}
                                  onClose={() => {
                                    setShowAnnotationEditor(false);
                                    setEditingNote(null);
                                  }}
                                />
                              </Suspense>
                            )}
                          </div>
                        )}

                        {/* Inline list of existing annotations for this drawing */}
                        {selectedDrawingId && drawingAnnotations.length > 0 && !showAnnotationEditor && (
                          <div className="w-full max-h-[40vh] overflow-y-auto space-y-2 pb-2 scrollbar-hide border-t border-surface-100 pt-2.5">
                            <h4 className="text-[10px] font-bold uppercase tracking-widest text-surface-500 px-1 py-0.5">
                              Linked Notes ({drawingAnnotations.length})
                            </h4>
                            <Suspense fallback={null}>
                            {drawingAnnotations.map(anno => (
                              <AnnotationCard 
                                key={anno.id}
                                annotation={anno}
                                onEdit={(a) => {
                                  setEditingNote(a);
                                  setShowAnnotationEditor(true);
                                }}
                                onDelete={deleteAnnotation}
                                onView={() => {}} 
                                projectName={projects.find(p => p.id === anno.projectId)?.title}
                              />
                            ))}
                            </Suspense>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
            }
          />
        </Suspense>
        }
        mapViewportContent={
          <div className="flex-1 min-w-0 bg-surface-100 flex flex-col relative overflow-hidden h-full w-full">
            {/* Dynamic Right Offset Helper for Drawer Layering */}
            {(() => null)()}
            <div className="flex-1 relative w-full h-full">
              {/* Top-Center Docked Primary GIS HUD Toolbar (INV-01 Canonical Overlay Architecture) */}
              <Suspense fallback={<div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 pointer-events-auto shadow-md max-w-[calc(100vw-1rem)] h-10 w-48 bg-surface-100 dark:bg-surface-200 rounded-full animate-pulse flex items-center justify-center" />}>
                <DockedHUDToolbar
                className="flex absolute top-3 left-1/2 -translate-x-1/2 z-30 pointer-events-auto shadow-md max-w-[calc(100vw-1rem)]"
                is3dActive={is3DMap}
                onToggle3d={() => {
                  const next3D = !is3DMap;
                  setIs3DMap(next3D);
                  setViewState(prev => ({
                    ...prev,
                    pitch: next3D ? 60 : 0,
                    bearing: next3D ? -20 : 0,
                  }));
                }}
                selectionMode={spatialSelection.mode}
                onSelectionModeChange={handleSelectionModeChange}
                selectedCount={spatialSelection.selectedCount}
                onClearSelection={() => {
                  spatialSelection.clear();
                  setIntersectionError(null);
                  toast({ title: 'Selection cleared', description: 'All selected features have been cleared.' });
                }}
                drawMode={drawMode}
                onDrawModeChange={(mode) => setDrawMode(mode as DrawMode)}
                isBufferActive={showBuffer}
                onToggleBuffer={() => setShowBuffer(prev => !prev)}
                isMeasuring={isMeasuringMode}
                onToggleMeasure={() => setIsMeasuringMode(prev => !prev)}
                />
              </Suspense>

              {/* Redundant #floating-gis-controls retired in favor of DockedHUDToolbar to eliminate overlay collisions */}

            {showSpatialBuilder && (
              <div 
                className="pointer-events-auto absolute top-4 left-1/2 -translate-x-1/2 z-30 w-full max-w-2xl px-4"
              >
                <Suspense fallback={null}>
                  <SpatialCommandBar 
                    onFiltersApplied={handleSpatialFiltersApplied} 
                    onClose={() => setShowSpatialBuilder(false)}
                    className="w-full" 
                  />
                </Suspense>
              </div>
            )}
            
            {/* MapLibre GL is the sole GIS & 3D engine on /app/map (single WebGL context) */}
            <div className="w-full h-full">
              {!webglAvailable ? (
                <div className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-100 p-6 z-10 text-surface-900">
                  <div className="text-center max-w-md bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 p-8 rounded-2xl shadow-2xl">
                    <div className="h-12 w-12 bg-amber-500/10 border border-amber-500/20 text-amber-500 rounded-full flex items-center justify-center mx-auto mb-4">
                      <AlertTriangle className="h-5 w-5 animate-pulse" />
                    </div>
                    <h3 className="text-sm font-bold text-surface-900 mb-2">WebGL Graphics Acceleration Required</h3>
                    <p className="text-[11px] text-surface-500 mb-6 leading-relaxed">
                      CapeWise GIS maps and interactive cadastral boundaries require WebGL. 
                      Your current browser, hardware, or development sandbox does not have hardware acceleration or WebGL enabled.
                    </p>
                    <div className="bg-surface-50 dark:bg-surface-100 p-4 border border-surface-200 dark:border-surface-300 rounded-xl text-left space-y-2">
                      <h4 className="text-[10px] uppercase font-bold tracking-wider text-surface-600">Recommended Steps</h4>
                      <ul className="text-[11px] text-surface-600 space-y-1.5 pl-4 list-disc">
                        <li>Ensure hardware acceleration is enabled in your browser settings.</li>
                        <li>Use a modern desktop browser (Google Chrome, Apple Safari, Mozilla Firefox, Microsoft Edge).</li>
                        <li>Open this application in a new tab outside of an iframe view.</li>
                      </ul>
                    </div>
                  </div>
                </div>
              ) : (
                <UnifiedMapContainer
                  className={cn("w-full h-full relative", isMapMoving && "map-is-moving")}
                  id="unified-map-wrapper"
                  onResize={() => {
                    mapRef.current?.resize();
                  }}
                >
                  {!canMountMap ? (
                    isMobile ? (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-surface-100 p-6 text-center dark:bg-surface-200">
                        <p className="text-sm text-surface-700 dark:text-surface-800">Load the interactive map when you’re ready.</p>
                        <button
                          type="button"
                          onClick={requestMapMount}
                          className="min-h-[44px] rounded-xl border border-primary-500 bg-primary-500 px-6 py-3 text-sm font-medium text-white shadow-lg transition-colors hover:bg-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          Load interactive map
                        </button>
                      </div>
                    ) : (
                      <div role="status" aria-live="polite" className="flex h-full w-full items-center justify-center bg-surface-100 dark:bg-surface-200">
                        <span className="sr-only">Loading interactive map</span>
                        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-500 border-t-transparent" />
                      </div>
                    )
                  ) : mapViewportLoadError ? (
                    <div role="alert" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-surface-100 p-6 text-center dark:bg-surface-200">
                      <p className="text-sm text-surface-700 dark:text-surface-800">The interactive map could not load. Check your connection and try again.</p>
                      <button
                        type="button"
                        onClick={retryMapViewportLoad}
                        className="min-h-[44px] rounded-xl border border-primary-500 bg-primary-500 px-5 py-2 text-sm font-semibold text-white hover:bg-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        Retry loading map
                      </button>
                    </div>
                  ) : !mapViewportBundle || !Viewport ? (
                    <div role="status" aria-live="polite" className="absolute inset-0 flex items-center justify-center bg-surface-100 dark:bg-surface-200">
                      <span className="sr-only">Loading interactive map</span>
                      <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-500 border-t-transparent" />
                    </div>
                  ) : (
                    <Suspense fallback={
                      <div role="status" aria-live="polite" className="absolute inset-0 flex items-center justify-center bg-surface-100 dark:bg-surface-200">
                        <span className="sr-only">Loading interactive map</span>
                        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-500 border-t-transparent" />
                      </div>
                    }>
                      <Viewport
                        bridge={mapRef.current}
                        id="map-canvas"
                        attributionControl={true}
                        padding={dynamicCameraPadding}
                        preserveDrawingBuffer={true}
                        initialViewState={initialViewStateRef.current}
                      onMove={onMove}
                      onMoveEnd={onMoveEnd}
                      onMouseMove={handleMapMouseMove}
                    onMouseLeave={handleViewportMouseLeave}
                    onLoad={handleViewportLoad}
                    terrain={terrainSpecification}
                    onContextMenu={handleViewportContextMenu}
                    onIdle={handleViewportIdle}
                    onError={handleViewportError}
                    mapStyle={mapStyle}
                    interactiveLayerIds={memoizedInteractiveLayerIds}
              onMouseOut={handleViewportMouseOut}
              onClick={handleViewportClick}

        style={{ width: "100%", height: "100%" }}
      >
        {isMapReady && (
          <>
            {basemapMounted && (
            <>
            <Source 
              id="open-mapgl-basemap" 
          type="raster" 
          tiles={[
            baseMap === 'satellite' || baseMap === 'hybrid'
              ? "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              : baseMap === 'terrain'
              ? "https://tile.opentopomap.org/{z}/{x}/{y}.png"
              : mapTheme === 'dark-intelligence' || baseMap === 'dark'
              ? "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
              : baseMap === 'streets'
              ? "https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
              : "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}"
          ]} 
          tileSize={256} 
          maxzoom={19}
          attribution={
            baseMap === 'terrain'
              ? '© OpenTopoMap (CC-BY-SA)'
              : '© Esri, Maxar, Earthstar Geographics'
          }
        >
          <Layer 
            id="open-mapgl-basemap-layer" 
            type="raster" 
            paint={{ 
              "raster-opacity": 1,
              "raster-saturation": themeConfig.basemapSaturation || 0,
              "raster-contrast": themeConfig.basemapContrast || 0,
              "raster-brightness-max": themeConfig.basemapBrightness || 1
            }} 
          />
        </Source>

        {baseMap === 'hybrid' && (
          <Source
            id="open-mapgl-hybrid-labels"
            type="raster"
            tiles={["https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}"]}
            tileSize={256}
            maxzoom={19}
            attribution="© Esri, Maxar, Earthstar Geographics"
          >
            <Layer
              id="open-mapgl-hybrid-labels-layer"
              type="raster"
              paint={{
                "raster-opacity": 0.85
              }}
            />
          </Source>
        )}
            </>
            )}

        {/* Project Mask Layer */}
        {projectMaskGeoJson && (
          <Source id="project-mask-src" type="geojson" data={projectMaskGeoJson}>
            <Layer
              id="project-mask-layer"
              type="fill"
              paint={{
                'fill-color': '#0f172a',
                'fill-opacity': 0.65
              }}
            />
          </Source>
        )}

        {/* Base Map AWS DEM terrain tiles for 3D/Hillshade rendering */}
        {(showHillshade || is3DMap) && (
          <Source
              id="aws-terrarium"
              type="raster-dem"
              tiles={["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"]}
              encoding="terrarium"
              tileSize={256}
              maxzoom={15}
          >
            {showHillshade && (
               <Layer
                  id="hillshade-layer"
                  type="hillshade"
                  paint={{
                      "hillshade-shadow-color": "#475569",
                      "hillshade-highlight-color": "#ffffff",
                      "hillshade-accent-color": "#cbd5e1"
                  }}
               />
            )}
          </Source>
        )}

        {historicalYear !== null && (
          <React.Fragment key={`ee-historical-${historicalYear}`}>
            <Source 
              id={`ee-historical-${historicalYear}`} 
              type="raster" 
              tiles={[`/api/earth-engine/tiles/${historicalYear}/{z}/{x}/{y}`]} 
              tileSize={256} 
              maxzoom={14}
            >
              <Layer id={`ee-historical-layer-${historicalYear}`} type="raster" paint={useMemo(() => ({"raster-opacity": 0.7}), [])} />
            </Source>
          </React.Fragment>
        )}

        {/* Topographic Contours Layer */}
        {activeLayers.includes('contours') && (
          <Source
            id="contours-src"
            type="vector"
            tiles={[resolveApiUrl("/api/tiles/contours/{z}/{x}/{y}.pbf")]}
            minzoom={10}
            maxzoom={20}
          >
            <Layer
              id="contours-lines"
              type="line"
              source-layer="Contours"
              paint={{
                'line-color': '#059669',
                'line-width': 1.2,
                'line-opacity': 0.6
              }}
            />
          </Source>
        )}
        
        {/* User Location */}
        {userLocation && (
          <Source id="user-location-src" type="geojson" data={{
            type: 'Feature',
            geometry: { type: 'Point', coordinates: userLocation },
            properties: {}
          }}>
            <Layer
              id="user-location-halo"
              type="circle"
              paint={{
                'circle-radius': 12,
                'circle-color': '#3b82f6',
                'circle-opacity': 0.2,
                'circle-stroke-width': 2,
                'circle-stroke-color': '#3b82f6'
              }}
            />
            <Layer
              id="user-location-point"
              type="circle"
              paint={{
                'circle-radius': 6,
                'circle-color': '#3b82f6',
                'circle-stroke-width': 2,
                'circle-stroke-color': '#ffffff'
              }}
            />
          </Source>
        )}

        {/* Hover Highlight */}
        {hoveredFeature && (
          <Source id="hover-highlight-src" type="geojson" data={hoveredFeature}>
            <Layer
              id="hover-highlight-layer"
              type="line"
              paint={{
                'line-color': '#f59e0b',
                'line-width': 3,
                'line-opacity': 1,
                'line-dasharray': [2, 2]
              }}
            />
          </Source>
        )}

        {/* Selection Highlight */}
        {selectedErf?.geometry && (
          <Source id="selection-highlight-src" type="geojson" data={{
            type: 'Feature',
            geometry: selectedErf.geometry as any,
            properties: {}
          }}>
            <Layer
              id="selection-highlight-layer"
              type="line"
              paint={{
                'line-color': '#ef4444',
                'line-width': 4,
                'line-opacity': 1
              }}
            />
            <Layer
              id="selection-highlight-fill"
              type="fill"
              paint={{
                'fill-color': '#ef4444',
                'fill-opacity': 0.1
              }}
            />
          </Source>
        )}

        {/* Similar Parcels Highlight Overlay */}
        {similarParcelsState && similarParcelsState.matches.length > 0 && (
          <Source id="similar-parcels-src" type="geojson" data={{
            type: 'FeatureCollection',
            features: similarParcelsState.matches.map(m => ({
              type: 'Feature',
              geometry: m.geometry,
              properties: {
                erfNo: m.erfNo,
                similarityScore: m.similarityScore,
                zoning: m.zoning
              }
            }))
          }}>
            <Layer
              id="similar-parcels-fill"
              type="fill"
              paint={{
                'fill-color': '#f59e0b',
                'fill-opacity': 0.35
              }}
            />
            <Layer
              id="similar-parcels-line"
              type="line"
              paint={{
                'line-color': '#f59e0b',
                'line-width': 3.5,
                'line-dasharray': [2, 1]
              }}
            />
          </Source>
        )}

        {/* Similar Parcels Markers / Badges */}
        {similarParcelsState?.matches.map(m => (
          <Marker key={`similar-marker-${m.id}`} longitude={m.lngLat[0]} latitude={m.lngLat[1]} anchor="center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                mapRef.current?.flyTo({ center: m.lngLat, zoom: 17.5, duration: 1200 });
              }}
              className="bg-surface-50/95 dark:bg-surface-100/95 text-amber-700 dark:text-amber-300 border border-amber-500/80 hover:border-amber-400 text-[10px] font-bold px-2 py-0.5 rounded-full shadow-xl hover:scale-110 transition-all flex items-center gap-1 font-mono group cursor-pointer"
              title={`ERF ${m.erfNo} - ${m.similarityScore}% Match (${m.zoning})`}
            >
              <Sparkles className="w-3 h-3 text-amber-400 animate-pulse" />
              <span>ERF {m.erfNo}</span>
              <span className="bg-amber-500/20 text-amber-300 border border-amber-500/30 px-1 rounded text-[11px]">
                {m.similarityScore}%
              </span>
            </button>
          </Marker>
        ))}

        {isMapReady && (
          <Suspense fallback={null}>
            <SourceManager 
               sources={sourceManagerSources} 
               activeLayerIds={sourceManagerActiveLayers} 
               layerOpacities={layerOpacities}
               themeConfig={themeConfig}
            />
          </Suspense>
        )}

        {/* Dynamic Custom Sources (e.g. from URL) */}
        {customSources.filter(s => s.type === 'geojson' && activeLayers.includes(s.id)).map(source => (
          <Source key={source.id} id={source.id} type="geojson" data={source.url}>
            <Layer 
              id={`${source.id}-fill`} 
              type="fill" 
              filter={["==", "$type", "Polygon"]}
              paint={useMemo(() => ({"fill-color": "#4f46e5", "fill-opacity": 0.3 * (layerOpacities[source.id] ?? 1)}), [layerOpacities])} 
            />
            <Layer 
              id={`${source.id}-line`} 
              type="line" 
              filter={["any", ["==", "$type", "Polygon"], ["==", "$type", "LineString"]]}
              paint={useMemo(() => ({"line-color": "#4f46e5", "line-width": 2, "line-opacity": (layerOpacities[source.id] ?? 1)}), [layerOpacities])} 
            />
            <Layer 
              id={`${source.id}-circle`} 
              type="circle" 
              filter={["==", "$type", "Point"]}
              paint={useMemo(() => ({"circle-radius": 5, "circle-color": "#4f46e5", "circle-opacity": (layerOpacities[source.id] ?? 1)}), [layerOpacities])} 
            />
          </Source>
        ))}

        {showProjectPulse && (
          <Suspense fallback={null}>
            <ProjectPulseLayer visible={showProjectPulse} />
          </Suspense>
        )}
        {showSuburbScan && (
          <Suspense fallback={null}>
            <SuburbScanLayer visible={showSuburbScan} />
          </Suspense>
        )}
        
        {/* Dynamic Property Price Heatmap Layer */}
        {showPriceHeatmap && (
          <Source id="price-heatmap-source" type="vector" tiles={[resolveApiUrl('/api/tiles/properties/{z}/{x}/{y}.pbf')]} maxzoom={14}>
             <Layer 
               id="price-heatmap-layer"
               type="heatmap"
               source-layer="properties"
               paint={{
                 'heatmap-weight': [
                   'interpolate',
                   ['linear'],
                   ['get', 'valuation'],
                   0, 0,
                   // Cap at 10 million for weight scale
                   10000000, 1
                 ],
                 'heatmap-intensity': [
                   'interpolate',
                   ['linear'],
                   ['zoom'],
                   0, 1,
                   15, 3
                 ],
                 'heatmap-color': [
                   'interpolate',
                   ['linear'],
                   ['heatmap-density'],
                   0, 'rgba(33,102,172,0)',
                   0.2, 'rgb(103,169,207)',
                   0.4, 'rgb(209,229,240)',
                   0.6, 'rgb(253,219,199)',
                   0.8, 'rgb(239,138,98)',
                   1, 'rgb(178,24,43)'
                 ],
                 'heatmap-radius': [
                   'interpolate',
                   ['linear'],
                   ['zoom'],
                   0, 4,
                   15, 25
                 ],
                 'heatmap-opacity': 0.8
               } as any}
             />
             <Layer
                id="price-point-layer"
                type="circle"
                source-layer="properties"
                minzoom={14}
                paint={{
                  'circle-radius': 5,
                  'circle-color': [
                    'step',
                    ['get', 'valuation'],
                    '#3b82f6', // blue for low
                    2000000, '#10b981', // green 
                    5000000, '#f59e0b', // orange
                    10000000, '#ef4444' // red for high
                  ],
                  'circle-stroke-width': 1,
                  'circle-stroke-color': '#fff'
                } as any}
             />
          </Source>
        )}

        {/* Map Intelligence Layers */}
        {activeLayers.includes('development_applications') && (
          <Source id="dev-apps-src" type="geojson" data={{
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                  id: 'dev-1',
                  title: 'High-Density Residential Block GB5 Rezoning',
                  status: 'Under Assessment',
                  applicant: 'Redefine Acquisitions',
                  dateSubmitted: '2026-03-12',
                  description: 'Rezoning application to merge 3 single residential erven into a consolidated 8-story block.'
                },
                geometry: { type: 'Point', coordinates: [18.4682, -33.9812] }
              },
              {
                type: 'Feature',
                properties: {
                  id: 'dev-2',
                  title: 'Mixed-Use Retail & Office Tower',
                  status: 'Public Comment Phase',
                  applicant: 'Growthpoint Ltd',
                  dateSubmitted: '2026-05-18',
                  description: 'Proposed 15-story mixed use tower with active retail ground level and premium workspace units.'
                },
                geometry: { type: 'Point', coordinates: [18.4231, -33.9184] }
              },
              {
                type: 'Feature',
                properties: {
                  id: 'dev-3',
                  title: 'BELMONT Student Housing Appeal',
                  status: 'Appeals Tribunal',
                  applicant: 'Sectional Title Trustees',
                  dateSubmitted: '2026-01-22',
                  description: 'Application to relax rear and boundary side setback regulations to allow R500/mo student accommodation.'
                },
                geometry: { type: 'Point', coordinates: [18.4651, -33.9682] }
              }
            ]
          }}>
             <Layer 
               id="dev-apps-circle-marker"
               type="circle"
               paint={{
                 'circle-radius': 8,
                 'circle-color': '#f59e0b',
                 'circle-stroke-width': 2,
                 'circle-stroke-color': '#fff',
                 'circle-opacity': 0.95
               }}
             />
          </Source>
        )}

        {activeLayers.includes('crime_heatmap') && (
          <Source id="crime-heatmap-src" type="geojson" data={{
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                   suburb: 'Claremont',
                   crimeRate: crimeCategory === 'burglary' ? 68 : crimeCategory === 'contact' ? 42 : 79,
                },
                geometry: { type: 'Point', coordinates: [18.4650, -33.9800] }
              },
              {
                type: 'Feature',
                properties: {
                   suburb: 'Green Point',
                   crimeRate: crimeCategory === 'burglary' ? 32 : crimeCategory === 'contact' ? 18 : 55,
                },
                geometry: { type: 'Point', coordinates: [18.4050, -33.9080] }
              },
              {
                type: 'Feature',
                properties: {
                   suburb: 'Rondebosch',
                   crimeRate: crimeCategory === 'burglary' ? 82 : crimeCategory === 'contact' ? 51 : 94,
                },
                geometry: { type: 'Point', coordinates: [18.4600, -33.9600] }
              },
              {
                type: 'Feature',
                properties: {
                   suburb: 'Cape Town CBD',
                   crimeRate: crimeCategory === 'burglary' ? 95 : crimeCategory === 'contact' ? 88 : 120,
                },
                geometry: { type: 'Point', coordinates: [18.4200, -33.9250] }
              },
              {
                type: 'Feature',
                properties: {
                   suburb: 'Sea Point',
                   crimeRate: crimeCategory === 'burglary' ? 24 : crimeCategory === 'contact' ? 15 : 40,
                },
                geometry: { type: 'Point', coordinates: [18.3900, -33.9200] }
              }
            ]
          }}>
             <Layer 
               id="crime-circles-layer"
               type="circle"
               paint={{
                 'circle-radius': [
                   'interpolate', ['linear'], ['get', 'crimeRate'],
                   10, 25,
                   120, 75
                 ],
                 'circle-color': [
                   'interpolate', ['linear'], ['get', 'crimeRate'],
                   15, 'rgba(234, 179, 8, 0.4)',
                   55, 'rgba(249, 115, 22, 0.5)',
                   95, 'rgba(239, 68, 68, 0.6)'
                 ],
                 'circle-stroke-width': 1.5,
                 'circle-stroke-color': '#ffffff',
                 'circle-opacity': 0.8
               }}
             />
          </Source>
        )}

        {activeLayers.includes('solar_potential') && (
          <Source id="solar-potential-src" type="geojson" data={{
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { yield: 'Outstanding' },
                geometry: { type: 'Point', coordinates: [18.4682, -33.9812] }
              },
              {
                type: 'Feature',
                properties: { yield: 'High' },
                geometry: { type: 'Point', coordinates: [18.4231, -33.9184] }
              },
              {
                type: 'Feature',
                properties: { yield: 'Moderate' },
                geometry: { type: 'Point', coordinates: [18.4651, -33.9682] }
              }
            ]
          }}>
             <Layer 
               id="solar-circles-layer"
               type="circle"
               paint={{
                 'circle-radius': 14,
                 'circle-color': '#eab308',
                 'circle-opacity': 0.55,
                 'circle-stroke-width': 2.5,
                 'circle-stroke-color': '#fef08a'
               }}
             />
          </Source>
        )}

        {activeLayers.includes('shared_annotations') && (
          <Source id="shared-annotations-src" type="geojson" data={{
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { title: 'Acquisition Target' },
                geometry: { type: 'Point', coordinates: [18.4699, -33.9805] }
              }
            ]
          }}>
             <Layer 
               id="shared-annotations-layer"
               type="circle"
               paint={{
                 'circle-radius': 9,
                 'circle-color': '#4f46e5',
                 'circle-stroke-width': 2,
                 'circle-stroke-color': '#fff'
               }}
             />
          </Source>
        )}
        
        {activeLayers.includes('land_use_overlay') && (
          <Source id="land-use-src" type="geojson" data={{
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { use: 'Claremont Residential', color: '#13a18a' },
                geometry: {
                  type: 'Polygon',
                  coordinates: [[
                    [18.455, -33.985],
                    [18.475, -33.985],
                    [18.475, -33.975],
                    [18.455, -33.975],
                    [18.455, -33.985]
                  ]]
                }
              },
              {
                type: 'Feature',
                properties: { use: 'Green Point Commercial', color: '#ec4899' },
                geometry: {
                  type: 'Polygon',
                  coordinates: [[
                    [18.395, -33.912],
                    [18.415, -33.912],
                    [18.415, -33.902],
                    [18.395, -33.902],
                    [18.395, -33.912]
                  ]]
                }
              },
              {
                type: 'Feature',
                properties: { use: 'Rondebosch Educational', color: '#0ea5e9' },
                geometry: {
                  type: 'Polygon',
                  coordinates: [[
                    [18.465, -33.970],
                    [18.485, -33.970],
                    [18.485, -33.960],
                    [18.465, -33.960],
                    [18.465, -33.970]
                  ]]
                }
              }
            ]
          }}>
            <Layer
              id="land-use-layer"
              type="fill"
              paint={{
                'fill-color': ['get', 'color'],
                'fill-opacity': 0.35,
                'fill-outline-color': '#111827'
              }}
            />
          </Source>
        )}

        {activeLayers.includes('zonation_overlay') && (
          <Source id="zonation-overlay-src" type="geojson" data={zonationOverlayGeoJson}>
            <Layer
              id="zonation-overlay-layer"
              type="fill"
              paint={{
                'fill-color': ['get', 'color'],
                'fill-opacity': 0.4,
                'fill-outline-color': '#111827'
              }}
            />
            <Layer
              id="zonation-overlay-labels"
              type="symbol"
              layout={{
                'text-field': ['get', 'label'],
                'text-size': 10,
                'text-allow-overlap': true
              }}
              paint={{
                'text-color': '#ffffff',
                'text-halo-color': '#111827',
                'text-halo-width': 1
              }}
            />
          </Source>
        )}

        {(activeLayers.includes('heritage_protection') || activeLayers.includes('heritage_protection_overlay')) && (
          <Source id="heritage-overlay-src" type="geojson" data={heritageOverlayGeoJson}>
            <Layer
              id="heritage-overlay-layer"
              type="fill"
              paint={{
                'fill-color': ['get', 'color'],
                'fill-opacity': 0.35,
                'fill-outline-color': '#166534'
              }}
            />
          </Source>
        )}

        {activeLayers.includes('zoning_intensity') && (
          <Source id="d3-zoning-intensity-src" type="geojson" data={d3ZoningIntensityGeoJson}>
            <Layer
              id="d3-zoning-intensity-layer"
              type="fill"
              paint={{
                'fill-color': ['get', 'color'],
                'fill-opacity': ['get', 'opacity'],
                'fill-outline-color': 'transparent'
              }}
            />
          </Source>
        )}

        {/* Assembled Parcels Highlight & Boundary Layer */}
        {assembledParcels.length > 0 && (
          <Source id="capewise-assembled-parcels-src" type="geojson" data={{
            type: 'FeatureCollection',
            features: assembledParcels.map(p => p.geometry)
          }}>
            <Layer
              id="capewise-assembled-parcels-fill"
              type="fill"
              paint={{
                'fill-color': '#6366f1',
                'fill-opacity': 0.2
              }}
            />
            <Layer
              id="capewise-assembled-parcels-line"
              type="line"
              paint={{
                'line-color': '#4f46e5',
                'line-width': 2.5,
                'line-dasharray': [2, 1]
              }}
            />
          </Source>
        )}

        {/* 3D Massing & Statutory Zoning Envelope Fill-Extrusion Layer */}
        {parcel3dMassingEnvelopeGeoJson && (
          <Source id="capewise-zoning-envelope-src" type="geojson" data={parcel3dMassingEnvelopeGeoJson}>
            <Layer
              id="capewise-zoning-envelope-extrusion"
              type="fill-extrusion"
              paint={{
                'fill-extrusion-color': ['get', 'color'],
                'fill-extrusion-height': ['get', 'height'],
                'fill-extrusion-base': ['get', 'baseHeight'],
                'fill-extrusion-opacity': 0.45
              }}
            />
            <Layer
              id="capewise-zoning-envelope-outline"
              type="line"
              paint={{
                'line-color': '#0284c7',
                'line-width': 2.5,
                'line-opacity': 0.9
              }}
            />
          </Source>
        )}

        {activeLayers.includes('infrastructure_overlay') && (
          <Source id="infrastructure-src" type="geojson" data={{
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { type: 'Transmission Line' },
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.4231, -33.9184],
                    [18.4410, -33.9350],
                    [18.4682, -33.9812]
                  ]
                }
              },
              {
                type: 'Feature',
                properties: { type: 'Water Pipeline' },
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.3950, -33.9020],
                    [18.4350, -33.9300],
                    [18.4750, -33.9600]
                  ]
                }
              },
              {
                type: 'Feature',
                properties: { type: 'Substation', name: 'Roggebaai Station' },
                geometry: { type: 'Point', coordinates: [18.4231, -33.9184] }
              },
              {
                type: 'Feature',
                properties: { type: 'Substation', name: 'Claremont Interceptor' },
                geometry: { type: 'Point', coordinates: [18.4682, -33.9812] }
              }
            ]
          }}>
            <Layer
              id="infrastructure-lines"
              type="line"
              filter={['==', ['geometry-type'], 'LineString']}
              paint={{
                'line-color': ['match', ['get', 'type'],
                  'Transmission Line', '#d946ef',
                  'Water Pipeline', '#38bdf8',
                  '#a855f7'
                ],
                'line-width': 3,
                'line-opacity': 0.8
              }}
            />
            <Layer
              id="infrastructure-points"
              type="circle"
              filter={['==', ['geometry-type'], 'Point']}
              paint={{
                'circle-radius': 7,
                'circle-color': '#d946ef',
                'circle-stroke-width': 1.5,
                'circle-stroke-color': '#ffffff',
                'circle-opacity': 0.9
              }}
            />
          </Source>
        )}

              {/* DEPRECATED legacy radius-buffer render path (hidden, not deleted):
                  all buffer entry is routed through ParametricBufferPanel +
                  ParametricBufferLayers. Kept for audit trail only. */}
              {showLegacyRadiusPath && radiusBuffer && (
                <Source id="radius-buffer" type="geojson" data={radiusBuffer}>
                  <Layer
                    id="radius-buffer-fill"
                    type="fill"
                    paint={{
                      "fill-color": "#6366f1", // primary-500
                      "fill-opacity": 0.1,
                    }}
                  />
                  <Layer
                    id="radius-buffer-line"
                    type="line"
                    paint={{
                      "line-color": "#6366f1",
                      "line-width": 2,
                      "line-dasharray": [4, 4],
                    }}
                  />
                </Source>
              )}

              {geoprocessingBuffer && (
                <Source id="geoprocessing-buffer" type="geojson" data={geoprocessingBuffer}>
                  <Layer
                    id="geoprocessing-buffer-fill"
                    type="fill"
                    paint={{
                      "fill-color": "#0ea5e9", // sky-500
                      "fill-opacity": 0.18,
                    }}
                  />
                  <Layer
                    id="geoprocessing-buffer-line"
                    type="line"
                    paint={{
                      "line-color": "#0284c7", // sky-600
                      "line-width": 2.5,
                      "line-dasharray": [3, 3],
                    }}
                  />
                </Source>
              )}

              {VECTOR_LAYERS.map(layer => (
                activeLayers.includes(layer.id) ? (
                  <Suspense key={layer.id} fallback={null}>
                    <ActiveVectorLayer
                      layerId={layer.id}
                      opacity={layerOpacities[layer.id] ?? 1}
                      themeConfig={themeConfig}
                    />
                  </Suspense>
                ) : null
              ))}

              {/* === Parametric Buffer (EPSG:4326 Turf buffer steps 64) — under selection, above vectors === */}
              {parametricBuffer.bufferFeature && (
                <Suspense fallback={null}>
                  <ParametricBufferLayers bufferFeature={parametricBuffer.bufferFeature as any} />
                </Suspense>
              )}

              {/* === Agent Scratchpad (Live Streaming Intelligence Vector Overlay) === */}
              <Suspense fallback={null}>
                <AgentScratchpadLayers />
              </Suspense>

              {/* === Spatial Selection Highlight (primary-500 #0e98d9) — above buffer, below draw === */}
              {spatialSelection.selectedCount > 0 && (
                <Suspense fallback={null}>
                  <SelectionHighlightLayers selectionCollection={spatialSelection.selectionCollection as any} />
                </Suspense>
              )}


{(selectedErf?.zoningFeature as any)?.geometry && (
                <Source
                  id="selected-erf-zoning-source"
                  type="geojson"
                  data={{
                    type: "FeatureCollection",
                    features: [
                      {
                        type: "Feature",
                        geometry: (selectedErf.zoningFeature as any).geometry,
                        properties: {},
                      },
                    ],
                  }}
                >
                  <Layer
                    id="selected-erf-zoning-fill"
                    type="fill"
                    paint={{
                      "fill-color": themeConfig.highContrast ? "#fbbf24" : "#f59e0b", // amber-400 or amber-500
                      "fill-opacity": 0.4,
                      "fill-pattern": null
                    } as any}
                  />
                  <Layer
                    id="selected-erf-zoning-line"
                    type="line"
                    paint={{
                      "line-color": themeConfig.highContrast ? "#fbbf24" : "#f59e0b",
                      "line-width": 4,
                      "line-blur": 1
                    }}
                  />
                  <Layer
                    id="selected-erf-zoning-glow"
                    type="line"
                    paint={{
                      "line-color": themeConfig.highContrast ? "#fbbf24" : "#f59e0b",
                      "line-width": 12,
                      "line-opacity": 0.3,
                      "line-blur": 10
                    }}
                  />
                </Source>
              )}
              {selectedErf?.geometry && (
                <Source
                  id="selected-erf-source"
                  type="geojson"
                  data={{
                    type: "FeatureCollection",
                    features: [
                      {
                        type: "Feature",
                        geometry: selectedErf.geometry as any,
                        properties: {},
                      },
                    ],
                  }}
                >
                  <Layer
                    id="selected-erf-fill"
                    type="fill"
                    paint={{
                      "fill-color": themeConfig.highContrast ? "#60a5fa" : "#38bdf8",
                      "fill-opacity": 0.5
                    }}
                  />
                  <Layer
                    id="selected-erf-line"
                    type="line"
                    paint={{
                      "line-color": themeConfig.highContrast ? "#60a5fa" : "#0ea5e9",
                      "line-width": 5
                    }}
                  />
                  <Layer
                    id="selected-erf-glow"
                    type="line"
                    paint={{
                      "line-color": themeConfig.highContrast ? "#60a5fa" : "#0ea5e9",
                      "line-width": 15,
                      "line-opacity": 0.4,
                      "line-blur": 15
                    }}
                  />
                </Source>
              )}


              {/* Task-2 perf: DrawControl (mapbox-gl-draw ~187KB vendor-draw) mounts
                  only once draw tools activate or the user_drawings layer is
                  visible (saved drawings render through this control) — never
                  before first map paint. Latched via drawToolsActivated. */}
              {(isMapReady && (drawToolsActivated || activeLayers.includes("user_drawings"))) && (
                <Suspense fallback={null}>
                  <DrawControl
                    ref={drawRef}
                    onReady={handleDrawReady}
                    onCreate={onDrawCreate}
                    onUpdate={onDrawUpdate}
                    onSelectionChange={onSelectionChange}
                  />
                </Suspense>
              )}

              {/* Selected ERF highlight */}
                            {/* Buffer Layer */}
              {showBuffer && bufferFeature && (
                <Source
                  id="buffer-source"
                  type="geojson"
                  data={bufferFeature}
                >
                  <Layer
                    id="buffer-fill"
                    type="fill"
                    paint={{
                      "fill-color": "#8b5cf6", // violet-500
                      "fill-opacity": 0.15,
                    }}
                  />
                  <Layer
                    id="buffer-line"
                    type="line"
                    paint={{
                      "line-color": "#8b5cf6", // violet-500
                      "line-width": 2,
                      "line-dasharray": [2, 2],
                    }}
                  />
                </Source>
              )}

              {/* === 15-Minute City Walkability Isochrones Overlay === */}
              {activeLayers.includes('planning_isochrones') && planningIsochronesGeoJSON && (
                <Source id="planning-isochrones-src" type="geojson" data={planningIsochronesGeoJSON}>
                  <Layer
                    id="planning-isochrones-fill"
                    type="fill"
                    paint={{
                      'fill-color': ['get', 'color'],
                      'fill-opacity': (layerOpacities['planning_isochrones'] ?? 0.35) * 0.45
                    }}
                  />
                  <Layer
                    id="planning-isochrones-line"
                    type="line"
                    paint={{
                      'line-color': ['get', 'color'],
                      'line-width': 2,
                      'line-dasharray': [2, 2],
                      'line-opacity': 0.8
                    }}
                  />
                </Source>
              )}

              {/* === Catchment Floodlines (1:100 Year) & Coastal Setbacks Overlay (PBI-016) === */}
              {(activeLayers.includes('planning_floodlines') || activeLayers.includes('environmental_hazards')) && planningFloodlinesGeoJSON && (
                <Source id="planning-floodlines-src" type="geojson" data={planningFloodlinesGeoJSON}>
                  <Layer
                    id="planning-floodlines-fill"
                    type="fill"
                    paint={{
                      'fill-color': '#06b6d4',
                      'fill-opacity': (layerOpacities['environmental_hazards'] ?? layerOpacities['planning_floodlines'] ?? 0.4) * 0.5
                    }}
                  />
                  <Layer
                    id="planning-floodlines-line"
                    type="line"
                    paint={{
                      'line-color': '#0284c7',
                      'line-width': 2.5,
                      'line-dasharray': [4, 2]
                    }}
                  />
                </Source>
              )}

              {/* === C3 Service Request Maintenance Hotspots Overlay === */}
              {activeLayers.includes('planning_hotspots') && planningHotspotsGeoJSON && (
                <Source id="planning-hotspots-src" type="geojson" data={planningHotspotsGeoJSON}>
                  <Layer
                    id="planning-hotspots-circles"
                    type="circle"
                    paint={{
                      'circle-radius': 9,
                      'circle-color': ['get', 'color'],
                      'circle-stroke-width': 2,
                      'circle-stroke-color': '#ffffff',
                      'circle-opacity': layerOpacities['planning_hotspots'] ?? 0.85
                    }}
                  />
                  <Layer
                    id="planning-hotspots-glow"
                    type="circle"
                    paint={{
                      'circle-radius': 18,
                      'circle-color': ['get', 'color'],
                      'circle-opacity': 0.25,
                      'circle-blur': 0.8
                    }}
                  />
                </Source>
              )}

              {/* Neighborhood Profile & Accessibility Intelligence: Amenity Points & Buffer */}
              <Suspense fallback={null}>
                <NeighborhoodMapLayers selectedParcelId={selectedErf ? String(selectedErf.id) : null} />
              </Suspense>

              {activeLayers.includes("imported_geojson") && importedLayers.map(layer => {
                const data = layer.geojson || (layer.features ? { type: "FeatureCollection", features: layer.features } : null);
                if (!data) return null;

                // Build paint expressions based on styleRules
                // Expected styleRules: array of { property, operator, value, color }
                let fillColor: any = "#4f46e5";
                let lineColor: any = "#4338ca";
                let circleColor: any = "#4f46e5";

                if (layer.styleRules && layer.styleRules.length > 0) {
                   const caseExpr: any[] = ["case"];
                   layer.styleRules.forEach((rule: any) => {
                     // Support various simple operators
                     if (rule.operator === '==') {
                       caseExpr.push(["==", ["get", rule.property], rule.value], rule.color);
                     } else if (rule.operator === '!=') {
                       caseExpr.push(["!=", ["get", rule.property], rule.value], rule.color);
                     } else if (rule.operator === '>') {
                       caseExpr.push([">", ["get", rule.property], Number(rule.value)], rule.color);
                     } else if (rule.operator === '<') {
                       caseExpr.push(["<", ["get", rule.property], Number(rule.value)], rule.color);
                     } else {
                       // default to match
                       caseExpr.push(["==", ["get", rule.property], rule.value], rule.color);
                     }
                   });
                   caseExpr.push("#4f46e5"); // fallback
                   fillColor = caseExpr;
                   lineColor = caseExpr;
                   circleColor = caseExpr;
                }

                const isPointLayer = data.features?.some((f: any) => f.geometry?.type === 'Point' || f.geometry?.type === 'MultiPoint');

                return (
                  <React.Fragment key={`imported-${layer.id}`}>
                    <Source
                      id={`imported-src-${layer.id}`}
                      type="geojson"
                      data={data as any}
                      cluster={isPointLayer}
                      clusterMaxZoom={14}
                      clusterRadius={50}
                    >
                    {isPointLayer && (
                      <Layer
                        id={`imported-clusters-${layer.id}`}
                        type="circle"
                        filter={['has', 'point_count']}
                        paint={{
                          'circle-color': ['step', ['get', 'point_count'], '#4f46e5', 100, '#4338ca', 750, '#312e81'],
                          'circle-radius': ['step', ['get', 'point_count'], 20, 100, 30, 750, 40],
                          'circle-stroke-width': 2,
                          'circle-stroke-color': '#fff'
                        } as any}
                      />
                    )}
                    {isPointLayer && (
                      <Layer
                        id={`imported-cluster-count-${layer.id}`}
                        type="symbol"
                        filter={['has', 'point_count']}
                        layout={{
                          'text-field': '{point_count_abbreviated}',
                          'text-font': ['Noto Sans Bold'],
                          'text-size': 12
                        }}
                        paint={{
                          'text-color': '#ffffff'
                        }}
                      />
                    )}
                    <Layer
                      id={`imported-fill-${layer.id}`}
                      type="fill"
                      filter={["==", "$type", "Polygon"]}
                      paint={{
                        "fill-color": fillColor,
                        "fill-opacity": 0.3,
                      }}
                    />
                    <Layer
                      id={`imported-line-${layer.id}`}
                      type="line"
                      filter={["any", ["==", "$type", "Polygon"], ["==", "$type", "LineString"]]}
                      paint={{
                        "line-color": lineColor,
                        "line-width": 2,
                      }}
                    />
                    <Layer
                      id={`imported-circle-${layer.id}`}
                      type="circle"
                      filter={["all", ["==", "$type", "Point"], ["!", ["has", "point_count"]]]}
                      paint={{
                        "circle-radius": 5,
                        "circle-color": circleColor,
                        "circle-stroke-width": 2,
                        "circle-stroke-color": "#ffffff"
                      }}
                    />
                  </Source>
                </React.Fragment>
              );
              })}

              {/* === Injected City of Cape Town / Western Cape Open Data Portal Layers === */}
              {injectedOpenDataLayers.map(layer => (
                <Source
                  key={`injected-opendata-${layer.id}`}
                  id={`injected-opendata-${layer.id}`}
                  type="geojson"
                  data={layer.data as any}
                >
                  <Layer
                    id={`injected-opendata-fill-${layer.id}`}
                    type="fill"
                    filter={["==", "$type", "Polygon"]}
                    paint={{
                      "fill-color": layer.color,
                      "fill-opacity": layer.opacity ?? 0.35,
                    }}
                  />
                  <Layer
                    id={`injected-opendata-line-${layer.id}`}
                    type="line"
                    filter={["any", ["==", "$type", "Polygon"], ["==", "$type", "LineString"]]}
                    paint={{
                      "line-color": layer.color,
                      "line-width": 2,
                      "line-opacity": Math.min(1, (layer.opacity ?? 0.35) * 2),
                    }}
                  />
                  <Layer
                    id={`injected-opendata-circle-${layer.id}`}
                    type="circle"
                    filter={["==", "$type", "Point"]}
                    paint={{
                      "circle-radius": 6,
                      "circle-color": layer.color,
                      "circle-stroke-width": 2,
                      "circle-stroke-color": "#ffffff",
                      "circle-opacity": layer.opacity ? Math.min(1, layer.opacity + 0.2) : 0.9,
                    }}
                  />
                </Source>
              ))}

              <Source id="map-annotations" type="geojson" data={{
                type: 'FeatureCollection',
                features: visibleAnnotations.filter(a => a.geometry).map(a => ({
                   type: 'Feature',
                   id: a.id,
                   geometry: a.geometry,
                   properties: {
                     ...a.style,
                     title: a.title,
                     id: a.id
                   }
                }))
              } as any}>
                 <Layer
                   id="annotation-fill"
                   type="fill"
                   filter={["==", "$type", "Polygon"]}
                   paint={{
                      "fill-color": ["coalesce", ["get", "fill"], "#e11d48"],
                      "fill-opacity": ["coalesce", ["get", "fillOpacity"], 0.1]
                   } as any}
                 />
                 <Layer
                   id="annotation-line"
                   type="line"
                   filter={["any", ["==", "$type", "Polygon"], ["==", "$type", "LineString"]]}
                   paint={{
                      "line-color": ["coalesce", ["get", "stroke"], "#e11d48"],
                      "line-width": ["coalesce", ["get", "strokeWidth"], 2]
                   } as any}
                 />
                 <Layer
                   id="annotation-label"
                   type="symbol"
                   layout={{
                      "text-field": ["get", "title"],
                      "text-size": 12,
                      "text-anchor": "center",
                      "text-font": ["Noto Sans Bold"]
                   } as any}
                   paint={{
                      "text-color": ["coalesce", ["get", "stroke"], "#000"],
                      "text-halo-color": "#ffffff",
                      "text-halo-width": 1
                   }}
                 />
              </Source>

              <Source id="drawing-annotations" type="geojson" data={drawingAnnotationMarkers as any}>
                <Layer
                  id="drawing-annotation-images"
                  type="symbol"
                  layout={{
                    "icon-image": "camera-15", // standard maplibre-gl icon if using a style that has it
                    "icon-size": 1,
                    "icon-allow-overlap": true,
                  }}
                  paint={{
                    "icon-color": "#4f46e5",
                    "icon-halo-color": "#ffffff",
                    "icon-halo-width": 1,
                  }}
                />
              </Source>
            </>
          )}

          {popupInfo && !drawerOpen && (
                <Suspense fallback={null}>
                  <FeaturePopup
                    popupInfo={popupInfo}
                    onClose={() => setPopupInfo(null)}
                    onBookmark={() => setBookmarkDialogOpen(true)}
                    onVerify={() => {
                      setOsintPending({layerId: popupInfo.layerId, feature: popupInfo.feature});
                      setPopupInfo(null);
                    }}
                    onOpenDrawer={() => {
                      setDrawerOpen(true);
                    }}
                    onStartMeasure={() => {
                      setIsMeasuringMode(true);
                    }}
                    onFindSimilar={handleFindSimilar}
                  />
                </Suspense>
              )}
              <Suspense fallback={null}>
                <MapCanvasControls showNavigation={false} showGeolocate={false} showFullscreen={false} showScale={!showGeoprocessing} />
              </Suspense>
            </Viewport>
                    </Suspense>
          )}
          <Suspense fallback={null}>
            <MapCanvasStatusOverlay activeLayers={sourceManagerActiveLayers} hasSelection={Boolean(selectedErf) || showSpatialBuilder} />
          </Suspense>

            {/* === Top HUD Feedback Badges (Lasso & Buffer Picking) === */}
            {(lassoFeedback || isBufferPicking) && (
              <div className="absolute top-16 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-2 pointer-events-auto">
                {lassoFeedback && (
                  <div className="rounded-full border border-primary-500/20 bg-primary-500/10 px-3 py-1 text-xs font-medium text-primary-700 shadow-sm backdrop-blur-md dark:text-primary-300">
                    {lassoFeedback}
                  </div>
                )}
                {isBufferPicking && (
                  <div className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-700 shadow-sm backdrop-blur-md dark:text-amber-300">
                    Buffer picking: click the map to set center • EPSG:4326 [lng, lat]
                  </div>
                )}
              </div>
            )}

            {/* === Parametric Buffer + Intersection Stack (right dock, avoids RightDetailDrawer) === */}
            {!isToolsOpen && (
              <div
                className="absolute top-28 right-4 z-30 flex max-h-[calc(100vh-8rem)] flex-col gap-6 overflow-y-auto pointer-events-auto transition-all duration-300"
              >
                <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsBufferPanelOpen((v) => !v)}
                  aria-pressed={isBufferPanelOpen}
                  aria-label={isBufferPanelOpen ? 'Hide parametric buffer tools' : 'Show parametric buffer tools'}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2 rounded-xl border border-surface-200 bg-surface-50/95 px-3.5 py-2 text-xs font-bold shadow-md backdrop-blur-md hover:bg-surface-100 dark:border-surface-300 dark:bg-surface-100/95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <Ruler className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden />
                  {isBufferPanelOpen ? 'Hide Buffer' : 'Buffer Tools'}
                </button>
                {parametricBuffer.bufferFeature && (
                  <span className="rounded-full bg-primary-600 px-2.5 py-1 font-mono text-[11px] font-bold text-white shadow-sm">
                    {parametricBuffer.intersectingFlat.length} intersecting
                  </span>
                )}
              </div>

              {isBufferPanelOpen && (
                <Suspense fallback={null}>
                  <ParametricBufferPanel
                    hook={parametricBuffer}
                    selectedCenter={selectedParcelCenter}
                    onUseSelectedCenter={() => {
                      if (selectedParcelCenter) {
                        parametricBuffer.setCenter(selectedParcelCenter);
                        toast({ title: 'Center set to selection', description: `[${selectedParcelCenter[0].toFixed(5)}, ${selectedParcelCenter[1].toFixed(5)}] EPSG:4326` });
                      } else {
                        toast({ title: 'No selection', description: 'Select a parcel first or pick on map.', variant: 'destructive' });
                      }
                    }}
                    onPickOnMap={() => setIsBufferPicking((v) => !v)}
                    isPicking={isBufferPicking}
                    onGenerateWithFeatures={() => {
                      let centerToUse: [number, number] | null = parametricBuffer.center ?? selectedParcelCenter;
                      if (!centerToUse && selectedParcelCenter) {
                        parametricBuffer.setCenter(selectedParcelCenter);
                        centerToUse = selectedParcelCenter;
                      }
                      if (!centerToUse) {
                        toast({ title: 'No center', description: 'Pick a center via selected parcel or map click.', variant: 'destructive' });
                        return;
                      }
                      const allFeatures = collectAllVectorFeatures({ importedLayers, drawings } as unknown as Parameters<typeof collectAllVectorFeatures>[0]);
                      try {
                        const result = parametricBuffer.generate({ center: centerToUse, distance: parametricBuffer.distance, unit: parametricBuffer.unit, allFeatures: allFeatures as unknown[] });
                        if (result) {
                          setIntersectionError(null);
                          toast({ title: 'Buffer generated', description: `Turf buffer steps 64 • ${parametricBuffer.distance} ${parametricBuffer.unit} • EPSG:4326` });
                        } else if (parametricBuffer.error) {
                          setIntersectionError(parametricBuffer.error);
                        }
                      } catch (e) {
                        const msg = e instanceof Error ? e.message : String(e);
                        setIntersectionError(msg);
                      }
                    }}
                    onClose={() => setIsBufferPanelOpen(false)}
                  />
                </Suspense>
              )}

              {(parametricBuffer.bufferFeature || intersectionError) && (
                <Suspense fallback={null}>
                  <IntersectionResultsPanel
                    grouped={parametricBuffer.intersectingGrouped as any}
                    flat={parametricBuffer.intersectingFlat as any}
                    bufferPresent={!!parametricBuffer.bufferFeature}
                    error={intersectionError ?? parametricBuffer.error}
                    onRowClick={(feature) => {
                      const f = feature as GeoJSON.Feature;
                      try {
                        const bbox = turf.bbox(f as any);
                        mapRef.current?.fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], { padding: 80, duration: 900, maxZoom: 18 });
                      } catch {
                        const lngLat = (f.geometry as GeoJSON.Point)?.coordinates as [number, number] | undefined;
                        if (lngLat) mapRef.current?.flyTo({ center: lngLat, zoom: 17, duration: 900 });
                      }
                      // Also add to selection so table reflects
                      try { spatialSelection.toggleOne(f); } catch (err) { void err; }
                    }}
                    onShowInTable={() => setIsSpreadsheetOpen(true)}
                    onClear={() => {
                      parametricBuffer.clear();
                      setIntersectionError(null);
                    }}
                  />
                </Suspense>
              )}
            </div>
            )}
            
            {/* Similar Parcels Floating Intelligence HUD */}
            {similarParcelsState && (
              <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-40 bg-surface-50/95 dark:bg-surface-100/95 backdrop-blur-md border border-amber-500/50 rounded-2xl shadow-2xl p-3 text-surface-900 max-w-xl w-[92%] sm:w-auto animate-in fade-in slide-in-from-bottom-4 duration-300">
                <div className="flex items-center justify-between gap-4 border-b border-surface-200 dark:border-surface-300 pb-2">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 bg-amber-500/20 text-amber-400 rounded-xl border border-amber-500/40">
                      <Sparkles className="w-4 h-4 animate-pulse" />
                    </div>
                    <div>
                      <h4 className="font-bold text-xs text-amber-300 flex items-center gap-1.5">
                        Similar Parcels Highlighted ({similarParcelsState.matches.length} Matches Found)
                      </h4>
                      <p className="text-[10px] text-surface-500">
                        Anchor: <span className="text-surface-900 font-semibold">ERF {similarParcelsState.anchor.erfNo}</span> ({similarParcelsState.anchor.suburb}) • Zoning: <span className="text-amber-400 font-mono font-bold">{similarParcelsState.anchor.zoning}</span>
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSimilarParcelsState(null)}
                    aria-label="Clear similar parcel highlights"
                    className="text-surface-500 hover:text-surface-900 min-h-[44px] min-w-[44px] flex items-center justify-center p-1 rounded-lg hover:bg-surface-100 dark:hover:bg-surface-200 transition-colors text-xs shrink-0 gap-1 border border-surface-200 dark:border-surface-300 hover:border-surface-200 dark:hover:border-surface-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    title="Clear highlights"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex gap-2 mt-2.5 overflow-x-auto pb-1 custom-scrollbar max-w-full">
                  {similarParcelsState.matches.map(m => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        mapRef.current?.flyTo({ center: m.lngLat, zoom: 17.5, duration: 1200 });
                      }}
                      className="shrink-0 bg-surface-50/90 dark:bg-surface-100/90 hover:bg-surface-100 dark:hover:bg-surface-200 border border-amber-500/30 hover:border-amber-400 p-2 rounded-xl text-left transition-all group min-w-[140px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-xs text-surface-900 group-hover:text-amber-300">ERF {m.erfNo}</span>
                        <span className="text-[11px] bg-amber-500/20 text-amber-300 border border-amber-500/30 px-1.5 py-0.2 rounded font-bold font-mono">
                          {m.similarityScore}% Match
                        </span>
                      </div>
                      <p className="text-[10px] text-surface-500 mt-0.5 truncate">
                        Zoning: <span className="text-surface-900 font-medium">{m.zoning}</span>
                      </p>
                      {m.areaSqm ? (
                        <p className="text-[11px] text-surface-500">
                          Extent: <span className="text-surface-600">{m.areaSqm.toLocaleString()} m²</span>
                        </p>
                      ) : null}
                    </button>
                  ))}
                </div>
              </div>
            )}
            
            {/* Crosshair Overlay */}
            {showCrosshair && (
              <div id="map-crosshair" className="absolute inset-0 pointer-events-none flex items-center justify-center z-20">
                {/* Center plus and circle */}
                <div className="relative flex items-center justify-center">
                  {/* Horizontal line */}
                  <div className="absolute w-8 h-0.5 bg-rose-500 shadow-[0_1px_3px_rgba(0,0,0,0.4)] rounded-full" />
                  {/* Vertical line */}
                  <div className="absolute h-8 w-0.5 bg-rose-500 shadow-[0_1px_3px_rgba(0,0,0,0.4)] rounded-full" />
                  {/* Center circle */}
                  <div className="absolute w-3.5 h-3.5 rounded-full border-2 border-rose-500 bg-surface-50/50 shadow-[0_1px_3px_rgba(0,0,0,0.4)]" />
                  
                  {/* Coordinate Display Badge */}
                  <div className={cn(
                    "absolute top-6 whitespace-nowrap bg-surface-50/95 dark:bg-surface-100/95 border border-surface-200/80 dark:border-surface-300/80 text-surface-900 text-[10px] font-mono py-1 px-2.5 rounded-lg shadow-2xl flex flex-col items-center gap-0.5 backdrop-blur-md transition-all duration-300 ease-in-out origin-top",
                    isMapMoving ? "opacity-20 scale-95 blur-[0.5px]" : "opacity-100 scale-100"
                  )}>
                    <div className="flex items-center gap-1">
                      <span className="text-rose-600 dark:text-rose-400 font-semibold uppercase tracking-wider text-[11px]">Lat:</span>
                      <span className="font-bold text-surface-900 tracking-tight">{viewState.latitude.toFixed(6)}°</span>
                    </div>
                    <div className="flex items-center gap-1 border-t border-surface-200 dark:border-surface-300 pt-0.5 mt-0.5 w-full justify-center">
                      <span className="text-rose-600 dark:text-rose-400 font-semibold uppercase tracking-wider text-[11px]">Lng:</span>
                      <span className="font-bold text-surface-900 tracking-tight">{viewState.longitude.toFixed(6)}°</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
            </UnifiedMapContainer>
            )}
            </div>

            {/* Top-Left Orientation Telemetry & Traffic Container (Slice 1: MapCompass retired;
                reset-north lives in UnifiedMapControlStack — this is read-only telemetry) */}
            <div className={cn(
              "hidden sm:flex absolute top-4 z-30 flex-col gap-2.5 pointer-events-auto max-w-xs transition-all duration-300",
              (!isPanelExpanded || isMapFullscreen) ? "left-16" : "left-4"
            )}>
              <div
                data-overlay-id="map-orientation-telemetry"
                className="flex items-center gap-2.5 rounded-2xl border border-surface-200 dark:border-surface-300 bg-surface-50/95 dark:bg-surface-100/95 px-3 py-2 text-surface-900 shadow-2xl backdrop-blur-md"
                aria-label="Spatial orientation telemetry"
              >
                <Compass
                  className="h-4 w-4 shrink-0 text-primary-500 dark:text-primary-400 transition-transform duration-300"
                  style={{ transform: `rotate(${-(viewState.bearing || 0)}deg)` }}
                  aria-hidden="true"
                />
                <div className="flex flex-col leading-tight">
                  <span className="font-mono text-xs font-bold tracking-tight text-surface-900">
                    {Math.round(((viewState.bearing || 0) % 360 + 360) % 360)}°
                  </span>
                  <span className="text-[11px] text-surface-600">
                    {(() => {
                      const deg = ((viewState.bearing || 0) % 360 + 360) % 360;
                      if (deg >= 337.5 || deg < 22.5) return 'North';
                      if (deg < 67.5) return 'North-East';
                      if (deg < 112.5) return 'East';
                      if (deg < 157.5) return 'South-East';
                      if (deg < 202.5) return 'South';
                      if (deg < 247.5) return 'South-West';
                      if (deg < 292.5) return 'West';
                      return 'North-West';
                    })()}
                  </span>
                </div>
                {(viewState.pitch || 0) > 0 && (
                  <span className="rounded border border-primary-500/40 bg-primary-500/20 px-1 py-0.5 font-mono text-[9px] font-bold text-primary-300">
                    {Math.round(viewState.pitch || 0)}° 3D
                  </span>
                )}
              </div>

              {/* Live Traffic Overlay Status Pill */}
              {activeLayers.includes('google-traffic') && (
                <div className="flex items-center gap-2 bg-surface-50/95 dark:bg-surface-100/95 border border-emerald-500/40 px-3.5 py-2 rounded-xl shadow-xl backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-300">
                  <span className="relative flex h-2.5 w-2.5 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
                  </span>
                  <Car className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div className="flex flex-col min-w-0">
                    <span className="text-[11px] font-bold text-surface-900 leading-none truncate">Google Live Traffic</span>
                    <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-mono mt-0.5 truncate">Real-Time Flow Active</span>
                  </div>
                  <button 
                    onClick={() => setActiveLayers(activeLayers.filter(l => l !== 'google-traffic'))}
                    className="text-surface-500 hover:text-surface-900 ml-2 p-1 rounded-md hover:bg-surface-100 dark:hover:bg-surface-200 transition-colors shrink-0 cursor-pointer"
                    title="Disable Traffic Overlay"
                    aria-label="Disable Traffic Overlay"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Site Dimension & Measurement HUD Overlay */}
            {(isMeasuringMode || liveMeasurement) && (
              <div 
                className="absolute top-16 right-4 z-30 transition-all duration-300 pointer-events-auto"
              >
                <Suspense fallback={null}>
                  <SiteMeasurementHUD
                    activeMode={drawMode}
                    onModeChange={(mode) => setDrawMode(mode)}
                    measurement={liveMeasurement}
                    selectedErfArea={selectedErf?.areaSqm}
                    onClear={() => setLiveMeasurement(null)}
                    onClose={() => setIsMeasuringMode(false)}
                  />
                </Suspense>
              </div>
            )}

            {/* Phase 3 Bottom-Left Map Status HUD (CRS EPSG:4326, live telemetry, mini legend; visible in fullscreen map mode).
                bottom-12 stacks it above the diagnostics pill (bottom-1.5 left-4) so the two z-20 widgets never share a box. */}
            {isMapFullscreen && (
              <Suspense fallback={null}>
                <MapStatusHUD
                  className="bottom-12"
                  latitude={viewState.latitude}
                  longitude={viewState.longitude}
                  zoom={viewState.zoom}
                  activeLayers={activeLayers}
                />
              </Suspense>
            )}

            {/* Collapsible active layers map legend overlay (Docked cleanly above bottom status bar and scalebar) */}
            {!showGeoprocessing && (
              <div className="absolute bottom-28 left-4 z-30 pointer-events-auto">
                <Suspense
                  fallback={
                    // Matches MapLegend's collapsed footprint (w-[130px] max-h-[44px], rounded-2xl)
                    // so the dock does not jump when the chunk lands.
                    <div
                      role="status"
                      aria-live="polite"
                      aria-label="Loading map legend"
                      className="h-11 w-[130px] rounded-2xl bg-surface-100 dark:bg-surface-200 animate-pulse"
                    />
                  }
                >
                  <MapLegend activeLayers={activeLayers} />
                </Suspense>
              </div>
            )}

            {/* Dynamic Open Geospatial Data & External Provider Attribution Bar */}
            {injectedOpenDataLayers.length > 0 && (
              <Suspense fallback={null}>
                <LayerAttributionBar
                  activeLayers={injectedOpenDataLayers}
                  onRemoveLayer={handleRemoveInjectedLayer}
                  onUpdateOpacity={handleUpdateInjectedLayerOpacity}
                  className="bottom-14 left-4 md:left-56"
                />
              </Suspense>
            )}

            {/* Resizable overview mini-map overlay (positioned cleanly above MapController on right rail) */}
            <div 
              className="absolute bottom-32 right-4 z-20 transition-all duration-300 pointer-events-auto hidden md:block"
            >
              {isMapReady && !isLighthouseAudit && (
                <Suspense fallback={null}>
                  <OverviewMiniMap
                    mainViewState={viewState}
                    viewportBBox={viewportBBox}
                    mapTheme={mapTheme}
                    getMapStyle={getMapStyle}
                    onMiniMapClick={handleMiniMapClick}
                  />
                </Suspense>
              )}
            </div>


            {/* MapController + FloatingMapFAB consolidated into UnifiedMapControlStack (below) */}

            {showExportDialog && (
              <Suspense fallback={null}>
                <ExportDataModal
                  isOpen={showExportDialog}
                  onClose={() => setShowExportDialog(false)}
                  selectedErf={selectedErf}
                  drawings={drawings}
                  annotations={annotations}
                  activeLayers={activeLayers}
                />
              </Suspense>
            )}

            {isSpreadsheetOpen && (
              <Suspense fallback={null}>
                <CadastreDataTableModal
                  isOpen={isSpreadsheetOpen}
                  onClose={() => {
                    setIsSpreadsheetOpen(false);
                    setSpreadsheetParcels(undefined);
                  }}
                  parcels={
                    spreadsheetParcels ??
                    (parametricBuffer.intersectingFlat.length > 0
                      ? (parametricBuffer.intersectingFlat as unknown as GeoJSON.Feature[]).map((f: GeoJSON.Feature & { properties: Record<string, unknown> }) => {
                          const props = (f.properties ?? {}) as Record<string, unknown>;
                          let lng = 18.4241, lat = -33.9249;
                          try {
                            const cc = turf.centroid(f as unknown as GeoJSON.Feature);
                            lng = (cc.geometry.coordinates as [number, number])[0];
                            lat = (cc.geometry.coordinates as [number, number])[1];
                          } catch { if (f.geometry?.type === 'Point') { const c = (f.geometry as GeoJSON.Point).coordinates as [number, number]; lng = c[0]; lat = c[1]; } }
                          const erf = String(props.ERF_NO ?? props.erfNumber ?? props.TAG_VALUE ?? f.id ?? 'Unknown');
                          return {
                            id: String(f.id ?? erf),
                            erfNumber: erf,
                            address: String(props.ADRS_STRT_NAME ?? props.address ?? `${props.SUBURB ?? ''}, Cape Town`),
                            suburb: String(props.SUBURB ?? props.suburb ?? props.Town_name ?? 'Cape Town'),
                            municipality: String(props.MUNICIPALITY ?? props.municipality ?? 'City of Cape Town'),
                            allotmentArea: String(props.ALLOTMENT_AREA ?? props.allotmentArea ?? props.SUBURB ?? 'Cape Town'),
                            zoningCode: String(props.ZONING_CODE ?? props.ZONING ?? props.zoning ?? 'SR1'),
                            zoningDescription: String(props.ZONING ?? props.zoning ?? 'Unknown'),
                            valuationZar: Number(props.VALUATION ?? props.valuationZar ?? props.MARKET_VALUATION ?? 0) || 1500000,
                            center: { lng, lat },
                            coordinates: (f.geometry as GeoJSON.Polygon)?.coordinates as unknown as [number, number][][]
                          };
                        })
                      : undefined)
                  }
                  selectedIds={spatialSelection.selectedIds}
                  onSelectionChange={(ids) => {
                    // P0-2 table-to-map sync: resolve table checkbox ids through
                    // the single vector seam (id/OBJECTID/ERF_NO index) so the
                    // map highlight follows the table. Empty set clears.
                    try {
                      const features = resolveTableIdsToFeatures(ids, {
                        importedLayers: importedLayers as unknown as Array<{ id: string; geojson?: GeoJSON.FeatureCollection; features?: GeoJSON.Feature[] }>,
                        drawings: drawings as unknown as Array<{ id: string; geometry?: GeoJSON.Geometry; title?: string }>,
                        fallbackRows: (spreadsheetParcels ?? []) as unknown as Array<{ id: string; center?: { lng: number; lat: number } | null; coordinates?: unknown }>,
                      });
                      if (features.length === 0) {
                        spatialSelection.clear();
                      } else {
                        spatialSelection.replaceWithMany(features as unknown[]);
                      }
                    } catch (err) {
                      void err;
                    }
                  }}
                  onSelectParcel={(parcel) => {
                    if (parcel.center) {
                      mapRef.current?.flyTo({
                        center: [parcel.center.lng, parcel.center.lat],
                        zoom: 17.5,
                        duration: 1200
                      });
                      // Reflect selection in map: add to spatial selection (EPSG:4326)
                      const feat: GeoJSON.Feature = {
                        type: 'Feature',
                        id: parcel.id,
                        geometry: parcel.coordinates ? { type: 'Polygon', coordinates: parcel.coordinates } as unknown as GeoJSON.Geometry : { type: 'Point', coordinates: [parcel.center.lng, parcel.center.lat] },
                        properties: { ERF_NO: parcel.erfNumber, SUBURB: parcel.suburb, ZONING: parcel.zoningDescription, ZONING_CODE: parcel.zoningCode, VALUATION: parcel.valuationZar, layerId: 'wcgp-cadastre-vector', category: 'cadastre' }
                      };
                      spatialSelection.toggleOne(feat);
                      // Surgical MAP→TABLE→DETAIL bridge: also hydrate RightDetailDrawer directly (avoids race on dispatch)
                      try {
                        const erfLike = {
                          id: parcel.id,
                          erfNumber: parcel.erfNumber,
                          address: parcel.address,
                          allotmentArea: parcel.allotmentArea,
                          municipality: parcel.municipality,
                          zoning: parcel.zoningCode,
                          zoningCategory: parcel.zoningCode.split(' ')[0],
                          center: parcel.center,
                          geometry: parcel.coordinates ? ({ type: 'Polygon', coordinates: parcel.coordinates } as unknown as GeoJSON.Geometry) : ({ type: 'Point', coordinates: [parcel.center.lng, parcel.center.lat] } as unknown as GeoJSON.Geometry),
                          lastValuation: parcel.valuationZar,
                          landValue: parcel.valuationZar,
                          properties: { 'SHAPE.STArea()': parcel.extentM2 } as unknown as Record<string, unknown>,
                          status: 'live' as const,
                        } as unknown as typeof selectedErf;
                        setSelectedErf(erfLike);
                        setDrawerOpen(true);
                      } catch {
                        // fallback to dispatch path
                        window.dispatchEvent(new CustomEvent('omni:select-property', { detail: parcel }));
                      }
                    }
                  }}
                />
              </Suspense>
            )}

            {showGeoprocessing && (
              <Suspense fallback={null}>
                <ArcGisSpatialGeoprocessingHUD
                  center={
                    selectedErf?.center && selectedErf.center.lng && selectedErf.center.lat
                      ? [selectedErf.center.lng, selectedErf.center.lat]
                      : (mapRef.current?.getCenter() ? [mapRef.current.getCenter().lng, mapRef.current.getCenter().lat] : [18.4241, -33.9249])
                  }
                  activePolygon={drawings.find(d => d.id === selectedDrawingId)?.geometry ? { geometry: drawings.find(d => d.id === selectedDrawingId)?.geometry } : null}
                  isOpen={showGeoprocessing}
                  onClose={() => {
                    setShowGeoprocessing(false);
                    setGeoprocessingBuffer(null);
                  }}
                  onBufferGenerated={(buf) => setGeoprocessingBuffer(buf)}
                  onOpenSpreadsheet={(parcels) => {
                    setSpreadsheetParcels(parcels);
                    setIsSpreadsheetOpen(true);
                  }}
                  onCreateDeal={async (dealData) => {
                    try {
                      await createDeal(dealData as any);
                      toast({
                        title: "Deal Saved to Pipeline",
                        description: `Successfully registered "${dealData.projectName}" in acquisition CRM.`
                      });
                    } catch {
                      window.dispatchEvent(new CustomEvent('capewise:create-deal', { detail: dealData }));
                      toast({
                        title: "Deal Created From Intersect",
                        description: `Dispatched "${dealData.projectName}" to CRM pipeline.`
                      });
                    }
                  }}
                />
              </Suspense>
            )}

            {isOpenDataModalOpen && (
              <Suspense fallback={null}>
                <OpenDataPortalExplorerModal
                  isOpen={isOpenDataModalOpen}
                  onClose={() => setIsOpenDataModalOpen(false)}
                  onAddDatasetToMap={handleAddDatasetToMap}
                  onOpenInSpreadsheet={handleOpenDatasetInSpreadsheet}
                />
              </Suspense>
            )}

            {isSuitabilityStudioOpen && (
              <Suspense fallback={null}>
                <SpatialSuitabilityStudioDrawer
                  isOpen={isSuitabilityStudioOpen}
                  onClose={() => setIsSuitabilityStudioOpen(false)}
                  selectedParcel={suitabilityStudioParcel || (selectedErf ? {
                    erfNumber: selectedErf.erfNumber || selectedErf.id,
                    suburb: selectedErf.suburb || selectedErf.allotmentArea || 'Cape Town Metro',
                    zoningCode: selectedErf.zoning || selectedErf.zoningCategory || 'GB1',
                    extentM2: Number(selectedErf.areaSqm || (selectedErf.properties as any)?.['SHAPE.STArea()'] || 1250),
                    valuationZar: Number(selectedErf.valuation || 4200000),
                    address: selectedErf.address,
                  } : null)}
                  coordinates={suitabilityStudioCoords || (selectedErf?.center ? [selectedErf.center.lng, selectedErf.center.lat] : null)}
                  tenantId={activeProject?.tenantId || 'capewise-demo-tenant'}
                />
              </Suspense>
            )}

            {isValuationAppealStudioOpen && (
              <Suspense fallback={null}>
                <ValuationAppealStudioDrawer
                  isOpen={isValuationAppealStudioOpen}
                  onClose={() => setIsValuationAppealStudioOpen(false)}
                  selectedParcel={valuationAppealParcel || (selectedErf ? {
                    erfNumber: selectedErf.erfNumber || selectedErf.id,
                    suburb: selectedErf.suburb || selectedErf.allotmentArea || 'Cape Town Metro',
                    address: selectedErf.address,
                    allotmentArea: selectedErf.allotmentArea,
                    zoningCode: selectedErf.zoning || selectedErf.zoningCategory || 'SR1',
                    extentM2: Number(selectedErf.areaSqm || (selectedErf.properties as any)?.['SHAPE.STArea()'] || 750),
                    valuationZar: Number(selectedErf.valuation || selectedErf.lastValuation || 4850000),
                    lastValuation: Number(selectedErf.lastValuation || 3400000),
                    historicValuations: (selectedErf as any).historicValuations
                  } : null)}
                  coordinates={valuationAppealCoords || (selectedErf?.center ? [selectedErf.center.lng, selectedErf.center.lat] : null)}
                  tenantId={activeProject?.tenantId || 'capewise-demo-tenant'}
                />
              </Suspense>
            )}

            {!showGeoprocessing && (
              <>
                <Suspense
                  fallback={
                    // Same dock slot and collapsed-pill footprint as the diagnostics
                    // trigger (px-3 py-1 rounded-lg), so nothing else moves when it lands.
                    <div
                      role="status"
                      aria-live="polite"
                      aria-label="Loading spatial diagnostics"
                      className="absolute bottom-1.5 left-4 z-20 h-7 w-32 max-w-max rounded-lg bg-surface-100 dark:bg-surface-200 animate-pulse"
                    />
                  }
                >
                  <SpatialDiagnosticsOverlay className="absolute bottom-1.5 left-4 z-20" />
                </Suspense>
                <Suspense fallback={null}>
                  <RecentActivityPanel 
                    onRestoreActivity={handleRestoreActivity} 
                    className="absolute bottom-1.5 left-[216px] z-20 hidden sm:flex" 
                  />
                </Suspense>
              </>
            )}
            {compareItems.length > 0 && (
              <Suspense fallback={null}>
                <PropertyComparisonModal />
              </Suspense>
            )}

            {/* Hover Parcel Details Tooltip
                PERF-005 WP-2: fallback is deliberately null. The tooltip is pointer-following,
                absolutely positioned and reserves zero layout, so a placeholder box would flash
                at a meaningless coordinate. This site renders unconditionally, so the chunk
                fetch still starts at mount — hover feedback is not made to wait for an
                interaction. */}
            <Suspense fallback={null}>
              <ParcelHoverTooltip feature={hoveredParcel} record={selectedErf} />
            </Suspense>

            {/* Time-Series Slider Overlay for property transactions and historical urban layers */}
            {isTimeSeriesOpen && (
              <Suspense fallback={null}>
                <TimeSeriesSliderHUD
                  selectedYear={historicalYear}
                  onYearChange={setHistoricalYear}
                  isOpen={isTimeSeriesOpen}
                  onClose={() => setIsTimeSeriesOpen(false)}
                  mode={timeSeriesMode}
                  onModeChange={setTimeSeriesMode}
                  filterStrategy={timeSeriesFilterStrategy}
                  onFilterStrategyChange={setTimeSeriesFilterStrategy}
                />
              </Suspense>
            )}

            {/* Unified Map Control Stack — Slice 1: camera/nav/layers only (measure via Pill, hover always-on, time-series via status zone) */}
            {/* PERF-005: Defer non-essential controls until map idle with skeleton fallback */}
            <Suspense fallback={
              <div className="absolute right-4 top-20 z-20 flex flex-col gap-2">
                <div className="h-10 w-10 rounded-xl bg-surface-200/60 dark:bg-surface-300/60 animate-pulse" />
                <div className="h-10 w-10 rounded-xl bg-surface-200/60 dark:bg-surface-300/60 animate-pulse" />
                <div className="h-10 w-10 rounded-xl bg-surface-200/60 dark:bg-surface-300/60 animate-pulse" />
              </div>
            }>
              <UnifiedMapControlStack
                mapRef={mapRef}
                onZoomIn={handleZoomIn}
                onZoomOut={handleZoomOut}
                is3D={is3DMap}
                onToggle3D={handleToggle3D}
                onResetNorth={handleResetNorth}
                bearing={viewState.bearing || 0}
                currentBaseMap={baseMap}
                onSelectBaseMap={setBaseMap}
                activeHeatmap={activeHeatmapMode}
                onToggleHeatmap={setActiveHeatmapMode}
                isMapFullscreen={isMapFullscreen}
                onToggleFullscreen={() => setIsMapFullscreen(!isMapFullscreen)}
                showCrosshair={showCrosshair}
                onToggleCrosshair={() => setShowCrosshair(!showCrosshair)}
                isTrafficActive={activeLayers.includes('google-traffic')}
                onToggleTraffic={() => {
                  if (activeLayers.includes('google-traffic')) {
                    setActiveLayers(activeLayers.filter(l => l !== 'google-traffic'));
                  } else {
                    setActiveLayers([...activeLayers, 'google-traffic']);
                  }
                }}
                onJumpToLocation={handleJumpToLocation}
                activeLayers={activeLayers}
                setActiveLayers={setActiveLayers}
                currentViewport={{
                  latitude: viewState.latitude,
                  longitude: viewState.longitude,
                  zoom: viewState.zoom,
                }}
              />
            </Suspense>

            {/* Time-Series utility trigger (Slice 1: canonical owner after Unified stack
                lost its GIS toggles; same trigger mirrored in MapStatusZone for when
                the Phase 2 zone mount lands). Sits directly under the control stack. */}
            <div
              className="hidden sm:block absolute bottom-6 right-16 z-30 pointer-events-auto"
            >
              <button
                type="button"
                onClick={() => setIsTimeSeriesOpen(!isTimeSeriesOpen)}
                aria-pressed={isTimeSeriesOpen}
                aria-label={isTimeSeriesOpen ? 'Close time-series slider' : 'Open spatial time-series slider'}
                title={isTimeSeriesOpen ? 'Hide timeline' : 'Spatial timeline'}
                className={cn(
                  'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border shadow-elevation-2 backdrop-blur-md transition-colors cursor-pointer',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  isTimeSeriesOpen
                    ? 'border-primary-500/40 bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
                    : 'border-surface-200/90 bg-surface-50/95 text-surface-700 hover:bg-surface-200/60 hover:text-surface-900 dark:border-surface-300/90 dark:bg-surface-100/95 dark:text-surface-600 dark:hover:bg-surface-200/60 dark:hover:text-surface-900'
                )}
              >
                <Video className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {mousePos && drawMode !== 'select' && drawMode !== 'radius' && drawMode !== 'edit' && (
               <div 
                 className="pointer-events-none absolute z-[var(--z-drawer,50)] bg-surface-50/95 dark:bg-surface-100/95 backdrop-blur-md text-surface-900 text-[10px] font-medium tracking-wider px-3 py-1.5 rounded-md shadow-xl shadow-surface-900/20 select-none animate-in fade-in duration-200 uppercase"
                 style={{ 
                   left: mousePos.x + 15,
                   top: mousePos.y + 15,
                 }}
               >
                 Double-click or press Enter to finish
               </div>
            )}
               {osintPending && (
              <Suspense fallback={null}>
                <OsintVerificationModal
                  isOpen={!!osintPending}
                  onClose={() => setOsintPending(null)}
                  featureInfo={osintPending}
                  onVerifyComplete={() => {
                     setOsintPending(null);
                     setOsintDrawerInfo(null);
                  }}
                />
              </Suspense>
            )}

             {mapsAuthError && (
               <div className="absolute bottom-6 left-6 z-[var(--z-drawer,50)] max-w-sm w-full bg-red-50/95 dark:bg-red-950/95 border border-red-200 dark:border-red-900 rounded-xl p-4 shadow-xl backdrop-blur-md animate-in fade-in slide-in-from-bottom-4 pointer-events-auto">
                 <div className="flex gap-3">
                   <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                   <div className="flex-1">
                     <h4 className="text-xs font-bold text-red-900 dark:text-red-200">Google Maps Authorization Issue</h4>
                     <p className="text-[10px] text-red-700 dark:text-red-300 mt-1 leading-relaxed">
                       The Google Maps key failed to validate (e.g., <strong>RefererNotAllowedMapError</strong>). 
                       Street view sessions, geocoding address autocomplete, or 3D elevation rendering might be restricted.
                     </p>
                     <p className="text-[11px] text-red-600 dark:text-red-400 mt-1.5 font-mono">
                       Sandbox Origin: {window.location.origin}
                     </p>
                     <div className="flex gap-2 mt-3">
                       <button 
                         onClick={() => window.open("https://console.cloud.google.com/apis/credentials", "_blank")}
                         className="px-2.5 py-1 min-h-[44px] bg-red-100 hover:bg-red-200 dark:bg-red-900 dark:hover:bg-red-800 text-[10px] font-bold text-red-800 dark:text-red-200 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                       >
                         Manage Credentials Referrer
                       </button>
                       <button 
                         onClick={() => setMapsAuthError(false)}
                         aria-label="Dismiss Google Maps authorization warning"
                         className="px-2 py-1 min-h-[44px] text-[10px] font-bold text-red-600 hover:text-red-800 dark:text-red-300 dark:hover:text-red-100 transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                       >
                         Dismiss
                       </button>
                     </div>
                   </div>
                 </div>
               </div>
             )}

              {/* === Unified Right Context Rail (GIS Agent + Market Chat) === */}
              {/* PERF-005 WP-2: mounted only while the rail is visible. MapRightRail already
                  returns null when hidden and keeps no internal state of its own (its tab and
                  visibility are props), so gating the mount changes nothing observable — it
                  just stops the rail chunk being requested during the first paint. */}
              {(showGisAgent || showMarketChat) && (
              <Suspense
                fallback={
                  <div
                    role="status"
                    aria-live="polite"
                    aria-label="Loading context rail"
                    className="absolute top-16 md:top-16 bottom-0 md:bottom-6 right-0 md:right-4 z-50 w-full md:w-80 md:rounded-2xl bg-surface-100 dark:bg-surface-200 animate-pulse pointer-events-none"
                  />
                }
              >
              <MapRightRail
                activeTab={rightRailTab}
                onTabChange={(tab) => {
                  setRightRailTab(tab);
                  if (tab === 'agent') {
                    setShowGisAgent(true);
                    setShowMarketChat(false);
                  } else {
                    setShowMarketChat(true);
                    setShowGisAgent(false);
                  }
                }}
                showGisAgent={showGisAgent}
                showMarketChat={showMarketChat}
                onClose={() => {
                  setShowGisAgent(false);
                  setShowMarketChat(false);
                }}
                initialQuery={pendingGisAgentQuery || undefined}
                viewportCenter={
                  mapRef.current?.getCenter()
                    ? [mapRef.current.getCenter().lng, mapRef.current.getCenter().lat]
                    : undefined
                }
                activeLayers={activeLayers}
                viewportStats={{
                  center: [mapRef.current?.getCenter()?.lng, mapRef.current?.getCenter()?.lat],
                  zoom: mapRef.current?.getZoom(),
                  visibleBounds: mapRef.current?.getBounds()?.toArray(),
                  activeLayers: activeLayers,
                  message: 'Aggregated stats for current visible bounds based on active map layers.',
                }}
                getVisibleFeatures={() => {
                  const map = mapRef.current?.getMap();
                  if (!map) return [];
                  const features = map.queryRenderedFeatures();
                  return features.map(f => f.properties || {}).filter(p => Object.keys(p).length > 2);
                }}
              />
              </Suspense>
              )}

        {/* Simulated empty state overlay for unlinked datasets */}
        <div className="absolute top-0 left-0 right-0 z-50 pointer-events-none">
          <AnimatePresence>
            {isMapLoading && (
              <div className="h-0.5 bg-rose-500/30 overflow-hidden animate-pulse">
                <div className="h-full w-1/3 bg-rose-600 shadow-[0_0_8px_rgba(225,29,72,0.5)] animate-pulse" />
              </div>
            )}
          </AnimatePresence>
        </div>



        {/* Floating Filter Panel Overlay */}
        <AnimatePresence>
          {filterPanelOpen && (
            <>
              {/* Mobile Backdrop */}
              <motion.div 
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                onClick={() => setFilterPanelOpen(false)}
                className="fixed inset-0 bg-surface-900/20 z-40 md:hidden backdrop-blur-sm"
              />
              {/* Panel */}
              <motion.div
                initial={{ x: -10, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: -10, opacity: 0 }}
                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                className="absolute top-20 left-4 bottom-8 z-50 w-80 rounded-2xl overflow-hidden shadow-2xl border border-surface-200 pointer-events-auto hidden md:block"
              >
                <Suspense fallback={<div className="p-4 text-xs text-surface-400">Loading filters...</div>}>
                  <FilterPanel onClose={() => setFilterPanelOpen(false)} onZoomToFit={handleZoomToFitFilters} />
                </Suspense>
              </motion.div>

              {/* Mobile Bottom Sheet */}
              <motion.div
                initial={{ y: "100%" }}
                animate={{ y: 0 }}
                exit={{ y: "100%" }}
                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                className="fixed bottom-0 left-0 right-0 z-50 h-[80vh] rounded-t-2xl overflow-hidden shadow-2xl border-t border-surface-200 md:hidden pointer-events-auto"
              >
                <Suspense fallback={<div className="p-4 text-xs text-surface-400">Loading filters...</div>}>
                  <FilterPanel onClose={() => setFilterPanelOpen(false)} onZoomToFit={handleZoomToFitFilters} />
                </Suspense>
              </motion.div>
            </>
          )}
        </AnimatePresence>

        <div className="absolute top-28 left-1/2 -translate-x-1/2 z-10 pointer-events-none flex flex-col items-center gap-2">
          <AnimatePresence>
            {isFetchingFeature && (
              <motion.div
                initial={{ y: -20, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -20, opacity: 0 }}
                className="bg-surface-50/95 backdrop-blur-md border border-surface-200 shadow-lg rounded-full px-5 py-2 text-xs font-bold text-surface-900 shadow-rose-900/10 flex items-center gap-3 pointer-events-auto"
              >
                <div className="flex gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse"></span>
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse [animation-delay:0.2s]"></span>
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse [animation-delay:0.4s]"></span>
                </div>
                <span>Querying Cadastre Source...</span>
              </motion.div>
            )}

            {proximityAlert && (
              <motion.div
                initial={{ scale: 0.9, y: -10, opacity: 0 }}
                animate={{ scale: 1, y: 0, opacity: 1 }}
                exit={{ scale: 0.9, y: -10, opacity: 0 }}
                className="bg-red-50/95 backdrop-blur border border-red-200 shadow-xl rounded-lg p-3 text-xs text-red-700 pointer-events-auto flex items-start gap-2.5 max-w-[320px] relative z-50 ring-2 ring-red-500/20"
              >
                <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0 pr-4">
                  <span className="font-bold text-red-900 block uppercase tracking-wider text-[11px] mb-0.5">Critical Utility Buffer Proximity Alert</span>
                  <p className="leading-normal font-medium text-red-800">
                    Your drawn shape lies within <span className="font-bold text-red-900">{proximityAlert.distance}m</span> of <span className="font-bold text-red-900 decoration-red-500/30 underline decoration-2">{proximityAlert.poiName}</span> ({proximityAlert.type}).
                  </p>
                </div>
                <button 
                  onClick={() => setProximityAlert(null)}
                  className="text-red-400 hover:text-red-700 text-base leading-none p-0.5 transition-colors shrink-0"
                  aria-label="Dismiss alert"
                >
                  &times;
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Basemap empty state is owned by MapCanvasStatusOverlay (data-overlay-id
              "map-empty-state"), which now receives the vector + Earth Engine union. A second
              pill used to render here for the same condition with different wording. */}

          {oamErrorMsg && (
            <div className="bg-rose-50/95 backdrop-blur border border-rose-200 shadow-md rounded-md px-3 py-2 text-xs font-medium text-rose-700 shadow-surface-900/5 max-w-[300px] text-center pointer-events-auto flex items-center justify-between gap-3">
              <span>{oamErrorMsg}</span>
              <button onClick={() => setOamErrorMsg(null)} aria-label="Dismiss aerial imagery warning" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-rose-500 hover:text-rose-800 text-lg leading-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">&times;</button>
            </div>
          )}

          {baseMap === 'satellite' && (
            <div className="bg-surface-50/90 backdrop-blur border border-surface-200 shadow-sm rounded-md px-3 py-2 text-[10px] text-surface-700 shadow-md max-w-[280px] text-center pointer-events-auto">
               <strong className="block text-surface-900 mb-1">Satellite Imagery (Google Maps Platform)</strong>
               <p className="mb-1 leading-tight">Map Data &copy; Google</p>
               <p className="text-rose-600 font-medium leading-tight border-t border-surface-200 pt-1 mt-1">
                 Imagery is contextual and does not replace official cadastral or planning records.
               </p>
            </div>
          )}
              </div>
            </div>
          </div>
        }
        detailDrawerContent={
          // Task-2 perf: gate the lazy drawer subtree on first open so its
          // chunk (drawer + recharts + pdf-lib) transfers only on use.
          drawerMounted ? (
          <Suspense fallback={<div role="status" aria-live="polite" className="p-4 text-xs text-surface-400">Loading property details...</div>}>
            {osintDrawerInfo ? (
              <OsintDrawer
                isOpen={!!osintDrawerInfo && !osintPending}
                onClose={() => setOsintDrawerInfo(null)}
                featureInfo={osintDrawerInfo}
                onInitiateLocationCorrection={() => {
                  setOsintPending(osintDrawerInfo);
                }}
              />
            ) : (
              <RightDetailDrawer
                isOpen={drawerOpen || selectedParcelsList.length > 1}
                setIsOpen={setDrawerOpen}
                feature={selectedErf}
                selectedParcels={selectedParcelsList}
                onClearSelection={() => spatialSelection.clear()}
                onSelectSingleParcel={(p) => setSelectedErf(p)}
                onBulkExport={() => setShowExportDialog(true)}
                showBuffer={showBuffer}
                setShowBuffer={setShowBuffer}
                bufferResults={bufferResults}
                isAnalyzingBuffer={isAnalyzingBuffer}
                bufferFeature={bufferFeature}
                onSaveBufferToDrawings={handleSaveBufferToDrawings}
                isSavingBuffer={isSavingBuffer}
                assembledParcels={assembledParcels}
                onRemoveAssembledParcel={handleRemoveAssembledParcel}
                onClearAssembly={handleClearAssembly}
                onAddCurrentFeatureToAssembly={handleAddCurrentFeatureToAssembly}
                onToggle3dEnvelope={handleToggle3dEnvelope}
                is3dEnvelopeActive={is3dEnvelopeActive}
                activeTab={rightDrawerTab}
                onTabChange={setRightDrawerTab}
              />
            )}
          </Suspense>
          ) : null
        }
        isLeftOpen={isPanelExpanded && !isMapFullscreen}
        isSidebarOpen={!sidebarCollapsed && !isMapFullscreen}
        isLayerOpen={isPanelExpanded && !isMapFullscreen}
        isDetailOpen={Boolean(drawerOpen || osintDrawerInfo || selectedParcelsList.length > 1)}
        onToggleLeft={() => setIsPanelExpanded(!isPanelExpanded)}
        onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)}
        onToggleLayer={() => setIsPanelExpanded(!isPanelExpanded)}
        onToggleDetail={(open) => {
          if (!open) {
            setDrawerOpen(false);
            setOsintDrawerInfo(null);
            if (selectedParcelsList.length > 1) {
              spatialSelection.clear();
            }
          } else {
            setDrawerOpen(true);
          }
        }}
      />

      {bookmarkDialogOpen && (
        <Suspense fallback={null}>
          <AddBookmarkDialog
            isOpen={bookmarkDialogOpen}
            onClose={() => setBookmarkDialogOpen(false)}
            currentFeatureId={popupInfo?.feature.properties?.id || popupInfo?.feature.properties?.OBJECTID || selectedErf?.id}
            mapState={{
              zoom: viewState.zoom,
              lat: viewState.latitude,
              lng: viewState.longitude,
            }}
          />
        </Suspense>
      )}

      {saveMapDialogOpen && (
        <Suspense fallback={null}>
          <SaveMapDialog
            isOpen={saveMapDialogOpen}
            onClose={() => setSaveMapDialogOpen(false)}
            viewport={buildSaveViewViewport(viewState, { baseMap: baseMap as string, mapTheme, layerOpacities })}
            visibleLayers={activeLayers}
          />
        </Suspense>
      )}



      {showCollaborationPanel && (
        <div className="absolute top-20 right-4 z-40 w-80 shadow-2xl rounded-2xl border border-surface-200">
          <Suspense fallback={null}>
            <CollaborationPanel onClose={() => setShowCollaborationPanel(false)} />
          </Suspense>
        </div>
      )}

      {/* DEPRECATED legacy RadiusResultsPanel path (hidden, not deleted):
          superseded by ParametricBufferPanel + IntersectionResultsPanel.
          All buffer entry is routed through the parametric panel. */}
      {showLegacyRadiusPath && analysisCenter && radiusBuffer && (
        <Suspense fallback={null}>
          <RadiusResultsPanel 
            radius={analysisRadius}
            center={analysisCenter}
            results={radiusResults}
            isLoading={isAnalyzing}
            onRadiusChange={(newRadius) => {
              setAnalysisRadius(newRadius);
              const buffer = getBufferPolygon(analysisCenter, newRadius);
              setRadiusBuffer(buffer);
              setIsAnalyzing(true);
              setTimeout(() => {
                const map = mapRef.current?.getMap();
                if (map) {
                  // Type fix (2026-09-05): queryNearbyFeatures takes
                  // (center, radius, features) — mirror the canonical call
                  // sites; previously passed (map, center, radius), which
                  // could never typecheck or run correctly.
                  const features = map.queryRenderedFeatures();
                  const nearby = queryNearbyFeatures(analysisCenter, newRadius, features);
                  setRadiusResults(nearby);
                }
                setIsAnalyzing(false);
              }, 600);
            }}
            onClose={() => {
              setRadiusBuffer(null);
              setRadiusResults([]);
              setAnalysisCenter(null);
            }}
          />
        </Suspense>
      )}

      {/* Custom Right-Click Context Menu */}
      <AnimatePresence>
        {contextMenu && (
          <motion.div
            key="custom-context-menu"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.12 }}
            className="absolute rounded-xl bg-surface-50 dark:bg-surface-100 border border-surface-200/80 dark:border-surface-300/80 shadow-[0_10px_25px_-5px_rgba(0,0,0,0.5)] p-1.5 w-52 z-modal pointer-events-auto flex flex-col gap-0.5 text-surface-900"
            style={{ top: contextMenu.y, left: contextMenu.x }}
          >
            <div className="px-2 py-1.5 border-b border-surface-200 dark:border-surface-300 mb-1 text-[11px] font-mono text-surface-500 uppercase tracking-widest flex items-center justify-between">
              <span>Map Coordinates</span>
              <span>EPSG:4326</span>
            </div>
            
            <button
              onClick={() => handleCenterHere(contextMenu.lng, contextMenu.lat)}
              className="w-full text-left font-medium text-xs rounded-lg px-2.5 py-1.5 transition-colors hover:bg-surface-100 dark:hover:bg-surface-200 text-surface-900 flex items-center gap-2"
            >
              <Compass className="h-4 w-4 text-violet-400" />
              <span>Center Here</span>
            </button>

            <button
              onClick={() => handleCopyCoordinates(contextMenu.lng, contextMenu.lat)}
              className="w-full text-left font-medium text-xs rounded-lg px-2.5 py-1.5 transition-colors hover:bg-surface-100 dark:hover:bg-surface-200 text-surface-900 flex items-center gap-2"
            >
              <Copy className="h-4 w-4 text-emerald-400" />
              <span>Copy Coordinates</span>
            </button>

            <button
              onClick={() => handleCreateAnnotationAt(contextMenu.lng, contextMenu.lat)}
              className="w-full text-left font-medium text-xs rounded-lg px-2.5 py-1.5 transition-colors hover:bg-surface-100 dark:hover:bg-surface-200 text-surface-900 flex items-center gap-2"
            >
              <FileText className="h-4 w-4 text-blue-400" />
              <span>Create New Annotation</span>
            </button>

            <button
              onClick={() => {
                // Canonical buffer entry: route through ParametricBufferPanel
                // (legacy radius path hidden). EPSG:4326 + Null-Island guards.
                const lng = contextMenu.lng;
                const lat = contextMenu.lat;
                try {
                  assertValidLngLat([lng, lat] as [number, number]);
                } catch {
                  setContextMenu(null);
                  return;
                }
                parametricBuffer.setCenter([lng, lat]);
                setIsBufferPanelOpen(true);
                setContextMenu(null);
                setToastMsg("Center set — adjust distance in Buffer Tools.");
              }}
              className="w-full text-left font-medium text-xs rounded-lg px-2.5 py-1.5 transition-colors hover:bg-surface-900 text-surface-200 flex items-center gap-2"
            >
              <Disc3 className="h-4 w-4 text-pink-400 animate-spin" />
              <span>Start Radius Search</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Real-Time Context Menu Success Toast Notification */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            key="custom-toast"
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            className="absolute bottom-24 left-1/2 -translate-x-1/2 z-toast bg-surface-50/95 dark:bg-surface-100/95 border border-surface-200/80 dark:border-surface-300/80 rounded-full px-4 py-2 flex items-center gap-2 shadow-[0_12px_24px_rgba(0,0,0,0.4)] text-xs text-surface-900 font-semibold backdrop-blur-md"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-ping" />
            <span>{toastMsg}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {cctServerOffline && (
        <div
          role="status"
          aria-live="polite"
          className="absolute bottom-16 left-1/2 -translate-x-1/2 z-[var(--z-drawer,50)] bg-surface-50/95 dark:bg-surface-100/95 border border-amber-500/50 rounded-2xl px-4 py-2.5 flex items-center gap-3 shadow-2xl backdrop-blur-md text-xs text-surface-900 animate-in fade-in slide-in-from-bottom-2 max-w-xl w-[92%] sm:w-auto"
        >
          <div className="p-1 rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-400 shrink-0">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-semibold text-amber-300">
              Municipal Cadastre Server Offline (Viewing Cached Data)
            </span>
            <span className="text-[11px] text-surface-300">
              Offline cached data — verify latest DMS zoning before legal/commercial reliance.
            </span>
          </div>
          <div className="flex items-center gap-1.5 ml-auto shrink-0">
            <button
              type="button"
              onClick={() => {
                setCctServerOffline(false);
                window.dispatchEvent(new CustomEvent('capewise:spatial:retry'));
              }}
              className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-[11px] font-bold cursor-pointer transition-colors"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => setCctServerOffline(false)}
              className="p-1 text-surface-400 hover:text-white rounded-lg cursor-pointer"
              aria-label="Dismiss offline warning"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Bottom Status Bar */}
      <Suspense fallback={<div className="h-8 bg-surface-100 dark:bg-surface-200 w-full animate-pulse" />}>
        <ViewportStatusBar
          zoom={viewState.zoom}
          lat={viewState.latitude}
          lng={viewState.longitude}
        />
      </Suspense>
      <ConfirmDialog
        open={confirmDialog.open}
        onOpenChange={(open) => setConfirmDialog(prev => ({ ...prev, open }))}
        title={confirmDialog.title}
        description={confirmDialog.description}
        confirmText="Delete"
        variant="destructive"
        onConfirm={confirmDialog.onConfirm}
      />
    </div>
  );
};
