<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator_9/BRIEFING.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Orchestrator 9 Briefing — 3D Massing & Statutory Zoning Envelope Visualizer

## Project Overview
Integrate an interactive 3D Massing and Statutory Zoning Envelope visualizer into CapeWise using native MapLibre GL fill-extrusion layers to simulate City of Cape Town Development Management Scheme (DMS) permissible building heights, floor factors, site coverage, and bulk envelopes for selected parcels.

## Requirements Breakdown

### R1. City of Cape Town DMS Statutory Zoning Parameters Engine
Implement a dedicated zoning parameters lookup and bulk calculation service modeling City of Cape Town Development Management Scheme (DMS) statutory rights across standard base zones:
- **Single Residential**:
  - `SR1`: Max 10.0m to wall plate / 11.0m to top of roof, 1500m² max floor space cap, max coverage 50% (60% for small plots <350m²).
  - `SR2`: Max 8.0m to wall plate / 9.0m (10m overall), coverage 75% (incremental housing).
- **General Residential**:
  - `GR1`: Max 10.0m to wall plate / 11.0m to roof, floor factor 0.7, coverage 50%.
  - `GR2`: Max 15.0m height, floor factor 1.0, coverage 60%.
  - `GR3–GR6`: Heights up to 25m–35m (GR3: 15m/1.0; GR4: 24m/1.5; GR5: 25m/2.0; GR6: 35m/2.5), floor factors 1.5–2.5, coverage 60%.
- **General Business**:
  - `GB1–GB7`: Heights 15m up to 60m+ (GB1: 15m/1.5; GB2: 15m/2.0; GB3: 25m/3.0; GB4: 25m/4.0; GB5: 38m/5.0; GB6: 45m/6.0; GB7: 60m/12.0), floor factors 1.5 up to 12.0, coverage up to 100%.
- **Mixed Use**:
  - `MU1–MU3`: Heights 15m up to 38m (MU1: 15m/1.5; MU2: 25m/2.5; MU3: 38m/4.0), floor factors 1.5 up to 4.0, coverage 75%.
- **General Industrial**:
  - `GI1–GI2`: Heights up to 18m–25m (GI1: 18m/1.5; GI2: 25m/2.0), coverage 75%.
- **Setback Distance Specifications**:
  - Provide statutory setback distance specifications (street building line, common boundary setback) as structured text and metadata properties.
- **Gross Floor Area (GFA) Invariant**:
  - GFA = `parcelAreaM2 * floorFactor`, clamped by statutory caps where applicable (e.g. SR1 1500 m² cap).

### R2. MapLibre 3D Fill-Extrusion Layer & Geometry Contracts
- Render 3D building envelope on full parcel footprint using native MapLibre GL fill-extrusion layer.
- Height set to `fill-extrusion-height`: `maxPermissibleHeightMeters`.
- Base set to `fill-extrusion-base`: `0`.
- Translucent brand styling (`#0e98d9` / primary-500 at ~0.45 opacity), clean edge highlight.
- Strictly enforce WGS84 EPSG:4326 coordinates, Null-Island `[0,0]` rejection with structured exceptions (`SpatialThresholdFailure` / `SpatialBoundaryFailure` / `ZoningEnvelopeGeometryError`), and clean geometry ring topology.

### R3. Dynamic Camera Tilt & Perspective Coordination
- Implement smooth camera tilt transitions in `MapPage.tsx`:
  - When user opens "3D Massing" tab in `RightDetailDrawer`, automatically animate map camera pitch to 45° (and slight bearing tilt) centered on selected parcel.
  - When switching back to "Overview" or "Environmental" tabs (or closing drawer), smoothly reset pitch to 0° (top-down 2D map view).

### R4. RightDetailDrawer 3D Massing Card & Bulk Metrics
- Dedicated "3D Massing" tab / section in `RightDetailDrawer` displaying:
  - Statutory Zoning Scheme & Scheme Base Zone classification.
  - Maximum Allowable Building Height (meters and storeys estimate).
  - Permissible Floor Factor & Maximum Gross Floor Area (GFA m²).
  - Maximum Site Coverage Footprint (%).
  - Statutory Building Line & Common Setback requirements (text and warning badges).
  - Statutory disclaimer stating figures are advisory per City of Cape Town zoning scheme rules.

## Acceptance Criteria
- [ ] Automated test suite in `scripts/test_zoning_envelope_massing.ts` passes 100% with zero failures.
- [ ] Validates height, floor factor, coverage, and setback distance lookups across SR1, SR2, GR2, GB1, GB7, MU2, and GI1.
- [ ] Validates GFA calculation: `GFA = parcelAreaM2 * floorFactor` (clamped by statutory caps where applicable).
- [ ] Strictly rejects Null-Island `[0,0]`, NaN, and corrupted geometries with structured exceptions.
- [ ] Demonstrates deterministic bulk calculations for 5 Retreat Rd (Erf 1029, Cafda Village).
- [ ] `npx tsc --noEmit` exits with 0 errors.
- [ ] `npx eslint --quiet "src/"` exits with 0 errors.
- [ ] `npm run build` compiles both Vite client bundle and Express server cleanly.
- [ ] All source files contain required `FILE:` documentation header per AGENTS.md §10.
