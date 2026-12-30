/**
 * ============================================================
 * FILE: src/pages/app/map/mapLazyChrome.ts
 * PURPOSE:
 *   The lazy-chrome registry for /app/map: every React.lazy() boundary that
 *   MapPage.tsx used to declare inline, interleaved with its real imports.
 *   Extracted verbatim (2026-11-16) so MapPage's import block is imports only and
 *   the deferred-chunk inventory is readable in one place.
 *
 * RESPONSIBILITIES:
 *   - One lazy() boundary per deferred map surface (43 components: 41 active +
 *     2 temporarily retained for Stage 2 test/fixture retirement)
 *   - deferredMapChrome: the four PERF-005 chrome overlays, exported as the
 *     observable seam for src/pages/app/__tests__/MapPageEagerImports.test.tsx
 *
 * ARCHITECTURE ROLE:
 *   Module-level declarations only (no hooks, no DOM). MapPage.tsx imports active
 *   components by name and re-exports deferredMapChrome, so the public surface of
 *   MapPage is unchanged.
 *
 * KEY ELEMENTS:
 *   - 43 export const <Name> = lazy(() => import(...))
 *   - deferredMapChrome { MapLegend, ParcelHoverTooltip, SpatialDiagnosticsOverlay, MapRightRail }
 *
 * DEPENDENCIES:
 *   - react (lazy)
 *   - Dynamic imports under @/components/** resolved by Vite at build time
 *
 * DATA FLOW:
 *   Input: none  Output: React.LazyExoticComponent per surface
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed PropertyComparisonModal lazy export; CompareTray now owns
 *     the user-triggered Quick Peek modal mount across all /app/* routes.
 *   - 2026-12-28 (Stage 1 cleanup): Removed 11 unused exports (DrawingStyleEditor,
 *     CoreMapViewer, LayerPanel, UnifiedMapControlStack, AnnotationEditor,
 *     ParametricBufferPanel, IntersectionResultsPanel, DrawToolbar, AnnotationCard,
 *     RadiusResultsPanelProps, RadiusResultsPanel) and the unused React default import.
 *     DockedHUDToolbar and GisAgentPanel remain temporarily until Stage 2 retires
 *     their unit/E2E fixture tests so verify-non-ui-reachability stays green without
 *     widening UI_ALLOWLIST.
 *   - 2026-12-26: Added lazy exports for RailBookmarksPanel and RailProjectsPanel.
 *   - 2026-11-16: Moved out of MapPage.tsx unchanged; each render site keeps its
 *     own local <Suspense> boundary (suspending to the root boundary in App.tsx
 *     would blank the whole map).
 *
 * AI AGENT NOTES:
 *   - Do not convert these back to static imports: the deferral is the point.
 *   - Order and grouping mirror the original MapPage block; the comments explain
 *     why each group is lazy, keep them with the declarations.
 * ============================================================
 */
import { lazy } from "react";

