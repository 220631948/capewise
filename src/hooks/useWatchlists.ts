/**
 * ============================================================
 * FILE: src/hooks/useWatchlists.ts
 * PURPOSE:
 *   Manages property watchlists persisted in the Firestore `watchlists`
 *   collection and subscribes to real-time match logs for the current user.
 *   Provides create/update/delete for watchlists and read-marking for matches.
 *   All mutations are optimistic with rollback on failure so the UI stays
 *   responsive and never shows a ghost entry that failed to persist.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to user-scoped watchlists and match_logs via onSnapshot
 *   - Create, update, and delete watchlists (optimistic + rollback)
 *   - Mark a match log entry as read
 *   - Track an `alertsEnabled` flag per watchlist for alert notifications
 *
 * ARCHITECTURE ROLE:
 *   Watchlist and match-notification data-access hook backing alerts UI.
 *
 * KEY ELEMENTS:
 *   - WatchlistFilters, Watchlist, MatchLog interfaces
 *   - useWatchlists()
 *   - createWatchlist / updateWatchlist / deleteWatchlist / markMatchLogRead
 *
 * DEPENDENCIES:
 *   - firebase/firestore (collection, query, where, doc, deleteDoc, onSnapshot)
 *   - ../lib/firebase (db)
 *   - ../lib/safeFirestore (setDoc, updateDoc)
 *   - ../contexts/AuthContext (user)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user uid
 *   Output:
 *     watchlists and matchLogs lists; writes to `watchlists` / `match_logs`
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extended WatchlistFilters with optional EPSG:4326 `bbox` tuple
 *     and `externalRegisters` (`building_plans`, `zoning`), and extended MatchLog
 *     with `sourceRegister`, `changeSummary`, `retrievedAt`, and `changeHash`.
 *   - 2026-12-27: Added optional areaMin and areaMax site area bounds to WatchlistFilters.
 *   - 2026-12-24: Extended WatchlistFilters with optional allotmentAreas, zonings,
 *     municipalities, and propertyTypes arrays while preserving legacy fields.
 *   - 2026-11-06: Added `alertsEnabled` to Watchlist schema; all mutations are
 *     now optimistic with rollback on failure so a failed write never leaves a
 *     ghost entry in the local list. Errors are re-thrown so the page layer
 *     can surface a destructive toast.
 *   - Uses raw onSnapshot subscriptions (not useSafeFirestoreListener)
 *   - Timestamps stored as ISO strings
 *
 * AI AGENT NOTES:
 *   - Optimistic rollback restores the exact previous list snapshot; the
 *     page layer is responsible for toasting success/failure.
 *   - `alertsEnabled` defaults to false on create.
 *   - Tenancy is enforced by ownerUid scoping + firestore.rules (owner-only
 *     read/write on /watchlists).
 */

