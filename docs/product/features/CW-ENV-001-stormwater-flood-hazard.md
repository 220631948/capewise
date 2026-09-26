<!--
 * ============================================================
 * FILE: docs/product/features/CW-ENV-001-stormwater-flood-hazard.md
 * PURPOSE:
 *   Technical specification for Cape Town Stormwater, Hydrology, and Flood
 *   Hazard spatial risk assessment engine.
 *
 * RESPONSIBILITIES:
 *   - Document CoCT 1:50 and 1:100 year flood line spatial intersections.
 *   - Detail environmental vulnerability scoring, wetlands, and coastal surge.
 *   - Map EnvironmentTab and SpatialHazardService architecture.
 *
 * ARCHITECTURE ROLE:
 *   Canonical product specification governing the ENVIRONMENT stage in the
 *   CapeWise decision chain (PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT).
 *
 * KEY ELEMENTS:
 *   - Hydrological vector layer intersection algorithms
 *   - Flood hazard risk index scoring (Low, Moderate, High, Severe)
 *   - EnvironmentTab drawer UI breakdown and visual indicators
 *
 * DEPENDENCIES:
 *   - src/services/analysis/SpatialHazardService.ts
 *   - src/services/spatial/SpatialContextEngine.ts
 *   - src/components/map/drawer/EnvironmentTab.tsx
 *
 * CHANGE NOTES:
 *   - 2026-09-21: Initialized specification from production codebase.
 *
 * AI AGENT NOTES:
 *   - Spatial intersections must be evaluated in WGS84 (EPSG:4326).
 * ============================================================
 -->

---
id: CW-ENV-001
title: Stormwater, Hydrology & Flood Hazard Spatial Risk Intelligence
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Environmental Intelligence Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-ENV-001: Stormwater, Hydrology & Flood Hazard Spatial Risk Intelligence

## Summary

Spatial environmental risk engine that evaluates property exposure to stormwater runoff, City of Cape Town 1:50 and 1:100-year flood lines, natural wetlands, river corridors, and coastal storm surge zones.

## User and Problem

- **Target User**: Property Developers, Insurance Underwriters, Environmental Consultants, Municipal Engineers.
- **Job to be Done**: Screen land parcels for acute flood risk, watercourse buffers, and stormwater servitude obligations before land purchase or development application.
- **Current Problem**: Environmental layers are dispersed across multiple municipal portals, requiring manual GIS overlay analysis to establish flood line proximity.
- **Current Workaround**: Submitting formal information requests to the CoCT Catchment, Stormwater and River Management branch.

## Decision-Chain Alignment

Anchors the **ENVIRONMENT** stage in the canonical chain:
`PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT -> ANALYSIS -> EVIDENCE -> DECISION`.

## Current Implementation

- **Core Services**:
  - `src/services/analysis/SpatialHazardService.ts`: Vector intersection with flood lines, catchment buffers, and wetland boundaries.
  - `src/services/spatial/SpatialContextEngine.ts`: Automated environmental screening dossier generator.
- **UI Components**:
  - `src/components/map/drawer/EnvironmentTab.tsx`: Environmental risk summary cards, proximity to watercourses, and flood zone indicators.
  - `src/components/map/layers/LayerToggleRail.tsx`: Hydrology, flood lines, and biodiversity network toggle switches.
- **GIS Layers**:
  - `coct_flood_lines_100yr`: 1:100-year statutory flood plain boundaries.
  - `coct_wetlands_delineation`: NFEPA and municipal wetlands.
  - `coct_catchments`: Primary river catchments and stormwater management basins.

## Risk Assessment Matrix

| Risk Tier | Condition | Advisory Recommendation |
| :--- | :--- | :--- |
| **Low** | Parcel > 100m from delineated 1:100yr flood line | Standard stormwater management plan required |
| **Moderate** | Parcel within 32m to 100m of watercourse or wetland | Site-specific freshwater ecological screening advised |
| **High** | Parcel partially within 1:50yr or 1:100yr flood line | Flood line survey and finished floor level (FFL) certification mandatory |
| **Critical** | Parcel within core floodway or protected wetland | Building restriction area; development strictly curtailed under NEMA |

## Requirements

- **Coordinate System**: All boundary intersections must calculate against WGS84 (`[longitude, latitude]`) geometries.
- **Zero-Allocation Screening**: Viewport bounding box filtering must avoid unnecessary polygon allocations on pan/zoom.
- **Statutory Notice**: Must include standard environmental advisory disclaimer regarding NEMA Section 24 requirements.
