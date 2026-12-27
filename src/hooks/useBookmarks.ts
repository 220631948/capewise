/**
 * ============================================================
 * FILE: src/hooks/useBookmarks.ts
 * PURPOSE:
 *   Manages bookmarks (saved map states, features, areas, or placeholders)
 *   persisted in the Firestore `bookmarks` collection.
 *   Provides a real-time subscription plus full CRUD operations scoped to the
 *   signed-in user's tenant and an optional project.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to tenant/project-scoped bookmark queries
 *   - Create, update, and delete bookmarks with Firestore timestamps
 *   - Sanitize writes for Firestore compatibility
 *
 * ARCHITECTURE ROLE:
 *   Data-access hook backing bookmark UI, respecting multi-tenant isolation.
 *
 * KEY ELEMENTS:
 *   - Bookmark, UseBookmarksOptions, NewBookmarkInput interfaces/types
 *   - assertValidBookmarkId (non-empty string ID guard)
 *   - useBookmarks(projectId?, options?)
 *   - createBookmark / createBookmarksBatch / updateBookmark / deleteBookmark / fetchBookmarks
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, updateDoc, commitSetBatch)
 *   - @/lib/firebase (db), @/contexts/AuthContext
 *   - @/lib/firestoreUtils (sanitizeForFirestore)
 *   - @/hooks/useTenantFirestoreCollection
 *
 * DATA FLOW:
 *   Input:
 *     projectId?, options?, authenticated user tenant context
 *   Output:
 *     bookmarks list + CRUD operations writing to the `bookmarks` collection
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added assertValidBookmarkId guard to reject empty/invalid IDs in deleteBookmark before local state mutation or Firestore deleteDoc.
 *   - Subscriptions use useTenantFirestoreCollection (backed by useSafeFirestoreListener)
 *   - Keeps optimistic CRUD updates and rollback semantics local to this hook
 *   - Added createBookmarksBatch and optional enabled flag; removed post-mutation
 *     fetchBookmarks() scans in favor of live listener reconciliation.
 *
 * AI AGENT NOTES:
 *   - Bookmark can embed a serialized mapState for restoring viewports.
 * ============================================================
 */
import { doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc, commitSetBatch } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { useTenantFirestoreCollection } from '@/hooks/useTenantFirestoreCollection';

export interface BookmarkMapState {
  zoom?: number;
  lat?: number;
  lng?: number;
  latitude?: number;
  longitude?: number;
  activeLayers?: string[];
}

export interface Bookmark {
  id: string;
  ownerUid: string;
  tenantId?: string;
  label: string;
  type: 'map-state' | 'feature' | 'area' | 'placeholder';
  mapStateRef?: string;
  mapState?: BookmarkMapState;
  projectId: string | null;
  featureRef?: any;
  sourceRefs: string[];
  notes?: string;
  createdAt: any;
  updatedAt: any;
  // Provenance contract (P1): source, provider, retrieval timestamp, CRS,
  // confidence, and limitation.
  provenance?: {
    source?: string;
    provider?: string;
    retrievedAt?: string;
    crs?: string;
    confidence?: number;
    limitation?: string;
  };
}

export type NewBookmarkInput = Omit<Bookmark, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>;

export interface UseBookmarksOptions {
  pageSize?: number;
  enabled?: boolean;
}

export function assertValidBookmarkId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('Invalid bookmark ID.');
  }
}


