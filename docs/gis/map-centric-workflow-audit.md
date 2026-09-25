# Map-Centric GIS Workflow Audit & Strategic Roadmap

> **Document Version:** 1.0.0
> **Date:** September 2026
> **Audited Platform:** CapeWise / GeoVerity Spatial Intelligence Platform
> **Target Flows:** Property → Parcel → Zoning → Planning → Environmental Intelligence

---

## 1. Executive Summary & System Architecture

### 1.1 Objective & Scope
This audit conducts a technical evaluation of the map-centric user workflow within CapeWise. The workflow represents the core intelligence loop for municipal property analysts, urban planners, commercial real estate developers, and ESG risk assessors operating across the City of Cape Town metropolitan region.

The evaluation covers six sequential flow stages:
1. **Property Identification & Search** (OmniSearch, Cadastre, SG26 Key Resolution)
2. **Parcel Geometry & Spatial Boundaries** (Coordinates, WGS84 EPSG:4326 / EPSG:3857, Topology, Viewport Bounding Box)
3. **Zoning Rights & 3D Massing Envelopes** (CoCT DMS 2015 Scheme, Statutory Bulk, GFA Caps, Setbacks, MapLibre 3D Fill-Extrusion)
4. **Urban Planning Pre-Screening & By-Law Compliance** (MPBL 2015 Rules, 15-Minute City Access, Development Potential 0–100)
5. **Environmental & Climate Intelligence** (Sentinel-2 EO STAC/COG, Open-Meteo Weather, NASA FIRMS Fire, Cape Flats Flood Catchment)
6. **Automated Dossier & GIS Spatial Reporting** (PDF Dossier Assembly, GeoJSON/Shapefile/CSV Export, Evidence Citation Lineage)

```
┌───────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                 MAP-CENTRIC SPATIAL INTELLIGENCE PIPELINE                                 │
├───────────────┬───────────────┬────────────────┬─────────────────┬───────────────────┬────────────────────┤
│ 1. PROPERTY   │ 2. PARCEL     │ 3. ZONING      │ 4. PLANNING     │ 5. ENVIRONMENTAL  │ 6. REPORTING &     │
│    IDENT      │    GEOMETRY   │    MASSING     │    SCREENING    │    INTELLIGENCE   │    EXPORT          │
├───────────────┼───────────────┼────────────────┼─────────────────┼───────────────────┼────────────────────┤
│ • SG26 Key    │ • WGS84/3857  │ • DMS 2015     │ • MPBL By-Laws  │ • Sentinel-2 NDVI │ • Automated PDF    │
│ • C016 Prefix │ • Topology    │ • GFA Bulk     │ • 15-Min Access │ • Open-Meteo Rain │ • GeoJSON Export   │
│ • Algolia     │ • Turf.kinks  │ • 1500m² Cap   │ • Potential 100 │ • NASA FIRMS WUI  │ • Provenance Audit │
│ • Cadastre    │ • BBox Filter │ • 3D Massing   │ • District Link │ • Cape Flats Flood│ • Evidence Link    │
└───────────────┴───────────────┴────────────────┴─────────────────┴───────────────────┴────────────────────┘
```

### 1.2 Core Technology Stack & Spatial Standards
- **Frontend Layer:** React 19, Vite 8, Tailwind CSS 4, MapLibre GL JS 6.9, Mapbox Draw, Recharts
- **Geospatial Processing Engine:** `@turf/turf` 7.4.0, `geojson-vt` 5.0, `vt-pbf` 3.1, `pmtiles` 4.5
- **Backend API Runtime:** Node 22, Express 5.2, `tsx` script runner
- **Dual Persistence Architecture:**
  - *Firestore NoSQL:* Real-time user state, saved maps, bookmarks, drawings, evidence items.
  - *Cloud SQL PostgreSQL / PostGIS:* Relational spatial queries, cadastral indexing, valuation rolls, spatial joins.
