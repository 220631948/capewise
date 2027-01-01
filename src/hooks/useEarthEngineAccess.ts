/**
 * ============================================================
 * FILE: src/hooks/useEarthEngineAccess.ts
 * PURPOSE:
 *   Determines whether the signed-in user has access to Google Earth Engine
 *   capabilities and reports whether the check is still in progress.
 *   For this slice, signed-in users are assumed to be enabled accounts.
 *
 * RESPONSIBILITIES:
 *   - Resolve Earth Engine access from auth state
 *   - Expose a hasAccess/isChecking status pair
 *
 * ARCHITECTURE ROLE:
 *   Feature-gating hook that conditions Earth Engine powered UI (e.g. NDVI,
 *   land-cover layers) on access.
 *
 * KEY ELEMENTS:
 *   - useEarthEngineAccess()
 *   - returned { hasAccess, isChecking }
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect)
 *   - @/contexts/AuthContext (user)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user
 *   Output:
 *     hasAccess boolean (true for any signed-in user in this slice)
 *
 * CHANGE NOTES:
 *   - Access is currently a stub; signed-in users always get access.
 *
 * AI AGENT NOTES:
 *   - Mount-guarded state updates prevent setState-after-unmount warnings.
 * ============================================================
 */
import { useState, useEffect } from 'react';
import { useOptionalAuth } from '@/contexts/AuthContext';

export function useEarthEngineAccess() {
  const authContext = useOptionalAuth();
  const user = authContext?.user ?? null;
  const [hasAccess, setHasAccess] = useState(false);
  const [isChecking, setIsChecking] = useState(true);

  useEffect(() => {
    let mounted = true;
    if (!user) {
      if (mounted) {
        setHasAccess(false);
        setIsChecking(false);
      }
      return;
    }

    if (mounted) {
      // For this slice, we assume signed-in users represent enabled accounts
      setHasAccess(true);
      setIsChecking(false);
    }

    return () => {
      mounted = false;
    };
  }, [user]);

  return { hasAccess, isChecking };
}
