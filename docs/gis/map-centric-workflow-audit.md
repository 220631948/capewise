# CapeWise GIS Map-Centric Workflow Audit & Strategic Roadmap

**Audit Date:** September 15, 2026
**System Scope:** CapeWise Urban Property Intelligence Platform (City of Cape Town)
**Evaluated Flow:** Property → Parcel → Zoning → Planning → Environmental Intelligence

---

## 1. Map-Centric Workflow Pipeline Evaluation

The CapeWise map-centric workflow serves municipal analysts, urban planners, valuation appeal specialists, and property developers. The flow connects five distinct spatial intelligence tiers:

```
[1. Property Search/Selection] ➔ [2. Cadastral Parcel Geometry] ➔ [3. Statutory Zoning & Massing] ➔ [4. Planning & Spatial Analytics] ➔ [5. Environmental & EO Intelligence]
```

### Tier 1: Property Identification & OmniSearch
* **Current Implementation:** OmniSearch palette (`OmniSearchPalette.tsx`), Algolia search, and reverse geocoding via OpenCage/Google/Nominatim.
* **Audit Finding:** High responsiveness, but location selection occasionally resolves point-only coordinates without immediately binding to the underlying cadastral parcel polygon when searching by street address rather than ERF number.

### Tier 2: Cadastral Parcel Geometry & Cadastre Hydration
* **Current Implementation:** WCGP Cadastre, CoCT Land Parcels layer via ArcGIS FeatureServer, and local offline cadastre hydration worker (`cadastreHydrationWorker.ts`).
* **Audit Finding:** Strong rendering performance. However, coordinate transformations rely primarily on spherical Web Mercator / WGS84 planar approximations, which introduce scale distortion (~15-20% area variance) at Cape Town latitudes (-33.9° S) when calculating large parcel extents or buffer envelopes without projected coordinate system correction (UTM Zone 34S / EPSG:32734 or Lo19 Hartebeesthoek94).

### Tier 3: Statutory Zoning & 3D Building Envelope Massing
* **Current Implementation:** CoCT DMS Zoning Scheme lookup (`zoningLookup.ts`), 3D fill-extrusion massing (`ZoningEnvelopeMassingService.ts`), and MPRA rates scorecard.
* **Audit Finding:** Excellent integration of CoCT FY2025/2026 municipal valuation bands. The 3D envelope massing provides immediate visual feedback on floor factor (FAR) and height limits.

### Tier 4: Planning & Spatial Analytics
* **Current Implementation:** 15-Minute City walkability isochrones, 1:100 year floodline overlays, service request (C3) maintenance hotspots, parametric Turf buffers (`useParametricBuffer.ts`), and true geometry intersection (`spatialAnalysisBus.ts`).
* **Audit Finding:** Robust spatial query bus. Isochrones are suburb-scoped or parcel-scoped, protecting client performance. However, multi-criteria site suitability screening requires manual switching between drawers rather than unified multi-layer spatial query overlays.

### Tier 5: Environmental & Earth Observation Intelligence
* **Current Implementation:** Copernicus Sentinel-2 STAC (NDVI, urban heat island, canopy health), NASA FIRMS wildfire risk, USGS seismic history, and Open-Meteo weather integration (`PropertySpatialContextService.ts`).
* **Audit Finding:** Industry-leading multi-source environmental synthesis. Seamless fail-soft behavior ensures external provider downtime never crashes client parcel drawers.

---

## 2. Missing Spatial Capabilities

1. **Geodesic & Local Projected Spatial Computation (UTM 34S / Hartebeesthoek94 Lo19):**
   * *Gap:* Turf.js operations default to spherical earth approximation or planar EPSG:4326 degrees, causing distance and area deviations compared to official surveyor-general South African cadastral measurements (Lo19 / EPSG:2048 / EPSG:32734).
2. **CAD & GIS Multi-Format Data Interchange (KML/KMZ, GeoJSON with Metadata):**
   * *Gap:* While GeoJSON export exists, property exports lack full KML/KMZ styling and statutory metadata headers required by external municipal engineering and CAD tools (AutoCAD / QGIS).
