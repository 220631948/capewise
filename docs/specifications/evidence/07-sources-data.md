<!--
FILE: docs/specifications/evidence/07-sources-data.md
PURPOSE: Forensic evidence pack from the 2026-10-07 repository audit that underpins the docs/specifications/ suite.
LAST-VERIFIED: 2026-10-07 (imported verbatim from the /tmp/capewise-spec forensic scratch tree on 2026-10-07; secret values redacted at import, nothing else altered.)
CHANGE NOTES: No secret patterns found; unchanged.
  - 2026-11-30: repository-location line rewritten to "this repository's working tree". It previously named `/home/mr/Desktop/firebase-project`, an unrelated checkout that is not present on this machine. Wording only — no citation, line number, probe result or verdict was re-run or changed.
-->

# Evidence Pack 07 — sources-data (External Data Sources, Ingestion, Search)

Domain: `sources-data`
Repo: this repository's working tree (all citations below are repository-relative)
Mode: READ-ONLY forensic analysis. No repo file was created, modified, or deleted.
Probes: live `curl` GET requests were issued against public upstreams (read-only, `--max-time 20-25`). Probe artifacts written only under `/tmp/capewise-spec/probe/`.
Tag convention: **FACT** (file:line or command actually run) / **INFERRED** (chain stated) / **TBD**.

---

## 1. Scope

Covered: `src/sources/**` (9 files), `src/source_connectors/cctOpenDataClient.ts`, `src/data/**` (4 files), `src/backend/{algolia,indexingTrigger,searchApi,vectorTiles,firebase,index}.ts`, `src/components/search/OmniSearchPalette.tsx`, `src/pages/SourcesPage.tsx`, `src/pages/SourceDetailPage.tsx`, `src/pages/app/DataStatusDashboard.tsx`, `src/registry/**`, `src/fixtures/**`, `scripts/seed.ts`, `src/jobs/**`, `src/workers/**`, scheduling mechanisms (`server.ts`, `functions/`, `.github/workflows/`), plus the adjacent ingestion/search surface found by concept search: `src/services/openDataCatalogService.ts`, `src/services/geospatialProviders/**` (10 files), `src/services/osmQueryService.ts`, `src/services/DataGovernor.ts`, `src/lib/{arcgis,algolia,robustFetch}.ts`, `src/hooks/{useSourceCatalog,useVectorLayer,useErfSearch,useEnvironmentalLayers,useEarthEngineAccess,useSapsCrimeData}.ts`, `src/contexts/{ConnectionHealthContext,EnvironmentalContext}.tsx`, `src/types/{dataset-registry,openData}.ts`, `src/utils/{capeTownMunicipalSearch,apiConfig}.ts`, `firestore.rules`, `firebase.json`, `functions/src/*`, and every `/api/*` route in `server.ts` that touches an upstream.

Out of scope (owned by other domains): Firestore tenancy/authz internals, Postgres planning schema content, Gemini prompt design, MapLibre styling.

Evidence precedence applied: code > schema > tests > config > types > UI > docs > comments.

---

## 2. Inventories

### 2.1 Upstream data sources referenced anywhere in executable code (exhaustive)

