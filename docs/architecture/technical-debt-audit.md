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

**Last Updated:** 2026-09-17
**Repository:** CapeWise / GeoVerity Urban Property Intelligence Platform
**Target Runtime:** Node 22 + React 19 + Vite + Express (Azure App Service / Firebase)

---

## Executive Summary

This document provides a systematic, data-driven audit of technical debt, dead code, performance bottlenecks, accessibility issues, maintainability risks, and documentation drift across the CapeWise platform.

All findings are scored using a standardized **Business Impact (1–5) × Remediation Effort (1–5)** matrix to prioritize the **Top 10 Debt-Reduction Opportunities** for upcoming engineering sprints.

---

## 1. Dead Code & Artifact Candidates

| Item Category | Target File(s) / Path(s) | Impact / Risk | Remediation Action & Status |
| :--- | :--- | :--- | :--- |
| **Root Scratch Scripts** | `c.txt`, `fix-imports.ts`, `patch-seed.cjs`, `replace-auth.js`, `replace.cjs`, `replace.js`, `temp_fix.py`, `update_task.js` | Low impact, clutters repo root, confuses automated tooling | **RESOLVED:** Deleted temporary scratch files; moved 21 scripts to `scripts/archive/`. |
| **Ad-Hoc Test Scripts** | `test-express.cjs`, `test-express.js`, `test-key.cjs`, `test-router.cjs`, `test-router.js`, `test_arcgis2.cjs`, `test_arcgis3.cjs`, `test_cct.js`, `test_endpoints.cjs`, `test_endpoints.js`, `test_route.cjs`, `test_route.js`, `test_turf.js`, `test_urls.ts` | Moderate maintenance noise; duplicated by `scripts/` and regression suites | **RESOLVED:** Moved ad-hoc test scripts to `scripts/archive/`. Standardized on `scripts/` and `pnpm exec tsx` runners. |
| **Root Screenshot Assets** | 40+ PNG files in root (`app-admin-*.png`, `map-*.png`, `parcel-detail-*.png`, etc.) | Increases clone size and root directory noise | **RESOLVED:** Moved all 40+ root screenshot assets to `artifacts/screenshots/`. |
| **Unused Enum Members** | `EvidenceOrigin` and `EvidenceResultType` in `src/types/evidence-model.ts` | Discrepancy flagged by Knip analyzer | Prune unused enum values or consolidate into `src/types/evidence.ts`. |
| **Duplicate Component Exports** | Duplicate `default` and named exports across 23 component files (e.g., `AiProviderBadge`, `RBACGuard`, `KanbanBoard`, `LiveMvpGisCard`, `RightDetailDrawer`) | Minor bundle export overhead and import inconsistency | Standardize on named exports across `src/components/`. |

---

## 2. Documentation Drift Analysis

| Document Path | Document Claim | Actual Code State | Drift Severity | Remediation Action & Status |
| :--- | :--- | :--- | :--- | :--- |
| **`docs/ai/gemini-integration.md`** | Claimed backend was **FastAPI/Python**, frontend was **Next.js**, and local fallback was **Ollama**. | Platform uses **Express (`server.ts`)** in TypeScript, **Vite + React 19 SPA** frontend, and direct `@google/genai` integration via Express proxy with SSE agent streaming. | **HIGH** | **RESOLVED:** Completely rewritten to reflect the Express TypeScript backend proxy, React/Vite SPA integration, `@google/genai` model routing, and SSE agent streaming architecture. |
| **`docs/architecture/service-boundaries.md`** | Outdated API routes and microservice boundaries. | Routes defined centrally in `server.ts` (Azure App Service runtime). | **MEDIUM** | Sync endpoint paths and service definitions with `server.ts`. |
| **Cloud SQL Documentation** | References legacy Cloud SQL PostgreSQL connection strings & instance regions. | Production persistence uses Firestore NoSQL for real-time user state + Azure Blob Storage for uploads. | **MEDIUM** | Audit legacy PostgreSQL references across `docs/architecture/`. |
| **Theme / Color Docs** | Legacy references to `src/theme/colors.ts` and `src/theme/capeTownPalette.ts`. | Single source of truth is `src/index.css` (Tailwind CSS 4 `@theme` & CSS variables). | **LOW** | Verify all docs reference `src/index.css` as mandated in `AGENTS.md §9`. |

