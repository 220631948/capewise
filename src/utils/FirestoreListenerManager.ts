/**
 * ============================================================
 * FILE: src/utils/FirestoreListenerManager.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's utils layer, contributing to overall system architecture.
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
 * FILE: src/utils/FirestoreListenerManager.ts
 * PURPOSE:
 *   Centralizes Firestore onSnapshot subscriptions behind a singleton that
 *   de-duplicates listeners by id, caps the number of active listeners, and
 *   provides global teardown. Defers unauthenticated subscriptions to avoid
 *   corrupting the Firestore Watch stream (b815/ca9).
 *
 * RESPONSIBILITIES:
 *   - Subscribe to queries with id-based replacement (re-subscribe unsubscribes old)
 *   - Warn when the active listener cap (15) is exceeded
 *   - Return per-subscription unsubscribe functions and clearAll() for cleanup
 *   - Defers subscriptions when unauthenticated to avoid Watch stream corruption
 *
 * ARCHITECTURE ROLE:
 *   Lifecycle manager for realtime Firestore listeners across the application,
 *   preventing unbounded subscription growth.
 *
 * KEY ELEMENTS:
 *   - FirestoreListenerManager class (singleton)
 *   - firestoreManager exported singleton instance
 *
 * DEPENDENCIES:
 *   - firebase/firestore (onSnapshot, Query, QuerySnapshot, FirestoreError)
 *   - @/lib/firebase (auth) for unauthenticated guard
 *
 * DATA FLOW:
 *   Input:
 *     id, queryObj, onNext callback, optional onError callback
 *   Output:
 *     unsubscribe function that removes and forgets the subscription
 *
 * CHANGE NOTES:
 *   - Singleton pattern via private constructor and getInstance().
 *   - Exceeding the cap logs a warning but does not block new subscriptions.
 *   - Added auth guard + deferred noop for unauthenticated subs; wraps onSnapshot in try/catch
 *
 * AI AGENT NOTES:
 *   - Subscriptions are stored in a Map keyed by the caller-supplied id.
 *   - Do not create listeners without auth; manager is singleton—id must be stable per logical subscription
 * ============================================================
 */
import { onSnapshot, Query, QuerySnapshot, FirestoreError } from 'firebase/firestore';
import { auth } from '@/lib/firebase';

type ListenerCallback<T> = (snapshot: T) => void;
type ErrorCallback = (error: FirestoreError) => void;

class FirestoreListenerManager {
  private static instance: FirestoreListenerManager;
  private activeSubscriptions = new Map<string, { unsubscribe: () => void; id: string; }>();
  private readonly MAX_ACTIVE_LISTENERS = 15;

  private constructor() {}

  static getInstance(): FirestoreListenerManager {
    if (!this.instance) {
      this.instance = new FirestoreListenerManager();
    }
    return this.instance;
  }

  subscribeQuery(
    id: string,
    queryObj: Query<any, any>,
    onNext: ListenerCallback<QuerySnapshot<any>>,
    onError?: ErrorCallback
  ): () => void {
    if (this.activeSubscriptions.has(id)) {
      this.activeSubscriptions.get(id)?.unsubscribe();
      this.activeSubscriptions.delete(id);
    }

    // Auth guard: defer unauthenticated subscriptions to avoid Watch stream corruption (b815/ca9).
    // Callers (useSafeFirestoreListener) will re-subscribe when auth becomes available via deps.
    if (!auth.currentUser) {
      console.warn(`[FirestoreListenerManager] Deferring subscription ${id} — no authenticated user`);
      const noop = () => {};
      this.activeSubscriptions.set(id, { unsubscribe: noop, id });
      return () => {
        const entry = this.activeSubscriptions.get(id);
        if (entry) {
          try { 
            entry.unsubscribe(); 
          } catch {
            // Unsubscribe failure ignored during cleanup
          }
          this.activeSubscriptions.delete(id);
        }
      };
    }

    if (this.activeSubscriptions.size >= this.MAX_ACTIVE_LISTENERS) {
      console.warn(`[FirestoreListenerManager] Max active listeners reached (${this.MAX_ACTIVE_LISTENERS}). Expect potential performance or billing spikes.`);
    }

    let unsubscribe: () => void;
    try {
      unsubscribe = onSnapshot(
        queryObj,
        (snapshot) => {
          onNext(snapshot);
        },
        (error) => {
          console.warn(`[Firestore Subscription Error Caught for ${id}]:`, error.message);
          if (onError) onError(error);
        }
      );
    } catch (err: any) {
      console.error(`[FirestoreListenerManager] onSnapshot threw synchronously for ${id}:`, err?.message ?? err);
      const noop = () => {};
      this.activeSubscriptions.set(id, { unsubscribe: noop, id });
      return () => {
        const entry = this.activeSubscriptions.get(id);
        if (entry) {
          try { 
            entry.unsubscribe(); 
          } catch {
            // Unsubscribe failure ignored during error cleanup
          }
          this.activeSubscriptions.delete(id);
        }
      };
    }

    this.activeSubscriptions.set(id, { unsubscribe, id });

    return () => {
      const entry = this.activeSubscriptions.get(id);
      if (entry) {
        try { entry.unsubscribe(); } catch (e) { console.warn(`[FirestoreListenerManager] unsubscribe error for ${id}:`, e); }
        this.activeSubscriptions.delete(id);
      }
    };
  }

  clearAll() {
    const subs = Array.from(this.activeSubscriptions.values());
    for (const sub of subs) {
      try { sub.unsubscribe(); } catch (e) { console.warn(`[FirestoreListenerManager] clearAll unsubscribe error for ${sub.id}:`, e); }
    }
    this.activeSubscriptions.clear();
  }
}

export const firestoreManager = FirestoreListenerManager.getInstance();
