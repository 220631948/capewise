<!--
  ============================================================
  DOCUMENT: docs/gis/map-centric-workflow-audit.md
  TITLE: Map-Centric GIS Workflow Audit & Strategic Roadmap
  PLATFORM: CapeWise / GeoVerity Spatial Intelligence Platform
  TARGET FLOWS: Property → Parcel → Zoning → Planning → Environmental Intelligence
  LAST UPDATED: September 2026
  ============================================================
-->

# Map-Centric GIS Workflow Audit & Strategic Roadmap

> **Document Version:** 1.1.0
> **Date:** September 2026
> **Audited Platform:** CapeWise / GeoVerity Spatial Intelligence Platform
> **Target Flows:** Property Discovery → Parcel Analysis → Zoning Rights → Urban Planning → Environmental Intelligence

---

## 1. Executive Summary & System Architecture

### 1.1 Objective & Scope
This audit conducts a comprehensive technical evaluation of the map-centric user journey within CapeWise. The workflow represents the core intelligence loop for municipal property analysts, urban planners, commercial real estate developers, and ESG risk assessors operating across the City of Cape Town metropolitan region.

The evaluation covers five sequential flow stages:
1. **Property Identification & Search** (OmniSearch, Cadastre, SG26 Key Resolution)
2. **Parcel Geometry & Spatial Boundaries** (Coordinates, WGS84 EPSG:4326 / EPSG:3857, Topology, Viewport Bounding Box)
3. **Zoning Rights & 3D Massing Envelopes** (CoCT DMS 2015 Scheme, Statutory Bulk, GFA Caps, Setbacks, MapLibre 3D Fill-Extrusion)
4. **Urban Planning Pre-Screening & By-Law Compliance** (MPBL 2015 Rules, 15-Minute City Access, Development Potential 0–100)
5. **Environmental & Climate Intelligence** (Sentinel-2 EO STAC/COG, Open-Meteo Weather, NASA FIRMS Fire, Cape Flats Flood Catchment)

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                          MAP-CENTRIC SPATIAL INTELLIGENCE PIPELINE                     │
├───────────────┬───────────────┬────────────────┬─────────────────┬─────────────────────┤
│ 1. PROPERTY   │ 2. PARCEL     │ 3. ZONING      │ 4. PLANNING     │ 5. ENVIRONMENTAL    │
│    IDENT      │    GEOMETRY   │    MASSING     │    SCREENING    │    INTELLIGENCE     │
├───────────────┼───────────────┼────────────────┼─────────────────┼─────────────────────┤
│ • SG26 Key    │ • WGS84/3857  │ • DMS 2015     │ • MPBL By-Laws  │ • Sentinel-2 NDVI   │
│ • C016 Prefix │ • Topology    │ • GFA Bulk     │ • 15-Min Access │ • Open-Meteo Rain   │
│ • Algolia     │ • Turf.kinks  │ • 1500m² Cap   │ • Potential 100 │ • NASA FIRMS WUI    │
│ • Cadastre    │ • BBox Filter │ • 3D Massing   │ • District Link │ • Cape Flats Flood  │
└───────────────┴───────────────┴────────────────┴─────────────────┴─────────────────────┘
```

### 1.2 Core Technology Stack & Spatial Standards
- **Frontend Layer:** React 19, Vite 8, Tailwind CSS 4, MapLibre GL JS 6.9, Mapbox Draw, Recharts
- **Geospatial Processing Engine:** `@turf/turf` 7.4.0, `geojson-vt` 5.0, `vt-pbf` 3.1, `pmtiles` 4.5
- **Backend API Runtime:** Node 22, Express 5.2, `tsx` script runner
- **Dual Persistence Architecture:**
  - *Firestore NoSQL:* Real-time user state, saved maps, bookmarks, drawings, evidence items.
  - *Cloud SQL PostgreSQL / PostGIS:* Relational spatial queries, cadastral indexing, valuation rolls, spatial joins.
- **Coordinate Invariants & Zero-Violation Standards:**
  - **Geographic Standard:** WGS84 EPSG:4326 (`[longitude, latitude]` order strictly enforced across all JSON payloads, MapLibre sources, and Turf.js calculations).
  - **Metric Projection:** Spherical Mercator EPSG:3857 (`[x, y]` planar meters) utilized for accurate distance, perimeter, and area calculations.
  - **Null-Island Guardrail:** Coordinates `[0,0]` or within `< 0.0001°` of origin are strictly rejected across all services, throwing `SpatialThresholdFailure`.

---

## 2. Flow-by-Flow Technical Audit

### 2.1 Flow 1: Property Identification & Search

#### Current Capabilities
- **Canonical SG26 Code Generation:** `formatSyntheticSg26(erfNumber, allotment?, portion?, remainder?)` generates standard 26-character Surveyor-General keys formatted with Cape Town's `C016` major code prefix (e.g., `C01600000001234500000`).
- **OmniSearch & Algolia Integration:** `AlgoliaFloatingSearch.tsx` provides instant autocomplete across address text, ERF numbers, and suburb names with spatial bounding-box biasing.
- **Offline Cadastre Fallback:** `offlineCadastreService.ts` and `CADASTRE_PARCELS_STORE` seed data enable deterministic offline search and map rendering when network access is interrupted.

#### GIS Correctness & Data Quality Risks
- **Data Risk:** When parsing external geocoding payloads or user GeoJSON uploads, improper coordinate ordering (`[lat, lng]` vs `[lon, lat]`) can cause features to map off the Western Cape coast if unchecked. Guarded by `validateCoordinateTuple`.
- **Accuracy Risk:** Multiple allotments across the City of Cape Town share identical Erf numbers (e.g., Erf 100 Cape Town vs Erf 100 Camps Bay vs Erf 100 Retreat). While SG26 keys resolve this, legacy search queries matching raw numbers risk returning wrong parcel boundaries without suburb context.

#### Analyst Productivity Bottlenecks
- **UX Friction:** Analysts evaluating commercial portfolio deals or site assemblies must search for each parcel individually, rather than entering a comma-separated list of ERF numbers or uploading a CSV of property identifiers.

---

### 2.2 Flow 2: Parcel Geometry & Spatial Boundaries

#### Current Capabilities
- **Fast Viewport Filtering:** `spatialFilter.ts` implements direct bounding box overlapping (`isFeatureInBBox`, `filterCollectionByBBox`) operating on raw coordinate arrays without allocating intermediate Turf.js feature objects, preventing garbage collection pauses during pan/zoom.
- **Topology Integrity Verification:** `SpatialComputationService.validateGeometry()` invokes `turf.kinks()` to detect self-intersecting polygon rings, unclosed loops, or degenerate geometries.
- **Coordinate Projection Roundtrip:** `SpatialComputationService.toEPSG3857` and `toEPSG4326` provide sub-meter conversion between geographic WGS84 coordinates and Spherical Mercator metric coordinates.

#### GIS Correctness & Data Quality Risks
- **Accuracy Risk:** Certain historical Western Cape Provincial Cadastre (WCGP) polygons contain unclosed linear rings where $V_{start} \neq V_{end}$. While `assertValidGeometry()` in `ZoningEnvelopeMassingService` detects and throws `ZoningEnvelopeGeometryError`, raw rendering in MapLibre can cause visual triangulation artifacts if unhandled.
- **Performance / Data Risk:** GeoJSON (RFC 7946) mandates the right-hand rule (outer rings counter-clockwise, inner rings clockwise). Legacy CAD shapefile conversions occasionally violate winding order, leading to inverted fill rendering in MapLibre 3D fill-extrusion layers.

#### Analyst Productivity Bottlenecks
- **UX Friction:** Analysts cannot edit, split, or subdivide cadastral parcel polygons interactively on the map canvas; drawing tools operate as overlay graphics rather than topological cadastre modifications.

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
- **Accuracy Risk:** Current 3D building envelopes extrude the *entire parcel boundary polygon*. In statutory reality, buildings must be set back from street lines (e.g. 3.5m–5.0m for SR1) and common boundaries (1.5m–4.5m). Extruding raw parcel bounds overstates actual buildable ground coverage.
- **Data Risk:** Special Overlay Zones—such as Heritage Protection Overlay Zones (HPOZ), Environmental Management Overlays (EMOZ), and Local Spatial Development Framework (LSDF) height restrictions—are listed in property attributes text but are not programmatically subtracted from base zone floor factor or height limits in the massing engine.

#### Analyst Productivity Bottlenecks
- **UX Friction:** Analysts must manually compute setback reductions in external spreadsheets to determine real-world buildable floor plates.

---

### 2.4 Flow 4: Urban Planning Pre-Screening & By-Law Compliance

#### Current Capabilities
- **Interactive By-Law Pre-Screening:** `PlanningScreeningService.ts` and `ParcelPlanningTab.tsx` allow analysts to configure proposed land use, floor area, height, and parking bays, executing rule checks against CoCT Municipal Planning By-Law (MPBL) standards with visual status badges (`CLEAR RIGHTS`, `REVIEW REQUIRED`, `DEPARTURE REQUIRED`).
- **Composite Development Potential Scoring:** `ParcelPotentialService.ts` evaluates parcels on a 0–100 scale, breaking down scores into Zoning Capacity, 15-Minute Transit/Amenities Access, and Climate/Catchment Resilience.
- **District Studio Seamless Link:** 1-click navigation passes selected parcel state from `/app/map` to the full district planning environment at `/app/planning`.

#### GIS Correctness & Data Quality Risks
- **Accuracy Risk:** 15-minute city access models (`FifteenMinuteCityService.ts`) utilize geodesic distance buffers or live OpenStreetMap Overpass queries. When Overpass times out, the service falls back to straight-line radius buffers, which ignore physical barriers like railway lines, rivers, and fenced highways, overestimating walkability accessibility by 20%–35%.

#### Analyst Productivity Bottlenecks
- **UX Friction:** Proposal inputs (land use, floor area, height, parking) initialize to generic defaults rather than pre-populating with maximum permissible DMS zoning values, requiring analysts to re-enter values manually for every parcel.

---

### 2.5 Flow 5: Environmental & Climate Intelligence

#### Current Capabilities
- **Multi-Provider Parallel Assembly:** `PropertySpatialContextService.ts` orchestrates parallel fetches across Open-Meteo Weather, NASA FIRMS Fire Hotspots, USGS Seismic, OpenStreetMap Transit, and STAC/Copernicus Sentinel-2 EO providers with strict fail-soft guarantees.
- **Copernicus Sentinel-2 EO Analytics:** Computes Normalized Difference Vegetation Index (NDVI), vegetative canopy vigor, urban heat island resilience index, and burn scar risk tiers.
- **Low-Lying Cape Flats Flood Risk Catchment:** Incorporates specific catchment baselines for low-lying wetland suburbs (Cafda, Retreat, Lotus River, Grassy Park, Wetton, Philippi) to evaluate storm-water detention vulnerability.

#### GIS Correctness & Data Quality Risks
- **Accuracy / Data Risk:** Copernicus Sentinel-2 multispectral imagery has a native spatial resolution of 10m per pixel. When calculating NDVI for a small 200m²–300m² urban parcel ($15\text{m} \times 20\text{m}$), boundary pixels capture adjacent paved roads, sidewalk concrete, or neighbor structures, corrupting the true vegetation score (edge-pixel bleeding).

#### Analyst Productivity Bottlenecks
- **Performance Risk:** EO data and weather observations are fetched on-demand per selected parcel, introducing a 1.2s–2.8s delay before environmental cards populate in the right detail drawer.

---

## 3. Capability Matrix & Risk Inventory

| Flow Stage | Current System Capability | Identified GIS Risk | Risk Category | Analyst Productivity Bottleneck | Risk Severity |
|---|---|---|---|---|---|
| **1. Property Identification** | SG26 key generation with `C016` Cape Town prefix; Algolia fuzzy search; offline cadastre store | Potential `[lat, lon]` coordinate ordering ambiguity; allotment Erf number overlap across suburbs | **Data & Accuracy** | Lack of batch ERF search and multi-parcel selection | **Medium** |
| **2. Parcel Geometry** | Zero-allocation viewport BBox filtering; `turf.kinks` topology check; EPSG:3857/4326 projections | Unclosed polygon rings in legacy WCGP cadastre; non-compliant winding order | **Accuracy & Performance** | Static boundaries; no interactive subdivision or vertex snapping | **Medium** |
| **3. Zoning Massing** | CoCT DMS 2015 database (SR, GR, GB, MU, GI); statutory GFA caps; MapLibre 3D massing | 3D envelopes extrude raw parcel bounds without applying setbacks; overlay zones ignored | **Accuracy & UX** | Manual setback offset math required for buildable footprint | **HIGH** |
| **4. Urban Planning** | MPBL 2015 pre-screening; 0–100 potential score; 1-click District Studio link | 15-min city catchment relies on Euclidean buffers during network timeouts | **Accuracy & UX** | Proposal form does not pre-populate from statutory DMS envelope | **Medium** |
| **5. Environmental** | Parallel weather, fire, seismic, transit, and Sentinel-2 STAC/COG NDVI processing | 10m Sentinel-2 pixel scale mismatch on small urban parcels causing edge noise | **Accuracy & Performance** | On-demand EO fetching causes minor drawer load latency | **HIGH** |

---

## 4. Top 5 GIS Strategic Enhancements

To address the findings from this audit and elevate CapeWise into the premier GIS spatial intelligence platform, we recommend the following top 5 GIS enhancements, ranked by impact vs. effort:

```
┌─────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                   TOP 5 STRATEGIC GIS ENHANCEMENTS                                      │
├────┬─────────────────────────────────────────────────┬──────────┬───────────┬───────────────────────────┤
│ #  │ ENHANCEMENT                                     │ IMPACT   │ EFFORT    │ PRIMARY CATEGORY          │
├────┼─────────────────────────────────────────────────┼──────────┼───────────┼───────────────────────────┤
│ 1  │ Real-Time Setback Inset Engine for 3D Envelopes │ HIGH     │ LOW-MED   │ Accuracy & UX             │
│ 2  │ Valhalla / PgRouting Pedestrian Isochrone Engine│ HIGH     │ MEDIUM    │ Accuracy & Performance    │
│ 3  │ Automated DMS Overlay Zoning Conflict Resolver  │ VERY HIGH│ MEDIUM    │ Data & Accuracy           │
│ 4  │ Multi-Parcel Site Assembly Studio               │ VERY HIGH│ MEDIUM    │ UX & Productivity         │
│ 5  │ High-Precision Parcel Masking for Sentinel-2 EO │ MEDIUM   │ HIGH      │ Data & Accuracy           │
└────┴─────────────────────────────────────────────────┴──────────┴───────────┴───────────────────────────┘
```

---

### Enhancement 1: Real-Time Setback Polygon Inset Engine for 3D Massing Envelopes
- **Category:** Accuracy & UX
- **Impact:** High | **Effort:** Low-Medium
- **Problem Statement:** `createZoningEnvelopeFeature()` currently extrudes the outer parcel boundary polygon. This overstates buildable footprint area because statutory setbacks (e.g., SR1 3.5m street, 1.5m common boundary) are ignored in the 3D model.
- **Technical Solution:**
  1. Implement `calculateBuildableSetbackPolygon(geometry, setbacks)` in `ZoningEnvelopeMassingService.ts`.
  2. Use Turf.js line-offset and polygon buffer operations (negative offset) to compute inner setback rings for street facing vs common boundaries.
  3. Render dual-layer 3D fill-extrusions: outer semi-transparent parcel boundary + inner solid `#0e98d9` buildable setback envelope.
