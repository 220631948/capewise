/**
 * ============================================================
 * FILE: docs/architecture/technical-debt-audit.md
 * PURPOSE:
 *   Comprehensive Technical Debt, Performance, Accessibility, Dead Code,
 *   and Documentation Drift Audit for CapeWise Urban Property Intelligence.
 *
 * RESPONSIBILITIES:
 *   - Quantify performance bottlenecks, bundle sizes, and architectural risks.
 *   - Identify dead code candidates and obsolete root scripts.
 *   - Report documentation drift against live code contracts.
 *   - Categorize accessibility findings by WCAG 2.1 severity.
 *   - Score technical debt using Business Impact × Remediation Effort matrix.
 *   - Deliver actionable Top 10 Debt-Reduction Opportunities.
 * ============================================================
 */

# CapeWise Technical Debt & Architecture Audit

**Last Updated:** 2026-09-22  
**Repository:** CapeWise / GeoVerity Urban Property Intelligence Platform  
**Target Runtime:** Node 22 + React 19 + Vite 8 + Express (Azure App Service / Firebase Hosting)
**Audit Scope:** Full codebase scan (`src/`, `server.ts`, `docs/`, `scripts/`, `functions/`)

---

## Executive Summary

This document provides a systematic, data-driven audit of technical debt, dead code, performance bottlenecks, accessibility concerns, maintainability risks, and documentation drift across the CapeWise platform.

All findings are evaluated using a standardized **Business Impact (1–5) × Remediation Effort (1–5)** scoring framework to establish the **Top 10 Debt-Reduction Opportunities** and track remediation progress across engineering sprints.

Recent accomplishments integrated into this audit:
- **P0 Enhanced Search Autocomplete**: Sub-16ms query relevance ranking, synthetic SG26 cadastral parsing, zoning badges, and suburb tags in `OmniSearchPalette.tsx`.
- **P0 Flood Risk Surface Visibility**: `evaluateFloodAndWaterTableRisk` service engine and `FloodWaterTableRiskCard` wired across `EnvironmentTab.tsx`, `ZoningTab.tsx`, and `RightDetailDrawer.tsx` surfacing statutory 1:50/1:100yr flood line corridors, Cape Flats low-lying stormwater catchment basins, seasonal shallow water table depth alerts (<1.5m), and Finished Floor Level (FFL) civil engineering controls.
- **P1 Unified Right Context Rail**: `MapRightRail.tsx` consolidated floating GIS agent and market chat overlays into an accessible, tabbed container.
- **P1 Parcel Statutory Badge Bar**: `ParcelStatutoryBadgeBar.tsx` delivers at-a-glance statutory property metrics (zoning, extent, rates/mo, FAR, height, flood tier).
- **Turf Sub-package Import Remediation**: Standardized sub-package imports across 9 service and hook modules (`src/source_connectors/cctOpenDataClient.ts`, `SpatialComputationService.ts`, `UdzTaxService.ts`, `ZoningEnvelopeMassingService.ts`, `HeritageService.ts`, `siteAssemblyService.ts`, `BufferAnalysisTool.tsx`, `useSpatialSelection.ts`, `useProjectHeatmap.ts`, `useErfSearch.ts`, `LandingMiniMap.tsx`) directly to canonical `@turf/turf`, restoring clean Vite production builds.

---

## 1. Dead Code & Artifact Candidates Identified

