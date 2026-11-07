<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator_9/progress.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Orchestrator 9 Progress Tracking — 3D Massing & Statutory Zoning Envelope Visualizer

## Status Summary
🟢 Complete — All Milestones Met, 100% Automated Test Suite Passing, Zero Lint/Type Errors, Clean Production Build.

## Milestones & Status
| Task / Milestone | Status | Notes |
| :--- | :--- | :--- |
| **M1. Architecture & Briefing** | 🟢 Done | Briefing documented, CoCT DMS statutory parameters codified, test matrix designed |
| **M2. DMS Zoning Parameters & Bulk Engine** | 🟢 Done | Implemented `src/services/ZoningEnvelopeMassingService.ts` modeling DMS base zones (SR1, SR2, GR1-GR6, GB1-GB7, MU1-MU3, GI1-GI2) |
| **M3. Geometry Invariants & Structured Rejection** | 🟢 Done | Enforced EPSG:4326, Null-Island rejection, NaN checks, and clean ring topology with `SpatialThresholdFailure`, `SpatialBoundaryFailure`, `ZoningEnvelopeGeometryError` |
| **M4. MapLibre 3D Fill-Extrusion Layer** | 🟢 Done | Integrated native MapLibre fill-extrusion layer in `MapPage.tsx` with brand cyan `#0e98d9` (0.45 opacity) and edge outline `#0284c7` |
| **M5. Dynamic Camera Pitch Coordination** | 🟢 Done | Seamless pitch transition in `MapPage.tsx` (pitch 45° / bearing -15° on 'massing3d' tab; resets to pitch 0° / bearing 0° on overview/env/drawer close) |
| **M6. RightDetailDrawer 3D Massing Card** | 🟢 Done | Dedicated 'massing3d' tab & `Parcel3DMassingCard.tsx` with statutory metrics, storeys estimate, setbacks, floor space cap alert, and DMS advisory disclaimer |
| **M7. Automated Test Suite** | 🟢 Done | Implemented `scripts/test_zoning_envelope_massing.ts` with 102 comprehensive assertions covering all acceptance criteria (102 passed, 0 failed) |
| **M8. Verification & Quality Gates** | 🟢 Done | `npx tsc --noEmit` (0 errors), `npx eslint --quiet "src/"` (0 errors), `npm run build` (clean Vite client & Express server), AGENTS.md §10 headers on all files |

## Detailed Verification Checklist
- [x] Create BRIEFING.md and progress.md in `.agents/orchestrator_9/`
- [x] Implement `ZoningEnvelopeMassingService.ts`:
  - [x] DMS base zone parameter definitions:
    - SR1: 10m wall plate / 11m roof pitch, 1500m² max floor space cap, coverage 50%
    - SR2: 8m wall plate / 9m overall, coverage 75%
    - GR1: 10m wall plate / 11m overall, floor factor 0.7, coverage 50%
    - GR2: 15m height, floor factor 1.0, coverage 60%
    - GR3–GR6: heights 15m–35m, floor factors 1.0–2.5, coverage 60%
    - GB1–GB7: heights 15m–60m+, floor factors 1.5–12.0, coverage 100%
    - MU1–MU3: heights 15m–38m, floor factors 1.5–4.0, coverage 75%
    - GI1–GI2: heights 18m–25m, floor factors 1.5–2.0, coverage 75%
  - [x] Setback distance specifications (street building line, common boundary setback) as structured text/metadata properties
  - [x] GFA calculation: `GFA = parcelAreaM2 * floorFactor` (clamped by statutory caps where applicable, e.g. SR1 1500m²)
  - [x] Storeys estimation based on statutory ceiling and floor factor
  - [x] Maximum site coverage footprint (m² and %)
  - [x] Structured spatial exceptions for Null-Island [0,0], NaN, and corrupt geometries
  - [x] GeoJSON fill-extrusion feature generator with `#0e98d9` color, height, baseHeight
- [x] Implement 3D Massing visualizer in `src/pages/app/MapPage.tsx`:
  - [x] MapLibre GL `fill-extrusion` layer for parcel 3D envelope
  - [x] Dynamic camera coordination: animate pitch to 45° + bearing -15° on "3D Massing" tab; reset to 0° on "Overview", "Environment", or drawer close
- [x] Implement 3D Massing tab and card in `src/components/map/RightDetailDrawer.tsx` & `Parcel3DMassingCard.tsx`:
  - [x] Add `'massing3d'` tab
  - [x] Display Statutory Zoning Scheme & Scheme Base Zone classification
  - [x] Maximum Allowable Building Height (meters and storeys estimate)
  - [x] Permissible Floor Factor & Maximum Gross Floor Area (GFA m²)
  - [x] Maximum Site Coverage Footprint (%)
  - [x] Statutory Building Line & Common Setback requirements (text and warning badges)
  - [x] Statutory disclaimer stating figures are advisory per City of Cape Town zoning scheme rules
- [x] Create automated test suite `scripts/test_zoning_envelope_massing.ts`:
  - [x] Validates height, floor factor, coverage, and setback distance lookups across SR1, SR2, GR2, GB1, GB7, MU2, and GI1
  - [x] Validates GFA calculation: GFA = parcelAreaM2 * floorFactor (clamped by statutory caps where applicable)
  - [x] Strictly rejects Null-Island [0,0], NaN, and corrupted geometries with structured exceptions
  - [x] Demonstrates deterministic bulk calculations for 5 Retreat Rd (Erf 1029, Cafda Village)
- [x] Run `npx tsx scripts/test_zoning_envelope_massing.ts` and verify 100% pass (102 passed, 0 failed)
- [x] Run `npx tsc --noEmit` and verify 0 errors
- [x] Run `npx eslint --quiet "src/"` and verify 0 errors
- [x] Run `npm run build` and verify clean build of Vite client and Express server
- [x] Ensure all modified/created files include the mandatory AGENTS.md §10 header
- [x] Send victory claim message to Sentinel reporting evidence
