<!--
FILE: docs/specifications/evidence/05-gis-map.md
PURPOSE: Forensic evidence pack from the 2026-10-07 repository audit that underpins the docs/specifications/ suite.
LAST-VERIFIED: 2026-10-07 (imported verbatim from the /tmp/capewise-spec forensic scratch tree on 2026-10-07; secret values redacted at import, nothing else altered.)
CHANGE NOTES: No secret patterns found; unchanged.
  - 2026-11-30: repository-location line rewritten to "this repository's working tree". It previously named `/home/mr/Desktop/firebase-project`, an unrelated checkout that is not present on this machine. Wording only — no citation, line number, probe result or verdict was re-run or changed.
-->

# Evidence Pack — DOMAIN: gis-map
Forensic, read-only analysis of CapeWise GIS / mapping / spatial computation.
Repo: this repository's working tree (citations are repository-relative, e.g. `src/...`) · analyzed 2026-10-07 · no files modified.
Evidence precedence applied: code > schema > tests > config > types > UI > docs > git > comments.
Tagging: **FACT** = file:line actually observed or command actually run · **INFERRED** = chain stated · **TBD** = unresolvable from repo.

> Volatility note: `src/pages/app/MapPage.tsx` is 7186 lines at analysis time (the tasking
> brief said 7183) and `src/components/map/DockedHUDToolbar.tsx` + `e2e-verification/*` +
> `qa_artifacts/app-map/*` are modified in the working tree by a concurrent process
> (`git status --porcelain`). Line numbers below were re-verified with `grep -n` immediately
> before writing; MapPage numbers drifted +1/+2 during the session, so treat them as
> "as-of md5 78e875b86a4cbbd5a39080df0453a8ec".

---

## 1. Scope

Files/areas read (wc -l verified):
- `src/pages/app/MapPage.tsx` 7186 (read in sections: header 1-260, state 455-600, memo/geojson 937-1330, presets/basemap 1693-1880, preference sync 2060-2320, capture 3455-3510, styles 3500-3640, Map JSX + layers 4408-6040)
- `src/registry/mapLayerRegistry.ts` 1471 (full) · `src/registry/layerCapabilityRegistry.ts` 72 (full, shim)
- `src/services/SpatialComputationService.ts` 926 (full)
- `src/services/ZoningEnvelopeMassingService.ts` 1272 (header, DMS DB, validation, massing, buildable footprint)
- `src/services/offlineCadastreService.ts` 1049 (guards, seeds, hydration)
- `src/services/coordinateTransformService.ts` 172 (full) · `src/source_connectors/cctOpenDataClient.ts` (guards, queries, fallbacks)
- `src/services/spatialAnalysisBus.ts` 518 · `src/lib/arcgis.ts` 393 · `src/lib/robustFetch.ts`
- `src/hooks/`: `useVectorLayer.ts` 590, `useMapSessionPersistence.ts` 209, `useParametricBuffer.ts` 203, `useSpatialToolController.ts` 225, `useEnvironmentalLayers.ts`, `useGoogleMapTiles.ts` 115, `useOfflineTileFallback.ts`, `useVectorTileCache.ts`, `useSpatialSelection.ts`, `useCoordinateThrottling.ts`, `useBBoxLoader.ts`, `useDrawings.ts`
- `src/contexts/`: `useLayerPreferences.ts` 310, `EnvironmentalContext.tsx`, `OverlayRegistryContext.tsx`
- `src/components/map/`: `ActiveVectorLayer.tsx` 421, `SourceManager.tsx` 202, `LayerPanel.tsx` 1270, `DrawControl.tsx` 288, `MapCanvas.tsx` 431, `CoreMapViewer.tsx` 157, `OverviewMiniMap.tsx`, `MapPresetSelector.tsx`, `BaseMapToggle.tsx`, `ExportDataModal.tsx` 399, `SiteMeasurementHUD.tsx` 318, `SpatialDiagnosticsOverlay.tsx`, `LayerAttributionBar.tsx`
- `src/sources/*.ts` 1385 (all 9 files + barrel) · `src/contracts/MapSourceContract.ts` 82
- `src/services/planning/HeritageService.ts` (heritage point-in-polygon) · `src/data/coctHeritageBoundaries.ts` 189 · `src/data/coctUdzBoundaries.ts`
- `src/types/{domain,spatial,LayerCapabilities}.ts` guards · `src/utils/{getViewportBBox,spatialFilter,geoExport,maplibreConfig}.ts`
- `src/backend/{index,vectorTiles}.ts` (unwired) · `src/workers/{cadastreHydrationWorker,spatial.worker}.ts`
- `src/services/cadastreExportService.ts` 752
- `server.ts` GIS routes: `/api/proxy` 647-800, `/api/tiles/*` 4485-4737, `/api/layers/udz` 4740, `/api/earth-engine/*` 5222-5316, Google maps routes 3909-4460, `/api/analytics/area-summary` 5319-5400
- `vite.config.ts` (chunking + define) · `package.json` (GIS deps)
- Runtime probes executed: registry construction (`npx tsx`), `ALL_SOURCES` dump, alias-collision check, `CORE_CAPE_TOWN_SEED_FIXTURES` count, `COCT_HERITAGE_BOUNDARIES` dump.

Out of scope (other domains): Firestore rules, agent-core tool semantics, non-map pages.

---

## 2. Inventories

### 2.1 Canonical layer registry — `MAP_LAYER_REGISTRY` (runtime probe: **59 entries**)
Category counts (runtime): `cadastre 4 · environment 12 · infrastructure 17 · zoning 7 · landuse 7 · transport 6 · risk 6`.
Only **1** layer has `defaultVisible: true` (`erf_boundaries`). **18** have a `url`, **3** have a `tileUrl`.
`opacity` mirrors `defaultOpacity` on every entry (compat pair, `mapLayerRegistry.ts:156-159`).

