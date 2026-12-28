/**
 * ============================================================
 * FILE: src/hooks/useVerifiedLocations.ts
 * PURPOSE:
 *   Subscribes to tenant-scoped analyst-verified coordinate overrides in
 *   Firestore `verified_locations` via a shared ref-counted live listener,
 *   delivering real-time updates across all active map layers and exports
 *   without duplicate Firestore Watch streams or stale module caches.
 *
 * RESPONSIBILITIES:
 *   - Build tenant-scoped, limit()-bounded Firestore queries for `verified_locations`
 *   - Share a single live listener per tenantId across all hook consumers
 *   - Clear state immediately on sign-out or tenant switch
 *   - Never cache transient read errors as an empty result set
 *
 * ARCHITECTURE ROLE:
 *   Read side of the verified-locations override pipeline consumed by
 *   useVectorLayer (live map re-merge) and LayerPanel (GeoJSON export).
 *
 * KEY ELEMENTS:
 *   - VerifiedLocation interface
 *   - MAX_VERIFIED_LOCATIONS
 *   - buildVerifiedLocationsQuery
 *   - createVerifiedLocationsStore
 *   - useVerifiedLocations()
 *
 * DEPENDENCIES:
 *   - react (useEffect, useState, useCallback)
 *   - firebase/firestore (collection, query, where, limit)
 *   - @/lib/firebase (db)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/utils/FirestoreListenerManager (firestoreManager)
 *   - @/hooks/useTenantFirestoreCollection (formatTenantListenerId)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user tenantId
 *   Output:
 *     { verifiedLocations, loading, error, retry }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced unscoped module-level singleton cache with a shared
 *     ref-counted tenant-scoped live listener with explicit limit(), sign-out
 *     and tenant-switch cleanup, and transient error recovery.
 *   - 2026-10-31: Added module-level singleton cache to avoid N reads per layer (OPT-030)
 *
 * AI AGENT NOTES:
 *   - Multiple useVectorLayer instances + LayerPanel mount this hook concurrently;
 *     ref-counting ensures only one Firestore listener exists per active tenant.
 * ============================================================
 */
import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  limit,
  query,
  where,
  type DocumentData,
  type Firestore,
  type Query,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { firestoreManager } from '@/utils/FirestoreListenerManager';
import { formatTenantListenerId } from '@/hooks/useTenantFirestoreCollection';

export const MAX_VERIFIED_LOCATIONS = 500;

export interface VerifiedLocation {
  id: string;
  tenantId?: string;
  featureId?: string;
  erfNumber?: string;
  layerId: string;
  originalCoords: [number, number];
  newCoords: [number, number];
  reason: string;
  verifiedBy: string;
  verifiedAt: any;
}

export interface VerifiedLocationsSnapshot {
  tenantId: string | null;
  verifiedLocations: VerifiedLocation[];
  loading: boolean;
  error: string | null;
}

export interface VerifiedLocationsStoreAdapter {
  subscribe: (
    tenantId: string,
    onNext: (locations: VerifiedLocation[]) => void,
    onError: (err: unknown) => void
  ) => () => void;
}

function getErrorMessage(err: unknown): string {
  if (
    err &&
    typeof err === 'object' &&
    'message' in err &&
    typeof (err as { message?: unknown }).message === 'string' &&
    (err as { message: string }).message.length > 0
  ) {
    return (err as { message: string }).message;
  }
  return 'Failed to load verified locations.';
}

export function buildVerifiedLocationsQuery(
  firestoreDb: Firestore,
  tenantId: string,
  maxResults: number = MAX_VERIFIED_LOCATIONS
): Query<DocumentData> {
  return query(
    collection(firestoreDb, 'verified_locations'),
    where('tenantId', '==', tenantId),
    limit(maxResults)
  );
}

const EMPTY_SNAPSHOT: VerifiedLocationsSnapshot = {
  tenantId: null,
  verifiedLocations: [],
  loading: false,
  error: null,
};

