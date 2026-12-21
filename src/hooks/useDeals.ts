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
 *   - Added robust sessionStorage fallback for guest/unauthenticated users so
 *     deals created in the map or table persist across route transitions.
 *   - 2026-09-04: Silenced permission warning spam in dev mode when using local fallback.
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

const SESSION_STORAGE_KEY = 'capewise_session_deals';

function getSessionDeals(): DealRecord[] {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSessionDeals(deals: DealRecord[]): void {
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(deals));
  } catch {
    // Ignore storage quota or disabled errors
  }
}

/**
 * @deprecated Alias for backward compat — import DealRecord from @/types/domain for new code.
 * Inline 6-stage union kept only so older call sites type-check while migrating.
 */
export type Deal = DealRecord;
/** Canonical 10-stage pipeline — strict union, not string. */
export type { DealStage, DealRecord } from '@/types/domain';

export type DealMutationOperation = 'create' | 'update' | 'updateStage' | 'delete';

export class DealMutationError extends Error {
  public readonly operation: DealMutationOperation;
  public readonly cause?: unknown;

  constructor(operation: DealMutationOperation, message: string, cause?: unknown) {
    super(message);
    this.name = 'DealMutationError';
    this.operation = operation;
    this.cause = cause;
  }
}

export function useDeals() {
  const { user } = useAuth();
  const { activeProject } = useWorkspace();
  const [deals, setDeals] = useState<Deal[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchDeals = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      if (user) {
        const q = query(
          collection(db, 'deals'),
          where('ownerUid', '==', user.uid)
        );
        const snap = await getDocs(q);
        const firestoreList = snap.docs.map(d => {
          const raw = { id: d.id, ...d.data() } as DealRecord & { stage: string };
          const stage = normalizeDealStage(String(raw.stage));
          return { ...raw, stage } as DealRecord;
        });

        const localList = getSessionDeals().map(d => ({
          ...d,
          stage: normalizeDealStage(String(d.stage)),
        }));

        // Combine and deduplicate by id (firestore wins on match)
        const combinedMap = new Map<string, DealRecord>();
        for (const d of localList) {
          combinedMap.set(d.id, d);
        }
        for (const d of firestoreList) {
          combinedMap.set(d.id, d);
        }

        setDeals(Array.from(combinedMap.values()) as Deal[]);
        return;
      }

      // Guest / unauthenticated session fallback
      const localList = getSessionDeals().map(d => ({
        ...d,
        stage: normalizeDealStage(String(d.stage)),
      }));
      setDeals(localList as Deal[]);
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to load deals. Please check your connection and retry.';
      console.warn('Error loading deals:', err);
      setError(message);
      setDeals([]);
    } finally {
      setIsLoading(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    fetchDeals();
  }, [fetchDeals]);

  const createDeal = async (deal: Omit<DealRecord, 'id' | 'createdAt' | 'updatedAt' | 'ownerUid'>) => {
    const id = crypto.randomUUID();
    const normalizedStage = deal.stage ? normalizeDealStage(String(deal.stage)) : ('lead' as DealStage);
    const newDeal = {
      ...deal,
      stage: normalizedStage,
      id,
      ownerUid: user?.uid || 'guest-analyst',
      tenantId: (deal as any).tenantId || (user as any)?.tenantId || activeProject?.tenantId || 'tenant_companya',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as DealRecord;

    if (user) {
      try {
        await setDoc(doc(db, 'deals', id), newDeal);
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Failed to create deal in Firestore.';
        throw new DealMutationError('create', message, err);
      }
      setDeals(prev => [newDeal, ...prev.filter(d => d.id !== id)]);
      await fetchDeals();
      return id;
    }

    // Guest / unauthenticated offline session persistence
    const currentSession = getSessionDeals();
    saveSessionDeals([newDeal, ...currentSession.filter(d => d.id !== id)]);
    await fetchDeals();
    return id;
  };

  const updateDealStage = async (id: string, stage: DealStage | string) => {
    const normalized = normalizeDealStage(String(stage));
    const now = new Date().toISOString();

    if (user) {
      try {
        await updateDoc(doc(db, 'deals', id), { stage: normalized, updatedAt: now });
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Failed to update deal stage.';
        throw new DealMutationError('updateStage', message, err);
      }
      setDeals(prev => prev.map(d => d.id === id ? { ...d, stage: normalized, updatedAt: now } : d));
      return;
    }

    const currentSession = getSessionDeals();
    const existingIndex = currentSession.findIndex(d => d.id === id);
    if (existingIndex >= 0) {
      currentSession[existingIndex].stage = normalized;
      currentSession[existingIndex].updatedAt = now;
      saveSessionDeals(currentSession);
    }

    setDeals(prev => prev.map(d => d.id === id ? { ...d, stage: normalized, updatedAt: now } : d));
  };

  const updateDeal = async (id: string, updates: Partial<DealRecord> & { stage?: string }) => {
    const normalizedUpdates: Partial<DealRecord> = { ...updates } as Partial<DealRecord>;
    if (updates.stage) normalizedUpdates.stage = normalizeDealStage(String(updates.stage));
    const now = new Date().toISOString();

    if (user) {
      try {
        await updateDoc(doc(db, 'deals', id), { ...normalizedUpdates, updatedAt: now });
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Failed to update deal.';
        throw new DealMutationError('update', message, err);
      }
      setDeals(prev => prev.map(d => d.id === id ? { ...d, ...normalizedUpdates, updatedAt: now } : d));
      return;
    }

    const currentSession = getSessionDeals();
    const existingIndex = currentSession.findIndex(d => d.id === id);
    if (existingIndex >= 0) {
      currentSession[existingIndex] = { ...currentSession[existingIndex], ...normalizedUpdates, updatedAt: now };
      saveSessionDeals(currentSession);
    }

    setDeals(prev => prev.map(d => d.id === id ? { ...d, ...normalizedUpdates, updatedAt: now } : d));
  };

  const deleteDeal = async (id: string) => {
    if (user) {
      try {
        await deleteDoc(doc(db, 'deals', id));
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Failed to delete deal.';
        throw new DealMutationError('delete', message, err);
      }
      setDeals(prev => prev.filter(d => d.id !== id));
      return;
    }

    const currentSession = getSessionDeals();
    saveSessionDeals(currentSession.filter(d => d.id !== id));
    setDeals(prev => prev.filter(d => d.id !== id));
  };

  return { deals, isLoading, error, fetchDeals, createDeal, updateDealStage, updateDeal, deleteDeal };
}
