# Architectural & Policy Decisions

1. **Proxy Whitelisting vs Client Direct Calls**:
   - Nominatim and OpenCage geocoding APIs reject direct client browser calls due to CORS and user-agent requirements.
   - Decision: Route all external geocoding endpoints through `/api/proxy` on the local Express server with caching and error resilience.

2. **WebGIS Rendering Performance**:
   - `aws-terrarium` raster DEM elevation tiles consume significant GPU and memory bandwidth.
   - Decision: Conditionally mount the DEM `<Source>` only when `showHillshade` or `is3DMap` is active.
   - `onMouseMove` events fire up to 120 times per second during mouse interactions over the map.
   - Decision: Throttle mouse state mutations via `requestAnimationFrame`.

3. **Spatial HUD Mutual Exclusion**:
   - Multiple floating panels (SpatialDiagnosticsOverlay, MapLegend, FloatingMapFAB, TimeSeriesSliderHUD) were visually overlapping.
   - Decision: Adopt window event `capewise:hud:exclusive-expand` across all floating overlays so opening one gracefully closes conflicting panels.
