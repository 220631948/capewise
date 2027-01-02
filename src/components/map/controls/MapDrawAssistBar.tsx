/**
 * ============================================================
 * FILE: src/components/map/controls/MapDrawAssistBar.tsx
 * PURPOSE:
 *   Shared keyboard-accessible and single-pointer draw & vertex-editing
 *   assist bar paired with MapCameraPad and MapRefBridge.getCenter().
 *   Enables placing points, lines, polygons, and rectangles via the center
 *   reticle and cycling/nudging existing vertices or whole features without
 *   pointer dragging (WCAG 2.2 SC 2.1.1 & SC 2.5.7).
 *
 * RESPONSIBILITIES:
 *   - Expose keyboard-focusable >=44x44px buttons for Drop vertex, Undo vertex,
 *     Finish shape, and Cancel across draw_point, draw_line_string, draw_polygon,
 *     and draw_rectangle modes
 *   - Expose single-pointer vertex editing controls (Previous/Next vertex,
 *     Vertex vs Whole shape toggle, selectable meter step size, directional
 *     nudge buttons, Move to reticle, and Done)
 *   - Pair with MapCameraPad so users can steer the center reticle without dragging
 *   - Bind WCAG G90/G202 keyboard shortcuts while remaining inactive inside
 *     text inputs, textareas, selects, or open modal dialogs
 *   - Announce vertex placement, active vertex index, nudge coordinates, and
 *     shape completion via a debounced polite role="status" live region
 *
 * ARCHITECTURE ROLE:
 *   Shared accessible drawing bar mounted inside MapToolsZone on /app/map,
 *   serving Vector Drawing, Site Measurement, Corridor Wayleave, and Spatial
 *   Lasso/Box Selection through one DrawControl adapter.
 *
 * KEY ELEMENTS:
 *   - MapDrawAssistBar component
 *   - MapDrawAssistBarProps interface
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/lib/utils (cn)
 *   - @/components/map/controls/MapCameraPad
 *   - @/components/map/drawReticleAdapter
 *   - @/components/map/mapRefBridge (MapRefBridge type)
 *   - @/pages/app/map/mapDrawModeControl (MapboxDrawControlMode type)
 *
 * DATA FLOW:
 *   Input: activeDrawMode, mapRefBridge, drawControl, selectedFeatureId, camera callbacks
 *   Output: DrawControl mutations, standard draw.create / draw.update events, polite announcements
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for WCAG 2.2 SC 2.1.1 (Keyboard) and SC 2.5.7
 *     (Dragging Movements) compliance.
 *
 * AI AGENT NOTES:
 *   - Every action must remain reachable as a real <button> inside this bar so
 *     screen-reader browse mode never blocks access behind single-key shortcuts.
 *   - Keep all buttons >=44x44 CSS pixels with visible focus-ring and CapeWise
 *     semantic design tokens only.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Move,
  Plus,
  Undo2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { MapCameraPad } from '@/components/map/controls/MapCameraPad';
import type { MapRefBridge } from '@/components/map/mapRefBridge';
import type { MapboxDrawControlMode } from '@/pages/app/map/mapDrawModeControl';
import {
  NUDGE_STEP_METERS_OPTIONS,
  canFinishReticleDraft,
  cancelReticleDraft,
  commitFeatureEdit,
  createEmptyReticleDraft,
  cycleVertexIndex,
  dropReticleVertex,
  extractEditableVertices,
  finishReticleShape,
  formatWgs84Readout,
  isDrawCreationMode,
  isDrawShortcutBlocked,
  isInteractiveKeyboardTarget,
  moveFeatureToCenter,
  nudgeCoordinateMeters,
  translateFeatureMeters,
  undoReticleVertex,
  updateFeatureVertex,
  type CardinalDirection,
  type DrawControlLike,
  type DrawCreationMode,
  type LngLatTuple,
  type MapEventEmitterLike,
  type NudgeStepMeters,
  type ReticleDraftState,
} from '@/components/map/drawReticleAdapter';

const STATUS_DEBOUNCE_MS = 150;

export interface MapDrawAssistBarProps {
  /** Active MapboxDraw mode */
  activeDrawMode: MapboxDrawControlMode;
  /** Live WGS84 [lng, lat] center readout (synced from map viewState) */
  mapCenter: LngLatTuple;
  /** Optional MapRefBridge for live getCenter() reads at commit time */
  mapRefBridge?: Pick<MapRefBridge, 'getCenter' | 'getMap'> | null;
  /** Active MapboxDraw control instance (or ref getter) */
  getDrawControl: () => DrawControlLike | null;
  /** Optional fallback callbacks if map.fire is unavailable (e.g. unit tests) */
  onFallbackCreate?: (evt: { features: GeoJSON.Feature[] }) => void;
  onFallbackUpdate?: (evt: { features: GeoJSON.Feature[]; action?: string }) => void;
  /** Currently selected drawing feature ID for single-pointer vertex/feature editing */
  selectedFeatureId?: string | null;
  /** Callback when user cancels drawing or finishes editing to return to select mode */
  onExitDrawMode?: () => void;
  /** Callback when user enters direct_select vertex editing mode */
  onEnterDirectSelect?: (featureId: string) => void;
  /** MapCameraPad integration callbacks */
  bearing?: number;
  pitch?: number;
  onPanBy?: (offset: [number, number]) => void;
  onRotateBy?: (deltaDegrees: number) => void;
  onPitchBy?: (deltaDegrees: number) => void;
  onResetNorth?: () => void;
  /** Optional debounce delay override for polite status announcements (ms) */
  statusDebounceMs?: number;
  className?: string;
}

