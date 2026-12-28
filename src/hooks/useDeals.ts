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
 *   - UseDealsOptions, DealStageUpdateInput, DealBatchMutationResult
 *   - useDeals(optionsOrDeps?)
 *   - fetchDeals / createDeal / updateDeal / updateDealStage / updateDealStagesBatch / deleteDeal
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, updateDoc, getDocs, commitBatchOperations)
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
  commitBatchOperations,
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
  removePendingDealOperations,
  replayPendingDealQueue,
  writePendingDealQueue,
  type DealMutationResult,
  type DealMutationStatus,
  type PendingDealOperation,
  type RetryPendingSyncResult,
} from '@/lib/dealSyncQueue';

const SESSION_STORAGE_KEY = 'capewise_session_deals';

function getSessionDeals(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): DealRecord[] {
  try {
    const target = storage !== undefined ? storage : sessionStorage;
    if (!target) return [];
    const raw = target.getItem(SESSION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSessionDeals(
  deals: DealRecord[],
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): boolean {
  try {
    const target = storage !== undefined ? storage : sessionStorage;
    if (!target) return false;
    target.setItem(SESSION_STORAGE_KEY, JSON.stringify(deals));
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

export interface DealStageUpdateInput {
  id: string;
  stage: DealStage | string;
}

export interface DealBatchMutationResult {
  status: DealMutationStatus;
  dealIds: string[];
  persistedCount: number;
  stagedCount: number;
  failedCount: number;
  error?: string;
}

export interface UseDealsDeps {
  setDoc?: typeof setDoc;
  updateDoc?: typeof updateDoc;
  getDocs?: typeof getDocs;
  deleteDoc?: typeof deleteDoc;
  commitBatchOperations?: typeof commitBatchOperations;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  sessionStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

export interface UseDealsOptions {
  enabled?: boolean;
  deps?: UseDealsDeps;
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

export function useDeals(optionsOrDeps?: UseDealsOptions | UseDealsDeps) {
  const isOptions =
    optionsOrDeps !== undefined &&
    ('enabled' in optionsOrDeps || 'deps' in optionsOrDeps);
  const enabled = isOptions ? (optionsOrDeps.enabled ?? true) : true;
  const resolvedDeps: UseDealsDeps | undefined = isOptions
    ? optionsOrDeps.deps
    : (optionsOrDeps as UseDealsDeps | undefined);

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
  const depsRef = useRef(resolvedDeps);
  depsRef.current = resolvedDeps;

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
      setPendingSyncItems(readPendingDealQueue(user.uid, effectiveTenantId, depsRef.current?.storage));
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
        const getDocsFn = depsRef.current?.getDocs ?? getDocs;
        const snap = await getDocsFn(q);
        const firestoreList = snap.docs.map(d => {
          const raw = { id: d.id, ...d.data() } as DealRecord & { stage: string };
          const stage = normalizeDealStage(String(raw.stage));
          return { ...raw, stage } as DealRecord;
        });

        const queued = readPendingDealQueue(user.uid, effectiveTenantId, depsRef.current?.storage);
        const { mergedDeals, remainingPending, prunedCount } = mergeDealsWithPendingQueue(
          firestoreList,
          queued,
        );

        if (prunedCount > 0) {
          writePendingDealQueue(user.uid, effectiveTenantId, remainingPending, depsRef.current?.storage);
          notifyQueueUpdated(user.uid, effectiveTenantId);
        }
        setPendingSyncItems(remainingPending);
        setDeals(mergedDeals);
        return;
      }

      // Guest / unauthenticated session fallback
      const localList = getSessionDeals(depsRef.current?.sessionStorage).map(d => ({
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
        const queued = readPendingDealQueue(user.uid, effectiveTenantId, depsRef.current?.storage);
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
  }, [user, effectiveTenantId, notifyQueueUpdated]);

  // Manage guest session loading, disabled state, and authenticated loading flag
  useEffect(() => {
    if (!enabled) {
      setIsLoading(false);
      return;
    }

    if (!user?.uid) {
      const localList = getSessionDeals(depsRef.current?.sessionStorage).map((d) => ({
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

      const queued = readPendingDealQueue(user.uid, effectiveTenantId, depsRef.current?.storage);
      const { mergedDeals, remainingPending, prunedCount } = mergeDealsWithPendingQueue(
        firestoreList,
        queued,
      );

      if (prunedCount > 0) {
        writePendingDealQueue(user.uid, effectiveTenantId, remainingPending, depsRef.current?.storage);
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
        const queued = readPendingDealQueue(user.uid, effectiveTenantId, depsRef.current?.storage);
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
      const setDocFn = depsRef.current?.setDoc ?? setDoc;
      const queueStorage = depsRef.current?.storage;
      try {
        await setDocFn(doc(db, 'deals', id), newDeal);
      } catch (err: unknown) {
        const message = formatDealErrorMessage(err, 'Failed to save deal.');
        const classification = classifyDealWriteError(err);

        if (classification === 'transient') {
          const staged = enqueuePendingDealCreate(user.uid, effectiveTenantId, newDeal, message, queueStorage);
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

      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id, queueStorage);
      setPendingSyncItems(remaining);
      notifyQueueUpdated(user.uid, effectiveTenantId);
      setDeals(prev => [newDeal, ...prev.filter(d => d.id !== id)]);
      return { status: 'persisted', dealId: id };
    }

    // Guest / unauthenticated offline session persistence
    const currentSession = getSessionDeals(depsRef.current?.sessionStorage);
    const saved = saveSessionDeals(
      [newDeal, ...currentSession.filter(d => d.id !== id)],
      depsRef.current?.sessionStorage,
    );
    if (!saved) {
      return {
        status: 'failed',
        dealId: null,
        error: 'Unable to save deal in browser session storage (storage quota exceeded or unavailable).',
      };
    }
    setDeals(prev => [newDeal, ...prev.filter(d => d.id !== id)]);
    return { status: 'staged_locally', dealId: id };
  }, [user, effectiveTenantId, notifyQueueUpdated]);

  const updateDealStage = useCallback(async (
    id: string,
    stage: DealStage | string,
  ): Promise<DealMutationResult> => {
    const normalized = normalizeDealStage(String(stage));
    const now = new Date().toISOString();

    if (user) {
      const setDocFn = depsRef.current?.setDoc ?? setDoc;
      const updateDocFn = depsRef.current?.updateDoc ?? updateDoc;
      const queueStorage = depsRef.current?.storage;
      const queued = readPendingDealQueue(user.uid, effectiveTenantId, queueStorage);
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
          await setDocFn(doc(db, 'deals', id), updatedDraft);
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
              queueStorage,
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

        const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id, queueStorage);
        setPendingSyncItems(remaining);
        notifyQueueUpdated(user.uid, effectiveTenantId);
        setDeals(prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
        return { status: 'persisted', dealId: id };
      }

      try {
        await updateDocFn(doc(db, 'deals', id), { stage: normalized, updatedAt: now });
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
            queueStorage,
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

      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id, queueStorage);
      setPendingSyncItems(remaining);
      notifyQueueUpdated(user.uid, effectiveTenantId);
      setDeals(prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
      return { status: 'persisted', dealId: id };
    }

    const currentSession = getSessionDeals(depsRef.current?.sessionStorage);
    const existingIndex = currentSession.findIndex(d => d.id === id);
    if (existingIndex >= 0) {
      currentSession[existingIndex].stage = normalized;
      currentSession[existingIndex].updatedAt = now;
      if (!saveSessionDeals(currentSession, depsRef.current?.sessionStorage)) {
        return {
          status: 'failed',
          dealId: id,
          error: 'Unable to save stage update in browser session storage.',
        };
      }
    }

    setDeals(prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
    return { status: 'staged_locally', dealId: id };
  }, [user, effectiveTenantId, notifyQueueUpdated]);

  const updateDealStagesBatch = useCallback(async (
    updates: ReadonlyArray<DealStageUpdateInput>,
  ): Promise<DealBatchMutationResult> => {
    if (updates.length === 0) {
      return {
        status: 'persisted',
        dealIds: [],
        persistedCount: 0,
        stagedCount: 0,
        failedCount: 0,
      };
    }

    const normalizedById = new Map<string, DealStage>();
    for (const entry of updates) {
      if (!entry.id) continue;
      normalizedById.set(entry.id, normalizeDealStage(String(entry.stage)));
    }

    const targetIds = Array.from(normalizedById.keys());
    if (targetIds.length === 0) {
      return {
        status: 'persisted',
        dealIds: [],
        persistedCount: 0,
        stagedCount: 0,
        failedCount: 0,
      };
    }

    const now = new Date().toISOString();

    if (user) {
      const queueStorage = depsRef.current?.storage;
      const commitBatchFn = depsRef.current?.commitBatchOperations ?? commitBatchOperations;
      const queued = readPendingDealQueue(user.uid, effectiveTenantId, queueStorage);
      const pendingCreateById = new Map<string, Extract<PendingDealOperation, { type: 'create' }>>();
      for (const item of queued) {
        if (item.type === 'create') {
          pendingCreateById.set(item.dealId, item);
        }
      }

      const operations: BatchWriteOperation[] = targetIds.map((id) => {
        const stage = normalizedById.get(id)!;
        const pendingCreate = pendingCreateById.get(id);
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
        await commitBatchFn(db, operations);
      } catch (err: unknown) {
        const message = formatDealErrorMessage(err, 'Failed to update deal stages.');
        const classification = classifyDealWriteError(err);

        if (classification === 'transient') {
          const staged = enqueuePendingStageUpdatesBatch(
            user.uid,
            effectiveTenantId,
            targetIds.map((id) => ({ dealId: id, stage: normalizedById.get(id)! })),
            now,
            message,
            queueStorage,
            queued,
          );
          if (!staged.ok) {
            return {
              status: 'failed',
              dealIds: targetIds,
              persistedCount: 0,
              stagedCount: 0,
              failedCount: targetIds.length,
              error: staged.error,
            };
          }
          setPendingSyncItems(staged.items);
          setDeals((prev) =>
            prev.map((d) => {
              const nextStage = normalizedById.get(d.id);
              return nextStage ? { ...d, stage: nextStage, updatedAt: now } : d;
            }),
          );
          notifyQueueUpdated(user.uid, effectiveTenantId);
          return {
            status: 'staged_locally',
            dealIds: targetIds,
            persistedCount: 0,
            stagedCount: targetIds.length,
            failedCount: 0,
            error: message,
          };
        }

        return {
          status: 'failed',
          dealIds: targetIds,
          persistedCount: 0,
          stagedCount: 0,
          failedCount: targetIds.length,
          error: message,
        };
      }

      const targetIdSet = new Set(targetIds);
      const { items: remaining } = removePendingDealOperations(
        user.uid,
        effectiveTenantId,
        targetIdSet,
        queueStorage,
        queued,
      );
      setPendingSyncItems(remaining);
      notifyQueueUpdated(user.uid, effectiveTenantId);
      setDeals((prev) =>
        prev.map((d) => {
          const nextStage = normalizedById.get(d.id);
          return nextStage ? { ...d, stage: nextStage, updatedAt: now } : d;
        }),
      );
      return {
        status: 'persisted',
        dealIds: targetIds,
        persistedCount: targetIds.length,
        stagedCount: 0,
        failedCount: 0,
      };
    }

    // Guest / unauthenticated session persistence: single read, Map update, single write, single state update
    const guestStorage = depsRef.current?.sessionStorage;
    const currentSession = getSessionDeals(guestStorage);
    const sessionById = new Map<string, DealRecord>();
    for (const d of currentSession) {
      sessionById.set(d.id, d);
    }
    let sessionChanged = false;
    for (const [id, nextStage] of normalizedById.entries()) {
      const existing = sessionById.get(id);
      if (existing) {
        sessionById.set(id, { ...existing, stage: nextStage, updatedAt: now });
        sessionChanged = true;
      }
    }
    if (sessionChanged && !saveSessionDeals(Array.from(sessionById.values()), guestStorage)) {
      return {
        status: 'failed',
        dealIds: targetIds,
        persistedCount: 0,
        stagedCount: 0,
        failedCount: targetIds.length,
        error: 'Unable to save stage updates in browser session storage.',
      };
    }

    setDeals((prev) =>
      prev.map((d) => {
        const nextStage = normalizedById.get(d.id);
        return nextStage ? { ...d, stage: nextStage, updatedAt: now } : d;
      }),
    );
    return {
      status: 'staged_locally',
      dealIds: targetIds,
      persistedCount: 0,
      stagedCount: targetIds.length,
      failedCount: 0,
    };
  }, [user, effectiveTenantId, notifyQueueUpdated]);

  const retryPendingSync = useCallback(async (targetDealId?: string): Promise<RetryPendingSyncResult> => {
    if (!user?.uid) {
      return { syncedCount: 0, failedCount: 0, remainingCount: 0, errors: [] };
    }
    const queueStorage = depsRef.current?.storage;
    if (isSyncingRef.current) {
      const current = readPendingDealQueue(user.uid, effectiveTenantId, queueStorage);
      return { syncedCount: 0, failedCount: 0, remainingCount: current.length, errors: [] };
    }

    isSyncingRef.current = true;
    setIsSyncingPending(true);
    try {
      const setDocFn = depsRef.current?.setDoc ?? setDoc;
      const updateDocFn = depsRef.current?.updateDoc ?? updateDoc;
      const { result, remainingItems } = await replayPendingDealQueue(
        user.uid,
        effectiveTenantId,
        {
          persistCreate: async (queuedDeal) => {
            await setDocFn(doc(db, 'deals', queuedDeal.id), queuedDeal);
          },
          persistStageUpdate: async (dealId, stage, updatedAt) => {
            await updateDocFn(doc(db, 'deals', dealId), { stage, updatedAt });
          },
        },
        { targetDealId, storage: queueStorage },
      );

      setPendingSyncItems(remainingItems);
      notifyQueueUpdated(user.uid, effectiveTenantId);

      return result;
    } finally {
      isSyncingRef.current = false;
      setIsSyncingPending(false);
    }
  }, [user?.uid, effectiveTenantId, notifyQueueUpdated]);

  const updateDeal = async (id: string, updates: Partial<DealRecord> & { stage?: string }) => {
    const normalizedUpdates: Partial<DealRecord> = { ...updates } as Partial<DealRecord>;
    if (updates.stage) normalizedUpdates.stage = normalizeDealStage(String(updates.stage));
    const now = new Date().toISOString();

    if (user) {
      const updateDocFn = depsRef.current?.updateDoc ?? updateDoc;
      try {
        await updateDocFn(doc(db, 'deals', id), { ...normalizedUpdates, updatedAt: now });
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

    const currentSession = getSessionDeals(depsRef.current?.sessionStorage);
    const existingIndex = currentSession.findIndex(d => d.id === id);
    if (existingIndex >= 0) {
      currentSession[existingIndex] = { ...currentSession[existingIndex], ...normalizedUpdates, updatedAt: now };
      saveSessionDeals(currentSession, depsRef.current?.sessionStorage);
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
