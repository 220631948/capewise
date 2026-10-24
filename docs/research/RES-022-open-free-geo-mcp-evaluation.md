<!--
FILE: docs/research/RES-022-open-free-geo-mcp-evaluation.md
PURPOSE: Comprehensive technical and legal evaluation of open, free (R0/$0) Model Context Protocol (MCP) servers and geospatial toolkits for CapeWise commercial due diligence.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
CHANGE NOTES:
  - 2026-10-15 (PORTFOLIO-2026-10): Preserved wrong-ID draft with explicit supersession to RES-026; statutory RES-022 ownership retained.
  - Previous note: Created for Wave 0.5 First R200 Customer Wedge and open MCP integration program.
-->

# Superseded MCP research draft — wrong RES-022 allocation

> **HISTORICAL ONLY (2026-10-15):** RES-022 already belongs to statutory land-use liability research in Document 07. This filename/body is preserved to avoid silently discarding inherited work. The current MCP research is [RES-026](RES-026-open-free-geo-mcp-evaluation.md). No integration is approved. The inherited claims below (MapSmith MIT, zero-cost commercial Open-Meteo, blanket Overture licensing, verified parcel context and automatic implementation) are withdrawn; see the new source-specific evaluation.

<details>
<summary>Superseded draft; do not execute</summary>


# RES-022 — Open & Free Geospatial MCP Server Evaluation

## 1. Executive Summary & Objective

CapeWise's primary commercial objective for **Wave 0.5 / Wave 1 Entry** is to acquire its first legitimate paying customer at approximately **R200** (target introductory price point: **R195–R250**, `HYPOTHESIS`) for an evidence-sealed property due diligence report before taking on paid API connectors, recurring data subscriptions, or infrastructure migrations.

To enrich this entry-tier deliverable with high-trust geospatial intelligence (building footprints, terrain elevation, climate risk, transit accessibility) without incurring variable third-party API costs, this research spike evaluates open-source, zero-cost, commercially safe Model Context Protocol (MCP) servers. Every candidate is evaluated against strict legal licensing, architectural purity, egress safety, and CapeWise's 8-stage decision chain:

$$\text{PROPERTY} \longrightarrow \text{PARCEL} \longrightarrow \text{ZONING} \longrightarrow \text{PLANNING} \longrightarrow \text{ENVIRONMENT} \longrightarrow \text{ANALYSIS} \longrightarrow \text{EVIDENCE} \longrightarrow \text{DECISION}$$

---

## 2. Hard Filtering & Legal Evaluation Criteria

Candidate servers from the open-source ecosystem (including the `sparkgeo/geo-mcp-servers` catalog) are filtered by three non-negotiable rules:

1. **Cost Constraint ($0 / R0 Variable & Fixed Cost):**
   - 100% open-source software (OSS) code base.
   - Underlying data providers must be genuinely free: zero credit card registration, zero paywalled API keys, zero token fees, and zero recurring charges.
2. **Commercial SaaS Legality (South Africa & International):**
   - Must permit commercial distribution in paid reports (e.g. `CC BY 4.0`, `ODbL 1.0` with attribution, `MIT`, `Apache-2.0`, `Public Domain` / `CC0`).
   - **STRICT REJECTION:** Any license carrying `NonCommercial` restrictions (`CC BY-NC`, `CC BY-NC-SA`) is completely disqualified. Feeds such as TeleGeography (submarine cables) and OpenSky Network (research-only flight vectors) carry commercial license taint and cannot touch customer artifacts.
3. **Architectural Purity & Egress Boundaries:**
   - Adapters wrapping tools into `src/agent-core/tools/` must remain pure TypeScript (zero direct framework imports, zero mutable shared state, execution within `MAX_STEPS = 8`).
   - External domains must be explicitly registered under the **Dual-Write Egress Rule** (`tool.egress` in tool file AND `allowedDomains` in `server.ts`).

---

