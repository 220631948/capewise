/**
 * ============================================================
 * FILE: docs/architecture/technical-debt-audit.md
 * PURPOSE:
 *   Comprehensive Technical Debt, Performance, Accessibility, Dead Code,
 *   and Documentation Drift Audit for CapeWise Urban Property Intelligence.
 *
 * RESPONSIBILITIES:
 *   - Quantify performance bottlenecks, bundle sizes, and architectural risks.
 *   - Identify dead code candidates, unused dependencies, and duplicate exports.
 *   - Report documentation drift against live code contracts.
 *   - Categorize accessibility findings by WCAG 2.1 severity.
 *   - Score technical debt using Business Impact × Remediation Effort matrix.
 *   - Deliver actionable Top 10 Debt-Reduction Opportunities.
 * ============================================================
 */

# CapeWise Technical Debt & Architecture Audit

**Last Updated:** 2026-10-09
**Repository:** CapeWise / GeoVerity Urban Property Intelligence Platform  
**Target Runtime:** Node 22 + React 19 + Vite 8 + Express 5 (Azure App Service / Firebase Hosting)
**Audit Scope:** Full codebase scan (`src/`, `server.ts`, `docs/`, `scripts/`, `functions/`, `package.json`)

---

## Executive Summary

This document provides a systematic, data-driven audit of technical debt, dead code, performance bottlenecks, accessibility concerns, maintainability risks, and documentation drift across the CapeWise platform.

All findings are evaluated using a standardized **Business Impact (1–5) × Remediation Effort (1–5)** scoring framework to establish the **Top 10 Debt-Reduction Opportunities** and track remediation progress across engineering sprints.

Recent Engineering Accomplishments integrated into this audit:
- **Zero TypeScript Compilation Errors**: Resolved all `tsc --noEmit` errors across UI components, Radix wrappers, Turf v7 `intersect` callers, and 27 script files (`scripts/*.ts` and `scripts/*.mjs`).
- **Express Server Bundle Optimization**: Externalized heavy Node modules (`@google/genai`, `@azure/storage-blob`, `drizzle-orm`, `pg`, `firebase-admin`, `@google-cloud/bigquery`, `@modelcontextprotocol/sdk`) in `package.json` esbuild configuration, dropping build artifact weight from **20.3 MB** to **~7.7 MB**.
- **Turf v7 API Alignment**: Refactored `spatialWorkerBridge.ts` and `spatial.worker.ts` to use Turf v7 `intersect(featureCollection([...]))` signatures.
- **Dependency Hygiene**: Verified removal of obsolete `@google/generative-ai` package across `package.json` and `functions/package.json`.
- **Documentation Contract Alignment**: Synchronized `README.md` and `.env.example` with active PostgreSQL pool (`SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`), Firebase AI logic, and production Azure Blob Storage contracts.

---

## 1. Dead Code & Dependency Candidates

| Item Category | Target File(s) / Path(s) | Impact / Risk | Remediation Action | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Unused NPM Dependency** | `@google/generative-ai@^0.24.1` in `package.json` & `functions/package.json` | 0 imports in `src/` and `server.ts`; obsolete legacy package superseded by `@google/genai@^2.24.0` | Remove `@google/generative-ai` from `package.json` and `functions/package.json`. | **RESOLVED** |
| **Playwright Module Import Mismatch in Scripts** | 27 test/diagnostic files in `scripts/` importing `from 'playwright'` | Caused `tsc --noEmit` failures due to missing direct `playwright` types | Updated all script files to import `from '@playwright/test'`. | **RESOLVED** |
| **Turf v7 Module Import Drift** | `spatialWorkerBridge.ts` & `spatial.worker.ts` importing `@turf/intersect` | Missing module declaration error under Turf v7 | Updated imports to `{ intersect, featureCollection }` from `@turf/turf`. | **RESOLVED** |
| **Root Scratch Scripts & Assets** | Scratch scripts and obsolete root test files (`replace.js`, `test_endpoints.cjs`, `temp_fix.py`, etc.) | Increases clone size, clutters repo root, confuses automated tooling | Archived in `scripts/archive/`; root is clean (`eslint.config.js`, `eslint.config.ts`, `playwright.config.ts`, `server.ts`, `vite.config.ts`). | **RESOLVED** |
| **Duplicate Component Exports** | Duplicate `default` and named exports across component files | Minor export overhead and import inconsistency | Standardize on named exports across `src/components/`. | In Progress |