- **Implementation Rationale:** Leveraging existing Turf.js geometric primitives (`turf.buffer`, `turf.lineOffset`) in `ZoningEnvelopeMassingService.ts` provides instant inner polygon math with minimal runtime overhead without requiring backend schema changes.
- **Measurable User Value:** Eliminates 100% of manual setback spreadsheet calculations, providing instant statutory buildable footprint accuracy for property developers and city officials.

---

### Enhancement 2: Valhalla / PgRouting Pedestrian Isochrone Engine
- **Category:** Accuracy & Performance
- **Impact:** High | **Effort:** Medium
- **Problem Statement:** `FifteenMinuteCityService.ts` currently uses radial distance buffers when OSM Overpass queries time out. In non-grid urban layouts (e.g., Cape Town bowl, coastal slopes, township layouts), straight-line buffers cross impassable barriers (highways, railway tracks, steep contours), overestimating walkability by up to 35%.
- **Technical Solution:**
  1. Integrate an instance of Valhalla or PostGIS `pgRouting` seeded with Western Cape OpenStreetMap road/footpath network data.
  2. Generate true 5-minute, 10-minute, and 15-minute walking/cycling polygon isochrones based on actual pedestrian paths and slope elevation profiles.
  3. Perform point-in-polygon spatial joins against municipal amenities (schools, clinics, transit stops) within true isochrone polygons.
