/**
 * ============================================================
 * FILE: src/contexts/connectionHealthCoordinator.ts
 * PURPOSE:
 *   Visibility-gated, cross-tab health probe coordinator using
 *   BroadcastChannel and localStorage snapshot + bounded lease
 *   coordination. Ensures hidden tabs issue zero automatic probes
 *   and multiple visible tabs share one 5-minute probe cycle.
 *
 * RESPONSIBILITIES:
 *   - Gate automatic health polling on tab visibility (`isDocumentVisible`)
 *   - Track and cancel every pending `requestIdleCallback` / `setTimeout`
 *     handle and periodic 5-minute interval on hide or dispose
 *   - Coordinate probe ownership across same-origin tabs via a bounded
 *     15-second lease and 5-minute shared cooldown in `localStorage`
 *   - Serialize only non-sensitive health status fields (`id`, `status`,
 *     `lastChecked`, `httpCode`, `errorMessage`) for cross-tab sharing
 *   - Rehydrate ISO `lastChecked` timestamps back into valid `Date`
 *     instances when receiving `BroadcastChannel` or `storage` updates
 *   - Fall back cleanly to per-tab visibility-gated polling if
 *     `BroadcastChannel` or `localStorage` is unavailable or throws
 *
 * ARCHITECTURE ROLE:
 *   Pure, framework-free coordinator consumed by `ConnectionHealthProvider`
 *   in `src/contexts/ConnectionHealthContext.tsx` and verified by unit tests
 *   in `src/contexts/__tests__/ConnectionHealthCoordinator.test.ts`.
 *
 * KEY ELEMENTS:
 *   - HEALTH_POLL_INTERVAL_MS, HEALTH_PROBE_LEASE_MS,
 *     HEALTH_IDLE_TIMEOUT_MS, HEALTH_FALLBACK_DELAY_MS
 *   - serializeServiceHealthSnapshot, mergeHealthSnapshot
 *   - createConnectionHealthCoordinator
 *
 * DEPENDENCIES:
 *   - ./authRefreshController (isDocumentVisible, VisibilityDocumentLike)
 *
 * DATA FLOW:
 *   Input: visibility events, BroadcastChannel messages, storage events,
 *          and probe results from ConnectionHealthProvider
 *   Output: deduplicated probe invocations and rehydrated ServiceHealth[]
 *           updates delivered to sibling tabs
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to eliminate background-tab health probes and
 *     collapse redundant multi-tab probes into a single browser-wide cycle.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of React and Firebase imports so it can be
 *     unit-tested deterministically with fake clocks, channels, and storage.
 *   - Never persist sensitive fields or endpoints in localStorage or
 *     BroadcastChannel payloads; store only id, status, lastChecked,
 *     httpCode, and errorMessage.
 * ============================================================
 */

import { isDocumentVisible, type VisibilityDocumentLike } from './authRefreshController';

export const HEALTH_POLL_INTERVAL_MS = 5 * 60 * 1000;
export const HEALTH_PROBE_LEASE_MS = 15 * 1000;
export const HEALTH_IDLE_TIMEOUT_MS = 8000;
export const HEALTH_FALLBACK_DELAY_MS = 4000;

export const HEALTH_BROADCAST_CHANNEL_NAME = 'capewise:connection-health';
export const HEALTH_SNAPSHOT_STORAGE_KEY = 'capewise:connection-health:snapshot';
export const HEALTH_LEASE_STORAGE_KEY = 'capewise:connection-health:lease';

export type CoordinatedServiceStatus = 'operational' | 'degraded' | 'offline' | 'checking';

export interface CoordinatedServiceHealth {
  id: string;
  name: string;
  endpoint: string;
  status: CoordinatedServiceStatus;
  lastChecked: Date | null;
  errorMessage?: string;
  httpCode?: number;
}

export interface SerializedServiceHealth {
  id: string;
  status: CoordinatedServiceStatus;
  lastChecked: string | null;
  httpCode?: number;
  errorMessage?: string;
}

export interface HealthSnapshotPayload {
  version: 1;
  updatedAt: number;
  tabId: string;
  services: SerializedServiceHealth[];
}

export interface HealthBroadcastMessage extends HealthSnapshotPayload {
  type: 'health-snapshot';
}

