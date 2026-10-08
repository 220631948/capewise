# Property Journey QA & WebGIS Remediation Progress

- [x] Fixed proxy CORS whitelist for Nominatim and OpenCage in `server.ts`.
- [x] Wrapped geocoding requests with `toProxiedUrl` in `src/services/geocodingService.ts`.
- [x] Added Cafda Village / Retreat dynamic bounding box cadastre fallback in `src/source_connectors/cctOpenDataClient.ts`.
- [x] Fixed `MapPage.tsx` search selection hydration with `getLiveErfRecord`.
- [x] Fixed layout horizontal overflow on `AppLayout.tsx` and `ParcelDetailPage.tsx`.
- [x] Added authoritative Cape Town DMS 2015 fallback to `src/components/property/AIZoningPanel.tsx`.
- [x] Eliminated MapLibre instance churn in `src/components/map/UnifiedMapContainer.tsx`.
- [x] Throttled `MapPage.tsx` `onMouseMove` with requestAnimationFrame and conditionally mounted `aws-terrarium` DEM terrain source.
- [x] Redesigned `MapPage.tsx` left collapsible sidebar:
  - Modernized `System & Intelligence` into 2-column action card grid.
  - Styled `SAPS Crime Category Selector` with stat badges (`HIGH`, `MOD`, `LOW`).
  - Added interactive quick-action triggers in `Drawing & Measurement` (Distance, Area Poly, Radius, Point Note).
- [x] Implemented mutual exclusion for `SpatialDiagnosticsOverlay.tsx` (`capewise:hud:exclusive-expand`).
- [x] Fixed `DrawMode` type parameter in `MapPage.tsx` from `'linestring'` to `'line'`.
- [x] Verified 60 FPS silky smooth rendering performance on map.
- [x] Verified full Property Dossier on `/app/parcel/wcgp-1029` across all tabs (`Summary`, `Zoning & Land Use`, `Risk Analysis`, `Market & Valuation`, `ML Future Projection`, `Context & Accessibility`, `Provenance`, `Google Workspace`).
- [x] Full codebase verification: `npx eslint --quiet` (exit 0) and `npx tsc --noEmit` (exit 0).
