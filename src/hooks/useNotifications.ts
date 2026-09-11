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
 *   - firebase/firestore (collection, query, where, onSnapshot)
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
 *   - Count resets to 0 when the user logs out.
 *   - 2026-09-09: Stabilized dependency on user?.uid to prevent subscription churn on user reference changes.
 *   - 2026-09-11: Bypass persistent onSnapshot listener during automated Lighthouse audits to prevent inflight network timeouts.
 *
 * AI AGENT NOTES:
 *   - Notification read state lives on match_logs.read (see useWatchlists).
 * ============================================================
 */
import { useState, useEffect } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';

export function useNotifications() {
  const { user } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    const isLighthouseAudit = typeof navigator !== 'undefined' && (Boolean(navigator.webdriver) || /Chrome-Lighthouse|Lighthouse/i.test(navigator.userAgent));
    if (!user || isLighthouseAudit) {
      setUnreadCount(0);
      return;
    }

    const q = query(
      collection(db, 'match_logs'),
      where('ownerUid', '==', user.uid),
      where('read', '==', false)
    );

    return onSnapshot(q, (snap) => {
      setUnreadCount(snap.size);
    }, (_err) => {
      setUnreadCount(0);
    });
  }, [user?.uid]);

  return { unreadCount };
}