---

## 3. Quantified Performance & Build Resolution Bottlenecks

### A. Modular Import Resolution (`MapPage.tsx`) — RESOLVED
* **Issue:** `MapPage.tsx` previously imported from non-declared subpackages (`d3-scale`, `@turf/bbox`), causing Vite/Rolldown build resolution failures during production builds.
* **Action Taken:** Updated `MapPage.tsx` to import named exports directly from `d3` and `@turf/turf`. Verified zero build resolution errors and clean compilation across client (`vite build`) and server (`esbuild server.ts`).

### B. Client Bundle Sizes (`pnpm run build`)
Analysis of production client assets output:

| Chunk / Asset Name | Size (Uncompressed) | Gzipped Size | Description & Bottleneck Risk |
| :--- | :--- | :--- | :--- |
| **`vendor-gis`** | **1,059.49 kB** | 289.18 kB | MapLibre GL, Deck.gl, ArcGIS REST wrappers. Heavy initial loading cost. |
| **`vendor-firebase`** | **634.96 kB** | 194.24 kB | Firebase Auth & Firestore SDKs. |
| **`MapPage`** | **457.17 kB** | 125.51 kB | Main interactive WebGIS container chunk. |
| **`es` (pdfmake)** | **433.13 kB** | 180.32 kB | Client PDF generation engine. |
| **`vendor-ui`** | **354.56 kB** | 115.03 kB | Radix UI primitives and shared UI widgets. |
| **`vendor-turf`** | **346.66 kB** | 86.15 kB | Turf.js spatial calculation functions. |
| **`CartesianChart`** | **272.50 kB** | 79.14 kB | Recharts charting components. |
| **`RightDetailDrawer`** | **247.54 kB** | 56.15 kB | Property & parcel detail drawer panel. |

### C. Express Server Build Size
*   **`dist/server.cjs`**: **19.3 MB** (34.0 MB sourcemap).
*   **Cause**: `esbuild server.ts --bundle --platform=node` bundles node_modules into a single file without externalizing heavy dependencies or optimizing bundled static resources.

### D. Spatial Computation & Viewport Bottlenecks
*   **Un-memoized Spatial Filtering**: Frequent Turf polygon operations during viewport pans can cause main-thread jank. Viewport state syncing requires strict `2000ms` debouncing to prevent network loop cascades.

---

## 4. Accessibility Concerns (WCAG 2.1 Categorization)

