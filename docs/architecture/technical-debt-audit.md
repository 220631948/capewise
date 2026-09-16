/**
 * ============================================================
 * FILE: docs/architecture/technical-debt-audit.md
 * PURPOSE:
 *   Comprehensive Technical Debt, Code Quality, Performance,
 *   Accessibility, and Architectural Audit Report for CapeWise / GeoVerity.
 *
 * SCOPE & METHODOLOGY:
 *   Systematic scan across all source code (`src/`, `server.ts`), scripts,
 *   documentation, build artifacts, ESLint analysis, Vite bundle sizing,
 *   and accessibility inspection.
 * ============================================================
 */

# CapeWise Enterprise GIS — Technical Debt & Codebase Audit Report

## 1. Executive Summary

This audit evaluates the CapeWise / GeoVerity repository for architectural technical debt, dead code, documentation drift, bundle performance, spatial compute bottlenecks, accessibility concerns, and type-safety risks.

### Summary Metrics
- **Dead Code Candidates**: 20 root script artifacts + 8 orphaned frontend component/hook files.
- **Documentation Drift**: 6 major discrepancies identified across `README.md`, `ARCHITECTURE.md`, and `HANDOVER.md`.
- **Bundle Sizing**: Server bundle size of **18.7 MB** (`dist/server.cjs`), Frontend GIS Vendor chunk of **1.06 MB** (`vendor-gis`), Map Page chunk of **455.5 kB**.
- **ESLint / Type-Safety Warnings**: 764 total warnings (over 750 `any` type usages across services and utilities).
- **Accessibility Violations**: 12 non-interactive `div`/`span` `onClick` handlers missing keyboard handlers/roles, 12 `img` tags missing `alt` text, 15 icon-only buttons missing `aria-label`, 134 form inputs missing explicit labeling.

---

## 2. Dead Code Candidates

### 2.1 Orphaned Root Script Files
The root directory contains leftover ad-hoc test and utility scripts from earlier iterations that are neither part of the test suite nor referenced in `package.json`:
1. `c.txt` — Junk single-character file.
2. `replace-auth.js` — One-off string replacement script.
3. `replace.cjs` & `replace.js` — One-off replacement utilities.
4. `temp_fix.py` — Temporary python script.
5. `patch-seed.cjs` — Legacy seed patch script.
6. `update_task.js` — One-off task runner.
7. `test-express.cjs` & `test-express.js` — Ad-hoc routing test scripts.
8. `test-key.cjs` — Transient API key tester.
9. `test-router.cjs` & `test-router.js` — Express router experiments.
10. `test_arcgis2.cjs` & `test_arcgis3.cjs` — ArcGIS endpoint probe scripts.
11. `test_cct.js` — CoCT feature server test script.
12. `test_endpoints.cjs` & `test_endpoints.js` — Endpoint verification scripts.
13. `test_route.cjs` & `test_route.js` — Ad-hoc route testing scripts.
14. `test_turf.js` — Client-side Turf logic experiment script.

### 2.2 Unreferenced React Components & Hooks
The following files in `src/` are not imported or referenced by any active component, route, or test:
1. `src/components/AgenticGisDiagnostic.tsx` — Orphaned diagnostic component.
2. `src/components/map/EnvironmentalIntelligencePanel.tsx` — Unused panel replaced by UnifiedIntelligenceRail.
3. `src/components/map/GooglePlacePanel.tsx` — Superseded by NearbyPlacesPanel.
4. `src/components/map/ParcelIntelligenceDashboard.tsx` — Superseded by RightDetailDrawer.
5. `src/components/map/SpatialQueryBuilder.tsx` — Unreferenced query builder overlay.
6. `src/components/property/ComparableSalesFinder.tsx` — Superseded by ValuationAppealStudioDrawer.
7. `src/components/property/NeighborhoodProfileCard.tsx` — Superseded by NeighborhoodProfile drawer tab.
8. `src/hooks/useGoogleMapTiles.ts` — Unused custom map tiles hook.

---

## 3. Documentation Drift Report

