/**
 * ============================================================
 * FILE: src/hooks/useAutoSaveProjectMap.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
  const lastSavedStateRef = useRef<MapState | null>(null);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      if (activeProject?.mapState) {
        lastSavedStateRef.current = activeProject.mapState as unknown as MapState;
      }
      return;
    }

    if (activeProject && debouncedMapState) {
      const s1 = lastSavedStateRef.current || (activeProject.mapState as unknown as MapState);
      const s2 = debouncedMapState;
      
      if (!s1) {
        // Initial baseline capture without triggering write unless user actually moves
        lastSavedStateRef.current = s2;
        return;
      }

      const zoomDiff = Math.abs((s1?.zoom || 0) - (s2.zoom || 0));
      const pitchDiff = Math.abs((s1?.pitch || 0) - (s2.pitch || 0));
      const bearingDiff = Math.abs((s1?.bearing || 0) - (s2.bearing || 0));
      const mapTypeDiff = s1?.mapType !== s2.mapType;
      const is3DDiff = s1?.is3D !== s2.is3D;
      const latDiff = Math.abs((s1?.center?.lat || 0) - (s2.center?.lat || 0));
      const lngDiff = Math.abs((s1?.center?.lng || 0) - (s2.center?.lng || 0));

      const isChanged = 
        zoomDiff > 0.2 ||
        pitchDiff > 2.0 ||
        bearingDiff > 2.0 ||
        mapTypeDiff ||
        is3DDiff ||
        latDiff > 0.0005 ||
        lngDiff > 0.0005;

      if (isChanged && activeProject.id && !activeProject.id.startsWith('proj-default-') && activeProject.id !== 'default-workspace') {
        lastSavedStateRef.current = s2;
        updateProject(activeProject.id, {
          mapState: debouncedMapState as any
        }).catch(err => console.warn("[AutoSave] Map state auto-save note:", err?.message || err));
      }
    }
  }, [debouncedMapState, activeProject?.id, updateProject]);
}
