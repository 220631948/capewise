/**
 * ============================================================
 * FILE: src/lib/dealSyncQueue.ts
 * PURPOSE:
 *   Pure, user- and tenant-scoped local staging and idempotent retry queue
 *   for failed Firestore deal creations and stage updates.
 *
 * RESPONSIBILITIES:
 *   - Classify Firestore write errors into transient (stageable) vs permanent
 *   - Read and write scoped pending deal operations in browser localStorage
 *   - Handle storage quota / unavailable errors without silent data loss
 *   - Merge Firestore deal lists with pending local operations cleanly
 *   - Replay queued deal creations and stage updates idempotently by deal.id
 *
 * ARCHITECTURE ROLE:
 *   Persistence and error-classification helper consumed by src/hooks/useDeals.ts.
 *   Framework-free so it can be unit-tested deterministically without Firebase SDK mocks.
 *
 * KEY ELEMENTS:
 *   - DealMutationStatus, DealMutationResult, PendingDealOperation, RetryPendingSyncResult
 *   - classifyDealWriteError
 *   - getPendingDealsStorageKey, readPendingDealQueue, writePendingDealQueue
 *   - enqueuePendingDealCreate, enqueuePendingStageUpdate, enqueuePendingStageUpdatesBatch
 *   - removePendingDealOperation, removePendingDealOperations
 *   - mergeDealsWithPendingQueue, replayPendingDealQueue
 *
 * DEPENDENCIES:
 *   - @/types/domain (DealRecord, DealStage, normalizeDealStage)
 *
 * DATA FLOW:
 *   Input:
 *     ownerUid, tenantId, DealRecord / DealStage updates, Storage instance, Firestore callbacks
 *   Output:
 *     Scoped PendingDealOperation lists, merged DealRecord arrays, RetryPendingSyncResult
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created real local draft staging and retry queue module with
 *     capewise_pending_deals_* key prefix so purgeCapewiseStorage clears it on sign-out.
 *
 * AI AGENT NOTES:
 *   - Storage keys MUST start with `capewise_` so AuthContext.logout purges them.
 *   - Always check permanent error patterns before transient patterns.
 * ============================================================
 */
import type { DealRecord, DealStage } from '@/types/domain';
import { normalizeDealStage } from '@/types/domain';

export type DealMutationStatus = 'persisted' | 'staged_locally' | 'failed';

export interface DealMutationResult {
  status: DealMutationStatus;
  dealId: string | null;
  error?: string;
}

export type PendingDealOperation =
  | {
      type: 'create';
      dealId: string;
      ownerUid: string;
      tenantId: string;
      deal: DealRecord;
      queuedAt: string;
      lastError?: string;
    }
  | {
      type: 'updateStage';
      dealId: string;
      ownerUid: string;
      tenantId: string;
      stage: DealStage;
      updatedAt: string;
      queuedAt: string;
      lastError?: string;
    };

export interface RetryPendingSyncResult {
  syncedCount: number;
  failedCount: number;
  remainingCount: number;
  errors: string[];
}

export interface StorageWriteOutcome {
  ok: boolean;
  error?: string;
}

export interface EnqueuePendingResult {
  ok: boolean;
  items: PendingDealOperation[];
  error?: string;
}

export const PENDING_DEALS_STORAGE_PREFIX = 'capewise_pending_deals_';
export const PENDING_DEALS_UPDATED_EVENT = 'capewise:pending-deals-updated';
export const GUEST_SESSION_DEALS_KEY = 'capewise_session_deals';

const PERMANENT_ERROR_CODES = new Set([
  'permission-denied',
  'unauthenticated',
  'invalid-argument',
  'failed-precondition',
  'not-found',
  'already-exists',
  'out-of-range',
  'unimplemented',
  'data-loss',
]);

const PERMANENT_ERROR_PATTERNS = [
  'permission-denied',
  'permission denied',
  'missing or insufficient permissions',
  'insufficient permissions',
  'unauthenticated',
  'invalid-argument',
  'invalid data',
  'unsupported field value',
  'failed-precondition',
  'not-found',
  'no document to update',
  'already-exists',
  'out-of-range',
  'quotaexceedederror',
  'quota exceeded',
  'storage quota',
];

const TRANSIENT_ERROR_CODES = new Set([
  'unavailable',
  'deadline-exceeded',
  'aborted',
  'cancelled',
  'network-request-failed',
]);

