# Changed Files Log: Geospatial Providers & GEE

## Created Files:
- `src/types/geospatialProvider.ts`: Core provider domain contracts, metadata, and provenance types.
- `src/services/geospatialProviders/CityOfCapeTownProvider.ts`: CoCT ArcGIS FeatureServer provider adapter.
- `src/services/geospatialProviders/WesternCapeProvider.ts`: WCG spatial data warehouse provider adapter.
- `src/services/geospatialProviders/EarthEngineProvider.ts`: GEE client adapter for backend satellite endpoints.
- `src/services/geospatialProviders/OpenGeoJsonProvider.ts`: Custom GeoJSON / OGC ingester with EPSG:4326 invariants.
- `src/services/geospatialProviders/GeospatialProviderRegistry.ts`: Singleton registry managing all providers.
- `src/components/map/LayerAttributionBar.tsx`: Dynamic attribution bar with provenance badges and opacity controls.

## Modified Files:
- `server.ts`: Added `/api/earth-engine/status` and `/api/earth-engine/catalog`; secured tile proxy with 503 unconfigured handling.
- `src/components/map/OpenDataPortalExplorerModal.tsx`: Upgraded to unified multi-provider hub (Curated, Live ArcGIS, Earth Engine, Custom Feed).
- `src/pages/app/MapPage.tsx`: Mounted `LayerAttributionBar`, wired dynamic opacity, layer removal, and provenance tagging.
- `src/components/landing/FeatureCards.tsx`: Highlighted Open Geospatial Hub & Earth Engine capability pillar.
