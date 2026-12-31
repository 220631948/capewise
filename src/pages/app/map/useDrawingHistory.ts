/**
 * ============================================================
 * FILE: src/pages/app/map/useDrawingHistory.ts
 * PURPOSE:
 *   Bounded undo/redo command stack for vector drawing authoring on /app/map.
 *   Tracks creation, geometry updates, and title/style property updates up to
 *   50 entries without coupling MapboxDraw or Firestore calls into the stack.
 *
 * RESPONSIBILITIES:
 *   - Maintain past and future command stacks capped at 50 entries
 *   - Provide pure stack transition helpers for deterministic unit testing
 *   - Clone geometry/style snapshots defensively to prevent in-place mutation
 *   - Provide a pure EPSG:4326 coordinate offset helper for drawing duplication
 *   - Expose record, undo, redo, canUndo, canRedo, and clear via useDrawingHistory
 *
 * ARCHITECTURE ROLE:
 *   Focused state hook consumed by MapPage.tsx alongside useDrawSession and
 *   useDrawingAuthoring. MapPage owns Firestore persistence and MapboxDraw sync.
 *
 * KEY ELEMENTS:
 *   - MAX_DRAWING_HISTORY_ENTRIES (50)
 *   - DrawingHistoryEntry, DrawingSnapshot, DrawingGeometrySnapshot, DrawingPropsSnapshot
 *   - pushDrawingHistoryEntry, undoDrawingHistory, redoDrawingHistory, clearDrawingHistory
 *   - cloneDrawingValue, offsetDrawingGeometry
 *   - useDrawingHistory()
 *
 * DEPENDENCIES:
 *   - react (useState, useRef, useCallback)
 *   - @/hooks/useDrawings (Drawing, DrawingStyle)
 *
 * DATA FLOW:
 *   Input: DrawingHistoryEntry records pushed before/after drawing mutations.
 *   Output: Bounded undo/redo stack state and popped entries for replay.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created bounded 50-step drawing undo/redo history hook and pure helpers.
 *
 * AI AGENT NOTES:
 *   - Keep projectId typed as `string | null` (never optional) per require-explicit-null-for-ids.
 *   - Do not import MapboxDraw or Firestore here; keep this module pure and unit-testable.
 * ============================================================
 */

import { useState, useRef, useCallback } from 'react';
import type { Drawing, DrawingStyle } from '@/hooks/useDrawings';

export const MAX_DRAWING_HISTORY_ENTRIES = 50;

export interface DrawingSnapshot {
  id: string;
  title: string;
  geometryType: Drawing['geometryType'];
  geometry: GeoJSON.Geometry;
  style: DrawingStyle;
  privacy: Drawing['privacy'];
  sourceRefs: string[];
  projectId: string | null;
  parcelId: string | null;
  imageUrl: string | null;
}

export interface DrawingGeometrySnapshot {
  geometryType: Drawing['geometryType'];
  geometry: GeoJSON.Geometry;
}

export interface DrawingPropsSnapshot {
  title: string;
  style: DrawingStyle;
  projectId: string | null;
  imageUrl: string | null;
}

export type DrawingHistoryEntry =
  | {
      type: 'create';
      drawing: DrawingSnapshot;
    }
  | {
      type: 'geometry';
      drawingId: string;
      before: DrawingGeometrySnapshot;
      after: DrawingGeometrySnapshot;
    }
  | {
      type: 'props';
      drawingId: string;
      before: DrawingPropsSnapshot;
      after: DrawingPropsSnapshot;
    };

export interface DrawingHistoryState {
  past: DrawingHistoryEntry[];
  future: DrawingHistoryEntry[];
}

export function cloneDrawingValue<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fallback to JSON clone for plain GeoJSON/style objects
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createEmptyDrawingHistoryState(): DrawingHistoryState {
  return { past: [], future: [] };
}

