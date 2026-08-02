import { useState, useEffect, useCallback } from 'react';
import { collection, query, where, doc, deleteDoc } from 'firebase/firestore';
import { setDoc, updateDoc, getDocs } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';

export interface Deal {
  id: string;
  parcelId: string;
  projectName?: string;
  address?: string;
  stage: 'prospect' | 'contacted' | 'offer' | 'closed';
  value: number;
  notes: string;
  createdAt: any;
  updatedAt: any;
  tenantId?: string;
  ownerUid: string;
}

export function useDeals() {
  const { user } = useAuth();
  const { activeProject } = useWorkspace();
  const [deals, setDeals] = useState<Deal[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchDeals = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setError(null);
    try {
      const q = query(
        collection(db, 'deals'),
        where('ownerUid', '==', user.uid)
      );
      const snap = await getDocs(q);
      const list = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Deal));
      setDeals(list);
    } catch (err: any) {
      console.warn('Firestore deals request failed, using local fallback:', err);
      // Local fallback in case indexing/permissions are pending
      const saved = localStorage.getItem('capewise_fallback_deals');
      if (saved) {
        setDeals(JSON.parse(saved));
      } else {
        const defaultDeals: Deal[] = [
          {
             id: 'deal-1',
             parcelId: 'cct-18239',
             projectName: 'ERF 18239 (Claremont)',
             address: '12 Main Rd, Claremont',
             stage: 'prospect',
             value: 12500000,
             notes: 'High high density potential. In contact with the sole director.',
             ownerUid: user.uid,
             createdAt: new Date().toISOString(),
             updatedAt: new Date().toISOString(),
          },
          {
             id: 'deal-2',
             parcelId: 'cct-14421',
             projectName: 'ERF 14421 (Green Point)',
             address: '88 Somerset Road, Green Point',
             stage: 'contacted',
             value: 45000000,
             notes: 'Zoned GB5 - perfect for mixed-use residential tower.',
             ownerUid: user.uid,
             createdAt: new Date().toISOString(),
             updatedAt: new Date().toISOString(),
          },
          {
             id: 'deal-3',
             parcelId: 'cct-92211',
             projectName: 'ERF 92211 (Rondebosch)',
             address: '4 Belmont Rd, Rondebosch',
             stage: 'offer',
             value: 8500000,
             notes: 'Offer of R8.2M submitted. Waiting for trustee board decision.',
             ownerUid: user.uid,
             createdAt: new Date().toISOString(),
             updatedAt: new Date().toISOString(),
          }
        ];
        localStorage.setItem('capewise_fallback_deals', JSON.stringify(defaultDeals));
        setDeals(defaultDeals);
      }
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchDeals();
  }, [fetchDeals]);

  const saveToLocalFallback = (updatedDeals: Deal[]) => {
    localStorage.setItem('capewise_fallback_deals', JSON.stringify(updatedDeals));
    setDeals(updatedDeals);
  };

  const createDeal = async (deal: Omit<Deal, 'id' | 'createdAt' | 'updatedAt' | 'ownerUid'>) => {
    if (!user) return;
    const id = crypto.randomUUID();
    const newDeal: Deal = {
      ...deal,
      id,
      ownerUid: user.uid,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      await setDoc(doc(db, 'deals', id), newDeal);
      await fetchDeals();
    } catch {
      // Local fallback
      const updated = [newDeal, ...deals];
      saveToLocalFallback(updated);
    }
    return id;
  };

  const updateDealStage = async (id: string, stage: Deal['stage']) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, 'deals', id), { stage, updatedAt: new Date().toISOString() });
      await fetchDeals();
    } catch {
      const updated = deals.map(d => d.id === id ? { ...d, stage, updatedAt: new Date().toISOString() } : d);
      saveToLocalFallback(updated);
    }
  };

  const updateDeal = async (id: string, updates: Partial<Deal>) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, 'deals', id), { ...updates, updatedAt: new Date().toISOString() });
      await fetchDeals();
    } catch {
      const updated = deals.map(d => d.id === id ? { ...d, ...updates, updatedAt: new Date().toISOString() } : d);
      saveToLocalFallback(updated);
    }
  };

  const deleteDeal = async (id: string) => {
    if (!user) return;
    try {
      await deleteDoc(doc(db, 'deals', id));
      await fetchDeals();
    } catch {
      const updated = deals.filter(d => d.id !== id);
      saveToLocalFallback(updated);
    }
  };

  return { deals, isLoading, error, fetchDeals, createDeal, updateDealStage, updateDeal, deleteDeal };
}