| # | Upstream | URL(s) in code | Auth model | Data pulled | Env var NAME supplying credential | Reachable? (probed 2026-10-07) |
|---|---|---|---|---|---|---|
| 1 | CoCT Property FeatureServer (ArcGIS Online org `nyYfO9SxHU2ChQd9`) | `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0` (`src/config/cctOpenDataConfig.ts:36`, `src/sources/CctSources.ts:69`, `src/registry/mapLayerRegistry.ts:221`, `src/hooks/useVectorLayer.ts:107`, `src/agent-core/tools/arcGisQuery.ts:59`, `server.ts:851`) | Public, tokenless ArcGIS REST | Parcel geometry + `TAG_VALUE/ADRS_*/Shape__Area/MUNICNAME/OFC_SBRB_NAME` | none | **200 OK, 1 feature** |
| 2 | CoCT Zoning FeatureServer | `.../arcgis/rest/services/Zoning/FeatureServer/0` (`src/config/cctOpenDataConfig.ts:37`, `src/sources/CctSources.ts:71`, `src/registry/mapLayerRegistry.ts:322`, `src/hooks/useVectorLayer.ts:120`, `server.ts:852`) | Public | DMS zoning polygons (`INT_ZONE_DESC`, `CODE_DESC`) | none | **200 OK** |
| 3 | CoCT ArcGIS org services directory | `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/ArcGIS/rest/services?f=json` (`src/services/openDataCatalogService.ts:468`) | Public | Live service discovery for the Explorer "Live Search" tab | none | **200 OK — 48 FeatureServices listed** |
| 4 | CoCT ODP amenity FeatureServers (`esapqa` internal-facing AGS host, `agsext`/`Theme_Based` form) | `src/sources/OdpAmenitySources.ts:87-106` (8 URLs); `src/registry/mapLayerRegistry.ts:597,614,630,647,664,686,702,719,756,777,798,819,840`; `src/hooks/useVectorLayer.ts:129-196` | Public, tokenless | Parking, railway, road centerlines, split zoning, libraries, health, MyCiTi stops, parks, schools, sports grounds, taxi routes, substations, informal trading | none | **200 OK** (probed `/ODP_SPLIT_6/FeatureServer/10`, `/6`, `/ODP_SPLIT_12/5`, `ODP_SPLIT_6/8`) |
| 5 | CoCT ODP amenity FeatureServers (`Hosted` form — DIFFERENT path) | `src/services/openDataCatalogService.ts:219,237,255,273,291` (`https://esapqa.capetown.gov.za/arcgis/rest/services/Hosted/ODP_SPLIT_{1,2,4,6}/FeatureServer`) | Public | Same 5 curated datasets in the Explorer catalog | none | **503 Service Unavailable** (probed `/Hosted/ODP_SPLIT_6/FeatureServer/10/query` and `/Hosted/ODP_SPLIT_4/FeatureServer/0/query`) |
| 6 | CoCT suburb valuations GV2022 vs GV2025 | `.../arcgis/rest/services/Valuations_Suburbs_for_2022_and_2025/FeatureServer/0` (`src/services/openDataCatalogService.ts:93`) | Public | Suburb-level median land extent / GV2022 / GV2025 | none | **200 OK** (returned `"fields":[]` with `outFields` omitted) |
| 7 | CoCT urban tree canopies | `.../arcgis/rest/services/Tree_Canopies/FeatureServer` layerId 1 (`src/services/openDataCatalogService.ts:111-112`) | Public | LiDAR-derived canopy polygons | none | **200 OK** (layer 1 probed) |
| 8 | CoCT wetlands | `.../arcgis/rest/services/Wetlands/FeatureServer/0` (`:129`) | Public | Wetland/aquatic polygons | none | **200 OK** |
| 9 | CoCT building plan approvals 2014-2025 | `.../arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0` (`:147`) | Public | Approval records (table) | none | **200 OK** |
| 10 | CoCT C3 service requests 2023→20 May 2026 | `.../arcgis/rest/services/Service_Requests_2023_until_20_May_2026/FeatureServer/0` (`:165`) | Public | Service-request points | none | **200 OK** |
| 11 | CoCT suburb water billing 2021→Mar 2026 | `.../arcgis/rest/services/Suburb_Level_Water_Billing_2021_to_March_2026/FeatureServer/0` (`:183`) | Public | Consumption/billing polygons | none | **200 OK** |
| 12 | CoCT air quality PM10 2022-2024 | `.../arcgis/rest/services/Air_Quality___Particulate_Matter(PM10)_2022_to_2024/FeatureServer/0` (`:201`) | Public | PM10 station points | none | **200 OK** |
| 13 | CoCT property disposals Jan 2025→Jun 2026 | `.../arcgis/rest/services/Property_Disposals_Jan_2025_to_June_2026/FeatureServer/0` (`:327`) | Public | Disposal/auction table | none | **200 OK** |
| 14 | WCG Surveyor General cadastre MapServer | `https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2` (`server.ts:4653`, `src/registry/mapLayerRegistry.ts:244`) | Public | Farm portions / erf polygons, `TAG_VALUE`, `GEOM_AREA`, `RD_name` | none | **200 OK, 1 feature** |
| 15 | WCG AfriGIS admin boundaries MapServer (export) | `https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/AfriGIS_MainAdminBoundaries/MapServer/export?...layers=show:13,17...f=image` (`src/sources/WcgpSources.ts:226`) | Public | Raster PNG admin boundaries | none | **200 OK** |
| 16 | WCG DEADP Provincial SDF MapServer (export) | `https://gis.westerncape.gov.za/server2/rest/services/DEADP/WC_Provincial_Spatial_Development_Frameworks/MapServer/export?...f=image` (`src/sources/WcgpSources.ts:184`) | Public | Raster provincial zoning overlay | none | **200 OK, image/png, 886 bytes** — reachable although the catalog marks the source `status: 'offline'` |
| 17 | WCG legacy `/server/` MapServer root | `https://gis.westerncape.gov.za/server/rest/services?f=json` (`src/services/geospatialProviders/WesternCapeProvider.ts:176`; `.../server/rest/services` as curated `serviceUrl` `src/services/openDataCatalogService.ts:309`) | Public | Health probe + provincial cadastre query | none | **404 Not Found** — wrong host generation (`/server` vs live `/server2`) |
| 18 | ArcGIS Open Data v3 datasets API | `https://opendata.arcgis.com/api/v3/datasets` (`src/config/cctOpenDataConfig.ts:38` `openDataPortalQueryUrl`) | Public | (declared only) | none | **400** for `?q=...&limit=2` (`'limit' is an invalid parameter`). **FACT: the constant is never referenced by any code** — only `src/config/cctOpenDataConfig.ts:17,38`. Dead config. |
| 19 | NASA EOSDIS FIRMS (VIIRS NOAA20 NRT) | `https://firms.modaps.eosdis.nasa.gov/api/area/csv/{KEY}/VIIRS_NOAA20_NRT/17.5,-35.0,24.5,-30.5/1` (`server.ts:3736`) | **Map key in URL path** | Active thermal-anomaly hotspots as CSV | `FIRMS_MAP_KEY` (server only; `server.ts:3721`) | not probed (key required). Without key → returns empty FeatureCollection + `provenance.status: keyless_baseline_monitoring` (`server.ts:3723-3732`) |
| 20 | USGS Earthquake Hazards feeds | `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson` (`src/services/geospatialProviders/UsgsSeismicProvider.ts:91`), `.../all_month.geojson` (`UsgsSeismicProvider.ts:231`, `server.ts:3789`) | Public | Global quakes, filtered in-process to Southern Africa bbox `[16,-35.5,33,-22]` | none | **200 OK — 10,604 features** (monthly feed) |
| 21 | Open-Meteo forecast API | `https://api.open-meteo.com/v1/forecast?...` (`server.ts:3574`, `src/services/geospatialProviders/OpenMeteoWeatherProvider.ts:84,172`) | Public (no key) | Current weather (9 fields), Africa/Johannesburg tz | none | **200 OK** |
| 22 | Open-Meteo Air Quality (CAMS modelled) | `https://air-quality-api.open-meteo.com/v1/air-quality?...` (`server.ts:3604`) | Public | US_AQI, PM2.5, PM10, NO2, O3, SO2, CO | none | not probed |
| 23 | OpenAQ v3 | `https://api.openaq.org/v3/locations?coordinates=..&radius=10000&limit=1` and `/v3/locations/{id}/latest` (`server.ts:3625,3632`) | **`X-API-Key` header** | Measured station + latest readings | `OPENAQ_API_KEY` (`server.ts:3620`) | not probed (key required); optional — silently skipped when unset |
| 24 | Overpass API mirrors | `https://overpass-api.de/api/interpreter` (`src/services/geospatialProviders/OsmTransportProvider.ts:86`, `src/services/osmQueryService.ts:61`, `server.ts:1607`), `https://overpass.kumi.systems/api/interpreter` (`OsmTransportProvider.ts:87`, `osmQueryService.ts:62`), `https://maps.mail.ru/osm/tools/overpass/api/interpreter` (`osmQueryService.ts:63`) | Public | Transit stops/amenities via Overpass QL | none | not probed. **FACT: `maps.mail.ru` mirror is NOT in the `/api/proxy` allowlist** (`server.ts:664-682`) and is contacted directly from the browser. |
| 25 | Nominatim (OSM geocoding) | `https://nominatim.openstreetmap.org` (allowlisted `server.ts:671`; agent-core `src/agent-core/tools/osmGeocoder.ts:253`) | Public, UA-required | Reverse/forward geocode | none | not probed |
| 26 | OpenCage geocoder | `src/services/geocodingService.ts:71` | Public API key in **client bundle** | Geocode | `VITE_OPENCAGE_API_KEY` | n/a |
| 27 | Element84 Earth Search (STAC) | `https://earth-search.aws.element84.com/v1/search`, `/v1` (`src/services/geospatialProviders/StacSentinelProvider.ts:273,281`) | Public | Sentinel-2 L2A scene search, `limit: 20` | none | **200 OK** |
| 28 | Microsoft Planetary Computer STAC | `https://planetarycomputer.microsoft.com/api/stac/v1/search` (`StacSentinelProvider.ts:274`, used as fallback at `:673`) | Public | Same, fallback | none | not probed |
| 29 | Google Earth Engine tile API | `https://earthengine.googleapis.com/v1beta/projects/earthengine-public/maps/{mapId}/tiles/{z}/{x}/{y}?key={apiKey}` (`server.ts:5304`) | **API key in query string, server-side** | Raster tiles (Landsat annual / NDVI / DynamicWorld / SRTM map IDs) | `GOOGLE_EARTH_ENGINE_API` (`server.ts:5223,5285`), `EE_SERVICE_ACCOUNT` (`server.ts:5224`, status only) | not probed (no key) |
| 30 | Google Maps Platform — raster tiles | `https://tile.googleapis.com/v1/createSession?key=` (`server.ts:3942`), `/api/maps/tiles/:session/:z/:x/:y` (`server.ts:3969+`) | Key server-side, session token client-held | Roadmap/satellite/hybrid tiles | `GOOGLE_MAPS_PLATFORM_KEY`; fallbacks `VITE_GOOGLE_MAPS_PLATFORM_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, `GOOGLE_MAPS_API_KEY` (`server.ts:3911-3914`) | n/a |
| 31 | Google Maps Platform — legacy JS/Places/Distance | `https://maps.googleapis.com/maps/api/elevation/json` (`server.ts:4131`) + `maps.googleapis.com` (5 refs) | Key server-side | Elevation | `GOOGLE_MAPS_PLATFORM_KEY` | n/a |
| 32 | Google Places API (New) | `https://places.googleapis.com` (7 refs in `server.ts`) | Key server-side, `X-Goog-Api-Key`/field mask | Autocomplete, place details, nearby search | `GOOGLE_MAPS_PLATFORM_KEY` | n/a |
| 33 | Google Routes / Address Validation / Solar | `routes.googleapis.com`, `addressvalidation.googleapis.com`, `solar.googleapis.com` (`server.ts`) | Key server-side | Directions, address validation, solar potential | `GOOGLE_MAPS_PLATFORM_KEY`, `GOOGLE_SOLAR_API_KEY` (`server.ts:1634`) | n/a |
| 34 | BigQuery public OSM dataset | `bigquery-public-data.geo_openstreetmap.planet_features` (`server.ts:5354`); `bigquery-public-data.openstreetmap.planet_features` (client-side SQL templates `src/pages/app/AnalyticsPage.tsx:886-903`) | **ADC / service account** | Feature counts + types within a bbox | `GOOGLE_APPLICATION_CREDENTIALS`, `BIGQUERY_PROJECT_ID` (`server.ts:5424`) | n/a |
| 35 | Algolia | `algoliasearch(appId, apiKey)` server (`src/backend/algolia.ts:56`, `server.ts:1314`); `liteClient` browser (`src/lib/algolia.ts:122`) | Server: `ALGOLIA_ADMIN_KEY`/`ALGOLIA_API_KEY`. Browser: `VITE_ALGOLIA_SEARCH_KEY` | Property search + autocomplete indices | see §2.9 | n/a |
| 36 | Azure Blob Storage | `server.ts:5509-5632` (SAS mint) | Short-lived server-minted SAS scoped `users/{uid}/` | User uploads (not a source dataset, listed for completeness) | `AZURE_STORAGE_CONNECTION_STRING`, `AZURE_STORAGE_ACCOUNT`, `AZURE_STORAGE_CONTAINER`, `VITE_STORAGE_PROVIDER`, `VITE_AZURE_STORAGE_ENDPOINT`, `VITE_AZURE_STORAGE_CONTAINER` | n/a |
| 37 | NASA GIBS WMTS | `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/2022-04-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg` (`src/sources/AerialSources.ts:103`) | Public | Static shaded-relief imagery, hard-coded date | none | Direct browser tile fetch — **NOT proxied and NOT allowlisted** (host absent from `server.ts:664-682`) |
| 38 | OpenAerialMap | `https://tiles.openaerialmap.org/mosaic/{z}/{x}/{y}.png` (`src/sources/AerialSources.ts:67`) | Public | Drone imagery mosaic | none | Catalog says `status:'failed'`; host not allowlisted; the source is **not registered in `ALL_SOURCES`** (`src/sources/index.ts:48-49`) |
| 39 | SANBI BGIS | `https://bgis.sanbi.org/` (`src/hooks/useSourceCatalog.ts:215`) | n/a | Critical Biodiversity Areas (claimed "WMS Raster Tile Source", `:220`) | none | **TBD / catalog-only.** No fetch, no URL template, no proxy reference anywhere. Marked `verified-integration` in the catalog. |
| 40 | OSM Geofabrik South Africa | name only: `src/hooks/...` no; `src/pages/app/DataStatusDashboard.tsx:81`, `src/components/map/LayerPanel.tsx:522`, `src/registry/mapLayerRegistry.ts:1203` | n/a | Claimed "degraded" OSM base extract | none | **No URL exists in code.** `geofabrik` appears in code only as attribution text (`mapLayerRegistry.ts:1214`). |
| 41 | Deeds Office | `https://deeds.gov.za/` (`src/hooks/useSourceCatalog.ts:254`) | n/a | Ownership registry | none | Metadata-only (`verificationStatus:'metadata-only'` `:260`; `status:'failed'` `src/sources/DataSources.ts:59`) |
| 42 | Property24 | `https://www.property24.com/` (`useSourceCatalog.ts:267,279`) | Waitlisted commercial API | Market listings | none | Metadata-only / pending; `status:'failed'` (`src/sources/DataSources.ts:84`) |
| 43 | SARS UDZ reference | `https://www.sars.gov.za` (`src/agent-core/tools/taxUdzSimulator.ts` reference list; `src/data/coctUdzBoundaries.ts` provenance notes) | n/a | UDZ gazette reference | none | Reference only; no fetch |

### 2.2 `/api/proxy` allowlist (complete, verbatim) — `server.ts:666-682`

`gis.westerncape.gov.za`, `citymaps.capetown.gov.za`, `services6.arcgis.com`, `esapqa.capetown.gov.za`, `opendata.arcgis.com`, `arcgis.com`, `nominatim.openstreetmap.org`, `overpass-api.de`, `overpass.kumi.systems`, `api.opencagedata.com`, `earth-search.aws.element84.com`, `planetarycomputer.microsoft.com`, `api.open-meteo.com`, `air-quality-api.open-meteo.com`, `api.openaq.org`, `earthquake.usgs.gov`, `firms.modaps.eosdis.nasa.gov` (17 entries).

Matching is `hostname === domain || hostname.endsWith('.' + domain)` (`server.ts:684`) — so bare `arcgis.com` plus the suffix rule admits every `*.arcgis.com` tenant, and `esapqa.capetown.gov.za` + `citymaps.capetown.gov.za` coexist (the latter is documented dead). Credentials embedded in the proxied URL are rejected (`server.ts:688-691`).

### 2.3 `src/sources/**` catalog (9 files) — complete source-descriptor inventory

Registered in `ALL_SOURCES` (`src/sources/index.ts:74-97`) — **21 entries** (count asserted by `scripts/all-sources-parity.test.ts`, wired into `test:quality`):