| Document | Stale Claim / Discrepancy | Actual Verified Implementation | Impact |
| :--- | :--- | :--- | :--- |
| **`README.md`** | Claims React 19 with Vite 6 and MapLibre GL JS 6.6. | `package.json` specifies Vite 8 (`^8.2.2`), MapLibre GL JS 6.9 (`^6.9.0`), and React 19 (`^19.2.8`). | Moderate — Misleads build setup. |
| **`README.md`** | Claims Node.js >= 20.x prerequisite. | Memory and `AGENTS.md` mandate Node 22 environment alignment. | Low — Minor version mismatch. |
| **`README.md`** | References `Gemini 3 Flash` and `gemini-2.5-flash` static tier claims. | `server.ts` routes dynamically across `gemini-3.5-flash`, `gemini-3.1-pro-preview`, `gemini-3-flash-preview`, and `gemini-2.5-flash`. | Moderate — Inaccurate AI model documentation. |
| **`ARCHITECTURE.md`** | Lists `html2pdf.js` for client-side PDF document compilation. | Codebase utilizes `pdf-lib` and `react-to-print` (`src/utils/pdfGenerator.ts`). | Moderate — Mismatched library dependencies. |
| **`ARCHITECTURE.md`** | Describes legacy `/server/routes/` folder hierarchy. | Backend logic is consolidated inside `server.ts` Express endpoints. | Low — Structural drift. |
| **`HANDOVER.md`** | Omits newer server endpoints like `/api/evidence/*`, `/api/site-assembly/*`, and `/api/report/preflight`. | `server.ts` contains these endpoints with multi-tenant security verification. | High — Incomplete API reference. |

---

## 4. Quantified Performance Bottlenecks & Bundle Sizing

### 4.1 Bundle Size Analysis
Build output inspection (`npm run build`) reveals significant bundle overhead:

| Artifact / Chunk | Raw Size | Gzip Size | Critical Performance Finding |
| :--- | :--- | :--- | :--- |
| `dist/server.cjs` | **18.7 MB** | N/A | Monolithic esbuild output bundling heavy Node packages (`@google-cloud/bigquery`, `@azure/storage-blob`, `firebase-admin`, `pg`, `drizzle-orm`). Causes slow cold starts on Azure App Service. |
| `vendor-gis` | **1.06 MB** | 288.7 kB | Bundles `@turf/turf`, `maplibre-gl`, `@mapbox/mapbox-gl-draw`, `pmtiles`, `geojson-vt`. Needs dynamic route-level splitting. |
| `vendor-firebase` | **631.5 kB** | 192.8 kB | Firebase Client SDK bundle. |
| `MapPage` | **455.5 kB** | 125.2 kB | Main GIS map viewport component bundle. |
| `es-D5UBpnFD.js` | **433.1 kB** | 180.3 kB | Google GenAI client bundle included in browser chunk. |
| `CartesianChart` | **279.4 kB** | 80.7 kB | Recharts charting bundle. |

### 4.2 Browser Externalization & Runtime Compatibility Warning
- **`ReportPreflightService.ts`**: Direct import `import crypto from 'crypto'` in browser-executed service causes Vite build warning: `Module "crypto" has been externalized for browser compatibility`. Triggers client-side runtime `ReferenceError` when calling `generateSnapshot()` or `verifySnapshotIntegrity()`.

### 4.3 Spatial Compute Loops
- **`SpatialComputationService.ts` & `valuationService.ts`**: Turf.js geodesic buffer and comparable market sales ranking run synchronous $O(N^2)$ loops on un-memoized GeoJSON arrays on the main thread, causing frame drops during rapid panning or selection.

---

## 5. Accessibility Concerns (Categorized by Severity)

### 5.1 Critical / High Severity
1. **Icon-Only Action Buttons Missing `aria-label`**:
   - `RightDetailDrawer.tsx`, `CollaborationPanel.tsx`, `FilterPanel.tsx`, `BufferAnalysisTool.tsx`, `SpatialAnalysisPanel.tsx`, `PropertyComparisonModal.tsx`.
   - **Risk**: Screen readers announce "button" without indicating action (e.g. "Close drawer", "Copy coordinates").
2. **Interactive `<img>` Tags Missing `alt` Attributes**:
   - `FeaturePopup.tsx`, `StreetViewPanel.tsx`, `GoogleStreetView.tsx`, `StreetViewCard.tsx`, `GooglePlacePanel.tsx`.
   - **Risk**: Screen reader users receive raw URL strings instead of property thumbnail descriptions.

### 5.2 Medium Severity
1. **Non-Interactive `<div>` / `<span>` Elements with `onClick` Lacking Keyboard Accessibility**:
   - `StreetViewCard.tsx`, `RightDetailDrawer.tsx`, `CadastreDataTableModal.tsx`, `ComparePage.tsx`.
   - **Risk**: Keyboards (`Tab` / `Enter` / `Space`) cannot activate interactive cards or modal expanders.
2. **Form Input Elements Missing Explicit Labels or `aria-label`**:
   - Over 130 `<input>` elements in modals (`EditDrawingDialog.tsx`, `OmniSearchPalette.tsx`, `ExportChoiceDialog.tsx`, `OpenDataPortalExplorerModal.tsx`) lack matching `<label for="...">` or `aria-label`.

### 5.3 Low Severity
1. **Contrast Inconsistencies on Dark Surfaces**:
   - Subdued labels using `text-surface-400` on dark background surfaces in `CadastreDataTableModal.tsx` fail WCAG 2.1 AA 4.5:1 contrast ratio recommendations.

