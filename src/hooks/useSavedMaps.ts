/**
 * ============================================================
 * FILE: src/hooks/useSavedMaps.ts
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
 * FILE: src/hooks/useSavedMaps.ts
 * PURPOSE:
 *   Manages saved map views persisted in the Firestore `saved_views` collection,
 *   scoped to the user's tenant and an optional project.
 *   Provides a real-time subscription plus create/update/delete operations.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to tenant/project-scoped saved view queries
 *   - Create, update, and delete saved map views
 *   - Sanitize writes for Firestore compatibility
 *
 * ARCHITECTURE ROLE:
 *   Data-access hook for saved viewport snapshots, enabling quick map restores.
 *
 * KEY ELEMENTS:
 *   - ViewportState, SavedMap interfaces
 *   - useSavedMaps(projectId?)
 *   - createSavedMap / updateSavedMap / deleteSavedMap / fetchSavedMaps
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
 *     savedMaps list + CRUD operations writing to the `saved_views` collection
 *
 * CHANGE NOTES:
 *   - Subscriptions use useSafeFirestoreListener for graceful error handling
 *   - fetchSavedMaps is a no-op stub; the listener keeps the list fresh
 *
 * AI AGENT NOTES:
 *   - SavedMap.viewport drives a MapLibre viewport restore on selection.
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

export interface ViewportState {
  longitude: number;
  latitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface SavedMap {
  id: string;
  ownerUid: string;
  tenantId?: string;
  projectId: string | null;
  title: string;
  description: string;
  viewport: ViewportState;
  visibleLayers: string[];
  activeFilters: any; // e.g. zoning filters
  createdAt: any;
  updatedAt: any;
}

export function useSavedMaps(projectId?: string) {
  const { user } = useAuth();
  const [savedMaps, setSavedMaps] = useState<SavedMap[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchSavedMaps = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setError(null);
    try {
      let baseQ = query(
        collection(db, 'saved_views'),
        where('tenantId', '==', user.tenantId || user.uid)
      );
      if (projectId) {
        baseQ = query(baseQ, where('projectId', '==', projectId));
      }
      const snap = await withFirestoreRetry(() => getDocs(baseQ));
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as SavedMap));
      data.sort((a, b) => {
        const timeA = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : (a.updatedAt?.seconds ? a.updatedAt.seconds * 1000 : 0);
        const timeB = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : (b.updatedAt?.seconds ? b.updatedAt.seconds * 1000 : 0);
        return timeB - timeA;
      });
      setSavedMaps(data);
    } catch (err: any) {
      console.warn('Saved maps load error (handled gracefully):', err);
      setError(err.message || 'Failed to load saved maps.');
    } finally {
      setIsLoading(false);
    }
  }, [user, projectId]);

  useEffect(() => {
    if (!user) {
      setSavedMaps([]);
      setIsLoading(false);
      setError(null);
    } else {
      fetchSavedMaps();
    }
  }, [user, projectId, fetchSavedMaps]);

  const q = user ? (() => {
    let baseQ = query(
      collection(db, 'saved_views'),
      where('tenantId', '==', user.tenantId || user.uid)
    );
    if (projectId) {
      baseQ = query(baseQ, where('projectId', '==', projectId));
    }
    return baseQ;
  })() : null;

  const listenerId = user ? `saved-views-${user.tenantId || user.uid}-${projectId || 'all'}` : '';

  useSafeFirestoreListener(
    listenerId,
    q,
    (snap) => {
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as SavedMap));
      data.sort((a, b) => {
        const timeA = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : (a.updatedAt?.seconds ? a.updatedAt.seconds * 1000 : 0);
        const timeB = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : (b.updatedAt?.seconds ? b.updatedAt.seconds * 1000 : 0);
        return timeB - timeA;
      });
      setSavedMaps(data);
      setIsLoading(false);
    },
    (err: any) => {
      console.warn('Saved maps real-time subscription error (handled gracefully):', err);
      setError(err.message || 'Failed to load saved maps.');
      setIsLoading(false);
    },
    [user?.uid, user?.tenantId, projectId]
  );

  const createSavedMap = async (savedMap: Omit<SavedMap, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>) => {
    if (!user) throw new Error("Must be logged in.");
    const id = crypto.randomUUID();
    const newSavedMap = {
      ...savedMap,
      id,
      ownerUid: user.uid,
      tenantId: user.tenantId || user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    
    await setDoc(doc(db, 'saved_views', id), sanitizeForFirestore(newSavedMap));
    await fetchSavedMaps();
    return id;
  };

  const updateSavedMap = async (id: string, updates: Partial<SavedMap>) => {
    if (!user) return;
    const payload: any = {
      ...updates,
      updatedAt: serverTimestamp()
    };
    await updateDoc(doc(db, 'saved_views', id), payload);
    await fetchSavedMaps();
  };

  const deleteSavedMap = async (id: string) => {
    if (!user) return;
    await deleteDoc(doc(db, 'saved_views', id));
    await fetchSavedMaps();
  };

  return { savedMaps, isLoading, error, fetchSavedMaps, createSavedMap, updateSavedMap, deleteSavedMap };
}