| id | label | category | status | health | renderable | queryable | transport actually wired |
|---|---|---|---|---|---|---|---|
| `google-maps-platform` | Google Maps Platform | open-contextual | live | healthy | true | true | **no `mapLibreSource` at all** (`src/sources/GoogleMapsSource.ts:65-66`) — declared renderable with nothing to render |
| `google-traffic` | Google Maps Live Traffic | open-contextual | live | healthy | true | false | `/api/tiles/traffic/{z}/{x}/{y}` (`:88`) → **server returns a 1×1 transparent PNG** (`server.ts:4484-4489`) |
| `deeds-registration` | SA Deeds Registration | authoritative-registry | failed | offline | false | true | none (`src/sources/DataSources.ts:55-78`) |
| `property24` | Property24 Market Data | commercial-market | failed | offline | false | true | none (`:80-103`) |
| `erf_boundaries` | Cadastral (ERF) Boundaries | cadastre | live | healthy | false | true | services6 Property FeatureServer via `/api/proxy` (`src/sources/CctSources.ts:68-71,73-91`) |
| `zoning_dms` | Zoning (DMS base) | zoning | live | healthy | false | true | services6 Zoning FeatureServer (`:93-111`) |
| `odp_parking_pt1` | Public Parking Zones (PT1) | open-contextual | live | healthy | false | true | `esapqa/agsext/.../ODP_SPLIT_6/FeatureServer/6` (`OdpAmenitySources.ts:87-88`) |
| `odp_railway` | Railway Network | open-contextual | live | healthy | false | true | `ODP_SPLIT_12/5` (`:89-90`) |
| `odp_road_centerline` | Road Centerlines | open-contextual | live | healthy | false | true | `ODP_SPLIT_6/8` (`:91-92`) — **contradicts the file header which says this dataset was excluded** (`:68-69`) |
| `odp_split_zoning` | Split Zoning Fragments (ODP) | open-contextual | live | healthy | false | true | `ODP_SPLIT_4/1` (`:97-98`) |
| `odp_libraries` | Libraries (ODP) | open-contextual | live | healthy | false | true | `ODP_SPLIT_1/15` (`:99-100`) |
| `odp_health` | Health Care Facilities (ODP) | open-contextual | live | healthy | false | true | `ODP_SPLIT_2/13` (`:101-102`) |
| `odp_myciti_stops` | MyCiTi Bus Stops (ODP) | open-contextual | live | healthy | false | true | `ODP_SPLIT_6/10` (`:103-104`) |
| `odp_parks` | Parks (ODP) | open-contextual | live | healthy | false | true | `ODP_SPLIT_2/3` (`:105-106`) |
| `ee_ndvi` | Vegetation Index (NDVI) | open-contextual | live | healthy | **true** | false | **`geojson` source with `features: []`** (`src/sources/EnvironmentalSources.ts:64-70`) — renders nothing; no Earth Engine wiring in this descriptor |
| `wcgp-cadastre-vector` | Western Cape Cadastre | cadastre | live | healthy | true | true | `/api/tiles/properties/{z}/{x}/{y}.pbf` (`src/sources/WcgpSources.ts:76`) |
| `wcg-provincial-cadastre` | Western Cape Provincial Cadastre & Farms | cadastre | live | healthy | true | true | `/api/tiles/wcg-provincial-cadastre/{z}/{x}/{y}.pbf` (`:130`) → generic tile route → local seed JSON / one-shot boot fetch |
| `wcgp-zoning-raster` | Western Cape Zoning (Raster - Offline DEADP) | zoning | **offline** | offline | **false** (yet has raster tile config) | false | `gis.westerncape.gov.za/server2/.../export` (`:181-187`) |
| `wcgp-admin-boundaries` | Western Cape Administrative Boundaries (Live WCG) | open-contextual | live | healthy | true | true | `server2/.../AfriGIS_MainAdminBoundaries/MapServer/export` (`:223-230`) |
| `flood-risk` | Composite Flood Hazard Areas | analytical-imagery | failed | offline | false | false | **empty geojson** + comment "Real implementation would connect to WFS/FeatureServer" (`src/sources/RiskSources.ts:74`) |
| `compliance-risk` | Zoning & Planning Overlays | analytical-imagery | failed | offline | false | false | empty geojson (`:113-116`) |

Defined but **NOT registered** (`src/sources/index.ts:48-49`): `openaerialmap`, `nasa-gibs` (`src/sources/AerialSources.ts:57-127`).

### 2.4 `src/data/**` — 4 files, 26,916 lines total (line counts actually measured)

| File | Lines | Size | Kind | Contents (exhaustive ids) | Consumers |
|---|---|---|---|---|---|
| `src/data/wcg_provincial_cadastre_seed.json` | 26,284 | 652 KB | **Build-time + boot-time fixture** (checked in) | GeoJSON FeatureCollection, **exactly 200 features** (measured with node), Polygon, props: `OBJECTID, PRCL_KEY, TAG_VALUE, MUNICNAME, DISTRICT_N, GEOM_AREA, CSG_link, RD_name, CATEGORY, PROVENANCE, ERF_NO, FARM_NAME, PORTION_NO, DISTRICT, MUNICIPALITY, AREA_M2`; provenance `WCG_SURVEYOR_GENERAL_LIVE` baked into the static file | read from disk at boot by `server.ts:4630-4647` (`fs.readFileSync(process.cwd()+'/src/data/...')`) and served through `/api/tiles/wcg-provincial-cadastre/...` (`server.ts:4707-4710`) |
| `src/data/coctUdzBoundaries.ts` | 209 | 8.7 KB | Build-time fixture (hand-drawn) | 3 UDZ polygons: `udz-cct-inner-city`, `udz-cct-woodstock-saltriver`, `udz-cct-voortrekker-bellville`; all `boundaryQuality:'indicative-approximate'`; `COCT_UDZ_GEOJSON` derived (`:121`) | `src/services/tax/UdzTaxService.ts:81-294`, `server.ts:242` → `/api/layers/udz` (`server.ts:4740-4743`) and tile fallback (`server.ts:4713-4715`) |
| `src/data/coctHeritageBoundaries.ts` | 189 | 8 KB | Build-time fixture (hand-drawn rectangles) | 5 heritage polygons: `hpoz-cct-bokaap`, `hpoz-cct-central-stgeorges`, `hpoz-cct-wynberg-village`, `hpoz-cct-simonstown-naval`, `hpoz-cct-retreat-station`; gradings Grade 1/2/3A/3B; gazette strings | `src/registry/mapLayerRegistry.ts:108,534,550` (layer `heritage_protection`), `src/services/planning/HeritageService.ts:53-219` |
| `src/data/wardDemographics.ts` | 234 | 7.8 KB | Build-time fixture (static StatsSA-shaped numbers) | `CCT_METRO_BENCHMARK` (`wardCode 'CPT-METRO'`, population 4,772,846, attribution "StatsSA Census 2022") + **10 wards**: `19100115, 19100077, 19100057, 19100058, 19100059, 19100009, 19100010, 19100054, 19100061, 19100004`; `resolveWardDemographics(wardName, coords)` (`:196-234`) does substring ward match then **3 hard-coded lon/lat rectangle approximations**, then falls back to the metro average | `server.ts:226,1685` (inside `/api/gemini` `areaSummary`) |

**FACT: no ingestion pipeline writes to `src/data/**`.** These are hand-maintained build-time fixtures; the only runtime refresh is the one-shot boot fetch described in §2.6.

### 2.5 `server.ts` routes touching an upstream (exhaustive, with gate/limits)

| Route | Line | Auth gate | Rate limit | Timeout | Retry | Cache |
|---|---|---|---|---|---|---|
| `app.all('/api/proxy')` | 647 | **none** | **none** | **none on the upstream fetch** | 3 attempts, 1s→2s→4s, only on 502/503 or connect error (`:758-775`) | in-memory LRU 300 entries / 5 min TTL / only `<5,000,000` bytes / GET only (`:643-645,779-786`) |
| `app.all(['/api/cct-cadastre','/api/cct-cadastre/*splat'])` | 824 | **none** | none | **6,000 ms AbortController** (`:866-868`) | none | none |
| `GET /api/search` | 1133 | `enforceSearchAccess` (401/403 only when tenant-scoped) (`:1139-1151`) | none | none | none | `Cache-Control: private, max-age=60` when tenant (`:1157`) |
| `POST /api/process-geojson` | 1037 | `requireAuth()` | none | n/a | n/a | n/a |
| `POST /api/recompute-tiles` | 1078 | `requireAuth()` | none | n/a | n/a | n/a |
| `GET /api/maps/tiles/:session/:z/:x/:y` | 3969 | none | `mapsLimiter` 100/min/IP (`:2000-2003`) | none | none | none |
| `POST /api/maps/session` | 3909 | none | `mapsLimiter` | none | none | module object cache, 6 h (`:3919-3924,3953-3957`) |
| `ALL /api/maps/elevation` | 4107 | none | `mapsLimiter` | none | none | none |
| `GET /api/streetview/metadata`, `/api/streetview/static` | 4338+, 4364+ | none | `mapsLimiter` | none | none | none |
| `POST /api/property/context/enrich` | **3460** | **none** | none | n/a | n/a | Firestore `propertyEnrichment` doc, 7-day TTL by timestamp check (`:3468-3472`) |
| `POST /api/context/property-dossier` | 3502 | none | none | per-provider (see §2.7) | DataGovernor 2 retries | DataGovernor |
| `GET /api/context/weather` | 3559 | none | none | **none** | **none** | `cache-control: public, max-age=300` (`:3578`) |
| `GET /api/context/air-quality` | 3588 | none | none | **none** (2 sequential upstream fetches) | none | `public, max-age=300` (`:3700`) |
| `GET /api/context/fires` | 3719 | none | none | **none** | none | `public, max-age=1800` (`:3779`) |
| `GET /api/context/seismic` | 3786 | none | none | **none** | none | `public, max-age=900` (`:3808`) |
| `GET/POST /api/context/earth-observation` | 3820 / 3851 | none | none | 6,000 ms only in `checkHealth`; **none in `fetchStacScenes`** | none | DataGovernor 2 h TTL, 24 h stale grace (`StacSentinelProvider.ts:634-637`) |
| `GET /api/earth-engine/status` | 5222 | none | none | n/a | n/a | none |
| `GET /api/earth-engine/catalog` | 5244 | none | none | n/a | n/a | none |
| `GET /api/earth-engine/tiles/:layerId/:z/:x/:y` | 5282 | none | none | **none** | none | `public, max-age=86400` (`:5311`) |
| `POST /api/analytics/area-summary` | 5318 | none | none | none (BigQuery job) | none | none |
| `POST /api/analytics/bigquery` | 5419 | **none** | none | none | none | none |
| `GET /api/tiles/traffic/:z/:x/:y` | 4485 | none | none | n/a | n/a | `public, max-age=86400` (returns 1×1 transparent PNG) |
| `GET /api/tiles/properties/:z/:x/:y.pbf` | 4492 | none | none | n/a | n/a | `public, max-age=300` + in-process `tileCache` index with 15-min `setTimeout` eviction (`:4497,4606-4611`) |
| `GET /api/tiles/:layerId/:z/:x/:y.pbf` | 4680 | none | none | n/a | n/a | `public, max-age=3600` + `tileCache[layerId]` **never evicted** (`:4685-4724`) |
| `GET /api/layers/udz` | 4740 | none | none | n/a | n/a | `public, max-age=86400, s-maxage=86400` |
| `GET /api/property/enrichment/:propertyId` | 4465 | none | none | n/a | n/a | read-only Firestore |

