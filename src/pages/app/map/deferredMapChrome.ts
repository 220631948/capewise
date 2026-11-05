/**
 * ============================================================
 * FILE: src/pages/app/map/deferredMapChrome.ts
 * PURPOSE:
 *   PERF-005 WP-2 deferred map chrome registry (lazy boundaries).
 *   Behavior-preserving extraction from MapPage.tsx.
 *
 * RESPONSIBILITIES:
 *   - Lazy-load MapLegend, ParcelHoverTooltip, SpatialDiagnosticsOverlay, MapRightRail
 *   - Export deferredMapChrome observable seam for characterization tests
 *
 * ARCHITECTURE ROLE:
 *   MapPage zone helper; render sites keep local <Suspense> boundaries.
 *
 * CHANGE NOTES:
 *   - Verbatim extraction; no behavioral change.
 * ============================================================
 */

import { lazy } from "react";

export const MapLegend = lazy(() => import("@/components/map/MapLegend").then(m => ({ default: m.MapLegend })));
export const ParcelHoverTooltip = lazy(() => import("@/components/map/ParcelHoverTooltip").then(m => ({ default: m.ParcelHoverTooltip })));
export const SpatialDiagnosticsOverlay = lazy(() => import("@/components/map/SpatialDiagnosticsOverlay").then(m => ({ default: m.SpatialDiagnosticsOverlay })));
export const MapRightRail = lazy(() => import("@/components/map/rail/MapRightRail").then(m => ({ default: m.MapRightRail })));

/**
 * Observable seam for src/pages/app/__tests__/MapPageEagerImports.test.tsx.
 * Consumers should render the components, not reach through this object.
 */
export const deferredMapChrome = {
  MapLegend,
  ParcelHoverTooltip,
  SpatialDiagnosticsOverlay,
  MapRightRail,
};
