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
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, updateDoc, getDocs, waitForAuthToBeReady)
 *   - @/lib/firebase (db), @/contexts/AuthContext
 *   - @/lib/firestoreRetry (withFirestoreRetry)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user tenant context
 *   Output:
 *     projects list; writes to the `saved_projects` collection
 *
 * CHANGE NOTES:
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
  bookmarkIds: string[];
  sourceRefs: string[];
  mapState?: any;
  createdAt: any;
  updatedAt: any;
}

export function useProjects() {
  const { user } = useAuth();
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchProjects = useCallback(
    async (isMounted = true) => {
      if (!user) return;
      const [
        { db },
        { collection, query, where, orderBy, limit },
        { getDocs, waitForAuthToBeReady },
      ] = await Promise.all([loadFirebaseModule(), loadFirestore(), loadSafeFirestore()]);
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
        const data = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SavedProject);
        // Deduplicate by document id as a safety net against duplicate Firestore rows
        const deduped = Array.from(new Map(data.map((p) => [p.id, p])).values());
        deduped.sort((a, b) => {
          const timeA = a.updatedAt?.toMillis
            ? a.updatedAt.toMillis()
            : a.updatedAt?.seconds
              ? a.updatedAt.seconds * 1000
              : 0;
          const timeB = b.updatedAt?.toMillis
            ? b.updatedAt.toMillis()
            : b.updatedAt?.seconds
              ? b.updatedAt.seconds * 1000
              : 0;
          return timeB - timeA;
        });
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
    },
    [user]
  );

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

  const createProject = useCallback(
    async (title: string, description: string = '') => {
      if (!user) throw new Error('Must be logged in.');
      const [{ db }, { doc, serverTimestamp }, { setDoc, waitForAuthToBeReady }] =
        await Promise.all([loadFirebaseModule(), loadFirestore(), loadSafeFirestore()]);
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

      try {
        await setDoc(doc(db, 'saved_projects', id), newProject);
        await fetchProjects();
      } catch {
        setProjects((prev) => [newProject, ...prev]);
      }
      return id;
    },
    [user, fetchProjects]
  );

  const updateProject = useCallback(
    async (id: string, updates: Partial<SavedProject>) => {
      if (!user || !id || id.startsWith('proj-default-') || id === 'default-workspace') return;
      const [{ db }, { doc, serverTimestamp }, { updateDoc, waitForAuthToBeReady }] =
        await Promise.all([loadFirebaseModule(), loadFirestore(), loadSafeFirestore()]);
      await waitForAuthToBeReady();
      try {
        await updateDoc(doc(db, 'saved_projects', id), {
          ...updates,
          updatedAt: serverTimestamp(),
        });
        await fetchProjects();
      } catch (err: any) {
        console.warn(
          `[useProjects] updateProject handled gracefully for id ${id}:`,
          err?.message || err
        );
      }
    },
    [user, fetchProjects]
  );

  const deleteProject = useCallback(
    async (id: string) => {
      if (!user) return;
      const [{ db }, { doc }, { deleteDoc, waitForAuthToBeReady }] = await Promise.all([
        loadFirebaseModule(),
        loadFirestore(),
        loadSafeFirestore(),
      ]);
      await waitForAuthToBeReady();
      await deleteDoc(doc(db, 'saved_projects', id));
      await fetchProjects();
    },
    [user, fetchProjects]
  );

  const linkSavedMap = useCallback(
    async (projectId: string, mapId: string) => {
      if (!user) return;
      const { waitForAuthToBeReady } = await loadSafeFirestore();
      await waitForAuthToBeReady();
      const project = projects.find((p) => p.id === projectId);
      if (project && !project.linkedSavedMapIds.includes(mapId)) {
        await updateProject(projectId, {
          linkedSavedMapIds: [...project.linkedSavedMapIds, mapId],
        });
      }
    },
    [user, projects, updateProject]
  );

  const unlinkSavedMap = useCallback(
    async (projectId: string, mapId: string) => {
      if (!user) return;
      const { waitForAuthToBeReady } = await loadSafeFirestore();
      await waitForAuthToBeReady();
      const project = projects.find((p) => p.id === projectId);
      if (project && project.linkedSavedMapIds.includes(mapId)) {
        await updateProject(projectId, {
          linkedSavedMapIds: project.linkedSavedMapIds.filter((id) => id !== mapId),
        });
      }
    },
    [user, projects, updateProject]
  );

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
  };
}
