<!--
FILE: docs/plans/migration/acceptance-criteria.md
PURPOSE: Phase-level acceptance criteria and Definitions of Done (DoD)
         for the geospatial intelligence and Earth Observation migration.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created phase-level acceptance criteria and quality gates.
-->

# Phase-Level Acceptance Criteria & Definitions of Done

This document establishes the measurable acceptance criteria, verification commands, and Definition of Done (DoD) for each phase of the CapeWise geospatial intelligence and Earth Observation roadmap.

---

## 1. Universal Definition of Done (DoD)

Before any PBI or phase can be considered complete:
1. **Mathematical & Spatial Accuracy:** All geometries strictly conform to EPSG:4326 `[longitude, latitude]`. Calculations (isochrones, vegetation indices, fire distances) match baseline test oracles.
2. **Statutory Integrity:** All statutory property rates delegate strictly to `coctFY2025()`. Development Management Scheme 2015 zoning rules are preserved.
3. **Security & Privacy:** PII scrubbing (`scrubParcelData()`) is verified. Zero personal contact information or unredacted faces are committed or stored.
4. **Governance & Marker Containment:** `npm run governance:gate -- --dir .` passes with zero internal governance leaks in user-visible copy.
5. **Quality Gates:** `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`, and `npm run docs:links` pass with zero errors.

---

## 2. Phase-by-Phase Acceptance Criteria

### Phase 1: Serverless Cadastre (PMTiles) — `PBI-051`
- **AC-1.1:** CoCT cadastre `.pmtiles` archive generated containing 850k+ parcel features with zoning, erf number, and SG26 attributes.
- **AC-1.2:** Client browser decodes and renders vector tiles via HTTP range requests on Azure Blob Storage with `< 50ms` average response time.
- **AC-1.3:** PostgreSQL server connections during parcel map panning remain at baseline (zero SQL queries triggered for tile rendering).

### Phase 2: Environmental & 15-Minute City Analytics — `PBI-052`..`054`
- **AC-2.1:** NASA FIRMS API ingestion fetches active wildfire detections across the Western Cape every 60 minutes and computes geodesic parcel buffer distances.
- **AC-2.2:** `pgRouting` computes 5, 10, and 15-minute multi-modal travel isochrone polygons in `< 250ms` from any parcel centroid.
- **AC-2.3:** TiTiler STAC endpoint generates on-the-fly Sentinel-2 NDVI and Landsat Urban Heat Island PNG tiles with `< 250ms` cached tile latency.

### Phase 3: Live Incident Rail & 3D Digital Twin — `PBI-055`..`057`
- **AC-3.1:** Municipal alerts (power outages, water pipe bursts, road closures) stream in real time to the frontend intelligence rail via Server-Sent Events (SSE).
- **AC-3.2:** CesiumJS 3D digital twin viewport renders building massing with true solar azimuth shadows over Copernicus DEM terrain.
- **AC-3.3:** CesiumJS bundle is strictly code-split via `React.lazy()` and does not inflate the core 2D `MapPage` bundle.

### Phase 4: Field Survey Ingestion & External GIS Bridges — `PBI-058`..`059`
- **AC-4.1:** Field observation API parses QField survey GeoJSON packages, validates SHA-256 photo digests, and attaches verified notes to property dossiers.
- **AC-4.2:** GISCARTA WMS/XYZ layers render seamlessly in MapLibre GL with graceful error fallback on provider timeout.

### Phase 5: Production Hardening & Release — `PBI-060`
- **AC-5.1:** 100% of automated unit, integration, and contract tests pass in CI.
- **AC-5.2:** Security scan (`npm run security:gate` and `npm run security:scan`) passes with zero leaks or vulnerabilities.