const TRANSIENT_ERROR_PATTERNS = [
  'unavailable',
  'deadline-exceeded',
  'deadline exceeded',
  'client is offline',
  'offline',
  'network-request-failed',
  'network error',
  'networkerror',
  'failed to fetch',
  'load failed',
  'err_network',
  'err_internet_disconnected',
  'etimedout',
  'econnreset',
  'econnrefused',
  'temporarily unavailable',
  'could not reach cloud firestore backend',
  "backend didn't respond",
  'transport errored',
  'aborted',
];

function extractErrorCodeAndMessage(err: unknown): { code: string; message: string } {
  if (!err) return { code: '', message: '' };
  if (typeof err === 'string') return { code: '', message: err.toLowerCase() };

  const obj = err as { code?: unknown; message?: unknown; name?: unknown; cause?: unknown };
  const directCode = typeof obj.code === 'string' ? obj.code.toLowerCase() : '';
  const directMessage = typeof obj.message === 'string' ? obj.message.toLowerCase() : '';
  const directName = typeof obj.name === 'string' ? obj.name.toLowerCase() : '';

  const causeInfo = obj.cause ? extractErrorCodeAndMessage(obj.cause) : { code: '', message: '' };

  return {
    code: directCode || causeInfo.code,
    message: [directName, directMessage, causeInfo.message].filter(Boolean).join(' '),
  };
}

/**
 * Classifies a Firestore write failure into `'transient'` (eligible for local
 * staging & retry) vs `'permanent'` (must fail immediately without staging).
 */
export function classifyDealWriteError(err: unknown): 'transient' | 'permanent' {
  const { code, message } = extractErrorCodeAndMessage(err);

  // Permanent errors always win so permission/validation failures never stage locally.
  if (code && PERMANENT_ERROR_CODES.has(code)) {
    return 'permanent';
  }
  if (PERMANENT_ERROR_PATTERNS.some((pattern) => message.includes(pattern))) {
    return 'permanent';
  }

  if (code && TRANSIENT_ERROR_CODES.has(code)) {
    return 'transient';
  }
  if (TRANSIENT_ERROR_PATTERNS.some((pattern) => message.includes(pattern))) {
    return 'transient';
  }

  return 'permanent';
}

export function formatDealErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  if (typeof err === 'string' && err.trim()) {
    return err;
  }
  return fallback;
}

function sanitizeKeySegment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * Scoped localStorage key for a user + tenant pair.
 * Starts with `capewise_` so `purgeCapewiseStorage` clears it on sign-out.
 */
export function getPendingDealsStorageKey(ownerUid: string, tenantId: string): string {
  return `${PENDING_DEALS_STORAGE_PREFIX}${sanitizeKeySegment(ownerUid)}_${sanitizeKeySegment(tenantId)}`;
}

function resolveStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isValidPendingOperation(item: unknown, ownerUid: string, tenantId: string): item is PendingDealOperation {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Record<string, unknown>;
  if (candidate.ownerUid !== ownerUid || candidate.tenantId !== tenantId) return false;
  if (typeof candidate.dealId !== 'string' || !candidate.dealId) return false;
  if (typeof candidate.queuedAt !== 'string' || !candidate.queuedAt) return false;

  if (candidate.type === 'create') {
    const deal = candidate.deal as Record<string, unknown> | undefined;
    return Boolean(deal && typeof deal === 'object' && deal.id === candidate.dealId);
  }
  if (candidate.type === 'updateStage') {
    return typeof candidate.stage === 'string' && typeof candidate.updatedAt === 'string';
  }
  return false;
}

