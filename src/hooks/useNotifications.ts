/**
 * ============================================================
 * FILE: src/hooks/useNotifications.ts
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
    if (!user) {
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
    }, (err) => {
      console.warn("Notification listener info:", err.message);
    });
  }, [user]);

  return { unreadCount };
}
