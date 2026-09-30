# CapeWise Autonomous Engineering Swarm — P0/P1 Implementation Spec
**Document Version:** 1.0.0  
**Date:** 2026-09-29  
**Branch:** `feat/map-canvas-p0-recovery`  
**Methodology:** PRAR-X · Doubt-Driven Development · Swarm Multi-Agent Architecture

---

## 1. Executive Summary & Prime Directive

The CapeWise Autonomous Engineering Swarm operates across 16 specialized roles to harden, advance, and verify the CapeWise Urban Property Intelligence & Statutory GIS platform.

This specification details the architecture, contracts, and precise delivery requirements for:
- **P0-A: Enhanced Search Autocomplete** (Sub-16ms rendering, SG26 monospace badges, zoning classification chips, suburb badges, cadastral confidence indicators, and WCAG 2.2 AA ARIA 1.2 Combobox pattern).
- **P0-B: Flood Risk & Hydrological Surface Visibility** (Elevating Cape Flats 1:100yr stormwater catchment indicators and water-table advisory banners into the primary parcel inspection overview header).
- **P1-A: 3D Statutory Zoning Envelope Massing** (Interactive mode toggle between current building footprint estimate and DMS 2015 maximum permissible building envelope ceiling).
- **P1-B: Comparable Sales & Valuation Variance Studio** (Validating and stress-testing the existing CMA radius/date/zoning filters with comprehensive unit and regression tests).
- **P1-C: Workflow & Viewport Hardening** (Vaul gesture bottom-sheet on mobile `<768px`, `overflow-x: hidden` document shell reset, elimination of the center canvas amber schema warning, and evolution of `ContextualSpatialActionBar` into `SpatialActionHUD`).

---

## 2. Multi-Agent Swarm Responsibility Matrix

| Swarm Agent | Domain Ownership | Target Artifacts | Verification Gate |
|---|---|---|---|
| **Orchestrator Agent** | Release Commander, execution graph, release gates | `docs/superpowers/plans/`, `tasks.md` | Zero broken dependency chains |
| **Architecture Review Agent** | Service boundaries, state flows, anti-pattern detection | `WorkspacePanelLayout.tsx`, `SpatialActionHUD.tsx` | No circular deps, clean imports |
| **Product Strategist Agent** | User journeys, ROI, backlog prioritization | `docs/product/product-backlog-matrix.md` | Clear user value metrics |
| **Frontend Agent** | React 19, Tailwind v4, Radix, Vaul, Framer Motion | `WorkspacePanelLayout.tsx`, `SpatialActionHUD.tsx` | Responsive 360px–1440px |
| **GIS Agent** | EPSG:4326/3857, Turf.js, BBOX, Null-Island guard | `ZoningEnvelopeMassingService.ts`, `riskService.ts` | Strict `[lng, lat]` coordinates |
| **Property Intelligence Agent** | DMS 2015 rules, `coctFY2025()`, valuation variance | `Parcel3DMassingCard.tsx`, `RightDetailDrawer.tsx` | Statutory advisory disclaimers |
| **Search Experience Agent** | Sub-16ms search palette, SG26, zoning chips | `OmniSearchPalette.tsx`, `useErfSearch.ts` | Sub-16ms render, ARIA combobox |
| **Security Agent** | Tenant isolation, RBAC, secret masking, PII scrub | `geminiService.ts`, `AuthContext.tsx` | Zero credential leaks |
| **Firebase Agent** | Firestore indexes, rules, user preferences | `useMapSessionPersistence.ts` | Clean cache eviction on logout |
| **Performance Agent** | Bundle size, render count, WebGL lifecycle | `MapCanvas.tsx`, `CoreMapViewer.tsx` | No WebGL context recreation |
| **Testing Agent** | Unit tests, regression tests, invariant suites | `scripts/`, `src/**/*.test.ts` | All test suites passing green |
| **Bug Hunter Agent** | Stale state, runtime errors, memory leaks | `ActiveVectorLayer.tsx`, `RightDetailDrawer.tsx` | 0 console errors |
| **Accessibility Agent** | WCAG 2.2 AA, focus rings, ARIA roles, touch targets | All touched components | 100 A11y Lighthouse score |
| **Chrome DevTools Agent** | Live viewport screenshots, performance traces | MCP devtools capture at 5 viewports | Visual evidence generated |
| **Playwright MCP Agent** | Automated browser user journey execution | E2E test scripts | Clean journey execution |
| **Code Review Agent** | Readability, AGENTS.md §10 headers, clean commits | All modified files | Zero lint/TS warnings |

