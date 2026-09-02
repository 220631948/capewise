/**
 * ============================================================
 * FILE: src/hooks/useWatchlists.ts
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
 * FILE: src/hooks/useWatchlists.ts
 * PURPOSE:
 *   Manages property watchlists persisted in the Firestore `watchlists`
 *   collection and subscribes to real-time match logs for the current user.
 *   Provides create/update/delete for watchlists and read-marking for matches.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to user-scoped watchlists and match_logs via onSnapshot
 *   - Create, update, and delete watchlists
 *   - Mark a match log entry as read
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
 *   - Uses raw onSnapshot subscriptions (not useSafeFirestoreListener)
 *   - Timestamps stored as ISO strings
 *
 * AI AGENT NOTES:
 *   - useNotifications derives unread counts from the same match_logs collection.
 * ============================================================
 */
import { useState, useEffect } from 'react';
import { collection, query, where, doc, deleteDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { setDoc, updateDoc } from '../lib/safeFirestore';
import { useAuth } from '../contexts/AuthContext';

export interface WatchlistFilters {
  minPrice?: number;
  maxPrice?: number;
  zoning?: string;
  allotmentArea?: string;
}

export interface Watchlist {
  id: string;
  ownerUid: string;
  name: string;
  filters: WatchlistFilters;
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

export function useWatchlists() {
  const { user } = useAuth();
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [matchLogs, setMatchLogs] = useState<MatchLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setWatchlists([]);
      setMatchLogs([]);
      setIsLoading(false);
      return;
    }

    const qw = query(
      collection(db, 'watchlists'),
      where('ownerUid', '==', user.uid)
    );

    const qm = query(
      collection(db, 'match_logs'),
      where('ownerUid', '==', user.uid)
    );

    const unsubs: (() => void)[] = [];

    unsubs.push(
      onSnapshot(qw, (snap) => {
        setWatchlists(snap.docs.map(d => ({ id: d.id, ...d.data() } as Watchlist)));
      }, (err) => {
        console.warn("Watchlists listener error:", err.message);
      })
    );

    unsubs.push(
      onSnapshot(qm, (snap) => {
        setMatchLogs(snap.docs.map(d => ({ id: d.id, ...d.data() } as MatchLog)));
        setIsLoading(false);
      }, (err) => {
        console.warn("Match logs listener error:", err.message);
        setIsLoading(false);
      })
    );

    return () => {
      unsubs.forEach(fn => fn());
    };
  }, [user]);

  const createWatchlist = async (name: string, filters: WatchlistFilters) => {
    if (!user) return;
    const newDocParams = {
      ownerUid: user.uid,
      name,
      filters,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    
    // Autoid
    const newDocRef = doc(collection(db, 'watchlists'));
    await setDoc(newDocRef, { ...newDocParams, id: newDocRef.id });
    return newDocRef.id;
  };

  const updateWatchlist = async (id: string, updates: Partial<Watchlist>) => {
    if (!user) return;
    await updateDoc(doc(db, 'watchlists', id), {
      ...updates,
      updatedAt: new Date().toISOString()
    });
  };

  const deleteWatchlist = async (id: string) => {
    if (!user) return;
    await deleteDoc(doc(db, 'watchlists', id));
  };

  const markMatchLogRead = async (id: string) => {
    if (!user) return;
    await updateDoc(doc(db, 'match_logs', id), { read: true });
  };

  return {
    watchlists,
    matchLogs,
    isLoading,
    createWatchlist,
    updateWatchlist,
    deleteWatchlist,
    markMatchLogRead,
  };
}
