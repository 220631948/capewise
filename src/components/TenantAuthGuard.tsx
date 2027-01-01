/**
 * ============================================================
 * FILE: src/components/TenantAuthGuard.tsx
 * PURPOSE:
 *   Post-login tenancy interceptor. Ensures every authenticated,
 *   non-super-admin user resolves to a tenant workspace, displaying an
 *   inline workspace onboarding modal inside AppLayout when no tenantId
 *   can be determined.
 *
 * RESPONSIBILITIES:
 *   - Waits for auth and profile state to finish loading.
 *   - Redirects unauthenticated users to `/sign-in`.
 *   - Lets `super_admin` and the localStorage dev bypass flag
 *     (`capewise_force_bypass_errors`) skip the tenant check.
 *   - Resolves tenancy from `profile?.tenantId` or `claims?.tenantId`
 *     and renders `WorkspaceOnboardingModal` without mounting protected
 *     children when both are absent.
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
 *     Loading screen, `<Navigate>` to `/sign-in` or `/register-tenant`, or
 *     the guarded children.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Redirect unauthenticated users via buildAuthRouteUrl('/sign-in', { returnTo: location })
 *     alongside state={{ from: location }} so destination path/query survive reloads.
 *   - 2026-12-30: Persist unauthenticated target location (including allowlisted
 *     routeState such as selectedErf) into sessionStorage via useAuthRedirect
 *     before redirecting to /sign-in.
 *   - Short-circuits on `/register-tenant` to avoid a redirect loop while
 *     the user sets up their workspace.
 *   - `capewise_force_bypass_errors` is a dev-only escape hatch.
 *
 * AI AGENT NOTES:
 *   - RBAC guardrail: only `super_admin` is tenant-global; tenant_admin /
 *     standard_user MUST resolve a tenantId before proceeding (AGENTS.md §3).
 *   - Never remove the force-bypass check silently — it gates dev flows.
 * ============================================================
 */

import React, { useEffect } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { useAuthRedirect } from '@/hooks/useAuthRedirect';
import { buildAuthRouteUrl } from '@/utils/returnPath';

const WorkspaceOnboardingModal = React.lazy(() =>
  import('@/components/WorkspaceOnboardingModal').then((m) => ({
    default: m.WorkspaceOnboardingModal,
  }))
);

interface TenantAuthGuardProps {
  children: React.ReactNode;
}

/**
 * TenantAuthGuard is a post-login interceptor.
 * If user is authenticated but does not have a tenantId in their profile,
 * they are redirected to /register-tenant to configure their tenant workspace.
 */
export const TenantAuthGuard: React.FC<TenantAuthGuardProps> = ({ children }) => {
  const { user, claims, loading: authLoading, isProvisioningWorkspace } = useAuth();
  const { profile, loading: profileLoading, isSuperAdmin } = useProfile();
  const location = useLocation();
  const { captureReturnContext } = useAuthRedirect();
  const shouldRedirectToSignIn =
    !authLoading && !profileLoading && !isProvisioningWorkspace && !user;

  useEffect(() => {
    if (shouldRedirectToSignIn) {
      captureReturnContext(location);
    }
  }, [shouldRedirectToSignIn, captureReturnContext, location]);

  if (authLoading || profileLoading || isProvisioningWorkspace) {
    return (
      <div 
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="flex items-center justify-center h-screen bg-canvas text-fg-primary"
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
            <p className="text-xs text-fg-secondary">Loading secure workspace session...</p>
            <span className="sr-only">Verifying your GIS credentials and loading your workspace...</span>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    // If not authenticated, redirect to sign-in page, storing original target in URL and router state
    return (
      <Navigate
        to={buildAuthRouteUrl('/sign-in', { returnTo: location })}
        state={{ from: location }}
        replace
      />
    );
  }

  // Developer force bypass is strictly restricted to non-production environments
  const isDevEnvironment = Boolean(
    (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.DEV) ||
    (typeof process !== 'undefined' && process.env && process.env.NODE_ENV !== 'production')
  );

  const forceBypass =
    isDevEnvironment &&
    typeof window !== 'undefined' &&
    localStorage.getItem('capewise_force_bypass_errors') === 'true';
  if (isSuperAdmin || forceBypass) {
    return <>{children}</>;
  }

  // Resolve active tenant ID from profile or custom claims (belt and suspenders)
  const activeTenantId = profile?.tenantId || claims?.tenantId;

  // If the user has no tenantId resolved, render the inline workspace onboarding modal
  // inside AppLayout without mounting protected children.
  if (!activeTenantId) {
    // Avoid blocking the standalone /register-tenant route if ever wrapped
    if (location.pathname === '/register-tenant') {
      return <>{children}</>;
    }
    return (
      <div
        className="flex min-h-[60vh] flex-1 items-center justify-center bg-surface-50 p-6 text-surface-900"
        data-testid="tenant-onboarding-gate"
      >
        <React.Suspense
          fallback={
            <div
              role="status"
              aria-live="polite"
              aria-busy="true"
              className="flex flex-col items-center gap-3 text-surface-600"
            >
              <div
                aria-hidden="true"
                className="animate-spin rounded-full h-8 w-8 border-t-2 border-primary-500 border-r-2 border-r-primary-500/30"
              />
              <span className="text-xs font-medium">Loading workspace setup...</span>
            </div>
          }
        >
          <WorkspaceOnboardingModal />
        </React.Suspense>
      </div>
    );
  }

  return <>{children}</>;
};
