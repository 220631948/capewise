<!--
FILE: docs/architecture/next-best-feature-roadmap.md
PURPOSE: System or integration architecture document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Architectural Assessment & Implementation Roadmap: Next Best Feature

## Executive Summary & "Next Best Feature" Selection

### Identified Feature
**Automated Multi-Parcel Spatial Due Diligence & Zoning Constraint Engine (`DueDiligenceEngine`)**

### Rationale & Strategic Alignment
Following the successful implementation of the Comparable Market Analysis (CMA) Studio panel and spatial query optimizations, the platform's core property valuation and map visualization capabilities are robust. Based on the product roadmap (`docs/architecture/system-overview.md` and `docs/gis/map-centric-workflow-audit.md`), the highest return-on-investment (ROI) capability with minimal implementation risk is the **Automated Multi-Parcel Spatial Due Diligence & Zoning Constraint Engine**.

Property developers, urban planners, and municipal conveyancers in Cape Town routinely spend days manually auditing multi-parcel assemblies against City of Cape Town (CoCT) Development Management Scheme (DMS) rules, setback servitudes, critical biodiversity areas (BioNet), and heritage overlays.

By automating multi-parcel spatial union operations, combined Floor Area Ratio (FAR) / bulk envelope computation, and automated constraint collision checks in real time, CapeWise provides an indispensable enterprise tool with:
- **High ROI:** Unlocks high-tier subscription seats (Studio Team / Enterprise) by solving a critical workflow bottleneck.
- **Minimal Risk:** Reuses verified local GIS primitives (`@turf/turf`, `calculateGeodesicDistanceMeters`, `zoningService.ts`, `OPEN_DATASETS_BY_ID`) with zero schema migrations required.

---

## Technical Architecture & Dependency Map

### Dependency Graph

```
[User Interface Layer]
   │
   ├──> RightDetailDrawer.tsx ("Due Diligence" Tab)
   │     └──> DueDiligencePanel.tsx
   │
[Business Logic & Analysis Tier]
   │
   ├──> DueDiligenceEngine.ts (New Core Spatial Kernel)
   │     ├──> spatialAnalysisBus.ts (Vincenty WGS84 Geodesic Distance)
   │     ├──> zoningService.ts (CoCT Development Management Scheme Rules)
   │     └──> valuationService.ts (CoCT Valuation Roll & Comparable Sales)
   │
[Data Fabric Tier]
   │
   ├──> openDataCatalogService.ts (CoCT BioNet, Heritage, Floodlines)
   └──> src/types/spatial.ts & src/types/domain.ts (SG26 Formatting & Schemas)
```

### Module Prerequisites
1. **Turf.js (`@turf/turf` v7.4.0):** Geometry union (`union`), intersect (`intersect`), and buffer (`buffer`) operations.
2. **CoCT Open Data Catalog (`openDataCatalogService.ts`):** Fast O(1) indexed dataset lookup for spatial overlays.
3. **Vincenty Geodesic Distance Engine (`spatialAnalysisBus.ts`):** Sub-meter accurate perimeter and distance calculations.

---

## Detailed Implementation Plan

### Step 1: Core Spatial Due Diligence Kernel (`src/services/planning/dueDiligenceEngine.ts`)
- Implement `analyzeParcelAssembly(parcels: ParcelGeometry[]): DueDiligenceReport`
- Perform polygon topology validation and automated union of contiguous parcel boundaries.
- Calculate aggregated site metrics: total combined area ($m^2$), combined max permissible floor area ($m^2$), max height limit ($m$), and coverage ratio ($%$).
- Execute spatial intersection queries against environmental (BioNet), heritage, and floodline overlays.

### Step 2: Interactive Due Diligence Panel (`src/components/planning/DueDiligencePanel.tsx`)
- Build a responsive panel integrated into `RightDetailDrawer.tsx`.
- Provide visual status badges (Clear, Warning, Critical) for servitude conflicts, zoning height limits, and environmental overlays.
- Include 1-click MapLibre multi-parcel outline highlighting and camera zoom centering.

