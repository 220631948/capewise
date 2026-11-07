<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator_2/plan.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise 3D WebGIS & Urban Simulation Engine — Master Plan

## 1. Objectives & Scope
Build an enterprise-grade 3D WebGIS and Urban Simulation environment for CapeWise at `/app/map3d` according to `ORIGINAL_REQUEST.md` (2026-08-28 requirements):
- **R1: 3D Building Bulk & Zoning Envelope Extrusion**: Realistic heights, floor levels from CoCT zoning bulk, setbacks, land use classes, toggleable color modes (valuation density, zoning class, solar suitability).
- **R2: Terrain Elevation & Topographic Profile HUD**: High-performance elevation profiling tool with cross-section elevation graph, slope gradients, peak markers, iconic Cape Town transects & custom transects.
- **R3: Solar & Shadow Simulation Engine**: Astronomical sun position & shadow casting simulator for Cape Town (-33.9249° S, 18.4241° E), 24h diurnal & 12-month seasonal scrubbing, solar irradiance, winter solstice light compliance.
- **R4: Camera Flight Paths & Spatial Storytelling**: Waypoint flight controller enabling automated cinematic fly-throughs of major Cape Town precincts with cubic bezier camera interpolation, altitude transitions, pause/resume/scrub.
- **R5: Multi-Rail Docking System & Zero Layout Collisions**: Non-colliding top-left orientation compass, collapsible bottom-left legend/scale, bottom-right controller stack with `capewise:hud:exclusive-expand` event bus, responsive viewports.

## 2. Lane-by-Lane Breakdown
- **Lane 1: Types & Core Data Models** (`src/types/simulation3d.ts`)
  - Contracts for 3D building bulk, zoning envelopes, color modes, topographic transects, solar simulation state, flight tours & waypoints, HUD docking states.
- **Lane 2: Analytical & Mathematical Engines**
  - `src/services/solarSimulationService.ts`: SunCalc astronomical sun position, solar irradiance, shadow angles, winter solstice compliance.
  - `src/services/topographyElevationService.ts`: High-precision DEM elevation sampling, iconic Cape Town profiles (Table Mountain, Lion's Head, Atlantic Seaboard, False Bay), slope math.
  - `src/services/building3dService.ts`: 150+ realistic 3D building bulk envelopes across Cape Town precincts with CoCT zoning parameters and dynamic color styling.
  - `src/services/flightPathService.ts`: Cinematic flight tours across 6 major Cape Town precincts with smooth cubic bezier camera interpolation.
- **Lane 3: HUD UI & Multi-Rail Docking Stack**
  - `src/components/map3d/Map3DCompassHUD.tsx`: Top-left non-colliding orientation compass, pitch/bearing indicators, cardinal quick resets.
  - `src/components/map3d/Map3DLegendScaleHUD.tsx`: Bottom-left collapsible legend and scale bar.
  - `src/components/map3d/Map3DControllerRail.tsx`: Bottom-right coordinated controller stack with `capewise:hud:exclusive-expand` event bus.
  - `src/components/map3d/ZoningBulkExtrusionHUD.tsx`: Color modes, height exaggeration, floor slices, statutory bulk metrics.
  - `src/components/map3d/ElevationProfileHUD.tsx`: Transect selector, Recharts elevation graph, slope & gain stats, peak badges.
  - `src/components/map3d/SolarShadowSimulationHUD.tsx`: Diurnal timeline, seasonal cycles, play/pause controls, solar irradiance, winter solstice compliance badge.
  - `src/components/map3d/CameraFlightStoryPlayerHUD.tsx`: Cinematic tour selector, playback controls, waypoint timeline, custom waypoint recorder.
  - `src/components/map3d/ParcelBulkDetailModal.tsx`: Detailed 3D parcel zoning & bulk inspector card.
- **Lane 4: Page Integration & Assembly** (`src/pages/app/Map3DPage.tsx`)
  - Complete integration into MapLibre GL 3D canvas with full responsiveness, zero collisions, accessible aria-labels, and design tokens.
- **Lane 5: Quality, Verification & Acceptance Audit**
  - `npx tsc --noEmit` with 0 errors.
  - `npx eslint --quiet "src/"` with 0 errors and 0 warnings.
  - Verification of Rule 10 mandatory file documentation headers on all files.
