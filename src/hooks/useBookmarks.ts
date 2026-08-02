import { useState, useCallback, useEffect } from 'react';
import { collection, query, where, doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';;
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { useSafeFirestoreListener } from '@/hooks/useSafeFirestoreListener';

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

  const fetchBookmarks = useCallback(async () => {}, []);

  useEffect(() => {
    if (!user) {
      setBookmarks([]);
      setIsLoading(false);
      setError(null);
    } else {
      setIsLoading(true);
      setError(null);
    }
  }, [user, projectId]);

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
