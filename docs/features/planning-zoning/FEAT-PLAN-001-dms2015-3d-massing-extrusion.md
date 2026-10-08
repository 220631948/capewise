<!--
FILE: docs/features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md
PURPOSE: Level A Implementation-Ready Feature Specification for DMS 2015 3D Building Envelope & Massing Extrusion Engine.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Feature Specification)
-->

# FEAT-PLAN-001 — DMS 2015 3D Envelope & Massing Extrusion Engine

## Document Control
- **Status:** `PARTIAL` (Core geometric computation active in `ZoningEnvelopeMassingService.ts`; UI integration and performance tuning required)
- **Priority:** `P1` (Primary Visual Differentiator & Developer Subscription Anchor)
- **Spec Level:** LEVEL A (Implementation-Ready)
- **Owner:** Senior 3D GIS Architect / Lead Frontend Engineer
- **Product Domain:** Town Planning & Zoning (`PLAN`)
- **Source Documents:** `SRC-001`, `SRC-007`, `SRC-016`, `SRC-025`, `SRC-027` (REV-02)
- **Last Reviewed:** 2026-10-07

---

## 1. Executive Summary
The DMS 2015 3D Building Envelope & Massing Extrusion Engine transforms complex municipal town planning regulations from the City of Cape Town Development Management Scheme (DMS 2015) into interactive, browser-rendered 3D volumetric building envelopes. By algorithmically parsing base zoning rights (SR1, GR1–6, GB1–7, MU1–2), floor factor (FAR), maximum permissible height ceilings, and boundary setbacks, it renders instantaneous 3D massing models directly over parcel boundaries in the MapLibre/Three.js viewport. Bundled exclusively into the Developer and Team subscriptions (R2,450/month), it eliminates days of manual CAD modeling for architects, developers, and town planners.

---

## 2. Customer Problem
Property developers, land acquisition analysts, and architects currently spend between R10,000 and R30,000 and wait several days for an architectural technician to model a preliminary site massing study in Revit or SketchUp. Determining whether an erf can accommodate a multi-unit residential development or commercial extension requires cross-referencing multi-page statutory tables in DMS 2015, calculating stepped street and common boundary setbacks, and adjusting for height restrictions. Doing this manually across dozens of candidate acquisition parcels slows acquisition velocity and introduces costly human calculation errors.

---

## 3. Target Users
- **Property Developers & Land Acquisition Managers:** Evaluating permissible floor space and massing feasibility across candidate urban infill sites.
- **Architects & Urban Designers:** Generating preliminary contextual massing models for client pitches.
- **Town Planning Consultancies:** Verifying compliance of proposed development envelopes against statutory zoning parameters.

---

## 4. Jobs To Be Done
- **JTBD 1:** When I inspect a prospective development parcel on the map, I want to instantly toggle a 3D building envelope, so that I can visualize the maximum legal height, permissible floors, and setbacks without manual CAD modeling.
- **JTBD 2:** When I evaluate different zoning scenarios (e.g. SR1 vs GR2 vs GB1), I want the 3D massing model and total permissible gross leasable area (GLA) to recalculate in real time, so that I can determine the optimal commercial development strategy.
- **JTBD 3:** When I present an acquisition proposal to investors, I want to export high-resolution 3D perspective views and tabular bulk metrics into our deal memorandum.

---

## 5. Business Value
- **Highest-Ticket SaaS Conversion Driver:** Serves as the primary value proposition driving conversions from the R850/mo Pro tier to the R2,450/mo Developer tier.
- **Unrivaled Competitive Moat:** Zero commercial property platforms in South Africa offer interactive, in-browser statutory 3D massing linked directly to Cape Town municipal bylaws.
- **High Retention & Daily Stickiness:** Becomes an indispensable daily tool embedded in property developers' initial screening workflows.

---

## 6. Commercial Model
- **Pricing Packaging (HYPOTHESIS):**
  - **Developer / Team Subscription:** `HYPOTHESIS`: **R2,450 / month**, includes full interactive 3D massing, scenario comparisons, and 3D export tools for 3 seats.
  - **Enterprise Plan:** Custom pricing, includes custom 3D topography mesh and bespoke zoning departure modeling.
  - **Free / Pro Tiers:** Read-only preview of 2D zoning footprint with locked 3D viewport displaying an upgrade modal.

---

## 7. Current CapeWise State
- **Implemented Codebase Assets:**
  - `src/services/ZoningEnvelopeMassingService.ts` (1,272 lines): Mature, production-grade geometric engine calculating building footprint polygon, setback inset buffers, floor plates, height ceilings, and permissible bulk across all DMS 2015 base zones.
  - `src/components/3d/MassingSimulator.tsx`: Interactive Three.js canvas component rendering extruded building envelopes.
  - `src/components/map/Parcel3DMassingCard.tsx`: Drawer summary card displaying total bulk, FAR, and height limit.
