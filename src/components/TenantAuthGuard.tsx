/**
 * ============================================================
 * FILE: src/components/TenantAuthGuard.tsx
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
 * FILE: src/components/TenantAuthGuard.tsx
 * PURPOSE:
 *   Post-login tenancy interceptor. Ensures every authenticated,
 *   non-super-admin user resolves to a tenant workspace, redirecting to
 *   `/auth/onboard` when no tenantId can be determined.
 *
 * RESPONSIBILITIES:
 *   - Waits for auth and profile state to finish loading.
 *   - Redirects unauthenticated users to `/sign-in`.
 *   - Lets `super_admin` and the localStorage dev bypass flag
 *     (`capewise_force_bypass_errors`) skip the tenant check.
 *   - Resolves tenancy from `profile?.tenantId` or `claims?.tenantId`
 *     and redirects to onboarding when both are absent.
 *
 * ARCHITECTURE ROLE:
 *   The second security gate in the auth chain, wrapping protected
 *   layout routes directly after `RequireAuth`.
 *
 * KEY ELEMENTS:
 *   - `TenantAuthGuardProps` (interface) — `children: React.ReactNode`.
 *   - `TenantAuthGuard` — React.FC<TenantAuthGuardProps> (named export).
 *
 * DEPENDENCIES:
 *   - react
 *   - react-router (`Navigate`, `useLocation`)
 *   - `useAuth` from '@/contexts/AuthContext' (`user`, `loading`,
 *     `claims`, `isAuthReady`)
 *   - `useProfile` from '@/contexts/useProfile' (`profile`, `isSuperAdmin`)
 *
 * DATA FLOW:
 *   Input:
 *     `children`; auth user/claims; profile document; router location.
 *   Output:
 *     Loading screen, `<Navigate>` to `/sign-in` or `/auth/onboard`, or
 *     the guarded children.
 *
 * CHANGE NOTES:
 *   - Short-circuits on `/auth/onboard` to avoid a redirect loop while
 *     the user completes onboarding.
 *   - `capewise_force_bypass_errors` is a dev-only escape hatch.
 *
 * AI AGENT NOTES:
 *   - RBAC guardrail: only `super_admin` is tenant-global; tenant_admin /
 *     standard_user MUST resolve a tenantId before proceeding (AGENTS.md §3).
 *   - Never remove the force-bypass check silently — it gates dev flows.
 * ============================================================
 */

import React from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';

interface TenantAuthGuardProps {
  children: React.ReactNode;
}

/**
 * TenantAuthGuard is a post-login interceptor.
 * If user is authenticated but does not have a tenantId in their profile,
 * they are redirected to /auth/onboard to configure or choose their tenant workspace.
 */
export const TenantAuthGuard: React.FC<TenantAuthGuardProps> = ({ children }) => {
  const { user, claims, loading: authLoading } = useAuth();
  const { profile, loading: profileLoading, isSuperAdmin } = useProfile();
  const location = useLocation();

  if (authLoading || profileLoading) {
    return (
      <div 
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="flex items-center justify-center h-screen bg-surface-50 text-surface-900 dark:bg-surface-950 dark:text-surface-50"
      >
        <div className="flex flex-col items-center gap-4">
          <div 
            aria-hidden="true"
            className="animate-spin rounded-full h-12 w-12 border-t-2 border-primary-500 border-r-2 border-r-primary-500/30"
          />
          <div className="space-y-2 text-center">
            <h3 className="text-sm font-bold uppercase tracking-widest text-primary-600 dark:text-primary-400">
              Verifying GIS Credentials
            </h3>
            <p className="text-xs text-surface-500 dark:text-surface-400">Loading secure workspace session...</p>
            <span className="sr-only">Verifying your GIS credentials and loading your workspace...</span>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    // If not authenticated, redirect to sign-in page, storing original target
    return <Navigate to="/sign-in" state={{ from: location }} replace />;
  }

  // If the user is a super admin, or they have developer force bypass active, they can bypass the tenant check
  const forceBypass = typeof window !== 'undefined' && localStorage.getItem('capewise_force_bypass_errors') === 'true';
  if (isSuperAdmin || forceBypass) {
    return <>{children}</>;
  }

  // Resolve active tenant ID from profile or custom claims (belt and suspenders)
  const activeTenantId = profile?.tenantId || claims?.tenantId;

  // If the user has no tenantId resolved, redirect them to onboarding
  if (!activeTenantId) {
    // Avoid redirect loops if we are already headed to onboarding
    if (location.pathname === '/auth/onboard') {
      return <>{children}</>;
    }
    return <Navigate to="/auth/onboard" replace />;
  }

  return <>{children}</>;
};
