/**
 * ============================================================
 * FILE: src/pages/app/map/mapDrawModeControl.ts
 * PURPOSE:
 *   Pure DrawMode -> MapboxDraw mode mapping, extracted verbatim from
 *   MapPage.tsx's applyDrawModeToControl without changing the switch
 *   semantics, the 'edit' fall-through no-op, or the radius buffer-panel
 *   side effect.
 *
 * RESPONSIBILITIES:
 *   - applyDrawModeToControl: map a toolbar DrawMode onto a MapboxDraw instance
 *   - Keep module scope free of stale-closure risk; no React hooks, no DOM
 *
 * ARCHITECTURE ROLE:
 *   Pure, unit-testable control-mapping helper. MapPage.tsx imports and calls
 *   it from handleDrawReady / handleModeChange, passing its own drawRef and
 *   buffer-panel opener as arguments. Behavior matches the pre-extraction
 *   inline switch exactly.
 *
 * KEY ELEMENTS:
 *   - applyDrawModeToControl(draw, mode, openBufferPanel): void
 *
 * DEPENDENCIES:
 *   - @mapbox/mapbox-gl-draw (MapboxDraw type only)
 *   - @/components/map/DrawToolbar (DrawMode type)
 *
 * DATA FLOW:
 *   Input: MapboxDraw | null, DrawMode, openBufferPanel: () => void
 *   Output: void (mutates the draw control; may call openBufferPanel)
 *
 * CHANGE NOTES:
 *   - 2026-11-05: Extracted from MapPage.tsx applyDrawModeToControl;
 *     behavior preserved verbatim including the 'edit' fall-through no-op.
 *   - 2026-12-29: Added toMapboxDrawMode helper for controlled DrawControl mode prop sync.
 *
 * AI AGENT NOTES:
 *   - Invariant: null draw is a no-op (guard clause first).
 *   - Invariant: 'edit' has no direct MapboxDraw mode (deliberate fall-through).
 *   - Invariant: 'radius' selects simple_select AND opens the buffer panel.
 * ============================================================
 */

import type MapboxDraw from "@mapbox/mapbox-gl-draw";
import type { DrawMode } from "@/components/map/DrawToolbar";
import type { MapboxDrawMode } from "@/components/map/DrawControl";

/**
 * Pure mapping from CapeWise DrawMode to MapboxDraw mode name.
 * Returns undefined for 'edit' (preserving the deliberate fall-through no-op).
 */
export function toMapboxDrawMode(mode: DrawMode): MapboxDrawMode | undefined {
  switch (mode) {
    case "select":
      return "simple_select";
    case "point":
      return "draw_point";
    case "line":
      return "draw_line_string";
    case "polygon":
      return "draw_polygon";
    case "square":
      return "draw_rectangle";
    case "radius":
      return "simple_select";
    default:
      return undefined;
  }
}

/**
 * Map a toolbar DrawMode onto a MapboxDraw instance.
 *
 * DrawControl mounts lazily on first draw-tool activation, AFTER the click
 * that requested the mode — so both the click handler and the post-mount flush
 * share this one mapping. Module scope keeps it free of stale-closure risk.
 * Behavior matches the pre-extraction inline switch exactly (including the
 * 'edit' fall-through no-op).
 */
export function applyDrawModeToControl(
  draw: MapboxDraw | null,
  mode: DrawMode,
  openBufferPanel: () => void,
): void {
  if (!draw) return;
  switch (mode) {
    case "select":
      draw.changeMode("simple_select");
      break;
    case "point":
      draw.changeMode("draw_point");
      break;
    case "line":
      draw.changeMode("draw_line_string");
      break;
    case "polygon":
      draw.changeMode("draw_polygon");
      break;
    case "square":
      draw.changeMode("draw_rectangle");
      break;
    case "radius":
      draw.changeMode("simple_select");
      openBufferPanel();
      break;
    default:
      break; // 'edit' has no direct MapboxDraw mode (matches prior fall-through)
  }
}