## 3. Shortlisted Open & Free Geospatial MCP Servers

| MCP Server | Upstream Repository & Language | Core Capabilities & Data Source | License & Commercial Terms | Evidence Tier | CapeWise Target Role |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`MapSmith`** | `mapsmith-ai/MapSmith`<br>*(Python: GeoPandas, DuckDB, Whitebox)* | Deterministic buffers, spatial intersections, DEM terrain slope, watershed hydrology. Emits cryptographic provenance manifest on every step. | `MIT`<br>*(Local Compute)* | **Tier 0**<br>*(Locally Computed)* | Local sidecar for Dossier Page 4 (Spatial Overlays & Site Constraints). Satisfies Decision D9. |
| **`PlaceRoot`** & **`overture-mcp`** | `chuofringer/placeroot`<br>*(Python: DuckDB Spatial)* | Zero-ETL direct SQL queries over Overture Maps GeoParquet on public AWS S3. Fetches building footprints, height estimates, places of interest, and addresses with token-budgeted JSON outputs. | `CDLA-Permissive-2.0` / `ODbL`<br>*(Commercial allowed with attribution)* | **Tier 1**<br>*(Open Cadastre/Places)* | Enriches R200 Property Snapshot with verified building footprint dimensions, structural height, and neighborhood POIs. |
| **`open-meteo-mcp`** | `cyanheads/open-meteo-mcp-server`<br>*(TypeScript / Node.js)* | High-resolution elevation queries, historical ERA5 climate baselines (wind, rainfall, extreme temperature), and 7-day municipal weather hazards. | `CC BY 4.0`<br>*(Attribution required: "Weather data by Open-Meteo.com")* | **Tier 1**<br>*(Environmental Data)* | Zero-cost elevation and climate risk scorecard for `FEAT-SPAT-002` (Environmental Hazard Screener). |
| **`stac-mcp`** & **`planetary-computer`** | `BnJam/stac-mcp`<br>*(Python: PySTAC)* | SpatioTemporal Asset Catalog (STAC) search over Microsoft Planetary Computer & Element84 Earth Search. Retrieves Sentinel-2 L2A Cloud-Optimized GeoTIFFs (COGs). | `Apache-2.0`<br>*(Copernicus Sentinel data: CC BY 4.0)* | **Tier 1**<br>*(Remote Sensing)* | Implements Decision **D11 (STAC-first Sentinel-2 COGs)** for vegetation (NDVI) and coastal erosion screening without paid satellite tasking. |
| **`openstreetmap-mcp`** & **`OSRM MCP`** | `cyanheads/openstreetmap-mcp-server` & `pipeworx-io/osrm-mcp`<br>*(TypeScript / Node.js)* | Overpass API urban amenity queries (schools, clinics, transport nodes) and OSRM travel-time routing matrices / walkability isochrones. | `ODbL 1.0` / `MIT`<br>*(Attribution required: "© OpenStreetMap contributors")* | **Tier 1**<br>*(Transit & Amenities)* | Computes 500m/1000m walkability scores and transit proximity metrics for the R200 Property Snapshot. |
| **`postgis-mcp`** & **`gdal-mcp`** | `receptopalak/postgis-mcp` & `JordanGunn/gdal-mcp`<br>*(Node.js / Python)* | Developer/Agent sidecars for local PostGIS schema inspection, GiST index validation, and GDAL/PyProj coordinate reprojections (`EPSG:4326` $\leftrightarrow$ `EPSG:3857` / `EPSG:2048`). | `MIT` / `Apache-2.0` | **Tier 0**<br>*(Internal Tooling)* | CI/Agent automated spatial verification tool in `.agents/` to prevent coordinate inversion and topology faults before merge. |

---

## 4. Provider Lifecycle Mapping (The 5-Method Contract)

Per `docs/data/gods-eye-view-provider-registry.md`, any external capability wrapped into CapeWise must satisfy the 5-method lifecycle:

