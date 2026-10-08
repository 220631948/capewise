# Architectural Decisions — /app/map UI/UX Repair

1. **Top-Right Control Hierarchy**: FloatingMapFAB docked top-right (top-4 right-4 or top-20 right-4) with clear vertical offset from DrawToolbar to prevent mutual occlusion.
2. **Mutual Exclusion for Heavy HUDs**: Expanding TimeSeriesSliderHUD automatically minimizes MapController and closes open FAB submenus.
3. **LayerPanel Embedded Mode**: LayerPanel automatically removes its outer borders, extra headers, and duplicate property search bar when rendered inside MapPage's left accordion.
4. **Carto Voyager Basemap**: Use Carto Voyager for default light fallback tiles instead of washed out Carto Light.
