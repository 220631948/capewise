/**
 * ============================================================
 * FILE: src/hooks/useNetworkStatus.ts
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
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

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
