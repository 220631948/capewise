import React, { createContext, useContext, useEffect, useState } from 'react';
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
  const { projects, isLoading: projectsLoading, createProject, fetchProjects, updateProject } = useProjects();
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => {
    return localStorage.getItem('workspace_active_project_id');
  });
  
  const [activeTenantId, setActiveTenantIdState] = useState<string | null>(() => {
    return localStorage.getItem('workspace_active_tenant_id');
  });

  const setActiveTenantId = (id: string) => {
    setActiveTenantIdState(id);
    localStorage.setItem('workspace_active_tenant_id', id);
    // Whenever tenant switches, we should ideally refetch things.
    // That can be handled by listeners that depend on activeTenantId
  };

  useEffect(() => {
    if (user && (user as any).tenantId && !activeTenantId) {
      setActiveTenantId((user as any).tenantId);
    }
  }, [user, activeTenantId]);

  useEffect(() => {
    checkAndSeedDatabase();
  }, []);

  // Automatically create a default project if none exists, or select the first one
  useEffect(() => {
    if (!user || projectsLoading) return;

    const ensureWorkspace = async () => {
      try {
        if (projects.length === 0) {
          // Create default project
          const newId = await createProject('Default Workspace', 'Auto-generated workspace');
          if (newId) {
             setActiveProjectId(newId);
             localStorage.setItem('workspace_active_project_id', newId);
          }
        } else {
          // If there are projects but the active one doesn't exist in the list anymore
          const currentStillExists = activeProjectId && projects.some(p => p.id === activeProjectId);
          if (!currentStillExists) {
            const firstId = projects[0].id;
            setActiveProjectId(firstId);
            localStorage.setItem('workspace_active_project_id', firstId);
          }
        }
      } catch (err) {
         console.warn('[WorkspaceContext] ensureWorkspace error:', err);
      }
    };

    ensureWorkspace();
  }, [user, projectsLoading, projects, createProject, activeProjectId]);

  const activeProject = activeProjectId ? projects.find(p => p.id === activeProjectId) || null : null;

  const handleSetActive = (id: string) => {
    setActiveProjectId(id);
    localStorage.setItem('workspace_active_project_id', id);
  };

  const exportProjectGeoJSON = (drawings: any[], annotations: any[], selectedParcels: any[]) => {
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
  };

  return (
    <WorkspaceContext.Provider value={{ 
      activeProject, 
      setActiveProjectId: handleSetActive, 
      isLoading: projectsLoading,
      exportProjectGeoJSON,
      activeTenantId,
      setActiveTenantId,
      updateProject
    }}>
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
