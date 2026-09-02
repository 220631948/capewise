/**
 * ============================================================
 * FILE: src/hooks/useDeals.ts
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

/**
 * ============================================================
 * FILE: src/hooks/useDeals.ts
 * PURPOSE:
 *   Manages property deal pipeline records persisted in the Firestore `deals`
 *   collection, scoped to the signed-in user (ownerUid).
 *   Provides fetch, create, update, stage-update, and delete operations with a
 *   graceful error fallback when Firestore writes fail.
 *
 * RESPONSIBILITIES:
 *   - Fetch deals owned by the current user
 *   - Create, update, and delete deals
 *   - Update the deal stage through the pipeline
 *   - Surface non-persisted-write warnings to the user
 *
 * ARCHITECTURE ROLE:
 *   Deal pipeline data-access hook used by CRM-style deal tracking UI.
 *
 * KEY ELEMENTS:
 *   - Deal interface
 *   - useDeals()
 *   - fetchDeals / createDeal / updateDeal / updateDealStage / deleteDeal
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, updateDoc, getDocs)
 *   - @/lib/firebase (db)
 *   - @/contexts/AuthContext, @/contexts/WorkspaceContext
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user (ownerUid filter)
 *   Output:
 *     deals list; writes to the `deals` collection
 *
 * CHANGE NOTES:
 *   - Uses getDocs (not a listener); UI must call fetchDeals to refresh
 *   - Timestamps stored as ISO strings rather than serverTimestamp
 *
 * AI AGENT NOTES:
 *   - activeProject is destructured but not used in the current implementation.
 * ============================================================
 */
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

  const createDeal = async (deal: Omit<Deal, 'id' | 'createdAt' | 'updatedAt' | 'ownerUid'>) => {
    if (!user) throw new Error('User not authenticated');
    const id = crypto.randomUUID();
    const newDeal: Deal = {
      ...deal,
      id,
      ownerUid: user.uid,
      tenantId: deal.tenantId || (user as any).tenantId || activeProject?.tenantId || 'tenant_companya',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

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

  const updateDealStage = async (id: string, stage: Deal['stage']) => {
    if (!user) throw new Error('User not authenticated');
    try {
      await updateDoc(doc(db, 'deals', id), { stage, updatedAt: new Date().toISOString() });
      await fetchDeals();
    } catch (err: any) {
      console.error('Failed to update deal stage:', err);
      setError('Failed to update deal stage. No changes were persisted.');
      throw err;
    }
  };

  const updateDeal = async (id: string, updates: Partial<Deal>) => {
    if (!user) throw new Error('User not authenticated');
    try {
      await updateDoc(doc(db, 'deals', id), { ...updates, updatedAt: new Date().toISOString() });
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