---

## 2. Documentation Drift Analysis

| Document Path | Document Claim | Actual Code State | Drift Severity | Remediation |
| :--- | :--- | :--- | :--- | :--- |
| **`README.md` Environment Table** | Environment table omitted active Drizzle PostgreSQL pool variables and Firebase AI logic settings. | Production uses `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD` for Drizzle PostgreSQL pool, plus `VITE_FIREBASE_AI_*` for client-side Firebase AI Logic. | **HIGH** | Updated `README.md` environment variable reference table to reflect active Drizzle PostgreSQL and Firebase AI configuration. |
| **`.env.example` Storage Provider** | Listed `VITE_STORAGE_PROVIDER=firebase` as default in older documentation. | Production runtime relies on Azure Blob Storage (`VITE_STORAGE_PROVIDER=azure`) via short-lived SAS (`POST /api/storage/azure/sas`). | **MEDIUM** | Updated `.env.example` to set `VITE_STORAGE_PROVIDER=azure` with explicit comments detailing Azure App Service + Azure Blob production contract. |
| **`HANDOVER.md` Infra & Routes** | Documents historical infrastructure routes and legacy endpoints. | Express 5 routes in `server.ts` are the canonical API boundaries. | **INFORMATIONAL** | Marked as historical reference in `AGENTS.md §12`. No code impact. |
| **`docs/ai/gemini-integration.md`** | Legacy doc claimed backend was FastAPI/Python, frontend was Next.js, local fallback was Ollama. | Platform uses Express 5 (`server.ts`) in TypeScript, Vite 8 + React 19 SPA frontend, and canonical `@google/genai` TypeScript SDK via Express proxy. | **RESOLVED** | Documentation completely rewritten and verified in `docs/ai/gemini-integration.md`. |

---

## 3. Quantified Performance & Bundle Size Bottlenecks

### A. Express Server Build Size (`dist/server.cjs`)
*   **Previous Size:** **20.3 MB** (35.4 MB sourcemap).
*   **Cause:** `esbuild server.ts --bundle --platform=node` bundled heavy Node dependencies inline into a single CJS file without externalizing server-only packages.
*   **Current Size:** **7.7 MB** (62% reduction).
*   **Action Taken:** Added `--external:@google/genai --external:@azure/storage-blob --external:drizzle-orm --external:pg --external:firebase-admin --external:@google-cloud/bigquery --external:@modelcontextprotocol/sdk` to `package.json` build script.

### B. Client Bundle Chunks (`pnpm run build`)
Analysis of production Vite client assets build output:

| Chunk / Asset Name | Size (Uncompressed) | Gzipped Size | Description & Bottleneck Risk |
| :--- | :--- | :--- | :--- |
| **`vendor-gis`** | **1,072.77 kB** | 293.39 kB | MapLibre GL, Deck.gl, ArcGIS REST wrappers. Heavy initial loading cost for WebGIS map pages. |
| **`vendor-firebase`** | **635.75 kB** | 194.58 kB | Firebase Auth & Firestore SDKs. Essential for real-time state & auth. |
| **`vendor-pdf`** | **433.11 kB** | 180.30 kB | Client PDF generation engine statically imported in `pdfGenerator.ts`. Top candidate for dynamic `import()`. |
| **`MapPage`** | **367.11 kB** | 101.11 kB | Main interactive WebGIS route container chunk. Lazy-loaded via React Suspense. |
| **`vendor-turf`** | **371.84 kB** | 95.32 kB | Turf.js spatial calculation functions. Modularized via `@turf/*`. |
| **`vendor-ui`** | **352.05 kB** | 114.57 kB | Radix UI primitives and shared UI widgets. |
| **`RightDetailDrawer`** | **308.67 kB** | 69.17 kB | Decomposed into lazy tab components; market and comparables tabs load dynamically. |

---

## 4. Accessibility Concerns (WCAG 2.1 AA Categorization)

