/**
 * ============================================================
 * FILE: src/hooks/useProjects.ts
 * PURPOSE:
 *   Manages saved analysis projects persisted in the Firestore `saved_projects`
 *   collection, scoped to the user's tenant.
 *   Provides fetch, create, update, delete, and saved-map link/unlink operations.
 *
 * RESPONSIBILITIES:
 *   - Fetch tenant-scoped projects (with retry)
 *   - Create, update, archive/delete projects
 *   - Link and unlink saved maps to projects
 *   - Awaits auth readiness before querying (defense-in-depth with safeFirestore)
 *
 * ARCHITECTURE ROLE:
 *   Project workspace data-access hook feeding the WorkspaceContext.
 *
 * KEY ELEMENTS:
 *   - SavedProject interface
 *   - useProjects()
 *   - fetchProjects / createProject / updateProject / deleteProject
 *   - linkSavedMap / unlinkSavedMap
 *
 * DEPENDENCIES:
 *   - @/lib/firebaseLazy (lazy firebase/firestore + safeFirestore loaders)
 *   - @/contexts/AuthContext
 *   - @/lib/firestoreRetry (withFirestoreRetry)
 *   - @/lib/firestoreUtils (compareByUpdatedAtDesc)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user tenant context
 *   Output:
 *     projects list; writes to the `saved_projects` collection
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added optional conveyancingRegister (title deeds, servitudes,
 *     MPBL s42(g) restrictive clauses, and MPBL s137 clearance milestones) to
 *     SavedProject and tenant-scoped updateConveyancingRegister persistence.
 *   - 2026-12-26: updateProject now rethrows Firestore write failures so callers
 *     can confirm persistence before reporting success; added optional linkedParcel
 *     model to SavedProject along with linkProjectParcel and unlinkProjectParcel
 *     helpers; updated unlinkSavedMap to persist directly via updateDoc and
 *     propagate write errors.
 *   - 2026-11-12: fetchProjects now adds orderBy('updatedAt','desc') and limit(50) to bound Firestore reads; client-side dedupe + sort retained. Requires firestore.indexes.json composite index on saved_projects(tenantId ASC, updatedAt DESC).
 *   - Projects sort by updatedAt descending
 *   - A project can carry a serialized mapState for restoring viewports
 *   - Added waitForAuthToBeReady guard before all queries/mutations to ensure tenantId hydrated
 *   - 2026-09-04: Silenced permission warning spam for dev users and stabilized useCallback deps.
 *
 * AI AGENT NOTES:
 *   - WorkspaceContext may wrap or complement this hook for active-project state.
 *   - waitForAuthToBeReady is double-guard (safeFirestore also guards) for tenantId freshness
 * ============================================================
 */
import { useState, useCallback, useEffect } from 'react';
import { loadFirebaseModule, loadFirestore, loadSafeFirestore } from '@/lib/firebaseLazy';
import { useAuth } from '@/contexts/AuthContext';
import { withFirestoreRetry } from '@/lib/firestoreRetry';
import { compareByUpdatedAtDesc } from '@/lib/firestoreUtils';
import type { StatutoryParcelSource } from '@/types/statutoryDossier';
import type { ConveyancingRegister } from '@/types/conveyancing';

export interface LinkedProjectParcel {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  source: StatutoryParcelSource;
  linkedAt: string;
}

export interface SavedProject {
  id: string;
  ownerUid: string;
  tenantId?: string;
  title: string;
  description: string;
  privacy: 'private' | 'shared' | 'public';
  status: 'active' | 'archived';
  tags: string[];
  pinnedMapId?: string;
  linkedSavedMapIds: string[];
  linkedParcel?: LinkedProjectParcel | null;
  conveyancingRegister?: ConveyancingRegister | null;
  bookmarkIds: string[];
  sourceRefs: string[];
  mapState?: any;
  createdAt: any;
  updatedAt: any;
}

export interface UseProjectsReturn {
  projects: SavedProject[];
  isLoading: boolean;
  error: string | null;
  fetchProjects: (isMounted?: boolean) => Promise<void>;
  createProject: (title: string, description?: string) => Promise<string>;
  updateProject: (id: string, updates: Partial<SavedProject>) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  linkSavedMap: (projectId: string, mapId: string) => Promise<void>;
  unlinkSavedMap: (projectId: string, mapId: string) => Promise<void>;
  linkProjectParcel: (
    projectId: string,
    parcel: Omit<LinkedProjectParcel, 'linkedAt'> & { linkedAt?: string }
  ) => Promise<LinkedProjectParcel>;
  unlinkProjectParcel: (projectId: string) => Promise<void>;
  updateConveyancingRegister?: (
    projectId: string,
    register: ConveyancingRegister
  ) => Promise<ConveyancingRegister>;
}

