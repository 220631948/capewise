# Changed Files
- `src/pages/app/MapPage.tsx`: Added `activateLayers`, `targetCoordinates`, `targetZoom` support to `location.state` for seamless deep-link transitions from Planning Studio. Header updated.
- `src/pages/app/PlanningPage.tsx`: Added bidirectional map navigation action buttons to Studios 4, 6, 7, and 9 passing `activateLayers` and coordinates to the MapLibre canvas. Header updated.
- `src/components/landing/LandingMiniMap.tsx`: Added `layerMode` and `hotspotsGeoJSON` support to render C3 municipal maintenance failure clusters directly on the mini-map. Header updated.
- `src/components/landing/LiveMvpGisCard.tsx`: Added Municipal Observatory (C3 Hotspots) tab with live service failure clusters, climate indicators, and direct deep-links to `/app/planning` and `/app/map`. Header updated.
- `src/components/landing/HeroSection.tsx`: Elevated hero copy and dual badges to highlight CoCT MPBL Urban Planning Observatory alongside statutory GV2025 valuation roll. Header updated.
- `src/components/layout/CollapsibleSidebar.tsx`: Consolidated standard navigation groups into Spatial & Planning, Pipelines & Work, and Workspace Library. Header updated.
