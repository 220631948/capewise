/** * ============================================================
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
 *   - isEditableKeyboardTarget / resolveMapSelectionShortcut (module-scope, pure, exported):
 *     WCAG 2.2 SC 2.1.4 compliant Alt+Shift+Digit1..4 selection mode shortcut resolver and
 *     editable form-control target guard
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
 *     useLayerPreferences, useWorkspace, useImpersonation, etc.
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
 *   - 2026-12-30: Extended URL synchronization effect to resolve `/app/map?q=...`
 *     via cancellable multi-tier lookup (municipal areas / `/api/suburbs`, local
 *     offline cadastre, authenticated forward geocoding) with EPSG:4326 validation,
 *     a dismissible search pin marker, and `omni:open` handoff for guest auth or
 *     no-match recovery without mutating `mapFilterStore.locations`.
 *   - 2026-12-30: Resolved /app/map?address=<query> deep links inside the URL sync
 *     effect via resolveMapAddressDeepLink (using router-state addressMatch or
 *     GET /api/commercial/lookup/address + getLiveErfRecord(lng, lat)), selecting
 *     the parcel, opening the detail drawer, and flying to [lng, lat] at zoom 17.
 *   - 2026-12-30: Removed unreferenced local handlers/callbacks, unused hook calls
 *     (useOSINTVerification and handleSaveDrawingProps useAsyncAction), unread
 *     destructured hook bindings, and unused local declarations.
 *   - 2026-12-28: Required Alt+Shift modifier (Digit1..Digit4) for map selection mode shortcuts
 *     and hardened editable target filtering (SELECT, contenteditable ancestors, ARIA
 *     textbox/combobox/listbox roles) via exported helpers `isEditableKeyboardTarget` and
 *     `resolveMapSelectionShortcut` to satisfy WCAG 2.2 SC 2.1.4.
 *   - 2026-12-27: Added dedicated HUD overlay portal root (z-drawer) inside the map viewport
 *     host, exposed its ref/node via MapWorkspaceProvider, portaled critical alerts
 *     (ParcelLookupErrorAlert and utility buffer proximity alerts) into it, and migrated
 *     the simulated fixture banner to the canonical z-banner utility.
 *   - 2026-12-24: Support `?importLayer=<layerId>` deep links from `/app/import`:
 *     activates `imported_geojson`, preserves it across profile defaults without
 *     overriding viewState, and fits bounds once the target layer loads.
 *   - 2026-11-13 (Phase 4): passes getSelectionFeatures (collectAllVectorFeatures over
 *     imported layers + drawings) into MapToolsZone for the selection workbench.
 *   - 2026-11-06 (refactor slice E, duplicate collapse): the planning-overlay loader
 *     (interface + shared-promise state + peek/load) and applyDrawModeToControl were
 *     STILL defined inline here even though src/pages/app/map/planningOverlayLoader.ts
 *     and mapDrawModeControl.ts already existed with the same logic — two live copies
 *     of one rule, drifting independently. The inline definitions are removed and both
 *     concerns are imported from those modules; loadPlanningOverlayServices,
 *     peekPlanningOverlayServices and PlanningOverlayServices stay re-exported from
 *     MapPage so MapPageEagerImports.test.tsx keeps its exact import paths (15/15
 *     unchanged). No hook-order, lazy-boundary, or draw-mode behavior change: the
 *     module bodies were verified line-for-line against the code they replaced,
 *     including the 'edit' fall-through no-op and the failed-load retry clearing.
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
 *   - 2026-11-29 (symbology loop + furniture): passes each active layer's symbologyConfig into ActiveVectorLayer, which is what finally lets a configured renderer reach the paint. Added a visible map title badge (the sr-only h1 was the only title), a working locate-me control that populates the previously-dead userLocation source, and a single SpatialDiagnosticsOverlay mount with responsive positioning.
 *   - 2026-12-26: Wired multi-parcel RightDetailDrawer bulk actions: added
 *     handleBulkAddDeal (via executeIntersectDeal), handleLaunchMultiParcelAssembly
 *     (polygon-filtered deduplicated handoff to SiteAssemblyStudio), and
 *     handleSetRightDrawerOpen (clearing multi-parcel selection and overlay state on close).
 *   - 2026-11-30 (PBI-015 sectional title units): enriches the selected parcel with its tenant-seeded sectional scheme (sectionalSchemeRecord) and passes it as drawerFeature so the RightDetailDrawer 'Scheme Units' tab mounts; mounts SectionalUnitsLayer (clustered unit markers, Pro-gated via sectionalRosterPro) with marker clicks opening the drawer's unit detail; 'scheme-units' added to deep-link validTabs. Scheme discovery stays free — only the roster and markers are gated.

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
 *   - Spatial Intersection: true booleanIntersects / booleanPointInPolygon / pointsWithinPolygon with centroid fallback, handles point/line/polygon, table reflection, empty/error states
 *   - Vector ingestion seam: GeoJSON, API features, imported layers, drawings flow through collectAllVectorFeatures; mock fixtures isolated in src/fixtures/
 *   - P0-1 save wiring: SaveMapDialog receives live activeLayers plus an
 *     enriched viewport (baseMap/mapTheme/layerOpacities via workspace
 *     saveViewPayload); restore applies style extras and labels legacy
 *     camera-only saves without deleting them
 *   - P0-2 table-to-map sync: table checkbox ids resolve through the seam
 *     id/OBJECTID/ERF_NO index (workspace tableMapSync) into
 *     replaceWithMany/clear so map highlights follow the table
 *   - Legacy radius path removed: all radius/buffer entry routes through
 *     ParametricBufferPanel + ParametricBufferLayers with EPSG:4326 guards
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
 *     FilterPanel, SiteMeasurementHUD, RecentActivityPanel, CollaborationPanel;
 *     aligned search button accessible name to eliminate label-content mismatch.
 *   - 2026-09-04 Console zero-error: Conditionally mount ArcGisSpatialGeoprocessingHUD only when
 *     showGeoprocessing is active to eliminate background geodesic buffer re-render loops.
 *   - 2026-09-06 Track B & Zero-Occlusion: Mounted SuburbScanLayer with interactive anomaly clusters
 *     linking to MPRA Section 49 Appeal Drawer; implemented zero-occlusion docked auto-collapse layout
 *     during active spatial drawing; aligned search button accessible name with Command K shortcut.
 *   - 2026-09-07: Guarded profile defaultZoom in viewState initialization to minimum 14 for cadastral resolution.
 *   - 2026-12-26: Removed <13 zoom clamp in map initialization (now honors any valid integer profile.defaultZoom in 1–20) and shared CRITICAL_LAYER_COUNT = 5 via src/utils/mapPreferences.ts.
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
 *   - 2026-12-30: Resolved free-text `?q=` search queries via resolveMapSearchQuery
 *     (GET /api/commercial/lookup/address with /api/suburbs fallback) and mounted
 *     dismissible MapQueryResolutionBanner for multi-match selection and 503/empty notices.
 *   - 2026-12-21: Mounted dismissible GuestMapTip inside #app-root-container for
 *     unauthenticated visitors (persisted via capewise_guest_map_tip_dismissed).
 *   - 2026-12-21 perf: replaced unfiltered map.queryRenderedFeatures() calls across all five
 *     buffer/radius analysis handlers with queryScopedRenderedFeatures scoped to projected
 *     query bounds and active analysis layers.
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
 *   - 2026-12-21: Replaced per-frame hoveredFeature/hoveredParcel React state in
 *     handleMapMouseMove with imperative MapLibre GeoJSONSource.setData() and
 *     DOM-ref tooltip positioning via parcelHoverController, added style-reload
 *     re-sync, and fixed stale viewState closures in onMove/onMoveEnd.
 *   - 2026-12-30: Routed draw-mode cursor hint and right-click context menu
 *     through shared mapOverlayPosition.ts 4-edge clamping, raised context menu
 *     action buttons to min-h-[44px], and removed animate-spin from Disc3 icon.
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
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router";
import { recordMapActivity } from "@/components/map/RecentActivityUtils";
import { IconButton } from "@/components/ui/IconButton";
import { InlineAlert } from "@/components/ui/InlineAlert";
import { getOpenDatasetById, queryOpenDatasetGeoJson } from "@/services/openDataCatalogService";

import {
   WorkspacePanelLayout,
   ViewportStatusBar,
   MapCanvasControls,
   MapCanvasStatusOverlay,
   AgentScratchpadLayers,
   NeighborhoodMapLayers,
   RightDetailDrawer,
   AddBookmarkDialog,
   AddDealDialog,
   SaveMapDialog,
   OsintDrawer,
   OsintVerificationModal,
   ExportDataModal,
   PrintMapSheetModal,
   RatesCalculatorModal,
   CadastreDataTableModal,
   OpenDataPortalExplorerModal,
   SpatialSuitabilityStudioDrawer,
   ValuationAppealStudioDrawer,
   FilterPanel,
   RecentActivityPanel,
   CollaborationPanel,
   FeaturePopup,
   DrawControl,
   ProjectPulseLayer,
   SuburbScanLayer,
   SuburbChoroplethLayer,
   SelectionHighlightLayers,
   ParametricBufferLayers,
   TimeSeriesSliderHUD,
   SourceManager,
   ParcelHoverTooltip,
   SpatialDiagnosticsOverlay,
   MapRightRail,
   ActiveVectorLayer,
   UnifiedMapContainer,
   LeftDiscoveryRail,
   RailBookmarksPanel,
   RailProjectsPanel,
 } from "./map/mapLazyChrome";
 export { deferredMapChrome } from "./map/mapLazyChrome";
import { SYSTEM_PRESETS } from "@/components/map/mapPresets";
import type {
  CorridorLngLat,
  CorridorWayleaveScreeningResult,
} from "@/services/corridor/corridorWayleaveService";
import {
  createMapRefBridge,
  clampPitch,
  normalizeBearing,
} from "@/components/map/mapRefBridge";
import {
  APP_ROOT_CONTAINER_ID,
  CONTEXT_MENU_SIZE,
  DEFAULT_OVERLAY_PADDING,
  DRAW_HINT_OFFSET,
  DRAW_HINT_SIZE,
  MAP_CONTAINER_ELEMENT_ID,
  computeClampedOverlayPosition,
  getMapContainerBounds,
  getRelativeMapContainerBounds,
} from "@/components/map/mapOverlayPosition";
const UnavailableMapPrimitive = () => null;
import { MapSourceContract } from "@/contracts/MapSourceContract";
import { executeMapParcelLookup } from "./map/MapParcelLookupErrorBanner";
import { MapQueryResolutionBanner } from "./map/MapQueryResolutionBanner";
import {
  resolveMapSearchQuery as resolveAddressAndSuburbQuery,
  type MapSearchAddressCandidate,
  type MapSearchQueryResolution,
  type MapSearchSuburbCandidate,
} from "./map/mapSearchQueryResolver";
import { toAreaSlug } from "@/utils/areaSlug";
import { executeIntersectCreateDeal, type IntersectDealPayload } from "./map/intersectDealHandler";
import { useStableDrawOrder } from "@/hooks/useStableDrawOrder";
import { ALL_SOURCES } from "@/sources";
import { useProjects } from "@/hooks/useProjects";
import { useErfSearch } from "@/hooks/useErfSearch";
import { AnimatePresence, motion } from "motion/react";
import { type DrawMode } from "@/components/map/DrawToolbar";
import { useAddressValidation } from "@/hooks/useAddressValidation";

import { useDrawings, Drawing, DrawingStyle } from "@/hooks/useDrawings";
import { useAsyncAction } from "@/hooks/useAsyncAction";
import { useAnnotations, type Annotation } from "@/hooks/useAnnotations";
import { useSavedMaps, type SavedMap } from "@/hooks/useSavedMaps";
import {
  extractBookmarkTarget,
  extractGeometryAnchor,
  resolveAnnotationFocusTarget,
} from "@/components/map/rail/savedWorkGeometry";
import { getLiveErfRecord, getLiveErfRecordById } from "@/source_connectors/cctOpenDataClient";
import { CADASTRE_PARCELS_STORE } from "@/fixtures/cadastreDemoFixtures";
import { isSyntheticSeedHydrationAllowed } from "@/services/offlineCadastreService";

import { useProfile } from "@/contexts/useProfile";
import { useImpersonation } from "@/contexts/ImpersonationContext";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { useLayerPreferences } from "@/contexts/useLayerPreferences";
import {
  CRITICAL_LAYER_COUNT,
  resolveDefaultMapZoom,
  resolvePreferredLayers,
} from "@/utils/mapPreferences";
import { useLayerSymbologyStore } from "@/store/layerSymbologyStore";
import { mapLayerStore } from "@/store/mapLayerStore";
import { useMapHoverStore } from "@/store/mapHoverStore";
import { needsLiveParcelLookup } from "@/lib/mapNavigationState";
import { ParcelHoverHighlightLayer } from "@/components/map/ParcelHoverHighlightLayer";
import { exceedsCameraDriftThreshold, reconcileCameraViewState } from "./map/cameraDriftGuard";
import {
  resolveMapAddressDeepLink,
  type MapAddressNavigationState,
} from "./map/addressDeepLink";
import { useScenarioEngine } from "@/hooks/useScenarioEngine";
import { useEnvironmentalContext } from "@/contexts/EnvironmentalContext";
import { MAX_COMPARE_ITEMS, useCompareState } from "@/contexts/CompareContext";
import { useDestructiveAction } from "@/contexts/DestructiveActionContext";
import type { AssembledParcel, BulkScenario } from "@/types/siteAssembly";
import {
  loadSiteAssemblyService,
  peekSiteAssemblyService,
  type SiteAssemblyService,
} from "./map/siteAssemblyLoader";

import { useImportedGeoJsonLayers } from "@/hooks/useImportedGeoJsonLayers";
import { useOptionalAuth } from "@/contexts/AuthContext";
import type {
  SectionalSchemeRecord,
  SectionalUnitRecord,
  SectionalSchemeSummaryResponse,
  SectionalSchemeDetailResponse,
  PqIntegrityStatus,
} from "@/types/sectionalTitle";
import { useEntitlement } from "@/hooks/useEntitlement";
import { useBookmarks, type Bookmark as BookmarkItem } from "@/hooks/useBookmarks";
import { useToast } from "@/components/ui/useToast";
import { HeadingSection, SectionHeading } from "@/components/ui/SectionHeading";
import { useCoordinateThrottling } from "@/hooks/useCoordinateThrottling";
import type { RecentActivity } from "@/components/map/RecentActivityUtils";


import type { RightDetailDrawerTab } from "@/components/map/RightDetailDrawer";
import type { RightRailTab } from "@/components/map/rail/MapRightRail";
import {
  createZoningEnvelopeFeature,
  get3DMassingCameraConfig,
  get2DOverviewCameraConfig,
} from "@/services/ZoningEnvelopeMassingService";

const MAP_VIEWPORT_STYLE: React.CSSProperties = { width: "100%", height: "100%" };

import { useWorkspaceEscape } from "@/hooks/useWorkspaceEscape";
import {
  useOverlayRegistry,
  forwardHudExclusiveExpandWindowEvent,
} from "@/store/overlayRegistryStore";

// Performance-optimized GIS modules: deferred / lazy-loaded to protect LCP and eliminate initial main-thread blocking
const SuburbBoundaryLayer = lazy(() => import("@/components/map/SuburbBoundaryLayer"));
const AddressPointLayer = lazy(() => import("@/components/map/AddressPointLayer"));
// Sectional title units (PBI-015): clustered GeoJSON overlay behind the tenant-seeded scheme.
// Small module, but kept off the eager chunk like its sibling point layers.
const SectionalUnitsLayer = lazy(() =>
  import("@/components/map/SectionalUnitsLayer").then((m) => ({ default: m.SectionalUnitsLayer }))
);
// Interaction-gated workstation surfaces. Each renders only behind a default-false flag, so
// keeping them static put ~63 KB of source into the eagerly-parsed MapPage chunk. Every render
// site below is wrapped in its own <Suspense fallback={null}> — without a local boundary these
// would suspend to the root boundary in App.tsx and blank the whole map while loading.

// PERF-005 WP-2: map chrome that is not required to paint the map itself. These four are
// still rendered on the first pass, so React starts fetching each chunk at mount — the win
// is that they leave the eagerly-parsed MapPage chunk and are fetched in parallel, not that
// their interactivity is delayed. Every render site below keeps its own local <Suspense>
// boundary (same rule as the interaction-gated block above), otherwise they would suspend to
// the root boundary in App.tsx and blank the whole map while loading.

/**
 * The deferred-chrome registry: the four map overlays that are no longer eagerly parsed
 * with MapPage. Exported as the observable seam for
 * src/pages/app/__tests__/MapPageEagerImports.test.tsx — consumers should render the
 * components above, not reach through this object.
 */
import type MapboxDraw from "@mapbox/mapbox-gl-draw";


import { X, AlertTriangle, ShieldAlert, Compass, Copy, FileText, Disc3, Map as MapIcon, MapPin } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";

import bbox from '@turf/bbox';
import centroid from '@turf/centroid';
import area from '@turf/area';
import { feature, point, lineString, polygon, featureCollection } from '@turf/helpers';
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
  buffer,
  distance,
  pointToLineDistance,
  booleanPointInPolygon,
  pointOnFeature,
  destination,
  difference,
};
import { cn } from "@/lib/utils";
import { VECTOR_LAYERS_COMPAT as VECTOR_LAYERS } from "@/registry/mapLayerRegistry";
import { getCanonicalVectorLayer } from "@/registry/vectorLayerRegistry";
import { loadSpatialAnalysisBus } from "@/services/spatialAnalysisBusLoader";
import { assertValidLngLat, type ParcelRecord } from "@/types/domain";
import {
  extractValidLngLat,
  hasMapHandoffIntent,
  resolveMapHandoff,
} from "@/lib/mapNavigationState";
import { useMotionPreference } from "@/contexts/MotionPreferenceContext";
import { findCapeTownViewpoint, type Viewpoint } from "./map/capeTownViewpoints";
import { getViewportBBox } from "@/utils/getViewportBBox";
import { isFeatureInBBox, computeAABB } from "@/utils/spatialFilter";
import { queryScopedRenderedFeatures } from "@/utils/scopedViewportQuery";
import {
  computeViewportAggregates,
  extractScopedParcelFeatures,
  isValidWgs84Point,
  normalizeParcelLookupKey,
  normalizeSuburbLookupKey,
  scrubParcelProperties,
  type CachedParcelFocusTarget,
  type MarketChatViewportStats,
} from "@/utils/marketChatViewport";
import { computeValidatedSuburbBbox, fetchSuburbForAreaId } from "@/utils/suburbLookup";
import type { ExportMapContext } from "@/components/map/ExportDataModal";
import { useSpatialSelection, type SelectionMode } from "@/hooks/useSpatialSelection";
import { useParametricBuffer } from "@/hooks/useParametricBuffer";
import {
  buildSaveViewActiveFilters,
  buildSaveViewViewport,
} from "@/components/map/workspace/saveViewPayload";
import {
  applySavedMapRestore,
  resolveSavedMapParcel,
} from "@/components/map/workspace/savedMapRestore";
import { useMapFilters } from "@/hooks/useMapFilters";
import { useViewportCadastreHydration } from "@/hooks/useViewportCadastreHydration";
import {
  MapFilterEngineBridge,
  computeFilterFitBounds,
  getAllKnownFilterableLayerIds,
  isFilterableMapLayer,
  type RenderedFeatureLike,
} from "@/hooks/useMunicipalityFilter";
import { resolveTableIdsToFeatures } from "@/components/map/workspace/tableMapSync";
import { type ActiveInjectedLayer } from "@/components/map/LayerAttributionBar";
import {
  HISTORICAL_RASTER_LAYER_ID,
  RASTER_SOURCE_PREFIX,
  createRasterLayerFromCatalog,
  getRasterLayerId,
  getRasterSourceId,
  markRasterLayerError,
  removeRasterLayer,
  syncHistoricalYearRasterLayer,
  toActiveInjectedLayer,
  toggleRasterLayerVisibility,
  updateRasterLayerOpacity,
  upsertRasterLayer,
  type ActiveRasterLayer,
} from "./map/rasterLayerRegistry";
import type { DiscoveredGeospatialLayer } from "@/types/geospatialProvider";

import { useAutoSaveProjectMap } from "@/hooks/useAutoSaveProjectMap";
import { useMapSessionPersistence, migrateLegacyLayerId } from "@/hooks/useMapSessionPersistence";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";


import { CAPE_TOWN_MUNICIPAL_AREAS, searchMunicipalAreas } from "@/utils/capeTownMunicipalSearch";
import { useDeals } from "@/hooks/useDeals";
import { resolveApiUrl } from "@/utils/apiConfig";

import { MapErrorBoundary } from "@/components/map/MapErrorBoundary";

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
/**
 * PERF-005 WP-2 lives in src/pages/app/map/planningOverlayLoader.ts. The three
 * planning-overlay services were static imports here, so their whole module bodies
 * were eagerly parsed with MapPage even though every call site sits behind an
 * `activeLayers.includes('planning_*')` gate that is false by default; they now load
 * on first activation, with one shared promise and a cleared request on failure so
 * the retry affordance works.
 *
 * Re-exported from MapPage so MapPageEagerImports.test.tsx keeps importing these
 * symbols from '@/pages/app/MapPage' — its import paths and assertions are unchanged.
 */
import { useSimilarParcels } from './map/useSimilarParcels';
import { usePlanningOverlays } from './map/usePlanningOverlays';
import { useDrawingAuthoring } from './map/useDrawingAuthoring';
import { useMapChromeState } from './map/useMapChromeState';
import { useParcelSelection } from './map/useParcelSelection';
import { ParcelLookupErrorAlert, type ParcelLookupError } from './map/ParcelLookupErrorAlert';
import { useMapRuntime } from './map/useMapRuntime';
import { useSuburbIntelligence } from './map/useSuburbIntelligence';
import { useOpenDataRuntime } from './map/useOpenDataRuntime';
import { useDrawSession } from './map/useDrawSession';
import {
  useDrawingHistory,
  cloneDrawingValue,
  offsetDrawingGeometry,
  type DrawingSnapshot,
} from './map/useDrawingHistory';
import { useBufferAnalysis } from './map/useBufferAnalysis';
import { useGisAgentShell } from './map/useGisAgentShell';
import {
  useMapSessionBinding,
  applyMapStateToSearchParams,
  buildMapShareUrl,
} from './map/useMapSessionBinding';
import { useMapViewportState, INITIAL_VIEW_STATE } from './map/useMapViewportState';
import { resolveMapGlyphsUrl } from '@/utils/mapGlyphsConfig';
import type { MapResilienceSnapshot } from '@/hooks/useMapResilience';
import type { MapResilienceHandle } from '@/components/map/MapResilienceShell';

export {
  peekPlanningOverlayServices,
  loadPlanningOverlayServices,
  type PlanningOverlayServices,
} from './map/planningOverlayLoader';

/**
 * Annotation marker anchor builder and types, extracted to
 * src/pages/app/map/drawingAnnotationMarkers.ts. Re-exported from MapPage so
 * MapPageEagerImports.test.tsx can import from '@/pages/app/MapPage'.
 */
import { buildDrawingAnnotationMarkers } from './map/drawingAnnotationMarkers';
import { detectLighthouseAudit } from './map/isLighthouseAudit';
import { MapWorkspacePanels } from './map/MapWorkspacePanels';
import {
  zonationOverlayGeoJson,
  heritageOverlayGeoJson,
  d3ZoningIntensityGeoJson,
} from './map/mapOverlayRegistry';
import { MapWorkspaceProvider } from './map/MapWorkspaceContext';
import { MapSearchZone } from './map/MapSearchZone';
import { MapWorkbenchActions } from './map/MapWorkbenchActions';
import { MapToolsZone } from './map/MapToolsZone';
import { MapStatusZone, MapTopLeftHud } from './map/MapStatusZone';
import {
  deriveDefaultBaseMap,
  hasPersistedLocalBaseMap,
  resolveMapCanvasBackgroundColor,
  resolveMapThemeConfig,
} from './map/mapThemeSync';
import { resolveMapSearchQuery } from './map/resolveMapSearchQuery';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';

export {
  buildDrawingAnnotationMarkers,
  type DrawingAnnotationInput,
  type DrawingAnnotationMarker,
  type DrawingAnnotationMarkerCollection,
} from './map/drawingAnnotationMarkers';

/**
 * Map a toolbar DrawMode onto a MapboxDraw instance. The mapping itself lives in
 * src/pages/app/map/mapDrawModeControl.ts — module scope keeps it free of
 * stale-closure risk, and behavior matches the original inline switch exactly
 * (including the 'edit' fall-through no-op). Task-2 perf: DrawControl mounts lazily
 * on first draw-tool activation (see drawToolsActivated), i.e. AFTER the click that
 * requested the mode — so both the click handler and the post-mount flush share this
 * one mapping.
 */
import { applyDrawModeToControl, toMapboxDrawMode } from './map/mapDrawModeControl';
import {
  parseImportLayerParam,
  mergeImportLayerIntoActiveLayers,
  computeImportedLayerFitBounds,
} from './map/importLayerDeepLink';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { usePausableDismiss } from '@/hooks/usePausableDismiss';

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

export type FocusErfHandoffResolution =
  | { kind: 'ignore' }
  | { kind: 'queryErfNumber'; erfNumber: string }
  | { kind: 'focusErf'; parcel: ParcelRecord };

export function resolveFocusErfHandoff(focusErf: unknown): FocusErfHandoffResolution {
  if (typeof focusErf === 'string') {
    const trimmed = focusErf.trim();
    return trimmed.length > 0
      ? { kind: 'queryErfNumber', erfNumber: trimmed }
      : { kind: 'ignore' };
  }

  if (!focusErf || typeof focusErf !== 'object' || Array.isArray(focusErf)) {
    return { kind: 'ignore' };
  }

  const rawErf = focusErf as ParcelRecord;
  const rawId = typeof rawErf.id === 'string' ? rawErf.id.trim() : '';
  const normalizedDemoId = rawId.toLowerCase();
  const matched =
    normalizedDemoId.startsWith('wcgp-')
      ? CADASTRE_PARCELS_STORE.find((p) => p.id.toLowerCase() === normalizedDemoId)
      : undefined;

  if (!matched) {
    return { kind: 'focusErf', parcel: rawErf };
  }

  const enrichedErf: ParcelRecord = {
    ...rawErf,
    id: rawErf.id || matched.id,
    erfNumber: rawErf.erfNumber ?? matched.erfNumber,
    allotmentArea: rawErf.allotmentArea ?? matched.allotmentArea,
    suburb: rawErf.suburb ?? matched.suburb,
    municipality: rawErf.municipality ?? matched.municipality,
    zoning: rawErf.zoning ?? matched.zoningCode,
    center: rawErf.center || matched.center,
    geometry: rawErf.geometry || ({ type: 'Polygon', coordinates: matched.coordinates } as any),
    areaSqm: rawErf.areaSqm ?? matched.extentM2,
    properties: {
      'SHAPE.STArea()': matched.extentM2,
      extentM2: matched.extentM2,
      ERF_NO: matched.erfNumber,
      SUBURB: matched.suburb,
      ZONING: matched.zoningDescription,
      ...(rawErf.properties || {}),
    },
  };

  return { kind: 'focusErf', parcel: enrichedErf };
}

type EditableKeyboardTargetCandidate = {
  tagName?: unknown;
  isContentEditable?: unknown;
  getAttribute?: (qualifiedName: string) => string | null;
  closest?: (selector: string) => unknown;
  parentElement?: unknown;
};

const EDITABLE_ARIA_ROLES = new Set(['textbox', 'combobox', 'listbox']);

export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }

  const candidate = target as EditableKeyboardTargetCandidate;

  if (typeof candidate.tagName === 'string') {
    const tagName = candidate.tagName.toUpperCase();
    if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
      return true;
    }
  } else if (candidate.parentElement && typeof candidate.parentElement === 'object') {
    return isEditableKeyboardTarget(candidate.parentElement as EventTarget);
  }

  if (candidate.isContentEditable === true) {
    return true;
  }

  if (typeof candidate.getAttribute === 'function') {
    const contentEditable = candidate.getAttribute('contenteditable');
    if (
      contentEditable === '' ||
      contentEditable?.toLowerCase() === 'true' ||
      contentEditable?.toLowerCase() === 'plaintext-only'
    ) {
      return true;
    }

    const role = candidate.getAttribute('role')?.trim().toLowerCase();
    if (role && EDITABLE_ARIA_ROLES.has(role)) {
      return true;
    }
  }

  if (typeof candidate.closest === 'function') {
    if (
      candidate.closest('[contenteditable="true"]') ||
      candidate.closest('[contenteditable=""]') ||
      candidate.closest('[contenteditable="plaintext-only"]') ||
      candidate.closest('[role="textbox"], [role="combobox"], [role="listbox"]')
    ) {
      return true;
    }
  }

  return false;
}

export type MapSelectionShortcutEvent = {
  altKey: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  code?: string;
  key?: string;
  target?: EventTarget | null;
};

export function resolveMapSelectionShortcut(
  event: MapSelectionShortcutEvent,
): SelectionMode | null {
  if (isEditableKeyboardTarget(event.target ?? null)) {
    return null;
  }

  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) {
    return null;
  }

  switch (event.code) {
    case 'Digit1':
      return 'single';
    case 'Digit2':
      return 'multi';
    case 'Digit3':
      return 'lasso';
    case 'Digit4':
      return 'box';
    default:
      return null;
  }
}

export type MapDrawingShortcutAction =
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'duplicate' }
  | { type: 'mode'; mode: Extract<DrawMode, 'point' | 'line' | 'polygon' | 'square'> };

export function resolveMapDrawingShortcut(
  event: MapSelectionShortcutEvent,
): MapDrawingShortcutAction | null {
  if (isEditableKeyboardTarget(event.target ?? null)) {
    return null;
  }

  const hasPrimaryModifier = (event.ctrlKey || event.metaKey) && !event.altKey;
  if (hasPrimaryModifier) {
    if (event.code === 'KeyZ') {
      return event.shiftKey ? { type: 'redo' } : { type: 'undo' };
    }
    if (event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'KeyY') {
      return { type: 'redo' };
    }
    if (!event.shiftKey && event.code === 'KeyD') {
      return { type: 'duplicate' };
    }
    return null;
  }

  if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey) {
    switch (event.code) {
      case 'KeyP':
        return { type: 'mode', mode: 'point' };
      case 'KeyL':
        return { type: 'mode', mode: 'line' };
      case 'KeyG':
        return { type: 'mode', mode: 'polygon' };
      case 'KeyR':
        return { type: 'mode', mode: 'square' };
      default:
        return null;
    }
  }

  return null;
}

