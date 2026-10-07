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

**Last Updated:** 2026-10-04
**Repository:** CapeWise / GeoVerity Urban Property Intelligence Platform  
**Target Runtime:** Node 22 + React 19 + Vite 8 + Express 5 (Azure App Service / Firebase Hosting)
**Audit Scope:** Full codebase scan (`src/`, `server.ts`, `docs/`, `scripts/`, `functions/`, `package.json`)

---

## Executive Summary

This document provides a systematic, data-driven audit of technical debt, dead code, performance bottlenecks, accessibility concerns, maintainability risks, and documentation drift across the CapeWise platform.

All findings are evaluated using a standardized **Business Impact (1–5) × Remediation Effort (1–5)** scoring framework to establish the **Top 10 Debt-Reduction Opportunities** and track remediation progress across engineering sprints.

Recent Autonomous Swarm & Engineering Accomplishments integrated into this audit:
- **P0 Enhanced Search Autocomplete**: Sub-16ms query relevance ranking, synthetic SG26 cadastral parsing, zoning badges, and suburb tags in `OmniSearchPalette.tsx`.
- **P0 Flood Risk Surface Visibility**: `evaluateFloodAndWaterTableRisk` service engine and `FloodWaterTableRiskCard` wired across `EnvironmentTab.tsx`, `ZoningTab.tsx`, and `RightDetailDrawer.tsx` surfacing statutory 1:50/1:100yr flood line corridors, Cape Flats low-lying stormwater catchment basins, seasonal shallow water table depth alerts (<1.5m), and Finished Floor Level (FFL) civil engineering controls.
- **P1 Unified Right Context Rail**: `MapRightRail.tsx` consolidated floating GIS agent and market chat overlays into an accessible, tabbed container.
- **P1 Parcel Statutory Badge Bar**: `ParcelStatutoryBadgeBar.tsx` delivers at-a-glance statutory property metrics (zoning, extent, rates/mo, FAR, height, flood tier).
- **Documentation Alignment**: Rewrote `docs/ai/gemini-integration.md` to reflect the production Express 5 + React 19 + `@google/genai` TypeScript SDK proxy architecture.
- **Isomorphic Crypto Resolution**: Replaced Node `crypto` import in browser-targeted services (`ReportPreflightService.ts`) with pure TypeScript `sha256Sync` helper.

---

## 1. Dead Code & Artifact Candidates

| Item Category | Target File(s) / Path(s) | Impact / Risk | Remediation Action | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Unused NPM Dependency** | `@google/generative-ai@^0.24.1` in `package.json` & `functions/package.json` | 0 imports in `src/` and `server.ts`; obsolete legacy package superseded by `@google/genai@^2.24.0` | Remove `@google/generative-ai` from `package.json` and `functions/package.json`. | Documented Candidate |
| **Root Scratch Scripts & Assets** | Scratch scripts and obsolete root test files (`replace.js`, `test_endpoints.cjs`, `temp_fix.py`, etc.) | Increases clone size, clutters repo root, confuses automated tooling | Archived in `scripts/archive/`; root is clean (`eslint.config.js`, `eslint.config.ts`, `playwright.config.ts`, `server.ts`, `vite.config.ts`). | **RESOLVED** |
| **Root Screenshot Assets** | 20+ PNG files in root (`app-admin-*.png`, `map-*.png`, etc.) | Increases clone size and root directory noise | Archived or moved to `artifacts/screenshots/` and `qa_artifacts/`. | **RESOLVED** |
| **Unused Enum Members** | `EvidenceOrigin` and `EvidenceResultType` in `src/types/evidence-model.ts` | Discrepancy flagged by Knip analyzer | Prune unused enum values or consolidate into `src/types/evidence.ts`. | Documented Candidate |
| **Duplicate Component Exports** | Duplicate `default` and named exports across 23 component files (e.g., `AiProviderBadge`, `RBACGuard`, `KanbanBoard`, `LiveMvpGisCard`) | Minor bundle export overhead and import inconsistency | Standardize on named exports across `src/components/`. | In Progress |
| **Missing Turf Subpackage Module Declarations** | `@turf/intersect` imports in `src/services/spatialWorkerBridge.ts` and `src/workers/spatial.worker.ts` | Direct import of `@turf/intersect` causing TypeScript resolution errors when subpackage is uninstalled or superseded by `@turf/boolean-intersects` or canonical `@turf/turf` | Standardize on canonical `@turf/turf` or `@turf/boolean-intersects` import paths. | Documented Candidate |

