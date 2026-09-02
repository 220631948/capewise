/**
 * ============================================================
 * FILE: src/hooks/useSafeFirestoreListener.ts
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
 * FILE: src/hooks/useSafeFirestoreListener.ts
 * PURPOSE:
 *   Wraps Firestore real-time query subscriptions in a safe lifecycle managed
 *   by the FirestoreListenerManager, guarding against rapid re-subscribes,
 *   callback crashes, and subscription setup/cleanup exceptions.
 *   Adds an auth guard to prevent unauthenticated Watch stream corruption.
 *
 * RESPONSIBILITIES:
 *   - Subscribe/unsubscribe queries via firestoreManager keyed by listenerId
 *   - Keep stable closures for onNext/onError across re-renders
 *   - Isolate callback errors so they do not break the React tree
 *   - Guards against unauthenticated subs (skips when auth.currentUser is null)
 *
 * ARCHITECTURE ROLE:
 *   Shared subscription primitive used by most data hooks to avoid listener
 *   leakage and unhandled errors.
 *
 * KEY ELEMENTS:
 *   - useSafeFirestoreListener(listenerId, queryObj, onNext, onError?, deps?)
 *
 * DEPENDENCIES:
 *   - react (useEffect, useRef)
 *   - firebase/firestore (Query, QuerySnapshot, FirestoreError)
 *   - @/utils/FirestoreListenerManager (firestoreManager)
 *   - @/lib/firebase (auth) for unauthenticated guard
 *
 * DATA FLOW:
 *   Input:
 *     listenerId, queryObj, onNext, onError, deps
 *   Output:
 *     QuerySnapshot deliveries to onNext; errors to onError
 *
 * CHANGE NOTES:
 *   - Null queryObj skips subscription entirely
 *   - Callback and setup/cleanup errors are logged, never thrown
 *   - Added auth guard — skips subscription when auth.currentUser is null; relies on deps change to retry after auth
 *
 * AI AGENT NOTES:
 *   - listenerId must be unique per logical subscription to avoid collisions; derive from activeProject.id/tenantId and keep stable per logical stream
 *   - Do not create listeners without auth; unauthenticated calls are deferred/nooped to avoid b815/ca9 WatchChangeAggregator crash
 * ============================================================
 */
import { useEffect, useRef } from 'react';
import { Query, QuerySnapshot, FirestoreError } from 'firebase/firestore';
import { firestoreManager } from '@/utils/FirestoreListenerManager';
import { auth } from '@/lib/firebase';

// listenerId must be unique per logical subscription and stable across rapid activeProject.id changes
// e.g. `drawings-${activeProject.id}` or `annotations-${tenantId}-${projectId}` — manager replaces old id entry explicitly
export function useSafeFirestoreListener(
  listenerId: string,
  queryObj: Query<any, any> | null,
  onNext: (snapshot: QuerySnapshot<any>) => void,
  onError?: (error: FirestoreError) => void,
  deps: any[] = []
) {
  const onNextRef = useRef(onNext);
  const onErrorRef = useRef(onError);

  // Maintain stable closure references to handle quick prop/state updates without resetting subscription
  useEffect(() => {
    onNextRef.current = onNext;
  }, [onNext]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!queryObj) return;
    // Auth guard: skip unauthenticated subscriptions to avoid Watch stream corruption (b815/ca9).
    // Hook will re-run when auth Hydrates and deps (user.uid/tenantId) change.
    if (!auth.currentUser) {
      return;
    }

    let isMounted = true;
    let unsubscribe: (() => void) | null = null;

    try {
      unsubscribe = firestoreManager.subscribeQuery(
        listenerId,
        queryObj,
        (snapshot) => {
          if (!isMounted) return;
          try {
            onNextRef.current(snapshot);
          } catch (callbackErr) {
            console.error(`[useSafeFirestoreListener] Error inside onNext callback for ${listenerId}:`, callbackErr);
          }
        },
        (error) => {
          if (!isMounted) return;
          console.warn(`[useSafeFirestoreListener] Subscription error details for listener ${listenerId}:`, error);
          if (onErrorRef.current) {
            try {
              onErrorRef.current(error);
            } catch (errHook) {
              console.error(`[useSafeFirestoreListener] Error inside error-reporter callback for ${listenerId}:`, errHook);
            }
          }
        }
      );
    } catch (err) {
      console.error(`[useSafeFirestoreListener] Fatal exception setup during subscription for ${listenerId}:`, err);
    }

    return () => {
      isMounted = false;
      if (unsubscribe) {
        try {
          unsubscribe();
        } catch (cleanupErr) {
          console.warn(`[useSafeFirestoreListener] Subscription cleanup exception for ${listenerId}:`, cleanupErr);
        }
      }
    };
    // eslint-disable-next-line
  }, [listenerId, ...deps]);
}
