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
