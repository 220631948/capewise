<!--
FILE: docs/audits/frontend-overhaul/2026-10-23-overhaul/IMPLEMENTATION_PLAN.md
PURPOSE: Documentation under audits/frontend-overhaul/2026-10-23-overhaul.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Frontend Overhaul Implementation Plan — 2026-10-23

**Mission:** CapeWise Autonomous Frontend Overhaul  
**Target:** Map Page (`/app/map`), Workspace Layout, Shared UI Components, Responsive Design, and Design Tokens  
**Architectural Baseline:** Approved via iterative grilling (5 Core Decisions locked)  

---

## Finalized Architectural Decisions
1. **Mobile (<1024px) Multi-Panel Interaction Model:** Single-Task Exclusive Bottom-Sheet (Radix Sheet) with exclusive focus; background floating HUDs yield while sheet is active.
2. **Mobile Geometry Preservation:** Dynamic Viewport Padding (`map.easeTo({ padding: { bottom: sheetHeight } })`) so the selected parcel centroid remains visible in the exposed upper viewport.
3. **Desktop Floating HUDs Layout:** Dedicated Anchor Zones + Mutually Exclusive Bottom Analysis Tray (Top-right map tools offset dynamically by drawer; bottom-right legend; bottom-center mutually exclusive analysis tray).
4. **Design System & Contrast Tokens:** Strict Token Contract (systematically strip explicit `dark:bg-surface-900` / `dark:text-surface-200` double-inversion overrides, relying on the auto-flipping `surface-50..900` scale for WCAG AA compliance).
5. **Exclusive Spatial Mode State Machine:** Centralized `interactionMode` (`'INSPECT' | 'SELECT' | 'BUFFER' | 'MEASURE' | 'DRAW'`) where active tools suspend parcel-inspect clicks and yield the detail drawer; Escape or tool deactivation returns to `'INSPECT'` with parcel selection intact.

---

## Implementation Batches

### Batch 1: Map Core & Mobile Sheet Coordination
- **Target Files:**
  - `src/components/layout/WorkspacePanelLayout.tsx`
  - `src/pages/app/MapPage.tsx`
- **Objectives:**
  - Add accessible mobile panel opener/switcher in `WorkspacePanelLayout.tsx` for <1024px viewports.
  - Integrate exclusive Radix bottom-sheet coordination for LayerPanel, RightDetailDrawer, and mobile task panels.
  - Implement dynamic viewport padding (`map.easeTo({ padding: { bottom: sheetHeight } })`) on mobile erf selection.
- **Verification:** Typecheck + mobile viewport simulation (375×812).

### Batch 2: Dedicated Anchor Zones & Mutually Exclusive Analysis Tray
- **Target Files:**
  - `src/components/map/DockedHUDToolbar.tsx`
  - `src/components/map/controls/UnifiedMapControlStack.tsx`
  - `src/components/map/rail/MapRightRail.tsx`
  - `src/pages/app/MapPage.tsx`
- **Objectives:**
  - Ensure top-right map controls dynamically offset when RightDetailDrawer opens.
  - Coordinate active analysis HUDs (Buffer, Measurement, TimeSeries, Geoprocessing) so only one is active at a time in a unified bottom tray.
- **Verification:** Collision detection and element bounding-box overlap checks.

### Batch 3: Exclusive Spatial Mode State Machine
- **Target Files:**
  - `src/pages/app/MapPage.tsx`
  - `src/components/map/DrawToolbar.tsx`
  - `src/components/map/SiteMeasurementHUD.tsx`
  - `src/components/map/buffer/ParametricBufferPanel.tsx`
- **Objectives:**
  - Wire `interactionMode` state machine (`'INSPECT' | 'SELECT' | 'BUFFER' | 'MEASURE' | 'DRAW'`).
  - Suspend click-to-inspect parcel selection while drawing/measuring/buffering.
  - Bind global Escape key handler to return to `'INSPECT'` mode without clearing underlying Erf selection.
- **Verification:** Interactive drawing/measuring test; parcel click isolation test.

### Batch 4: Token & Contrast Normalization across Map Components
- **Target Files:**
  - `src/components/map/LayerPanel.tsx`
  - `src/components/map/FeaturePopup.tsx`
  - `src/components/map/MapLegend.tsx`
  - `src/components/map/RightDetailDrawer.tsx`
  - `src/pages/app/MapBarrierPage.tsx` (or barrier component in MapPage)
- **Objectives:**
  - Strip double-inverting `dark:bg-surface-900` and `dark:text-surface-200` classes.
  - Enforce canonical `surface-50..900` usage with proper text hierarchy (`text-surface-900` for primary, `text-surface-600` for secondary).
- **Verification:** WCAG 2.2 AA color contrast ratio audit (>= 4.5:1 for normal text, >= 3:1 for large/graphical).

### Batch 5: Shared UI Primitives Normalization
- **Target Files:**
  - `src/components/ui/Button.tsx`
  - `src/components/ui/Card.tsx`
  - `src/components/ui/Dialog.tsx`
  - `src/components/ui/Drawer.tsx`
  - `src/components/ui/Sheet.tsx`
  - `src/components/ui/Input.tsx`
  - `src/components/ui/Badge.tsx`
- **Objectives:**
  - Audit and eliminate raw hex values, unmapped zinc/slate classes, and double-inverted dark variants.
  - Ensure all focusable elements carry `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]`.
- **Verification:** Static design token scan + `npm run lint`.

### Batch 6: Real Browser Verification & Completion Dossier
- **Objectives:**
  - Sequential browser crawl across Desktop (1440×900), Tablet (768×1024), and Mobile (375×812).
  - Verify zero overlay collisions, smooth drawer transitions, spatial geometry persistence, and accessibility.
  - Compile final dossier (`DEFECT_REGISTER.md`, `CHANGE_MANIFEST.md`, `FINAL_REPORT.md`).