export interface HealthLeasePayload {
  ownerId: string;
  expiresAt: number;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

export interface BroadcastChannelLike {
  postMessage: (message: unknown) => void;
  addEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void;
  removeEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void;
  close: () => void;
}

export type BroadcastChannelCtorLike = new (name: string) => BroadcastChannelLike;

export interface CoordinatorWindowLike {
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
  cancelIdleCallback?: (id: number) => void;
  localStorage?: StorageLike;
}

export interface ConnectionHealthCoordinatorOptions {
  runProbe: () => Promise<CoordinatedServiceHealth[]>;
  onRemoteSnapshot: (services: SerializedServiceHealth[], updatedAt: number) => void;
  tabId?: string;
  cooldownMs?: number;
  intervalMs?: number;
  leaseMs?: number;
  idleTimeoutMs?: number;
  fallbackDelayMs?: number;
  channelName?: string;
  snapshotStorageKey?: string;
  leaseStorageKey?: string;
  now?: () => number;
  doc?: VisibilityDocumentLike | null;
  win?: CoordinatorWindowLike | null;
  storage?: StorageLike | null;
  BroadcastChannelCtor?: BroadcastChannelCtorLike | null;
  requestIdleCallbackFn?: ((callback: () => void, options?: { timeout?: number }) => number) | null;
  cancelIdleCallbackFn?: ((id: number) => void) | null;
  setTimeoutFn?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
  setIntervalFn?: (callback: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (id: ReturnType<typeof setInterval>) => void;
}

export interface ConnectionHealthCoordinator {
  start: () => () => void;
  triggerAutomaticCheck: () => Promise<boolean>;
  runManualCheck: () => Promise<void>;
  isChecking: () => boolean;
  getTabId: () => string;
}

const VALID_STATUSES = new Set<CoordinatedServiceStatus>([
  'operational',
  'degraded',
  'offline',
  'checking',
]);

function isValidStatus(value: unknown): value is CoordinatedServiceStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value as CoordinatedServiceStatus);
}

function generateTabId(): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  return `tab-${Date.now().toString(36)}-${randomPart}`;
}

function parseValidDate(iso: string | null | undefined): Date | null {
  if (typeof iso !== 'string' || iso.length === 0) return null;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Serializes ServiceHealth[] to contain ONLY non-sensitive fields:
 * `id`, `status`, `lastChecked`, `httpCode`, and `errorMessage`.
 */
export function serializeServiceHealthList(
  services: readonly CoordinatedServiceHealth[],
): SerializedServiceHealth[] {
  return services.map((service) => {
    const serialized: SerializedServiceHealth = {
      id: service.id,
      status: service.status,
      lastChecked:
        service.lastChecked instanceof Date && !Number.isNaN(service.lastChecked.getTime())
          ? service.lastChecked.toISOString()
          : null,
    };
    if (typeof service.httpCode === 'number') {
      serialized.httpCode = service.httpCode;
    }
    if (typeof service.errorMessage === 'string' && service.errorMessage.length > 0) {
      serialized.errorMessage = service.errorMessage;
    }
    return serialized;
  });
}

/**
 * Merges a serialized cross-tab health snapshot onto the local services list,
 * preserving local `name` and `endpoint` metadata and rehydrating `lastChecked`
 * ISO strings back into `Date` instances.
 */
export function mergeHealthSnapshot<T extends CoordinatedServiceHealth>(
  baseServices: readonly T[],
  incoming: readonly SerializedServiceHealth[],
): T[] {
  const byId = new Map<string, SerializedServiceHealth>();
  for (const item of incoming) {
    if (item && typeof item.id === 'string' && isValidStatus(item.status)) {
      byId.set(item.id, item);
    }
  }

  return baseServices.map((service) => {
    const update = byId.get(service.id);
    if (!update) return service;

    const next: CoordinatedServiceHealth = {
      id: service.id,
      name: service.name,
      endpoint: service.endpoint,
      status: update.status,
      lastChecked: parseValidDate(update.lastChecked),
    };
    if (typeof update.httpCode === 'number') {
      next.httpCode = update.httpCode;
    }
    if (typeof update.errorMessage === 'string' && update.errorMessage.length > 0) {
      next.errorMessage = update.errorMessage;
    }
    return next as T;
  });
}

function parseSnapshotPayload(raw: unknown): HealthSnapshotPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (
    candidate.version !== 1 ||
    typeof candidate.updatedAt !== 'number' ||
    !Number.isFinite(candidate.updatedAt) ||
    typeof candidate.tabId !== 'string' ||
    !Array.isArray(candidate.services)
  ) {
    return null;
  }

  const services: SerializedServiceHealth[] = [];
  for (const entry of candidate.services) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== 'string' || !isValidStatus(item.status)) continue;
    const normalized: SerializedServiceHealth = {
      id: item.id,
      status: item.status,
      lastChecked: typeof item.lastChecked === 'string' ? item.lastChecked : null,
    };
    if (typeof item.httpCode === 'number') {
      normalized.httpCode = item.httpCode;
    }
    if (typeof item.errorMessage === 'string' && item.errorMessage.length > 0) {
      normalized.errorMessage = item.errorMessage;
    }
    services.push(normalized);
  }

  if (services.length === 0) return null;

  return {
    version: 1,
    updatedAt: candidate.updatedAt,
    tabId: candidate.tabId,
    services,
  };
}