### 2.6 Scheduled / queue mechanisms (exhaustive search: `onSchedule`, `cron`, `setInterval`, boot IIFEs, workflow `schedule:`)

| Mechanism | Location | Cadence | What it does |
|---|---|---|---|
| WCG provincial-cadastre boot hydration | `server.ts:4650-4676` (async IIFE at module scope) | **Once at server start; never repeated** | `fetch` of `SG_PlanningCadastre/MapServer/2/query?...&resultRecordCount=300`; on success replaces `cachedProvincialCadastreGeoJson` in memory and invalidates 3 tile-cache keys. **No timeout, no retry, no auth check, no persistence.** Errors are swallowed by an empty `catch` (`:4673-4675`). |
| SSE keep-alive | `server.ts:4991-4997` | every 15,000 ms while a stream is open | heartbeat only |
| `/api/recompute-tiles` fake worker | `server.ts:1096-1110` | `setTimeout(2000)` per request | writes a `system_events` doc `TILE_RECOMPUTED`; comment: "In a real environment, this would call tippecanoe… Here we just simulate success" (`:1101-1102`) |
| `_jobs` queue | `src/backend/indexingTrigger.ts:208-224` | write-only | creates `tile_recompute` job docs; **no consumer exists anywhere** |
| `dead_letter_queue` | `src/backend/indexingTrigger.ts:185-192` | write-only | Algolia failure records; no consumer |
| Cloud Functions triggers (deployed) | `functions/src/index.ts:80-82` → `onPropertyCreated`/`onPropertyUpdated` on `erfs/{erfId}` (`functions/src/watchlistAlerts.ts:173,179`), `gisAgent` HTTPS (`functions/src/gisAgent.ts:105`), `validateInviteCode` | event-driven | **No `onSchedule` / cron trigger exists in `functions/`** |
| Algolia indexing trigger | `src/backend/indexingTrigger.ts:87` `onDocumentWritten('tenants/{tenantId}/properties/{propertyId}')` | event-driven | **NOT exported from `functions/src/index.ts` → never deployed** |
| GitHub Actions `schedule:` | `.github/workflows/codeql.yml:44` `cron '0 6 * * 1'`; `.github/workflows/lighthouse-ci.yml:55` `'0 3 * * *'`; `.github/workflows/security-scan.yml:39` `'0 6 * * 1'` | weekly / daily | CI only — **no data-refresh workflow** |
| Client health polling | `src/contexts/ConnectionHealthContext.tsx:249` | every 5 min (+ `requestIdleCallback`, 8 s budget) | probes 4 endpoints |
| Map layer refresh | `src/hooks/useVectorLayer.ts:554-561` | `moveend` + 500 ms debounce | re-queries viewport bbox |

**FACT: there is no ETL/ingestion scheduler of any kind.** Municipal data is fetched strictly on demand through `/api/proxy`; the only proactive pull is the single boot-time WCG fetch.

### 2.7 `src/services/geospatialProviders/**` (10 files, 3,028 lines) — all 9 registered providers

`GeospatialProviderRegistry.registerDefaultProviders()` registers exactly 9 providers (`GeospatialProviderRegistry.ts:92-112`): `CityOfCapeTownProvider`, `WesternCapeProvider`, `EarthEngineProvider`, `OpenGeoJsonProvider`, `StacSentinelProvider`, `OpenMeteoWeatherProvider`, `FirmsFireProvider`, `UsgsSeismicProvider`, `OsmTransportProvider`.

| Provider | Upstream | Path | Timeout | Cache | Health check |
|---|---|---|---|---|---|
| `CityOfCapeTownProvider` | `services6.../ArcGIS/rest/services?f=json` (`:131`) via `/api/proxy` (`:133`) | discovery + query, `limit` default **100** (`:214`) | none | DataGovernor | real probe |
| `WesternCapeProvider` | `gis.westerncape.gov.za/server/rest/services` (`:128`), health probe `:176` via proxy | `limit` default 100 (`:238`) | none | DataGovernor | probes the **404-ing `/server/` host** |
| `EarthEngineProvider` | `/api/earth-engine/status` (`:70`) | 4 advertised layers with `tileUrlTemplate` (`:136,173,210,247`) | n/a | none | real probe; `isConfigured` comes from server |
| `OpenGeoJsonProvider` | arbitrary user-entered URL via `/api/proxy` (`:201`) | ingest + validate | none | none | n/a |
| `StacSentinelProvider` | Element84 → Planetary Computer fallback (`:273-274,665-676`) | `limit: 20`, 90-day window (`:648-661`) | 6,000 ms in `checkHealth` only (`:278-285`) | DataGovernor **2 h TTL / 24 h stale** (`:634-637`) | real probe |
| `OpenMeteoWeatherProvider` | `api.open-meteo.com` **direct from browser** (`:85,174`) | 9 current fields | none | DataGovernor 5 min default (`:13`) | real probe |
| `FirmsFireProvider` | `/api/context/fires` (`:216-221`) | nearest-hotspot haversine; risk tiers `<5/<15/<30` km (`:178-184`) | none | DataGovernor **30 min / 2 h stale** (`:203-207`) | n/a |
| `UsgsSeismicProvider` | `earthquake.usgs.gov` **direct from browser** (`:91,232`) | all_month feed filtered to Southern Africa | none | DataGovernor grid 0.05° (`:172-175`) | real probe |
| `OsmTransportProvider` | Overpass **direct from browser**, 2 mirrors (`:86-87,224`) | `[out:json][timeout:15]` QL (`:210`) | **6,000 ms AbortController** (`:221-222`) | DataGovernor grid 0.005° + radius (`:155`) | **hard-coded fake: returns `{status:'ready', latencyMs:15}` without any network call (`:91-98`)** |

`FirmsFireProvider` reads `process.env.PORT` / `process.env.API_BASE_URL` (`:216-217`) inside a `src/` module, i.e. it is written to run in both browser and server contexts.

### 2.8 Search surface inventory

| Component | Endpoint | Trigger | Debounce | Page size / cap | Notes |
|---|---|---|---|---|---|
| `OmniSearchPalette` instant cadastre (`src/components/search/OmniSearchPalette.tsx:279-329`) | IndexedDB `searchOfflineCadastre` | 0 ms, every keystroke | none | `limit: 6` (`:294`) | local only |
| `OmniSearchPalette` Algolia (`:332-449`) | `searchClient.search` → on throw `/api/search?tenantId=` (`:383-388`) | 250 ms (`:358,444`) | 250 ms | `hitsPerPage: 6` (`:371`) | in-memory LRU cap 100 keys (`:433-438`) |
| `OmniSearchPalette` Tier-2 fallback (`:396-420`) | `CADASTRE_PARCELS_STORE.filter(...)` | only when 0 hits | n/a | 6 fixtures | **demo fixtures injected into real search results** |
| `OmniSearchPalette` Google Places (`:453-500`) | `POST /api/maps/autocomplete` | 300 ms | 300 ms | mode-gated to `places`, min 3 chars (`:471`) | session token + 50 km radius bias (`:476-484`) |
| `useErfSearch` (`src/hooks/useErfSearch.ts:341-...`) | offline cache → `generateSyntheticErfRecord` → `searchMunicipalAreas` → live CoCT | 300 ms (per AGENTS.md) | — | 6 | returns **synthetic** parcels with fabricated valuation/zoning (`src/utils/capeTownMunicipalSearch.ts:232-290`), tagged `status:'synthetic'` |
| `searchProperties` (`src/backend/searchApi.ts:67-136`) | Algolia `properties_index` | — | — | `hitsPerPage` = `limit` or 20 (`:107`), page cursor (`:111-113`) | filters `price >= / <=` (`:94-95`) against an attribute the indexer never writes |
| `autocompleteProperties` (`src/backend/searchApi.ts:138-185`) | Algolia `properties_index_autocomplete` | — | — | 8 | **never mounted on any Express route** (only definition + header refs) |
| `searchLiveArcGisHub` (`src/services/openDataCatalogService.ts:465-515`) | `/api/proxy?url=services6.../services?f=json` | Explorer "Live Search" tab | none | `.slice(0, 15)` | category guessed by substring on service name (`:481-487`) |
| `queryOpenDatasetGeoJson` (`:367-455`) | `/api/proxy?url=.../{layerId}/query` | Explorer inspect/add/spreadsheet/export | none | default `limit 50`; Explorer uses 15 / 100 / 250 / 500 (`OpenDataPortalExplorerModal.tsx:213,232,261,350,371`) | `resultRecordCount` only, **no `resultOffset` pagination** |

### 2.9 Algolia env/credential topology

- Server: `ALGOLIA_APP_ID` | `VITE_ALGOLIA_APP_ID`, key `ALGOLIA_ADMIN_KEY` | `ALGOLIA_API_KEY` (`src/backend/algolia.ts:47-48`).
- `/api/search` handler: `VITE_ALGOLIA_APP_ID || ALGOLIA_APP_ID`, `VITE_ALGOLIA_SEARCH_KEY || ALGOLIA_API_KEY || ALGOLIA_ADMIN_KEY` (`server.ts:1178-1180`) — **the server prefers the VITE-prefixed (client-bundle) values and will escalate to the ADMIN key on the server side.**
- Browser: `VITE_ALGOLIA_APP_ID` + `VITE_ALGOLIA_SEARCH_KEY` + `VITE_ALGOLIA_INDEX_NAME` (`src/lib/algolia.ts:55-58`), `liteClient` import (`:53`).
- Index names: `ALGOLIA_INDEX_NAME || 'properties_index'`; autocomplete = same + `_autocomplete` (`src/backend/algolia.ts:99-100`).
- Placeholder guard hard-codes a real-looking App ID: `appId === 'VBESLI6BG1'` (`src/lib/algolia.ts:121`).
- Toggle: `SEARCH_DELEGATE === 'true'` gates delegation to `src/backend/searchApi.ts` (`server.ts:1231-1232`).
- `ALGOLIA_SEARCH_KEY` value names in `.env.example` (names only, values not read): `VITE_ALGOLIA_APP_ID`, `VITE_ALGOLIA_INDEX_NAME`, `VITE_ALGOLIA_SEARCH_KEY`, `ALGOLIA_ADMIN_KEY`, `ALGOLIA_APP_ID`, `ALGOLIA_INDEX_NAME`.