export function pushDrawingHistoryEntry(
  state: DrawingHistoryState,
  entry: DrawingHistoryEntry,
  maxEntries: number = MAX_DRAWING_HISTORY_ENTRIES,
): DrawingHistoryState {
  const limit = Math.max(1, maxEntries);
  const nextPast = [...state.past, cloneDrawingValue(entry)];
  const trimmedPast =
    nextPast.length > limit ? nextPast.slice(nextPast.length - limit) : nextPast;
  return {
    past: trimmedPast,
    future: [],
  };
}

export function undoDrawingHistory(
  state: DrawingHistoryState,
): { state: DrawingHistoryState; entry: DrawingHistoryEntry | null } {
  if (state.past.length === 0) {
    return { state, entry: null };
  }
  const entry = state.past[state.past.length - 1];
  return {
    state: {
      past: state.past.slice(0, -1),
      future: [...state.future, entry],
    },
    entry,
  };
}

export function redoDrawingHistory(
  state: DrawingHistoryState,
  maxEntries: number = MAX_DRAWING_HISTORY_ENTRIES,
): { state: DrawingHistoryState; entry: DrawingHistoryEntry | null } {
  if (state.future.length === 0) {
    return { state, entry: null };
  }
  const limit = Math.max(1, maxEntries);
  const entry = state.future[state.future.length - 1];
  const nextPast = [...state.past, entry];
  const trimmedPast =
    nextPast.length > limit ? nextPast.slice(nextPast.length - limit) : nextPast;
  return {
    state: {
      past: trimmedPast,
      future: state.future.slice(0, -1),
    },
    entry,
  };
}

export function clearDrawingHistory(): DrawingHistoryState {
  return createEmptyDrawingHistoryState();
}

function offsetCoordinates(coords: unknown, lngDelta: number, latDelta: number): unknown {
  if (!Array.isArray(coords)) return coords;
  if (
    coords.length >= 2 &&
    typeof coords[0] === 'number' &&
    typeof coords[1] === 'number'
  ) {
    const nextLng = Math.max(-180, Math.min(180, coords[0] + lngDelta));
    const nextLat = Math.max(-90, Math.min(90, coords[1] + latDelta));
    return [nextLng, nextLat, ...coords.slice(2)];
  }
  return coords.map((item) => offsetCoordinates(item, lngDelta, latDelta));
}

export function offsetDrawingGeometry<T extends GeoJSON.Geometry>(
  geometry: T,
  lngDelta: number = 0.00015,
  latDelta: number = -0.00015,
): T {
  if (!geometry || typeof geometry !== 'object') {
    return geometry;
  }
  const cloned = cloneDrawingValue(geometry) as T & { coordinates?: unknown };
  if (Array.isArray(cloned.coordinates)) {
    cloned.coordinates = offsetCoordinates(cloned.coordinates, lngDelta, latDelta);
  }
  return cloned;
}

export function useDrawingHistory(maxEntries: number = MAX_DRAWING_HISTORY_ENTRIES) {
  const [history, setHistory] = useState<DrawingHistoryState>(createEmptyDrawingHistoryState);
  const historyRef = useRef<DrawingHistoryState>(history);

  const record = useCallback(
    (entry: DrawingHistoryEntry) => {
      const next = pushDrawingHistoryEntry(historyRef.current, entry, maxEntries);
      historyRef.current = next;
      setHistory(next);
    },
    [maxEntries],
  );

  const undo = useCallback((): DrawingHistoryEntry | null => {
    const { state: next, entry } = undoDrawingHistory(historyRef.current);
    if (!entry) return null;
    historyRef.current = next;
    setHistory(next);
    return entry;
  }, []);

  const redo = useCallback((): DrawingHistoryEntry | null => {
    const { state: next, entry } = redoDrawingHistory(historyRef.current, maxEntries);
    if (!entry) return null;
    historyRef.current = next;
    setHistory(next);
    return entry;
  }, [maxEntries]);

  const clear = useCallback(() => {
    const next = clearDrawingHistory();
    historyRef.current = next;
    setHistory(next);
  }, []);

  return {
    record,
    undo,
    redo,
    clear,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  };
}