| Severity Level | Finding Category | Affected Components & Details |
| :--- | :--- | :--- |
| **CRITICAL** | **Non-Interactive Click Handlers** | `onClick` handlers attached to `<div>` and `<span>` elements without `role="button"`, `tabIndex={0}`, or keyboard listeners (`onKeyDown`/`onKeyUp`).<br/>*Locations:* `TenantSwitcher.tsx`, `AddBookmarkDialog.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, `RightDetailDrawer.tsx`, `StreetViewCard.tsx`. |
| **HIGH** | **Missing Image Alternative Text (`alt`)** | `<img>` elements lacking `alt` attributes.<br/>*Locations:* `CollapsibleSidebar.tsx`, `FeaturePopup.tsx`, `GooglePlacePanel.tsx`, `GoogleStreetView.tsx`. |
| **HIGH** | **Icon-Only Buttons Missing Accessible Labels** | Icon buttons (`<button><X /></button>`) lacking `aria-label` or visually hidden screen reader text (`sr-only`). |
| **MEDIUM** | **Missing Collapsible State Attributes** | Sliding HUD panels (`RightDetailDrawer`, `CollapsibleSidebar`, `GisAgentPanel`, `UnifiedIntelligenceRail`) missing `aria-expanded` and `aria-controls`. |
| **LOW** | **Landmark Region Structure** | Sub-dashboards missing semantic landmark wrapper elements (`<main>`, `<nav>`, `<aside>`). |

---

## 5. Technical Debt Scoring Matrix (Impact × Effort)

### Scoring Methodology
*   **Business Impact (1 to 5):** 1 = Negligible; 2 = Low; 3 = Moderate; 4 = High; 5 = Critical (security/crash risk).
*   **Remediation Effort (1 to 5):** 1 = Trivial (<30m); 2 = Low (1-2h); 3 = Moderate (0.5-1d); 4 = High (2-3d); 5 = Complex (>3d).
*   **Debt Score:** `Impact × Effort` (Total Weighted Debt Index).
*   **ROI Priority Rank:** Higher Impact with lower Effort yields top priority.

| ID | Technical Debt Description | Category | Impact (1-5) | Effort (1-5) | Score (I × E) | Priority Tier & Status |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| **TD-01** | Replace Node `crypto` import in `ReportPreflightService.ts` | Build / Isomorphic | 4 | 1 | **4** | **Resolved** |
| **TD-02** | Fix Modular Imports for `d3` and `@turf/turf` in `MapPage.tsx` | Build / Resolution | 5 | 1 | **5** | **Resolved** |
| **TD-03** | Resolve `docs/ai/gemini-integration.md` Documentation Drift | Documentation | 4 | 2 | **8** | **Resolved** |
| **TD-04** | Clean Up Obsolete Root Scripts & Root PNG Screenshots | Maintainability | 3 | 1 | **3** | **Resolved** |
| **TD-05** | Optimize Express Server Bundle (`dist/server.cjs` 19.3 MB) | Performance / Build | 4 | 2 | **8** | Quick Win (P1) |
| **TD-06** | Fix Non-Interactive `onClick` Elements & Keyboard Accessibility | Accessibility | 4 | 2 | **8** | Quick Win (P1) |
| **TD-07** | Add Missing `alt` Attributes & ARIA Labels to UI Components | Accessibility | 3 | 1 | **3** | Quick Win (P2) |
| **TD-08** | Lazy Load / Code Split Heavy Client PDF Libraries (`pdfmake`) | Performance | 5 | 3 | **15** | Strategic Project (P1) |
| **TD-09** | Reduce `@typescript-eslint/no-explicit-any` Warnings (766 Count) | Code Quality | 3 | 3 | **9** | Strategic Project (P2) |
| **TD-10** | Optimize Spatial Computations & Viewport Render Debouncing | Performance / GIS | 4 | 3 | **12** | Strategic Project (P2) |

---

## 6. Top 10 Debt-Reduction Opportunities & Status

### Opportunity 1: Replace Node `crypto` in Browser-Targeted Services (RESOLVED)
*   **Category:** Build / Isomorphic Compatibility
*   **Status:** RESOLVED
*   **Description:** `ReportPreflightService.ts` imported Node's native `crypto` module, triggering Vite externalization warnings during client builds.
*   **Action Taken:** Implemented `sha256Sync` pure TypeScript isomorphic helper in `src/utils/cryptoUtils.ts` and updated `ReportPreflightService.ts`. Verified 0 build warnings.

### Opportunity 2: Resolve MapPage Modular Import Resolution Failures (RESOLVED)
*   **Category:** Build / Module Resolution
*   **Status:** RESOLVED
*   **Description:** `MapPage.tsx` imported from unlisted subpackages (`d3-scale`, `@turf/bbox`), causing Vite/Rolldown build resolution errors.
*   **Action Taken:** Standardized imports on `d3` and `@turf/turf` named exports. Verified clean `pnpm run build` execution.

### Opportunity 3: Remediate Documentation Drift in `docs/ai/gemini-integration.md` (RESOLVED)
*   **Category:** Documentation Integrity
*   **Status:** RESOLVED
*   **Description:** Documentation described a FastAPI/Python/Ollama/Next.js stack that did not reflect the codebase.
*   **Action Taken:** Completely rewritten to document the actual Express TypeScript proxy, React/Vite SPA integration, `@google/genai` model routing, and SSE agent streaming architecture.

### Opportunity 4: Clean Up Obsolete Root Scripts and Organize Artifacts (RESOLVED)
*   **Category:** Repository Maintainability
*   **Status:** RESOLVED
*   **Description:** 20+ scratch scripts and 40+ screenshot PNG files resided in the repository root.
*   **Action Taken:** Archived 21 obsolete scripts to `scripts/archive/`, deleted temporary scratch files (`c.txt`, `temp_fix.py`), and organized all 40+ screenshot PNG assets into `artifacts/screenshots/`.

### Opportunity 5: Optimize Express Server Bundle Size (`dist/server.cjs`)
*   **Category:** Performance / Server Architecture
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** `dist/server.cjs` is 19.3 MB because esbuild bundles node dependencies inline into a monolithic Node artifact.
*   **Remediation Steps:** Update `package.json` build script to mark heavy Node packages external (`--external:express`, `--external:@google/genai`), reducing build artifact size and startup overhead.

### Opportunity 6: Remediate Non-Interactive Click Handlers & Add Keyboard Accessibility
*   **Category:** Accessibility (WCAG 2.1)
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** Key UI components use `onClick` on non-interactive `div` or `span` elements without `role="button"`, `tabIndex`, or keyboard event listeners (`onKeyDown`).
*   **Remediation Steps:** Refactor clickable elements in `TenantSwitcher.tsx`, `AddBookmarkDialog.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, `RightDetailDrawer.tsx`, `StreetViewCard.tsx` to use proper `<button>` elements or accessible keyboard wrappers.