---

## 2. Documentation Drift Analysis

| Document Path | Document Claim | Actual Code State | Drift Severity | Remediation |
| :--- | :--- | :--- | :--- | :--- |
| **`README.md` Environment Table** | Environment table omits `VITE_FIREBASE_AI_*` trio (`VITE_FIREBASE_AI_LOCATION`, `VITE_FIREBASE_AI_MODEL_FLASH`, `VITE_FIREBASE_AI_MODEL_PRO`) and documents legacy `POSTGRES_URL`. | Production uses `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD` for Drizzle PostgreSQL pool, plus `VITE_FIREBASE_AI_*` for client-side Firebase AI Logic. | **HIGH** | Update `README.md` environment variable reference table to reflect active Drizzle PostgreSQL and Firebase AI configuration. |
| **`.env.example` Storage Provider** | Lists `VITE_STORAGE_PROVIDER=firebase` as default. | Production runtime relies on Azure Blob Storage (`VITE_STORAGE_PROVIDER=azure`) via short-lived SAS (`POST /api/storage/azure/sas`). Firebase Storage bucket is not provisioned. | **MEDIUM** | Update `.env.example` to set `VITE_STORAGE_PROVIDER=azure` with explicit comments detailing Azure App Service + Azure Blob production contract. |
| **`HANDOVER.md` Infra & Routes** | Documents historical infrastructure routes and legacy endpoints. | Express 5 routes in `server.ts` are the canonical API boundaries. | **INFORMATIONAL** | Marked as historical reference in `AGENTS.md §12`. No code impact. |
| **`docs/ai/gemini-integration.md`** | Legacy doc claimed backend was **FastAPI/Python**, frontend was **Next.js**, and local fallback was **Ollama**. | Platform uses **Express 5 (`server.ts`)** in TypeScript, **Vite 8 + React 19 SPA** frontend, and canonical `@google/genai` TypeScript SDK via Express proxy. | **RESOLVED** | Documentation completely rewritten and verified in `docs/ai/gemini-integration.md`. |
| **Theme / Color Docs** | Legacy references to `src/theme/colors.ts` and `src/theme/capeTownPalette.ts`. | Single source of truth is `src/index.css` (Tailwind CSS 4 `@theme` & CSS variables). Parallel theme files were deleted on 2026-08-04. | **RESOLVED** | Verified in `AGENTS.md §7` and `src/index.css`. |

---

## 3. Quantified Performance & Bundle Size Bottlenecks

### A. Express Server Build Size (`dist/server.cjs`)
*   **Artifact Size:** **20.2 MB** (35.2 MB sourcemap).
*   **Cause:** `esbuild server.ts --bundle --platform=node` bundles Node dependencies inline into a single CJS file without externalizing heavy modules (`@google/genai`, `@azure/storage-blob`, `drizzle-orm`, `pg`, `firebase-admin`).
*   **Target:** Externalize heavy Node packages (`--external:@google/genai`, `--external:@azure/storage-blob`, `--external:drizzle-orm`, `--external:pg`, `--external:firebase-admin`), shrinking build artifact size to < 2 MB and accelerating deployment container spin-up.

### B. Client Bundle Chunks (`pnpm run build`)
Analysis of production Vite client assets build output:

| Chunk / Asset Name | Size (Uncompressed) | Gzipped Size | Description & Bottleneck Risk |
| :--- | :--- | :--- | :--- |
| **`vendor-gis`** | **1,077.32 kB** | 294.51 kB | MapLibre GL, Deck.gl, ArcGIS REST wrappers. Heavy initial loading cost for WebGIS map pages. |
| **`vendor-firebase`** | **634.96 kB** | 194.24 kB | Firebase Auth & Firestore SDKs. Essential for real-time state & auth. |
| **`es` (pdfmake)** | **433.13 kB** | 180.32 kB | Client PDF generation engine statically imported in `pdfGenerator.ts`. Top candidate for dynamic `import()`. |
| **`MapPage`** | **415.72 kB** | 110.73 kB | Main interactive WebGIS route container chunk. Lazy-loaded via React Suspense. |
| **`vendor-turf`** | **371.84 kB** | 95.32 kB | Turf.js spatial calculation functions (modular `@turf/*` refactor ongoing). |
| **`vendor-ui`** | **354.87 kB** | 115.46 kB | Radix UI primitives and shared UI widgets. |
| **`RightDetailDrawer`** | **307.64 kB** | 68.84 kB | Decomposed into lazy tab components; market and comparables tabs load dynamically. |
| **`CartesianChart`** | **272.45 kB** | 79.12 kB | Recharts charting components used across analytics and valuation dashboards. |
| **`vendor-react`** | **267.29 kB** | 86.19 kB | React 19 core, React Router, and DOM runtime. |

