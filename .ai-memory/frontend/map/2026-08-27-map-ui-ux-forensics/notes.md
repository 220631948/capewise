# Forensic Notes — /app/map

- Finding MAP-UI-001: FloatingMapFAB & floating-gis-controls exact coordinate collision at top-24 right-4.
- Finding MAP-UI-002: SpatialDiagnosticsOverlay stretching 1316px across bottom due to conflicting left-4/right-2 classes.
- Finding MAP-UI-003: FloatingMapFAB stretching 689px high due to conflicting top-24/bottom-6 classes.
- Finding MAP-UI-004: Triplicate SearchBar instances rendered simultaneously on map view.
- Finding MAP-UI-005: Simultaneous expansion of TimeSeriesHUD (540px) + MapController (384px) + MapLegend (270px) filling bottom half of canvas.
- Finding MAP-UI-006: RecentActivityPanel hardcoded fixed left-80 (320px) colliding with left drawer.
- Finding MAP-UI-007: Broken `-transurface-x-1/2` CSS class causing 50% rightward horizontal displacement.
- Finding MAP-UI-008: SearchBar dropdown occluding Compass orientation widget at top-4 left-4.
- Finding MAP-UI-009: Carto Light basemap rendering blank white without clear road vectors.
