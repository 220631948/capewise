/**
 * ============================================================
 * FILE: docs/architecture/technical-debt-audit.md
 * PURPOSE:
 *   Repository-wide technical debt, performance bottleneck, dead code,
 *   and documentation drift audit for CapeWise / GeoVerity.
 *
 * RESPONSIBILITIES:
 *   - Document architectural, code quality, performance, and documentation debt.
 *   - Rank findings by User Impact × Effort to Fix.
 *   - Establish a roadmap for systematic codebase hardening.
 *
 * ARCHITECTURE ROLE:
 *   Architectural reference & technical debt inventory.
 * ============================================================
 */

# CapeWise Technical Debt & Performance Audit (2026-09-09)

## Executive Summary

A comprehensive repository scan was performed across all source files, build configurations, documentation, and dependencies in the CapeWise GIS platform. The application demonstrates strong architectural foundations (dual-engine persistence, sub-meter Vincenty geodesic math, statutory CoCT rates engine, and comprehensive 3D zoning massing calculations). However, critical technical debt, dead code accumulation, browser compatibility risks, bundle size inflation, and documentation drift were identified.

---

## 1. Categorized Findings

### A. Critical Defect & Browser Compatibility Risks (P0)
* **Node `crypto` module externalized in browser build**:
  * **File**: `src/services/ReportPreflightService.ts`
  * **Description**: Import of `crypto` (`import crypto from 'crypto'`) causes Vite to log a build warning and externalize `crypto` for browser compatibility. When `ReportPreflightService.generateSnapshot()` or `verifySnapshotIntegrity()` is called client-side, execution fails with `ReferenceError: crypto is not defined` or `Module "crypto" has been externalized`.
  * **Impact**: High (breaks report snapshot cryptographic hash generation on frontend).
  * **Effort**: Low (refactor to Web Crypto API `crypto.subtle` or string hash algorithm).

### B. Dead Code & Root Directory Cleanliness (P1)
* **21 Abandoned Root Scratch & Test Scripts**:
  * **Files**: `replace-auth.js`, `replace.cjs`, `replace.js`, `patch-seed.cjs`, `update_task.js`, `temp_fix.py`, `c.txt`, `test-express.cjs`, `test-express.js`, `test-key.cjs`, `test-router.cjs`, `test-router.js`, `test_arcgis2.cjs`, `test_arcgis3.cjs`, `test_cct.js`, `test_endpoints.cjs`, `test_endpoints.js`, `test_route.cjs`, `test_route.js`, `test_turf.js`.
  * **Description**: One-off debug and patching scripts left in repo root.
  * **Impact**: Medium (developer confusion, repo noise, cluttering root directory).
  * **Effort**: Low (remove unneeded scripts).
* **Duplicate ESLint Configuration**:
  * **File**: `eslint.config.ts` alongside canonical `eslint.config.js`.
  * **Description**: ESLint v10 uses `eslint.config.js`. Having both can cause configuration ambiguity.
  * **Impact**: Low.
  * **Effort**: Low (remove `eslint.config.ts`).

### C. Type Safety & Code Quality Debt (P1 / P2)
* **764 `@typescript-eslint/no-explicit-any` Warnings**:
  * **Files**: Spatial Computation Service, Map components, API handlers, diagnostic panels.
  * **Description**: Heavy reliance on `any` types weakens compile-time safety across spatial data transformations and API response payloads.
  * **Impact**: Medium (risk of runtime shape mismatches).
  * **Effort**: High (systematic typing of GIS properties, Turf feature properties, and API shapes).
* **Missing Explicit Null Constraints for IDs**:
  * **Files**: `src/types/planning.ts`, `src/types/siteAssembly.ts`
  * **Description**: `projectId` is allowed to be `undefined` instead of strict `string | null`.
  * **Impact**: Low.
  * **Effort**: Low.

### D. Bundle Size & Code Splitting Opportunities (P1 / P2)
* **Large Vendor Chunks**:
  * `vendor-gis`: **1.06 MB** (MapLibre, Mapbox Draw, PMTiles, vt-pbf, supercluster)
  * `vendor-firebase`: **631 KB** (Firebase app/auth/firestore/admin)
  * `es`: **433 KB**
  * `vendor-ui`: **350 KB** (Radix UI, Framer Motion, Lucide icons)
  * `vendor-turf`: **346 KB** (Turf.js spatial functions)
  * `CartesianChart`: **279 KB** (Recharts)
  * `MapPage.js`: **455 KB**
* **Impact**: High on initial page load and mobile 3G performance.
* **Effort**: Medium (implement dynamic imports/lazy loading for Map3D, PDF generation, Heavy Recharts components, and Turf sub-modules).

### E. Documentation Drift (P1)
* **Outdated AI Architecture Doc**:
  * **File**: `docs/ai/gemini-integration.md`
  * **Description**: Document describes a legacy Next.js / FastAPI / Ollama backend architecture that does not match the actual Express + Vite/React + Gemini / Azure App Service stack in production.
  * **Impact**: Medium (misleads developers and AI agents).
  * **Effort**: Low (align documentation with `server.ts` and `AGENTS.md`).

---

## 2. Impact × Effort Prioritization Matrix

| Severity | Issue | User Impact | Fix Effort | Action |
| :--- | :--- | :--- | :--- | :--- |
| **P0 (Critical)** | Node `crypto` in `ReportPreflightService.ts` | High (Runtime error in browser) | Low (~15 mins) | Refactor to Web Crypto API `crypto.subtle` |
| **P1 (High)** | Abandoned root scratch scripts & duplicate `eslint.config.ts` | Medium (Developer friction) | Low (~10 mins) | Delete obsolete root files |
| **P1 (High)** | Documentation drift in `docs/ai/gemini-integration.md` | Medium (Architectural confusion) | Low (~15 mins) | Update doc to Express + React/Vite architecture |
| **P2 (Medium)** | Bundle size optimization (MapPage 455KB, vendor-gis 1.06MB) | High (Page load performance) | Medium (~2 hrs) | Lazy load heavy GIS panels & Recharts |
| **P2 (Medium)** | 764 `@typescript-eslint/no-explicit-any` warnings | Medium (Maintainability / Type safety) | High (~4 hrs) | Incremental strict typing |

---

## 3. Immediate Action Plan

1. **Refactor `ReportPreflightService.ts`** to use browser-compatible Web Crypto API (`crypto.subtle`).
2. **Clean up obsolete root files**: Remove unused `.js`, `.cjs`, `.py`, `.txt` test scripts and duplicate `eslint.config.ts`.
3. **Update `docs/ai/gemini-integration.md`**: Bring documentation up to date with the production architecture.
4. **Run regression tests & lint verification**: Ensure zero breakage.
