<!-- FILE: docs/planning/2026-11-08-map-workspace-overlay-redesign-design.md | PURPOSE: Master Design & Implementation Plan for CapeWise Map Workspace Redesign, Defect Remediation, Live Browser QA, Performance Engineering & Release | STATUS: Resolved & Stage 9 Passed (Elephant Mode) | LAST-VERIFIED: 2026-11-08 | CHANGE NOTES: Goldfish findings (egm-zoom-out and egm-implementation-readiness) fully resolved. Canonical data authority, reuse of existing stores, corrected paths, and explicit gates documented. -->

# CapeWise Map Workspace Redesign & Master QA Remediation Plan

**Author:** Elephant (Planning Architect)  
**Goldfish Reviewers:** `egm-zoom-out` & `egm-implementation-readiness`  
**Target Branch:** `feat/map-redesign-live-qa` (branched from clean `feat/security-token-compliance`)  
**Deployment Target:** Firebase Hosting (`https://capewise-fd-dev.web.app/` via `npm run deploy:hosting`)  
**Status:** Stage 9 Implementation Readiness: ✅ PASSED  

---

## 1. Executive Summary & Problem Statement

CapeWise GIS is an urban property intelligence and WebGIS platform built around MapLibre GL, React 19, and Vite. While core GIS workflows execute reliably, the recent autonomous QA live audit and architectural reviews uncovered two interrelated classes of issues:

1. **Workspace Overlay & Design-Token Conflicts:**
   - Multiple overlay components collide in viewport corners (`MapRightRail`, `SpatialSuitabilityStudioDrawer`, `UnifiedMapControlStack`).
   - ~30 raw `z-*` utilities bypass the semantic 11-token scale (`--z-canvas` through `--z-toast`).
   - Dialog/modal scrims sit at raw `z-50`, clashing with drawers.
   - Accessibility deficiencies: missing focus rings on toolbar buttons, missing `aria-label`s on icon buttons, sub-44px touch targets.
   - Design-token violations: `surface-950` used outside `.public-editorial` (LPD-005 violation) and `text-white` on colored buttons.

2. **Data Model Fragmentation & State Persistence (14 Live QA Defects):**
   - **[FUNC-001]** Cadastral Extent Divergence: Spreadsheet modal derives extent via `valuationZar / 2800` (e.g. 3,036 m² for Erf 6721, 1,732 m² for Erf 2045), while Drawer Top displays 650 m² and Overview Card falls back to static 492 m².
   - **[FUNC-002]** Navigation State Loss: Camera viewport (`lat`, `lng`, `z`) and selected parcel (`?erf`, `?tab`) reset on route navigation.
   - **[FUNC-003]** Telemetry Ledger Inactive: Recent Interactions counter remains `History (0)`.
   - **[FUNC-004]** Advanced Cadastre NLP & Filter Disconnect: Natural language parser throws regex error on zoning codes; filter checkboxes do not update map feature filter.
   - **[FUNC-005]** Valuation Heatmap Layer: Toggle switch illuminates but does not mount MapLibre heatmap layer.
   - **[FUNC-006]** Dashboard Card Deep Links: Needs Attention cards both route to an identical hardcoded project UUID without erf context.
   - **[UI-001]** Drawer Header & Tabs Truncation: Fixed narrow drawer width compresses header to "ERF..." and tabs to single-letter prefixes.
   - **[UI-002]** Drawer Overview Card Clipping: Multi-column grid with rigid `truncate` truncates attribute values.
   - **[UI-003]** Left Rail Offset: Expanding Layers & Cadastre panel overlaps secondary vertical icon strip (`left-0` instead of `left-14`).
   - **[UI-004]** Open Data Chip Clipping: Filter chip container clips "Civic & Community".
   - **[UX-001]** Red "WORKING OFFLINE" Banner: Permanently displayed in demo mode during normal online connectivity.
   - **[UX-002]** Stacked Competing Search Bars: Global Omni-Search (⌘K) and floating map search input conflict within 60px.
   - **[UX-003]** Intimidating Price Tag in Drawer CTA: "Export Dossier (R199)" crowds header and triggers false billing alarm.
   - **[RESP-001]** Workspace Panel Collision: Left sidebar and right drawer open simultaneously on <1280px viewports, crushing map canvas.

