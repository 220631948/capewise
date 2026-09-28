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
  - Categorize accessibility findings by WCAG 2.1 AA severity.
  - Score technical debt using Business Impact × Remediation Effort matrix.
  - Deliver actionable Top 10 Debt-Reduction Opportunities.
============================================================
-->

# CapeWise Technical Debt & Architecture Audit

**Last Updated:** 2026-09-22  
**Repository:** CapeWise / GeoVerity Urban Property Intelligence Platform  
**Target Runtime:** Node 22 + React 19 + Vite 8 + Express (Azure App Service / Firebase Hosting)
**Audit Scope:** Full codebase scan (`src/`, `server.ts`, `docs/`, `scripts/`, `functions/`)

---

## Executive Summary

This document provides a systematic, data-driven audit of technical debt, dead code, performance bottlenecks, accessibility concerns, maintainability risks, and documentation drift across the CapeWise platform.

All findings are evaluated using a standardized **Business Impact (1–5) × Remediation Effort (1–5)** scoring framework to establish the **Top 10 Debt-Reduction Opportunities** and track remediation progress across engineering sprints.

### Recent Architectural & Quality Accomplishments Integrated in Audit
- **P0 Enhanced Search Autocomplete**: Sub-16ms query relevance ranking, synthetic SG26 cadastral parsing, zoning badges, and suburb tags in `OmniSearchPalette.tsx`.
- **P0 Flood Risk Surface Visibility**: `evaluateFloodAndWaterTableRisk` service engine and `FloodWaterTableRiskCard` wired across `EnvironmentTab.tsx`, `ZoningTab.tsx`, and `RightDetailDrawer.tsx` surfacing statutory 1:50/1:100yr flood line corridors, Cape Flats low-lying stormwater catchment basins, seasonal shallow water table depth alerts (<1.5m), and Finished Floor Level (FFL) civil engineering controls.
- **P1 Unified Right Context Rail**: `MapRightRail.tsx` consolidated floating GIS agent and market chat overlays into an accessible, tabbed container.
- **P1 Parcel Statutory Badge Bar**: `ParcelStatutoryBadgeBar.tsx` delivers at-a-glance statutory property metrics (zoning, extent, rates/mo, FAR, height, flood tier).
- **Turf.js & Bundler Import Consolidation**: Fixed `@turf/` subpackage imports and `react-resizable-panels` 4.x exports to ensure 100% clean production client and server builds.
- **Automated Regression Suite Verification**: All 40/40 quality, security, and GIS valuation invariant regression tests passing green (`pnpm exec tsx src/services/planning/capewise-quality.regression.test.ts`).

---

## 1. Dead Code & Artifact Candidates

| Item Category | Target File(s) / Path(s) | Impact / Risk | Remediation Action | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Enum Discrepancies** | `EvidenceOrigin` and `EvidenceResultType` in `src/types/evidence-model.ts` | Discrepancy flagged between `src/types/evidence-model.ts` and `src/types/evidence.ts` | Prune unused enum values or consolidate into canonical `src/types/evidence.ts`. | Documented Candidate |
| **Deprecated Component Aliases** | `BufferAnalysisTool.tsx` in `src/components/map/analysis/` | Legacy floating buffer tool kept for backward compatibility; replaced by `ParametricBufferPanel.tsx` | Retain as no-op/redirect component with deprecation warning; route new callers to `ParametricBufferPanel.tsx`. | Remediated / Guarded |
| **Duplicate Component Exports** | Duplicate `default` and named exports across 23 component files (e.g., `AiProviderBadge`, `RBACGuard`, `KanbanBoard`, `LiveMvpGisCard`) | Minor export overhead and import inconsistency across routes | Standardize on named exports across `src/components/` and `src/pages/`. | In Progress |
| **Obsolete Root Scripts & Artifacts** | Scratch scripts (`replace.js`, `temp_fix.py`) and root screenshots | Historical root directory noise | Archived in `scripts/archive/` and `artifacts/screenshots/`. | Remediated |

---

## 2. Documentation Drift Analysis