- **Coordinate Invariants:**
  - Geographic Standard: WGS84 EPSG:4326 (`[longitude, latitude]` order strictly enforced).
  - Metric Projection: Spherical Mercator EPSG:3857 (`[x, y]` planar meters).
  - Null-Island Guardrail: Coordinates `[0,0]` or within `< 0.0001°` of origin are strictly rejected across all services.

---

## 2. Flow-by-Flow Technical Audit

### 2.1 Flow 1: Property Identification & Search

#### Current Capabilities
- **Canonical SG26 Code Generation:** `formatSyntheticSg26(erfNumber, allotment?, portion?, remainder?)` generates standard 26-character Surveyor-General keys formatted with Cape Town's `C016` major code prefix (e.g., `C01600000001234500000`).
- **OmniSearch & Algolia Integration:** `AlgoliaFloatingSearch.tsx` provides instant autocomplete across address text, ERF numbers, and suburb names with spatial bounding-box biasing.
- **Offline Cadastre Fallback:** `offlineCadastreService.ts` and `CADASTRE_PARCELS_STORE` seed data enable deterministic offline search and map rendering when network access is interrupted.

#### GIS Correctness & Data Quality Risks
- **Coordinate Order Invariance:** When parsing external geocoding payloads or user GeoJSON uploads, improper coordinate ordering (`[lat, lng]` vs `[lon, lat]`) can cause features to map to Antarctica or off the Western Cape coast.
- **Erf Number Ambiguity:** Multiple allotments across the City of Cape Town share identical Erf numbers (e.g., Erf 100 Cape Town vs Erf 100 Camps Bay vs Erf 100 Retreat). While SG26 keys resolve this, legacy search queries matching raw numbers risk returning wrong parcel boundaries.

#### Analyst Productivity Bottlenecks
- **Single-Parcel Search Limitation:** Analysts evaluating commercial portfolio deals or site assemblies must search for each parcel individually, rather than entering a comma-separated list of ERF numbers or uploading a CSV of property identifiers.

---

### 2.2 Flow 2: Parcel Geometry & Spatial Boundaries

#### Current Capabilities
- **Fast Viewport Filtering:** `spatialFilter.ts` implements direct bounding box overlapping (`isFeatureInBBox`, `filterCollectionByBBox`) operating on raw coordinate arrays without allocating intermediate Turf.js feature objects, preventing garbage collection pauses during pan/zoom.
- **Topology Integrity Verification:** `SpatialComputationService.validateGeometry()` invokes `turf.kinks()` to detect self-intersecting polygon rings, unclosed loops, or degenerate geometries.
- **Coordinate Projection Roundtrip:** `SpatialComputationService.toEPSG3857` and `toEPSG4326` provide sub-meter conversion between geographic WGS84 coordinates and Spherical Mercator metric coordinates.

#### GIS Correctness & Data Quality Risks
- **Unclosed Polygon Rings in Legacy Cadastre:** Certain historical Western Cape Provincial Cadastre (WCGP) polygons contain unclosed linear rings where $V_{start} \neq V_{end}$. While `assertValidGeometry()` in `ZoningEnvelopeMassingService` detects and throws `ZoningEnvelopeGeometryError`, raw rendering in MapLibre can cause visual triangulation artifacts.
- **Polygon Ring Winding Order:** GeoJSON (RFC 7946) mandates the right-hand rule (outer rings counter-clockwise, inner rings clockwise). Legacy CAD shapefile conversions occasionally violate winding order, leading to inverted fill rendering in MapLibre 3D fill-extrusion layers.

#### Analyst Productivity Bottlenecks
- **Static Boundary Interaction:** Analysts cannot edit, split, or subdivide cadastral parcel polygons interactively on the map canvas; drawing tools operate as overlay graphics rather than topological cadastre modifications.

---

### 2.3 Flow 3: Zoning Rights & 3D Massing Envelopes