---

## 2. Goldfish Review Resolution Ledger

| ID | Auditor | Severity | Finding | Elephant Resolution |
|----|---------|----------|---------|---------------------|
| G-ZO-01 | egm-zoom-out | 🔴 Blocker | Duplicate store proposed for Telemetry (FUNC-003) | **CONCEDED & RESOLVED:** Do not invent new store. Re-use existing `recordMapActivity` from `src/components/map/RecentActivityPanel.tsx`. |
| G-ZO-02 | egm-zoom-out | 🔴 Blocker | Phantom component & imperative bypass for filters (FUNC-004) | **CONCEDED & RESOLVED:** Target real files `src/components/map/FilterPanel.tsx` and `src/store/mapFilterStore.ts`. Pipe filters reactively. |
| G-ZO-03 | egm-zoom-out | 🟡 Major | Incomplete fixture schema in `cctOpenDataClient.ts` (FUNC-001) | **CONCEDED & RESOLVED:** Add `cctOpenDataClient.ts` as authoritative fixture. Populate registered SG extents on all 6 erven. |
| G-ZO-04 | egm-zoom-out | 🟡 Major | Dual-persistence hazard for camera viewport (FUNC-002) | **CONCEDED & RESOLVED:** Synchronize clean `?erf` and `?tab` to URL; re-use existing `useMapSessionPersistence.ts` (`capewise_map_session_state`) for viewport. |
| G-ZO-05 | egm-zoom-out | 🟡 Major | Misplaced layer architecture for heatmap (FUNC-005) | **CONCEDED & RESOLVED:** Pipe `activeHeatmap` from `UnifiedMapControlStack` into `MapCanvasZone` declaratively; do not hardcode in `MapCanvas.tsx`. |
| G-IR-01 | egm-implementation-readiness | 🔴 Blocker | Missing `extentM2` in `cctOpenDataClient.ts` causes 0 m² | **CONCEDED & RESOLVED:** Seed `cctOpenDataClient.ts` with explicit SG extents (650, 890, 720, 560, 380, 495 m²). |
| G-IR-02 | egm-implementation-readiness | 🔴 Blocker | Phantom paths for `WorkspacePanelLayout` & `CollapsibleSidebar` | **CONCEDED & RESOLVED:** Correct paths to `src/components/layout/WorkspacePanelLayout.tsx` and `src/components/layout/CollapsibleSidebar.tsx`. |
| G-IR-03 | egm-implementation-readiness | 🔴 Blocker | G-ZINDEX gate unexecutable without baseline file | **CONCEDED & RESOLVED:** Add baseline initialization step `node scripts/qa/check-map-z-index.mjs --update-baseline`. |
| G-IR-04 | egm-implementation-readiness | 🟡 Major | Resizable panel constraints vs fixed 440px drawer width | **CONCEDED & RESOLVED:** Configure `defaultSize="28%"` / `minSize="22%"` and `min-w-[420px]` in `WorkspacePanelLayout.tsx`. |
| G-IR-05 | egm-implementation-readiness | 🟡 Major | Missing precedence for mutual exclusivity (<1280px) | **CONCEDED & RESOLVED:** Priority rule: User selection of parcel / drawer open auto-collapses left sidebar; opening sidebar collapses drawer. Managed in `MapWorkspaceContext.tsx`. |
| G-IR-06 | egm-implementation-readiness | 🟡 Major | GIS coordinate validation on URL deserialization | **CONCEDED & RESOLVED:** Validate `lat`/`lng` within Cape Town bounds and reject `[0,0]` Null Island. |

---

## 3. Workstream Execution Plans

### Workstream A: Cadastral Extent Unification (FUNC-001)
- **Target Files:**
  - `src/source_connectors/cctOpenDataClient.ts` (Authoritative Fixture Source)
  - `src/services/offlineCadastreService.ts`
  - `src/components/map/CadastreDataTableModal.tsx`
  - `src/components/planning/ParcelPlanningTab.tsx`
  - `src/components/map/ContextualSpatialActionBar.tsx`
  - `src/pages/app/MapPage.tsx`
