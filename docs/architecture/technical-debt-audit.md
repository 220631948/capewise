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

**Last Updated:** 2026-10-11
**Repository:** CapeWise / GeoVerity Urban Property Intelligence Platform  
**Target Runtime:** Node 22 + React 19 + Vite 8 + Express 5 (Azure App Service / Firebase Hosting)
**Audit Scope:** Full codebase scan (`src/`, `server.ts`, `docs/`, `scripts/`, `functions/`, `package.json`)

---

## Executive Summary

This document provides a systematic, data-driven audit of technical debt, dead code, performance bottlenecks, accessibility concerns, maintainability risks, and documentation drift across the CapeWise platform.

All findings are evaluated using a standardized **User Impact (1–5) × Remediation Effort (1–5)** scoring framework to establish ROI rankings and prioritize engineering remediation sprints.

### Key Audit Findings Summary
1. **Express Server Bundle Bloat (`dist/server.cjs` ~20.3 MB)**: esbuild inline bundling without marking heavy Node packages external (`@google/genai`, `@azure/storage-blob`, `drizzle-orm`, `pg`, `firebase-admin`).
2. **Client Initial Payload Overhead (`vendor-pdf` 433 kB)**: Static import of `pdfmake` in `pdfGenerator.ts` adds 433 kB to initial bundle instead of dynamic `import()`.
3. **Statutory Rate Hardcoding**: Rate factors (`0.0126` / `0.0063`) hardcoded in `siteAssemblyService.ts`, `valuationAppealService.ts`, `CadastreDataTableModal.tsx`, `RatesScorecard.tsx`, and `ValuationAppealStudioDrawer.tsx` rather than delegating exclusively to `SpatialComputationService.coctFY2025()`.
4. **Keyboard & Screen Reader Accessibility**: Clickable `div`/`span` elements in `TenantSwitcher.tsx`, `RightDetailDrawer.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, and `ComparePage.tsx` missing `role="button"`, `tabIndex`, or keyboard handlers.
5. **Unused Dependencies & Superseded Files**: Obsolete `@google/generative-ai` package and 12 unused dev/prod dependencies; 14 superseded components/services identified (`OmniSearchCommandPalette.tsx`, `StreetViewPanel.tsx`, `MassingSimulator.tsx`, `flightPathService.ts`, `avmService.ts`, etc.).
6. **Documentation Mismatch**: `README.md` documents legacy `POSTGRES_URL` instead of Drizzle pool parameters (`SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`) and omits `VITE_FIREBASE_AI_*` variables. `.env.example` lists `VITE_STORAGE_PROVIDER=firebase` instead of production default `azure`.

---

## 1. Dead Code Candidates & Dependency Hygiene

### A. Unused / Obsolete Dependencies in `package.json`
| Dependency Name | Type | Scope / Impact | Remediation Action | Status |
| :--- | :--- | :--- | :--- | :--- |
| `@google/generative-ai@^0.24.1` | Prod | 0 imports; superseded by `@google/genai@^2.24.0` | Remove from `package.json` and `functions/package.json`. | **Quick Win (P0)** |
| `@react-spring/web` | Prod | Superseded by `framer-motion` and `motion` | Remove from `package.json`. | **Quick Win (P0)** |
| `@tootallnate/once` | Prod | Unused utility package | Remove from `package.json`. | **Quick Win (P0)** |
| `react-instantsearch` | Prod | Unused; search relies on `OmniSearchPalette.tsx` & Algolia REST | Remove from `package.json`. | **Quick Win (P0)** |
| `ip-address` | Prod | Express rate limiting relies on standard Express headers | Remove from `package.json`. | **Quick Win (P0)** |
| `vaul` | Prod | Drawer primitives implemented via custom Radix UI & Tailwind | Remove from `package.json`. | **Quick Win (P0)** |
| `chrome-launcher` | Dev | Unused browser launcher | Remove from `package.json`. | **Quick Win (P0)** |
| `lighthouse` | Dev | Automated quality audits executed via Playwright MCP | Remove from `package.json`. | **Quick Win (P0)** |

### B. Superseded Components & Services (Candidate Dead Code)
| Item Path | Category | Reason / Superseded By | Remediation |
| :--- | :--- | :--- | :--- |
| `src/components/search/OmniSearchCommandPalette.tsx` | Component | Superseded by `src/components/search/OmniSearchPalette.tsx` | Deprecate or delete file. |
| `src/components/map/StreetViewPanel.tsx` | Component | Superseded by `GoogleStreetView.tsx` & `StreetViewCard.tsx` | Deprecate or delete file. |
| `src/components/3d/MassingSimulator.tsx` | Component | Superseded by `SiteAssemblyStudio.tsx` & `MassingViewer3D.tsx` | Deprecate or delete file. |
| `src/services/flightPathService.ts` | Service | Superseded by `SpatialComputationService.ts` | Deprecate or delete file. |
| `src/services/avmService.ts` | Service | Superseded by `SpatialComputationService.ts` & `ComparableSalesFinder.tsx` | Deprecate or delete file. |
| `src/services/topographyElevationService.ts` | Service | Elevation contours provided via MapLibre terrain / vector tiles | Deprecate or delete file. |
| `src/pages/app/map/MapToolsZone.tsx` | Page Zone | Modular map layout merged into `MapPage.tsx` unified canvas | Deprecate or delete file. |
| `src/pages/app/map/MapCanvasZone.tsx` | Page Zone | Modular map layout merged into `MapPage.tsx` unified canvas | Deprecate or delete file. |

---

## 2. Documentation Drift Analysis

| Document Path | Document Claim | Actual Code State | Severity | Remediation |
| :--- | :--- | :--- | :---: | :--- |
| **`README.md` Environment Table** | Documents legacy `POSTGRES_URL` and omits `VITE_FIREBASE_AI_*` env variables. | Drizzle PostgreSQL pool requires `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`. Client uses `VITE_FIREBASE_AI_LOCATION`, `VITE_FIREBASE_AI_MODEL_FLASH`, `VITE_FIREBASE_AI_MODEL_PRO`. | **HIGH** | Update `README.md` environment section with active Drizzle pool & Firebase AI variables. |
| **`.env.example` Storage Provider** | Sets `VITE_STORAGE_PROVIDER=firebase` as default. | Production uses Azure Blob Storage (`VITE_STORAGE_PROVIDER=azure`) via short-lived SAS (`POST /api/storage/azure/sas`). | **MEDIUM** | Change `.env.example` default to `VITE_STORAGE_PROVIDER=azure`. |
| **`docs/ai/gemini-integration.md`** | Previously claimed FastAPI/Python backend and Next.js frontend. | Express 5 TypeScript backend (`server.ts`) + Vite 8 React 19 SPA + `@google/genai` proxy. | **RESOLVED** | Documentation verified and aligned. |

---

## 3. Quantified Performance & Bundle Size Bottlenecks

### A. Express Server Build Size (`dist/server.cjs`)
*   **Current Artifact Size:** **20.3 MB** (35.4 MB sourcemap).
*   **Root Cause:** `esbuild server.ts --bundle --platform=node` bundles Node modules inline without `--external` flags for heavy packages.
*   **Target State:** Add `--external:@google/genai --external:@azure/storage-blob --external:drizzle-orm --external:pg --external:firebase-admin` to build script, reducing `dist/server.cjs` to < 2 MB and accelerating container deployment.

### B. Client Bundle Chunks (`pnpm run build`)
| Chunk / Asset | Size (Uncompressed) | Gzipped Size | Performance Impact & Strategy |
| :--- | :--- | :--- | :--- |
| **`vendor-gis`** | **1,072.77 kB** | 293.39 kB | MapLibre GL, Deck.gl, ArcGIS wrappers. Lazy-loaded on WebGIS routes. |
| **`vendor-firebase`** | **635.75 kB** | 194.58 kB | Auth & Firestore real-time client SDKs. |
| **`vendor-pdf`** | **433.11 kB** | 180.30 kB | Static import of `pdfmake` in `pdfGenerator.ts`. Target: Dynamic `import('pdfmake')` on user click. |
| **`MapPage`** | **367.11 kB** | 101.11 kB | Main WebGIS route container chunk. Lazy-loaded via React Suspense. |
| **`vendor-turf`** | **371.84 kB** | 95.32 kB | Modularized Turf.js spatial calculation functions (`@turf/*`). |

---

## 4. Accessibility Concerns (WCAG 2.1 AA Categorization)

| Severity | Category | Affected Components & Details | Remediation Status |
| :--- | :--- | :--- | :--- |
| **CRITICAL** | **Non-Interactive Click Handlers** | Clickable `div`/`span` elements lacking `role="button"`, `tabIndex={0}`, or keyboard listeners (`onKeyDown`).<br/>*Locations:* `TenantSwitcher.tsx:272`, `RightDetailDrawer.tsx:664`, `CadastreDataTableModal.tsx:279`, `LayerPanel.tsx:192,723`, `ComparePage.tsx:313`, `ProfilePage.tsx:265`. | In Progress |
| **HIGH** | **Missing Image Alternative Text (`alt`)** | `<img>` elements missing `alt` attribute in `StreetViewPanel.tsx:32`. | In Progress |
| **MEDIUM** | **Missing Collapsible State Attributes** | Sliding HUD panels missing `aria-expanded` and `aria-controls`. | Remediated in `MapRightRail` |
| **LOW** | **Landmark Region Structure** | Sub-dashboards missing semantic landmark wrappers (`<main>`, `<aside>`, `<region>`). | Remediated in `ParcelStatutoryBadgeBar` |

---

## 5. Outdated Code Patterns & Code Quality Risks

| Category | Affected Locations | Risk & Impact | Remediation Action | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Hardcoded Municipal Rate Ratios** | `siteAssemblyService.ts:165`, `valuationAppealService.ts:79`, `CadastreDataTableModal.tsx:363`, `RatesScorecard.tsx:132`, `ValuationAppealStudioDrawer.tsx:212` | Divergence risk against CoCT rate updates; violates AGENTS.md §5 directive. | Replace inline `0.0126`/`0.0063` ratios with canonical `coctFY2025()` invocation. | Documented Debt |
| **Explicit `any` Annotations** | 769 total `any` instances (`server.ts`: 198, `MapPage.tsx`: 44, `PropertyWorkspacePanel.tsx`: 25, `OmniSearchPalette.tsx`: 20, `SpatialComputationService.ts`: 17) | Reduces TypeScript type safety and compile-time contract guarantees. | Replace `any` annotations with strong domain types from `src/types/domain.ts` & `src/types/spatial.ts`. | Ongoing |
| **`import.meta` CJS Warnings** | `src/lib/firebase.ts:73` and `src/lib/adminEmails.ts:24` | `esbuild` outputs warnings in CJS output format. | Refactor environment getters to verify `typeof process !== 'undefined'`. | Planned |

---

## 6. Technical Debt Scoring Matrix (Impact × Effort)

### Scoring Methodology
*   **User/Business Impact (1 to 5):** 1 = Negligible; 2 = Low; 3 = Moderate; 4 = High; 5 = Critical.
*   **Remediation Effort (1 to 5):** 1 = Trivial (<30m); 2 = Low (1–2h); 3 = Moderate (0.5–1d); 4 = High (2–3d); 5 = Complex (>3d).
*   **Score:** `Impact × Effort` (Weighted Debt Index).

| ID | Finding Description | Category | Impact (1-5) | Effort (1-5) | Score (I × E) | Priority Tier | Status |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| **TD-01** | Optimize Express Server Bundle (`dist/server.cjs` 20.3 MB → <2 MB) | Build / Perf | 4 | 2 | **8** | **P0 Quick Win** | In Progress |
| **TD-02** | Dynamic Import of Heavy Client PDF Engine (`pdfmake` ~433 kB) | Client Perf | 5 | 2 | **10** | **P0 Quick Win** | Planned |
| **TD-03** | Delegate Inline Rate Ratios to `coctFY2025()` across Services & UI | Domain Logic | 4 | 2 | **8** | **P0 Quick Win** | In Progress |
| **TD-04** | Remediate Non-Interactive `onClick` Handlers & Keyboard Accessibility | Accessibility | 4 | 2 | **8** | **P0 Quick Win** | In Progress |
| **TD-05** | Remove Obsolete `@google/generative-ai` & Unused Packages | Dependency Hygiene | 3 | 1 | **3** | **P0 Quick Win** | Planned |
| **TD-06** | Align `README.md` and `.env.example` with Active Drizzle & Azure Contracts | Documentation | 3 | 1 | **3** | **P1 Quick Win** | In Progress |
| **TD-07** | Clean Up Superseded Component Files & Legacy Zone Containers | Code Hygiene | 3 | 2 | **6** | **P2 Medium** | Planned |
| **TD-08** | Systematically Reduce 769 `@typescript-eslint/no-explicit-any` Annotations | Code Quality | 3 | 3 | **9** | **P2 Strategic** | Ongoing |
| **TD-09** | Offload Synchronous Heavy Multi-Parcel Consolidation to Web Workers | Performance | 3 | 3 | **9** | **P2 Strategic** | Planned |
| **TD-10** | Standardize Component Named Exports & Remove Duplicate Exports | Maintainability | 2 | 2 | **4** | **P3 Low** | In Progress |

---

## 7. Actionable Remediation Roadmap

1. **Sprint 1 (P0 Quick Wins)**:
   - Externalize heavy Node packages in `package.json` server build script.
   - Refactor `pdfGenerator.ts` to dynamically `import('pdfmake')`.
   - Replace inline `0.0126`/`0.0063` rate ratios with `coctFY2025()`.
   - Add proper `<button>` wrappers or `role="button"` + `tabIndex={0}` + `onKeyDown` to clickable elements in `TenantSwitcher.tsx`, `RightDetailDrawer.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, and `ComparePage.tsx`.
   - Uninstall `@google/generative-ai` and unused packages.

2. **Sprint 2 (P1 & P2 Strategic Enhancements)**:
   - Update `README.md` environment matrix and `.env.example` storage provider defaults.
   - Prune superseded candidate files after verifying zero remaining imports.
   - Incrementally replace explicit `any` types in `server.ts` and `MapPage.tsx` with strong TypeScript domain interfaces.
   - Wire `spatialWorkerBridge.ts` for heavy multi-parcel spatial buffering.
