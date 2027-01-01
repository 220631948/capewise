/**
 * ============================================================
 * FILE: src/pages/app/map/useDrawSession.ts
 * PURPOSE:
 *   Owns the drawing + annotation session state cluster extracted from
 *   MapPage.tsx (Slice 1, Stage 1). Behaviour-preserving move — values,
 *   setters and initial values are identical to the inline declarations
 *   this replaces, so every consumer sees the same contract.
 *
 * RESPONSIBILITIES:
 *   - Hold drawMode, drawToolsActivated (the Task-2 DrawControl mount
 *     latch), selectedDrawingId, mousePos, the editor/dialog surface flags
 *     (style, annotation, export, collaboration), the context-menu and
 *     toast slots, measure mode, the intersection/lasso feedback strings
 *     and drawEpoch, each with its setter
 *   - Keep all handlers, effects and consumers in MapPage (the host): this
 *     hook returns state + setters only, matching the pattern proven by
 *     useMapChromeState, useParcelSelection, useMapRuntime,
 *     useSuburbIntelligence and useOpenDataRuntime
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). No inputs;
 *   returns exactly the fourteen state slots MapPage declared inline.
 *
 * KEY ELEMENTS:
 *   - useDrawSession()
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - type DrawMode from @/components/map/DrawToolbar
 *
 * DATA FLOW:
 *   Input: none.
 *   Output: the fourteen state slots + setters MapPage consumed inline.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Delegated isMeasuringMode / setIsMeasuringMode to canonical
 *     useOverlayRegistry so Measure enforces mutual exclusivity and Escape
 *     dismissal alongside Buffer and Corridor.
 *   - 2026-11-30: Extracted from MapPage.tsx (Slice 1, Stage 1 commit 6).
 *     Defaults preserved: 'select' mode, latch closed, no selection,
 *     no mouse position, all editor flags closed, no context menu/toast,
 *     measure mode off, no feedback strings, epoch 0.
 *
 * AI AGENT NOTES:
 *   - drawToolsActivated is the vendor-draw chunk mount latch (Task-2 perf):
 *     once true it stays true for the session. Do not "reset" it on draw
 *     mode changes — that would remount MapboxDraw mid-session.
 *   - The live measurement / editing state is NOT here: it belongs to the
 *     existing useDrawingAuthoring hook and stays consumed from the host.
 * ============================================================
 */

import { useState } from 'react';
import type { DrawMode } from '@/components/map/DrawToolbar';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';

export function useDrawSession() {
  const [drawEpoch, setDrawEpoch] = useState(0);
  // Drawing state
  const [drawMode, setDrawMode] = useState<DrawMode>('select');
  // Task-2 perf: DrawControl (mapbox-gl-draw, ~187KB vendor-draw chunk) mounts
  // only after first draw-tool activation — never before first map paint.
  // Latched: MapboxDraw owns live feature state, so once mounted it stays
  // mounted (avoids unmount/remount churn while toggling select/draw).
  const [drawToolsActivated, setDrawToolsActivated] = useState(false);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);
  const [showStyleEditor, setShowStyleEditor] = useState(false);
  const [showAnnotationEditor, setShowAnnotationEditor] = useState(false);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [showCollaborationPanel, setShowCollaborationPanel] = useState(false);
  // Right-click context menu & notification states
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; lng: number; lat: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const isMeasuringMode = useOverlayRegistry((s) => s.isMeasuringMode);
  const setIsMeasuringMode = useOverlayRegistry((s) => s.setIsMeasuringMode);
  const [intersectionError, setIntersectionError] = useState<string | null>(null);
  const [lassoFeedback, setLassoFeedback] = useState<string | null>(null);

  return {
    drawMode, setDrawMode,
    drawToolsActivated, setDrawToolsActivated,
    selectedDrawingId, setSelectedDrawingId,
    mousePos, setMousePos,
    showStyleEditor, setShowStyleEditor,
    showAnnotationEditor, setShowAnnotationEditor,
    showExportDialog, setShowExportDialog,
    showCollaborationPanel, setShowCollaborationPanel,
    contextMenu, setContextMenu,
    toastMsg, setToastMsg,
    isMeasuringMode, setIsMeasuringMode,
    intersectionError, setIntersectionError,
    lassoFeedback, setLassoFeedback,
    drawEpoch, setDrawEpoch,
  };
}