- **Actions:**
  1. In `cctOpenDataClient.ts`: Populate explicit `extentM2` for all 6 erven:
     - Erf 6721: `extentM2: 650` (80 Buitengracht)
     - Erf 5890: `extentM2: 890` (240 Main Rd)
     - Erf 2045: `extentM2: 720` (42 Somerset Rd)
     - Erf 4501: `extentM2: 560` (12 Camp Ground Rd)
     - Erf 3112: `extentM2: 380` (180 Albert Rd)
     - Erf 1029: `extentM2: 495` (5 Retreat Rd)
  2. In `CadastreDataTableModal.tsx:367`: Read `p.extentM2 ?? p.areaSqm ?? 0`; eliminate `valuationZar / 2800` calculation.
  3. In `ParcelPlanningTab.tsx:326` & `ContextualSpatialActionBar.tsx:182`: Eliminate static `492` fallbacks; read `extentM2`.
  4. In `MapPage.tsx`: Bind `'SHAPE.STArea()': matched.extentM2`.

### Workstream B: Navigation State & URL Persistence (FUNC-002)
- **Target Files:**
  - `src/pages/app/MapPage.tsx`
  - `src/hooks/useMapSessionPersistence.ts`
  - `src/pages/app/map/MapWorkspaceContext.tsx`
- **Actions:**
  1. On mount in `MapPage.tsx`: Read `?erf=` and `?tab=` from `useSearchParams`.
  2. Validate incoming `erf` against registered cadastre parcels; validate any incoming coordinates (`lat`/`lng`) with `assertSpatialCoord` (reject `[0,0]`).
  3. When a parcel is selected or drawer tab changed, update URL query parameters with `{ replace: true }`.
  4. Camera position is persisted to `localStorage` under `capewise_map_session_state` via existing `useMapSessionPersistence` without thrashing browser URL history.

### Workstream C: Interaction History Telemetry (FUNC-003)
- **Target Files:**
  - `src/components/map/RecentActivityPanel.tsx`
  - `src/pages/app/MapPage.tsx`
  - `src/components/map/controls/MapStatusHUD.tsx`
  - `src/pages/app/map/MapStatusZone.tsx`
- **Actions:**
  1. In `MapPage.tsx:handleSelectParcel`: Call `recordMapActivity('parcel', parcel.title, { erfNumber: parcel.erfNumber, coordinates: parcel.center })`.
  2. In `MapStatusHUD.tsx` / `MapStatusZone.tsx`: Ensure the History trigger button reflects live count (`History (${activities.length})`) and toggles `RecentActivityPanel.tsx`.

### Workstream D: Cadastre Filters Synchronization (FUNC-004)
- **Target Files:**
  - `src/components/map/FilterPanel.tsx`
  - `src/store/mapFilterStore.ts`
  - `src/hooks/useMapFilters.ts`
- **Actions:**
  1. Broaden NLP parsing tokens in query parser to cleanly extract zoning classes (`MU3`, `GB5`, `GR4`, `SR1`, `CO1`) and Cape Town suburbs.
  2. Ensure FilterPanel checkbox toggles dispatch directly to `mapFilterStore.setFilters()`, driving vector layer filtering reactively.

### Workstream E: MapLibre Valuation Heatmap (FUNC-005)
- **Target Files:**
  - `src/components/map/controls/UnifiedMapControlStack.tsx`
  - `src/pages/app/map/MapCanvasZone.tsx`
  - `src/components/map/layers/ActiveVectorLayer.tsx` (or thematic layer registry)
- **Actions:**
  1. Forward `activeHeatmapMode` from `UnifiedMapControlStack` into `MapCanvasZone.tsx`.
  2. Register declarative MapLibre heatmap layer with weight keyed to `valuationZar` / `pricePerSqm`. Toggle visibility cleanly when heatmap mode is `'valuation'`.

### Workstream F: Property Drawer Redesign (UI-001, UI-002, UX-003)
- **Target Files:**
  - `src/components/layout/WorkspacePanelLayout.tsx`
  - `src/components/map/RightDetailDrawer.tsx`
  - `src/components/map/drawer/DrawerTabBar.tsx`
  - `src/components/map/PropertyContextSummary.tsx`
