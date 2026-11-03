<!--
FILE: docs/plans/migration/integration-roadmap.md
PURPOSE: Phased implementation roadmap for integrating open-source GEOINT,
         OSINT, Earth Observation, and cloud-native tiling into CapeWise.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created 6-phase integration roadmap.
-->

# CapeWise Geospatial Intelligence Integration Roadmap

This roadmap defines the six sequential, risk-controlled phases for integrating cloud-native geospatial vector tiling, Earth Observation STAC pipelines, urban incident monitoring, and 3D digital twins into CapeWise.

---

## 1. Roadmap Phase Structure

```mermaid
flowchart TD
    P0["Phase 0: Research & Architectural Governance Baseline"]
    --> P1["Phase 1: Serverless Cadastral Vector Tiling (PMTiles)"]

    P1 --> P2["Phase 2: Environmental Exposure & Network Analytics"]
    P2 --> P3["Phase 3: Real-Time Urban Incidents & 3D Twin Viewport"]
    P3 --> P4["Phase 4: Field Survey Ingestion & External GIS Bridges"]
    P4 --> P5["Phase 5: Production Hardening, Security Audit & Scaling"]
```

---

## 2. Phase-by-Phase Deliverables & Milestones

### Phase 0: Research, Decisions & Governance Baseline (Current Completed State)
- **Objective:** Complete open-source tool evaluations, South African data directory, licensing review, and ADR specifications.
- **Key Deliverables:** Research Catalog, `ADR-0028`, `ADR-0029`, Target Intelligence Architecture, and PRAR-X Backlog.
- **Approval Gate:** Architecture and Governance review by Principal Architect.

### Phase 1: Serverless Cadastral Vector Tiling (`PBI-051`)
- **Objective:** Eliminate PostGIS vector tile query bottlenecks across 850k+ parcels using PMTiles on Azure Blob.
- **Key Deliverables:** Offline cadastre tile packing script (`scripts/tiles/build-coct-pmtiles.ts`), client PMTiles protocol integration in MapLibre GL, and sub-15ms parcel render benchmarks.
- **Quality Gate:** `100%` parcel coverage, zero database load during tile requests, Lighthouse Performance `>= 90`.

### Phase 2: Environmental Risk & 15-Minute City Analytics (`PBI-052`, `PBI-053`, `PBI-054`)
- **Objective:** Implement wildfire exposure scoring, NASA FIRMS active fire proximity, pgRouting travel isochrones, and Sentinel-2 NDVI greenery index.
- **Key Deliverables:** `EnvironmentalRiskService.ts`, `IsochroneRoutingService.ts`, TiTiler STAC proxy endpoint, and Due Diligence Dossier ESG section.
- **Quality Gate:** Sub-250ms isochrone generation, mathematical unit test coverage, and strict EPSG:4326 geometry validation.

### Phase 3: Real-Time Urban Incidents & 3D Digital Twin (`PBI-055`, `PBI-056`, `PBI-057`)
- **Objective:** Launch real-time municipal alert tracking (power/water/roads) and CesiumJS 3D building massing shadow simulator.
- **Key Deliverables:** `UrbanIncidentService.ts` (SSE stream), CesiumJS 3D digital twin viewport component, and Martin dynamic MVT tile server.
- **Quality Gate:** Zero PII leakage in incident feeds, accurate solar shadow projection, and route-level lazy loading.

### Phase 4: Field Observation Sync & External GIS Bridges (`PBI-058`, `PBI-059`)
- **Objective:** Provide QField mobile offline observation ingestion and GISCARTA read-only external tile publishing gateway.
- **Key Deliverables:** `FieldObservationService.ts` (photo hash verification), GISCARTA WMS/XYZ layer config schema, and fallback handlers.
- **Quality Gate:** Cryptographic observation hash verification, zero data leakage to external SaaS.

### Phase 5: Production Hardening, Security Audit & Scaling (`PBI-060`)
- **Objective:** End-to-end load testing, security pen-testing, POPIA audit verification, and multi-tenant billing entitlement gates.
- **Key Deliverables:** Complete regression test suites, automated CI pipeline checks, and production release notes.
- **Quality Gate:** `100%` gate pass rate (`npm run test:quality`, `security:scan`, `governance:gate`).