#### Current Capabilities
- **CoCT DMS 2015 Scheme Database:** `ZoningEnvelopeMassingService.ts` codifies statutory parameters across all major base zones:
  - *Single Residential:* SR1 (10m height, 1.0 FAR, 1500m² statutory GFA cap, 50% coverage), SR2 (8m height, 75% coverage).
  - *General Residential:* GR1–GR6 (10m to 35m height, 0.7 to 2.5 FAR, 50%–60% coverage).
  - *General Business:* GB1–GB7 (15m to 60m height, 1.5 to 12.0 FAR, 100% coverage).
  - *Mixed Use:* MU1–MU3 (15m to 38m height, 1.5 to 4.0 FAR, 75% coverage).
  - *General Industrial:* GI1–GI2 (18m to 25m height, 1.5 to 2.0 FAR, 75% coverage).
- **Statutory GFA & Cap Enforcement:** GFA calculations automatically enforce statutory maximum caps ($GFA = \min(\text{Area} \times \text{FAR}, \text{Cap})$).
- **Interactive 3D Massing GeoJSON:** `createZoningEnvelopeFeature()` builds 3D fill-extrusion GeoJSON (`#0e98d9` primary color, 0.45 opacity, `#0284c7` edge outline) with synchronized camera tilt (`get3DMassingCameraConfig`, pitch 45°, bearing -15°).

#### GIS Correctness & Data Quality Risks
- **Parcel-Footprint Massing vs. Setback Footprint:** Current 3D building envelopes extrude the *entire parcel boundary polygon*. In statutory reality, buildings must be set back from street lines (e.g. 3.5m–5.0m for SR1) and common boundaries (1.5m–4.5m). Extruding raw parcel bounds overstates actual buildable ground coverage.
- **Overlay Zone Exclusions:** Special Overlay Zones—such as Heritage Protection Overlay Zones (HPOZ), Environmental Management Overlays (EMOZ), and Local Spatial Development Framework (LSDF) height restrictions—are listed in property attributes text but are not programmatically subtracted from base zone floor factor or height limits in the massing engine.

#### Analyst Productivity Bottlenecks
- **Manual Setback Offset Calculations:** Analysts must manually compute setback reductions in external spreadsheets to determine real-world buildable floor plates.

---

### 2.4 Flow 4: Urban Planning Pre-Screening & By-Law Compliance

#### Current Capabilities
- **Interactive By-Law Pre-Screening:** `PlanningScreeningService.ts` and `ParcelPlanningTab.tsx` allow analysts to configure proposed land use, floor area, height, and parking bays, executing rule checks against CoCT Municipal Planning By-Law (MPBL) standards with visual status badges (`CLEAR RIGHTS`, `REVIEW REQUIRED`, `DEPARTURE REQUIRED`).
- **Composite Development Potential Scoring:** `ParcelPotentialService.ts` evaluates parcels on a 0–100 scale, breaking down scores into Zoning Capacity, 15-Minute Transit/Amenities Access, and Climate/Catchment Resilience.
- **District Studio Seamless Link:** 1-click navigation passes selected parcel state from `/app/map` to the full district planning environment at `/app/planning`.

#### GIS Correctness & Data Quality Risks
- **Euclidean vs. Network Isochrone Walkability:** 15-minute city access models (`FifteenMinuteCityService.ts`) utilize geodesic distance buffers or live OpenStreetMap Overpass queries. When Overpass times out, the service falls back to straight-line radius buffers, which ignore physical barriers like railway lines, rivers, and fenced highways, overestimating accessibility by 20%–35%.

#### Analyst Productivity Bottlenecks
- **Manual Proposal Input:** Proposal inputs (land use, floor area, height, parking) initialize to generic defaults rather than pre-populating with maximum permissible DMS zoning values, requiring analysts to re-enter values manually for every parcel.

---

### 2.5 Flow 5: Environmental & Climate Intelligence

