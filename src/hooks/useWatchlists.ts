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
 *   - WatchlistFilters, Watchlist, MatchLog, UseWatchlistsOptions interfaces
 *   - WATCHLISTS_QUERY_LIMIT, MATCH_LOGS_QUERY_LIMIT
 *   - useWatchlists(options?)
 *   - createWatchlist / updateWatchlist / deleteWatchlist / markMatchLogRead
 *
 * DEPENDENCIES:
 *   - firebase/firestore (collection, query, where, orderBy, limit, doc, deleteDoc, onSnapshot)
 *   - ../lib/firebase (db)
 *   - ../lib/safeFirestore (setDoc, updateDoc)
 *   - ../contexts/AuthContext (user)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user uid, optional { enabled?: boolean }
 *   Output:
 *     watchlists and matchLogs lists; writes to `watchlists` / `match_logs`
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extended WatchlistFilters with optional EPSG:4326 `bbox` tuple
 *     and `externalRegisters` (`building_plans`, `zoning`), and extended MatchLog
 *     with `sourceRegister`, `changeSummary`, `retrievedAt`, and `changeHash`.
 *   - 2026-12-28: Added opt-in `{ enabled?: boolean }` option (default true),
 *     bounded `watchlists` and `match_logs` queries with `limit()` and
 *     `orderBy('matchedAt', 'desc')`, and keyed `useEffect` on `[userUid, enabled, retryCount]`
 *     so auth user object refreshes with the same uid do not restart listeners.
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

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  collection,
  query,
  where,
  orderBy,
  limit,
  doc,
  deleteDoc,
  onSnapshot,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { setDoc, updateDoc } from '../lib/safeFirestore';
import { useOptionalAuth } from '../contexts/AuthContext';

export const WATCHLISTS_QUERY_LIMIT = 50;
export const MATCH_LOGS_QUERY_LIMIT = 50;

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
  sourceRegister?: WatchlistExternalRegister | string;
  changeSummary?: string;
  retrievedAt?: string;
  changeHash?: string;
}

export interface UseWatchlistsTestDeps {
  user?: { uid: string } | null;
  db?: unknown;
  collection?: typeof collection;
  query?: typeof query;
  where?: typeof where;
  orderBy?: typeof orderBy;
  limit?: typeof limit;
  doc?: typeof doc;
  deleteDoc?: typeof deleteDoc;
  onSnapshot?: typeof onSnapshot;
  setDoc?: typeof setDoc;
  updateDoc?: typeof updateDoc;
}

export interface UseWatchlistsOptions {
  enabled?: boolean;
  /** Optional dependency overrides for deterministic unit testing. */
  _testDeps?: UseWatchlistsTestDeps;
}

export function useWatchlists(options?: UseWatchlistsOptions) {
  const { user: authUser = null } = useOptionalAuth() ?? {};
  const testDeps = options?._testDeps;
  const user = testDeps && 'user' in testDeps ? (testDeps.user ?? null) : authUser;
  const userUid = user?.uid ?? null;
  const enabled = options?.enabled ?? true;

  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [matchLogs, setMatchLogs] = useState<MatchLog[]>([]);
  const [isLoading, setIsLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const depsRef = useRef({
    db: (testDeps?.db ?? db) as typeof db,
    collection: testDeps?.collection ?? collection,
    query: testDeps?.query ?? query,
    where: testDeps?.where ?? where,
    orderBy: testDeps?.orderBy ?? orderBy,
    limit: testDeps?.limit ?? limit,
    doc: testDeps?.doc ?? doc,
    deleteDoc: testDeps?.deleteDoc ?? deleteDoc,
    onSnapshot: testDeps?.onSnapshot ?? onSnapshot,
    setDoc: testDeps?.setDoc ?? setDoc,
    updateDoc: testDeps?.updateDoc ?? updateDoc,
  });
  depsRef.current = {
    db: (testDeps?.db ?? db) as typeof db,
    collection: testDeps?.collection ?? collection,
    query: testDeps?.query ?? query,
    where: testDeps?.where ?? where,
    orderBy: testDeps?.orderBy ?? orderBy,
    limit: testDeps?.limit ?? limit,
    doc: testDeps?.doc ?? doc,
    deleteDoc: testDeps?.deleteDoc ?? deleteDoc,
    onSnapshot: testDeps?.onSnapshot ?? onSnapshot,
    setDoc: testDeps?.setDoc ?? setDoc,
    updateDoc: testDeps?.updateDoc ?? updateDoc,
  };

  const retry = useCallback(() => {
    if (!enabled) return;
    setError(null);
    setIsLoading(true);
    setRetryCount(prev => prev + 1);
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !userUid) {
      setWatchlists([]);
      setMatchLogs([]);
      setError(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    const {
      db: firestoreDb,
      collection: collectionFn,
      query: queryFn,
      where: whereFn,
      orderBy: orderByFn,
      limit: limitFn,
      onSnapshot: onSnapshotFn,
    } = depsRef.current;

    const qw = queryFn(
      collectionFn(firestoreDb, 'watchlists'),
      whereFn('ownerUid', '==', userUid),
      limitFn(WATCHLISTS_QUERY_LIMIT),
    );

    const qm = queryFn(
      collectionFn(firestoreDb, 'match_logs'),
      whereFn('ownerUid', '==', userUid),
      orderByFn('matchedAt', 'desc'),
      limitFn(MATCH_LOGS_QUERY_LIMIT),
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
      onSnapshotFn(qw, (snap) => {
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
      onSnapshotFn(qm, (snap) => {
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
  }, [userUid, enabled, retryCount]);

  const createWatchlist = async (name: string, filters: WatchlistFilters, alertsEnabled = false): Promise<string> => {
    if (!user) throw new Error('Not authenticated');

    // Optimistic add
    const optimisticId = `opt-${Date.now()}`;
    const optimisticWatchlist: Watchlist = {
      id: optimisticId,
      ownerUid: user.uid,
      name,
      filters,
      alertsEnabled,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setWatchlists(prev => [...prev, optimisticWatchlist]);

    try {
      const { db: firestoreDb, collection: collectionFn, doc: docFn, setDoc: setDocFn } = depsRef.current;
      const newDocRef = docFn(collectionFn(firestoreDb, 'watchlists'));
      await setDocFn(newDocRef, { ...optimisticWatchlist, id: newDocRef.id });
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
      const { db: firestoreDb, doc: docFn, updateDoc: updateDocFn } = depsRef.current;
      await updateDocFn(docFn(firestoreDb, 'watchlists', id), { ...updates, updatedAt: new Date().toISOString() });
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
      const { db: firestoreDb, doc: docFn, deleteDoc: deleteDocFn } = depsRef.current;
      await deleteDocFn(docFn(firestoreDb, 'watchlists', id));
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
    const { db: firestoreDb, doc: docFn, updateDoc: updateDocFn } = depsRef.current;
    await updateDocFn(docFn(firestoreDb, 'match_logs', id), { read: true });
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