```typescript
export interface GeospatialProviderAdapter {
  discoverLayers(): Promise<LayerDescriptor[]>;
  checkHealth(): Promise<'ready' | 'unconfigured' | 'offline' | 'degraded'>;
  getLayerMetadata(layerId: string): Promise<LayerMetadata>;
  fetchNormalizedData(layerId: string, bounds: BoundingBox): Promise<NormalizedSpatialResult>;
  attribution(): ProviderAttribution;
}
```

### Detailed Lifecycle Mappings for Priority Candidates

#### 1. `PlaceRoot` (Overture Maps via DuckDB Spatial)
- **`discoverLayers()`:** Exposes `overture_buildings`, `overture_places`, `overture_addresses`, `overture_transportation`.
- **`checkHealth()`:** Executes lightweight remote header probe against AWS S3 open bucket (`s3://overturemaps-us-west-2/release/`). Returns `ready` if accessible.
- **`getLayerMetadata()`:** Declares source `Overture Maps Foundation (Linux Foundation)`, license `CDLA-Permissive-2.0`, CRS `EPSG:4326`, update frequency `Monthly`.
- **`fetchNormalizedData()`:** Executes bounded DuckDB Spatial query:
  ```sql
  SELECT id, names.primary AS name, height, num_floors, ST_AsGeoJSON(geometry) AS geojson
  FROM read_parquet('s3://overturemaps-us-west-2/release/2026-*/theme=buildings/*')
  WHERE bbox.xmin >= :minLng AND bbox.xmax <= :maxLng
    AND bbox.ymin >= :minLat AND bbox.ymax <= :maxLat
  LIMIT 50;
  ```
  Applies Null-Island guard `[0,0]` and validates geometry integrity.
- **`attribution()`:** `"Building data © Overture Maps Foundation contributors (CDLA-Permissive-2.0)"`.

#### 2. `open-meteo-mcp-server` (Open-Meteo REST API)
- **`discoverLayers()`:** Exposes `elevation_point`, `climate_normals_era5`, `weather_hazard_7day`.
- **`checkHealth()`:** Pings `https://api.open-meteo.com/v1/forecast?latitude=-33.9249&longitude=18.4241&current_weather=true`. Returns `ready` on HTTP 200.
- **`getLayerMetadata()`:** Declares source `Open-Meteo.com / ECMWF ERA5`, license `CC BY 4.0`, spatial resolution `5km grid / 90m DEM`, CRS `EPSG:4326`.
- **`fetchNormalizedData()`:** Fetches elevation via `https://api.open-meteo.com/v1/elevation?latitude=:lat&longitude=:lng` and historical climate summary.
- **`attribution()`:** `"Elevation and weather data by Open-Meteo.com (CC BY 4.0)"` with mandatory hyperlink.

#### 3. `openstreetmap-mcp-server` (Overpass API)
- **`discoverLayers()`:** Exposes `amenity_schools`, `amenity_healthcare`, `transit_stops`.
- **`checkHealth()`:** Probes `https://overpass-api.de/api/status` for available execution slots.
- **`getLayerMetadata()`:** Declares source `OpenStreetMap contributors`, license `ODbL 1.0`, CRS `EPSG:4326`.
- **`fetchNormalizedData()`:** Executes 500m/1000m buffer query centered on erf centroid; extracts node/way coordinates; transforms to normalized GeoJSON FeatureCollection.
- **`attribution()`:** `"Map data © OpenStreetMap contributors (ODbL 1.0)"`.

---

## 5. Security & Dual-Write Egress Allowlist

To protect against SSRF (Server-Side Request Forgery) and supply-chain exfiltration, every external endpoint contacted by open MCP servers or wrapped `agent-core` tools must be dual-written into:
1. `tool.egress` in the specific tool file under `src/agent-core/tools/`.
2. `allowedDomains` in `server.ts` at the `/api/proxy` endpoint (`server.ts:610`).

