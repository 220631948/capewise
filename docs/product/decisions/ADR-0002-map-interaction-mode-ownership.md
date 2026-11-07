<!--
FILE: docs/product/decisions/ADR-0002-map-interaction-mode-ownership.md
PURPOSE: Product architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
id: ADR-0002
title: Unified Map Interaction Mode Ownership
status: IMPLEMENTED
date: 2026-09-21
decision_owner: GIS Platform Architecture
technical_owner: Staff Frontend Architect
scope:
  - Map interaction state
  - Spatial tool coordination
  - Canvas HUD hierarchy
related_features:
  - CW-MAP-003
  - CW-SPA-001
  - CW-SPA-002
related_workflows:
  - WF-PROP-002
  - WF-SPA-001
supersedes: null
superseded_by: null
review_due: 2027-09-21
---

# ADR-0002: Unified Map Interaction Mode Ownership

## 1. Decision Summary

Adopt one centralized interaction mode controller (`activeTool` / `SpatialActionPill`) on `MapPage.tsx`. Individual spatial tools (Draw, Measure, Buffer, Select) must coordinate mode activation through this controller and cleanly release map listeners, cursors, and temporary layers upon mode exit or Escape key press.

## 2. Status

`IMPLEMENTED` — Verified in `SpatialActionPill.tsx`, `DrawControl.tsx`, and `MapCanvas.tsx`.

## 3. Context

In earlier versions of the platform, the drawing toolbar, measurement widget, buffer analysis dialog, and cadastral selection handlers registered independent pointer listeners on the MapLibre instance. This led to conflicting pointer events, canvas selection leaks during drawing, and HUD elements occluding the center of the screen during active workflows.

## 4. Decision Drivers

- **Zero Mode Conflicts**: Only one interactive spatial mode (Select, Draw Polygon, Measure Distance, Catchment Buffer) may be active at any given moment.
- **Clean Center Canvas**: Spatial controls, HUDs, and notifications must dock to screen edges (top pill, bottom status HUD, right rail) to keep the central 70% of the map viewport unobstructed.
- **Predictable Cancellation**: Pressing the `Escape` key or toggling an active tool must immediately return the canvas to standard parcel inspection mode.

## 5. Constraints and Invariants

- MapLibre GL remains the primary vector renderer.
- EPSG:4326 `[longitude, latitude]` coordinate order is preserved across all drawing and measurement tools.
- Pointer events must never leak into background vector tile selection when a drawing or measurement tool is active.

## 6. Decision

Consolidate all map mode triggers into `SpatialActionPill.tsx` at top-center. Relocate ephemeral intelligence HUDs (such as Similar Parcels and Context Toasts) to bottom-center (`bottom-20` and `bottom-24`). All secondary drawers dock to `MapRightRail.tsx` and `RightDetailDrawer.tsx`.

## 7. Consequences

- **Positive**: Eliminates listener leaks, provides smooth 60fps canvas panning, and ensures touch/keyboard accessibility compliance.
- **Negative**: Adding a new spatial tool requires registering its mode with `SpatialActionPill` rather than rendering an uncoordinated floating button.

## 8. Verification Plan

- Automated test: verify that activating Draw mode disables standard parcel click listeners.
- Automated test: verify that pressing Escape clears active drawing points and returns cursor to `default`.
- Automated test: verify zero z-index conflicts between `SpatialActionPill` (`z-30`) and `MapRightRail` (`z-50`).
