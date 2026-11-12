<!--
FILE: docs/superpowers/specs/2026-09-14-planning-scheme-heritage-design.md
PURPOSE: Superpowers campaign spec, plan, or state document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise — Planning Scheme & Heritage Spatial Register Design Specification

**Date:** 2026-09-14  
**Status:** Approved  
**Branch:** `feat/planning-scheme-heritage-package`  
**Author:** Principal Product Architect & Engineering Orchestrator  

---

## 1. Executive Summary

This design specification details the integration of statutory City of Cape Town Development Management Scheme (DMS 2015) development rights and promulgated Heritage Protection Overlay Zones (HPOZ) into the CapeWise platform.

By establishing an authoritative spatial engine for HPOZ boundaries and an adaptive development rights calculator, CapeWise eliminates placeholder data and provides property investors, planners, and analysts with instant, legally grounded feasibility assessments (including secondary dwelling / granny flat rights, building line setbacks, and Section 34 NHRA permit triggers).

---

## 2. Architecture & Spatial Invariants

```
Coordinate Input [longitude, latitude] (EPSG:4326)
                  │
                  ▼
   ┌──────────────────────────────┐
   │       Spatial Invariant      │
   │  Reject Null-Island [0, 0]   │
   │  Lon [-180, 180], Lat [-90, 90]
   └──────────────┬───────────────┘
                  │
        ┌─────────┴─────────┐
        ▼                   ▼
┌──────────────────┐  ┌──────────────────────────────┐
│  HeritageService │  │  ZoningEnvelopeMassingService │
│ (coctHeritage)   │  │   (DMS 2015 Scheme Rules)    │
│                  │  │                              │
│ • Point-in-Poly  │  │ • Adaptive: Res vs Comm      │
│ • 50m Buffer     │  │ • Secondary Dwelling Rights  │
│ • NHRA §34 Gate  │  │ • Negative Inset Setbacks    │
└────────┬─────────┘  └──────────────┬───────────────┘
         │                           │
         └─────────────┬─────────────┘
                       ▼
        ┌──────────────────────────────┐
        │       Consumer Surfaces      │
        │                              │
        │ • PropertyOverviewCard       │
        │ • RightDetailDrawer          │
        │ • DevelopmentRightsCard      │
        │ • ParcelPlanningTab          │
        │ • MapLibre Canvas Overlay    │
        │ • Dossier PDF Export         │
        └──────────────────────────────┘
```

### Spatial Invariants
- **Interchange Coordinate Reference System:** All spatial data, calculations, and point queries use WGS84 (EPSG:4326) in strict `[longitude, latitude]` order.
- **Null-Island Protection:** Coordinates where `Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001` are rejected with clean error degradation.
- **Geodesic Accuracy:** Buffers and distances use Turf.js geodesic algorithms (`@turf/distance`, `@turf/point-to-polygon-distance`, `@turf/boolean-point-in-polygon`).

---

## 3. Detailed Component Specifications

### Feature 1: Promulgated CoCT HPOZ Dataset & Spatial Engine
- **Data Source (`src/data/coctHeritageBoundaries.ts`)**:
  - Promulgated historical core nodes:
    1. **Bo-Kaap Heritage Protection Overlay Zone** (Gazette No. 2019/33, Grade 1 / National Heritage Site precinct).
    2. **Cape Town Central / St George's Mall Historic Precinct** (Grade 2 provincial significance).
    3. **Wynberg Historic Village & Chelsea Core** (Grade 3A conservation area).
    4. **Simon's Town Historical Naval Precinct** (Grade 2 conservation area).
    5. **Retreat Historical Station Precinct** (Grade 3A local overlay).
  - Attributes: `zoneId`, `zoneName`, `grading` (`Grade 1`, `Grade 2`, `Grade 3A`, `Grade 3B`, `Grade 3C`), `proclamationGazette`, `protectionTier`, `regulatoryNotice`.
- **Domain Service (`src/services/planning/HeritageService.ts`)**:
  - `checkHeritageStatus(coord: [number, number]): HeritageStatusResult`
  - Returns:
    - `status`: `'inside' | 'buffer_50m' | 'clear'`
    - `zoneName`: string | null
    - `grade`: string | null
    - `permitRequired`: boolean (true if inside or within buffer)
    - `distanceMeters`: number (0 if inside, else distance to closest boundary)
    - `provenanceNote`: statutory citation referencing NHRA Act 25 of 1999 Section 34.
- **UI Integration**:
  - `PropertyOverviewCard.tsx` and `RightDetailDrawer.tsx` query `HeritageService`.
  - Replaces `DataConfidenceTier.UNAVAILABLE` with `DataConfidenceTier.VERIFIED` when inside or near an official HPOZ zone.

