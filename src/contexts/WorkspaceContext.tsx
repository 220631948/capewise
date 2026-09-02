/**
 * ============================================================
 * FILE: src/contexts/WorkspaceContext.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's contexts layer, contributing to overall system architecture.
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
 * FILE: src/contexts/WorkspaceContext.tsx
 * PURPOSE:
 *   Manages the active project and tenant for the workspace. Auto-
 *   creates a default project when none exists, persists the active
 *   project/tenant ids to localStorage, seeds the database on mount,
 *   and provides GeoJSON export of drawings, annotations and selected
 *   parcels.
 *
 * RESPONSIBILITIES:
 *   - Track activeProject / activeTenantId state
 *   - Ensure a default project exists for signed-in users (via useProjects)
 *   - Export project content as downloadable GeoJSON
 *   - Respect auth readiness (guards via useProjects waitForAuthToBeReady)
 *
 * ARCHITECTURE ROLE:
 *   Global provider bridging project selection and project data
 *   export across the workspace pages.
 *
 * KEY ELEMENTS:
 *   - WorkspaceProvider, useWorkspace
 *   - exportProjectGeoJSON, setActiveProjectId
 *
 * DEPENDENCIES:
 *   - @/hooks/useProjects (useProjects, SavedProject) — now auth-guarded
 *   - ./AuthContext (useAuth), @/utils/dataSeeding (checkAndSeedDatabase)
 *
 * DATA FLOW:
 *   Input:
 *     children: ReactNode
 *   Output:
 *     WorkspaceContext value; GeoJSON download via data: URI
 *
 * CHANGE NOTES:
 *   - ensureWorkspace respects auth readiness via useProjects (no direct wait needed)
 *   - Guarded by !user and projectsLoading to avoid premature default creation
 *
 * AI AGENT NOTES:
 *   - Do not add direct waitForAuthToBeReady here; useProjects already gates queries
 *   - ensureWorkspace try/catch must remain to handle transient permission errors
 * ============================================================
 */
import React, { createContext, useContext, useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useProjects, SavedProject } from '@/hooks/useProjects';
import { useAuth } from './AuthContext';
import { checkAndSeedDatabase } from '@/utils/dataSeeding';

