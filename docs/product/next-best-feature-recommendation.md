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
 *   - 2. Next Best Feature Selection & Strategic ROI (CW-PLN-005)
 *   - 3. Implementation Plan
 *   - 4. Comprehensive Dependency Map
 *   - 5. Testable & Unambiguous Acceptance Criteria
 *   - 6. Technical Risk Assessment & Mitigation Matrix
 *   - 7. Testing & Verification Strategy
 *   - 8. Release & Rollout Plan (Validation & Rollback)
 *
 * DEPENDENCIES:
 *   - docs/product/implementation-roadmap.md
 *   - docs/product/product-backlog-matrix.md
 *   - docs/architecture/cpto-strategic-recommendations.md
 *   - docs/gis/map-centric-workflow-audit.md
 *   - ARCHITECTURE.md
 *   - HANDOVER.md
 * ============================================================
 */

# Architectural Analysis & Next Best Feature Recommendation

## Executive Summary

This document presents a comprehensive analysis of the current CapeWise application architecture, system codebase, and implementation roadmap (`docs/product/implementation-roadmap.md`, `docs/product/product-backlog-matrix.md`, `docs/architecture/cpto-strategic-recommendations.md`).

Following the successful completion of Phase 0–3 capabilities (including P0 Enhanced Search Autocomplete, P0 Flood Risk Surface & Water Table Alerts, P1 CMA Comparable Sales Studio, and P1 Unified Context Rail), the single **"Next Best Feature"** to deliver next with the highest business ROI and minimal implementation risk is:

