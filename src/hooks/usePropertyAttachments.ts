/**
 * ============================================================
 * FILE: src/hooks/usePropertyAttachments.ts
 * PURPOSE:
 *   Manages property attachment metadata (files) persisted in the Firestore
 *   `property_attachments` collection, scoped to a property.
 *   Provides fetch, add, and remove operations with an index-fallback query.
 *
 * RESPONSIBILITIES:
 *   - Fetch attachments for a property, ordered by createdAt
 *   - Add attachment metadata with owner context and timestamps
 *   - Remove attachment metadata
 *
 * ARCHITECTURE ROLE:
 *   Attachment library data-access hook for property detail views.
 *
 * KEY ELEMENTS:
 *   - PropertyAttachment interface
 *   - usePropertyAttachments(propertyId?)
 *   - addAttachment / removeAttachment / refreshAttachments
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, getDocs)
 *   - @/lib/firebase (db), @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input:
 *     propertyId, authenticated user
 *   Output:
 *     attachments list; writes to the `property_attachments` collection
 *
 * CHANGE NOTES:
 *   - On index errors, retries without orderBy and sorts client-side by seconds
 *   - Requires authentication for add/remove operations
 *
 * AI AGENT NOTES:
 *   - url/fileId reference the actual uploaded file (see useStorage).
 * ============================================================
 */
import { useState, useCallback, useEffect } from 'react';
import {
  collection,
  query,
  where,
  doc,
  deleteDoc,
  serverTimestamp,
  orderBy,
} from 'firebase/firestore';
import { setDoc, getDocs } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';

export interface PropertyAttachment {
  id: string;
  propertyId: string;
  ownerUid: string;
  ownerEmail: string;
  fileName: string;
  fileId: string;
  mimeType: string;
  url: string;
  createdAt: any;
}

export function usePropertyAttachments(propertyId?: string) {
  const { user } = useAuth();
  const [attachments, setAttachments] = useState<PropertyAttachment[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAttachments = useCallback(async () => {
    if (!user || !propertyId) return;
    setIsLoading(true);
    setError(null);
    try {
      const q = query(
        collection(db, 'property_attachments'),
        where('propertyId', '==', propertyId),
        orderBy('createdAt', 'desc')
      );
      const snap = await getDocs(q);
      setAttachments(snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as PropertyAttachment));
    } catch (err: any) {
      console.error('Failed to fetch property attachments:', err);
      // Fallback in case index is not built yet
      try {
        const q2 = query(
          collection(db, 'property_attachments'),
          where('propertyId', '==', propertyId)
        );
        const snap = await getDocs(q2);
        const data = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as PropertyAttachment);
        data.sort((a, b) => {
          const tA = a.createdAt?.seconds || 0;
          const tB = b.createdAt?.seconds || 0;
          return tB - tA;
        });
        setAttachments(data);
      } catch (fallbackErr: any) {
        setError(fallbackErr.message || 'Failed to load attachments.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [user, propertyId]);

  useEffect(() => {
    fetchAttachments();
  }, [fetchAttachments]);

  const addAttachment = async (
    attachment: Omit<PropertyAttachment, 'id' | 'ownerUid' | 'ownerEmail' | 'createdAt'>
  ) => {
    if (!user) throw new Error('Authentication required.');
    const id = crypto.randomUUID();
    const newAttachment: PropertyAttachment = {
      ...attachment,
      id,
      ownerUid: user.uid,
      ownerEmail: user.email || 'unknown',
      createdAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'property_attachments', id), newAttachment);
    await fetchAttachments();
    return id;
  };

  const removeAttachment = async (id: string) => {
    if (!user) throw new Error('Authentication required.');
    await deleteDoc(doc(db, 'property_attachments', id));
    await fetchAttachments();
  };

  return {
    attachments,
    isLoading,
    error,
    addAttachment,
    removeAttachment,
    refreshAttachments: fetchAttachments,
  };
}
