<!--
FILE: docs/architecture/gods-eye-view-capability-matrix.md
PURPOSE: System or integration architecture document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
  - 2026-11-30: repository-location line rewritten to "this repository's working tree"; it named `/home/mr/Desktop/firebase-project`, an unrelated checkout not present on this machine. Wording only — dated findings below were not re-run.
-->

# God's Eye View — Capability Matrix (Cross-Repository Architectural Assessment)

**Target System:** CapeWise Urban Property Intelligence (this repository's working tree)  
**Reference System:** God's Eye View (`/home/mr/Desktop/gis-projects/gods-eye-view` @ main `7596522`)  
**Evidence Standard:** Repository Implementation > DeepWiki (`880a672b`) > Provider Docs > Web Fetch > Architectural Inference  
**Evaluation Standard:** Cape Town / Western Cape Property GIS Relevance, Tenant Security, EPSG Invariants, Legal License Compatibility  

---

## 1. Architectural Decisions Summary

| Recommendation | Capabilities |
| :--- | :--- |
| **REUSE** | Server-side secret-brokering proxy with SSRF guards & response caps |
| **ADAPT** | Open-Meteo weather context, Overpass multi-mirror transport, USGS/CGS seismic events, NASA FIRMS fire monitoring, Data credits & attribution model |
| **REIMPLEMENT** | Centralized DataGovernor (coalescing/throttling/cache/lifecycle), Unified GeoDataProvider interface, Property-Centric Spatial Context Assembler |
| **INSPIRE** | Keyless Esri World Imagery basemap, Shared 2D/3D spatial state contract, Elevation & terrain slope analysis |
| **DEFER** | Live AIS maritime vessel tracking (port context), GDELT regional news briefing, Bikeshare GBFS feeds |
| **REJECT** | Cesium 3D globe as core, Shader modes (NVG/FLIR/CRT/Noir/Anime), Military HUD, Non-commercial feeds (OpenSky, Google News RSS, TeleGeography), Simulated traffic meshes, Screen-space detection boxes, Voice/OpenAI Realtime agent |

---

## 2. Detailed Capability Matrix

### Capability 1: Server-Side API Proxy (Secrets Brokering & SSRF Protection)
- **GEV Implementation:** Vite dev-server proxy middleware / Express proxy with DNS pin, private IP blocking, response caps, per-provider rate-limiting.
- **GEV Files:** `vite.config.js` (lines 35-77), `SECURITY.md`.
- **GEV Data Source:** All private-key upstreams (TomTom, FIRMS, AISStream, OpenSky).
- **DeepWiki Evidence:** `https://deepwiki.com/bilawalsidhu/gods-eye-view/2.5-security-model-and-api-proxy-architecture` (Trusted-server / untrusted-client split).
- **Firecrawl/Web Evidence:** Corroborated in local GEV repository `SECURITY.md`.
- **CapeWise Equivalent:** Express server `/api/proxy` in `server.ts` with domain allowlist, LRU cache, and backoff.
- **Compatibility:** HIGH. CapeWise runs an Express API host on Azure App Service and local `tsx server.ts`.
- **Risk:** LOW. Eliminates client credential leakage.
- **Complexity:** LOW.
- **Performance Impact:** Positive (server-side caching reduces outbound client latency and quota burns).
- **Security Impact:** CRITICAL POSITIVE. Enforces strict zero-secret browser invariant.
- **License Impact:** Neutral.
- **Recommendation:** **REUSE**

---

### Capability 2: Centralized Data & Render Governor
- **GEV Implementation:** `renderGovernor.js` switches Cesium into `requestRenderMode` when zero holds active; individual data modules throttle queries ad hoc.
- **GEV Files:** `src/renderGovernor.js`, `src/renderGovernor.test.mjs`.
- **GEV Data Source:** Internal rendering loop & animation holds.
- **DeepWiki Evidence:** `https://deepwiki.com/bilawalsidhu/gods-eye-view/2.2-render-governor-and-performance-management`.
- **Firecrawl/Web Evidence:** Corroborated in repository source.
- **CapeWise Equivalent:** `src/services/DataGovernor.ts` (reimplemented) managing request coalescing, debouncing, tile-request deduplication, and cache lifecycle.
- **Compatibility:** HIGH. MapLibre GL handles frame rendering natively on request; the primary need in CapeWise is viewport request debouncing, Firestore listener capping, and GeoJSON caching.
- **Risk:** LOW. Prevents browser freezes during rapid pan/zoom.
- **Complexity:** MEDIUM.
- **Performance Impact:** High positive (prevents duplicate network requests and UI re-render thrashing).
- **Security Impact:** Positive (prevents client-side DoS of upstream APIs).
- **License Impact:** Neutral.
- **Recommendation:** **REIMPLEMENT** (Clean TypeScript `DataGovernor` tailored to MapLibre + REST/GeoJSON).

---

### Capability 3: Unified GeoDataProvider Adapter Interface
- **GEV Implementation:** Ad-hoc ES modules in `src/data/*` without a formal TypeScript interface.
- **GEV Files:** `src/data/manager.js`, `src/data/layerState.js`.
- **GEV Data Source:** 13 heterogeneous data providers.
- **DeepWiki Evidence:** `https://deepwiki.com/bilawalsidhu/gods-eye-view/2-core-architecture`.
- **Firecrawl/Web Evidence:** Identified in GEV source tree.
- **CapeWise Equivalent:** `src/types/geospatialProvider.ts` & `src/services/geospatialProviders/`.
- **Compatibility:** HIGH. Already seeded for CCT, WCG, GEE, STAC Sentinel, OpenGeoJson.
- **Risk:** LOW.
- **Complexity:** MEDIUM.
- **Performance Impact:** Positive (standardized fetch, validation, normalization, and caching).
- **Security Impact:** Neutral.
- **License Impact:** Enforces attribution and license tracking on every provider.
- **Recommendation:** **REIMPLEMENT** (Standardize contract: `discover`, `metadata`, `fetch`, `normalize`, `validate`, `health`, `attribution`, `cachePolicy`, `fallback`).

---

### Capability 4: Keyless High-Resolution Satellite Basemap
- **GEV Implementation:** Esri World Imagery public tile service default fallback when Google 3D Tiles not keyed.
- **GEV Files:** `src/mapStackController.js`, `DATA_SOURCES.md`.
- **GEV Data Source:** ArcGIS Online World Imagery (`server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}`).
- **DeepWiki Evidence:** `https://deepwiki.com/bilawalsidhu/gods-eye-view/2.3-map-stack-and-globe-providers`.
- **Firecrawl/Web Evidence:** Verified in live GEV repository.
- **CapeWise Equivalent:** `src/registry/mapLayerRegistry.ts` basemap configuration + MapLibre raster source.
- **Compatibility:** HIGH. CapeWise currently supports satellite basemaps via MapLibre.
- **Risk:** LOW (requires Esri attribution banner).
- **Complexity:** LOW.
- **Performance Impact:** Neutral (standard 256x256 Web Mercator tile cache).
- **Security Impact:** Zero credentials required.
- **License Impact:** Permitted for public-facing maps with Esri credit per Esri Master Agreement.
- **Recommendation:** **INSPIRE / ADAPT**

---

### Capability 5: Live Weather & Atmospheric Context
- **GEV Implementation:** Open-Meteo REST queries rounded to 0.1° cells, cached 5m, powering cockpit weather & synthetic precipitation/cloud shaders.
- **GEV Files:** `src/data/regionalBrief.js`, `src/weatherEffectsMath.js`, `vite.config.js`.
- **GEV Data Source:** Open-Meteo API (`https://api.open-meteo.com/v1/forecast`).
- **DeepWiki Evidence:** `https://deepwiki.com/bilawalsidhu/gods-eye-view/3.7-infrastructure-and-local-data-layers`.
- **Firecrawl/Web Evidence:** Corroborated in GEV repo lines 52-53 of `DATA_SOURCES.md`.
- **CapeWise Equivalent:** `OpenMeteoWeatherProvider` supplying live parcel-grounded temperature, wind velocity, precipitation, and flood-risk rainfall totals for Cape Town.
- **Compatibility:** HIGH. Zero key required, CC BY 4.0 license.
- **Risk:** LOW. Fail-soft with cached observations.
- **Complexity:** LOW.
- **Performance Impact:** Negligible (cached 5m, queried on-demand when property selected).
- **Security Impact:** Zero credentials; queried via server proxy.
- **License Impact:** CC BY 4.0 with linked attribution to `Open-Meteo.com`.
- **Recommendation:** **ADAPT**

---

### Capability 6: Environmental Hazard & Active Fire Monitoring
- **GEV Implementation:** NASA FIRMS proxy merging 3 VIIRS NRT sources (NOAA-20, NOAA-21, Suomi-NPP) trailing 24h, cached 30m.
- **GEV Files:** `src/data/firmsAdapt.js`, `src/data/firmsCsv.js`, `src/data/firmsHeatmap.js`, `vite.config.js`.
- **GEV Data Source:** NASA EOSDIS FIRMS API.
- **DeepWiki Evidence:** `https://deepwiki.com/bilawalsidhu/gods-eye-view/3.4-environmental-layers-(fires-earthquakes)`.
- **Firecrawl/Web Evidence:** Corroborated in repository source.
- **CapeWise Equivalent:** `FirmsFireProvider` monitoring fire hotspots across Table Mountain National Park, Fynbos biome, and Western Cape urban-wildland interface (WUI).
- **Compatibility:** HIGH. Complements statutory Cape Town municipal hazard layers.
- **Risk:** LOW (requires free NASA MAP_KEY or falls back gracefully to regional fire season advisories).
- **Complexity:** MEDIUM.
- **Performance Impact:** Negligible with 30m server cache.
- **Security Impact:** Server-brokered `FIRMS_MAP_KEY`.
- **License Impact:** U.S. public domain / CC0 with NASA EOSDIS citation.
- **Recommendation:** **ADAPT**

---

### Capability 7: Seismic & Earthquake Risk Context
- **GEV Implementation:** USGS Earthquake 24h GeoJSON feed plotted on globe.
- **GEV Files:** `src/data/earthquakes.js`.
- **GEV Data Source:** USGS Real-time GeoJSON feed (`https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson`).
- **DeepWiki Evidence:** `https://deepwiki.com/bilawalsidhu/gods-eye-view/3.4-environmental-layers-(fires-earthquakes)`.
- **Firecrawl/Web Evidence:** Verified in GEV repository.
- **CapeWise Equivalent:** `UsgsSeismicProvider` filtering regional seismic events in Western Cape (Milnerton fault zone, Ceres, Tulbagh seismic belt).
- **Compatibility:** HIGH. Keyless, public domain GeoJSON.
- **Risk:** LOW.
- **Complexity:** LOW.
- **Performance Impact:** Very low (queries small GeoJSON payload).
- **Security Impact:** None.
- **License Impact:** U.S. Public Domain.
- **Recommendation:** **ADAPT**

---

### Capability 8: OpenStreetMap Transport & Amenity Queries (Multi-Mirror Overpass)
- **GEV Implementation:** Overpass QL queries with 4 rotated public mirrors, rejecting cached refusals.
- **GEV Files:** `src/data/overpassProxy.test.mjs`, `vite.config.js`.
- **GEV Data Source:** `overpass-api.de`, `overpass.kumi.systems`, `maps.mail.ru`.
- **DeepWiki Evidence:** `https://deepwiki.com/bilawalsidhu/gods-eye-view/3.5-traffic-layer`.
- **Firecrawl/Web Evidence:** Commit `973b4e1` (2026-09-03) mirror rotation.
- **CapeWise Equivalent:** `src/agent-core/tools/osm_query.ts` & `OsmTransportProvider` for walking distance, MyCiTi transit, cycling paths around selected parcels.
- **Compatibility:** HIGH. ODbL 1.0 license.
- **Risk:** Rate-limiting by Overpass servers handled via mirror rotation.
- **Complexity:** MEDIUM.
- **Performance Impact:** Bounded by 500-feature cap and 5m server LRU cache.
- **Security Impact:** Domain allowlisted in `server.ts`.
- **License Impact:** ODbL 1.0 with mandatory "© OpenStreetMap contributors" attribution.
- **Recommendation:** **ADAPT**

---

### Capability 9: Statutory Data Attribution & Provenance Lightbox
- **GEV Implementation:** `src/data/dataCredits.js` registers static credit HTML into Cesium credit popover; `DATA_SOURCES.md` documents all terms.
- **GEV Files:** `src/data/dataCredits.js`, `DATA_SOURCES.md`.
- **GEV Data Source:** Consolidated legal registry.
- **DeepWiki Evidence:** `https://deepwiki.com/bilawalsidhu/gods-eye-view/1.3-licensing-and-data-attribution`.
- **Firecrawl/Web Evidence:** Corroborated in repository source.
- **CapeWise Equivalent:** `src/components/gis/DataAttributionModal.tsx` & `DataCreditsBar.tsx` presenting active layer licenses, source URLs, update timestamps, and statutory CoCT caveats.
- **Compatibility:** HIGH.
- **Risk:** ZERO. Essential for legal compliance.
- **Complexity:** LOW.
- **Performance Impact:** Zero.
- **Security Impact:** None.
- **License Impact:** Fulfills CoCT Open Data, ODbL, CC BY 4.0, and Esri statutory requirements.
- **Recommendation:** **ADAPT**

---

### Capability 10: 3D Photorealistic Globe & Post-Processing Shaders
- **GEV Implementation:** CesiumJS 1.124 globe with Google Photorealistic 3D Tiles, post-processing GLSL shaders (NVG green glow, thermal FLIR color maps, CRT scanlines, snow particles), military HUD targeting brackets.
- **GEV Files:** `src/main.js`, `src/styles/*.js`, `src/hud.js`.
- **GEV Data Source:** Google Photorealistic 3D Tiles, custom GLSL shaders.
- **DeepWiki Evidence:** Sections 2.3, 5.1, 5.2.
- **Firecrawl/Web Evidence:** Corroborated in repository source.
- **CapeWise Equivalent:** N/A (CapeWise is an enterprise MapLibre GL 2D/2.5D property intelligence platform).
- **Compatibility:** INCOMPATIBLE / OFF-MISSION.
- **Risk:** HIGH (heavy WebGL resource drain, confusing military aesthetics, high Google 3D tile billing).
- **Complexity:** HIGH.
- **Performance Impact:** Severe degradation (60% GPU burn on idle).
- **Security Impact:** High token cost and key exposure risks.
- **License Impact:** Google Maps Platform ToS strict no-caching terms.
- **Recommendation:** **REJECT** (Keep CapeWise focused on municipal cadastre, zoning, valuation, and verified planning analysis).

---

### Capability 11: Non-Commercial Feeds (OpenSky, Google News RSS, TeleGeography)
- **GEV Implementation:** Bundled non-commercial datasets and live scrapers with explicit license carve-outs.
- **GEV Files:** `src/data/local_data/telegeography_submarine_cables/`, `src/data/regionalBrief.js`.
- **GEV Data Source:** TeleGeography (CC BY-NC-SA), OpenSky (research-only), Google News RSS (non-commercial).
- **DeepWiki Evidence:** Section 1.3.
- **Firecrawl/Web Evidence:** Corroborated in `DATA_SOURCES.md`.
- **CapeWise Equivalent:** Commercial-safe alternatives (SANSA, SAWS, Open-Meteo CC BY 4.0, City of Cape Town Open Data).
- **Compatibility:** INCOMPATIBLE with commercial enterprise SaaS.
- **Risk:** HIGH (copyright infringement & license violation).
- **Complexity:** HIGH.
- **Performance Impact:** N/A.
- **Security Impact:** N/A.
- **License Impact:** Commercial license taint.
- **Recommendation:** **REJECT**

---

### Capability 12: Property-Centric Spatial Context Assembler
- **GEV Implementation:** Global context overlay (`src/data/regionalBrief.js`, `src/hudLocality.js`) centered around camera subpoint.
- **GEV Files:** `src/hudLocality.js`, `src/data/regionalBrief.js`.
- **GEV Data Source:** Nominatim, Open-Meteo, GDELT.
- **DeepWiki Evidence:** Section 3.7.
- **CapeWise Equivalent:** `src/services/PropertySpatialContextService.ts` aggregating property data, zoning schemes, flood risks, weather conditions, active fire proximity, seismic history, transit accessibility, and satellite vegetation into a verified property dossier.
- **Compatibility:** HIGH. Perfectly aligns with CapeWise's core mission.
- **Risk:** LOW.
- **Complexity:** MEDIUM.
- **Performance Impact:** Positive (asynchronous parallel fetching with caching).
- **Security Impact:** Tenant-isolated in Firestore; external data remains tenant-agnostic.
- **License Impact:** Clean provenance tagging on every dossier metric.
- **Recommendation:** **REIMPLEMENT / ADAPT** (The flagship CapeWise innovation synthesized from GEV research).
