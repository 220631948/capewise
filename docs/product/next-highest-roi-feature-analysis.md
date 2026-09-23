<!--
============================================================
FILE: docs/product/next-highest-roi-feature-analysis.md
PURPOSE:
  Architectural Roadmap Analysis and Next Best Feature Recommendation.
  Evaluates the current CapeWise codebase, implementation roadmap,
  technical risks, dependencies, testing strategy, and acceptance criteria.
============================================================
-->

# Architectural Roadmap Analysis & Next Best Feature Recommendation

## Executive Summary

Following a deep architectural review of the CapeWise repository, implementation roadmap (`docs/product/implementation-roadmap.md`), product backlog matrix (`docs/product/product-backlog-matrix.md`), and test suite (`src/services/planning/capewise-quality.regression.test.ts`), the platform has completed Phase 0 through Phase 3 and delivered Backlog Priority P0-1 (5 Retreat Road Property Due Diligence Deep-Dive) and P0-2 (Enhanced Autocomplete Search Dropdown with SG26 & Zoning Badges).

Based on a quantitative **Business Value (1–10) × Code Readiness (1–10) / (Technical Risk + Infrastructure Overhead)** evaluation, the single **Highest ROI Feature** to deliver next with minimal risk is:

> **Interactive Comparable Sales (CMA) Panel in Property Inspector Drawer (Backlog P1-2)**

---

## 1. Architectural & Codebase State Analysis

### Current Platform Architecture
- **Frontend Layer**: React 19 SPA, Vite 8, Tailwind CSS 4, Radix UI primitives, MapLibre GL JS vector canvas, and Turf.js spatial analysis engine.
- **API & Backend Layer**: Express 5 on Azure App Service (`server.ts`), Firebase Auth, and multi-tenant Firestore persistence (`EvidenceEngine.ts`).
- **GIS & Domain Engine**: EPSG:4326 `[longitude, latitude]` WGS84 coordinate invariants (`src/types/domain.ts`), branded parcel/erf types, canonical 26-character Surveyor-General keys (`formatSyntheticSg26`), and City of Cape Town FY2025 statutory rates (`coctFY2025()`).

### Completed Milestones
1. **Phase 1 & 2**: Governed AI Agent Runtime (`src/agent-core/`), evidence-backed natural language spatial queries (POC 6), and multi-tenant Firestore evidence persistence.
2. **Phase 3 & 3.5**: Server-proxied Google Solar API integration, Open-Meteo + OpenAQ air quality monitoring, and Google Places (New) neighborhood amenity proximity search with Turf geodesic distance math.
3. **Backlog Priority P0**:
   - **P0-1 (Property Inspection Drawer Deep-Dive)**: Delivered statutory CoCT rates scorecard, DMS 2015 development rights envelope, 1-click 500m catchment buffer, and Cape Flats low-lying stormwater hazard detection.
   - **P0-2 (Enhanced Autocomplete Search)**: Delivered instant 26-character SG keys, color-coded statutory zoning badges (`SR1`, `GB1`, `GR4`), suburb pills, and low-lying stormwater badges inside `OmniSearchPalette.tsx`.

---

## 2. Feature ROI Evaluation Matrix

Using our standardized evaluation formula:
$$\text{ROI Score} = \frac{\text{User Value} \times \text{Code Readiness}}{\text{Technical Risk} + \text{Infrastructure Overhead}}$$

| Feature ID | Feature Title | User Value | Technical Risk | Code Readiness | Infrastructure Overhead | ROI Score | Ranking |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **P1-2** | **Interactive Comparable Sales (CMA) Panel** | **9.5 / 10** | **2.0 / 10** | **9.5 / 10** | **1.0 / 10** | **30.08** | **#1 (Selected)** |
| **P1-1** | 3D Zoning Permitted Height Envelope Overlay | 8.0 / 10 | 3.5 / 10 | 8.0 / 10 | 2.0 / 10 | 11.64 | #2 |
| **P1-3** | Dynamic Due Diligence PDF Export Code-Splitting | 7.5 / 10 | 3.0 / 10 | 7.0 / 10 | 2.5 / 10 | 9.55 | #3 |

