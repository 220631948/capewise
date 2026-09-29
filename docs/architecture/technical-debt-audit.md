<!--
============================================================
FILE: docs/architecture/technical-debt-audit.md
PURPOSE:
  Comprehensive Technical Debt, Performance, Accessibility, Dead Code,
  and Documentation Drift Audit for CapeWise Urban Property Intelligence.

RESPONSIBILITIES:
  - Quantify performance bottlenecks, bundle sizes, and architectural risks.
  - Identify dead code candidates and obsolete root scripts.
  - Report documentation drift against live code contracts.
  - Categorize accessibility findings by WCAG 2.1 severity.
  - Score technical debt using Business Impact × Remediation Effort matrix.
  - Deliver actionable Top 10 Debt-Reduction Opportunities.
============================================================
-->

# CapeWise Technical Debt & Architecture Audit

**Last Updated:** 2026-09-29
**Repository:** CapeWise / GeoVerity Urban Property Intelligence Platform  
**Target Runtime:** Node 22 + React 19 + Vite 8 + Express 5 (Azure App Service / Firebase Hosting)
**Audit Scope:** Full codebase scan (`src/`, `server.ts`, `docs/`, `scripts/`, `functions/`, `package.json`)

---

## Executive Summary

This document provides a systematic, data-driven audit of technical debt, dead code, performance bottlenecks, accessibility concerns, maintainability risks, and documentation drift across the CapeWise platform.

All findings are evaluated using a standardized **Business Impact (1–5) × Remediation Effort (1–5)** scoring framework to establish the **Top 10 Debt-Reduction Opportunities** and track remediation progress across engineering sprints.

Recent Autonomous Swarm accomplishments integrated into this audit:
- **P0 Enhanced Search Autocomplete**: Sub-16ms query relevance ranking, synthetic SG26 cadastral parsing, zoning badges, and suburb tags in `OmniSearchPalette.tsx`.
- **P0 Flood Risk Surface Visibility**: `evaluateFloodAndWaterTableRisk` service engine and `FloodWaterTableRiskCard` wired across `EnvironmentTab.tsx`, `ZoningTab.tsx`, and `RightDetailDrawer.tsx` surfacing statutory 1:50/1:100yr flood line corridors, Cape Flats low-lying stormwater catchment basins, seasonal shallow water table depth alerts (<1.5m), and Finished Floor Level (FFL) civil engineering controls.
- **P1 Unified Right Context Rail**: `MapRightRail.tsx` consolidated floating GIS agent and market chat overlays into an accessible, tabbed container.
- **P1 Parcel Statutory Badge Bar**: `ParcelStatutoryBadgeBar.tsx` delivers at-a-glance statutory property metrics (zoning, extent, rates/mo, FAR, height, flood tier).
- **CI / GitHub Actions Recovery**: Restored workflows from broken `@v7` Dependabot bumps to canonical `@v4` / `@v5` / `@v2` versions.

---

## 1. Dead Code & Artifact Candidates

| Item Category | Target File(s) / Path(s) | Impact / Risk | Remediation Action | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Root Scratch Scripts** | Root level is clean. Historical scratch scripts archived. | Clean root directory prevents tooling confusion | Maintained in `scripts/archive/` | **RESOLVED** |
| **Ad-Hoc Root Test Scripts** | Consolidated into `scripts/archive/` (`test-express.js`, `test_endpoints.js`, `test_cct.js`, etc.) | Low maintenance noise; duplicated by `scripts/` and quality regression suites | Maintained in `scripts/archive/` | **RESOLVED** |
| **Root Screenshot Assets** | 80+ PNG files archived in `artifacts/screenshots/` (`audit_*.png`, `route_*.png`, `zero_console_*.png`, etc.) | Prevents root directory clutter and clone size bloat | Organized in `artifacts/screenshots/` | **RESOLVED** |
| **Unused Enum Members** | `EvidenceOrigin` and `EvidenceResultType` in `src/types/evidence-model.ts` | Discrepancy flagged by Knip analyzer | Prune unused enum values or consolidate into `src/types/evidence.ts`. | Documented Candidate |
| **Duplicate Component Exports** | Duplicate `default` and named exports across 23 component files (e.g., `AiProviderBadge`, `RBACGuard`, `KanbanBoard`, `LiveMvpGisCard`) | Minor bundle export overhead and import inconsistency | Standardize on named exports across `src/components/`. | Partially Remediated |

