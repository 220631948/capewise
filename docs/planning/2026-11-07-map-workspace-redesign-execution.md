<!--
FILE: docs/planning/2026-11-07-map-workspace-redesign-execution.md
PURPOSE: Comprehensive execution plan and record for the MapPage and map components visual/UX redesign across zones, floating HUDs, and property drawers.
LAST-VERIFIED: 2026-11-07
CHANGE NOTES:
  - 2026-11-07: Redesign fully executed across 34 files (+1365/-1121). 4 parallel subagent specialist streams completed and verified. 516/516 test:quality passed, 0 tsc errors, 11/11 token contrast pairs verified, production build verified in 4.92s.
-->

# MapPage & Map Components Redesign — Execution Record

## 1. Objectives & Architectural Baseline
- Establish the **Refined Spatial Studio** design language across `/app/map` workspace:
  - Adaptive glassmorphism: `bg-surface-50/85 dark:bg-surface-900/85 backdrop-blur-md border border-surface-200/70 dark:border-surface-700/60 shadow-xl rounded-xl`.
  - Micro-labels: `text-[10px] font-bold uppercase tracking-wider text-surface-500`.
  - Spatial & Financial Metrics: `tabular-nums font-mono text-xs font-semibold` across all coordinates, Erf IDs, cadastral dimensions, and ZAR rates.
  - Touch Targets: `min-h-[44px]` and `min-w-[44px]` with `focus-visible:ring-2 focus-visible:ring-focus-ring` on all interactive triggers.
- Enforce strict z-index hierarchy and dynamic right-dock offsets (`rightOffset: number`) in `MapWorkspaceContext` to eliminate HUD-on-HUD and HUD-under-drawer overlap.
- Fan out 4 isolated specialist subagents for parallel component and zone refactoring without file collisions.
- Preserve 100% of CapeWise GIS invariants (EPSG:4326 interchange, modular `@turf/*` operations, Null-Island rejection, statutory rate math).

## 2. Workstream Allocation & Completed Deliverables

### Workstream 1: Left Discovery Rail & Workspace Panels (Subagent 1)
- `src/components/map/rail/LeftDiscoveryRail.tsx` (+83/-75): 48px square touch targets, active state border-l-2 and ring highlights, eliminated `dark:bg-surface-100` inversion, adaptive glassmorphism.
- `src/pages/app/map/MapWorkspacePanels.tsx` (+165/-120): Harmonized all 5 collapsible accordions with synchronized 180° chevron transitions and count badges (`tabular-nums font-mono text-[10px]`), upgraded quick canvas drawing tools (Distance, Area Poly, Radius, Point Note) with active state rings and 44px targets.
- `src/components/map/LayerPanel.tsx` (+33/-26): Sticky search header with adaptive glassmorphism, micro-labels and tabular numbers on layer counts, eliminated raw `text-white` on Basemap hybrid/satellite cards.
- `src/components/map/FilterPanel.tsx` (+50/-27): Adaptive glassmorphic shell, uppercase micro-labels, 44px min targets across municipality selector chips, parcel type checkboxes, and query actions.
- `src/components/map/BaseMapToggle.tsx` (+25/-22): Glassmorphic container, uppercase micro-labels, 44px min targets, clean contrast without surface inversion.
- `src/components/map/MapPresetSelector.tsx` (+28/-25): Glassmorphic dropdown menu, tabular-nums shortcut badges, 44px preset rows with active primary ring highlights.

### Workstream 2: Canvas Floating Chrome & Navigation Zones (Subagent 2)
- `src/pages/app/map/MapSearchZone.tsx` (+13/-10): Refined Spatial Studio glassmorphic omnibox, 44px touch targets on exit and AI buttons, tabular-nums keyboard shortcuts.
- `src/pages/app/map/MapToolsZone.tsx` (+32/-22): Safe `useMapWorkspace` fallback, configured vertical spacing below search zone with dynamic downward push when builder is active, dynamic `rightOffset` injection into HUDs.
- `src/pages/app/map/MapStatusZone.tsx` (+27/-13): Dynamic sliding left via container wrapper `style={{ right: rightOffset ? ... : undefined }}` when drawer opens, orientation telemetry with tabular mono, 44px time-series button.
- `src/components/map/controls/UnifiedMapControlStack.tsx` (+69/-44): Enforced `z-[var(--z-controls,20)]`, adaptive glassmorphic stack and quota flyout, 44px touch targets, tabular-nums telemetry.
- `src/components/map/controls/MapStatusHUD.tsx` (+17/-10): Strict z-index `z-[var(--z-status,10)]`, glassmorphic shell, tabular-nums 5-decimal coordinate readout, 44px touch targets.
- `src/components/map/toolbars/SpatialActionPill.tsx` (+37/-35): Glassmorphic pill, 44px min touch targets across all mode triggers, chevron dropdown, and clear button, tabular mono selection counts.
- `src/components/map/OverviewMiniMap.tsx` (+13/-8): Glassmorphic shell, 44px minimize/maximize button, tabular-nums font-mono coordinates.
- `src/components/map/MapLegend.tsx` (+25/-20): Glassmorphic container, 44px tab triggers, token-safe chip borders (`border-surface-900/10 dark:border-surface-100/15`).