3. **Multi-Parcel Automated Site Assembly & Sub-Division Geometry Analysis:**
   * *Gap:* Site assembly supports combining parcel cards, but lacks automated boundary setback merging, common edge removal, and road reserve buffer subtraction.
4. **Spatial Change Detection & Multi-Temporal Cadastral Snapshotting:**
   * *Gap:* Time-series slider allows historical satellite/urban layer toggling, but lacks vector boundary delta highlight (e.g. comparing 2022 vs 2026 parcel consolidations).
5. **Interactive Land Use Rights & Departure Clearance Calculator:**
   * *Gap:* Zoning parameters are static lookups; analysts cannot model conditional use departures or parking bay relaxation formulas dynamically on the canvas.

---

## 3. GIS Correctness & Technical Issues

* **Projection Invariants & Area Calculations:**
  * *Issue:* Calculating parcel extent (`m²`) via planar coordinates at latitude -33.9° S without geodesic or equal-area reprojection introduces minor precision loss.
* **Spatial Intersection Topology Edge Cases:**
  * *Issue:* Complex self-intersecting polygon drawings or corrupt multipolygon geometries from external imported SHP/KML files can cause Turf boolean operations to throw uncaught exceptions unless wrapped in topology repair guardrails (`kinks` / `cleanCoords`).
* **Coordinate Ordering Standardisation:**
  * *Issue:* Inconsistent `[lat, lng]` vs `[lng, lat]` representations in external API payloads (e.g. reverse geocoders vs GeoJSON specifications) require strict normalization at system boundaries.

---

## 4. Data Quality Risks

1. **ArcGIS FeatureServer Rate Limits & Gateway Timeouts:**
   * *Risk:* Relying on live City of Cape Town ArcGIS endpoints during peak municipal hours can lead to HTTP 504 / 429 errors.
   * *Mitigation:* Hybrid PMTiles / vector tile caching on Azure Storage Blob with offline local cadastre fallbacks.
2. **OpenStreetMap Transit Data Freshness:**
   * *Risk:* Transport stop locations and route schedules in OSM can be stale or incomplete in peri-urban areas.
3. **Valuation Roll Synchronization Skew:**
   * *Risk:* Municipal valuation roll update cycles (GV2022 vs GV2025) may lag spatial boundary changes from sub-divisions.

---

## 5. Analyst Productivity Bottlenecks

* **Multi-Step Context Switching:** Analysts must toggle between the Map canvas, Property Intelligence Drawer, Suitability Studio, and Valuation Appeal Studio separately.
* **Export Workflows:** Exporting property site dossiers required multiple steps to include environmental, transport, and statutory zoning metadata in exported spatial files.

---

## 6. Top 5 Recommended GIS Enhancements

| Priority | Enhancement Name | Category | Value Proposition & Impact |
| :--- | :--- | :--- | :--- |
| **#1** | **Vincenty Geodesic Precision Engine (EPSG:4326 / UTM 34S)** | GIS Correctness | Eliminates planar area and distance scale distortion at Cape Town latitudes (-33.9° S), delivering sub-meter cadastral measurement accuracy across all buffer and range tools. |
| **#2** | **Enriched Statutory KML/KMZ & GeoJSON Spatial Export** | Data Interchange | Injects statutory valuation roll numbers, zoning codes, rates calculations, and spatial provenance headers into exported spatial geometries for seamless QGIS/AutoCAD integration. |
| **#3** | **Automated Cadastral Topology Repair Guardrails** | Spatial Robustness | Automatically detects, cleans (`cleanCoords`), and fixes self-intersecting polygon rings (`kinks`) on user drawings and imported shapefiles before spatial buffer/intersection processing. |
| **#4** | **Unified Multi-Criteria Suitability Overlay Engine** | Analyst Productivity | Combines zoning allowances, transit scores, flood hazard buffers, and NDVI canopy indices into a single interactive map canvas heatmap slider for rapid site selection. |
| **#5** | **Multi-Parcel Boundary Setback & Assembly Geometry Merging** | Spatial Modeling | Automates true polygon union (`turf.union`), internal boundary removal, and statutory setback line generation for multi-parcel site assembly scenarios. |

---
