# Execution Plan: Multi-Parcel Site Assembly & Cadastral Consolidation Studio (Backlog CW-PLN-005 / CPTO Action #1)

> **Document Status:** Standard Plan Document
> **Target Feature:** Backlog CW-PLN-005 / CPTO Strategic Action #1
> **Date:** October 9, 2026
> **Authors:** Jules (Software Engineer) & CPTO

---

## Executive Summary & Strategic Justification

### Selected "Next Best Feature"
**Multi-Parcel Site Assembly & Cadastral Consolidation Studio (Backlog CW-PLN-005 / CPTO Strategic Action #1)**

### Roadmap Alignment & ROI Analysis
Following the successful completion and verification of P0 Search Autocomplete (SG26 canonical key generation and statutory zoning badges), P0 Flood Risk Surface & Water Table Alerts, P1 Interactive CMA Comparable Sales Finder, and Phase 3.5 Neighborhood Profile workflows, the single highest ROI feature to execute next with minimal risk is **Multi-Parcel Site Assembly & Cadastral Consolidation Studio**.

- **Commercial ROI:** Unlocks high-ARR enterprise subscription tiers (R15,000–R45,000/month) targeting commercial property developers, REIT acquisition analysts, and municipal town planners.
- **Workflow Impact:** Reduces multi-parcel site assembly feasibility analysis from hours in manual spreadsheets to $<30\text{ seconds}$ on the map canvas.
- **Defendable Moat:** Establishes a unique, defensible product differentiator (GAP-10, Weighted CPS: **102.7**) where legacy competitors (Lightstone, Property24) offer zero multi-parcel consolidation capability.
- **Technical Risk:** Minimal. Requires 0 database schema migrations, leverages existing EPSG:4326 GeoJSON parcel geometries, and builds directly on tree-shaken `@turf/union` and CoCT DMS 2015 bulk math engines.

---

## 1. Comprehensive Dependency Map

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
│  • SiteAssemblyStudio.tsx                    │              │  • site-assembly-feasibility.test.ts         │
│  • RightDetailDrawer.tsx (assembly tab)      │              │  • capewise-quality.regression.test.ts       │
│  • MapLibre 3D Massing Extrusion Layer       │              │  • test_security_tenant_isolation.ts         │
└──────────────────────────────────────────────┘              └──────────────────────────────────────────────┘
```

### Component Hierarchy & Module Interactions
1. **`useSpatialSelection.ts`**: Manages interactive canvas selection state (`single` | `multi` | `lasso`), holding `assembledParcels` array.
2. **`siteAssemblyService.ts`**:
   - `mergeParcelGeometries(parcels)`: Executes `@turf/union` to produce combined GeoJSON boundary polygon and calculates exact topological surface area ($m^2$) and perimeter ($m$).
   - `calculateBlendedAsIsBulk(parcels)`: Computes weighted blended FAR, max coverage %, and total permissible GLA across multi-zoning parcel clusters with topological contiguity validation.
   - `calculateScenarioBulk(areaSqm, zoningCode)`: Evaluates CoCT DMS 2015 statutory bulk rights (GLA, height, coverage %, storeys, units, parking bays, GDV, monthly property rates).
   - `computeScenarioComparison(asIs, proposed)`: Calculates percentage lift metrics in floor space, units, GDV, and rates.
   - `generateStatutoryFeasibility(...)`: Calls Express Gemini AI proxy (`POST /api/gemini`) for structured planning risk review, falling back deterministically to a local CoCT Municipal Planning By-Law model.
3. **`SiteAssemblyStudio.tsx`**: Renders multi-parcel summary drawer with Erf pills, comparative scenario sliders (As-Is baseline vs Proposed Rezoning), financial lift cards, and statutory feasibility scorecards.
4. **`RightDetailDrawer.tsx`**: Host container rendering `SiteAssemblyStudio` when 2+ parcels are selected.

---

## 2. Testable & Unambiguous Acceptance Criteria

### Criterion 1: Interactive Multi-Parcel Map Canvas Selection
- **Given** an active map session at zoom level $\ge 14$,
- **When** the user activates multi-selection mode (Shift+Click / lasso / polygon picker) and selects between 2 and 20 cadastral parcels,
- **Then** the map canvas highlights selected parcel boundaries in emerald/cyan, and `useSpatialSelection` updates `assembledParcels` containing Erf IDs, land areas ($m^2$), current zoning codes, and valuation values.

### Criterion 2: Client-Side Geometric Dissolve & Topological Union
- **Given** 2 or more selected parcel features,
- **When** `mergeParcelGeometries(parcels)` executes,
- **Then** `@turf/union` merges adjacent parcel polygons into a single outer boundary geometry (Polygon or MultiPolygon), returning exact topological area ($m^2$) and perimeter ($m$) in $< 50\text{ ms}$ execution time for up to 10 parcels.

### Criterion 3: Statutory Bulk & Rates Calculations (CoCT DMS 2015)
- **Given** combined assembled land area ($m^2$) and target zoning code (e.g. `MU2`, `GB5`, `GR4`),
- **When** `calculateScenarioBulk` or `calculateBlendedAsIsBulk` executes,
- **Then**:
  - Permissible GLA ($m^2$) $= Area \times FAR$.
  - Ground floor footprint ($m^2$) $= Area \times Coverage\%$.
  - Residential rates apply CoCT FY2025 tariff ($0.0063$) with statutory R300,000 rebate per residential parcel. Commercial rates apply tariff ($0.0126$) with $0$ rebate.

### Criterion 4: Structured Statutory Feasibility Review & Offline Fallback
- **Given** an assembled parcel scenario,
- **When** `generateStatutoryFeasibility` is invoked,
- **Then** it queries `POST /api/gemini` and returns a structured feasibility report (0–100 score, recommendation, statutory hurdles under MPBL Section 42(a) and Development Charges).
- **When** the network call fails or upstream API returns non-200,
- **Then** the service returns a deterministic local CoCT fallback report with `isOfflineFallback: true` without throwing runtime errors.

### Criterion 5: Spatial Invariants & Topology Guarantees
- **Given** output merged GeoJSON features,
- **When** evaluated through `turf.kinks`,
- **Then** zero geometry self-intersections or invalid rings are present, and Null Island `[0,0]` coordinates are rejected.

---

## 3. Technical Risk Assessment & Mitigation Matrix

| Technical Risk | Severity | Likelihood | Mitigation Strategy |
| :--- | :---: | :---: | :--- |
| **Non-Overlapping Polygon Union Exception** | Medium | Low | `mergeParcelGeometries` wraps union calls in `try-catch` blocks per parcel; if `@turf/union` throws due to topological gaps or non-contiguity, it falls back to a MultiPolygon collection and exact arithmetic sum of areas. |
| **Upstream Gemini AI Latency / Rate Limits** | Low | Low | Built-in deterministic CoCT statutory fallback model in `generateStatutoryFeasibility` ensures 100% UI uptime even during API outages. |
| **UI Drawer Performance on Large Parcel Count** | Low | Low | Virtualized parcel list in `SiteAssemblyStudio.tsx` with clear individual removal controls and aggregate metric badges. |
| **CoCT Rates Tariff Discrepancy** | High | Low | Hardcoded CoCT FY2025 tariff constants (0.0063 residential / 0.0126 commercial) strictly enforced per AGENTS.md §5 and validated via `test_gis_valuation_invariants.ts`. |

---

## 4. Multi-Tiered Testing Strategy

1. **Unit & Mathematical Invariants**:
   - `scripts/site-assembly-feasibility.test.ts`: Verifies blended FAR calculations, topological contiguity detection, and bulk lift deltas.
   - `scripts/test_gis_valuation_invariants.ts`: Verifies EPSG:4326/3857 coordinate projections, Null Island guards, topology kinks, R300k residential rates rebate deductions, and commercial vs residential rate factors.

2. **Automated Quality Regression Suite**:
   - `src/services/planning/capewise-quality.regression.test.ts`: Asserts 40+ invariants across coordinate order, topology, DMS 2015 statutory envelopes, rates calculations, and tenant isolation.

3. **Security & Tenant Isolation Suite**:
   - `scripts/test_security_tenant_isolation.ts`: Asserts 28 authorization contracts, bearer token enforcement, and tenant-scoped access controls across all endpoints and Firestore rules.

4. **Static Analysis & Type Verification**:
   - Execute `pnpm run lint` (`eslint src/ && tsc --noEmit`) to verify zero TypeScript errors or ESLint violations.

5. **Production Build Verification**:
   - Execute `pnpm run build` to verify clean Vite SPA bundling and esbuild Express server compilation.

---

## 5. Release & Rollout Plan

### Validation Phase (Pre-Flight)
1. Run all automated test suites:
   - `pnpm exec tsx scripts/site-assembly-feasibility.test.ts`
   - `pnpm exec tsx scripts/test_gis_valuation_invariants.ts`
   - `pnpm exec tsx scripts/test_security_tenant_isolation.ts`
   - `pnpm run test:quality`
2. Run full workspace build: `pnpm run build`.
3. Verify zero bundle size regressions.

### Rollout Strategy
- Continuous deployment via Azure App Service (Express backend) and Firebase Hosting (Vite React SPA).
- 0-downtime deployment with zero database schema migrations required.

### Rollback Considerations
- Feature flag toggle in `useSpatialSelection.ts` allows disabling multi-parcel selection mode instantaneously if required.
- Standard Git rollback to previous release tag (`HEAD~1`) if unexpected WebGL driver incompatibility arises on legacy mobile devices.
