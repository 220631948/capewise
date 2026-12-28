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
 *   - 2026-12-25: Added real user- and tenant-scoped localStorage staging queue,
 *     transient vs permanent Firestore error classification, structured mutation
 *     outcomes ('persisted' | 'staged_locally' | 'failed'), and idempotent retryPendingSync().
 *   - 2026-12-27: Added module-level tenant-scoped cache and subscriber store keyed by
 *     (uid, tenantId) so remounting consumers share one in-flight/cached getDocs result,
 *     stay synchronized across mutations, and clear immediately on sign-out or tenant switch.
 *
 * AI AGENT NOTES:
 *   - activeProject is destructured for tenantId fallback alongside auth claims.
 *   - Do NOT re-declare Deal/DealStage here — import from @/types/domain.
 * ============================================================
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { collection, query, where, doc, deleteDoc } from 'firebase/firestore';
import { setDoc, updateDoc, getDocs } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { registerCollectionCacheCleaner } from '@/lib/collectionCacheRegistry';
import type { DealRecord, DealStage } from '@/types/domain';
import { normalizeDealStage } from '@/types/domain';
import {
  classifyDealWriteError,
  enqueuePendingDealCreate,
  enqueuePendingStageUpdate,
  formatDealErrorMessage,
  mergeDealsWithPendingQueue,
  PENDING_DEALS_UPDATED_EVENT,
  readPendingDealQueue,
  removePendingDealOperation,
  replayPendingDealQueue,
  writePendingDealQueue,
  type DealMutationResult,
  type PendingDealOperation,
  type RetryPendingSyncResult,
} from '@/lib/dealSyncQueue';

const SESSION_STORAGE_KEY = 'capewise_session_deals';
const DEALS_CACHE_TTL_MS = 5 * 60 * 1000;

interface DealsCacheEntry {
  key: string;
  deals: DealRecord[];
  isLoading: boolean;
  error: string | null;
  fetchedAt: number;
  inFlight: Promise<void> | null;
}

interface DealsFirestoreAdapter {
  getDocs: typeof getDocs;
  setDoc: typeof setDoc;
  updateDoc: typeof updateDoc;
  deleteDoc: typeof deleteDoc;
}

const dealsCache = new Map<string, DealsCacheEntry>();
const dealsSubscribers = new Set<() => void>();
let lastAuthenticatedDealsKey: string | null = null;
let dealsCacheGeneration = 0;
let dealsFirestoreAdapter: DealsFirestoreAdapter | null = null;

function getDealsFirestore(): DealsFirestoreAdapter {
  return dealsFirestoreAdapter ?? { getDocs, setDoc, updateDoc, deleteDoc };
}

export function __setDealsFirestoreForTesting(adapter: Partial<DealsFirestoreAdapter> | null): void {
  if (!adapter) {
    dealsFirestoreAdapter = null;
    return;
  }
  dealsFirestoreAdapter = {
    getDocs: adapter.getDocs ?? getDocs,
    setDoc: adapter.setDoc ?? setDoc,
    updateDoc: adapter.updateDoc ?? updateDoc,
    deleteDoc: adapter.deleteDoc ?? deleteDoc,
  };
}

function notifyDealsSubscribers(): void {
  for (const listener of Array.from(dealsSubscribers)) {
    try {
      listener();
    } catch (err) {
      console.warn('[useDeals] Subscriber notification failed:', err);
    }
  }
}

export function clearDealsCache(): void {
  dealsCacheGeneration += 1;
  dealsCache.clear();
  lastAuthenticatedDealsKey = null;
  notifyDealsSubscribers();
}

registerCollectionCacheCleaner(clearDealsCache);

function ensureDealsScope(cacheKey: string | null): void {
  if (!cacheKey) {
    if (lastAuthenticatedDealsKey !== null || dealsCache.size > 0) {
      clearDealsCache();
    }
    return;
  }
  if (lastAuthenticatedDealsKey !== null && lastAuthenticatedDealsKey !== cacheKey) {
    clearDealsCache();
  }
  lastAuthenticatedDealsKey = cacheKey;
}