### Egress Specification Matrix

| Service / Provider | Hostname / IP Target | Protocol | Required In `tool.egress` | Required In `server.ts:allowedDomains` |
| :--- | :--- | :--- | :--- | :--- |
| **Overture Maps (AWS S3)** | `overturemaps-us-west-2.s3.amazonaws.com` | HTTPS (443) | `true` | `true` |
| **Open-Meteo Forecast & DEM** | `api.open-meteo.com` | HTTPS (443) | `true` | `true` |
| **Open-Meteo Geocoding** | `geocoding-api.open-meteo.com` | HTTPS (443) | `true` | `true` |
| **Overpass OSM Primary** | `overpass-api.de` | HTTPS (443) | `true` | `true` |
| **Overpass OSM Mirror (Kumi)** | `overpass.kumi.systems` | HTTPS (443) | `true` | `true` |
| **Microsoft Planetary Computer STAC** | `planetarycomputer.microsoft.com` | HTTPS (443) | `true` | `true` |
| **Element84 Earth Search STAC** | `earth-search.aws.element84.com` | HTTPS (443) | `true` | `true` |
| **OSRM Demo Server** | `router.project-osrm.org` | HTTPS (443) | `true` | `true` |

---

## 6. Licensing, PII & Operational Risk Register

| Risk ID | Category | Description | Severity | Mitigation Strategy |
| :--- | :--- | :--- | :--- | :--- |
| **`RISK-MCP-001`** | Legal / Licensing | Unattributed use of Open-Meteo or OSM in commercial PDF exports violates `CC BY 4.0` / `ODbL 1.0`. | **High** | Mandatory automated attribution footer on every page of generated PDF dossiers (`FEAT-REP-001` & `FEAT-REP-002`). |
| **`RISK-MCP-002`** | Rate Limiting | Open Overpass API public endpoints enforce IP throttling (max 2 concurrent connections) during high traffic. | **Medium** | Implement server-side 15-minute LRU tile cache + mirror rotation (`overpass.kumi.systems`) with graceful stale serve. |
| **`RISK-MCP-003`** | POPIA / Privacy | External MCP queries inadvertently transmitting registered owner names or title deed numbers to third-party endpoints. | **Critical** | Mandatory pre-flight execution of `scrubParcelData()` (`src/services/geminiService.ts`) on all payloads leaving the CapeWise security perimeter. |
| **`RISK-MCP-004`** | Coordinate Order | Third-party MCP servers returning `[latitude, longitude]` instead of standard `[longitude, latitude]`. | **High** | Strict runtime schema enforcement rejecting any coordinate where `abs(lat) > 90` or `abs(lng) > 180`, with automatic coordinate normalization to WGS84 `EPSG:4326`. |

---

## 7. Recommended Integration Sequencing

### Phase 1: Wave 0.5 (Immediate — R200 Customer Wedge)
- Wrap **`PlaceRoot` (Overture Buildings)** and **`open-meteo-mcp-server` (Elevation & Climate)** into pure TypeScript tools in `src/agent-core/tools/`.
- Enrich the R199 Property & Zoning Snapshot Dossier with:
  1. Structural footprint area and estimated building height ceiling.
  2. Exact terrain elevation above sea level (m) and slope gradient.
  3. 10-year historical rainfall/flood climate context.

### Phase 2: Wave 1 (Expanded Due Diligence)
- Integrate **`openstreetmap-mcp-server`** for 500m/1000m school, transit, and retail proximity metrics.
- Activate **`stac-mcp`** (Sentinel-2 COGs) for high-resolution vegetation index (NDVI) and environmental change detection.

### Phase 3: Developer Platform & Agent Tools
- Expose verified open MCP adapters through CapeWise's native outbound MCP server (`src/mcp/capewiseMcpServer.ts`) for external desktop agents (Claude Code, Cursor).

</details>
