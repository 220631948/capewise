/**
 * ============================================================
 * FILE: src/hooks/useDeals.ts
 * PURPOSE:
 *   Manages property deal pipeline records persisted in the Firestore `deals`
 *   collection, scoped to the signed-in user (ownerUid).
 *   Canonical deal types are imported from src/types/domain.ts (FOUNDATION seam).
 *   Provides fetch, create, update, stage-update, and delete operations with
 *   legacy stage normalization and Firestore-compatible error fallbacks.
 *
 * RESPONSIBILITIES:
 *   - Fetch deals owned by the current user (with legacy stage normalization)
 *   - Create, update, and delete DealRecord entries
 *   - Update the deal stage through the 10-stage pipeline
 *   - Surface non-persisted-write warnings to the user
 *
 * ARCHITECTURE ROLE:
 *   Deal pipeline data-access hook used by CRM-style deal tracking UI.
 *   Types are re-exported from the canonical domain seam.
 *
 * KEY ELEMENTS:
 *   - Deal (deprecated alias -> DealRecord for backward compat)
 *   - DealStage, DealRecord (canonical, re-exported from domain.ts)
 *   - useDeals()
 *   - fetchDeals / createDeal / updateDeal / updateDealStage / deleteDeal
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, updateDoc, getDocs)
 *   - @/lib/firebase (db)
 *   - @/contexts/AuthContext, @/contexts/WorkspaceContext
 *   - @/types/domain (DealRecord, DealStage, normalizeDealStage — canonical)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user (ownerUid filter)
 *   Output:
 *     deals list (DealRecord[]); writes to the `deals` collection
 *
 * CHANGE NOTES:
 *   - Uses getDocs (not a listener); UI must call fetchDeals to refresh
 *   - Timestamps stored as ISO strings rather than serverTimestamp
 *   - Deal inline definition deprecated in favor of DealRecord/DealStage from
 *     domain.ts; legacy stage strings are normalized on read to prevent
 *     Firestore divergence.
 *   - Keep the Deal alias exported so DealsPage and older imports compile.
 *
 * AI AGENT NOTES:
 *   - activeProject is destructured but not used beyond tenantId fallback.
 *   - Do NOT re-declare Deal/DealStage here — import from @/types/domain.
 * ============================================================
 */
import { useState, useEffect, useCallback } from 'react';
import { collection, query, where, doc, deleteDoc } from 'firebase/firestore';
import { setDoc, updateDoc, getDocs } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import type { DealRecord, DealStage } from '@/types/domain';
import { normalizeDealStage } from '@/types/domain';

/**
 * @deprecated Alias for backward compat — import DealRecord from @/types/domain for new code.
 * Inline 6-stage union kept only so older call sites type-check while migrating.
 */
export type Deal = DealRecord;
/** Canonical 10-stage pipeline — strict union, not string. */
export type { DealStage, DealRecord } from '@/types/domain';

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
      const list = snap.docs.map(d => {
        const raw = { id: d.id, ...d.data() } as DealRecord & { stage: string };
        const stage = normalizeDealStage(String(raw.stage));
        return { ...raw, stage } as DealRecord;
      });
      setDeals(list as Deal[]);
    } catch (err: any) {
      console.warn('Firestore deals request failed:', err);
      setError('Failed to load deals. Please check your connection and retry.');
      setDeals([]);
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchDeals();
  }, [fetchDeals]);

  const createDeal = async (deal: Omit<DealRecord, 'id' | 'createdAt' | 'updatedAt' | 'ownerUid'>) => {
    if (!user) throw new Error('User not authenticated');
    const id = crypto.randomUUID();
    const normalizedStage = deal.stage ? normalizeDealStage(String(deal.stage)) : ('lead' as DealStage);
    const newDeal = {
      ...deal,
      stage: normalizedStage,
      id,
      ownerUid: user.uid,
      tenantId: (deal as any).tenantId || (user as any).tenantId || activeProject?.tenantId || 'tenant_companya',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as DealRecord;

    try {
      await setDoc(doc(db, 'deals', id), newDeal);
      await fetchDeals();
      return id;
    } catch (err: any) {
      console.error('Failed to create deal:', err);
      setError('Failed to save deal. No changes were persisted.');
      throw err;
    }
  };

  const updateDealStage = async (id: string, stage: DealStage | string) => {
    if (!user) throw new Error('User not authenticated');
    const normalized = normalizeDealStage(String(stage));
    try {
      await updateDoc(doc(db, 'deals', id), { stage: normalized, updatedAt: new Date().toISOString() });
      await fetchDeals();
    } catch (err: any) {
      console.error('Failed to update deal stage:', err);
      setError('Failed to update deal stage. No changes were persisted.');
      throw err;
    }
  };

  const updateDeal = async (id: string, updates: Partial<DealRecord> & { stage?: string }) => {
    if (!user) throw new Error('User not authenticated');
    const normalizedUpdates: Partial<DealRecord> = { ...updates } as Partial<DealRecord>;
    if (updates.stage) normalizedUpdates.stage = normalizeDealStage(String(updates.stage));
    try {
      await updateDoc(doc(db, 'deals', id), { ...normalizedUpdates, updatedAt: new Date().toISOString() });
      await fetchDeals();
    } catch (err: any) {
      console.error('Failed to update deal:', err);
      setError('Failed to update deal. No changes were persisted.');
      throw err;
    }
  };

  const deleteDeal = async (id: string) => {
    if (!user) throw new Error('User not authenticated');
    try {
      await deleteDoc(doc(db, 'deals', id));
      await fetchDeals();
    } catch (err: any) {
      console.error('Failed to delete deal:', err);
      setError('Failed to delete deal. No changes were persisted.');
      throw err;
    }
  };

  return { deals, isLoading, error, fetchDeals, createDeal, updateDealStage, updateDeal, deleteDeal };
}