function isDealsCacheFresh(entry: DealsCacheEntry | undefined): boolean {
  return Boolean(entry && entry.fetchedAt > 0 && Date.now() - entry.fetchedAt < DEALS_CACHE_TTL_MS);
}

function mutateDealsCache(cacheKey: string, updater: (prev: DealRecord[]) => DealRecord[]): void {
  if (lastAuthenticatedDealsKey !== cacheKey) return;
  const existing = dealsCache.get(cacheKey);
  if (existing) {
    existing.deals = updater(existing.deals);
    if (existing.fetchedAt === 0) {
      existing.fetchedAt = Date.now();
    }
  } else {
    dealsCache.set(cacheKey, {
      key: cacheKey,
      deals: updater([]),
      isLoading: false,
      error: null,
      fetchedAt: Date.now(),
      inFlight: null,
    });
  }
  notifyDealsSubscribers();
}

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

async function fetchDealsForScope(
  ownerUid: string,
  tenantId: string,
  options: { force: boolean },
): Promise<void> {
  const cacheKey = `${ownerUid}::${tenantId}`;
  ensureDealsScope(cacheKey);

  const existing = dealsCache.get(cacheKey);
  if (!options.force && isDealsCacheFresh(existing)) {
    return;
  }
  if (existing?.inFlight) {
    return existing.inFlight;
  }

  const entry: DealsCacheEntry = existing ?? {
    key: cacheKey,
    deals: [],
    isLoading: true,
    error: null,
    fetchedAt: 0,
    inFlight: null,
  };
  dealsCache.set(cacheKey, entry);

  const generation = dealsCacheGeneration;
  entry.isLoading = true;
  entry.error = null;
  notifyDealsSubscribers();

  const requestPromise = (async () => {
    try {
      const q = query(
        collection(db, 'deals'),
        where('ownerUid', '==', ownerUid)
      );
      const snap = await getDealsFirestore().getDocs(q);
      if (generation !== dealsCacheGeneration || lastAuthenticatedDealsKey !== cacheKey) {
        return;
      }

      const firestoreList = snap.docs.map(d => {
        const raw = { id: d.id, ...d.data() } as DealRecord & { stage: string };
        const stage = normalizeDealStage(String(raw.stage));
        return { ...raw, stage } as DealRecord;
      });

      const queued = readPendingDealQueue(ownerUid, tenantId);
      const { mergedDeals, remainingPending, prunedCount } = mergeDealsWithPendingQueue(
        firestoreList,
        queued,
      );

      if (prunedCount > 0) {
        writePendingDealQueue(ownerUid, tenantId, remainingPending);
        notifyPendingDealsUpdated(ownerUid, tenantId);
      }

      entry.deals = mergedDeals;
      entry.error = null;
      entry.fetchedAt = Date.now();
    } catch (err: unknown) {
      if (generation !== dealsCacheGeneration || lastAuthenticatedDealsKey !== cacheKey) {
        return;
      }
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to load deals. Please check your connection and retry.';
      console.warn('Error loading deals:', err);
      entry.error = message;

      const queued = readPendingDealQueue(ownerUid, tenantId);
      const pendingCreatedDeals = queued
        .filter((item): item is Extract<PendingDealOperation, { type: 'create' }> => item.type === 'create')
        .map((item) => item.deal);
      entry.deals = pendingCreatedDeals;
    } finally {
      if (generation === dealsCacheGeneration && dealsCache.get(cacheKey) === entry) {
        entry.isLoading = false;
        entry.inFlight = null;
        notifyDealsSubscribers();
      }
    }
  })();

  entry.inFlight = requestPromise;
  return requestPromise;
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
  const { user, claims } = useAuth();
  const { activeProject } = useWorkspace();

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

  const cacheKey = user?.uid ? `${user.uid}::${effectiveTenantId}` : null;
  const initialEntry = cacheKey && lastAuthenticatedDealsKey === cacheKey ? dealsCache.get(cacheKey) : undefined;

  const [deals, setDeals] = useState<DealRecord[]>(() => initialEntry?.deals ?? []);
  const [isLoading, setIsLoading] = useState<boolean>(() => initialEntry?.isLoading ?? false);
  const [error, setError] = useState<string | null>(() => initialEntry?.error ?? null);
  const [pendingSyncItems, setPendingSyncItems] = useState<PendingDealOperation[]>([]);
  const [isSyncingPending, setIsSyncingPending] = useState(false);
  const isSyncingRef = useRef(false);

  const pendingDealIds = useMemo(
    () => new Set(pendingSyncItems.map((item) => item.dealId)),
    [pendingSyncItems],
  );

  // Subscribe to module-level shared cache updates for this (uid, tenantId) scope
  useEffect(() => {
    const syncFromCache = () => {
      if (!cacheKey) return;
      const entry = dealsCache.get(cacheKey);
      if (entry) {
        setDeals(entry.deals);
        setIsLoading(entry.isLoading);
        setError(entry.error);
      } else {
        setDeals([]);
        setIsLoading(false);
        setError(null);
      }
    };

    dealsSubscribers.add(syncFromCache);
    syncFromCache();
    return () => {
      dealsSubscribers.delete(syncFromCache);
    };
  }, [cacheKey]);

  // Sync local pending queue state whenever user/tenant changes or another hook instance writes to it
  useEffect(() => {
    if (!user?.uid) {
      setPendingSyncItems([]);
      return;
    }

    const syncFromStorage = () => {
      setPendingSyncItems(readPendingDealQueue(user.uid, effectiveTenantId));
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

  const loadGuestDeals = useCallback(() => {
    const localList = getSessionDeals().map(d => ({
      ...d,
      stage: normalizeDealStage(String(d.stage)),
    }));
    setPendingSyncItems([]);
    setDeals(localList);
    setError(null);
    setIsLoading(false);
  }, []);

  const fetchDeals = useCallback(async () => {
    if (user?.uid) {
      await fetchDealsForScope(user.uid, effectiveTenantId, { force: true });
      setPendingSyncItems(readPendingDealQueue(user.uid, effectiveTenantId));
      return;
    }

    ensureDealsScope(null);
    loadGuestDeals();
  }, [user?.uid, effectiveTenantId, loadGuestDeals]);

  useEffect(() => {
    ensureDealsScope(cacheKey);
    if (user?.uid && cacheKey) {
      const cached = dealsCache.get(cacheKey);
      if (isDealsCacheFresh(cached) && cached) {
        setDeals(cached.deals);
        setIsLoading(false);
        setError(cached.error);
        setPendingSyncItems(readPendingDealQueue(user.uid, effectiveTenantId));
        return;
      }
      void fetchDealsForScope(user.uid, effectiveTenantId, { force: false });
      return;
    }

    loadGuestDeals();
  }, [user?.uid, effectiveTenantId, cacheKey, loadGuestDeals]);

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

    if (user?.uid && cacheKey) {
      try {
        await getDealsFirestore().setDoc(doc(db, 'deals', id), newDeal);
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
          mutateDealsCache(cacheKey, prev => [newDeal, ...prev.filter(d => d.id !== id)]);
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

      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
      setPendingSyncItems(remaining);
      notifyPendingDealsUpdated(user.uid, effectiveTenantId);
      mutateDealsCache(cacheKey, prev => [newDeal, ...prev.filter(d => d.id !== id)]);
      await fetchDeals();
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
    await fetchDeals();
    return { status: 'staged_locally', dealId: id };
  }, [user, effectiveTenantId, cacheKey, fetchDeals]);

  const updateDealStage = useCallback(async (
    id: string,
    stage: DealStage | string,
  ): Promise<DealMutationResult> => {
    const normalized = normalizeDealStage(String(stage));
    const now = new Date().toISOString();

    if (user?.uid && cacheKey) {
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
          await getDealsFirestore().setDoc(doc(db, 'deals', id), updatedDraft);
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
            mutateDealsCache(cacheKey, prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
            notifyPendingDealsUpdated(user.uid, effectiveTenantId);
            return { status: 'staged_locally', dealId: id, error: message };
          }
          return { status: 'failed', dealId: id, error: message };
        }

        const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
        setPendingSyncItems(remaining);
        notifyPendingDealsUpdated(user.uid, effectiveTenantId);
        mutateDealsCache(cacheKey, prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
        return { status: 'persisted', dealId: id };
      }

      try {
        await getDealsFirestore().updateDoc(doc(db, 'deals', id), { stage: normalized, updatedAt: now });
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
          mutateDealsCache(cacheKey, prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
          notifyPendingDealsUpdated(user.uid, effectiveTenantId);
          return { status: 'staged_locally', dealId: id, error: message };
        }

        return { status: 'failed', dealId: id, error: message };
      }

      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
      setPendingSyncItems(remaining);
      notifyPendingDealsUpdated(user.uid, effectiveTenantId);
      mutateDealsCache(cacheKey, prev => prev.map(d => (d.id === id ? { ...d, stage: normalized, updatedAt: now } : d)));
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
  }, [user, effectiveTenantId, cacheKey]);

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
            await getDealsFirestore().setDoc(doc(db, 'deals', queuedDeal.id), queuedDeal);
          },
          persistStageUpdate: async (dealId, stage, updatedAt) => {
            await getDealsFirestore().updateDoc(doc(db, 'deals', dealId), { stage, updatedAt });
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

  const updateDeal = useCallback(async (id: string, updates: Partial<DealRecord> & { stage?: string }) => {
    const normalizedUpdates: Partial<DealRecord> = { ...updates } as Partial<DealRecord>;
    if (updates.stage) normalizedUpdates.stage = normalizeDealStage(String(updates.stage));
    const now = new Date().toISOString();

    if (user?.uid && cacheKey) {
      try {
        await getDealsFirestore().updateDoc(doc(db, 'deals', id), { ...normalizedUpdates, updatedAt: now });
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Failed to update deal.';
        throw new DealMutationError('update', message, err);
      }
      mutateDealsCache(cacheKey, prev => prev.map(d => d.id === id ? { ...d, ...normalizedUpdates, updatedAt: now } : d));
      return;
    }

    const currentSession = getSessionDeals();
    const existingIndex = currentSession.findIndex(d => d.id === id);
    if (existingIndex >= 0) {
      currentSession[existingIndex] = { ...currentSession[existingIndex], ...normalizedUpdates, updatedAt: now };
      saveSessionDeals(currentSession);
    }

    setDeals(prev => prev.map(d => d.id === id ? { ...d, ...normalizedUpdates, updatedAt: now } : d));
  }, [user?.uid, cacheKey]);

  const deleteDeal = useCallback(async (id: string) => {
    if (user?.uid && cacheKey) {
      const queued = readPendingDealQueue(user.uid, effectiveTenantId);
      const isPendingCreateOnly = queued.some((item) => item.dealId === id && item.type === 'create');
      if (isPendingCreateOnly) {
        const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
        setPendingSyncItems(remaining);
        notifyPendingDealsUpdated(user.uid, effectiveTenantId);
        mutateDealsCache(cacheKey, prev => prev.filter(d => d.id !== id));
        return;
      }

      try {
        await getDealsFirestore().deleteDoc(doc(db, 'deals', id));
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Failed to delete deal.';
        throw new DealMutationError('delete', message, err);
      }
      const remaining = removePendingDealOperation(user.uid, effectiveTenantId, id);
      setPendingSyncItems(remaining);
      notifyPendingDealsUpdated(user.uid, effectiveTenantId);
      mutateDealsCache(cacheKey, prev => prev.filter(d => d.id !== id));
      return;
    }

    const currentSession = getSessionDeals();
    saveSessionDeals(currentSession.filter(d => d.id !== id));
    setDeals(prev => prev.filter(d => d.id !== id));
  }, [user?.uid, effectiveTenantId, cacheKey]);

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
    retryPendingSync,
    updateDeal,
    deleteDeal,
  };
}