export function useBookmarks(projectId?: string, options?: UseBookmarksOptions) {
  const { user = null } = useOptionalAuth() ?? {};
  const enabled = options?.enabled ?? true;
  const {
    items: bookmarks,
    setItems: setBookmarks,
    isLoading,
    isLoadingMore,
    hasMore,
    error,
    fetchItems: fetchBookmarks,
    loadMore,
  } = useTenantFirestoreCollection<Bookmark>({
    collectionName: 'bookmarks',
    listenerPrefix: 'bookmarks',
    errorFallback: 'Failed to load bookmarks.',
    filters: [{ field: 'projectId', value: projectId }],
    pageSize: options?.pageSize,
    enabled,
  });

  const createBookmark = async (newBookmark: NewBookmarkInput): Promise<string> => {
    if (!user) throw new Error("Must be logged in.");
    const id = crypto.randomUUID();
    const optimisticBookmark: Bookmark = {
      ...newBookmark,
      id,
      ownerUid: user.uid,
      tenantId: user.tenantId || user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    } as Bookmark;

    // Optimistic add: show immediately, revert if the write fails.
    setBookmarks(prev => [optimisticBookmark, ...prev]);

    try {
      const bookmarkToSave = sanitizeForFirestore({
        ...newBookmark,
        id,
        ownerUid: user.uid,
        tenantId: user.tenantId || user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'bookmarks', id), bookmarkToSave);
      return id;
    } catch (err) {
      // Rollback: remove the optimistic entry.
      setBookmarks(prev => prev.filter(b => b.id !== id));
      throw err;
    }
  };

  const createBookmarksBatch = async (newBookmarks: ReadonlyArray<NewBookmarkInput>): Promise<string[]> => {
    if (!user) throw new Error("Must be logged in.");
    if (newBookmarks.length === 0) return [];

    const tenantId = user.tenantId || user.uid;
    const prepared = newBookmarks.map((newBookmark) => {
      const id = crypto.randomUUID();
      const timestamp = serverTimestamp();
      const record: Bookmark = {
        ...newBookmark,
        id,
        ownerUid: user.uid,
        tenantId,
        createdAt: timestamp,
        updatedAt: timestamp,
      } as Bookmark;
      return {
        id,
        record,
        operation: {
          reference: doc(db, 'bookmarks', id),
          data: record,
        },
      };
    });

    const createdIds = prepared.map((entry) => entry.id);

    if (enabled) {
      setBookmarks(prev => [...prepared.map((entry) => entry.record), ...prev]);
    }

    try {
      await commitSetBatch(
        db,
        prepared.map((entry) => entry.operation),
      );
      return createdIds;
    } catch (err) {
      if (enabled) {
        const createdIdSet = new Set<string>(createdIds);
        setBookmarks(prev => prev.filter(b => !createdIdSet.has(b.id)));
      }
      throw err;
    }
  };

  const updateBookmark = async (id: string, updates: Partial<Bookmark>): Promise<void> => {
    if (!user) throw new Error("Must be logged in.");
    const prevData = bookmarks.find(b => b.id === id) ? { ...bookmarks.find(b => b.id === id)! } : null;

    // Optimistic update
    setBookmarks(prev => prev.map(b => b.id === id ? { ...b, ...updates, updatedAt: serverTimestamp() } : b));

    try {
      await updateDoc(doc(db, 'bookmarks', id), { ...updates, updatedAt: serverTimestamp() });
    } catch (err) {
      // Rollback: restore previous snapshot.
      if (prevData) setBookmarks(prev => prev.map(b => b.id === id ? prevData : b));
      throw err;
    }
  };

  const deleteBookmark = async (id: string): Promise<void> => {
    if (!user) throw new Error("Must be logged in.");
    assertValidBookmarkId(id);
    const prev = bookmarks;
    const removed = prev.find(b => b.id === id);

    // Optimistic delete
    setBookmarks(prev => prev.filter(b => b.id !== id));

    try {
      await deleteDoc(doc(db, 'bookmarks', id));
    } catch (err) {
      // Rollback: restore removed entry.
      if (removed) setBookmarks([...prev, removed]);
      throw err;
    }
  };

  return {
    bookmarks,
    isLoading,
    isLoadingMore,
    hasMore,
    error,
    fetchBookmarks,
    loadMore,
    createBookmark,
    createBookmarksBatch,
    updateBookmark,
    deleteBookmark,
  };
}
