/**
 * ============================================================
 * FILE: src/contexts/WatchlistContext.tsx
 * PURPOSE:
 *   Route-scoped React context and provider that owns a single shared pair of
 *   bounded Firestore `onSnapshot` listeners (`watchlists` and `match_logs`)
 *   for the authenticated user. Eliminates duplicate and unbounded listeners
 *   across AppLayout, WatchlistAlertsPopover, FilterPanel, ImportPage,
 *   DashboardPage, WatchlistsPage, and LibraryPage.
 *
 * RESPONSIBILITIES:
 *   - Subscribe once to `watchlists` (bounded by WATCHLISTS_QUERY_LIMIT)
 *   - Subscribe once to `match_logs` ordered by `matchedAt` desc (bounded by
 *     MATCH_LOGS_QUERY_LIMIT >= 100 to support the 99+ header badge)
 *   - Stabilize subscriptions on `user?.uid` and `retryCount` so auth user
 *     object refreshes never tear down or re-read active listeners
 *   - Return empty arrays and `isLoading: false` with 0 listeners for guests
 *   - Provide optimistic create/update/delete with rollback and read-marking
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside src/layouts/AppRouteShell.tsx (following ProfileProvider in
 *   src/contexts/useProfile.ts) so public routes never load Firebase or open
 *   authenticated listeners. Consumed via useWatchlists() and useNotifications().
 *
 * KEY ELEMENTS:
 *   - WatchlistFilters, Watchlist, MatchLog, WatchlistContextValue
 *   - WATCHLISTS_QUERY_LIMIT, MATCH_LOGS_QUERY_LIMIT
 *   - WatchlistContext, WatchlistProvider, useOptionalWatchlistContext
 *   - useWatchlistsInternal (shared implementation + isolated test fallback)
 *
 * DEPENDENCIES:
 *   - react (createContext, useContext, useState, useEffect, useCallback, useMemo, useRef)
 *   - firebase/firestore (collection, query, where, orderBy, limit, doc, deleteDoc, onSnapshot)
 *   - @/lib/firebase (db)
 *   - @/lib/safeFirestore (setDoc, updateDoc)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user uid from AuthContext
 *   Output:
 *     memoized WatchlistContextValue shared across all /app/* consumers
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to consolidate up to 5 duplicate unbounded watchlist
 *     and match_logs listeners into at most 2 bounded listeners per session.
 *
 * AI AGENT NOTES:
 *   - Keep WatchlistProvider mounted inside src/layouts/AppRouteShell.tsx only.
 *   - Keep MATCH_LOGS_QUERY_LIMIT >= 100 so WatchlistAlertsPopover's 99+ badge
 *     remains accurate.
 *   - Preserve exact WatchlistContextValue return shape for useWatchlists()
 *     consumers and watchlistsHook prop injection.
 * ============================================================
 */

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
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
import { db } from '@/lib/firebase';
import { setDoc, updateDoc } from '@/lib/safeFirestore';
import { useOptionalAuth } from '@/contexts/AuthContext';

export const WATCHLISTS_QUERY_LIMIT = 100;
export const MATCH_LOGS_QUERY_LIMIT = 100;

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
}

export interface WatchlistContextValue {
  watchlists: Watchlist[];
  matchLogs: MatchLog[];
  isLoading: boolean;
  error: string | null;
  retry: () => void;
  createWatchlist: (name: string, filters: WatchlistFilters, alertsEnabled?: boolean) => Promise<string>;
  updateWatchlist: (id: string, updates: Partial<Watchlist>) => Promise<void>;
  deleteWatchlist: (id: string) => Promise<void>;
  markMatchLogRead: (id: string) => Promise<void>;
}

export interface WatchlistFirestoreOps {
  collection: typeof collection;
  query: typeof query;
  where: typeof where;
  orderBy: typeof orderBy;
  limit: typeof limit;
  doc: typeof doc;
  deleteDoc: typeof deleteDoc;
  onSnapshot: typeof onSnapshot;
  setDoc: typeof setDoc;
  updateDoc: typeof updateDoc;
  getDb: () => typeof db;
}

const DEFAULT_WATCHLIST_FIRESTORE_OPS: WatchlistFirestoreOps = {
  collection,
  query,
  where,
  orderBy,
  limit,
  doc,
  deleteDoc,
  onSnapshot,
  setDoc,
  updateDoc,
  getDb: () => db,
};

let activeFirestoreOps: WatchlistFirestoreOps = DEFAULT_WATCHLIST_FIRESTORE_OPS;

/**
 * Test seam allowing unit/integration tests to intercept Firestore queries and
 * onSnapshot subscriptions without connecting to a live Firestore backend.
 */
export function setWatchlistFirestoreOpsForTesting(
  ops: Partial<WatchlistFirestoreOps> | null
): void {
  activeFirestoreOps = ops
    ? { ...DEFAULT_WATCHLIST_FIRESTORE_OPS, ...ops }
    : DEFAULT_WATCHLIST_FIRESTORE_OPS;
}

export const WatchlistContext = createContext<WatchlistContextValue | null>(null);

let optimisticSequence = 0;

