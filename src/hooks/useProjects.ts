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
 *   - 2026-12-27: Added module-level tenant-scoped cache and subscriber store keyed by
 *     (uid, tenantId) so remounting consumers share one in-flight/cached getDocs result,
 *     stay synchronized across mutations, and clear immediately on sign-out or tenant switch.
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
 *   - Never add static Firebase runtime imports here (enforced by verify-landing-preload-manifest).
 * ============================================================
 */
import { useState, useCallback, useEffect } from 'react';
import { loadFirebaseModule, loadFirestore, loadSafeFirestore } from '@/lib/firebaseLazy';
import { useAuth } from '@/contexts/AuthContext';
import { withFirestoreRetry } from '@/lib/firestoreRetry';
import { compareByUpdatedAtDesc } from '@/lib/firestoreUtils';
import { registerCollectionCacheCleaner } from '@/lib/collectionCacheRegistry';
import type { StatutoryParcelSource } from '@/types/statutoryDossier';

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
  bookmarkIds: string[];
  sourceRefs: string[];
  mapState?: any;
  createdAt: any;
  updatedAt: any;
}

const PROJECTS_CACHE_TTL_MS = 5 * 60 * 1000;

interface ProjectsCacheEntry {
  key: string;
  projects: SavedProject[];
  isLoading: boolean;
  error: string | null;
  fetchedAt: number;
  inFlight: Promise<void> | null;
}

interface ProjectsRuntimeDeps {
  db: unknown;
  collection: (...args: unknown[]) => unknown;
  query: (...args: unknown[]) => unknown;
  where: (...args: unknown[]) => unknown;
  orderBy: (...args: unknown[]) => unknown;
  limit: (...args: unknown[]) => unknown;
  doc: (...args: unknown[]) => unknown;
  serverTimestamp: () => unknown;
  getDocs: (q: unknown) => Promise<{ docs: Array<{ id: string; data: () => Record<string, unknown> }> }>;
  setDoc: (ref: unknown, data: unknown) => Promise<unknown>;
  updateDoc: (ref: unknown, data: unknown) => Promise<unknown>;
  deleteDoc: (ref: unknown) => Promise<unknown>;
  waitForAuthToBeReady: () => Promise<unknown>;
}

const projectsCache = new Map<string, ProjectsCacheEntry>();
const projectsSubscribers = new Set<() => void>();
let lastAuthenticatedProjectsKey: string | null = null;
let projectsCacheGeneration = 0;
let projectsRuntimeOverride: ProjectsRuntimeDeps | null = null;

export function __setProjectsRuntimeForTesting(deps: ProjectsRuntimeDeps | null): void {
  projectsRuntimeOverride = deps;
}

async function resolveProjectsRuntime(): Promise<ProjectsRuntimeDeps> {
  if (projectsRuntimeOverride) {
    return projectsRuntimeOverride;
  }
  const [firebaseMod, firestoreMod, safeFirestoreMod] = await Promise.all([
    loadFirebaseModule(),
    loadFirestore(),
    loadSafeFirestore(),
  ]);
  return {
    db: firebaseMod.db,
    collection: firestoreMod.collection as ProjectsRuntimeDeps['collection'],
    query: firestoreMod.query as ProjectsRuntimeDeps['query'],
    where: firestoreMod.where as ProjectsRuntimeDeps['where'],
    orderBy: firestoreMod.orderBy as ProjectsRuntimeDeps['orderBy'],
    limit: firestoreMod.limit as ProjectsRuntimeDeps['limit'],
    doc: firestoreMod.doc as ProjectsRuntimeDeps['doc'],
    serverTimestamp: firestoreMod.serverTimestamp as ProjectsRuntimeDeps['serverTimestamp'],
    getDocs: safeFirestoreMod.getDocs as ProjectsRuntimeDeps['getDocs'],
    setDoc: safeFirestoreMod.setDoc as ProjectsRuntimeDeps['setDoc'],
    updateDoc: safeFirestoreMod.updateDoc as ProjectsRuntimeDeps['updateDoc'],
    deleteDoc: safeFirestoreMod.deleteDoc as ProjectsRuntimeDeps['deleteDoc'],
    waitForAuthToBeReady: safeFirestoreMod.waitForAuthToBeReady as ProjectsRuntimeDeps['waitForAuthToBeReady'],
  };
}

