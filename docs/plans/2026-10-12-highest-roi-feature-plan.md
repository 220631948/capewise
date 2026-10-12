# Highest ROI Feature Recommendation & Implementation Plan: Multi-Parcel Site Assembly & Cadastral Consolidation Studio (Backlog CW-PLN-005)

## Executive Summary & Architectural Roadmap Analysis

Following a comprehensive architectural analysis of the CapeWise AI-Spatial Intelligence implementation roadmap (`docs/product/implementation-roadmap.md`), platform backlog matrix (`docs/product/product-backlog-matrix.md`), CPTO strategic recommendations (`docs/architecture/cpto-strategic-recommendations.md`), and the current `src/` codebase, the single **highest ROI feature** that can be completed next with minimal risk is:

> **Multi-Parcel Site Assembly & Cadastral Consolidation Studio (Backlog CW-PLN-005 / CPTO Strategic Action #1)**

---

## 1. Justification & ROI Matrix

| Evaluation Dimension | Strategic Assessment |
| :--- | :--- |
| **Capability Scope** | Interactive multi-parcel map canvas selection (Shift+Click / lasso / polygon picker), dynamic client-side boundary union (`@turf/union`), aggregate statutory bulk calculation (CoCT DMS 2015 FAR, GLA, height, coverage), consolidated municipal valuation (GV2025) and property rates scorecard, plus structured Gemini AI statutory planning feasibility review with offline fallback. |
| **Commercial ROI & Value** | **Extremely High (10/10)** — Unlocks high-ARR enterprise subscription tiers (R15,000–R45,000/mo) for commercial brokers, REITs, and property developers. Reduces multi-parcel site assembly feasibility analysis from hours in manual spreadsheets to <30 seconds on map. |
| **Technical & Execution Risk** | **Minimal (2/10)** — 0 database schema migrations required. Consumes existing WGS84 GeoJSON parcel features and leverages modular `@turf/union` logic and CoCT DMS 2015 statutory rules. |
| **Competitive Moat** | **High Differentiating Moat** — Legacy competitors (Lightstone, Property24) offer zero multi-parcel consolidation capability, providing only static single-parcel property reports. |
| **ROI Ratio** | **Highest Overall ROI in Backlog** — Maximize commercial ARR expansion with minimal implementation risk. |

---

## 2. Implementation Plan & System Architecture

### Phase 1: Spatial Core & Mathematical Engine (`src/services/siteAssemblyService.ts`)
- `mergeParcelGeometries(parcels)`: Performs geometric union across selected parcel polygons (EPSG:4326) using Turf v7 `union(featureCollection)`.
- `calculateScenarioBulk(combinedAreaSqm, zoningCode, overrides)`: Calculates aggregate statutory Development Management Scheme (DMS 2015) rights:
  - Total Permissible Gross Leasable Area (GLA $m^2$).
  - Ground floor footprint ($m^2$) based on statutory max coverage %.
  - Estimated residential unit yield and required parking bays.
  - Consolidated municipal rates scorecard applying CoCT FY2025 tariffs (0.0063 residential / 0.0126 commercial) and R300k residential rebate per parcel.
- `generateStatutoryFeasibility(...)`: Queries Express Gemini proxy with deterministic local CoCT fallback for planning hurdles (MPBL Section 42(a) rezoning, Development Charges).

### Phase 2: Selection Hook & Map State (`src/hooks/useSpatialSelection.ts`)
- Support multi-parcel canvas state management: `selectionMode: 'single' | 'multi' | 'lasso' | 'box'`.
- Manage `selectedParcels: AssembledParcel[]` state array with addition, removal, and clear actions.
- Compute merged GeoJSON feature in real time for MapLibre canvas highlight layers.

### Phase 3: Inspection UI Studio (`src/components/map/SiteAssemblyStudio.tsx` & `RightDetailDrawer.tsx`)
- Render multi-parcel summary drawer inside `RightDetailDrawer.tsx`.
- Display parcel list pills with Erf numbers, individual areas ($m^2$), and zoning badges.
- Render comparative scenario sliders (As-Is baseline vs Proposed Rezoning).
- Display statutory planning review card with feasibility score (0–100), key hurdles, and infrastructure impact score.

---

## 3. Comprehensive Dependency Map

- **Data Layer**: City of Cape Town Open Data GIS Cadastre / Offline IndexedDB store (`src/services/offlineCadastreService.ts`).
- **Spatial Calculations**: `@turf/union`, `@turf/area`, `@turf/length`, `@turf/helpers` (modular tree-shaken imports from `@turf/turf` 7.4.0).
- **Domain Invariants & Rates**: `src/utils/zoningLookup.ts` (CoCT DMS 2015 statutory rules) and `src/services/SpatialComputationService.ts` (`coctFY2025` rates engine).
- **AI Planning Proxy**: Express Gemini proxy (`POST /api/gemini` via `@google/genai`) with local deterministic fallback.
- **UI Framework**: React 19, MapLibre GL JS 6.12, Tailwind CSS 4, Radix UI.

---

## 4. Test Strategy & Verification Plan

1. **GIS & Site Assembly Invariant Tests**:
   - Run `npx tsx scripts/test_gis_valuation_invariants.ts` to verify EPSG:4326/3857 transformations, Null-Island guards, geometry topology/kinks, and CoCT FY2025 rates calculations.
   - Run `npx tsx scripts/test_gis_site_assembly.ts` to assert multi-parcel geometry union, bulk lift calculation, and offline AI report fallback.

2. **Quality Regression Suite**:
   - Run `pnpm run test:quality` (`src/services/planning/capewise-quality.regression.test.ts`) across 40 passing assertions covering spatial, tenant, and valuation invariants.

3. **Security & Tenant Isolation Suite**:
   - Run `npx tsx scripts/test_security_tenant_isolation.ts` across 28 assertions to verify endpoint authorization and tenant scoping rules.

4. **Production Build Verification**:
   - Run `pnpm run build` to verify clean Vite SPA bundling and esbuild Node Express server build (`dist/server.cjs`).

---

## 5. Testable & Unambiguous Acceptance Criteria

1. **AC-1: Interactive Canvas Multi-Parcel Selection**:
   - The map selection state in `useSpatialSelection.ts` allows selecting 2 to 20 cadastral parcels via Shift+Click or multi-select toggle.
   - Selected parcels correctly populate the active assembly array with Erf numbers, land extents ($m^2$), current zoning codes, and valuation figures.

2. **AC-2: Client-Side Geometric Dissolve & Topological Union**:
   - `mergeParcelGeometries` executes `@turf/union` across selected parcel polygons to output a merged outer boundary geometry (Polygon or MultiPolygon).
   - Total land area equals the topological area of the merged geometry (or exact sum of constituent parcel extents if non-contiguous).
   - Merged output passes `turf.kinks` validation with 0 self-intersection geometry errors.

3. **AC-3: Consolidated Statutory & Municipal Financial Metrics**:
   - `calculateScenarioBulk` accurately calculates aggregate development rights for assembled land area based on CoCT DMS 2015 rules:
     - Permissible GLA ($m^2$) = $\text{Total Area} \times \text{FAR}$.
     - Ground Floor Footprint ($m^2$) = $\text{Total Area} \times \text{Max Coverage}\%$.
     - Estimated residential units and required parking bays.
   - CoCT municipal rates apply statutory FY2025 factors (0.0063 residential / 0.0126 commercial) with the R300k residential rebate applied per individual parcel.

4. **AC-4: AI Planning Audit with Deterministic Offline Fallback**:
   - `generateStatutoryFeasibility` queries `POST /api/gemini` and returns a structured JSON audit with overall feasibility score (0–100), recommendation rating, recommended space allocation mix, statutory By-Law hurdles, and infrastructure impact scores.
   - If network or API is offline, the service returns a deterministic local CoCT fallback report without throwing runtime exceptions.

5. **AC-5: Zero Regression Build Verification**:
   - All 28 security tenant isolation assertions, 12 site assembly assertions, 12 GIS valuation assertions, and 40 quality regression assertions pass cleanly.
   - Production build (`pnpm run build`) completes without TypeScript or esbuild errors.