| Document Path | Document Claim | Actual Code State | Drift Severity | Remediation |
| :--- | :--- | :--- | :--- | :--- |
| **`docs/ai/gemini-integration.md`** | Claims backend is **FastAPI/Python**, frontend is **Next.js**, and local fallback is **Ollama**. | Platform uses **Express (`server.ts`)** in TypeScript, **Vite 8 + React 19 SPA** frontend, and canonical `@google/genai` TypeScript SDK via Express proxy. | **CRITICAL** | Explicitly marked non-authoritative in `GEMINI.md` and `AGENTS.md §11`. Scheduled for complete rewrite to Express + React/Vite + `@google/genai`. |
| **`docs/architecture/service-boundaries.md`** | References legacy FastAPI/Next.js microservices and outdated API routes. | Express server (`server.ts`) hosts central REST API on Azure App Service (`/api/agent/run`, `/api/mcp/sse`, `/api/validateAccess`). | **HIGH** | Update `docs/architecture/service-boundaries.md` to map live Express routes and Azure proxy architecture. |
| **`docs/architecture/system-overview.md`** | References Next.js app router and legacy FastAPI endpoints. | Client is a React 19 SPA built with Vite 8 (`src/main.tsx`, `AppLayout.tsx`). | **HIGH** | Update system overview diagram and text to match production React 19 + Express architecture. |
| **`docs/architecture/deep-init.md`** | Outdated initialization flow describing Python service startup. | Bootstrapping handled by `server.ts` and `src/main.tsx` (`installApiFetchInterceptor`, GA4 consent). | **MEDIUM** | Align initialization sequence documentation with TypeScript runtime. |
| **Cloud SQL / PostgreSQL Documentation** | References legacy PostgreSQL Cloud SQL connection strings & instance regions. | Production active persistence uses Firestore NoSQL for real-time user state + Azure Blob Storage (`capewisefddev`) for uploads. | **MEDIUM** | Audit legacy PostgreSQL references across `docs/architecture/`. |

---

## 3. Quantified Performance Bottlenecks

### A. Client Bundle Sizes (`pnpm run build`)
Analysis of production client assets output:

| Chunk / Asset Name | Size (Uncompressed) | Gzipped Size | Description & Bottleneck Risk |
| :--- | :--- | :--- | :--- |
| **`vendor-gis`** | **1,064.80 kB** | 290.88 kB | MapLibre GL, Deck.gl, ArcGIS REST wrappers. Heavy initial loading cost. |
| **`vendor-firebase`** | **634.96 kB** | 194.24 kB | Firebase Auth & Firestore SDKs. Essential for auth & real-time sync. |
| **`MapPage`** | **523.27 kB** | 143.19 kB | Main interactive WebGIS container chunk. Lazy-loaded via React Suspense. |
| **`es` (pdfmake)** | **433.13 kB** | 180.32 kB | Client PDF generation engine. High priority candidate for dynamic `import()`. |
| **`vendor-turf`** | **371.65 kB** | 95.20 kB | Turf.js spatial calculation functions (canonical `@turf/turf` import). |
| **`vendor-ui`** | **354.98 kB** | 115.16 kB | Radix UI primitives and shared UI widgets. |
| **`RightDetailDrawer`** | **301.54 kB** | 66.84 kB | Decomposed in Phase 3 into lazy tab components. |
| **`CartesianChart`** | **272.50 kB** | 79.14 kB | Recharts charting engine for analytics & valuation trend graphs. |
| **`vendor-react`** | **267.12 kB** | 86.14 kB | React 19 runtime & core DOM reconciliation. |

### B. Express Server Build Size
*   **`dist/server.cjs`**: **20.1 MB** (35.1 MB sourcemap).
*   **Cause**: `esbuild server.ts --bundle --platform=node` bundles node_modules into a monolithic single file.
*   **Target**: Mark heavy Node packages external (`--external:express`, `--external:@google/genai`), reducing build artifact size to <2 MB.

### C. Spatial Computation & Viewport Bottlenecks
*   **Un-memoized Spatial Filtering**: Dense GeoJSON polygon calculations during active panning can block the browser main thread.
*   **Mitigation Applied**: `filterCollectionByBBox` in `src/utils/spatialFilter.ts` provides O(1) bounding-box filtering without Turf object allocations during live viewport pans.

---

## 4. Accessibility Concerns (WCAG 2.1 AA Categorization)

