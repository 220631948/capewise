/**
 * ============================================================
 * FILE: src/hooks/useDeals.ts
 * PURPOSE:
 *   Manages property deal pipeline records persisted in the Firestore `deals`
 *   collection with real-time tenant-scoped `onSnapshot` subscriptions for
 *   organization users, solo `ownerUid` subscriptions, and guest fallbacks.
 *   Provides create, concurrency-safe update, stage update, soft-archive,
 *   restore, permanent delete, and offline queue reconciliation.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to tenant deals in real time via Firestore `onSnapshot`
 *     (cleanly unsubscribing on unmount and tenant switch)
 *   - Preserve locally staged offline edits when incoming `onSnapshot` events arrive
 *   - Enforce `updatedAt` optimistic concurrency checks before overwriting edits
 *   - Support soft-archive (`archivedAt`, `archivedByUid`), restore, and admin hard-delete
 *   - Replay queued create, stage, general update, and archive operations idempotently
 *
 * ARCHITECTURE ROLE:
 *   Primary deal pipeline data-access hook consumed by DealsPage, AddDealDialog,
 *   EditDealDialog, RightDetailDrawer, and parcel panels.
 *
 * KEY ELEMENTS:
 *   - DealStage, DealRecord (canonical, re-exported from domain.ts)
 *   - UpdateDealOptions
 *   - useDeals()
 *   - fetchDeals / createDeal / updateDeal / updateDealStage / updateDealStagesBatch / archiveDeal / restoreDeal / deleteDeal / retryPendingSync
 *
 * DEPENDENCIES:
 *   - firebase/firestore (collection, query, where, doc, onSnapshot)
 *   - @/lib/safeFirestore (setDoc, updateDoc, getDoc, getDocs, deleteDoc, commitBatchOperations)
 *   - @/lib/firebase (db)
 *   - @/contexts/AuthContext, @/contexts/WorkspaceContext
 *   - @/types/domain (DealRecord, DealStage, normalizeDealStage)
 *   - @/lib/dealSyncQueue
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user + effective tenantId (or solo ownerUid / guest session)
 *   Output:
 *     active deals (`deals`), `archivedDeals`, `allDeals`, pending sync state,
 *     and structured DealMutationResult mutation handlers
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Replaced one-shot `getDocs` initial fetch with tenant-scoped
 *     `onSnapshot` listener (with solo `ownerUid` and guest fallbacks), clean
 *     unmount/tenant-switch teardown, `updatedAt` optimistic concurrency checks,
 *     soft-archive/restore, and offline queue support for general updates & archives.
 *   - 2026-12-25: Added user- and tenant-scoped localStorage staging queue and
 *     idempotent retryPendingSync().
 *
 * AI AGENT NOTES:
 *   - activeProject is destructured for tenantId fallback alongside auth claims.
 *   - Do NOT re-declare Deal/DealStage here — import from @/types/domain.
 * ============================================================
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { collection, query, where, doc, onSnapshot } from 'firebase/firestore';
import {
  setDoc,
  updateDoc,
  getDoc,
  getDocs,
  deleteDoc,
  commitBatchOperations,
  type BatchWriteOperation,
} from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import type { DealRecord, DealStage } from '@/types/domain';
import { normalizeDealStage } from '@/types/domain';
import {
  classifyDealWriteError,
  enqueuePendingDealArchive,
  enqueuePendingDealCreate,
  enqueuePendingDealUpdate,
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

function normalizeDealDoc(id: string, data: Record<string, unknown>): DealRecord {
  const raw = { id, ...data } as DealRecord & { stage: string };
  return {
    ...raw,
    stage: normalizeDealStage(String(raw.stage)),
  } as DealRecord;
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

export type DealMutationOperation = 'create' | 'update' | 'updateStage' | 'archive' | 'restore' | 'delete';

export interface UpdateDealOptions {
  /** ISO updatedAt timestamp captured when the editor opened; triggers conflict detection if remote changed. */
  expectedUpdatedAt?: string | null;
  /** Skip optimistic concurrency check and overwrite remote revision. */
  forceOverwrite?: boolean;
}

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
  getDoc?: typeof getDoc;
  getDocs?: typeof getDocs;
  deleteDoc?: typeof deleteDoc;
  onSnapshot?: typeof onSnapshot;
  commitBatchOperations?: typeof commitBatchOperations;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  sessionStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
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

