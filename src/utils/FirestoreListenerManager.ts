/**
 * ============================================================
 * FILE: src/utils/FirestoreListenerManager.ts
 * PURPOSE:
 *   Centralizes Firestore onSnapshot subscriptions behind a singleton that
 *   de-duplicates listeners by id, caps the number of active listeners, and
 *   provides global teardown. Defers unauthenticated subscriptions to avoid
 *   corrupting the Firestore Watch stream (b815/ca9).
 *
 * RESPONSIBILITIES:
 *   - Share active onSnapshot streams across concurrent subscribers using reference counting
 *   - Keep streams alive across a short unmount grace period so rapid remounts reuse them
 *   - Replay the latest snapshot immediately to joining subscribers with zero extra reads
 *   - Enforce per-user isolation and clear all streams/timers on sign-out or clearAll()
 *   - Warn when the active listener cap (15) is exceeded
 *   - Defers subscriptions when unauthenticated to avoid Watch stream corruption
 *
 * ARCHITECTURE ROLE:
 *   Lifecycle manager for realtime Firestore listeners across the application,
 *   preventing unbounded subscription growth and duplicate collection reads.
 *
 * KEY ELEMENTS:
 *   - FirestoreListenerManager class (singleton)
 *   - firestoreManager exported singleton instance
 *
 * DEPENDENCIES:
 *   - firebase/firestore (onSnapshot, Query, QuerySnapshot, FirestoreError)
 *   - @/lib/firebase (auth) for unauthenticated guard and user isolation
 *   - @/lib/collectionCacheRegistry (registerCollectionCacheCleaner)
 *
 * DATA FLOW:
 *   Input:
 *     id, queryObj, onNext callback, optional onError callback
 *   Output:
 *     per-subscriber unsubscribe function that decrements ref-count and schedules grace teardown
 *
 * CHANGE NOTES:
 *   - Singleton pattern via private constructor and getInstance().
 *   - Exceeding the cap logs a warning but does not block new subscriptions.
 *   - Added auth guard + deferred noop for unauthenticated subs; wraps onSnapshot in try/catch
 *   - 2026-12-27: Upgraded to reference-counted shared listeners with unmount grace window,
 *     latest snapshot replay for joining subscribers, and user-switch teardown.
 *
 * AI AGENT NOTES:
 *   - Subscriptions are stored in a Map keyed by the caller-supplied id.
 *   - Do not create listeners without auth; manager is singleton—id must be stable per logical subscription
 * ============================================================
 */
import { onSnapshot, Query, QuerySnapshot, FirestoreError, type DocumentData } from 'firebase/firestore';
import { auth } from '@/lib/firebase';
import { registerCollectionCacheCleaner } from '@/lib/collectionCacheRegistry';

type ListenerCallback<T> = (snapshot: T) => void;
type ErrorCallback = (error: FirestoreError) => void;

type SnapshotSubscribeFn = (
  queryObj: Query<DocumentData, DocumentData>,
  onNext: ListenerCallback<QuerySnapshot<DocumentData>>,
  onError: ErrorCallback,
) => () => void;

interface SubscriberEntry {
  onNext: ListenerCallback<QuerySnapshot<DocumentData>>;
  onError?: ErrorCallback;
}

interface SharedSubscription {
  id: string;
  uid: string;
  unsubscribe: () => void;
  subscribers: Set<SubscriberEntry>;
  latestSnapshot: QuerySnapshot<DocumentData> | null;
  hasSnapshot: boolean;
  graceTimer: ReturnType<typeof setTimeout> | null;
}

const DEFAULT_UNMOUNT_GRACE_MS = 5_000;

class FirestoreListenerManager {
  private static instance: FirestoreListenerManager;
  private activeSubscriptions = new Map<string, SharedSubscription>();
  private readonly MAX_ACTIVE_LISTENERS = 15;
  private unmountGraceMs = DEFAULT_UNMOUNT_GRACE_MS;
  private snapshotFactory: SnapshotSubscribeFn | null = null;

  private constructor() {}

  static getInstance(): FirestoreListenerManager {
    if (!this.instance) {
      this.instance = new FirestoreListenerManager();
    }
    return this.instance;
  }

  private teardownSubscription(id: string, shared: SharedSubscription): void {
    if (shared.graceTimer !== null) {
      clearTimeout(shared.graceTimer);
      shared.graceTimer = null;
    }
    shared.subscribers.clear();
    if (this.activeSubscriptions.get(id) === shared) {
      this.activeSubscriptions.delete(id);
    }
    try {
      shared.unsubscribe();
    } catch (e) {
      console.warn(`[FirestoreListenerManager] unsubscribe error for ${id}:`, e);
    }
  }