export function useProjects(): UseProjectsReturn {
  const { user } = useAuth();
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchProjects = useCallback(async (isMounted = true) => {
    if (!user) return;
    const [{ db }, { collection, query, where, orderBy, limit }, { getDocs, waitForAuthToBeReady }] = await Promise.all([
      loadFirebaseModule(),
      loadFirestore(),
      loadSafeFirestore(),
    ]);
    await waitForAuthToBeReady();
    if (isMounted) {
      setIsLoading(true);
      setError(null);
    }
    try {
      const q = query(
        collection(db, 'saved_projects'),
        where('tenantId', '==', (user as any).tenantId || user.uid),
        orderBy('updatedAt', 'desc'),
        limit(50)
      );
      const snap = await withFirestoreRetry(() => getDocs(q));
      const data = snap.docs.map(d => ({ id: d.id, ...d.data() } as SavedProject));
      // Deduplicate by document id as a safety net against duplicate Firestore rows
      const deduped = Array.from(
        new Map(data.map(p => [p.id, p])).values()
      );
      deduped.sort(compareByUpdatedAtDesc);
      if (isMounted) {
        // Must be `deduped`, not `data`: this array is deduped by document id AND
        // sorted by updatedAt (desc) above. Setting `data` discarded both, leaving
        // the sort/no-op safety net documented at :92 as dead code and making list
        // order whatever Firestore returned.
        setProjects(deduped);
      }
    } catch (err: any) {
      if (!err?.message?.includes('permissions') && err?.code !== 'permission-denied') {
        console.warn('Projects load error (handled gracefully):', err);
      }
      if (isMounted) {
        setError(err.message || 'Failed to load projects.');
      }
    } finally {
      if (isMounted) {
        setIsLoading(false);
      }
    }
  }, [user]);

  useEffect(() => {
    let mounted = true;
    if (!user) {
      setProjects([]);
      setIsLoading(false);
      setError(null);
    } else {
      fetchProjects(mounted);
    }
    return () => {
      mounted = false;
    };
  }, [user, fetchProjects]);

  const createProject = useCallback(async (title: string, description: string = '') => {
    if (!user) throw new Error("Must be logged in.");
    const [{ db }, { doc, serverTimestamp }, { setDoc, waitForAuthToBeReady }] = await Promise.all([
      loadFirebaseModule(),
      loadFirestore(),
      loadSafeFirestore(),
    ]);
    await waitForAuthToBeReady();
    const id = crypto.randomUUID();
    const newProject: SavedProject = {
      id,
      ownerUid: user.uid,
      tenantId: (user as any).tenantId || user.uid,
      title,
      description,
      privacy: 'private',
      status: 'active',
      tags: [],
      linkedSavedMapIds: [],
      bookmarkIds: [],
      sourceRefs: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    
    await setDoc(doc(db, 'saved_projects', id), newProject);
    await fetchProjects();
    return id;
  }, [user, fetchProjects]);

  const updateProject = useCallback(async (id: string, updates: Partial<SavedProject>) => {
    if (!user || !id || id.startsWith('proj-default-') || id === 'default-workspace') return;
    const [{ db }, { doc, serverTimestamp }, { updateDoc, waitForAuthToBeReady }] = await Promise.all([
      loadFirebaseModule(),
      loadFirestore(),
      loadSafeFirestore(),
    ]);
    await waitForAuthToBeReady();
    try {
      await updateDoc(doc(db, 'saved_projects', id), {
        ...updates,
        updatedAt: serverTimestamp()
      });
      await fetchProjects();
    } catch (err: any) {
      console.warn(`[useProjects] updateProject failed for id ${id}:`, err?.message || err);
      throw err;
    }
  }, [user, fetchProjects]);

  const deleteProject = useCallback(async (id: string) => {
    if (!user) return;
    const [{ db }, { doc }, { deleteDoc, waitForAuthToBeReady }] = await Promise.all([
      loadFirebaseModule(),
      loadFirestore(),
      loadSafeFirestore(),
    ]);
    await waitForAuthToBeReady();
    await deleteDoc(doc(db, 'saved_projects', id));
    await fetchProjects();
  }, [user, fetchProjects]);

  const linkSavedMap = useCallback(async (projectId: string, mapId: string) => {
      if (!user) return;
      const { waitForAuthToBeReady } = await loadSafeFirestore();
      await waitForAuthToBeReady();
      const project = projects.find(p => p.id === projectId);
     if (project && !project.linkedSavedMapIds.includes(mapId)) {
        await updateProject(projectId, { linkedSavedMapIds: [...project.linkedSavedMapIds, mapId]});
     }
  }, [user, projects, updateProject]);

  const unlinkSavedMap = useCallback(async (projectId: string, mapId: string) => {
    if (!user) throw new Error('Must be logged in.');
    if (!projectId || projectId.startsWith('proj-default-') || projectId === 'default-workspace') {
      throw new Error('Cannot unlink saved maps on the default workspace.');
    }
    const [{ db }, { doc, serverTimestamp }, { updateDoc, waitForAuthToBeReady }] = await Promise.all([
      loadFirebaseModule(),
      loadFirestore(),
      loadSafeFirestore(),
    ]);
    await waitForAuthToBeReady();
    const project = projects.find(p => p.id === projectId);
    if (!project || !project.linkedSavedMapIds.includes(mapId)) return;
    await updateDoc(doc(db, 'saved_projects', projectId), {
      linkedSavedMapIds: project.linkedSavedMapIds.filter(id => id !== mapId),
      updatedAt: serverTimestamp(),
    });
    await fetchProjects();
  }, [user, projects, fetchProjects]);

  const linkProjectParcel = useCallback(async (
    projectId: string,
    parcel: Omit<LinkedProjectParcel, 'linkedAt'> & { linkedAt?: string }
  ) => {
    if (!user) throw new Error('Must be logged in.');
    if (!projectId || projectId.startsWith('proj-default-') || projectId === 'default-workspace') {
      throw new Error('Cannot link a parcel to the default workspace.');
    }
    const [{ db }, { doc, serverTimestamp }, { updateDoc, waitForAuthToBeReady }] = await Promise.all([
      loadFirebaseModule(),
      loadFirestore(),
      loadSafeFirestore(),
    ]);
    await waitForAuthToBeReady();
    const linkedParcel: LinkedProjectParcel = {
      parcelId: parcel.parcelId,
      erfNumber: parcel.erfNumber,
      suburb: parcel.suburb,
      source: parcel.source,
      linkedAt: parcel.linkedAt ?? new Date().toISOString(),
    };
    await updateDoc(doc(db, 'saved_projects', projectId), {
      linkedParcel,
      updatedAt: serverTimestamp(),
    });
    await fetchProjects();
    return linkedParcel;
  }, [user, fetchProjects]);

  const unlinkProjectParcel = useCallback(async (projectId: string) => {
    if (!user) throw new Error('Must be logged in.');
    if (!projectId || projectId.startsWith('proj-default-') || projectId === 'default-workspace') {
      throw new Error('Cannot unlink a parcel from the default workspace.');
    }
    const [{ db }, { doc, serverTimestamp }, { updateDoc, waitForAuthToBeReady }] = await Promise.all([
      loadFirebaseModule(),
      loadFirestore(),
      loadSafeFirestore(),
    ]);
    await waitForAuthToBeReady();
    await updateDoc(doc(db, 'saved_projects', projectId), {
      linkedParcel: null,
      updatedAt: serverTimestamp(),
    });
    await fetchProjects();
  }, [user, fetchProjects]);

  const updateConveyancingRegister = useCallback(async (
    projectId: string,
    register: ConveyancingRegister
  ) => {
    if (!user) throw new Error('Must be logged in.');
    if (!projectId || projectId.startsWith('proj-default-') || projectId === 'default-workspace') {
      throw new Error('Cannot update conveyancing register on the default workspace.');
    }
    const [{ db }, { doc, serverTimestamp }, { updateDoc, waitForAuthToBeReady }] = await Promise.all([
      loadFirebaseModule(),
      loadFirestore(),
      loadSafeFirestore(),
    ]);
    await waitForAuthToBeReady();
    const tenantId = (user as any).tenantId || user.uid;
    const scopedRegister: ConveyancingRegister = {
      ...register,
      tenantId,
      updatedAt: new Date().toISOString(),
    };
    await updateDoc(doc(db, 'saved_projects', projectId), {
      conveyancingRegister: scopedRegister,
      updatedAt: serverTimestamp(),
    });
    await fetchProjects();
    return scopedRegister;
  }, [user, fetchProjects]);

  return {
    projects,
    isLoading,
    error,
    fetchProjects,
    createProject,
    updateProject,
    deleteProject,
    linkSavedMap,
    unlinkSavedMap,
    linkProjectParcel,
    unlinkProjectParcel,
    updateConveyancingRegister,
  };
}
