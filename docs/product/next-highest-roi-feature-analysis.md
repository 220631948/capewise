<!--
============================================================
FILE: docs/product/next-highest-roi-feature-analysis.md
PURPOSE:
  Architectural analysis and Next Best Feature recommendation
  evaluating CapeWise GIS implementation roadmap, system architecture,
  dependency maps, technical risks, acceptance criteria, testing strategy,
  and release/rollback procedures for Backlog P1-2 (Interactive Comparable
  Sales CMA Panel).

RESPONSIBILITIES:
  - Executive analysis of application architecture and roadmap priorities
  - Justify selection of "Interactive Comparable Sales (CMA) Panel in Property Inspection Drawer" (Backlog P1-2)
  - Document full dependency map, unambiguous acceptance criteria, risk matrix, testing strategy, and rollout plan

ARCHITECTURE ROLE:
  Canonical product strategy & feature recommendation artifact for engineering execution.

KEY ELEMENTS:
  - 1. Architecture & Implementation Roadmap Analysis
  - 2. Next Best Feature Selection & Strategic ROI
  - 3. Comprehensive Dependency Map
  - 4. Testable & Unambiguous Acceptance Criteria
  - 5. Technical Risk Assessment & Mitigation Matrix
  - 6. Testing Strategy
  - 7. Release & Rollout Plan (Validation & Rollback)

DEPENDENCIES:
  - docs/product/implementation-roadmap.md
  - docs/product/product-backlog-matrix.md
  - src/services/valuationService.ts
  - src/services/SpatialComputationService.ts
  - src/components/valuation/ComparableSalesPanel.tsx
============================================================
-->

# Architectural Analysis & Next Highest ROI Feature Specification

## Executive Summary

This document presents a comprehensive analysis of the current CapeWise application architecture, implementation roadmap (`docs/product/implementation-roadmap.md`), and backlog matrix (`docs/product/product-backlog-matrix.md`).

Following the completion and verification of Priority P0 items (MapPage Property Due Diligence Deep-Dive and Enhanced Search Autocomplete), the single **highest ROI feature** that can be completed next with minimal technical risk is:

> **Interactive Comparable Sales (CMA) Panel in Property Inspection Drawer with Dynamic Filters (Radius, Recency, Zoning Similarity) & Valuation Roll Variance Metrics (Backlog P1-2)**

---

## 1. Architecture & Implementation Roadmap Analysis

### Current Application Architecture State
- **Frontend Stack**: React 19, MapLibre GL JS 6.10 vector canvas, Tailwind CSS 4, Radix UI, Framer Motion, and Turf.js.
- **Backend API**: Express 5 on Azure App Service (`capewise-fd-dev-api.azurewebsites.net`), Firebase Auth, and Firestore persistence.
- **Valuation & Spatial Computation**:
  - `src/services/valuationService.ts` implements `filterAndRankComparables` with distance-weighted market estimates, median price/m² calculations, and CoCT statutory roll variance percentages.
  - `src/services/SpatialComputationService.ts` implements `computeComparableRanking` and `filterComparableSales` for multi-factor spatial candidate scoring.
- **UI Surface**: `src/components/valuation/ComparableSalesPanel.tsx` and `src/components/property/ComparableSalesPanel.tsx` mounted inside `RightDetailDrawer.tsx` on `MapPage.tsx`.

### Roadmap Alignment
- **Completed Priorities**:
  - P0-1: MapPage Property Due Diligence Deep-Dive (CoCT FY2025 rates breakdown, DMS 2015 zoning rights, 500m catchment buffer, flood hazard indicator, AI prompt bridge).
  - P0-2: Enhanced Autocomplete Search Dropdown (Instant SG26 badge, suburb pill, zoning badge, 0ms instant cadastre).
- **Next High-Impact Priority**:
  - **Backlog P1-2**: Interactive Comparable Sales (CMA) Panel in Property Inspection Drawer.
  - Valuation is the core decision driver for property investors, land valuers, and municipal analysts. Providing interactive recency, radius, and zoning similarity controls directly inside the property inspection drawer empowers users to perform instant comparative market analysis without leaving the map workspace.

---

## 2. Identified Feature & ROI Justification

### Selected Feature: Interactive Comparable Sales (CMA) Panel in Property Inspection Drawer