| Item Category | Target File(s) / Path(s) | Impact / Risk | Remediation Action | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Root Scratch Scripts** | `fix-imports.ts`, `patch-seed.cjs`, `replace-auth.js`, `replace.cjs`, `replace.js`, `temp_fix.py`, `update_task.js`, `update_map.js`, `update_map.cjs` | Low impact, clutters repo root, confuses automated tooling | Move to `scripts/archive/` or delete from git tracking. | Documented Candidate |
| **Ad-Hoc Root Test Scripts** | `test-express.cjs`, `test-express.js`, `test-key.cjs`, `test-router.cjs`, `test-router.js`, `test_arcgis2.cjs`, `test_arcgis3.cjs`, `test_cct.js`, `test_endpoints.cjs`, `test_endpoints.js`, `test_route.cjs`, `test_route.js`, `test_turf.js`, `test_urls.ts` | Moderate maintenance noise; duplicated by `scripts/` and quality regression suites | Consolidate into `scripts/` or standard regression test runners (`npx tsx scripts/...`). | Documented Candidate |
| **Root Screenshot Assets** | 20+ PNG files in root (`app-admin-*.png`, `map-*.png`, `parcel-detail-*.png`, etc.) | Increases clone size and root directory noise | Move to `artifacts/screenshots/` or `docs/assets/`. | Documented Candidate |
| **Deprecated UI Tool** | `BufferAnalysisTool.tsx` | Obsolete floating panel superseded by `ParametricBufferPanel.tsx` | Retain as deprecated or remove from `src/components/map/analysis/`. | Deprecated |
| **Duplicate Component Exports** | Duplicate `default` and named exports across 23 component files (e.g., `AiProviderBadge`, `RBACGuard`, `KanbanBoard`, `LiveMvpGisCard`) | Minor bundle export overhead and import inconsistency | Standardize on named exports across `src/components/`. | Partially Remediated |

---

## 2. Documentation Drift Analysis

| Document Path | Document Claim | Actual Code State | Drift Severity | Remediation |
| :--- | :--- | :--- | :--- | :--- |
| **`docs/architecture/service-boundaries.md`** & **`system-overview.md`** | Claims platform architecture is a 3-tier heterogenous stack of **Laravel 11** (PHP), **FastAPI** (Python), **Next.js**, **Celery**, **Redis**, and **PostGIS**. | Production platform uses **Node 22 + Express (`server.ts`)** API backend, **Vite 8 + React 19 SPA** frontend, **Firebase Auth / Firestore NoSQL**, and **Azure Blob Storage**. | **CRITICAL** | Rewrite architecture docs to match the actual Node 22 Express + Vite React 19 SPA + Firebase/Azure Blob production runtime. |
| **`docs/ai/gemini-integration.md`** | Updated 2026-10-02 to accurately document Express + `@google/genai` TypeScript SDK proxy + React/Vite SPA. | Verified live server routes (`/api/gemini`, `/api/spatial-analyze`). Residual debt: `@google/generative-ai` declared in `package.json` with 0 usages. | **RESOLVED / LOW DEBT** | Prune unused `@google/generative-ai` package from `package.json`. |
| **Cloud SQL / PostgreSQL Docs** | References legacy Cloud SQL PostgreSQL connection strings & instance regions in `docs/architecture/`. | Production persistence uses Firestore NoSQL for real-time user state + Azure Blob Storage for uploads. | **MEDIUM** | Audit and update legacy PostgreSQL references across `docs/architecture/`. |
| **Theme / Color Docs** | Legacy references to `src/theme/colors.ts` and `src/theme/capeTownPalette.ts`. | Single source of truth is `src/index.css` (Tailwind CSS 4 `@theme` & CSS variables). Parallel theme files deleted 2026-08-04. | **RESOLVED** | Verified in `AGENTS.md §9` and `src/index.css`. |

---

## 3. Quantified Performance Bottlenecks

### A. Client Asset Bundle Sizes (`pnpm run build`)
Quantified production client asset bundle build output:

| Chunk / Asset Name | Size (Uncompressed) | Gzipped Size | Description & Bottleneck Risk |
| :--- | :--- | :--- | :--- |
| **`vendor-gis`** | **1,064.80 kB** | 290.88 kB | MapLibre GL, Deck.gl, ArcGIS REST wrappers. Heavy initial loading cost. |
| **`vendor-firebase`** | **634.96 kB** | 194.24 kB | Firebase Auth & Firestore SDKs. Essential for auth & real-time sync. |
| **`MapPage`** | **491.72 kB** | 132.93 kB | Main interactive WebGIS container chunk. Lazy-loaded via React Suspense. |
| **`es` (`pdfmake`)** | **433.13 kB** | 180.32 kB | Client PDF generation engine. High-priority candidate for dynamic `import()`. |
| **`vendor-turf`** | **371.65 kB** | 95.20 kB | Turf.js spatial calculation functions (canonical `@turf/turf` import). |
| **`vendor-ui`** | **353.06 kB** | 114.89 kB | Radix UI primitives and shared UI widgets. |
| **`RightDetailDrawer`** | **301.54 kB** | 66.83 kB | Tabbed property context rail; lazy tab decomposed. |

