/**
 * ============================================================
 * FILE: src/hooks/useAnnotations.ts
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

/* eslint-disable */
/**
 * ============================================================
 * FILE: src/hooks/useAnnotations.ts
 * PURPOSE:
 *   Manages map annotations (notes pinned to drawings, maps, saved maps, or
 *   parcels) persisted in the Firestore `annotations` collection.
 *   Provides a real-time subscription plus full CRUD operations scoped to the
 *   signed-in user's tenant and optional project/target filters.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to tenant/project/target-scoped annotation queries
 *   - Create, update, and delete annotations with Firestore timestamps
 *   - Sanitize writes for Firestore compatibility
 *
 * ARCHITECTURE ROLE:
 *   Data-access hook used by drawing/map UI to load and edit annotations while
 *   respecting multi-tenant isolation boundaries.
 *
 * KEY ELEMENTS:
 *   - Annotation interface
 *   - useAnnotations(projectId?, targetId?)
 *   - createAnnotation / updateAnnotation / deleteAnnotation / fetchAnnotations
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
 *     projectId?, targetId?, authenticated user tenant context
 *   Output:
 *     annotations list + CRUD operations writing to the `annotations` collection
 *
 * CHANGE NOTES:
 *   - Uses useSafeFirestoreListener so subscription errors are handled gracefully
 *   - Starts with an eslint-disable directive (preserved by tooling)
 *
 * AI AGENT NOTES:
 *   - createAnnotation/updateAnnotation await fetchAnnotations (a no-op stub)
 *     after writes; listener keeps the list fresh.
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

export interface Annotation {
  id: string;
  ownerUid: string;
  tenantId?: string;
  projectId: string | null;
  parcelId: string | null;
  targetType: 'drawing' | 'map' | 'saved-map' | 'placeholder-feature' | 'parcel';
  targetId: string; // ID of the drawing, map, etc.
  title: string;
  body: string;
  imageUrl?: string | null;
  geometry?: any | null; // For map-anchored notes
  style?: {
    stroke?: string;
    strokeWidth?: number;
    fill?: string;
    fillOpacity?: number;
  } | null;
  sourceRefs: string[];
  createdAt: any;
  updatedAt: any;
}

export function useAnnotations(projectId?: string, targetId?: string) {
  const { user } = useAuth();
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAnnotations = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setError(null);
    try {
      let baseQ = query(
        collection(db, 'annotations'),
        where('tenantId', '==', user.tenantId || user.uid)
      );
      if (projectId) {
        baseQ = query(baseQ, where('projectId', '==', projectId));
      }
      if (targetId) {
        baseQ = query(baseQ, where('targetId', '==', targetId));
      }
      const snap = await withFirestoreRetry(() => getDocs(baseQ));
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Annotation));
      data.sort((a, b) => {
        const timeA = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : (a.updatedAt?.seconds ? a.updatedAt.seconds * 1000 : 0);
        const timeB = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : (b.updatedAt?.seconds ? b.updatedAt.seconds * 1000 : 0);
        return timeB - timeA;
      });
      setAnnotations(data);
    } catch (err: any) {
      console.warn('Annotations load error (handled gracefully):', err);
      setError(err.message || 'Failed to load annotations.');
    } finally {
      setIsLoading(false);
    }
  }, [user, projectId, targetId]);

  useEffect(() => {
    if (!user) {
      setAnnotations([]);
      setIsLoading(false);
      setError(null);
    } else {
      fetchAnnotations();
    }
  }, [user, projectId, targetId, fetchAnnotations]);

  const q = user ? (() => {
    let baseQ = query(
      collection(db, 'annotations'),
      where('tenantId', '==', user.tenantId || user.uid)
    );
    if (projectId) {
      baseQ = query(baseQ, where('projectId', '==', projectId));
    }
    if (targetId) {
      baseQ = query(baseQ, where('targetId', '==', targetId));
    }
    return baseQ;
  })() : null;

  const listenerId = user ? `annotations-${user.tenantId || user.uid}-${projectId || 'all'}-${targetId || 'all'}` : '';

  useSafeFirestoreListener(
    listenerId,
    q,
    (snap) => {
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Annotation));
      data.sort((a, b) => {
        const timeA = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : (a.updatedAt?.seconds ? a.updatedAt.seconds * 1000 : 0);
        const timeB = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : (b.updatedAt?.seconds ? b.updatedAt.seconds * 1000 : 0);
        return timeB - timeA;
      });
      setAnnotations(data);
      setIsLoading(false);
    },
    (err: any) => {
      console.warn('Annotations real-time subscription error (handled gracefully):', err);
      setError(err.message || 'Failed to load annotations.');
      setIsLoading(false);
    },
    [user?.uid, user?.tenantId, projectId, targetId]
  );

  const createAnnotation = async (annotation: Omit<Annotation, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt' | 'projectId' | 'parcelId'> & { projectId?: string | null, parcelId?: string | null }) => {
    if (!user) throw new Error("Must be logged in.");
    const id = crypto.randomUUID();
     
    const newAnnotation: Annotation = {
      ...annotation,
      id,
      ownerUid: user.uid,
      tenantId: user.tenantId || user.uid,
      projectId: annotation.projectId || null,
      parcelId: annotation.parcelId || null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    
     
    await setDoc(doc(db, 'annotations', id), sanitizeForFirestore(newAnnotation));
    await fetchAnnotations();
    return id;
  };

  const updateAnnotation = async (id: string, updates: Partial<Annotation>) => {
    if (!user) return;
     
    await updateDoc(doc(db, 'annotations', id), sanitizeForFirestore({
      ...updates,
      updatedAt: serverTimestamp()
    }));
    await fetchAnnotations();
  };

  const deleteAnnotation = async (id: string) => {
    if (!user) return;
    await deleteDoc(doc(db, 'annotations', id));
    await fetchAnnotations();
  };

  return { annotations, isLoading, error, fetchAnnotations, createAnnotation, updateAnnotation, deleteAnnotation };
}