function parseLeasePayload(raw: unknown): HealthLeasePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.ownerId !== 'string' ||
    candidate.ownerId.length === 0 ||
    typeof candidate.expiresAt !== 'number' ||
    !Number.isFinite(candidate.expiresAt)
  ) {
    return null;
  }
  return {
    ownerId: candidate.ownerId,
    expiresAt: candidate.expiresAt,
  };
}

function safeJsonParse(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

type PendingHandle =
  | { kind: 'idle'; id: number }
  | { kind: 'timeout'; id: ReturnType<typeof setTimeout> };

export function createConnectionHealthCoordinator(
  options: ConnectionHealthCoordinatorOptions,
): ConnectionHealthCoordinator {
  const {
    runProbe,
    onRemoteSnapshot,
    tabId = generateTabId(),
    cooldownMs = HEALTH_POLL_INTERVAL_MS,
    intervalMs = HEALTH_POLL_INTERVAL_MS,
    leaseMs = HEALTH_PROBE_LEASE_MS,
    idleTimeoutMs = HEALTH_IDLE_TIMEOUT_MS,
    fallbackDelayMs = HEALTH_FALLBACK_DELAY_MS,
    channelName = HEALTH_BROADCAST_CHANNEL_NAME,
    snapshotStorageKey = HEALTH_SNAPSHOT_STORAGE_KEY,
    leaseStorageKey = HEALTH_LEASE_STORAGE_KEY,
    now = () => Date.now(),
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof window !== 'undefined' ? (window as unknown as CoordinatorWindowLike) : null,
    storage: injectedStorage,
    BroadcastChannelCtor =
      typeof BroadcastChannel !== 'undefined'
        ? (BroadcastChannel as unknown as BroadcastChannelCtorLike)
        : null,
    requestIdleCallbackFn: injectedRequestIdleCallback,
    cancelIdleCallbackFn: injectedCancelIdleCallback,
    setTimeoutFn = (cb, ms) => setTimeout(cb, ms),
    clearTimeoutFn = (id) => clearTimeout(id),
    setIntervalFn = (cb, ms) => setInterval(cb, ms),
    clearIntervalFn = (id) => clearInterval(id),
  } = options;

  const resolveRequestIdleCallback = ():
    | ((callback: () => void, opts?: { timeout?: number }) => number)
    | null => {
    if (injectedRequestIdleCallback !== undefined) {
      return injectedRequestIdleCallback;
    }
    if (win && typeof win.requestIdleCallback === 'function') {
      return (cb, opts) => win.requestIdleCallback!(cb, opts);
    }
    return null;
  };

  const resolveCancelIdleCallback = (): ((id: number) => void) | null => {
    if (injectedCancelIdleCallback !== undefined) {
      return injectedCancelIdleCallback;
    }
    if (win && typeof win.cancelIdleCallback === 'function') {
      return (id) => win.cancelIdleCallback!(id);
    }
    return null;
  };

  const getStorage = (): StorageLike | null => {
    if (injectedStorage !== undefined) {
      return injectedStorage;
    }
    try {
      return win?.localStorage ?? null;
    } catch {
      return null;
    }
  };

  let isChecking = false;
  let disposed = true;
  let pendingHandle: PendingHandle | null = null;
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let channel: BroadcastChannelLike | null = null;
  let lastLocalCheckedAt = 0;
  let lastAppliedUpdatedAt = 0;

  const readSharedSnapshot = (): HealthSnapshotPayload | null => {
    const store = getStorage();
    if (!store) return null;
    try {
      return parseSnapshotPayload(safeJsonParse(store.getItem(snapshotStorageKey)));
    } catch {
      return null;
    }
  };

  const readLease = (): HealthLeasePayload | null => {
    const store = getStorage();
    if (!store) return null;
    try {
      return parseLeasePayload(safeJsonParse(store.getItem(leaseStorageKey)));
    } catch {
      return null;
    }
  };

  const tryAcquireLease = (force: boolean): boolean => {
    const store = getStorage();
    if (!store) return true; // Storage unavailable -> fall back to per-tab polling

    const currentTime = now();
    if (!force) {
      const existing = readLease();
      if (existing && existing.ownerId !== tabId && existing.expiresAt > currentTime) {
        return false;
      }
    }

    const lease: HealthLeasePayload = {
      ownerId: tabId,
      expiresAt: currentTime + leaseMs,
    };

    try {
      store.setItem(leaseStorageKey, JSON.stringify(lease));
      // Best-effort read-back verification in case another tab raced simultaneously
      const verified = readLease();
      if (!force && verified && verified.ownerId !== tabId && verified.expiresAt > currentTime) {
        return false;
      }
    } catch {
      // Storage write failed (e.g. QuotaExceededError / SecurityError) -> proceed locally
    }

    return true;
  };

  const releaseLease = () => {
    const store = getStorage();
    if (!store) return;
    try {
      const existing = readLease();
      if (existing && existing.ownerId === tabId) {
        store.removeItem(leaseStorageKey);
      }
    } catch {
      // Ignore storage errors on cleanup
    }
  };

  const applyRemoteSnapshot = (payload: HealthSnapshotPayload) => {
    if (payload.tabId === tabId) return;
    if (payload.updatedAt <= lastAppliedUpdatedAt) return;
    lastAppliedUpdatedAt = payload.updatedAt;
    if (payload.updatedAt > lastLocalCheckedAt) {
      lastLocalCheckedAt = payload.updatedAt;
    }
    onRemoteSnapshot(payload.services, payload.updatedAt);
  };

  const syncFromStorage = (): HealthSnapshotPayload | null => {
    const snapshot = readSharedSnapshot();
    if (snapshot) {
      applyRemoteSnapshot(snapshot);
    }
    return snapshot;
  };

  const publishSnapshot = (services: readonly CoordinatedServiceHealth[], updatedAt: number) => {
    const serialized = serializeServiceHealthList(services);
    const payload: HealthSnapshotPayload = {
      version: 1,
      updatedAt,
      tabId,
      services: serialized,
    };

    const store = getStorage();
    if (store) {
      try {
        store.setItem(snapshotStorageKey, JSON.stringify(payload));
      } catch {
        // Ignore storage write failures in restricted browser contexts
      }
    }

    if (channel) {
      const message: HealthBroadcastMessage = {
        type: 'health-snapshot',
        ...payload,
      };
      try {
        channel.postMessage(message);
      } catch {
        // Ignore BroadcastChannel postMessage failures
      }
    }
  };

  const isWithinCooldown = (snapshot: HealthSnapshotPayload | null): boolean => {
    const currentTime = now();
    const sharedUpdatedAt = snapshot?.updatedAt ?? 0;
    const latestCheckedAt = Math.max(lastLocalCheckedAt, sharedUpdatedAt);
    return latestCheckedAt > 0 && currentTime - latestCheckedAt < cooldownMs;
  };

  const hasActiveRemoteLease = (): boolean => {
    const lease = readLease();
    return Boolean(lease && lease.ownerId !== tabId && lease.expiresAt > now());
  };

  const executeProbe = async (options: { force: boolean }): Promise<boolean> => {
    if (isChecking) return false;

    if (!options.force) {
      if (!isDocumentVisible(doc)) {
        return false;
      }
      const snapshot = syncFromStorage();
      if (isWithinCooldown(snapshot)) {
        return false;
      }
      if (!tryAcquireLease(false)) {
        return false;
      }
    } else {
      tryAcquireLease(true);
    }

    isChecking = true;
    try {
      const updatedServices = await runProbe();
      const completedAt = now();
      lastLocalCheckedAt = completedAt;
      lastAppliedUpdatedAt = completedAt;
      publishSnapshot(updatedServices, completedAt);
      return true;
    } finally {
      isChecking = false;
      releaseLease();
    }
  };

  const triggerAutomaticCheck = (): Promise<boolean> => executeProbe({ force: false });

  const runManualCheck = async (): Promise<void> => {
    await executeProbe({ force: true });
  };

  const cancelPendingIdle = () => {
    if (!pendingHandle) return;
    const handle = pendingHandle;
    pendingHandle = null;

    if (handle.kind === 'idle') {
      const cancelIdle = resolveCancelIdleCallback();
      if (cancelIdle) {
        try {
          cancelIdle(handle.id);
        } catch {
          // Ignore cancelIdleCallback errors
        }
      }
    } else {
      clearTimeoutFn(handle.id);
    }
  };

  const scheduleIdleCheck = () => {
    if (disposed || !isDocumentVisible(doc)) return;
    cancelPendingIdle();

    const requestIdle = resolveRequestIdleCallback();
    if (requestIdle) {
      const id = requestIdle(
        () => {
          pendingHandle = null;
          void triggerAutomaticCheck();
        },
        { timeout: idleTimeoutMs },
      );
      pendingHandle = { kind: 'idle', id };
    } else {
      const id = setTimeoutFn(() => {
        pendingHandle = null;
        void triggerAutomaticCheck();
      }, fallbackDelayMs);
      pendingHandle = { kind: 'timeout', id };
    }
  };

  const stopPolling = () => {
    cancelPendingIdle();
    if (intervalId !== null) {
      clearIntervalFn(intervalId);
      intervalId = null;
    }
  };

  const startInterval = () => {
    if (disposed || intervalId !== null || !isDocumentVisible(doc)) return;
    intervalId = setIntervalFn(() => {
      scheduleIdleCheck();
    }, intervalMs);
  };

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (isDocumentVisible(doc)) {
      const snapshot = syncFromStorage();
      startInterval();
      if (!isWithinCooldown(snapshot) && !hasActiveRemoteLease()) {
        scheduleIdleCheck();
      }
    } else {
      stopPolling();
    }
  };

  const handleBroadcastMessage = (event: { data: unknown }) => {
    if (disposed) return;
    const raw = event?.data as Record<string, unknown> | null;
    if (!raw || raw.type !== 'health-snapshot') return;
    const payload = parseSnapshotPayload(raw);
    if (payload) {
      applyRemoteSnapshot(payload);
    }
  };

  const handleStorageEvent = (event: Event) => {
    if (disposed) return;
    const storageEvent = event as { key?: string | null; newValue?: string | null };
    if (storageEvent.key !== snapshotStorageKey || !storageEvent.newValue) return;
    const payload = parseSnapshotPayload(safeJsonParse(storageEvent.newValue));
    if (payload) {
      applyRemoteSnapshot(payload);
    }
  };

  const start = () => {
    disposed = false;

    // Open BroadcastChannel if available (gracefully ignored if restricted or unsupported)
    if (BroadcastChannelCtor) {
      try {
        channel = new BroadcastChannelCtor(channelName);
        channel.addEventListener('message', handleBroadcastMessage);
      } catch {
        channel = null;
      }
    }

    doc?.addEventListener('visibilitychange', handleVisibilityChange);
    win?.addEventListener('storage', handleStorageEvent);

    // Immediately hydrate any fresh snapshot written by a sibling tab
    const initialSnapshot = syncFromStorage();

    if (isDocumentVisible(doc)) {
      startInterval();
      if (!isWithinCooldown(initialSnapshot) && !hasActiveRemoteLease()) {
        scheduleIdleCheck();
      }
    }

    return () => {
      disposed = true;
      stopPolling();
      doc?.removeEventListener('visibilitychange', handleVisibilityChange);
      win?.removeEventListener('storage', handleStorageEvent);
      if (channel) {
        try {
          channel.removeEventListener('message', handleBroadcastMessage);
          channel.close();
        } catch {
          // Ignore BroadcastChannel cleanup errors
        }
        channel = null;
      }
    };
  };

  return {
    start,
    triggerAutomaticCheck,
    runManualCheck,
    isChecking: () => isChecking,
    getTabId: () => tabId,
  };
}
