/**
 * ============================================================
 * FILE: src/hooks/useEarthEngineAccess.ts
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
import { useAuth } from '@/contexts/AuthContext';

export function useEarthEngineAccess() {
  const { user } = useAuth();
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
