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
 *   - DealStage, DealRecord (canonical, re-exported from domain.ts)
 *   - UseDealsOptions, DealStageBatchItem, DealBatchStageUpdateResult
 *   - useDeals(options?)
 *   - fetchDeals / createDeal / updateDeal / updateDealStage / updateDealStagesBatch / deleteDeal
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, updateDoc, getDocs, commitWriteBatch)
 *   - @/lib/firebase (db, auth)
 *   - @/hooks/useSafeFirestoreListener (useSafeFirestoreListener)
 *   - @/contexts/AuthContext, @/contexts/WorkspaceContext
 *   - @/types/domain (DealRecord, DealStage, normalizeDealStage — canonical)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user (ownerUid filter), optional { enabled }
 *   Output:
 *     deals list (DealRecord[]); live onSnapshot sync + chunked batch writes to `deals`
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Migrated from mount-time getDocs to shared live useSafeFirestoreListener
 *     keyed by `deals-${user.uid}`, added optional `{ enabled }` for write-only callers,
 *     added chunked `updateDealStagesBatch`, and removed post-mutation `fetchDeals()` rescans.
 *   - Timestamps stored as ISO strings rather than serverTimestamp
 *   - Deal inline definition deprecated in favor of DealRecord/DealStage from
 *     domain.ts; legacy stage strings are normalized on read to prevent
 *     Firestore divergence.
 *   - Keep the Deal alias exported so DealsPage and older imports compile.
 *   - Added robust sessionStorage fallback for guest/unauthenticated users so
 *     deals created in the map or table persist across route transitions.
 *   - 2026-09-04: Silenced permission warning spam in dev mode when using local fallback.
 *   - 2026-12-25: Added real user- and tenant-scoped localStorage staging queue,
 *     transient vs permanent Firestore error classification, structured mutation
 *     outcomes ('persisted' | 'staged_locally' | 'failed'), and idempotent retryPendingSync().
 *
 * AI AGENT NOTES:
 *   - activeProject is destructured for tenantId fallback alongside auth claims.
 *   - Do NOT re-declare Deal/DealStage here — import from @/types/domain.
 * ============================================================
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { collection, query, where, doc, deleteDoc } from 'firebase/firestore';
import {
  setDoc,
  updateDoc,
  getDocs,
  commitWriteBatch,
  type BatchWriteOperation,
} from '@/lib/safeFirestore';
import { db, auth } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useSafeFirestoreListener } from '@/hooks/useSafeFirestoreListener';
import type { DealRecord, DealStage } from '@/types/domain';
import { normalizeDealStage } from '@/types/domain';
import {
  classifyDealWriteError,
  enqueuePendingDealCreate,
  enqueuePendingStageUpdate,
  enqueuePendingStageUpdatesBatch,
  formatDealErrorMessage,
  mergeDealsWithPendingQueue,
  PENDING_DEALS_UPDATED_EVENT,
  readPendingDealQueue,
  removePendingDealOperation,
  removePendingDealOperationsBatch,
  replayPendingDealQueue,
  writePendingDealQueue,
  type DealMutationResult,
  type PendingDealOperation,
  type RetryPendingSyncResult,
} from '@/lib/dealSyncQueue';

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

function saveSessionDeals(deals: DealRecord[]): boolean {
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(deals));
    return true;
  } catch {
    return false;
  }
}

function notifyPendingDealsUpdated(ownerUid: string, tenantId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(PENDING_DEALS_UPDATED_EVENT, {
        detail: { ownerUid, tenantId },
      }),
    );
  } catch {
    // Non-fatal in non-DOM environments
  }
}

/** Canonical 10-stage pipeline — strict union, not string. */
export type { DealStage, DealRecord } from '@/types/domain';
export type {
  DealMutationStatus,
  DealMutationResult,
  PendingDealOperation,
  RetryPendingSyncResult,
} from '@/lib/dealSyncQueue';
export { classifyDealWriteError } from '@/lib/dealSyncQueue';

export type DealMutationOperation = 'create' | 'update' | 'updateStage' | 'delete';

export interface DealStageBatchItem {
  id: string;
  stage: DealStage | string;
}

export interface DealBatchStageUpdateResult {
  persistedIds: string[];
  stagedIds: string[];
  failedIds: string[];
  errors: string[];
}