### B. Express Server Build Size
*   **`dist/server.cjs`**: **20.2 MB** (35.2 MB sourcemap).
*   **Cause**: `esbuild server.ts --bundle --platform=node` bundles node_modules inline into a single CJS artifact without externalizing heavy dependencies (`express`, `@google/genai`, `@azure/storage-blob`).
*   **Target**: Mark heavy Node packages external (`--external:express`, `--external:@google/genai`, `--external:@azure/storage-blob`), reducing server build artifact size to <2 MB.

### C. Spatial Computation & Viewport Bottlenecks
*   **Un-memoized Spatial Filtering**: Dense GeoJSON polygon operations during viewport pans can cause main-thread jank. Viewport state syncing requires strict `2000ms` debouncing to prevent network loop cascades.
*   **Mitigation Applied**: `filterCollectionByBBox` provides O(1) bounding-box filtering without Turf object allocations during live viewport pans.

---

## 4. Accessibility Concerns (WCAG 2.1 AA Categorization)

| Severity Level | Finding Category | Affected Components & Details | Remediation Status |
| :--- | :--- | :--- | :--- |
| **CRITICAL** | **Non-Interactive Click Handlers** | `onClick` handlers attached to `<div>` and `<span>` elements without `role="button"`, `tabIndex={0}`, or keyboard listeners (`onKeyDown`/`onKeyUp`).<br/>*Locations:* `RightDetailDrawer.tsx` (drag handle line 661), `StreetViewCard.tsx` (preview overlay line 69), `MapPresetSelector.tsx`, `AddBookmarkDialog.tsx`. | In Progress (Remediated in `TenantSwitcher`, `MapRightRail`, `ParcelStatutoryBadgeBar`, `FloodWaterTableRiskCard`) |
| **HIGH** | **Missing Image Alternative Text (`alt`)** | `<img>` elements lacking descriptive `alt` attributes.<br/>*Locations:* `CollapsibleSidebar.tsx` (line 460), `FeaturePopup.tsx` (lines 454, 723), `GooglePlacePanel.tsx` (line 98), `GoogleStreetView.tsx` (line 48), `StreetViewCard.tsx` (lines 93, 179, 249), `StreetViewPanel.tsx` (line 87). | Documented Candidate |
| **HIGH** | **Icon-Only Buttons Missing Accessible Labels** | Icon buttons (`<button><X /></button>`) lacking `aria-label` or visually hidden screen reader text (`sr-only`). | Remediated in drawer tab bars and close triggers |
| **MEDIUM** | **Missing Collapsible State Attributes** | Sliding HUD panels (`RightDetailDrawer`, `CollapsibleSidebar`, `GisAgentPanel`, `UnifiedIntelligenceRail`) missing `aria-expanded` and `aria-controls`. | Remediated in `MapRightRail` tablist |
| **LOW** | **Landmark Region Structure** | Sub-dashboards missing semantic landmark wrapper elements (`<main>`, `<nav>`, `<aside>`, `role="region"`). | Remediated in `ParcelStatutoryBadgeBar` and `FloodWaterTableRiskCard` (`role="region"`) |

---

## 5. Technical Debt Scoring Matrix (Impact × Effort)

### Scoring Methodology
*   **Business Impact (1 to 5):** 1 = Negligible; 2 = Low; 3 = Moderate; 4 = High; 5 = Critical (security/build crash).
*   **Remediation Effort (1 to 5):** 1 = Trivial (<30m); 2 = Low (1-2h); 3 = Moderate (0.5-1d); 4 = High (2-3d); 5 = Complex (>3d).
*   **Debt Score:** `Impact × Effort` (Total Weighted Debt Index).
*   **ROI Priority Rank:** Higher Impact with lower Effort yields top priority.

