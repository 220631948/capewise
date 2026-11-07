<!--
FILE: docs/archive/historical-audits/chatgpt-export/04-contracts-valuation-design.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# 04 — Spatial + Tenancy + Valuation + Design Tokens (Elaborate Contracts)

> Source 4/5 — non-negotiable invariants + math + tokens. All code EPSG:4326 [lon,lat]; render EPSG:3857; rates ONLY coctFY2025(); surfaces surface-* only.

## 1. EPSG invariants (AGENTS §2)

Primary Interchange & DB Boundary EPSG:4326 WGS84 [longitude,latitude]: ALL Firestore, JSON endpoints, /api/proxy, Turf offline MUST be [lng,lat]. Never [lat,lng]. Visual Viewport EPSG:3857 Spherical Mercator: MapLibre reprojects on-fly, do NOT manually reproject GeoJSON to vector/raster sources. Basemap layering: raster UNDER vector, avoid beforeId during rapid tile resets (flicker/break). Topology: kinks/self-intersecting rings/orphan vertices check before parcel writes (SpatialComputationService + spatialAnalysisBus Turf bbox/centroid/area/buffer/distance/booleanIntersects/kinks).

Guards (src/types/spatial.ts + domain + SpatialComputationService.calculateBuffer):
```ts
export type Wgs84Coord=[longitude:number,latitude:number];
isValidWgs84Coord(c)=>c[0]>=-180&&c[0]<=180&&c[1]>=-90&&c[1]<=90;
nullIslandGuard(c)=>{if(c[0]===0&&c[1]===0) throw new Error("Geographic threshold failure: centred on Null Island [0,0].");}
static calculateBuffer(center,radiusKm=1){
 if(isNaN(lng)||isNaN(lat)) throw new Error("Invalid coordinate input.");
 if(lng===0&&lat===0) throw new Error("Target is set on Null Island [0,0]. Rejected.");
 if(Math.abs(lng)>180||Math.abs(lat)>90) throw new Error(`Coordinates [Lng:${lng},Lat:${lat}] violate ranges.`);
 return turf.buffer(turf.point([lng,lat]),radiusKm,{units:'kilometers'});
}
static toEPSG3857(lng,lat){x=lng*20037508.34/180;y=log-tan...}
```
MapPage: INITIAL 18.4241,-33.9249 z14, modular @turf/*, steps 64, <50000m. OSM reverse + Nominatim also rejects [0,0]/out-of-range limit<=5 empty=throw never fabricate.

CoCT ArcGIS REST (verified live 2026-09-06, arcGisQuery.ts COCT_FEATURE_ENDPOINTS services6.arcgis.com/nyYfO9SxHU2ChQd9): Property Land Parcels + Zoning Zoning. Polygon MUST geometry {rings:[...],spatialReference:{wkid:4326}} (raw GeoJSON -> 400 'geometry invalid') + where=1=1 (omit -> No where clause) + inSR/outSR 4326 f=geojson resultRecordCount<=200. Property NO valuation fields. Real: OBJECTID,SG26_CODE,SL_LAND_PRCL_KEY,ADR_NO,ADR_NO_SFX,STR_NAME,LU_STR_NAME_TYPE,OFC_SBRB_NAME,ALT_NAME,WARD_NAME,LU_LGL_STS_DSCR,PRTY_NMBR(ERF),ZONING,SUB_CNCL_NMBR,Shape__Area,Shape__Length. Zoning: OBJECTID,SL_LAND_PRCL_KEY,SG26_CODE,LU_IZNG_CD_KEY,INT_ZONE_VALUE/CODE/DESC,LU_LGL_STS_KEY,Shape__Area/Length. Join SL_LAND_PRCL_KEY. cct_valuations = registry only (erf/zoning/address/ward), figures via roll coctFY2025(). NEVER re-add VALUATION/MARKET_VALUATION outFields.

OSM Phase 2 Tier-1 source:osm ODbL: osm_query POST data= Overpass QL to overpass-api.de/api/interpreter fallback overpass.kumi.systems out:json cap500 timeout<=180s remark+no elements=throw. osm_geocoder Nominatim /search?format=jsonv2 + /reverse?format=jsonv2 MUST User-Agent+Referer limit<=5. Attribution OSM © contributors (ODbL). Egress tool.egress MUST match server.ts /api/proxy allowedDomains (OSINT #4).

## 2. Tenancy + map state (AGENTS §3-4)

Roles /users/: super_admin global any tenant/workspace, tenant_admin own tenantId (members/billing/custom maps), standard_user own tenantId (drawings/views/annotations/buffers in assigned projects). Seeds: user@companya.com JknQAR4KwQat2hHELdVoMrUs6rk2 tenant_companya / admin@companya.com / fdavids0214@gmail.com. Invariant request.resource.data.role==resource.data.role unless super_admin. Server resolves verified custom claims -> /users/{uid} -> least-privilege, email never auth, Firestore isSuperAdmin claims-only, create-guard blocks privileged role/roles/isSuperAdmin:true/tenantId self-assert. Legacy email helpers under review — NOT authority. 401 /api/admin/auth-diagnostics as standard_user EXPECTED (super_admin only) — record pass not bug.

userPreferences/{uid}: {viewState{latitude,longitude,zoom,pitch?,bearing?},mapTheme analyst-neutral/dark-intelligence,baseMap satellite/roadmap/hybrid,defaultViews:string[],opacities:Record<string,number>} debounce >=2000ms (5 effects guarded in Lighthouse). Firestore collections: users,user_profiles,userPreferences,tenants,roles,tasks,saved_projects/projects,saved_views,drawings,annotations,bookmarks,watchlists,deals,erfs,features,imported_geojson,layer_preferences,project_evidence,property_attachments,source_catalog,verified_locations,config,diagnostics,match_logs,system,auditLogs. Postgres Drizzle users/property_notes/field_observations/property_leads. Algolia index VITE_ALGOLIA_INDEX_NAME. IndexedDB tile/app cache.

## 3. Valuation math (AGENTS §5 P0 TRUST)

Interface MunicipalValuationBand {id,name,minValZar,maxValZar,tier,residentialRateFactor,commercialRateFactor,rebatePercent,fixedWaterTariffZar,fixedElectricityServiceZar,fixedRefuseChargeZar,description} -> ValuationMatrixResult {valuationZar,taxableValueZar,exemptValueZar,monthlyPropertyRatesZar,monthlyWater/Electricity/RefuseBaseZar,totalMonthlyUtilityEstimateZar,isCommercial,band,freshnessTimestamp}.

Temporal COCT_TEMPORAL_VALUATION_BANDS 2024 0.0061/0.0122 2025 0.0063/0.0126 2026 0.0065/0.0130 residential/commercial, FY July-1 cycle. COCT_VALUATION_BANDS aliases 2025. Single entry static coctFY2025(val,zoning='Single Residential 1')=>computeValuationMatrix(val,zoning,'2025') + arrow export. NEVER hardcode 0.0063 in UI/export/wrappers.

Logic: zoning commercial if prefix GB/MU/GI/CO/IN or words business/mixed/commercial/industrial (covers GB1-7 MU1-3 GI SR2-Commercial) else residential. exempt commercial?0:300000 taxable=max(0,val-exempt) factor=commercial?commercial:residential annual=taxable*factor monthly=(annual/12)*(1-rebate/100) total=+water+elec+refuse. calculateValuation() older rebate-only (no R300k) — prefer computeValuationMatrix. Example FY2025 R1.45M SR1 taxable 1.15M annual 7245 monthly ~603 (doc R513 w/band rebate + R978 total). R2.5M -> taxable 2.2M annual 13860 monthly ~1155 + utils.

## 4. Design tokens (AGENTS §9 src/index.css 452L ONLY)

Tailwind v4 @theme 53-106 + :root/.dark. primary-500 #0e98d9 ocean blue (indigo aliased same scale — use primary-* never hex/indigo). Surfaces surface-* 50-900 ONLY auto-flip dark — never white/black/slate-*/zinc-*. Semantic state-success/warning/error/info + focus-ring vars. Valid shades ONLY 50,100,200,300,400,500,600,700,800,900,950 — surface-150/zinc-850/translate-z-*/perspective-1000 no-op never introduce. Fynbos fynbos-green #15803d gold #ca8a04. Landing dark-editorial pinned (.dark main[bg-surface-950] + .landing-dark-editorial). Controls 44px + focus-visible, #map-canvas NO CSS filter (paint props), crosshair 11px min, micro-labels 11px min. Deleted src/theme/colors.ts capeTownPalette.ts 2026-08-04 do NOT restore. Feedback toasts/AlertTriangle never alert(). Zero unused imports eslint --quiet src/. Types src/types/ canonical never duplicate. Debt: many no-explicit-any in SpatialComputationService/SpatialAnalysisBus for future sprints.