---

## 3. Doubt-Driven Development (D3) Forensic Findings

Following adversarial audit of the active codebase, 7 common assumptions were cross-examined and rectified:

1. **CLAIM: "CMA controls (radius, date, zoning) need to be designed and coded from scratch."**  
   *DOUBT VERDICT: FALSE / NOISE.*  
   `RightDetailDrawer.tsx` (lines 2039–2115) **already contains** interactive radius pills (500m, 1km, 2km, 5km), sale window toggles (6mo, 12mo, 24mo), strict zoning match filter, and valuation variance calculation.  
   *ACTIONABLE WORK:* Add automated unit tests to verify `filteredComps` and `psmDeltaPct` math under edge cases (0 comps, extreme outliers).

2. **CLAIM: "Z-index semantic tokens must be introduced and migrated across 14 components."**  
   *DOUBT VERDICT: ALREADY IMPLEMENTED.*  
   Semantic tokens (`--z-hud: 10`, `--z-controls: 20`, `--z-overlay: 40`, `z-modal`, `z-toast`, `z-emergency`) are already defined in `src/index.css` (lines 108–111) and deployed across 30 component locations.  
   *ACTIONABLE WORK:* Maintain token usage; do not introduce raw arbitrary `z-[N]` values.

3. **CLAIM: "Panel coexistence (<1280px) requires a new useViewportCoordinator hook."**  
   *DOUBT VERDICT: ALREADY IMPLEMENTED.*  
   `WorkspacePanelLayout.tsx` (lines 254–295) already implements Decision E: on viewports `<1280px`, opening the detail drawer automatically collapses the layer panel and vice versa.

4. **CLAIM: "ActiveVectorLayer schema banner is already cleaned up."**  
   *DOUBT VERDICT: VALID + ACTIONABLE BUG.*  
   `ActiveVectorLayer.tsx` (line 235) still contains `<div className="absolute top-20 left-1/2 -translate-x-1/2 bg-amber-50 ... z-overlay">Schema Missing: ...</div>`, which directly obstructs the map canvas.  
   *ACTIONABLE WORK:* Demote this to non-intrusive console diagnostics and compact status indicator.

5. **CLAIM: "Flood risk indicator is already visible on the parcel overview."**  
   *DOUBT VERDICT: VALID + ACTIONABLE GAP.*  
   While `isCapeFlatsLowLyingCatchment` is imported in `RightDetailDrawer.tsx` (line 142) and computed as `isLowLyingCatchment` (line 441), it is only rendered in the comparables tab, not on the primary Overview tab (`activeTab === 'overview'`).  
   *ACTIONABLE WORK:* Insert an alert banner into the overview tab immediately above Property Identity.

6. **CLAIM: "OmniSearch autocomplete conforms to WCAG 2.2 AA combobox specifications."**  
   *DOUBT VERDICT: VALID + ACTIONABLE GAP.*  
   `OmniSearchPalette.tsx` has search badges and keyboard arrow navigation, but the `<input>` lacks `role="combobox"`, `aria-expanded`, `aria-autocomplete="list"`, `aria-controls`, and `aria-activedescendant`.  
   *ACTIONABLE WORK:* Add full ARIA 1.2 Combobox attributes and `role="listbox"` / `role="option"`.

7. **CLAIM: "Mobile detail drawer gesture behavior is satisfactory."**  
   *DOUBT VERDICT: VALID + ACTIONABLE ARCHITECTURAL GAP.*  
   `WorkspacePanelLayout.tsx` (lines 361–375) uses an absolute full-screen right slide-over with a backdrop on mobile, rather than a swipeable bottom sheet. `vaul@^1.1.2` is installed but unutilized here.  
   *ACTIONABLE WORK:* Replace custom slide-over with `Vaul.Drawer` root, snap points `[0.4, 0.7, 0.95]`, and gesture drag handle.

---

## 4. Technical Architectural Specifications

