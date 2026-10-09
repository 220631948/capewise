/**
 * ============================================================
 * FILE: docs/architecture/technical-debt-audit.md
 * PURPOSE:
 *   Comprehensive Technical Debt, Performance, Accessibility, Dead Code,
 *   Unused Components, Outdated Patterns, Excessive Bundle Size, and
 *   Documentation Drift Audit for CapeWise Urban Property Intelligence.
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

**Last Updated:** 2026-10-06
**Repository:** CapeWise / GeoVerity Urban Property Intelligence Platform  
**Target Runtime:** Node 22 + React 19 + Vite 8 + Express 5 (Azure App Service / Firebase Hosting)
**Audit Scope:** Full codebase scan (`src/`, `server.ts`, `docs/`, `scripts/`, `functions/`, `package.json`, build artifacts)

---

## Executive Summary

This document provides a systematic, data-driven audit of technical debt, dead code, unused components, outdated patterns, excessive bundle size, performance bottlenecks, accessibility concerns, and documentation drift across the CapeWise platform.

All findings are evaluated using a standardized **Business Impact (1–5) × Remediation Effort (1–5)** scoring framework to establish the **Top 10 Debt-Reduction Opportunities** and track remediation progress across engineering sprints.

### Key Audit Metrics (Live Repository Scan)
- **Express Server Bundle (`dist/server.cjs`)**: **20.3 MB** (35.4 MB sourcemap) — cause: inline bundling of heavy Node packages (`@azure/storage-blob`, `@google/genai`, `firebase-admin`, `pg`, `drizzle-orm`, `@google-cloud/bigquery`, `@modelcontextprotocol/sdk`).
- **Largest Client Bundle Chunks**:
  - `vendor-gis`: **1,072.77 kB** (293.39 kB gzipped) — MapLibre GL, Deck.gl, ArcGIS REST wrappers.
  - `vendor-firebase`: **635.75 kB** (194.58 kB gzipped) — Firebase Auth & Firestore SDKs.
  - `vendor-pdf` (`pdfmake`): **433.11 kB** (180.30 kB gzipped) — statically imported in `pdfGenerator.ts`.
  - `vendor-turf`: **371.84 kB** (95.32 kB gzipped) — Turf.js spatial calculation modules.
  - `vendor-ui`: **352.05 kB** (114.57 kB gzipped) — Radix UI primitives and shared components.
- **TypeScript Strictness (`tsc --noEmit`)**: **27 errors** flagged across `src/components/`, `src/pages/`, `src/services/`, and `scripts/` (e.g. `@turf/intersect` undeclared dependency in `spatialWorkerBridge.ts` / `spatial.worker.ts`, React 19 Radix UI prop type mismatches, class ErrorBoundary `this.state`/`this.props` typing).
- **ESLint Explicit `any` Warnings**: 827 warnings across spatial calculation services, API adapters, and admin components.

---

## 1. Technical Debt Scan Findings

| ID | Finding & Scope | Affected File(s) / Path(s) | User / System Impact | Effort to Fix | Priority Tier |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **TD-01** | **Undeclared Turf.js Package Dependency** | `src/services/spatialWorkerBridge.ts:28`, `src/workers/spatial.worker.ts:39` | High: Causes `tsc` build errors and runtime worker fallback failure when `@turf/intersect` is imported without package declaration in `package.json`. | 1 (30m) | **P0 Quick Win** |
| **TD-02** | **React 19 & Radix UI JSX Type Mismatches** | `ExportChoiceDialog.tsx`, `CadastreDataTableModal.tsx`, `Button.tsx`, `DropdownMenu.tsx`, `Separator.tsx`, `Tabs.tsx`, `Toast.tsx`, `select.tsx`, `MapPage.tsx` | Moderate: Causes 15+ `tsc` errors due to missing `key` props on custom wrappers or Radix UI primitive prop type changes in React 19. | 2 (1–2h) | **P0 Quick Win** |
| **TD-03** | **React 19 ErrorBoundary Class Component Typing** | `src/components/map/RightDetailDrawer.tsx:272`, `src/main.tsx:111` | Moderate: Class-based `ErrorBoundary` lacks proper generic types for `this.state` / `this.props`, causing `TS2339` errors. | 1 (30m) | **P0 Quick Win** |
| **TD-04** | **Hardcoded Municipal Rate Calculations** | `server.ts` planning routes (`/api/planning/*`) and `src/components/landing/LiveMvpGisCard.tsx` | High: Inline rate factor ratios (`0.0126 : 0.0063`) risk divergence against CoCT statutory rate updates. Violates AGENTS.md §5 directive requiring delegation to `coctFY2025()`. | 2 (1–2h) | **P1 Strategic** |
| **TD-05** | **Explicit `any` Annotations (827 Count)** | `SpatialComputationService.ts`, `SpatialAnalysisBus.ts`, `vectorTiles.ts`, `firestoreDiagnostics.ts` | Moderate: Weakens compile-time type safety and domain model guarantees. | 3 (1–2d) | **P2 Strategic** |
| **TD-06** | **Playwright Declarations in Diagnostic Scripts** | 18 scripts in `scripts/` (`debug-map-state.ts`, `test-zoom-interaction.ts`, etc.) | Low: Missing `playwright` module resolution during root `tsc` checks. | 1 (30m) | **P2 Maintenance** |

---

## 2. Dead Code & Unused Dependencies

| Item Category | Target File(s) / Path(s) | Impact / Risk | Remediation Action | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Unused NPM Dependency** | `@google/generative-ai@^0.24.1` in `package.json` and `functions/package.json` | 0 imports in `src/` and `server.ts`; superseded by `@google/genai@^2.24.0` | Remove `@google/generative-ai` from `package.json` and `functions/package.json`. | Documented Candidate |
| **Unused Enum Members** | `EvidenceOrigin` and `EvidenceResultType` in `src/types/evidence-model.ts` | Discrepancy flagged in evidence model | Prune unused enum values or consolidate into `src/types/evidence.ts`. | Documented Candidate |
| **Orphan Scratch & Test Scripts** | Root and `scripts/` scratch files (`test_endpoints.cjs`, `temp_fix.py`) | Increases clone noise, confuses automated tooling | Archive obsolete scripts to `scripts/archive/`. | Documented Candidate |

---

## 3. Unused Components & Export Overhead

| Finding Category | Affected Locations | User / System Impact | Remediation Action | Priority Tier |
| :--- | :--- | :--- | :--- | :--- |
| **Duplicate Component Exports** | 23+ UI component files (e.g., `AiProviderBadge`, `RBACGuard`, `KanbanBoard`, `LiveMvpGisCard`) exporting both `default` and named exports | Minor export overhead and inconsistent import patterns across pages | Standardize on named exports across `src/components/`. | **P3 Backlog** |
| **Unreferenced Standalone Demo Components** | `HeroSceneFallback.tsx`, standalone scratch demo components | Increases client bundle scan surface | Audit component imports and dynamic imports; prune unused fallback components. | **P3 Backlog** |

---

## 4. Outdated Code Patterns

| Finding Category | Affected Locations | Risk & Impact | Remediation Action | Priority Tier |
| :--- | :--- | :--- | :--- | :--- |
| **Non-Interactive Accessible Click Handlers** | `TenantSwitcher.tsx`, `AddBookmarkDialog.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, `StreetViewCard.tsx` | High: `onClick` on `<div>` or `<span>` without `role="button"`, `tabIndex={0}`, or keyboard listeners (`onKeyDown`). Violates WCAG 2.1 AA. | Refactor clickable elements to native `<button>` or accessible keyboard wrappers. | **P1 Strategic** |
| **Class-based Error Boundaries with Outdated Typings** | `RightDetailDrawer.tsx`, `main.tsx` | Moderate: React 19 class ErrorBoundaries fail strict type checks. | Convert to typed class components with explicit `React.Component<Props, State>`. | **P0 Quick Win** |
| **`import.meta` CJS Build Warnings** | `src/lib/firebase.ts:73`, `src/lib/adminEmails.ts:24` | Low: `esbuild server.ts --bundle --format=cjs` outputs warnings because `import.meta` is empty in CJS format. | Use safe environment access checks (`typeof process !== 'undefined'`). | **P2 Maintenance** |

---

## 5. Excessive Bundle Size & Build Bottlenecks

### A. Express Server Build Size (`dist/server.cjs`)
* **Current Size:** **20.3 MB** (35.4 MB sourcemap).
* **Root Cause:** `esbuild server.ts --bundle --platform=node` inline-bundles Node dependencies (`@azure/storage-blob`, `@google/genai`, `firebase-admin`, `pg`, `drizzle-orm`, `@google-cloud/bigquery`, `@modelcontextprotocol/sdk`).
* **Target:** Externalize heavy Node modules (`--external:@azure/storage-blob --external:@google/genai --external:firebase-admin --external:pg --external:drizzle-orm --external:@google-cloud/bigquery --external:@modelcontextprotocol/sdk`), shrinking `dist/server.cjs` to < 2 MB and accelerating container startup.

### B. Client Bundle Chunks (`npm run build`)
* **`vendor-pdf` (`pdfmake`)**: **433.11 kB** (180.30 kB gzipped) statically imported in `pdfGenerator.ts`.
  * **Remediation:** Dynamically import (`import('pdfmake')`) on-demand when the user clicks "Export PDF".
* **`vendor-gis`**: **1,072.77 kB** (293.39 kB gzipped) containing MapLibre GL, Deck.gl, ArcGIS REST wrappers.
  * **Remediation:** Continue modularizing ArcGIS sub-features and lazy-loading 3D massing tools.

---

## 6. Performance & Viewport Bottlenecks

| Area | Description | Impact | Remediation Action | Priority Tier |
| :--- | :--- | :--- | :--- | :--- |
| **Large Cadastre Data Tables** | `CadastreDataTableModal.tsx` renders hundreds of tabular DOM elements without DOM virtualization | High: Main-thread layout jank and high Total Blocking Time (TBT) on large parcel queries | Integrate `@tanstack/react-virtual` for windowed row rendering. | **P1 Strategic** |
| **Main-Thread Spatial Computations** | Fallback in `spatialWorkerBridge.ts` runs Turf buffering/intersections synchronously on main thread when Web Worker is disabled | Moderate: UI freeze during slider drags | Optimally buffer inputs and enforce request debouncing (≥300ms). | **P2 Maintenance** |

---

## 7. Documentation Drift Analysis

| Document Path | Document Claim | Actual Code State | Drift Severity | Remediation |
| :--- | :--- | :--- | :--- | :--- |
| **`README.md` Environment Table** | Environment table omits `VITE_FIREBASE_AI_*` variables and lists legacy `POSTGRES_URL`. | Production uses `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD` for Drizzle PostgreSQL pool, plus `VITE_FIREBASE_AI_*` for client Firebase AI Logic. | **HIGH** | Update `README.md` environment matrix to reflect Drizzle PostgreSQL and Firebase AI variables. |
| **`.env.example` Storage Provider** | Lists `VITE_STORAGE_PROVIDER=firebase` as default. | Production runtime relies on Azure Blob Storage (`VITE_STORAGE_PROVIDER=azure`) via short-lived SAS (`POST /api/storage/azure/sas`). | **HIGH** | Update `.env.example` to set `VITE_STORAGE_PROVIDER=azure` with explicit contract comments. |
| **`docs/architecture/technical-debt-audit.md`** | Historical server bundle size recorded as 19.8 MB. | Current live build produces **20.3 MB** `dist/server.cjs` and 27 `tsc` errors. | **HIGH** | Updated in this audit document. |

---

## 8. Technical Debt Scoring Matrix (Impact × Effort)

### Scoring Framework
* **Business Impact (1 to 5):** 1 = Negligible; 2 = Low; 3 = Moderate; 4 = High; 5 = Critical (crash/security risk).
* **Remediation Effort (1 to 5):** 1 = Trivial (<30m); 2 = Low (1–2h); 3 = Moderate (0.5–1d); 4 = High (2–3d); 5 = Complex (>3d).
* **Debt Score:** `Impact × Effort`
* **Priority Ranking:** High Impact with lower Effort yields top ROI.

| ID | Technical Debt Description | Category | Impact (1-5) | Effort (1-5) | Score (I × E) | Priority Rank | Status |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| **TD-01** | Code-Split Heavy Client PDF Engine (`pdfmake`) | Client Bundle Size | 5 | 2 | **10** | **P1 (Top ROI)** | Planned |
| **TD-02** | Remove Unused `@google/generative-ai` Package | Dependency Hygiene | 3 | 1 | **3** | **P0 Quick Win** | Planned |
| **TD-03** | Resolve Undeclared Turf Submodules & Fix `tsc` Errors | Type Safety / Build | 4 | 2 | **8** | **P0 Quick Win** | In Progress |
| **TD-04** | Optimize Express Server CJS Bundle (`dist/server.cjs` 20.3 MB → <2 MB) | Server Build Size | 4 | 2 | **8** | **P1 Strategic** | Planned |
| **TD-05** | Delegate Hardcoded Rates in `server.ts` & `LiveMvpGisCard` to `coctFY2025()` | Statutory Compliance | 4 | 2 | **8** | **P1 Strategic** | Planned |
| **TD-06** | Fix Non-Interactive `onClick` Elements & Add ARIA Labels | Accessibility (WCAG 2.1) | 4 | 2 | **8** | **P1 Strategic** | Planned |
| **TD-07** | Align `README.md` and `.env.example` with Active Drizzle & Azure Contracts | Documentation | 3 | 1 | **3** | **P0 Quick Win** | In Progress |
| **TD-08** | Virtualize Large Cadastre Data Tables (`CadastreDataTableModal`) | UI Performance | 4 | 3 | **12** | **P1 Strategic** | Planned |
| **TD-09** | Systematically Reduce `@typescript-eslint/no-explicit-any` Warnings (827 Count) | Code Quality | 3 | 3 | **9** | **P2 Strategic** | Ongoing |
| **TD-10** | Standardize Component Named Exports & Remove Duplicate Exports | Maintainability | 2 | 2 | **4** | **P3 Backlog** | Planned |

---

## 9. Top 10 Debt-Reduction Opportunities

1. **Code-Split Heavy Client PDF Engine (`pdfmake`)** (Score: 10, Priority: P1): Dynamically import `pdfmake` on demand inside `pdfGenerator.ts`, shaving **433 kB** off initial client bundle.
2. **Remove Obsolete `@google/generative-ai` Dependency** (Score: 3, Priority: P0): Uninstall unused `@google/generative-ai` from `package.json` and `functions/package.json`.
3. **Resolve Undeclared Turf Submodules & Fix `tsc` Errors** (Score: 8, Priority: P0): Fix 27 `tsc` errors by properly typing Radix UI wrappers, class ErrorBoundaries, and Turf module declarations.
4. **Optimize Express Server CJS Bundle (`dist/server.cjs`)** (Score: 8, Priority: P1): Mark heavy Node packages external in `package.json` build command to reduce server bundle size from 20.3 MB to < 2 MB.
5. **Delegate Hardcoded Rates to Canonical `coctFY2025()`** (Score: 8, Priority: P1): Replace inline rate factor formulas (`0.0126 : 0.0063`) in `server.ts` planning routes and `LiveMvpGisCard.tsx` with canonical `coctFY2025()` delegation.
6. **Remediate Non-Interactive Click Handlers & Accessibility** (Score: 8, Priority: P1): Refactor clickable `div`/`span` elements to native `<button>` or accessible keyboard controls in 5 key components.
7. **Align `README.md` and `.env.example` with Production Contracts** (Score: 3, Priority: P0): Update `README.md` environment matrix to list active Drizzle PostgreSQL pool variables and default `.env.example` `VITE_STORAGE_PROVIDER` to `azure`.
8. **Virtualize Large Cadastre Data Tables** (Score: 12, Priority: P1): Implement `@tanstack/react-virtual` in `CadastreDataTableModal.tsx` for smooth scrolling over large parcel datasets.
9. **Reduce Explicit `any` Annotations Across Spatial Services** (Score: 9, Priority: P2): Replace 827 `any` types with strong domain interfaces from `src/types/domain.ts` and `src/types/spatial.ts`.
10. **Standardize Export Conventions Across UI Components** (Score: 4, Priority: P3): Standardize 23+ UI components on named exports to eliminate export duplication.
