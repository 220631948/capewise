# Todo: Geospatial Provider Architecture & GEE Integration

- [x] 1. Define `src/types/geospatialProvider.ts` with complete provider types, provenance tags, and layer metadata
- [x] 2. Implement `src/services/geospatialProviders/GeospatialProviderRegistry.ts` singleton
- [x] 3. Implement individual provider adapters:
  - [x] `CityOfCapeTownProvider.ts`
  - [x] `WesternCapeProvider.ts`
  - [x] `EarthEngineProvider.ts`
  - [x] `OpenGeoJsonProvider.ts`
- [x] 4. Implement GEE endpoints in `server.ts`:
  - [x] `GET /api/earth-engine/status`
  - [x] `GET /api/earth-engine/catalog`
  - [x] `GET /api/earth-engine/tiles/:layerId/:z/:x/:y` (safely handling unconfigured state)
- [x] 5. Implement `LayerAttributionBar.tsx` for dynamic attribution of live and external layers on map canvas
- [x] 6. Upgrade `OpenDataPortalExplorerModal.tsx` to multi-provider hub with tabs for Curated Catalog, Live ArcGIS Search, Earth Engine Satellite Studio, and Custom GeoJSON
- [x] 7. Integrate layer removal and opacity controls with provider layers in `MapPage.tsx`
- [x] 8. Modernize Landing page (`src/components/landing/FeatureCards.tsx`) highlighting open geospatial data & GEE
- [x] 9. Validate via `npx tsc --noEmit`, `npx eslint --quiet "src/"`, and `npm run build`
- [x] 10. Verify in live browser with Playwright MCP
