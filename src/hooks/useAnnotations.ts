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
 *   - Removed blanket eslint-disable directive and remediated hook/lint violations
 *
 * AI AGENT NOTES:
 *   - createAnnotation/updateAnnotation await fetchAnnotations (a no-op stub)
 *     after writes; listener keeps the list fresh.
 * ============================================================
 */
import { useState, useCallback, useEffect } from 'react';
import { getDocs, doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { buildTenantCollectionQuery, mapAndSortSnapshotDocs } from '@/lib/firestoreCollectionHelpers';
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
      const baseQ = buildTenantCollectionQuery(db, 'annotations', user.tenantId || user.uid, { projectId, targetId });
      const snap = await withFirestoreRetry(() => getDocs(baseQ));
      setAnnotations(mapAndSortSnapshotDocs<Annotation>(snap));
    } catch (err: any) {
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

  const q = user
    ? buildTenantCollectionQuery(db, 'annotations', user.tenantId || user.uid, { projectId, targetId })
    : null;

  const listenerId = user ? `annotations-${user.tenantId || user.uid}-${projectId || 'all'}-${targetId || 'all'}` : '';

  useSafeFirestoreListener(
    listenerId,
    q,
    (snap) => {
      setAnnotations(mapAndSortSnapshotDocs<Annotation>(snap));
      setIsLoading(false);
    },
    (err: any) => {
      setError(err.message || 'Failed to load annotations.');
      setIsLoading(false);
    },
    [user?.uid, user?.tenantId, projectId, targetId]
  );

  const createAnnotation = useCallback(async (annotation: Omit<Annotation, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt' | 'parcelId'> & { parcelId?: string | null }) => {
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
  }, [user, fetchAnnotations]);

  const updateAnnotation = useCallback(async (id: string, updates: Partial<Annotation>) => {
    if (!user) return;
     
    await updateDoc(doc(db, 'annotations', id), sanitizeForFirestore({
      ...updates,
      updatedAt: serverTimestamp()
    }));
    await fetchAnnotations();
  }, [user, fetchAnnotations]);

  const deleteAnnotation = useCallback(async (id: string) => {
    if (!user) return;
    await deleteDoc(doc(db, 'annotations', id));
    await fetchAnnotations();
  }, [user, fetchAnnotations]);

  return { annotations, isLoading, error, fetchAnnotations, createAnnotation, updateAnnotation, deleteAnnotation };
}
