/**
 * ============================================================
 * FILE: src/hooks/useBookmarks.ts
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
import { collection, query, where, getDocs, doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';;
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
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Bookmark));
      data.sort((a, b) => {
        const timeA = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : (a.updatedAt?.seconds ? a.updatedAt.seconds * 1000 : 0);
        const timeB = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : (b.updatedAt?.seconds ? b.updatedAt.seconds * 1000 : 0);
        return timeB - timeA;
      });
      setBookmarks(data);
    } catch (err: any) {
      console.warn('Bookmarks load error (handled gracefully):', err);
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

  const q = user ? (() => {
    let baseQ = query(
      collection(db, 'bookmarks'),
      where('tenantId', '==', user.tenantId || user.uid)
    );
    if (projectId) {
       baseQ = query(baseQ, where('projectId', '==', projectId));
    }
    return baseQ;
  })() : null;

  const listenerId = user ? `bookmarks-${user.tenantId || user.uid}-${projectId || 'all'}` : '';

  useSafeFirestoreListener(
    listenerId,
    q,
    (snap) => {
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Bookmark));
      data.sort((a, b) => {
        const timeA = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : (a.updatedAt?.seconds ? a.updatedAt.seconds * 1000 : 0);
        const timeB = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : (b.updatedAt?.seconds ? b.updatedAt.seconds * 1000 : 0);
        return timeB - timeA;
      });
      setBookmarks(data);
      setIsLoading(false);
    },
    (err: any) => {
      console.warn('Bookmarks real-time subscription error (handled gracefully):', err);
      setError(err.message || 'Failed to load bookmarks.');
      setIsLoading(false);
    },
    [user?.uid, user?.tenantId, projectId]
  );

  const createBookmark = async (newBookmark: Omit<Bookmark, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>) => {
    if (!user) throw new Error("Must be logged in.");
    const id = crypto.randomUUID();
    const bookmarkToSave = sanitizeForFirestore({
      ...newBookmark,
      id,
      ownerUid: user.uid,
      tenantId: user.tenantId || user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    
    await setDoc(doc(db, 'bookmarks', id), bookmarkToSave);
    
    await fetchBookmarks();
    return id;
  };

  const updateBookmark = async (id: string, updates: Partial<Bookmark>) => {
    if (!user) return;
    await updateDoc(doc(db, 'bookmarks', id), {
      ...updates,
      updatedAt: serverTimestamp()
    });
    await fetchBookmarks();
  };

  const deleteBookmark = async (id: string) => {
    if (!user) return;
    await deleteDoc(doc(db, 'bookmarks', id));
    await fetchBookmarks();
  };

  return { bookmarks, isLoading, error, fetchBookmarks, createBookmark, updateBookmark, deleteBookmark };
}
