/**
 * ============================================================
 * FILE: src/contexts/WorkspaceContext.tsx
 * PURPOSE:
 *   Manages the active project and tenant for the workspace. Auto-
 *   creates a default project when none exists, persists the active
 *   project/tenant ids to localStorage, and provides GeoJSON export
 *   of drawings, annotations and selected parcels.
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
 *   - ./AuthContext (useAuth)
 *
 * DATA FLOW:
 *   Input:
 *     children: ReactNode
 *   Output:
 *     WorkspaceContext value; GeoJSON download via data: URI
 *
 * CHANGE NOTES:
 *   - ensureWorkspace respects auth readiness via useProjects (no direct wait needed)
 *   - 2026-10-18 (S2-001): defaultFallbackProject no longer fabricates tenant_companya for claim-less users; tenantId stays undefined until a real tenant resolves.
 *   - Guarded by !user and projectsLoading to avoid premature default creation
 *   - 2026-09-04: Added equality guards to setActiveProjectId to prevent re-render cascades.
 *   - 2026-09-27: REMOVED the unauthenticated mount-time bootstrap seed call
 *     (checkAndSeedDatabase). Every anonymous page load used to POST to
 *     /api/auth/seed-if-empty, which provisionally minted super_admin accounts
 *     on an empty users collection. Bootstrap is now operator-only and gated
 *     server-side by ALLOW_DEV_SEED.
 *
 * AI AGENT NOTES:
 *   - Do not add direct waitForAuthToBeReady here; useProjects already gates queries
 *   - ensureWorkspace try/catch must remain to handle transient permission errors
 *   - Never reintroduce an anonymous client-side bootstrap/seed POST. Account
 *     provisioning is a server-side, explicitly gated operator action.
 * ============================================================
 */
import React, { createContext, useContext, useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useProjects, SavedProject } from '@/hooks/useProjects';
import { useAuth } from './AuthContext';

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

  // Reset init guard on user change
  useEffect(() => {
    initAttemptedRef.current = false;
  }, [user?.uid]);

  // Select active project or assign default local workspace
  useEffect(() => {
    if (!user || projectsLoading) return;

    const storedId = localStorage.getItem('workspace_active_project_id');

    if (projects.length === 0) {
      // No projects returned (empty or first load). Respect any stored choice;
      // fall back to the default local workspace id.
      const target = storedId || 'proj-default-workspace';
      if (activeProjectId !== target) {
        setActiveProjectId(target);
        localStorage.setItem('workspace_active_project_id', target);
      }
    } else if (!storedId) {
      // No preference stored: auto-select the most recent project in the
      // bounded window. Requires the saved_projects composite index.
      const firstId = projects[0].id;
      if (activeProjectId !== firstId) {
        setActiveProjectId(firstId);
        localStorage.setItem('workspace_active_project_id', firstId);
      }
    }
    // A stored id exists but the project fell out of the bounded (<=50) list:
    // do not silently switch or overwrite localStorage. Honor the user's choice;
    // ProjectsPage renders an honest empty/truncated state instead.
  }, [user?.uid, projectsLoading, projects, activeProjectId]);

  const defaultFallbackProject: SavedProject = useMemo(() => ({
    id: activeProjectId || 'proj-default-workspace',
    ownerUid: user?.uid || 'anonymous',
    tenantId: (user as any)?.tenantId,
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