| Severity Level | Finding Category | Affected Components & Details | Remediation Action |
| :--- | :--- | :--- | :--- |
| **CRITICAL** | **Non-Interactive Click Handlers** | `onClick` handlers attached to `<div>` or `<span>` elements without `role="button"`, `tabIndex={0}`, or keyboard listeners (`onKeyDown`/`onKeyUp`).<br/>*Locations (13 count):* `TenantSwitcher.tsx:272`, `RightDetailDrawer.tsx:661`, `CadastreDataTableModal.tsx:279,778,858,891`, `MapPresetSelector.tsx:234`, `LayerPanel.tsx:183,714`, `AddBookmarkDialog.tsx:132`, `StreetViewCard.tsx:69`, `ComparePage.tsx:313`, `ProfilePage.tsx:265`. | Convert clickable elements to semantic `<button>` controls or add `role="button"` + `tabIndex={0}` + keyboard handlers. Ensure min 44×44px touch target. |
| **HIGH** | **Missing Image Alternative Text (`alt`)** | `<img>` elements lacking `alt` attributes.<br/>*Locations (12 count):* `StreetViewPanel.tsx:32,87`, `GoogleStreetView.tsx:48`, `StreetViewCard.tsx:179,249`, `GooglePlacePanel.tsx:98`, `FeaturePopup.tsx:454,723`, `StreetViewCard.tsx:93`, `CollapsibleSidebar.tsx:460`, `ProjectDetailPage.tsx:485`, `AppLayout.tsx:337`. | Add descriptive `alt` tags or `alt=""` for decorative images. |
| **HIGH** | **Icon-Only Buttons Missing Accessible Labels** | Icon buttons (`<button><X /></button>`) lacking `aria-label` or visually hidden screen reader text (`sr-only`). | Add `aria-label` attributes to all icon-only button triggers. |
| **MEDIUM** | **Missing Collapsible State Attributes** | Sliding HUD panels (`RightDetailDrawer`, `CollapsibleSidebar`, `GisAgentPanel`, `UnifiedIntelligenceRail`) missing `aria-expanded` and `aria-controls`. | Wire `aria-expanded` and `aria-controls` across collapsible HUD drawers. |
| **LOW** | **Landmark Region Structure** | Sub-dashboards missing semantic landmark wrapper elements (`<main>`, `<nav>`, `<aside>`, `<region>`). | Add semantic landmark elements or `role="region"` attributes. |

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
| **TD-02** | Optimize Express Server Bundle (`dist/server.cjs` 20.1 MB) | Performance / Build | 4 | 2 | **8** | Quick Win (P1) | Planned |
| **TD-03** | Resolve Documentation Drift across `docs/architecture/` and `docs/ai/` | Documentation | 4 | 2 | **8** | Quick Win (P1) | Planned |
| **TD-04** | Fix Non-Interactive `onClick` Elements & Keyboard Accessibility (13 locations) | Accessibility | 4 | 2 | **8** | Quick Win (P1) | Documented / Planned |
| **TD-05** | Code-Split Heavy Client PDF Library (`pdfmake` 433 kB) | Performance | 5 | 3 | **15** | Strategic Project (P1) | Planned |
| **TD-06** | Add Missing `alt` Attributes & ARIA Labels to UI Components (12 locations) | Accessibility | 3 | 1 | **3** | Quick Win (P2) | Documented / Planned |
| **TD-07** | Reduce `@typescript-eslint/no-explicit-any` Warnings in Spatial Utilities | Code Quality | 3 | 3 | **9** | Strategic Project (P2) | Ongoing |
| **TD-08** | Optimize Viewport Spatial Computations & Debounce State Updates | Performance / GIS | 4 | 3 | **12** | Strategic Project (P2) | In Progress |
| **TD-09** | Standardize Component Named Exports & Remove Duplicate Exports | Maintainability | 2 | 2 | **4** | Strategic Project (P3) | In Progress |
| **TD-10** | Prune Dead Enum Discrepancies in `src/types/evidence-model.ts` | Maintainability | 2 | 1 | **2** | Quick Win (P3) | Planned |

---

## 6. Top 10 Debt-Reduction Opportunities

### Opportunity 1: Replace Node `crypto` in Browser-Targeted Services (COMPLETED)
*   **Category:** Build / Isomorphic Compatibility
*   **Impact:** 4 | **Effort:** 1 | **Score:** 4
*   **Description:** `ReportPreflightService.ts` imported Node's native `crypto` module, triggering Vite externalization warnings during client builds.
*   **Action Taken:** Implemented `sha256Sync` pure TypeScript isomorphic helper in `src/utils/cryptoUtils.ts` and updated `ReportPreflightService.ts`. Verified 0 build warnings.

### Opportunity 2: Optimize Express Server Bundle Size (`dist/server.cjs`)
*   **Category:** Performance / Server Architecture
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** `dist/server.cjs` is 20.1 MB because esbuild bundles node dependencies inline into a monolithic Node artifact.
*   **Remediation Steps:** Update `package.json` build script to mark heavy Node packages external (`--external:express`, `--external:@google/genai`), reducing build artifact size and container startup overhead to <2 MB.

### Opportunity 3: Remediate Documentation Drift in `docs/architecture/` and `docs/ai/`
*   **Category:** Documentation Integrity
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** Documentation files describe a legacy FastAPI/Python/Ollama/Next.js stack that does not reflect the codebase.
*   **Remediation Steps:** Rewrite `docs/ai/gemini-integration.md` and update `service-boundaries.md`, `system-overview.md`, and `deep-init.md` to document the actual Express TypeScript proxy, React 19 / Vite 8 SPA integration, `@google/genai` model routing, and SSE agent streaming.