---

## 2. Documentation Drift Analysis

| Document Path | Document Claim | Actual Code State | Drift Severity | Remediation |
| :--- | :--- | :--- | :--- | :--- |
| **`docs/ai/gemini-integration.md`** | Claims backend is **FastAPI/Python**, frontend is **Next.js**, and local fallback is **Ollama**. | Platform uses **Express (`server.ts`)** in TypeScript, **Vite + React 19 SPA** frontend, and canonical `@google/genai` TypeScript SDK via Express proxy. | **HIGH** | Explicitly marked non-authoritative in `GEMINI.md`, `docs/architecture/deep-init.md`, and `AGENTS.md §11`. Scheduled for rewrite to Express + React/Vite + `@google/genai`. |
| **`docs/architecture/service-boundaries.md`** | Outdated API routes and microservice boundaries. | Routes defined centrally in `server.ts` (Azure App Service / Express 5 runtime). | **MEDIUM** | Sync endpoint paths and service definitions with `server.ts`. |
| **Cloud SQL Documentation** | References legacy Cloud SQL PostgreSQL connection strings & instance regions. | Production persistence uses Firestore NoSQL for real-time user state + Azure Blob Storage for uploads. | **MEDIUM** | Audit legacy PostgreSQL references across `docs/architecture/`. |
| **`react-resizable-panels` API Docs** | References legacy 1.x `PanelGroup` / `PanelResizeHandle` imports. | Package was updated to `react-resizable-panels@4.14.1` exporting `Group`, `Panel`, `Separator`, `PanelImperativeHandle`, `LayoutStorage`. | **HIGH** | Update layout import documentation and code references to match 4.x exports. |

---

## 3. Quantified Performance Bottlenecks

### A. Client Bundle Sizes (`pnpm run build`)
Quantified production client asset output from Vite/Rolldown build:

| Chunk / Asset Name | Size (Uncompressed) | Gzipped Size | Description & Bottleneck Risk |
| :--- | :--- | :--- | :--- |
| **`vendor-gis`** | **1,064.80 kB** | 290.88 kB | MapLibre GL, Deck.gl, ArcGIS REST wrappers. Heavy initial loading cost. |
| **`vendor-firebase`** | **634.96 kB** | 194.24 kB | Firebase Auth & Firestore SDKs. Essential for auth & real-time sync. |
| **`MapPage`** | **523.27 kB** | 143.19 kB | Main interactive WebGIS container chunk. Lazy-loaded via React Suspense. |
| **`es` (pdfmake)** | **433.13 kB** | 180.32 kB | Client PDF generation engine. High priority candidate for dynamic `import()`. |
| **`vendor-turf`** | **371.65 kB** | 95.20 kB | Turf.js spatial calculation functions barrel. |
| **`vendor-ui`** | **354.98 kB** | 115.16 kB | Radix UI primitives and shared UI widgets. |
| **`RightDetailDrawer`** | **301.54 kB** | 66.82 kB | Decomposed in Phase 3 into lazy tab components; further optimized in Swarm session. |

### B. Express Server Build Size
*   **`dist/server.cjs`**: **20.1 MB** (35.1 MB sourcemap).
*   **Cause**: `esbuild server.ts --bundle --platform=node` bundles node_modules inline into a single monolithic CJS artifact.
*   **Target**: Mark heavy Node packages external (`--external:express`, `--external:@google/genai`), reducing build artifact size to <2 MB.

### C. Spatial Computation & Viewport Bottlenecks
*   **Un-memoized Spatial Filtering**: Dense GeoJSON polygon operations during viewport pans can cause main-thread jank. Viewport state syncing requires strict `2000ms` debouncing to prevent network loop cascades.
*   **Mitigation Applied**: `filterCollectionByBBox` provides O(1) bounding-box filtering without Turf object allocations during live viewport pans.

