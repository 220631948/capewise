<!--
  FILE: docs/architecture/cpto-strategic-recommendations.md
  PURPOSE:
    Chief Product & Technology Officer (CPTO) Strategic Platform Review and
    Prioritized Executive Actions for CapeWise / GeoVerity Urban Property Intelligence Platform.
  AUTHOR: CapeWise CPTO & Architecture Group
  DATE: September 2026
-->

# CapeWise Chief Product & Technology Officer (CPTO) Strategic Platform Review & Top 3 Prioritized Actions

## Executive Summary

As Chief Product & Technology Officer (CPTO), I have conducted an exhaustive, multi-dimensional review of the **CapeWise Urban Property Intelligence Platform**. This review synthesizes empirical data across seven strategic vectors:
1. **Current Project State & System Architecture** (Node 22, Express 5, React 19, MapLibre GL 6.9, Turf.js 7.4)
2. **Product Roadmap & Feature Backlog Status** (`docs/product/implementation-roadmap.md`, `feature-backlog.md`)
3. **Quality Posture & Test Automation** (`src/services/planning/capewise-quality.regression.test.ts`, `scripts/`)
4. **GIS Capabilities & Map-Centric Workflows** (`docs/gis/map-centric-workflow-audit.md`)
5. **Competitive Position & Moat Analysis** (`docs/competitive/competitor-feature-gaps.md`)
6. **Security & Tenant Isolation Governance** (`docs/security/24-hour-architectural-security-audit.md`)
7. **Technical Debt & Architectural Health** (`docs/architecture/technical-debt-audit.md`)

CapeWise possesses a strong market position with instant offline cadastre capabilities, statutory CoCT Municipal Planning By-Law (DMS 2015) rules, and real-time valuation/environmental intelligence. However, to maintain competitive leadership, accelerate deal velocity for property analysts, and eliminate technical friction, engineering execution must focus on three strategic interventions.

---

## Current Platform State Assessment

| Dimension | Current State | Critical Gaps / Bottlenecks | Strategic Directive |
| :--- | :--- | :--- | :--- |
| **Product Value** | Phases 1 & 2 complete; sub-16ms search autocomplete live with synthetic SG26 keys & statutory zoning badges. | 3D building massing extrudes raw outer parcel polygons without applying statutory setbacks; multi-parcel assembly lacks canvas union tools. | Deliver true setback-inset 3D envelopes & interactive multi-parcel site assembly. |
| **Engineering & Performance** | Modular Turf refactoring complete; O(1) viewport BBox filtering active. | `pdfmake` adds 433 kB uncompressed JS to initial entry bundle; Express `dist/server.cjs` is 18.7 MB due to un-externalized dependencies. | Dynamically import `pdfmake` on-demand & externalize Node modules in `esbuild`. |
| **Quality & Accessibility** | 33+ automated regression tests active; Firestore anti-role escalation verified. | Non-interactive `div`/`span` `onClick` handlers lack keyboard listeners; 766 `no-explicit-any` instances reduce type safety. | Achieve 100% WCAG 2.1 AA keyboard compliance & enforce strict domain types. |

---