function notifyProjectsSubscribers(): void {
  for (const listener of Array.from(projectsSubscribers)) {
    try {
      listener();
    } catch (err) {
      console.warn('[useProjects] Subscriber notification failed:', err);
    }
  }
}

export function clearProjectsCache(): void {
  projectsCacheGeneration += 1;
  projectsCache.clear();
  lastAuthenticatedProjectsKey = null;
  notifyProjectsSubscribers();
}

registerCollectionCacheCleaner(clearProjectsCache);

function ensureProjectsScope(cacheKey: string | null): void {
  if (!cacheKey) {
    if (lastAuthenticatedProjectsKey !== null || projectsCache.size > 0) {
      clearProjectsCache();
    }
    return;
  }
  if (lastAuthenticatedProjectsKey !== null && lastAuthenticatedProjectsKey !== cacheKey) {
    clearProjectsCache();
  }
  lastAuthenticatedProjectsKey = cacheKey;
}

function isProjectsCacheFresh(entry: ProjectsCacheEntry | undefined): boolean {
  return Boolean(entry && entry.fetchedAt > 0 && Date.now() - entry.fetchedAt < PROJECTS_CACHE_TTL_MS);
}

async function fetchProjectsForScope(
  uid: string,
  tenantId: string,
  options: { force: boolean },
): Promise<void> {
  const cacheKey = `${uid}::${tenantId}`;
  ensureProjectsScope(cacheKey);

  const existing = projectsCache.get(cacheKey);
  if (!options.force && isProjectsCacheFresh(existing)) {
    return;
  }
  if (existing?.inFlight) {
    return existing.inFlight;
  }

  const entry: ProjectsCacheEntry = existing ?? {
    key: cacheKey,
    projects: [],
    isLoading: true,
    error: null,
    fetchedAt: 0,
    inFlight: null,
  };
  projectsCache.set(cacheKey, entry);

  const generation = projectsCacheGeneration;
  entry.isLoading = true;
  entry.error = null;
  notifyProjectsSubscribers();

  const requestPromise = (async () => {
    try {
      const { db, collection, query, where, orderBy, limit, getDocs, waitForAuthToBeReady } =
        await resolveProjectsRuntime();
      await waitForAuthToBeReady();
      if (generation !== projectsCacheGeneration || lastAuthenticatedProjectsKey !== cacheKey) {
        return;
      }

      const q = query(
        collection(db, 'saved_projects'),
        where('tenantId', '==', tenantId),
        orderBy('updatedAt', 'desc'),
        limit(50)
      );
      const snap = await withFirestoreRetry(() => getDocs(q));
      if (generation !== projectsCacheGeneration || lastAuthenticatedProjectsKey !== cacheKey) {
        return;
      }

      const data = snap.docs.map(d => ({ id: d.id, ...d.data() } as SavedProject));
      // Deduplicate by document id as a safety net against duplicate Firestore rows
      const deduped = Array.from(
        new Map(data.map(p => [p.id, p])).values()
      );
      deduped.sort(compareByUpdatedAtDesc);
      entry.projects = deduped;
      entry.error = null;
      entry.fetchedAt = Date.now();
    } catch (err: any) {
      if (generation !== projectsCacheGeneration || lastAuthenticatedProjectsKey !== cacheKey) {
        return;
      }
      if (!err?.message?.includes('permissions') && err?.code !== 'permission-denied') {
        console.warn('Projects load error (handled gracefully):', err);
      }
      entry.error = err?.message || 'Failed to load projects.';
    } finally {
      if (generation === projectsCacheGeneration && projectsCache.get(cacheKey) === entry) {
        entry.isLoading = false;
        entry.inFlight = null;
        notifyProjectsSubscribers();
      }
    }
  })();

  entry.inFlight = requestPromise;
  return requestPromise;
}

