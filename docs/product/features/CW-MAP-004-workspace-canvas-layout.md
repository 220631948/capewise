/**
 * ============================================================
 * FILE: docs/product/features/CW-MAP-004-workspace-canvas-layout.md
 * PURPOSE:
 *   Technical specification for CapeWise Workspace Panel Layout & Map Canvas
 *   viewport orchestration.
 *
 * RESPONSIBILITIES:
 *   - Document resilient 3-column panel geometry and flex rules.
 *   - Detail collapse-prevention architecture on resize/drawer expansion.
 *   - Detail MapRightRail, LeftSidebar, and BottomHUD positioning.
 *
 * ARCHITECTURE ROLE:
 *   Core UI layout foundation hosting MapLibre canvas and associated spatial rails.
 *
 * KEY ELEMENTS:
 *   - WorkspacePanelLayout component and flex contracts
 *   - MapLibre canvas resize event synchronization
 *   - Left Rail, Right Drawer, and Bottom HUD coordination
 *
 * DEPENDENCIES:
 *   - src/components/layout/WorkspacePanelLayout.tsx
 *   - src/pages/app/MapPage.tsx
 *   - react-resizable-panels
 *
 * CHANGE NOTES:
 *   - 2026-09-21: Documented flex-collapse repair and HUD decluttering (SDD Tasks 1 & 2).
 *
 * AI AGENT NOTES:
 *   - Canvas container MUST maintain `flex-1 min-w-0 min-h-0 relative`.
 * ============================================================
 */

---
id: CW-MAP-004
title: Workspace Panel Layout & Resilient Map Canvas Architecture
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Frontend UI Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-MAP-004: Workspace Panel Layout & Resilient Map Canvas Architecture

## Summary

Responsive multi-panel workspace layout system providing resilient viewports for the MapLibre GL JS canvas, collateral layer trees, right detail drawers, and HUD toolbars across mobile, tablet, and desktop display form-factors.

## User and Problem

- **Target User**: GIS Analysts, Urban Planners, Power Users working with complex property dossiers.
- **Job to be Done**: Analyze spatial parcels alongside deep statutory tables without losing visual map context, viewport responsiveness, or map controls.
- **Current Problem**: Opening side drawers or switching display aspect ratios previously caused the WebGL canvas to collapse to 0px height or occlude central viewport features.
- **Current Workaround**: Manually refreshing the page or closing drawers to restore map interaction.

## Decision-Chain Alignment

Provides the primary user interaction foundation for all stages of the canonical chain:
`PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT -> ANALYSIS -> EVIDENCE -> DECISION`.

## Current Implementation

- **Core Component**: `src/components/layout/WorkspacePanelLayout.tsx`.
- **Canvas Integration**: `src/pages/app/MapPage.tsx`.
- **Panel Coordination**:
  - `LeftRail`: Navigation, Active Layers, Basemap Picker, Spatial Bookmarks.
  - `CenterCanvas`: MapLibre GL instance, Maplibre Draw controls, Bottom-docked HUDs (`ViewportStatusBar`, `similarParcelsState`, context menu toasts).
  - `RightRail`: Unified `MapRightRail.tsx` (tabbed GIS Agent + Market Chat) and `RightDetailDrawer.tsx` (parcel statutory dossiers).
- **Resilience Engine**: `react-resizable-panels` 4.14.8 (`Group`/`Separator`, `useDefaultLayout`) with SSR-safe `useIsomorphicLayoutEffect`.

## Layout Architecture & Guarantees

```tsx
<div className="flex h-screen w-screen overflow-hidden bg-surface-950">
  {/* Left Navigation & Control Rail */}
  <aside className="w-16 md:w-64 shrink-0 border-r border-surface-800 ...">
    {leftContent}
  </aside>

  {/* Resilient Map Canvas Viewport */}
  <main className="flex-1 min-w-0 min-h-0 relative flex flex-col">
    <div ref={mapContainerRef} className="absolute inset-0 w-full h-full" />
    {bottomHUDs}
  </main>

  {/* Collapsible Right Detail Drawer */}
  {detailDrawerOpen && (
    <aside className="w-full md:w-[480px] lg:w-[560px] shrink-0 border-l border-surface-800 ...">
      {detailDrawerContent}
    </aside>
  )}
</div>
```

- **Zero-Collapse Invariant**: The center container enforces `min-w-0` and `min-h-0` on all flex parents, ensuring WebGL canvas resize triggers fire reliably via `ResizeObserver`.
- **De-Cluttered Viewport**: Floating HUDs relocated to bottom-center (`bottom-20` and `bottom-24`) to keep parcel centroids unobstructed.

## Requirements

- **WebGL Synchronization**: Must dispatch `map.resize()` within 16ms of panel collapse or expansion.
- **Touch Targets**: All drawer controls, tab triggers, and toggle buttons must meet 44px minimum touch targets.
- **Design Tokens**: All layout borders, backdrops, and active states use `surface-50` through `surface-950` semantic tokens.