### ROI Justification for Feature P1-2
- **Business Impact**: Real estate investors, land valuers, and municipal planners require instant comparable market analysis (CMA) when inspecting parcels.
- **Minimal Technical Risk**: The backend algorithm (`filterAndRankComparables`) is already implemented in `src/services/valuationService.ts` and verified by regression test suite `comparables/cma-studio-radius-zoning-recency-filtering`.
- **Zero Infrastructure Overhead**: Requires 0 database schema changes or new external API subscriptions.

---

## 3. Comprehensive Dependency Map

```
                                  ┌──────────────────────────────────────────────┐
                                  │           src/types/valuation.ts             │
                                  │   (ComparableSale, FilteredAnalysis)        │
                                  └──────────────────────┬───────────────────────┘
                                                         │
                                                         ▼
                                  ┌──────────────────────────────────────────────┐
                                  │        src/services/valuationService.ts      │
                                  │    filterAndRankComparables(coords, area...) │
                                  └──────────────────────┬───────────────────────┘
                                                         │
                                                         ▼
                                  ┌──────────────────────────────────────────────┐
                                  │ src/components/valuation/ComparableSalesPanel │
                                  │ (Interactive Radius, Recency, Zoning UI)     │
                                  └──────────────────────┬───────────────────────┘
                                                         │
                                                         ▼
                                  ┌──────────────────────────────────────────────┐
                                  │   src/components/map/RightDetailDrawer.tsx   │
                                  │   (Market / Comparables Inspection Tab)      │
                                  └──────────────────────────────────────────────┘
```

---

## 4. Testable & Unambiguous Acceptance Criteria

1. **Interactive Distance & Recency Filtering**:
   - The radius slider must allow dynamic adjustments between 250m and 2000m, updating filtered sales count and distance-weighted valuation in < 16ms.
   - The recency dropdown must support filtering transactions by 6, 12, 24 months, or All dates.
   - The "Same Zoning Only" toggle button must filter sales to match the subject parcel's statutory zoning category (e.g., `SR1`).

2. **Valuation Roll Variance & Unit Price Calculation**:
   - The panel must display the distance-weighted market estimate alongside the CoCT General Valuation 2025 roll value (`coctFY2025()`).
   - The percentage variance badge must display positive market premium in emerald green (e.g., `+6.3%`) or lower/higher variance in amber/rose.
   - Each comparable transaction item in the list must render unit price (R/m²), geodesic distance from subject parcel (e.g., `180m away`), land area (m²), zoning tag, and transaction date.

3. **Coordinate & Spatial Invariants**:
   - All distance calculations must use Turf.js geodesic distance formulas on WGS84 EPSG:4326 coordinates (`[longitude, latitude]`).
   - Invalid coordinates `[0, 0]` (Null Island) or NaN coordinates must be gracefully rejected without throwing runtime exceptions.

---

## 5. Implementation Plan & Execution Steps

1. **UI Component Integration (`src/components/map/RightDetailDrawer.tsx`)**:
   - Ensure `parcelCoordinates`, `parcelAreaSqm`, `zoning`, and `municipalValuationZar` props are cleanly passed into `ComparableSalesPanel` from the selected parcel feature.
2. **Algorithm Verification (`src/services/valuationService.ts`)**:
   - Verify `filterAndRankComparables` calculates inverse-distance weighting (`1 / (distance + 50)`), median price/m², confidence category (`High`, `Moderate`, `Low`), and roll variance percentage against `coctFY2025`.
3. **Regression Testing & Verification**:
   - Execute `pnpm exec tsx src/services/planning/capewise-quality.regression.test.ts` to confirm 100% pass rate across all 35 quality gates.

---

## 6. Test Strategy & Verification Plan

- **Automated Regression Suite**:
  Run `pnpm exec tsx src/services/planning/capewise-quality.regression.test.ts`.
  Verify that the following test cases pass:
  - `valuation/comparables-filter-and-rank-algorithm`
  - `comparables/cma-studio-radius-zoning-recency-filtering`
  - `comps/ranking-and-nan-guard`
- **Static Analysis & Type Checking**:
  - Run `pnpm lint` (`eslint src/ && tsc --noEmit`) to confirm zero TypeScript compilation errors.