### 4.1 Enhanced Search Autocomplete (`OmniSearchPalette.tsx`)
- **Rendering Budget:** `< 16ms` (enforced via memoized SG26 extraction and IndexedDB cadastre cache).
- **Badge Order in Result Rows:**
  1. `⚡ Instant` (if from IndexedDB local cache)
  2. `Google` (if from Places API)
  3. `[ZONING_CODE]` (color-coded: Emerald for SR, Blue for GR, Purple for GB/MU, Amber for Industrial)
  4. `[SUBURB_NAME]` (truncated pill, max 120px)
  5. `SG: [SG26_CODE]` (monospace font, tooltip with full 26-char key, click-to-copy affordance)
  6. `🌊 Low-Lying` (if parcel coordinates intersect Cape Flats catchment)
- **Accessibility Pattern (WAI-ARIA 1.2 Combobox):**
  - `<input role="combobox" aria-expanded={...} aria-autocomplete="list" aria-controls="omnisearch-results-list" aria-activedescendant={...} />`
  - Container with `role="listbox"` and result items with `role="option"` and `aria-selected={isSelected}`.

### 4.2 Flood Hazard & Environmental Warning (`RightDetailDrawer.tsx`)
- **Trigger Condition:** `isLowLyingCatchment === true` (evaluated via `isCapeFlatsLowLyingCatchment(suburb, elevation, feature.floodHazardArea)`).
- **Placement:** Top of Overview tab (`activeTab === 'overview'`), directly below Deal Acquisition banner and above Core Property Identity.
- **Copy & Styling:**
  - Token: `bg-state-warning/10 border-state-warning/30 text-state-warning`
  - Headline: "Cape Flats Stormwater Catchment — Floodline Advisory"
  - Body: "This parcel is located in a low-lying stormwater retention basin with high water-table susceptibility. Development proposals require Finished Floor Level (FFL) validation and formal clearance from the CoCT Catchment, Stormwater & River Management branch."
  - Advisory Badge: `Advisory Only — DMS 2015 / By-law Compliance Required`

### 4.3 3D Statutory Zoning Envelope Massing (`Parcel3DMassingCard.tsx`)
- **State Model:**
  ```typescript
  type MassingViewMode = 'estimated' | 'dms2015';
  const [viewMode, setViewMode] = useState<MassingViewMode>('estimated');
  ```
- **Control Bar:** Segmented pill button group with 44px min touch height and `aria-pressed`.
- **Metrics Display:**
  - `estimated`: Displays actual footprint and estimated height (3m/storey).
  - `dms2015`: Displays DMS maximum permissible wallplate height, ridge height, max Gross Floor Area (GFA), statutory floor factor (FAR), and street/common boundary setback rules from `ZoningEnvelopeMassingService`.

### 4.4 SpatialActionHUD (`SpatialActionHUD.tsx`)
- **Evolution Path:** Rename `ContextualSpatialActionBar.tsx` → `SpatialActionHUD.tsx`.
- **Docking Coordinates:** `fixed bottom-20 left-1/2 -translate-x-1/2 z-controls`.
- **Adaptive States:**
  - *No parcel selected:* Compact tool pill (Measure Tool, Bearing Reset, Basemap quick toggle).
  - *Parcel selected:* Expands with statutory rate badge, 500m Buffer trigger, Deal pipeline shortcut, Valuation appeal, and Suitability studio.
- **Touch Target Floor:** All interactive trigger buttons enforce `min-h-[44px] min-w-[44px]`.

### 4.5 Mobile Gesture Bottom Sheet (`WorkspacePanelLayout.tsx`)
- **Target Viewport:** `< 768px` (or `!isDesktop`).
- **Vaul Integration:**
  - `Drawer.Root` with snap points `[0.4, 0.7, 0.95]`.
  - Accessible `Drawer.Title` ("Property Intelligence Details").
  - Drag handle element and overscroll-containable container.

---

## 5. Definition of Done (Quality Gate)

A feature slice is strictly NOT COMPLETE until all gates pass:
- [ ] `npx tsc --noEmit` exits with 0 errors.
- [ ] `npx eslint --quiet "src/"` exits with 0 errors.
- [ ] Existing 215 invariant tests pass (`scripts/test_gis_valuation_invariants.ts`, `scripts/test-planning-heritage.ts`).
- [ ] Automated regression suite passes (`src/services/planning/capewise-quality.regression.test.ts`).
- [ ] Chrome DevTools MCP captures visual proof at 360px, 375px, 768px, 1024px, 1440px.
- [ ] Zero runtime console errors or uncaught warnings.
- [ ] WCAG 2.2 AA contrast and focus indicator verification.
- [ ] All touched files maintain mandatory FILE documentation headers conforming to `AGENTS.md §10`.
