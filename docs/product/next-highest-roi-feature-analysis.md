<!--
  FILE: docs/product/next-highest-roi-feature-analysis.md
  PURPOSE:
    Architectural analysis and Next Best Feature recommendation
    evaluating CapeWise GIS implementation roadmap, system architecture,
    dependency maps, technical risks, acceptance criteria, testing strategy,
    and release/rollback procedures.

  RESPONSIBILITIES:
    - Executive analysis of application architecture and roadmap priorities
    - Justify selection of "Interactive Comparable Sales CMA Panel in Property Inspection Drawer (Backlog Priority P1-2)"
    - Document full dependency map, unambiguous acceptance criteria, risk matrix, testing strategy, and rollout plan
-->

# Architectural Analysis & Next Highest ROI Feature Recommendation

## Executive Summary

This document presents an architectural evaluation and strategic feature selection for the CapeWise platform based on current system architecture (`ARCHITECTURE.md`), product backlog matrices (`docs/product/product-backlog-matrix.md`, `docs/product/feature-backlog.md`), and implementation roadmaps (`docs/product/implementation-roadmap.md`).

Following the successful delivery and verification of P0 features (such as enhanced search autocomplete with synthetic SG26 keys and zoning badges, 1-click 500m catchment buffer generation, CoCT statutory rates breakdowns, and environmental flood hazard cards), the single **"Next Highest ROI Capability"** identified for immediate delivery with minimal risk is:

> **Interactive Comparable Sales CMA Panel in Property Inspection Drawer (Backlog Priority P1-2)**

---

## 1. Architecture & Implementation Roadmap Context

### Current System Architecture
- **Frontend Stack**: React 19 SPA, MapLibre GL JS 6.6 vector canvas, Tailwind CSS 4, Radix UI primitives, Framer Motion, and Turf.js.
- **Drawer Subsystem**: `RightDetailDrawer.tsx` (`src/components/map/RightDetailDrawer.tsx`) hosts specialized tab components (`Overview`, `Zoning`, `Market`, `Environment`, `Comparables`).
- **Valuation & CMA Engine**:
  - `src/services/valuationService.ts`: Exports `filterAndRankComparables` which performs hoisted Turf reference point creation, pre-filtering (zoning, recency window), and latitude-exact cosine AABB delta guarding before `turf.distance` calls.
  - `src/components/valuation/ComparableSalesPanel.tsx`: Interactive CMA studio filtering component rendering distance-weighted sales, price/m² metrics, recency filters, and dispatching `map:center-on-feature` events for spatial fly-to navigation.
  - `src/components/property/ComparableSalesFinder.tsx`: Cadastre search and ranking component using offline cadastre queries, EPSG:4326 Turf geodesic distances, confidence badges, and radius/zoning controls.

### Roadmap & Backlog Alignment
- **Implementation Roadmap Phase**: Phase 5 (Advanced Intelligence & Comparable Sales Models).
- **Product Backlog Matrix**: Area 7 (Comparable Sales & CMA) in `docs/product/product-backlog-matrix.md` rates user value as **High (9/10)** with **Low Risk** and **Medium Complexity**.
- **User Workflow Impact**: Property valuers, real estate investors, and municipal planning analysts spend over 40% of their session time evaluating comparable transactions when inspecting selected erven. Embedding the interactive CMA panel directly inside `RightDetailDrawer.tsx` bridges map parcel selection with instant valuation intelligence without page switches.

---

## 2. Identified "Next Best Feature" & ROI Justification

### Selected Capability: Interactive Comparable Sales CMA Panel in Property Inspection Drawer

| Dimension | Assessment |
| :--- | :--- |
| **Capability** | Fully surface `ComparableSalesPanel` and `ComparableSalesFinder` within the `Market` and `Comparables` tabs of `RightDetailDrawer.tsx`, featuring live distance sliders (0.5km–5km), recency windows (6–36 months), zoning filter chips, price variance scores, and click-to-fly-to map triggers. |
| **User Value** | **Extremely High (9/10)** — Enables valuation analysts to conduct Comparative Market Analysis (CMA) directly alongside parcel zoning and rates metadata in a unified inspection workflow. |
| **Technical Risk** | **Minimal (1/10)** — Core algorithms (`valuationService.ts`, `comparableSalesService.ts`) and UI components (`ComparableSalesPanel.tsx`, `ComparableSalesFinder.tsx`) are already implemented and unit-tested in the codebase. |
| **ROI Ratio** | **Highest ROI in Backlog** — Unlocks enterprise valuation workflows leveraging existing, highly-optimized Turf spatial services with zero new external dependencies or database schema migrations. |

---

## 3. Dependency Map

