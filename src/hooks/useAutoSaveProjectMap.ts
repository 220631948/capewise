/**
 * ============================================================
 * FILE: src/hooks/useAutoSaveProjectMap.ts
 * PURPOSE:
 *   Automatically persists the active map viewport (center, zoom, pitch,
 *   bearing, map type, 3D flag) to the active project in Firestore.
 *   Debounces writes by 2 seconds and applies change thresholds to avoid
 *   redundant saves while the map moves.
 *
 * RESPONSIBILITIES:
 *   - Debounce incoming map state changes
 *   - Detect meaningful viewport differences vs. the persisted project state
 *   - Persist via WorkspaceContext.updateProject when changed
 *
 * ARCHITECTURE ROLE:
 *   Viewport-state persistence layer that keeps active project mapState in sync
 *   with the live map, aligned with the CapeWise map-state persistence contract.
 *
 * KEY ELEMENTS:
 *   - MapState interface
 *   - useAutoSaveProjectMap(currentMapState)
 *
 * DEPENDENCIES:
 *   - react (useEffect, useRef)
 *   - use-debounce (useDebounce)
 *   - @/contexts/WorkspaceContext (activeProject, updateProject)
 *
 * DATA FLOW:
 *   Input:
 *     currentMapState: MapState from the map component
 *   Output:
 *     updateProject(activeProject.id, { mapState }) after debounce + diff
 *
 * CHANGE NOTES:
 *   - Skips the first render to avoid overwriting restored state
 *   - Debug logging is emitted on every change check
 *
 * AI AGENT NOTES:
 *   - mapState is written via a cast (as any); keep shape aligned with MapState.
 * ============================================================
 */
import { useEffect, useRef } from 'react';
import { useDebounce } from 'use-debounce';
import { useWorkspace } from '@/contexts/WorkspaceContext';

export interface MapState {
  center: { lat: number; lng: number };
  zoom: number;
  pitch: number;
  bearing: number;
  mapType: string;
  is3D: boolean;
}

export function useAutoSaveProjectMap(currentMapState: MapState) {
  const { activeProject, updateProject } = useWorkspace();
  const [debouncedMapState] = useDebounce(currentMapState, 2000); // 2-second debounce
  const isFirstRender = useRef(true);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    if (activeProject && debouncedMapState) {
      const s1 = activeProject.mapState;
      const s2 = debouncedMapState;
      
      const zoomDiff = Math.abs((s1?.zoom || 0) - (s2.zoom || 0));
      const pitchDiff = Math.abs((s1?.pitch || 0) - (s2.pitch || 0));
      const bearingDiff = Math.abs((s1?.bearing || 0) - (s2.bearing || 0));
      const mapTypeDiff = s1?.mapType !== s2.mapType;
      const is3DDiff = s1?.is3D !== s2.is3D;
      const latDiff = Math.abs((s1?.center?.lat || 0) - (s2.center?.lat || 0));
      const lngDiff = Math.abs((s1?.center?.lng || 0) - (s2.center?.lng || 0));

      const isChanged = !s1 || 
        zoomDiff > 0.1 ||
        pitchDiff > 1.0 ||
        bearingDiff > 1.0 ||
        mapTypeDiff ||
        is3DDiff ||
        latDiff > 0.0001 ||
        lngDiff > 0.0001;

      console.log("[useAutoSaveProjectMap] check:", {
        isChanged,
        hasSavedState: !!s1,
        zoomDiff,
        pitchDiff,
        bearingDiff,
        mapTypeDiff,
        is3DDiff,
        latDiff,
        lngDiff,
        savedState: s1,
        debouncedState: s2
      });

      if (isChanged) {
        updateProject(activeProject.id, {
          mapState: debouncedMapState as any
        }).catch(err => console.error("Auto-save map state failed:", err));
      }
    }
  }, [debouncedMapState, activeProject, updateProject]);
}
