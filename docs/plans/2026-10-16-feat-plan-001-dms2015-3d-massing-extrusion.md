<!--
FILE: docs/plans/2026-10-16-feat-plan-001-dms2015-3d-massing-extrusion.md
PURPOSE: Implementation and regression test plan for FEAT-PLAN-001 (DMS 2015 3D Building Envelope & Massing Extrusion Engine, PBI-008).
LAST-VERIFIED: 2026-10-16 (initial plan creation; verified against ZoningEnvelopeMassingService.ts and test_zoning_envelope_massing.ts)
AUTHORITY: High (TDD Implementation Plan)
CHANGE NOTES:
  - 2026-10-16: Created formal TDD plan for FEAT-PLAN-001 (PBI-008) pinning 111 contract test assertions across DMS 2015 base zones, statutory setbacks, and WebGL camera coordination.
-->

# Implementation Plan — `FEAT-PLAN-001`: DMS 2015 3D Building Envelope & Massing Extrusion Engine

> **Backlog Work Item:** `PBI-008` (Wave 2)  
> **Plan Status:** `IMPLEMENTATION_READY` (Verified Implementation in Tree; 111 Contract Tests Active)  
> **Test Harness:** `npx tsx scripts/test_zoning_envelope_massing.ts`  

---

## A. Identity & Authority

- **Feature Title:** DMS 2015 3D Envelope & Massing Extrusion Engine
- **Parent Specification:** [`docs/features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md`](../features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md)
- **Governing Architecture:** `src/services/ZoningEnvelopeMassingService.ts` (1,272 lines), `src/components/3d/MassingSimulator.tsx`, `src/components/map/Parcel3DMassingCard.tsx`
- **Related ADRs:** [`ADR-002`](../decisions/ADR-002-spatial-coordinate-contract.md) (Spatial Coordinates & Topology), [`ADR-008`](../decisions/ADR-008-persistent-webgl-cinematic-landing.md) (WebGL Context)

---

## B. Current Implementation State

1. **Statutory Zoning Massing Service (`ZoningEnvelopeMassingService.ts`):**
   - Implements procedural building envelope extrusions under City of Cape Town Development Management Scheme (DMS 2015).
   - Resolves height limits (meters to wall plate / overall height), floor factor (FAR), maximum ground coverage (%), and stepped setbacks (street, common, rear boundaries).
   - Enforces statutory GFA capping (e.g. SR1 maximum 1,500 $m^2$ floor space cap regardless of parcel area).
2. **3D Interactive Rendering:**
   - `src/components/3d/MassingSimulator.tsx` renders extruded envelopes via Three.js.
   - Dynamic camera coordination switches from 2D top-down overview (pitch 0°, bearing 0°) to 3D perspective inspection (pitch 45°, bearing -15°).
3. **Topology & Coordinate Invariants:**
   - Strict Null-Island `[0, 0]` rejection and epsilon bounds enforcement.
   - MultiPolygon topology validation ensuring unclosed rings or degenerate polygons (< 4 vertices) throw explicit domain errors.
4. **Current Implementation Gaps:**
   - Topographic slope compensation on steep Table Mountain gradients gated on `RES-006`.
   - Direct export to IFC/OBJ/GLTF 3D CAD formats.

---

## C. Falsifiable Acceptance Criteria (TDD Test Matrix)

| ID | Specification | Passing Test Assertion |
|---|---|---|
| `AC-008-01` | Statutory DMS 2015 Base Zone Resolution | Correctly resolves parameters for all 9 primary base zones (SR1, SR2, GR1, GR2, GB1, GB7, MU2, GI1, GI2). Unknown codes fall back safely to SR1 defaults. |
| `AC-008-02` | GFA Calculation & Statutory Floor Space Cap | Calculates GFA = $\text{area} \times \text{floorFactor}$. For SR1 parcels $> 1,500 m^2$, GFA is clamped strictly to the 1,500 $m^2$ statutory maximum with `isFloorSpaceCapped: true`. |
| `AC-008-03` | Stepped Boundary Setbacks & Buildable Footprint | Generates inner buildable setback geometry via Turf.js buffering, calculating permitted footprint, sterilized setback area, and percentage sterilized. |
| `AC-008-04` | Coordinate & Topology Validation | Rejects Null-Island `[0, 0]`, coordinates outside Cape Town bounds, unclosed polygon rings, and degenerate shapes with typed exceptions (`SpatialBoundaryFailure`, `ZoningEnvelopeGeometryError`). |
| `AC-008-05` | Deterministic Regression Property Audit | Regression test on 5 Retreat Rd (Erf 1029, SR1, 540 $m^2$) verifies exactly: height 10.0m, floor factor 1.0, GFA 540 $m^2$, max coverage 50% (270 $m^2$), 3 storeys, street line 3.5m, common line 1.5m, rear 3.0m, brand cyan `#0e98d9` fill, and DMS statutory disclaimer. |
| `AC-008-06` | Camera Angle & Perspective Control | Camera coordination outputs 45° pitch and -15° bearing for 3D massing mode, resetting to 0° pitch and 0° bearing for 2D top-down overview. |

---

## D. Test Execution DAG & Verification Commands

```mermaid
flowchart TD
    T0["Task 0: DMS 2015 Scheme Table Audits<br/>Base Zone Parameters & Capping"] --> T1["Task 1: Topology & Null-Island Invariants<br/>Coordinate Range & Ring Closure"]
    T1 --> T2["Task 2: Mathematical GFA & Coverage Tests<br/>Area Multiplication & 1500m² Cap"]
    T2 --> T3["Task 3: Setback Buffer Geometry Tests<br/>Turf.js Inset & Buildable Footprint"]
    T3 --> T4["Task 4: Deterministic Parcel Audit<br/>5 Retreat Rd (Erf 1029) Pinning"]
    T4 --> T5["Task 5: Camera Perspective Coordination<br/>2D (0°) vs 3D (45°) Alignment"]
    T5 --> T6["Task 6: Test Suite Execution<br/>npx tsx scripts/test_zoning_envelope_massing.ts"]
```

### Execution Command:
```bash
npx tsx scripts/test_zoning_envelope_massing.ts
```

---

## E. Adverse & Edge Case Handling

1. **Self-Intersecting or Bowtie Parcels:** If cadastral polygons contain self-intersections, Turf.js `cleanCoords` and topology repair are executed; if unrecoverable, an explainable geometry error is returned with a 2D fallback.
2. **Parcels Smaller than Setbacks:** If erf width is narrower than combined statutory common setbacks (e.g. 6m width with 2 $\times$ 3.0m setbacks), the buildable footprint collapses to 0 $m^2$ with explicit notification of `ZERO_BUILDABLE_ENVELOPE_REQUIRES_DEPARTURE`.
3. **WebGL Context Loss:** If the client GPU loses WebGL context, `MassingSimulator.tsx` catches the event, restores the 2D tabular bulk scorecard, and prompts for canvas reset.

---

## F. Quality Gate Verification

Before marking this plan verified:
1. `node scripts/qa/verify-doc-links.mjs` must report 0 gating failures.
2. `npx tsc --noEmit` must pass with 0 errors.
3. `npm run test:quality` must pass all test suites.