> **Multi-Parcel Site Assembly & Cadastral Consolidation Studio (Backlog CW-PLN-005 / CPTO Strategic Action #1)**

---

## 1. Architecture & Implementation Roadmap Analysis

### Current Application Architecture State
- **Frontend Stack**: React 19 single-page application, MapLibre GL JS 6.12 vector canvas, Tailwind CSS 4, Radix UI primitives, Framer Motion, and Turf.js 7.4 spatial engine.
- **Backend API**: Express 5 on Azure App Service (`capewise-fd-dev-api.azurewebsites.net`), Firebase Auth (`verifyIdToken`), Firestore persistence, and Cloud SQL PostgreSQL / PostGIS spatial engine.
- **Cadastre & Search Layer**: Dual-tier caching combining an offline-first IndexedDB cadastre store (`searchOfflineCadastre`, 0ms latency), live City of Cape Town Open Data feature endpoints (`searchCCTParcels`), and Algolia search index (`properties_index`).
- **Domain Foundation**: `src/types/domain.ts` enforces EPSG:4326 `[longitude, latitude]` WGS84 coordinate invariants, branded `ParcelId`/`ErfId` types, canonical 26-character Surveyor-General key generation (`formatSyntheticSg26`), and statutory CoCT General Valuation FY2025 rates calculations (`coctFY2025`).

### Roadmap Alignment & Current Capabilities
- **Completed Phases**: Phase 0 (Research & Inventory), Phase 1 (Agent-Core Skeleton + POC 6), Phase 2 (Evidence & Multi-Source Queries), Phase 3 (Environmental + AI Intelligence & Neighborhood Profile).
- **Recent Product Wins**:
  - P0 Search Autocomplete with 26-char SG26 keys & statutory zoning badges (`useErfSearch.ts`, `OmniSearchPalette.tsx`).
  - P0 Flood Risk Surface & Low-Lying Stormwater Catchment Alerts (`evaluateFloodAndWaterTableRisk`, `FloodWaterTableRiskCard.tsx`).
  - P1 Interactive CMA Comparable Sales Studio (`filterAndRankComparables`, `ComparableSalesFinder.tsx`).
  - P1 Unified Context Rail (`MapRightRail.tsx`, `RightDetailDrawer.tsx`).
- **Market Whitespace & Opportunity**: `docs/competitive/competitor-feature-gaps.md` identifies multi-parcel consolidation as **GAP-10** (Weighted CPS: **102.7**), where legacy listing platforms (Lightstone, Property24) offer zero capability. Commercial developers and urban planners currently evaluate multi-ERF consolidation deals manually in external spreadsheets.

---

## 2. Next Best Feature Selection & Strategic ROI Justification

### Selected Feature: Multi-Parcel Site Assembly & Cadastral Consolidation Studio (`CW-PLN-005`)

| Dimension | Assessment |
| :--- | :--- |
| **Feature ID** | `CW-PLN-005` / CPTO Strategic Action #1 |
| **Capability** | Enable interactive multi-parcel selection (Shift+Click / lasso) on the MapLibre canvas, compute real-time spatial boundary union (`turf.union`), and display consolidated site land area ($m^2$), aggregate statutory Gross Floor Area (GFA $m^2$), total CoCT General Valuation (GV2025 R-value), and combined monthly municipal rates & utility scorecards inside `SiteAssemblyStudio.tsx` / `RightDetailDrawer.tsx`. |
| **Target Users** | Commercial Property Developers, Real Estate Investment Trusts (REITs), Land Surveyors, Urban Planners, Municipal Advisory Consultants. |
| **User Value** | **Extremely High (9.8/10)** — Reduces multi-parcel feasibility analysis from hours in external spreadsheets to < 30 seconds directly on the interactive map canvas. |
| **Commercial ROI** | **Highest ROI in Backlog** — Directly unlocks high-ARR enterprise subscription tiers (R15,000–R45,000/month) for commercial dealmakers and development firms. |
| **Technical Risk** | **Minimal to Low (2/10)** — Operates client-side using `@turf/union` with fallback guards; reuses existing `ParcelRecord` domain model, `coctFY2025()` statutory rates engine, and `ZoningEnvelopeMassingService.ts` DMS 2015 calculators with zero database schema changes required. |

---

## 3. Step-by-Step Implementation Plan

### Phase 1: State Management & Map Canvas Multi-Selection (Days 1–2)
1. **Selection State Hook (`useParcelAssembly.ts`)**:
   - Maintain active array of selected `ParcelRecord` objects (`selectedParcels: ParcelRecord[]`).
   - Implement toggle (`toggleParcel(parcel)`), add (`addParcel(parcel)`), remove (`removeParcel(parcelId)`), and clear (`clearAssembly()`) functions.
2. **Interactive Map Canvas Layer (`SiteAssemblyMapLayer.tsx`)**:
   - Wire `Shift + Click` or dedicated multi-select mode in `MapPage.tsx` / `MapLibreCanvas.tsx`.
   - Render multi-selected parcel highlights (`fill-color: #8b5cf6`, `fill-opacity: 0.35`) and merged outer boundary outline (`line-color: #7c3aed`, `line-width: 3`).

### Phase 2: Client-Side Spatial Union & Statutory Aggregation Engine (Days 3–4)
1. **Boundary Dissolve via `@turf/union`**:
   - Pass geometries of selected parcels into `@turf/union` (using Turf v7 `featureCollection` format).
   - Validate merged polygon topology with `turf.kinks()` to prevent self-intersecting artifacts; fallback to multi-polygon representation if parcels are non-contiguous.
2. **Consolidated Metrics Calculator (`assembleSiteMetrics.ts`)**:
   - Aggregate combined land area: $Area_{total} = \sum Area_i$.
   - Compute blended statutory GFA ($m^2$) based on individual DMS 2015 zoning caps (`calculateStatutoryBulk`).
   - Aggregate municipal valuations ($GV2025_{total} = \sum Valuation_i$) and calculate combined monthly property rates and utility estimates using `coctFY2025()`.

### Phase 3: Inspection Drawer UI Integration (`SiteAssemblyStudio.tsx`) (Days 5–6)
1. **Dedicated Assembly Panel in `RightDetailDrawer.tsx`**:
   - Render assembly HUD showing number of selected erven, combined land extent ($m^2$), total valuation (ZAR), and statutory GFA cap.
   - Display itemized list of assembled erven with Erf numbers, suburbs, individual land areas, zoning codes, and removal buttons.
2. **Consolidated Rates & Utilities Breakdown Card**:
   - Render combined monthly municipal rates, refuse, sewerage, and water charges with clear breakdown.
   - Provide one-click export button to generate consolidated site summary payload.

---

## 4. Comprehensive Dependency Map

```
                                  ┌──────────────────────────────────────────────┐
                                  │          City of Cape Town Cadastre          │
                                  │   (Offline Cadastre IDB / CCT Open Data)     │
                                  └──────────────────────┬───────────────────────┘
                                                         │
                                                         ▼
                                  ┌──────────────────────────────────────────────┐
                                  │             src/types/domain.ts              │
                                  │  ParcelRecord, ErfId, formatSyntheticSg26()  │
                                  └──────────────────────┬───────────────────────┘
                                                         │
                                                         ▼
                                  ┌──────────────────────────────────────────────┐
                                  │       @turf/union & @turf/helpers            │
                                  │   Spatial Polygon Union & Kink Validation    │
                                  └──────────────────────┬───────────────────────┘
                                                         │
                   ┌─────────────────────────────────────┴─────────────────────────────────────┐
                   ▼                                                                           ▼
┌──────────────────────────────────────────────┐                            ┌──────────────────────────────────────────────┐
│  src/services/SpatialComputationService.ts   │                            │src/services/ZoningEnvelopeMassingService.ts │
│     coctFY2025() Rates & Utility Matrix      │                            │  calculateStatutoryBulk() DMS 2015 Rules     │
└──────────────────────┬───────────────────────┘                            └──────────────────────┬───────────────────────┘
                       │                                                                           │
                       └─────────────────────────────────────┬─────────────────────────────────────┘
                                                             │
                                                             ▼
                                  ┌──────────────────────────────────────────────┐
                                  │      src/hooks/useParcelAssembly.ts          │
                                  │  Multi-Select State & Assembly Aggregation   │
                                  └──────────────────────┬───────────────────────┘
                                                         │
                   ┌─────────────────────────────────────┴─────────────────────────────────────┐
                   ▼                                                                           ▼
┌──────────────────────────────────────────────┐                            ┌──────────────────────────────────────────────┐
│   src/components/planning/SiteAssemblyUI.tsx  │                            │    capewise-quality.regression.test.ts       │
│   (Map Multi-Select Layer & Detail Panel)    │                            │    (Site Assembly Spatial Assertions)        │
└──────────────────────────────────────────────┘                            └──────────────────────────────────────────────┘
```

---

## 5. Testable & Unambiguous Acceptance Criteria

1. **Multi-Parcel Selection & Disambiguation**:
   - Users can select multiple adjacent or non-adjacent parcels on the map canvas via Shift+Click or panel button.
   - Unselecting a parcel instantly updates the assembly selection list and recalculates metrics without page reload.

2. **Client-Side Spatial Polygon Union**:
   - When 2 or more contiguous parcels are selected, the system calculates a merged outer boundary geometry via `@turf/union`.
   - The merged boundary polygon must be topologically valid (`turf.kinks` returns 0 self-intersections).
   - Non-contiguous parcel selections fall back gracefully to a `MultiPolygon` feature representation without throwing runtime errors.

3. **Statutory & Financial Metric Aggregation**:
   - Assembled land area ($m^2$) equals the exact sum of individual parcel extents ($\pm 0.1\text{ m}^2$).
   - Total site municipal valuation (ZAR) equals the exact sum of individual CoCT General Valuation (GV2025) roll values.
   - Consolidated monthly rates and utility estimates strictly comply with CoCT FY2025 tariff bands.
   - Total permissible GFA ($m^2$) correctly applies DMS 2015 statutory floor factors ($FAR$) and statutory caps for each zoning envelope.

4. **UI Accessibility & WCAG 2.1 AA Compliance**:
   - All interactive controls (selection toggles, item removal buttons, clear buttons) must have explicit `type="button"`, `aria-label`, and `focus-visible` focus ring indicators.
   - Contrast ratio for assembly HUD badge tokens must meet or exceed WCAG 2.1 AA limits (4.5:1 text contrast).

---

## 6. Technical Risk Assessment & Mitigation Matrix

| Technical Risk | Impact | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Topology Kinks in `@turf/union`** | Medium | Low | Run merged result through `turf.kinks()`. If self-intersections occur, fall back to `featureCollection` / `MultiPolygon` rendering. |
| **Non-Contiguous Parcel Selection** | Low | Medium | Detect disjoint geometries using `turf.booleanIntersects`. If false, preserve individual polygons inside a `MultiPolygon` wrapper. |
| **Performance Lag on Large Sites (> 10 Erven)** | Medium | Low | Cap interactive assembly selection to 10 parcels per session. Memoize spatial union calculations via `useMemo`. |
| **Mixed Zoning Schemes in Assembly** | Low | Low | Display itemized zoning breakdown pill for each constituent parcel and highlight predominant zoning rights. |

---

## 7. Testing & Verification Strategy

1. **Automated Regression Test Suite**:
   - Add new assertions to `src/services/planning/capewise-quality.regression.test.ts` (e.g. `check('assembly/multi-parcel-union-and-rates-aggregation')`).
   - Test spatial union across Retreat Road parcel fixtures (`cct-1029` + adjacent parcel `cct-1030`), verifying non-zero merged area, zero topology kinks, and exact rates sum.

2. **Deterministic GIS Invariants Test**:
   - Execute `pnpm exec tsx scripts/test_gis_valuation_invariants.ts` to ensure coordinate transformation, Null Island rejection, and FY2025 statutory rate invariants pass without regression.

3. **Security & Tenant Isolation Test**:
   - Execute `pnpm exec tsx scripts/test_security_tenant_isolation.ts` to confirm tenant-scoped authorization checks remain 100% compliant.

4. **Static Analysis & Type Verification**:
   - Execute `pnpm run build` (`vite build && esbuild server.ts ...`) to ensure zero TypeScript or bundling errors.

---

## 8. Release & Rollout Plan

### Validation Phase
- Execute full quality test suite (`pnpm run test:quality`).
- Execute security tenant isolation suite (`pnpm exec tsx scripts/test_security_tenant_isolation.ts`).
- Execute GIS valuation invariant suite (`pnpm exec tsx scripts/test_gis_valuation_invariants.ts`).

### Rollout Strategy
- Continuous deployment via Azure App Service backend and static SPA frontend.
- Zero downtime client asset deployment.

### Rollback Strategy
- Immediate Git rollback to previous commit (`HEAD~1`) if any spatial rendering anomalies occur on legacy WebGL contexts.