---

## 4. Accessibility Concerns (WCAG 2.1 AA Categorization)

| Severity Level | Finding Category | Affected Components & Details | Remediation Status |
| :--- | :--- | :--- | :--- |
| **CRITICAL** | **Non-Interactive Click Handlers** | `onClick` handlers attached to `<div>` and `<span>` elements without `role="button"`, `tabIndex={0}`, or keyboard listeners (`onKeyDown`/`onKeyUp`).<br/>*Locations:* `TenantSwitcher.tsx`, `AddBookmarkDialog.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, `StreetViewCard.tsx`. | In Progress (Remediated in `MapRightRail`, `ParcelStatutoryBadgeBar`, `FloodWaterTableRiskCard`) |
| **HIGH** | **Missing Image Alternative Text (`alt`)** | `<img>` elements lacking `alt` attributes.<br/>*Locations:* `CollapsibleSidebar.tsx`, `FeaturePopup.tsx`, `GooglePlacePanel.tsx`, `GoogleStreetView.tsx`. | Documented |
| **HIGH** | **Icon-Only Buttons Missing Accessible Labels** | Icon buttons (`<button><X /></button>`) lacking `aria-label` or visually hidden screen reader text (`sr-only`). | Remediated in drawer tab bars and close triggers |
| **MEDIUM** | **Missing Collapsible State Attributes** | Sliding HUD panels (`RightDetailDrawer`, `CollapsibleSidebar`, `GisAgentPanel`, `UnifiedIntelligenceRail`) missing `aria-expanded` and `aria-controls`. | Remediated in `MapRightRail` tablist |
| **LOW** | **Landmark Region Structure** | Sub-dashboards missing semantic landmark wrapper elements (`<main>`, `<nav>`, `<aside>`, `<region>`). | Remediated in `ParcelStatutoryBadgeBar` and `FloodWaterTableRiskCard` (`role="region"`) |

---

## 5. Technical Debt Scoring Matrix (Impact × Effort)

### Scoring Methodology
*   **Business Impact (1 to 5):** 1 = Negligible; 2 = Low; 3 = Moderate; 4 = High; 5 = Critical (security/crash risk).
*   **Remediation Effort (1 to 5):** 1 = Trivial (<30m); 2 = Low (1-2h); 3 = Moderate (0.5-1d); 4 = High (2-3d); 5 = Complex (>3d).
*   **Debt Score:** `Impact × Effort` (Total Weighted Debt Index).
*   **ROI Priority Rank:** Higher Impact with lower Effort yields top priority.

| ID | Technical Debt Description | Category | Impact (1-5) | Effort (1-5) | Score (I × E) | Priority Tier | Status |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| **TD-01** | Replace Node `crypto` import in `ReportPreflightService.ts` | Build / Isomorphic | 4 | 1 | **4** | Quick Win (P0) | **RESOLVED** |
| **TD-02** | Align `react-resizable-panels` 4.x export contracts (`Group`, `Separator`) | Build / Dependencies | 5 | 1 | **5** | Quick Win (P0) | Planned |
| **TD-03** | Optimize Express Server Bundle (`dist/server.cjs` 20.1 MB) | Performance / Build | 4 | 2 | **8** | Quick Win (P1) | Planned |
| **TD-04** | Resolve `docs/ai/gemini-integration.md` Documentation Drift | Documentation | 4 | 2 | **8** | Quick Win (P1) | Documented / In Progress |
| **TD-05** | Fix Non-Interactive `onClick` Elements & Keyboard Accessibility | Accessibility | 4 | 2 | **8** | Quick Win (P1) | Partially Remediated |
| **TD-06** | Add Missing `alt` Attributes & ARIA Labels to UI Components | Accessibility | 3 | 1 | **3** | Quick Win (P2) | Planned |
| **TD-07** | Lazy Load / Code Split Heavy Client PDF Libraries (`pdfmake`) | Performance | 5 | 3 | **15** | Strategic Project (P1) | Planned |
| **TD-08** | Reduce `@typescript-eslint/no-explicit-any` Warnings (766 Count) | Code Quality | 3 | 3 | **9** | Strategic Project (P2) | Ongoing |
| **TD-09** | Optimize Spatial Computations & Viewport Render Debouncing | Performance / GIS | 4 | 3 | **12** | Strategic Project (P2) | In Progress |
| **TD-10** | Standardize Component Named Exports & Remove Duplicate Exports | Maintainability | 2 | 2 | **4** | Strategic Project (P3) | In Progress |

---

## 6. Top 10 Debt-Reduction Opportunities

### Opportunity 1: Replace Node `crypto` in Browser-Targeted Services (COMPLETED)
*   **Category:** Build / Isomorphic Compatibility
*   **Impact:** 4 | **Effort:** 1 | **Score:** 4
*   **Description:** `ReportPreflightService.ts` imported Node's native `crypto` module, triggering Vite externalization warnings during client builds.
*   **Action Taken:** Implemented `sha256Sync` pure TypeScript isomorphic helper in `src/utils/cryptoUtils.ts` and updated `ReportPreflightService.ts`. Verified 0 build warnings.

### Opportunity 2: Align `react-resizable-panels` 4.x Import Contracts
*   **Category:** Build / Dependency Alignment
*   **Impact:** 5 | **Effort:** 1 | **Score:** 5
*   **Description:** `react-resizable-panels` upgraded from 1.x to 4.14.1 where legacy `PanelGroup` and `PanelResizeHandle` names are exported as `Group` and `Separator`.
*   **Remediation Steps:** Update `WorkspacePanelLayout.tsx` to import `{ Group as PanelGroup, Panel, Separator as PanelResizeHandle } from 'react-resizable-panels'`.

### Opportunity 3: Optimize Express Server Bundle Size (`dist/server.cjs`)
*   **Category:** Performance / Server Architecture
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** `dist/server.cjs` is 20.1 MB because esbuild bundles node dependencies inline into a monolithic Node artifact.
*   **Remediation Steps:** Update `package.json` build script to mark heavy Node packages external (`--external:express`, `--external:@google/genai`), reducing build artifact size and container startup overhead.

### Opportunity 4: Remediate Documentation Drift in `docs/ai/gemini-integration.md`
*   **Category:** Documentation Integrity
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** Documentation describes a legacy FastAPI/Python/Ollama/Next.js stack that does not reflect the codebase.
*   **Remediation Steps:** Rewrite `docs/ai/gemini-integration.md` to document the actual Express TypeScript proxy, React/Vite SPA integration, `@google/genai` model routing, and SSE agent streaming.

### Opportunity 5: Remediate Non-Interactive Click Handlers & Add Keyboard Accessibility
*   **Category:** Accessibility (WCAG 2.1 AA)
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** 5 key UI components use `onClick` on non-interactive `div` or `span` elements without `role="button"`, `tabIndex`, or keyboard event listeners (`onKeyDown`).
*   **Remediation Steps:** Refactor clickable elements in `TenantSwitcher.tsx`, `AddBookmarkDialog.tsx`, `CadastreDataTableModal.tsx`, `LayerPanel.tsx`, `RightDetailDrawer.tsx`, `StreetViewCard.tsx` to use proper `<button>` elements or accessible keyboard wrappers. Ensure min 44px touch targets.

### Opportunity 6: Add Missing `alt` Attributes & ARIA Labels Across UI Components
*   **Category:** Accessibility (WCAG 2.1 AA)
*   **Impact:** 3 | **Effort:** 1 | **Score:** 3
*   **Description:** `<img>` elements in `CollapsibleSidebar`, `FeaturePopup`, `GooglePlacePanel`, `GoogleStreetView` lack `alt` text. Icon buttons lack screen-reader labels.
*   **Remediation Steps:** Add descriptive `alt` tags and `aria-label` attributes across component templates.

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