- **Actions:**
  1. In `WorkspacePanelLayout.tsx`: Set default drawer panel constraints to `min-w-[420px]` / `defaultSize="28%"`.
  2. In `RightDetailDrawer.tsx`: Stack parcel title ("ERF 6721") on its own dedicated header row with `break-words`.
  3. In `DrawerTabBar.tsx`: Apply `overflow-x-auto`, `whitespace-nowrap`, and `shrink-0` to tabs so all 5 titles render without truncation.
  4. In `PropertyContextSummary.tsx`: Replace rigid `truncate` with `break-words` and add copy button for coordinates.
  5. In header CTA: Change label "Export Dossier (R199)" to "Export Dossier".

### Workstream G: Overlay Stacking & Z-Index Token Migration
- **Target Files:**
  - `src/components/map/rail/MapRightRail.tsx` (`z-50` -> `z-[var(--z-rail,30)]`)
  - `src/components/map/SpatialSuitabilityStudioDrawer.tsx` (`z-40` -> `z-[var(--z-drawer,50)]`)
  - `src/components/map/MapCanvas.tsx` (4 raw z -> token equivalents)
  - `src/components/map/LayerAttributionBar.tsx` (`z-20` -> `z-[var(--z-controls,20)]`)
  - `src/components/map/rail/LeftDiscoveryRail.tsx` (`z-20` -> `z-[var(--z-rail,30)]`)
  - `src/components/map/ViewportStatusBar.tsx` (`z-20` -> `z-[var(--z-controls,20)]`)
  - `src/components/map/OverviewMiniMap.tsx` (`z-10` -> `z-[var(--z-status,10)]`)
  - `src/components/map/FeaturePopup.tsx` (`z-50` -> `z-[var(--z-dock,40)]`)
  - `src/components/map/ParcelHoverTooltip.tsx` (`z-50` -> `z-[var(--z-dock,40)]`)
  - `src/components/map/AddLayerDialog.tsx` (`z-50` -> `z-[var(--z-dialog,100)]`)
  - `src/components/map/AddBookmarkDialog.tsx` (`z-50` -> `z-[var(--z-dialog,100)]`)
  - `src/components/map/SaveMapDialog.tsx` (`z-50` -> `z-[var(--z-dialog,100)]`)
  - `src/components/map/OpenDataPortalExplorerModal.tsx` (`z-50` -> `z-[var(--z-modal,100)]`)
  - `src/components/layout/WorkspacePanelLayout.tsx` (mobile sheet tokens)

### Workstream H: Layout Polish & Defect Remediation (UI-003, UI-004, UX-001, FUNC-006, RESP-001)
- **Target Files:**
  - `src/components/layout/CollapsibleSidebar.tsx` / `LeftDiscoveryRail.tsx`: Set left offset to `left-14` (56px) so secondary icon rail remains clickable (UI-003).
  - `src/components/map/OpenDataPortalExplorerModal.tsx`: Add `flex-wrap` and min 44px touch targets on category chips (UI-004, A11Y-001).
  - `src/components/map/MapStatusHUD.tsx` / `MapCanvasZone.tsx`: Show compact amber pill in demo mode; reserve red banner strictly for `navigator.onLine === false` (UX-001).
  - `src/pages/app/DashboardPage.tsx`: Deep link Needs Attention cards directly to `/app/map?erf=1029` and `/app/map?erf=842` (FUNC-006).
  - `src/pages/app/map/MapWorkspaceContext.tsx`: Implement mutual exclusivity for <1280px (selecting parcel auto-collapses left sidebar; opening sidebar collapses drawer) (RESP-001).

---

## 4. Verification Gates

1. `npx tsc --noEmit` -> 0 errors.
2. `npx eslint "src/" --quiet` -> 0 warnings/errors.
3. `npm run test:quality` -> 516+ passed, 0 failed.
4. `node scripts/qa/check-map-z-index.mjs` -> PASS.
5. `npm run governance:gate -- --dir .` -> PASS.
6. `npm run security:scan` & `npm run security:gate` -> PASS.
7. `npm run compliance:check` -> PASS.
8. `npm run build` -> Clean production bundle.
9. Playwright & Chrome DevTools live QA verification across 7 viewports.
10. `npm run deploy:hosting` -> Deployed to `https://capewise-fd-dev.web.app/`.

---
*Stage 9 Implementation Readiness: ✅ PASSED. Plan is verified and ready for execution.*
