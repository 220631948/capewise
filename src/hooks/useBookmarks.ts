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
 *   - Bookmark interface
 *   - useBookmarks(projectId?)
 *   - createBookmark / updateBookmark / deleteBookmark / fetchBookmarks
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, updateDoc)
 *   - @/lib/firebase (db), @/contexts/AuthContext
 *   - @/lib/firestoreUtils (sanitizeForFirestore)
 *   - @/hooks/useSafeFirestoreListener
 *
 * DATA FLOW:
 *   Input:
 *     projectId?, authenticated user tenant context
 *   Output:
 *     bookmarks list + CRUD operations writing to the `bookmarks` collection
 *
 * CHANGE NOTES:
 *   - Subscriptions use useSafeFirestoreListener for graceful error handling
 *   - fetchBookmarks is a no-op stub; the listener keeps the list fresh
 *
 * AI AGENT NOTES:
 *   - Bookmark can embed a serialized mapState for restoring viewports.
 * ============================================================
 */
import { useState, useCallback, useEffect } from 'react';
import {
  collection,
  query,
  where,
  getDocs,
  doc,
  deleteDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { useSafeFirestoreListener } from '@/hooks/useSafeFirestoreListener';
import { withFirestoreRetry } from '@/lib/firestoreRetry';

export interface Bookmark {
  id: string;
  ownerUid: string;
  tenantId?: string;
  label: string;
  type: 'map-state' | 'feature' | 'area' | 'placeholder';
  mapStateRef?: string;
  mapState?: any;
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

export function useBookmarks(projectId?: string) {
  const { user } = useAuth();
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchBookmarks = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setError(null);
    try {
      let baseQ = query(
        collection(db, 'bookmarks'),
        where('tenantId', '==', user.tenantId || user.uid)
      );
      if (projectId) {
        baseQ = query(baseQ, where('projectId', '==', projectId));
      }
      const snap = await withFirestoreRetry(() => getDocs(baseQ));
      const data = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Bookmark);
      data.sort((a, b) => {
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
      setBookmarks(data);
    } catch (err: any) {
      setError(err.message || 'Failed to load bookmarks.');
    } finally {
      setIsLoading(false);
    }
  }, [user, projectId]);

  useEffect(() => {
    if (!user) {
      setBookmarks([]);
      setIsLoading(false);
      setError(null);
    } else {
      fetchBookmarks();
    }
  }, [user, projectId, fetchBookmarks]);

  const q = user
    ? (() => {
        let baseQ = query(
          collection(db, 'bookmarks'),
          where('tenantId', '==', user.tenantId || user.uid)
        );
        if (projectId) {
          baseQ = query(baseQ, where('projectId', '==', projectId));
        }
        return baseQ;
      })()
    : null;

  const listenerId = user ? `bookmarks-${user.tenantId || user.uid}-${projectId || 'all'}` : '';

  useSafeFirestoreListener(
    listenerId,
    q,
    (snap) => {
      const data = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Bookmark);
      data.sort((a, b) => {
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
      setBookmarks(data);
      setIsLoading(false);
    },
    (err: any) => {
      setError(err.message || 'Failed to load bookmarks.');
      setIsLoading(false);
    },
    [user?.uid, user?.tenantId, projectId]
  );

  const createBookmark = async (
    newBookmark: Omit<Bookmark, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>
  ): Promise<string> => {
    if (!user) throw new Error('Must be logged in.');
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
    setBookmarks((prev) => [optimisticBookmark, ...prev]);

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
      await fetchBookmarks(); // reconcile with server state
      return id;
    } catch (err) {
      // Rollback: remove the optimistic entry.
      setBookmarks((prev) => prev.filter((b) => b.id !== id));
      throw err;
    }
  };

  const updateBookmark = async (id: string, updates: Partial<Bookmark>): Promise<void> => {
    if (!user) throw new Error('Must be logged in.');
    const prevData = bookmarks.find((b) => b.id === id)
      ? { ...bookmarks.find((b) => b.id === id)! }
      : null;

    // Optimistic update
    setBookmarks((prev) =>
      prev.map((b) => (b.id === id ? { ...b, ...updates, updatedAt: serverTimestamp() } : b))
    );

    try {
      await updateDoc(doc(db, 'bookmarks', id), { ...updates, updatedAt: serverTimestamp() });
      await fetchBookmarks();
    } catch (err) {
      // Rollback: restore previous snapshot.
      if (prevData) setBookmarks((prev) => prev.map((b) => (b.id === id ? prevData : b)));
      throw err;
    }
  };

  const deleteBookmark = async (id: string): Promise<void> => {
    if (!user) throw new Error('Must be logged in.');
    const prev = bookmarks;
    const removed = prev.find((b) => b.id === id);

    // Optimistic delete
    setBookmarks((prev) => prev.filter((b) => b.id !== id));

    try {
      await deleteDoc(doc(db, 'bookmarks', id));
      await fetchBookmarks();
    } catch (err) {
      // Rollback: restore removed entry.
      if (removed) setBookmarks([...prev, removed]);
      throw err;
    }
  };

  return {
    bookmarks,
    isLoading,
    error,
    fetchBookmarks,
    createBookmark,
    updateBookmark,
    deleteBookmark,
  };
}