| ID | Technical Debt Description | Category | Impact (1-5) | Effort (1-5) | Score (I × E) | Priority Tier | Status |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| **TD-01** | Standardize `@turf/*` imports to canonical `@turf/turf` across 9 files | Build / Isomorphic | 4 | 1 | **4** | Quick Win (P0) | **RESOLVED** |
| **TD-02** | Optimize Express Server Bundle (`dist/server.cjs` 20.2 MB) | Performance / Build | 4 | 2 | **8** | Quick Win (P1) | Planned |
| **TD-03** | Resolve `docs/architecture/service-boundaries.md` Documentation Drift | Documentation | 4 | 2 | **8** | Quick Win (P1) | Planned |
| **TD-04** | Fix Non-Interactive `onClick` Elements & Keyboard Accessibility | Accessibility | 4 | 2 | **8** | Quick Win (P1) | Partially Remediated |
| **TD-05** | Clean Up Obsolete Root Scripts & Root PNG Screenshots | Maintainability | 3 | 1 | **3** | Quick Win (P2) | Planned |
| **TD-06** | Add Missing `alt` Attributes & ARIA Labels to UI Components | Accessibility | 3 | 1 | **3** | Quick Win (P2) | Planned |
| **TD-07** | Lazy Load / Code Split Heavy Client PDF Libraries (`pdfmake` 433 kB) | Performance | 5 | 3 | **15** | Strategic Project (P1) | Planned |
| **TD-08** | Reduce `@typescript-eslint/no-explicit-any` Warnings (766 Count) | Code Quality | 3 | 3 | **9** | Strategic Project (P2) | Ongoing |
| **TD-09** | Optimize Spatial Computations & Viewport Render Debouncing | Performance / GIS | 4 | 3 | **12** | Strategic Project (P2) | In Progress |
| **TD-10** | Standardize Component Named Exports & Remove Duplicate Exports | Maintainability | 2 | 2 | **4** | Strategic Project (P3) | In Progress |

---

## 6. Top 10 Debt-Reduction Opportunities

### Opportunity 1: Standardize `@turf/*` Imports to Canonical `@turf/turf` (COMPLETED)
*   **Category:** Build / Isomorphic Compatibility
*   **Impact:** 4 | **Effort:** 1 | **Score:** 4
*   **Description:** Sub-package imports like `@turf/helpers`, `@turf/buffer`, `@turf/centroid` caused Vite build failures due to uninstalled sub-packages.
*   **Action Taken:** Updated 9 files (`cctOpenDataClient.ts`, `SpatialComputationService.ts`, `UdzTaxService.ts`, `ZoningEnvelopeMassingService.ts`, `HeritageService.ts`, `siteAssemblyService.ts`, `BufferAnalysisTool.tsx`, `useSpatialSelection.ts`, `useProjectHeatmap.ts`, `useErfSearch.ts`, `LandingMiniMap.tsx`) to import directly from canonical `@turf/turf`. Verified 100% clean production build.

### Opportunity 2: Optimize Express Server Bundle Size (`dist/server.cjs`)
*   **Category:** Performance / Server Architecture
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** `dist/server.cjs` is 20.2 MB because esbuild inline-bundles heavy Node modules.
*   **Remediation Steps:** Update `package.json` build script to mark heavy Node packages external (`--external:express`, `--external:@google/genai`, `--external:@azure/storage-blob`), reducing build artifact size to <2 MB and accelerating container deployments.

### Opportunity 3: Remediate Architecture & Service Boundaries Documentation Drift
*   **Category:** Documentation Integrity
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** `docs/architecture/service-boundaries.md` and `system-overview.md` claim a legacy Laravel/FastAPI/PostGIS 3-tier architecture.
*   **Remediation Steps:** Rewrite architecture docs to reflect the live Node 22 + Express `server.ts` API backend, Vite 8 + React 19 SPA frontend, and Firebase/Azure Blob persistence.