import { useState, useEffect, useCallback } from 'react';
import { collection, query, where, doc, deleteDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { setDoc, updateDoc } from '../lib/safeFirestore';
import { useOptionalAuth } from '../contexts/AuthContext';

export type WatchlistEventType =
  | 'parcel_matched'
  | 'building_plan_submitted'
  | 'building_plan_approved'
  | 'building_plan_commenced'
  | 'building_plan_completed'
  | 'zoning_changed'
  | 'hpoz_changed'
  | 'valuation_changed';

export type DigestFrequency = 'none' | 'immediate' | 'daily';

export interface WatchlistDeliveryConfig {
  inApp: boolean;
  emailDigest: DigestFrequency;
  webhookEnabled?: boolean;
  webhookUrl?: string;
  webhookSecret?: string;
}

export interface MatchLogProvenance {
  provider: string;
  dataset: string;
  datasetItemId?: string;
  retrievedAt: string;
}

export const DEFAULT_WATCHLIST_EVENT_TYPES: readonly WatchlistEventType[] = [
  'parcel_matched',
  'building_plan_approved',
  'zoning_changed',
  'hpoz_changed',
  'valuation_changed',
] as const;

export type WatchlistExternalRegister = 'building_plans' | 'zoning';

export interface WatchlistFilters {
  minPrice?: number;
  maxPrice?: number;
  areaMin?: number;
  areaMax?: number;
  zoning?: string;
  zonings?: string[];
  allotmentArea?: string;
  allotmentAreas?: string[];
  municipalities?: string[];
  propertyTypes?: string[];
  bbox?: [number, number, number, number];
  externalRegisters?: WatchlistExternalRegister[];
}

export interface Watchlist {
  id: string;
  ownerUid: string;
  name: string;
  filters: WatchlistFilters;
  alertsEnabled: boolean;
  eventTypes?: WatchlistEventType[];
  delivery?: WatchlistDeliveryConfig;
  createdAt?: string;
  updatedAt?: string;
}

export interface MatchLog {
  id: string;
  watchlistId: string;
  ownerUid: string;
  erfNumber: string;
  allotmentArea: string;
  matchedAt: string;
  read: boolean;
  eventType?: WatchlistEventType;
  eventVersion?: string;
  eventKey?: string;
  changeSummary?: string;
  previousValue?: string | number | boolean | null;
  currentValue?: string | number | boolean | null;
  sourceProvenance?: MatchLogProvenance;
  sourceRegister?: WatchlistExternalRegister | string;
  retrievedAt?: string;
  changeHash?: string;
}

export function useWatchlists() {
  const { user = null } = useOptionalAuth() ?? {};
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [matchLogs, setMatchLogs] = useState<MatchLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const retry = useCallback(() => {
    setError(null);
    setIsLoading(true);
    setRetryCount(prev => prev + 1);
  }, []);

  useEffect(() => {
    if (!user) {
      setWatchlists([]);
      setMatchLogs([]);
      setError(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    const qw = query(
      collection(db, 'watchlists'),
      where('ownerUid', '==', user.uid)
    );

    const qm = query(
      collection(db, 'match_logs'),
      where('ownerUid', '==', user.uid)
    );

    const unsubs: (() => void)[] = [];
    let watchlistsReady = false;
    let matchLogsReady = false;

    const finishIfReady = () => {
      if (watchlistsReady && matchLogsReady) {
        setIsLoading(false);
      }
    };

    unsubs.push(
      onSnapshot(qw, (snap) => {
        setWatchlists(snap.docs.map(d => ({ id: d.id, ...d.data() } as Watchlist)));
        watchlistsReady = true;
        finishIfReady();
      }, (err) => {
        console.warn("Watchlists listener error:", err.message);
        setError(err.message || 'Failed to load watchlists. Please try again.');
        watchlistsReady = true;
        setIsLoading(false);
      })
    );

    unsubs.push(
      onSnapshot(qm, (snap) => {
        setMatchLogs(snap.docs.map(d => ({ id: d.id, ...d.data() } as MatchLog)));
        matchLogsReady = true;
        finishIfReady();
      }, (err) => {
        console.warn("Match logs listener error:", err.message);
        setError(prev => prev || err.message || 'Failed to load match alerts. Please try again.');
        matchLogsReady = true;
        setIsLoading(false);
      })
    );

    return () => {
      unsubs.forEach(fn => fn());
    };
  }, [user, retryCount]);

  const createWatchlist = async (
    name: string,
    filters: WatchlistFilters,
    alertsEnabled = false,
    options?: {
      eventTypes?: WatchlistEventType[];
      delivery?: WatchlistDeliveryConfig;
    }
  ): Promise<string> => {
    if (!user) throw new Error('Not authenticated');

    // Optimistic add
    const optimisticId = `opt-${Date.now()}`;
    const optimisticWatchlist: Watchlist = {
      id: optimisticId,
      ownerUid: user.uid,
      name,
      filters,
      alertsEnabled,
      ...(options?.eventTypes && options.eventTypes.length > 0
        ? { eventTypes: options.eventTypes }
        : {}),
      ...(options?.delivery ? { delivery: options.delivery } : {}),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setWatchlists(prev => [...prev, optimisticWatchlist]);

    try {
      const newDocRef = doc(collection(db, 'watchlists'));
      await setDoc(newDocRef, { ...optimisticWatchlist, id: newDocRef.id });
      // Replace optimistic placeholder with the real server-assigned id
      setWatchlists(prev => prev.map(w => w.id === optimisticId ? { ...w, id: newDocRef.id } : w));
      return newDocRef.id;
    } catch (err) {
      // Rollback: remove the optimistic entry
      setWatchlists(prev => prev.filter(w => w.id !== optimisticId));
      throw err;
    }
  };

  const updateWatchlist = async (id: string, updates: Partial<Watchlist>): Promise<void> => {
    if (!user) throw new Error('Not authenticated');
    const prevData = watchlists.find(w => w.id === id) ? { ...watchlists.find(w => w.id === id)! } : null;

    // Optimistic update
    setWatchlists(prev => prev.map(w => w.id === id ? { ...w, ...updates, updatedAt: new Date().toISOString() } : w));

    try {
      await updateDoc(doc(db, 'watchlists', id), { ...updates, updatedAt: new Date().toISOString() });
    } catch (err) {
      // Rollback: restore previous snapshot
      if (prevData) {
        setWatchlists(prev => prev.map(w => w.id === id ? prevData : w));
      }
      throw err;
    }
  };

  const deleteWatchlist = async (id: string): Promise<void> => {
    if (!user) throw new Error('Not authenticated');
    const prev = watchlists;
    const removed = prev.find(w => w.id === id);

    // Optimistic delete
    setWatchlists(prev => prev.filter(w => w.id !== id));

    try {
      await deleteDoc(doc(db, 'watchlists', id));
    } catch (err) {
      // Rollback: restore previous snapshot
      if (removed) {
        setWatchlists(prev);
      }
      throw err;
    }
  };

  const markMatchLogRead = async (id: string) => {
    if (!user) return;
    await updateDoc(doc(db, 'match_logs', id), { read: true });
  };

  return {
    watchlists,
    matchLogs,
    isLoading,
    error,
    retry,
    createWatchlist,
    updateWatchlist,
    deleteWatchlist,
    markMatchLogRead,
  };
}