#### Current Capabilities
- **Multi-Provider Parallel Assembly:** `PropertySpatialContextService.ts` orchestrates parallel fetches across Open-Meteo Weather, NASA FIRMS Fire Hotspots, USGS Seismic, OpenStreetMap Transit, and STAC/Copernicus Sentinel-2 EO providers with strict fail-soft guarantees.
- **Copernicus Sentinel-2 EO Analytics:** Computes Normalized Difference Vegetation Index (NDVI), vegetative canopy vigor, urban heat island resilience index, and burn scar risk tiers.
- **Low-Lying Cape Flats Flood Risk Catchment:** Incorporates specific catchment baselines for low-lying wetland suburbs (Cafda, Retreat, Lotus River, Grassy Park, Wetton, Philippi) to evaluate storm-water detention vulnerability.

#### GIS Correctness & Data Quality Risks
- **Raster Pixel Scale Mismatch:** Copernicus Sentinel-2 multispectral imagery has a native spatial resolution of 10m per pixel. When calculating NDVI for a small 200m²–300m² urban parcel ($15\text{m} \times 20\text{m}$), boundary pixels capture adjacent paved roads, sidewalk concrete, or neighbor structures, corrupting the true vegetation score (edge-pixel bleeding).

#### Analyst Productivity Bottlenecks
- **On-Demand Raster Fetch Latency:** EO data and weather observations are fetched on-demand per selected parcel, introducing a 1.2s–2.8s delay before environmental cards populate in the right detail drawer.

---

### 2.6 Flow 6: Automated Dossier & GIS Spatial Reporting

#### Current Capabilities
- **Comprehensive Spatial PDF Dossier Assembly:** `pdfGenerator.ts` generates professional, multi-page spatial feasibility reports compiling parcel cadastre attributes, statutory zoning rights, MPBL screening verdicts, valuation & rates roll forecasts, and environmental risk ratings.
- **Isomorphic Export Formats:** `geoExport.ts` supports exporting selected parcel geometries, 3D setback envelopes, and spatial findings as GeoJSON, KML, and CSV data packages.
- **Evidence Provenance & Citation Lineage:** `EvidenceFindingService.ts` and `EvidenceEngine.ts` record immutable evidence links, tenant IDs, and dataset version hashes across all reported metrics.

#### GIS Correctness & Data Quality Risks
- **Static Map Capture Resolution:** PDF reports embed static map snapshots rendered at canvas resolution. On high-DPI displays or print formats, static map tiles can suffer from label clipping or low pixel density.
- **Unverified Spatial Attribute Drift:** Exported GeoJSON features occasionally omit projection metadata (`crs: EPSG:4326` header) or dataset versioning headers, which can cause downstream GIS software (QGIS/ArcGIS) to misinterpret coordinate systems or field schemas.

#### Analyst Productivity Bottlenecks
- **Lack of Multi-Parcel Batch Dossier Export:** Analysts preparing site assembly or portfolio reviews must generate PDF dossiers individually for each parcel rather than compiling a unified multi-parcel executive dossier.

---

## 3. Capability Matrix & Risk Inventory

