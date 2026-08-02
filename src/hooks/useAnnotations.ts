/* eslint-disable */
import { useState, useCallback, useEffect } from 'react';
import { collection, query, where, doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';;
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { useSafeFirestoreListener } from '@/hooks/useSafeFirestoreListener';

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

  const fetchAnnotations = useCallback(async () => {}, []);

  useEffect(() => {
    if (!user) {
      setAnnotations([]);
      setIsLoading(false);
      setError(null);
    } else {
      setIsLoading(true);
      setError(null);
    }
  }, [user, projectId, targetId]);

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
