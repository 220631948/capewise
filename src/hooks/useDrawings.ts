/**
 * ============================================================
 * FILE: src/hooks/useDrawings.ts
 * PURPOSE:
 *   Manages vector drawings (points, lines, polygons) persisted in the
 *   Firestore `drawings` collection, scoped to tenant and optional project.
 *   Provides fetch, create, update, delete, and optimistic reorder operations,
 *   serializing geometries to JSON for storage.
 *
 * RESPONSIBILITIES:
 *   - Fetch tenant/project-scoped drawings with retry logic
 *   - Create/update/delete drawings
 *   - Persist geometry as a JSON string; parse on load
 *   - Optimistic reordering with Firestore order fields
 *
 * ARCHITECTURE ROLE:
 *   Core data-access hook for the drawing/annotation canvas layer.
 *
 * KEY ELEMENTS:
 *   - Drawing, DrawingStyle interfaces
 *   - useDrawings(projectId?)
 *   - fetchDrawings / createDrawing / updateDrawing / deleteDrawing / reorderDrawings
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, updateDoc, getDocs)
 *   - @/lib/firebase (db), @/contexts/AuthContext
 *   - @/lib/firestoreRetry (withFirestoreRetry)
 *   - @/lib/firestoreUtils (compareByUpdatedAtDesc)
 *
 * DATA FLOW:
 *   Input:
 *     projectId?, authenticated user tenant context
 *   Output:
 *     drawings list + CRUD/reorder operations writing to the `drawings` collection
 *
 * CHANGE NOTES:
 *   - Removed blanket eslint-disable directive and remediated hook/lint violations
 *   - Geometry stored as JSON strings to comply with Firestore field types
 *   - Silenced permission-denied warnings in dev fallback and stabilized dependencies
 *
 * AI AGENT NOTES:
 *   - Reorder uses per-document updateDocs (no batch exposed by safeFirestore).
 * ============================================================
 */
import { useState, useCallback, useEffect } from 'react';
import { collection, query, where, doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc, getDocs } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { withFirestoreRetry } from '@/lib/firestoreRetry';
import { compareByUpdatedAtDesc } from '@/lib/firestoreUtils';

export interface DrawingStyle {
  strokeColor: string;
  strokeWidth: number;
  fillColor: string;
  fillOpacity: number;
}

export interface Drawing {
  id: string;
  ownerUid: string;
  projectId: string | null;
  parcelId: string | null;
  title: string;
  imageUrl?: string | null;
  geometryType: 'Point' | 'LineString' | 'Polygon' | 'MultiPolygon';
  geometry: any; // GeoJSON geometry object
  style: DrawingStyle;
  privacy: 'private' | 'shared' | 'public';
  sourceRefs: string[];
  order?: number;
  createdAt: any;
  updatedAt: any;
  // Provenance contract (P1): source, provider, retrieval timestamp, CRS,
  // confidence, and limitation — matches source-style parcel/detail provenance.
  provenance?: {
    source?: string;
    provider?: string;
    retrievedAt?: string;
    crs?: string;
    confidence?: number;
    limitation?: string;
  };
}


export function useDrawings(projectId?: string) {
  const { user } = useAuth();
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const userUid = user?.uid;
  const userTenantId = user?.tenantId;

  const fetchDrawings = useCallback(async () => {
    if (!userUid) return;
    setIsLoading(true);
    setError(null);
    try {
      let q = query(
        collection(db, 'drawings'),
        where('tenantId', '==', userTenantId || userUid)
      );
      if (projectId) {
        q = query(q, where('projectId', '==', projectId));
      }
      const snap = await withFirestoreRetry(() => getDocs(q));
      const data = snap.docs.map(doc => {
        const docData = doc.data();
        let geom = docData.geometry;
        if (typeof geom === 'string') {
          try {
            geom = JSON.parse(geom);
          } catch {
            // Keep raw geometry value if JSON parsing fails.
          }
        }
        return { 
          id: doc.id, 
          ...docData, 
          geometry: geom 
        } as Drawing;
      });

      data.sort((a, b) => {
        const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
        const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;
        return compareByUpdatedAtDesc(a, b);
      });
      
      setDrawings(data);
    } catch (err: any) {
      if (!err?.message?.includes('permissions') && err?.code !== 'permission-denied') {
        console.warn('Drawings load error (handled gracefully):', err);
      }
      setError(err.message || 'Failed to load drawings.');
    } finally {
      setIsLoading(false);
    }
  }, [userUid, userTenantId, projectId]);

  useEffect(() => {
    if (!userUid) {
      setDrawings([]);
      setIsLoading(false);
      setError(null);
    } else {
      fetchDrawings();
    }
  }, [userUid, userTenantId, projectId, fetchDrawings]);

  const createDrawing = async (
    drawing: Omit<Drawing, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt' | 'parcelId'> & {
      id?: string;
      parcelId?: string | null;
    },
  ) => {
    if (!user) throw new Error("Must be logged in.");
    const { id: requestedId, ...drawingFields } = drawing;
    const id =
      typeof requestedId === 'string' && requestedId.trim().length > 0
        ? requestedId
        : crypto.randomUUID();
     
    const newDrawing = {
      ...drawingFields,
      geometry: drawingFields.geometry ? JSON.stringify(drawingFields.geometry) : null,
      id,
      ownerUid: user.uid,
      tenantId: user.tenantId || user.uid,
      projectId: drawingFields.projectId || null,
      parcelId: drawingFields.parcelId || null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    
     
    await setDoc(doc(db, 'drawings', id), newDrawing);
    await fetchDrawings();
    return id;
  };

  const updateDrawing = async (id: string, updates: Partial<Drawing>) => {
    if (!user) return;
    const payload: any = {
      ...updates,
      updatedAt: serverTimestamp()
    };
    if (updates.geometry) {
      payload.geometry = JSON.stringify(updates.geometry);
    }
     
    await updateDoc(doc(db, 'drawings', id), payload);
    await fetchDrawings();
  };

  const deleteDrawing = async (id: string) => {
    if (!user) return;
    await deleteDoc(doc(db, 'drawings', id));
    await fetchDrawings();
  };

  const reorderDrawings = async (orderedIds: string[]) => {
    if (!user) return;
    
    // Optimistic update
    setDrawings(prev => {
      const copy = [...prev];
      copy.sort((a, b) => {
        const indexA = orderedIds.indexOf(a.id);
        const indexB = orderedIds.indexOf(b.id);
        if (indexA === -1 && indexB === -1) return 0;
        if (indexA === -1) return 1;
        if (indexB === -1) return -1;
        return indexA - indexB;
      });
      // apply new order numbers
      return copy.map((d, i) => ({ ...d, order: i }));
    });

    // Update in firestore
    // To do it properly, we might use a batch here
    // but safeFirestore doesn't have a batch equivalent exposed directly. We'll do multiple updateDocs.
    try {
      await Promise.all(
        orderedIds.map((id, index) => 
          updateDoc(doc(db, 'drawings', id), { order: index, updatedAt: serverTimestamp() })
        )
      );
    } catch (err) {
      console.error('Failed to reorder:', err);
      await fetchDrawings(); // Revert on error
    }
  };

  return { drawings, isLoading, error, fetchDrawings, createDrawing, updateDrawing, deleteDrawing, reorderDrawings };
}
