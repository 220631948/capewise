/**
 * ============================================================
 * FILE: src/hooks/useAuthUser.ts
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
 * FILE: src/hooks/useAuthUser.ts
 * PURPOSE:
 *   Lightweight hook that subscribes to Firebase Authentication state changes
 *   and exposes the current user plus a loading flag.
 *   Serves as an alternative to a full Auth context when only the raw user is
 *   needed.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to auth state via onAuthUserChanged
 *   - Clean up subscription on unmount
 *
 * ARCHITECTURE ROLE:
 *   Shared auth-data primitive consumed across the UI layer.
 *
 * KEY ELEMENTS:
 *   - useAuthUser()
 *   - returned { user: User | null, loading: boolean }
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect)
 *   - firebase/auth (User type)
 *   - @/lib/firebase (onAuthUserChanged)
 *
 * DATA FLOW:
 *   Input:
 *     none (reads auth state)
 *   Output:
 *     current authenticated User (or null) and loading boolean
 *
 * CHANGE NOTES:
 *   - File also carries an inline JSDoc comment describing the hook itself.
 *
 * AI AGENT NOTES:
 *   - Prefer AuthContext when tenantId/role metadata is required.
 * ============================================================
 */
import { useState, useEffect } from 'react';
import { User } from 'firebase/auth';
import { onAuthUserChanged } from '@/lib/firebase';

/**
 * A custom hook to access the current authenticated user.
 * This is a lightweight alternative to using a full Context if preferred,
 * but often used in conjunction with one.
 */
export function useAuthUser() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsubscribe = onAuthUserChanged((authUser) => {
      setUser(authUser);
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  return { user, loading };
}
