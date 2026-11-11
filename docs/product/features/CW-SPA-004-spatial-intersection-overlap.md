<!--
FILE: docs/product/features/CW-SPA-004-spatial-intersection-overlap.md
PURPOSE: Product feature definition (CW-*).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
id: CW-SPA-004
title: Spatial Layer Intersection & Boundary Overlap Analysis
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: IMPROVE
owner: GIS Systems Architect
confidence: HIGH
last_verified: 2026-09-22
---

# CW-SPA-004: Spatial Layer Intersection & Boundary Overlap Analysis

## Summary

Computes exact geometric intersection and percentage overlap between a target property site and statutory spatial overlays (flood hazard zones, environmental conservation corridors, heritage protection overlay zones), validating topology and enforcing EPSG:4326 coordinate integrity.

## User and Problem

- **Target User**: Urban Planner, Environmental Consultant, Due Diligence Lead.
- **Job to be Done**: Determine the exact area and proportion of a parcel affected by environmental hazards or planning restriction overlays.
- **Current Problem**: Users had to visually estimate constraint boundaries or rely on coarse proximity buffers without exact area quantifications.
- **Current Workaround**: Exporting coordinates to external desktop GIS (QGIS/ArcGIS) to run manual geometric clips.

## Decision-Chain Alignment

Supports `PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT -> ANALYSIS -> EVIDENCE -> DECISION`.
Directly feeds the `ANALYSIS` and `EVIDENCE` stages by turning raw spatial vector intersections into quantified, defensible metrics (e.g., "14.2% (340 m²) of Erf 1234 intersects 1:50 year flood plain").

## Current Implementation

- **Entry Points**: MapPage spatial analysis tools, RightDetailDrawer statutory summary, `IntersectionResultsPanel.tsx`.
- **Components**: `src/utils/spatialFilter.ts` (`computeOverlapPercent`), `src/components/map/intersection/IntersectionResultsPanel.tsx`.
- **Services & Tools**: Turf.js (`intersect`, `area`, `featureCollection`, `kinks`), `src/agent-core/tools/spatialIntersection.ts`.
- **Coordinates & CRS**: EPSG:4326 `[longitude, latitude]` with strict Null-Island `[0,0]` guardrails and bounds checks (`[-180, 180]`, `[-90, 90]`).
- **Topology Guards**: Pre-flight validation with `turfKinks` rejecting self-intersecting rings.

## Evidence

- `src/utils/spatialFilter.ts`: `computeOverlapPercent` implementation with topology validation and EPSG:4326 guards.
- Commit `7f84c88`: `feat(spatial): CW-SPA-004 - computeOverlapPercent with Turf, topology guards, EPSG:4326 Null-Island validation`.
- Commit `1484cbe`: `feat(decision): CW-SPA-004 overlap badge + CW-DEC-003 scenario weighting MVP`.

## Current Behavior

1. User selects a parcel or draws a polygon.
2. An overlay layer (e.g. flood plain or conservation area) is intersected against the site polygon.
3. If valid, returns `OverlapResult`: `{ percent, areaSiteSqm, areaIntersectSqm, hasOverlap }`.
4. If coordinates are out of bounds or Null-Island, throws `SpatialBoundaryFailure`.
5. If rings self-intersect, throws `TopologyFailure` prompting polygon simplification.

## Acceptance Criteria

- Computes site area in square metres (EPSG:4326 geodesic area via Turf).
- Returns 0% when polygons are disjoint without throwing errors.
- Correctly clips multi-polygon geometries.
- Rejects coordinates outside legitimate South African bounding envelope or Null-Island `[0,0]`.