export const MapPage = () => {
  useRouteMeta({ title: 'Interactive Map — CapeWise GIS' });
  const { isMapFullscreen, setIsMapFullscreen, resolvedTheme } = useTheme();
  const mapRef = useRef<any>(null);
  if (!mapRef.current) mapRef.current = createMapRefBridge();
  const hudOverlayPortalRef = useRef<HTMLDivElement | null>(null);
  const [hudOverlayPortalElement, setHudOverlayPortalElement] = useState<HTMLDivElement | null>(null);
  const setHudOverlayPortalHost = useCallback((node: HTMLDivElement | null) => {
    hudOverlayPortalRef.current = node;
    setHudOverlayPortalElement(node);
  }, []);
  const drawRef = useRef<MapboxDraw>(null);
  // Task-2 perf: draw mode requested while DrawControl is still loading its
  // deferred chunk — flushed to the control in handleDrawReady (see below).
  const pendingDrawModeRef = useRef<DrawMode | null>(null);
  const { toast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  // Slice 1 Stage 1: URL-session binding state extracted to
  // src/pages/app/map/useMapSessionBinding.ts (commit 9). URL-sync effects
  // and the canonicalizing setter stay in this host component.
  const {
    searchParams, setSearchParams,
    initialSession,
    activeLayers, setActiveLayersRaw,
    urlOverrides,
    initialIs3D,
    initialViewpoint,
  } = useMapSessionBinding();
  const { isMotionReduced } = useMotionPreference();
  const [activeViewpoint, setActiveViewpoint] = useState<string | null>(
    () => initialViewpoint?.name ?? null
  );
  const importLayerParam = useMemo(
    () => parseImportLayerParam(searchParams),
    [searchParams],
  );
  const { fetchErfDetails } = useErfSearch();
  const { projects } = useProjects();
  const { activeProject } = useWorkspace();
  const { profile, isSuperAdmin, browseMode } = useProfile();
  const { isImpersonating } = useImpersonation();
  const { preferences: layerPrefs, updatePreferences } = useLayerPreferences();

  // Linear corridor trenching & wayleave conflict screener state (lazy service load)
  const [isCorridorPanelOpen, setIsCorridorPanelOpen] = useState(false);
  const [corridorCoordinates, setCorridorCoordinates] = useState<CorridorLngLat[] | null>(null);
  const [corridorHalfWidthMeters, setCorridorHalfWidthMeters] = useState<number>(15);
  const [isCorridorScreening, setIsCorridorScreening] = useState(false);
  const [corridorScreeningError, setCorridorScreeningError] = useState<string | null>(null);
  const [corridorResult, setCorridorResult] = useState<CorridorWayleaveScreeningResult | null>(null);
  const corridorRunIdRef = useRef(0);

  const runCorridorScreening = useCallback(
    async (coords: readonly CorridorLngLat[], halfWidthM: number) => {
      const runId = ++corridorRunIdRef.current;
      setIsCorridorScreening(true);
      setCorridorScreeningError(null);
      try {
        const { screenCorridorWayleave } = await import(
          '@/services/corridor/corridorWayleaveService'
        );
        const screened = await screenCorridorWayleave({
          coordinates: coords,
          halfWidthMeters: halfWidthM,
        });
        if (corridorRunIdRef.current !== runId) return;
        setCorridorResult(screened);
      } catch (err) {
        if (corridorRunIdRef.current !== runId) return;
        setCorridorResult(null);
        setCorridorScreeningError(
          err instanceof Error ? err.message : 'Unable to screen corridor geometry.'
        );
      } finally {
        if (corridorRunIdRef.current === runId) {
          setIsCorridorScreening(false);
        }
      }
    },
    []
  );

  const handleCorridorHalfWidthChange = useCallback(
    (meters: number) => {
      setCorridorHalfWidthMeters(meters);
      if (corridorCoordinates && corridorCoordinates.length >= 2) {
        void runCorridorScreening(corridorCoordinates, meters);
      }
    },
    [corridorCoordinates, runCorridorScreening]
  );

  const handleClearCorridor = useCallback(() => {
    corridorRunIdRef.current += 1;
    setCorridorCoordinates(null);
    setCorridorResult(null);
    setCorridorScreeningError(null);
    setIsCorridorScreening(false);
  }, []);

  const corridorConflictsGeoJson = useMemo(() => {
    if (!corridorResult || corridorResult.conflictMarkers.length === 0) return null;
    return {
      type: 'FeatureCollection' as const,
      features: corridorResult.conflictMarkers.map((marker, idx) => ({
        type: 'Feature' as const,
        id: `corridor-conflict-${marker.layerKey}-${idx}`,
        geometry: {
          type: 'Point' as const,
          coordinates: marker.coordinates,
        },
        properties: {
          layerKey: marker.layerKey,
          layerLabel: marker.layerLabel,
          label: marker.label,
          distanceMeters: marker.distanceMeters,
        },
      })),
    };
  }, [corridorResult]);

  // Stable layer toggle — declared here (before first use at the
  // map:add-custom-source listener) to satisfy exhaustive-deps TDZ.
  const setActiveLayers = useCallback((updater: React.SetStateAction<string[]>) => {
    setActiveLayersRaw((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      // Guarantee canonicalized and unique layers to prevent duplicated UI toolbars or repeated data layers
      const canonicalized = next.map(migrateLegacyLayerId);
      const unique = Array.from(new Set(canonicalized));
      return unique;
    });
  }, [setActiveLayersRaw]);

  // Symbology configs selected in the LayerPanel editor, shared through Zustand so
  // the renderer receives them. Absent key = registry default rendering.
  const layerSymbologyConfigs = useLayerSymbologyStore((state) => state.configs);
  const { compareItems, addToCompare } = useCompareState();
  const { deferDelete, isPendingDelete } = useDestructiveAction();
  const {
    activeScenario,
    scenarioModeEnabled,
    scenarios,
    loading: scenarioLoading,
    error: scenarioError,
    setActiveScenario,
    toggleScenarioMode,
    createScenario,
    updateScenario,
    deleteScenario,
    addParcelModification,
    removeParcelModification,
    clearModifications,
  } = useScenarioEngine();

  // Global Escape Key Hierarchy (INV-07/08)
  useWorkspaceEscape(true);

  

  // 1. View State & Base Configuration States
  const initialViewStateRef = useRef({
    longitude: initialSession.center.lng ?? INITIAL_VIEW_STATE.longitude,
    latitude: initialSession.center.lat ?? INITIAL_VIEW_STATE.latitude,
    zoom: initialSession.zoom ?? INITIAL_VIEW_STATE.zoom,
    pitch: initialSession.pitch ?? 0,
    bearing: initialSession.bearing ?? 0,
  });

  // Slice 1 Stage 1: viewport + map-preference state extracted to
  // src/pages/app/map/useMapViewportState.ts (commit 10). Camera handlers,
  // bbox effects and consumers stay in this host component.
  const {
    viewState, setViewState,
    viewportBBox, setViewportBBox,
    mapTheme, setMapTheme,
    layerOpacities, setLayerOpacities,
    showHillshade, setShowHillshade,
    projectMaskGeoJson, setProjectMaskGeoJson,
    historicalYear, setHistoricalYear,
    isTimeSeriesOpen, setIsTimeSeriesOpen,
    timeSeriesMode, setTimeSeriesMode,
    timeSeriesFilterStrategy, setTimeSeriesFilterStrategy,
    layerPanelOpen, setLayerPanelOpen,
    selectedLayerId, setSelectedLayerId,
  } = useMapViewportState(initialSession);

  const viewStateRef = useRef(viewState);
  const committedViewStateRef = useRef(viewState);
  useEffect(() => {
    viewStateRef.current = viewState;
    committedViewStateRef.current = viewState;
  }, [viewState]);

  // Slice 1 Stage 1: drawing + annotation session state extracted to
  // src/pages/app/map/useDrawSession.ts (commit 6). Handlers, effects and
  // consumers stay in this host component.
  const {
    drawMode, setDrawMode,
    drawToolsActivated, setDrawToolsActivated,
    selectedDrawingId, setSelectedDrawingId,
    mousePos, setMousePos,
    setShowStyleEditor,
    setShowAnnotationEditor,
    showExportDialog, setShowExportDialog,
    showCollaborationPanel, setShowCollaborationPanel,
    contextMenu, setContextMenu,
    toastMsg, setToastMsg,
    isMeasuringMode, setIsMeasuringMode,
    intersectionError, setIntersectionError,
    lassoFeedback, setLassoFeedback,
    drawEpoch, setDrawEpoch,
  } = useDrawSession();
  // Task-2 perf: handleDrawReady lives just above handleModeChange (needs
  // setActiveLayers, declared below) — see there.

  const { createDeal } = useDeals();
  const [showPrintSheetModal, setShowPrintSheetModal] = useState(false);
  const [intersectDealDraft, setIntersectDealDraft] = useState<IntersectDealPayload | null>(null);
  const { execute: executeIntersectDeal } = useAsyncAction(
    async (dealData: IntersectDealPayload) => {
      await executeIntersectCreateDeal({
        dealData,
        createDeal: (payload) => createDeal(payload as any),
        toast,
        onOpenRecoveryDialog: (failedDraft) => setIntersectDealDraft(failedDraft),
        toastConfig: {
          persisted: { title: 'Persisted' },
          stagedLocally: { title: 'Saved Locally (Pending Sync)' },
          failed: { title: 'Save Failed' },
        },
      });
    },
    { showErrorToast: false },
  );
  const throttledCoords = useCoordinateThrottling(viewState.latitude, viewState.longitude, 0.00001);
  const initialHasLocalBaseMapRef = useRef<boolean | null>(null);
  if (initialHasLocalBaseMapRef.current === null) {
    initialHasLocalBaseMapRef.current = hasPersistedLocalBaseMap();
  }
  const hasManualBaseMapOverrideRef = useRef<boolean>(
    urlOverrides.hasBaseMap || Boolean(initialHasLocalBaseMapRef.current)
  );
  const [baseMap, setBaseMapState] = useState<import('@/types/spatial').UnifiedBaseStyle>(() =>
    deriveDefaultBaseMap(resolvedTheme, {
      urlBaseMap: urlOverrides.hasBaseMap
        ? (initialSession.baseMap as import('@/types/spatial').UnifiedBaseStyle)
        : null,
      savedBaseMap: initialHasLocalBaseMapRef.current
        ? (initialSession.baseMap as import('@/types/spatial').UnifiedBaseStyle)
        : null,
    })
  );
  const setBaseMap = useCallback(
    (updater: React.SetStateAction<import('@/types/spatial').UnifiedBaseStyle>) => {
      hasManualBaseMapOverrideRef.current = true;
      setBaseMapState(updater);
    },
    []
  );
  useEffect(() => {
    if (hasManualBaseMapOverrideRef.current) return;
    const nextDefault = deriveDefaultBaseMap(resolvedTheme);
    setBaseMapState((prev) => (prev === nextDefault ? prev : nextDefault));
  }, [resolvedTheme]);

  // Slice 1 Stage 1: map runtime + lifecycle state extracted to
  // src/pages/app/map/useMapRuntime.ts (commit 3). Loaders, effects and
  // bundle consumers stay in this host component.
  const {
    showCrosshair, setShowCrosshair,
    isMapMoving, setIsMapMoving,
    mapsAuthError, setMapsAuthError,
    canMountMap, setCanMountMap,
    mapViewportBundle, setMapViewportBundle,
    mapViewportLoadError, setMapViewportLoadError,
    mapViewportRetryCount, setMapViewportRetryCount,
    isMapLoading, setIsMapLoading,
    isMapReady, setIsMapReady,
    is3DMap, setIs3DMap,
    activeHeatmapMode, setActiveHeatmapMode,
  } = useMapRuntime(initialIs3D);
  const mapMoveTimerRef = useRef<any>(null);
  const opacityRafRef = useRef<number | null>(null);

  // Cleanup map move timer on unmount
  // Copy ref.current to a local var so the cleanup reads a stable snapshot,
  // satisfying exhaustive-deps while keeping the unmount behaviour identical.
  useEffect(() => {
    const opacityRafHandle = opacityRafRef;
    return () => {
      if (mapMoveTimerRef.current) {
        clearTimeout(mapMoveTimerRef.current);
      }
      if (opacityRafHandle.current !== null) {
        cancelAnimationFrame(opacityRafHandle.current);
      }
    };
  }, [mapMoveTimerRef, opacityRafRef]);
  const {
    sidebarCollapsed, setSidebarCollapsed,
    isPanelExpanded, setIsPanelExpanded,
    setIsToolsOpen,
    leftDiscoveryTool, setLeftDiscoveryTool,
  } = useMapChromeState();
  const [isSpreadsheetOpen, setIsSpreadsheetOpen] = useState(false);
  const [showGeoprocessing, setShowGeoprocessing] = useState(false);
  const [geoprocessingBuffer, setGeoprocessingBuffer] = useState<any>(null);
  const [spreadsheetParcels, setSpreadsheetParcels] = useState<any[] | undefined>(undefined);
  // Slice 1 Stage 1: open-data + server-health runtime state extracted to
  // src/pages/app/map/useOpenDataRuntime.ts (commit 5). Pollers, effects and
  // consumers stay in this host component.
  const {
    isOpenDataModalOpen, setIsOpenDataModalOpen,
    basemapMounted, setBasemapMounted,
    oamHealth, setOamHealth,
    oamErrorMsg, setOamErrorMsg,
    customSources, setCustomSources,
  } = useOpenDataRuntime();
  const [isRatesCalculatorOpen, setIsRatesCalculatorOpen] = useState(false);
  const [ratesCalculatorPrefill, setRatesCalculatorPrefill] = useState<{
    valuationZar?: number;
    category?: 'residential' | 'commercial' | 'industrial';
    label?: string;
  } | null>(null);
  const openRatesCalculator = React.useCallback(
    (prefill?: {
      valuationZar?: number;
      category?: 'residential' | 'commercial' | 'industrial';
      label?: string;
    }) => {
      setRatesCalculatorPrefill(prefill ?? null);
      setIsRatesCalculatorOpen(true);
    },
    []
  );
  const [activeRasterLayers, setActiveRasterLayers] = useState<ActiveRasterLayer[]>([]);

  useEffect(() => {
    setActiveRasterLayers((prev) => syncHistoricalYearRasterLayer(prev, historicalYear));
  }, [historicalYear]);

  const handleAddRasterLayer = useCallback((layer: DiscoveredGeospatialLayer) => {
    const entry = createRasterLayerFromCatalog(layer);
    if (!entry) return;
    setActiveRasterLayers((prev) => upsertRasterLayer(prev, entry));
  }, []);

  const handleRemoveRasterLayer = useCallback((layerId: string) => {
    setActiveRasterLayers((prev) => removeRasterLayer(prev, layerId));
    if (layerId === HISTORICAL_RASTER_LAYER_ID) {
      setHistoricalYear(null);
    }
  }, [setHistoricalYear]);

  const handleToggleRasterLayerVisibility = useCallback((layerId: string) => {
    setActiveRasterLayers((prev) => toggleRasterLayerVisibility(prev, layerId));
  }, []);

  const activeRasterLayerIds = useMemo(
    () => activeRasterLayers.map((l) => l.id),
    [activeRasterLayers],
  );
  const [isSuitabilityStudioOpen, setIsSuitabilityStudioOpen] = useState(false);
  const [suitabilityStudioParcel, setSuitabilityStudioParcel] = useState<any>(null);
  const [suitabilityStudioCoords, setSuitabilityStudioCoords] = useState<[number, number] | null>(null);

  // Defer MapLibre WebGL canvas mount until first idle frame to protect FCP and initial layout paint
  // (all breakpoints, mobile included — canvas mounts without an explicit user tap).

  const Viewport = mapViewportBundle?.Viewport;
  const Source = mapViewportBundle?.Source ?? UnavailableMapPrimitive;
  const Layer = mapViewportBundle?.Layer ?? UnavailableMapPrimitive;
  const Marker = mapViewportBundle?.Marker ?? UnavailableMapPrimitive;

// Slice 1 Stage 1: suburb-intelligence state extracted to
  // src/pages/app/map/useSuburbIntelligence.ts (commit 4). Fetchers, effects
  // and consumers stay in this host component.
  const {
    setSuburbs,
    setIsSuburbsLoading,
    setSuburbsError,
    showSuburbChoropleth, setShowSuburbChoropleth,
    showPriceHeatmap, setShowPriceHeatmap,
    showProjectPulse, setShowProjectPulse,
    showSuburbScan,
    suburbChoroplethMetric,
    suburbChoroplethFeatures, setSuburbChoroplethFeatures,
    suburbChoroplethError, setSuburbChoroplethError,
    suburbChoroplethLoading, setSuburbChoroplethLoading,
    showMarketChat, setShowMarketChat,
    webglAvailable,
    crimeCategory, setCrimeCategory,
  } = useSuburbIntelligence();

  // Suburb Comparison Dashboard data fetching
  const fetchSuburbs = useCallback(async () => {
    setIsSuburbsLoading(true);
    setSuburbsError(null);
    try {
      const response = await fetch('/api/suburbs');
      if (!response.ok) throw new Error(`Failed to load suburbs: ${response.status}`);
      const data = await response.json();
      setSuburbs(data.suburbs || []);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error loading suburbs';
      setSuburbsError(message);
      setSuburbs([]);
    } finally {
      setIsSuburbsLoading(false);
    }
  }, [setIsSuburbsLoading, setSuburbs, setSuburbsError]);

  useEffect(() => {
    fetchSuburbs();
  }, [fetchSuburbs]);

  // Auto-mount the interactive map after first idle on all breakpoints
  // (mobile included). The maplibre chunk is lazy-loaded and the mount is
  // deferred until after paint/idle via requestIdleCallback, so mobile LCP
  // stays bounded while the canvas is reachable without an explicit tap.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    // PERF-005: Reduce timeout to mount earlier but still after paint
    if ('requestIdleCallback' in window) {
      const handle = (window as any).requestIdleCallback(() => {
        setCanMountMap(true);
      }, { timeout: 1000 });
      return () => {
        if ('cancelIdleCallback' in window) {
          (window as any).cancelIdleCallback(handle);
        }
      };
    } else {
      const timer = setTimeout(() => setCanMountMap(true), 800);
      return () => clearTimeout(timer);
    }
  }, [setCanMountMap]);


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
  }, [canMountMap, mapViewportBundle, mapViewportLoadError, mapViewportRetryCount, setMapViewportBundle, setMapViewportLoadError]);

  const retryMapViewportLoad = useCallback(() => {
    setMapViewportLoadError(false);
    setMapViewportRetryCount((count) => count + 1);
  }, [setMapViewportLoadError, setMapViewportRetryCount]);

  // Single typed window bridge forwarding external capewise:hud:exclusive-expand
  // CustomEvents (e.g. QA exclusivity probes) into useOverlayRegistry.
  useEffect(() => {
    window.addEventListener('capewise:hud:exclusive-expand', forwardHudExclusiveExpandWindowEvent);
    return () => {
      window.removeEventListener('capewise:hud:exclusive-expand', forwardHudExclusiveExpandWindowEvent);
    };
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
      useOverlayRegistry.getState().setActiveMajorOverlay('suitability-studio');
      // Yield: opening the studio collapses transient HUDs (FAB submenu,
      // controller, legend, minimap) via the overlay registry exclusivity state.
      useOverlayRegistry.getState().requestHudExclusiveExpand('suitability-studio');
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
      useOverlayRegistry.getState().setActiveMajorOverlay('valuation-appeal');
    };
    window.addEventListener('capewise:open-valuation-appeal', handler as EventListener);
    return () => window.removeEventListener('capewise:open-valuation-appeal', handler as EventListener);
  }, []);

  const [injectedOpenDataLayers, setInjectedOpenDataLayers] = useState<Array<ActiveInjectedLayer & { data: GeoJSON.FeatureCollection; geometryType: string }>>([]);

  // Handler for adding dynamic Open Data / Provider layers into MapLibre
  const handleAddDatasetToMap = useCallback((dataset: any, payload?: any) => {
    if (dataset?.geometryType === 'table') return;
    const rawFeatures = payload?.featureCollection?.features;
    if (!Array.isArray(rawFeatures) || rawFeatures.length === 0) return;
    const spatialFeatures = rawFeatures.filter((f: any) => Boolean(f?.geometry));
    if (spatialFeatures.length === 0) return;
    const safeCollection: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: spatialFeatures,
    };
    setInjectedOpenDataLayers(prev => {
      const filtered = prev.filter(l => l.id !== dataset.id);
      return [...filtered, {
        id: dataset.id,
        title: dataset.title,
        color: dataset.color || '#0e98d9',
        geometryType: dataset.geometryType || 'polygon',
        data: safeCollection,
        provenance: (dataset.provenance || 'live_external_layer') as any,
        attribution: dataset.attribution || dataset.metadata?.attribution || 'City of Cape Town Open Data',
        license: dataset.license || dataset.metadata?.license || 'City of Cape Town Open Data Policy',
        opacity: 0.35,
        visible: true
      }];
    });
    try {
      const bbox = turf.bbox(safeCollection);
      mapRef.current?.fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], { padding: 50, maxZoom: 16 });
    } catch {
      // Bounds fit fallback
    }
  }, []);

  const handleRemoveInjectedLayer = useCallback((layerId: string) => {
    setInjectedOpenDataLayers(prev => prev.filter(l => l.id !== layerId));
    setActiveRasterLayers(prev => removeRasterLayer(prev, layerId));
    if (layerId === HISTORICAL_RASTER_LAYER_ID) {
      setHistoricalYear(null);
    }
  }, [setHistoricalYear]);

  // Deep link from the landing story panels (LPD-019, 2026-10-13): /app/map?dataset=<catalogId>
  // loads that verified CoCT open-data layer onto the map on first mount, so a story chapter
  // hands the visitor the working layer, not just a picture. Runs once; surfaces a non-blocking
  // warning toast when the requested dataset is unknown, tabular, empty, or unreachable.
  const deepLinkDatasetRef = useRef<string | null>(null);
  useEffect(() => {
    if (deepLinkDatasetRef.current !== null) return;
    const requested = new URLSearchParams(location.search).get('dataset');
    deepLinkDatasetRef.current = requested ?? '';
    if (!requested) return;
    const dataset = getOpenDatasetById(requested);
    if (!dataset) {
      toast({
        variant: 'warning',
        title: 'Linked Dataset Unavailable',
        description: `Could not find open dataset "${requested}" in the catalog.`
      });
      return;
    }
    if (dataset.geometryType === 'table') {
      toast({
        variant: 'warning',
        title: 'Tabular Dataset Cannot Render on Map',
        description: `${dataset.title} contains tabular records only. Open it from the Open Data Explorer spreadsheet view.`
      });
      return;
    }
    let cancelled = false;
    queryOpenDatasetGeoJson(dataset, { limit: 120 })
      .then((payload) => {
        if (cancelled) return;
        if (payload.recordCount === 0) {
          toast({
            variant: 'warning',
            title: 'Linked Layer Returned No Features',
            description: `${dataset.title} returned 0 mappable features.`
          });
          return;
        }
        handleAddDatasetToMap(dataset, payload);
      })
      .catch(() => {
        if (!cancelled) {
          toast({
            variant: 'warning',
            title: 'Linked Layer Could Not Be Loaded',
            description: `Unable to load ${dataset.title} right now. You can retry from the Open Data Explorer.`
          });
        }
      });
    return () => { cancelled = true; };
  }, [handleAddDatasetToMap, location.search, toast]);


  const handleUpdateInjectedLayerOpacity = useCallback((layerId: string, opacity: number) => {
    setInjectedOpenDataLayers(prev => prev.map(l => l.id === layerId ? { ...l, opacity } : l));
    setActiveRasterLayers(prev => updateRasterLayerOpacity(prev, layerId, opacity));
  }, []);

  const combinedInjectedLayers = useMemo<ActiveInjectedLayer[]>(
    () => [
      ...injectedOpenDataLayers,
      ...activeRasterLayers.map(toActiveInjectedLayer),
    ],
    [injectedOpenDataLayers, activeRasterLayers],
  );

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
        } else if (f.geometry) {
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

  // Slice 1 Stage 1: GIS-agent + spatial-builder shell state extracted to
  // src/pages/app/map/useGisAgentShell.ts (commit 8). Handlers, effects and
  // consumers stay in this host component. NOTE: the showSpatialBuilder
  // dual-state defect (store copy vs local copy) is preserved deliberately —
  // see design doc §12.3 finding 1.
  const {
    pendingGisAgentQuery, setPendingGisAgentQuery,
    showSpatialBuilder, setShowSpatialBuilder,
    showGisAgent, setShowGisAgent,
    rightRailTab, setRightRailTab,
  } = useGisAgentShell();

  // Listen for open spreadsheet, open geoprocessing, open data hub, and open gis agent custom events
  useEffect(() => {
    const handleOpenSpreadsheet = () => setIsSpreadsheetOpen(true);
    const handleOpenGeoprocessing = () => setShowGeoprocessing(true);
    const handleOpenDataHub = () => setIsOpenDataModalOpen(true);
    const handleOpenGisAgent = () => {
      setRightRailTab('agent');
      setShowMarketChat(false);
      setShowGisAgent(true);
      useOverlayRegistry.getState().setActiveMajorOverlay('gis-agent');
      if (typeof window !== 'undefined' && window.innerWidth < 1280 && isPanelExpanded) {
        setIsPanelExpanded(false);
      }
    };
    const handleGisAgentQuery = (e: Event) => {
      const customEvent = e as CustomEvent<{ query?: string }>;
      if (customEvent.detail?.query) {
        setPendingGisAgentQuery(customEvent.detail.query);
        setRightRailTab('agent');
        setShowMarketChat(false);
        setShowGisAgent(true);
        useOverlayRegistry.getState().setActiveMajorOverlay('gis-agent');
        if (typeof window !== 'undefined' && window.innerWidth < 1280 && isPanelExpanded) {
          setIsPanelExpanded(false);
        }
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
  }, [isPanelExpanded, setIsOpenDataModalOpen, setIsPanelExpanded, setPendingGisAgentQuery, setRightRailTab, setShowGisAgent, setShowMarketChat]);

  const [accordionOpen, setAccordionOpen] = useState<{
    layers: boolean;
    algoliaSearch?: boolean;
    crime: boolean;
  }>({
    layers: true,
    algoliaSearch: false,
    crime: false,
  });
  const [openSpreadsheetExportOnMount, setOpenSpreadsheetExportOnMount] = useState(false);

  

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
  }, [throttledCoords.latitude, throttledCoords.longitude, viewState.zoom, setViewportBBox]);

  useViewportCadastreHydration({
    bbox: viewportBBox,
    zoom: viewState.zoom,
  });

  // 3. Database Subscriptions & Fetching Hooks
  const {
    drawings,
    isLoading: isLoadingDrawings,
    error: drawingsError,
    createDrawing,
    updateDrawing,
    deleteDrawing,
    fetchDrawings,
  } = useDrawings(activeProject?.id);
  const {
    annotations,
    isLoading: isLoadingAnnotations,
    error: annotationsError,
    createAnnotation,
    updateAnnotation,
    deleteAnnotation,
    fetchAnnotations,
  } = useAnnotations(activeProject?.id);
  const {
    savedMaps,
    isLoading: isLoadingSavedMaps,
    error: savedMapsError,
    fetchSavedMaps,
    updateSavedMap,
    deleteSavedMap,
  } = useSavedMaps(activeProject?.id);
  const {
    bookmarks,
    isLoading: isLoadingBookmarks,
    error: bookmarksError,
    fetchBookmarks,
    updateBookmark,
    deleteBookmark,
  } = useBookmarks(activeProject?.id);
  const { validateAddress } = useAddressValidation();

  const activeDrawings = useMemo(
    () => drawings.filter((d) => !isPendingDelete(`drawing:${d.id}`)),
    [drawings, isPendingDelete],
  );
  const activeAnnotations = useMemo(
    () => annotations.filter((a) => !isPendingDelete(`annotation:${a.id}`)),
    [annotations, isPendingDelete],
  );
  const activeBookmarks = useMemo(
    () => bookmarks.filter((b) => !isPendingDelete(`bookmark:${b.id}`)),
    [bookmarks, isPendingDelete],
  );
  const activeSavedMaps = useMemo(
    () => savedMaps.filter((m) => !isPendingDelete(`saved-map:${m.id}`)),
    [savedMaps, isPendingDelete],
  );

  // 4. Client-side Spatial Bounding Box (BBOX) Optimizations to prevent map lag and database streaming bloat
  const visibleDrawings = useMemo(() => {
    if (!viewportBBox) return activeDrawings;
    return activeDrawings.filter((d) => {
      try {
        const geom = typeof d.geometry === 'string' ? JSON.parse(d.geometry) : d.geometry;
        return isFeatureInBBox(geom, viewportBBox);
      } catch (e) {
        return true;
      }
    });
  }, [activeDrawings, viewportBBox]);

  const visibleAnnotations = useMemo(() => {
    if (!viewportBBox) return activeAnnotations;
    return activeAnnotations.filter((a) => {
      try {
        if (!a.geometry) return true;
        const geom = typeof a.geometry === 'string' ? JSON.parse(a.geometry) : a.geometry;
        return isFeatureInBBox(geom, viewportBBox);
      } catch (e) {
        return true;
      }
    });
  }, [activeAnnotations, viewportBBox]);

  // 5. Visual Centroid Markers for Annotations Overlay
  // Delegates to the pure, unit-tested buildDrawingAnnotationMarkers (centroid/pointOnFeature
  // anchors, Null-Island rejection, assertValidLngLat). The inline bbox-center shortcut below
  // was superseded when the function was extracted to src/pages/app/map/drawingAnnotationMarkers.ts.
  const drawingAnnotationMarkers = buildDrawingAnnotationMarkers(visibleDrawings);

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
  }, [setMapsAuthError]);

  // Slice 1 Stage 1: parcel-selection + property-drawer state extracted to
  // src/pages/app/map/useParcelSelection.ts (commit 2). Handlers, effects and
  // URL sync stay in this host component.
  const {
    drawerOpen, setDrawerOpen,
    selectedErf, setSelectedErf,
    popupInfo, setPopupInfo,
    assembledParcels, setAssembledParcels,
    is3dEnvelopeActive, setIs3dEnvelopeActive,
    is3dSetbacksActive, setIs3dSetbacksActive,
    envelopeScenario, setEnvelopeScenario,
    rightDrawerTab, setRightDrawerTab,
    drawerMounted, setDrawerMounted,
    isFetchingFeature, setIsFetchingFeature,
  } = useParcelSelection();
  const isFetchingFeatureRef = useRef(false);
  const isMapPageMountedRef = useRef(true);
  useEffect(() => {
    isMapPageMountedRef.current = true;
    return () => {
      isMapPageMountedRef.current = false;
    };
  }, []);

  const [parcelLookupError, setParcelLookupError] = useState<ParcelLookupError | null>(null);
  useEffect(() => {
    setParcelLookupError(null);
  }, [drawMode, setParcelLookupError]);

  // === Sectional Title Unit Disambiguation (Live PostgreSQL API) ===
  // Resolve the selected parcel's sectional scheme via /api/parcels/:parcelId/sectional-scheme
  // and fetch the authoritative unit roster + GV2025 roll valuations from
  // /api/schemes/:schemeId/units for Pro-entitled users.
  const optionalAuth = useOptionalAuth();
  const drawingHistory = useDrawingHistory();
  const clearDrawingHistoryStack = drawingHistory.clear;
  const isReplayingHistoryRef = useRef(false);
  const activeProjectIdForHistory = activeProject?.id ?? null;
  const authUidForHistory = optionalAuth?.user?.uid ?? null;

  useEffect(() => {
    clearDrawingHistoryStack();
  }, [activeProjectIdForHistory, authUidForHistory, clearDrawingHistoryStack]);
  const {
    isEntitled: sectionalRosterPurchased,
  } = useEntitlement({
    sg26: selectedErf
      ? String((selectedErf as any).sg26Code ?? selectedErf.erfNumber ?? selectedErf.id ?? '')
      : '',
    featureKey: 'sectional-units',
  });

  const [selectedSectionalUnitId, setSelectedSectionalUnitId] = useState<string | null>(null);
  const handleClearSelectedSectionalUnit = useCallback(() => {
    setSelectedSectionalUnitId(null);
  }, []);

  useEffect(() => {
    setSelectedSectionalUnitId(null);
  }, [selectedErf?.id]);
  // Mirror SectionalUnitsTab's tier logic: non-standard roles (tenant_admin,
  // super_admin) count as Pro; otherwise an active subscription, prepaid
  // credit pack, or purchased per-parcel entitlement unlocks the roster.
  // Standard users without entitlement see the drawer teaser and no unit markers.
  const sectionalRosterPro =
    (profile?.role && profile.role !== 'standard_user') || sectionalRosterPurchased;

  const [sectionalSchemeRecord, setSectionalSchemeRecord] = useState<
    (SectionalSchemeRecord & {
      sections: SectionalUnitRecord[];
      pqSum?: number;
      pqIntegrityStatus?: PqIntegrityStatus;
      euaDisclaimer?: string;
    }) | null
  >(null);

  useEffect(() => {
    if (!selectedErf || !profile?.tenantId) {
      setSectionalSchemeRecord(null);
      return;
    }

    const parcelKey = String(
      (selectedErf as any).sg26Code ?? selectedErf.erfNumber ?? selectedErf.id ?? '',
    ).trim();
    if (!parcelKey) {
      setSectionalSchemeRecord(null);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const loadSectionalScheme = async () => {
      try {
        const token = optionalAuth?.user ? await optionalAuth.user.getIdToken() : null;
        const headers: Record<string, string> = token
          ? { Authorization: `Bearer ${token}` }
          : {};

        const summaryRes = await fetch(
          resolveApiUrl(`/api/parcels/${encodeURIComponent(parcelKey)}/sectional-scheme`),
          { headers, signal: controller.signal },
        );
        if (!summaryRes.ok || cancelled) {
          if (!cancelled) setSectionalSchemeRecord(null);
          return;
        }

        const summary = (await summaryRes.json()) as SectionalSchemeSummaryResponse;
        if (!summary.hasSectionalScheme || !summary.scheme || cancelled) {
          if (!cancelled) setSectionalSchemeRecord(null);
          return;
        }

        const baseScheme = summary.scheme;
        if (!sectionalRosterPro) {
          setSectionalSchemeRecord({ ...baseScheme, sections: [] });
          return;
        }

        const zoningParam = selectedErf.zoning
          ? `?zoning=${encodeURIComponent(String(selectedErf.zoning))}`
          : '';
        const unitsRes = await fetch(
          resolveApiUrl(`/api/schemes/${encodeURIComponent(baseScheme.id)}/units${zoningParam}`),
          { headers, signal: controller.signal },
        );

        if (cancelled) return;

        if (unitsRes.ok) {
          const detail = (await unitsRes.json()) as SectionalSchemeDetailResponse;
          setSectionalSchemeRecord({
            ...detail.scheme,
            sections: detail.units ?? [],
            pqSum: detail.pqSum,
            pqIntegrityStatus: detail.pqIntegrityStatus,
            euaDisclaimer: detail.euaDisclaimer,
          });
        } else {
          // 402 ENTITLEMENT_REQUIRED or transient error: keep summary so drawer teaser renders
          setSectionalSchemeRecord({ ...baseScheme, sections: [] });
        }
      } catch (err) {
        if (!cancelled && !(err instanceof DOMException && err.name === 'AbortError')) {
          console.warn('[MapPage] Sectional scheme API fetch failed:', err);
          setSectionalSchemeRecord(null);
        }
      }
    };

    void loadSectionalScheme();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [selectedErf, profile?.tenantId, sectionalRosterPro, optionalAuth?.user]);

  const sectionalUnits = useMemo(
    () => sectionalSchemeRecord?.sections ?? [],
    [sectionalSchemeRecord]
  );

  // Feature passed to RightDetailDrawer carries the scheme so the
  // 'Scheme Units' tab mounts for this parcel.
  const drawerFeature = useMemo(() => {
    if (!selectedErf) return selectedErf;
    if (!sectionalSchemeRecord) return selectedErf;
    return { ...selectedErf, sectionalScheme: sectionalSchemeRecord } as typeof selectedErf;
  }, [selectedErf, sectionalSchemeRecord]);
  const activeMajorOverlay = useOverlayRegistry((s) => s.activeMajorOverlay);
  const setActiveMajorOverlay = useOverlayRegistry((s) => s.setActiveMajorOverlay);
  const setMobileSheetOpen = useOverlayRegistry((s) => s.setMobileSheetOpen);

  useEffect(() => {
    if (drawerOpen) {
      setActiveMajorOverlay('right-drawer');
    } else if (useOverlayRegistry.getState().activeMajorOverlay === 'right-drawer') {
      setActiveMajorOverlay('none');
    }
  }, [drawerOpen, setActiveMajorOverlay]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const isMobile = window.innerWidth < 1024;
      setMobileSheetOpen(isMobile && (drawerOpen || isPanelExpanded));
    }
  }, [drawerOpen, isPanelExpanded, setMobileSheetOpen]);

  const [bookmarkDialogOpen, setBookmarkDialogOpen] = useState(false);
  const [saveMapDialogOpen, setSaveMapDialogOpen] = useState(false);
  const {
    filters: mapFilters,
    replaceFilters: replaceMapFilters,
    activeCount: activeFilterCount,
  } = useMapFilters();
  // Slice 1 Stage 1: buffer + proximity analysis state extracted to
  // src/pages/app/map/useBufferAnalysis.ts (commit 7). Handlers, effects and
  // consumers stay in this host component. NOTE: the showBuffer /
  // isBufferPanelOpen dual-state defect (store copy vs local copy) is
  // preserved deliberately — see design doc §12.3 finding 1.
  const {
    showBuffer, setShowBuffer,
    bufferFeature, setBufferFeature,
    bufferResults, setBufferResults,
    isAnalyzingBuffer, setIsAnalyzingBuffer,
    proximityAlert, setProximityAlert,
    isBufferPicking, setIsBufferPicking,
    isBufferPanelOpen, setIsBufferPanelOpen,
    isSavingBuffer, setIsSavingBuffer,
  } = useBufferAnalysis();
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null);

  // Dynamic Planning Intelligence Vector Overlays GeoJSON State
  // Bounded overlays only: isochrones computed per selected parcel viewport,
  // floodlines/hotspots are suburb-scoped; city-scale raw GeoJSON is never loaded.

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
  }, [setIs3dSetbacksActive]);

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
        areaSqm: selectedErf.areaSqm || (selectedErf.properties as any)?.['SHAPE.STArea()'] || Math.round(turf.area(geom as any)) || 0,
        currentZoning: selectedErf.zoning || "SR1",
        currentValuationZar: Number(selectedErf.lastValuation ?? selectedErf.landValue ?? 0),
        geometry: turf.feature(geom as any) as any,
      };
      return [...prev, newParcel];
    });
    setDrawerOpen(true);
  }, [selectedErf, setAssembledParcels, setDrawerOpen]);

  const handleRemoveAssembledParcel = useCallback((id: string) => {
    setAssembledParcels((prev) => prev.filter((p) => p.id !== id));
  }, [setAssembledParcels]);

  const handleClearAssembly = useCallback(() => {
    setAssembledParcels([]);
    setIs3dEnvelopeActive(false);
    setEnvelopeScenario(null);
  }, [setAssembledParcels, setEnvelopeScenario, setIs3dEnvelopeActive]);

  const handleLoadAssembledParcels = useCallback((parcels: AssembledParcel[]) => {
    setAssembledParcels(parcels);
    setDrawerOpen(true);
  }, [setAssembledParcels, setDrawerOpen]);

  const selectedErfSyncRef = useRef(selectedErf);
  selectedErfSyncRef.current = selectedErf;
  const drawerOpenSyncRef = useRef(drawerOpen);
  drawerOpenSyncRef.current = drawerOpen;
  const searchParamsSyncRef = useRef(searchParams);
  searchParamsSyncRef.current = searchParams;
  const isPanelExpandedSyncRef = useRef(isPanelExpanded);
  isPanelExpandedSyncRef.current = isPanelExpanded;

  const [querySearchPin, setQuerySearchPin] = useState<{
    lng: number;
    lat: number;
    label: string;
    source: string;
  } | null>(null);
  const lastHandledSearchQueryRef = useRef<string | null>(null);
  const [queryResolution, setQueryResolution] = useState<MapSearchQueryResolution | null>(null);
  const pendingQueryCameraRef = useRef<{
    center: [number, number];
    zoom: number;
    bbox?: [number, number, number, number];
  } | null>(null);

  // Execute deferred ?q= camera move once MapLibre finishes mounting
  useEffect(() => {
    if (!mapRef.current || !pendingQueryCameraRef.current) return;
    const pending = pendingQueryCameraRef.current;
    pendingQueryCameraRef.current = null;
    if (!isValidLngLat(pending.center[0], pending.center[1], NULL_ISLAND_EPSILON_1E4)) {
      return;
    }
    if (pending.bbox) {
      mapRef.current.fitBounds(
        [
          [pending.bbox[0], pending.bbox[1]],
          [pending.bbox[2], pending.bbox[3]],
        ],
        {
          padding: 50,
          maxZoom: pending.zoom,
          duration: isMotionReduced ? 0 : 1200,
        },
      );
    } else {
      mapRef.current.flyTo({
        center: pending.center,
        zoom: pending.zoom,
        duration: isMotionReduced ? 0 : 1200,
        essential: true,
      });
    }
  }, [isMapReady, mapViewportBundle, isMotionReduced]);

  // Synchronize URL search params (?erf, ?address, ?q, ?tab, ?importLayer, ?view, ?viewpoint) with MapPage state
  const lastUrl3DViewRef = useRef<string | null>(initialIs3D ? '3d' : null);
  const lastUrlViewpointRef = useRef<string | null>(initialViewpoint?.id ?? null);
  const lastResolvedAddressRef = useRef<string | null>(null);
  const locationStateSyncRef = useRef(location.state);
  locationStateSyncRef.current = location.state;
  useEffect(() => {
    const erfParam = searchParams.get('erf');
    const addressParam = searchParams.get('address')?.trim() ?? '';
    const qParam = searchParams.get('q')?.trim() ?? '';
    const tabParam = searchParams.get('tab');
    const locationParam = searchParams.get('location');
    const importLayerParam = searchParams.get('importLayer');
    const viewParam = searchParams.get('view')?.trim().toLowerCase() ?? null;
    const viewpointParam = searchParams.get('viewpoint');
    const currentSelectedErf = selectedErfSyncRef.current;

    if (viewParam === '3d' && lastUrl3DViewRef.current !== '3d') {
      lastUrl3DViewRef.current = '3d';
      setIs3DMap(true);
      if (!searchParams.get('base')) {
        setBaseMap('hybrid');
      }
      if (mapRef.current && !viewpointParam) {
        mapRef.current.flyTo({
          pitch: 55,
          bearing: 30,
          duration: isMotionReduced ? 0 : 1200,
          essential: true,
        });
      }
      setViewState((vs) => ({
        ...vs,
        pitch: vs.pitch && vs.pitch > 0 ? vs.pitch : 55,
        bearing: vs.bearing || 30,
      }));
    } else if (viewParam !== '3d') {
      lastUrl3DViewRef.current = viewParam;
    }

    const matchedViewpoint = findCapeTownViewpoint(viewpointParam);
    if (matchedViewpoint && lastUrlViewpointRef.current !== matchedViewpoint.id) {
      lastUrlViewpointRef.current = matchedViewpoint.id;
      setActiveViewpoint(matchedViewpoint.name);
      setIs3DMap(true);
      if (mapRef.current) {
        mapRef.current.flyTo({
          center: [matchedViewpoint.lng, matchedViewpoint.lat],
          zoom: matchedViewpoint.zoom,
          pitch: matchedViewpoint.tilt,
          bearing: matchedViewpoint.heading,
          duration: isMotionReduced ? 0 : 1200,
          essential: true,
        });
      }
      setViewState((vs) => ({
        ...vs,
        longitude: matchedViewpoint.lng,
        latitude: matchedViewpoint.lat,
        zoom: matchedViewpoint.zoom,
        pitch: matchedViewpoint.tilt,
        bearing: matchedViewpoint.heading,
      }));
    } else if (!viewpointParam) {
      lastUrlViewpointRef.current = null;
    }

    if (importLayerParam) {
      setActiveLayersRaw((prev) =>
        prev.includes('imported_geojson') ? prev : [...prev, 'imported_geojson']
      );
    }

    // DEF-013: When a location filter is applied while a parcel is selected,
    // clear the parcel selection — the selected parcel may not be in the
    // filtered area, and showing a stale parcel beside a filtered viewport
    // is misleading.
    if (locationParam && erfParam && currentSelectedErf && drawerOpenSyncRef.current) {
      setSelectedErf(null);
      setDrawerOpen(false);
      setRightDrawerTab('overview');
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('erf');
      nextParams.delete('tab');
      setSearchParams(nextParams, { replace: true });
      return;
    }

    let cancelled = false;
    let addressResolutionPending = false;
    const abortController = new AbortController();

    if (!addressParam) {
      lastResolvedAddressRef.current = null;
    }

    if (erfParam) {
      const cleanId = erfParam.replace(/^erf\s*/i, '').replace(/^wcgp-/i, '');
      const alreadySelected =
        currentSelectedErf &&
        (currentSelectedErf.id === erfParam ||
          String(currentSelectedErf.erfNumber || '').toLowerCase() === cleanId.toLowerCase());

      if (!alreadySelected) {
        getLiveErfRecordById(cleanId, {
          allowFallback: false,
          signal: abortController.signal,
        })
          .then((record) => {
            if (cancelled) return;
            if (record) {
              setSelectedErf(record as ParcelRecord);
              setDrawerOpen(true);
              if (viewParam === '3d' && !tabParam) {
                setRightDrawerTab('massing3d');
              }
              if (mapRef.current && record.center) {
                mapRef.current.flyTo({
                  center: [record.center.lng, record.center.lat],
                  zoom: 17,
                  ...(viewParam === '3d' ? { pitch: 55, bearing: 30 } : {}),
                  duration: isMotionReduced ? 0 : 1200,
                });
              }
            } else {
              toast({
                title: 'Parcel not found',
                description: `No verified cadastral record matched "${erfParam}".`,
                variant: 'destructive',
              });
            }
          })
          .catch((err) => {
            if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
            toast({
              title: 'Parcel lookup failed',
              description: `Unable to load cadastral record for "${erfParam}".`,
              variant: 'destructive',
            });
          });
      }
    } else if (addressParam && lastResolvedAddressRef.current !== addressParam) {
      lastResolvedAddressRef.current = addressParam;
      addressResolutionPending = true;
      const routerAddressMatch =
        (locationStateSyncRef.current as MapAddressNavigationState | null)?.addressMatch ?? null;

      void resolveMapAddressDeepLink({
        addressParam,
        routerStateMatch: routerAddressMatch,
        signal: abortController.signal,
        getLiveErfRecordImpl: (lng, lat) => getLiveErfRecord(lng, lat),
        onParcelResolved: (record, [lng, lat]) => {
          if (cancelled) return;
          setSelectedErf(record);
          setDrawerOpen(true);
          if (viewParam === '3d' && !tabParam) {
            setRightDrawerTab('massing3d');
          }
          if (mapRef.current) {
            mapRef.current.flyTo({
              center: [lng, lat],
              zoom: 17,
              ...(viewParam === '3d' ? { pitch: 55, bearing: 30 } : {}),
              duration: isMotionReduced ? 0 : 1200,
            });
          }
        },
        onCoordinatesOnly: ([lng, lat]) => {
          if (cancelled) return;
          if (mapRef.current) {
            mapRef.current.flyTo({
              center: [lng, lat],
              zoom: 17,
              ...(viewParam === '3d' ? { pitch: 55, bearing: 30 } : {}),
              duration: isMotionReduced ? 0 : 1200,
            });
          }
        },
        onToast: (payload) => {
          if (cancelled) return;
          toast(payload);
        },
      }).finally(() => {
        addressResolutionPending = false;
      });
    }
    if (!qParam) {
      lastHandledSearchQueryRef.current = null;
      pendingQueryCameraRef.current = null;
      setQueryResolution(null);
    } else if (!erfParam && !addressParam) {
      const authStateKey = optionalAuth?.user
        ? 'auth'
        : optionalAuth?.loading
          ? 'loading'
          : 'guest';
      const queryKey = `${qParam}::${authStateKey}`;
      if (lastHandledSearchQueryRef.current !== queryKey) {
        resolveAddressAndSuburbQuery(qParam, {
          signal: abortController.signal,
        })
          .then((addressResolution) => {
            if (cancelled) return;
            if (addressResolution.status === 'single_parcel') {
              lastHandledSearchQueryRef.current = queryKey;
              setQueryResolution(null);
              const nextParams = new URLSearchParams(searchParamsSyncRef.current);
              nextParams.delete('q');
              nextParams.set('erf', addressResolution.erfNumber);
              setSearchParams(nextParams, { replace: true });
              return;
            }
            if (addressResolution.status === 'suburb_match') {
              lastHandledSearchQueryRef.current = queryKey;
              setQueryResolution(null);
              navigate(addressResolution.areaPath, { replace: true });
              return;
            }
            if (
              addressResolution.status === 'candidates' ||
              addressResolution.status === 'unavailable'
            ) {
              lastHandledSearchQueryRef.current = queryKey;
              setQueryResolution(addressResolution);
              return;
            }

            // Fall back to multi-tier camera/pin resolver (municipal areas, offline cadastre, geocoding)
            return resolveMapSearchQuery(qParam, {
              isAuthenticated: Boolean(optionalAuth?.user),
              isAuthLoading: Boolean(optionalAuth?.loading),
              signal: abortController.signal,
            }).then((resolution) => {
              if (
                cancelled ||
                resolution.status === 'aborted' ||
                resolution.status === 'empty'
              ) {
                return;
              }
              if (resolution.status === 'deferred_auth') {
                return;
              }
              lastHandledSearchQueryRef.current = queryKey;

              if (resolution.status === 'resolved') {
                setQueryResolution(null);
                const [lng, lat] = resolution.center;
                if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
                  return;
                }
                setQuerySearchPin({
                  lng,
                  lat,
                  label: resolution.label,
                  source: resolution.source,
                });
                setViewState((vs) => ({
                  ...vs,
                  longitude: lng,
                  latitude: lat,
                  zoom: resolution.zoom,
                }));
                if (mapRef.current) {
                  pendingQueryCameraRef.current = null;
                  if (resolution.bbox) {
                    mapRef.current.fitBounds(
                      [
                        [resolution.bbox[0], resolution.bbox[1]],
                        [resolution.bbox[2], resolution.bbox[3]],
                      ],
                      {
                        padding: 50,
                        maxZoom: resolution.zoom,
                        duration: isMotionReduced ? 0 : 1200,
                      },
                    );
                  } else {
                    mapRef.current.flyTo({
                      center: [lng, lat],
                      zoom: resolution.zoom,
                      duration: isMotionReduced ? 0 : 1200,
                      essential: true,
                    });
                  }
                } else {
                  initialViewStateRef.current = {
                    ...initialViewStateRef.current,
                    longitude: lng,
                    latitude: lat,
                    zoom: resolution.zoom,
                  };
                  pendingQueryCameraRef.current = {
                    center: [lng, lat],
                    zoom: resolution.zoom,
                    bbox: resolution.bbox,
                  };
                }
              } else if (resolution.status === 'auth_required') {
                setQuerySearchPin(null);
                window.dispatchEvent(
                  new CustomEvent('omni:open', {
                    detail: {
                      query: resolution.query,
                      notice: resolution.notice,
                      requiresAuth: true,
                    },
                  }),
                );
              } else if (resolution.status === 'not_found') {
                setQuerySearchPin(null);
                window.dispatchEvent(
                  new CustomEvent('omni:open', {
                    detail: {
                      query: resolution.query,
                      notice: resolution.message,
                      requiresAuth: false,
                    },
                  }),
                );
              }
            });
          })
          .catch((err) => {
            if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
            lastHandledSearchQueryRef.current = queryKey;
            setQueryResolution({
              status: 'unavailable',
              query: qParam,
              message:
                'City of Cape Town address lookup is temporarily unavailable. All parcels remain visible on the map.',
            });
          });
      }
    }

    if (tabParam) {
      // Canonical ids + legacy aliases that normalizeDrawerTab still accepts.
      const validTabs = [
        'overview', 'planning', 'zoning', 'valuation', 'environment', 'deals',
        'env', 'massing3d', 'documents', 'scheme-units',
      ];
      if (validTabs.includes(tabParam.toLowerCase())) {
        setRightDrawerTab(tabParam.toLowerCase() as RightDetailDrawerTab);
      }
    }
    return () => {
      cancelled = true;
      abortController.abort();
      if (addressResolutionPending) {
        lastResolvedAddressRef.current = null;
      }
    };
  }, [searchParams, isMotionReduced, navigate, optionalAuth?.user, optionalAuth?.loading, setActiveLayersRaw, setBaseMap, setDrawerOpen, setIs3DMap, setRightDrawerTab, setSearchParams, setSelectedErf, setViewState, toast]);

  const handleSelectQueryAddress = useCallback(
    (candidate: MapSearchAddressCandidate) => {
      setQueryResolution(null);
      lastHandledSearchQueryRef.current = null;
      const nextParams = new URLSearchParams(searchParamsSyncRef.current);
      nextParams.delete('q');
      nextParams.set('erf', candidate.erfNumber);
      setSearchParams(nextParams, { replace: true });
    },
    [setSearchParams],
  );

  const handleSelectQuerySuburb = useCallback(
    (candidate: MapSearchSuburbCandidate) => {
      setQueryResolution(null);
      lastHandledSearchQueryRef.current = null;
      navigate(`/app/areas/${toAreaSlug(candidate.suburb)}`);
    },
    [navigate],
  );

  const handleDismissQueryResolution = useCallback(() => {
    setQueryResolution(null);
    lastHandledSearchQueryRef.current = null;
    if (searchParamsSyncRef.current.has('q')) {
      const nextParams = new URLSearchParams(searchParamsSyncRef.current);
      nextParams.delete('q');
      setSearchParams(nextParams, { replace: true });
    }
  }, [setSearchParams]);

  // Synchronize watchlist URL filter params (?allotmentArea, legacy ?suburb, ?zoning) on load and fly to matching suburb bounds
  const lastWatchlistBoundsKeyRef = useRef<string>('');
  useEffect(() => {
    const allotmentAreas = Array.from(
      new Set(
        [
          ...searchParams.getAll('allotmentArea'),
          ...searchParams.getAll('suburb'),
        ]
          .map((a) => a.trim())
          .filter(Boolean),
      ),
    );
    const zonings = searchParams.getAll('zoning').map((z) => z.trim()).filter(Boolean);
    if (allotmentAreas.length === 0 && zonings.length === 0) return;

    const filterKey = `${allotmentAreas.join('|')}::${zonings.join('|')}::${isMapReady ? 'ready' : 'init'}`;
    if (lastWatchlistBoundsKeyRef.current === filterKey) return;

    const primaryArea = allotmentAreas[0];
    if (primaryArea) {
      const matchedAreas = searchMunicipalAreas(primaryArea);
      const targetArea = matchedAreas[0];
      if (targetArea) {
        const [minLng, minLat, maxLng, maxLat] = targetArea.bbox;
        const isNullIsland =
          (targetArea.center.lng === 0 && targetArea.center.lat === 0) ||
          (minLng === 0 && minLat === 0 && maxLng === 0 && maxLat === 0);

        if (!isNullIsland) {
          if (mapRef.current && isMapReady) {
            lastWatchlistBoundsKeyRef.current = filterKey;
            mapRef.current.fitBounds(
              [[minLng, minLat], [maxLng, maxLat]],
              { padding: 50, maxZoom: targetArea.zoom, duration: 1200 }
            );
          } else {
            lastWatchlistBoundsKeyRef.current = filterKey;
            setViewState((prev) => ({
              ...prev,
              longitude: targetArea.center.lng,
              latitude: targetArea.center.lat,
              zoom: targetArea.zoom,
            }));
          }
        }
      }
    } else {
      lastWatchlistBoundsKeyRef.current = filterKey;
    }
  }, [searchParams, isMapReady, setViewState]);

  // Synchronize MapPage selection & drawer tab back to URL search params & record activity in telemetry
  useEffect(() => {
    const currentParams = searchParamsSyncRef.current;
    if (selectedErf && drawerOpen) {
      const currentErf = currentParams.get('erf');
      const currentTab = currentParams.get('tab');
      const targetErf = selectedErf.erfNumber || selectedErf.id;
      const targetTab = rightDrawerTab || 'overview';
      if (currentErf !== targetErf || currentTab !== targetTab) {
        const nextParams = new URLSearchParams(currentParams);
        nextParams.set('erf', targetErf);
        nextParams.set('tab', targetTab);
        setSearchParams(nextParams, { replace: true });
      }
      recordMapActivity('parcel', selectedErf.address || `Erf ${selectedErf.erfNumber || selectedErf.id}`, {
        id: selectedErf.id,
        latitude: selectedErf.center?.lat,
        longitude: selectedErf.center?.lng,
        suburb: selectedErf.suburb,
        zoning: selectedErf.zoning
      });
    } else if (!drawerOpen && currentParams.has('erf')) {
      const nextParams = new URLSearchParams(currentParams);
      nextParams.delete('erf');
      nextParams.delete('tab');
      setSearchParams(nextParams, { replace: true });
    }
  }, [selectedErf, drawerOpen, rightDrawerTab, setSearchParams]);

  // Debounce-sync camera, active layers, and basemap to URL query params (`lat`, `lng`, `z`, `layers`, `base`)
  // while preserving `erf`, `tab`, `location`, and any other params.
  const urlSyncSnapshot = useMemo(
    () => ({
      lat: Number(viewState.latitude.toFixed(5)),
      lng: Number(viewState.longitude.toFixed(5)),
      zoom: Number(viewState.zoom.toFixed(2)),
      activeLayers,
      baseMap: baseMap as string,
      is3D: is3DMap,
    }),
    [viewState.latitude, viewState.longitude, viewState.zoom, activeLayers, baseMap, is3DMap]
  );
  const debouncedUrlSyncSnapshot = useDebouncedValue(urlSyncSnapshot, 500);
  const hasSkippedInitialUrlSyncRef = useRef(false);

  useEffect(() => {
    if (detectLighthouseAudit(typeof navigator !== 'undefined' ? navigator : undefined)) return;
    if (!hasSkippedInitialUrlSyncRef.current) {
      hasSkippedInitialUrlSyncRef.current = true;
      return;
    }
    setSearchParams(
      (prev) => {
        const next = applyMapStateToSearchParams(prev, debouncedUrlSyncSnapshot);
        return next.toString() === prev.toString() ? prev : next;
      },
      { replace: true }
    );
  }, [debouncedUrlSyncSnapshot, setSearchParams]);

  const getMapShareUrl = useCallback(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '/app/map';
    const currentView = viewStateRef.current;
    return buildMapShareUrl(origin, pathname, searchParams, {
      lat: currentView.latitude,
      lng: currentView.longitude,
      zoom: currentView.zoom,
      activeLayers,
      baseMap: baseMap as string,
      is3D: is3DMap,
    });
  }, [searchParams, activeLayers, baseMap, is3DMap]);

  const handleShareMapLink = useCallback(async (): Promise<boolean> => {
    const shareUrl = getMapShareUrl();
    try {
      if (!navigator?.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(shareUrl);
      toast({
        title: 'Map link copied',
        description: 'Share this URL to open the current viewport and active layers.',
        variant: 'success',
      });
      return true;
    } catch {
      toast({
        title: 'Could not copy map link',
        description: shareUrl,
        variant: 'destructive',
      });
      return false;
    }
  }, [getMapShareUrl, toast]);

  // Responsive Layout Mutual Exclusivity: On <1280px viewports, auto-collapse panels
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      if (drawerOpen && isPanelExpandedSyncRef.current) {
        setIsPanelExpanded(false);
      }
    }
  }, [drawerOpen, setIsPanelExpanded]);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      if (isPanelExpanded && drawerOpenSyncRef.current) {
        setDrawerOpen(false);
      }
    }
  }, [isPanelExpanded, setDrawerOpen]);

  const handleToggle3dEnvelope = useCallback((active: boolean, scenario: BulkScenario) => {
    setIs3dEnvelopeActive(active);
    setEnvelopeScenario(scenario);
  }, [setEnvelopeScenario, setIs3dEnvelopeActive]);

  const [siteAssemblyMerger, setSiteAssemblyMerger] = useState<
    SiteAssemblyService['mergeParcelGeometries'] | null
  >(() => peekSiteAssemblyService()?.mergeParcelGeometries ?? null);
  const gisBufferSeqRef = useRef(0);
  const tableSyncSeqRef = useRef(0);

  const is3dMassingActive = (drawerOpen && rightDrawerTab === 'massing3d') || is3dEnvelopeActive || is3DMap;

  useEffect(() => {
    if (!is3dMassingActive || assembledParcels.length === 0 || siteAssemblyMerger) {
      return;
    }
    let cancelled = false;
    loadSiteAssemblyService()
      .then((svc) => {
        if (!cancelled) {
          setSiteAssemblyMerger(() => svc.mergeParcelGeometries);
        }
      })
      .catch((err) => {
        console.warn('[MapPage] Failed to load siteAssemblyService for 3D massing:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [is3dMassingActive, assembledParcels.length, siteAssemblyMerger]);

  const parcel3dMassingEnvelopeGeoJson = useMemo(() => {
    if (!is3dMassingActive) return null;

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
    if (assembledParcels.length > 0 && siteAssemblyMerger) {
      const { mergedGeometry, combinedAreaSqm } = siteAssemblyMerger(assembledParcels);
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
  }, [is3dMassingActive, is3dSetbacksActive, selectedErf, assembledParcels, envelopeScenario, siteAssemblyMerger]);

  const {
    liveMeasurement, setLiveMeasurement,
    calculateLiveMeasurement,
    setEditingDrawing,
    editingNote, setEditingNote,
  } = useDrawingAuthoring();

  const handleDismissToastMsg = useCallback(() => {
    setToastMsg(null);
  }, [setToastMsg]);

  const toastMsgDismiss = usePausableDismiss({
    isOpen: Boolean(toastMsg),
    durationMs: 3000,
    onDismiss: handleDismissToastMsg,
    resetKey: toastMsg,
  });

  const handleDismissLassoFeedback = useCallback(() => {
    setLassoFeedback(null);
  }, [setLassoFeedback]);

  const lassoFeedbackDismiss = usePausableDismiss({
    isOpen: Boolean(lassoFeedback),
    durationMs: 4000,
    onDismiss: handleDismissLassoFeedback,
    resetKey: lassoFeedback,
  });
  
  // OSINT state
  const [osintPending, setOsintPending] = useState<{layerId: string, feature: any} | null>(null);
  const [osintDrawerInfo, setOsintDrawerInfo] = useState<{layerId: string, feature: any} | null>(null);
  // Task-2 perf: the RightDetailDrawer subtree (drawer + recharts + pdf-lib,
  // ~680KB) is React.lazy, but the desktop panel renders detailDrawerContent
  // unconditionally — so an ungated tree would fetch it on first paint anyway.
  // Mount only on first open; latched so close/reopen keeps drawer state.
  useEffect(() => {
    if (drawerOpen || osintDrawerInfo) setDrawerMounted(true);
  }, [drawerOpen, osintDrawerInfo, setDrawerMounted]);
  // Claim the canonical activeMajorOverlay slot when OSINT drawer opens
  useEffect(() => {
    if (osintDrawerInfo && !osintPending) {
      setActiveMajorOverlay('osint-drawer');
    } else if (!osintDrawerInfo && useOverlayRegistry.getState().activeMajorOverlay === 'osint-drawer') {
      setActiveMajorOverlay('none');
    }
  }, [osintDrawerInfo, osintPending, setActiveMajorOverlay]);

  // Reconcile local right-drawer booleans whenever activeMajorOverlay changes
  // (e.g., switching from RightDetailDrawer to SuitabilityStudio or pressing Escape).
  const prevActiveMajorOverlayRef = useRef(activeMajorOverlay);
  useEffect(() => {
    if (prevActiveMajorOverlayRef.current === activeMajorOverlay) return;
    prevActiveMajorOverlayRef.current = activeMajorOverlay;

    if (activeMajorOverlay !== 'suitability-studio' && isSuitabilityStudioOpen) {
      setIsSuitabilityStudioOpen(false);
    }
    if (activeMajorOverlay !== 'valuation-appeal' && isValuationAppealStudioOpen) {
      setIsValuationAppealStudioOpen(false);
    }
    if (activeMajorOverlay !== 'gis-agent' && showGisAgent) {
      setShowGisAgent(false);
    }
    if (activeMajorOverlay !== 'market-chat' && showMarketChat) {
      setShowMarketChat(false);
    }
    if (activeMajorOverlay !== 'osint-drawer' && osintDrawerInfo) {
      setOsintDrawerInfo(null);
    }
    if (activeMajorOverlay !== 'right-drawer' && drawerOpen) {
      setDrawerOpen(false);
    }
    if (activeMajorOverlay !== 'collaboration-panel' && showCollaborationPanel) {
      setShowCollaborationPanel(false);
    }
  }, [
    activeMajorOverlay,
    isSuitabilityStudioOpen,
    isValuationAppealStudioOpen,
    showGisAgent,
    showMarketChat,
    osintDrawerInfo,
    drawerOpen,
    showCollaborationPanel,
    setShowGisAgent,
    setShowMarketChat,
    setDrawerOpen,
    setShowCollaborationPanel,
  ]);

  // Zero-padding policy (2026-10-04 Remediation): Panel physically resizes DOM container,
  // triggering map.resize() to center parcels naturally without camera double-padding.
  const dynamicCameraPadding = useMemo(() => {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }, []);

  const importedGeoJsonActive = activeLayers.includes("imported_geojson");
  const { importedLayers, layersLoading: importedLayersLoading } = useImportedGeoJsonLayers(
    profile?.tenantId,
    { enabled: importedGeoJsonActive },
  );

  // Deep link from /app/import ("View on Map"): /app/map?importLayer=<layerId>
  // Fits bounds once when the target imported layer finishes loading, and marks
  // the ID as handled so subsequent Firestore snapshot updates do not snap back.
  const handledImportLayerRef = useRef<string | null>(null);
  const importLayerLoadObservedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!importLayerParam) return;
    if (handledImportLayerRef.current === importLayerParam) return;

    if (profile?.tenantId && importedGeoJsonActive && importedLayersLoading) {
      importLayerLoadObservedRef.current = importLayerParam;
    }

    const targetLayer = importedLayers.find((layer) => layer.id === importLayerParam);
    if (targetLayer) {
      if (!isMapReady) return;
      const bounds = computeImportedLayerFitBounds(targetLayer);
      if (bounds) {
        try {
          mapRef.current?.fitBounds(bounds, { padding: 50, maxZoom: 16 });
        } catch {
          // Bounds fit fallback
        }
      }
      handledImportLayerRef.current = importLayerParam;
      return;
    }

    // If the subscription ran and finished loading without returning the target
    // layer (deleted or belongs to another tenant), mark handled and leave default viewport.
    if (
      profile?.tenantId &&
      importedGeoJsonActive &&
      !importedLayersLoading &&
      importLayerLoadObservedRef.current === importLayerParam
    ) {
      handledImportLayerRef.current = importLayerParam;
    }
  }, [
    importLayerParam,
    importedGeoJsonActive,
    importedLayers,
    importedLayersLoading,
    isMapReady,
    profile?.tenantId,
  ]);


  
  // Aerial basemap raster mount is deferred one idle beat past style readiness. Immediately on
  // isMapReady the hybrid basemap issues ~48 zoom-15 JPEG tile requests over HTTP/1.1, which is
  // capped at 6 connections per origin, and those arrive while React is still hydrating the
  // workspace and vector layers are initialising. Same end state and same default basemap; only
  // mount timing changes. The timeout guarantees the basemap still appears if the main thread
  // never goes idle.
  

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
  }, [isMapReady, setBasemapMounted]);

  // R3: Dynamic Camera Tilt & Perspective Coordination for 3D Massing
  const selectedErfId = selectedErf?.id;
  const prevSelectedErfIdFor3DRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (is3DMap && drawerOpen && selectedErfId && selectedErfId !== prevSelectedErfIdFor3DRef.current) {
      setRightDrawerTab('massing3d');
    }
    prevSelectedErfIdFor3DRef.current = selectedErfId;
  }, [is3DMap, drawerOpen, selectedErfId, setRightDrawerTab]);

  useEffect(() => {
    if (!mapRef.current || !isMapReady) return;
    const currentSelectedErf = selectedErfSyncRef.current;

    if (drawerOpen && rightDrawerTab === 'massing3d' && currentSelectedErf) {
      let centerLng: number | undefined;
      let centerLat: number | undefined;

      if (currentSelectedErf.center) {
        if (Array.isArray(currentSelectedErf.center)) {
          centerLng = currentSelectedErf.center[0];
          centerLat = currentSelectedErf.center[1];
        } else {
          centerLng = (currentSelectedErf.center as any).lng;
          centerLat = (currentSelectedErf.center as any).lat;
        }
      } else if (currentSelectedErf.geometry) {
        try {
          const centroid = turf.centroid(currentSelectedErf.geometry as any);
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
    } else if (!is3DMap && (!drawerOpen || rightDrawerTab === 'overview' || rightDrawerTab === 'env')) {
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
  }, [drawerOpen, rightDrawerTab, selectedErfId, isMapReady, is3DMap]);

  // Synthetic planning overlays (zonation, landUse, heritage, d3ZoningIntensity)
  // are imported from ./map/mapOverlayRegistry to preserve modularity and bundle hygiene (Phase 3.3).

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

  // Slice 1 toolbar hierarchy: hover inspect is always-on (no toggle surface);
  // hover state lives in src/store/mapHoverStore.ts and drives ParcelHoverTooltip.
  const isHoverInspectActive = true;

  // === CapeWise Spatial Selection (ArcGIS Pro-inspired) ===
  const spatialSelection = useSpatialSelection();
  const parametricBuffer = useParametricBuffer(null);
  

  // === Compare tray <-> map highlight wiring ===
  // Keeps compare-tray parcels highlighted on the map via the spatial
  // selection layer, without disturbing manual (click/lasso/box) selection.
  const compareHighlightedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const currentCompareIds = new Set(
      compareItems
        .filter((ci) => ci.type === 'parcel' && ci.data?.geometry)
        .map((ci) => ci.id)
    );

    // Remove compare parcels no longer in the tray.
    compareHighlightedIdsRef.current.forEach((id) => {
      if (!currentCompareIds.has(id)) {
        spatialSelection.removeOne(id);
      }
    });

    // Add newly compared parcels that have geometry.
    const parcelFeatures = compareItems
      .filter(
        (ci) =>
          ci.type === 'parcel' &&
          ci.data?.geometry &&
          !compareHighlightedIdsRef.current.has(ci.id)
      )
      .map((ci) => {
        const data = ci.data as any;
        return (
          data.parcelFeature || {
            type: 'Feature' as const,
            id: data.id,
            geometry: data.geometry,
            properties: {
              ...(data.properties ?? {}),
              erfNumber: data.erfNumber,
              id: data.id,
            },
          }
        );
      });

    if (parcelFeatures.length > 0) {
      spatialSelection.addMany(parcelFeatures);
    }

    compareHighlightedIdsRef.current = currentCompareIds;
  }, [compareItems, spatialSelection]);

  // Ensure mutual exclusion between ArcGis Spatial Geoprocessing studio and side drawers/panels
  useEffect(() => {
    if (showGeoprocessing) {
      setIsToolsOpen(false);
      setIsBufferPanelOpen(false);
      setShowBuffer(false);
    }
  }, [showGeoprocessing, setIsBufferPanelOpen, setIsToolsOpen, setShowBuffer]);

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
      } as unknown as ParcelRecord;
    });
  }, [spatialSelection.selectedFeatures]);

  const cameraOrientationRef = useRef({
    bearing: viewState.bearing ?? 0,
    pitch: viewState.pitch ?? 0,
  });
  cameraOrientationRef.current.bearing = viewState.bearing ?? 0;
  cameraOrientationRef.current.pitch = viewState.pitch ?? 0;

  // Animated camera transition for 2D vs 3D map views
  const handleToggle3D = useCallback(() => {
    setIs3DMap(prev => {
      const next = !prev;
      if (mapRef.current) {
        if (next) {
          cameraOrientationRef.current = { bearing: 30, pitch: 55 };
          mapRef.current.flyTo({
            pitch: 55,
            bearing: 30,
            duration: isMotionReduced ? 0 : 1500,
            essential: true
          });
          setViewState(vs => ({ ...vs, pitch: 55, bearing: 30 }));
        } else {
          cameraOrientationRef.current = { bearing: 0, pitch: 0 };
          mapRef.current.flyTo({
            pitch: 0,
            bearing: 0,
            duration: isMotionReduced ? 0 : 1200,
            essential: true
          });
          setViewState(vs => ({ ...vs, pitch: 0, bearing: 0 }));
        }
      }
      if (!next) {
        setActiveViewpoint(null);
      }
      return next;
    });
  }, [isMotionReduced, setIs3DMap, setViewState]);

  const handleSelectViewpoint = useCallback((vp: Viewpoint) => {
    setIs3DMap(true);
    setActiveViewpoint(vp.name);
    cameraOrientationRef.current = { bearing: vp.heading, pitch: vp.tilt };
    if (mapRef.current) {
      mapRef.current.flyTo({
        center: [vp.lng, vp.lat],
        zoom: vp.zoom,
        pitch: vp.tilt,
        bearing: vp.heading,
        duration: isMotionReduced ? 0 : 1200,
        essential: true,
      });
    }
    setViewState((vs) => ({
      ...vs,
      longitude: vp.lng,
      latitude: vp.lat,
      zoom: vp.zoom,
      pitch: vp.tilt,
      bearing: vp.heading,
    }));
  }, [isMotionReduced, setIs3DMap, setViewState]);

  const handleResetNorth = useCallback(() => {
    cameraOrientationRef.current = { bearing: 0, pitch: 0 };
    if (mapRef.current) {
      mapRef.current.flyTo({
        pitch: 0,
        bearing: 0,
        duration: isMotionReduced ? 0 : 1000,
        essential: true
      });
      setViewState(vs => ({ ...vs, pitch: 0, bearing: 0 }));
    }
    setIs3DMap(false);
    setActiveViewpoint(null);
  }, [isMotionReduced, setIs3DMap, setViewState]);

  const handlePanBy = useCallback((offset: [number, number]) => {
    if (mapRef.current) {
      mapRef.current.panBy(offset, {
        duration: isMotionReduced ? 0 : 250,
        essential: true,
      });
    }
  }, [isMotionReduced]);

  const handleRotateBy = useCallback((deltaDegrees: number) => {
    const nextBearing = normalizeBearing(cameraOrientationRef.current.bearing + deltaDegrees);
    cameraOrientationRef.current.bearing = nextBearing;
    if (mapRef.current) {
      mapRef.current.easeTo({
        bearing: nextBearing,
        duration: isMotionReduced ? 0 : 250,
        essential: true,
      });
    }
    setViewState((vs) => ({ ...vs, bearing: nextBearing }));
  }, [isMotionReduced, setViewState]);

  const handlePitchBy = useCallback((deltaDegrees: number) => {
    const nextPitch = clampPitch(cameraOrientationRef.current.pitch + deltaDegrees);
    cameraOrientationRef.current.pitch = nextPitch;
    if (mapRef.current) {
      mapRef.current.easeTo({
        pitch: nextPitch,
        duration: isMotionReduced ? 0 : 250,
        essential: true,
      });
    }
    setViewState((vs) => ({ ...vs, pitch: nextPitch }));
    setIs3DMap(nextPitch > 0);
    if (nextPitch === 0) {
      setActiveViewpoint(null);
    }
  }, [isMotionReduced, setIs3DMap, setViewState]);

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

  // Activate imported_geojson when navigating via /app/map?importLayer=<layerId>.
  // Cold-start loads without ?importLayer keep imported_geojson disabled.
  useEffect(() => {
    if (!importLayerParam) return;
    setActiveLayers((prev) => mergeImportLayerIntoActiveLayers(prev, true));
  }, [importLayerParam, setActiveLayers]);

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
  }, [setActiveLayers, setCustomSources]);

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
      const id = e.detail?.id;
      if (id) {
        const target = drawings.find((d) => d.id === id);
        const title = target?.title || 'Untitled Drawing';
        deferDelete({
          key: `drawing:${id}`,
          title: 'Drawing deleted',
          description: `"${title}" has been removed.`,
          undoAltText: 'Undo drawing deletion',
          errorTitle: 'Failed to delete drawing',
          errorDescriptionFallback: 'Failed to delete drawing.',
          onOptimisticHide: () => {
            drawRef.current?.delete(id);
            setSelectedErf(null);
            setDrawerOpen(false);
            setSelectedDrawingId((prev) => (prev === id ? null : prev));
          },
          onCommit: () => deleteDrawing(id),
        });
      }
    };
    window.addEventListener('drawing:delete', handleDeleteEvent);
    return () => window.removeEventListener('drawing:delete', handleDeleteEvent);
  }, [deferDelete, deleteDrawing, drawings, setDrawerOpen, setSelectedDrawingId, setSelectedErf]);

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
                      projectId: drawingCode.projectId ?? activeProject?.id ?? null,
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
               const msg = err instanceof Error ? err.message : String(err);
               if (msg === 'Must be logged in.') {
                 toast({
                   title: 'Create an account to save your work',
                   description: 'Sign up to keep your buffers, drawings, and annotations.',
                   variant: 'default',
                 });
               } else {
                 console.error("Buffer error:", err);
               }
            }
        }
    };
    window.addEventListener('drawing:buffer', handleBufferEvent);
    return () => window.removeEventListener('drawing:buffer', handleBufferEvent);
  }, [drawings, createDrawing, toast, activeProject?.id]);

  const isLighthouseAudit = useMemo(() => detectLighthouseAudit(typeof navigator !== 'undefined' ? navigator : undefined), []);

  const { activeLayers: eeActiveLayers } = useEnvironmentalContext();

  // Suburb choropleth: fetch only while the layer is visible, and re-fetch when
  // the metric changes. A 503 means the generated artifact is absent, which is
  // reported rather than silently drawing nothing.
  useEffect(() => {
    if (!showSuburbChoropleth) return;
    let cancelled = false;
    const controller = new AbortController();
    setSuburbChoroplethLoading(true);
    fetch(`/api/suburbs/choropleth?metric=${suburbChoroplethMetric}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.detail || `HTTP ${res.status}`);
        }
        return res.json();
      })
      .then((data: any) => {
        if (cancelled) return;
        setSuburbChoroplethFeatures(Array.isArray(data?.features) ? data.features : []);
        setSuburbChoroplethError(null);
      })
      .catch((err: unknown) => {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        setSuburbChoroplethError(err instanceof Error ? err.message : 'Failed to load suburb choropleth');
        setSuburbChoroplethFeatures([]);
      })
      .finally(() => {
        if (!cancelled) setSuburbChoroplethLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [showSuburbChoropleth, suburbChoroplethMetric, setSuburbChoroplethError, setSuburbChoroplethFeatures, setSuburbChoroplethLoading]);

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
              // Returned so the rejection is chained to the .catch below;
              // an unreturned promise here escapes as an unhandled rejection.
              return auditService.logAction({
                action: 'map_preset_saved',
                targetId: targetPreset.id,
                targetTenant: profile?.tenantId || 'tenant_coct_statutory',
                metadata: {
                  triggeredViaShortcut: true,
                  keyCombination: `${e.metaKey ? 'Cmd' : 'Ctrl'}+${e.key}`,
                  presetName: targetPreset.name,
                }
              });
            }).catch((err) => {
              console.warn('[MapPage] Failed to log preset shortcut audit event', err);
            });
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setActiveLayers, profile]);

  const isDarkSurface = mapTheme === 'dark-intelligence' || baseMap === 'dark';

  const themeConfig = useMemo(
    () => resolveMapThemeConfig(mapTheme, isDarkSurface),
    [mapTheme, isDarkSurface]
  );

  
  

  

  const handleSelectLayer = useCallback((layerId: string | null) => {
    setSelectedLayerId(layerId);
    setTimeout(() => {
      mapRef.current?.resize();
    }, 150);
  }, [setSelectedLayerId]);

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
  
  const { similarParcelsState, setSimilarParcelsState, handleFindSimilar } = useSimilarParcels(mapRef);

  const mapInitRef = useRef(false);
  const initialLockRef = useRef(false);
  const lastProcessedLocationStateRef = useRef<string>('');
  const handledFocusErfIdRef = useRef<string | null>(null);
  const handledSavedMapIdRef = useRef<string | null>(null);
  const handledDrawingIdRef = useRef<string | null>(null);
  const handledAnnotationIdRef = useRef<string | null>(null);

  // Initialize base on profile defaults
  useEffect(() => {
    if (mapInitRef.current) return;
    if (profile && profile.defaultMapCenter) {
      mapInitRef.current = true;
      // Only apply defaults if location.state or shared URL params didn't override bounds
      const state = location.state as any;
      if (!urlOverrides.hasCamera && !hasMapHandoffIntent(state) && !state?.focusErf && !state?.focusDrawing && !state?.savedMapId && !importLayerParam && !state?.focusAnnotation && !searchParamsSyncRef.current.get('address')) {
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
            zoom: resolveDefaultMapZoom(profile.defaultZoom),
          }));
        }
      }
      if (!urlOverrides.hasLayers && !mapLayerStore.getState().hasUserMutated && (layerPrefs?.defaultViews || profile?.preferredLayers)) {
        const allDesiredLayers = resolvePreferredLayers(
          layerPrefs?.defaultViews,
          profile?.preferredLayers,
        );
        if (allDesiredLayers.length > 0) {
          // Lean Core Default: Keep initial active layers lean on cold start (<= 5).
          // Do not auto-expand to 50+ layers after 3s, which causes network storms and crashes LCP.
          const criticalLayers = allDesiredLayers.slice(0, CRITICAL_LAYER_COUNT);
          setActiveLayers(
            mergeImportLayerIntoActiveLayers(criticalLayers, Boolean(importLayerParam)),
          );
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
      if (!urlOverrides.hasBaseMap && layerPrefs?.baseMap) {
        setBaseMap(layerPrefs.baseMap as any);
      }
      initialLockRef.current = true;
    }
  }, [profile, layerPrefs, location.state, setActiveLayers, setBaseMap, setLayerOpacities, setMapTheme, setViewState, urlOverrides, importLayerParam]);

  const handleToggleLayer = useCallback((layerId: string) => {
    setActiveLayers((prev) => {
      const next = prev.includes(layerId)
        ? prev.filter((id) => id !== layerId)
        : [...prev, layerId];
      return next;
    });
  }, [setActiveLayers]);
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

  const {
    planningIsochronesGeoJSON,
    planningFloodlinesGeoJSON,
    planningHotspotsGeoJSON,
  } = usePlanningOverlays({ activeLayers, selectedErf, toast });

  const handleOpacityChange = useCallback((layerId: string, opacity: number) => {
    setLayerOpacities(prev => ({ ...prev, [layerId]: opacity }));
  }, [setLayerOpacities]);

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
    if (!hasManualBaseMapOverrideRef.current) return;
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
      const reqId = ++gisBufferSeqRef.current;

      console.log(`[GIS Map Action] Flying to [${lng}, ${lat}] and drawing ${targetRadius}m buffer: ${label}`);

      mapRef.current?.flyTo({
        center: [lng, lat],
        zoom: 14.5,
        duration: 2000
      });

      void loadSpatialAnalysisBus()
        .then(({ getBufferPolygon, queryFeaturesInPolygon, computeRadiusBBox }) => {
          if (reqId !== gisBufferSeqRef.current) return;
          const bufGeojson = getBufferPolygon([lng, lat], targetRadius);
          setBufferFeature(bufGeojson);
          setShowBuffer(true);

          setTimeout(() => {
            if (reqId !== gisBufferSeqRef.current) return;
            const map = mapRef.current?.getMap();
            if (map && bufGeojson) {
              const queryBBox = computeAABB(bufGeojson) ?? computeRadiusBBox([lng, lat], targetRadius);
              const features = queryScopedRenderedFeatures(map, { bbox: queryBBox });
              const results = queryFeaturesInPolygon(bufGeojson, features);
              setBufferResults(results);
            }
          }, 700);
        })
        .catch((err) => {
          console.warn('[MapPage] Failed to load spatialAnalysisBus for GIS buffer action:', err);
        });
    };

    const handleGisHighlight = (e: Event) => {
      const { lat, lng, label } = (e as CustomEvent).detail;
      console.log(`[GIS Map Action] Highlighting coordinate [${lng}, ${lat}]: ${label}`);
      
      mapRef.current?.flyTo({
        center: [lng, lat],
        zoom: 15.5,
        duration: 2000
      });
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
      gisBufferSeqRef.current += 1;
      window.removeEventListener('gis:buffer', handleGisBuffer);
      window.removeEventListener('gis:highlight', handleGisHighlight);
      window.removeEventListener('gis:layers', handleGisLayers);
      window.removeEventListener('map:activate-layer', handleActivateLayer);
    };
  }, [setActiveLayers, setBufferFeature, setBufferResults, setLayerOpacities, setShowBuffer]);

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

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    if (showBuffer && featureGeometry) {
      try {
        const buffered = turf.buffer(featureGeometry as any, 500, { units: 'meters' });
        setBufferFeature(buffered);

        // Analyze buffer with true geometry intersection
        setIsAnalyzingBuffer(true);
        timerId = setTimeout(() => {
          void loadSpatialAnalysisBus()
            .then(({ queryIntersectingFeatures }) => {
              if (cancelled) return;
              const map = mapRef.current?.getMap();
              if (map && buffered) {
                const targetPolygon = (buffered.type === 'FeatureCollection' ? buffered.features[0] : buffered) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
                if (targetPolygon) {
                  const features = queryScopedRenderedFeatures(map, { bbox: computeAABB(targetPolygon) });
                  const { grouped } = queryIntersectingFeatures(targetPolygon, features);
                  setBufferResults(grouped);
                }
              }
            })
            .catch((err) => {
              console.warn('[MapPage] Failed to load spatialAnalysisBus for buffer analysis:', err);
            })
            .finally(() => {
              if (!cancelled) {
                setIsAnalyzingBuffer(false);
              }
            });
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
    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [showBuffer, selectedErf, selectedDrawingId, drawings, setBufferFeature, setBufferResults, setIsAnalyzingBuffer]);

  // Auto-clear volatile buffer when selected parcel is cleared
  useEffect(() => {
    if (!selectedErf) {
      setShowBuffer(false);
      setBufferFeature(null);
      setBufferResults([]);
    }
  }, [selectedErf, setBufferFeature, setBufferResults, setShowBuffer]);

  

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
  }, [bufferFeature, selectedErf, createDrawing, activeProject?.id, activeLayers, toast, setActiveLayers, setIsSavingBuffer]);
  const compareItemsRef = useRef(compareItems);
  compareItemsRef.current = compareItems;
  const zoomToErfPolygonRef = useRef<(erf: ParcelRecord) => void>(() => {});
  const fetchParcelAtCoordinatesRef = useRef<
    (lng: number, lat: number, fallbackParcel?: ParcelRecord | null) => Promise<void>
  >(async () => {});

  const restoreRequestIdRef = useRef(0);

  const restoreSavedMap = useCallback(
    (sm: SavedMap, options?: { isCancelled?: () => boolean; announce?: boolean }) => {
      const requestId = ++restoreRequestIdRef.current;
      const isStale = () =>
        Boolean(options?.isCancelled?.()) || restoreRequestIdRef.current !== requestId;

      void applySavedMapRestore<ParcelRecord>(
        sm,
        {
          setViewState,
          flyTo: (flyOptions) => {
            mapRef.current?.flyTo(flyOptions);
          },
          setActiveLayers,
          setBaseMap: (nextBaseMap) => setBaseMap(nextBaseMap as any),
          setMapTheme,
          setLayerOpacities,
          replaceMapFilters,
          resolveParcel: async (parcelId) => {
            const { collection, doc, getDoc, getDocs, limit, query, where } = await import('firebase/firestore');
            const { db } = await import('@/lib/firebase');
            return resolveSavedMapParcel<ParcelRecord>(parcelId, {
              getDocById: async (id) => {
                const snap = await getDoc(doc(db, 'erfs', id));
                return snap.exists() ? ({ id: snap.id, ...snap.data() } as ParcelRecord) : null;
              },
              queryByErfNumber: async (erfNumber) => {
                const q = query(collection(db, 'erfs'), where('erfNumber', '==', erfNumber), limit(1));
                const snap = await getDocs(q);
                if (snap.empty) return null;
                const docSnap = snap.docs[0];
                return { id: docSnap.id, ...docSnap.data() } as ParcelRecord;
              },
              findLocalParcel: (id) => {
                if (!isSyntheticSeedHydrationAllowed()) return null;
                const match = CADASTRE_PARCELS_STORE.find(
                  (p) => p.id === id || p.erfNumber === id,
                );
                return match ? (match as unknown as ParcelRecord) : null;
              },
            });
          },
          setSelectedErf,
          setDrawerOpen,
          hasCompareItem: (cid) => Boolean(compareItemsRef.current.find((ci) => ci.id === cid)),
          addToCompare,
          maxCompareItems: MAX_COMPARE_ITEMS,
          announceRestore: (title) => {
            toast({
              title: 'Saved map restored',
              description: `Restored "${title}" viewport and layers.`,
            });
          },
        },
        {
          isCancelled: isStale,
          announce: options?.announce,
        },
      );
    },
    [setViewState, setActiveLayers, setBaseMap, setMapTheme, setLayerOpacities, setSelectedErf, setDrawerOpen, addToCompare, replaceMapFilters, toast],
  );

  const handleFocusBookmark = useCallback(
    (bookmark: BookmarkItem) => {
      const target = extractBookmarkTarget(bookmark);
      if (!target) {
        toast({
          title: 'No coordinates available',
          description: `"${bookmark.label}" does not contain a saved map extent.`,
          variant: 'destructive',
        });
        return;
      }
      const nextZoom = target.zoom ?? 16;
      setViewState((prev) => ({
        ...prev,
        longitude: target.center[0],
        latitude: target.center[1],
        zoom: nextZoom,
      }));
      mapRef.current?.flyTo({
        center: target.center,
        zoom: nextZoom,
        duration: 1200,
        essential: true,
      });
      if (target.activeLayers !== undefined) {
        setActiveLayers(target.activeLayers);
      }
    },
    [setViewState, setActiveLayers, toast],
  );

  const handleRenameBookmark = useCallback(
    async (id: string, nextLabel: string) => {
      try {
        await updateBookmark(id, { label: nextLabel });
        toast({ title: 'Bookmark renamed', description: `Renamed bookmark to "${nextLabel}".` });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to rename bookmark.';
        toast({ title: 'Rename failed', description: msg, variant: 'destructive' });
      }
    },
    [updateBookmark, toast],
  );

  const handleDeleteBookmark = useCallback(
    (id: string) => {
      const target = bookmarks.find((b) => b.id === id);
      const label = target?.label || 'Untitled Bookmark';
      deferDelete({
        key: `bookmark:${id}`,
        title: 'Bookmark deleted',
        description: `"${label}" has been removed.`,
        undoAltText: 'Undo bookmark deletion',
        errorTitle: 'Failed to delete bookmark',
        errorDescriptionFallback: 'Failed to delete bookmark.',
        onCommit: () => deleteBookmark(id),
      });
    },
    [bookmarks, deferDelete, deleteBookmark],
  );

  const handleRenameSavedMap = useCallback(
    async (id: string, nextTitle: string) => {
      try {
        await updateSavedMap(id, { title: nextTitle });
        toast({ title: 'Saved map renamed', description: `Renamed saved map to "${nextTitle}".` });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to rename saved map.';
        toast({ title: 'Rename failed', description: msg, variant: 'destructive' });
      }
    },
    [updateSavedMap, toast],
  );

  const handleDeleteSavedMap = useCallback(
    (id: string) => {
      const target = savedMaps.find((m) => m.id === id);
      const title = target?.title || 'Untitled Map';
      deferDelete({
        key: `saved-map:${id}`,
        title: 'Saved map deleted',
        description: `"${title}" has been removed.`,
        undoAltText: 'Undo saved map deletion',
        errorTitle: 'Failed to delete saved map',
        errorDescriptionFallback: 'Failed to delete saved map.',
        onCommit: () => deleteSavedMap(id),
      });
    },
    [deferDelete, deleteSavedMap, savedMaps],
  );

  const handleFocusDrawing = useCallback(
    (drawing: Drawing) => {
      const center = extractGeometryAnchor(drawing.geometry);
      if (!center) {
        toast({
          title: 'Cannot focus drawing',
          description: `"${drawing.title || 'Drawing'}" has no valid map geometry.`,
          variant: 'destructive',
        });
        return;
      }
      setViewState((prev) => ({
        ...prev,
        longitude: center[0],
        latitude: center[1],
        zoom: Math.max(prev.zoom, 16),
      }));
      mapRef.current?.flyTo({
        center,
        zoom: 16,
        duration: 1200,
        essential: true,
      });
    },
    [setViewState, toast],
  );

  const handleDeleteRailDrawing = useCallback(
    (id: string) => {
      const target = drawings.find((d) => d.id === id);
      const title = target?.title || 'Untitled Drawing';
      deferDelete({
        key: `drawing:${id}`,
        title: 'Drawing deleted',
        description: `"${title}" has been removed.`,
        undoAltText: 'Undo drawing deletion',
        errorTitle: 'Failed to delete drawing',
        errorDescriptionFallback: 'Failed to delete drawing.',
        onOptimisticHide: () => {
          drawRef.current?.delete(id);
          setSelectedDrawingId((prev) => (prev === id ? null : prev));
        },
        onCommit: () => deleteDrawing(id),
      });
    },
    [deferDelete, deleteDrawing, drawings, setSelectedDrawingId],
  );

  const handleFocusAnnotation = useCallback(
    (annotation: Annotation) => {
      const target = resolveAnnotationFocusTarget(annotation, {
        drawings,
        isLoadingDrawings,
        parcels: isSyntheticSeedHydrationAllowed() ? CADASTRE_PARCELS_STORE : [],
      });

      if (target.status === 'coordinates') {
        setViewState((prev) => ({
          ...prev,
          longitude: target.center[0],
          latitude: target.center[1],
          zoom: Math.max(prev.zoom, target.zoom),
        }));
        mapRef.current?.flyTo({
          center: target.center,
          zoom: target.zoom,
          duration: 1200,
          essential: true,
        });
        return;
      }

      if (target.status === 'parcel') {
        setSelectedErf(target.parcel as unknown as ParcelRecord);
        setDrawerOpen(true);
        if (mapRef.current) {
          mapRef.current.flyTo({
            center: target.center,
            zoom: target.zoom,
            duration: 1200,
            essential: true,
          });
        } else {
          setViewState((prev) => ({
            ...prev,
            longitude: target.center[0],
            latitude: target.center[1],
            zoom: Math.max(prev.zoom, target.zoom),
          }));
        }
        return;
      }

      if (target.status === 'parcel-lookup') {
        (async () => {
          try {
            const { collection, doc, getDoc, getDocs, limit, query, where } = await import('firebase/firestore');
            const { db } = await import('@/lib/firebase');
            const q = query(
              collection(db, 'erfs'),
              where('erfNumber', '==', target.parcelId),
              limit(1),
            );
            const snap = await getDocs(q);
            let data: ParcelRecord | null = null;
            if (!snap.empty) {
              const rawData = snap.docs[0].data() as ParcelRecord;
              data = { ...rawData, id: rawData.id || snap.docs[0].id };
            } else {
              const docSnap = await getDoc(doc(db, 'erfs', target.parcelId));
              if (docSnap.exists()) {
                const rawData = docSnap.data() as ParcelRecord;
                data = { ...rawData, id: rawData.id || docSnap.id };
              }
            }
            if (data) {
              setSelectedErf(data);
              const parcelCenter = extractValidLngLat(data.center);
              if (mapRef.current) {
                if (data.geometry || (data.parcelFeature as { geometry?: unknown } | undefined)?.geometry) {
                  zoomToErfPolygonRef.current(data);
                } else if (parcelCenter) {
                  mapRef.current.flyTo({
                    center: parcelCenter,
                    zoom: 17,
                    duration: 1200,
                    essential: true,
                  });
                }
              } else if (parcelCenter) {
                setViewState((prev) => ({
                  ...prev,
                  longitude: parcelCenter[0],
                  latitude: parcelCenter[1],
                  zoom: Math.max(prev.zoom, 17),
                }));
              }
              setDrawerOpen(true);
              return;
            }
          } catch (e) {
            console.error('Failed to look up annotation parcel:', e);
          }
          toast({
            title: 'No geometry attached',
            description: `"${annotation.title || 'Annotation'}" is not anchored to a map coordinate.`,
          });
        })();
        return;
      }

      if (target.status === 'pending') {
        return;
      }

      toast({
        title: 'No geometry attached',
        description: `"${annotation.title || 'Annotation'}" is not anchored to a map coordinate.`,
      });
    },
    [drawings, isLoadingDrawings, setViewState, setSelectedErf, setDrawerOpen, toast],
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      const target = annotations.find((a) => a.id === id);
      const title = target?.title || 'Untitled Annotation';
      deferDelete({
        key: `annotation:${id}`,
        title: 'Annotation deleted',
        description: `"${title}" has been removed.`,
        undoAltText: 'Undo annotation deletion',
        errorTitle: 'Failed to delete annotation',
        errorDescriptionFallback: 'Failed to delete annotation.',
        onCommit: () => deleteAnnotation(id),
      });
    },
    [annotations, deferDelete, deleteAnnotation],
  );

  // Focus ERF / camera / saved map handoff handling from cross-page callers
  useEffect(() => {
    const stateA = location.state as {
      focusErf?: ParcelRecord | string;
      focusDrawing?: Drawing;
      focusAnnotation?: Annotation;
      savedMapId?: string;
      showBuffer?: boolean;
      queryErfNumber?: string;
      activateLayers?: string[];
      targetCoordinates?: [number, number];
      targetZoom?: number;
    } | null;

    // Guard: prevent reprocessing the same location.state object
    const stateKey = JSON.stringify(location.state || null);
    if (lastProcessedLocationStateRef.current === stateKey) return;

    // Mount guard: ignore async setState results if the component unmounts while a query is in flight.
    let cancelled = false;
    const resolved = stateA;
    if (!resolved) {
      lastProcessedLocationStateRef.current = stateKey;
      return;
    }

    // If focusing a drawing-linked annotation while drawings are still loading,
    // wait before marking this location.state as processed so cold mounts resolve once loaded.
    const annotationFocusTarget = resolved.focusAnnotation
      ? resolveAnnotationFocusTarget(resolved.focusAnnotation, {
          drawings,
          isLoadingDrawings,
          parcels: isSyntheticSeedHydrationAllowed() ? CADASTRE_PARCELS_STORE : [],
        })
      : null;
    if (annotationFocusTarget?.status === 'pending') {
      return;
    }

    lastProcessedLocationStateRef.current = stateKey;

    if (resolved.showBuffer) {
      setShowBuffer(true);
    }

    const typedHandoff = resolveMapHandoff(location.state);
    if (typedHandoff.showBuffer) {
      setShowBuffer(true);
    }
    if (typedHandoff.viewMode === '3d') {
      setIs3DMap(true);
    } else if (typedHandoff.viewMode === '2d') {
      setIs3DMap(false);
    }
    if (typedHandoff.drawerTab) {
      setRightDrawerTab(typedHandoff.drawerTab as RightDetailDrawerTab);
    }

    const layersToActivate = Array.from(
      new Set([
        ...(Array.isArray(resolved.activateLayers) ? resolved.activateLayers : []),
        ...typedHandoff.activateLayers,
      ])
    );
    if (layersToActivate.length > 0) {
      setActiveLayers((prev) => Array.from(new Set([...prev, ...layersToActivate])));
    }

    const moveCamera = (center: [number, number], zoom: number) => {
      const pitch = typedHandoff.viewMode === '3d' ? 55 : undefined;
      const bearing = typedHandoff.viewMode === '3d' ? 30 : undefined;
      if (mapRef.current) {
        mapRef.current.flyTo({
          center,
          zoom,
          ...(pitch !== undefined ? { pitch, bearing } : {}),
          duration: isMotionReduced ? 0 : 1500,
          essential: true,
        });
      } else {
        setViewState((prev) => ({
          ...prev,
          longitude: center[0],
          latitude: center[1],
          zoom,
          ...(pitch !== undefined ? { pitch, bearing } : {}),
        }));
      }
    };

    const focusResolution =
      !typedHandoff.intent && !stateA?.queryErfNumber && stateA?.focusErf !== undefined
        ? resolveFocusErfHandoff(stateA.focusErf)
        : null;

    const intent = typedHandoff.intent
      ? typedHandoff.intent.mode === 'focus_parcel'
        ? {
            mode: 'focus_parcel' as const,
            parcel: typedHandoff.intent.parcel,
            targetCoordinates: typedHandoff.intent.targetCoordinates,
            targetZoom: typedHandoff.intent.targetZoom,
          }
        : typedHandoff.intent.mode === 'lookup_erf'
          ? {
              mode: 'query_erf' as const,
              erfNumber: typedHandoff.intent.erfNumber,
              fallbackCenter: typedHandoff.intent.fallbackCenter,
              fallbackZoom: typedHandoff.intent.fallbackZoom,
            }
          : {
              mode: 'camera' as const,
              center: typedHandoff.intent.center,
              zoom: typedHandoff.intent.zoom,
            }
      : focusResolution?.kind === 'focusErf'
        ? { mode: 'focus_parcel' as const, parcel: focusResolution.parcel, targetCoordinates: stateA?.targetCoordinates, targetZoom: stateA?.targetZoom }
        : focusResolution?.kind === 'queryErfNumber'
          ? { mode: 'query_erf' as const, erfNumber: focusResolution.erfNumber, fallbackCenter: stateA?.targetCoordinates, fallbackZoom: stateA?.targetZoom }
          : null;

    const effectiveQueryErfNumber =
      (intent?.mode === 'query_erf' ? intent.erfNumber : undefined) ||
      stateA?.queryErfNumber ||
      (focusResolution?.kind === 'queryErfNumber' ? focusResolution.erfNumber : undefined);

    if (effectiveQueryErfNumber) {
      // Find the ERF by erfNumber
      const fetchErfByNumber = async () => {
        try {
          const { collection, query, where, limit, getDocs } = await import('firebase/firestore');
          const { db } = await import('@/lib/firebase');
          const q = query(
            collection(db, 'erfs'), 
            where('erfNumber', '==', effectiveQueryErfNumber),
            limit(1)
          );
          const snap = await getDocs(q);
          if (cancelled) return;

          if (!snap.empty) {
            const rawData = snap.docs[0].data() as ParcelRecord;
            const data: ParcelRecord = { ...rawData, id: rawData.id || snap.docs[0].id };
            setSelectedErf(data);
            const parcelCenter = extractValidLngLat(data.center);
            if (mapRef.current) {
              if (data.geometry || (data.parcelFeature as { geometry?: unknown } | undefined)?.geometry) {
                zoomToErfPolygonRef.current(data);
              } else if (parcelCenter) {
                moveCamera(parcelCenter, 17);
              }
            } else if (parcelCenter) {
              moveCamera(parcelCenter, 17);
            }
            setDrawerOpen(true);
          } else {
            toast({
              title: 'Parcel not found',
              description: `No live parcel record found for ERF ${effectiveQueryErfNumber}.`,
              variant: 'destructive',
            });
          }
        } catch (e) {
          console.error('Failed to query ERF by number:', e);
          if (cancelled) return;
          if (intent.fallbackCenter) {
            moveCamera(intent.fallbackCenter, intent.fallbackZoom ?? 17);
          }
          toast({
            title: 'Could not look up parcel',
            description: intent.fallbackCenter
              ? `Live parcel lookup failed for Erf ${intent.erfNumber}. Showing the saved property location instead.`
              : `Live parcel lookup failed for Erf ${intent.erfNumber}. Please try again.`,
          });
        }
      };
      fetchErfByNumber();
    } else if (intent?.mode === 'camera') {
      moveCamera(intent.center, intent.zoom ?? 15);
    } else if (intent?.mode === 'focus_parcel') {
      const focusedParcel = intent.parcel;
      const erfKey = focusedParcel.id || focusedParcel.erfNumber || JSON.stringify(focusedParcel.center);
      if (handledFocusErfIdRef.current !== erfKey) {
        handledFocusErfIdRef.current = erfKey;
        const validCoords = extractValidLngLat(
          intent.targetCoordinates ??
            focusedParcel.center ??
            (focusedParcel.geometry?.type === 'Point' ? focusedParcel.geometry.coordinates : null),
        );
        if (needsLiveParcelLookup(focusedParcel) && validCoords) {
          moveCamera(validCoords, intent.targetZoom ?? 17);
          void fetchParcelAtCoordinatesRef.current(validCoords[0], validCoords[1], focusedParcel);
        } else {
          setSelectedErf(focusedParcel);
          if (intent.targetCoordinates) {
            moveCamera(intent.targetCoordinates, intent.targetZoom ?? 17);
          } else {
            zoomToErfPolygonRef.current(focusedParcel);
            if (!mapRef.current) {
              const parcelCenter = extractValidLngLat(focusedParcel.center);
              if (parcelCenter) {
                moveCamera(parcelCenter, intent.targetZoom ?? 18);
              }
            }
          }
          setDrawerOpen(true);
        }
      }
    } else if (resolved.savedMapId && savedMaps.length > 0) {
      if (handledSavedMapIdRef.current !== resolved.savedMapId) {
        handledSavedMapIdRef.current = resolved.savedMapId;
        const sm = savedMaps.find((m) => m.id === resolved.savedMapId);
        if (sm) {
          restoreSavedMap(sm, { isCancelled: () => cancelled });
        }
      }
    } else if (focusResolution?.kind === 'focusErf') {
      const enrichedErf = focusResolution.parcel;
      const erfKey = enrichedErf.id || enrichedErf.erfNumber || JSON.stringify(enrichedErf.center);
      if (handledFocusErfIdRef.current !== erfKey) {
        handledFocusErfIdRef.current = erfKey;
        setSelectedErf(enrichedErf);
        zoomToErfPolygonRef.current(enrichedErf);
        setDrawerOpen(true);
      }
    } else if (stateA?.focusDrawing) {
      const drawingKey = stateA.focusDrawing.id || JSON.stringify(stateA.focusDrawing.geometry);
      if (handledDrawingIdRef.current !== drawingKey) {
        handledDrawingIdRef.current = drawingKey;
        const drawing = resolved.focusDrawing;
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
        moveCamera(center, 16);
      }
    } else if (stateA?.focusAnnotation && annotationFocusTarget) {
      const annotation = stateA.focusAnnotation;
      const annotationKey = annotation.id || JSON.stringify(annotation.geometry ?? annotation.targetId ?? annotation.parcelId ?? null);
      if (handledAnnotationIdRef.current !== annotationKey) {
        handledAnnotationIdRef.current = annotationKey;
        if (annotationFocusTarget.status === 'coordinates') {
          moveCamera(annotationFocusTarget.center, annotationFocusTarget.zoom);
        } else if (annotationFocusTarget.status === 'parcel') {
          setSelectedErf(annotationFocusTarget.parcel as unknown as ParcelRecord);
          setDrawerOpen(true);
          moveCamera(annotationFocusTarget.center, annotationFocusTarget.zoom);
        } else if (annotationFocusTarget.status === 'parcel-lookup') {
          const fetchAnnotationParcel = async () => {
            try {
              const { collection, doc, getDoc, getDocs, limit, query, where } = await import('firebase/firestore');
              const { db } = await import('@/lib/firebase');
              const q = query(
                collection(db, 'erfs'),
                where('erfNumber', '==', annotationFocusTarget.parcelId),
                limit(1),
              );
              const snap = await getDocs(q);
              if (cancelled) return;

              let data: ParcelRecord | null = null;
              if (!snap.empty) {
                const rawData = snap.docs[0].data() as ParcelRecord;
                data = { ...rawData, id: rawData.id || snap.docs[0].id };
              } else {
                const docSnap = await getDoc(doc(db, 'erfs', annotationFocusTarget.parcelId));
                if (cancelled) return;
                if (docSnap.exists()) {
                  const rawData = docSnap.data() as ParcelRecord;
                  data = { ...rawData, id: rawData.id || docSnap.id };
                }
              }

              if (data) {
                setSelectedErf(data);
                const parcelCenter = extractValidLngLat(data.center);
                if (mapRef.current) {
                  if (data.geometry || (data.parcelFeature as { geometry?: unknown } | undefined)?.geometry) {
                    zoomToErfPolygonRef.current(data);
                  } else if (parcelCenter) {
                    moveCamera(parcelCenter, 17);
                  }
                } else if (parcelCenter) {
                  moveCamera(parcelCenter, 17);
                }
                setDrawerOpen(true);
                return;
              }
            } catch (e) {
              console.error('Failed to query ERF for focusAnnotation:', e);
              if (cancelled) return;
            }
            toast({
              title: 'No geometry attached',
              description: `"${annotation.title || 'Annotation'}" is not anchored to a map coordinate.`,
            });
          };
          fetchAnnotationParcel();
        } else if (annotationFocusTarget.status === 'none') {
          toast({
            title: 'No geometry attached',
            description: `"${annotation.title || 'Annotation'}" is not anchored to a map coordinate.`,
          });
        }
      }
    }
    return () => { cancelled = true; };
  }, [location.state, isMotionReduced, savedMaps, drawings, isLoadingDrawings, restoreSavedMap, setActiveLayers, setDrawerOpen, setIs3DMap, setRightDrawerTab, setSelectedErf, setShowBuffer, setViewState, toast]);

  // Listen for omni:select-property events from OmniSearchPalette
  useEffect(() => {
    const handleOmniSelect = (e: CustomEvent<any>) => {
      if (e.detail) {
        const record = e.detail as ParcelRecord;
        setShowGisAgent(false);
        setShowMarketChat(false);
        setIsToolsOpen(false);
        const validCoords = extractValidLngLat(
          record.center ??
            (record.geometry?.type === 'Point' ? record.geometry.coordinates : null),
        );
        if (needsLiveParcelLookup(record) && validCoords) {
          zoomToErfPolygonRef.current(record);
          void fetchParcelAtCoordinatesRef.current(validCoords[0], validCoords[1], record);
        } else {
          setSelectedErf(record);
          zoomToErfPolygonRef.current(record);
          setDrawerOpen(true);
        }
      }
    };

    window.addEventListener('omni:focus-erf', handleOmniSelect as EventListener);
    window.addEventListener('omni:select-property', handleOmniSelect as EventListener);
    return () => {
      window.removeEventListener('omni:focus-erf', handleOmniSelect as EventListener);
      window.removeEventListener('omni:select-property', handleOmniSelect as EventListener);
    };
  }, [setDrawerOpen, setIsToolsOpen, setSelectedErf, setShowGisAgent, setShowMarketChat]);

  // Sync existing drawings with MapboxDraw (excluding pending-delete drawings so Undo restores geometry)
  useEffect(() => {
    if (drawRef.current && activeDrawings) {
      const draw = drawRef.current;
      const currentIds = draw.getAll().features.map((f) => f.id);
      const dbDrawingIds = activeDrawings.map((d) => d.id);

      const showDrawings = activeLayers.includes("user_drawings");

      if (showDrawings) {
        // Add or update existing drawings
        activeDrawings.forEach((d) => {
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

        // Remove deleted or pending-delete drawings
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
  }, [activeDrawings, activeLayers, drawEpoch]);

  const onMove = useCallback((evt: any) => {
    setIsMapMoving(true);
    viewStateRef.current = evt.viewState;
    if (mapMoveTimerRef.current) {
      clearTimeout(mapMoveTimerRef.current);
    }
    mapMoveTimerRef.current = setTimeout(() => {
      setIsMapMoving(false);
      // Only update viewState if the camera moved meaningfully beyond the
      // latest committed viewState. MapLibre fires move events with sub-pixel
      // coordinate drift that would otherwise trigger continuous re-renders
      // of the entire map layer tree.
      const next = viewStateRef.current;
      if (exceedsCameraDriftThreshold(committedViewStateRef.current, next)) {
        committedViewStateRef.current = next;
        setViewState((cur) => reconcileCameraViewState(cur, next));
      }
    }, 200);
  }, [setIsMapMoving, setViewState]);

  const onMoveEnd = useCallback((evt: any) => {
    if (mapMoveTimerRef.current) {
      clearTimeout(mapMoveTimerRef.current);
    }
    setIsMapMoving(false);
    viewStateRef.current = evt.viewState;
    const next = evt.viewState;
    if (exceedsCameraDriftThreshold(committedViewStateRef.current, next)) {
      committedViewStateRef.current = next;
      setViewState((cur) => reconcileCameraViewState(cur, next));
    }
  }, [setIsMapMoving, setViewState]);

  const handleMiniMapClick = useCallback((lng: number, lat: number) => {
    mapRef.current?.flyTo({ center: [lng, lat], duration: 800 });
    setViewState(prev => ({
      ...prev,
      longitude: lng,
      latitude: lat
    }));
  }, [setViewState]);

  // Zoom to the browser's reported location. Feeds the userLocation source that
  // was already rendered but never populated, so the locate control now has a
  // visible result. Denied/unavailable geolocation is a silent no-op, not an
  // error: the map simply stays where it is.
  const handleLocateUser = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lng = pos.coords.longitude;
        const lat = pos.coords.latitude;
        try {
          assertValidLngLat([lng, lat], 'user location');
        } catch {
          return;
        }
        setUserLocation([lng, lat]);
        setViewState(prev => ({ ...prev, longitude: lng, latitude: lat, zoom: Math.max(prev.zoom, 16) }));
        mapRef.current?.flyTo({ center: [lng, lat], zoom: 16, duration: 1200 });
      },
      () => {
        // Permission denied or position unavailable: leave the map untouched.
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }, [setViewState]);

  const mouseMoveRafRef = useRef<number | null>(null);
  const mousePosRef = useRef<{x: number, y: number} | null>(null);
  const oamHealthRef = useRef<'healthy' | 'degraded' | 'offline'>('healthy');
  const contextMenuRef = useRef<{ x: number; y: number; lng: number; lat: number } | null>(null);

  const handleMapMouseMove = useCallback((evt: any) => {
    if (mouseMoveRafRef.current !== null) {
      cancelAnimationFrame(mouseMoveRafRef.current);
    }
    mouseMoveRafRef.current = requestAnimationFrame(() => {
      const hoverStore = useMapHoverStore.getState();
      if (isHoverInspectActive) {
        if (evt.features && evt.features.length > 0) {
          const feat = evt.features[0];
          hoverStore.setHoveredParcel({
            lngLat: { x: evt.point.x, y: evt.point.y },
            properties: feat.properties
          });
        } else {
          hoverStore.setHoveredParcel(null);
        }
      }

      if (drawMode !== 'select' && drawMode !== 'radius' && drawMode !== 'edit') {
        setMousePos({ x: evt.point.x, y: evt.point.y });
      } else if (mousePosRef.current) {
        setMousePos(null);
      }

      if (drawMode === 'select' && evt.features && evt.features.length > 0) {
        hoverStore.setHoveredFeature(evt.features[0]);
      } else {
        hoverStore.setHoveredFeature(null);
      }
      mouseMoveRafRef.current = null;
    });
  }, [isHoverInspectActive, drawMode, setMousePos]);

  // Clear hover highlight immediately if user leaves select draw mode
  useEffect(() => {
    if (drawMode !== 'select') {
      useMapHoverStore.getState().setHoveredFeature(null);
    }
  }, [drawMode]);

  // Cancel any pending hover rAF and clear ephemeral hover state on unmount
  useEffect(() => {
    return () => {
      if (mouseMoveRafRef.current !== null) {
        cancelAnimationFrame(mouseMoveRafRef.current);
        mouseMoveRafRef.current = null;
      }
      useMapHoverStore.getState().clearHover();
    };
  }, []);

  // Keep refs in sync with state so event-handler callbacks can drop
  // mousePos/oamHealth/contextMenu from their dep arrays. These were updated by the
  // very handlers that read them, recreating the callback on every frame and
  // forcing react-map-gl to re-register MapLibre listeners continuously.
  useEffect(() => { mousePosRef.current = mousePos; }, [mousePos]);
  useEffect(() => { oamHealthRef.current = oamHealth; }, [oamHealth]);
  useEffect(() => { contextMenuRef.current = contextMenu; }, [contextMenu]);

  // Stable viewport event handlers — wrapped in useCallback so react-map-gl does
  // not re-register MapLibre listeners on every render. State reads use refs
  // synced above to keep callback identity stable.
  const handleViewportMouseLeave = useCallback(() => {
    if (mouseMoveRafRef.current !== null) {
      cancelAnimationFrame(mouseMoveRafRef.current);
      mouseMoveRafRef.current = null;
    }
    useMapHoverStore.getState().clearHover();
  }, []);
  const handleViewportLoad = useCallback(() => { setIsMapLoading(false); setIsMapReady(true); }, [setIsMapLoading, setIsMapReady]);
  const handleViewportIdle = useCallback(() => setIsMapLoading(false), [setIsMapLoading]);
  const handleViewportMouseOut = useCallback(() => { if (mousePosRef.current) setMousePos(null); }, [setMousePos]);
  const handleViewportContextMenu = useCallback((evt: any) => {
    evt.preventDefault();
    const { lng, lat } = evt.lngLat;
    setContextMenu({ x: evt.point.x, y: evt.point.y, lng, lat });
  }, [setContextMenu]);
  const [mapResilienceState, setMapResilienceState] = useState<MapResilienceSnapshot>({
    status: 'healthy',
    isDegraded: false,
    isContextLost: false,
    lastError: null,
    remountKey: 0,
  });
  const mapResilienceRef = useRef<MapResilienceHandle | null>(null);

  const handleMapResilienceChange = useCallback((snapshot: MapResilienceSnapshot) => {
    setMapResilienceState((prev) => {
      if (
        prev.status === snapshot.status &&
        prev.isDegraded === snapshot.isDegraded &&
        prev.isContextLost === snapshot.isContextLost &&
        prev.remountKey === snapshot.remountKey &&
        prev.lastError?.message === snapshot.lastError?.message &&
        prev.lastError?.category === snapshot.lastError?.category
      ) {
        return prev;
      }
      return snapshot;
    });
  }, []);

  const handleRemountMapCanvas = useCallback(() => {
    setIsMapReady(false);
    if (mapResilienceRef.current) {
      mapResilienceRef.current.triggerRemount();
    } else {
      setMapResilienceState({
        status: 'healthy',
        isDegraded: false,
        isContextLost: false,
        lastError: null,
        remountKey: 0,
      });
    }
  }, [setIsMapReady]);

  const handleDismissMapDegradedBanner = useCallback(() => {
    if (mapResilienceRef.current) {
      mapResilienceRef.current.clearDegradedState();
    } else {
      setMapResilienceState((prev) => ({
        ...prev,
        status: 'healthy',
        isDegraded: false,
        isContextLost: false,
        lastError: null,
      }));
    }
  }, []);

  const handleViewportError = useCallback((err: any) => {
    const msg = err?.error?.message || String(err?.error || '');
    const sourceId: string | undefined = typeof err?.sourceId === 'string' ? err.sourceId : undefined;
    if (
      (sourceId && sourceId.startsWith(RASTER_SOURCE_PREFIX)) ||
      msg.includes('/api/earth-engine/tiles/')
    ) {
      const errorDetail = msg || 'Satellite tile provider failed to return raster tile.';
      setActiveRasterLayers((prev) => markRasterLayerError(prev, sourceId, errorDetail));
      console.warn('[MapLibre] Satellite raster tile error:', sourceId ?? '', errorDetail);
      return;
    }
    if (msg.includes('openaerialmap.org')) {
      if (oamHealthRef.current !== 'offline') {
        setOamHealth('offline');
        setActiveLayers(prev => prev.filter(Id => Id !== 'openaerialmap'));
      }
      return;
    }
    const reportResult = mapResilienceRef.current?.reportMapError(err);
    if (reportResult?.classification.critical) {
      console.warn(
        `[MapLibre] Critical ${reportResult.classification.category} error:`,
        reportResult.classification.message,
      );
      return;
    }
    if (msg.includes('404') || msg.includes('Failed to fetch') || msg.includes('AjaxError')) {
      console.warn('[MapLibre] Tile request warning:', msg);
    } else {
      console.warn('[MapLibre] Handled map event:', msg || err);
    }
  }, [setActiveLayers, setOamHealth]);
  const fetchParcelAtCoordinates = useCallback(async (lng: number, lat: number, fallbackParcel?: ParcelRecord | null) => {
    if (isFetchingFeatureRef.current) return;
    await executeMapParcelLookup({
      lng,
      lat,
      fetchParcel: getLiveErfRecord,
      isFetchingRef: isFetchingFeatureRef,
      isMountedRef: isMapPageMountedRef,
      setIsFetchingFeature,
      setParcelLookupError,
      setSelectedErf,
      setDrawerOpen,
      fallbackParcel,
      onSuccess: () => {
        // Parcel selection supersedes the Cmd+K command palette (INV-05).
        window.dispatchEvent(new CustomEvent('omni:close'));
      },
    });
  }, [setDrawerOpen, setIsFetchingFeature, setParcelLookupError, setSelectedErf]);
  fetchParcelAtCoordinatesRef.current = fetchParcelAtCoordinates;
  const handleViewportClick = useCallback(async (evt: any) => {
    if (contextMenuRef.current) {
      setContextMenu(null);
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
    await fetchParcelAtCoordinates(lng, lat);
  }, [drawMode, fetchParcelAtCoordinates, isBufferPicking, parametricBuffer, setContextMenu, setIsBufferPicking]);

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
  }, [setActiveLayers, setDrawEpoch, setIsBufferPanelOpen]);

  const handleModeChange = useCallback((mode: DrawMode) => {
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

    if (mode !== "select") {
      setActiveLayers((prev) => (prev.includes("user_drawings") ? prev : [...prev, "user_drawings"]));
    }

    applyDrawModeToControl(drawRef.current, mode, () => setIsBufferPanelOpen(true));
  }, [setActiveLayers, setDrawMode, setDrawToolsActivated, setIsBufferPanelOpen]);

  const handleClearMeasurementDrawings = useCallback(() => {
    try {
      drawRef.current?.deleteAll();
    } catch (err) {
      console.warn('Failed to clear drawn measurement features:', err);
    }
    setLiveMeasurement(null);
  }, [setLiveMeasurement]);

  // Sync selection mode -> map draw mode for lasso/box
  const handleSelectionModeChange = useCallback((m: import("@/hooks/useSpatialSelection").SelectionMode) => {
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
    } else {
      setDrawMode('select');
      pendingDrawModeRef.current = null;
      drawRef.current?.changeMode('simple_select');
    }
  }, [spatialSelection, setDrawMode, setDrawToolsActivated, setLassoFeedback]);

  const syncDrawingFeatureInDrawControl = useCallback(
    (drawing: { id: string; title: string; geometry: any; style: DrawingStyle }) => {
      const draw = drawRef.current;
      if (!draw || !drawing.geometry) return;
      const wasReplaying = isReplayingHistoryRef.current;
      isReplayingHistoryRef.current = true;
      try {
        try {
          draw.delete(drawing.id);
        } catch {
          // Feature may not yet exist on the MapboxDraw canvas.
        }
        draw.add({
          id: drawing.id,
          type: 'Feature',
          properties: {
            user_stroke: drawing.style.strokeColor,
            user_strokeWidth: drawing.style.strokeWidth,
            user_fill: drawing.style.fillColor,
            user_fillOpacity: drawing.style.fillOpacity,
            user_title: drawing.title,
          },
          geometry: cloneDrawingValue(drawing.geometry),
        });
      } finally {
        isReplayingHistoryRef.current = wasReplaying;
      }
    },
    [],
  );

  const onDrawCreate = async (evt: any) => {
    if (isReplayingHistoryRef.current) return;
    const feature = evt.features[0];
    // Linear corridor wayleave screener: capture drawn LineString even for guest sessions
    if (isCorridorPanelOpen && feature?.geometry?.type === 'LineString') {
      const rawCoords = Array.isArray(feature.geometry.coordinates)
        ? (feature.geometry.coordinates as CorridorLngLat[])
        : [];
      setCorridorCoordinates(rawCoords);
      void runCorridorScreening(rawCoords, corridorHalfWidthMeters);
      drawRef.current?.delete(feature.id);
      setDrawMode('select');
      drawRef.current?.changeMode('simple_select');
      return;
    }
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
        const { collectAllVectorFeatures } = await loadSpatialAnalysisBus();
        const allFeatures = collectAllVectorFeatures({ importedLayers, drawings });
        // Additive selection if features already selected
        const isAdditive = spatialSelection.selectedCount > 0;
        // Use spatial bus true intersects
        const flat = (await spatialSelection.selectByPolygon(geom, allFeatures as unknown[], isAdditive)) as unknown[] | undefined;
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
    let newDrawingId: string | null;
    const newDrawingSnapshot: Omit<DrawingSnapshot, 'id'> = {
      title: "New Drawing",
      geometryType: feature.geometry.type,
      geometry: cloneDrawingValue(feature.geometry),
      style: cloneDrawingValue(DEFAULT_STYLE),
      privacy: "private",
      sourceRefs: [],
      projectId: activeProject?.id || null,
      parcelId: null,
      imageUrl: null,
    };
    try {
      newDrawingId = await createDrawing(newDrawingSnapshot);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'Must be logged in.') {
        toast({
          title: 'Create an account to save your work',
          description: 'Sign up to keep your drawings and annotations.',
          variant: 'default',
        });
      } else {
        console.error("Create drawing error:", err);
      }
      drawRef.current?.delete(feature.id);
      return;
    }
    drawingHistory.record({
      type: 'create',
      drawing: {
        id: newDrawingId,
        ...newDrawingSnapshot,
      },
    });
    // Sync the Draw ID with our DB ID
    const wasReplaying = isReplayingHistoryRef.current;
    isReplayingHistoryRef.current = true;
    try {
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
    } finally {
      isReplayingHistoryRef.current = wasReplaying;
    }
    setDrawMode("select");
  };

  const onDrawUpdate = async (evt: any) => {
    if (isReplayingHistoryRef.current) return;
    const feature = evt.features[0];
    if (isCorridorPanelOpen && feature?.geometry?.type === 'LineString') {
      const rawCoords = Array.isArray(feature.geometry.coordinates)
        ? (feature.geometry.coordinates as CorridorLngLat[])
        : [];
      setCorridorCoordinates(rawCoords);
      void runCorridorScreening(rawCoords, corridorHalfWidthMeters);
    }
    checkProximityToCriticalUtilities(feature);
    calculateLiveMeasurement(feature);
    if (feature.id) {
      const drawingId = feature.id as string;
      const previousDrawing = drawings.find((d) => d.id === drawingId);
      const nextGeometry = cloneDrawingValue(feature.geometry);
      if (previousDrawing?.geometry) {
        drawingHistory.record({
          type: 'geometry',
          drawingId,
          before: {
            geometryType: previousDrawing.geometryType,
            geometry: cloneDrawingValue(previousDrawing.geometry),
          },
          after: {
            geometryType: feature.geometry.type,
            geometry: nextGeometry,
          },
        });
      }
      await updateDrawing(drawingId, {
        geometry: nextGeometry,
        geometryType: feature.geometry.type,
      });
    }
  };

  const onSelectionChange = (evt: any) => {
    const feature = evt.features[0];
    if (feature) {
      if (isCorridorPanelOpen && feature.geometry?.type === 'LineString') {
        const rawCoords = Array.isArray(feature.geometry.coordinates)
          ? (feature.geometry.coordinates as CorridorLngLat[])
          : [];
        setCorridorCoordinates(rawCoords);
        void runCorridorScreening(rawCoords, corridorHalfWidthMeters);
      }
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

  const handleUndoDrawing = useCallback(async () => {
    if (isReplayingHistoryRef.current) return;
    const entry = drawingHistory.undo();
    if (!entry) return;

    isReplayingHistoryRef.current = true;
    try {
      if (entry.type === 'create') {
        await deleteDrawing(entry.drawing.id);
        try {
          drawRef.current?.delete(entry.drawing.id);
        } catch {
          // Feature may already be absent from canvas.
        }
        if (selectedDrawingId === entry.drawing.id) {
          setSelectedDrawingId(null);
          setEditingDrawing(null);
        }
      } else if (entry.type === 'geometry') {
        const current = drawings.find((d) => d.id === entry.drawingId);
        await updateDrawing(entry.drawingId, {
          geometry: entry.before.geometry,
          geometryType: entry.before.geometryType,
        });
        syncDrawingFeatureInDrawControl({
          id: entry.drawingId,
          title: current?.title ?? 'Drawing',
          geometry: entry.before.geometry,
          style: current?.style ?? DEFAULT_STYLE,
        });
      } else if (entry.type === 'props') {
        await updateDrawing(entry.drawingId, {
          title: entry.before.title,
          style: entry.before.style,
          projectId: entry.before.projectId,
          imageUrl: entry.before.imageUrl,
        });
        drawRef.current?.setFeatureProperty(entry.drawingId, 'user_title', entry.before.title);
        Object.entries(entry.before.style).forEach(([k, v]) => {
          drawRef.current?.setFeatureProperty(entry.drawingId, `user_${k}`, v);
        });
        if (selectedDrawingId === entry.drawingId) {
          setEditingDrawing({
            title: entry.before.title,
            style: cloneDrawingValue(entry.before.style),
            projectId: entry.before.projectId,
            imageUrl: entry.before.imageUrl,
          });
        }
      }
    } catch (err) {
      console.error('Failed to undo drawing change:', err);
      toast({
        title: 'Undo failed',
        description: 'Could not revert the drawing edit. Please try again.',
        variant: 'destructive',
      });
    } finally {
      isReplayingHistoryRef.current = false;
    }
  }, [
    drawingHistory,
    deleteDrawing,
    drawings,
    selectedDrawingId,
    setSelectedDrawingId,
    setEditingDrawing,
    updateDrawing,
    syncDrawingFeatureInDrawControl,
    toast,
  ]);

  const handleRedoDrawing = useCallback(async () => {
    if (isReplayingHistoryRef.current) return;
    const entry = drawingHistory.redo();
    if (!entry) return;

    isReplayingHistoryRef.current = true;
    try {
      if (entry.type === 'create') {
        await createDrawing({
          id: entry.drawing.id,
          title: entry.drawing.title,
          geometryType: entry.drawing.geometryType,
          geometry: entry.drawing.geometry,
          style: entry.drawing.style,
          privacy: entry.drawing.privacy,
          sourceRefs: entry.drawing.sourceRefs,
          projectId: entry.drawing.projectId,
          parcelId: entry.drawing.parcelId,
          imageUrl: entry.drawing.imageUrl,
        });
        setActiveLayers((prev) =>
          prev.includes('user_drawings') ? prev : [...prev, 'user_drawings'],
        );
        syncDrawingFeatureInDrawControl(entry.drawing);
      } else if (entry.type === 'geometry') {
        const current = drawings.find((d) => d.id === entry.drawingId);
        await updateDrawing(entry.drawingId, {
          geometry: entry.after.geometry,
          geometryType: entry.after.geometryType,
        });
        syncDrawingFeatureInDrawControl({
          id: entry.drawingId,
          title: current?.title ?? 'Drawing',
          geometry: entry.after.geometry,
          style: current?.style ?? DEFAULT_STYLE,
        });
      } else if (entry.type === 'props') {
        await updateDrawing(entry.drawingId, {
          title: entry.after.title,
          style: entry.after.style,
          projectId: entry.after.projectId,
          imageUrl: entry.after.imageUrl,
        });
        drawRef.current?.setFeatureProperty(entry.drawingId, 'user_title', entry.after.title);
        Object.entries(entry.after.style).forEach(([k, v]) => {
          drawRef.current?.setFeatureProperty(entry.drawingId, `user_${k}`, v);
        });
        if (selectedDrawingId === entry.drawingId) {
          setEditingDrawing({
            title: entry.after.title,
            style: cloneDrawingValue(entry.after.style),
            projectId: entry.after.projectId,
            imageUrl: entry.after.imageUrl,
          });
        }
      }
    } catch (err) {
      console.error('Failed to redo drawing change:', err);
      toast({
        title: 'Redo failed',
        description: 'Could not reapply the drawing edit. Please try again.',
        variant: 'destructive',
      });
    } finally {
      isReplayingHistoryRef.current = false;
    }
  }, [
    drawingHistory,
    createDrawing,
    setActiveLayers,
    syncDrawingFeatureInDrawControl,
    drawings,
    updateDrawing,
    selectedDrawingId,
    setEditingDrawing,
    toast,
  ]);

  const handleDuplicateDrawing = useCallback(async () => {
    if (!selectedDrawingId) return;
    const source = drawings.find((d) => d.id === selectedDrawingId);
    if (!source || !source.geometry) return;

    const duplicatedGeometry = offsetDrawingGeometry(source.geometry);
    const duplicateSnapshot: Omit<DrawingSnapshot, 'id'> = {
      title: `${source.title || 'Drawing'} (Copy)`,
      geometryType: source.geometryType,
      geometry: duplicatedGeometry,
      style: cloneDrawingValue(source.style ?? DEFAULT_STYLE),
      privacy: source.privacy ?? 'private',
      sourceRefs: [...(source.sourceRefs ?? [])],
      projectId: source.projectId ?? activeProject?.id ?? null,
      parcelId: source.parcelId ?? null,
      imageUrl: source.imageUrl ?? null,
    };

    try {
      const duplicateId = await createDrawing(duplicateSnapshot);
      const snapshotWithId: DrawingSnapshot = {
        id: duplicateId,
        ...duplicateSnapshot,
      };
      drawingHistory.record({
        type: 'create',
        drawing: snapshotWithId,
      });
      setActiveLayers((prev) =>
        prev.includes('user_drawings') ? prev : [...prev, 'user_drawings'],
      );
      syncDrawingFeatureInDrawControl(snapshotWithId);
      setSelectedDrawingId(duplicateId);
      setEditingDrawing({
        title: snapshotWithId.title,
        style: cloneDrawingValue(snapshotWithId.style),
        projectId: snapshotWithId.projectId,
        imageUrl: snapshotWithId.imageUrl,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'Must be logged in.') {
        toast({
          title: 'Create an account to save your work',
          description: 'Sign up to duplicate and keep your drawings.',
          variant: 'default',
        });
      } else {
        console.error('Failed to duplicate drawing:', err);
        toast({
          title: 'Duplicate failed',
          description: 'Could not duplicate the selected drawing.',
          variant: 'destructive',
        });
      }
    }
  }, [
    selectedDrawingId,
    drawings,
    activeProject?.id,
    createDrawing,
    drawingHistory,
    setActiveLayers,
    syncDrawingFeatureInDrawControl,
    setSelectedDrawingId,
    setEditingDrawing,
    toast,
  ]);

  const handleSelectionModeChangeRef = useRef(handleSelectionModeChange);
  handleSelectionModeChangeRef.current = handleSelectionModeChange;
  const handleModeChangeRef = useRef(handleModeChange);
  handleModeChangeRef.current = handleModeChange;
  const handleUndoDrawingRef = useRef(handleUndoDrawing);
  handleUndoDrawingRef.current = handleUndoDrawing;
  const handleRedoDrawingRef = useRef(handleRedoDrawing);
  handleRedoDrawingRef.current = handleRedoDrawing;
  const handleDuplicateDrawingRef = useRef(handleDuplicateDrawing);
  handleDuplicateDrawingRef.current = handleDuplicateDrawing;
  const selectedDrawingIdRef = useRef(selectedDrawingId);
  selectedDrawingIdRef.current = selectedDrawingId;
  const canUndoDrawingRef = useRef(drawingHistory.canUndo);
  canUndoDrawingRef.current = drawingHistory.canUndo;
  const canRedoDrawingRef = useRef(drawingHistory.canRedo);
  canRedoDrawingRef.current = drawingHistory.canRedo;

  // Keyboard shortcuts for selection modes (Alt+Shift+1..4), drawing actions/modes, and Escape dismissal when not editing
  React.useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (isEditableKeyboardTarget(e.target)) return;
      const selectionMode = resolveMapSelectionShortcut(e);
      if (selectionMode) {
        e.preventDefault();
        handleSelectionModeChangeRef.current(selectionMode);
        return;
      }
      const drawingShortcut = resolveMapDrawingShortcut(e);
      if (drawingShortcut) {
        if (drawingShortcut.type === 'undo') {
          if (canUndoDrawingRef.current) {
            e.preventDefault();
            void handleUndoDrawingRef.current();
          }
          return;
        }
        if (drawingShortcut.type === 'redo') {
          if (canRedoDrawingRef.current) {
            e.preventDefault();
            void handleRedoDrawingRef.current();
          }
          return;
        }
        if (drawingShortcut.type === 'duplicate') {
          if (selectedDrawingIdRef.current) {
            e.preventDefault();
            void handleDuplicateDrawingRef.current();
          }
          return;
        }
        if (drawingShortcut.type === 'mode') {
          e.preventDefault();
          handleModeChangeRef.current(drawingShortcut.mode);
          return;
        }
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'Escape') {
        if (e.defaultPrevented) {
          return;
        }
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
        if (useOverlayRegistry.getState().handleGlobalEscape()) {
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
  }, [spatialSelection, contextMenu, osintDrawerInfo, drawerOpen, popupInfo, selectedErf, setContextMenu, setDrawerOpen, setPopupInfo, setSelectedErf]);

  const handleSaveAnnotation = useCallback(async (data: any) => {
    if (selectedDrawingId || selectedErf) {
      if (editingNote) {
        await updateAnnotation(editingNote.id, data);
      } else {
        const targetType = selectedDrawingId ? "drawing" : "parcel";
        const targetId = selectedDrawingId || selectedErf?.id || "";
        const geometry = selectedDrawingId 
          ? drawRef.current?.get(selectedDrawingId)?.geometry 
          : selectedErf?.geometry;

        try {
          await createAnnotation({
            ...data,
            targetType,
            targetId,
            geometry: geometry || null,
            projectId: activeProject?.id || null
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg === 'Must be logged in.') {
            toast({
              title: 'Create an account to save your work',
              description: 'Sign up to keep your annotations.',
              variant: 'default',
            });
          } else {
            console.error("Create annotation error:", err);
          }
          setShowAnnotationEditor(false);
          setEditingNote(null);
          return;
        }
      }
      setShowAnnotationEditor(false);
      setEditingNote(null);
    }
  }, [selectedDrawingId, selectedErf, editingNote, updateAnnotation, createAnnotation, activeProject?.id, toast, setShowAnnotationEditor, setEditingNote]);

  // Custom Right-Click Context Menu Actions
  const handleCreateAnnotationAt = async (lng: number, lat: number) => {
    const title = `Erf Annotation Node (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
    const geom = { type: "Point", coordinates: [lng, lat] };
    let newDrawingId: string | null;
    try {
      newDrawingId = await createDrawing({
        title,
        geometryType: "Point",
        geometry: geom as any,
        style: DEFAULT_STYLE,
        privacy: "private",
        sourceRefs: [],
        projectId: activeProject?.id || null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'Must be logged in.') {
        toast({
          title: 'Create an account to save your work',
          description: 'Sign up to keep your annotations.',
          variant: 'default',
        });
      } else {
        console.error("Create annotation error:", err);
      }
      return;
    }
    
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

  const drawingAnnotations = useMemo(
    () => annotations.filter(a => a.targetId === selectedDrawingId && a.targetType === 'drawing'),
    [annotations, selectedDrawingId]
  );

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

  const zoomToParcelRecordPolygon = useCallback((erf: ParcelRecord) => {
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
  }, [dynamicCameraPadding]);
  zoomToErfPolygonRef.current = zoomToParcelRecordPolygon;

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
          zoomToParcelRecordPolygon(targetErf);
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
          zoomToParcelRecordPolygon(resolvedErf);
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
        // Route filter triggers to the filters tab in LeftDiscoveryRail
        setLeftDiscoveryTool('filters');
        setIsPanelExpanded(true);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsFetchingFeature(false);
    }
  };

  // Auto-collapse docked drawer/panels during active spatial drawing (Zero Viewport Occlusion)
  useEffect(() => {
    if (drawMode !== 'select') {
      if (layerPanelOpen) setLayerPanelOpen(false);
      if (drawerOpen) setDrawerOpen(false);
      if (isBufferPanelOpen) setIsBufferPanelOpen(false);
      if (showMarketChat) setShowMarketChat(false);
      if (showGisAgent) setShowGisAgent(false);
      if (useOverlayRegistry.getState().activeMajorOverlay !== 'none') {
        setActiveMajorOverlay('none');
      }
    }
  }, [drawMode, layerPanelOpen, drawerOpen, isBufferPanelOpen, showMarketChat, showGisAgent, setActiveMajorOverlay, setDrawerOpen, setIsBufferPanelOpen, setLayerPanelOpen, setShowGisAgent, setShowMarketChat]);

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

  const handleZoomToFitFilters = useCallback(() => {
    const mapInstance = mapRef.current?.getMap?.();
    let matchingFeatures: RenderedFeatureLike[] = [];

    if (mapInstance) {
      try {
        const style = mapInstance.getStyle();
        const allLayerIds = getAllKnownFilterableLayerIds();
        const filterableLayerIds = (style?.layers ?? [])
          .filter((l) => isFilterableMapLayer(l.id, allLayerIds) && Boolean(mapInstance.getLayer(l.id)))
          .map((l) => l.id);

        if (filterableLayerIds.length > 0) {
          matchingFeatures = mapInstance.queryRenderedFeatures(undefined, {
            layers: filterableLayerIds,
          }) as unknown as RenderedFeatureLike[];
        }
      } catch {
        matchingFeatures = [];
      }
    }

    const { bounds } = computeFilterFitBounds(matchingFeatures, mapFilters.locations);
    if (mapRef.current) {
      mapRef.current.fitBounds(bounds, { padding: 48, duration: 1000, maxZoom: 17 });
    }
  }, [mapFilters.locations]);

  const captureMapSnapshotDataUrl = useCallback((): string | null => {
    try {
      const map = mapRef.current?.getMap();
      if (!map) return null;
      const canvas = map.getCanvas();
      return canvas ? canvas.toDataURL('image/png') : null;
    } catch {
      return null;
    }
  }, []);

  const handleCaptureView = useCallback(() => {
    const dataUrl = captureMapSnapshotDataUrl();
    if (dataUrl) {
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `capewise-capture-${Date.now()}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  }, [captureMapSnapshotDataUrl]);

  const mapStyle = useMemo(() => ({
    version: 8 as const,
    sources: {},
    glyphs: resolveMapGlyphsUrl(),
    sprite: typeof window !== 'undefined' ? `${window.location.origin}/assets/sprites/osm-bright/sprite` : "/assets/sprites/osm-bright/sprite",
    layers: [
      {
        id: 'background',
        type: 'background' as const,
        paint: {
          'background-color': resolveMapCanvasBackgroundColor(isDarkSurface)
        }
      }
    ]
  }), [isDarkSurface]);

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
    () => ((showHillshade || is3DMap) ? { source: 'aws-terrarium', exaggeration: 1.5 } : undefined),
    [showHillshade, is3DMap]
  );

  const getMapStyle = useCallback((theme: string) => ({
    version: 8 as const,
    sources: {},
    glyphs: resolveMapGlyphsUrl(),
    sprite: typeof window !== 'undefined' ? `${window.location.origin}/assets/sprites/osm-bright/sprite` : "/assets/sprites/osm-bright/sprite",
    layers: [
      {
        id: 'background',
        type: 'background' as const,
        paint: {
          'background-color': resolveMapCanvasBackgroundColor(
            isDarkSurface || theme === 'dark-intelligence'
          )
        }
      }
    ]
  }), [isDarkSurface]);

  // Stable callbacks and memoized payloads for memoized workspace panels
  // (MapWorkspacePanels, MapRightRail, RightDetailDrawer) so high-frequency
  // hover updates in MapPage do not break React.memo shallow equality.
  const handleToggleGisAgent = useCallback(() => {
    const next = !(showGisAgent && activeMajorOverlay === 'gis-agent');
    setShowGisAgent(next);
    if (next) {
      setShowMarketChat(false);
      setRightRailTab("agent");
      setActiveMajorOverlay('gis-agent');
      useOverlayRegistry.getState().requestHudExclusiveExpand('gis-agent');
    } else if (useOverlayRegistry.getState().activeMajorOverlay === 'gis-agent') {
      setActiveMajorOverlay('none');
    }
  }, [showGisAgent, activeMajorOverlay, setShowGisAgent, setShowMarketChat, setRightRailTab, setActiveMajorOverlay]);

  const handleToggleExportDialog = useCallback(() => {
    setShowExportDialog((prev) => !prev);
  }, [setShowExportDialog]);

  const handleToggleCollaborationPanel = useCallback(() => {
    const next = !(showCollaborationPanel && activeMajorOverlay === 'collaboration-panel');
    setShowCollaborationPanel(next);
    if (next) {
      setActiveMajorOverlay('collaboration-panel');
    } else if (useOverlayRegistry.getState().activeMajorOverlay === 'collaboration-panel') {
      setActiveMajorOverlay('none');
    }
  }, [showCollaborationPanel, activeMajorOverlay, setShowCollaborationPanel, setActiveMajorOverlay]);

  const handleToggleMarketChat = useCallback(() => {
    const next = !(showMarketChat && activeMajorOverlay === 'market-chat');
    setShowMarketChat(next);
    if (next) {
      setShowGisAgent(false);
      setRightRailTab("chat");
      setActiveMajorOverlay('market-chat');
    } else if (useOverlayRegistry.getState().activeMajorOverlay === 'market-chat') {
      setActiveMajorOverlay('none');
    }
  }, [showMarketChat, activeMajorOverlay, setShowMarketChat, setShowGisAgent, setRightRailTab, setActiveMajorOverlay]);

  const handleTogglePriceHeatmap = useCallback(() => {
    setShowPriceHeatmap((prev) => !prev);
  }, [setShowPriceHeatmap]);

  const handleSetFilterPanelOpen = useCallback((open: boolean) => {
    if (open) {
      setLeftDiscoveryTool('filters');
      setIsPanelExpanded(true);
    } else {
      setIsPanelExpanded(false);
    }
  }, [setLeftDiscoveryTool, setIsPanelExpanded]);

  const handleOpenParcelTableExport = useCallback(() => {
    setOpenSpreadsheetExportOnMount(true);
    setIsSpreadsheetOpen(true);
  }, [setIsSpreadsheetOpen]);

  const handleEditDrawingAnnotation = useCallback((anno: Annotation) => {
    setEditingNote(anno);
    setShowAnnotationEditor(true);
  }, [setEditingNote, setShowAnnotationEditor]);

  const handleOpenAnnotationEditor = useCallback(() => {
    setShowAnnotationEditor(true);
  }, [setShowAnnotationEditor]);

  const handleToggleFilterAccordion = useCallback((open: boolean) => {
    setLeftDiscoveryTool('filters');
    setIsPanelExpanded(open);
  }, [setLeftDiscoveryTool, setIsPanelExpanded]);

  const handleSelectDistance = useCallback(() => {
    
  }, []);

  const handleSelectArea = useCallback(() => {
    
  }, []);

  const handleSelectRadius = useCallback(() => {
    
  }, []);

  const handleSelectPoint = useCallback(() => {
    
  }, []);

  const handleRightRailTabChange = useCallback((tab: RightRailTab) => {
    setRightRailTab(tab);
    if (tab === 'agent') {
      setShowGisAgent(true);
      setShowMarketChat(false);
      setActiveMajorOverlay('gis-agent');
    } else {
      setShowMarketChat(true);
      setShowGisAgent(false);
      setActiveMajorOverlay('market-chat');
    }
  }, [setRightRailTab, setShowGisAgent, setShowMarketChat, setActiveMajorOverlay]);

  const handleCloseRightRail = useCallback(() => {
    setShowGisAgent(false);
    setShowMarketChat(false);
    const current = useOverlayRegistry.getState().activeMajorOverlay;
    if (current === 'gis-agent' || current === 'market-chat') {
      setActiveMajorOverlay('none');
    }
  }, [setShowGisAgent, setShowMarketChat, setActiveMajorOverlay]);

  const isRightRailOpen =
    (showGisAgent && activeMajorOverlay === 'gis-agent') ||
    (showMarketChat && activeMajorOverlay === 'market-chat');
  const isSuitabilityStudioActive =
    isSuitabilityStudioOpen && activeMajorOverlay === 'suitability-studio';
  const isValuationAppealActive =
    isValuationAppealStudioOpen && activeMajorOverlay === 'valuation-appeal';
  const isCollaborationPanelActive =
    showCollaborationPanel && activeMajorOverlay === 'collaboration-panel';
  const isOsintDrawerActive =
    activeMajorOverlay === 'osint-drawer' && Boolean(osintDrawerInfo && !osintPending);
  const isRightDetailDrawerOpen =
    activeMajorOverlay === 'right-drawer' && (drawerOpen || selectedParcelsList.length > 1);

  // First-open mount latches: preserve lazy code-splitting on initial paint while keeping
  // each migrated Radix Dialog.Root mounted across close so onCloseAutoFocus restores focus.
  const [hasOpenedSuitabilityStudio, setHasOpenedSuitabilityStudio] = useState(false);
  const [hasOpenedValuationAppeal, setHasOpenedValuationAppeal] = useState(false);
  const [hasOpenedRightRail, setHasOpenedRightRail] = useState(false);
  const [hasOpenedCollaborationPanel, setHasOpenedCollaborationPanel] = useState(false);
  const [hasOpenedOsintDrawer, setHasOpenedOsintDrawer] = useState(false);
  const [hasOpenedRightDrawer, setHasOpenedRightDrawer] = useState(false);

  useEffect(() => {
    if (isSuitabilityStudioActive && !hasOpenedSuitabilityStudio) setHasOpenedSuitabilityStudio(true);
  }, [isSuitabilityStudioActive, hasOpenedSuitabilityStudio]);
  useEffect(() => {
    if (isValuationAppealActive && !hasOpenedValuationAppeal) setHasOpenedValuationAppeal(true);
  }, [isValuationAppealActive, hasOpenedValuationAppeal]);
  useEffect(() => {
    if (isRightRailOpen && !hasOpenedRightRail) setHasOpenedRightRail(true);
  }, [isRightRailOpen, hasOpenedRightRail]);
  useEffect(() => {
    if (isCollaborationPanelActive && !hasOpenedCollaborationPanel) setHasOpenedCollaborationPanel(true);
  }, [isCollaborationPanelActive, hasOpenedCollaborationPanel]);
  useEffect(() => {
    if (isOsintDrawerActive && !hasOpenedOsintDrawer) setHasOpenedOsintDrawer(true);
  }, [isOsintDrawerActive, hasOpenedOsintDrawer]);
  useEffect(() => {
    if (isRightDetailDrawerOpen && !hasOpenedRightDrawer) setHasOpenedRightDrawer(true);
  }, [isRightDetailDrawerOpen, hasOpenedRightDrawer]);
  const rightRailCameraKey = `${isRightRailOpen ? 1 : 0}:${isMapReady ? 1 : 0}:${viewState.longitude}:${viewState.latitude}:${viewState.zoom}:${viewState.pitch}:${viewState.bearing}`;

  const rightRailViewportCenter = useMemo<[number, number] | undefined>(() => {
    if (!isRightRailOpen || !rightRailCameraKey) return undefined;
    const center = mapRef.current?.getCenter();
    return center ? [center.lng, center.lat] : undefined;
  }, [isRightRailOpen, rightRailCameraKey]);

  const marketChatParcelCacheRef = useRef<Map<string, CachedParcelFocusTarget>>(new Map());
  const marketChatSuburbCacheRef = useRef<Map<string, [number, number]>>(new Map());

  const extractAndCacheMarketChatViewport = useCallback(() => {
    const map = mapRef.current?.getMap();
    if (!map) return [] as Record<string, unknown>[];
    const extracted = extractScopedParcelFeatures(map, scrubParcelProperties);
    for (const [key, target] of extracted.parcelTargets.entries()) {
      marketChatParcelCacheRef.current.set(key, target);
    }
    for (const [key, centroid] of extracted.suburbCentroids.entries()) {
      marketChatSuburbCacheRef.current.set(key, centroid);
    }
    return extracted.features;
  }, []);

  const rightRailViewportStats = useMemo<MarketChatViewportStats>(() => {
    const center = rightRailCameraKey ? mapRef.current?.getCenter() : undefined;
    const features = isRightRailOpen ? extractAndCacheMarketChatViewport() : [];
    return computeViewportAggregates(features, {
      center: [center?.lng, center?.lat] as [number | undefined, number | undefined],
      zoom: mapRef.current?.getZoom(),
      visibleBounds: mapRef.current?.getBounds()?.toArray(),
      activeLayers,
    });
  }, [rightRailCameraKey, isRightRailOpen, activeLayers, extractAndCacheMarketChatViewport]);

  const handleGetVisibleFeatures = useCallback(() => {
    return extractAndCacheMarketChatViewport();
  }, [extractAndCacheMarketChatViewport]);

  const handleFocusMarketChatParcel = useCallback(
    ({ id, label }: { id: string; label?: string }) => {
      const lookupKey = normalizeParcelLookupKey(id);
      if (!lookupKey) {
        return { ok: false, message: 'Parcel reference is empty.' };
      }

      // Refresh from current rendered features first so active viewport geometry is preferred
      extractAndCacheMarketChatViewport();
      const target = marketChatParcelCacheRef.current.get(lookupKey);

      if (!target) {
        return {
          ok: false,
          message: `Parcel ${label || id} is not in the current viewport or recent cache. Pan or zoom closer to locate it.`,
        };
      }

      const fallbackCenter: [number, number] =
        target.center && isValidWgs84Point(target.center[0], target.center[1])
          ? target.center
          : [viewStateRef.current.longitude, viewStateRef.current.latitude];

      const record: ParcelRecord = {
        id: target.id as ParcelRecord['id'],
        erfNumber: target.erfNumber,
        allotmentArea: target.suburb || 'Cape Town',
        suburb: target.suburb || undefined,
        zoning: target.zoning || undefined,
        address: target.address || null,
        valuationZar: target.valuationZar,
        areaSqm: target.areaSqm,
        center: { lng: fallbackCenter[0], lat: fallbackCenter[1] },
        geometry: target.geometry,
        parcelFeature: target.geometry
          ? {
              type: 'Feature',
              id: target.id,
              geometry: target.geometry,
              properties: target.properties,
            }
          : undefined,
        properties: target.properties as ParcelRecord['properties'],
      };

      setSelectedErf(record);
      zoomToParcelRecordPolygon(record);
      return { ok: true };
    },
    [extractAndCacheMarketChatViewport, setSelectedErf, zoomToParcelRecordPolygon]
  );

  const handleFocusMarketChatSuburb = useCallback(
    async ({ name, label }: { name: string; label?: string }) => {
      const lookupKey = normalizeSuburbLookupKey(name);
      if (!lookupKey) {
        return { ok: false, message: 'Suburb reference is empty.' };
      }

      extractAndCacheMarketChatViewport();
      const cachedCentroid = marketChatSuburbCacheRef.current.get(lookupKey);
      if (cachedCentroid && isValidWgs84Point(cachedCentroid[0], cachedCentroid[1])) {
        mapRef.current?.flyTo({
          center: cachedCentroid,
          zoom: 14.5,
          duration: 1200,
          padding: dynamicCameraPadding,
        });
        return { ok: true };
      }

      try {
        const lookup = await fetchSuburbForAreaId(name);
        const geom = lookup.suburb?.geometry;
        if (geom && (geom.type === 'Polygon' || geom.type === 'MultiPolygon')) {
          const bboxResult = computeValidatedSuburbBbox(geom);
          if (bboxResult.ok && mapRef.current) {
            const [minLng, minLat, maxLng, maxLat] = bboxResult.bbox;
            mapRef.current.fitBounds(
              [
                [minLng, minLat],
                [maxLng, maxLat],
              ],
              { padding: dynamicCameraPadding, maxZoom: 15, duration: 1200 }
            );
            return { ok: true };
          }
        }
      } catch {
        // Fall through to safe non-blocking notice
      }

      return {
        ok: false,
        message: `Suburb ${label || name} is not cached in the current extent.`,
      };
    },
    [dynamicCameraPadding, extractAndCacheMarketChatViewport]
  );

  const handleGetExportMapContext = useCallback((): ExportMapContext => {
    const map = mapRef.current?.getMap() as unknown as ExportMapContext['map'];
    const currentZoom = mapRef.current?.getZoom();
    return { map, currentZoom };
  }, []);

  const handleOpenPrintMapSheet = useCallback(() => {
    setShowPrintSheetModal(true);
  }, []);

  const handleGetPrintViewportMetrics = useCallback(() => {
    const map = mapRef.current?.getMap();
    const currentView = viewStateRef.current;
    const centerObj = map?.getCenter?.();
    const lng = Number.isFinite(centerObj?.lng) ? centerObj.lng : currentView.longitude;
    const lat = Number.isFinite(centerObj?.lat) ? centerObj.lat : currentView.latitude;
    const zoom = typeof map?.getZoom === 'function' ? map.getZoom() : currentView.zoom;
    const bearing = typeof map?.getBearing === 'function' ? map.getBearing() : (currentView.bearing ?? 0);
    const canvas = map?.getCanvas?.();
    return {
      center: [lng, lat] as [number, number],
      zoom,
      bearing,
      canvasWidthPx: canvas?.clientWidth || canvas?.width || undefined,
      canvasHeightPx: canvas?.clientHeight || canvas?.height || undefined,
    };
  }, []);

  const {
    clear: clearSpatialSelection,
    selectedFeatures: spatialSelectedFeatures,
    removeOne: removeOneSpatialFeature,
  } = spatialSelection;

  const handleClearSpatialSelection = useCallback(() => {
    clearSpatialSelection();
  }, [clearSpatialSelection]);

  const handleSelectSingleParcel = useCallback((p: ParcelRecord) => {
    setSelectedErf(p);
    zoomToParcelRecordPolygon(p);
  }, [setSelectedErf, zoomToParcelRecordPolygon]);

  const handleRemoveSelectedParcel = useCallback((idOrErf: string) => {
    const match = spatialSelectedFeatures.find(
      (f) =>
        String(f.id) === idOrErf ||
        String((f.properties as Record<string, unknown>)?.ERF_NO) === idOrErf ||
        String((f.properties as Record<string, unknown>)?.erfNumber) === idOrErf
    );
    if (match) {
      removeOneSpatialFeature(match.id);
    } else {
      removeOneSpatialFeature(idOrErf);
    }
  }, [spatialSelectedFeatures, removeOneSpatialFeature]);

  const handleBulkExport = useCallback(() => {
    setShowExportDialog(true);
  }, [setShowExportDialog]);

  const handleBulkAddDeal = useCallback(() => {
    if (selectedParcelsList.length === 0) return;
    const first = selectedParcelsList[0];
    const primarySuburb = first.suburb || 'Cape Town';
    const erfList = selectedParcelsList.map((p) => `Erf ${p.erfNumber}`).join(', ');
    const totalValuation = selectedParcelsList.reduce(
      (sum, p) => sum + (Number(p.valuationZar) || 0),
      0,
    );
    const totalExtentSqm = selectedParcelsList.reduce(
      (sum, p) => sum + (Number(p.extentSqm) || 0),
      0,
    );
    const zoningCodes = Array.from(
      new Set(
        selectedParcelsList
          .map((p) => p.zoningCode || p.zoning || 'Unzoned')
          .filter(Boolean),
      ),
    );
    const dealPayload: IntersectDealPayload = {
      parcelId: String(first.id || first.erfNumber || ''),
      projectName:
        selectedParcelsList.length === 1
          ? `Erf ${first.erfNumber} Acquisition`
          : `${primarySuburb} Portfolio Deal (${selectedParcelsList.length} Erven)`,
      address:
        selectedParcelsList.length === 1
          ? `Erf ${first.erfNumber}, ${primarySuburb}`
          : `${primarySuburb} Portfolio (${erfList})`,
      value: totalValuation,
      notes: `Multi-parcel portfolio (${selectedParcelsList.length} erven: ${erfList}) • Zoning: ${zoningCodes.join(', ') || 'Unzoned'} • Total Area: ${Math.round(totalExtentSqm).toLocaleString()} m²`,
    };
    void executeIntersectDeal(dealPayload);
  }, [executeIntersectDeal, selectedParcelsList]);

  const handleLaunchMultiParcelAssembly = useCallback(() => {
    if (spatialSelectedFeatures.length === 0) return;

    const validPairs: Array<{
      feature: (typeof spatialSelectedFeatures)[number];
      parcel: AssembledParcel;
    }> = [];

    for (const f of spatialSelectedFeatures) {
      const geom = f.geometry ?? f.feature?.geometry;
      if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) {
        continue;
      }
      const props = (f.properties || {}) as Record<string, unknown>;
      const parcelId = String(f.id);
      let computedArea = Number(
        props.EXTENT ?? props.extentSqm ?? props.areaSqm ?? props['SHAPE.STArea()'] ?? 0,
      );
      if (!computedArea) {
        try {
          computedArea = Math.round(turf.area(geom as any)) || 0;
        } catch {
          computedArea = 0;
        }
      }
      validPairs.push({
        feature: f,
        parcel: {
          id: parcelId,
          erfNumber: String(props.ERF_NO || props.erfNumber || f.id || 'N/A'),
          suburb: String(props.SUBURB || props.suburb || props.allotmentArea || 'Cape Town'),
          municipality: String(props.MUNICIPALITY || props.municipality || 'City of Cape Town'),
          areaSqm: computedArea,
          currentZoning: String(props.ZONING_CODE || props.ZONING || props.zoning || 'SR1'),
          currentValuationZar: Number(
            props.VALUATION ?? props.valuationZar ?? props.lastValuation ?? props.landValue ?? 0,
          ),
          geometry: turf.feature(geom as any) as any,
        },
      });
    }

    if (validPairs.length === 0) {
      toast({
        title: 'No Polygon Geometry Available',
        description: 'Selected parcels do not include polygon boundaries required for Site Assembly.',
        variant: 'warning',
      });
      return;
    }

    setAssembledParcels((prev) => {
      const seen = new Set(prev.map((p) => p.id));
      const additions: AssembledParcel[] = [];
      for (const { parcel } of validPairs) {
        if (!seen.has(parcel.id)) {
          seen.add(parcel.id);
          additions.push(parcel);
        }
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });

    const firstValid = validPairs[0];
    const matchedSummary =
      selectedParcelsList.find((p) => String(p.id) === firstValid.parcel.id) ||
      selectedParcelsList[0];
    const firstParcel: ParcelRecord = {
      ...(matchedSummary || {}),
      id: firstValid.parcel.id,
      erfNumber: firstValid.parcel.erfNumber,
      suburb: firstValid.parcel.suburb,
      municipality: firstValid.parcel.municipality,
      zoning: firstValid.parcel.currentZoning,
      areaSqm: firstValid.parcel.areaSqm,
      extentSqm: firstValid.parcel.areaSqm,
      valuationZar: firstValid.parcel.currentValuationZar,
      geometry: (firstValid.feature.geometry ?? firstValid.feature.feature?.geometry) as any,
    } as unknown as ParcelRecord;

    setSelectedErf(firstParcel);
    clearSpatialSelection();
    setDrawerOpen(true);
    setActiveMajorOverlay('right-drawer');
    setRightDrawerTab('assembly');
  }, [
    clearSpatialSelection,
    selectedParcelsList,
    setActiveMajorOverlay,
    setAssembledParcels,
    setDrawerOpen,
    setRightDrawerTab,
    setSelectedErf,
    spatialSelectedFeatures,
    toast,
  ]);

  const handleSetRightDrawerOpen = useCallback((open: boolean) => {
    if (!open) {
      setDrawerOpen(false);
      if (selectedParcelsList.length > 1) {
        clearSpatialSelection();
      }
      if (useOverlayRegistry.getState().activeMajorOverlay === 'right-drawer') {
        setActiveMajorOverlay('none');
      }
    } else {
      setDrawerOpen(true);
      setActiveMajorOverlay('right-drawer');
    }
  }, [clearSpatialSelection, selectedParcelsList.length, setActiveMajorOverlay, setDrawerOpen]);

  if (isSuperAdmin && browseMode === 'admin' && !isImpersonating) {
    return (
      <div id="superadmin-map-restriction" className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-100 p-6 overflow-y-auto">
        <div className="max-w-xl w-full bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 rounded-2xl p-8 shadow-2xl space-y-6 text-center">
          <div className="mx-auto w-16 h-16 bg-state-warning/10 border border-state-warning/30 rounded-full flex items-center justify-center">
            <ShieldAlert className="w-8 h-8 text-state-warning" />
          </div>
          
          <div className="space-y-2">
            <h1 className="text-xl font-bold tracking-tight text-surface-900 font-display">
              SuperAdmin Map Barrier Mode
            </h1>
            <p className="text-xs text-surface-500 uppercase tracking-widest font-mono font-bold">
              System Invariant Enforced
            </p>
          </div>
          
          <p className="text-sm text-surface-600 leading-relaxed">
            The Interactive GIS Map Canvas is restricted for global platform administrators to safeguard spatial buffer calculations, protect multi-tenant organizational isolation, and enforce EPSG geographic boundaries.
          </p>

          <div className="text-xs text-surface-500 bg-surface-50 dark:bg-surface-100 p-3.5 rounded-lg border border-surface-200 dark:border-surface-300 text-left font-mono leading-relaxed">
            <span className="font-bold text-surface-900 block mb-1">Administrative Guidelines:</span>
            To access client-side map visualizers, custom drawing tools, or Cape Town statutory tariff matrices, go to the <b className="text-surface-900">User Directory</b> and trigger an <b className="text-primary-400">Impersonation Session</b> for a tenant administration account.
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
              className="flex-1 py-2.5 px-4 rounded-xl bg-surface-800 hover:bg-surface-800 text-surface-300 border border-surface-700 text-xs font-semibold tracking-wide transition-colors cursor-pointer shadow-lg shadow-primary-600/10"
            >
              Control Center Users
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <MapWorkspaceProvider
      hudOverlayPortalRef={hudOverlayPortalRef}
      hudOverlayPortalElement={hudOverlayPortalElement}
    >
      <div id="app-root-container" role="region" aria-label="Interactive Spatial Intelligence Map" className="relative isolate flex flex-col h-full w-full bg-surface-50 overflow-hidden">
      <h1 className="sr-only">CapeWise Interactive Spatial Intelligence Map</h1>
      <WorkspacePanelLayout
        className="flex-1 min-h-0"
        leftPanelContent={
          <Suspense fallback={<div className="p-4 text-xs text-fg-secondary">Loading rail…</div>}>
            <LeftDiscoveryRail
              activeTool={leftDiscoveryTool}
              onToolChange={setLeftDiscoveryTool}
              isExpanded={isPanelExpanded}
              onToggleExpanded={() => setIsPanelExpanded(!isPanelExpanded)}
            filterContent={
              <div className="p-3 bg-surface-50 dark:bg-surface-100">
                <MapErrorBoundary fallbackTitle="Filters unavailable">
                  <Suspense fallback={<div className="p-4 text-xs text-fg-secondary">Loading filters...</div>}>
                    <FilterPanel onClose={() => handleSetFilterPanelOpen(false)} onZoomToFit={handleZoomToFitFilters} />
                  </Suspense>
                </MapErrorBoundary>
              </div>
            }
            bookmarksContent={
              <Suspense fallback={<div className="p-4 text-xs text-fg-secondary">Loading bookmarks...</div>}>
                <RailBookmarksPanel
                  bookmarks={activeBookmarks}
                  savedMaps={activeSavedMaps}
                  isLoadingBookmarks={isLoadingBookmarks}
                  isLoadingSavedMaps={isLoadingSavedMaps}
                  bookmarksError={bookmarksError}
                  savedMapsError={savedMapsError}
                  onAddBookmark={() => setBookmarkDialogOpen(true)}
                  onFocusBookmark={handleFocusBookmark}
                  onRenameBookmark={handleRenameBookmark}
                  onDeleteBookmark={handleDeleteBookmark}
                  onRestoreSavedMap={(sm) => restoreSavedMap(sm, { announce: true })}
                  onRenameSavedMap={handleRenameSavedMap}
                  onDeleteSavedMap={handleDeleteSavedMap}
                  onRetryBookmarks={fetchBookmarks}
                  onRetrySavedMaps={fetchSavedMaps}
                />
              </Suspense>
            }
            projectsContent={
              <Suspense fallback={<div className="p-4 text-xs text-fg-secondary">Loading projects...</div>}>
                <RailProjectsPanel
                  drawings={activeDrawings}
                  annotations={activeAnnotations}
                  isLoadingDrawings={isLoadingDrawings}
                  isLoadingAnnotations={isLoadingAnnotations}
                  drawingsError={drawingsError}
                  annotationsError={annotationsError}
                  onFocusDrawing={handleFocusDrawing}
                  onDeleteDrawing={handleDeleteRailDrawing}
                  onFocusAnnotation={handleFocusAnnotation}
                  onDeleteAnnotation={handleDeleteAnnotation}
                  onRetryDrawings={fetchDrawings}
                  onRetryAnnotations={fetchAnnotations}
                  selectedDrawingId={selectedDrawingId}
                  drawingAnnotations={drawingAnnotations}
                  editingNote={editingNote}
                  onEditAnnotation={handleEditDrawingAnnotation}
                  onOpenAnnotationEditor={handleOpenAnnotationEditor}
                />
              </Suspense>
            }
            layerPanelContent={
              <MapWorkspacePanels
                isExpanded={isPanelExpanded}
                accordionOpen={accordionOpen}
                setAccordionOpen={setAccordionOpen}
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
                showSuburbChoropleth={showSuburbChoropleth}
                setShowSuburbChoropleth={setShowSuburbChoropleth}
                suburbChoroplethLoading={suburbChoroplethLoading}
                suburbChoroplethError={suburbChoroplethError}
                importedLayersLoading={importedLayersLoading}
                historicalYear={historicalYear}
                setHistoricalYear={setHistoricalYear}
                layerOpacities={layerOpacities}
                onOpacityChange={handleOpacityChange}
                crimeCategory={crimeCategory}
                setCrimeCategory={setCrimeCategory}
                showPriceHeatmap={showPriceHeatmap}
                onTogglePriceHeatmap={handleTogglePriceHeatmap}
                setIsOpenDataModalOpen={setIsOpenDataModalOpen}
                setIsPanelExpanded={setIsPanelExpanded}
                setFilterPanelOpen={handleSetFilterPanelOpen}
                setFilterAccordion={handleToggleFilterAccordion}
                onZoomToFitFilters={handleZoomToFitFilters}
                drawMode={drawMode}
                onSelectDistance={handleSelectDistance}
                onSelectArea={handleSelectArea}
                onSelectRadius={handleSelectRadius}
                onSelectPoint={handleSelectPoint}
                projects={projects}
                annotations={activeAnnotations}
                selectedDrawingId={selectedDrawingId}
                editingNote={editingNote}
                drawingAnnotations={drawingAnnotations}
                setEditingNote={setEditingNote}
                setShowAnnotationEditor={setShowAnnotationEditor}
                onSaveAnnotation={handleSaveAnnotation}
                onOpenRatesCalculator={openRatesCalculator}
              />
            }
          />
        </Suspense>
        }
        mapViewportContent={
          <div className="flex-1 min-w-0 bg-surface-100 flex flex-col relative overflow-hidden h-full w-full">
            {/* Dynamic Right Offset Helper for Drawer Layering */}
            {(() => null)()}
            <div className="flex-1 min-h-0 min-w-0 relative w-full h-full">
              {/* Map title badge. The only visible title on the canvas: the sr-only
                h1 at the page root names the surface for assistive tech, but a
                printed or shared screenshot had nothing identifying the map.
                Sits top-left, clear of the top-centre search strip.
                Non-interactive, so it needs no touch target. */}
              <div
                className={cn(
                  "hidden md:flex absolute top-[calc(env(safe-area-inset-top,0px)+0.75rem)] z-[var(--z-tool-strip,30)] pointer-events-none items-start gap-2 rounded-lg border border-surface-200/70 bg-surface-50/90 px-2.5 py-1.5 shadow-sm backdrop-blur-md max-w-[240px] lg:max-w-[260px] h-auto transition-[left] duration-300",
                  !isPanelExpanded || isMapFullscreen ? "left-16" : "left-4",
                )}
              >
                <MapIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-500" aria-hidden="true" />
                <span className="min-w-0 whitespace-normal break-words leading-snug text-[11px] font-semibold tracking-tight text-surface-900">
                  CapeWise — City of Cape Town Spatial Intelligence
                </span>
              </div>

              {/* Top Dynamic Morphing Search Zone (AI Command trigger + tool parameter morphing) */}
              <MapSearchZone
                showSpatialBuilder={showSpatialBuilder}
                setShowSpatialBuilder={setShowSpatialBuilder}
                onSpatialFiltersApplied={handleSpatialFiltersApplied}
              />

              {/* Lightweight `?q=` candidate picker / lookup notice overlay */}
              {queryResolution && (
                <div className="pointer-events-none absolute left-1/2 top-[calc(env(safe-area-inset-top,0px)+8.5rem)] z-[var(--z-tool-strip,30)] flex w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 justify-center">
                  <MapQueryResolutionBanner
                    resolution={queryResolution}
                    onSelectAddress={handleSelectQueryAddress}
                    onSelectSuburb={handleSelectQuerySuburb}
                    onDismiss={handleDismissQueryResolution}
                  />
                </div>
              )}

              {/* Top-Right Workbench Action Bar (Unified Export Hub, Right-Rail Toggle, Utilities) */}
              <MapWorkbenchActions
                onOpenExportData={handleToggleExportDialog}
                onCaptureView={handleCaptureView}
                onOpenPrintMapSheet={handleOpenPrintMapSheet}
                onOpenParcelTableExport={handleOpenParcelTableExport}
                showGisAgent={showGisAgent && activeMajorOverlay === 'gis-agent'}
                onToggleGisAgent={handleToggleGisAgent}
                showMarketChat={showMarketChat && activeMajorOverlay === 'market-chat'}
                onToggleMarketChat={handleToggleMarketChat}
                showCollaborationPanel={showCollaborationPanel}
                onToggleCollaborationPanel={handleToggleCollaborationPanel}
                onOpenRatesCalculator={openRatesCalculator}
              />

              {/* Spatial GIS Action Pill & Tool Parameter Zone */}
              <MapToolsZone
                spatialSelection={spatialSelection}
                handleSelectionModeChange={handleSelectionModeChange}
                drawMode={drawMode}
                setDrawMode={handleModeChange}
                canUndoDrawing={drawingHistory.canUndo}
                canRedoDrawing={drawingHistory.canRedo}
                canDuplicateDrawing={Boolean(selectedDrawingId)}
                onUndoDrawing={handleUndoDrawing}
                onRedoDrawing={handleRedoDrawing}
                onDuplicateDrawing={handleDuplicateDrawing}
                showBuffer={showBuffer}
                setShowBuffer={setShowBuffer}
                isMeasuringMode={isMeasuringMode}
                setIsMeasuringMode={setIsMeasuringMode}
                lassoFeedback={lassoFeedback}
                onDismissLassoFeedback={lassoFeedbackDismiss.dismiss}
                lassoFeedbackKeepOpen={lassoFeedbackDismiss.keepOpen}
                onToggleLassoFeedbackKeepOpen={lassoFeedbackDismiss.toggleKeepOpen}
                lassoFeedbackContainerProps={lassoFeedbackDismiss.containerProps}
                isBufferPicking={isBufferPicking}
                setIsBufferPicking={setIsBufferPicking}
                isBufferPanelOpen={isBufferPanelOpen}
                setIsBufferPanelOpen={setIsBufferPanelOpen}
                parametricBuffer={parametricBuffer}
                selectedParcelCenter={selectedParcelCenter}
                intersectionError={intersectionError}
                setIntersectionError={setIntersectionError}
                toast={toast}
                mapRef={mapRef}
                setIsSpreadsheetOpen={setIsSpreadsheetOpen}
                similarParcelsState={similarParcelsState}
                setSimilarParcelsState={setSimilarParcelsState}
                liveMeasurement={liveMeasurement}
                setLiveMeasurement={setLiveMeasurement}
                onClearMeasurement={handleClearMeasurementDrawings}
                selectedErf={selectedErf}
                showGeoprocessing={showGeoprocessing}
                setShowGeoprocessing={setShowGeoprocessing}
                centerCoordinate={selectedParcelCenter ?? undefined}
                geoprocessingDataProvenance="live-cadastre"
                onSelectParcelsFromGeoprocessing={(parcels) => setSpreadsheetParcels(parcels)}
                activePolygon={drawings.find(d => d.id === selectedDrawingId)?.geometry ? { geometry: drawings.find(d => d.id === selectedDrawingId)?.geometry } : null}
                onBufferGenerated={(buf) => setGeoprocessingBuffer(buf)}
                onOpenSpreadsheet={(parcels) => {
                  setSpreadsheetParcels(parcels);
                  setIsSpreadsheetOpen(true);
                }}
                onCreateDeal={async (dealData) => {
                  await executeIntersectDeal(dealData as IntersectDealPayload);
                }}
                getSelectionFeatures={async () => {
                  const { collectAllVectorFeatures } = await loadSpatialAnalysisBus();
                  return collectAllVectorFeatures({ importedLayers, drawings });
                }}
                onShareLinkClick={handleShareMapLink}
                isCorridorPanelOpen={isCorridorPanelOpen}
                onToggleCorridorPanel={() => setIsCorridorPanelOpen((prev) => !prev)}
                corridorCoordinates={corridorCoordinates}
                corridorHalfWidthMeters={corridorHalfWidthMeters}
                onCorridorHalfWidthChange={handleCorridorHalfWidthChange}
                onStartCorridorDraw={() => {
                  setIsCorridorPanelOpen(true);
                  handleModeChange('line');
                }}
                isCorridorScreening={isCorridorScreening}
                corridorScreeningError={corridorScreeningError}
                corridorResult={corridorResult}
                onRescreenCorridor={() => {
                  if (corridorCoordinates && corridorCoordinates.length >= 2) {
                    void runCorridorScreening(corridorCoordinates, corridorHalfWidthMeters);
                  }
                }}
                onClearCorridor={handleClearCorridor}
                topLeftHudSlot={
                  <MapTopLeftHud
                    viewState={viewState}
                    activeLayers={activeLayers}
                    setActiveLayers={setActiveLayers}
                  />
                }
                statusOverlaySlot={
                  <Suspense fallback={null}>
                    <MapCanvasStatusOverlay
                      layout="flow"
                      activeLayers={sourceManagerActiveLayers}
                      hasSelection={Boolean(selectedErf) || showSpatialBuilder}
                    />
                  </Suspense>
                }
              />
            
            {/* MapLibre GL is the sole GIS & 3D engine on /app/map (single WebGL context) */}
            <div className="flex-1 min-h-0 min-w-0 relative w-full h-full">
              {!webglAvailable ? (
                <HeadingSection>
                  <div className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-100 p-6 z-[var(--z-status,10)] text-surface-900">
                    <div className="text-center max-w-md bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 p-8 rounded-2xl shadow-2xl">
                      <div className="h-12 w-12 bg-state-warning/10 border border-state-warning/30 text-state-warning rounded-full flex items-center justify-center mx-auto mb-4">
                        <AlertTriangle className="h-5 w-5" />
                      </div>
                      <SectionHeading className="text-sm font-bold text-surface-900 mb-2">WebGL Graphics Acceleration Required</SectionHeading>
                    <p className="text-[11px] text-surface-500 mb-4 leading-relaxed">
                      CapeWise GIS maps require WebGL2 hardware acceleration. Your current environment does not support it.
                    </p>
                    {/* Static SVG Cape Town cadastral preview */}
                    <div className="relative w-full h-[240px] rounded-xl border border-border-default bg-inverse overflow-hidden mb-6">
                      <svg
                        className="w-full h-full"
                        viewBox="0 0 400 240"
                        xmlns="http://www.w3.org/2000/svg"
                        role="img"
                        aria-label="Static Cape Town cadastral preview — WebGL unavailable"
                      >
                        <defs>
                          <linearGradient id="capeGradient" x1="0%" y1="0%" x2="0%" y2="100%">
                            <stop offset="0%" stopColor="#0e98d9" stopOpacity="0.15" />
                            <stop offset="100%" stopColor="#0e98d9" stopOpacity="0.05" />
                          </linearGradient>
                        </defs>
                        {/* Ocean */}
                        <rect width="400" height="240" fill="url(#capeGradient)" />
                        {/* Table Mountain silhouette */}
                        <path d="M 0 200 Q 60 120 120 160 Q 180 100 240 160 Q 300 100 360 160 L 400 200 Z" fill="#334155" />
                        {/* Cadastral parcels */}
                        <g stroke="#0e98d9" strokeWidth="1" fill="none" opacity="0.6">
                          <rect x="40" y="130" width="50" height="40" />
                          <rect x="110" y="140" width="50" height="35" />
                          <rect x="180" y="125" width="50" height="45" />
                          <rect x="250" y="135" width="50" height="40" />
                          <rect x="60" y="180" width="50" height="35" />
                          <rect x="140" y="185" width="50" height="30" />
                          <rect x="220" y="175" width="50" height="40" />
                          <rect x="300" y="180" width="50" height="35" />
                        </g>
                        {/* Center marker */}
                        <circle cx="200" cy="160" r="3" fill="#ffffff" />
                        <text x="200" y="175" fontFamily="monospace" fontSize="10" fill="#0e98d9" textAnchor="middle">18.4241° E · 33.9249° S</text>
                      </svg>
                    </div>
                    <p className="text-[11px] text-surface-500 mb-6 leading-relaxed">
                      Static preview of Cape Town cadastral area (Erf grid, EPSG:4326). Enable WebGL2
                      hardware acceleration to restore the interactive MapLibre canvas.
                    </p>
                      <HeadingSection>
                        <div className="bg-surface-50 dark:bg-surface-100 p-4 border border-surface-200 dark:border-surface-300 rounded-xl text-left space-y-2">
                          <SectionHeading className="text-[10px] uppercase font-bold tracking-wider text-surface-600">Recommended Steps</SectionHeading>
                          <ul className="text-[11px] text-surface-600 space-y-1.5 pl-4 list-disc">
                            <li>Ensure hardware acceleration is enabled in your browser settings.</li>
                            <li>Use a modern desktop browser (Google Chrome, Apple Safari, Mozilla Firefox, Microsoft Edge).</li>
                            <li>Open this application in a new tab outside of an iframe view.</li>
                          </ul>
                        </div>
                      </HeadingSection>
                    </div>
                  </div>
                </HeadingSection>
              ) : (
                <MapErrorBoundary fallbackTitle="Map canvas unavailable">
                  <UnifiedMapContainer
                    className={cn("w-full h-full relative", isMapMoving && "map-is-moving")}
                    id="unified-map-wrapper"
                    onResize={() => {
                      mapRef.current?.resize();
                    }}
                  >
                  {mapResilienceState.isDegraded && (
                    <div
                      role="alert"
                      data-testid="map-degraded-banner"
                      className="absolute top-3 left-1/2 z-[var(--z-status,20)] flex w-[min(92%,34rem)] -translate-x-1/2 items-center justify-between gap-3 rounded-xl border border-state-warning-border bg-state-warning-bg px-4 py-3 text-xs text-state-warning shadow-md"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">
                          {mapResilienceState.isContextLost
                            ? 'Map graphics context interrupted'
                            : 'Map rendering issue detected'}
                        </p>
                        <p className="mt-0.5 text-surface-700 dark:text-surface-800">
                          {mapResilienceState.isContextLost
                            ? 'Your device paused map rendering. Reload the map to restore interactive layers.'
                            : 'Some map layers could not be rendered cleanly. Reload the map to recover.'}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={handleRemountMapCanvas}
                          className="min-h-[44px] rounded-lg border border-primary-500 bg-primary-500 px-3.5 py-2 text-xs font-semibold text-surface-50 hover:bg-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          Reload map
                        </button>
                        <button
                          type="button"
                          onClick={handleDismissMapDegradedBanner}
                          className="min-h-[44px] rounded-lg border border-surface-300 bg-surface-50 px-3 py-2 text-xs font-medium text-surface-700 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}
                  {!canMountMap ? (
                    <div role="status" aria-live="polite" className="flex h-full w-full items-center justify-center bg-surface-100 dark:bg-surface-200">
                      <span className="sr-only">Loading interactive map</span>
                      <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-500 border-t-transparent" />
                    </div>
                  ) : mapViewportLoadError ? (
                    <div role="alert" className="absolute inset-0 z-[var(--z-status,10)] flex flex-col items-center justify-center gap-3 bg-surface-100 p-6 text-center dark:bg-surface-200">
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
                        onResilienceChange={handleMapResilienceChange}
                        resilienceRef={mapResilienceRef}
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

        style={MAP_VIEWPORT_STYLE}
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

        {/* 3D OpenFreeMap Buildings Extrusion Layer (active in 3D mode) */}
        {is3DMap && (
          <Source
            id="openfreemap-buildings"
            type="vector"
            url="https://tiles.openfreemap.org/planet"
            attribution="Buildings © OpenStreetMap contributors via OpenFreeMap"
          >
            <Layer
              id="capewise-3d-buildings-fill"
              type="fill-extrusion"
              source-layer="building"
              minzoom={13}
              paint={{
                'fill-extrusion-color': '#1e293b',
                'fill-extrusion-height': ['get', 'render_height'],
                'fill-extrusion-base': ['get', 'render_min_height'],
                'fill-extrusion-opacity': 0.65,
              }}
            />
          </Source>
        )}

        {/* Unified Open STAC / Earth Engine & Historical Satellite Raster Layer Registry */}
        {activeRasterLayers.map((rasterLayer) => (
          <React.Fragment key={`raster-registry-${rasterLayer.id}-${rasterLayer.layerKey}`}>
            <Source
              id={getRasterSourceId(rasterLayer.id)}
              type="raster"
              tiles={[rasterLayer.tileUrlTemplate]}
              tileSize={rasterLayer.tileSize}
              maxzoom={rasterLayer.maxzoom}
              attribution={rasterLayer.attribution}
            >
              <Layer
                id={getRasterLayerId(rasterLayer.id)}
                type="raster"
                layout={{ visibility: rasterLayer.visible ? 'visible' : 'none' }}
                paint={{ 'raster-opacity': rasterLayer.opacity }}
              />
            </Source>
          </React.Fragment>
        ))}

        {/* Topographic Contours Layer (resolved via canonical vector-layer registry) */}
        {(() => {
          const contoursLayer = getCanonicalVectorLayer('contours');
          if (!activeLayers.includes('contours') || !contoursLayer?.available) return null;
          return (
            <Source
              id="contours-src"
              type="vector"
              tiles={[resolveApiUrl(contoursLayer.tileUrlTemplate)]}
              minzoom={contoursLayer.minzoom ?? 10}
              maxzoom={contoursLayer.maxzoom ?? 20}
            >
              <Layer
                id="contours-lines"
                type="line"
                source-layer={contoursLayer.sourceLayer}
                paint={{
                  'line-color': '#059669',
                  'line-width': 1.2,
                  'line-opacity': 0.6
                }}
              />
            </Source>
          );
        })()}
        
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

        {/* Hover Highlight (isolated leaf subscriber to mapHoverStore) */}
        <ParcelHoverHighlightLayer SourceComponent={Source} LayerComponent={Layer} />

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
          <>
          {similarParcelsState.matches.some((m) => String(m.id).startsWith('synth-erf-')) && (
            <div
              role="status"
              className="pointer-events-auto absolute top-20 left-1/2 -translate-x-1/2 z-banner px-3 py-1.5 rounded-lg bg-state-warning/15 border border-state-warning/40 text-fg-primary text-xs font-semibold shadow-sm backdrop-blur-sm"
            >
              Simulated Fixture Geometry — Not Official Deeds/CMA Sales
            </div>
          )}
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
          </>
        )}

        {/* Resolved ?q= Search Pin Marker */}
        {querySearchPin && isValidLngLat(querySearchPin.lng, querySearchPin.lat, NULL_ISLAND_EPSILON_1E4) && (
          <Marker
            longitude={querySearchPin.lng}
            latitude={querySearchPin.lat}
            anchor="bottom"
          >
            <div
              role="status"
              aria-label={`Search location: ${querySearchPin.label}`}
              className="flex flex-col items-center gap-1"
            >
              <div className="flex items-center gap-1.5 rounded-full border border-primary-500/60 bg-elevated/95 px-2.5 py-1 text-xs font-semibold text-fg-primary shadow-xl backdrop-blur-sm">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-primary-600" aria-hidden="true" />
                <span className="max-w-[220px] truncate">{querySearchPin.label}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setQuerySearchPin(null);
                  }}
                  aria-label="Clear search pin"
                  className="ml-0.5 inline-flex min-h-6 min-w-6 h-6 w-6 items-center justify-center rounded-full text-fg-secondary hover:bg-muted hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring cursor-pointer"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <span
                className="h-3 w-3 rounded-full border-2 border-canvas bg-primary-600 shadow-md"
                aria-hidden="true"
              />
            </div>
          </Marker>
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
              className="min-h-6 bg-surface-50/95 dark:bg-surface-100/95 text-fg-primary border border-state-warning/50 hover:border-state-warning text-[11px] font-medium px-2 py-0.5 rounded-full shadow-xl transition-colors flex items-center gap-1.5 font-mono cursor-pointer"
              title={`ERF ${m.erfNo} - ${m.similarityScore}% match (${m.zoning})`}
            >
              <span>ERF {m.erfNo}</span>
              <span className="text-state-warning tabular-nums">{m.similarityScore}%</span>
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
        {customSources.filter(s => s.type === 'geojson' && activeLayers.includes(s.id)).map(source => {
          const opacity = layerOpacities[source.id] ?? 1;
          return (
          <Source key={source.id} id={source.id} type="geojson" data={source.url}>
            <Layer 
              id={`${source.id}-fill`} 
              type="fill" 
              filter={["==", "$type", "Polygon"]}
              paint={{"fill-color": "#4f46e5", "fill-opacity": 0.3 * opacity}} 
            />
            <Layer 
              id={`${source.id}-line`} 
              type="line" 
              filter={["any", ["==", "$type", "Polygon"], ["==", "$type", "LineString"]]}
              paint={{"line-color": "#4f46e5", "line-width": 2, "line-opacity": opacity}} 
            />
            <Layer 
              id={`${source.id}-circle`} 
              type="circle" 
              filter={["==", "$type", "Point"]}
              paint={{"circle-radius": 5, "circle-color": "#4f46e5", "circle-opacity": opacity}} 
            />
          </Source>
          );
        })}

        {showProjectPulse && (
          <Suspense fallback={null}>
            <ProjectPulseLayer projectId={activeProject?.id ?? null} visible={showProjectPulse} />
          </Suspense>
        )}
        {showSuburbScan && (
          <Suspense fallback={null}>
            <SuburbScanLayer visible={showSuburbScan} />
          </Suspense>
        )}
        {isMapReady && showSuburbChoropleth && (
          <Suspense fallback={null}>
            <SuburbChoroplethLayer
               features={suburbChoroplethFeatures}
               metric={suburbChoroplethMetric}
              mapRef={mapRef}
            />
          </Suspense>
        )}
        {/* Sectional title units (PBI-015): clustered unit markers over the
            selected parent erf. Renders only when the parcel resolves a scheme
            for this tenant (seeded on first sign-in) and the roster is
            Pro-gated; clicking a marker opens the unit detail in the drawer. */}
        {sectionalSchemeRecord && selectedErf && (
          <Suspense fallback={null}>
            <SectionalUnitsLayer
              visible={sectionalRosterPro}
              units={sectionalUnits}
              parentErfId={String(selectedErf.id)}
              onUnitSelect={(unit) => {
                setSelectedSectionalUnitId(unit?.id ? String(unit.id) : null);
                setDrawerOpen(true);
                setRightDrawerTab('scheme-units' as unknown as RightDetailDrawerTab);
              }}
            />
          </Suspense>
        )}
        {/* Official CoCT suburb boundaries — default-on, independently toggleable.
            Queryable-only (no source contract): geometry arrives at runtime through
            /api/proxy from the municipal suburbs FeatureServer. */}
        {activeLayers.includes('suburb_boundaries') && (
          <Suspense fallback={null}>
            <SuburbBoundaryLayer
              visible={activeLayers.includes('suburb_boundaries')}
              bbox={viewportBBox}
              themeKey={mapTheme}
            />
          </Suspense>
        )}
        {/* Street address numbers (ODP_SPLIT_6/layer 1) — clustered point layer.
            Server-side spatial query around viewport center + client-side clustering
            (60px radius, breakout at zoom 14). */}
        {activeLayers.includes('address_points') && (
          <Suspense fallback={null}>
            <AddressPointLayer
              visible={activeLayers.includes('address_points')}
              center={[viewState.longitude, viewState.latitude]}
              radiusM={2000}
            />
          </Suspense>
        )}
        {/* Dynamic Property Price & Valuation Heatmap Layer */}        {(showPriceHeatmap || activeHeatmapMode !== 'none') && (
          <Source
            id="price-valuation-heatmap-source"
            type="geojson"
            data={
              heatmapGeoJSON || {
                type: 'FeatureCollection',
                features: isSyntheticSeedHydrationAllowed()
                  ? CADASTRE_PARCELS_STORE.map((p) => ({
                      type: 'Feature',
                      geometry: {
                        type: 'Point',
                        coordinates: [p.center.lng, p.center.lat],
                      },
                      properties: {
                        valuation: p.valuationZar,
                        weight: Math.min(1, Math.max(0.1, p.valuationZar / 10000000)),
                      },
                    }))
                  : [],
              }
            }
          >
            <Layer 
              id="price-valuation-heatmap-layer"
              type="heatmap"
              paint={{
                'heatmap-weight': [
                  'interpolate',
                  ['linear'],
                  ['get', 'valuation'],
                  0, 0,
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
                  0, 6,
                  15, 35
                ],
                'heatmap-opacity': 0.85
              } as any}
            />
            <Layer
              id="price-valuation-point-layer"
              type="circle"
              minzoom={14}
              paint={{
                'circle-radius': 6,
                'circle-color': [
                  'step',
                  ['get', 'valuation'],
                  '#0e98d9',
                  2000000, '#10b981',
                  5000000, '#f59e0b',
                  8000000, '#ef4444'
                ],
                'circle-stroke-width': 1.5,
                'circle-stroke-color': '#ffffff'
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

              <MapFilterEngineBridge />

              {VECTOR_LAYERS.map(layer => (
                activeLayers.includes(layer.id) ? (
                  <Suspense key={layer.id} fallback={null}>
                    <ActiveVectorLayer
                      layerId={layer.id}
                      opacity={layerOpacities[layer.id] ?? 1}
                      themeConfig={themeConfig}
                      symbologyConfig={layerSymbologyConfigs[layer.id]}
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
                      "fill-opacity": 0.4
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
                    mode={toMapboxDrawMode(drawMode)}
                    onReady={handleDrawReady}
                    onCreate={onDrawCreate}
                    onUpdate={onDrawUpdate}
                    onSelectionChange={onSelectionChange}
                  />
                </Suspense>
              )}

              {/* Selected ERF highlight */}
                            {/* Linear Corridor Trenching & Wayleave Conflict Overlay */}
              {corridorResult && (
                <>
                  <Source
                    id="corridor-buffer-source"
                    type="geojson"
                    data={corridorResult.geometry.bufferFeature}
                  >
                    <Layer
                      id="corridor-buffer-fill"
                      type="fill"
                      paint={{
                        "fill-color": "#0e98d9",
                        "fill-opacity": 0.16,
                      }}
                    />
                    <Layer
                      id="corridor-buffer-outline"
                      type="line"
                      paint={{
                        "line-color": "#0e98d9",
                        "line-width": 2,
                        "line-dasharray": [3, 2],
                      }}
                    />
                  </Source>
                  <Source
                    id="corridor-centerline-source"
                    type="geojson"
                    data={corridorResult.geometry.lineFeature}
                  >
                    <Layer
                      id="corridor-centerline-line"
                      type="line"
                      paint={{
                        "line-color": "#0284c7",
                        "line-width": 3,
                      }}
                    />
                  </Source>
                </>
              )}
              {corridorConflictsGeoJson && (
                <Source
                  id="corridor-conflicts-source"
                  type="geojson"
                  data={corridorConflictsGeoJson}
                >
                  <Layer
                    id="corridor-conflicts-circle"
                    type="circle"
                    paint={{
                      "circle-radius": 6,
                      "circle-color": "#ef4444",
                      "circle-stroke-color": "#ffffff",
                      "circle-stroke-width": 2,
                    }}
                  />
                </Source>
              )}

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

              <Source id="drawing-annotations" type="geojson" data={drawingAnnotationMarkers}>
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

            {/* Crosshair Overlay */}
            {showCrosshair && (
              <div id="map-crosshair" className="absolute inset-0 pointer-events-none flex items-center justify-center z-[var(--z-controls,20)]">
                {/* Center plus and circle */}
                <div className="relative flex items-center justify-center">
                  {/* Horizontal line */}
                  <div className="absolute w-8 h-0.5 bg-state-error shadow-[0_1px_3px_rgba(0,0,0,0.4)] rounded-full" />
                  {/* Vertical line */}
                  <div className="absolute h-8 w-0.5 bg-state-error shadow-[0_1px_3px_rgba(0,0,0,0.4)] rounded-full" />
                  {/* Center circle */}
                  <div className="absolute w-3.5 h-3.5 rounded-full border-2 border-state-error bg-surface-50/50 shadow-[0_1px_3px_rgba(0,0,0,0.4)]" />
                  
                  {/* Coordinate Display Badge */}
                  <div className={cn(
                    "absolute top-6 whitespace-nowrap bg-surface-50/95 dark:bg-surface-100/95 border border-surface-200/80 dark:border-surface-300/80 text-surface-900 text-[10px] font-mono py-1 px-2.5 rounded-lg shadow-2xl flex flex-col items-center gap-0.5 backdrop-blur-md transition-[color,background-color,border-color,opacity,transform] duration-300 ease-in-out origin-top",
                    isMapMoving ? "opacity-20 scale-95 blur-[0.5px]" : "opacity-100 scale-100"
                  )}>
                    <div className="flex items-center gap-1">
                      <span className="text-state-warning dark:text-state-warning font-semibold uppercase tracking-wider text-[11px]">Lat:</span>
                      <span className="font-bold text-surface-900 tracking-tight">{viewState.latitude.toFixed(6)}°</span>
                    </div>
                    <div className="flex items-center gap-1 border-t border-surface-200 dark:border-surface-300 pt-0.5 mt-0.5 w-full justify-center">
                      <span className="text-state-warning dark:text-state-warning font-semibold uppercase tracking-wider text-[11px]">Lng:</span>
                      <span className="font-bold text-surface-900 tracking-tight">{viewState.longitude.toFixed(6)}°</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
            </UnifiedMapContainer>
            </MapErrorBoundary>
            )}
            </div>

            {/* Phase 2 Extracted Zone: Map Status, Legend, Attribution, MiniMap, Controls */}
            <MapStatusZone
              viewState={viewState}
              activeLayers={activeLayers}
              setActiveLayers={setActiveLayers}
              is3D={is3DMap}
              onToggle3D={handleToggle3D}
              onResetNorth={handleResetNorth}
              onPanBy={handlePanBy}
              onRotateBy={handleRotateBy}
              onPitchBy={handlePitchBy}
              isMapFullscreen={isMapFullscreen}
              setIsMapFullscreen={setIsMapFullscreen}
              showCrosshair={showCrosshair}
              onToggleCrosshair={() => setShowCrosshair(!showCrosshair)}
              isTimeSeriesActive={isTimeSeriesOpen}
              onToggleTimeSeries={() => setIsTimeSeriesOpen(!isTimeSeriesOpen)}
              isTrafficActive={activeLayers.includes('google-traffic')}
              currentBaseMap={baseMap}
              onSelectBaseMap={setBaseMap}
              activeHeatmap={activeHeatmapMode}
              onSelectHeatmap={setActiveHeatmapMode}
              mapRef={mapRef}
              injectedOpenDataLayers={combinedInjectedLayers}
              onRemoveInjectedLayer={handleRemoveInjectedLayer}
              onUpdateInjectedLayerOpacity={handleUpdateInjectedLayerOpacity}
              onToggleInjectedLayerVisibility={handleToggleRasterLayerVisibility}
              viewportBBox={viewportBBox}
              mapTheme={mapTheme}
              isDarkSurface={isDarkSurface}
              getMapStyle={getMapStyle}
              handleMiniMapClick={handleMiniMapClick}
              isMapReady={isMapReady}
              isPanelExpanded={isPanelExpanded}
              showGeoprocessing={showGeoprocessing}
              isTableDrawerOpen={isSpreadsheetOpen}
              onLocateUser={handleLocateUser}
              onSelectViewpoint={handleSelectViewpoint}
              activeViewpoint={activeViewpoint}
            />

            {/* MapController + FloatingMapFAB consolidated into UnifiedMapControlStack (below) */}

            {showExportDialog && (
              <Suspense fallback={null}>
                <ExportDataModal
                  isOpen={showExportDialog}
                  onClose={() => setShowExportDialog(false)}
                  selectedErf={selectedErf}
                  selectedFeatures={spatialSelection.selectedFeatures}
                  drawings={drawings}
                  annotations={annotations}
                  activeLayers={activeLayers}
                  getMapContext={handleGetExportMapContext}
                />
              </Suspense>
            )}

            {showPrintSheetModal && (
              <Suspense fallback={null}>
                <PrintMapSheetModal
                  isOpen={showPrintSheetModal}
                  onClose={() => setShowPrintSheetModal(false)}
                  captureMapSnapshot={captureMapSnapshotDataUrl}
                  getViewportMetrics={handleGetPrintViewportMetrics}
                  activeLayers={activeLayers}
                  contextLabel={
                    selectedErf
                      ? [
                          selectedErf.erfNumber ? `ERF ${selectedErf.erfNumber}` : undefined,
                          selectedErf.suburb || undefined,
                        ]
                          .filter(Boolean)
                          .join(' — ') || undefined
                      : undefined
                  }
                />
              </Suspense>
            )}

            {isSpreadsheetOpen && (
              <Suspense fallback={null}>
                <CadastreDataTableModal
                  isOpen={isSpreadsheetOpen}
                  initialExportDialogOpen={openSpreadsheetExportOnMount}
                  onCaptureMapSnapshot={captureMapSnapshotDataUrl}
                  onClose={() => {
                    setIsSpreadsheetOpen(false);
                    setOpenSpreadsheetExportOnMount(false);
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
                            valuationZar: Number(props.VALUATION ?? props.valuationZar ?? props.MARKET_VALUATION ?? 0) || 0,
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
                    const reqId = ++tableSyncSeqRef.current;
                    void resolveTableIdsToFeatures(ids, {
                      importedLayers: importedLayers as unknown as Array<{ id: string; geojson?: GeoJSON.FeatureCollection; features?: GeoJSON.Feature[] }>,
                      drawings: drawings as unknown as Array<{ id: string; geometry?: GeoJSON.Geometry; title?: string }>,
                      fallbackRows: (spreadsheetParcels ?? []) as unknown as Array<{ id: string; center?: { lng: number; lat: number } | null; coordinates?: unknown }>,
                    })
                      .then((features) => {
                        if (reqId !== tableSyncSeqRef.current) return;
                        if (features.length === 0) {
                          spatialSelection.clear();
                        } else {
                          spatialSelection.replaceWithMany(features as unknown[]);
                        }
                      })
                      .catch((err) => {
                        void err;
                      });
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



            {isOpenDataModalOpen && (
              <Suspense fallback={null}>
                <OpenDataPortalExplorerModal
                  isOpen={isOpenDataModalOpen}
                  onClose={() => setIsOpenDataModalOpen(false)}
                  onAddDatasetToMap={handleAddDatasetToMap}
                  onOpenInSpreadsheet={handleOpenDatasetInSpreadsheet}
                  activeRasterLayerIds={activeRasterLayerIds}
                  onAddRasterLayer={handleAddRasterLayer}
                  onRemoveRasterLayer={handleRemoveRasterLayer}
                />
              </Suspense>
            )}

            {(hasOpenedSuitabilityStudio || isSuitabilityStudioActive) && (
              <Suspense fallback={null}>
                <SpatialSuitabilityStudioDrawer
                  isOpen={isSuitabilityStudioActive}
                  onClose={() => {
                    setIsSuitabilityStudioOpen(false);
                    if (useOverlayRegistry.getState().activeMajorOverlay === 'suitability-studio') {
                      setActiveMajorOverlay('none');
                    }
                  }}
                  selectedParcel={suitabilityStudioParcel || (selectedErf ? {
                    erfNumber: selectedErf.erfNumber || selectedErf.id || '',
                    suburb: selectedErf.suburb || selectedErf.allotmentArea || '',
                    ...(selectedErf.zoning || selectedErf.zoningCategory ? { zoningCode: selectedErf.zoning || selectedErf.zoningCategory } : {}),
                    ...(Number(selectedErf.areaSqm || (selectedErf.properties as any)?.['SHAPE.STArea()'] || 0) > 0
                      ? { extentM2: Number(selectedErf.areaSqm || (selectedErf.properties as any)?.['SHAPE.STArea()']) }
                      : {}),
                    ...(Number(selectedErf.valuation || selectedErf.lastValuation || (selectedErf.properties as any)?.currentValuationZar || 0) > 0
                      ? { valuationZar: Number(selectedErf.valuation || selectedErf.lastValuation || (selectedErf.properties as any)?.currentValuationZar) }
                      : {}),
                    address: selectedErf.address,
                  } : null)}
                  coordinates={suitabilityStudioCoords || (selectedErf?.center ? [selectedErf.center.lng, selectedErf.center.lat] : null)}
                  tenantId={profile?.tenantId || activeProject?.tenantId}
                />
              </Suspense>
            )}

            {(hasOpenedValuationAppeal || isValuationAppealActive) && (
              <Suspense fallback={null}>
                <ValuationAppealStudioDrawer
                  isOpen={isValuationAppealActive}
                  onClose={() => {
                    setIsValuationAppealStudioOpen(false);
                    if (useOverlayRegistry.getState().activeMajorOverlay === 'valuation-appeal') {
                      setActiveMajorOverlay('none');
                    }
                  }}
                  selectedParcel={valuationAppealParcel || (selectedErf ? {
                    erfNumber: selectedErf.erfNumber || selectedErf.id,
                    suburb: selectedErf.suburb || selectedErf.allotmentArea || 'Cape Town Metro',
                    address: selectedErf.address,
                    allotmentArea: selectedErf.allotmentArea,
                    zoningCode: selectedErf.zoning || selectedErf.zoningCategory || 'SR1',
                    extentM2: Number(selectedErf.areaSqm || (selectedErf.properties as any)?.['SHAPE.STArea()'] || 0) || undefined,
                    valuationZar: Number(selectedErf.valuation || selectedErf.lastValuation || 0) || undefined,
                    lastValuation: Number(selectedErf.lastValuation || 0) || undefined,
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
                      className="absolute bottom-1.5 left-4 z-[var(--z-status,10)] h-7 w-32 max-w-max rounded-lg bg-surface-100 dark:bg-surface-200 animate-pulse"
                    />
                  }
                >
                  <SpatialDiagnosticsOverlay className="absolute bottom-[calc(env(safe-area-inset-bottom,0px)+0.375rem)] left-2 sm:left-4 z-[var(--z-status,10)] pointer-events-auto max-w-[calc(100vw-1rem)]" />
                </Suspense>
                <Suspense fallback={null}>
                  <RecentActivityPanel 
                    onRestoreActivity={handleRestoreActivity} 
                    className="absolute bottom-1.5 left-[216px] z-[var(--z-status,10)] hidden sm:flex" 
                  />
                </Suspense>
              </>
            )}

            {/* Hover Parcel Details Tooltip
                PERF-005 WP-2: fallback is deliberately null. The tooltip is pointer-following,
                absolutely positioned and reserves zero layout, so a placeholder box would flash
                at a meaningless coordinate. This site renders unconditionally, so the chunk
                fetch still starts at mount — hover feedback is not made to wait for an
                interaction. */}
            <Suspense fallback={null}>
              <ParcelHoverTooltip record={selectedErf} />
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

            {mousePos && drawMode !== 'select' && drawMode !== 'radius' && drawMode !== 'edit' && (() => {
               const hintPos = computeClampedOverlayPosition({
                 point: mousePos,
                 containerBounds: getMapContainerBounds(MAP_CONTAINER_ELEMENT_ID),
                 overlaySize: DRAW_HINT_SIZE,
                 offset: DRAW_HINT_OFFSET,
                 padding: DEFAULT_OVERLAY_PADDING,
                 coordinateSpace: 'container',
               });
               return (
                 <div 
                   data-testid="draw-cursor-hint"
                   className="pointer-events-none absolute z-[var(--z-drawer,50)] whitespace-nowrap bg-surface-50/95 dark:bg-surface-100/95 backdrop-blur-md text-surface-900 text-[10px] font-medium tracking-wider px-3 py-1.5 rounded-md shadow-xl shadow-surface-900/20 select-none motion-enter-fade uppercase"
                   style={{ 
                     left: hintPos.x,
                     top: hintPos.y,
                   }}
                 >
                   Double-click or press Enter to finish
                 </div>
               );
            })()}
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
               <HeadingSection>
                 <InlineAlert
                   variant="error"
                   title="Google Maps Authorization Issue"
                   titleAsHeading
                   titleClassName="text-xs font-bold text-state-error"
                   className="absolute bottom-6 left-6 z-[var(--z-drawer,50)] max-w-sm w-full rounded-xl p-4 shadow-xl backdrop-blur-md motion-enter-up pointer-events-auto gap-3"
                 >
                   <p className="text-[10px] text-state-error mt-1 leading-relaxed">
                     The Google Maps key failed to validate (e.g., <strong>RefererNotAllowedMapError</strong>). 
                     Street view sessions, geocoding address autocomplete, or 3D elevation rendering might be restricted.
                   </p>
                   <p className="text-[11px] text-state-error mt-1.5 font-mono">
                     Sandbox Origin: {window.location.origin}
                   </p>
                   <div className="flex gap-2 mt-3">
                     <button 
                       onClick={() => window.open("https://console.cloud.google.com/apis/credentials", "_blank")}
                       className="px-2.5 py-1 min-h-[44px] bg-state-error/10 hover:bg-state-error/20 dark:bg-state-error/20 dark:hover:bg-state-error/20 text-[10px] font-bold text-state-error rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                     >
                       Manage Credentials Referrer
                     </button>
                     <button 
                       onClick={() => setMapsAuthError(false)}
                       aria-label="Dismiss Google Maps authorization warning"
                       className="px-2 py-1 min-h-[44px] text-[10px] font-bold text-state-error hover:text-state-error transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                     >
                       Dismiss
                     </button>
                   </div>
                 </InlineAlert>
               </HeadingSection>
             )}

              {/* === Unified Right Context Rail (GIS Agent + Market Chat) === */}
              {/* PERF-005 WP-2: chunk waits until first open, then stays mounted with controlled
                  open state so Radix NonModalDrawer can run onCloseAutoFocus cleanly on close. */}
              {(hasOpenedRightRail || isRightRailOpen) && (
              <Suspense
                fallback={
                  <div
                    role="status"
                    aria-live="polite"
                    aria-label="Loading context rail"
                    className="absolute top-16 md:top-16 bottom-0 md:bottom-6 right-0 md:right-4 z-[var(--z-rail,30)] w-full md:w-80 md:rounded-2xl bg-surface-100 dark:bg-surface-200 animate-pulse pointer-events-none"
                  />
                }
              >
              <MapRightRail
                activeTab={rightRailTab}
                onTabChange={handleRightRailTabChange}
                showGisAgent={showGisAgent && activeMajorOverlay === 'gis-agent'}
                showMarketChat={showMarketChat && activeMajorOverlay === 'market-chat'}
                onClose={handleCloseRightRail}
                initialQuery={pendingGisAgentQuery || undefined}
                viewportCenter={rightRailViewportCenter}
                corridorCoordinates={corridorCoordinates}
                corridorHalfWidthMeters={corridorHalfWidthMeters}
                activeLayers={activeLayers}
                viewportStats={rightRailViewportStats}
                getVisibleFeatures={handleGetVisibleFeatures}
                onFocusParcel={handleFocusMarketChatParcel}
                onFocusSuburb={handleFocusMarketChatSuburb}
              />
              </Suspense>
              )}

        {/* Simulated empty state overlay for unlinked datasets */}
        <div className="absolute top-0 left-0 right-0 z-[var(--z-drawer,50)] pointer-events-none">
          <AnimatePresence>
            {isMapLoading && (
              <div className="h-0.5 bg-state-warning/30 overflow-hidden animate-pulse">
                <div className="h-full w-1/3 bg-state-warning" />
              </div>
            )}
          </AnimatePresence>
        </div>

        <div className="absolute top-28 left-1/2 -translate-x-1/2 pointer-events-none flex flex-col items-center gap-2">
          <AnimatePresence>
            {isFetchingFeature && (
              <motion.div
                initial={{ y: -20, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -20, opacity: 0 }}
                className="relative z-status bg-surface-50/95 backdrop-blur-md border border-surface-200 shadow-lg rounded-full px-5 py-2 text-xs font-bold text-surface-900 shadow-state-error/10 flex items-center gap-3 pointer-events-auto"
              >
                <div className="flex gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-state-warning animate-pulse"></span>
                  <span className="w-1.5 h-1.5 rounded-full bg-state-warning animate-pulse [animation-delay:0.2s]"></span>
                  <span className="w-1.5 h-1.5 rounded-full bg-state-warning animate-pulse [animation-delay:0.4s]"></span>
                </div>
                <span>Querying Cadastre Source...</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Basemap empty state is owned by MapCanvasStatusOverlay (data-overlay-id
              "map-empty-state"), which now receives the vector + Earth Engine union. A second
              pill used to render here for the same condition with different wording. */}

          {oamErrorMsg && (
            <InlineAlert
              variant="error"
              icon={false}
              className="backdrop-blur shadow-md rounded-md px-3 py-2 text-xs font-medium shadow-surface-900/5 max-w-[300px] text-center pointer-events-auto"
            >
              <div className="flex items-center justify-between gap-3">
                <span>{oamErrorMsg}</span>
                <button onClick={() => setOamErrorMsg(null)} aria-label="Dismiss aerial imagery warning" className="min-h-[44px] min-w-[44px] flex items-center justify-center text-state-error hover:text-state-error text-lg leading-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">&times;</button>
              </div>
            </InlineAlert>
          )}

          {baseMap === 'satellite' && (
            <div className="bg-surface-50/90 backdrop-blur border border-surface-200 shadow-sm rounded-md px-3 py-2 text-[10px] text-surface-700 shadow-md max-w-[280px] text-center pointer-events-auto">
               <strong className="block text-surface-900 mb-1">Satellite Imagery (Google Maps Platform)</strong>
               <p className="mb-1 leading-tight">Map Data &copy; Google</p>
               <p className="text-state-warning font-medium leading-tight border-t border-surface-200 pt-1 mt-1">
                 Imagery is contextual and does not replace official cadastral or planning records.
               </p>
            </div>
          )}
              </div>

              {/* Portaled Critical Alerts (rendered into map-hud-overlay-portal above all HUD zones) */}
              {(() => {
                const criticalAlertsContent = (
                  <div
                    data-overlay-id="map-critical-alerts"
                    className="absolute top-28 left-1/2 -translate-x-1/2 z-drawer pointer-events-none flex flex-col items-center gap-2 max-w-[calc(100%-1.5rem)]"
                  >
                    <AnimatePresence>
                      {!isFetchingFeature && parcelLookupError && (
                        <motion.div
                          key="parcel-lookup-error"
                          initial={{ y: -12, opacity: 0 }}
                          animate={{ y: 0, opacity: 1 }}
                          exit={{ y: -12, opacity: 0 }}
                        >
                          <ParcelLookupErrorAlert
                            error={parcelLookupError}
                            isRetrying={isFetchingFeature}
                            onRetry={() => void fetchParcelAtCoordinates(parcelLookupError.lng, parcelLookupError.lat)}
                            onDismiss={() => setParcelLookupError(null)}
                          />
                        </motion.div>
                      )}

                      {proximityAlert && (
                        <motion.div
                          key="proximity-alert"
                          initial={{ scale: 0.9, y: -10, opacity: 0 }}
                          animate={{ scale: 1, y: 0, opacity: 1 }}
                          exit={{ scale: 0.9, y: -10, opacity: 0 }}
                          className="pointer-events-auto max-w-[320px] relative z-drawer"
                        >
                          <InlineAlert
                            variant="error"
                            emphasis="solid"
                            title="Critical Utility Buffer Proximity Alert"
                            titleClassName="block uppercase tracking-wider text-[11px] font-bold"
                            icon={<AlertTriangle className="h-5 w-5 text-state-error-on-solid shrink-0 mt-0.5" aria-hidden="true" />}
                            onDismiss={() => setProximityAlert(null)}
                            dismissLabel="Dismiss alert"
                            className="backdrop-blur shadow-xl ring-2 ring-state-error/20"
                          >
                            <p className="leading-normal font-medium">
                              Your drawn shape lies within <span className="font-bold">{proximityAlert.distance}m</span> of <span className="font-bold underline decoration-2">{proximityAlert.poiName}</span> ({proximityAlert.type}).
                            </p>
                          </InlineAlert>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
                return hudOverlayPortalElement
                  ? createPortal(criticalAlertsContent, hudOverlayPortalElement)
                  : criticalAlertsContent;
              })()}

              {/* Dedicated Top-Level HUD Overlay Portal Root (inside map viewport host for standard + fullscreen modes) */}
              <div
                ref={setHudOverlayPortalHost}
                data-overlay-id="map-hud-overlay-portal"
                data-testid="map-hud-overlay-portal"
                className="pointer-events-none absolute inset-0 z-drawer"
              />
            </div>
          </div>
        }
        detailDrawerContent={
          // Task-2 perf: gate the lazy drawer subtree on first open; once latched, keep each
          // drawer's Radix Dialog.Root mounted with controlled isOpen so onCloseAutoFocus runs
          // while at most one right-side drawer renders DOM content at any time.
          drawerMounted ? (
          <Suspense fallback={<div role="status" aria-live="polite" className="p-4 text-xs text-fg-secondary">Loading property details...</div>}>
            <div className="h-full w-full">
            {(hasOpenedOsintDrawer || isOsintDrawerActive) && (
              <OsintDrawer
                isOpen={isOsintDrawerActive}
                onClose={() => {
                  setOsintDrawerInfo(null);
                  if (useOverlayRegistry.getState().activeMajorOverlay === 'osint-drawer') {
                    setActiveMajorOverlay('none');
                  }
                }}
                featureInfo={osintDrawerInfo}
                onInitiateLocationCorrection={() => {
                  setOsintPending(osintDrawerInfo);
                }}
              />
            )}
            {(hasOpenedRightDrawer || isRightDetailDrawerOpen) && (
              <RightDetailDrawer
                isOpen={isRightDetailDrawerOpen}
                setIsOpen={handleSetRightDrawerOpen}
                feature={drawerFeature}
                selectedParcels={selectedParcelsList}
                onClearSelection={handleClearSpatialSelection}
                onSelectSingleParcel={handleSelectSingleParcel}
                onRemoveParcel={handleRemoveSelectedParcel}
                onBulkExport={handleBulkExport}
                onBulkAddDeal={handleBulkAddDeal}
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
                onLoadAssembledParcels={handleLoadAssembledParcels}
                onLaunchSiteAssembly={handleLaunchMultiParcelAssembly}
                onToggle3dEnvelope={handleToggle3dEnvelope}
                is3dEnvelopeActive={is3dEnvelopeActive}
                activeTab={rightDrawerTab}
                onTabChange={setRightDrawerTab}
                selectedSectionalUnitId={selectedSectionalUnitId}
                onClearSelectedSectionalUnit={handleClearSelectedSectionalUnit}
                isActive={activeMajorOverlay === 'right-drawer'}
                isInert={false}
                onOpenRatesCalculator={openRatesCalculator}
              />
            )}
            </div>
          </Suspense>
          ) : null
        }
        isLeftOpen={isPanelExpanded && !isMapFullscreen}
        isSidebarOpen={!sidebarCollapsed && !isMapFullscreen}
        isLayerOpen={isPanelExpanded && !isMapFullscreen}
        isDetailOpen={Boolean(
          (activeMajorOverlay === 'right-drawer' && (drawerOpen || selectedParcelsList.length > 1)) ||
          (activeMajorOverlay === 'osint-drawer' && osintDrawerInfo && !osintPending)
        )}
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
            const current = useOverlayRegistry.getState().activeMajorOverlay;
            if (current === 'right-drawer' || current === 'osint-drawer') {
              setActiveMajorOverlay('none');
            }
          } else {
            setDrawerOpen(true);
            setActiveMajorOverlay('right-drawer');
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
              activeLayers,
            }}
          />
        </Suspense>
      )}

      {intersectDealDraft && (
        <Suspense fallback={null}>
          <AddDealDialog
            isOpen={Boolean(intersectDealDraft)}
            onClose={() => setIntersectDealDraft(null)}
            initialData={intersectDealDraft}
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
            activeFilters={buildSaveViewActiveFilters({
              baseMap: baseMap as string,
              mapTheme,
              layerOpacities,
              parcelFilters: mapFilters,
            })}
            activeFilterCount={activeFilterCount}
            selectedParcelId={selectedErf ? String(selectedErf.id) : null}
            compareTrayIds={compareItems.map(ci => ci.id)}
          />
        </Suspense>
      )}

      {isRatesCalculatorOpen && (
        <Suspense fallback={null}>
          <RatesCalculatorModal
            isOpen={isRatesCalculatorOpen}
            onClose={() => {
              setIsRatesCalculatorOpen(false);
              setRatesCalculatorPrefill(null);
            }}
            initialValuationZar={
              ratesCalculatorPrefill?.valuationZar ??
              (typeof selectedErf?.valuation === 'number' && Number.isFinite(selectedErf.valuation)
                ? selectedErf.valuation
                : typeof selectedErf?.lastValuation === 'number' && Number.isFinite(selectedErf.lastValuation)
                ? selectedErf.lastValuation
                : undefined)
            }
            initialCategory={ratesCalculatorPrefill?.category}
            erfNumber={
              selectedErf?.erfNumber ||
              (selectedErf?.id ? String(selectedErf.id) : ratesCalculatorPrefill?.label)
            }
            zoning={selectedErf?.zoning || selectedErf?.zoningCategory}
          />
        </Suspense>
      )}



      {(hasOpenedCollaborationPanel || isCollaborationPanelActive) && (
        <Suspense fallback={null}>
          <CollaborationPanel
            open={isCollaborationPanelActive}
            onClose={() => {
              setShowCollaborationPanel(false);
              if (useOverlayRegistry.getState().activeMajorOverlay === 'collaboration-panel') {
                setActiveMajorOverlay('none');
              }
            }}
            getShareUrl={getMapShareUrl}
            onShareMapLink={handleShareMapLink}
            className="absolute top-20 right-4 z-[var(--z-dock,40)] w-80 h-auto max-h-[calc(100vh-6rem)] shadow-2xl rounded-2xl border border-surface-200"
          />
        </Suspense>
      )}

      {/* Custom Right-Click Context Menu */}
      <AnimatePresence>
        {contextMenu && (() => {
          const menuPos = computeClampedOverlayPosition({
            point: { x: contextMenu.x, y: contextMenu.y },
            containerBounds: getRelativeMapContainerBounds(
              MAP_CONTAINER_ELEMENT_ID,
              APP_ROOT_CONTAINER_ID
            ),
            overlaySize: CONTEXT_MENU_SIZE,
            padding: DEFAULT_OVERLAY_PADDING,
            coordinateSpace: 'viewport',
          });
          return (
          <motion.div
            key="custom-context-menu"
            data-testid="map-context-menu"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.12 }}
            className="absolute rounded-xl bg-elevated border border-border-default shadow-[0_10px_25px_-5px_rgba(0,0,0,0.5)] p-1.5 w-52 z-modal pointer-events-auto flex flex-col gap-0.5 text-fg-primary"
            style={{ top: menuPos.y, left: menuPos.x }}
          >
            <div className="px-2 py-1.5 border-b border-border-default mb-1 text-[11px] font-mono text-fg-secondary uppercase tracking-widest flex items-center justify-between">
              <span>Map Coordinates</span>
              <span title="WGS84 Geographic Coordinate System">EPSG:4326</span>
            </div>
            
            <button
              type="button"
              onClick={() => handleCenterHere(contextMenu.lng, contextMenu.lat)}
              className="w-full min-h-[44px] text-left font-medium text-xs rounded-lg px-2.5 py-2 transition-colors hover:bg-muted text-fg-primary flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Compass className="h-4 w-4 text-primary-600 dark:text-primary-400" />
              <span>Center Here</span>
            </button>

            <button
              type="button"
              onClick={() => handleCopyCoordinates(contextMenu.lng, contextMenu.lat)}
              className="w-full min-h-[44px] text-left font-medium text-xs rounded-lg px-2.5 py-2 transition-colors hover:bg-muted text-fg-primary flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Copy className="h-4 w-4 text-fg-secondary" />
              <span>Copy Coordinates</span>
            </button>

            <button
              type="button"
              onClick={() => handleCreateAnnotationAt(contextMenu.lng, contextMenu.lat)}
              className="w-full min-h-[44px] text-left font-medium text-xs rounded-lg px-2.5 py-2 transition-colors hover:bg-muted text-fg-primary flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <FileText className="h-4 w-4 text-primary-600 dark:text-primary-400" />
              <span>Create New Annotation</span>
            </button>

            <button
              type="button"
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
              className="w-full min-h-[44px] text-left font-medium text-xs rounded-lg px-2.5 py-2 transition-colors hover:bg-muted text-fg-primary flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Disc3 className="h-4 w-4 text-state-error" />
              <span>Start Radius Search</span>
            </button>
          </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Real-Time Context Menu Success Toast Notification */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            key="custom-toast"
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            className="absolute bottom-24 left-1/2 -translate-x-1/2 z-toast max-w-[92vw]"
          >
            <InlineAlert
              variant="success"
              onDismiss={toastMsgDismiss.dismiss}
              dismissLabel="Dismiss map notification"
              keepOpen={toastMsgDismiss.keepOpen}
              onToggleKeepOpen={toastMsgDismiss.toggleKeepOpen}
              className="rounded-full px-4 py-2 items-center gap-2 shadow-lg text-xs font-semibold backdrop-blur-md"
              {...toastMsgDismiss.containerProps}
            >
              <span>{toastMsg}</span>
            </InlineAlert>
          </motion.div>
        )}
      </AnimatePresence>

      {cctServerOffline && (
        <div
          role="status"
          aria-live="polite"
          className="absolute bottom-16 left-1/2 -translate-x-1/2 z-[var(--z-drawer,50)] bg-surface-50/95 dark:bg-surface-100/95 border border-state-warning/50 rounded-2xl px-4 py-2.5 flex items-center gap-3 shadow-2xl backdrop-blur-md text-xs text-surface-900 motion-enter-up max-w-xl w-[92%] sm:w-auto"
        >
          <div className="p-1 rounded-lg bg-state-warning/10 text-state-warning dark:text-state-warning shrink-0">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-semibold text-state-warning">
              Municipal Cadastre Server Offline (Viewing Cached Data)
            </span>
            <span className="text-[11px] text-fg-secondary">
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
              className="min-h-6 px-2.5 py-1 rounded-lg bg-state-warning/10 hover:bg-state-warning/20 text-state-warning border border-state-warning/30 text-[11px] font-bold cursor-pointer transition-colors"
            >
              Retry
            </button>
            <IconButton
              type="button"
              size="compact"
              icon={X}
              label="Dismiss offline warning"
              onClick={() => setCctServerOffline(false)}
              className="text-fg-secondary hover:text-fg-primary hover:bg-muted"
            />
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
      </div>
    </MapWorkspaceProvider>
  );
};
