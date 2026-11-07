<!--
FILE: docs/superpowers/plans/2026-10-03-map-workspace-composition-remediation.md
PURPOSE: Superpowers campaign spec, plan, or state document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Map Workspace Composition & Browser QA Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Execute full Playwright headless browser testing, audit the 9 MapPage workstation states, identify all visual/Z-index collisions across all viewports, implement 10 targeted spatial layout fixes, verify the multi-viewport regression matrix, pass all CLI quality gates, and deploy the application.

**Architecture:** Enforce the Unified Workspace Composition Contract (Zoning, Hierarchy, and Invariants INV-01..INV-09) via `useOverlayRegistry` Zustand store, responsive docking in `WorkspacePanelLayout`, docked HUD coordinate stacks in `UnifiedMapControlStack`, and viewport-adaptive styling adhering strictly to Tailwind v4 design tokens in `src/index.css`.

**Tech Stack:** React 19, MapLibre GL v6, Tailwind CSS v4, Playwright (Headless Chromium, port 3000 only), Express 5 API server, Firebase Hosting & Azure App Service.

## Global Constraints
- Target host and port: strictly `http://localhost:3000` (no other port).
- Design system: Only canonical tokens from `src/index.css` (`primary-*`, `surface-*`, `state-*`); no raw hex or invalid shades.
- Touch target minimum: 44x44px for interactive map controls.
- Spatial coordinate boundary: EPSG:4326 `[lng, lat]`.
- Proof discipline: Run commands and report actual measured output tail (never speculative).
- Trunk protection: Work on `fix/map-workspace-composition-remediation` branch, never commit directly to trunk.

---

### Task 1: Phase A — Baseline Visual Audit of All 9 States

**Files:**
- Test Driver: `scripts/qa/map-workspace-composition.mjs`
- Output Dir: `artifacts/composition/baseline/`
- Output Files: `S0..S9` screenshots and geometry JSON reports.

- [ ] **Step 1: Execute probe sweep across all 9 states (S0, S1, S2, S4, S5, S6, S7, S8, S9)**
  Run: `for state in S0 S1 S2 S4 S5 S6 S7 S8 S9; do node scripts/qa/map-workspace-composition.mjs --state=$state --viewport=1920x1080 --out=artifacts/composition/baseline --label=baseline; done`
  Expected: Generation of baseline JSON and PNG files for all 9 states.

- [ ] **Step 2: Verify and inspect generated baseline screenshots and reports**
  Inspect output JSON files and summarize state reachability, surface counts, and collisions.

---

### Task 2: Phase B — Collision Inventory & Severity Classification (P0/P1/P2/P3)

**Files:**
- Analysis Report: `docs/superpowers/plans/collision-inventory.md`
- Evidence JSONs: `artifacts/composition/baseline/*.json`

- [ ] **Step 1: Enumerate pairwise collisions and occlusion percentages**
  Classify collisions into P0 (blocking interaction), P1 (visual text/button overlap), P2 (proximity/padding collision), P3 (minor cosmetic or transient).

- [ ] **Step 2: Document the 10 targeted fixes in priority order**
  Detail root causes in layout components (`MapPage.tsx`, `WorkspacePanelLayout.tsx`, `UnifiedMapControlStack.tsx`, `MapLegend.tsx`, `ArcGisSpatialGeoprocessingHUD.tsx`, `MapCompass.tsx`).

---

### Task 3: Phase C — Implementation of 10 Targeted Fixes

**Files:**
- `src/components/layout/WorkspacePanelLayout.tsx`
- `src/components/map/controls/UnifiedMapControlStack.tsx`
- `src/components/map/MapLegend.tsx`
- `src/components/map/MapCompass.tsx`
- `src/components/map/ArcGisSpatialGeoprocessingHUD.tsx`
- `src/components/map/controls/MapStatusHUD.tsx`
- `src/components/search/OmniSearchPalette.tsx`
- `src/pages/app/MapPage.tsx`
- `src/store/overlayRegistryStore.ts`

