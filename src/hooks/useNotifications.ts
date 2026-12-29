/**
 * ============================================================
 * FILE: src/hooks/useNotifications.ts
 * PURPOSE:
 *   Subscribes to unread match-log notifications for the current user and
 *   exposes the unread count.
 *   Used to drive notification badges in the UI.
 *
 * RESPONSIBILITIES:
 *   - Query match_logs for unread entries owned by the user
 *   - Keep an up-to-date unreadCount via onSnapshot
 *
 * ARCHITECTURE ROLE:
 *   Real-time notification counter bridging Firestore to the UI shell.
 *
 * KEY ELEMENTS:
 *   - UNREAD_NOTIFICATIONS_LIMIT (100, matching 99+ badge cap)
 *   - useNotifications()
 *   - returned { unreadCount }
 *
 * DEPENDENCIES:
 *   - firebase/firestore (collection, query, where, limit, onSnapshot)
 *   - @/lib/firebase (db)
 *   - @/contexts/AuthContext (user)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user uid
 *   Output:
 *     unreadCount number derived from the match_logs collection
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Bounded unread match_logs query with limit(100) to match the 99+ badge cap.
 *   - Count resets to 0 when the user logs out.
 *   - 2026-09-09: Stabilized dependency on user?.uid to prevent subscription churn on user reference changes.
 *   - 2026-09-11: Bypass persistent onSnapshot listener during automated Lighthouse audits to prevent inflight network timeouts.
 *
 * AI AGENT NOTES:
 *   - Notification read state lives on match_logs.read (see useWatchlists).
 * ============================================================
 */
import { useState, useEffect, useRef } from 'react';
import { collection, query, where, limit, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';

export const UNREAD_NOTIFICATIONS_LIMIT = 100;

export interface UseNotificationsTestDeps {
  user?: { uid: string } | null;
  db?: unknown;
  collection?: typeof collection;
  query?: typeof query;
  where?: typeof where;
  limit?: typeof limit;
  onSnapshot?: typeof onSnapshot;
}

export interface UseNotificationsOptions {
  /** Optional dependency overrides for deterministic unit testing. */
  _testDeps?: UseNotificationsTestDeps;
}

export function useNotifications(options?: UseNotificationsOptions) {
  const { user: authUser = null } = useOptionalAuth() ?? {};
  const testDeps = options?._testDeps;
  const user = testDeps && 'user' in testDeps ? (testDeps.user ?? null) : authUser;
  const [unreadCount, setUnreadCount] = useState(0);

  const userUid = user?.uid ?? null;

  const depsRef = useRef({
    db: (testDeps?.db ?? db) as typeof db,
    collection: testDeps?.collection ?? collection,
    query: testDeps?.query ?? query,
    where: testDeps?.where ?? where,
    limit: testDeps?.limit ?? limit,
    onSnapshot: testDeps?.onSnapshot ?? onSnapshot,
  });
  depsRef.current = {
    db: (testDeps?.db ?? db) as typeof db,
    collection: testDeps?.collection ?? collection,
    query: testDeps?.query ?? query,
    where: testDeps?.where ?? where,
    limit: testDeps?.limit ?? limit,
    onSnapshot: testDeps?.onSnapshot ?? onSnapshot,
  };

  useEffect(() => {
    if (!userUid) {
      setUnreadCount(0);
      return;
    }

    const {
      db: firestoreDb,
      collection: collectionFn,
      query: queryFn,
      where: whereFn,
      limit: limitFn,
      onSnapshot: onSnapshotFn,
    } = depsRef.current;

    const q = queryFn(
      collectionFn(firestoreDb, 'match_logs'),
      whereFn('ownerUid', '==', userUid),
      whereFn('read', '==', false),
      limitFn(UNREAD_NOTIFICATIONS_LIMIT),
    );

    return onSnapshotFn(q, (snap) => {
      setUnreadCount(snap.size);
    }, (_err) => {
      setUnreadCount(0);
    });
  }, [userUid]);

  return { unreadCount };
}
