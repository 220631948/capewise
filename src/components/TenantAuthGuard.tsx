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
 *   - 2026-12-27: Added lazy once-per-session personal workspace provisioning
 *     via useLazyPersonalWorkspaceProvisioning for authenticated tenantless
 *     users entering protected /app/* routes, with an accessible retry screen
 *     on failure and optional WorkspaceOnboardingModal fallback.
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

import React, { useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { Button } from '@/components/ui/Button';
import { useLazyPersonalWorkspaceProvisioning } from '@/hooks/useLazyPersonalWorkspaceProvisioning';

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
 * If a user is authenticated but does not have a tenantId yet, it lazily
 * provisions a personal workspace once per session via POST /api/provision-personal-workspace
 * and renders a clear retry screen on failure without mounting protected children.
 */
export const TenantAuthGuard: React.FC<TenantAuthGuardProps> = ({ children }) => {
  const {
    user,
    claims,
    loading: authLoading,
    isAuthReady,
    isProvisioningWorkspace,
    provisionPersonalWorkspace,
  } = useAuth();
  const { profile, loading: profileLoading, isSuperAdmin } = useProfile();
  const location = useLocation();
  const [showOrgSetupModal, setShowOrgSetupModal] = useState(false);

  // Developer force bypass is strictly restricted to non-production environments
  const isDevEnvironment = Boolean(
    (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.DEV) ||
    (typeof process !== 'undefined' && process.env && process.env.NODE_ENV !== 'production')
  );

  const forceBypass =
    isDevEnvironment &&
    typeof window !== 'undefined' &&
    localStorage.getItem('capewise_force_bypass_errors') === 'true';

  // Resolve active tenant ID from profile or custom claims (belt and suspenders)
  const activeTenantId = profile?.tenantId || claims?.tenantId;

  const { isAutoProvisioning, provisioningError, retryProvisioning } =
    useLazyPersonalWorkspaceProvisioning({
      user,
      isAuthReady,
      authLoading,
      profileLoading,
      isProvisioningWorkspace: Boolean(isProvisioningWorkspace),
      isSuperAdmin,
      forceBypass,
      activeTenantId,
      pathname: location.pathname,
      provisionPersonalWorkspace,
    });

  if (authLoading || profileLoading || isProvisioningWorkspace || isAutoProvisioning) {
    const isSettingUpWorkspace = Boolean(isProvisioningWorkspace || isAutoProvisioning);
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
              {isSettingUpWorkspace ? 'Setting Up Personal Workspace' : 'Verifying GIS Credentials'}
            </h3>
            <p className="text-xs text-fg-secondary">
              {isSettingUpWorkspace
                ? 'Preparing your personal workspace and permissions...'
                : 'Loading secure workspace session...'}
            </p>
            <span className="sr-only">
              {isSettingUpWorkspace
                ? 'Setting up your personal workspace...'
                : 'Verifying your GIS credentials and loading your workspace...'}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    // If not authenticated, redirect to sign-in page, storing original target
    return <Navigate to="/sign-in" state={{ from: location }} replace />;
  }

  if (isSuperAdmin || forceBypass) {
    return <>{children}</>;
  }

  // If the user has no tenantId resolved after lazy provisioning attempt,
  // render a clear retry screen (or the optional organization onboarding modal)
  // without mounting protected children.
  if (!activeTenantId) {
    // Avoid blocking the standalone /register-tenant route if ever wrapped
    if (location.pathname === '/register-tenant') {
      return <>{children}</>;
    }

    if (showOrgSetupModal) {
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

    if (provisioningError) {
      return (
        <div
          className="flex min-h-[60vh] flex-1 items-center justify-center bg-surface-50 p-6 text-surface-900"
          data-testid="workspace-provisioning-error"
        >
          <div
            role="alert"
            aria-live="assertive"
            className="w-full max-w-md rounded-2xl border border-surface-200 bg-surface-100 p-6 shadow-lg space-y-5"
          >
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-state-error-bg text-state-error">
                <AlertCircle className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-surface-900">
                  Workspace setup failed
                </h2>
                <p className="text-sm text-surface-600 leading-relaxed">
                  {provisioningError}
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <Button
                type="button"
                onClick={() => {
                  void retryProvisioning();
                }}
                className="min-h-[44px] flex-1 gap-2 font-semibold"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Retry workspace setup
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowOrgSetupModal(true)}
                className="min-h-[44px] flex-1 font-semibold"
              >
                Create organization
              </Button>
            </div>
          </div>
        </div>
      );
    }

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
              Setting Up Personal Workspace
            </h3>
            <p className="text-xs text-fg-secondary">Preparing your personal workspace and permissions...</p>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
};