export function useProjects() {
  const { user } = useAuth();
  const tenantId = user ? ((user as any).tenantId || user.uid) : null;
  const cacheKey = user?.uid && tenantId ? `${user.uid}::${tenantId}` : null;
  const initialEntry = cacheKey && lastAuthenticatedProjectsKey === cacheKey ? projectsCache.get(cacheKey) : undefined;

  const [projects, setProjects] = useState<SavedProject[]>(() => initialEntry?.projects ?? []);
  const [isLoading, setIsLoading] = useState<boolean>(() => initialEntry?.isLoading ?? false);
  const [error, setError] = useState<string | null>(() => initialEntry?.error ?? null);

  useEffect(() => {
    const syncFromCache = () => {
      if (!cacheKey) {
        setProjects([]);
        setIsLoading(false);
        setError(null);
        return;
      }
      const entry = projectsCache.get(cacheKey);
      if (entry) {
        setProjects(entry.projects);
        setIsLoading(entry.isLoading);
        setError(entry.error);
      } else {
        setProjects([]);
        setIsLoading(false);
        setError(null);
      }
    };

    projectsSubscribers.add(syncFromCache);
    syncFromCache();
    return () => {
      projectsSubscribers.delete(syncFromCache);
    };
  }, [cacheKey]);

  const fetchProjects = useCallback(async (_isMounted = true) => {
    if (!user?.uid || !tenantId) return;
    await fetchProjectsForScope(user.uid, tenantId, { force: true });
  }, [user?.uid, tenantId]);

  useEffect(() => {
    ensureProjectsScope(cacheKey);
    if (!user?.uid || !tenantId || !cacheKey) {
      setProjects([]);
      setIsLoading(false);
      setError(null);
      return;
    }

    const cached = projectsCache.get(cacheKey);
    if (isProjectsCacheFresh(cached) && cached) {
      setProjects(cached.projects);
      setIsLoading(false);
      setError(cached.error);
      return;
    }

    void fetchProjectsForScope(user.uid, tenantId, { force: false });
  }, [user?.uid, tenantId, cacheKey]);

  const createProject = useCallback(async (title: string, description: string = '') => {
    if (!user) throw new Error("Must be logged in.");
    const { db, doc, serverTimestamp, setDoc, waitForAuthToBeReady } = await resolveProjectsRuntime();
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
    const { db, doc, serverTimestamp, updateDoc, waitForAuthToBeReady } = await resolveProjectsRuntime();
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
    const { db, doc, deleteDoc, waitForAuthToBeReady } = await resolveProjectsRuntime();
    await waitForAuthToBeReady();
    await deleteDoc(doc(db, 'saved_projects', id));
    await fetchProjects();
  }, [user, fetchProjects]);

  const linkSavedMap = useCallback(async (projectId: string, mapId: string) => {
      if (!user) return;
      const { waitForAuthToBeReady } = await resolveProjectsRuntime();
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
    const { db, doc, serverTimestamp, updateDoc, waitForAuthToBeReady } = await resolveProjectsRuntime();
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
    const { db, doc, serverTimestamp, updateDoc, waitForAuthToBeReady } = await resolveProjectsRuntime();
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
    const { db, doc, serverTimestamp, updateDoc, waitForAuthToBeReady } = await resolveProjectsRuntime();
    await waitForAuthToBeReady();
    await updateDoc(doc(db, 'saved_projects', projectId), {
      linkedParcel: null,
      updatedAt: serverTimestamp(),
    });
    await fetchProjects();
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
  };
}
