/**
 * ============================================================
 * FILE: docs/product/next-best-feature-recommendation.md
 * PURPOSE:
 *   Architectural analysis and Next Best Feature recommendation
 *   evaluating CapeWise GIS implementation roadmap, system architecture,
 *   dependency maps, technical risks, acceptance criteria, testing strategy,
 *   and release/rollback procedures.
 *
 * RESPONSIBILITIES:
 *   - Executive analysis of application architecture and roadmap priorities
 *   - Justify selection of "Multi-Parcel Site Assembly & Cadastral Consolidation Studio" (Backlog CW-PLN-005 / CPTO Strategic Action #1)
 *   - Document full dependency map, unambiguous acceptance criteria, risk matrix, testing strategy, and rollout plan
 *
 * ARCHITECTURE ROLE:
 *   Canonical product strategy & feature recommendation artifact for engineering execution.
 *
 * KEY ELEMENTS:
 *   - 1. Architecture & Implementation Roadmap Analysis
 *   - 2. Next Best Feature Selection & Strategic ROI
 *   - 3. Comprehensive Dependency Map
 *   - 4. Testable & Unambiguous Acceptance Criteria
 *   - 5. Technical Risk Assessment & Mitigation Matrix
 *   - 6. Testing Strategy
 *   - 7. Release & Rollout Plan (Validation & Rollback)
 *
 * DEPENDENCIES:
 *   - docs/product/implementation-roadmap.md
 *   - docs/product/product-backlog-matrix.md
 *   - docs/architecture/cpto-strategic-recommendations.md
 *   - docs/gis/map-centric-workflow-audit.md
 *   - docs/architecture/ARCHITECTURE.md
 *   - HANDOVER.md
 * ============================================================
 */

# Architectural Analysis & Next Best Feature Recommendation

## Executive Summary

This document presents a comprehensive analysis of the current CapeWise application architecture and implementation roadmap (`docs/product/implementation-roadmap.md`, `docs/product/product-backlog-matrix.md`, `docs/architecture/cpto-strategic-recommendations.md`, `docs/architecture/ARCHITECTURE.md`).

Following the successful completion of P0 Search Autocomplete (synthetic SG26 canonical keys and statutory zoning badges), P0 Flood Risk Surface, P1 CMA Comparable Sales Finder, and Phase 3.5 Neighborhood Profile workflows, the single **"Next Best Feature"** to deliver next is:

> **Multi-Parcel Site Assembly & Cadastral Consolidation Studio (Backlog CW-PLN-005 / CPTO Strategic Action #1)**

---

## 1. Architecture & Implementation Roadmap Analysis

### Current Application Architecture State
- **Frontend Stack**: React 19, MapLibre GL JS 6.6 vector canvas, Tailwind CSS 4, Radix UI, Framer Motion, and Turf.js 7.4 (tree-shaken modular imports `@turf/union`, `@turf/area`, `@turf/length`).
- **Backend API**: Express 5 on Azure App Service (`capewise-fd-dev-api.azurewebsites.net`), Firebase Auth (ID Bearer token verification `verifyIdToken`), and Firestore persistence with tenant isolation.
- **Cadastre & Spatial Engine**: Dual-tier caching combining an offline-first IndexedDB cadastre store (`searchOfflineCadastre`, 0ms latency), live City of Cape Town Open Data feature endpoints (`searchCCTParcels`), and high-performance O(1) bounding-box spatial filtering (`spatialFilter.ts`).
- **Domain Foundation**: `src/types/domain.ts` enforces EPSG:4326 `[longitude, latitude]` WGS84 coordinate invariants, branded `ParcelId`/`ErfId` types, and canonical 26-character Surveyor-General key generation (`C016...`).

### Roadmap Alignment (`docs/product/implementation-roadmap.md` & `cpto-strategic-recommendations.md`)
- **Completed Phases**: Phase 0 (Research), Phase 1 (Agent Core Skeleton), Phase 2 (Evidence & Multi-Source Queries), Phase 3 (Environmental Intelligence), and Phase 3.5 (Neighborhood Profile & Accessibility) are fully delivered and verified.
- **CPTO Strategic Alignment**: CPTO Strategic Action #1 (`docs/architecture/cpto-strategic-recommendations.md`) explicitly ranks **Multi-Parcel Site Assembly** as the highest ROI initiative across the entire platform backlog (Weighted CPS: **102.7**, Gap-10 in competitive matrix).
- **Target User Persona Impact**: Commercial developers, REIT dealmakers, and municipal town planners frequently evaluate multi-ERF site assembly deals (e.g. combining 3 adjacent single-residential parcels into a high-density mixed-use envelope). Giving users dynamic map selection with real-time polygon union, consolidated GLA/FAR, combined valuation, and AI planning risk reviews unlocks major enterprise workflow value.

---

## 2. Identified "Next Best Feature" & ROI Justification

### Selected Feature: Multi-Parcel Site Assembly & Cadastral Consolidation Studio (Backlog CW-PLN-005)

| Dimension | Assessment |
| :--- | :--- |
| **Capability** | Interactive multi-parcel map canvas selection (Shift+Click / lasso / polygon picker), dynamic client-side geometry union (`@turf/union`), aggregate statutory bulk calculation (CoCT DMS 2015 FAR, GLA, height, coverage), consolidated municipal valuation (GV2025) and property rates scorecard, plus structured Gemini AI statutory planning feasibility review with offline fallback. |
| **User Value** | **Extremely High (10/10)** — Unlocks high-ARR enterprise subscription tiers (R15,000–R45,000/mo) for commercial brokers, REITs, and property developers. Reduces multi-parcel site assembly feasibility analysis from hours in manual spreadsheets to <30 seconds on map. |
| **Technical Risk** | **Minimal (2/10)** — 0 database schema migrations required. Consumes existing WGS84 GeoJSON parcel features and leverages modular `@turf/union` logic already implemented and tested in `src/services/siteAssemblyService.ts`. |
| **Competitive Moat** | **High Differentiating Moat** — Legacy competitors (Lightstone, Property24) offer zero multi-parcel consolidation capability, providing only static single-parcel property reports. |
| **ROI Ratio** | **Highest Overall ROI in Backlog** — Maximize commercial ARR expansion with minimal implementation risk. |

---

## 3. Comprehensive Dependency Map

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
│  • SiteAssemblyStudio.tsx                    │              │  • test_gis_valuation_invariants.ts          │
│  • RightDetailDrawer.tsx (assembly tab)      │              │  • capewise-quality.regression.test.ts       │
│  • MapLibre 3D Massing Extrusion Layer       │              │  • test_security_tenant_isolation.ts         │
└──────────────────────────────────────────────┘              └──────────────────────────────────────────────┘
```

---

## 4. Testable & Unambiguous Acceptance Criteria

1. **Interactive Multi-Parcel Map Canvas Selection**:
   - The map selection mode toggle in `useSpatialSelection.ts` must allow users to select multiple cadastral parcels via Shift+Click or multi-select toggle across 2 to 20 adjacent or non-adjacent parcels.
   - Selected parcels must display highlighted outline geometry and populate an active `assembledParcels` array containing Erf numbers, land areas ($m^2$), current zoning codes, and valuation figures.

2. **Client-Side Geometric Dissolve & Union**:
   - `mergeParcelGeometries(parcels)` must execute `@turf/union` across all selected parcel geometries to produce a merged outer boundary geometry (Polygon or MultiPolygon).
   - The combined land extent ($m^2$) must equal the topological area of the merged geometry (or the exact arithmetic sum if parcels are non-adjacent multi-polygons).
   - Polygon merge must complete in $< 50\text{ ms}$ for up to 10 parcels.

3. **Consolidated Statutory & Financial Metrics**:
   - `calculateScenarioBulk` must calculate aggregate statutory development rights for the assembled land area using CoCT DMS 2015 zoning rules:
     - Gross Building Area (GBA) / Gross Leasable Area (GLA): $\text{Area} \times \text{FAR}$.
     - Permissible Ground Floor Coverage ($m^2$): $\text{Area} \times \text{Coverage}\%$.
     - Estimated residential unit yield and required parking bays.
   - Municipal property rates must apply statutory CoCT tariffs (0.0063 for residential, 0.0126 for commercial per AGENTS.md §5) with the R300,000 residential rebate applied per individual residential parcel.

4. **AI Statutory Feasibility Review & Offline Fallback**:
   - `generateStatutoryFeasibility` must query the Express Gemini AI proxy (`POST /api/gemini`) to return a structured JSON report with feasibility score (0–100), recommendation rating, recommended space allocation mix, statutory hurdles (By-Law Item 42(a) rezoning, Development Charges), and infrastructure impacts.
   - If the API call fails or network is offline, the service must return a deterministic local fallback report without throwing runtime exceptions.

5. **Spatial Invariant & Topology Guarantees**:
   - All output merged geometries must pass `turf.kinks` validation with 0 geometry self-intersections.
   - Null Island `[0,0]` coordinates and malformed parcel geometries must be rejected before union processing.

---

## 5. Technical Risk Assessment & Mitigation Matrix

| Technical Risk | Impact | Likelihood | Mitigation Strategy |
| :--- | :---: | :---: | :--- |
| **Non-Overlapping Polygon Union Error** | Medium | Low | `mergeParcelGeometries` wraps each step in `try-catch` blocks; if `@turf/union` fails due to topological gaps, it falls back to a MultiPolygon collection and exact arithmetic sum of areas. |
| **Upstream Gemini AI Latency / Failure** | Low | Low | Fully deterministic local CoCT statutory fallback model built directly into `generateStatutoryFeasibility` ensuring 100% UI uptime. |
| **UI Drawer Overflow on Large Parcel Count** | Low | Low | Virtualized parcel list in `SiteAssemblyStudio.tsx` with clear removal controls and aggregate badges. |
| **Rates / Valuation Tariff Discrepancy** | High | Low | Hardcoded CoCT FY2025 tariff constants (0.0063 residential / 0.0126 commercial) validated against `test_gis_valuation_invariants.ts`. |

---

## 6. Multi-Tiered Testing Strategy

1. **Automated Quality Regression Suite**:
   - Execute `pnpm run test:quality` (`src/services/planning/capewise-quality.regression.test.ts`).
   - Asserts 40+ invariants across coordinate order, topology, DMS 2015 statutory envelopes, rates calculations, and tenant isolation.

2. **GIS & Valuation Invariant Audit**:
   - Execute `pnpm exec tsx scripts/test_gis_valuation_invariants.ts`.
   - Asserts EPSG:4326 / EPSG:3857 coordinate projections, Null Island guards, topology kinks, R300k residential rates rebate deductions, and commercial vs residential rate factors.

3. **Security & Tenant Isolation Suite**:
   - Execute `pnpm exec tsx scripts/test_security_tenant_isolation.ts`.
   - Confirms API endpoint authorization, bearer token verification, and tenant-scoped Firestore document access.

4. **Static Analysis & Type Checking**:
   - Run `pnpm run lint` (`eslint src/ && tsc --noEmit`) to verify zero TypeScript compilation errors or ESLint violations.

5. **Production Build Verification**:
   - Execute `pnpm run build` to verify clean Vite SPA and esbuild Express server bundling.

---

## 7. Release & Rollout Plan

### Validation Phase (Pre-Flight)
1. Execute all automated test suites (`test:quality`, `test_gis_valuation_invariants`, `test_security_tenant_isolation`).
2. Run full workspace build (`pnpm run build`).
3. Verify zero bundle regressions or missing exports.

### Rollout Strategy
- Continuous deployment via Azure App Service (Express backend) and Firebase Hosting (Vite React SPA).
- 0-downtime client bundle update with zero database migrations.

### Rollback Considerations
- Feature flag / toggle in `useSpatialSelection.ts` allows disabling multi-parcel selection mode instantaneously.
- Immediate Git rollback to previous release tag (`HEAD~1`) if unexpected client-side spatial exception arises on legacy mobile WebGL drivers.
