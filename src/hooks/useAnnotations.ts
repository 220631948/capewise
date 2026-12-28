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
 *   - UseAnnotationsOptions interface
 *   - useAnnotationMutations() (write-only CRUD without live listener subscription)
 *   - useAnnotations(projectId?, targetId?, options?)
 *   - createAnnotation / updateAnnotation / deleteAnnotation / fetchAnnotations
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, updateDoc)
 *   - @/lib/firebase (db), @/contexts/AuthContext
 *   - @/lib/firestoreUtils (sanitizeForFirestore)
 *   - @/hooks/useTenantFirestoreCollection
 *
 * DATA FLOW:
 *   Input:
 *     projectId?, targetId?, optional { enabled }, authenticated user tenant context
 *   Output:
 *     annotations list + CRUD operations writing to the `annotations` collection
 *
 * CHANGE NOTES:
 *   - Uses useTenantFirestoreCollection (backed by useSafeFirestoreListener)
 *   - Removed blanket eslint-disable directive and remediated hook/lint violations
 *   - Removed post-mutation fetchAnnotations() scans in favor of live listener sync
 *   - 2026-12-27: Added write-only useAnnotationMutations() and optional { enabled }
 *     subscription toggle so write-only callers (e.g. ParcelNotesPanel) never attach
 *     redundant `annotations` listeners.
 *
 * AI AGENT NOTES:
 *   - Keeps useCallback CRUD handlers and sanitizeForFirestore on create/update local.
 * ============================================================
 */
import { useCallback } from 'react';
import { doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { useTenantFirestoreCollection } from '@/hooks/useTenantFirestoreCollection';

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

export interface UseAnnotationsOptions {
  enabled?: boolean;
}

/**
 * Write-only annotation mutations hook. Does not attach a Firestore onSnapshot
 * listener to the `annotations` collection.
 */
export function useAnnotationMutations() {
  const { user } = useAuth();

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
    return id;
  }, [user]);

  const updateAnnotation = useCallback(async (id: string, updates: Partial<Annotation>) => {
    if (!user) return;
     
    await updateDoc(doc(db, 'annotations', id), sanitizeForFirestore({
      ...updates,
      updatedAt: serverTimestamp()
    }));
  }, [user]);

  const deleteAnnotation = useCallback(async (id: string) => {
    if (!user) return;
    await deleteDoc(doc(db, 'annotations', id));
  }, [user]);

  return { createAnnotation, updateAnnotation, deleteAnnotation };
}

export function useAnnotations(projectId?: string, targetId?: string, options?: UseAnnotationsOptions) {
  const enabled = options?.enabled ?? true;
  const {
    items: annotations,
    isLoading,
    error,
    fetchItems: fetchAnnotations,
  } = useTenantFirestoreCollection<Annotation>({
    collectionName: 'annotations',
    listenerPrefix: 'annotations',
    errorFallback: 'Failed to load annotations.',
    filters: [
      { field: 'projectId', value: projectId },
      { field: 'targetId', value: targetId },
    ],
    enabled,
  });

  const { createAnnotation, updateAnnotation, deleteAnnotation } = useAnnotationMutations();

  return { annotations, isLoading, error, fetchAnnotations, createAnnotation, updateAnnotation, deleteAnnotation };
}
