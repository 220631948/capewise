diff --git a/src/pages/app/MapPage.tsx b/src/pages/app/MapPage.tsx
index 6060f74..38dc5d9 100644
--- a/src/pages/app/MapPage.tsx
+++ b/src/pages/app/MapPage.tsx
@@ -156,6 +156,13 @@
  *     and tsc fails with TS2350/TS2554/TS2559.
  *   - 2026-09-14: Added window event listener for 'map:activate-layer' allowing
  *     studios and drawers to programmatically activate vector layers (e.g. cct-udz-boundary).
+  *   - 2026-09-14 Task-2 perf: gate detailDrawerContent on first drawer open
+  *     (drawerMounted latch) so the lazy RightDetailDrawer + recharts + pdf-lib
+  *     chunk transfers only on use; Suspense fallback is role=status for a11y.
+  *   - 2026-09-14 Task-2 perf: DrawControl mounts only after draw-tool
+  *     activation (drawToolsActivated latch) or while user_drawings is visible;
+  *     pending mode flushed in handleDrawReady via applyDrawModeToControl so
+  *     tools/lasso/box/radius activate identically on the deferred chunk.
  *
  * AI AGENT NOTES:
  *   - Prefer adding new map features as separate components/hooks rather than
@@ -341,6 +348,45 @@ import { FifteenMinuteCityService } from "@/services/planning/FifteenMinuteCityS
 import { ClimateResilienceService } from "@/services/planning/ClimateResilienceService";
 import { ServiceHotspotService } from "@/services/planning/ServiceHotspotService";
 