### Opportunity 7: Add Missing `alt` Attributes & ARIA Labels Across UI Components
*   **Category:** Accessibility (WCAG 2.1)
*   **Impact:** 3 | **Effort:** 1 | **Score:** 3
*   **Description:** `<img>` elements in `CollapsibleSidebar`, `FeaturePopup`, `GooglePlacePanel`, `GoogleStreetView` lack `alt` text. Icon buttons lack screen-reader labels.
*   **Remediation Steps:** Add descriptive `alt` tags and `aria-label` attributes across component templates.

### Opportunity 8: Code-Split Heavy Client PDF Engine (`pdfmake`)
*   **Category:** Client Performance / Bundle Size
*   **Impact:** 5 | **Effort:** 3 | **Score:** 15
*   **Description:** `es` (`pdfmake`) adds 433 kB (180 kB gzipped) to initial asset bundles even when PDF generation is not actively requested.
*   **Remediation Steps:** Dynamically import (`import('pdfmake')`) inside `pdfGenerator.ts` on-demand when the user clicks "Export PDF".

### Opportunity 9: Systematically Reduce `@typescript-eslint/no-explicit-any` Warnings
*   **Category:** Code Quality / Type Safety
*   **Impact:** 3 | **Effort:** 3 | **Score:** 9
*   **Description:** 766 explicit `any` warnings exist across spatial computation services, API routes, and admin UI components.
*   **Remediation Steps:** Replace `any` usages in `SpatialComputationService`, `SpatialAnalysisBus`, and `vectorTiles.ts` with strong domain types from `src/types/domain.ts` and `src/types/spatial.ts`.

### Opportunity 10: Optimize Viewport Spatial Computations & Debounce State Updates
*   **Category:** GIS Performance / UX
*   **Impact:** 4 | **Effort:** 3 | **Score:** 12
*   **Description:** Dense GeoJSON polygon operations during panning can block the browser main thread. Viewport state persistence must enforce `2000ms` debouncing.
*   **Remediation Steps:** Leverage `filterCollectionByBBox` (O(1) coordinate bounds checks) without Turf object allocations during live viewport pans.

---

## Conclusion & Action Plan

By executing the **Top 10 Debt-Reduction Opportunities**, the CapeWise platform has achieved:
1. **Clean build execution & zero import resolution errors** across client and server builds.
2. **Aligned Architecture Documentation** matching the production Express + Vite + React runtime and Gemini SSE streaming contracts.
3. **Clean, organized repository root** with all scratch scripts archived and screenshot assets organized into `artifacts/screenshots/`.
4. **Actionable roadmap for WCAG 2.1 AA accessibility & bundle size optimization** in upcoming sprints.