### Feature 2: DMS 2015 Development Rights & Secondary Dwelling Feasibility
- **Domain Service (`src/services/planning/DevelopmentRightsService.ts`)**:
  - **Single Residential 1 & 2 (SR1/SR2)**:
    - Primary right: Additional second dwelling ("granny flat" or detached cottage).
    - Maximum floor space cap: Lesser of 120m² or 50% of main dwelling GFA.
    - Height limitation: Maximum 6.0m to wall plate / 8.0m to top of roof.
    - Site coverage ceiling: Based on parcel extent (e.g., <200m²: 80%, 200–350m²: 65%, 350–500m²: 60%, 500–1000m²: 50%, >1000m²: 40%).
    - Statutory parking minimum: 1 on-site parking bay per second dwelling (subject to standard PT1/PT2 parking zone concessions).
  - **General Business / Mixed-Use (GB / MU)**:
    - Primary uses: Business premises, offices, retail, flats above ground floor.
    - Floor Factor & Max GFA: `parcelAreaSqm * floorFactor`.
    - Height caps: Range from 15m (GB1) to 60m+ (GB7).
- **Presentation Component (`src/components/planning/DevelopmentRightsCard.tsx`)**:
  - Adaptive presentation based on parcel zoning code.
  - Interactive "Second Dwelling Feasibility" status pill (`Primary Right: Permitted`, `Conditional Consent`, `Zoning Prohibited`).
  - Metric chips: Permitted Footprint (m²), Max Floor Space, Height Restriction, Parking Bays Required.
  - Visual breakdown bar comparing current footprint vs remaining development headroom.

### Feature 3: Statutory Setback & Buildable Footprint Geometry
- **Enhancement (`src/services/ZoningEnvelopeMassingService.ts`)**:
  - `calculateBuildableFootprint(parcelPolygon: Polygon, zoningCode: string, erfAreaSqm: number)`:
    - Insets parcel edges by statutory setbacks:
      - Street building line: 3.5m (or 4.5m for larger erven).
      - Common boundary building lines: 0.0m to 3.0m depending on extent.
    - Returns `{ buildablePolygon: Polygon, buildableAreaSqm: number, coverageUtilizationPct: number }`.
- **MapLibre Map Layer**:
  - Registered in `src/registry/mapLayerRegistry.ts` as `buildable_envelope`.
  - Rendered as an outline polygon with cyan dashed styling (`#06b6d4`, line-dasharray: [3, 2]) under the 3D massing extrusion.

### Feature 4: Planning Due Diligence Integration & PDF Dossier
- **Planning Tab Integration (`src/components/planning/ParcelPlanningTab.tsx`)**:
  - Mounts `DevelopmentRightsCard` prominently at the top of the planning studio tab.
  - Connects HPOZ clearance directly into the planning screening checklist.
- **Export Dossier (`src/services/dossierModel.ts` & `PropertyPDFReport.tsx`)**:
  - Appends Section 5: "Statutory Development Rights & Heritage Clearance".
  - Exports second dwelling eligibility, permissible bulk, and HPOZ permit triggers with full statutory citations.

---

## 4. Test Strategy & Verification

1. **Unit & Mathematical Testing (`scripts/test-planning-heritage.ts`)**:
   - Verify point-in-polygon for Bo-Kaap coordinates (inside, Grade 1).
   - Verify 50m buffer detection for parcels adjacent to Wynberg Historic Core.
   - Verify Retreat erf coordinates evaluated correctly.
   - Test SR1 second dwelling math: 650m² parcel -> max 120m² second dwelling, 50% coverage cap, 1 parking bay.
   - Test GB5 commercial bulk math: 1000m² parcel -> 4.0 floor factor -> 4000m² max GFA.
   - Test setback inset polygon validity (no self-intersections, EPSG:4326 compliance).
2. **Regression Testing**:
   - Run `npx tsx src/services/planning/capewise-quality.regression.test.ts` (must maintain 33/33 pass).
   - Run `npx tsx scripts/test-dossier-trust.ts` (must maintain 50/50 pass).
   - Run `npx tsx scripts/test-udz-tax.ts` (must maintain 99/99 pass).
   - Run `npx tsc --noEmit` (0 errors).
   - Run `npx eslint --quiet "src/"` (0 errors).
3. **Build Gate**:
   - Full `npm run build` must compile cleanly.

---

## 5. Subagent-Driven Implementation Plan

- **Task 1**: Promulgated CoCT HPOZ Dataset (`coctHeritageBoundaries.ts`) + `HeritageService.ts` + Drawer & Overview Card Wiring.
- **Task 2**: `DevelopmentRightsService.ts` (DMS 2015 rules engine) + Test Suite (`scripts/test-planning-heritage.ts`).
- **Task 3**: Statutory Setback & Buildable Footprint Inset Generator in `ZoningEnvelopeMassingService.ts` + Map canvas layer.
- **Task 4**: `DevelopmentRightsCard.tsx` + `ParcelPlanningTab.tsx` integration + Dossier export enhancement.