### Step 3: Cryptographic Due Diligence Report Exporter (`src/services/planning/dueDiligenceExporter.ts`)
- Leverage existing `pdf-lib` dependency to generate client-side downloadable PDF Due Diligence Reports.
- Attach SHA-256 telemetry hash for audit trail verification.

---

## Acceptance Criteria

### AC-1: Polygon Union & Boundary Aggregation
- **Given** two or more adjacent Cape Town Erf parcels selected on the map,
- **When** the user clicks "Run Spatial Due Diligence",
- **Then** the engine must compute the unified boundary polygon with 0 topological self-intersections and display total combined area within $\pm 0.1\%$ accuracy.

### AC-2: Permissible Bulk & FAR Calculation
- **Given** a parcel assembly with designated zoning codes (e.g., `SR1`, `GB1`),
- **When** the due diligence analysis executes,
- **Then** the engine must return the exact CoCT DMS combined floor space allocation ($m^2$), maximum coverage area ($m^2$), and building envelope height restriction ($m$).

### AC-3: Overlay Constraint Collision Detection
- **Given** a parcel intersecting a CoCT BioNet Core Flora site or 100-year floodline overlay,
- **When** due diligence evaluation runs,
- **Then** the engine must trigger a `CRITICAL_OVERLAY_CONFLICT` warning with exact overlap square meterage and distance to boundary.

### AC-4: Performance Latency
- **Given** an assembly of up to 10 parcels,
- **When** evaluated on standard client devices,
- **Then** total spatial analysis time must complete in $< 150\text{ ms}$.

---

## Technical Risk Analysis & Mitigation Matrix

| Risk ID | Description | Severity | Impact | Mitigation Strategy |
| :--- | :--- | :--- | :--- | :--- |
| **TR-01** | **Self-Intersecting / Invalid Geometries:** Complex cadastre polygons causing Turf.js union failure. | High | Analysis Crash | Apply `@turf/clean-coords` and `unkink-polygon` sanitization prior to union operations. |
| **TR-02** | **Projection Distortion:** Area calculations distorted by Web Mercator planar projection. | Medium | Inaccurate Bulk Limits | Convert all area and perimeter computations to EPSG:32734 (UTM Zone 34S) or geodesic calculations. |
| **TR-03** | **Memory Leak in Map Overlays:** Rapid toggling of multi-parcel highlight layers causing WebGL memory exhaustion. | Low | FPS Drop | Use a single geojson source in MapLibre with dynamic feature state filtering instead of instantiating multiple sources. |

---

## Testing Strategy

1. **Unit & Mathematical Invariants Testing:**
   - Add test suite in `src/services/planning/dueDiligenceEngine.test.ts`.
   - Verify topological boundary unions, combined FAR math, and overlap calculations against known CoCT statutory parcels.
   - Run via `npx tsx src/services/planning/dueDiligenceEngine.test.ts`.

2. **GIS Quality & Regression Suite:**
   - Update `scripts/test_gis_valuation_invariants.ts` to include due diligence math assertions.

3. **Frontend E2E Visual Verification:**
   - Playwright test script verifying multi-parcel selection and Due Diligence tab rendering in `RightDetailDrawer.tsx`.

---

## Rollout, Validation & Rollback Strategy

1. **Feature Flag Control:**
   - Controlled by runtime flag `VITE_ENABLE_DUE_DILIGENCE_ENGINE=true`.

2. **Validation Strategy:**
   - Pre-release testing across 50 benchmark Cape Town commercial and residential Erf assemblies in City Bowl, Sea Point, and Bellville.

3. **Rollback Strategy:**
   - Immediate rollback by toggling `VITE_ENABLE_DUE_DILIGENCE_ENGINE=false` without requiring database schema reverts or downtime.