## The 3 Most Important Actions to Execute Next

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                              TOP 3 PRIORITIZATION ROADMAP MATRIX                                       │
├─────────────────────────────────────┬───────────────────────────────────┬──────────────────────────────┤
│ ACTION 1: GIS & PRODUCT VALUE       │ ACTION 2: ENGINEERING & PERF      │ ACTION 3: QUALITY & SECURITY │
├─────────────────────────────────────┼───────────────────────────────────┼──────────────────────────────┤
│ 3D Massing Setback Inset &          │ Code-Split Heavy Export Engine &  │ 100% WCAG 2.1 AA Accessibility│
│ Interactive Multi-Parcel Assembly   │ Shrink Express Server Bundle      │ & Strict TypeScript Safety   │
│                                     │                                   │                              │
│ • Inner setback footprint polygon   │ • Dynamic `import('pdfmake')`      │ • Semantic `<button>` controls│
│ • Multi-Erf boundary union dissolve │ • `--external:*` esbuild flags    │ • Zero `no-explicit-any`     │
│ • Consolidated statutory GFA & rates│ • <2 MB `server.cjs` target       │ • Full keyboard navigation   │
└─────────────────────────────────────┴───────────────────────────────────┴──────────────────────────────┘
```

---

### Action 1: Deliver 3D Statutory Massing Setback Insets & Interactive Multi-Parcel Site Assembly Studio

*   **Category:** Product Innovation & GIS Spatial Accuracy
*   **Target Components & Services:**
    *   `src/services/ZoningEnvelopeMassingService.ts`
    *   `src/components/map/SiteAssemblyStudio.tsx`
    *   `src/components/property/ZoningTab.tsx`
*   **Supporting Evidence:**
    *   `docs/gis/map-centric-workflow-audit.md` (Enhancement 1 & 4, High Risk Severity).
    *   `docs/competitive/competitor-feature-gaps.md` (GAP-01: Score 141.0, GAP-10: Score 102.7).
    *   `docs/product/feature-backlog.md` (`CW-PLN-005` & `CW-PLN-002`).
*   **Problem Statement:** Current 3D massing extrudes the outer parcel boundary polygon, overstating true statutory buildable area because street setbacks (e.g. 3.5m–5.0m for SR1) and common boundary setbacks (1.5m–4.5m) are ignored. Furthermore, commercial developers acquiring multi-erf consolidation sites cannot dissolve boundaries or compute consolidated statutory GFA on the map canvas.
*   **Detailed Implementation:**
    1.  Implement `calculateBuildableSetbackPolygon(geometry, setbacks)` in `ZoningEnvelopeMassingService.ts` using Turf.js polygon buffering and line-offset functions to compute inner setback rings.
    2.  Render dual 3D fill-extrusion layers: outer semi-transparent cadastral parcel boundary + inner solid `#0e98d9` buildable setback envelope.
    3.  Upgrade `SiteAssemblyStudio.tsx` to enable shift-click multi-parcel selection, client-side `turf.union()` boundary dissolve, and aggregate statutory GFA, land extent, and municipal rates calculations.
*   **Expected Business Impact:**
    *   Delivers 100% statutory 3D accuracy, eliminating wrong feasibility assumptions for commercial real estate developers.
    *   Reduces multi-parcel site consolidation evaluation time from hours to under 30 seconds.
    *   Deepens CapeWise's competitive moat against Lightstone and CCT CityMap.
*   **Implementation Risk Level:** **Low-to-Moderate (2/5)** — Leverages existing `@turf/turf` spatial buffering/union pipelines and MapLibre 3D extrusion capabilities without backend database schema mutations.
*   **Measurable Completion Criteria:**
    *   `ZoningEnvelopeMassingService.calculateBuildableSetbackPolygon` generates inner setback GeoJSON features for all DMS 2015 base zones with 100% geometry validation (`turf.kinks` count = 0).
    *   `SiteAssemblyStudio` allows multi-selecting up to 10 contiguous erven, dissolving outer boundaries into a single GeoJSON polygon, and displaying aggregate statutory GFA, land area, and municipal rates.
    *   Automated GIS regression tests (`scripts/test_zoning_envelope_massing.ts` and `src/services/planning/capewise-quality.regression.test.ts`) execute cleanly with zero errors.

---

### Action 2: Eliminate Client/Server Bundle Bloat & Code-Split Heavy Export Engine

*   **Category:** Engineering Excellence, Build Architecture & Performance
*   **Target Files & Build Scripts:**
    *   `src/utils/pdfGenerator.ts`
    *   `package.json` (`build` script and `esbuild` arguments)
    *   `server.ts`
*   **Supporting Evidence:**
    *   `docs/architecture/technical-debt-audit.md` (Top Opportunity 2 & 7, Debt Score 15).
    *   `docs/qa/capewise-map-performance-audit.md`.
*   **Problem Statement:**
    1.  `pdfmake` adds 433 kB (180 kB gzipped) directly into the initial entry client bundle, penalizing initial page load time for 100% of users even when PDF export is not requested.
    2.  Express server build artifact (`dist/server.cjs`) is **18.7 MB** (32.3 MB sourcemap) because `esbuild` bundles node_modules inline without externalizing heavy dependencies.
*   **Detailed Implementation:**
    1.  Refactor `pdfGenerator.ts` to dynamically load `pdfmake` via `const pdfMake = await import('pdfmake/build/pdfmake')` on-demand inside `generateDossierPdf()`.
    2.  Update `package.json` build script for Express server bundling: add `--external:express --external:@google/genai --external:@azure/storage-blob --external:firebase-admin` flags to `esbuild server.ts --bundle --platform=node`.
