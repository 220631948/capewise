import { useEffect, useRef } from 'react';
import { useDebounce } from 'use-debounce';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useProjects } from '@/hooks/useProjects';

export interface MapState {
  center: { lat: number; lng: number };
  zoom: number;
  pitch: number;
  bearing: number;
  mapType: string;
  is3D: boolean;
}

export function useAutoSaveProjectMap(currentMapState: MapState) {
  const { activeProject } = useWorkspace();
  const { updateProject } = useProjects();
  const [debouncedMapState] = useDebounce(currentMapState, 2000); // 2-second debounce
  const isFirstRender = useRef(true);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    if (activeProject && debouncedMapState) {
      updateProject(activeProject.id, {
        mapState: debouncedMapState as any
      }).catch(err => console.error("Auto-save map state failed:", err));
    }
  }, [debouncedMapState, activeProject, updateProject]);
}
