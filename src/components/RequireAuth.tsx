/**
 * ============================================================
 * FILE: src/components/RequireAuth.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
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
 * FILE: src/components/RequireAuth.tsx
 * PURPOSE:
 *   Route-level authentication guard. Blocks unauthenticated users
 *   from protected pages by rendering a loading skeleton while the
 *   auth session hydrates and redirecting to `/sign-in` otherwise,
 *   preserving the originally requested location for post-login return.
 *
 * RESPONSIBILITIES:
 *   - Reads auth readiness state (`user`, `loading`, `isAuthReady`)
 *     from AuthContext.
 *   - Renders an accessible skeleton screen while the session verifies.
 *   - Redirects to `/sign-in` with `state={{ from: location }}` when no
 *     user is present, enabling a return-to-origin flow after login.
 *   - Renders protected `children` once the user is authenticated.
 *
 * ARCHITECTURE ROLE:
 *   Wraps protected route elements at the top of the app router. This is
 *   the first security gate in the auth chain; tenant scoping is handled
 *   downstream by `TenantAuthGuard`.
 *
 * KEY ELEMENTS:
 *   - `RequireAuthProps` (interface) — `children: React.ReactNode`.
 *   - `RequireAuth` — React.FC<RequireAuthProps> (named export).
 *
 * DEPENDENCIES:
 *   - react
 *   - react-router (`Navigate`, `useLocation`)
 *   - `useAuth` from '@/contexts/AuthContext'
 *   - `Skeleton` from '@/components/ui/Skeleton'
 *
 * DATA FLOW:
 *   Input:
 *     `children`; auth state from AuthContext; `location` from router.
 *   Output:
 *     Loading skeleton, a `<Navigate>` to `/sign-in`, or the children.
 *
 * CHANGE NOTES:
 *   - `state={{ from: location }}` is the contract the sign-in page
 *     reads to redirect back after authentication.
 *   - The `loading || !isAuthReady` gate prevents a flash-redirect
 *     before the Firebase auth listener fires.
 *
 * AI AGENT NOTES:
 *   - Do not add tenant/RBAC checks here; keep that in TenantAuthGuard.
 *   - Preserve the `role="status"` / `aria-live` loading markup.
 * ============================================================
 */

import React from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import { Skeleton } from '@/components/ui/Skeleton';

interface RequireAuthProps {
  children: React.ReactNode;
}

/**
 * A wrapper component that redirects unauthenticated users to the sign-in page.
 */
export const RequireAuth: React.FC<RequireAuthProps> = ({ children }) => {
  const { user, loading, isAuthReady } = useAuth();
  const location = useLocation();

  if (loading || !isAuthReady) {
    return (
      <div 
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="flex items-center justify-center h-screen bg-surface-50 dark:bg-surface-950"
      >
        <div className="flex flex-col items-center gap-4">
          <Skeleton className="h-12 w-12 rounded-full bg-surface-200 dark:bg-surface-800 animate-pulse" />
          <div className="space-y-2">
            <Skeleton className="h-4 w-40 bg-surface-200 dark:bg-surface-800 animate-pulse" />
            <Skeleton className="h-4 w-32 bg-surface-200 dark:bg-surface-800 animate-pulse" />
          </div>
          <span className="sr-only">Verifying secure authentication session...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    // Redirect them to the /sign-in page, but save the current location they
    // were trying to go to. This allows us to send them back after they login.
    return <Navigate to="/sign-in" state={{ from: location }} replace />;
  }

  return <>{children}</>;
};
