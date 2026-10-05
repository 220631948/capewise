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
 *   - 6. Multi-Tier Testing Strategy
 *   - 7. Release, Validation, & Rollback Strategy
 *
 * DEPENDENCIES:
 *   - docs/product/implementation-roadmap.md
 *   - docs/product/product-backlog-matrix.md
 *   - docs/architecture/cpto-strategic-recommendations.md
 *   - src/services/siteAssemblyService.ts
 *   - src/components/map/selection/MultiParcelPortfolioSummary.tsx
 *   - src/services/planning/capewise-quality.regression.test.ts
 * ============================================================
 */

# Architectural Analysis & Next Best Feature Recommendation

## Executive Summary

This document presents a comprehensive analysis of the current CapeWise application architecture, system roadmap (`docs/product/implementation-roadmap.md`, `docs/product/product-backlog-matrix.md`, `docs/product/feature-backlog.md`), and Chief Product & Technology Officer briefing (`docs/architecture/cpto-strategic-recommendations.md`).

Following the successful completion of Priority P0 capabilities (Enhanced Search Autocomplete with SG26 keys & zoning badges, 500m Catchment Scanners, Flood Risk Surface Indicators, and Statutory CoCT Rates Integration), the single **"Next Best Feature"** to deliver next with highest commercial ROI and minimal technical risk is:

> **Multi-Parcel Site Assembly & Cadastral Consolidation Studio (`CW-PLN-005` / CPTO Strategic Action #1)**

---

## 1. Architecture & Implementation Roadmap Analysis

### Current Application Architecture State
- **Frontend Stack**: React 19, MapLibre GL JS 6.6 vector canvas, Tailwind CSS 4, Radix UI, Framer Motion, and `@turf/turf` 7.4.0 (tree-shaken modular `@turf/union`, `@turf/area`, `@turf/length`).
- **Backend API**: Express 5 on Azure App Service (`capewise-fd-dev-api.azurewebsites.net`), Firebase Auth ID Bearer Token verification (`verifyIdToken`), and Firestore NoSQL multi-tenant state storage.
- **GIS & Cadastre Engine**: WGS84 EPSG:4326 (`[longitude, latitude]`) canonical coordinate order enforced across all services and Turf operations. Offline-first IndexedDB cadastre cache (`searchOfflineCadastre`, 0ms latency) backed by CoCT Open Data API endpoints.
- **Statutory Rules & Rates Engine**: DMS 2015 zoning scheme parameter resolver (`ZoningEnvelopeMassingService.ts`) and CoCT General Valuation FY2025 municipal rates scorecard (`coctFY2025()`).

### Roadmap Alignment
- **Phase Status**: Phase 1 (Agent-Core Skeleton + POC 6), Phase 2 (Evidence Engine), Phase 3 (Environmental Intelligence), and Phase 3.5 (Neighborhood Profile) are completed and hardened.
- **Product Backlog Priority**: Area 2 & Backlog Item `CW-PLN-005` (Multi-Parcel Site Assembly & Consolidation Studio) is designated as **CPTO Strategic Action #1** in `docs/architecture/cpto-strategic-recommendations.md`.
- **Target Persona & Business Impact**: Real estate developers, REIT acquisition managers, and municipal urban planners routinely assemble 2 to 5 contiguous ERF parcels into a single development scheme. Enabling 1-click boundary dissolve (`mergeParcelGeometries`), combined statutory GFA/bulk calculation, and blended valuation scorecards unlocks enterprise-tier subscriptions (R15,000–R45,000/month).

---

## 2. Identified "Next Best Feature" & Strategic ROI

### Selected Feature: Multi-Parcel Site Assembly & Cadastral Consolidation Studio (`CW-PLN-005`)

| Dimension | Assessment |
| :--- | :--- |
| **Capability** | Multi-select adjacent cadastral parcels on the map canvas (via Shift+Click or lasso/box tool), dissolve boundaries via client-side `@turf/union`, and compute consolidated land extent ($m^2$/ha), combined statutory GFA ($m^2$), FAR lift, total municipal valuation (GV2025 R-value), and statutory rates scorecards in the inspection drawer (`MultiParcelPortfolioSummary.tsx`, `SiteAssemblyStudio.tsx`). |
| **User Value** | **Extremely High (10/10)** — Reduces multi-parcel site assembly feasibility analysis from hours in spreadsheets to <30 seconds on the interactive map canvas. Unlocks enterprise accounts. |
| **Technical Risk** | **Minimal (2/10)** — 0 database schema or migration changes required. Consumes existing modular Turf.js geometry functions (`@turf/union`, `@turf/area`, `@turf/length`) already present in `src/services/siteAssemblyService.ts`. |
| **ROI Ratio** | **Highest Commercial ROI in Roadmap** — Delivers a defendable competitive advantage over static listing platforms (Lightstone, Property24) with minimal engineering risk. |

---

## 3. Comprehensive Dependency Map

```
                               ┌──────────────────────────────────────────────────┐
                               │           MapLibre GL Vector Canvas              │
                               │        (src/pages/app/MapPage.tsx)               │
                               └────────────────────────┬─────────────────────────┘
                                                        │
                                                        ▼
                               ┌──────────────────────────────────────────────────┐
                               │      Multi-Parcel Selection Handler & UI         │
                               │(src/components/map/selection/                    │
                               │ MultiParcelPortfolioSummary.tsx)                 │
                               └────────────────────────┬─────────────────────────┘
                                                        │
                                                        ▼
                               ┌──────────────────────────────────────────────────┐
                               │        GIS Site Assembly Calculation Engine      │
                               │      (src/services/siteAssemblyService.ts)       │
                               │   mergeParcelGeometries / calculateScenarioBulk  │
                               └────────────────────────┬─────────────────────────┘
                                                        │
                      ┌─────────────────────────────────┴─────────────────────────────────┐
                      ▼                                                                   ▼
┌──────────────────────────────────────────┐                             ┌──────────────────────────────────────────┐
│      Turf.js Geometric Engine            │                             │   CoCT Statutory Zoning & Rates Engine   │
│  (@turf/union, @turf/area, @turf/length) │                             │(ZoningEnvelopeMassingService / coctFY2025)│
└──────────────────────────────────────────┘                             └──────────────────────────────────────────┘
                                                        │
                                                        ▼
                               ┌──────────────────────────────────────────────────┐
                               │       Automated Regression Test Suite            │
                               │(src/services/planning/                           │
                               │ capewise-quality.regression.test.ts)             │
                               └──────────────────────────────────────────────────┘
```

---

## 4. Testable & Unambiguous Acceptance Criteria

1. **Multi-Parcel Selection & Boundary Union**:
   - For 2 or more selected parcel polygons, `mergeParcelGeometries(parcels)` must execute a topological union via `@turf/union` with `featureCollection` inputs, returning a single outer boundary geometry feature.
   - For non-contiguous parcel selections, the engine must fall back to arithmetic area summation without throwing unhandled exceptions or returning `NaN`.

2. **Aggregated Valuation & Statutory Bulk Mathematics**:
   - Combined portfolio valuation (`totalValuation`) must equal the exact sum of `valuationZar` across selected parcels.
   - Total land extent (`totalExtent`) must be formatted in hectares (`ha`) when $\ge 10,000\text{ m}^2$, and square meters ($\text{m}^2$) otherwise.
   - Blended rate per m² (`blendedRatePerSqm`) must be calculated as `Math.round(totalValuation / totalExtent)` when `totalExtent > 0`, returning `0` when `totalExtent === 0`.
   - Proposed rezoning scenarios (e.g. As-Is SR1 vs Proposed MU1) must compute permissible GLA, FAR, height, unit yield, required parking bays, and CoCT monthly property rates using statutory tariff factors ($0.0063$ residential, $0.0126$ commercial).

3. **Rendering & Performance Invariants**:
   - Polygon union computation and portfolio KPI re-calculation must complete within $<16\text{ ms}$ per frame for up to 10 selected parcels.
   - All monetary figures must be formatted in South African Rand (`R X,XXX,XXX`).

---

## 5. Technical Risk Assessment & Mitigation Matrix

| Technical Risk | Impact | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Concave / Self-Intersecting Polygon Kinks** | Medium | Low | Wrap `@turf/union` in `try/catch` block inside `siteAssemblyService.ts`, accumulating fallback area sum if union fails. |
| **Disjoint Non-Contiguous Selections** | Low | Low | Fall back gracefully to multi-polygon aggregation and exact arithmetic area summation. |
| **Missing / Null Property Attributes** | Low | Low | Defensive numerical fallbacks (`typeof p.valuationZar === 'number' ? p.valuationZar : 0`). |
| **TypeScript Arithmetic Operator Mismatch** | Low | Low | Guard zoning count and percentage calculations with explicit numeric conversion (`countVal / totalVal`). |

---

## 6. Multi-Tier Testing Strategy

1. **Automated Quality Regression Suite**:
   - Execute `pnpm run test:quality` (`tsx src/services/planning/capewise-quality.regression.test.ts`).
   - Assertion #37 (`planning/site-assembly-cadastral-consolidation`) validates multi-parcel topological union, combined land extent math, statutory bulk calculations, and scenario lift deltas.

2. **Static Analysis & Type Checking**:
   - Run `pnpm run lint` and `npx tsc --noEmit` to verify 0 TypeScript build errors.

---

## 7. Release, Validation, & Rollback Plan

### Pre-Flight Validation
- Confirm clean build execution via `pnpm run build`.
- Verify all 41 automated regression assertions pass cleanly (`pnpm run test:quality`).

### Rollout Strategy
- Continuous deployment via existing pipeline (Azure App Service for Express backend, Firebase Hosting for React SPA).
- Zero-downtime client-side bundle deployment.

### Rollback Strategy
- Immediate Git rollback (`git revert HEAD`) if client-side rendering anomalies occur in legacy browser WebGL contexts.
