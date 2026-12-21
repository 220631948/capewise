/**
 * ============================================================
 * FILE: src/hooks/useNetworkStatus.ts
 * PURPOSE:
 *   Tracks the browser's online/offline connectivity status via window events.
 *   Returns a boolean reflecting whether the app is currently online.
 *
 * RESPONSIBILITIES:
 *   - Listen to window 'online' / 'offline' events
 *   - Initialize from navigator.onLine when available
 *
 * ARCHITECTURE ROLE:
 *   Shared connectivity signal used by offline-capable features and banners.
 *
 * KEY ELEMENTS:
 *   - useNetworkStatus()
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect)
 *
 * DATA FLOW:
 *   Input:
 *     none (browser events)
 *   Output:
 *     isOnline boolean
 *
 * CHANGE NOTES:
 *   - Defaults to true when navigator is unavailable (SSR).
 *
 * AI AGENT NOTES:
 *   - Listener cleanup is handled on unmount.
 * ============================================================
 */
import { useState, useEffect } from 'react';

export function useNetworkStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