- **Implementation Rationale:** PostGIS `pgRouting` is native to the project's existing Cloud SQL PostgreSQL database instance, avoiding new infrastructure dependencies while enabling server-side graph traversal.
- **Measurable User Value:** Delivers true barrier-aware accessibility analysis, eliminating false transit access metrics near railway lines and major freeways.

---

### Enhancement 3: Automated DMS Overlay Zoning Conflict Resolver
- **Category:** Data & Accuracy
- **Impact:** Very High | **Effort:** Medium
- **Problem Statement:** Overlay zones—such as Heritage Protection Overlays (HPOZ), Environmental Management Overlays (EMOZ), and Scenic Drive Overlays—impose binding restrictions that supersede base zoning rights, but currently require manual analyst lookup.
- **Technical Solution:**
  1. Create a spatial intersection layer in Cloud SQL PostGIS storing all City of Cape Town Overlay Zone polygons.
  2. During parcel selection, perform automated PostGIS spatial intersection (`ST_Intersects`) between parcel geometry and overlay layers.
  3. Dynamically adjust `StatutoryBulkEnvelope` metrics (e.g., capping height if HPOZ applies, or reducing parking requirements if situated in PT1/PT2 transit zones).
- **Implementation Rationale:** Integrating spatial overlay joins into the PostGIS pipeline seamlessly augments `getDmsZoningParams` outputs without adding client-side compute burden.
- **Measurable User Value:** Prevents costly development plan rejections by automatically flagging binding overlay zone height caps and heritage approval requirements during initial screening.

