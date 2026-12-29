/**
 * ============================================================
 * FILE: src/hooks/useNotifications.ts
 * PURPOSE:
 *   Derives the unread match-log notification count for the current user from
 *   the shared WatchlistProvider state. Used to drive notification badges in
 *   the global header without opening an independent Firestore listener.
 *
 * RESPONSIBILITIES:
 *   - Read shared matchLogs from WatchlistProvider via useOptionalWatchlistContext
 *   - Compute unreadCount (count of matchLogs with read === false)
 *
 * ARCHITECTURE ROLE:
 *   Real-time notification counter bridging shared WatchlistProvider state to
 *   the UI shell (AppLayout).
 *
 * KEY ELEMENTS:
 *   - useNotifications()
 *   - returned { unreadCount }
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - @/contexts/WatchlistContext (useOptionalWatchlistContext)
 *
 * DATA FLOW:
 *   Input:
 *     matchLogs from shared WatchlistProvider context
 *   Output:
 *     unreadCount number derived from unread match_logs entries
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced independent unbounded match_logs onSnapshot listener
 *     with derived state from WatchlistProvider (0 extra Firestore listeners).
 *   - Count resets to 0 when the user logs out or when rendered outside
 *     WatchlistProvider.
 *
 * AI AGENT NOTES:
 *   - Notification read state lives on match_logs.read (see WatchlistContext).
 * ============================================================
 */
import { useMemo } from 'react';
import { useOptionalWatchlistContext } from '@/contexts/WatchlistContext';

export function useNotifications() {
  const watchlistContext = useOptionalWatchlistContext();
  const matchLogs = watchlistContext?.matchLogs;

  const unreadCount = useMemo(() => {
    if (!matchLogs || matchLogs.length === 0) return 0;
    let count = 0;
    for (const log of matchLogs) {
      if (!log.read) count += 1;
    }
    return count;
  }, [matchLogs]);

  return { unreadCount };
}