export const WorkspacePanelLayout = lazy(() => import("@/components/layout/WorkspacePanelLayout").then(m => ({ default: m.WorkspacePanelLayout })));
// Stage 2 follow-up: DockedHUDToolbar is unrendered in production and retained here
// temporarily until its unit test and E2E fixture (?toolbar) are retired in Stage 2,
// keeping scripts/qa/verify-non-ui-reachability.mjs green without widening UI_ALLOWLIST.
export const DockedHUDToolbar = lazy(() =>
  import("@/components/map/DockedHUDToolbar").then((m) => ({ default: m.DockedHUDToolbar }))
);
export const ViewportStatusBar = lazy(() =>
  import("@/components/map/ViewportStatusBar").then((m) => ({ default: m.ViewportStatusBar }))
);
export const MapCanvasControls = lazy(() => import("@/components/map/MapCanvas").then(m => ({ default: m.MapCanvasControls })));
export const MapCanvasStatusOverlay = lazy(() => import("@/components/map/MapCanvas").then(m => ({ default: m.MapCanvasStatusOverlay })));
export const AgentScratchpadLayers = lazy(() => import("@/components/map/AgentScratchpadLayers").then(m => ({ default: m.AgentScratchpadLayers })));
export const NeighborhoodMapLayers = lazy(() => import("@/components/neighborhood/NeighborhoodMapLayers").then(m => ({ default: m.NeighborhoodMapLayers })));
export const RightDetailDrawer = lazy(() => import("@/components/map/RightDetailDrawer").then(m => ({ default: m.RightDetailDrawer })));
export const AddBookmarkDialog = lazy(() => import("@/components/map/AddBookmarkDialog").then(m => ({ default: m.AddBookmarkDialog })));
export const AddDealDialog = lazy(() => import("@/components/deals/AddDealDialog").then(m => ({ default: m.AddDealDialog })));
export const SaveMapDialog = lazy(() => import("@/components/map/SaveMapDialog").then(m => ({ default: m.SaveMapDialog })));
// Stage 2 follow-up: GisAgentPanel is unrendered in production and retained here
// temporarily until its unit tests and a11y allowlist entry are retired in Stage 2,
// keeping scripts/qa/verify-non-ui-reachability.mjs green without widening UI_ALLOWLIST.
export const GisAgentPanel = lazy(() => import("@/components/ai/GisAgentPanel").then(m => ({ default: m.GisAgentPanel })));
export const OsintDrawer = lazy(() => import("@/components/map/OsintDrawer").then(m => ({ default: m.OsintDrawer })));
export const OsintVerificationModal = lazy(() => import("@/components/map/OsintVerificationModal").then(m => ({ default: m.OsintVerificationModal })));
export const ExportDataModal = lazy(() => import("@/components/map/ExportDataModal").then(m => ({ default: m.ExportDataModal })));
export const PrintMapSheetModal = lazy(() => import("@/components/map/PrintMapSheetModal").then(m => ({ default: m.PrintMapSheetModal })));
export const RatesCalculatorModal = lazy(() => import("@/components/rates/RatesCalculatorModal").then(m => ({ default: m.RatesCalculatorModal })));
export const CadastreDataTableModal = lazy(() => import("@/components/map/CadastreDataTableModal").then(m => ({ default: m.CadastreDataTableModal })));
export const OpenDataPortalExplorerModal = lazy(() => import("@/components/map/OpenDataPortalExplorerModal").then(m => ({ default: m.OpenDataPortalExplorerModal })));
export const SpatialSuitabilityStudioDrawer = lazy(() => import("@/components/map/SpatialSuitabilityStudioDrawer").then(m => ({ default: m.SpatialSuitabilityStudioDrawer })));
export const ValuationAppealStudioDrawer = lazy(() => import("@/components/valuation/ValuationAppealStudioDrawer").then(m => ({ default: m.ValuationAppealStudioDrawer })));
export const FilterPanel = lazy(() => import("@/components/map/FilterPanel").then(m => ({ default: m.FilterPanel })));
export const RecentActivityPanel = lazy(() => import("@/components/map/RecentActivityPanel").then(m => ({ default: m.RecentActivityPanel })));
export const CollaborationPanel = lazy(() => import("@/components/map/CollaborationPanel").then(m => ({ default: m.CollaborationPanel })));
// Performance-optimized GIS modules: deferred / lazy-loaded to protect LCP and eliminate initial main-thread blocking
export const FeaturePopup = lazy(() => import("@/components/map/FeaturePopup").then(m => ({ default: m.FeaturePopup })));
export const DrawControl = lazy(() => import("@/components/map/DrawControl").then(m => ({ default: m.DrawControl })));
export const ProjectPulseLayer = lazy(() => import("@/components/map/ProjectPulseLayer").then(m => ({ default: m.ProjectPulseLayer })));
export const SuburbScanLayer = lazy(() => import("@/components/map/SuburbScanLayer").then(m => ({ default: m.SuburbScanLayer })));
export const SuburbChoroplethLayer = lazy(() => import("@/components/suburb/SuburbChoroplethLayer").then(m => ({ default: m.SuburbChoroplethLayer })));
export const SelectionHighlightLayers = lazy(() => import("@/components/map/selection/SelectionHighlightLayers").then(m => ({ default: m.SelectionHighlightLayers })));
export const ParametricBufferLayers = lazy(() => import("@/components/map/buffer/ParametricBufferLayers").then(m => ({ default: m.ParametricBufferLayers })));
export const TimeSeriesSliderHUD = lazy(() => import("@/components/map/TimeSeriesSliderHUD").then(m => ({ default: m.TimeSeriesSliderHUD })));
// Interaction-gated workstation surfaces. Each renders only behind a default-false flag, so
// keeping them static put ~63 KB of source into the eagerly-parsed MapPage chunk. Every render
// site below is wrapped in its own <Suspense fallback={null}> — without a local boundary these
// would suspend to the root boundary in App.tsx and blank the whole map while loading.
export const SourceManager = lazy(() => import("@/components/map/SourceManager").then(m => ({ default: m.SourceManager })));
// PERF-005 WP-2: map chrome that is not required to paint the map itself. These four are
// still rendered on the first pass, so React starts fetching each chunk at mount — the win
// is that they leave the eagerly-parsed MapPage chunk and are fetched in parallel, not that
// their interactivity is delayed. Every render site below keeps its own local <Suspense>
// boundary (same rule as the interaction-gated block above), otherwise they would suspend to
// the root boundary in App.tsx and blank the whole map while loading.
export const MapLegend = lazy(() => import("@/components/map/MapLegend").then(m => ({ default: m.MapLegend })));
export const ParcelHoverTooltip = lazy(() => import("@/components/map/ParcelHoverTooltip").then(m => ({ default: m.ParcelHoverTooltip })));
export const SpatialDiagnosticsOverlay = lazy(() => import("@/components/map/SpatialDiagnosticsOverlay").then(m => ({ default: m.SpatialDiagnosticsOverlay })));
export const MapRightRail = lazy(() => import("@/components/map/rail/MapRightRail").then(m => ({ default: m.MapRightRail })));
export const ActiveVectorLayer = lazy(() => import("@/components/map/ActiveVectorLayer").then(m => ({ default: m.ActiveVectorLayer })));
export const UnifiedMapContainer = lazy(() => import("@/components/map/UnifiedMapContainer").then(m => ({ default: m.UnifiedMapContainer })));
export const LeftDiscoveryRail = lazy(() =>
  import("@/components/map/rail/LeftDiscoveryRail").then((m) => ({ default: m.LeftDiscoveryRail }))
);
export const RailBookmarksPanel = lazy(() =>
  import("@/components/map/rail/RailBookmarksPanel").then((m) => ({ default: m.RailBookmarksPanel }))
);
export const RailProjectsPanel = lazy(() =>
  import("@/components/map/rail/RailProjectsPanel").then((m) => ({ default: m.RailProjectsPanel }))
);
export const ProvincialFarmQuickScreener = lazy(() =>
  import("@/components/commercial/ProvincialFarmQuickScreener").then((m) => ({
    default: m.ProvincialFarmQuickScreener,
  }))
);
export const CommercialSnapshotCheckoutModal = lazy(() =>
  import("@/components/commercial/CommercialSnapshotCheckoutModal").then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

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