| Dimension | Assessment |
| :--- | :--- |
| **Capability** | Surface interactive radius sliders (250m - 2000m), max transaction recency selectors (6m, 12m, 24m, All), and same-zoning toggle buttons inside the Property Inspection Drawer (`RightDetailDrawer.tsx` / `ComparableSalesPanel.tsx`). Display distance-weighted market valuation estimates, median price/m², and valuation roll variance (% deviation vs CoCT FY2025 roll). |
| **User Value** | **Extremely High (9.5/10)** — Land valuers, estate agents, and property analysts evaluate market value against municipal rolls daily. Instant comparative filtering and variance analysis eliminates manual spreadsheet calculations. |
| **Technical Risk** | **Minimal (1/10)** — 0 backend schema changes. Directly leverages existing `filterAndRankComparables` (`src/services/valuationService.ts`) and `SpatialComputationService` functions. |
| **ROI Ratio** | **Highest ROI in Backlog** — Delivers high-value analytical capabilities to all user personas with zero infrastructure overhead. |

---

## 3. Dependency Map

```
                             ┌──────────────────────────────────────────────┐
                             │       City of Cape Town Cadastre & Sales     │
                             │      (Parcel Coordinates & Valuation Roll)   │
                             └──────────────────────┬───────────────────────┘
                                                    │
                                                    ▼
                             ┌──────────────────────────────────────────────┐
                             │     src/services/valuationService.ts         │
                             │  filterAndRankComparables(coords, options)   │
                             └──────────────────────┬───────────────────────┘
                                                    │
                                                    ▼
                             ┌──────────────────────────────────────────────┐
                             │ src/components/valuation/ComparableSalesPanel│
                             │  (Interactive Filters, Variance, Comps List) │
                             └──────────────────────┬───────────────────────┘
                                                    │
                   ┌────────────────────────────────┴────────────────────────────────┐
                   ▼                                                                 ▼
┌──────────────────────────────────────┐                           ┌──────────────────────────────────────┐
│  Property Inspection Drawer          │                           │  capewise-quality.regression.test.ts │
│  (src/components/map/RightDetail)    │                           │  (Valuation & Comps Assertions)      │
└──────────────────────────────────────┘                           └──────────────────────────────────────┘
```

---

## 4. Unambiguous & Testable Acceptance Criteria

1. **Interactive Filter Controls**:
   - The CMA panel must render an interactive radius slider allowing selection between 250m and 2000m (stepping by 250m).
   - The panel must provide a recency dropdown supporting options for 6 months, 12 months, 24 months, or All dates.
   - The panel must provide a toggle button to filter for "Same Zoning Only" matching the active parcel's zoning code.

2. **Valuation & Variance Computation**:
   - The panel must display a distance-weighted market valuation estimate calculated using inverse distance weighting ($1 / (d + 50)$).
   - The panel must display the median price per square meter ($\text{ZAR/m}^2$) of filtered comparable transactions.
   - The panel must compute and render the percentage variance ($\text{Variance} = \frac{\text{Market Estimate} - \text{Municipal Roll}}{\text{Municipal Roll}} \times 100$) with color-coded badges (green for positive market premium, amber for discount).

3. **Map Interaction & Fly-To**:
   - Clicking any comparable sale item in the ranked list must dispatch a `map:center-on-feature` event to center and focus the MapLibre viewport on the target parcel.

4. **Accessibility & WCAG AA Compliance**:
   - All interactive filter controls (inputs, buttons, select dropdowns) must carry visible focus indicators (`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500`) and WCAG 2.1 AA accessible labels (`aria-label`).

---

## 5. Technical Risk Assessment & Mitigation Matrix

| Technical Risk | Impact | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Missing / Null Valuation Data** | Low | Low | Display POPIA-exempt disclaimer and graceful `R --` fallback without throwing runtime errors. |
| **Zero Matches Under Strict Filters** | Medium | Low | Render helpful empty state with prompt advising user to expand radius or recency. |
| **Coordinate Reprojection Misalignment** | Low | Low | Enforce EPSG:4326 `[lng, lat]` coordinate invariant across all Turf distance computations. |

---

## 6. Testing & Verification Strategy

1. **Automated Regression Suite**:
   - Run `pnpm exec tsx src/services/planning/capewise-quality.regression.test.ts`.
   - Assertions `valuation/comparables-filter-and-rank-algorithm` and `comparables/cma-studio-radius-zoning-recency-filtering` verify distance weighting, recency filtering, and NaN guards.

2. **Static Type Checking**:
   - Run `pnpm exec tsc --noEmit` and `pnpm lint` to ensure zero TypeScript errors or ESLint violations in valuation services or UI components.

---

## 7. Release & Rollout Plan

### Validation Phase
- Execute regression test suite (36/36 tests passing).
- Verify clean client build via `pnpm run build`.

### Rollout Strategy
- Zero-downtime continuous deployment to Azure App Service and static host.
- Feature is immediately available to all authenticated tenant users inspecting property details.