### 2.10 `src/registry/**`

- `mapLayerRegistry.ts` — 58 KB, `MAP_LAYER_REGISTRY` contains **59 layer definitions** (counted programmatically from `^    id: '…'` at `:204-1278`). Only **19** carry a `url:`; of those, **15 are live external ArcGIS URLs**, 1 is `/api/layers/udz` (`:370`), 1 is `layer.url ?? layer.tileUrl ?? ''` (template, `:1264`), the rest internal. Layers with duplicated upstream URLs (same service+layer, two registry ids): `libraries`/`odp_libraries` (`:630`/`:777`), `health_care`/`odp_health` (`:614`/`:798`), `parks`/`odp_parks` (`:647`/`:840`).
- Exports: `MAP_LAYER_REGISTRY`, `LAYER_ALIASES`, `CANONICAL_ID_OVERRIDES`, `resolveCanonicalId`, `getLayer`/`getLayerById`, `getLayersByCategory`, `getVisibleLayers`, `getLayerCapabilities`, `hasLayer`, `getAllLayerIds`, `getCategoryCounts`, `MAP_LAYERS`, `ALL_LAYERS`, `layerCapabilityRegistryCompat`, `toVectorLayerConfig`, `getVectorLayerConfig`, `getAllVectorLayerConfigs`, `VECTOR_LAYERS_COMPAT`, `BASE_STYLES`, `isValidBaseStyle` (`:1281-1429`).
- `layerCapabilityRegistry.ts` (2.9 KB) — superseded; `mapLayerRegistry.ts:1361` re-exports a compat view of it.
- `src/hooks/useVectorLayer.ts:103-240` `FALLBACK_VECTOR_LAYERS` — 14 entries, each with a live URL; used when registry derivation returns empty (`:245-247`).

### 2.11 `src/types/dataset-registry.ts` (285 lines, 15 datasets)

ids: `capetown_urban_extent`, `capetown_wards`, `coct_valuation_roll`, `coct_zoning_map`, `coct_population_density`, `coct_flood_zones`, `coct_fire_risk`, `coct_infrastructure_inventory`, `property_observations`, `coct_biodiversity_network`, `coct_social_facilities`, `coct_public_transit`, `coct_informal_settlements`, `coct_service_requests`, `coct_heritage_inventory`.

11 of 15 have `source: "https://opendata.cityofcapetown.gov.za/datasets/…"` (`:90,103,131,145,…`). **Only consumer is `src/services/planning/DatasetAdapterService.ts:59`** (plus type re-exports in `src/types/planning.ts:43`, `src/types/evidence-model.ts:50`).

### 2.12 `src/fixtures/mockParcelFixtures.ts`

11 KB; `MOCK_PARCEL_FIXTURES` deliberately 8 features (header `:43`); provenance tagged `'ESTIMATED'` (header `:44`). Imported by `src/pages/app/MapPage.tsx:53` (header only) and via **CommonJS `require()` inside an ESM browser module** at `src/services/spatialAnalysisBus.ts:495`.

### 2.13 `scripts/seed.ts` (434 lines) — what it actually writes

`tenants` (`:176`, `:311`), Auth users + custom claims (`:186-269`), `users` and `user_profiles` (`:269-270`), `suburbs` — 5 rows: Manenberg, Hanover Park, Athlone, Gugulethu, Mitchells Plain (`:320-328`), `erfs` + `tenants/{tid}/properties` (`:411-413`), `feature_flags/dev` (`:424`). It also writes `seeded_credentials.json` and `credentials_export.md` to disk (`:286,302`) — **contents not read per task rules; flagged as a handling concern (credentials written to two files on every seed run).**

**FACT: `scripts/seed.ts` never seeds `source_catalog`.** The only writer of that collection is `scripts/emulator-seed.mjs:546-556` (3 rows: `coct-open-data`, `wc-gov-geo`, `osm`) and it targets the emulator.

### 2.14 `src/jobs/**` and `src/workers/**`

- `src/jobs/job-system.ts` (13 KB): `JobType` = compute-buffer | compute-valuation | determine-zoning | write-evidence | custom (`:118-124`); `JobStatus` pending|running|completed|failed|cancelled (`:129-135`); `enqueue()` writes `jobs/{id}`; `cancelJob()`. **Zero importers** — searched for `jobs/job-system` across `src`, `scripts`, `server.ts`: only its own header matched. Dead module.
- `src/workers/cadastreHydrationWorker.ts` (6.1 KB): pure message handlers `HYDRATE_BATCH` / `VALIDATE_RECORDS` with Cape Town bbox validation (`:73-102`); spawned at `src/services/offlineCadastreService.ts:995-996`.
- `src/workers/spatial.worker.ts` (3.2 KB): spawned at `src/services/spatialWorkerBridge.ts:55-56`.

### 2.15 Sources UI listing — what each card is wired to

Two parallel, non-intersecting catalogs exist:

| Catalog | File | Entries | Loaded from | Used by |
|---|---|---|---|---|
| `ALL_SOURCES` (typed `MapSourceContract`) | `src/sources/index.ts:74-97` | 21 | static import only | `MapPage.tsx:239,1722,3568`, `AddBookmarkDialog.tsx:52,97`, `DataStatusBanner.tsx:49,77,141,146` |
| `VERIFIED_SOURCES` / Firestore `source_catalog` | `src/hooks/useSourceCatalog.ts:66-288,297` | 17 static | Firestore first, seed fallback | `SourcesPage.tsx:69`, `SourceDetailPage.tsx:50-52` |

**FACT: `/sources` renders the second catalog. `src/sources/**` — the 21 live/dead source contracts — is never displayed on `/sources`.** Cross-reference between the two id spaces is incidental (`wcgp-cadastre-vector` and `deeds_registration`/`property24` overlap; the remaining ids do not).

`/sources` category sections and their filter predicates (`src/pages/SourcesPage.tsx:94-105`) vs the `VERIFIED_SOURCES` category values (`cadastre|zoning|contextual|market|registry|imagery`, `useSourceCatalog.ts:53`) — all four buckets match the hook shape, not the `MapSourceContract` category union (`MapSourceContract.ts:42-48`, which uses `open-contextual` / `analytical-imagery` / `authoritative-registry` / `commercial-market`). Every section is additionally capped at `.slice(0, 6)` (`SourcesPage.tsx:270,315,360,…`).

Card → wiring status (17 entries, in file order):

| # | id | `verificationStatus` | Real live fetch? |
|---|---|---|---|
| 1 | `google_maps_platform` | verified-integration | yes — `/api/maps/session` + `/api/maps/tiles` |
| 2 | `google_places_api` | verified-integration | yes — `/api/maps/autocomplete`, `/api/maps/places` |
| 3 | `google_street_view` | verified-integration | yes — `/api/streetview/*` |
| 4 | `google_solar_api` | verified-integration | yes — `/api/maps/solar` (`server.ts:1634`, 503 when `GOOGLE_SOLAR_API_KEY` missing) |
| 5 | `cct_open_data_portal` | verified-integration | yes — `/api/proxy` |
| 6 | `cct_zoning` | verified-integration | yes |
| 7 | `cct_land_parcels` | verified-integration | yes |
| 8 | `wcgp-cadastre-vector` | verified-integration | yes, but **served from the local 200-feature seed / boot-fetched 300 features, not province-wide** |
| 9 | `wcgp-zoning` | verified-integration | **no** — the corresponding `wcgp-zoning-raster` contract is `status:'offline'`, `isRenderable:false` (`WcgpSources.ts:178,204`) |
| 10 | `osm_overpass_transit_amenities` | verified-integration | yes, direct browser fetch to Overpass |
| 11 | `open_meteo_flood_risk` | verified-integration | yes — `/api/context/weather` + provider |
| 12 | `sanbi_bgis_biodiversity` | verified-integration | **no — nothing anywhere fetches `bgis.sanbi.org`; no WMS URL exists in code** |
| 13 | `coct_municipal_infrastructure` | verified-integration | yes (same services6/esapqa endpoints, no distinct endpoint of its own) |
| 14 | `wcg_spatial_portal_facilities` | verified-integration | **partially — `WesternCapeProvider` health/query target `/server/` which 404s** |
| 15 | `deeds_registration` | metadata-only | no |
| 16 | `property24_property_data` | metadata-only (`isPublic:false`) | no |
| 17 | `property24_development_api` | pending-integration (`isPublic:false`) | no |

---

## 3. Facts (each with `path:line` or the command actually run)

**Catalog / contracts**
1. FACT `ALL_SOURCES` has 21 entries while its own header says 20 — `src/sources/index.ts:74-97` vs `:12`.
2. FACT `AerialSources` (OpenAerialMap, NASA GIBS) is deliberately excluded from `ALL_SOURCES` — `src/sources/index.ts:48-49`; `src/sources/AerialSources.ts:57,93`.
3. FACT `MapSourceContract.mapLibreSource` is typed `any | null` and `mapLibreLayers` is `any[]` — `src/contracts/MapSourceContract.ts:68-69`; no URL field exists on the contract, so endpoints live in side constants (`src/sources/CctSources.ts:68-71`, `src/sources/OdpAmenitySources.ts:87-106`).
4. FACT `OdpRoadCenterlineSource` is registered (`src/sources/OdpAmenitySources.ts:148-166`, `src/sources/index.ts:83`) although the same file's header states the TCT Road Centerline dataset was **excluded** because 110k features are "too big for proxied GeoJSON" — `:68-69`.
5. FACT `OdpAmenitySources` header describes "all three sources" for an 8-source file — `src/sources/OdpAmenitySources.ts:17`.