### Opportunity 4: Remediate Non-Interactive Click Handlers & Add Keyboard Accessibility
*   **Category:** Accessibility (WCAG 2.1 AA)
*   **Impact:** 4 | **Effort:** 2 | **Score:** 8
*   **Description:** 13 key UI locations use `onClick` on non-interactive `div` or `span` elements without `role="button"`, `tabIndex`, or keyboard event listeners (`onKeyDown`).
*   **Remediation Steps:** Refactor clickable elements in `TenantSwitcher.tsx`, `RightDetailDrawer.tsx`, `CadastreDataTableModal.tsx`, `MapPresetSelector.tsx`, `LayerPanel.tsx`, `AddBookmarkDialog.tsx`, `StreetViewCard.tsx`, `ComparePage.tsx`, and `ProfilePage.tsx` to use proper `<button>` elements or accessible keyboard wrappers. Ensure min 44×44px touch targets.

### Opportunity 5: Code-Split Heavy Client PDF Engine (`pdfmake`)
*   **Category:** Client Performance / Bundle Size
*   **Impact:** 5 | **Effort:** 3 | **Score:** 15
*   **Description:** `es` (`pdfmake`) adds 433 kB (180 kB gzipped) to initial asset bundles even when PDF generation is not actively requested.
*   **Remediation Steps:** Dynamically import (`import('pdfmake')`) inside `pdfGenerator.ts` on-demand when the user clicks "Export PDF".

### Opportunity 6: Add Missing `alt` Attributes & ARIA Labels Across UI Components
*   **Category:** Accessibility (WCAG 2.1 AA)
*   **Impact:** 3 | **Effort:** 1 | **Score:** 3
*   **Description:** 12 `<img>` elements across street view, place panels, feature popups, and layout sidebars lack `alt` text. Icon buttons lack screen-reader labels.
*   **Remediation Steps:** Add descriptive `alt` tags and `aria-label` attributes across component templates.

### Opportunity 7: Systematically Reduce `@typescript-eslint/no-explicit-any` Warnings
*   **Category:** Code Quality / Type Safety
*   **Impact:** 3 | **Effort:** 3 | **Score:** 9
*   **Description:** Explicit `any` warnings exist across spatial computation services, API routes, and admin UI components.
*   **Remediation Steps:** Replace `any` usages in `SpatialComputationService`, `SpatialAnalysisBus`, and `vectorTiles.ts` with strong domain types from `src/types/domain.ts` and `src/types/spatial.ts`.

### Opportunity 8: Optimize Viewport Spatial Computations & Debounce State Updates
*   **Category:** GIS Performance / UX
*   **Impact:** 4 | **Effort:** 3 | **Score:** 12
*   **Description:** Dense GeoJSON polygon operations during panning can block the browser main thread. Viewport state persistence must enforce `2000ms` debouncing.
*   **Remediation Steps:** Leverage `filterCollectionByBBox` (O(1) coordinate bounds checks) without Turf object allocations during live viewport pans.

### Opportunity 9: Standardize Export Conventions & Remove Duplicate Exports
*   **Category:** Code Maintainability
*   **Impact:** 2 | **Effort:** 2 | **Score:** 4
*   **Description:** Component files exporting both `default` and named exports simultaneously cause import inconsistency.
*   **Remediation Steps:** Standardize component files on named exports, updating barrel exports and page imports across `src/pages/` and `src/components/`.

### Opportunity 10: Prune Enum Discrepancies in `src/types/evidence-model.ts`
*   **Category:** Code Maintainability
*   **Impact:** 2 | **Effort:** 1 | **Score:** 2
*   **Description:** `EvidenceOrigin` and `EvidenceResultType` in `src/types/evidence-model.ts` duplicate types in `src/types/evidence.ts`.
*   **Remediation Steps:** Consolidate evidence types into canonical `src/types/evidence.ts` and remove duplicate declarations.

---

## Conclusion & Action Plan

By executing the **Top 10 Debt-Reduction Opportunities**, the CapeWise platform will achieve:
1. **Zero build warnings & optimized bundle sizes** (saving ~430 kB initial payload & shrinking `server.cjs` to <2 MB).
2. **WCAG 2.1 AA Accessibility Compliance** across all interactive controls.
3. **Aligned Architecture Documentation** matching the production Express + Vite 8 + React 19 runtime.
4. **Enhanced Developer Velocity & Maintainability** with clean type contracts and zero spatial regressions.