export interface UseDealsDeps {
  setDoc: typeof setDoc;
  updateDoc: typeof updateDoc;
  getDocs: typeof getDocs;
  commitWriteBatch: typeof commitWriteBatch;
}

export interface UseDealsOptions {
  enabled?: boolean;
  deps?: Partial<UseDealsDeps>;
}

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

export function useDeals(options?: UseDealsOptions) {
  const enabled = options?.enabled ?? true;
  const writeSetDoc = options?.deps?.setDoc ?? setDoc;
  const writeUpdateDoc = options?.deps?.updateDoc ?? updateDoc;
  const readGetDocs = options?.deps?.getDocs ?? getDocs;
  const writeCommitBatch = options?.deps?.commitWriteBatch ?? commitWriteBatch;

  const { user, claims } = useAuth();
  const { activeProject } = useWorkspace();
  const hasFirebaseAuthUser = Boolean(auth.currentUser);
  const [deals, setDeals] = useState<DealRecord[]>([]);
  const [isLoading, setIsLoading] = useState(() => Boolean(enabled && user?.uid && hasFirebaseAuthUser));
  const [error, setError] = useState<string | null>(null);
  const [pendingSyncItems, setPendingSyncItems] = useState<PendingDealOperation[]>([]);
  const [isSyncingPending, setIsSyncingPending] = useState(false);
  const isSyncingRef = useRef(false);
  const isInternalQueueUpdateRef = useRef(false);

  const effectiveTenantId = useMemo(() => {
    const claimTenant = typeof claims?.tenantId === 'string' && claims.tenantId.trim() ? claims.tenantId : null;
    const userTenant =
      typeof (user as { tenantId?: unknown } | null)?.tenantId === 'string' &&
      String((user as { tenantId?: unknown } | null)?.tenantId).trim()
        ? String((user as { tenantId?: unknown } | null)?.tenantId)
        : null;
    const projectTenant =
      typeof activeProject?.tenantId === 'string' && activeProject.tenantId.trim()
        ? activeProject.tenantId
        : null;
    return claimTenant || userTenant || projectTenant || 'tenant_companya';
  }, [claims, user, activeProject]);

  const pendingDealIds = useMemo(
    () => new Set(pendingSyncItems.map((item) => item.dealId)),
    [pendingSyncItems],
  );

  const notifyQueueUpdated = useCallback((ownerUid: string, tenantId: string) => {
    isInternalQueueUpdateRef.current = true;
    try {
      notifyPendingDealsUpdated(ownerUid, tenantId);
    } finally {
      isInternalQueueUpdateRef.current = false;
    }
  }, []);

  // Sync local pending queue state whenever user/tenant changes or another hook instance writes to it
  useEffect(() => {
    if (!enabled || !user?.uid) {
      setPendingSyncItems([]);
      return;
    }

    const syncFromStorage = () => {
      setPendingSyncItems(readPendingDealQueue(user.uid, effectiveTenantId));
    };

    syncFromStorage();

    if (typeof window === 'undefined') return;
    const handleUpdated = (event: Event) => {
      if (isInternalQueueUpdateRef.current) return;
      const detail = (event as CustomEvent<{ ownerUid?: string; tenantId?: string }>).detail;
      if (!detail || (detail.ownerUid === user.uid && detail.tenantId === effectiveTenantId)) {
        syncFromStorage();
      }
    };
    window.addEventListener(PENDING_DEALS_UPDATED_EVENT, handleUpdated);
    return () => {
      window.removeEventListener(PENDING_DEALS_UPDATED_EVENT, handleUpdated);
    };
  }, [enabled, user?.uid, effectiveTenantId]);

  const fetchDeals = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      if (user) {
        const q = query(
          collection(db, 'deals'),
          where('ownerUid', '==', user.uid)
        );
        const snap = await readGetDocs(q);
        const firestoreList = snap.docs.map(d => {
          const raw = { id: d.id, ...d.data() } as DealRecord & { stage: string };
          const stage = normalizeDealStage(String(raw.stage));
          return { ...raw, stage } as DealRecord;
        });

        const queued = readPendingDealQueue(user.uid, effectiveTenantId);
        const { mergedDeals, remainingPending, prunedCount } = mergeDealsWithPendingQueue(
          firestoreList,
          queued,
        );

        if (prunedCount > 0) {
          writePendingDealQueue(user.uid, effectiveTenantId, remainingPending);
          notifyQueueUpdated(user.uid, effectiveTenantId);
        }
        setPendingSyncItems(remainingPending);
        setDeals(mergedDeals);
        return;
      }

      // Guest / unauthenticated session fallback
      const localList = getSessionDeals().map(d => ({
        ...d,
        stage: normalizeDealStage(String(d.stage)),
      }));
      setPendingSyncItems([]);
      setDeals(localList);
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to load deals. Please check your connection and retry.';
      console.warn('Error loading deals:', err);
      setError(message);

      if (user) {
        const queued = readPendingDealQueue(user.uid, effectiveTenantId);
        setPendingSyncItems(queued);
        const pendingCreatedDeals = queued
          .filter((item): item is Extract<PendingDealOperation, { type: 'create' }> => item.type === 'create')
          .map((item) => item.deal);
        setDeals(pendingCreatedDeals);
      } else {
        setDeals([]);
      }
    } finally {
      setIsLoading(false);
    }
  }, [user, effectiveTenantId, readGetDocs, notifyQueueUpdated]);

  // Manage guest session loading, disabled state, and authenticated loading flag
  useEffect(() => {
    if (!enabled) {
      setIsLoading(false);
      return;
    }

    if (!user?.uid) {
      const localList = getSessionDeals().map((d) => ({
        ...d,
        stage: normalizeDealStage(String(d.stage)),
      }));
      setPendingSyncItems([]);
      setDeals(localList);
      setError(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(hasFirebaseAuthUser);
    setError(null);
  }, [enabled, user?.uid, hasFirebaseAuthUser]);

  const dealsQuery = useMemo(
    () =>
      enabled && user?.uid
        ? query(collection(db, 'deals'), where('ownerUid', '==', user.uid))
        : null,
    [enabled, user?.uid],
  );

  const listenerId = enabled && user?.uid ? `deals-${user.uid}` : '';

  const listenerDeps = useMemo(
    () => [enabled, user?.uid ?? '', hasFirebaseAuthUser],
    [enabled, user?.uid, hasFirebaseAuthUser],
  );

  useSafeFirestoreListener(
    listenerId,
    dealsQuery,
    (snap) => {
      if (!user?.uid) return;
      const firestoreList = snap.docs.map((d) => {
        const raw = { id: d.id, ...d.data() } as DealRecord & { stage: string };
        const stage = normalizeDealStage(String(raw.stage));
        return { ...raw, stage } as DealRecord;
      });

      const queued = readPendingDealQueue(user.uid, effectiveTenantId);
      const { mergedDeals, remainingPending, prunedCount } = mergeDealsWithPendingQueue(
        firestoreList,
        queued,
      );

      if (prunedCount > 0) {
        writePendingDealQueue(user.uid, effectiveTenantId, remainingPending);
        notifyQueueUpdated(user.uid, effectiveTenantId);
      }
      setPendingSyncItems(remainingPending);
      setDeals(mergedDeals);
      setError(null);
      setIsLoading(false);
    },
    (err) => {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to load deals. Please check your connection and retry.';
      console.warn('Error loading deals:', err);
      setError(message);

      if (user?.uid) {
        const queued = readPendingDealQueue(user.uid, effectiveTenantId);
        setPendingSyncItems(queued);
        const pendingCreatedDeals = queued
          .filter((item): item is Extract<PendingDealOperation, { type: 'create' }> => item.type === 'create')
          .map((item) => item.deal);
        setDeals((prev) => (prev.length > 0 ? prev : pendingCreatedDeals));
      }
      setIsLoading(false);
    },
    listenerDeps,
  );

  const createDeal = useCallback(async (
    deal: Omit<DealRecord, 'id' | 'createdAt' | 'updatedAt' | 'ownerUid'>,
  ): Promise<DealMutationResult> => {
    const id = crypto.randomUUID();
    const normalizedStage = deal.stage ? normalizeDealStage(String(deal.stage)) : ('lead' as DealStage);
    const dealTenant =
      typeof (deal as { tenantId?: unknown }).tenantId === 'string' &&
      String((deal as { tenantId?: unknown }).tenantId).trim()
        ? String((deal as { tenantId?: unknown }).tenantId)
        : effectiveTenantId;
    const now = new Date().toISOString();
    const newDeal = {
      ...deal,
      stage: normalizedStage,
      id,
      ownerUid: user?.uid || 'guest-analyst',
      tenantId: dealTenant,
      createdAt: now,
      updatedAt: now,
    } as DealRecord;

    if (user) {
      try {
        await writeSetDoc(doc(db, 'deals', id), newDeal);
      } catch (err: unknown) {
        const message = formatDealErrorMessage(err, 'Failed to save deal.');
        const classification = classifyDealWriteError(err);

        if (classification === 'transient') {
          const staged = enqueuePendingDealCreate(user.uid, effectiveTenantId, newDeal, message);
          if (!staged.ok) {
            return {
              status: 'failed',
              dealId: null,
              error: staged.error,
            };
          }
          setPendingSyncItems(staged.items);
          setDeals(prev => [newDeal, ...prev.filter(d => d.id !== id)]);
          notifyQueueUpdated(user.uid, effectiveTenantId);
          return {
            status: 'staged_locally',
            dealId: id,
            error: message,
          };
        }

        return {
          status: 'failed',
          dealId: null,
          error: message,
        };
      }

      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
      setPendingSyncItems(remaining);
      notifyQueueUpdated(user.uid, effectiveTenantId);
      setDeals(prev => [newDeal, ...prev.filter(d => d.id !== id)]);
      return { status: 'persisted', dealId: id };
    }

    // Guest / unauthenticated offline session persistence
    const currentSession = getSessionDeals();
    const saved = saveSessionDeals([newDeal, ...currentSession.filter(d => d.id !== id)]);
    if (!saved) {
      return {
        status: 'failed',
        dealId: null,
        error: 'Unable to save deal in browser session storage (storage quota exceeded or unavailable).',
      };
    }
    setDeals(prev => [newDeal, ...prev.filter(d => d.id !== id)]);
    return { status: 'staged_locally', dealId: id };
  }, [user, effectiveTenantId, writeSetDoc, notifyQueueUpdated]);

  const updateDealStage = useCallback(async (
    id: string,
    stage: DealStage | string,
  ): Promise<DealMutationResult> => {
    const normalized = normalizeDealStage(String(stage));
    const now = new Date().toISOString();

    if (user) {
      const queued = readPendingDealQueue(user.uid, effectiveTenantId);
      const pendingCreate = queued.find(
        (item): item is Extract<PendingDealOperation, { type: 'create' }> =>
          item.dealId === id && item.type === 'create',
      );

      if (pendingCreate) {
        const updatedDraft: DealRecord = {
          ...pendingCreate.deal,
          stage: normalized,
          updatedAt: now,
        };
        try {
          await writeSetDoc(doc(db, 'deals', id), updatedDraft);
        } catch (err: unknown) {
          const message = formatDealErrorMessage(err, 'Failed to sync staged deal stage update.');
          const classification = classifyDealWriteError(err);
          if (classification === 'transient') {
            const staged = enqueuePendingStageUpdate(
              user.uid,
              effectiveTenantId,
              id,
              normalized,
              now,
              message,
            );
            if (!staged.ok) {
              return { status: 'failed', dealId: id, error: staged.error };
            }
            setPendingSyncItems(staged.items);
            setDeals(prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
            notifyQueueUpdated(user.uid, effectiveTenantId);
            return { status: 'staged_locally', dealId: id, error: message };
          }
          return { status: 'failed', dealId: id, error: message };
        }

        const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
        setPendingSyncItems(remaining);
        notifyQueueUpdated(user.uid, effectiveTenantId);
        setDeals(prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
        return { status: 'persisted', dealId: id };
      }

      try {
        await writeUpdateDoc(doc(db, 'deals', id), { stage: normalized, updatedAt: now });
      } catch (err: unknown) {
        const message = formatDealErrorMessage(err, 'Failed to update deal stage.');
        const classification = classifyDealWriteError(err);

        if (classification === 'transient') {
          const staged = enqueuePendingStageUpdate(
            user.uid,
            effectiveTenantId,
            id,
            normalized,
            now,
            message,
          );
          if (!staged.ok) {
            return { status: 'failed', dealId: id, error: staged.error };
          }
          setPendingSyncItems(staged.items);
          setDeals(prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
          notifyQueueUpdated(user.uid, effectiveTenantId);
          return { status: 'staged_locally', dealId: id, error: message };
        }

        return { status: 'failed', dealId: id, error: message };
      }

      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
      setPendingSyncItems(remaining);
      notifyQueueUpdated(user.uid, effectiveTenantId);
      setDeals(prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
      return { status: 'persisted', dealId: id };
    }

    const currentSession = getSessionDeals();
    const existingIndex = currentSession.findIndex(d => d.id === id);
    if (existingIndex >= 0) {
      currentSession[existingIndex].stage = normalized;
      currentSession[existingIndex].updatedAt = now;
      if (!saveSessionDeals(currentSession)) {
        return {
          status: 'failed',
          dealId: id,
          error: 'Unable to save stage update in browser session storage.',
        };
      }
    }

    setDeals(prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
    return { status: 'staged_locally', dealId: id };
  }, [user, effectiveTenantId, writeSetDoc, writeUpdateDoc, notifyQueueUpdated]);

  const updateDealStagesBatch = useCallback(async (
    updates: ReadonlyArray<DealStageBatchItem>,
  ): Promise<DealBatchStageUpdateResult> => {
    if (updates.length === 0) {
      return { persistedIds: [], stagedIds: [], failedIds: [], errors: [] };
    }

    const now = new Date().toISOString();
    const updateMap = new Map<string, DealStage>();
    for (const item of updates) {
      if (!item.id) continue;
      updateMap.set(item.id, normalizeDealStage(String(item.stage)));
    }

    const normalizedItems = Array.from(updateMap.entries()).map(([id, stage]) => ({ id, stage }));
    if (normalizedItems.length === 0) {
      return { persistedIds: [], stagedIds: [], failedIds: [], errors: [] };
    }
    const allIds = normalizedItems.map((item) => item.id);

    if (user) {
      const queued = readPendingDealQueue(user.uid, effectiveTenantId);
      const pendingCreatesById = new Map<string, Extract<PendingDealOperation, { type: 'create' }>>();
      for (const item of queued) {
        if (item.type === 'create') {
          pendingCreatesById.set(item.dealId, item);
        }
      }

      const operations: BatchWriteOperation[] = normalizedItems.map(({ id, stage }) => {
        const pendingCreate = pendingCreatesById.get(id);
        if (pendingCreate) {
          const updatedDraft: DealRecord = {
            ...pendingCreate.deal,
            stage,
            updatedAt: now,
          };
          return {
            type: 'set',
            reference: doc(db, 'deals', id),
            data: updatedDraft,
          };
        }
        return {
          type: 'update',
          reference: doc(db, 'deals', id),
          data: { stage, updatedAt: now },
        };
      });

      try {
        await writeCommitBatch(db, operations);
      } catch (err: unknown) {
        const message = formatDealErrorMessage(err, 'Failed to update deal stages.');
        const classification = classifyDealWriteError(err);

        if (classification === 'transient') {
          const staged = enqueuePendingStageUpdatesBatch(
            user.uid,
            effectiveTenantId,
            normalizedItems.map(({ id, stage }) => ({
              dealId: id,
              stage,
              updatedAt: now,
            })),
            message,
          );
          if (!staged.ok) {
            return {
              persistedIds: [],
              stagedIds: [],
              failedIds: allIds,
              errors: [staged.error || message],
            };
          }
          setPendingSyncItems(staged.items);
          setDeals((prev) =>
            prev.map((d) => {
              const nextStage = updateMap.get(d.id);
              return nextStage ? { ...d, stage: nextStage, updatedAt: now } : d;
            }),
          );
          notifyQueueUpdated(user.uid, effectiveTenantId);
          return {
            persistedIds: [],
            stagedIds: allIds,
            failedIds: [],
            errors: [message],
          };
        }

        return {
          persistedIds: [],
          stagedIds: [],
          failedIds: allIds,
          errors: [message],
        };
      }

      const { items: remaining, removedCount } = removePendingDealOperationsBatch(
        user.uid,
        effectiveTenantId,
        allIds,
      );
      if (removedCount > 0) {
        setPendingSyncItems(remaining);
        notifyQueueUpdated(user.uid, effectiveTenantId);
      }
      setDeals((prev) =>
        prev.map((d) => {
          const nextStage = updateMap.get(d.id);
          return nextStage ? { ...d, stage: nextStage, updatedAt: now } : d;
        }),
      );
      return {
        persistedIds: allIds,
        stagedIds: [],
        failedIds: [],
        errors: [],
      };
    }

    // Guest / unauthenticated session fallback
    const currentSession = getSessionDeals();
    let changed = false;
    const nextSession = currentSession.map((d) => {
      const nextStage = updateMap.get(d.id);
      if (!nextStage) return d;
      changed = true;
      return { ...d, stage: nextStage, updatedAt: now };
    });
    if (changed && !saveSessionDeals(nextSession)) {
      return {
        persistedIds: [],
        stagedIds: [],
        failedIds: allIds,
        errors: ['Unable to save stage updates in browser session storage.'],
      };
    }

    setDeals((prev) =>
      prev.map((d) => {
        const nextStage = updateMap.get(d.id);
        return nextStage ? { ...d, stage: nextStage, updatedAt: now } : d;
      }),
    );
    return {
      persistedIds: [],
      stagedIds: allIds,
      failedIds: [],
      errors: [],
    };
  }, [user, effectiveTenantId, writeCommitBatch, notifyQueueUpdated]);

  const retryPendingSync = useCallback(async (targetDealId?: string): Promise<RetryPendingSyncResult> => {
    if (!user?.uid) {
      return { syncedCount: 0, failedCount: 0, remainingCount: 0, errors: [] };
    }
    if (isSyncingRef.current) {
      const current = readPendingDealQueue(user.uid, effectiveTenantId);
      return { syncedCount: 0, failedCount: 0, remainingCount: current.length, errors: [] };
    }

    isSyncingRef.current = true;
    setIsSyncingPending(true);
    try {
      const { result, remainingItems } = await replayPendingDealQueue(
        user.uid,
        effectiveTenantId,
        {
          persistCreate: async (queuedDeal) => {
            await writeSetDoc(doc(db, 'deals', queuedDeal.id), queuedDeal);
          },
          persistStageUpdate: async (dealId, stage, updatedAt) => {
            await writeUpdateDoc(doc(db, 'deals', dealId), { stage, updatedAt });
          },
        },
        { targetDealId },
      );

      setPendingSyncItems(remainingItems);
      notifyQueueUpdated(user.uid, effectiveTenantId);

      return result;
    } finally {
      isSyncingRef.current = false;
      setIsSyncingPending(false);
    }
  }, [user?.uid, effectiveTenantId, writeSetDoc, writeUpdateDoc, notifyQueueUpdated]);

  const updateDeal = async (id: string, updates: Partial<DealRecord> & { stage?: string }) => {
    const normalizedUpdates: Partial<DealRecord> = { ...updates } as Partial<DealRecord>;
    if (updates.stage) normalizedUpdates.stage = normalizeDealStage(String(updates.stage));
    const now = new Date().toISOString();

    if (user) {
      try {
        await writeUpdateDoc(doc(db, 'deals', id), { ...normalizedUpdates, updatedAt: now });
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
      const queued = readPendingDealQueue(user.uid, effectiveTenantId);
      const isPendingCreateOnly = queued.some((item) => item.dealId === id && item.type === 'create');
      if (isPendingCreateOnly) {
        const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
        setPendingSyncItems(remaining);
        notifyQueueUpdated(user.uid, effectiveTenantId);
        setDeals(prev => prev.filter(d => d.id !== id));
        return;
      }

      try {
        await deleteDoc(doc(db, 'deals', id));
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Failed to delete deal.';
        throw new DealMutationError('delete', message, err);
      }
      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
      setPendingSyncItems(remaining);
      notifyQueueUpdated(user.uid, effectiveTenantId);
      setDeals(prev => prev.filter(d => d.id !== id));
      return;
    }

    const currentSession = getSessionDeals();
    saveSessionDeals(currentSession.filter(d => d.id !== id));
    setDeals(prev => prev.filter(d => d.id !== id));
  };

  return {
    deals,
    isLoading,
    error,
    pendingSyncItems,
    pendingDealIds,
    isSyncingPending,
    fetchDeals,
    createDeal,
    updateDealStage,
    updateDealStagesBatch,
    retryPendingSync,
    updateDeal,
    deleteDeal,
  };
}