```
                                  ┌──────────────────────────────────────────────┐
                                  │          City of Cape Town Cadastre          │
                                  │   Offline Cadastre IDB / CCT Sales Roll      │
                                  └──────────────────────┬───────────────────────┘
                                                         │
                                                         ▼
                                  ┌──────────────────────────────────────────────┐
                                  │     src/services/valuationService.ts         │
                                  │  filterAndRankComparables (Hoisted Turf,    │
                                  │   Cosine AABB Guard, Distance-Weighted Score)│
                                  └──────────────────────┬───────────────────────┘
                                                         │
                                                         ▼
                                  ┌──────────────────────────────────────────────┐
                                  │   src/components/valuation/                  │
                                  │   ComparableSalesPanel.tsx                   │
                                  │   (Recency Sliders, Zoning Match, Fly-To)    │
                                  └──────────────────────┬───────────────────────┘
                                                         │
                                                         ▼
                                  ┌──────────────────────────────────────────────┐
                                  │   src/components/map/RightDetailDrawer.tsx   │
                                  │   (Market & Comparables Tabs Integration)    │
                                  └──────────────────────┬───────────────────────┘
                                                         │
                       ┌─────────────────────────────────┴─────────────────────────────────┐
                       ▼                                                                   ▼
┌─────────────────────────────────────────────┐   ┌─────────────────────────────────────────────────────┐
│  Map Canvas Event Handler                   │   │  Quality & Regression Test Suite                    │
│  (window.addEventListener                   │   │  (npx tsx scripts/test_gis_valuation_invariants.ts, │
│   'map:center-on-feature')                  │   │   scripts/test_security_tenant_isolation.ts)        │
└─────────────────────────────────────────────┘   └─────────────────────────────────────────────────────┘
```

---

## 4. Testable & Unambiguous Acceptance Criteria

1. **Tab Rendering & State Synchronization**:
   - When a parcel is selected on `MapPage`, opening the `Market` or `Comparables` tab in `RightDetailDrawer` must automatically initialize comparable sales query using the target parcel's centroid `[longitude, latitude]` and statutory zoning.
   - If zero comparables are found within the initial 1km radius, the UI must display a helpful empty state with a 1-click "Expand Radius to 3km" action button.

2. **Interactive Controls & Spatial Filtering**:
   - Radius slider must allow filtering sales between `0.5km` and `5.0km` in `0.5km` increments.
   - Recency selector must support `6 months`, `12 months`, `24 months`, and `36 months` date windows.
   - "Exact Zoning Match" toggle chip must correctly restrict candidate sales to matching DMS 2015 base zones (e.g. `SR1`, `GB1`, `MU1`).

3. **Map Navigation & Event Dispatching**:
   - Clicking any comparable property card in the list must dispatch a `map:center-on-feature` `CustomEvent` on `window` containing property geometry and parcel details.
   - The map canvas must smoothly center and fly to the selected comparable property coordinates.

4. **Performance & Memory Invariant**:
   - Spatial filtering execution in `filterAndRankComparables` must complete in <15ms for up to 500 candidate sale records, utilizing cosine AABB bounding box pre-filtering before invoking geodesic distance calculations.

---

## 5. Technical Risk Assessment & Mitigation Matrix

| Technical Risk | Impact | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Sparse Data in Rural / Industrial Erven** | Medium | Low | Auto-expanding radius fallback (1km → 3km → 5km) with clear indicator badge. |
| **Un-memoized Spatial Distance Recalculation** | Medium | Low | `filterAndRankComparables` uses pre-calculated cosine AABB deltas and hoisted reference point objects. |
| **Map Event Listener Leakage** | Low | Low | Clean up `window.removeEventListener('map:center-on-feature', ...)` in React `useEffect` unmount hooks. |
| **POPIA / PII Privacy Exposure** | High | Low | Sales records display transaction date, price (ZAR), erf number, and price/m² — owner private names are strictly scrubbed at data ingestion. |

---

## 6. Testing Strategy

1. **Unit & Invariant Testing**:
   - Execute `npx tsx scripts/test_gis_valuation_invariants.ts` to assert distance weighting correctness, AABB pre-filtering accuracy, and price variance bounds.
2. **Security & Tenant Isolation Testing**:
   - Execute `npx tsx scripts/test_security_tenant_isolation.ts` to confirm zero unauthorized data leakage across multi-tenant boundaries.
3. **Static Analysis & Type Verification**:
   - Execute `pnpm lint` (`eslint src/ && tsc --noEmit`) to ensure clean compilation and type safety.

---

## 7. Release & Rollout Plan

### Validation Phase
- Execute regression test scripts (`test_gis_valuation_invariants.ts`, `test_security_tenant_isolation.ts`).
- Verify production web build via `pnpm run build`.

### Rollout Approach
- Deploy zero-downtime client update to production static hosting (Firebase Hosting) and API services (Azure App Service).
- Feature is activated by default for all authenticated property analyst roles.

### Rollback Strategy
- Immediate Git revert (`git revert HEAD`) or instant CDN static rollback to previous release tag if client map event dispatch issues occur.
