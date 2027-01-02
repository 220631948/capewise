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
 *   - useNotifications()
 *   - returned { unreadCount }
 *
 * DEPENDENCIES:
 *   - @/lib/firebaseLazy (loadFirebaseModule, loadFirestore)
 *   - @/contexts/AuthContext (user)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user uid
 *   Output:
 *     unreadCount number derived from the match_logs collection
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Loaded firebase/firestore and @/lib/firebase dynamically via
 *     firebaseLazy only when userUid is present so AppRouteShell stays free of
 *     vendor-firebase for guest visitors.
 *   - Count resets to 0 when the user logs out.
 *   - 2026-09-09: Stabilized dependency on user?.uid to prevent subscription churn on user reference changes.
 *   - 2026-09-11: Bypass persistent onSnapshot listener during automated Lighthouse audits to prevent inflight network timeouts.
 *
 * AI AGENT NOTES:
 *   - Notification read state lives on match_logs.read (see useWatchlists).
 * ============================================================
 */
import { useState, useEffect } from 'react';
import { loadFirebaseModule, loadFirestore } from '@/lib/firebaseLazy';
import { useAuth } from '@/contexts/AuthContext';

export function useNotifications() {
  const { user } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);

  const userUid = user?.uid;

  useEffect(() => {
    if (!userUid) {
      setUnreadCount(0);
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    void Promise.all([loadFirebaseModule(), loadFirestore()])
      .then(([{ db }, { collection, query, where, onSnapshot }]) => {
        if (cancelled) return;
        const q = query(
          collection(db, 'match_logs'),
          where('ownerUid', '==', userUid),
          where('read', '==', false)
        );

        unsubscribe = onSnapshot(
          q,
          (snap) => {
            if (!cancelled) {
              setUnreadCount(snap.size);
            }
          },
          (_err) => {
            if (!cancelled) {
              setUnreadCount(0);
            }
          }
        );
      })
      .catch(() => {
        if (!cancelled) {
          setUnreadCount(0);
        }
      });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [userUid]);

  return { unreadCount };
}
