<!--
  FILE: docs/product/next-highest-roi-feature-analysis.md
  PURPOSE: Architectural roadmap analysis identifying the highest ROI feature to complete next.
  AUTHOR: CapeWise Product & Engineering Team
-->

# Strategic Architectural Roadmap Analysis & Next Best Feature Recommendation

## Executive Summary

This document presents an architectural roadmap evaluation of the CapeWise codebase (`docs/product/implementation-roadmap.md`, `docs/product/product-backlog-matrix.md`, `docs/product/feature-backlog.md`).

Following a full inspection of current capabilities:
- **P0-1 & P0-2 Features** (such as search autocomplete with SG26 & statutory zoning pills in `OmniSearchPalette.tsx`, statutory CoCT rates in `coctFY2025()`, and 500m catchment buffers) are fully delivered and verified in the codebase.
- **Highest ROI Next Feature Identified**:
  > **Interactive Comparable Sales Studio Filtering & Real Cadastre Integration in RightDetailDrawer (`CW-VAL-002-ENH` / Backlog P1-2)**

---

## 1. Roadmap & Codebase Analysis

### Current Application State
1. **Property Search & Cadastre**: `OmniSearchPalette.tsx` delivers sub-16ms type-ahead search with 26-character Surveyor-General keys (`formatSyntheticSg26`), statutory zoning pills, low-lying stormwater hazard indicators, and 0ms offline cadastre caching.
2. **Statutory Municipal Valuation**: `SpatialComputationService.coctFY2025()` canonicalized CoCT FY2025 property rates, indigent rebates, and fixed utility tariffs across all UI components.
3. **Property Detail Drawer (`RightDetailDrawer.tsx`)**: Hosts comprehensive analyst tabs (`overview`, `ai`, `massing3d`, `planning`, `tax`, `assembly`, `market`, `comparables`, `chronology`). However, the `comparables` tab currently generates inline synthetic mock candidates instead of rendering the production-grade `ComparableSalesFinder` component.

### Feature ROI & Selection
- **Feature Name**: `CW-VAL-002-ENH` (Interactive Comparable Sales Studio Filtering & Real Cadastre Integration in RightDetailDrawer).
- **User Value**: **Extremely High (9.5/10)** — Property valuers, acquisition managers, and land surveyors need to dynamically filter comparables by radius (500m to 5km), transaction window, and zoning strictness, drawing from actual CoCT cadastre records rather than inline mock data.
- **Technical Risk**: **Minimal (1/10)** — `ComparableSalesFinder.tsx` is already implemented with 100-point candidate scoring, Turf geodesic distance calculations, and confidence badges. Embedding it into `RightDetailDrawer.tsx` requires zero schema changes and provides immediate user utility.

---

## 2. Comprehensive Dependency Map

```
┌────────────────────────────────────────────────────────┐
│              CoCT Cadastre Data Layer                  │
│ (Offline Cadastre IDB / CORE_CAPE_TOWN_SEED_FIXTURES)  │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│           SpatialComputationService.ts                 │
│  - coctFY2025() Valuation Matrix                        │
│  - filterComparableSales() Radius & Variance Stats     │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│      src/components/property/ComparableSalesFinder.tsx  │
│  - Interactive Filter Controls (Radius, Zoning, Window) │
│  - Multi-Factor 100-pt Scoring Matrix                  │
│  - Map Fly-To Event Dispatcher ('map:center-on-feature')│
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│     src/components/map/RightDetailDrawer.tsx           │
│  - Embeds ComparableSalesFinder inside 'comparables' tab│
└────────────────────────────────────────────────────────┘
```

---

## 3. Unambiguous Acceptance Criteria

1. **Real Cadastre Integration**:
   - Selecting the `comparables` tab in `RightDetailDrawer.tsx` renders the `ComparableSalesFinder` component, querying real offline cadastre records and seed fixtures around the selected parcel's centroid.
2. **Interactive Controls**:
   - `ComparableSalesFinder` presents interactive search radius selectors (500m, 1km, 2km), zoning match toggle, area delta, and valuation variance filters.
3. **Map Navigation Synergy**:
   - Clicking "Focus Map" on any candidate dispatches a `map:center-on-feature` custom event on `window` containing EPSG:4326 `[longitude, latitude]` coordinates to trigger smooth map fly-to navigation.
4. **Data Honesty**:
   - Candidate roll valuations are marked with `COMPUTED` confidence badges (CoCT FY2025 Roll), while missing transaction prices display `UNAVAILABLE` badges without fabricating fake transaction data.

---

## 4. Risk Matrix & Testing Strategy

| Risk | Impact | Likelihood | Mitigation |
| :--- | :--- | :--- | :--- |
| Sparse candidates in rural/outlying zones | Medium | Low | Auto-relax search buffer up to 2km when fewer than 5 candidates are returned. |
| Non-responsive layout in drawer | Low | Low | Use flex-wrap and responsive grid layouts tested on narrow viewports. |

### Verification
1. Run `pnpm lint` (`eslint src/ && tsc --noEmit`).
2. Run `pnpm exec tsx scripts/test_gis_valuation_invariants.ts`.