**CoCT connector (`src/source_connectors/cctOpenDataClient.ts`)**
6. FACT Three-tier design: LRU memory caches (`:91-132`, capacities 300 / 200, default TTL 15 min `:96`), an in-file fixture store, then the ArcGIS proxy tier (`:433-455`).
7. FACT `CADASTRE_PARCELS_STORE` contains exactly **6** synthetic parcels — ids at `:213,234,255,276,297,318` (`wcgp-1029/2045/3112/4501/5890/6721`); explicitly labelled "deterministic synthetic DEMO fixtures" (`:209-210`) and emitted with `status:'demo'`, `verificationStatus:'demo-unverified'`, `sourceId:'synthetic-fixture-tier2'` (`:404-425`).
8. FACT Fixture lookup **precedes** live lookup in both entry points: `getLiveErfRecordById` checks `CADASTRE_PARCELS_STORE.find(...)` before calling `queryCCTParcelById` (`:718-729`); `getLiveErfRecord` checks `findTier2ParcelByCoords` before `Promise.all([...query...])` (`:793-806`).
9. FACT `findTier2ParcelByCoords` matches any click within ±0.015° (~1.7 km) of a fixture centroid (`:340-349`) — a wide radius that can shadow real nearby live parcels.
10. FACT `findTier2ParcelByQuery` returns the **first** store entry whenever the search text contains `retreat` or `cafda`, regardless of that entry's own fields (`:351-364`).
11. FACT `getDynamicFallbackRecord` fabricates records when live data is empty: random `objectId` (`:602`), random erf number 10000-89999 (`:603`), street number `Math.floor(1 + Math.random()*150)` (`:648`), a 25 m turf buffer as parcel geometry (`:652-653`), and suburb/zoning/valuation chosen from 8 hard-coded lat/lng rectangles (`:607-645`).
12. FACT `searchCCTParcels` interpolates the raw (only `.trim()`-ed) user term into an ArcGIS `where` clause: `` `Town_name LIKE '${cleanTerm.toUpperCase()}%'` `` (`:571-579`); only `resultRecordCount=10` bounds the result set.
13. FACT Every live record path sets `marketValuation: null` with an explicit "Property FeatureServer carries NO valuation fields" comment (`:836-838`), but the older `getLiveErfRecordById` path still defaults to `props.MARKET_VALUATION || props.VALUATION || 2100000` (`:753`) — **a fabricated R2.1M valuation**.
14. FACT All connector traffic is proxied: `proxiedFetch` rewrites absolute URLs to `${origin}/api/proxy?url=…` (`:438-449`), and every failure returns `{type:'FeatureCollection',features:[]}` (`:452-454`) — silent empty, not an error.
15. FACT `CCT_OPEN_DATA_CONFIG.openDataPortalQueryUrl` (`src/config/cctOpenDataConfig.ts:38`) has zero references in code (searched `openDataPortalQueryUrl` across repo).

**Resilience layer**
16. FACT `robustFetch` retries 429/503/500 up to `MAX_RETRIES = 5` with `RETRY_DELAY_MS * 2^i` backoff and retries HTTP 500 at most once (`src/lib/robustFetch.ts:64-86`); it sets **no timeout / AbortSignal anywhere**, contradicting its header claims `AbortSignal-aware timeout` (`:7`), `Timeout is driven by AbortSignal.timeout` (`:43`). Command: `grep -n "Abort\|timeout\|jitter" src/lib/robustFetch.ts` → matches only in the comment block.
17. FACT Every exhausted retry writes a Firestore `diagnostics` document from the browser, including anonymous users (`userId:'anonymous'`) — `src/lib/robustFetch.ts:44-61`; permitted by `firestore.rules:457-462` (`allow create: if isAuth()`); no purge/TTL anywhere.
18. FACT `/api/proxy` performs `await fetch(url, fetchOptions)` with **no AbortSignal** (`server.ts:722-730`) — an upstream stall holds the request open indefinitely. It is unauthenticated and has no rate limiter (`server.ts:647`).
19. FACT Upstream failures are converted to HTTP **200** with `{error, features:[], fallback:true}` (`server.ts:773-775,793-800,810-812`), and the same shape is used by `/api/cct-cadastre` (`server.ts:886-892`, `916-921`); `/api/cct-cadastre` does have a 6 s abort (`:866-868`).
20. FACT `/api/tiles/traffic/:z/:x/:y` returns a hard-coded 1×1 transparent PNG with `max-age=86400` (`server.ts:4484-4489`).
21. FACT `/api/tiles/properties/:z/:x/:y.pbf` runs `db.collection('property_data').get()` **with no limit and no projection** (`server.ts:4509`), then `db.collection('erfs').limit(500).get()` (`:4551`), then falls back to pushing the 6 fixture parcels into the tile index (`:4575-4596`), then indexes everything with `new geojsonvt(..., {maxZoom:20,indexMaxZoom:5})` (`:4602`) and schedules eviction with `setTimeout` (`:4608-4611`).
22. FACT `/api/tiles/:layerId/:z/:x/:y.pbf` caches a geojson-vt index per `layerId` in a module `Record` that is **never evicted** (`server.ts:4680-4724`, `tileCache` declared `:4490`), returning 204 for unknown layers (`:4717-4719`).
23. FACT The provincial cadastre boot hydration requests `resultRecordCount=300` (`server.ts:4653`) against a seed file containing 200 features, overwriting `cachedProvincialCadastreGeoJson` in memory (`:4669`) — while the UI advertises "1.2M features" (`src/sources/WcgpSources.ts:169`) and the Explorer catalog claims `recordCountEstimate:'1,200,000 features'` (`src/services/openDataCatalogService.ts:316`).

**Explorer / open-data catalog**
24. FACT `CURATED_OPEN_DATASETS` is exactly 16 items (`src/services/openDataCatalogService.ts:51-340`, ids at `:53,71,89,107,125,143,161,179,197,215,233,251,269,287,305,323`), matching the "16+ verified statutory datasets" copy at `src/pages/SourcesPage.tsx:194`.
25. FACT 5 of those 16 (myciti, parking, health, libraries, parks) use `esapqa.capetown.gov.za/arcgis/rest/services/Hosted/...` (`:219,237,255,273,291`), which returns **503** in live probes, while the registry uses the working `.../agsext/rest/services/Theme_Based/...` form (`src/sources/OdpAmenitySources.ts:87-106`, `src/registry/mapLayerRegistry.ts:597-840`) which returns 200.
26. FACT `queryOpenDatasetGeoJson` never paginates: it sends `resultRecordCount` only, with defaults 50 and Explorer call sites 15/100/250/500 (`src/services/openDataCatalogService.ts:371-381`; `src/components/map/OpenDataPortalExplorerModal.tsx:213,232,261,350,371`).
27. FACT Its Null-Island filter validates **Point** geometries against lng 16-21 / lat -36..-30, while the adjacent comment states the intended South Africa bounds are `[16..33, -35..-22]`; **Polygon/LineString features bypass all geometry validation** (`src/services/openDataCatalogService.ts:419-428`).
28. FACT All errors in the explorer path resolve to `recordCount: 0` rather than surfacing (`src/services/openDataCatalogService.ts:404-415,444-455`).
29. FACT `searchLiveArcGisHub` caps results at 15 (`src/services/openDataCatalogService.ts:480`) against a directory that currently lists 48 FeatureServers (probe: `curl .../ArcGIS/rest/services?f=json` → `services count: 48`).
30. FACT `src/types/dataset-registry.ts` header documents `getDataset()`, `listDatasets()`, `filterByTenant()` helpers; the file exports only `datasets` (probe: `grep -n "export function|export const" src/types/dataset-registry.ts` → line 83 only).

**Search / Algolia**
31. FACT The only Algolia writer is `src/backend/indexingTrigger.ts:87` (`onDocumentWritten` on `tenants/{tenantId}/properties/{propertyId}`, `saveObject` at `:170,175`), and it is **not** re-exported from `functions/src/index.ts:80-82`, so it never deploys. Command: `grep -rn "indexPropertyTrigger" src server.ts functions scripts` → only its own definition + header/compat mentions.
32. FACT `initializeAlgoliaIndices()` (`src/backend/algolia.ts:63`) has no caller anywhere; the index settings (faceting on `tenantId, propertyType, status, bedrooms, bathrooms`, `:73-79`) are therefore never applied.
33. FACT `searchProperties` filters on `price >= / price <=` (`src/backend/searchApi.ts:94-95`) while the indexer deliberately omits `price` from `indexRecord` ("excluding PII like street and price", `src/backend/indexingTrigger.ts:126-157`).
34. FACT `/api/search` prefers `VITE_ALGOLIA_SEARCH_KEY` then falls back to `ALGOLIA_ADMIN_KEY` for the **server-side** client (`server.ts:1179`), and that key is used for a `search` call (`:1314,1338`).
35. FACT With no Algolia credentials, or when Algolia returns 0 hits, `/api/search` reads `db.collection('erfs').get()` unbounded (or `.where('tenantId','==',tenantId).get()` unbounded) and in-memory substring-filters it (`server.ts:1241-1300`), then falls back to 3 hard-coded demo fixtures (`:1174-1226`) on any error (`:1298-1301`).
36. FACT `autocompleteProperties` is never mounted (`server.ts` contains no route importing it; only `searchProperties` is imported at `server.ts:198`).
37. FACT `src/backend/index.ts:43-47` (barrel) is imported by nothing; `src/backend/firebase.ts` uses `applicationDefault()` and degrades to `null` app with a `console.warn` (`:42-58`).
38. FACT Browser search is deliberately forced through the server mock in dev: `searchClient = (appId && apiKey && !isDev && !isPlaceholderApp) ? liteClient : mockClient` (`src/lib/algolia.ts:122`), and `mockClient` re-implements `search` against `/api/search` (`:86-115`).

**Google / Earth Engine / BigQuery**
39. FACT `/api/earth-engine/tiles/:layerId/...` builds `mapId` from the **unsanitised path parameter** (`server.ts:5295-5302`) and appends the server key (`:5304`); there is no allowlist of layer ids and no auth/limiter on the route.
40. FACT `EE_LAYERS_CATALOG` exposes 7 environmental layers (`src/hooks/useEnvironmentalLayers.ts:48-56`) that are pure client state (`:59-79`, header `:32` "Pure client-side state; no persistence"); only the Landsat-by-year template is actually mounted on the map (`src/pages/app/MapPage.tsx:4841`).
41. FACT `useEarthEngineAccess` grants access to any signed-in user with the comment "we assume signed-in users represent enabled accounts" (`src/hooks/useEarthEngineAccess.ts:56-60`).
42. FACT `/api/analytics/area-summary` runs a BigQuery full-scan of `geo_openstreetmap.planet_features` with the bbox corners **string-interpolated into SQL** after only a `bbox.length !== 4` check (`server.ts:5344-5365`); Earth Engine terrain stats are explicitly `provenance:'earth-engine-not-implemented'` even when the key exists (`:5333-5346`).
43. FACT `/api/analytics/bigquery` executes **any client-supplied SQL string** with server ADC credentials (`server.ts:5419-5488`), unauthenticated and unlimitted, and on any error returns mock rows labelled `simulated:true` (`:5490-5505`).
44. FACT The Explorer's 4 canned SQL templates in `src/pages/app/AnalyticsPage.tsx:886-903` target `bigquery-public-data.openstreetmap.planet_features` and use `ST_DUMP(geometry) LIKE '%Cape Town%'` — a dataset name and a `ST_DUMP` usage that differ from the server path (`geo_openstreetmap`, `ST_INTERSECTS`) and are not valid BigQuery GIS SQL. INFERRED: they cannot execute; the surrounding UI badges them "SEED DATA — DEMO" (`:1085,1091`).