export function readPendingDealQueue(
  ownerUid: string,
  tenantId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): PendingDealOperation[] {
  if (!ownerUid || !tenantId) return [];
  const targetStorage = resolveStorage(storage);
  if (!targetStorage) return [];

  try {
    const raw = targetStorage.getItem(getPendingDealsStorageKey(ownerUid, tenantId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is PendingDealOperation => isValidPendingOperation(entry, ownerUid, tenantId))
      .map((entry) => {
        if (entry.type === 'create') {
          return {
            ...entry,
            deal: {
              ...entry.deal,
              stage: normalizeDealStage(String(entry.deal.stage)),
            },
          };
        }
        return {
          ...entry,
          stage: normalizeDealStage(String(entry.stage)),
        };
      });
  } catch {
    return [];
  }
}

export function writePendingDealQueue(
  ownerUid: string,
  tenantId: string,
  items: PendingDealOperation[],
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): StorageWriteOutcome {
  if (!ownerUid || !tenantId) {
    return { ok: false, error: 'Missing user or tenant scope for local deal staging.' };
  }
  const targetStorage = resolveStorage(storage);
  if (!targetStorage) {
    return { ok: false, error: 'Browser local storage is unavailable for local staging.' };
  }

  const key = getPendingDealsStorageKey(ownerUid, tenantId);
  try {
    const scoped = items.filter((item) => item.ownerUid === ownerUid && item.tenantId === tenantId);
    if (scoped.length === 0) {
      targetStorage.removeItem(key);
    } else {
      targetStorage.setItem(key, JSON.stringify(scoped));
    }
    return { ok: true };
  } catch (err: unknown) {
    const msg = formatDealErrorMessage(err, 'Browser storage quota exceeded.');
    return {
      ok: false,
      error: `Unable to stage deal locally (${msg}). Free browser storage or retry when online.`,
    };
  }
}

export function clearPendingDealQueue(
  ownerUid: string,
  tenantId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  if (!ownerUid || !tenantId) return;
  const targetStorage = resolveStorage(storage);
  if (!targetStorage) return;
  try {
    targetStorage.removeItem(getPendingDealsStorageKey(ownerUid, tenantId));
  } catch {
    // Ignore storage removal errors on cleanup
  }
}

export function enqueuePendingDealCreate(
  ownerUid: string,
  tenantId: string,
  deal: DealRecord,
  lastError?: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): EnqueuePendingResult {
  const current = readPendingDealQueue(ownerUid, tenantId, storage);
  const filtered = current.filter((item) => item.dealId !== deal.id);
  const nextOp: PendingDealOperation = {
    type: 'create',
    dealId: deal.id,
    ownerUid,
    tenantId,
    deal: {
      ...deal,
      ownerUid,
      tenantId,
      stage: normalizeDealStage(String(deal.stage)),
    },
    queuedAt: new Date().toISOString(),
    ...(lastError ? { lastError } : {}),
  };
  const next = [nextOp, ...filtered];
  const writeResult = writePendingDealQueue(ownerUid, tenantId, next, storage);
  if (!writeResult.ok) {
    return { ok: false, items: current, error: writeResult.error || 'Failed to write pending deal queue.' };
  }
  return { ok: true, items: next };
}

export function enqueuePendingStageUpdate(
  ownerUid: string,
  tenantId: string,
  dealId: string,
  stage: DealStage,
  updatedAt: string,
  lastError?: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): EnqueuePendingResult {
  const normalizedStage = normalizeDealStage(String(stage));
  const current = readPendingDealQueue(ownerUid, tenantId, storage);
  const existingCreateIndex = current.findIndex((item) => item.dealId === dealId && item.type === 'create');

  let next: PendingDealOperation[];
  if (existingCreateIndex >= 0) {
    const existingCreate = current[existingCreateIndex];
    if (existingCreate.type === 'create') {
      next = [...current];
      next[existingCreateIndex] = {
        ...existingCreate,
        deal: {
          ...existingCreate.deal,
          stage: normalizedStage,
          updatedAt,
        },
        ...(lastError ? { lastError } : {}),
      };
    } else {
      next = current;
    }
  } else {
    const filtered = current.filter((item) => item.dealId !== dealId);
    const nextOp: PendingDealOperation = {
      type: 'updateStage',
      dealId,
      ownerUid,
      tenantId,
      stage: normalizedStage,
      updatedAt,
      queuedAt: new Date().toISOString(),
      ...(lastError ? { lastError } : {}),
    };
    next = [...filtered, nextOp];
  }

  const writeResult = writePendingDealQueue(ownerUid, tenantId, next, storage);
  if (!writeResult.ok) {
    return { ok: false, items: current, error: writeResult.error || 'Failed to write pending stage update.' };
  }
  return { ok: true, items: next };
}

export interface PendingStageUpdateEntry {
  dealId: string;
  stage: DealStage;
}

export function enqueuePendingStageUpdatesBatch(
  ownerUid: string,
  tenantId: string,
  updates: ReadonlyArray<PendingStageUpdateEntry>,
  updatedAt: string,
  lastError?: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
  preloadedQueue?: PendingDealOperation[],
): EnqueuePendingResult {
  const current = preloadedQueue ? [...preloadedQueue] : readPendingDealQueue(ownerUid, tenantId, storage);
  if (updates.length === 0) {
    return { ok: true, items: current };
  }

  const normalizedById = new Map<string, DealStage>();
  for (const entry of updates) {
    if (!entry.dealId) continue;
    normalizedById.set(entry.dealId, normalizeDealStage(String(entry.stage)));
  }

  if (normalizedById.size === 0) {
    return { ok: true, items: current };
  }

  const handledCreateIds = new Set<string>();
  const next: PendingDealOperation[] = [];

  for (const item of current) {
    const nextStage = normalizedById.get(item.dealId);
    if (!nextStage) {
      next.push(item);
      continue;
    }

    if (item.type === 'create') {
      handledCreateIds.add(item.dealId);
      next.push({
        ...item,
        deal: {
          ...item.deal,
          stage: nextStage,
          updatedAt,
        },
        ...(lastError ? { lastError } : {}),
      });
    }
    // Existing updateStage entries for affected deals are replaced below
  }

  const queuedAt = new Date().toISOString();
  for (const [dealId, stage] of normalizedById.entries()) {
    if (handledCreateIds.has(dealId)) continue;
    next.push({
      type: 'updateStage',
      dealId,
      ownerUid,
      tenantId,
      stage,
      updatedAt,
      queuedAt,
      ...(lastError ? { lastError } : {}),
    });
  }

  const writeResult = writePendingDealQueue(ownerUid, tenantId, next, storage);
  if (!writeResult.ok) {
    return { ok: false, items: current, error: writeResult.error || 'Failed to write pending stage updates.' };
  }
  return { ok: true, items: next };
}

export function removePendingDealOperation(
  ownerUid: string,
  tenantId: string,
  dealId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): PendingDealOperation[] {
  const current = readPendingDealQueue(ownerUid, tenantId, storage);
  const next = current.filter((item) => item.dealId !== dealId);
  if (next.length !== current.length) {
    writePendingDealQueue(ownerUid, tenantId, next, storage);
  }
  return next;
}

export function removePendingDealOperations(
  ownerUid: string,
  tenantId: string,
  dealIds: ReadonlySet<string> | ReadonlyArray<string>,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
  preloadedQueue?: PendingDealOperation[],
): { items: PendingDealOperation[]; changed: boolean } {
  const current = preloadedQueue ? [...preloadedQueue] : readPendingDealQueue(ownerUid, tenantId, storage);
  const idSet = dealIds instanceof Set ? dealIds : new Set(dealIds);
  if (idSet.size === 0) {
    return { items: current, changed: false };
  }
  const next = current.filter((item) => !idSet.has(item.dealId));
  const changed = next.length !== current.length;
  if (changed) {
    writePendingDealQueue(ownerUid, tenantId, next, storage);
  }
  return { items: next, changed };
}

/**
 * Merges Firestore deals with locally queued operations while pruning stale
 * queue entries that Firestore has already confirmed.
 */
export function mergeDealsWithPendingQueue(
  firestoreDeals: DealRecord[],
  pendingItems: PendingDealOperation[],
): {
  mergedDeals: DealRecord[];
  remainingPending: PendingDealOperation[];
  prunedCount: number;
} {
  const byId = new Map<string, DealRecord>();
  for (const deal of firestoreDeals) {
    byId.set(deal.id, {
      ...deal,
      stage: normalizeDealStage(String(deal.stage)),
    });
  }

  const remainingPending: PendingDealOperation[] = [];
  let prunedCount = 0;

  for (const item of pendingItems) {
    const existing = byId.get(item.dealId);
    if (item.type === 'create') {
      if (existing) {
        // Firestore already has this deal by id — Firestore wins and stale local create is pruned.
        prunedCount += 1;
      } else {
        byId.set(item.dealId, {
          ...item.deal,
          stage: normalizeDealStage(String(item.deal.stage)),
        });
        remainingPending.push(item);
      }
    } else if (item.type === 'updateStage') {
      if (existing) {
        const existingUpdatedAt = typeof existing.updatedAt === 'string' ? existing.updatedAt : '';
        if (existing.stage === item.stage && existingUpdatedAt >= item.updatedAt) {
          prunedCount += 1;
        } else {
          byId.set(item.dealId, {
            ...existing,
            stage: item.stage,
            updatedAt: item.updatedAt,
          });
          remainingPending.push(item);
        }
      } else {
        // Deal no longer exists in Firestore; keep pending entry only if we shouldn't drop silently?
        // Actually, if the deal is missing from Firestore, prune stale stage update to avoid orphan badge.
        prunedCount += 1;
      }
    }
  }

  // Place pending creates first so newly staged drafts are immediately visible
  const pendingCreateIds = new Set(
    remainingPending.filter((item) => item.type === 'create').map((item) => item.dealId),
  );
  const pendingCreates: DealRecord[] = [];
  const otherDeals: DealRecord[] = [];
  for (const deal of byId.values()) {
    if (pendingCreateIds.has(deal.id)) {
      pendingCreates.push(deal);
    } else {
      otherDeals.push(deal);
    }
  }

  return {
    mergedDeals: [...pendingCreates, ...otherDeals],
    remainingPending,
    prunedCount,
  };
}

export interface ReplayDealCallbacks {
  persistCreate: (deal: DealRecord) => Promise<void>;
  persistStageUpdate: (dealId: string, stage: DealStage, updatedAt: string) => Promise<void>;
}

/**
 * Replays queued deal creations and stage updates idempotently by `deal.id`.
 * Each entry is removed from storage ONLY after the corresponding Firestore write resolves.
 */
export async function replayPendingDealQueue(
  ownerUid: string,
  tenantId: string,
  callbacks: ReplayDealCallbacks,
  options?: {
    targetDealId?: string;
    storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  },
): Promise<{ result: RetryPendingSyncResult; remainingItems: PendingDealOperation[] }> {
  const storage = options?.storage;
  const targetDealId = options?.targetDealId;
  const initialQueue = readPendingDealQueue(ownerUid, tenantId, storage);

  const itemsToReplay = targetDealId
    ? initialQueue.filter((item) => item.dealId === targetDealId)
    : initialQueue;

  let syncedCount = 0;
  let failedCount = 0;
  const errors: string[] = [];
  let workingQueue = [...initialQueue];

  for (const item of itemsToReplay) {
    try {
      if (item.type === 'create') {
        await callbacks.persistCreate(item.deal);
      } else {
        await callbacks.persistStageUpdate(item.dealId, item.stage, item.updatedAt);
      }
      // Clear item ONLY after Firestore confirms persistence
      workingQueue = workingQueue.filter((entry) => entry.dealId !== item.dealId);
      writePendingDealQueue(ownerUid, tenantId, workingQueue, storage);
      syncedCount += 1;
    } catch (err: unknown) {
      const msg = formatDealErrorMessage(err, `Failed to sync deal ${item.dealId}.`);
      failedCount += 1;
      errors.push(msg);
      workingQueue = workingQueue.map((entry) =>
        entry.dealId === item.dealId ? { ...entry, lastError: msg } : entry,
      );
      writePendingDealQueue(ownerUid, tenantId, workingQueue, storage);
    }
  }

  return {
    result: {
      syncedCount,
      failedCount,
      remainingCount: workingQueue.length,
      errors,
    },
    remainingItems: workingQueue,
  };
}

export interface MigrateGuestDealsResult {
  migratedDeals: DealRecord[];
  stagedCount: number;
  skippedDuplicateCount: number;
  failedPermanentCount: number;
  sessionCleared: boolean;
  pendingItems: PendingDealOperation[];
}

function resolveSessionStorage(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Migrates guest deals from `capewise_session_deals` into Firestore once a user
 * is authenticated, stamping `ownerUid` and `tenantId`, deduplicating against
 * existing Firestore records and pending queue items, staging transient write
 * errors into `dealSyncQueue`, and clearing `capewise_session_deals` once every
 * item has been written, deduplicated, or staged.
 */
export async function migrateGuestSessionDeals(
  ownerUid: string,
  tenantId: string,
  existingFirestoreDeals: DealRecord[],
  persistDeal: (deal: DealRecord) => Promise<void>,
  options?: {
    sessionStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
    localStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  },
): Promise<MigrateGuestDealsResult> {
  const targetSession = resolveSessionStorage(options?.sessionStorage);
  const targetLocal = options?.localStorage;
  const initialPending = readPendingDealQueue(ownerUid, tenantId, targetLocal);

  if (!ownerUid || !tenantId || !targetSession) {
    return {
      migratedDeals: [],
      stagedCount: 0,
      skippedDuplicateCount: 0,
      failedPermanentCount: 0,
      sessionCleared: false,
      pendingItems: initialPending,
    };
  }

  let raw: string | null = null;
  try {
    raw = targetSession.getItem(GUEST_SESSION_DEALS_KEY);
  } catch {
    return {
      migratedDeals: [],
      stagedCount: 0,
      skippedDuplicateCount: 0,
      failedPermanentCount: 0,
      sessionCleared: false,
      pendingItems: initialPending,
    };
  }

  if (!raw) {
    return {
      migratedDeals: [],
      stagedCount: 0,
      skippedDuplicateCount: 0,
      failedPermanentCount: 0,
      sessionCleared: false,
      pendingItems: initialPending,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    try {
      targetSession.removeItem(GUEST_SESSION_DEALS_KEY);
    } catch {
      // Ignore cleanup error on malformed payload
    }
    return {
      migratedDeals: [],
      stagedCount: 0,
      skippedDuplicateCount: 0,
      failedPermanentCount: 0,
      sessionCleared: true,
      pendingItems: initialPending,
    };
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    try {
      targetSession.removeItem(GUEST_SESSION_DEALS_KEY);
    } catch {
      // Ignore cleanup error on empty payload
    }
    return {
      migratedDeals: [],
      stagedCount: 0,
      skippedDuplicateCount: 0,
      failedPermanentCount: 0,
      sessionCleared: true,
      pendingItems: initialPending,
    };
  }

  const existingFirestoreIds = new Set(existingFirestoreDeals.map((d) => d.id));
  const existingQueuedIds = new Set(initialPending.map((item) => item.dealId));
  const seenGuestIds = new Set<string>();

  const migratedDeals: DealRecord[] = [];
  const remainingGuestDeals: DealRecord[] = [];
  let stagedCount = 0;
  let skippedDuplicateCount = 0;
  let failedPermanentCount = 0;

  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue;
    const guestDeal = entry as DealRecord;
    if (typeof guestDeal.id !== 'string' || !guestDeal.id.trim()) continue;

    if (seenGuestIds.has(guestDeal.id)) {
      skippedDuplicateCount += 1;
      continue;
    }
    seenGuestIds.add(guestDeal.id);

    if (existingFirestoreIds.has(guestDeal.id) || existingQueuedIds.has(guestDeal.id)) {
      skippedDuplicateCount += 1;
      continue;
    }

    const now = new Date().toISOString();
    const stampedDeal: DealRecord = {
      ...guestDeal,
      stage: normalizeDealStage(String(guestDeal.stage)),
      ownerUid,
      tenantId,
      createdAt:
        typeof guestDeal.createdAt === 'string' && guestDeal.createdAt.trim()
          ? guestDeal.createdAt
          : now,
      updatedAt:
        typeof guestDeal.updatedAt === 'string' && guestDeal.updatedAt.trim()
          ? guestDeal.updatedAt
          : now,
    };

    try {
      await persistDeal(stampedDeal);
      migratedDeals.push(stampedDeal);
      existingFirestoreIds.add(stampedDeal.id);
    } catch (err: unknown) {
      const message = formatDealErrorMessage(err, 'Failed to migrate guest deal.');
      const classification = classifyDealWriteError(err);
      if (classification === 'transient') {
        const staged = enqueuePendingDealCreate(
          ownerUid,
          tenantId,
          stampedDeal,
          message,
          targetLocal,
        );
        if (staged.ok) {
          stagedCount += 1;
          existingQueuedIds.add(stampedDeal.id);
        } else {
          failedPermanentCount += 1;
          remainingGuestDeals.push(guestDeal);
        }
      } else {
        failedPermanentCount += 1;
        remainingGuestDeals.push(guestDeal);
      }
    }
  }

  let sessionCleared = false;
  try {
    if (remainingGuestDeals.length === 0) {
      targetSession.removeItem(GUEST_SESSION_DEALS_KEY);
      sessionCleared = true;
    } else {
      targetSession.setItem(GUEST_SESSION_DEALS_KEY, JSON.stringify(remainingGuestDeals));
    }
  } catch {
    // Ignore storage update errors in restricted environments
  }

  return {
    migratedDeals,
    stagedCount,
    skippedDuplicateCount,
    failedPermanentCount,
    sessionCleared,
    pendingItems: readPendingDealQueue(ownerUid, tenantId, targetLocal),
  };
}
