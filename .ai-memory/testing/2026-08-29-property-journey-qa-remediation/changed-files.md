# Changed Files Ledger

1. `server.ts`:
   - Added `nominatim.openstreetmap.org` and `api.opencagedata.com` to `/api/proxy` whitelist.
2. `src/services/geocodingService.ts`:
   - Wrapped Nominatim and OpenCage calls in `toProxiedUrl` to eliminate browser CORS errors.
3. `src/source_connectors/cctOpenDataClient.ts`:
   - Added Cafda Village / Retreat bounding box detection in `getDynamicFallbackRecord`.
4. `src/layouts/AppLayout.tsx`:
   - Added `overflow-y-auto overflow-x-hidden` on main container to prevent tab bar displacement.
5. `src/pages/app/ParcelDetailPage.tsx`:
   - Added `w-full max-w-full overflow-x-hidden` to avoid horizontal scrolling.
6. `src/components/property/AIZoningPanel.tsx`:
   - Added deterministic Cape Town DMS 2015 synthesis fallback for offline/429 scenarios.
7. `src/components/map/UnifiedMapContainer.tsx`:
   - Eliminated redundant `React.Children.map` child cloning to prevent WebGL canvas reinitialization.
8. `src/components/map/SpatialDiagnosticsOverlay.tsx`:
   - Added `capewise:hud:exclusive-expand` dispatch and listener for mutual exclusion.
9. `src/pages/app/MapPage.tsx`:
   - Throttled `onMouseMove` with requestAnimationFrame.
   - Conditionally mounted `aws-terrarium` DEM raster tiles.
   - Redesigned `System & Intelligence`, `SAPS Crime Category`, and `Drawing & Measurement` sections.
   - Imported missing `Ruler`, `Box`, `Target`, `MapPin` lucide icons.
