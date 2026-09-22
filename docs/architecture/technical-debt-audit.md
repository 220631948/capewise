<!--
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
 *
 * ARCHITECTURE ROLE:
 *   Serves as the canonical technical debt register and engineering roadmap
 *   for architecture, performance, accessibility, and refactoring priorities.
 *
 * KEY ELEMENTS:
 *   - Dead Code & Artifact Candidates Table
 *   - Documentation Drift Analysis Table
 *   - Quantified Performance & Build Bottlenecks (Client & Server)
 *   - WCAG 2.1 Accessibility Categorization Table
 *   - Technical Debt Scoring Matrix (Impact × Effort)
 *   - Top 10 Ranked Debt-Reduction Opportunities
 *
 * DEPENDENCIES:
 *   - AGENTS.md
 *   - package.json
 *   - server.ts
 *   - src/pages/app/MapPage.tsx
 *
 * DATA FLOW:
 *   Input: Repository scan (build logs, lint reports, bundle analyzer, static code analysis).
 *   Output: Prioritized debt reduction matrix and architectural recommendations.
 *
 * CHANGE NOTES:
 *   - Updated with latest audit scan findings including build-breaking subpackage imports,
 *     missing dev dependencies, React 19 JSX prop type errors, and updated bundle metrics.
 *
 * AI AGENT NOTES:
 *   - Always update this file when resolving or discovering major technical debt items.
 * ============================================================
 */
-->

# CapeWise Technical Debt & Architecture Audit

**Last Updated:** 2026-09-17
**Repository:** CapeWise / GeoVerity Urban Property Intelligence Platform
**Target Runtime:** Node 22 + React 19 + Vite 8 + Express 5 (Azure App Service / Firebase)

---

## Executive Summary

This document provides a systematic, data-driven audit of technical debt, dead code, performance bottlenecks, accessibility issues, maintainability risks, build errors, and documentation drift across the CapeWise platform.

All findings are scored using a standardized **User / Business Impact (1–5) × Remediation Effort (1–5)** matrix to prioritize the **Top Ranked Debt-Reduction Opportunities** for engineering sprints.

---

## 1. Build Errors & Code Invariants (CRITICAL)

| Finding ID | Target Area / File | Impact | Description & Cause | Remediation Action |
| :--- | :--- | :---: | :--- | :--- |
| **ERR-01** | `src/pages/app/MapPage.tsx` | **5** (Build Break) | Imports from uninstalled subpackages `d3-scale`, `d3-scale-chromatic`, `@turf/bbox`, `@turf/centroid`, `@turf/area`, `@turf/helpers`, `@turf/polygon-to-line`, `@turf/length`, `@turf/buffer`, `@turf/distance`, `@turf/point-to-line-distance`, `@turf/boolean-point-in-polygon`, `@turf/destination`, `@turf/difference`. Breaks `pnpm run build` and `pnpm lint`. | Refactor imports in `MapPage.tsx` to import directly from root canonical packages `d3` and `@turf/turf` per `AGENTS.md` and repository memory. |
| **ERR-02** | `scripts/*.ts` (18 scripts) | **3** (Script Failure) | 18 test and diagnostic scripts import `playwright` directly, but `playwright` is not installed in `devDependencies` (only `@playwright/test` and `@axe-core/playwright` are installed). | Add `playwright` to `devDependencies` or update scripts to use `@playwright/test`. |
| **ERR-03** | UI & Map Components (React 19 Props) | **4** (Type Errors) | TypeScript errors across UI components (`Button.tsx`, `DropdownMenu.tsx`, `Separator.tsx`, `Tabs.tsx`, `Toast.tsx`, `select.tsx`, `ExportChoiceDialog.tsx`, `HeroSceneFallback.tsx`, `CadastreDataTableModal.tsx`) caused by invalid prop passing (e.g. `key` passed into wrapped components, missing required `value` or `altText` props, or invalid union string literals). | Fix prop typing and component contracts to align with Radix UI / React 19 element definitions. |
| **ERR-04** | Error Boundary Classes (`MapCanvas.tsx`, `main.tsx`) | **3** (Type Error) | Attempting to call `this.setState()` on error boundary components that do not properly extend `React.Component`. | Refactor error boundaries to extend `React.Component<Props, State>`. |

---

## 2. Quantified Performance & Bundle Size Bottlenecks

### A. Client Bundle Sizes (`pnpm run build`)
Analysis of production client assets output:

| Chunk / Asset Name | Size (Uncompressed) | Gzipped Size | Description & Bottleneck Risk |
| :--- | :--- | :--- | :--- |
| **`vendor-gis`** | **1,059.49 kB** | 289.18 kB | MapLibre GL, Deck.gl, ArcGIS REST wrappers. Heavy initial loading cost. |
| **`vendor-firebase`** | **634.96 kB** | 194.24 kB | Firebase Auth & Firestore SDKs. |
| **`MapPage`** | **458.13 kB** | 125.79 kB | Main interactive WebGIS container chunk. |
| **`es` (pdfmake)** | **433.13 kB** | 180.32 kB | Client PDF generation engine. |
| **`vendor-ui`** | **354.56 kB** | 115.03 kB | Radix UI primitives and shared UI widgets. |
| **`vendor-turf`** | **342.15 kB** | 84.47 kB | Turf.js spatial calculation functions. |
| **`vendor-react`** | **310.69 kB** | 100.69 kB | React 19 core runtime. |
| **`CartesianChart`** | **272.50 kB** | 79.14 kB | Recharts charting engine chunk. |
| **`RightDetailDrawer`** | **247.54 kB** | 56.15 kB | Property & parcel detail drawer panel. |

### B. Express Server Build Size
*   **`dist/server.cjs`**: **18.7 MB** (32.3 MB sourcemap).
*   **Cause**: `esbuild server.ts --bundle --platform=node` bundles node_modules into a single file without externalizing heavy dependencies or optimizing bundled static resources.

### C. Spatial Computation & Viewport Bottlenecks
*   **Un-memoized Spatial Filtering**: Frequent Turf polygon operations during viewport pans can cause main-thread jank. Viewport state syncing requires strict `2000ms` debouncing to prevent network loop cascades.

---

## 3. Dead Code & Repository Artifact Candidates

| Item Category | Target File(s) / Path(s) | Impact / Risk | Remediation Action |
| :--- | :--- | :--- | :--- |
| **Root Scratch Scripts** | `c.txt`, `fix-imports.ts`, `patch-seed.cjs`, `replace-auth.js`, `replace.cjs`, `replace.js`, `temp_fix.py`, `update_task.js` | Low impact, clutters repo root, confuses automated tooling | Move to `scripts/archive/` or delete from git tracking. |
| **Ad-Hoc Test Scripts** | `test-express.cjs`, `test-express.js`, `test-key.cjs`, `test-router.cjs`, `test-router.js`, `test_arcgis2.cjs`, `test_arcgis3.cjs`, `test_cct.js`, `test_endpoints.cjs`, `test_endpoints.js`, `test_route.cjs`, `test_route.js`, `test_turf.js` | Moderate maintenance noise; duplicated by `scripts/` and regression suites | Consolidate into `scripts/` or standard regression test runners (`pnpm exec tsx scripts/...`). |
| **Root Screenshot Assets** | 20+ PNG files in root (`app-admin-*.png`, `map-*.png`, `parcel-detail-*.png`, etc.) | Increases clone size and root directory noise | Move to `artifacts/screenshots/` or `docs/assets/`. |
| **Unused Enum Members** | `EvidenceOrigin` and `EvidenceResultType` in `src/types/evidence-model.ts` | Discrepancy flagged by static analyzer | Prune unused enum values or consolidate into `src/types/evidence.ts`. |
| **Duplicate Component Exports** | Duplicate `default` and named exports across 23 component files (e.g., `AiProviderBadge`, `RBACGuard`, `KanbanBoard`, `LiveMvpGisCard`, `RightDetailDrawer`) | Minor bundle export overhead and import inconsistency | Standardize on named exports across `src/components/`. |

---

## 4. Documentation Drift Analysis

| Document Path | Document Claim | Actual Code State | Drift Severity | Remediation |
| :--- | :--- | :--- | :--- | :--- |
| **`docs/ai/gemini-integration.md`** | Claims backend is **FastAPI/Python**, frontend is **Next.js**, and local fallback is **Ollama**. | Platform uses **Express (`server.ts`)** in TypeScript, **Vite + React SPA** frontend, and direct `@google/genai` integration via Express proxy. | **HIGH** | Rewrite `docs/ai/gemini-integration.md` to reflect Express + React/Vite + `@google/genai` architecture. |
| **`docs/architecture/service-boundaries.md`** | Outdated API routes and microservice boundaries. | Routes defined centrally in `server.ts` (Azure App Service runtime). | **MEDIUM** | Sync endpoint paths and service definitions with `server.ts`. |
| **Cloud SQL Documentation** | References legacy Cloud SQL PostgreSQL connection strings & instance regions. | Production persistence uses Firestore NoSQL for real-time user state + Azure Blob Storage for uploads. | **MEDIUM** | Audit legacy PostgreSQL references across `docs/architecture/`. |
| **Theme / Color Docs** | Legacy references to `src/theme/colors.ts` and `src/theme/capeTownPalette.ts`. | Single source of truth is `src/index.css` (Tailwind CSS 4 `@theme` & CSS variables). | **LOW** | Verify all docs reference `src/index.css` as mandated in `AGENTS.md §9`. |

---

## 5. Accessibility Concerns (WCAG 2.1 Categorization)