**Static / fabricated numbers presented as data**
45. FACT `AnalyticsPage` market figures come from `const REGIONAL_MARKET_DATA: Record<string, AnalyticsData>` at `src/pages/app/AnalyticsPage.tsx:101` with **7 regions** (`Atlantic Seaboard:102`, `City Bowl:147`, `Southern Suburbs:192`, `Northern Suburbs:237`, `Cape Flats & Surrounds:282`, `Helderberg Basin:327`, `Winelands Portion:372`), each with metrics, 4-type property distribution, 5 sub-area prices, 5 price tranches, 4 zoning classes, and a 6-year (2020-2025) trend; the "fetch" is a `setTimeout(500)` simulation (`:939-947`).
46. FACT `DataStatusDashboard` renders a **9-entry hard-coded manifest** (`src/pages/app/DataStatusDashboard.tsx:45-145`) with timestamps generated at render time (`new Date().toISOString()` `:51`), `recordsFetched:'215'` for the ODP vector source (`:75`), and an explicitly badged static label (`:163-165`). Its "Run Validations" button has no handler (`:167-169`).
47. FACT The `crime_heatmap` layer (`src/registry/mapLayerRegistry.ts:1020-1034`, `attribution:'SAPS / CoCT'`) is rendered from **5 inline hard-coded points with invented `crimeRate` numbers** in `src/pages/app/MapPage.tsx:5170-5238` (values e.g. 68/42/79, 95/88/120) — no fetch, no DEMO badge in that block. `src/hooks/useSapsCrimeData.ts` (its nominal data source) is 100% mock (`:43-75`) and has **zero importers**.
48. FACT `/api/maps/elevation` returns hard-coded `elevation: 32.5, resolution: 4.77` in three separate paths: missing key, non-OK upstream, and thrown error (`server.ts:4107-4116,4138-4145,4153-4160`) — presented as `status:"OK"` with no unavailability marker.
49. FACT `OsmTransportProvider.checkHealth` returns `{status:'ready', latencyMs:15}` with no network call (`src/services/geospatialProviders/OsmTransportProvider.ts:91-98`).
50. FACT Deal records fall back to 6 hard-coded `FALLBACK_FIXTURE_DEALS` (`src/pages/app/DealsPage.tsx:166-180`, badged DEMO at `:167-168`), `isUsingFixtures` when Firestore returns empty (`:316`), and `handleLocateOnMap` resolves geometry from `CADASTRE_PARCELS_STORE` (`:414`).
51. FACT `/api/process-geojson` does not process anything: it counts features and flips `imported_geojson/{layerId}` to `status:'processed'` (`server.ts:1056-1069`), leaving the actual geometry to whatever previously wrote the doc. `/api/property/context/enrich` returns `{nearbyPoiCount:0, accessibilityScore:85}` under a "Mocking for now" comment (`server.ts:3481-3492`).

**Tenancy / rules interaction with the Sources UI**
52. FACT `/sources` and `/sources/:sourceId` are public routes (`src/App.tsx:213-214`, outside `RequireAuth`), but `firestore.rules:360-364` requires `isAuth()` to read `source_catalog` → anonymous visitors always get the hard-coded `VERIFIED_SOURCES` fallback (`src/hooks/useSourceCatalog.ts:295-303`), silently.
53. FACT `erfs` is likewise `allow read: if isAuth()` (`firestore.rules:353-357`) while the server reads it with Admin credentials — the SPA never reads `erfs` directly except through `useDeals`/`useErfSearch` Firestore paths.

---

## 4. Partially implemented / stubs / dead code

| Item | Location | State |
|---|---|---|
| `indexPropertyTrigger` (Algolia indexer) | `src/backend/indexingTrigger.ts:87` | **Written, never deployed** (not in `functions/src/index.ts:80-82`); nothing else imports it |
| `initializeAlgoliaIndices` | `src/backend/algolia.ts:63` | never called |
| `autocompleteProperties` | `src/backend/searchApi.ts:138` | never routed |
| `generateVectorTiles` / `getTilePbf` | `src/backend/vectorTiles.ts:66,128` | never called; `getTilePbf` contains an in-code realisation comment "Wait, supercluster already sliced the tile. We just need to encode it with vt-pbf." (`:175-176`) |
| `src/backend/index.ts` barrel | `:43-47` | never imported |
| `src/jobs/job-system.ts` | whole file | never imported |
| `_jobs` / `dead_letter_queue` | `src/backend/indexingTrigger.ts:185,214` | write-only, no consumer |
| `openDataPortalQueryUrl` | `src/config/cctOpenDataConfig.ts:38` | declared, unreferenced, and the live endpoint rejects the documented parameter shape (probe 400) |
| `/api/tiles/traffic/*` | `server.ts:4485` | 1×1 transparent PNG stub |
| `/api/property/context/enrich` | `server.ts:3460` | canned numbers |
| `/api/process-geojson` | `server.ts:1037` | status flip only |
| `/api/recompute-tiles` | `server.ts:1078` | simulated (`setTimeout(2000)` + event doc) |
| Earth Engine terrain computation | `server.ts:5331-5346` | explicit `provenance:'earth-engine-not-implemented'` (honest) |
| `agent-core` `env_solar` / `env_airquality` | `src/agent-core/tools/envSolar.ts:76`, `envAirQuality.ts:65` | **non-fetching note-only stubs** ("Resolve via … at runtime") that still emit tier-1 `EvidenceItem`s with `confidence:'medium'` |
| `src/agent-core/tools/arcGisQuery.ts` | whole file | used only by `cctFeatureTools.ts:65` (not registered directly) |
| `useSapsCrimeData` | `src/hooks/useSapsCrimeData.ts` | mock + zero consumers |
| `AreaIndexPage` | `src/pages/app/AreaIndexPage.tsx:70-101` | honest placeholder ("No area datasets connected yet", DEMO banner) |
| `AreaDetailPage` | `src/pages/app/AreaDetailPage.tsx:143-175` | honest DEMO shell; all fields "Not available from source" |
| `flood-risk`, `compliance-risk` | `src/sources/RiskSources.ts:58,99` | `status:'failed'`, empty FeatureCollections, "Real implementation would connect to WFS/FeatureServer" |
| `ee_ndvi` source descriptor | `src/sources/EnvironmentalSources.ts:64-70` | empty geojson source; environmental tail comment "// ... others could be added" (`:93`) |
| `wcgp-zoning-raster` | `src/sources/WcgpSources.ts:174-213` | marked offline yet returns 200 PNG in probe |
| BigQuery integration | `server.ts:5419` | "prototyping simulator mode" when credentials absent (`:5423-5459`) |
| `sanbi_bgis_biodiversity`, `osm_geofabrik_sa` | `useSourceCatalog.ts:211`, `mapLayerRegistry.ts:1203` | catalog-only; no endpoint in code |
| `SourceExtensions` typed contracts | `src/contracts/SourceExtensions.ts` | used only by `DataSources.ts` + `AerialSources.ts` (2 of 21 catalog entries) |

---

## 5. Risks & weaknesses

1. **Open, unauthenticated, unlimited outbound proxy.** `/api/proxy` (`server.ts:647`) has no auth, no rate limiter, no timeout, and admits `*.arcgis.com` plus 16 other hosts. Any internet host can drive municipal queries through this server and hold requests open indefinitely. INFERRED impact: quota exhaustion / egress cost / use as a blind relay. The only mitigations are the credential-in-URL reject (`:688`), the 3-attempt retry, and the 300-entry / 5 MB cache.
2. **Proxy cache memory bound is per-entry, not total.** 300 entries × up to 4.99 MB ≈ 1.5 GB potential (`server.ts:644,779`), evicted FIFO. Plus a second, unbounded `tileCache` keyed by `layerId` (`server.ts:4490,4685`) that never expires.
3. **Arbitrary SQL execution.** `/api/analytics/bigquery` runs client-supplied `query` against BigQuery with server ADC (`server.ts:5419-5488`); `/api/analytics/area-summary` interpolates unvalidated `bbox` values into SQL (`:5347-5365`). Both unauthenticated. Highest-severity item in this domain.
4. **Server key in a client-reachable URL template.** `/api/earth-engine/tiles/:layerId/...` concatenates a user-controlled `mapId` into an authenticated upstream URL (`server.ts:5304`) — arbitrary GEE tile requests billable to the project, no allowlist.
5. **ArcGIS `where`-clause injection from search input.** `src/source_connectors/cctOpenDataClient.ts:571-579` interpolates the raw search term into a server-side ESRI `where`. Even read-only, it allows boolean/or trickery against statutory layers; AGENTS.md §G mandates server-composed `where` clauses.
6. **Fabricated numbers presented as source data.** Crime rates (`MapPage.tsx:5170-5238`), elevation `32.5` (`server.ts:4110-4160`), fallback erf numbers/street numbers/valuations (`cctOpenDataClient.ts:591-717`), `MARKET_VALUATION … || 2100000` (`:753`), synthetic ERF records with computed valuations (`capeTownMunicipalSearch.ts:232-290`), and the note-only agent tools that still mint tier-1 evidence. These collide with AGENTS.md §13 D9 and the P0 TRUST rule.
7. **Fixtures shadow live data.** Because `getLiveErfRecord*` consults `CADASTRE_PARCELS_STORE` first with a ±0.015° radius (`:340-349,723,800`), a user clicking a real parcel near Green Point/Woodstock/CBD/Retreat gets a demo record with a demo valuation — with no network attempt at all.
8. **Silent-empty everywhere.** `proxiedFetch` (`cctOpenDataClient.ts:452`), connector catch blocks, `openDataCatalogService.ts:444-455`, `/api/proxy` 200-with-fallback, `useVectorLayer` retry-then-error. UI shows 0 features rather than an outage, except where the EGISViewer 499/500 heuristic fires (`src/lib/arcgis.ts:203-205`).
9. **Unbounded Firestore reads on hot paths.** `property_data` full collection per first tile request (`server.ts:4509`), `erfs` full collection per unscoped `/api/search` (`:1264,1268`), `tenants/{t}/properties` full scan per tile build (`src/backend/vectorTiles.ts:73-75`). Violates the §B "NO N+1 / bounded LIMIT" baseline.
10. **No timeout on most upstream fetches.** Only `/api/cct-cadastre` (6 s), `OsmTransportProvider` (6 s), `StacSentinelProvider.checkHealth` (6 s), `useVectorLayer` (AbortController for cancellation, not a duration cap) and `ConnectionHealthContext` (3 s) bound their calls. `robustFetch` claims a timeout it does not implement (`src/lib/robustFetch.ts:7,43`).
11. **Client-side direct egress bypassing the proxy contract.** `OpenMeteoWeatherProvider`, `UsgsSeismicProvider`, `StacSentinelProvider`, `OsmTransportProvider`, `osmQueryService` (3rd mirror `maps.mail.ru`, not allowlisted) and `nasa-gibs`/`openaerialmap` tiles are fetched straight from the browser, against `src/services/openDataCatalogService.ts:43` ("Never bypass the /api/proxy endpoint"). Consequences: CORS fragility, no shared cache, no egress control, browser-key exposure (`VITE_OPENCAGE_API_KEY`).
12. **Diagnostics write amplification.** Every retry-exhausted request from every client writes a Firestore doc (`robustFetch.ts:44-61`) with no dedupe, sampling, or retention policy; `isAuth()` clients can create them at will (`firestore.rules:457-462`).
13. **Secret-adjacent handling.** `credentials_export.md` + `seeded_credentials.json` written on every seed (`scripts/seed.ts:286,302`); `.env.example` declares `VITE_EARTH_ENGINE_PRIVATE_KEY` / `VITE_EARTH_ENGINE_CLIENT_EMAIL` / `VITE_EE_API_KEY` — any `VITE_` name is inlined into the browser bundle by Vite, so populating them would ship a service-account private key to clients. No code reads them today (grep: only `.env`/`.env.example`/docs), i.e. a live footgun, not an active leak. `/api/search` also reads `VITE_ALGOLIA_SEARCH_KEY`/falls back to `ALGOLIA_ADMIN_KEY` server-side (`server.ts:1178-1180`).
14. **Two divergent source catalogs + a third dataset registry** (`src/sources` 21, `useSourceCatalog` 17, `types/dataset-registry` 15, `mapLayerRegistry` 59, `CURATED_OPEN_DATASETS` 16, `DataStatusDashboard` 9, `EE_LAYERS_CATALOG` 7). Nothing reconciles them; ids partially overlap. High drift risk (already materialised: §6 items 1-4).
15. **Duplicate layer registrations against the same service+layer** (`libraries`/`odp_libraries`, `health_care`/`odp_health`, `parks`/`odp_parks`) double the ArcGIS load when both are toggled.
16. **Debug global left in production:** `window.maplibreMap = maplibreMap` (`src/hooks/useVectorLayer.ts:543-545`).
17. **Lighthouse-only suppression as a performance control:** vector layers skip fetching entirely when `navigator.webdriver` or a Lighthouse UA is detected (`src/hooks/useVectorLayer.ts:392-399`) — real automation users see empty layers.