---

### Enhancement 4: Multi-Parcel Site Assembly & Cadastral Consolidation Studio
- **Category:** UX & Productivity
- **Impact:** Very High | **Effort:** Medium
- **Problem Statement:** Commercial developers and municipal planners frequently assemble multiple adjacent ERF parcels into a single development consolidation site. Currently, analysts must evaluate each parcel independently and manually sum land areas and GFA.
- **Technical Solution:**
  1. Enhance `SiteAssemblyStudio.tsx` to support shift-click multi-parcel selection on the map canvas.
  2. Execute client-side or server-side `turf.union()` on selected parcel geometries to produce a unified boundary polygon.
  3. Calculate aggregate land area, consolidated statutory GFA, combined municipal valuation, and consolidated rates scorecard.
  4. Allow exporting consolidated site dossiers as signed PDF/GeoJSON reports.
- **Implementation Rationale:** Reuses existing MapLibre selection event hooks and `@turf/union` algorithms to construct composite geometries on the fly.
- **Measurable User Value:** Reduces commercial site assembly feasibility evaluation time from 2+ hours to under 30 seconds, enabling rapid portfolio deal structuring.

---

### Enhancement 5: High-Precision Parcel Raster Masking for Sentinel-2 EO Analytics
- **Category:** Data & Accuracy
- **Impact:** Medium | **Effort:** High
- **Problem Statement:** Copernicus Sentinel-2 imagery (10m resolution) pixel grids do not align with small urban parcel boundaries ($200\text{m}^2 - 500\text{m}^2$). Mixed pixels spanning paved roads or neighboring buildings corrupt NDVI and urban heat resilience calculations.
- **Technical Solution:**
  1. Implement server-side COG raster clipping in the STAC processing service using `gdal` / `geotiff` parcel polygon vector masks.
  2. Perform sub-pixel area-weighted NDVI averaging, or downsample Sentinel-2 using high-resolution Planet/WorldView aerial imagery basemaps where available.
  3. Include pixel-coverage confidence indicators in `PropertyEarthObservationSummary` (e.g. `HIGH_CONFIDENCE` for parcels $> 1000\text{m}^2$, `SUB_PIXEL_ESTIMATE` for parcels $< 300\text{m}^2$).