export function useWatchlistsInternal(enabled = true): WatchlistContextValue {
  const { user = null } = useOptionalAuth() ?? {};
  const userUid = user?.uid ?? null;

  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [matchLogs, setMatchLogs] = useState<MatchLog[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(() => enabled && Boolean(userUid));
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const watchlistsRef = useRef<Watchlist[]>(watchlists);
  watchlistsRef.current = watchlists;

  const retry = useCallback(() => {
    setError(null);
    setIsLoading(true);
    setRetryCount((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;

    if (!userUid) {
      setWatchlists([]);
      setMatchLogs([]);
      setError(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    const ops = activeFirestoreOps;
    const firestoreDb = ops.getDb();

    const qw = ops.query(
      ops.collection(firestoreDb, 'watchlists'),
      ops.where('ownerUid', '==', userUid),
      ops.limit(WATCHLISTS_QUERY_LIMIT)
    );

    const qm = ops.query(
      ops.collection(firestoreDb, 'match_logs'),
      ops.where('ownerUid', '==', userUid),
      ops.orderBy('matchedAt', 'desc'),
      ops.limit(MATCH_LOGS_QUERY_LIMIT)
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
      ops.onSnapshot(
        qw,
        (snap) => {
          setWatchlists(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Watchlist)));
          watchlistsReady = true;
          finishIfReady();
        },
        (err) => {
          console.warn('Watchlists listener error:', err.message);
          setError(err.message || 'Failed to load watchlists. Please try again.');
          watchlistsReady = true;
          setIsLoading(false);
        }
      )
    );

    unsubs.push(
      ops.onSnapshot(
        qm,
        (snap) => {
          setMatchLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() } as MatchLog)));
          matchLogsReady = true;
          finishIfReady();
        },
        (err) => {
          console.warn('Match logs listener error:', err.message);
          setError((prev) => prev || err.message || 'Failed to load match alerts. Please try again.');
          matchLogsReady = true;
          setIsLoading(false);
        }
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [enabled, userUid, retryCount]);

  const createWatchlist = useCallback(
    async (name: string, filters: WatchlistFilters, alertsEnabled = false): Promise<string> => {
      if (!userUid) throw new Error('Not authenticated');

      optimisticSequence += 1;
      const optimisticId = `opt-${Date.now()}-${optimisticSequence}`;
      const nowIso = new Date().toISOString();
      const optimisticWatchlist: Watchlist = {
        id: optimisticId,
        ownerUid: userUid,
        name,
        filters,
        alertsEnabled,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setWatchlists((prev) => [...prev, optimisticWatchlist]);

      try {
        const ops = activeFirestoreOps;
        const newDocRef = ops.doc(ops.collection(ops.getDb(), 'watchlists'));
        await ops.setDoc(newDocRef, { ...optimisticWatchlist, id: newDocRef.id });
        setWatchlists((prev) =>
          prev.map((w) => (w.id === optimisticId ? { ...w, id: newDocRef.id } : w))
        );
        return newDocRef.id;
      } catch (err) {
        setWatchlists((prev) => prev.filter((w) => w.id !== optimisticId));
        throw err;
      }
    },
    [userUid]
  );

  const updateWatchlist = useCallback(
    async (id: string, updates: Partial<Watchlist>): Promise<void> => {
      if (!userUid) throw new Error('Not authenticated');
      const existing = watchlistsRef.current.find((w) => w.id === id);
      const prevData = existing ? { ...existing } : null;
      const nowIso = new Date().toISOString();

      setWatchlists((prev) =>
        prev.map((w) => (w.id === id ? { ...w, ...updates, updatedAt: nowIso } : w))
      );

      try {
        const ops = activeFirestoreOps;
        await ops.updateDoc(ops.doc(ops.getDb(), 'watchlists', id), {
          ...updates,
          updatedAt: nowIso,
        });
      } catch (err) {
        if (prevData) {
          setWatchlists((prev) => prev.map((w) => (w.id === id ? prevData : w)));
        }
        throw err;
      }
    },
    [userUid]
  );

  const deleteWatchlist = useCallback(
    async (id: string): Promise<void> => {
      if (!userUid) throw new Error('Not authenticated');
      const prevSnapshot = watchlistsRef.current;
      const removed = prevSnapshot.find((w) => w.id === id);

      setWatchlists((prev) => prev.filter((w) => w.id !== id));

      try {
        const ops = activeFirestoreOps;
        await ops.deleteDoc(ops.doc(ops.getDb(), 'watchlists', id));
      } catch (err) {
        if (removed) {
          setWatchlists(prevSnapshot);
        }
        throw err;
      }
    },
    [userUid]
  );

  const markMatchLogRead = useCallback(
    async (id: string): Promise<void> => {
      if (!userUid) return;
      const ops = activeFirestoreOps;
      await ops.updateDoc(ops.doc(ops.getDb(), 'match_logs', id), { read: true });
    },
    [userUid]
  );

  return useMemo(
    () => ({
      watchlists,
      matchLogs,
      isLoading,
      error,
      retry,
      createWatchlist,
      updateWatchlist,
      deleteWatchlist,
      markMatchLogRead,
    }),
    [
      watchlists,
      matchLogs,
      isLoading,
      error,
      retry,
      createWatchlist,
      updateWatchlist,
      deleteWatchlist,
      markMatchLogRead,
    ]
  );
}

/**
 * Single-instance WatchlistProvider mounted inside AppRouteShell.
 * Owns at most two bounded Firestore listeners (`watchlists` and `match_logs`)
 * for the signed-in user and shares the memoized state with all /app/* views.
 */
export const WatchlistProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const value = useWatchlistsInternal(true);
  return React.createElement(WatchlistContext.Provider, { value }, children);
};

/**
 * Reads the shared WatchlistContext if mounted inside WatchlistProvider, or
 * returns null otherwise without opening a fallback listener.
 */
export function useOptionalWatchlistContext(): WatchlistContextValue | null {
  return useContext(WatchlistContext);
}