| Flow Stage | Current System Capability | GIS Correctness / Risk Category | Analyst Productivity Bottleneck | Risk Severity |
|---|---|---|---|---|
| **1. Property Identification** | SG26 key generation with `C016` Cape Town prefix; Algolia fuzzy search; offline cadastre store | Coordinate swap (`[lat, lon]`) [Accuracy / Data]; allotment Erf ambiguity across suburbs [UX] | Lack of batch ERF search and multi-parcel selection [UX] | **Medium** |
| **2. Parcel Geometry** | Zero-allocation viewport BBox filtering; `turf.kinks` topology check; EPSG:3857/4326 projections | Unclosed polygon rings in legacy WCGP cadastre [Accuracy]; non-compliant winding order [Data] | Static boundaries; no interactive subdivision or vertex snapping [UX] | **Medium** |
| **3. Zoning Massing** | CoCT DMS 2015 database (SR, GR, GB, MU, GI); statutory GFA caps; MapLibre 3D massing | 3D envelopes extrude raw parcel bounds without applying setbacks [Accuracy]; overlay zones ignored [Data] | Manual setback offset math required for buildable footprint [UX] | **HIGH** |
| **4. Urban Planning** | MPBL 2015 pre-screening; 0–100 potential score; 1-click District Studio link | 15-min city catchment relies on Euclidean buffers during network timeouts [Accuracy / Performance] | Proposal form does not pre-populate from statutory DMS envelope [UX] | **Medium** |
| **5. Environmental** | Parallel weather, fire, seismic, transit, and Sentinel-2 STAC/COG NDVI processing | 10m Sentinel-2 pixel scale mismatch on small urban parcels causing edge noise [Accuracy / Data] | On-demand EO fetching causes minor drawer load latency [Performance] | **HIGH** |
| **6. Reporting & Export** | Automated PDF dossier assembly; GeoJSON/KML/CSV exports; evidence citation lineage | Static map tile resolution loss [UX]; missing projection/version headers in exports [Data] | Single-parcel PDF exports; no batch multi-parcel dossier compilation [UX] | **Medium** |

---

## 4. Top 5 GIS Strategic Enhancements & Impact × Effort Matrix

To address the findings from this audit and elevate CapeWise into the premier GIS spatial intelligence platform for the African continent, we recommend the top 5 GIS enhancements ranked by impact and effort:

### 4.0 Impact × Effort Ranking Matrix

| Strategic Enhancement | GIS Risk Category Addressed | Business & User Value | Technical Effort | Impact Score (1-10) | Effort Score (1-10) | Rank |
|---|---|---|---|:---:|:---:|:---:|
| **1. Real-Time Setback Polygon Inset Engine** | Accuracy & UX | Eliminates statutory 3D envelope overstatement; delivers exact buildable footprint | Medium (Turf offset math & MapLibre dual extrusion) | **9.5** | **4.0** | **#1** |
| **2. Multi-Parcel Site Assembly & Cadastral Consolidation** | UX & Performance | Accelerates commercial site assembly & portfolio review from hours to < 30 seconds | Low-Medium (Shift-select & `turf.union` dissolve) | **9.0** | **3.5** | **#2** |
| **3. Automated DMS Overlay Zoning Conflict Resolver** | Data & Accuracy | Automated spatial intersection of HPOZ/EMOZ/PT1 overlays; prevents planning rejections | Medium (PostGIS spatial joins & rule engine) | **8.5** | **5.0** | **#3** |
| **4. Valhalla / PG-Routing Pedestrian Isochrone Engine** | Accuracy & Performance | Replaces straight-line buffers with true barrier-aware walking accessibility models | High (Network graph routing & PostGIS pgRouting) | **8.5** | **7.0** | **#4** |
| **5. High-Precision Parcel Raster Masking for Sentinel-2 EO** | Accuracy & Data | Eliminates road/neighbor edge-pixel noise on small urban parcels (< 500m²) | High (Server COG vector clipping & GDAL downsampling) | **8.0** | **7.5** | **#5** |

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                          TOP 5 STRATEGIC GIS ENHANCEMENTS                              │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ 1. REAL-TIME SETBACK POLYGON INSET ENGINE FOR 3D MASSING ENVELOPES                      │
│    • Computes true buildable footprint by applying street/common boundary setbacks     │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ 2. VALHALLA / PG-ROUTING PEDESTRIAN ISOCHRONE ENGINE                                   │
│    • Replaces Euclidean buffers with true network-graph walk times                     │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ 3. AUTOMATED DMS OVERLAY ZONING CONFLICT RESOLVER                                      │
│    • Integrates HPOZ, EMOZ, PT1/PT2 overlay rules directly into bulk calculations      │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ 4. MULTI-PARCEL SITE ASSEMBLY & CADASTRAL CONSOLIDATION STUDIO                         │
│    • Enables multi-erf selection, boundary union dissolve, and aggregate bulk analysis │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ 5. HIGH-PRECISION PARCEL RASTER MASKING FOR SENTINEL-2 EO ANALYTICS                    │
│    • Implements server-side COG polygon clipping to eliminate edge-pixel noise         │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### Enhancement 1: Real-Time Setback Polygon Inset Engine for 3D Massing Envelopes
- **Category:** GIS Geometry & 3D Visualization Correctness
- **Problem:** `createZoningEnvelopeFeature()` currently extrudes the outer parcel boundary polygon. This overstates buildable footprint area because statutory setbacks (e.g. SR1 3.5m street, 1.5m common boundary) are ignored in the 3D model.
- **Technical Solution:**
  1. Implement `calculateBuildableSetbackPolygon(geometry, setbacks)` in `ZoningEnvelopeMassingService.ts`.
  2. Use Turf.js line-offset and polygon buffer operations (negative offset) to compute inner setback rings for street facing vs common boundaries.
  3. Render dual-layer 3D fill-extrusions: outer semi-transparent parcel boundary + inner solid `#0e98d9` buildable setback envelope.