---

## 6. Technical Debt Scoring Matrix (Impact × Effort)

Technical Debt items scored on **Impact** (1 = Low, 5 = Critical) and **Remediation Effort** (1 = Very Low, 5 = High Complexity).

$$\text{Priority Score} = \text{Impact} \times \text{Effort}$$

| ID | Technical Debt Item | Category | Impact (1-5) | Effort (1-5) | Priority Score | ROI Strategy |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| **DEBT-01** | Browser `crypto` import in `ReportPreflightService.ts` | Build / Runtime | 5 | 1 | **5** | Immediate Fix — Replace Node `crypto` with Web Crypto API / isomorphic SHA-256. |
| **DEBT-02** | Root directory junk scripts & ad-hoc test files | Maintainability | 3 | 1 | **3** | Immediate Fix — Remove orphaned root `.cjs`, `.js`, `.py`, `.txt` files. |
| **DEBT-03** | Stale stack versions & library claims in documentation | Documentation | 4 | 1 | **4** | Immediate Fix — Update `README.md`, `ARCHITECTURE.md`, `HANDOVER.md`. |
| **DEBT-04** | Icon buttons missing `aria-label` & Street View images missing `alt` | Accessibility | 4 | 2 | **8** | Immediate Fix — Add explicit ARIA attributes and image alternative text. |
| **DEBT-05** | Orphaned frontend components & unused custom hooks | Dead Code | 4 | 2 | **8** | Immediate Fix — Remove unreferenced files (`AgenticGisDiagnostic.tsx`, etc.). |
| **DEBT-06** | 750+ `any` TypeScript type usages in core services & utilities | Type Safety | 4 | 3 | **12** | High Priority — Replace `any` in critical services with strict domain models. |
| **DEBT-07** | Monolithic server build (`18.7 MB`) & `vendor-gis` chunk (`1.06 MB`) | Performance | 5 | 3 | **15** | High Priority — Configure esbuild external package exclusions & Vite chunking. |
| **DEBT-08** | Synchronous Turf.js spatial compute loops on main thread | Performance | 4 | 3 | **12** | High Priority — Memoize heavy spatial operations and add input debouncing. |
| **DEBT-09** | Unbounded Firestore listener subscriptions without teardowns | Memory / Cost | 4 | 2 | **8** | Medium Priority — Ensure all `onSnapshot` listeners call unsubscribe on unmount. |
| **DEBT-10** | Non-interactive elements with `onClick` lacking keyboard handling | Accessibility | 3 | 2 | **6** | Medium Priority — Add `role="button"`, `tabIndex={0}`, and `onKeyDown` handlers. |

---

## 7. Top 10 Debt-Reduction Opportunities Delivered

1. **Remediate Browser `crypto` Import (`ReportPreflightService.ts`)**:
   Use `globalThis.crypto.subtle` / Web Crypto API to ensure seamless SHA-256 snapshot hashing across browser and server environments without Vite warnings.

2. **Clean Up Root Directory Artifacts**:
   Delete all 20 orphaned root scripts (`c.txt`, `replace-auth.js`, `test-express.js`, `test_arcgis2.cjs`, etc.) to streamline repository structure.

3. **Purge Orphaned React Components**:
   Delete unreferenced components (`AgenticGisDiagnostic.tsx`, `EnvironmentalIntelligencePanel.tsx`, `useGoogleMapTiles.ts`) to reduce codebase complexity.

4. **Synchronize System Documentation**:
   Update `README.md`, `ARCHITECTURE.md`, and `HANDOVER.md` to reflect Vite 8, MapLibre GL 6.9, Node 22, `pdf-lib`, and current Gemini model proxies.

5. **Fix Critical Accessibility Violations**:
   Add `aria-label` to icon buttons and `alt` tags to Street View property image carousels across `FeaturePopup.tsx` and `RightDetailDrawer.tsx`.

6. **Refactor Key `any` Type Usages in Core Services**:
   Introduce strict interfaces for `ReportPreflightService`, `SpatialComputationService`, and `FirestoreListenerManager`.

7. **Optimize Server Build External Packaging**:
   Exclude heavy Node native modules from `esbuild` bundling via `--external` flags in `package.json` to shrink `dist/server.cjs`.

8. **Implement Geodesic Computation Memoization**:
   Wrap heavy Turf.js spatial buffer and distance calculations in `useMemo` hooks with debounced spatial inputs.

9. **Enforce Firestore Unsubscription Teardowns**:
   Audit `FirestoreListenerManager.ts` to ensure 100% of snapshot listeners return cleanup functions on component unmount.

10. **Keyboard Accessibility for Map HUD Cards**:
    Convert `onClick` `<div>` containers in `StreetViewCard.tsx` and `RightDetailDrawer.tsx` to accessible interactive elements with keyboard event handlers.