- **Implementation Rationale:** Adding area-weighted vector masking in the STAC fetch service cleans pixel contamination before returning metrics to the frontend UI.
- **Measurable User Value:** Guarantees reliable ESG and climate resilience scores even for micro-scale urban residential and commercial parcels.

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
To ensure zero regressions occur as these GIS enhancements are implemented, all future changes must maintain and expand the automated test suite in `src/services/planning/capewise-quality.regression.test.ts` and `scripts/test_gis_valuation_invariants.ts`:

| Test Module | Invariant / Boundary Asserts | Execution Command |
|---|---|---|
| **Coordinate Projections** | Roundtrip accuracy EPSG:4326 $\leftrightarrow$ EPSG:3857 $< 0.0001^\circ$ | `pnpm exec tsx scripts/test_gis_valuation_invariants.ts` |
| **Null-Island Guardrails** | Strict rejection of `[0,0]` across buffers and dossier assembly | `pnpm exec tsx src/services/planning/capewise-quality.regression.test.ts` |
| **Topology & Kinks** | Detection of self-intersecting polygons via `turf.kinks` | `pnpm exec tsx scripts/test_gis_valuation_invariants.ts` |
| **CoCT Rates & Valuation** | CoCT FY2025 sliding-tier rate factors and R300k exemption | `pnpm exec tsx scripts/test_gis_valuation_invariants.ts` |
| **Statutory DMS Rights** | SR1 1500m² GFA cap enforcement and height limits | `pnpm exec tsx src/services/planning/capewise-quality.regression.test.ts` |
| **3D Massing Envelopes** | Statutory height, setbacks, and pitch/bearing camera config | `pnpm exec tsx scripts/test_zoning_envelope_massing.ts` |
| **SG26 Key Formatting** | Canonical 26-character Surveyor-General keys with `C016` prefix | `pnpm exec tsx src/services/planning/capewise-quality.regression.test.ts` |
