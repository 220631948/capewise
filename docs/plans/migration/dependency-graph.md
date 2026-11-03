<!--
FILE: docs/plans/migration/dependency-graph.md
PURPOSE: Dependency topology graph and prerequisite relationships across PBIs 051-060.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created dependency graph for urban intelligence and geospatial PBIs.
-->

# Dependency Graph & Prerequisite Matrix

This document defines the strict execution dependency relationships across Product Backlog Items `PBI-051` through `PBI-060`.

---

## 1. Dependency Topology Graph

```mermaid
flowchart TD
    PBI051["PBI-051: PMTiles Cadastral Vector Tiling"] --> PBI052["PBI-052: Wildfire & Fynbos Risk Engine"]
    PBI051 --> PBI053["PBI-053: pgRouting 15-Min Accessibility Engine"]
    PBI051 --> PBI054["PBI-054: Sentinel-2 & STAC Dynamic Raster Engine"]

    PBI052 --> PBI055["PBI-055: Real-Time Urban Incident & Alert Rail"]
    PBI054 --> PBI055

    PBI051 --> PBI056["PBI-056: CesiumJS 3D Digital Twin Viewport"]
    PBI051 --> PBI057["PBI-057: Martin Dynamic Opportunity MVT Server"]

    PBI055 --> PBI058["PBI-058: QField Mobile Field Inspection Sync"]
    PBI051 --> PBI059["PBI-059: GISCARTA External Tile Gateway"]

    PBI052 --> PBI060["PBI-060: Geospatial Intelligence Production Hardening"]
    PBI053 --> PBI060
    PBI054 --> PBI060
    PBI055 --> PBI060
    PBI056 --> PBI060
    PBI057 --> PBI060
    PBI058 --> PBI060
    PBI059 --> PBI060
```

---

## 2. Prerequisite Enforcement Matrix

| PBI ID | Title | Hard Prerequisites | Shared Modules Affected | Risk of Parallel Drift |
|---|---|---|---|---|
| **PBI-051** | Serverless Cadastre (PMTiles) | Existing CoCT Cadastre Ingestion | `src/pages/app/MapPage.tsx`, `Azure Blob` | Low (Foundation enabler) |
| **PBI-052** | Wildfire Exposure Engine | `PBI-051` | `src/services/environmental/`, `NASA FIRMS API` | Low (Isolated service) |
| **PBI-053** | 15-Minute City (pgRouting) | `PBI-051`, PostgreSQL pgRouting | `src/services/spatial/`, `PostgreSQL schema` | Medium (Requires pgRouting extension) |
| **PBI-054** | Sentinel-2 STAC Raster | `PBI-051`, TiTiler Container | `server.ts`, `MapPage.tsx` | Low (Stateless raster proxy) |
| **PBI-055** | Real-Time Urban Incident Rail | `PBI-052`, `PBI-054` | `src/components/intelligence/`, `server.ts` | Medium (SSE event stream integration) |
| **PBI-056** | CesiumJS 3D Digital Twin | `PBI-051`, 3D Tiles Asset | `src/pages/app/CesiumTwinPage.tsx` | Medium (Route-level lazy load required) |
| **PBI-057** | Martin Dynamic Opportunity MVT | `PBI-051`, PostGIS indexes | `server.ts`, `Martin config` | Low (External MVT proxy) |
| **PBI-058** | QField Field Inspection Sync | `PBI-055`, Azure Blob | `src/services/field/`, `server.ts` | Low (Isolated ingestion API) |
| **PBI-059** | GISCARTA External Bridge | `PBI-051` | `src/components/map/LayerManager.tsx` | Low (Client-side layer adapter) |
| **PBI-060** | Production Hardening | `PBI-051`..`PBI-059` | Entire intelligence suite | High (Full integration gate) |