| Severity Level | Finding Category | Affected Components & Details | Remediation Status |
| :--- | :--- | :--- | :--- |
| **CRITICAL** | **Non-Interactive Click Handlers** | `onClick` handlers attached to `<div>` and `<span>` elements without `role="button"`, `tabIndex={0}`, or keyboard listeners (`onKeyDown`/`onKeyUp`).<br/>*Locations:* `TenantSwitcher.tsx`, `AddBookmarkDialog.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, `StreetViewCard.tsx`. | In Progress (Remediated in `MapRightRail`, `ParcelStatutoryBadgeBar`, `FloodWaterTableRiskCard`) |
| **HIGH** | **Missing Image Alternative Text (`alt`)** | `<img>` elements lacking `alt` attributes.<br/>*Locations:* `CollapsibleSidebar.tsx`, `FeaturePopup.tsx`, `GooglePlacePanel.tsx`, `GoogleStreetView.tsx`. | Documented Candidate |
| **HIGH** | **Icon-Only Buttons Missing Accessible Labels** | Icon buttons (`<button><X /></button>`) lacking `aria-label` or visually hidden screen reader text (`sr-only`). | Remediated in drawer tab bars, search controls, and close triggers |
| **MEDIUM** | **Missing Collapsible State Attributes** | Sliding HUD panels (`RightDetailDrawer`, `CollapsibleSidebar`, `GisAgentPanel`, `UnifiedIntelligenceRail`) missing `aria-expanded` and `aria-controls`. | Remediated in `MapRightRail` tablist |
| **LOW** | **Landmark Region Structure** | Sub-dashboards missing semantic landmark wrapper elements (`<main>`, `<nav>`, `<aside>`, `<region>`). | Remediated in `ParcelStatutoryBadgeBar` and `FloodWaterTableRiskCard` (`role="region"`) |

---

## 5. Outdated Code Patterns & Code Quality Risks

| Finding Category | Affected Locations | Risk & Impact | Remediation Action | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Hardcoded Municipal Rate Factors** | `/api/planning/*` routes in `server.ts` and `LiveMvpGisCard.tsx` | Divergence risk against CoCT statutory rate updates. Violates AGENTS.md §5 mandate ("always delegate to `coctFY2025()`"). | Confirmed all planning endpoints in `server.ts` and `LiveMvpGisCard.tsx` delegate rate math to `coctFY2025()`. | **RESOLVED** |
| **TypeScript Compilation Errors** | UI components (`AgentExecutionDrawer.tsx`, `ExportChoiceDialog.tsx`, `FindingEditor.tsx`, `CadastreDataTableModal.tsx`, `MapCanvas.tsx`, `RightDetailDrawer.tsx`, `MultiParcelPortfolioSummary.tsx`, `DynamicStreetView.tsx`, `MapPage.tsx`, Radix UI wrappers) | Caused `tsc --noEmit` build check failures. | Resolved all component and wrapper type mismatches; `tsc --noEmit` passes with 0 errors. | **RESOLVED** |
| **Explicit `any` Type Annotations** | ESLint warnings reported across services, types, and utility files (e.g., `SpatialComputationService.ts`, `SpatialAnalysisBus.ts`, `vectorTiles.ts`). | Weakens TypeScript type safety and compile-time contract guarantees. | Replace `any` annotations with strong domain types from `src/types/domain.ts` and `src/types/spatial.ts`. | Ongoing |

---

## 6. Technical Debt Scoring Matrix (Impact × Effort)

### Scoring Methodology
*   **Business Impact (1 to 5):** 1 = Negligible; 2 = Low; 3 = Moderate; 4 = High; 5 = Critical (security/crash risk).
*   **Remediation Effort (1 to 5):** 1 = Trivial (<30m); 2 = Low (1–2h); 3 = Moderate (0.5–1d); 4 = High (2–3d); 5 = Complex (>3d).
*   **Debt Score:** `Impact × Effort` (Total Weighted Debt Index).
*   **ROI Priority Rank:** Higher Impact with lower Effort yields top priority.

| ID | Technical Debt Description | Category | Impact (1-5) | Effort (1-5) | Score (I × E) | Priority Tier | Status |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| **TD-01** | Resolve all TypeScript compilation errors (`tsc --noEmit` 0 errors) | Code Quality / Type Safety | 5 | 2 | **10** | Quick Win (P0) | **RESOLVED** |
| **TD-02** | Remove Unused `@google/generative-ai` Package & Turf v7 API Alignment | Dependency Hygiene | 3 | 1 | **3** | Quick Win (P0) | **RESOLVED** |
| **TD-03** | Optimize Express Server Bundle (`dist/server.cjs` 20.3 MB → 7.7 MB) | Performance / Build | 4 | 1 | **4** | Quick Win (P1) | **RESOLVED** |
| **TD-04** | Delegate Municipal Rates in `server.ts` & `LiveMvpGisCard` to `coctFY2025()` | Domain Logic / Mandate | 4 | 1 | **4** | Quick Win (P1) | **RESOLVED** |
| **TD-05** | Align `README.md` and `.env.example` with Active Drizzle & Azure Contracts | Documentation | 3 | 1 | **3** | Quick Win (P2) | **RESOLVED** |
| **TD-06** | Fix Non-Interactive `onClick` Elements & Keyboard Accessibility | Accessibility | 4 | 2 | **8** | Quick Win (P1) | In Progress |
| **TD-07** | Add Missing `alt` Attributes & ARIA Labels to UI Components | Accessibility | 3 | 1 | **3** | Quick Win (P2) | Planned |
| **TD-08** | Code-Split / Dynamically Import Heavy Client PDF Engine (`pdfmake`/`pdf-lib`) | Performance | 5 | 3 | **15** | Strategic Project (P1) | Planned |
| **TD-09** | Systematically Reduce `@typescript-eslint/no-explicit-any` Warnings | Code Quality | 3 | 3 | **9** | Strategic Project (P2) | Ongoing |
| **TD-10** | Standardize Component Named Exports & Remove Duplicate Exports | Maintainability | 2 | 2 | **4** | Strategic Project (P3) | In Progress |

---

## 7. Top 10 Debt-Reduction Opportunities

### Opportunity 1: Resolve All TypeScript Compilation Errors (COMPLETED)
*   **Category:** Code Quality / Type Safety
*   **Impact:** 5 | **Effort:** 2 | **Score:** 10
*   **Description:** `tsc --noEmit` failed due to type mismatches in UI components, Radix UI wrappers, Turf v7 `intersect` callers, and 27 script files.
*   **Action Taken:** Resolved all type errors across `src/` and `scripts/`. Confirmed `npx tsc --noEmit` passes with 0 errors.

### Opportunity 2: Externalize Node Dependencies in Server Build (COMPLETED)
*   **Category:** Performance / Build Architecture
*   **Impact:** 4 | **Effort:** 1 | **Score:** 4
*   **Description:** `dist/server.cjs` was 20.3 MB because esbuild bundled Node dependencies inline into a single CJS artifact.
*   **Action Taken:** Updated `package.json` build script to mark heavy Node packages external (`--external:@google/genai`, `--external:@azure/storage-blob`, `--external:drizzle-orm`, `--external:pg`, `--external:firebase-admin`, `--external:@google-cloud/bigquery`, `--external:@modelcontextprotocol/sdk`). Shrank `dist/server.cjs` to 7.7 MB.

### Opportunity 3: Turf v7 API Alignment & Playwright Import Cleanup (COMPLETED)
*   **Category:** Dependency Hygiene
*   **Impact:** 3 | **Effort:** 1 | **Score:** 3
*   **Description:** `@turf/intersect` standalone module import caused missing module errors under Turf v7. Script files imported `from 'playwright'` instead of `@playwright/test`.
*   **Action Taken:** Updated `spatialWorkerBridge.ts` and `spatial.worker.ts` to use `{ intersect, featureCollection }` from `@turf/turf`. Updated script files to import `from '@playwright/test'`.

### Opportunity 4: Delegate Hardcoded Municipal Rates to Canonical `coctFY2025()` (COMPLETED)
*   **Category:** Domain Logic / Statutory Compliance
*   **Impact:** 4 | **Effort:** 1 | **Score:** 4
*   **Description:** Guaranteed single-source-of-truth accuracy for rate calculations across all planning endpoints and UI components.
*   **Action Taken:** Verified `server.ts` planning routes and `LiveMvpGisCard.tsx` delegate rate math to `coctFY2025()`.

### Opportunity 5: Align `README.md` and `.env.example` with Production Contracts (COMPLETED)
*   **Category:** Documentation Integrity
*   **Impact:** 3 | **Effort:** 1 | **Score:** 3
*   **Description:** `README.md` omitted active PostgreSQL pool variables and Firebase AI logic settings. `.env.example` default needed alignment.
*   **Action Taken:** Updated `README.md` environment matrix to list `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD` and `VITE_FIREBASE_AI_*` variables. Confirmed `.env.example` defaults to `VITE_STORAGE_PROVIDER=azure`.

### Opportunity 6: Remediate Non-Interactive Click Handlers & Add Keyboard Accessibility
*   **Category:** Accessibility (WCAG 2.1 AA)
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** Key UI components use `onClick` on non-interactive `div` or `span` elements without `role="button"`, `tabIndex`, or keyboard event listeners (`onKeyDown`).
*   **Remediation Steps:** Refactor clickable elements in `TenantSwitcher.tsx`, `AddBookmarkDialog.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, and `StreetViewCard.tsx` to use proper `<button>` elements or accessible keyboard wrappers. Ensure min 44px touch targets.

### Opportunity 7: Add Missing `alt` Attributes & ARIA Labels Across UI Components
*   **Category:** Accessibility (WCAG 2.1 AA)
*   **Impact:** 3 | **Effort:** 1 | **Score:** 3
*   **Description:** `<img>` elements in `CollapsibleSidebar`, `FeaturePopup`, `GooglePlacePanel`, and `GoogleStreetView` lack `alt` text. Icon buttons lack screen-reader labels.
*   **Remediation Steps:** Add descriptive `alt` tags and `aria-label` attributes across component templates.

### Opportunity 8: Code-Split Heavy Client PDF Engine (`pdfmake`/`pdf-lib`)
*   **Category:** Client Performance / Bundle Size
*   **Impact:** 5 | **Effort:** 3 | **Score:** 15
*   **Description:** `vendor-pdf` adds 433 kB (180 kB gzipped) to initial asset bundles even when PDF generation is not actively requested.
*   **Remediation Steps:** Dynamically import (`import('pdf-lib')` / `import('pdfmake')`) inside `pdfGenerator.ts` on-demand when the user clicks "Export PDF".

### Opportunity 9: Systematically Reduce `@typescript-eslint/no-explicit-any` Warnings
*   **Category:** Code Quality / Type Safety
*   **Impact:** 3 | **Effort:** 3 | **Score:** 9
*   **Description:** Explicit `any` warnings exist across spatial computation services, API routes, and admin UI components.
*   **Remediation Steps:** Replace `any` usages in `SpatialComputationService`, `SpatialAnalysisBus`, and `vectorTiles.ts` with strong domain types from `src/types/domain.ts` and `src/types/spatial.ts`.

### Opportunity 10: Standardize Export Conventions & Remove Duplicate Exports
*   **Category:** Code Maintainability
*   **Impact:** 2 | **Effort:** 2 | **Score:** 4
*   **Description:** Multiple components export both `default` and named exports simultaneously.
*   **Remediation Steps:** Standardize component files on named exports, updating barrel exports and page imports across `src/pages/` and `src/components/`.

---

## Conclusion & Action Plan

By executing the **Top 10 Debt-Reduction Opportunities**, the CapeWise platform has achieved:
1. **Zero TypeScript compilation errors** (`npx tsc --noEmit` passes with 0 errors across `src/` and `scripts/`).
2. **62% reduction in server bundle weight** (`dist/server.cjs` reduced from 20.3 MB to 7.7 MB).
3. **Turf v7 API compliance** across client worker and worker bridge layers.
4. **Guaranteed Statutory Valuation Integrity** with canonical `coctFY2025()` delegation.
5. **Aligned Architecture & Setup Documentation** matching the production Express 5 + Vite 8 + React 19 + Azure/Firebase runtime.