+/**
+ * Map a toolbar DrawMode onto a MapboxDraw instance.
+ * Task-2 perf: DrawControl mounts lazily on first draw-tool activation (see
+ * drawToolsActivated), i.e. AFTER the click that requested the mode — so both
+ * the click handler and the post-mount flush share this one mapping. Module
+ * scope keeps it free of stale-closure risk; behavior matches the pre-task-2
+ * inline switch exactly (including the 'edit' fall-through no-op).
+ */
+function applyDrawModeToControl(
+  draw: MapboxDraw | null,
+  mode: DrawMode,
+  openBufferPanel: () => void,
+): void {
+  if (!draw) return;
+  switch (mode) {
+    case "select":
+      draw.changeMode("simple_select");
+      break;
+    case "point":
+      draw.changeMode("draw_point");
+      break;
+    case "line":
+      draw.changeMode("draw_line_string");
+      break;
+    case "polygon":
+      draw.changeMode("draw_polygon");
+      break;
+    case "square":
+      draw.changeMode("draw_rectangle");
+      break;
+    case "radius":
+      draw.changeMode("simple_select");
+      openBufferPanel();
+      break;
+    default:
+      break; // 'edit' has no direct MapboxDraw mode (matches prior fall-through)
+  }
+}
+
 const INITIAL_VIEW_STATE = {
   longitude: 18.4241, // City of Cape Town center (City Bowl / Table Bay)
   latitude: -33.9249,
@@ -373,6 +419,9 @@ export const MapPage = () => {
   const { isMapFullscreen, setIsMapFullscreen } = useTheme();
   const mapRef = useRef<MapRef>(null);
   const drawRef = useRef<MapboxDraw>(null);
+  // Task-2 perf: draw mode requested while DrawControl is still loading its
+  // deferred chunk — flushed to the control in handleDrawReady (see below).
+  const pendingDrawModeRef = useRef<DrawMode | null>(null);
   const { toast } = useToast();
   const location = useLocation();
   const navigate = useNavigate();
@@ -410,9 +459,8 @@ export const MapPage = () => {
   }, [viewState]);
 
   const [drawEpoch, setDrawEpoch] = useState(0);
-  const handleDrawReady = useCallback((_draw: MapboxDraw) => {
-    setDrawEpoch(prev => prev + 1);
-  }, []);
+  // Task-2 perf: handleDrawReady lives just above handleModeChange (needs
+  // setActiveLayers, declared below) — see there.
 
   const [confirmDialog, setConfirmDialog] = useState<{
     open: boolean;
@@ -823,6 +871,11 @@ export const MapPage = () => {
 
   // Drawing state
   const [drawMode, setDrawMode] = useState<DrawMode>("select");
+  // Task-2 perf: DrawControl (mapbox-gl-draw, ~187KB vendor-draw chunk) mounts
+  // only after first draw-tool activation — never before first map paint.
+  // Latched: MapboxDraw owns live feature state, so once mounted it stays
+  // mounted (avoids unmount/remount churn while toggling select/draw).
+  const [drawToolsActivated, setDrawToolsActivated] = useState(false);
   const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(
     null,
   );
@@ -880,6 +933,14 @@ export const MapPage = () => {
   const [osintPending, setOsintPending] = useState<{layerId: string, feature: any} | null>(null);
   const [osintDrawerInfo, setOsintDrawerInfo] = useState<{layerId: string, feature: any} | null>(null);
   const isRightDrawerActive = Boolean(drawerOpen || osintDrawerInfo);
+  // Task-2 perf: the RightDetailDrawer subtree (drawer + recharts + pdf-lib,
+  // ~680KB) is React.lazy, but the desktop panel renders detailDrawerContent
+  // unconditionally — so an ungated tree would fetch it on first paint anyway.
+  // Mount only on first open; latched so close/reopen keeps drawer state.
+  const [drawerMounted, setDrawerMounted] = useState(false);
+  useEffect(() => {
+    if (drawerOpen || osintDrawerInfo) setDrawerMounted(true);
+  }, [drawerOpen, osintDrawerInfo]);
 
   // Dynamic Map Canvas Padding (Decision D-05): Keep parcels centered in unobstructed canvas
   const dynamicCameraPadding = useMemo(() => {
@@ -2600,54 +2661,77 @@ export const MapPage = () => {
     });
   }, [isHoverInspectActive, drawMode, mousePos, hoveredFeature]);
 
+  // Task-2 perf: DrawControl mounts lazily on first draw-tool activation, i.e.
+  // AFTER the click that requested the mode — flush any pending mode (+ its
+  // user_drawings layer ensure) so tools activate identically to the eager path.
+  const handleDrawReady = useCallback((_draw: MapboxDraw) => {
+    setDrawEpoch(prev => prev + 1);
+    const pending = pendingDrawModeRef.current;
+    pendingDrawModeRef.current = null;
+    if (pending && drawRef.current) {
+      setActiveLayers((prev) => (prev.includes("user_drawings") ? prev : [...prev, "user_drawings"]));
+      applyDrawModeToControl(drawRef.current, pending, () => setIsBufferPanelOpen(true));
+    }
+  }, [setActiveLayers]);
+
   const handleModeChange = (mode: DrawMode) => {
     setDrawMode(mode);
-    if (!drawRef.current) return;
+    if (mode === "radius") {
+      // Radius needs no draw control — open the panel even before first mount
+      // (previously this sat behind the drawRef guard and never fired pre-mount).
+      setIsBufferPanelOpen(true);
+    }
+    if (!drawRef.current) {
+      // Task-2 perf: control not mounted yet — wake it and stash the mode for
+      // the post-mount flush in handleDrawReady (see above).
+      if (mode !== "select" && mode !== "radius") {
+        setDrawToolsActivated(true);
+        pendingDrawModeRef.current = mode;
+      } else {
+        pendingDrawModeRef.current = null;
+      }
+      return;
+    }
+    pendingDrawModeRef.current = null;
 
     if (mode !== "select" && !activeLayers.includes("user_drawings")) {
       setActiveLayers((prev) => [...prev, "user_drawings"]);
     }
 
-    switch (mode) {
-      case "select":
-        drawRef.current.changeMode("simple_select");
-        break;
-      case "point":
-        drawRef.current.changeMode("draw_point");
-        break;
-      case "line":
-        drawRef.current.changeMode("draw_line_string");
-        break;
-      case "polygon":
-        drawRef.current.changeMode("draw_polygon");
-        break;
-      case "square":
-        drawRef.current.changeMode("draw_rectangle");
-        break;
-      case "radius":
-        drawRef.current.changeMode("simple_select");
-        setIsBufferPanelOpen(true);
-        break;
-    }
+    applyDrawModeToControl(drawRef.current, mode, () => setIsBufferPanelOpen(true));
   };
 
   // Sync selection mode -> map draw mode for lasso/box
   const handleSelectionModeChange = (m: import("@/hooks/useSpatialSelection").SelectionMode) => {
     spatialSelection.setMode(m);
-    if (!drawRef.current) return;
     if (m === 'lasso') {
       setDrawMode('polygon');
-      drawRef.current.changeMode('draw_polygon');
+      // Task-2 perf: wake the lazily-mounted DrawControl when needed; the mode
+      // is applied immediately if mounted, else flushed on ready (see above).
+      if (drawRef.current) {
+        pendingDrawModeRef.current = null;
+        drawRef.current.changeMode('draw_polygon');
+      } else {
+        setDrawToolsActivated(true);
+        pendingDrawModeRef.current = 'polygon';
+      }
       setLassoFeedback('Draw a polygon — intersecting features will be selected (true intersects: point/line/polygon).');
       setTimeout(() => setLassoFeedback(null), 4000);
     } else if (m === 'box') {
       setDrawMode('square');
-      drawRef.current.changeMode('draw_rectangle');
+      if (drawRef.current) {
+        pendingDrawModeRef.current = null;
+        drawRef.current.changeMode('draw_rectangle');
+      } else {
+        setDrawToolsActivated(true);
+        pendingDrawModeRef.current = 'square';
+      }
       setLassoFeedback('Draw a rectangle — intersecting features will be selected.');
       setTimeout(() => setLassoFeedback(null), 4000);
     } else {
       setDrawMode('select');
-      drawRef.current.changeMode('simple_select');
+      pendingDrawModeRef.current = null;
+      drawRef.current?.changeMode('simple_select');
     }
   };
 
@@ -5375,7 +5459,11 @@ export const MapPage = () => {
               )}
 
 
-              {isMapReady && (
+              {/* Task-2 perf: DrawControl (mapbox-gl-draw ~187KB vendor-draw) mounts
+                  only once draw tools activate or the user_drawings layer is
+                  visible (saved drawings render through this control) — never
+                  before first map paint. Latched via drawToolsActivated. */}
+              {(isMapReady && (drawToolsActivated || activeLayers.includes("user_drawings"))) && (
                 <Suspense fallback={null}>
                   <DrawControl
                     ref={drawRef}
@@ -6581,7 +6669,10 @@ export const MapPage = () => {
           </div>
         }
         detailDrawerContent={
-          <Suspense fallback={null}>
+          // Task-2 perf: gate the lazy drawer subtree on first open so its
+          // chunk (drawer + recharts + pdf-lib) transfers only on use.
+          drawerMounted ? (
+          <Suspense fallback={<div role="status" aria-live="polite" className="p-4 text-xs text-surface-400">Loading property details...</div>}>
             {osintDrawerInfo ? (
               <OsintDrawer
                 isOpen={!!osintDrawerInfo && !osintPending}
@@ -6614,6 +6705,7 @@ export const MapPage = () => {
               />
             )}
           </Suspense>
+          ) : null
         }
         isSidebarOpen={!sidebarCollapsed && !isMapFullscreen}
         isLayerOpen={isPanelExpanded && !isMapFullscreen}
===== COMMIT b4b902b =====
diff --git a/vite.config.ts b/vite.config.ts
index 64e0b59..dbe6772 100644
--- a/vite.config.ts
+++ b/vite.config.ts
@@ -34,7 +34,8 @@
  * KEY ELEMENTS:
  *   - default export: defineConfig(({mode}) => ({...}))
  *   - plugins: [react(), tailwindcss()]
- *   - build.rollupOptions.output.manualChunks: function-form chunk router
+ *   - build.rollupOptions.output.codeSplitting.groups: priority-pinned
+ *     vendor-turf group + function-form manualChunks router (see below)
  *   - resolve.alias: { '@': ./src, react, react-dom }
  *
  * DEPENDENCIES:
@@ -71,6 +72,12 @@
  *   - 2026-09-08 HMR stability: added comprehensive ignored glob list to server.watch to prevent non-source file changes (worktrees, artifacts, logs, .mcp.json) from triggering Vite full page reloads.
  *   - 2026-09-05 PERF TRACK: removed the @deck.gl/* branch from the vendor-geo
  *     condition; deck.gl is no longer a dependency (see package.json).
+  *   - 2026-09-14 Task-2 perf: wrapped manualChunks in codeSplitting.groups
+  *     with a priority-10 `/\/@turf\//` pin so shared turf leaves
+  *     (helpers/meta/clone/projection, imported by mapbox-gl-draw's
+  *     create_midpoint) stay in vendor-turf. Rolldown otherwise absorbs them
+  *     into vendor-draw, forcing an eager modulepreload of the deferred draw
+  *     chunk on /app/map. All other ids route through manualChunks unchanged.
  *
  * AI AGENT NOTES:
  *   - Keep the `@` alias consistent with tsconfig paths (tsconfig.json).
@@ -79,6 +86,10 @@
  *   - Vite 6 uses rollupOptions.output.manualChunks (function form); the
  *     `advancedChunks` object form is Rolldown/Vite-7 era, not applicable here.
  *     Do not migrate without a Vite major bump.
+  *   - 2026-09-14 Task-2 correction: repo is on Vite 8 (Rolldown core), where
+  *     manualChunks(fn) is sugar for codeSplitting.groups[{name: fn}]; the
+  *     Task-2 pin above uses codeSplitting.groups directly with priority.
+  *     Keep the pin when touching chunk rules (see CHANGE NOTES).
  *   - Animation standard: `motion/react` is canonical; `framer-motion` is
  *     legacy-preserved. Never remove either package (PERF TRACK preserve rule).
  *   - Do not add raw hex/surface colors here; the design token source of truth
@@ -189,7 +200,18 @@ export default defineConfig(({mode}) => {
       chunkSizeWarningLimit: 2500,
       rollupOptions: {
         output: {
-          manualChunks,
+          // Task-2 perf: pin shared @turf/* leaves in vendor-turf (priority).
+          // Without this, Rolldown absorbs helpers/meta/clone/projection — pulled
+          // in by @mapbox/mapbox-gl-draw/src/lib/create_midpoint.js — into
+          // vendor-draw, forcing an eager modulepreload of the deferred draw
+          // chunk on /app/map. Priority removes them from the manualChunks
+          // group; every other module id still routes through manualChunks().
+          codeSplitting: {
+            groups: [
+              { name: 'vendor-turf', test: /\/@turf\//, priority: 10 },
+              { name: manualChunks },
+            ],
+          },
         },
       },
     },