- [ ] **Fix 1: Collapsed Left Discovery Rail Affordance**
  Ensure the rail button is positioned cleanly with `data-overlay-id="expand-discovery-rail"` without colliding with MapCompass.

- [ ] **Fix 2: MapCompass Top-Left Positioning vs Left Panel**
  Anchor MapCompass dynamically based on left panel collapse state to eliminate overlap with rail controls.

- [ ] **Fix 3: MapStatusHUD and ScaleBar Bottom-Left Coexistence**
  Prevent collision between the bottom status bar/scale control and MapStatusHUD / MapLegend.

- [ ] **Fix 4: MapLegend Docking & Area Threshold Compliance**
  Ensure MapLegend toggle and expand states use consistent 44px min-touch targets and don't occlude bottom-left controls.

- [ ] **Fix 5: UnifiedMapControlStack & Spatial Query Bar Clearance**
  Ensure top-center floating GIS tools yield when Spatial Query (AI Command) bar is active.

- [ ] **Fix 6: Parametric Buffer Panel Top-Right Clearance**
  Dock the parametric buffer panel with appropriate right margin when the right drawer or overview map is visible.

- [ ] **Fix 7: Overview MiniMap vs Floating GIS Controls Separation**
  Ensure the bottom-right overview mini-map does not overlap with floating HUDs.

- [ ] **Fix 8: OmniSearch Palette Modal Lock Exclusion**
  Ensure OmniSearch backdrop carries `data-overlay-modal-lock` and its dialog is cleanly centered without false collision penalties.

- [ ] **Fix 9: ArcGisSpatialGeoprocessingHUD Docking & Tooltip Collision**
  Anchor the geoprocessing studio cleanly and prevent tooltip overhang from overlapping the canvas controls.

- [ ] **Fix 10: Multi-State Mutual Exclusivity Cascades in `useOverlayRegistry`**
  Ensure activating any major studio auto-yields transient panels (buffer, measure, search).

---

### Task 4: Phase D — Full Regression Matrix (All States × All Viewports)

**Files:**
- Viewport Sweep Harness: `scripts/qa/map-workspace-composition.mjs`
- Matrix Summarizer: `scripts/qa/summarize-composition-matrix.mjs`
- Sweep Directory: `artifacts/composition/sweep/`

- [ ] **Step 1: Execute sweep across viewports (1920x1080, 1440x900, 1280x800, 1024x768, 768x1024, 390x844)**
  Run: Run test across key states and viewports.
  Expected: JSON and PNG reports written to `artifacts/composition/sweep/`.

- [ ] **Step 2: Generate matrix summary and verify 0 collisions on active states**
  Run: `node scripts/qa/summarize-composition-matrix.mjs artifacts/composition/sweep`
  Expected: Matrix prints with 0 collision FAILs.

---

### Task 5: Phase E — Quality Gates Execution

**Commands:**
- `npx tsc --noEmit`
- `npx eslint "src/" --quiet`
- `npm run test:quality`
- `npm run security:scan`
- `npm run build`

- [ ] **Step 1: Type check (`tsc --noEmit`)**
- [ ] **Step 2: Linter check (`eslint "src/" --quiet`)**
- [ ] **Step 3: Quality regression suite (`npm run test:quality`)**
- [ ] **Step 4: Security scan (`npm run security:scan`)**
- [ ] **Step 5: Production build (`npm run build`)**

---

### Task 6: Phase F — Deployment & Final Verification

**Commands:**
- `npm run deploy:hosting` or `npm run deploy:azure` or `npm run deploy:all`
- Smoke test: `npm run smoke`

- [ ] **Step 1: Deploy web app**
- [ ] **Step 2: Run deployment smoke test**
- [ ] **Step 3: Complete documentation and session record in `.ai-memory/`**
