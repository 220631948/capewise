import { useState, useCallback, useEffect } from 'react';
import { collection, query, where, doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';;
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { useSafeFirestoreListener } from '@/hooks/useSafeFirestoreListener';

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

  const fetchSavedMaps = useCallback(async () => {}, []);

  useEffect(() => {
    if (!user) {
      setSavedMaps([]);
      setIsLoading(false);
      setError(null);
    } else {
      setIsLoading(true);
      setError(null);
    }
  }, [user, projectId]);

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