### C. Spatial Computation & Viewport Bottlenecks
*   **Viewport Pan Operations**: Dense GeoJSON polygon computations during panning can cause main-thread jank if Turf objects are re-created continuously.
*   **Mitigation Applied & Policy**: `filterCollectionByBBox` provides O(1) bounding-box coordinate pre-filtering without Turf allocations during live viewport pans. Map preferences push to Firestore with strict `2000ms` debouncing (`AGENTS.md §4`).

---

## 4. Accessibility Concerns (WCAG 2.1 AA Categorization)

| Severity Level | Finding Category | Affected Components & Details | Remediation Status |
| :--- | :--- | :--- | :--- |
| **CRITICAL** | **Non-Interactive Click Handlers** | `onClick` handlers attached to `<div>` and `<span>` elements without `role="button"`, `tabIndex={0}`, or keyboard listeners (`onKeyDown`/`onKeyUp`).<br/>*Locations:* `TenantSwitcher.tsx`, `AddBookmarkDialog.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, `StreetViewCard.tsx`. | In Progress (Remediated in `MapRightRail`, `ParcelStatutoryBadgeBar`, `FloodWaterTableRiskCard`) |
| **HIGH** | **Missing Image Alternative Text (`alt`)** | `<img>` elements lacking `alt` attributes.<br/>*Locations:* `CollapsibleSidebar.tsx`, `FeaturePopup.tsx`, `GooglePlacePanel.tsx`, `GoogleStreetView.tsx`. | Documented Candidate |
| **HIGH** | **Icon-Only Buttons Missing Accessible Labels** | Icon buttons (`<button><X /></button>`) lacking `aria-label` or visually hidden screen reader text (`sr-only`). | Remediated in drawer tab bars and close triggers |
| **MEDIUM** | **Missing Collapsible State Attributes** | Sliding HUD panels (`RightDetailDrawer`, `CollapsibleSidebar`, `GisAgentPanel`, `UnifiedIntelligenceRail`) missing `aria-expanded` and `aria-controls`. | Remediated in `MapRightRail` tablist |
| **LOW** | **Landmark Region Structure** | Sub-dashboards missing semantic landmark wrapper elements (`<main>`, `<nav>`, `<aside>`, `<region>`). | Remediated in `ParcelStatutoryBadgeBar` and `FloodWaterTableRiskCard` (`role="region"`) |

---

## 5. Outdated Code Patterns & Code Quality Risks

| Finding Category | Affected Locations | Risk & Impact | Remediation Action | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Hardcoded Municipal Rate Factors** | `/api/planning/*` routes in `server.ts` (lines 5991, 6114, 6397, 6480) and `LiveMvpGisCard.tsx` (lines 105, 137) | Divergence risk against CoCT statutory rate updates. Violates AGENTS.md §5 mandate ("always delegate to `coctFY2025()`"). | Replace inline rate factor ratios (`0.0126 : 0.0063`) with canonical `coctFY2025()` function calls. | Documented Debt |
| **Explicit `any` Type Annotations** | 868 warnings reported by ESLint across services, types, and utility files (e.g., `SpatialComputationService.ts`, `SpatialAnalysisBus.ts`, `vectorTiles.ts`, `firestoreDiagnostics.ts`). | Weakens TypeScript type safety and compile-time contract guarantees. | Replace `any` annotations with strong domain types from `src/types/domain.ts` and `src/types/spatial.ts`. | Ongoing |
| **`import.meta` CJS Build Warnings** | `src/lib/firebase.ts:73` and `src/lib/adminEmails.ts:24` | `esbuild server.ts --bundle --format=cjs` outputs warnings because `import.meta` is empty in CJS output format. | Refactor environment access helpers to check `typeof process !== 'undefined'` or safe environment getters. | Planned |

---

## 6. Technical Debt Scoring Matrix (Impact × Effort)

### Scoring Methodology
*   **Business Impact (1 to 5):** 1 = Negligible; 2 = Low; 3 = Moderate; 4 = High; 5 = Critical (security/crash risk).
*   **Remediation Effort (1 to 5):** 1 = Trivial (<30m); 2 = Low (1–2h); 3 = Moderate (0.5–1d); 4 = High (2–3d); 5 = Complex (>3d).
*   **Debt Score:** `Impact × Effort` (Total Weighted Debt Index).
*   **ROI Priority Rank:** Higher Impact with lower Effort yields top priority.

| ID | Technical Debt Description | Category | Impact (1-5) | Effort (1-5) | Score (I × E) | Priority Tier | Status |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| **TD-01** | Replace Node `crypto` import in `ReportPreflightService.ts` | Build / Isomorphic | 4 | 1 | **4** | Quick Win (P0) | **RESOLVED** |
| **TD-02** | Remove Unused `@google/generative-ai` Package | Dependency Hygiene | 3 | 1 | **3** | Quick Win (P0) | Planned |
| **TD-03** | Optimize Express Server Bundle (`dist/server.cjs` 20.2 MB → <2 MB) | Performance / Build | 4 | 2 | **8** | Quick Win (P1) | Planned |
| **TD-04** | Delegate Inline Rates in `server.ts` & `LiveMvpGisCard` to `coctFY2025()` | Domain Logic / Mandate | 4 | 2 | **8** | Quick Win (P1) | Planned |
| **TD-05** | Fix Non-Interactive `onClick` Elements & Keyboard Accessibility | Accessibility | 4 | 2 | **8** | Quick Win (P1) | Partially Remediated |
| **TD-06** | Align `README.md` and `.env.example` with Active Drizzle & Azure Contracts | Documentation | 3 | 1 | **3** | Quick Win (P2) | Planned |
| **TD-07** | Add Missing `alt` Attributes & ARIA Labels to UI Components | Accessibility | 3 | 1 | **3** | Quick Win (P2) | Planned |
| **TD-08** | Code-Split / Dynamically Import Heavy Client PDF Engine (`pdfmake`) | Performance | 5 | 3 | **15** | Strategic Project (P1) | Planned |
| **TD-09** | Systematically Reduce `@typescript-eslint/no-explicit-any` Warnings (868 Count) | Code Quality | 3 | 3 | **9** | Strategic Project (P2) | Ongoing |
| **TD-10** | Standardize Component Named Exports & Remove Duplicate Exports | Maintainability | 2 | 2 | **4** | Strategic Project (P3) | In Progress |

---

## 7. Top 10 Debt-Reduction Opportunities

### Opportunity 1: Replace Node `crypto` in Browser-Targeted Services (COMPLETED)
*   **Category:** Build / Isomorphic Compatibility
*   **Impact:** 4 | **Effort:** 1 | **Score:** 4
*   **Description:** `ReportPreflightService.ts` imported Node's native `crypto` module, triggering Vite externalization warnings during client builds.
*   **Action Taken:** Implemented `sha256Sync` pure TypeScript isomorphic helper in `src/utils/cryptoUtils.ts` and updated `ReportPreflightService.ts`. Verified 0 build warnings.

### Opportunity 2: Remove Obsolete `@google/generative-ai` Dependency
*   **Category:** Dependency Hygiene
*   **Impact:** 3 | **Effort:** 1 | **Score:** 3
*   **Description:** `@google/generative-ai@^0.24.1` is declared in `package.json` and `functions/package.json` with 0 imports. Canonical `@google/genai@^2.24.0` is used across client and server.
*   **Remediation Steps:** Uninstall `@google/generative-ai` from root and `functions` packages, keeping `package-lock.json` lean and eliminating dependency confusion.

### Opportunity 3: Optimize Express Server Bundle Size (`dist/server.cjs`)
*   **Category:** Performance / Server Architecture
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** `dist/server.cjs` is 20.2 MB because esbuild bundles Node dependencies inline into a monolithic CJS artifact.
*   **Remediation Steps:** Update `package.json` build script to mark heavy Node packages external (`--external:@google/genai`, `--external:@azure/storage-blob`, `--external:drizzle-orm`, `--external:pg`, `--external:firebase-admin`), reducing build artifact size to < 2 MB and speeding deployment container start times.

### Opportunity 4: Delegate Hardcoded Municipal Rates to Canonical `coctFY2025()`
*   **Category:** Domain Logic / Statutory Compliance
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** Inline rate ratios (`0.0126 : 0.0063`) exist in `server.ts` planning routes and `LiveMvpGisCard.tsx`, violating AGENTS.md §5 directive.
*   **Remediation Steps:** Refactor inline rate factor math to invoke `coctFY2025()`, guaranteeing single-source-of-truth accuracy across all valuation and planning endpoints.

### Opportunity 5: Remediate Non-Interactive Click Handlers & Add Keyboard Accessibility
*   **Category:** Accessibility (WCAG 2.1 AA)
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** 5 key UI components use `onClick` on non-interactive `div` or `span` elements without `role="button"`, `tabIndex`, or keyboard event listeners (`onKeyDown`).
*   **Remediation Steps:** Refactor clickable elements in `TenantSwitcher.tsx`, `AddBookmarkDialog.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, and `StreetViewCard.tsx` to use proper `<button>` elements or accessible keyboard wrappers. Ensure min 44px touch targets.

### Opportunity 6: Align `README.md` and `.env.example` with Production Contracts
*   **Category:** Documentation Integrity
*   **Impact:** 3 | **Effort:** 1 | **Score:** 3
*   **Description:** `README.md` omits `VITE_FIREBASE_AI_*` env vars and documents legacy `POSTGRES_URL`. `.env.example` sets `VITE_STORAGE_PROVIDER=firebase` instead of active `azure`.
*   **Remediation Steps:** Update `README.md` environment variable matrix to list active Drizzle pool variables (`SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`) and `VITE_FIREBASE_AI_*` variables. Update `.env.example` to default to `VITE_STORAGE_PROVIDER=azure`.

### Opportunity 7: Add Missing `alt` Attributes & ARIA Labels Across UI Components
*   **Category:** Accessibility (WCAG 2.1 AA)
*   **Impact:** 3 | **Effort:** 1 | **Score:** 3
*   **Description:** `<img>` elements in `CollapsibleSidebar`, `FeaturePopup`, `GooglePlacePanel`, and `GoogleStreetView` lack `alt` text. Icon buttons lack screen-reader labels.
*   **Remediation Steps:** Add descriptive `alt` tags and `aria-label` attributes across component templates.

### Opportunity 8: Code-Split Heavy Client PDF Engine (`pdfmake`)
*   **Category:** Client Performance / Bundle Size
*   **Impact:** 5 | **Effort:** 3 | **Score:** 15
*   **Description:** `es` (`pdfmake`) adds 433 kB (180 kB gzipped) to initial asset bundles even when PDF generation is not actively requested.
*   **Remediation Steps:** Dynamically import (`import('pdfmake')`) inside `pdfGenerator.ts` on-demand when the user clicks "Export PDF".

### Opportunity 9: Systematically Reduce `@typescript-eslint/no-explicit-any` Warnings
*   **Category:** Code Quality / Type Safety
*   **Impact:** 3 | **Effort:** 3 | **Score:** 9
*   **Description:** 868 explicit `any` warnings exist across spatial computation services, API routes, and admin UI components.
*   **Remediation Steps:** Replace `any` usages in `SpatialComputationService`, `SpatialAnalysisBus`, and `vectorTiles.ts` with strong domain types from `src/types/domain.ts` and `src/types/spatial.ts`.

### Opportunity 10: Standardize Export Conventions & Remove Duplicate Exports
*   **Category:** Code Maintainability
*   **Impact:** 2 | **Effort:** 2 | **Score:** 4
*   **Description:** 23 components export both `default` and named exports simultaneously.
*   **Remediation Steps:** Standardize component files on named exports, updating barrel exports and page imports across `src/pages/` and `src/components/`.

---

## Conclusion & Action Plan

By executing the **Top 10 Debt-Reduction Opportunities**, the CapeWise platform will achieve:
1. **Zero build warnings & smaller bundle sizes** (saving ~430 kB initial client payload & shrinking `server.cjs` from 20.2 MB to < 2 MB).
2. **WCAG 2.1 AA Accessibility Compliance** across all interactive controls and media elements.
3. **Aligned Architecture & Setup Documentation** matching the production Express 5 + Vite 8 + React 19 + Azure/Firebase runtime.
4. **Guaranteed Statutory Valuation Integrity** by eliminating hardcoded rate factor formulas in favor of canonical `coctFY2025()` delegation.
5. **Enhanced Developer Velocity & Maintainability** with clean root directories, zero unused packages, and strict TypeScript domain contracts.
