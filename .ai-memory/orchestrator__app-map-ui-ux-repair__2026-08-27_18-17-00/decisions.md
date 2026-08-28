# Decisions — Layout & Component Architecture

1. **Top-Right Toolbar & Action Layout**:
   - Merge or coordinate top-right actions: Keep FloatingMapFAB as a dedicated geospatial quick-action button, positioned cleanly at top-20 right-4 or bottom-right FAB, ensuring no class collision with `bottom-6`.
   - Ensure floating-gis-controls and FloatingMapFAB have distinct, non-overlapping coordinates (e.g. FloatingMapFAB docked cleanly or GIS tools positioned to the left of FAB).

2. **Right-Rail Dynamic Stacking**:
   - OverviewMiniMap docks at bottom-24 right-4.
   - MapController (when minimized) docks at bottom-6 right-20 or coordinated with OverviewMiniMap.
   - When submenus in FAB open, they open with proper backdrop/isolation or leftward offset so they don't occlude the minimap or controller.

3. **Spatial Diagnostics Clean Docking**:
   - Clean up SpatialDiagnosticsOverlay classes so it uses standard auto-width and anchors cleanly either inside the ViewportStatusBar or as an independent pill without `left`+`right` stretch.

4. **Left Panel Clean Up**:
   - Omit `onPropertySelect` from `<LayerPanel>` inside `MapPage.tsx` because the Universal Search Bar at the top of the left panel handles property and cadastre search seamlessly.
   - Style LayerPanel to fit seamlessly within the accordion without duplicate headers.

5. **RecentActivityPanel Clean Docking**:
   - Reposition RecentActivity button so it docks neatly relative to the map canvas or within the left panel footer, never using hardcoded `fixed left-80`.