| # | id | category | sourceType | geometry | defaultOpacity | defaultVisible | minZoom | maxZoom | url / tileUrl |
|---|----|----------|-----------|----------|---------------|----------------|---------|---------|----------------|
|1|erf_boundaries|cadastre|vector|Polygon|0.85|**true**|13|22|`services6.arcgis.com/…/Property/FeatureServer/0` + tile `/api/tiles/properties/{z}/{x}/{y}.pbf`|
|2|wcg-provincial-cadastre|cadastre|vector|Polygon|0.8|false|10|22|`gis.westerncape.gov.za/server2/…/SG_PlanningCadastre/MapServer/2` + tile `/api/tiles/wcg-provincial-cadastre/{z}/{x}/{y}.pbf`|
|3|general_plans|cadastre|vector|Polygon|0.8|false|12|—|none|
|4|wcgp-topo|environment|raster|Raster|0.85|false|6|—|none|
|5|wcgp-admin-boundaries|infrastructure|raster|Raster|1|false|—|—|none (real raster URL lives in `src/sources/WcgpSources.ts`)|
|6|zoning_dms|zoning|vector|Polygon|0.45|false|13|22|`services6.arcgis.com/…/Zoning/FeatureServer/0`|
|7|zoning_overlay|zoning|vector|Polygon|0.4|false|—|—|none|
|8|cct-udz-boundary|zoning|geojson|Polygon|0.65|false|9|22|`/api/layers/udz`|
|9|buildable_envelope|zoning|vector|Polygon|0.35|false|—|—|none|
|10|land_use_overlay|landuse|vector|Polygon|0.35|false|—|—|none (rendered from hardcoded mock, see 2.6)|
|11|single_residential|landuse|vector|Polygon|0.35|false|—|—|none|
|12|general_business|landuse|vector|Polygon|0.35|false|—|—|none|
|13|mixed_land_use|landuse|vector|Polygon|0.35|false|—|—|none|
|14|private_business_property|landuse|vector|Polygon|0.35|false|—|—|none|
|15|public_open_space|landuse|vector|Polygon|0.35|false|—|—|none|
|16|municipal_utility_reserves|infrastructure|vector|Polygon|0.3|false|—|—|none|
|17|heritage_protection|landuse|geojson|Polygon|0.35|false|—|—|inline `data: COCT_HERITAGE_BOUNDARIES` (`:534`), no url|
|18|sdf|zoning|vector|Polygon|0.25|false|—|—|none|
|19|infrastructure_overlay|infrastructure|vector|Polygon|0.3|false|—|—|none (hardcoded mock)|
|20|schools|infrastructure|vector|Point|0.9|false|—|—|`esapqa…/Community_Services/MapServer/6`|
|21|health_care|infrastructure|vector|Point|0.9|false|—|—|`esapqa…/ODP_SPLIT_2/FeatureServer/13`|
|22|libraries|infrastructure|vector|Point|0.9|false|—|—|`esapqa…/ODP_SPLIT_1/FeatureServer/15`|
|23|parks|environment|vector|**Point**|0.9|false|—|—|`esapqa…/ODP_SPLIT_2/FeatureServer/3` (same URL as `odp_parks`, declared Polygon)|
|24|sports_grounds|infrastructure|vector|Point|0.9|false|—|—|`esapqa…/ODP_SPLIT_2/FeatureServer/1`|
|25|electricity_substations|infrastructure|vector|Point|0.85|false|—|—|`esapqa…/ODP_SPLIT_1/FeatureServer/0`|
|26|informal_trading|infrastructure|vector|Point|0.85|false|—|—|`esapqa…/ODP_SPLIT_2/FeatureServer/11`|
|27|taxi_routes|transport|vector|LineString|0.85|false|—|—|`esapqa…/ODP_SPLIT_6/FeatureServer/11`|
|28|train_stations|transport|vector|Point|0.9|false|—|—|`esapqa…/ODP_SPLIT_12/FeatureServer/6`|
|29|myciti_routes|transport|vector|LineString|0.8|false|—|—|none|
|30|split_zoning|zoning|vector|Polygon|0.4|false|10|—|`esapqa…/ODP_SPLIT_4/FeatureServer/1`|
|31|odp_libraries|infrastructure|vector|Point|0.9|false|11|—|`esapqa…/ODP_SPLIT_1/FeatureServer/15` (dup of #22)|
|32|odp_health|infrastructure|vector|Point|0.9|false|11|—|`esapqa…/ODP_SPLIT_2/FeatureServer/13` (dup of #21)|
|33|odp_myciti_stops|transport|vector|Point|0.9|false|11|—|`esapqa…/ODP_SPLIT_6/FeatureServer/10`|
|34|odp_parks|environment|vector|Polygon|0.4|false|10|—|`esapqa…/ODP_SPLIT_2/FeatureServer/3` (dup of #23)|
|35|ee_ndvi|environment|raster|Raster|0.24|false|—|—|none|
|36|ee_landcover|environment|raster|Raster|0.5|false|—|—|none|
|37|ee_flood_indicator|risk|raster|Raster|0.45|false|—|—|none|
|38|ee_lst|environment|raster|Raster|0.5|false|—|—|none|
|39|ee_elevation|environment|raster|Raster|0.5|false|—|—|none|
|40|ee_slope|environment|raster|Raster|0.5|false|—|—|none|
|41|ee_water|environment|raster|Raster|0.5|false|—|—|none|
|42|google-traffic|transport|raster|Raster|0.85|false|—|—|tile `/api/tiles/traffic/{z}/{x}/{y}` (server returns 1×1 transparent PNG)|
|43|flood-risk|risk|vector|Polygon|0.3|false|—|—|none|
|44|compliance-risk|risk|vector|Polygon|0.2|false|—|—|none|
|45|crime_heatmap|risk|raster|Raster|0.5|false|—|—|none (hardcoded mock circles)|
|46|contours|environment|vector|LineString|0.6|false|—|—|none (MapPage mounts tile `/api/tiles/contours/…` independently)|
|47|imported_geojson|infrastructure|geojson|Unknown|0.8|false|—|—|none (tenant import path)|
|48|shared_annotations|infrastructure|geojson|Unknown|0.85|false|—|—|none (hardcoded 1-point mock)|
|49|user_drawings|infrastructure|geojson|Unknown|0.85|false|—|—|none|
|50|planning_isochrones|transport|geojson|Polygon|0.35|false|—|—|none (computed by `FifteenMinuteCityService`)|
|51|planning_floodlines|risk|geojson|Polygon|0.4|false|—|—|none|
|52|planning_hotspots|infrastructure|geojson|Point|0.85|false|—|—|none|
|53|building_heights|infrastructure|vector|Polygon|0.7|false|—|—|none|
|54|drone_ortho|environment|raster|Raster|0.9|false|—|—|none|
|55|osm_geofabrik_sa|infrastructure|vector|Unknown|0.7|false|—|—|none|
|56|sa_deeds|cadastre|vector|Polygon|0.6|false|—|—|none (source `deeds-registration` is status `failed`/health `offline`)|
|57|development_applications|risk|vector|Point|0.85|false|—|—|none (3 hardcoded mock points)|
|58|solar_potential|environment|raster|Raster|0.5|false|—|—|none (3 hardcoded mock points)|
|59|zoning_intensity|zoning|raster|Raster|0.55|false|—|—|none (8 hardcoded intensity points → buffers)|

Alias table (runtime): 99 alias rows / 99 distinct alias keys, but **`flood_zones` is declared twice** —
`flood-risk` (`mapLayerRegistry.ts:988`) and `planning_floodlines` (`:1124`).
`LAYER_ALIASES` is built with `Object.fromEntries(flatMap(...))` (`:1281-1283`) → last writer wins:
runtime probe `resolveCanonicalId('flood_zones') === 'planning_floodlines'`.

### 2.2 Source catalog — `ALL_SOURCES` (runtime: **21 entries**; header claims 20, `src/sources/index.ts:12`)
| id | category | status | health | isRenderable | isQueryable | MapLibre source | layers (id:type) |
|---|---|---|---|---|---|---|---|
|google-maps-platform|open-contextual|live|healthy|true|true|null|—|
|google-traffic|open-contextual|live|healthy|true|false|raster `/api/tiles/traffic/{z}/{x}/{y}` tileSize256|google-traffic-layer:raster (op .85)|
|deeds-registration|authoritative-registry|**failed**|**offline**|false|true|null|—|
|property24|commercial-market|**failed**|**offline**|false|true|null|—|
|erf_boundaries|cadastre|live|healthy|**false**|true|null|—|
|zoning_dms|zoning|live|healthy|**false**|true|null|—|
|odp_parking_pt1|open-contextual|live|healthy|false|true|null|— (**absent from registry → unreachable**)|
|odp_railway|open-contextual|live|healthy|false|true|null|— (**absent from registry**)|
|odp_road_centerline|open-contextual|live|healthy|false|true|null|— (**absent from registry**)|
|odp_split_zoning|open-contextual|live|healthy|false|true|null|— (registry id is `split_zoning`)|
|odp_libraries|open-contextual|live|healthy|false|true|null|—|
|odp_health|open-contextual|live|healthy|false|true|null|—|
|odp_myciti_stops|open-contextual|live|healthy|false|true|null|—|
|odp_parks|open-contextual|live|healthy|false|true|null|—|
|ee_ndvi|open-contextual|live|healthy|true|false|geojson, **statically empty FeatureCollection**|ee-ndvi-layer:fill (op .24)|
|wcgp-cadastre-vector|cadastre|live|healthy|true|true|vector `/api/tiles/properties/{z}/{x}/{y}.pbf` minzoom **10** maxzoom 20|wcgp-cadastre-fill, wcgp-cadastre-line (`#0e98d9` w1.5)|
|wcg-provincial-cadastre|cadastre|live|healthy|true|true|vector `/api/tiles/wcg-provincial-cadastre/{z}/{x}/{y}.pbf` 10-22|…-fill, …-line (`#d97706`)|
|wcgp-zoning-raster|zoning|**offline**|**offline**|false|false|raster `gis.westerncape.gov.za/server2/…DEADP…export?bbox={bbox-epsg-3857}`|wcgp-zoning-raster-layer (op .6)|
|wcgp-admin-boundaries|open-contextual|live|healthy|true|true|raster `…/AfriGIS_MainAdminBoundaries/MapServer/export?…layers=show:13,17`|wcgp-admin-boundaries-raster (op **.85** — registry says 1)|
|flood-risk|analytical-imagery|**failed**|**offline**|false|false|geojson empty|flood-risk-fill, flood-risk-line|
|compliance-risk|analytical-imagery|**failed**|**offline**|false|false|geojson empty|compliance-risk-fill|
|—|—|—|—|—|—|`src/sources/AerialSources.ts` (`openaerialmap` failed/offline, `nasa-gibs` live `gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/2022-04-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg`) is **NOT aggregated** into ALL_SOURCES (declared intent `index.ts:48-49`)|—|

### 2.3 Basemaps
- `BASE_STYLES` / `UnifiedBaseStyle` = 11 values: `satellite, hybrid, roadmap, terrain, dark, streets, light, topo, esri-dark, esri-topo, esri-imagery` (`mapLayerRegistry.ts:1415-1427`); default `hybrid` (`:1437-1439`).
- Runtime render switch is a **5-way** ternary (`MapPage.tsx:4734-4743`): satellite|hybrid → Esri `World_Imagery`; terrain → `tile.opentopomap.org/{z}/{x}/{y}.png`; dark (or dark theme) → Esri `World_Dark_Gray_Base`; streets → Esri `World_Street_Map`; **everything else → `World_Light_Gray_Base`**. `tileSize 256`, `maxzoom 19`.
- Extra base source: `hybrid` adds Esri `Reference/World_Boundaries_and_Places` label raster at opacity 0.85 (`MapPage.tsx:4760-4774`).
- → `roadmap`, `light`, `topo`, `esri-dark`, `esri-topo`, `esri-imagery` are selectable in `BaseMapToggle` (`BASEMAP_META` covers all 11, `BaseMapToggle.tsx:61-72`) but **indistinguishable at render time** (all collapse to Light/Dark Gray).

### 2.4 Tile / raster endpoints in use
| Endpoint | Mounted from | Params | Server implementation |
|---|---|---|---|
|`/api/tiles/properties/{z}/{x}/{y}.pbf`|`SourceManager` via `wcgp-cadastre-vector`; `MapPage.tsx:5049` price heatmap; registry tileUrl|`maxZoom 20, indexMaxZoom 5`, source-layer `properties`, `Cache-Control public, max-age=300`|`server.ts:4492-4625` — full `property_data` read + `erfs` limit 500 + `CADASTRE_PARCELS_STORE` fallback, geojson-vt index cached in `tileCache` with 15-min `setTimeout` eviction|
|`/api/tiles/wcg-provincial-cadastre/{z}/{x}/{y}.pbf`|`wcg-provincial-cadastre` source|`maxzoom 22`|`server.ts:4680-4737` generic route + seed `src/data/wcg_provincial_cadastre_seed.json` (665 KB) and startup upstream fetch `resultRecordCount=300` (`server.ts:4653`)|
|`/api/tiles/contours/{z}/{x}/{y}.pbf`|`MapPage.tsx:4855` `contours-src` vector, minzoom 10 maxzoom 20, source-layer `Contours`|—|**no matching route** → falls into `/api/tiles/:layerId/…` → Firestore `imported_geojson/contours` likely missing → **204**|
|`/api/tiles/traffic/{z}/{x}/{y}`|`google-traffic` source|256|`server.ts:4485-4489` returns a hard-coded **1×1 transparent PNG** for every tile|
|`/api/earth-engine/tiles/{year}/{z}/{x}/{y}`|`MapPage.tsx:4841` historical raster, maxzoom 14, opacity 0.7|—|`server.ts:5282-5316`, proxies `earthengine.googleapis.com/v1beta/projects/earthengine-public/maps/{mapId}/tiles/…?key=`; **no timeout**; 503 when `GOOGLE_EARTH_ENGINE_API` unset|
|Esri raster (4 base + 1 label + `s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` DEM `encoding terrarium` maxzoom 15)|`MapPage.tsx:4734-4815`|256|direct from browser (no proxy)|
|`pmtiles://` protocol|registered `maplibreConfig.ts:67` `addProtocol('pmtiles', …)`|—|**no source anywhere uses a `pmtiles://` URL; no `.pmtiles` file exists in repo**|

### 2.5 Google Maps Platform dependency surface
- Client: `VITE_GOOGLE_MAPS_PLATFORM_KEY` read at `App.tsx:163`, `CoreMapViewer.tsx:53-54`, `Map3DPage.tsx`, hard-gate with fallback UI at `CoreMapViewer.tsx:70-78`; `main.tsx:162` renders a blocking "missing key" message.
- Google-rendered features: 3D map (`is3DMap` → `CoreMapViewer` overlay at `MapPage.tsx:4414-4439`, MapLibre canvas hidden by `display:none` at `:4441`), StreetView (`DynamicStreetView.tsx`, `GoogleStreetView.tsx`), Places/nearby/autocomplete panels, `mapId="DEMO_MAP_ID"` for 2D Google map (`CoreMapViewer.tsx:137`), `range={1000}` fixed camera distance (`:119`).
- Server routes keyed on `GOOGLE_MAPS_PLATFORM_KEY` (server-side name, **not** in `.env.example`): `/api/places/nearby` 2010, `/api/places/nearbySearch` 2098, `/api/places/details/:id` 2429, `/api/streetview/static` 2570, `/api/maps/session` 3909, `/api/maps/tiles/:session/:z/:x/:y` 3969, `/api/streetview/metadata` 3998, `/api/maps/solar` 4030, `/api/maps/elevation` 4107, `/api/maps/placesNearby` 4158, `/api/maps/autocomplete` 4243, `/api/maps/addressvalidation` 4289, `/api/maps/places` 4336, `/api/maps/places/:id` 4362, `/api/maps/places/photo/:name` 4412, `/api/maps/routes` 4437.
- `server.ts:3911-3914` accepts `GOOGLE_MAPS_PLATFORM_KEY || VITE_GOOGLE_MAPS_PLATFORM_KEY || VITE_GOOGLE_MAPS_API_KEY || GOOGLE_MAPS_API_KEY` (4 aliases).

### 2.6 Hardcoded / synthetic GeoJSON rendered as map layers (all FACT, MapPage)
| Source id in JSX | Gate | Content |
|---|---|---|
|`dev-apps-src` (`:5114`)|`activeLayers.includes('development_applications')`|3 fabricated point features with invented applicants ("Redefine Acquisitions", "Growthpoint Ltd"), statuses, dates|
|`crime-heatmap-src` (`:5170`)|`crime_heatmap`|5 fabricated suburb points, `crimeRate` numbers chosen inline by `crimeCategory`|
|`solar-potential-src` (`:5239`)|`solar_potential`|3 fabricated points labelled "Outstanding/High/Moderate"|
|`shared-annotations-src` (`:5276` area)|`shared_annotations`|1 fabricated point "Acquisition Target"|
|`land-use-src` (`:5298`)|`land_use_overlay`|3 fabricated rectangles with hex colors in properties|
|`zonation-overlay-src` (`:5358`)|`activeLayers.includes('zonation_overlay')` ← **alias string, not canonical `zoning_overlay`**|`zonationOverlayGeoJson` = 3 fabricated rectangles (`:1171-1222`) styled SR1/GR2/GB1 + symbol labels|
|`heritage-overlay-src` (`:5386`)|`'heritage_protection_overlay'` (alias string)|`heritageOverlayGeoJson` = **one** fabricated rectangle "Table Mountain Heritage Overlay Zone" (`:1264-1285`) — NOT the registry's `COCT_HERITAGE_BOUNDARIES`|
|`d3-zoning-intensity-src` (`:5401`)|`zoning_intensity`|`d3ZoningIntensityGeoJson` = 8 hardcoded density hubs (intensity 30-95) → turf buffers 150-400 m (`:1288-1323`)|
|`infrastructure-src` (`:5465`)|`infrastructure_overlay`|2 fabricated LineStrings + 2 fabricated substation points|
|`radius-buffer` (`:5537`)|`showLegacyRadiusPath` (localStorage `capewise:legacy-radius === '1'`, `:1396`)|deprecated path retained, hidden by flag|
|`CRITICAL_UTILITY_POIS` (`:458-469`)|proximity alerts on draw|10 hardcoded utility POIs (name/type/lng-lat)|
|`landUseOverlayGeoJson` (`:1225-1261`)|—|declared, **never referenced** → dead code|
|`CADASTRE_PARCELS_STORE` (`cctOpenDataClient.ts:208+`)|tile generation + search Tier-2 + `collectAllVectorFeatures`|"P0 TRUST: deterministic synthetic DEMO fixtures" — axis-aligned 5-point rectangles with fixed valuations|

### 2.7 Persistence debounce timings (all measured in code)
| State written | Debounce | Location |
|---|---|---|
|`defaultViews` (activeLayers)|2000 ms + `clearTimeout` + `isLighthouseAudit` gate|`MapPage.tsx:2149-2150`|
|`opacities` (map page)|2000 ms + gate|`:2247-2248`|
|`mapTheme`|2000 ms + gate|`:2262-2263`|
|`baseMap`|2000 ms + gate|`:2277-2278`|
|`viewState`|2000 ms + epsilon guards (lat/lng 0.0001, zoom 0.1) + gate|`:2291-2308`|
|**`opacities` (environmental)** — a 6th writer|2000 ms, **no** lighthouse gate at the effect (guarded downstream `useLayerPreferences.ts:287-290`)|`EnvironmentalContext.tsx:97-105`|
|localStorage map session (`capewise_map_session_state`)|1000 ms (`useDebounce`)|`useMapSessionPersistence.ts:169`|
|vector-layer reload on `moveend`|500 ms|`useVectorLayer.ts:557-559`|
|`useAutoSaveProjectMap`|2000 ms|`useAutoSaveProjectMap.ts:57`|
|draw/annotation/saved-map writes|**not debounced** (direct `setDoc`/`updateDoc`)|`useDrawings.ts:159/174/180`|
|LayerPanel group open state|immediate `localStorage.setItem`|`LayerPanel.tsx:542`|
|opacity slider flush|`requestAnimationFrame` coalescing (per frame)|`LayerPanel.tsx:736-749`, `MapPage` `pendingOpacityRef` `:541-542`|
|map-move auto-hide|timer at `:2761` (isMapMoving)|MapPage|
|canvas map mount delay|`setTimeout(…, 50)` `:590`; basemap reveal `setTimeout(…, 120)` `:1107`|MapPage|

Firestore target: `userPreferences/{uid}` with legacy `layer_preferences/{uid}` read-migration (`useLayerPreferences.ts:190-199`) and IndexedDB + `capewise_layer_prefs_{uid}` localStorage mirrors + offline sync queue (`preferencesIndexedDB`).

### 2.8 Projection + CRS surface
| Function | Location | Behaviour |
|---|---|---|
|`SpatialComputationService.toEPSG3857`|`SpatialComputationService.ts:379-387`|throws outside lng ±180 / **lat ±85.0511**; scale `20037508.34/180`; **zero call sites inside `src/`** (probe) — only `scripts/test_gis_valuation_invariants.ts:98`|
|`SpatialComputationService.toEPSG4326`|`:393-398`|inverse; **no range guard, no call sites in `src/`**|
|`wgs84ToLo19` / `lo19ToWgs84` / `formatLoDisplay`|`coordinateTransformService.ts:56/114/174`|Hartebeesthoek94 Lo19 (EPSG:2048) series expansion; Westing/Southing sign convention; Null-Island + range throw|
|`reprojectLoToWgs84(y,x,cm)`|`cctOpenDataClient.ts:143-184`|same math, **returns hardcoded `[18.4241,-33.9249]` on invalid output** (`:183`)|
|`isValidWgs84`|`cctOpenDataClient.ts:137-141`|Null-Island uses exact-zero test via abs<0.0001|
|`isNullIsland` / `isValidLngLat` / `assertValidLngLat`|`types/domain.ts:157/162/173`|Null-Island test is **strict `=== 0 && === 0`**|
|`validateLngLat` / `assertValidLngLat` (bus)|`spatialAnalysisBus.ts:133/150`|delegates to domain guard + `domainIsValidLngLat`|
|`validateCapeTownLngLat` + `CAPE_TOWN_BBOX`|`offlineCadastreService.ts:177 / :119-124`|metro bbox `18.2..19.1, -34.4..-33.5`; Null-Island abs<0.0001|
|`validateCoordinateTuple`|`ZoningEnvelopeMassingService.ts:817-839`|Null-Island abs<1e-7; range ±180/±90|
|`toGeoPoint`/`fromGeoPoint`|`types/domain.ts:187/192`|`[lng,lat]` ↔ `{lat,lng}`|
|`getViewportBBox`|`utils/getViewportBBox.ts:37-52`|returns `[W,S,E,N]` or **`null` on any throw**|
|Lo19 in search|`useLoCoords.ts`, `cctOpenDataClient.ts:135` header|SG26/Surveyor-General display path|

**Null-Island threshold is inconsistent across 5 implementations**: exact `===0` (domain.ts:158) vs `<0.0001` (cctOpenDataClient:139, offlineCadastre:181) vs `<1e-7` (ZoningEnvelope:829) vs `calculateBuffer` exact-`0&&0` (SpatialComputationService:780).

### 2.9 Topology / geometry validation surface
| Guard | Location | Coverage |
|---|---|---|
|`validateGeometry` (null/type/coord-count/`turf.kinks`/bbox)|`SpatialComputationService.ts:404-515`|self-intersection only for Polygon/MultiPolygon; **no ring closure, no orphan-vertex, no crossing checks** (doc admits this)|
|`assertValidGeometry` + `validatePolygonRing` (≥4 pts, closed ring)|`ZoningEnvelopeMassingService.ts:869-910 / 845-867`|throws typed errors `SpatialThresholdFailure` / `SpatialBoundaryFailure` / `ZoningEnvelopeGeometryError` (`:65-87`)|
|`turf.rewind(cleanCoords(f), {reverse:true})` per feature|`cctOpenDataClient.ts:460` (RFC-7946 winding + coord cleanup)|applied on the ODP read path only|
|`turfKinks` in overlap analysis|`utils/spatialFilter.ts:210-213`|throws `TopologyFailure`|
|ArcGIS placeholder-rectangle filter|`ActiveVectorLayer.tsx:108-126`|drops axis-aligned 5-point rings > 0.01°|
|SA-extent coordinate "repair" (in-place mutation + drop)|`lib/arcgis.ts:348-387`|Points only; **silently discards any point outside lon 16-33 / lat -35..-22**|
|Worker validation|`workers/cadastreHydrationWorker.ts:112-150`|re-validates the 10 seed records; no network|
|`turf.steps = 64` buffer|`spatialAnalysisBus.ts:351,397`|radius hard cap `<50000 m` (`:129`)|
|`useVectorSchemaValidation`|`ActiveVectorLayer.tsx:92-99`|attribute-schema check, dispatched to `window.vectorActiveLayersDiagnostics`|

### 2.10 Buffer / draw / selection tooling
- `useParametricBuffer.ts` (203 ln) — center/distance/unit state, default 500 m, EPSG:4326 guards, renders `ParametricBufferLayers`.
- `useSpatialToolController.ts:157` — owns buffer math + toasts, delegates validation to `useParametricBuffer`.
- `spatialAnalysisBus.ts` — `queryNearbyFeatures:167`, `queryFeaturesInPolygon:215` (centroid-only, labelled legacy), `queryIntersectingFeatures:258` (true `booleanIntersects`), `getBufferPolygon:337`, `createParametricBuffer:379`, `collectAllVectorFeatures:411`.
- `DrawControl.tsx` — Mapbox GL Draw 1.5.2 + `mapbox-gl-draw-snap-mode` + `mapbox-gl-draw-rectangle-mode`, `displayControlsDefault:false`, snap `snapPx 15` scanning every layer id starting `layer-` (`:221-233`), custom `gl-draw-annotation` symbol layer needing `text-font ['Noto Sans Bold']` (`:166`).
- `useSpatialSelection.ts` — modes `single|multi|lasso|box` (`:75`), Map-based `selected` store, `selectionCollection` memo.
- Selection highlight layers are MapPage-internal (`selection-highlight-src :4901` region) **plus** `SelectionHighlightLayers` (lazy) — two selection render paths.
- Measurement: `SiteMeasurementHUD.tsx` (length/area/perimeter, m/ft/ha/acre, coverage ratio vs `selectedErfArea`), driven by `MapPage.calculateLiveMeasurement:1006`.
- `useCoordinateThrottling(lat,lng,0.00001)` used at `MapPage.tsx:530`.

### 2.11 Massing / zoning / suitability spatial outputs
- `DMS_ZONING_DATABASE` = **20 base zones**: SR1, SR2, GR1-GR6, GB1-GB7, MU1-MU3, GI1, GI2 (`ZoningEnvelopeMassingService.ts:188-689`), each with height (wall-plate + roof), FAR, statutory floor-space cap, coverage %, 3 setbacks, storeys, primary/consent uses.
- `createZoningEnvelopeFeature:929-986` → extrusion props `height`/`baseHeight:0`/`color:'#0e98d9'`/`opacity:0.45`/`edgeColor:'#0284c7'`/`edgeWidth:2.5`.
- Rendered by `capewise-zoning-envelope-src` fill-extrusion + line (`MapPage.tsx:5441-5462`).
- `calculateBuildableFootprint:1040-1259` — uniform inset via `turf.buffer(geometry, -effectiveSetback/1000, 'kilometers')`, `effectiveSetback = (street + common) / 2` (`:1116`), largest-polygon selection for MultiPolygon, `isConstrained` when `buildableAreaSqm < 30 || sterilizedPct >= 75` (`:1237`), 8 distinct safe-degradation returns.
- `get3DMassingCameraConfig:1002` (45° pitch) / `get2DOverviewCameraConfig:1017` (pitch 0, 650 ms).
- `UDZ`: registry `cct-udz-boundary` → `/api/layers/udz` → `COCT_UDZ_GEOJSON` from `src/data/coctUdzBoundaries.ts`; thematic match expression keyed on 3 zone ids (`ActiveVectorLayer.tsx:137-146`).

### 2.12 Parcel resolution ladder (FACT)
`MapPage` click → `getLiveErfRecord(lng,lat,mapFeature)` (`MapPage.tsx:4655`) →
1. `isValidWgs84` else `reprojectLoToWgs84` (may return `[18.4241,-33.9249]`) `cctOpenDataClient.ts:796-800`
2. LRU `erfRecordCache` (300 entries / 15 min) `:131`
3. Tier-2 `findTier2ParcelByCoords` → **synthetic** `CADASTRE_PARCELS_STORE` `:806`
4. `Promise.all` of parcel + zoning point queries via `/api/proxy`, `outSR=4326`, `outFields=*` `:814-817`
5. On empty or throw → `getDynamicFallbackRecord(18.4241, -33.9249, objectId)` `:782-789`
6. `getDynamicFallbackRecord:591-716` fabricates erf number (`Math.random`), street number, suburb via lat/lng box matching, fixed valuation, and a **25 m-radius turf circle** as parcel geometry; `status:'demo'`, `provenance.sourceId:'synthetic-fixture-fallback'`.
Parallel offline ladder: `useErfSearch` → `searchOfflineCadastre` (IndexedDB, **only 10 seed records**, probe) → Algolia/Google → `searchCCTParcels`.

### 2.13 Export / print
- Map image capture: `canvas.toDataURL('image/png')` + synthetic anchor click (`MapPage.tsx:3495-3508`); requires the cast `{...({ preserveDrawingBuffer: true } as any)}` at `:4486`. No print stylesheet / no PDF map layout in MapPage.
- `ExportDataModal` scopes: drawings / selected-parcel / active-layers; formats `geojson | kml | csv` (`:73`, `:214-226`); `active-layers` scope emits **fabricated features** (`:157-198`).
- `utils/geoExport.ts:107-…` KML writer emits `lng,lat` (KML-correct) but interpolates `<name>${name}</name>` unescaped.
- `cadastreExportService.ts` (752 ln): CSV with BOM + RFC4180, headers `Longitude (EPSG:4326)` / `Latitude (EPSG:4326)` (`:126-127`), GeoJSON with `datum: 'WGS84 / EPSG:4326'` (`:337`), JSON with `spatialReference` (`:387`), PDF dossier path.
- Dossier/report: `ReportGeneratorPanel.tsx`, `dossierPdfService.ts`, `suitabilityDossierService.ts` (not read in depth).

### 2.14 Map-adjacent modules that are NOT wired
| Module | Evidence |
|---|---|
|`src/backend/vectorTiles.ts` (supercluster + vt-pbf tenant clustering)|zero importers; only self + `backend/index.ts:23` header mention (probe grep)|
|`src/hooks/useVectorTileCache.ts`|zero importers|
|`src/hooks/useGoogleMapTiles.ts`|zero importers (so server `/api/maps/session` + `/api/maps/tiles` have no client consumer)|
|`src/components/map/MapContainer.tsx` (→ `useOfflineTileFallback` → `tileCacheService`)|zero importers ⇒ IndexedDB tile cache is dead|
|`src/components/map/MapController.tsx`, `ObliqueViewer.tsx`, `BaseMapToggle.tsx`|zero importers|
|`src/pages/app/map/{MapCanvasZone,MapSearchZone,MapStatusZone,MapToolsZone}.tsx` (1214 ln)|zero importers — orphaned second composition of the same map workspace; the only referencing site of `spatialWorkerBridge`|
|`src/services/spatialWorkerBridge.ts` + `src/workers/spatial.worker.ts`|imported only by the orphaned `MapToolsZone` ⇒ Turf work runs on the main thread in the live page|
|`useEnvironmentalLayers()` hook body|only `EE_LAYERS_CATALOG` constant is imported; the hook's state is duplicated by `EnvironmentalContext`|
|`getMapStyle` (`MapPage.tsx:3581`)|passed as a prop at `:3639`-equivalent (`getMapStyle={getMapStyle}`) — alive|

---

## 3. Facts (selected, each file:line verified)

1. FACT `MAP_LAYER_REGISTRY` contains 59 entries with category counts cadastre 4 / environment 12 / infrastructure 17 / zoning 7 / landuse 7 / transport 6 / risk 6 — runtime probe of `src/registry/mapLayerRegistry.ts:204`.
2. FACT Exactly one registry layer defaults to visible: `erf_boundaries` (`defaultOpacity 0.85`, `minZoom 13`, `maxZoom 22`) — `mapLayerRegistry.ts:214-219` + runtime probe (`N_DEFAULTVISIBLE 1`).
3. FACT Alias `flood_zones` is declared by two different layers — `mapLayerRegistry.ts:988` (flood-risk) and `:1124` (planning_floodlines); `LAYER_ALIASES` `:1281-1283` is a `fromEntries` fold, so last wins; runtime probe returns `planning_floodlines`.
4. FACT Three registry URLs are duplicated across two ids each — runtime `DUPLICATE_URLS` = `ODP_SPLIT_1/15` (libraries/odp_libraries), `ODP_SPLIT_2/13` (health_care/odp_health), `ODP_SPLIT_2/3` (parks/odp_parks).
5. FACT `parks` is declared `geometryType: 'Point'` (`:640`) while `odp_parks` declares `'Polygon'` (`:845`) against the same endpoint (`:647`, `:853`).
6. FACT `ALL_SOURCES` has 21 entries (`src/sources/index.ts:74-97`); entry count asserted by `scripts/all-sources-parity.test.ts`, wired into `test:quality`.
7. FACT `WcgpCadastreSource.mapLibreSource.minzoom` is 10 (`src/sources/WcgpSources.ts:78`) while the same file's header claims "minzoom 12" (`:13-14`).
8. FACT `WcgpAdminBoundariesSource` layer paints `raster-opacity: 0.85` (`WcgpSources.ts:240`) while registry `wcgp-admin-boundaries` sets `defaultOpacity: 1` (`mapLayerRegistry.ts:297`).
9. FACT Five sources are declared offline/failed and are never mounted: `deeds-registration`, `property24`, `wcgp-zoning-raster`, `flood-risk`, `compliance-risk` (`src/sources/{DataSources,RiskSources,WcgpSources}.ts`, confirmed by `SourceManager.tsx:100` short-circuit on `status==='offline' || health==='offline'`).
10. FACT `SourceManager` sorts sources raster→vector→geojson and never uses `beforeId` — `src/components/map/SourceManager.tsx:91-97,135-141`.
11. FACT `SourceManager` caps fill opacity via `ZONING_OPACITY.fillMaxWithSlider` and applies a 300 ms opacity transition to every layer — `:176,191`.
12. FACT The live basemap switch supports 5 outcomes from 11 selectable styles — `src/pages/app/MapPage.tsx:4734-4743` vs `mapLayerRegistry.ts:1415-1427` / `BaseMapToggle.tsx:61-72`.
13. FACT `mapStyle` and `getMapStyle` both point glyphs and sprite at `demotiles.maplibre.org` — `MapPage.tsx:3544-3546` and `:3584-3586`; `MapPage.tsx:160` change note claims they were moved to `fonts.openmaptiles.org`; repo-wide grep finds **zero** occurrences of `fonts.openmaptiles.org` in source.
14. FACT Cluster and annotation symbol layers request `text-font ['Noto Sans Bold']` against the demotiles glyph endpoint — `ActiveVectorLayer.tsx:368`, `MapPage.tsx:6009`, `DrawControl.tsx:166`; annotation symbols request `icon-image "camera-15"` from the demotiles osm-bright sprite (`MapPage.tsx:6024`).
15. FACT `/api/tiles/traffic/{z}/{x}/{y}` returns a static 1×1 transparent PNG for every request — `server.ts:4484-4489`; therefore the `google-traffic` layer (registry `:970-985`, source `GoogleTrafficSource`) renders nothing while attributing "© Google Traffic".
16. FACT `GoogleMapsSource`'s header says the traffic source "carries four raster tile endpoints (mt0..mt3.google.com/vt?lyrs=traffic)" but the object has exactly one proxied URL — `src/sources/GoogleMapsSource.ts:13-14` vs `:85-92`.
17. FACT `/api/tiles/properties/...` reads the whole `property_data` collection with no limit, then `erfs` limited to 500 — `server.ts:4509`, `:4552`.
18. FACT geojson-vt indexes are `new geojsonvt(..., {maxZoom:20,indexMaxZoom:5})` for properties (`server.ts:4605`) and `{maxZoom:20,indexMaxZoom:7}` for the generic layer route (`server.ts:4722`); the generic `tileCache[layerId]` entry has **no TTL or eviction** (`:4690,4723`), unlike the properties route's 15-min `setTimeout` delete (`:4609-4611`).
19. FACT `/api/tiles/:layerId/:z/:x/:y.pbf` resolves tenant imports from Firestore `imported_geojson/{layerId}` and is mounted with **no authentication middleware** — `server.ts:4680-4701`.
20. FACT The provincial cadastre is hydrated once at process start from `…/SG_PlanningCadastre/MapServer/2/query?where=1=1&…&resultRecordCount=300` with a bare `fetch()` (no timeout) — `server.ts:4651-4678` — while the registry and source both describe it as "1.2M features" (`mapLayerRegistry.ts:252`, `WcgpSources.ts:169`).
21. FACT `src/data/wcg_provincial_cadastre_seed.json` exists (665 KB) and is the offline fallback read synchronously per process (`server.ts:4635-4639`).
22. FACT PMTiles is a real dependency (`package.json:99 "pmtiles": "^4.5.0"`) and `maplibregl.addProtocol('pmtiles', …)` runs at module init (`src/utils/maplibreConfig.ts:55-67`), but no source/registry entry or file uses a `pmtiles://` URL (repo-wide grep) — Decision D18 is registered, not adopted.
23. FACT `supercluster` (`package.json:112`) is used only by `src/backend/vectorTiles.ts`, which has no importers (probe grep) — the clustering path is dead; live point clustering is done by MapLibre's `cluster: true` GeoJSON source (`ActiveVectorLayer.tsx:310-317`, `clusterMaxZoom 14`, `clusterRadius 50`).
24. FACT Vector layers load through ArcGIS **query→GeoJSON**, not tiles, in the live page: `MapPage.tsx:5581` renders `ActiveVectorLayer` without `useVectorTiles`, so the tile branch at `ActiveVectorLayer.tsx:230-267` is unreachable from MapPage.
25. FACT `useVectorLayer` debounces `moveend` reloads at 500 ms — `src/hooks/useVectorLayer.ts:557-559` — and aborts in-flight requests on new load, deactivation, and unmount (`:432-436,531-538,580-585`).
26. FACT min-zoom gating returns "loaded 0 / zoomGated" rather than fetching — `useVectorLayer.ts:407-414`.
27. FACT Circuit breaker: 3 retries at 3000/6000/12000 ms on upstream outage strings, then a 60 s cooldown — `useVectorLayer.ts:497-508`.
28. FACT Lighthouse/webdriver detection suppresses all cold-start ArcGIS GeoJSON fetches — `useVectorLayer.ts:394-399`; the same UA check gates the five preference writers (`MapPage.tsx:1693,2142,2240,2257,2272,2286`) and `useLayerPreferences.ts:142-151,287-290`.
29. FACT Every `useVectorLayer` instance publishes the live MapLibre map to `window.maplibreMap` — `useVectorLayer.ts:544-546`.
30. FACT `ActiveVectorLayer` publishes layer data to `window.vectorActiveLayersData[layerId]` (`:170-181`), which `spatialAnalysisBus.collectAllVectorFeatures` reads (`spatialAnalysisBus.ts:418-431`) — cross-module global state is the analysis seam.
31. FACT `collectAllVectorFeatures` unconditionally appends the synthetic `CADASTRE_PARCELS_STORE` rectangles tagged `layerId: 'wcgp-cadastre-vector'` — `spatialAnalysisBus.ts:462-487`.
32. FACT `collectAllVectorFeatures` uses CommonJS `require()` twice inside a browser module (`spatialAnalysisBus.ts:466,495`) wrapped in `try/catch`; `vite.config.ts` defines no `require` shim (`:218-220` only defines `process.env.GOOGLE_MAPS_PLATFORM_KEY`) — INFERRED: both seams silently throw/fail in the built app, so neither the cadastre-store seam nor the mock-fixture flag ever contribute features in-browser.
33. FACT `SpatialComputationService.toEPSG3857` enforces `lat ∈ [-85.0511, 85.0511]` — `SpatialComputationService.ts:380` — and has no callers inside `src/` (probe grep), only `scripts/test_gis_valuation_invariants.ts:98`.
34. FACT `toEPSG4326` has no range/type guard at all — `SpatialComputationService.ts:393-398`.
35. FACT `calculateBuffer` rejects exact `[0,0]`, NaN, and `|lng|>180 || |lat|>90` — `SpatialComputationService.ts:777-785` — but accepts any `[0.0001, 0.0001]`.
36. FACT `rankComparables` silently substitutes Cape Town centroid `18.4241, -33.9249` when the anchor geometry cannot be resolved, and substitutes erf numbers/addresses via `Math.random()` when candidate records lack them — `SpatialComputationService.ts:797-841`.
37. FACT `validateGeometry` uses `turf.kinks` for self-intersection and returns `isValid:false` with reason "Cadastral geometry has severe self-intersections" — `SpatialComputationService.ts:454-495`; there is no ring-closure or winding check here (contrast `ZoningEnvelopeMassingService.ts:845-867`).
38. FACT `lib/arcgis.ts` bounds every viewport query at 500 records/chunk and 2 500 features total **only when a bbox is supplied**; with `bbox` null/undefined the caps become 1000/chunk and **100 000** features — `src/lib/arcgis.ts:150-152`. `getViewportBBox` returns `null` on any exception — `src/utils/getViewportBBox.ts:49-50`. INFERRED chain: a transient `getBounds()` failure converts a bounded viewport request into a metro-scale 100 k-feature request.
39. FACT `lib/arcgis.ts` proxied fetch sends no timeout/AbortSignal of its own (only the caller's signal) — `:52-66`; and HTML/non-JSON upstream responses are converted to `{fallback:true, features:[]}` and then treated as a *successful* page (`:189-196` stops nothing, `:273-279` ends pagination silently).
40. FACT `lib/arcgis.ts:348-387` mutates feature coordinates in place using SA-bounds heuristics and drops every Point outside `lon 16..33, lat -35..-22`; polygons/linestrings are passed through unvalidated (`:385-386`).
41. FACT `cctOpenDataClient.searchCCTParcels` builds an ESRI SQL `where` by raw string interpolation of user text — `src/source_connectors/cctOpenDataClient.ts:572-577` — and `queryCCTParcelById` interpolates `objectId` unvalidated — `:530`.
42. FACT `cctOpenDataClient` requests `outFields=*` on all four query paths — `:489,511,530,579` — there is no `COCT_LIVE_OUT_FIELDS` or `COCT_SEARCH_RESULT_CAP` constant anywhere in `src/` (probe grep), contradicting `docs/engineering/domains/spatial-and-projections.md`.
43. FACT `agent-core/tools/arcGisQuery.ts:115-116` caps `resultRecordCount` at `min(maxFeatures ?? 50, 200)` — two ArcGIS clients with different budgets, as documented.
44. FACT `/api/proxy` allowlist is 17 hosts with suffix matching (`hostname === domain || hostname.endsWith('.'+domain)`) — `server.ts:664-684`; it still lists `citymaps.capetown.gov.za` (`:666`) although registry change notes say that host is dead (`mapLayerRegistry.ts:65-68,76-78`); credentials in URL are rejected (`:688-690`); upstream failures are re-written as HTTP 200 `{fallback:true}` (`:764`); the upstream `fetch` has **no timeout** and retries 3× with 1 s/2 s backoff — `:731-751`.
45. FACT `src/lib/robustFetch.ts` advertises "AbortSignal-aware timeout" in its header (`:7,:43`) but contains no `AbortSignal`/timeout code — grep over the file matches only comment lines; retries are 5 × 2 000 ms exponential (`:67-68,85`).
46. FACT DrawControl exposes its MapboxDraw instance with `useImperativeHandle(ref, () => drawRef.current, [])` (`src/components/map/DrawControl.tsx:282`) while `drawRef.current` is assigned inside a passive `useEffect` (`:243`). React 19.3.0 implements `useImperativeHandle` as a **deps-gated layout** effect (`node_modules/react-dom/cjs/react-dom-client.development.js:9128-9141`), which runs before passive effects and never re-runs for `[]`. INFERRED (not browser-verified): the forwarded ref stays `null`, so MapPage's ~25 `drawRef.current?.…` programmatic calls (`:1635,1669,2705,2827,2855,2867,2937,3069,3119`) no-op and `handleDrawReady`'s pending-mode flush (`:2825`) never fires; MapboxDraw is created with `displayControlsDefault:false` and no `controls` prop (`DrawControl.tsx:194-204`, `MapPage.tsx:5686-5695`), so there is no alternative UI to enter draw modes.
47. FACT DrawControl binds `onCreate/onUpdate/onDelete/onSelectionChange` once, with the effect keyed only on `[map]` — `DrawControl.tsx:247-260,280` — so later callbacks/closures from the parent are never rebound.
48. FACT `snapGetFeatures` runs `map.queryRenderedFeatures()` with **no layer bbox filter** over every `layer-*` id on each snap interaction — `DrawControl.tsx:214-238`.
49. FACT The map canvas is deferred 50 ms (`MapPage.tsx:590`), basemap rasters revealed post-paint (`:1102-1107`), all Map children gated on `isMapReady` (`:4726`), and cold-start layers capped to 5 (`CRITICAL_LAYER_COUNT = 5`, `:2105-2106`).
50. FACT Five preference writers debounce at 2000 ms with epsilon guards on viewState — `MapPage.tsx:2149,2247,2262,2277,2299-2308`. A **sixth** writer for the same `opacities` field lives in `src/contexts/EnvironmentalContext.tsx:97-105`, so two independent states persist to the same Firestore field (last write wins).
51. FACT localStorage map session debounces at 1000 ms and migrates legacy ids through `resolveCanonicalId` on read — `src/hooks/useMapSessionPersistence.ts:169,124`; schema version 1 invalidates older payloads (`:108`).
52. FACT `clearAllMapLocalState()` removes the session key, all `capewise_layer_prefs_*` keys and both IndexedDB stores on logout — `useMapSessionPersistence.ts:140-155`.
53. FACT Registry exposes `getVectorLayerConfig` which returns a config with `url: ''` for url-less non-raster entries (only raster entries are filtered out) — `mapLayerRegistry.ts:1387-1398`; `VECTOR_LAYERS` itself is filtered on `!!l.url` (`:1402`), so url-less registry layers are simply **not renderable** through the vector path (they appear in LayerPanel and do nothing).
54. FACT `useVectorLayer.ts` keeps a 15-entry `FALLBACK_VECTOR_LAYERS` list duplicating registry URLs (`:103-238`), a third copy after `src/sources/*` URL constants (`OdpAmenitySources.ts:87-106`, `CctSources.ts:68-71`) — four locations for the same endpoints, with `CctSources.ts:56-59` explicitly acknowledging they "must stay in sync".
55. FACT `FALLBACK_VECTOR_LAYERS` is only used when the registry throws/returns empty — `useVectorLayer.ts:241-250`.
56. FACT `offlineCadastreService` seeds exactly 10 parcels (`CORE_CAPE_TOWN_SEED_FIXTURES`, runtime probe `SEEDS=10`, 10 with coordinates, 10 suburbs) into IndexedDB `capewise-cadastre-offline-v1` stores `records/geometries/shards` (`:158-162`), and `startProgressiveHydration()` posts those same 10 seeds to a Web Worker that only validates them (`:1027-1034`, `workers/cadastreHydrationWorker.ts:112-150`) — no network ingestion.
57. FACT `ZoningEnvelopeMassingService` `DMS_ZONING_DATABASE` holds 20 zones (probe of `:188-689`) and `getDmsZoningParams` resolves via exact key → regex map → keyword ladder → SR1 default, with a bounded 500-entry LRU-ish Map cache (`:690-751`).
58. FACT `calculateBuildableFootprint` insets uniformly by `(street+common)/2`, not per-edge — `ZoningEnvelopeMassingService.ts:1116,1171`; zero-setback zones skip the buffer and take the largest sub-polygon (`:1119-1166`).
59. FACT `createZoningEnvelopeFeature` sets extrusion `height = bulk.maxPermissibleHeightMeters` (wall plate) irrespective of `heightOption`, so `heightOption:'roof'` only changes `estimatedStoreys` — `:977` vs `:778-785`.
60. FACT `MapPage` massing falls back to a fabricated `areaSqm = 500` when the parcel area is unknown — `MapPage.tsx:945-949`.
61. FACT Heritage determination = `booleanPointInPolygon` over 5 hand-boxed rectangles, then `pointToPolygonDistance ≤ 50 m`, emitting `permitRequired: true` with "NHRA Section 34 permit … mandatory" — `src/services/planning/HeritageService.ts:129-176`; the dataset is 5 five-vertex rectangles (runtime probe: `features=5`, all `Polygon`, each ring `vertices=5`).
62. FACT MapPage renders a *different*, single-rectangle heritage overlay (`heritageOverlayGeoJson`, `:1264-1285`) when `activeLayers` contains the alias `'heritage_protection_overlay'` (`:5386`), independent of the registry's `heritage_protection` + `COCT_HERITAGE_BOUNDARIES` path.
63. FACT Two WebGL surfaces can coexist: the MapLibre canvas stays mounted with `display:none` when `is3DMap` is on (`MapPage.tsx:4441`), and `OverviewMiniMap` creates a second independent `<Map>` (`src/components/map/OverviewMiniMap.tsx:47`), documented as "dual-WebGL initialization" being deferred for Lighthouse (`MapPage.tsx:172`).
64. FACT `terrain` is set from a memo keyed on `showHillshade` and points at source `aws-terrarium` (`MapPage.tsx:3576-3579,4813-4833`); the DEM source only mounts when `showHillshade || is3DMap`.
65. FACT `useStableDrawOrder` moves every `gl-draw-*`/`guide` layer to the top on `styledata`+`idle`, debounced 320 ms, gated on `isStyleLoaded()` and `!isBasemapSwitching` (`src/components/map/MapCanvas.tsx:378-427`), invoked with deps `[baseMap, activeLayers, layerOpacities, historicalYear]` (`MapPage.tsx:1877`).
66. FACT `MAP_HIERARCHY` declares numeric levels (BASEMAP 0 … DRAW_TOP 100) (`MapCanvas.tsx:91-104`) but no JSX consumer uses them; actual order is JSX mount order — in MapPage the DrawControl mounts at `:5686` while planning overlays/imported layers mount later (`:5745-5838`, `:5822`), i.e. after draw, and are corrected only by the `moveLayer` sweeper.
67. FACT `EE_LAYERS_CATALOG` advertises 7 environmental raster layers (`src/hooks/useEnvironmentalLayers.ts:49-57`) at opacity 0.8; only `ee_ndvi` exists in `ALL_SOURCES` and its `data` is a statically empty FeatureCollection (`src/sources/EnvironmentalSources.ts:64-70`); registry opacity for `ee_ndvi` is 0.24 (`mapLayerRegistry.ts:870`) — 6 of 7 EE layers have no mountable source at all.
68. FACT `/api/earth-engine/tiles/...` proxies `earthengine.googleapis.com` with the key in the query string and no timeout (`server.ts:5304-5305`), and `/api/analytics/area-summary` returns literal "Unavailable — Earth Engine terrain computation not implemented" for elevation/slope (`server.ts:5332-5345`) — an honestly-disclosed stub.
69. FACT `/api/analytics/area-summary` interpolates `bbox[0..3]` from the request body into a BigQuery SQL string after only a length check (`server.ts:5322-5324,5358-5362`) and the SQL contains `string_agg(type, ', ' LIMIT 5)` (`server.ts:5353`), which is not valid BigQuery syntax — INFERRED: the BigQuery branch always throws into the `catch` at `:5368`, so `bqResults` never reflects real data.
70. FACT `vite.config.ts:218-220` inlines the **server-side** variable `process.env.GOOGLE_MAPS_PLATFORM_KEY` into the client bundle via `define`; no file under `src/` references `process.env.GOOGLE_MAPS_PLATFORM_KEY` (probe grep) — a build-time secret channel with no consumer.
71. FACT 16 modules still import the monolithic `@turf/turf` barrel, 9 of them as `import * as turf` (`src/pages/app/MapPage.tsx:354`, `src/utils/spatialFilter.ts:47`, `src/components/map/RightDetailDrawer.tsx:162`, `src/components/map/ArcGisSpatialGeoprocessingHUD.tsx:77`, `src/components/map/RadiusResultsPanel.tsx:56`, `src/hooks/useTransitCatchment.ts:26`, `src/services/valuationService.ts:65`, `src/services/neighborhoodProfile.ts:59`, `src/fixtures/mockParcelFixtures.ts:53`), while `MapPage.tsx:164` claims turf was tree-shaken to modular packages.
72. FACT `SpatialComputationService` and `spatialAnalysisBus` do use modular `@turf/*` imports and hand-build a `turf` shim object — `SpatialComputationService.ts:87-108`, `spatialAnalysisBus.ts:81-96`.
73. FACT `supercluster`, `geojson-vt`, `pmtiles`, `maplibre-gl ^6.11.2`, `react-map-gl ^8.1.2`, `@mapbox/mapbox-gl-draw ^1.5.2` are all declared (`package.json:90,93,94,95,99,104,112,31`).
74. FACT LayerPanel is registry-driven for all 7 categories plus a curated "Planning Intelligence Overlays" group — `src/components/map/LayerPanel.tsx:1096-1131` — but still carries a 24-entry hardcoded fallback list including ids absent from the registry (`flood_zones`, `wcgp-zoning`) at `:512-537`.
75. FACT The only role/tenant gate in LayerPanel is the "Private Tenant Data" section, conditioned on `profile?.tenantId` (`LayerPanel.tsx:1134-1162`); the registry itself has no role/tenant visibility field (`CanonicalLayerDefinition` `mapLayerRegistry.ts:148-171`).
76. FACT Super-admins are blocked from the map entirely unless impersonating — `MapPage.tsx:3598-3641` (`isSuperAdmin && browseMode==='admin' && !isImpersonating` → barrier screen).
77. FACT Map click routing branches on `layerId.includes(...)` against **legacy** ids (`wcgp-cadastre`, `wcgp-zoning`) plus canonical (`erf_boundaries`, `zoning_dms`, `general_plans`) — `MapPage.tsx:4593-4600`.
78. FACT `getLiveErfRecord` is awaited inside the `onClick` handler for every map click (`MapPage.tsx:4655`), with `queryCCTParcelsByCoords`+`queryCCTZoningByCoords` issued as a `Promise.all` (`cctOpenDataClient.ts:814-817`) and a 300-entry/15-min LRU in front (`:131`).
79. FACT Export of the map is a raster snapshot only: `canvas.toDataURL('image/png')` with `preserveDrawingBuffer` force-cast — `MapPage.tsx:3495-3508, 4486`.
80. FACT `docs/engineering/domains/spatial-and-projections.md:100` mandates dense cadastre layers "must not render below zoom 14", while registry and fallback set `minZoom/minzoom 13` (`mapLayerRegistry.ts:218,319`; `useVectorLayer.ts:112,124`).

---

## 4. Partially Implemented / Stubs

1. **`google-traffic`** — full registry entry, source, opacity, legend, attribution; server always returns a transparent 1×1 PNG (`server.ts:4485-4489`). Cosmetic layer.
2. **PMTiles (Decision D18)** — protocol registered, zero `pmtiles://` sources, zero `.pmtiles` assets.
3. **`src/backend/vectorTiles.ts`** (supercluster tenant clustering, `generateVectorTiles`/`getTilePbf`) — implemented, self-documented as "provisional", zero importers.
4. **`useVectorTileCache`, `useGoogleMapTiles`, `tileCacheService`+`useOfflineTileFallback` (via unimported `MapContainer`)** — all unwired.
5. **`spatialWorkerBridge` + `spatial.worker.ts`** — buffer/intersection/bbox offload with a synchronous fallback exists, but only the orphaned `MapToolsZone` references it → the live page computes on the main thread.
6. **`src/pages/app/map/*Zone.tsx` (1 214 lines)** — a full second composition of the map workspace with no importer.
7. **`toEPSG3857` / `toEPSG4326`** — the "sanctioned" projection helpers have no `src/` callers; the actual render reprojection is implicit inside MapLibre.
8. **EE layers** — 7 advertised, 1 mounted, that 1 has a permanently empty GeoJSON source; `/api/earth-engine/tiles` requires a server key that is not in `.env.example`.
9. **`sa_deeds`, `deeds-registration`, `property24`, `flood-risk`, `compliance-risk`, `wcgp-zoning-raster`, `openaerialmap`** — declared in registry/catalog with attribution/licence but `status:'failed'|'offline'`; `AerialSources` isn't even aggregated.
10. **22 registry layers have no `url` and no `mapLibreSource`** — selectable in LayerPanel, render nothing (e.g. `general_plans`, `buildable_envelope`, `sdf`, `land_use_overlay` real-data path, `building_heights`, `drone_ortho`, `osm_geofabrik_sa`, `contours` registry entry vs separately-mounted tile, all 6 `odp_*`/amenity duplicates without url).
11. **`offlineCadastreService`** — "offline-first client cadastre" is 10 hand-authored parcels; the Web-Worker "progressive hydration" re-validates those same 10 records; no bulk ingestion exists.
12. **Heritage register** — 5 rectangles labelled "promulgated/authoritative/statutory"; `HeritageService` derives permit-required legal statements from them.
13. **`contours` tile route** — `/api/tiles/contours/...` has no dedicated handler; resolves via the generic route to Firestore `imported_geojson/contours`, so it 204s unless someone imported that doc.
14. **Draw tool programmatic control** — see Fact 46 (`useImperativeHandle` deps `[]`), pending-mode flush, and stale-closure bindings; needs browser verification.
15. **`exportScope === 'active-layers'`** — returns fabricated land-use/infrastructure features (`ExportDataModal.tsx:157-198`) instead of the live layer data.
16. **`OverlayRegistryContext`** — a context shim re-exposing a Zustand store (`store/overlayRegistryStore`) with a hardcoded 6-id union; `time_series`/`legend` map only partially.
17. **`SpatialDiagnosticsOverlay`** — reads console/network log lines filtered by `/api/parcels` (`SpatialDiagnosticsOverlay.tsx:281`), i.e. diagnostics keyed on an endpoint pattern that is not the live `/api/proxy` path.
18. **`landUseOverlayGeoJson`** (`MapPage.tsx:1225`) — declared, unused.
19. **`showLegacyRadiusPath`** (`MapPage.tsx:1396,5537,7038`) — deliberate dormant code behind a localStorage flag.
20. **`FALLBACK_VECTOR_LAYERS`** — dormant duplicate registry that only activates if the real registry fails.

---

## 5. Risks & Weaknesses

**A. Correctness / data-integrity**
1. Fabricated parcel records (`getDynamicFallbackRecord`, `cctOpenDataClient.ts:591-716`) produce believable erf numbers, addresses, valuations and a circular "geometry" for any click where the live query misses; only `status:'demo'` distinguishes them, while the id shape mimics real records (`wcgp-<random>`).
2. Synthetic demo rectangles enter the shared analysis pool under an authoritative-looking `layerId` (`spatialAnalysisBus.ts:462-487`) and feed the tiles route (`server.ts:4576-4597`).
3. `flood_zones` alias collision silently re-routes any consumer that uses that id to `planning_floodlines`.
4. Null-Island threshold varies by path (exact 0 vs 1e-4 vs 1e-7), so "guarded" is path-dependent.
5. `arcgis.ts` heuristic coordinate repair mutates data in place and drops valid non-SA points; polygons are never validated there.
6. `toEPSG4326` is unguarded; `rankComparables`/`reprojectLoToWgs84` substitute hard-coded Cape Town coordinates on failure.
7. Setback model uses a single averaged inset for street/common/rear — not per-edge statutory geometry (`ZoningEnvelopeMassingService.ts:1116`).
8. Massing extrusion ignores `heightOption` for height (`:977`), and defaults area to 500 m².

**B. Performance / fetch storms**
9. Live vector layers are viewport **queries**, not tiles: N active queryable layers × `moveend` reload every 500 ms × (count request + ⌈2500/500⌉ chunked POSTs) all through one `/api/proxy` — with only the Lean-Core cap of 5 layers on cold start to limit it.
10. If `getBounds()` throws, `bbox=null` lifts the cap from 2 500 to **100 000** features per layer (`arcgis.ts:150-152`).
11. Three `url`s are duplicated between registry ids → double fetch for the same endpoint when both ids are active.
12. `/api/tiles/properties/...` performs an **unbounded** Firestore collection read (`server.ts:4509`) and a synchronous geojson-vt index build inside the first request's latency window.
13. Generic `tileCache[layerId]` never expires → per-process unbounded memory growth; index build is per-layer, synchronous, single-threaded.
14. No timeout anywhere on the GIS upstream chain: `/api/proxy` (`server.ts:736`), EE tiles (`:5305`), provincial-cadastre startup fetch (`:4654`), `robustFetch` (despite its header claim), `lib/arcgis.ts` proxied fetch.
15. `snapGetFeatures` calls unbounded `queryRenderedFeatures()` across all `layer-*` layers on every draw interaction.
16. Two live MapLibre contexts (main + OverviewMiniMap) plus a third Google map when 3D is enabled, with the MapLibre canvas merely `display:none`.
17. `moveLayer` sweeper fires on every `idle` and `styledata` (debounced 320 ms) and can issue one `moveLayer` per draw layer.
18. 9 barrel-wide `import * as turf from '@turf/turf'` sites defeat the documented tree-shaking; `mapLayerRegistry.ts` statically imports the heritage GeoJSON, pulling it into every consumer of the registry.

**C. State / persistence**
19. Two writers for `userPreferences/{uid}.opacities` (`MapPage.tsx:2247` and `EnvironmentalContext.tsx:98`) with independent states → clobbering.
20. `useLayerPreferences.ts:89` declares `let syncInFlight = false` **inside the hook body**, so the "single-flight guard" is re-created each render and cannot prevent concurrent queue drains (the very P1 defect the comment claims to fix).
21. Preference state is triple-stored (Firestore + IndexedDB + `capewise_layer_prefs_{uid}` localStorage) plus a fourth localStorage session key; drift is resolved by "Firestore wins" prose, not code.
22. Global window side-channel (`window.maplibreMap`, `window.vectorActiveLayersData`, `window.vectorActiveLayersDiagnostics`, `window.pmtilesProtocol`) is load-bearing for analysis and diagnostics — no encapsulation, multi-map unsafe.

**D. Security / tenancy / build**
23. `searchCCTParcels` and `queryCCTParcelById` interpolate user input into ESRI `where` (SQL-injection-equivalent against FeatureServer JSON) — `cctOpenDataClient.ts:530,572-577`.
24. `bbox` interpolated into a BigQuery SQL string with no numeric validation — `server.ts:5358-5362`.
25. `/api/tiles/:layerId/:z/:x/:y.pbf` is unauthenticated and reads `imported_geojson/{layerId}` — tenant imports are addressable by id guess; `layerId` is also echoed as the MVT `source-layer` name (`:4731`).
26. `vite.config.ts:219` inlines `process.env.GOOGLE_MAPS_PLATFORM_KEY` into the client bundle with zero client consumers — a secret-in-bundle vector (dist/ present; values deliberately not inspected here).
27. `/api/proxy` suffix matching (`endsWith('.'+domain)`) is broad; allowlist retains a dead host; it is unauthenticated by design.
28. `LayerPanel` has no per-layer role/tenant gating beyond `imported_geojson`; the registry type has no visibility field, so "tenant/user visibility" per layer is effectively unimplemented.

**E. UX / a11y / rendering**
29. `demotiles` glyph + sprite endpoints are production-loaded (`MapPage.tsx:3544,3584`) while text layers request `Noto Sans Bold` and `camera-15` icon — INFERRED missing-glyph/sprite failures; `index.html:40` preconnects to demotiles.
30. Basemap choices `roadmap/light/topo/esri-*` are functional no-ops (Fact 12).
31. `SourceManager` opacity for a cadastre layer is `min(ZONING_OPACITY.cadastreFill, themeConfig.cadastreOpacity||0.08) * opacity` — a user slider set to 1 still yields ≤ 0.08 fill; slider semantics are misleading.
32. Lighthouse detection via `navigator.webdriver`/UA disables both data loading and persistence, so automated runs are not representative of the real code path (and the app's own behaviour changes based on UA).
33. `ExportDataModal` KML writer interpolates unescaped property values into `<name>` (XML injection / corrupt file).
34. `getLiveErfRecord` is awaited inside the map `onClick` without a client timeout — a slow municipal upstream freezes the click→drawer pipeline (`isFetchingFeature` only).

---

## 6. Doc-vs-Reality Divergences

| # | Claim (source) | Reality (code) |
|---|---|---|
|1|`MapPage.tsx:160` "Updated glyphs endpoint from demotiles to fonts.openmaptiles.org"|`MapPage.tsx:3544,3584` still `demotiles.maplibre.org`; no `openmaptiles` string in `src/`. Repo's own QA report already flags this (`docs/testing/app-map-qa-report.md:775-776`).|
|2|`docs/engineering/domains/spatial-and-projections.md:100` "Dense cadastre/parcel layers must not render below zoom 14"|`minZoom 13` for `erf_boundaries`/`zoning_dms` (`mapLayerRegistry.ts:218,319`; `useVectorLayer.ts:112,124`).|
|3|same doc: `COCT_LIVE_OUT_FIELDS` is "the single authority for parcel outFields"; `COCT_SEARCH_RESULT_CAP` is 10|Neither identifier exists; all four queries use `outFields=*` and a literal `resultRecordCount=10`.|
|4|same doc: "`toEPSG3857` is the sanctioned way to reach planar metres"|No `src/` caller at all (`docs/ai/spatial-compliance-matrix.md:37` independently says "Has NO external callers").|
|5|`AGENTS.md §4` "all five preference-sync effects debounce at 2000 ms"|"Five" is incomplete: `EnvironmentalContext.tsx:97-105` is a sixth 2000 ms writer of the same `opacities` field.|
|6|`AGENTS.md §4` matrix lists `viewState/mapTheme/baseMap/defaultViews/opacities` only|Also persisted: localStorage session (`useMapSessionPersistence`), IndexedDB + `capewise_layer_prefs_*` mirrors, and `layerPanelOpenGroups` (`LayerPanel.tsx:542`).|
|7|`src/sources/index.ts:12` (no hardcoded entry count — asserted by `scripts/all-sources-parity.test.ts`)|21 (runtime probe).|
|8|`WcgpSources.ts:13-14` "minzoom 12, maxzoom 20"|`minzoom: 10` (`:78`).|
|9|`GoogleMapsSource.ts:13-14` "four raster tile endpoints (mt0..mt3.google.com)"|one proxied endpoint (`:88`).|
|10|`robustFetch.ts:7,43` "enforces an AbortSignal-aware timeout"|no timeout code in the file.|
|11|`MapPage.tsx:164` "Tree-shook @turf/turf using modular @turf/* packages"|16 modules import the barrel, 9 as `import * as turf`.|
|12|`mapLayerRegistry.ts:5-11` "unifying … fragmented ALL_SOURCES, VECTOR_LAYERS, layerCapabilityRegistry and LayerPanel allLayers into one source of truth"|LayerPanel still owns a 24-entry hardcoded list (`LayerPanel.tsx:512-537`); `useVectorLayer` still owns 15 fallback entries; sources own the URL constants. Four copies of endpoint data remain.|
|13|`mapLayerRegistry.ts:200` "Merges: ALL_SOURCES (12) + VECTOR_LAYERS (10) + layerCapabilityRegistry (20)"|Runtime: ALL_SOURCES 21, url-bearing vector configs 18, registry 59.|
|14|`mapLayerRegistry.ts:252` / `WcgpSources.ts:169` "1.2M features"|Server loads at most 300 upstream records (`server.ts:4653`) or a 665 KB seed JSON.|
|15|`offlineCadastreService` "instant 0ms address … lookups", "progressive background hydration"|10 seed parcels only; the worker re-validates the same 10.|
|16|`coctHeritageBoundaries.ts:5-9,44` "Statutory spatial boundaries", "authoritative", "Winding order adheres to RFC 7946"|5 five-vertex bounding rectangles; winding claim TBD (not computed here).|
|17|registry `google-traffic`, `flood-risk`, `sa_deeds`, `crime_heatmap`, `solar_potential`, `development_applications`, `shared_annotations`, `land_use_overlay`, `infrastructure_overlay`, `zoning_intensity` present with attributions/licences|`google-traffic` = transparent PNG; the rest = empty sources, offline status, or hardcoded mock geometry in MapPage/ExportDataModal.|
|18|`AGENTS.md §3` "one code path (`toEPSG3857`) clamps latitude to ±85.0511"|True for that function, but it is unreachable from the app; the live lat clamp of ±85.0511 is MapLibre-internal.|
|19|`AGENTS.md §12`/docs mention PMTiles + `geojson-vt` hybrid tiling (D18)|`geojson-vt` is live for 2 tile routes; PMTiles and `supercluster` are registered-but-unwired.|
|20|`MapCanvas.tsx` `MAP_HIERARCHY` levels imply enforced ordering|JSX order is the de-facto order; only `gl-draw-*` is force-corrected via `moveLayer`.|
|21|`AGENTS.md §11` / docs list MapPage as 7 183 lines (tasking brief)|`wc -l` = 7 186 at analysis time.|
|22|`docs/gis/map-centric-workflow-audit.md:68` presents `toEPSG3857/toEPSG4326` as an active sub-metre conversion path|No production callers; `toEPSG4326` additionally unguarded.|

---

## 7. Open Questions

1. Was the `useImperativeHandle(…, [])` defect (Fact 46) ever observed in a browser? Needs a Playwright run of the draw toolbar (polygon → confirm vertex → finish) — the repo's `e2e-verification/*` probes were mid-edit during this analysis, so no evidence either way.
2. Do `Noto Sans Bold` glyphs and the `camera-15` sprite icon actually resolve from `demotiles.maplibre.org`? Not verifiable read-only; determines whether every cluster count/annotation label renders.
3. Which tenant-visible/role-based layer gating is intended but unimplemented? The registry type carries no `roles`/`tenantIds` field — is per-layer authorization expected to live in Firestore rules only?
4. Is `src/pages/app/map/*Zone.tsx` a pending refactor (intended replacement for MapPage) or abandoned? No roadmap reference located in this pass.
5. Does any real tenant populate Firestore `imported_geojson` such that `/api/tiles/contours/…` and `/api/tiles/{layer}/…` ever return data? Requires live project access.
6. Is `property_data` ever non-empty in `capewise-fd-dev`? The unbounded collection read (Fact 17) is only as expensive as that collection.
7. Should `GOOGLE_MAPS_PLATFORM_KEY` be client-defined at all (`vite.config.ts:219`) or is that leftover to be removed? Security decision, not code-derivable.
8. Are the 5 offline/failed sources (`deeds-registration`, `property24`, `flood-risk`, `compliance-risk`, `wcgp-zoning-raster`) planned integrations or dead catalog entries?
9. What is the intended relationship between registry `heritage_protection` (COCT_HERITAGE_BOUNDARIES) and MapPage's `heritage_protection_overlay` synthetic rectangle — migration leftover?
10. Is the averaged-setback buildable footprint accepted as a documented approximation, or is per-edge (street-side vs common-boundary) inset required by the statutory model?
11. Should the six-EE-layer catalog be reduced to the one mounted (and empty) NDVI entry?
12. Is there any test that pins `resolveCanonicalId('flood_zones')`? No test observed; behaviour is fold-order dependent.
13. Does `preserveDrawingBuffer` (force-cast) have measurable memory/perf cost on low-end GPUs, given it is unconditional?
14. What is the target behaviour when both MapPage and EnvironmentalContext hold opacity state for the same EE layer?
