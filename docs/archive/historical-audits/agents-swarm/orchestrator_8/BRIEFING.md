<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator_8/BRIEFING.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Orchestrator 8 Briefing — Sentinel-2 Earth Observation & Environmental Intelligence

## Project Overview
CapeWise Enterprise GIS is being enhanced with Sentinel-2 Earth Observation (EO) and environmental intelligence capabilities for parcel-level vegetation health (NDVI), urban heat resilience, and burn scar risk across the Western Cape and City of Cape Town.

## Requirements Breakdown

### R1. Sentinel-2 STAC Earth Observation Provider
- Implement a geospatial data provider querying public Cloud STAC APIs (Element84 Earth Search / AWS Sentinel-2 L2A).
- Discover and retrieve recent multispectral scene metadata and reflectance assets for any queried bounding box or parcel buffer in CoCT and Western Cape.
- Provide comprehensive band URLs (B04 Red, B08 NIR, visual RGB, SCL scene classification) and cloud metadata.

### R2. Parcel Environmental Indices & Cloud-Cover Fallback
- Compute parcel-level NDVI: $(NIR - RED) / (NIR + RED)$ and canopy health ratings:
  - Dense green canopy / high vigor: $> 0.5$
  - Moderate / mixed vegetation: $0.3 - 0.5$
  - Sparse urban / degraded vegetation: $0.1 - 0.3$
  - Bare soil, impervious surfaces, water, burn scar: $< 0.1$ (bare soil/water $< 0$)
- Calculate canopy health rating, urban heat resilience index, and burn scar risk tier.
- When recent satellite scenes exceed 15% cloud cover, automatically fall back to the most recent clear acquisition within the past 90 days.
- Tag results with acquisition date and data lifecycle state (`LIVE`, `RECENT`, `STALE`, `CACHED`, `UNAVAILABLE`).

### R3. Property Dossier & Right Detail Drawer Integration
- Expose Earth Observation analysis through backend context endpoints:
  - `/api/context/earth-observation` (GET and POST support with coordinates/bbox/buffer)
  - Integration within `PropertySpatialContextService` (property dossier assembly)
- Render an interactive Earth Observation summary card inside `RightDetailDrawer` (environmental context, NDVI score badge, canopy gauge, cloud status, fallback notice, imagery thumbnail/link).
- Update `DataAttributionModal` with statutory Copernicus/ESA/STAC attribution:
  - Copernicus Sentinel-2 (ESA) open data license (Free, full and open access).
  - STAC metadata courtesy of Element84 Earth Search / AWS Public Dataset Program.

### R4. Performance & Spatial Safety Invariants
- Route all STAC queries through centralized `DataGovernor`:
  - Enforce in-flight request coalescing (multiple concurrent queries coalesce to 1 upstream fetch).
  - LRU caching with appropriate TTL (e.g., 2 hours TTL, 24 hours stale grace).
  - Spatial grid snapping ($0.01^\circ \approx 1.1\text{ km}$).
  - Enforce WGS84 EPSG:4326 coordinate invariants ($[-180, 180]$ longitude, $[-90, 90]$ latitude, finite numbers).
  - Strictly reject Null-Island $[0,0]$ coordinates with structured exceptions (`SpatialThresholdFailure` / `SpatialBoundaryFailure`).

## Acceptance Criteria
- [ ] Automated test suite in `scripts/test_earth_observation_provider.ts` passes 100% with zero failures.
- [ ] Validates NDVI calculation mathematical accuracy across test scenarios (dense green canopy > 0.5, sparse urban 0.1–0.3, bare soil/water < 0).
- [ ] Strictly rejects Null-Island [0,0], NaN, and out-of-bounds coordinates with structured exceptions.
- [ ] Demonstrates in-flight request coalescing (multiple concurrent queries for the same spatial grid bucket trigger exactly one upstream STAC fetch).
- [ ] Demonstrates cloud cover fail-soft fallback to the nearest clear scene within 90 days.
- [ ] `npx tsc --noEmit` exits with 0 errors.
- [ ] `npx eslint --quiet "src/"` exits with 0 errors.
- [ ] `npm run build` compiles both the Vite client bundle and the Express server cleanly.
- [ ] All source files contain the required `FILE:` documentation header per AGENTS.md §10.