*   **Expected Business Impact:**
    *   Reduces initial WebGIS client JavaScript payload by ~433 kB, accelerating initial interactive load time by 20%–30%.
    *   Shrinks production Express server build size from 18.7 MB to < 2.0 MB, reducing Azure App Service cold-start latency and container deployment times.
    *   Lowers hosting bandwidth costs and improves Lighthouse performance scores.
*   **Implementation Risk Level:** **Low (1/5)** — Standard dynamic import pattern and esbuild bundler configuration change; verified via `pnpm run build`.
*   **Measurable Completion Criteria:**
    *   Uncompressed client `pdfmake` chunk (`es`) removed from initial entry chunk and lazily loaded on-demand during PDF generation.
    *   Production Express server build artifact (`dist/server.cjs`) reduced from 18.7 MB to < 2.0 MB.
    *   Full production build (`pnpm run build`) and deployment smoke test (`pnpm exec tsx scripts/smoke-test-deployment.ts`) execute cleanly with zero errors.

---

### Action 3: Achieve 100% WCAG 2.1 AA Keyboard Accessibility & Enforce Strict Domain Types

*   **Category:** Quality Posture, Accessibility & Architectural Governance
*   **Target Components & Services:**
    *   `src/components/TenantSwitcher.tsx`
    *   `src/components/map/LayerPanel.tsx`
    *   `src/components/map/RightDetailDrawer.tsx`
    *   `src/services/SpatialComputationService.ts`
    *   `src/services/SpatialAnalysisBus.ts`
*   **Supporting Evidence:**
    *   `docs/architecture/technical-debt-audit.md` (Top Opportunity 4 & 6, Section 4 Accessibility Audit).
    *   `docs/security/24-hour-architectural-security-audit.md`.
    *   `.Jules/palette.md` (Design system & accessibility guidelines).
*   **Problem Statement:** 9 key drawer, modal, and map controls rely on non-interactive `<div>` or `<span>` elements with `onClick` handlers lacking `role="button"`, `tabIndex={0}`, keyboard event listeners (`onKeyDown`), or `aria-label` screen reader attributes. Furthermore, `@typescript-eslint/no-explicit-any` instances reduce type safety in spatial calculation services.
*   **Detailed Implementation:**
    1.  Refactor non-interactive `onClick` handlers across drawer/modal components into standard semantic `<button>` elements with `type="button"`, explicit `aria-label` / `aria-expanded` attributes, and WCAG visible focus indicators (`focus-visible:ring-2 focus-visible:ring-focus-ring`).
    2.  Ensure all `<img>` elements include explicit `alt` tags or `aria-hidden="true"` decorative markers.
    3.  Replace explicit `any` usages in `SpatialComputationService.ts` and `SpatialAnalysisBus.ts` with strict domain types from `src/types/domain.ts` and `src/types/spatial.ts`.
*   **Expected Business Impact:**
    *   Guarantees enterprise WCAG 2.1 AA compliance required for government/municipal procurement (City of Cape Town, Western Cape Government).
    *   Ensures full keyboard accessibility for screen reader users and eliminates UI interaction bugs on touch/mobile devices.
    *   Enhances developer velocity and reduces runtime bugs by enforcing strict TypeScript domain contracts.
*   **Implementation Risk Level:** **Low (1/5)** — Component-level markup refactoring and type refinements with zero runtime side effects.
*   **Measurable Completion Criteria:**
    *   Zero `onClick` listeners on non-interactive `div`/`span` tags without keyboard accessibility attributes across `src/components/`.
    *   100% of image elements have valid `alt` text or `aria-hidden="true"`.
    *   `pnpm lint` (`eslint src/ && tsc --noEmit`) passes with 0 errors.

---

## Strategic Summary & Value Alignment Matrix

| Prioritized Action | Product Value | Engineering Value | Customer Value | Supporting Evidence Artifacts |
| :--- | :---: | :---: | :---: | :--- |
| **1. 3D Setback Inset & Multi-Parcel Studio** | ★★★★★ | ★★★★☆ | ★★★★★ | `docs/gis/map-centric-workflow-audit.md`, `competitor-feature-gaps.md` (GAP-01/10) |
| **2. Bundle Optimization & Server Shrink** | ★★★☆☆ | ★★★★★ | ★★★★☆ | `docs/architecture/technical-debt-audit.md` (TD-02/07), `capewise-map-performance-audit.md` |
| **3. WCAG 2.1 AA & Strict Type Safety** | ★★★★☆ | ★★★★★ | ★★★★★ | `docs/architecture/technical-debt-audit.md` (TD-04/06/08), `24-hour-architectural-security-audit.md` |
