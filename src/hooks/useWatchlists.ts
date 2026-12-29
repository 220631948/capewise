/**
 * ============================================================
 * FILE: src/hooks/useWatchlists.ts
 * PURPOSE:
 *   Consumer hook exposing property watchlists and real-time match logs for
 *   the current user. Reads from the shared WatchlistProvider mounted in
 *   AppRouteShell so authenticated /app/* routes share a single bounded pair of
 *   Firestore listeners, with a safe isolated fallback for unit tests rendered
 *   without the provider.
 *
 * RESPONSIBILITIES:
 *   - Read shared watchlists and matchLogs state from WatchlistProvider
 *   - Fall back to an isolated bounded subscription when called outside the provider
 *   - Re-export Watchlist, WatchlistFilters, MatchLog, and WatchlistProvider types/symbols
 *
 * ARCHITECTURE ROLE:
 *   Watchlist and match-notification consumer hook backing alerts UI, FilterPanel,
 *   ImportPage, DashboardPage, LibraryPage, and WatchlistsPage.
 *
 * KEY ELEMENTS:
 *   - WatchlistFilters, Watchlist, MatchLog interfaces
 *   - useWatchlists()
 *   - WatchlistProvider, WatchlistContext (re-exported from @/contexts/WatchlistContext)
 *
 * DEPENDENCIES:
 *   - react (useContext)
 *   - @/contexts/WatchlistContext
 *
 * DATA FLOW:
 *   Input:
 *     shared WatchlistContext (or AuthContext uid when used in isolated fallback)
 *   Output:
 *     WatchlistContextValue: watchlists, matchLogs, isLoading, error, retry,
 *     createWatchlist, updateWatchlist, deleteWatchlist, markMatchLogRead
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Delegated listener ownership to shared WatchlistProvider in
 *     src/contexts/WatchlistContext.tsx (bounded queries + user?.uid stability)
 *     while keeping isolated fallback behavior for provider-less unit tests.
 *   - 2026-12-27: Added optional areaMin and areaMax site area bounds to WatchlistFilters.
 *   - 2026-12-24: Extended WatchlistFilters with optional allotmentAreas, zonings,
 *     municipalities, and propertyTypes arrays while preserving legacy fields.
 *   - 2026-11-06: Added `alertsEnabled` to Watchlist schema; all mutations are
 *     optimistic with rollback on failure so a failed write never leaves a
 *     ghost entry in the local list. Errors are re-thrown so the page layer
 *     can surface a destructive toast.
 *
 * AI AGENT NOTES:
 *   - Preserve the exact return shape and `watchlistsHook` prop injection
 *     contract used by FilterPanel, WatchlistsPage, and DashboardPage.
 *   - Tenancy is enforced by ownerUid scoping + firestore.rules (owner-only
 *     read/write on /watchlists).
 * ============================================================
 */

import { useContext } from 'react';
import {
  WatchlistContext,
  WatchlistProvider,
  WATCHLISTS_QUERY_LIMIT,
  MATCH_LOGS_QUERY_LIMIT,
  useWatchlistsInternal,
  type WatchlistFilters,
  type Watchlist,
  type MatchLog,
  type WatchlistContextValue,
} from '@/contexts/WatchlistContext';

export {
  WatchlistContext,
  WatchlistProvider,
  WATCHLISTS_QUERY_LIMIT,
  MATCH_LOGS_QUERY_LIMIT,
  type WatchlistFilters,
  type Watchlist,
  type MatchLog,
  type WatchlistContextValue,
};

export function useWatchlists(): WatchlistContextValue {
  const context = useContext(WatchlistContext);
  const fallback = useWatchlistsInternal(!context);
  return context ?? fallback;
}
