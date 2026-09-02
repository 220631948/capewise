/**
 * ============================================================
 * FILE: src/hooks/useDrawings.ts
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
 *
 * DATA FLOW:
 *   Input:
 *     projectId?, authenticated user tenant context
 *   Output:
 *     drawings list + CRUD/reorder operations writing to the `drawings` collection
 *
 * CHANGE NOTES:
 *   - Starts with an eslint-disable directive (preserved by tooling)
 *   - Geometry stored as JSON strings to comply with Firestore field types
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
}


export function useDrawings(projectId?: string) {
  const { user } = useAuth();
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchDrawings = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setError(null);
    try {
      let q = query(
        collection(db, 'drawings'),
        where('tenantId', '==', user.tenantId || user.uid)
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
          } catch(e) {}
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
        const timeA = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : (a.updatedAt?.seconds ? a.updatedAt.seconds * 1000 : 0);
        const timeB = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : (b.updatedAt?.seconds ? b.updatedAt.seconds * 1000 : 0);
        return timeB - timeA;
      });
      
      setDrawings(data);
    } catch (err: any) {
      console.warn('Drawings load error (handled gracefully):', err);
      setError(err.message || 'Failed to load drawings.');
    } finally {
      setIsLoading(false);
    }
  }, [user, projectId]);

  useEffect(() => {
    if (!user) {
      setDrawings([]);
      setIsLoading(false);
      setError(null);
    } else {
      fetchDrawings();
    }
  }, [user, projectId, fetchDrawings]);

  const createDrawing = async (drawing: Omit<Drawing, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt' | 'projectId' | 'parcelId'> & { projectId?: string | null, parcelId?: string | null }) => {
    if (!user) throw new Error("Must be logged in.");
    const id = crypto.randomUUID();
     
    const newDrawing = {
      ...drawing,
      geometry: drawing.geometry ? JSON.stringify(drawing.geometry) : null,
      id,
      ownerUid: user.uid,
      tenantId: user.tenantId || user.uid,
      projectId: drawing.projectId || null,
      parcelId: drawing.parcelId || null,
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