interface WorkspaceContextType {
  activeProject: SavedProject | null;
  setActiveProjectId: (id: string) => void;
  isLoading: boolean;
  exportProjectGeoJSON: (drawings: any[], annotations: any[], selectedParcels: any[]) => void;
  activeTenantId: string | null;
  setActiveTenantId: (id: string) => void;
  updateProject: (id: string, updates: Partial<SavedProject>) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextType | undefined>(undefined);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { projects, isLoading: projectsLoading, createProject, updateProject } = useProjects();
  const initAttemptedRef = useRef(false);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => {
    return localStorage.getItem('workspace_active_project_id');
  });
  
  const [activeTenantId, setActiveTenantIdState] = useState<string | null>(() => {
    return localStorage.getItem('workspace_active_tenant_id');
  });

  const setActiveTenantId = useCallback((id: string) => {
    setActiveTenantIdState(id);
    localStorage.setItem('workspace_active_tenant_id', id);
  }, []);

  useEffect(() => {
    if (user && (user as any).tenantId && !activeTenantId) {
      setActiveTenantId((user as any).tenantId);
    }
  }, [user, activeTenantId, setActiveTenantId]);

  useEffect(() => {
    checkAndSeedDatabase();
  }, []);

  // Reset init guard on user change
  useEffect(() => {
    initAttemptedRef.current = false;
  }, [user?.uid]);

  // Select active project or assign default local workspace
  useEffect(() => {
    if (!user || projectsLoading) return;

    if (projects.length === 0) {
      const storedId = localStorage.getItem('workspace_active_project_id') || 'proj-default-workspace';
      setActiveProjectId(storedId);
    } else {
      const currentStillExists = activeProjectId && projects.some(p => p.id === activeProjectId);
      if (!currentStillExists) {
        const firstId = projects[0].id;
        setActiveProjectId(firstId);
        localStorage.setItem('workspace_active_project_id', firstId);
      }
    }
  }, [user, projectsLoading, projects, activeProjectId]);

  const defaultFallbackProject: SavedProject = useMemo(() => ({
    id: activeProjectId || 'proj-default-workspace',
    ownerUid: user?.uid || 'anonymous',
    tenantId: (user as any)?.tenantId || 'tenant_companya',
    title: 'Default Workspace',
    description: 'Workspace',
    privacy: 'private',
    status: 'active',
    tags: [],
    linkedSavedMapIds: [],
    bookmarkIds: [],
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
  }), [activeProjectId, user]);

  const activeProject = useMemo(() => {
    if (!activeProjectId) return defaultFallbackProject;
    return projects.find(p => p.id === activeProjectId) || defaultFallbackProject;
  }, [activeProjectId, projects, defaultFallbackProject]);

  const handleSetActive = useCallback((id: string) => {
    setActiveProjectId(id);
    localStorage.setItem('workspace_active_project_id', id);
  }, []);

  const exportProjectGeoJSON = useCallback((drawings: any[], annotations: any[], selectedParcels: any[]) => {
    const features: any[] = [];

    // Add drawings
    if (Array.isArray(drawings)) {
      drawings.forEach(d => {
        if (d && d.geometry) {
          try {
            features.push({
              type: "Feature",
              id: d.id,
              geometry: typeof d.geometry === 'string' ? JSON.parse(d.geometry) : d.geometry,
              properties: {
                id: d.id,
                layerType: "drawing",
                title: d.title || "Drawing",
                geometryType: d.geometryType,
                privacy: d.privacy || "private",
                style: d.style || {},
                projectId: d.projectId,
                sourceRefs: d.sourceRefs || [],
                createdAt: d.createdAt,
                updatedAt: d.updatedAt
              }
            });
          } catch (e) {
            console.error("Failed to parse drawing geometry for export:", e);
          }
        }
      });
    }

    // Add annotations
    if (Array.isArray(annotations)) {
      annotations.forEach(a => {
        if (a && a.geometry) {
          try {
            features.push({
              type: "Feature",
              id: a.id,
              geometry: typeof a.geometry === 'string' ? JSON.parse(a.geometry) : a.geometry,
              properties: {
                id: a.id,
                layerType: "annotation",
                title: a.title || "Annotation",
                body: a.body || "",
                targetType: a.targetType,
                targetId: a.targetId,
                imageUrl: a.imageUrl,
                projectId: a.projectId,
                sourceRefs: a.sourceRefs || [],
                createdAt: a.createdAt,
                updatedAt: a.updatedAt
              }
            });
          } catch (e) {
            console.error("Failed to parse annotation geometry for export:", e);
          }
        }
      });
    }

    // Add selected parcels
    if (Array.isArray(selectedParcels)) {
      selectedParcels.forEach((p, idx) => {
        if (p && p.geometry) {
          try {
            features.push({
              type: "Feature",
              id: p.id || `parcel_${idx}`,
              geometry: typeof p.geometry === 'string' ? JSON.parse(p.geometry) : p.geometry,
              properties: {
                id: p.id || `parcel_${idx}`,
                layerType: "parcel",
                title: p.address || p.title || `Parcel ${p.id || idx}`,
                suburb: p.suburb || p.properties?.SUBURB || "",
                zoning: p.zoning || p.properties?.ZONING || "",
                erfNo: p.erfNo || p.properties?.ERF_NO || "",
                officialValue: p.officialValue || p.properties?.OFC_VAL || p.properties?.OFFICIAL_VALUE || 0,
                deedNo: p.deedNo || p.properties?.LU_DEED_NO || "",
                properties: p.properties || {}
              }
            });
          } catch (e) {
            console.error("Failed to parse parcel geometry for export:", e);
          }
        }
      });
    }

    const geojson = {
      type: "FeatureCollection",
      name: activeProject ? `${activeProject.title} Export` : "CapeWise Project Export",
      metadata: {
        exportTime: new Date().toISOString(),
        projectId: activeProject?.id || null,
        projectName: activeProject?.title || null
      },
      features
    };

    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(geojson, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute("href", dataStr);
    const filename = `${activeProject ? activeProject.title.toLowerCase().replace(/\s+/g, '_') : 'project'}_data_export.geojson`;
    downloadAnchor.setAttribute("download", filename);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  }, [activeProject]);

  const value = useMemo(() => ({
    activeProject,
    setActiveProjectId: handleSetActive,
    isLoading: projectsLoading,
    exportProjectGeoJSON,
    activeTenantId,
    setActiveTenantId,
    updateProject
  }), [activeProject, handleSetActive, projectsLoading, exportProjectGeoJSON, activeTenantId, setActiveTenantId, updateProject]);

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (context === undefined) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return context;
}