const ACTION_BTN_CLASS = cn(
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-border-control bg-elevated px-3 text-xs font-semibold text-fg-primary',
  'hover:bg-muted transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
);

const NUDGE_BTN_CLASS = cn(
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-control bg-elevated text-fg-secondary',
  'hover:bg-muted hover:text-fg-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
);

function getCreationModeTitle(mode: DrawCreationMode): string {
  switch (mode) {
    case 'draw_point':
      return 'Place point';
    case 'draw_line_string':
      return 'Draw line';
    case 'draw_polygon':
      return 'Draw polygon';
    case 'draw_rectangle':
      return 'Draw rectangle';
  }
}

export const MapDrawAssistBar: React.FC<MapDrawAssistBarProps> = ({
  activeDrawMode,
  mapCenter,
  mapRefBridge,
  getDrawControl,
  onFallbackCreate,
  onFallbackUpdate,
  selectedFeatureId = null,
  onExitDrawMode,
  onEnterDirectSelect,
  bearing = 0,
  pitch = 0,
  onPanBy,
  onRotateBy,
  onPitchBy,
  onResetNorth,
  statusDebounceMs = STATUS_DEBOUNCE_MS,
  className,
}) => {
  const isCreation = isDrawCreationMode(activeDrawMode);
  const isDirectSelect = activeDrawMode === 'direct_select';

  const [draft, setDraft] = useState<ReticleDraftState>(() =>
    createEmptyReticleDraft(isCreation ? activeDrawMode : 'draw_line_string'),
  );
  const [activeVertexIndex, setActiveVertexIndex] = useState(0);
  const [editScope, setEditScope] = useState<'vertex' | 'feature'>('vertex');
  const [stepMeters, setStepMeters] = useState<NudgeStepMeters>(5);
  const [editRevision, setEditRevision] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const queueAnnouncement = useCallback(
    (message: string) => {
      if (!message) return;
      if (announceTimerRef.current !== null) {
        clearTimeout(announceTimerRef.current);
      }
      if (statusDebounceMs <= 0) {
        setAnnouncement(message);
        return;
      }
      announceTimerRef.current = setTimeout(() => {
        announceTimerRef.current = null;
        setAnnouncement(message);
      }, statusDebounceMs);
    },
    [statusDebounceMs],
  );

  useEffect(() => {
    return () => {
      if (announceTimerRef.current !== null) {
        clearTimeout(announceTimerRef.current);
      }
    };
  }, []);

  // Reset reticle draft whenever creation mode changes
  useEffect(() => {
    if (isCreation) {
      setDraft((prev) => {
        if (prev.mode === activeDrawMode) return prev;
        const draw = getDrawControl();
        if (draw && prev.previewFeatureId) {
          try {
            draw.delete(prev.previewFeatureId);
          } catch {
            // Ignore cleanup errors
          }
        }
        return createEmptyReticleDraft(activeDrawMode);
      });
    } else {
      setDraft((prev) => {
        if (prev.vertices.length === 0 && !prev.previewFeatureId) return prev;
        const draw = getDrawControl();
        if (draw && prev.previewFeatureId) {
          try {
            draw.delete(prev.previewFeatureId);
          } catch {
            // Ignore cleanup errors
          }
        }
        return createEmptyReticleDraft('draw_line_string');
      });
    }
  }, [activeDrawMode, isCreation, getDrawControl]);

  // Reset vertex index when selected feature changes
  useEffect(() => {
    setActiveVertexIndex(0);
  }, [selectedFeatureId]);

  const readLiveCenter = useCallback((): LngLatTuple => {
    if (mapRefBridge && typeof mapRefBridge.getCenter === 'function') {
      const center = mapRefBridge.getCenter();
      if (center && Number.isFinite(center.lng) && Number.isFinite(center.lat)) {
        return [center.lng, center.lat];
      }
    }
    return mapCenter;
  }, [mapRefBridge, mapCenter]);

  const getMapEmitter = useCallback((): MapEventEmitterLike | null => {
    const raw = mapRefBridge?.getMap?.();
    if (raw && typeof raw === 'object' && 'fire' in raw) {
      return raw as MapEventEmitterLike;
    }
    return null;
  }, [mapRefBridge]);

  const resolveSelectedFeature = useCallback((): GeoJSON.Feature | null => {
    const draw = getDrawControl();
    if (!draw) return null;
    if (selectedFeatureId) {
      const byId = draw.get(selectedFeatureId);
      if (byId) return byId;
    }
    const selected = draw.getSelected?.();
    if (selected?.features?.length) {
      return selected.features[0] ?? null;
    }
    return null;
  }, [getDrawControl, selectedFeatureId]);

  // Re-evaluate selected feature whenever revision, mode, or selectedFeatureId changes
  const selectedFeature = useMemo(() => {
    void editRevision;
    if (isCreation) return null;
    return resolveSelectedFeature();
  }, [isCreation, resolveSelectedFeature, editRevision]);

  const editableVertices = useMemo(
    () => extractEditableVertices(selectedFeature),
    [selectedFeature],
  );

  const clampedVertexIndex =
    editableVertices.length > 0 ? Math.min(activeVertexIndex, editableVertices.length - 1) : 0;

  const isPointFeature = selectedFeature?.geometry?.type === 'Point';
  const isEditing = !isCreation && (isDirectSelect || Boolean(selectedFeature));

  // Creation handlers
  const handleDropVertex = useCallback(() => {
    if (!isCreation) return;
    const draw = getDrawControl();
    const mapEmitter = getMapEmitter();
    const center = readLiveCenter();
    const result = dropReticleVertex(draw, mapEmitter, draft, center, onFallbackCreate);
    setDraft(result.draft);
    queueAnnouncement(result.announcement);
    if (result.committedFeature) {
      onExitDrawMode?.();
    }
  }, [
    isCreation,
    getDrawControl,
    getMapEmitter,
    readLiveCenter,
    draft,
    onFallbackCreate,
    queueAnnouncement,
    onExitDrawMode,
  ]);

  const handleUndoVertex = useCallback(() => {
    if (!isCreation) return;
    const draw = getDrawControl();
    const result = undoReticleVertex(draw, draft);
    setDraft(result.draft);
    queueAnnouncement(result.announcement);
  }, [isCreation, getDrawControl, draft, queueAnnouncement]);

  const handleFinishShape = useCallback(() => {
    if (!isCreation) return;
    const draw = getDrawControl();
    const mapEmitter = getMapEmitter();
    const center = readLiveCenter();
    const result = finishReticleShape(draw, mapEmitter, draft, center, onFallbackCreate);
    setDraft(result.draft);
    queueAnnouncement(result.announcement);
    if (result.committedFeature) {
      onExitDrawMode?.();
    }
  }, [
    isCreation,
    getDrawControl,
    getMapEmitter,
    readLiveCenter,
    draft,
    onFallbackCreate,
    queueAnnouncement,
    onExitDrawMode,
  ]);

  const handleCancel = useCallback(() => {
    if (isCreation) {
      const draw = getDrawControl();
      const result = cancelReticleDraft(draw, draft);
      setDraft(result.draft);
      queueAnnouncement(result.announcement);
      onExitDrawMode?.();
      return;
    }
    const draw = getDrawControl();
    try {
      draw?.changeMode('simple_select');
    } catch {
      // Ignore
    }
    queueAnnouncement('Exited vertex editing.');
    onExitDrawMode?.();
  }, [isCreation, getDrawControl, draft, queueAnnouncement, onExitDrawMode]);

  // Editing handlers (WCAG 2.2 SC 2.5.7 / G219)
  const handleCycleVertex = useCallback(
    (delta: 1 | -1) => {
      if (!selectedFeature || editableVertices.length <= 1) return;
      const nextIdx = cycleVertexIndex(clampedVertexIndex, editableVertices.length, delta);
      setActiveVertexIndex(nextIdx);
      setEditScope('vertex');
      if (!isDirectSelect && selectedFeature.id != null && !isPointFeature) {
        onEnterDirectSelect?.(String(selectedFeature.id));
      }
      const coord = editableVertices[nextIdx];
      queueAnnouncement(
        `Selected vertex ${nextIdx + 1} of ${editableVertices.length} at ${formatWgs84Readout(coord)}.`,
      );
    },
    [
      selectedFeature,
      editableVertices,
      clampedVertexIndex,
      isDirectSelect,
      isPointFeature,
      onEnterDirectSelect,
      queueAnnouncement,
    ],
  );

  const handleNudge = useCallback(
    (direction: CardinalDirection) => {
      const feature = resolveSelectedFeature();
      if (!feature) return;
      const draw = getDrawControl();
      const mapEmitter = getMapEmitter();
      const verts = extractEditableVertices(feature);
      if (verts.length === 0) return;

      const idx = Math.min(clampedVertexIndex, verts.length - 1);
      const isWholeShape = editScope === 'feature' && feature.geometry.type !== 'Point';

      let updated: GeoJSON.Feature | null = null;
      let message = '';

      if (isWholeShape) {
        updated = translateFeatureMeters(feature, direction, stepMeters);
        message = `Moved shape ${direction} ${stepMeters} m.`;
      } else {
        const nextCoord = nudgeCoordinateMeters(verts[idx], direction, stepMeters);
        updated = updateFeatureVertex(feature, idx, nextCoord);
        message =
          feature.geometry.type === 'Point'
            ? `Nudged point ${direction} ${stepMeters} m to ${formatWgs84Readout(nextCoord)}.`
            : `Nudged vertex ${idx + 1} ${direction} ${stepMeters} m to ${formatWgs84Readout(nextCoord)}.`;
      }

      if (!updated) return;
      commitFeatureEdit(
        draw,
        mapEmitter,
        updated,
        isDirectSelect && !isWholeShape,
        onFallbackUpdate,
      );
      setEditRevision((r) => r + 1);
      queueAnnouncement(message);
    },
    [
      resolveSelectedFeature,
      getDrawControl,
      getMapEmitter,
      clampedVertexIndex,
      editScope,
      stepMeters,
      isDirectSelect,
      onFallbackUpdate,
      queueAnnouncement,
    ],
  );

  const handleMoveToReticle = useCallback(() => {
    const feature = resolveSelectedFeature();
    if (!feature) return;
    const draw = getDrawControl();
    const mapEmitter = getMapEmitter();
    const center = readLiveCenter();
    const verts = extractEditableVertices(feature);
    if (verts.length === 0) return;

    const idx = Math.min(clampedVertexIndex, verts.length - 1);
    const isWholeShape = editScope === 'feature' && feature.geometry.type !== 'Point';

    const updated = isWholeShape
      ? moveFeatureToCenter(feature, center)
      : updateFeatureVertex(feature, idx, center);

    if (!updated) {
      queueAnnouncement('Cannot move to reticle: coordinates are outside valid bounds.');
      return;
    }

    commitFeatureEdit(
      draw,
      mapEmitter,
      updated,
      isDirectSelect && !isWholeShape,
      onFallbackUpdate,
    );
    setEditRevision((r) => r + 1);
    queueAnnouncement(
      isWholeShape
        ? `Moved shape center to reticle at ${formatWgs84Readout(center)}.`
        : feature.geometry.type === 'Point'
          ? `Moved point to reticle at ${formatWgs84Readout(center)}.`
          : `Moved vertex ${idx + 1} to reticle at ${formatWgs84Readout(center)}.`,
    );
  }, [
    resolveSelectedFeature,
    getDrawControl,
    getMapEmitter,
    readLiveCenter,
    clampedVertexIndex,
    editScope,
    isDirectSelect,
    onFallbackUpdate,
    queueAnnouncement,
  ]);

  // Global keyboard bindings (WCAG G90 & G202) gated when focus is inside inputs/dialogs
  useEffect(() => {
    if (!isCreation && !isEditing) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isDrawShortcutBlocked(event.target)) return;

      const interactiveTarget = isInteractiveKeyboardTarget(event.target);

      if (event.key === 'Escape') {
        event.preventDefault();
        handleCancel();
        return;
      }

      if (isCreation) {
        if (
          (event.altKey && event.shiftKey && event.code === 'KeyD') ||
          (!event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'Space' && !interactiveTarget)
        ) {
          event.preventDefault();
          handleDropVertex();
          return;
        }

        if (
          (!event.altKey && !event.metaKey && !event.ctrlKey && event.key === 'Backspace') ||
          ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z')
        ) {
          event.preventDefault();
          handleUndoVertex();
          return;
        }

        if (!event.altKey && !event.ctrlKey && !event.metaKey && event.key === 'Enter' && !interactiveTarget) {
          event.preventDefault();
          if (activeDrawMode === 'draw_point') {
            handleDropVertex();
          } else {
            handleFinishShape();
          }
          return;
        }
      }

      if (isEditing) {
        if (!event.ctrlKey && !event.metaKey && event.key === '[') {
          event.preventDefault();
          handleCycleVertex(-1);
          return;
        }
        if (!event.ctrlKey && !event.metaKey && event.key === ']') {
          event.preventDefault();
          handleCycleVertex(1);
          return;
        }
        if (event.altKey && event.shiftKey && event.code === 'KeyM') {
          event.preventDefault();
          handleMoveToReticle();
          return;
        }
        if ((event.altKey || !interactiveTarget) && !event.ctrlKey && !event.metaKey) {
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            handleNudge('north');
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            handleNudge('south');
          } else if (event.key === 'ArrowLeft') {
            event.preventDefault();
            handleNudge('west');
          } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            handleNudge('east');
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    isCreation,
    isEditing,
    activeDrawMode,
    handleCancel,
    handleDropVertex,
    handleUndoVertex,
    handleFinishShape,
    handleCycleVertex,
    handleMoveToReticle,
    handleNudge,
  ]);

  if (!isCreation && !isEditing) {
    return null;
  }

  const dropLabel =
    activeDrawMode === 'draw_point'
      ? 'Drop vertex'
      : activeDrawMode === 'draw_rectangle'
        ? draft.vertices.length === 0
          ? 'Drop vertex'
          : 'Drop vertex'
        : 'Drop vertex';

  const canFinish = isCreation && activeDrawMode !== 'draw_point' && canFinishReticleDraft(draft);
  const canCameraPad =
    typeof onPanBy === 'function' &&
    typeof onRotateBy === 'function' &&
    typeof onResetNorth === 'function';

  return (
    <div
      data-testid="map-draw-assist-bar"
      role="region"
      aria-label={isCreation ? 'Map draw assist controls' : 'Vertex and feature edit controls'}
      className={cn(
        'pointer-events-auto flex flex-col gap-2 rounded-2xl border border-border-default bg-elevated/95 p-3 shadow-2xl backdrop-blur-md text-fg-primary max-w-[calc(100vw-2rem)]',
        className,
      )}
    >
      {/* Top context row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-default/70 pb-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-500/15 text-primary-600 dark:text-primary-400">
            <Crosshair className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold text-fg-primary leading-tight">
              {isCreation
                ? getCreationModeTitle(activeDrawMode)
                : editScope === 'feature' && !isPointFeature
                  ? 'Move selected shape'
                  : 'Edit vertices'}
            </div>
            <div className="font-mono text-[11px] tabular-nums text-fg-secondary">
              {isCreation
                ? `${draft.vertices.length} ${draft.vertices.length === 1 ? 'vertex' : 'vertices'} · ${formatWgs84Readout(mapCenter)}`
                : editableVertices.length > 0
                  ? isPointFeature
                    ? `Point · ${formatWgs84Readout(editableVertices[0])}`
                    : `Vertex ${clampedVertexIndex + 1} of ${editableVertices.length} · ${formatWgs84Readout(editableVertices[clampedVertexIndex])}`
                  : `Reticle · ${formatWgs84Readout(mapCenter)}`}
            </div>
          </div>
        </div>

        {/* Paired MapCameraPad trigger for single-pointer steering */}
        <div className="flex items-center gap-1.5">
          {canCameraPad && (
            <MapCameraPad
              bearing={bearing}
              pitch={pitch}
              onPanBy={onPanBy}
              onRotateBy={onRotateBy}
              onPitchBy={onPitchBy}
              onResetNorth={onResetNorth}
              placement="left"
              triggerLabel="Pan map for reticle"
              triggerClassName="border border-border-control bg-canvas text-fg-secondary hover:bg-muted hover:text-fg-primary"
            />
          )}
          <button
            type="button"
            onClick={handleCancel}
            aria-label={isCreation ? 'Cancel' : 'Done editing'}
            className={cn(ACTION_BTN_CLASS, 'px-2.5 text-fg-secondary hover:text-fg-primary')}
          >
            <X className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{isCreation ? 'Cancel' : 'Done'}</span>
          </button>
        </div>
      </div>

      {/* Creation Mode Controls */}
      {isCreation && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleDropVertex}
            className={cn(
              ACTION_BTN_CLASS,
              'border-primary-600 bg-primary-600 text-surface-50 hover:bg-primary-700',
            )}
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{dropLabel}</span>
          </button>

          {activeDrawMode !== 'draw_point' && (
            <>
              <button
                type="button"
                onClick={handleUndoVertex}
                disabled={draft.vertices.length === 0}
                className={ACTION_BTN_CLASS}
              >
                <Undo2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Undo vertex</span>
              </button>

              <button
                type="button"
                onClick={handleFinishShape}
                disabled={!canFinish}
                className={cn(
                  ACTION_BTN_CLASS,
                  canFinish &&
                    'border-state-success/50 bg-state-success-bg text-state-success hover:bg-state-success-bg',
                )}
              >
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Finish shape</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Single-Pointer & Keyboard Editing Controls (SC 2.5.7 / G219) */}
      {isEditing && selectedFeature && (
        <div className="flex flex-col gap-2">
          {/* Row 1: Target scope & vertex cycling */}
          {!isPointFeature && editableVertices.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="Edit target"
                className="inline-flex rounded-xl border border-border-default bg-muted/60 p-0.5 gap-0.5"
              >
                <button
                  type="button"
                  aria-pressed={editScope === 'vertex'}
                  onClick={() => {
                    setEditScope('vertex');
                    if (selectedFeature.id != null) {
                      onEnterDirectSelect?.(String(selectedFeature.id));
                    }
                  }}
                  className={cn(
                    'min-h-[44px] min-w-[44px] rounded-lg px-2.5 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    editScope === 'vertex'
                      ? 'bg-primary-600 text-surface-50 shadow-xs'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  Vertex
                </button>
                <button
                  type="button"
                  aria-pressed={editScope === 'feature'}
                  onClick={() => setEditScope('feature')}
                  className={cn(
                    'min-h-[44px] min-w-[44px] rounded-lg px-2.5 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    editScope === 'feature'
                      ? 'bg-primary-600 text-surface-50 shadow-xs'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  Whole shape
                </button>
              </div>

              <button
                type="button"
                onClick={() => handleCycleVertex(-1)}
                aria-label="Previous vertex"
                className={ACTION_BTN_CLASS}
              >
                <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Previous vertex</span>
              </button>

              <button
                type="button"
                onClick={() => handleCycleVertex(1)}
                aria-label="Next vertex"
                className={ACTION_BTN_CLASS}
              >
                <span>Next vertex</span>
                <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Row 2: Cardinal Nudge Buttons + Step Size + Move to Reticle */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div role="group" aria-label="Nudge direction" className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleNudge('north')}
                aria-label="Nudge north"
                className={cn('min-h-[44px] min-w-[44px]', NUDGE_BTN_CLASS)}
              >
                <ArrowUp className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleNudge('south')}
                aria-label="Nudge south"
                className={cn('min-h-[44px] min-w-[44px]', NUDGE_BTN_CLASS)}
              >
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleNudge('west')}
                aria-label="Nudge west"
                className={cn('min-h-[44px] min-w-[44px]', NUDGE_BTN_CLASS)}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleNudge('east')}
                aria-label="Nudge east"
                className={cn('min-h-[44px] min-w-[44px]', NUDGE_BTN_CLASS)}
              >
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Selectable step size */}
            <div
              role="group"
              aria-label="Nudge step size"
              className="inline-flex items-center gap-1 rounded-xl border border-border-default bg-muted/60 p-0.5"
            >
              {NUDGE_STEP_METERS_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={stepMeters === option}
                  onClick={() => {
                    setStepMeters(option);
                    queueAnnouncement(`Nudge step size set to ${option} meters.`);
                  }}
                  className={cn(
                    'min-h-[44px] min-w-[44px] rounded-lg px-2 font-mono text-xs font-semibold tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    stepMeters === option
                      ? 'bg-primary-600 text-surface-50 shadow-xs'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  {option}m
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleMoveToReticle}
              className={cn(
                ACTION_BTN_CLASS,
                'border-primary-500/50 bg-primary-500/10 text-primary-600 dark:text-primary-400 hover:bg-primary-500/20',
              )}
            >
              <Move className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Move to reticle</span>
            </button>
          </div>
        </div>
      )}

      {/* Polite debounced status live region matching MapCameraPadPanel */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>
    </div>
  );
};