---

## 6. Doc-vs-reality divergences

| # | Documented | Reality (evidence) |
|---|---|---|
| 1 | `src/sources/index.ts:12` "ALL_SOURCES: MapSourceContract[]" (entry count asserted by parity test) | 21 entries (`:74-97`) |
| 2 | `src/sources/OdpAmenitySources.ts:68-69` "TCT Road Centerline … excluded - needs vector tiles, too big for proxied GeoJSON" | `odp_road_centerline` **is** registered (`:148-166`, `index.ts:83`) with that exact URL (`:91-92`) |
| 3 | `src/sources/OdpAmenitySources.ts:17` "Mark all three sources…"; `:72` "capped at 3 amenities" | 8 amenity sources registered |
| 4 | `src/sources/WcgpSources.ts:38` "External: maptiles.westerncape.gov.za (PBF cadastre)" | That host appears nowhere else in the repo; tiles come from `/api/tiles/properties/...` and `/api/tiles/wcg-provincial-cadastre/...` (`:76,130`) |
| 5 | `src/sources/WcgpSources.ts:169` "1.2M features" | 200 seed features (node count) / 300 from boot fetch (`server.ts:4653`) |
| 6 | `src/sources/WcgpSources.ts:178` zoning `status:'offline'` + warning "endpoint is currently offline" | Probe: `gis.westerncape.gov.za/server2/.../DEADP/.../export` → HTTP 200, `image/png`, 886 bytes |
| 7 | `src/lib/robustFetch.ts:6-7,43` "exponential backoff and jitter", "enforces an AbortSignal-aware timeout" | No jitter, no AbortSignal, no timeout in the code (`:64-100`) |
| 8 | `src/pages/SourcesPage.tsx:231` "System integration statuses are monitored hourly"; `:237` "Hourly Poll" | Client polls every 5 min over exactly 4 endpoints (`ConnectionHealthContext.tsx:249,74-103`) |
| 9 | `src/pages/SourceDetailPage.tsx:155` "Currently ingests 0 live records." shown for **every** source | Contradicts `verificationStatus:'verified-integration'` cards and the live CoCT/WCG fetch paths |
| 10 | `src/types/dataset-registry.ts:31` helpers `getDataset/listDatasets/filterByTenant` | Only `datasets` is exported (`:83`) |
| 11 | `src/types/dataset-registry.ts:38-39` "populated by deployment scripts at CI" | No CI workflow touches it; 11/15 sources point at `opendata.cityofcapetown.gov.za`, a host absent from every other file and from the proxy allowlist |
| 12 | `src/registry/mapLayerRegistry.ts:200` "Merges: ALL_SOURCES (12) + VECTOR_LAYERS (10) + layerCapabilityRegistry (20)" | 21 / 14 (`useVectorLayer.ts:103-240`) / 59 |
| 13 | `AGENTS.md §13` "Egress allowlist dual-write … one contract, two locations" | A third location exists: direct-browser hosts (`osmQueryService.ts:63`, `StacSentinelProvider.ts:273-274`, `UsgsSeismicProvider.ts:91`, GIBS/OpenAerialMap tiles) that are in neither list |
| 14 | `src/services/openDataCatalogService.ts:43` "Never bypass the /api/proxy endpoint" | honoured in that file, violated by 5 sibling providers |
| 15 | `src/hooks/useSourceCatalog.ts:35-36` seed "covers … SANBI" and marks it `verified-integration` | No SANBI fetch exists; `bgis.sanbi.org` appears only as a `websiteUrl` string (`:215`) |
| 16 | `src/pages/app/DataStatusDashboard.tsx` title "curated source manifest with live fetch where connected" | Fully static manifest, self-labelled "DEMO manifest — static sample" in the same file (`:163-165`) |
| 17 | `src/backend/index.ts:15-24` presents the backend barrel as "consumed by server-side code" | No importer exists |
| 18 | `src/backend/vectorTiles.ts:6-8` "generateVectorTiles … consumed" | No importer; `/api/tiles/*` re-implements tiling in `server.ts:4492-4737` |
| 19 | `src/jobs/job-system.ts:89-95` "the data observatory (Feature 10) indexes this"; references `scripts/retry-job.ts` ("create this if needed") | No job consumer and no `scripts/retry-job.ts` |
| 20 | `scripts/seed.ts` header "seeds … suburbs, properties (ERFs)" | Also `tenants`, `users`, `user_profiles`, `feature_flags`, plus two credential files on disk (`:286,302`) — undocumented in AGENTS.md §12 |
| 21 | `AGENTS.md §12` "Azure Blob … active in production"; `.env.example` | `.env.example` lists **no** `FIRMS_MAP_KEY`, `OPENAQ_API_KEY`, `EE_SERVICE_ACCOUNT`, `GOOGLE_MAPS_PLATFORM_KEY` (non-VITE), `GOOGLE_SOLAR_API_KEY`, `BIGQUERY_PROJECT_ID`, `GOOGLE_APPLICATION_CREDENTIALS`, `AZURE_STORAGE_*`, `SEARCH_DELEGATE`, `CORS_ORIGINS` — every one of which gates a live upstream |
| 22 | `functions/src/index.ts:44-45` "built by `tsc`… each re-exported function is deployed" | True, which is exactly why the un-exported `indexPropertyTrigger` never runs |

---

## 7. Open questions

1. Does `(default) Firestore` in `capewise-fd-dev` actually contain `source_catalog`, `erfs`, `property_data`, or `imported_geojson` docs? Not verifiable read-only from the repo; every code path degrades to fixtures when empty. (TBD — needs emulator/live read.)
2. Are `ALGOLIA_APP_ID` / `ALGOLIA_*` provisioned in the Azure App Service environment, and is `properties_index` non-empty? If unprovisioned, `/api/search` always executes the unbounded `erfs` scan path. (TBD.)
3. Was the `esapqa.../arcgis/rest/services/Hosted/...` form ever valid, or is `agsext/Theme_Based` the only ODP path? Probes show Hosted=503 today; the repo contains no comment explaining the split. (TBD.)
4. Which real CoCT host should `opendata.cityofcapetown.gov.za` (11 dataset-registry entries) be — `opendata.capetown.gov.za` (used in `useSourceCatalog.ts:124`) or `odp-cctegis.opendata.arcgis.com` (`DataAttributionModal.tsx:71`)? Three different portal hostnames are used across the repo. (TBD.)
5. Should `GOOGLE_EARTH_ENGINE_API` be an API key at all — GEE tile fetching from `earthengine-public` normally needs a service-account access token, not `?key=`? Code uses `?key=` (`server.ts:5304`) while `EE_SERVICE_ACCOUNT` is only consulted for the status flag (`:5224`). (TBD — needs a live key to test.)
6. Is there an intended scheduler that was never wired? Evidence: `_jobs`, `dead_letter_queue`, "Tile recomputation is queued" (`indexingTrigger.ts:58-59`), "Option 1: Create a PubSub trigger or Task Queue" (`:209`), and the header promise of "Hourly Poll" — all suggest a cron/worker that does not exist. (TBD.)
7. What populates `imported_geojson` in production, given `/api/process-geojson` only flips a status? Presumably a client-side write path; if so the tile route serves user-supplied GeoJSON with no size cap. (TBD — belongs to the uploads/storage domain.)
8. Is `PLACES_FIXTURE_MODE` ever set to `true` outside dev? (`server.ts:2198,2446,4170`) — when true, Places responses are fabricated fixtures. (TBD.)
9. What is the ownership/retention plan for `diagnostics` (browser-written, unbounded) and `propertyEnrichment` (7-day logical TTL, never deleted)? (TBD.)