- **Current Limitations:**
  - The 3D viewer is currently treated as an isolated simulator rather than seamlessly integrated into the MapLibre map camera pitch and zoom.
  - Lacks Level-of-Detail (LOD) polygon decimation on low-power mobile GPUs (`RISK-006`).
  - Lacks export functionality to 3D formats (OBJ / GLTF) or PDF report integration.

---

## 8. Gap Analysis
1. MapLibre 3D layer integration enabling seamless transition from 2D cadastral map to tilted 3D perspective view (`CAP-006`).
2. Server-side entitlement check restricting full 3D interactive manipulation to Developer/Team plan holders (`ENAB-005`).
3. Mobile WebGL performance optimization and context loss recovery (`ENAB-015`, `RES-008`).

---

## 9. In Scope
- Procedural generation of 3D building envelope polygons based on DMS 2015 zoning tables.
- Calculation of permissible floor count, maximum height (meters), and total Gross Leasable Area (GLA in m²).
- Interactive 3D camera controls (orbit, pan, tilt, pitch) within the MapPage canvas.
- Zoning scenario comparison tool (switch between primary zone and potential rezoning candidates).
- High-resolution perspective snapshot rendering for PDF Due Diligence Dossiers.

---

## 10. Out of Scope
- Detailed interior architectural floor plan generation (BIM interior room partitioning).
- Structural engineering load calculations or soil foundation mechanics.
- Automatic terrain excavation calculations.

---

## 11. User Stories
- **`US-FEAT-PLAN-01`**: As a developer, I want to click "View 3D Building Envelope" on a selected erf, so that the map tilts and displays the maximum permissible statutory massing volume.
- **`US-FEAT-PLAN-02`**: As an architect, I want to adjust setback offsets interactively, so that I can see the visual and floor area impact of requesting a municipal setback departure.
- **`US-FEAT-PLAN-03`**: As a user on a mobile phone, I want the 3D massing model to load quickly without freezing my browser.

---

## 12. Functional Requirements
- **`FR-FEAT-PLAN-001`**: The system shall compute setback insets from parcel boundaries according to DMS 2015 tables (e.g. street boundary: 3.5m, common boundary: 3.0m).
- **`FR-FEAT-PLAN-002`**: The system shall extrude the permissible building footprint to the maximum statutory height ceiling (e.g. 10.0m for SR1, 25.0m for GB1).
- **`FR-FEAT-PLAN-003`**: The system shall slice the 3D envelope into discrete floor plates based on standard 3.0m floor-to-floor heights.
- **`FR-FEAT-PLAN-004`**: The system shall calculate total permissible floor area: `Floor Factor * Erf Area (m²)`.
- **`FR-FEAT-PLAN-005`**: The 3D view shall support seamless lighting, cast shadows, and semi-transparent volumetric rendering.

---

## 13. Non-Functional Requirements
- **Frame Rate:** 3D massing viewport must maintain >= 55 FPS during camera rotation on modern desktop browsers (Chrome, Safari, Firefox).
- **Memory Footprint:** WebGL context memory consumption must remain < 65MB per active parcel scene.
- **Responsive Fallback:** If WebGL context is lost or unsupported on older devices, gracefully display 2D setback footprint map with metric cards.

---

## 14. User Flow

```mermaid
flowchart TD
    A[User Selects Parcel on MapPage] --> B[Opens Zoning Tab in RightDetailDrawer]
    B --> C[Inspects DMS 2015 Base Rights]
    C --> D[Clicks 'Launch 3D Building Envelope']
    D --> E{User Has Developer Entitlement?}
    E -- No --> F[Displays 3D Preview with Upgrade Modal]
    F --> G[Redirects to Pricing Checkout]
    E -- Yes --> H[MapLibre Tilts to 60° Pitch]
    H --> I[ZoningEnvelopeMassingService Computes 3D Mesh]
    I --> J[Three.js Layer Renders Extruded Volumetric Massing]
    J --> K[User Interacts with Floor Slices & Setbackdepartures]
    K --> L[Exports High-Res Snapshot into Project Dossier]
```

---

## 15. UX / Screen Requirements
- **Map Viewport Controls:**
  - 3D Toggle icon in `UnifiedMapControlStack.tsx` (toggles between 2D top-down and 3D isometric pitch).
  - Sun orientation slider to simulate daylight shadowing at different times of day.
- **Massing Metrics HUD:**
  - Floating translucent card displaying: `Zoning Code`, `Permissible Height`, `Max Bulk (m²)`, `Max Floors`, `Coverage %`.
- **Scenario Selector Dropdown:**
  - Allows instantaneous switching to alternate zoning codes (e.g. "Simulate GR4 Rezoning").

---

## 16. Data Requirements
- **CoCT DMS 2015 Zoning Tables (`DATA-003`):** Codified in `zoningLookup.ts` and `ZoningEnvelopeMassingService.ts`.
- **Parcel Polygon Geometry (`DATA-001`):** High-precision boundary coordinates.