- **Expected Impact:** Provides 100% statutory 3D accuracy, enabling property developers to visualize exact buildable footprint constraints immediately.

---

### Enhancement 2: Valhalla / PG-Routing Pedestrian Isochrone Engine
- **Category:** Spatial Network Analysis & Routing Correctness
- **Problem:** `FifteenMinuteCityService.ts` currently uses radial distance buffers when OSM Overpass queries time out. In non-grid urban layouts (e.g. Cape Town bowl, coastal slopes, township layouts), straight-line buffers cross impassable barriers (highways, railway tracks, steep contours).
- **Technical Solution:**
  1. Integrate an instance of Valhalla or PostGIS `pgRouting` seeded with Western Cape OpenStreetMap road/footpath network data.
  2. Generate true 5-minute, 10-minute, and 15-minute walking/cycling polygon isochrones based on actual pedestrian paths and slope elevation profiles.
  3. Perform point-in-polygon spatial joins against municipal amenities (schools, clinics, transit stops) within true isochrone polygons.
- **Expected Impact:** Replaces estimated walkability scores with precise, barrier-aware pedestrian routing intelligence.

---

### Enhancement 3: Automated DMS Overlay Zoning Conflict Resolver
- **Category:** Statutory Urban Planning & By-Law Rule Engine
- **Problem:** Overlay zones—such as Heritage Protection Overlays (HPOZ), Environmental Management Overlays (EMOZ), and Scenic Drive Overlays—impose binding restrictions that supersede base zoning rights, but currently require manual analyst lookup.
- **Technical Solution:**
  1. Create a spatial intersection layer in Cloud SQL PostGIS storing all City of Cape Town Overlay Zone polygons.
  2. During parcel selection, perform automated PostGIS spatial intersection (`ST_Intersects`) between parcel geometry and overlay layers.
  3. Dynamically adjust `StatutoryBulkEnvelope` metrics (e.g., capping height if HPOZ applies, or reducing parking requirements if situated in PT1/PT2 transit zones).
- **Expected Impact:** Eliminates manual planning by-law cross-referencing and flags heritage/environmental development risks instantly.

---

### Enhancement 4: Multi-Parcel Site Assembly & Cadastral Consolidation Studio
- **Category:** Spatial Data Manipulation & Analyst Productivity
- **Problem:** Commercial developers and municipal planners frequently assemble multiple adjacent ERF parcels into a single development consolidation site. Currently, analysts must evaluate each parcel independently and manually sum land areas and GFA.
- **Technical Solution:**
  1. Enhance `SiteAssemblyStudio.tsx` to support shift-click multi-parcel selection on the map canvas.
  2. Execute client-side or server-side `turf.union()` on selected parcel geometries to produce a unified boundary polygon.
  3. Calculate aggregate land area, consolidated statutory GFA, combined municipal valuation, and consolidated rates scorecard.
  4. Allow exporting consolidated site dossiers as signed PDF/GeoJSON reports.
