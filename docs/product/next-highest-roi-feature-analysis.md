<!--
  FILE: docs/product/next-highest-roi-feature-analysis.md
  PURPOSE: Architectural roadmap analysis identifying Backlog Priority P1-2 (Interactive Comparable Sales CMA Panel in Property Inspection Drawer) as the highest ROI next feature with minimal risk.
  LAST UPDATED: 2026-09-27
-->

# Architectural Roadmap Analysis & Next Highest ROI Feature Recommendation

## Executive Summary

This document presents an architectural roadmap analysis of the CapeWise platform. Based on an audit of the current codebase (`src/components/map/RightDetailDrawer.tsx`, `src/components/valuation/ComparableSalesPanel.tsx`, `src/services/SpatialComputationService.ts`), user workflow impact, and operational risk, the next highest ROI feature ready for delivery with minimal technical risk is:

> **Interactive Comparable Sales (CMA) Studio Filtering & Recency/Zoning Controls in Property Inspection Drawer (Backlog Item CW-VAL-002-ENH / Priority P1-2)**

---

## 1. Architectural & Implementation Roadmap Analysis

### Current Codebase & Feature State
- **Frontend Stack**: React 19, MapLibre GL JS vector canvas, Tailwind CSS 4, Radix UI, Framer Motion, Turf.js.
- **Valuation Engine**: `SpatialComputationService.filterComparableSales()` calculates distance-weighted market estimates, median price/m², confidence scores (0-100%), and valuation roll variance vs CoCT FY2025 general valuation roll.
- **Completed Core Workflows**:
  - `P0-1`: MapPage Property Due Diligence Deep-Dive (CoCT statutory rates, DMS 2015 rights, 1-click 500m catchment buffer, flood hazard indicator, Ask AI bridge).
  - `P0-2`: Enhanced Autocomplete Search Dropdown with instant SG26 codes, color-coded statutory zoning badges, and low-lying stormwater hazard pills in `OmniSearchPalette.tsx`.

### Identified Gap & Opportunity
While the underlying CMA valuation algorithm (`SpatialComputationService.filterComparableSales`) and canonical UI panel (`ComparableSalesPanel.tsx`) are established, property valuers and acquisition analysts require real-time interactive parameter adjustments (radius sliders, recency windows, zoning match toggles) directly within the Map Inspection Drawer (`RightDetailDrawer.tsx`) and Property Detail pages without page refreshes.

---

## 2. Highest ROI Feature Selection & ROI Ratio Justification

### Selected Feature: Interactive Comparable Sales (CMA) Studio Filtering (CW-VAL-002-ENH)

| Evaluation Dimension | Assessment |
| :--- | :--- |
| **Capability** | Surface real-time CMA studio controls (250m–2000m radius slider, 6/12/24/All month recency selector, and same-zoning toggle) inside the property inspection drawer and valuation tabs. |
| **User Value** | **Extremely High (9.5/10)** — Comparable sales analysis is the primary decision-driver for commercial buyers, valuers, and developers determining market value vs municipal assessment roll. |
| **Technical Risk** | **Minimal (1/10)** — 0 backend schema changes. Utilizes pure client-side spatial computation in `SpatialComputationService.ts` and stateful hooks. |
| **ROI Ratio** | **Highest ROI in Backlog** — Maximum immediate analytical utility delivered with low risk and zero backend infrastructure overhead. |

---

## 3. Comprehensive Implementation Plan

### Step 1: Component & State Integration
- Wire interactive state parameters (`radiusMeters`, `maxRecencyMonths`, `sameZoningOnly`) from `ComparableSalesPanel` into `RightDetailDrawer.tsx` `market` tab.
- Dispatch `map:center-on-feature` events when selecting comparable sales cards to trigger instant map fly-to navigation.

### Step 2: Auto-Expanding Radius Fallback
- When strict filtering options return 0 matching comparable sales in sparse areas, provide a graceful fallback notice with a 1-click button to expand search radius to 2,000m.

### Step 3: Accessibility & Design Tokens
- Ensure all interactive controls meet WCAG 2.1 AA guidelines with min 44px touch targets and full keyboard navigation (Enter/Space selection, focus rings).

---

## 4. Dependency Topology Map

```
┌──────────────────────────────────────────────────────────┐
│             City of Cape Town Cadastre & Sales           │
│        (Offline Cadastre Store / CoCT Valuation Roll)    │
└────────────────────────────┬─────────────────────────────┘
                             │
                             ▼
┌──────────────────────────────────────────────────────────┐
│        src/services/SpatialComputationService.ts          │
│          filterComparableSales(comps, options)           │
└────────────────────────────┬─────────────────────────────┘
                             │
                             ▼
┌──────────────────────────────────────────────────────────┐
│      src/components/valuation/ComparableSalesPanel.tsx   │
│   (Interactive Radius, Recency, Zoning, Map Fly-to)     │
└────────────────────────────┬─────────────────────────────┘
                             │
                             ▼
┌──────────────────────────────────────────────────────────┐
│      src/components/map/RightDetailDrawer.tsx            │
│                 (Market & Valuation Tab)                 │
└──────────────────────────────────────────────────────────┘
```

---

## 5. Testing & Verification Strategy

1. **Automated Unit & Regression Suite**:
   - Execute `pnpm exec tsx src/services/planning/capewise-quality.regression.test.ts` (Asserts `filterComparableSales` logic, distance weighting, and radius filtering).

2. **Static Analysis & Type Verification**:
   - Execute `pnpm lint` (`eslint src/ && tsc --noEmit`) to guarantee zero type errors or lint warnings.

3. **Accessibility Audit**:
   - Verify WCAG 2.1 AA focus rings (`focus-visible:ring-2 focus-visible:ring-focus-ring`) and `role="region"` ARIA attributes on `ComparableSalesPanel`.

---

## 6. Testable & Unambiguous Acceptance Criteria

1. **Interactive Radius & Recency Filtering**:
   - Adjusting search radius (250m–2,000m) or recency dropdown (6, 12, 24, All months) updates candidate count and distance-weighted market estimate instantly (< 16ms).

2. **Valuation Variance Badge**:
   - Renders variance percentage vs CoCT FY2025 roll with green pill for positive market premium and amber pill for lower deviation.

3. **Map Centering Navigation**:
   - Clicking any comparable sale card dispatches `map:center-on-feature` custom event on `window` containing EPSG:4326 `[lng, lat]` coordinates and zoom level 17.

4. **Zero-Result Graceful Handling**:
   - Displays clear alert indicator with option to reset filters when 0 comparable sales match strict parameters.