### Workstream 3: Spatial Analysis & Interactive Studio HUDs (Subagent 3)
- `src/components/map/SiteMeasurementHUD.tsx` (+47/-44): Glassmorphic shell, 44px measurement mode tabs (Distance, Polygon Area, Radius Buffer, Bearing & Angle), tabular-nums mono metrics.
- `src/components/map/buffer/ParametricBufferPanel.tsx` (+37/-33): Glassmorphic shell, 44px distance preset chips (`50m`, `100m`, `250m`, `500m`, `1km`) and cap style triggers.
- `src/components/map/SpatialDiagnosticsOverlay.tsx` (+92/-92): 44px floating trigger, glassmorphic shell, tabular-nums mono FPS, draw call counts, memory, and latency metrics.
- `src/components/map/TimeSeriesSliderHUD.tsx` (+73/-70): Glassmorphic temporal HUD and minimized chip, 44px epoch preset buttons (`1945` through `Present`), 44px playback controls.
- `src/components/map/ArcGisSpatialGeoprocessingHUD.tsx` (+92/-89): Glassmorphic analysis suite, 44px workflow tabs (Buffer, Overlay, Suitability, Export) and execution buttons.
- `src/components/map/ParcelHoverTooltip.tsx` (+24/-19): Adaptive glassmorphism, uppercase micro-labels, tabular-nums mono ERF numbers, areas, valuations, and school catchment status.
- `src/components/map/FeaturePopup.tsx` (+125/-122): Adaptive surface cards, 44px media carousel controls, 44px footer action buttons, glassmorphic full Street View window modal with orientation HUD.
- `src/components/map/selection/SelectionHighlightLayers.tsx` (+7/-7): Subtle Spatial Studio glow halo layer (`capewise-selection-glow`, line-blur: 3, line-opacity: 0.28).

### Workstream 4: Right Detail Drawer & Property Dossier Tabs (Subagent 4)
- `src/components/map/RightDetailDrawer.tsx` (+63/-56): Adaptive glassmorphic drawer shell, prominent Commercial Export CTA (`Export Dossier (R199)` with `bg-state-success text-surface-50`), 44px mobile drag handle, 44px close and menu buttons, tabular mono Erf titles.
- `src/components/map/drawer/DrawerTabBar.tsx` (+18/-11): Compact icon pills (`Info`, `Scale`, `Coins`, `Trees`, `FileStack`), active pill background (`bg-primary-500/10 text-primary-600 dark:text-primary-400`), 44px min touch targets, tabular mono count badges.
- `src/components/map/drawer/PropertyTab.tsx` (+54/-51): POPIA privacy badges, micro-labels, tabular mono area and elevation, 44px disclosure headers.
- `src/components/map/drawer/EnvironmentTab.tsx` (+15/-12): Purged non-compliant tokens, standardized 500m catchment buffer cards, tabular mono counts, 44px buttons.
- `src/components/map/drawer/ValuationTab.tsx` (+33/-27): Municipal valuations, AVM, monthly rates, and utilities in tabular mono, 44px select dropdowns with focus rings.
- `src/components/map/drawer/ZoningTab.tsx` (+24/-22): DMS 2015 development rights envelope with uppercase micro-labels, tabular mono floor factor, height, coverage, and setbacks.
- `src/components/map/drawer/PlanningTab.tsx` (+2/-2): Standardized fallback typography and verified token governance.
- `src/components/map/drawer/DealsTab.tsx` (+63/-56): 44px sub-navigation pills, Recharts variance bar chart styled using CSS variables, tabular mono audit table.
- `src/components/map/drawer/IntelligenceTab.tsx` (+3/-3): Canonical primary CTA styling, focus rings, token safety.
- `src/components/map/rail/MapRightRail.tsx` (+18/-16): Glassmorphic rail container, 44px mobile drag handle, compact icon pill tabs, 44px close trigger.

### Orchestrator Integration & Context
- `src/pages/app/map/MapWorkspaceContext.tsx` (+9 lines): Dynamic `rightOffset: number` telemetry computed from `drawerOpen` and viewport width (`540px` on >=1536px, `480px` on desktop, `0px` on mobile), exposed across all canvas overlays.

## 3. Verification & Gate Evidence
- **UI & Token Contract (`npm run ui:tokens`)**:
  - Contrast pairs: **11/11 passing (WCAG 2.2 AA compliant)**
  - Forbidden palette violations (slate/zinc): **0**
  - Off-contract neutral-* palette: **0**
  - Nonexistent surface shade: **0**
  - Raw hex arbitrary value: **0**
  - Unguarded w-screen: **0**
  - Icon-only buttons without accessible name: **0**
- **TypeScript Typecheck (`npx tsc --noEmit`)**:
  - **0 errors** across entire repository.
- **Unit & Integration Quality Test Suite (`npm run test:quality`)**:
  - Tests: **516 passed, 0 failed, 42 suites**.
- **Isolated Import Unit Tests (`npx tsx --test src/pages/app/__tests__/MapPageEagerImports.test.tsx`)**:
  - Tests: **15/15 passed**.
- **Production Build (`npm run build`)**:
  - Client & Server builds succeeded cleanly in **4.92s**.
- **Cumulative Diff Stat**:
  - **34 files modified**, **+1,365 insertions**, **-1,121 deletions**.
