# FEAT-PLN-005 Multi-Parcel Site Assembly & Cadastral Consolidation Studio Implementation Plan

> **Goal:** Deliver an end-to-end multi-parcel site assembly and cadastral consolidation studio (Backlog CW-PLN-005 / CPTO Strategic Action #1), enabling real estate developers, REIT acquisition analysts, and town planners to interactively select adjacent parcels, perform client-side polygon union, compute joint statutory bulk envelopes (CoCT DMS 2015), model rezoning scenarios, and evaluate AI statutory planning feasibility reviews.

## Executive ROI & Roadmap Analysis
- **Roadmap Context**: Following the successful delivery and verification of Search Autocomplete (synthetic SG26 canonical keys and statutory zoning badges), Flood Risk Surface & Water Table Alerts, CMA Comparable Sales Finder, and Neighborhood Profile & Accessibility Intelligence, **CW-PLN-005** represents the single highest ROI feature in the platform backlog.
- **Commercial Impact**: Unlocks high-ARR enterprise subscription tiers (R15,000–R45,000/month) for commercial brokers, REITs, and property developers. Reduces multi-parcel site assembly feasibility analysis from hours in manual spreadsheets to under 30 seconds on the map canvas.
- **Minimal Technical Risk**: Requires 0 database schema migrations. Consumes WGS84 GeoJSON parcel polygon features and leverages modular, tree-shaken `@turf/union` spatial logic already verified in `src/services/siteAssemblyService.ts`.
- **Defendable Competitive Moat**: Legacy domestic competitors (Lightstone, Property24) offer zero multi-parcel consolidation capability, providing only static single-parcel property reports.

---

## Architecture & Data Flow

```
                               ┌──────────────────────────────────────────────┐
                               │     City of Cape Town Cadastre Data Layer    │
                               │   (Offline IDB / CoCT Open Data API / GIS)   │
                               └──────────────────────┬───────────────────────┘
                                                      │
                                                      ▼
                               ┌──────────────────────────────────────────────┐
                               │       src/hooks/useSpatialSelection.ts       │
                               │  (SelectionMode: 'single'|'multi'|'lasso')   │
                               └──────────────────────┬───────────────────────┘
                                                      │
                                                      ▼
                               ┌──────────────────────────────────────────────┐
                               │      src/services/siteAssemblyService.ts     │
                               │  • mergeParcelGeometries (@turf/union)       │
                               │  • calculateScenarioBulk (CoCT DMS 2015)     │
                               │  • computeScenarioComparison (As-Is vs Prop) │
                               │  • generateStatutoryFeasibility (Gemini/Off) │
                               └──────────────────────┬───────────────────────┘
                                                      │
                       ┌──────────────────────────────┴──────────────────────────────┐
                       ▼                                                             ▼
┌──────────────────────────────────────────────┐              ┌──────────────────────────────────────────────┐
│  UI Components Layer                         │              │  Automated Verification Suites               │
│  • SiteAssemblyStudio.tsx                    │              │  • capewise-quality.regression.test.ts       │
│  • RightDetailDrawer.tsx (assembly tab)      │              │  • test_gis_valuation_invariants.ts          │
│  • MapLibre 3D Massing Extrusion Layer       │              │  • test_security_tenant_isolation.ts         │
└──────────────────────────────────────────────┘              └──────────────────────────────────────────────┘
```

---

## Detailed Dependencies

- **Spatial Calculations**: `@turf/union`, `@turf/area`, `@turf/length` (modular imports from Turf v7).
- **Zoning Lookup**: `src/utils/zoningLookup.ts` (`getZoningDetails`, `ZoningRestrictionDetails`).
- **Domain & Types**: `src/types/siteAssembly.ts` (`AssembledParcel`, `BulkScenario`, `ScenarioComparison`, `StatutoryFeasibilityReport`).
- **Service Layer**: `src/services/siteAssemblyService.ts`.
- **UI Components**: `src/components/map/SiteAssemblyStudio.tsx`, `src/components/layout/RightDetailDrawer.tsx`.
- **Map Canvas Integration**: `src/pages/app/MapPage.tsx`, `src/hooks/useSpatialSelection.ts`.
- **Testing & Quality Assurance**: `src/services/planning/capewise-quality.regression.test.ts`, `scripts/test_gis_valuation_invariants.ts`, `scripts/test_security_tenant_isolation.ts`.

---

## Testable & Unambiguous Acceptance Criteria

1. **Multi-Parcel Selection & Spatial Dissolve (`mergeParcelGeometries`)**:
   - `mergeParcelGeometries` takes an array of 1 to 20 `AssembledParcel` objects and merges their WGS84 GeoJSON polygon geometries into a single combined boundary.
   - For a single parcel, returns the original geometry and land area without extra spatial processing.
   - For multiple adjacent parcels, uses `@turf/union` to produce a unified boundary polygon/multipolygon with exact calculated area ($m^2$) and perimeter ($m$).
   - If non-adjacent parcels or topological union errors occur, safely falls back to summing individual parcel areas without throwing runtime exceptions.

2. **CoCT DMS 2015 Statutory Bulk Calculations (`calculateScenarioBulk`)**:
   - Computes Gross Leasable Area (GLA) using permissible Floor Factor ($\text{GLA} = \text{Area} \times \text{FAR}$).
   - Computes ground floor footprint ($m^2$) applying statutory max coverage percentage ($\text{Footprint} = \text{Area} \times \text{Coverage}\%$).
   - Estimates storey count ($\text{Height} / 3.2$), residential unit yield based on zoning category, and required parking bays.
   - Calculates projected Gross Development Value (GDV) using standard Cape Town rates (R28,500/m² residential, R32,000/m² commercial).
   - Computes monthly municipal property rates applying statutory CoCT FY2025 tariffs (0.0063 residential / 0.0126 commercial) and R300,000 residential rebate per residential parcel.

3. **Comparative Scenario Lift Analysis (`computeScenarioComparison`)**:
   - Computes delta variance between As-Is baseline and Proposed Rezoning scenario:
     - Floor space delta ($\Delta \text{GLA } m^2$) and percentage lift.
     - Unit count added/removed.
     - GDV lift (ZAR).
     - Monthly municipal rates variance (ZAR).
     - Parking bay requirements delta.

4. **AI Planning Review & Offline Fallback (`generateStatutoryFeasibility`)**:
   - Queries Express proxy (`POST /api/gemini`) with prompt and structured response schema for CoCT Municipal Planning By-Law evaluation.
   - Returns overall feasibility score (0–100), recommendation rating, recommended land use mix, statutory hurdles (MPBL Section 42(a) rezoning, Development Charges levies), and infrastructure impact ratings.
   - If network or API is offline/unavailable, gracefully returns a deterministic local CoCT statutory heuristic model without failing UI interactions.

5. **Topology & Invariant Protections**:
   - Output geometries must maintain EPSG:4326 coordinate order `[longitude, latitude]`.
   - Null Island `[0,0]` coordinates and malformed geometries are safely filtered.
   - All quality regression tests (`pnpm run test:quality`), GIS valuation invariants (`test_gis_valuation_invariants.ts`), security tenant isolation tests (`test_security_tenant_isolation.ts`), and build checks (`pnpm run build`) pass with 0 errors.

---

## Technical Risk Assessment & Mitigation

| Technical Risk | Impact | Likelihood | Mitigation Strategy |
| :--- | :---: | :---: | :--- |
| **Topological Gaps in Non-Adjacent Union** | Medium | Low | `mergeParcelGeometries` includes step-by-step `try-catch` blocks; if `@turf/union` fails, it falls back to MultiPolygon collection and exact arithmetic sum of areas. |
| **Upstream AI Latency / API Outage** | Low | Low | Built-in deterministic CoCT statutory fallback report in `generateStatutoryFeasibility` ensures 100% UI availability. |
| **Tariff / Rates Discrepancy** | High | Low | CoCT FY2025 tariff constants (0.0063 residential / 0.0126 commercial) are hardcoded and validated against `test_gis_valuation_invariants.ts`. |