export function useDeals(deps?: UseDealsDeps) {
  const { user, claims } = useAuth();
  const { activeProject } = useWorkspace();
  const [allDeals, setAllDeals] = useState<DealRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingSyncItems, setPendingSyncItems] = useState<PendingDealOperation[]>([]);
  const [isSyncingPending, setIsSyncingPending] = useState(false);
  const isSyncingRef = useRef(false);
  const depsRef = useRef(deps);
  depsRef.current = deps;

  /**
   * Real organization tenantId (null for solo users whose tenantId is unset or equals their own uid).
   */
  const orgTenantId = useMemo(() => {
    const claimTenant =
      typeof claims?.tenantId === 'string' && claims.tenantId.trim() ? claims.tenantId.trim() : null;
    const userTenant =
      typeof (user as { tenantId?: unknown } | null)?.tenantId === 'string' &&
      String((user as { tenantId?: unknown } | null)?.tenantId).trim()
        ? String((user as { tenantId?: unknown } | null)?.tenantId).trim()
        : null;
    const projectTenant =
      typeof activeProject?.tenantId === 'string' && activeProject.tenantId.trim()
        ? activeProject.tenantId.trim()
        : null;
    const resolved = claimTenant || userTenant || projectTenant;
    if (!resolved || (user?.uid && resolved === user.uid)) {
      return null;
    }
    return resolved;
  }, [claims, user, activeProject]);

  /**
   * Effective tenant scope used for local staging keys and tenantId tagging on new deals.
   */
  const effectiveTenantId = useMemo(() => {
    return orgTenantId || user?.uid || 'tenant_companya';
  }, [orgTenantId, user?.uid]);

  const deals = useMemo(
    () => allDeals.filter((d) => !d.archivedAt),
    [allDeals],
  );

  const archivedDeals = useMemo(
    () => allDeals.filter((d) => Boolean(d.archivedAt)),
    [allDeals],
  );

  const pendingDealIds = useMemo(
    () => new Set(pendingSyncItems.map((item) => item.dealId)),
    [pendingSyncItems],
  );

  const buildDealsQuery = useCallback(() => {
    if (!user?.uid) return null;
    if (orgTenantId) {
      return query(collection(db, 'deals'), where('tenantId', '==', orgTenantId));
    }
    return query(collection(db, 'deals'), where('ownerUid', '==', user.uid));
  }, [user?.uid, orgTenantId]);

  const applyFirestoreList = useCallback(
    (firestoreList: DealRecord[], uid: string, tenantScope: string) => {
      const queueStorage = depsRef.current?.storage;
      const queued = readPendingDealQueue(uid, tenantScope, queueStorage);
      const { mergedDeals, remainingPending, prunedCount } = mergeDealsWithPendingQueue(
        firestoreList,
        queued,
      );

      if (prunedCount > 0) {
        writePendingDealQueue(uid, tenantScope, remainingPending, queueStorage);
        notifyPendingDealsUpdated(uid, tenantScope);
      }
      setPendingSyncItems(remainingPending);
      setAllDeals(mergedDeals);
    },
    [],
  );

  // Sync local pending queue state whenever user/tenant changes or another hook instance writes to it
  useEffect(() => {
    if (!user?.uid) {
      setPendingSyncItems([]);
      return;
    }

    const syncFromStorage = () => {
      setPendingSyncItems(readPendingDealQueue(user.uid, effectiveTenantId, depsRef.current?.storage));
    };

    syncFromStorage();

    if (typeof window === 'undefined') return;
    const handleUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ ownerUid?: string; tenantId?: string }>).detail;
      if (!detail || (detail.ownerUid === user.uid && detail.tenantId === effectiveTenantId)) {
        syncFromStorage();
      }
    };
    window.addEventListener(PENDING_DEALS_UPDATED_EVENT, handleUpdated);
    return () => {
      window.removeEventListener(PENDING_DEALS_UPDATED_EVENT, handleUpdated);
    };
  }, [user?.uid, effectiveTenantId]);

  // Real-time Firestore onSnapshot listener (tenant-scoped for org users, ownerUid-scoped for solo users)
  useEffect(() => {
    // Immediately clear prior tenant deals on user or tenant switch to prevent cross-tenant flashes
    setAllDeals([]);
    setError(null);

    if (!user?.uid) {
      const localList = getSessionDeals(depsRef.current?.sessionStorage).map((d) => ({
        ...d,
        stage: normalizeDealStage(String(d.stage)),
      }));
      setPendingSyncItems([]);
      setAllDeals(localList);
      setIsLoading(false);
      return;
    }

    const q = buildDealsQuery();
    if (!q) {
      setIsLoading(false);
      return;
    }

    let isActive = true;
    const activeUid = user.uid;
    const activeTenantScope = effectiveTenantId;
    setIsLoading(true);

    // When a test harness injects a mocked `getDocs` without an `onSnapshot` mock,
    // load the initial snapshot via the injected `getDocs` once on mount.
    if (depsRef.current?.getDocs && !depsRef.current?.onSnapshot) {
      const injectedGetDocs = depsRef.current.getDocs;
      void (async () => {
        try {
          const snap = await injectedGetDocs(q);
          if (!isActive) return;
          const firestoreList = snap.docs.map((d) =>
            normalizeDealDoc(d.id, d.data() as Record<string, unknown>),
          );
          applyFirestoreList(firestoreList, activeUid, activeTenantScope);
          setError(null);
        } catch (err: unknown) {
          if (!isActive) return;
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Failed to load deals. Please check your connection and retry.';
          console.warn('Error loading deals:', err);
          setError(message);

          const queued = readPendingDealQueue(activeUid, activeTenantScope, depsRef.current?.storage);
          setPendingSyncItems(queued);
          const pendingCreatedDeals = queued
            .filter((item): item is Extract<PendingDealOperation, { type: 'create' }> => item.type === 'create')
            .map((item) => item.deal);
          setAllDeals((prev) => (prev.length > 0 ? prev : pendingCreatedDeals));
        } finally {
          if (isActive) {
            setIsLoading(false);
          }
        }
      })();
      return () => {
        isActive = false;
      };
    }

    const onSnapshotFn = depsRef.current?.onSnapshot ?? onSnapshot;
    const unsubscribe = onSnapshotFn(
      q,
      (snap) => {
        if (!isActive) return;
        const firestoreList = snap.docs.map((d) =>
          normalizeDealDoc(d.id, d.data() as Record<string, unknown>),
        );
        applyFirestoreList(firestoreList, activeUid, activeTenantScope);
        setError(null);
        setIsLoading(false);
      },
      (err: unknown) => {
        if (!isActive) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Failed to sync deals in real time. Please check your connection and retry.';
        console.warn('Error in deals onSnapshot listener:', err);
        setError(message);

        const queued = readPendingDealQueue(activeUid, activeTenantScope, depsRef.current?.storage);
        setPendingSyncItems(queued);
        const pendingCreatedDeals = queued
          .filter((item): item is Extract<PendingDealOperation, { type: 'create' }> => item.type === 'create')
          .map((item) => item.deal);
        setAllDeals((prev) => (prev.length > 0 ? prev : pendingCreatedDeals));
        setIsLoading(false);
      },
    );

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [user?.uid, effectiveTenantId, buildDealsQuery, applyFirestoreList]);

  // Manual refresh / reconciliation fallback (used by Sync button and post-replay refresh)
  const fetchDeals = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      if (user?.uid) {
        const q = buildDealsQuery();
        if (!q) return;
        const getDocsFn = depsRef.current?.getDocs ?? getDocs;
        const snap = await getDocsFn(q);
        const firestoreList = snap.docs.map((d) =>
          normalizeDealDoc(d.id, d.data() as Record<string, unknown>),
        );
        applyFirestoreList(firestoreList, user.uid, effectiveTenantId);
        return;
      }

      const localList = getSessionDeals(depsRef.current?.sessionStorage).map((d) => ({
        ...d,
        stage: normalizeDealStage(String(d.stage)),
      }));
      setPendingSyncItems([]);
      setAllDeals(localList);
    } catch (err: unknown) {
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
        setAllDeals((prev) => (prev.length > 0 ? prev : pendingCreatedDeals));
      } else {
        setAllDeals([]);
      }
    } finally {
      setIsLoading(false);
    }
  }, [user?.uid, effectiveTenantId, buildDealsQuery, applyFirestoreList]);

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
      archivedAt: null,
      archivedByUid: null,
      createdAt: now,
      updatedAt: now,
    } as DealRecord;

    if (user?.uid) {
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
          setAllDeals((prev) => [newDeal, ...prev.filter((d) => d.id !== id)]);
          notifyPendingDealsUpdated(user.uid, effectiveTenantId);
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
      notifyPendingDealsUpdated(user.uid, effectiveTenantId);
      setAllDeals((prev) => [newDeal, ...prev.filter((d) => d.id !== id)]);
      return { status: 'persisted', dealId: id };
    }

    // Guest / unauthenticated offline session persistence
    const currentSession = getSessionDeals(depsRef.current?.sessionStorage);
    const saved = saveSessionDeals(
      [newDeal, ...currentSession.filter((d) => d.id !== id)],
      depsRef.current?.sessionStorage,
    );
    if (!saved) {
      return {
        status: 'failed',
        dealId: null,
        error: 'Unable to save deal in browser session storage (storage quota exceeded or unavailable).',
      };
    }
    setAllDeals((prev) => [newDeal, ...prev.filter((d) => d.id !== id)]);
    return { status: 'staged_locally', dealId: id };
  }, [user?.uid, effectiveTenantId]);

  const updateDealStage = useCallback(async (
    id: string,
    stage: DealStage | string,
  ): Promise<DealMutationResult> => {
    const normalized = normalizeDealStage(String(stage));
    const now = new Date().toISOString();

    if (user?.uid) {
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
          await setDoc(doc(db, 'deals', id), updatedDraft);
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
            setAllDeals((prev) => prev.map((d) => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
            notifyPendingDealsUpdated(user.uid, effectiveTenantId);
            return { status: 'staged_locally', dealId: id, error: message };
          }
          return { status: 'failed', dealId: id, error: message };
        }

        const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
        setPendingSyncItems(remaining);
        notifyPendingDealsUpdated(user.uid, effectiveTenantId);
        setAllDeals((prev) => prev.map((d) => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
        return { status: 'persisted', dealId: id };
      }

      try {
        await updateDoc(doc(db, 'deals', id), { stage: normalized, updatedAt: now });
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
          setAllDeals((prev) => prev.map((d) => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
          notifyPendingDealsUpdated(user.uid, effectiveTenantId);
          return { status: 'staged_locally', dealId: id, error: message };
        }

        return { status: 'failed', dealId: id, error: message };
      }

      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
      setPendingSyncItems(remaining);
      notifyPendingDealsUpdated(user.uid, effectiveTenantId);
      setAllDeals((prev) => prev.map((d) => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
      return { status: 'persisted', dealId: id };
    }

    const currentSession = getSessionDeals();
    const existingIndex = currentSession.findIndex((d) => d.id === id);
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

    setAllDeals((prev) => prev.map((d) => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
    return { status: 'staged_locally', dealId: id };
  }, [user?.uid, effectiveTenantId]);

  const updateDeal = useCallback(async (
    id: string,
    updates: Partial<DealRecord> & { stage?: string },
    options?: UpdateDealOptions,
  ): Promise<DealMutationResult> => {
    const normalizedUpdates: Partial<DealRecord> = { ...updates } as Partial<DealRecord>;
    if (updates.stage) normalizedUpdates.stage = normalizeDealStage(String(updates.stage));
    // Never allow client updates to overwrite immutable tenantId or id
    delete (normalizedUpdates as Record<string, unknown>).id;
    delete (normalizedUpdates as Record<string, unknown>).tenantId;

    const now = new Date().toISOString();

    if (user?.uid) {
      const queueStorage = depsRef.current?.storage;
      const setDocFn = depsRef.current?.setDoc ?? setDoc;
      const updateDocFn = depsRef.current?.updateDoc ?? updateDoc;
      const getDocFn = depsRef.current?.getDoc ?? getDoc;
      const queued = readPendingDealQueue(user.uid, effectiveTenantId, queueStorage);
      const pendingCreate = queued.find(
        (item): item is Extract<PendingDealOperation, { type: 'create' }> =>
          item.dealId === id && item.type === 'create',
      );

      if (pendingCreate) {
        const updatedDraft: DealRecord = {
          ...pendingCreate.deal,
          ...normalizedUpdates,
          updatedAt: now,
        };
        try {
          await setDocFn(doc(db, 'deals', id), updatedDraft);
        } catch (err: unknown) {
          const message = formatDealErrorMessage(err, 'Failed to sync staged deal update.');
          const classification = classifyDealWriteError(err);
          if (classification === 'transient') {
            const staged = enqueuePendingDealUpdate(
              user.uid,
              effectiveTenantId,
              id,
              normalizedUpdates,
              now,
              { expectedUpdatedAt: options?.expectedUpdatedAt, lastError: message, storage: queueStorage },
            );
            if (!staged.ok) {
              return { status: 'failed', dealId: id, error: staged.error };
            }
            setPendingSyncItems(staged.items);
            setAllDeals((prev) => prev.map((d) => (d.id === id ? { ...d, ...normalizedUpdates, updatedAt: now } : d)));
            notifyPendingDealsUpdated(user.uid, effectiveTenantId);
            return { status: 'staged_locally', dealId: id, error: message };
          }
          return { status: 'failed', dealId: id, error: message };
        }

        const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id, queueStorage);
        setPendingSyncItems(remaining);
        notifyPendingDealsUpdated(user.uid, effectiveTenantId);
        setAllDeals((prev) => prev.map((d) => (d.id === id ? { ...d, ...normalizedUpdates, updatedAt: now } : d)));
        return { status: 'persisted', dealId: id };
      }

      // Optimistic concurrency check on updatedAt
      if (options?.expectedUpdatedAt && !options.forceOverwrite) {
        try {
          const latestSnap = await getDocFn(doc(db, 'deals', id));
          if (latestSnap.exists()) {
            const remoteDeal = normalizeDealDoc(
              latestSnap.id,
              latestSnap.data() as Record<string, unknown>,
            );
            const remoteUpdatedAt =
              typeof remoteDeal.updatedAt === 'string' ? remoteDeal.updatedAt : null;
            if (remoteUpdatedAt && remoteUpdatedAt !== options.expectedUpdatedAt) {
              return {
                status: 'conflict',
                dealId: id,
                remoteDeal,
                error:
                  'A teammate saved a newer revision of this deal while you were editing. Reload the latest version or choose to overwrite.',
              };
            }
          }
        } catch (err: unknown) {
          const classification = classifyDealWriteError(err);
          if (classification === 'transient') {
            const message = formatDealErrorMessage(err, 'Offline — deal edit queued locally.');
            const staged = enqueuePendingDealUpdate(
              user.uid,
              effectiveTenantId,
              id,
              normalizedUpdates,
              now,
              { expectedUpdatedAt: options.expectedUpdatedAt, lastError: message, storage: queueStorage },
            );
            if (!staged.ok) {
              return { status: 'failed', dealId: id, error: staged.error };
            }
            setPendingSyncItems(staged.items);
            setAllDeals((prev) => prev.map((d) => (d.id === id ? { ...d, ...normalizedUpdates, updatedAt: now } : d)));
            notifyPendingDealsUpdated(user.uid, effectiveTenantId);
            return { status: 'staged_locally', dealId: id, error: message };
          }
          // Non-transient error on pre-read falls through to updateDoc error handling
        }
      }

      try {
        await updateDocFn(doc(db, 'deals', id), { ...normalizedUpdates, updatedAt: now });
      } catch (err: unknown) {
        const message = formatDealErrorMessage(err, 'Failed to update deal.');
        const classification = classifyDealWriteError(err);
        if (classification === 'transient') {
          const staged = enqueuePendingDealUpdate(
            user.uid,
            effectiveTenantId,
            id,
            normalizedUpdates,
            now,
            { expectedUpdatedAt: options?.expectedUpdatedAt, lastError: message, storage: queueStorage },
          );
          if (!staged.ok) {
            return { status: 'failed', dealId: id, error: staged.error };
          }
          setPendingSyncItems(staged.items);
          setAllDeals((prev) => prev.map((d) => (d.id === id ? { ...d, ...normalizedUpdates, updatedAt: now } : d)));
          notifyPendingDealsUpdated(user.uid, effectiveTenantId);
          return { status: 'staged_locally', dealId: id, error: message };
        }
        return { status: 'failed', dealId: id, error: message };
      }

      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id, queueStorage);
      setPendingSyncItems(remaining);
      notifyPendingDealsUpdated(user.uid, effectiveTenantId);
      setAllDeals((prev) => prev.map((d) => (d.id === id ? { ...d, ...normalizedUpdates, updatedAt: now } : d)));
      return { status: 'persisted', dealId: id };
    }

    const currentSession = getSessionDeals(depsRef.current?.sessionStorage);
    const existingIndex = currentSession.findIndex((d) => d.id === id);
    if (existingIndex >= 0) {
      currentSession[existingIndex] = { ...currentSession[existingIndex], ...normalizedUpdates, updatedAt: now };
      if (!saveSessionDeals(currentSession, depsRef.current?.sessionStorage)) {
        return {
          status: 'failed',
          dealId: id,
          error: 'Unable to save deal update in browser session storage.',
        };
      }
    }

    setAllDeals((prev) => prev.map((d) => (d.id === id ? { ...d, ...normalizedUpdates, updatedAt: now } : d)));
    return { status: 'staged_locally', dealId: id };
  }, [user?.uid, effectiveTenantId]);

  const setArchiveState = useCallback(async (
    id: string,
    archive: boolean,
  ): Promise<DealMutationResult> => {
    const now = new Date().toISOString();
    const archivedAt = archive ? now : null;
    const archivedByUid = archive ? (user?.uid || 'guest-analyst') : null;

    if (user?.uid) {
      const queued = readPendingDealQueue(user.uid, effectiveTenantId);
      const pendingCreate = queued.find(
        (item): item is Extract<PendingDealOperation, { type: 'create' }> =>
          item.dealId === id && item.type === 'create',
      );

      if (pendingCreate) {
        const updatedDraft: DealRecord = {
          ...pendingCreate.deal,
          archivedAt,
          archivedByUid,
          updatedAt: now,
        };
        try {
          await setDoc(doc(db, 'deals', id), updatedDraft);
        } catch (err: unknown) {
          const message = formatDealErrorMessage(err, archive ? 'Failed to archive deal.' : 'Failed to restore deal.');
          const classification = classifyDealWriteError(err);
          if (classification === 'transient') {
            const staged = enqueuePendingDealArchive(
              user.uid,
              effectiveTenantId,
              id,
              archivedAt,
              archivedByUid,
              now,
              message,
            );
            if (!staged.ok) {
              return { status: 'failed', dealId: id, error: staged.error };
            }
            setPendingSyncItems(staged.items);
            setAllDeals((prev) =>
              prev.map((d) => (d.id === id ? { ...d, archivedAt, archivedByUid, updatedAt: now } : d)),
            );
            notifyPendingDealsUpdated(user.uid, effectiveTenantId);
            return { status: 'staged_locally', dealId: id, error: message };
          }
          return { status: 'failed', dealId: id, error: message };
        }

        const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
        setPendingSyncItems(remaining);
        notifyPendingDealsUpdated(user.uid, effectiveTenantId);
        setAllDeals((prev) =>
          prev.map((d) => (d.id === id ? { ...d, archivedAt, archivedByUid, updatedAt: now } : d)),
        );
        return { status: 'persisted', dealId: id };
      }

      try {
        await updateDoc(doc(db, 'deals', id), {
          archivedAt,
          archivedByUid,
          updatedAt: now,
        });
      } catch (err: unknown) {
        const message = formatDealErrorMessage(err, archive ? 'Failed to archive deal.' : 'Failed to restore deal.');
        const classification = classifyDealWriteError(err);
        if (classification === 'transient') {
          const staged = enqueuePendingDealArchive(
            user.uid,
            effectiveTenantId,
            id,
            archivedAt,
            archivedByUid,
            now,
            message,
          );
          if (!staged.ok) {
            return { status: 'failed', dealId: id, error: staged.error };
          }
          setPendingSyncItems(staged.items);
          setAllDeals((prev) =>
            prev.map((d) => (d.id === id ? { ...d, archivedAt, archivedByUid, updatedAt: now } : d)),
          );
          notifyPendingDealsUpdated(user.uid, effectiveTenantId);
          return { status: 'staged_locally', dealId: id, error: message };
        }
        return { status: 'failed', dealId: id, error: message };
      }

      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
      setPendingSyncItems(remaining);
      notifyPendingDealsUpdated(user.uid, effectiveTenantId);
      setAllDeals((prev) =>
        prev.map((d) => (d.id === id ? { ...d, archivedAt, archivedByUid, updatedAt: now } : d)),
      );
      return { status: 'persisted', dealId: id };
    }

    const currentSession = getSessionDeals();
    const existingIndex = currentSession.findIndex((d) => d.id === id);
    if (existingIndex >= 0) {
      currentSession[existingIndex] = {
        ...currentSession[existingIndex],
        archivedAt,
        archivedByUid,
        updatedAt: now,
      };
      if (!saveSessionDeals(currentSession)) {
        return {
          status: 'failed',
          dealId: id,
          error: 'Unable to update archive status in browser session storage.',
        };
      }
    }

    setAllDeals((prev) =>
      prev.map((d) => (d.id === id ? { ...d, archivedAt, archivedByUid, updatedAt: now } : d)),
    );
    return { status: 'staged_locally', dealId: id };
  }, [user?.uid, effectiveTenantId]);

  const archiveDeal = useCallback(
    (id: string) => setArchiveState(id, true),
    [setArchiveState],
  );

  const restoreDeal = useCallback(
    (id: string) => setArchiveState(id, false),
    [setArchiveState],
  );

  const deleteDeal = useCallback(async (id: string): Promise<DealMutationResult> => {
    if (user?.uid) {
      const queued = readPendingDealQueue(user.uid, effectiveTenantId);
      const isPendingCreateOnly = queued.some((item) => item.dealId === id && item.type === 'create');
      if (isPendingCreateOnly) {
        const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
        setPendingSyncItems(remaining);
        notifyPendingDealsUpdated(user.uid, effectiveTenantId);
        setAllDeals((prev) => prev.filter((d) => d.id !== id));
        return { status: 'persisted', dealId: id };
      }

      try {
        await deleteDoc(doc(db, 'deals', id));
      } catch (err: unknown) {
        const message = formatDealErrorMessage(err, 'Failed to permanently delete deal.');
        return { status: 'failed', dealId: id, error: message };
      }
      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
      setPendingSyncItems(remaining);
      notifyPendingDealsUpdated(user.uid, effectiveTenantId);
      setAllDeals((prev) => prev.filter((d) => d.id !== id));
      return { status: 'persisted', dealId: id };
    }

    const currentSession = getSessionDeals();
    saveSessionDeals(currentSession.filter((d) => d.id !== id));
    setAllDeals((prev) => prev.filter((d) => d.id !== id));
    return { status: 'staged_locally', dealId: id };
  }, [user?.uid, effectiveTenantId]);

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

    if (user?.uid) {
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
          setAllDeals((prev) =>
            prev.map((d) => {
              const nextStage = normalizedById.get(d.id);
              return nextStage ? { ...d, stage: nextStage, updatedAt: now } : d;
            }),
          );
          notifyPendingDealsUpdated(user.uid, effectiveTenantId);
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
      notifyPendingDealsUpdated(user.uid, effectiveTenantId);
      setAllDeals((prev) =>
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

    setAllDeals((prev) =>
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
  }, [user?.uid, effectiveTenantId]);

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
            await setDoc(doc(db, 'deals', queuedDeal.id), queuedDeal);
          },
          persistStageUpdate: async (dealId, stage, updatedAt) => {
            await updateDoc(doc(db, 'deals', dealId), { stage, updatedAt });
          },
          persistUpdate: async (dealId, updates, updatedAt) => {
            await updateDoc(doc(db, 'deals', dealId), { ...updates, updatedAt });
          },
          persistArchive: async (dealId, archivedAt, archivedByUid, updatedAt) => {
            await updateDoc(doc(db, 'deals', dealId), {
              archivedAt,
              archivedByUid,
              updatedAt,
            });
          },
        },
        { targetDealId },
      );

      setPendingSyncItems(remainingItems);
      notifyPendingDealsUpdated(user.uid, effectiveTenantId);

      if (result.syncedCount > 0) {
        await fetchDeals();
      }
      return result;
    } finally {
      isSyncingRef.current = false;
      setIsSyncingPending(false);
    }
  }, [user?.uid, effectiveTenantId, fetchDeals]);

  return {
    deals,
    archivedDeals,
    allDeals,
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
    archiveDeal,
    restoreDeal,
    deleteDeal,
  };
}