  private createSubscriberCleanup(id: string, shared: SharedSubscription, subscriber: SubscriberEntry): () => void {
    let cleanedUp = false;
    return () => {
      if (cleanedUp) return;
      cleanedUp = true;

      shared.subscribers.delete(subscriber);

      // Only schedule teardown if this shared entry is still active and has no remaining subscribers
      if (this.activeSubscriptions.get(id) !== shared || shared.subscribers.size > 0) {
        return;
      }

      if (!auth.currentUser || auth.currentUser.uid !== shared.uid || this.unmountGraceMs <= 0) {
        this.teardownSubscription(id, shared);
        return;
      }

      if (shared.graceTimer !== null) {
        clearTimeout(shared.graceTimer);
      }

      const timer = setTimeout(() => {
        shared.graceTimer = null;
        if (this.activeSubscriptions.get(id) === shared && shared.subscribers.size === 0) {
          this.teardownSubscription(id, shared);
        }
      }, this.unmountGraceMs);

      if (typeof (timer as { unref?: () => void }).unref === 'function') {
        (timer as { unref: () => void }).unref();
      }
      shared.graceTimer = timer;
    };
  }

  subscribeQuery(
    id: string,
    queryObj: Query<any, any>,
    onNext: ListenerCallback<QuerySnapshot<any>>,
    onError?: ErrorCallback
  ): () => void {
    // Auth guard: defer unauthenticated subscriptions to avoid Watch stream corruption (b815/ca9).
    // Callers (useSafeFirestoreListener) will re-subscribe when auth becomes available via deps.
    const currentUser = auth.currentUser;
    if (!currentUser) {
      console.warn(`[FirestoreListenerManager] Deferring subscription ${id} — no authenticated user`);
      return () => {};
    }

    const subscriber: SubscriberEntry = { onNext, onError };
    const existing = this.activeSubscriptions.get(id);

    if (existing) {
      if (existing.uid === currentUser.uid) {
        // Reuse the live shared stream and cancel any pending grace-period teardown.
        if (existing.graceTimer !== null) {
          clearTimeout(existing.graceTimer);
          existing.graceTimer = null;
        }
        existing.subscribers.add(subscriber);

        if (existing.hasSnapshot && existing.latestSnapshot !== null) {
          try {
            onNext(existing.latestSnapshot);
          } catch (err) {
            console.error(`[FirestoreListenerManager] Replay onNext error for ${id}:`, err);
          }
        }

        return this.createSubscriberCleanup(id, existing, subscriber);
      }

      // Different user on the same listener ID — tear down stale stream immediately to prevent cross-user bleed.
      this.teardownSubscription(id, existing);
    }

    if (this.activeSubscriptions.size >= this.MAX_ACTIVE_LISTENERS) {
      console.warn(`[FirestoreListenerManager] Max active listeners reached (${this.MAX_ACTIVE_LISTENERS}). Expect potential performance or billing spikes.`);
    }

    const shared: SharedSubscription = {
      id,
      uid: currentUser.uid,
      unsubscribe: () => {},
      subscribers: new Set<SubscriberEntry>([subscriber]),
      latestSnapshot: null,
      hasSnapshot: false,
      graceTimer: null,
    };

    const subscribeFn: SnapshotSubscribeFn =
      this.snapshotFactory ??
      ((q, handleNext, handleError) => onSnapshot(q, handleNext, handleError));

    try {
      this.activeSubscriptions.set(id, shared);
      shared.unsubscribe = subscribeFn(
        queryObj,
        (snapshot) => {
          if (this.activeSubscriptions.get(id) !== shared) return;
          shared.latestSnapshot = snapshot;
          shared.hasSnapshot = true;
          for (const sub of Array.from(shared.subscribers)) {
            try {
              sub.onNext(snapshot);
            } catch (err) {
              console.error(`[FirestoreListenerManager] Subscriber onNext error for ${id}:`, err);
            }
          }
        },
        (error) => {
          if (this.activeSubscriptions.get(id) !== shared) return;
          console.warn(`[Firestore Subscription Error Caught for ${id}]:`, error.message);
          for (const sub of Array.from(shared.subscribers)) {
            if (sub.onError) {
              try {
                sub.onError(error);
              } catch (err) {
                console.error(`[FirestoreListenerManager] Subscriber onError error for ${id}:`, err);
              }
            }
          }
        }
      );
    } catch (err: any) {
      console.error(`[FirestoreListenerManager] onSnapshot threw synchronously for ${id}:`, err?.message ?? err);
      this.activeSubscriptions.delete(id);
      shared.subscribers.clear();
      return () => {};
    }

    return this.createSubscriberCleanup(id, shared, subscriber);
  }

  getActiveListenerCount(): number {
    return this.activeSubscriptions.size;
  }

  getSubscriberCount(id: string): number {
    return this.activeSubscriptions.get(id)?.subscribers.size ?? 0;
  }

  setUnmountGraceMs(ms: number): void {
    this.unmountGraceMs = Math.max(0, ms);
  }

  setSnapshotFactoryForTesting(factory: SnapshotSubscribeFn | null): void {
    this.snapshotFactory = factory;
  }

  clearAll() {
    const entries = Array.from(this.activeSubscriptions.entries());
    for (const [id, shared] of entries) {
      this.teardownSubscription(id, shared);
    }
    this.activeSubscriptions.clear();
  }
}

export const firestoreManager = FirestoreListenerManager.getInstance();

registerCollectionCacheCleaner(() => {
  firestoreManager.clearAll();
});