### Opportunity 4: Remediate Non-Interactive Click Handlers & Add Keyboard Accessibility
*   **Category:** Accessibility (WCAG 2.1 AA)
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** Clickable `div` elements (e.g. `RightDetailDrawer.tsx` drag handle, `StreetViewCard.tsx` preview overlay) lack `role="button"`, `tabIndex={0}`, and keyboard event listeners (`onKeyDown`).
*   **Remediation Steps:** Convert clickable `div` elements to semantic `<button>` elements or wrap with accessible keyboard handlers. Ensure min 44px touch targets.

### Opportunity 5: Clean Up Obsolete Root Scripts and Organize Artifacts
*   **Category:** Repository Maintainability
*   **Impact:** 3 | **Effort:** 1 | **Score:** 3
*   **Description:** Over 20 scratch scripts (`replace.js`, `test_endpoints.js`, `temp_fix.py`) and 20+ screenshot PNG files reside in the repository root.
*   **Remediation Steps:** Move root PNGs to `artifacts/screenshots/` and root test scripts into `scripts/archive/` or delete obsolete scratch files.

### Opportunity 6: Add Missing `alt` Attributes Across UI Image Components
*   **Category:** Accessibility (WCAG 2.1 AA)
*   **Impact:** 3 | **Effort:** 1 | **Score:** 3
*   **Description:** `<img>` elements in `CollapsibleSidebar.tsx`, `FeaturePopup.tsx`, `GooglePlacePanel.tsx`, `GoogleStreetView.tsx`, `StreetViewCard.tsx`, and `StreetViewPanel.tsx` lack `alt` text.
*   **Remediation Steps:** Add descriptive `alt` tags across image templates to ensure screen reader compatibility.

### Opportunity 7: Code-Split Heavy Client PDF Engine (`pdfmake`)
*   **Category:** Client Performance / Bundle Size
*   **Impact:** 5 | **Effort:** 3 | **Score:** 15
*   **Description:** `es` (`pdfmake`) adds 433 kB (180 kB gzipped) to initial asset bundles even when PDF generation is not actively requested.
*   **Remediation Steps:** Dynamically import (`import('pdfmake')`) inside `pdfGenerator.ts` on-demand when the user clicks "Export PDF".

### Opportunity 8: Systematically Reduce `@typescript-eslint/no-explicit-any` Warnings
*   **Category:** Code Quality / Type Safety
*   **Impact:** 3 | **Effort:** 3 | **Score:** 9
*   **Description:** Explicit `any` warnings exist across spatial computation services, API routes, and admin UI components.
*   **Remediation Steps:** Replace `any` usages in `SpatialComputationService`, `SpatialAnalysisBus`, and `vectorTiles.ts` with strong domain types from `src/types/domain.ts` and `src/types/spatial.ts`.

### Opportunity 9: Optimize Viewport Spatial Computations & Debounce State Updates
*   **Category:** GIS Performance / UX
*   **Impact:** 4 | **Effort:** 3 | **Score:** 12
*   **Description:** Dense GeoJSON polygon operations during panning can block the browser main thread. Viewport state persistence must enforce `2000ms` debouncing.
*   **Remediation Steps:** Leverage `filterCollectionByBBox` (O(1) coordinate bounds checks) without Turf object allocations during live viewport pans.

### Opportunity 10: Standardize Export Conventions & Remove Duplicate Exports
*   **Category:** Code Maintainability
*   **Impact:** 2 | **Effort:** 2 | **Score:** 4
*   **Description:** Knip analyzer identified 23 components exporting both `default` and named exports simultaneously.
*   **Remediation Steps:** Standardize component files on named exports, updating barrel exports and page imports across `src/pages/` and `src/components/`.

---

## Conclusion & Action Plan

By executing the **Top 10 Debt-Reduction Opportunities**, the CapeWise platform will achieve:
1. **Zero build warnings & smaller bundle sizes** (saving ~600 kB initial payload & shrinking `server.cjs`).
2. **WCAG 2.1 AA Accessibility Compliance** across all interactive controls.
3. **Aligned Architecture Documentation** matching the production Express + Vite + React runtime.
4. **Enhanced Developer Velocity & Maintainability** with clean root directories and strict TypeScript domain contracts.