export function createVerifiedLocationsStore(adapter: VerifiedLocationsStoreAdapter) {
  let state: VerifiedLocationsSnapshot = { ...EMPTY_SNAPSHOT };
  const subscribers = new Set<() => void>();
  let activeUnsubscribe: (() => void) | null = null;
  let subscriptionGeneration = 0;

  const notify = () => {
    subscribers.forEach((listener) => {
      try {
        listener();
      } catch (err) {
        console.error('[useVerifiedLocations] Subscriber notification error:', err);
      }
    });
  };

  const teardownSubscription = () => {
    subscriptionGeneration += 1;
    if (activeUnsubscribe) {
      const unsub = activeUnsubscribe;
      activeUnsubscribe = null;
      try {
        unsub();
      } catch (err) {
        console.warn('[useVerifiedLocations] Unsubscribe error:', err);
      }
    }
  };

  const startSubscription = (tenantId: string) => {
    teardownSubscription();
    const generation = subscriptionGeneration;
    state = {
      tenantId,
      verifiedLocations: [],
      loading: true,
      error: null,
    };
    notify();

    try {
      activeUnsubscribe = adapter.subscribe(
        tenantId,
        (locations) => {
          if (generation !== subscriptionGeneration || state.tenantId !== tenantId) {
            return;
          }
          state = {
            tenantId,
            verifiedLocations: locations,
            loading: false,
            error: null,
          };
          notify();
        },
        (err) => {
          if (generation !== subscriptionGeneration || state.tenantId !== tenantId) {
            return;
          }
          // Do not cache read errors as an empty result set; clear activeUnsubscribe
          // so subsequent subscribers or retry() can re-establish the listener cleanly.
          activeUnsubscribe = null;
          state = {
            tenantId,
            verifiedLocations: state.verifiedLocations,
            loading: false,
            error: getErrorMessage(err),
          };
          notify();
        }
      );
    } catch (err) {
      activeUnsubscribe = null;
      state = {
        tenantId,
        verifiedLocations: [],
        loading: false,
        error: getErrorMessage(err),
      };
      notify();
    }
  };

  const clear = () => {
    teardownSubscription();
    state = { ...EMPTY_SNAPSHOT };
    notify();
  };

  const subscribe = (tenantId: string | null, listener: () => void): (() => void) => {
    if (!tenantId) {
      clear();
      return () => {};
    }

    subscribers.add(listener);

    if (state.tenantId !== tenantId) {
      startSubscription(tenantId);
    } else if (!activeUnsubscribe) {
      startSubscription(tenantId);
    }

    return () => {
      subscribers.delete(listener);
      if (subscribers.size === 0) {
        clear();
      }
    };
  };

  const retry = (tenantId: string | null) => {
    if (!tenantId) {
      clear();
      return;
    }
    startSubscription(tenantId);
  };

  const getSnapshot = (): VerifiedLocationsSnapshot => state;

  return {
    subscribe,
    retry,
    clear,
    getSnapshot,
  };
}

const defaultAdapter: VerifiedLocationsStoreAdapter = {
  subscribe(tenantId, onNext, onError) {
    const listenerId = formatTenantListenerId('verified-locations', tenantId);
    const q = buildVerifiedLocationsQuery(db, tenantId, MAX_VERIFIED_LOCATIONS);
    return firestoreManager.subscribeQuery(
      listenerId,
      q,
      (snap) => {
        const data = snap.docs.map(
          (docSnap) => ({ id: docSnap.id, ...docSnap.data() } as VerifiedLocation)
        );
        onNext(data);
      },
      (err) => {
        onError(err);
      }
    );
  },
};

const sharedVerifiedLocationsStore = createVerifiedLocationsStore(defaultAdapter);

export function useVerifiedLocations() {
  const { user = null } = useOptionalAuth() ?? {};
  const tenantId = user ? user.tenantId || user.uid : null;

  const [snapshot, setSnapshot] = useState<VerifiedLocationsSnapshot>(() => {
    if (!tenantId) return EMPTY_SNAPSHOT;
    const current = sharedVerifiedLocationsStore.getSnapshot();
    if (current.tenantId === tenantId) return current;
    return {
      tenantId,
      verifiedLocations: [],
      loading: true,
      error: null,
    };
  });

  useEffect(() => {
    if (!user || !tenantId) {
      sharedVerifiedLocationsStore.clear();
      setSnapshot(EMPTY_SNAPSHOT);
      return;
    }

    const handleStoreChange = () => {
      setSnapshot(sharedVerifiedLocationsStore.getSnapshot());
    };

    const unsubscribe = sharedVerifiedLocationsStore.subscribe(tenantId, handleStoreChange);
    setSnapshot(sharedVerifiedLocationsStore.getSnapshot());

    return () => {
      unsubscribe();
    };
  }, [user, tenantId]);

  const retry = useCallback(() => {
    sharedVerifiedLocationsStore.retry(tenantId);
  }, [tenantId]);

  return {
    verifiedLocations: snapshot.verifiedLocations,
    loading: snapshot.loading,
    error: snapshot.error,
    retry,
  };
}