| Severity Level | Finding Category | Affected Components & Details |
| :--- | :--- | :--- |
| **CRITICAL** | **Non-Interactive Click Handlers** | `onClick` handlers attached to `<div>` and `<span>` elements without `role="button"`, `tabIndex={0}`, or keyboard listeners (`onKeyDown`/`onKeyUp`).<br/>*Locations:* `TenantSwitcher.tsx`, `AddBookmarkDialog.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, `RightDetailDrawer.tsx`, `StreetViewCard.tsx`. |
| **HIGH** | **Missing Image Alternative Text (`alt`)** | `<img>` elements lacking `alt` attributes.<br/>*Locations:* `CollapsibleSidebar.tsx`, `FeaturePopup.tsx`, `GooglePlacePanel.tsx`, `GoogleStreetView.tsx`. |
| **HIGH** | **Icon-Only Buttons Missing Accessible Labels** | Icon buttons (`<button><X /></button>`) lacking `aria-label` or visually hidden screen reader text (`sr-only`). |
| **MEDIUM** | **Missing Collapsible State Attributes** | Sliding HUD panels (`RightDetailDrawer`, `CollapsibleSidebar`, `GisAgentPanel`, `UnifiedIntelligenceRail`) missing `aria-expanded` and `aria-controls`. |
| **LOW** | **Landmark Region Structure** | Sub-dashboards missing semantic landmark wrapper elements (`<main>`, `<nav>`, `<aside>`). |

---

## 6. Technical Debt Scoring Matrix (Impact × Effort)

### Scoring Methodology
*   **User / Business Impact (1 to 5):** 1 = Negligible; 2 = Low; 3 = Moderate; 4 = High; 5 = Critical (build break / crash / security risk).
*   **Remediation Effort (1 to 5):** 1 = Trivial (<30m); 2 = Low (1-2h); 3 = Moderate (0.5-1d); 4 = High (2-3d); 5 = Complex (>3d).
*   **Debt Score:** `Impact × Effort` (Total Weighted Debt Index).
*   **ROI Priority Rank:** Higher Impact with lower Effort yields top priority.

| ID | Technical Debt Description | Category | Impact (1-5) | Effort (1-5) | Score (I × E) | Priority Rank |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| **TD-01** | Fix Build-Breaking Subpackage Imports in `MapPage.tsx` (`d3-scale`, `@turf/*`) | Build / Code Invariant | 5 | 1 | **5** | **P0 (Immediate Fix)** |
| **TD-02** | Install Missing `playwright` Dev Dependency for Diagnostic Scripts | Build / Dev Tooling | 3 | 1 | **3** | **P0 (Quick Win)** |
| **TD-03** | Fix React 19 / Radix UI Component Type Mismatches | Code Quality / TS | 4 | 2 | **8** | **P1 (High Priority)** |
| **TD-04** | Lazy Load / Code Split Heavy Client PDF Libraries (`pdfmake` - 433 kB) | Performance | 5 | 3 | **15** | **P1 (Strategic)** |
| **TD-05** | Optimize Express Server Bundle Size (`dist/server.cjs` 18.7 MB) | Performance / Server | 4 | 2 | **8** | **P1 (Strategic)** |
| **TD-06** | Resolve `docs/ai/gemini-integration.md` Documentation Drift | Documentation | 4 | 2 | **8** | **P1 (High Priority)** |
| **TD-07** | Fix Non-Interactive `onClick` Elements & Keyboard Accessibility | Accessibility | 4 | 2 | **8** | **P1 (High Priority)** |
| **TD-08** | Clean Up Obsolete Root Scripts & Root PNG Screenshots | Maintainability | 3 | 1 | **3** | **P2 (Medium Priority)** |
| **TD-09** | Add Missing `alt` Attributes & ARIA Labels to UI Components | Accessibility | 3 | 1 | **3** | **P2 (Medium Priority)** |
| **TD-10** | Optimize Spatial Computations & Viewport Render Debouncing | GIS / Performance | 4 | 3 | **12** | **P2 (Medium Priority)** |
| **TD-11** | Reduce `@typescript-eslint/no-explicit-any` Warnings (766 Count) | Type Safety | 3 | 3 | **9** | **P2 (Medium Priority)** |
| **TD-12** | Standardize Component Named Exports & Remove Duplicate Exports | Maintainability | 2 | 2 | **4** | **P3 (Low Priority)** |

---

## Conclusion & Action Plan

By executing the prioritized opportunities in this matrix, CapeWise will achieve:
1. **Unblocked, clean production builds** (`pnpm run build`) by resolving canonical `d3` and `@turf/turf` package import paths.
2. **Zero build warnings & smaller bundle sizes** (saving ~430 kB initial payload & shrinking `server.cjs`).
3. **WCAG 2.1 AA Accessibility Compliance** for screen readers and keyboard users.
4. **Aligned Architecture Documentation** matching the production Express + Vite + React runtime.
5. **Enhanced Developer Velocity & Maintainability** with clean root directories and strict TypeScript domain contracts.