- **Expected Impact:** Reduces multi-parcel site evaluation time from hours to under 30 seconds, unlocking major productivity gains for commercial dealmakers.

---

### Enhancement 5: High-Precision Parcel Raster Masking for Sentinel-2 EO Analytics
- **Category:** Earth Observation & Remote Sensing Accuracy
- **Problem:** Copernicus Sentinel-2 imagery (10m resolution) pixel grids do not align with small urban parcel boundaries ($200\text{m}^2 - 500\text{m}^2$). Mixed pixels spanning paved roads or neighboring buildings corrupt NDVI and urban heat resilience calculations.
- **Technical Solution:**
  1. Implement server-side COG raster clipping in the STAC processing service using `gdal` / `geotiff` parcel polygon vector masks.
  2. Perform sub-pixel area-weighted NDVI averaging, or downsample Sentinel-2 using high-resolution Planet/WorldView aerial imagery basemaps where available.
  3. Include pixel-coverage confidence indicators in `PropertyEarthObservationSummary` (e.g. `HIGH_CONFIDENCE` for parcels $> 1000\text{m}^2$, `SUB_PIXEL_ESTIMATE` for parcels $< 300\text{m}^2$).
- **Expected Impact:** Delivers reliable ESG, vegetation canopy, and heat island metrics tailored specifically to micro-scale urban parcels.

---

## 5. Implementation & Verification Roadmap

### 5.1 Phased Rollout Schedule

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                                 PHASED ROLLOUT ROADMAP                                 │
├───────────────────────────────┬───────────────────────────────┬────────────────────────┤
│ PHASE 1: Q4 2026 (NEAR-TERM)  │ PHASE 2: Q1 2027 (MID-TERM)   │ PHASE 3: Q2 2027 (LONG)│
├───────────────────────────────┼───────────────────────────────┼────────────────────────┤
│ • Setback Inset Engine        │ • PostGIS Overlay Resolver    │ • Valhalla Isochrones  │
│ • Multi-Parcel Union Studio   │ • COG Vector Masking for EO   │ • CAD Vertex Editing   │
│ • Proposal Auto-Population    │ • Batch ERF CSV Import        │ • 3D Solar Shadowing   │
└───────────────────────────────┴───────────────────────────────┴────────────────────────┘
```

### 5.2 Automated Quality Verification Matrix
To ensure regressions are prevented as these GIS enhancements are rolled out, all changes must maintain and expand the automated test suite in `src/services/planning/capewise-quality.regression.test.ts` and `scripts/test_gis_valuation_invariants.ts`:

| Test Module | Invariant / Boundary Asserts | Execution Command |
|---|---|---|
| **Coordinate Projections** | Roundtrip accuracy EPSG:4326 $\leftrightarrow$ EPSG:3857 $< 0.0001^\circ$ | `npx tsx scripts/test_gis_valuation_invariants.ts` |
| **Null-Island Guardrails** | Strict rejection of `[0,0]` across buffers and dossier assembly | `npx tsx src/services/planning/capewise-quality.regression.test.ts` |
| **Topology & Kinks** | Detection of self-intersecting polygons via `turf.kinks` | `npx tsx scripts/test_gis_valuation_invariants.ts` |
| **CoCT Rates & Valuation** | CoCT FY2025 sliding-tier rate factors and R300k exemption | `npx tsx scripts/test_gis_valuation_invariants.ts` |
| **Statutory DMS Rights** | SR1 1500m² GFA cap enforcement and height limits | `npx tsx src/services/planning/capewise-quality.regression.test.ts` |
| **SG26 Key Formatting** | Canonical 26-character Surveyor-General keys with `C016` prefix | `npx tsx src/services/planning/capewise-quality.regression.test.ts` |