---

## 17. Domain Model

```typescript
export interface BuildingMassingEnvelope {
  parcelId: string;
  zoningCode: string;
  erfAreaM2: number;
  floorFactor: number;
  maxGrossLeasableAreaM2: number;
  maxHeightMeters: number;
  maxStoreys: number;
  coverageRatio: number;
  maxFootprintM2: number;
  setbacks: {
    streetMeters: number;
    commonMeters: number;
    rearMeters: number;
  };
  geometry: {
    footprintPolygon: GeoJSON.Polygon;
    envelopeMesh: Array<{
      floorIndex: number;
      elevationMeters: number;
      polygon: GeoJSON.Polygon;
      areaM2: number;
    }>;
  };
}
```

---

## 18. API Requirements
- Geometric computation executed purely on client via `ZoningEnvelopeMassingService.ts` for zero server latency.
- `GET /api/zoning/rules/:zoningCode`
  - Returns complete statutory rule parameters for custom departure calculations.

---

## 19. Authorization Matrix
- **`Guest` / `standard_user` (Free/Pro):** Can view static 2D setback diagrams; 3D perspective pitch requires Developer Plan.
- **`tenant_admin` / `standard_user` (Developer Plan):** Full interactive 3D massing, scenario simulation, and high-res export.

---

## 20. Entitlement & Commercial Access
- Gated via `requireEntitlement('3d_massing_studio')` on client and server export endpoints.

---

## 21. Integration Requirements
- **Three.js & MapLibre GL JS:** Integrated using `@maplibre/maplibre-gl-style-spec` and Three.js WebGL canvas overlay.

---

## 22. GIS Requirements
- Parcel polygon coordinates projected from WGS84 (`EPSG:4326`) to local planar Mercator coordinates for accurate metric setback insets.
- Polygon insetting calculated via Turf.js `buffer()` with negative distance offsets.

---

## 23. AI Requirements
- *No LLM inference required for geometry generation; Gemini agent can summarize town planning departure viability based on envelope metrics.*

---

## 24. Loading, Empty, Error & Offline States
- **Loading:** Subtle wireframe pulsing while 3D mesh is instantiated (< 250ms).
- **Error / Irregular Parcel:** If parcel is too narrow for standard setbacks, display warning: *"Statutory setbacks exceed parcel width; site requires common boundary relaxation."*

---

## 25. Accessibility Requirements
- All metrics (FAR, height, coverage) available in high-contrast tabular text format for screen readers.

---

## 26. Security & Privacy
- Zero sensitive data stored in 3D meshes; operates purely on public municipal zoning bylaws.

---

## 27. Observability & Logging
- Client-side performance tracker logs WebGL context creation time and FPS drops.

---

## 28. Analytics & Funnel Metrics
- `3d_massing_launched`: Tracked when 3D envelope toggled.
- `3d_scenario_changed`: Tracked when user tests alternate zoning code.

---

## 29. Acceptance Criteria
- `GIVEN` an erf zoned General Business 1 (GB1) in the City Bowl
- `WHEN` the user launches 3D Building Envelope
- `THEN` the system renders an extruded 3D massing volume conforming to GB1 floor factor and height limits
- `AND` the massing metrics card displays the exact permissible floor area within 0.1% of manual statutory calculations
- `AND` camera rotation remains smooth without frame rate stuttering.

---

## 30. Dependencies
- Upstream: `PBI-005` (Entitlements), `CAP-005` (DMS 2015 tables).

---

## 31. Research Questions
- `RES-006` (Slope elevation adaptation), `RES-008` (Mobile WebGL benchmark).

---

## 32. Risks
- `RISK-006` (Mobile GPU context crashes on low-end hardware).

---

## 33. Rollout Considerations
- Target early release to architectural practices and property development firms in Wave 2.

---

## 34. Success Metrics
- > 35% of Developer tier subscribers use 3D Massing weekly.
- > 90% positive user feedback on visual massing accuracy.

---

## 35. Definition of Ready (DoR)
- [x] All 37 sections specified.
- [x] `ZoningEnvelopeMassingService.ts` verified in code.
- [ ] Mobile performance benchmark completed (`RES-008`).

---

## 36. Definition of Done (DoD)
- [ ] Seamless 3D map tilt integrated into MapPage.
- [ ] Paywall enforcement active for non-Developer users.
- [ ] Snapshot export wired to PDF Due Diligence Dossier.

---

## 37. Traceability Matrix
- **PRD:** `PRD-FR-018`
- **TRD:** `TRD-PERF-005`
- **FLOW:** `FLOW-019`
- **UX:** `UX-035`
- **DB:** `DB-ENT-005`
- **CAP:** `CAP-005`, `CAP-006`
- **BACKLOG:** `PBI-008`
- **RESEARCH:** `RES-006`, `RES-008`

---
*End of Feature Specification FEAT-PLAN-001*
