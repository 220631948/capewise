/**
 * ============================================================
 * FILE: src/layouts/AppRouteShell.tsx
 * PURPOSE:
 *   Lazy route-scoped provider shell wrapping all /app/* routes.
 *   Isolates authenticated and workspace-only React providers
 *   (Profile, Workspace, ConnectionHealth, Compare, Environmental,
 *   Impersonation) and /app-only diagnostic monitors out of the global
 *   root bundle so public marketing routes never preload Firebase or
 *   workspace state dependencies.
 *
 * RESPONSIBILITIES:
 *   - Trigger Firebase auth hydration immediately on /app/* mount
 *   - Lazily initialize Maps and Firestore diagnostic monitors on /app/*
 *   - Compose /app/* providers around AppLayout
 *
 * ARCHITECTURE ROLE:
 *   Lazy layout boundary for the `/app` route branch in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - AppRouteShell (named export)
 *
 * DEPENDENCIES:
 *   - react
 *   - @/contexts/AuthContext (ensureAuthInitialized)
 *   - @/contexts/useProfile (ProfileProvider)
 *   - @/contexts/WorkspaceContext (WorkspaceProvider)
 *   - @/contexts/ConnectionHealthContext (ConnectionHealthProvider)
 *   - @/contexts/CompareContext (CompareProvider)
 *   - @/contexts/EnvironmentalContext (EnvironmentalProvider)
 *   - @/contexts/ImpersonationContext (ImpersonationProvider)
 *   - @/layouts/AppLayout (AppLayout)
 *
 * DATA FLOW:
 *   Input: /app/* route mount
 *   Output: Provider-wrapped AppLayout tree
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Mounted LazyPersonalWorkspaceBootstrap inside ProfileProvider
 *     so authenticated tenantless users entering /app/map or /app/map3d lazily
 *     provision a personal workspace once per session with a retry screen on
 *     failure, while unauthenticated guests bypass provisioning completely.
 *   - Created to scope authenticated providers and diagnostics to /app/*
 *     routes, removing vendor-firebase from dist/index.html eager preloads.
 *   - 2026-12-24: Mounted shared TooltipProvider (delayDuration=200,
 *     disableHoverableContent=false) so all /app/* routes share one tooltip
 *     delay group without adding Radix bytes to the public landing bundle.
 *
 * AI AGENT NOTES:
 *   - Keep guest-accessible /app/map and /app/map3d outside TenantAuthGuard
 *     (handled in src/App.tsx child routes under this shell).
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { ensureAuthInitialized, useAuth } from '@/contexts/AuthContext';
import { ProfileProvider, useProfile } from '@/contexts/useProfile';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { CompareProvider } from '@/contexts/CompareContext';
import { EnvironmentalProvider } from '@/contexts/EnvironmentalContext';
import { ImpersonationProvider } from '@/contexts/ImpersonationContext';
import { DestructiveActionProvider } from '@/contexts/DestructiveActionContext';
import { AppLayout } from '@/layouts/AppLayout';
import { Button } from '@/components/ui/Button';
import { useLazyPersonalWorkspaceProvisioning } from '@/hooks/useLazyPersonalWorkspaceProvisioning';

const PUBLIC_MAP_ROUTES = new Set(['/app/map', '/app/map3d']);

/**
 * Triggers lazy personal workspace provisioning for authenticated tenantless
 * users entering public-first map routes (/app/map, /app/map3d). Unauthenticated
 * guests bypass this component completely with zero delay or requests.
 * Protected /app/* routes are gated by TenantAuthGuard.
 */
const LazyPersonalWorkspaceBootstrap: React.FC<{ children: React.ReactNode }> = ({ children }) => {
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
  const [dismissedOnMap, setDismissedOnMap] = useState(false);

  const isPublicMapRoute = PUBLIC_MAP_ROUTES.has(location.pathname);
  const activeTenantId = profile?.tenantId || claims?.tenantId;

  const { isAutoProvisioning, provisioningError, retryProvisioning } =
    useLazyPersonalWorkspaceProvisioning({
      user: isPublicMapRoute ? user : null,
      isAuthReady,
      authLoading,
      profileLoading,
      isProvisioningWorkspace: Boolean(isProvisioningWorkspace),
      isSuperAdmin,
      activeTenantId,
      pathname: location.pathname,
      provisionPersonalWorkspace,
    });

  // Reset dismissal if the user signs out or obtains a tenant.
  useEffect(() => {
    if (!user || activeTenantId) {
      setDismissedOnMap(false);
    }
  }, [user, activeTenantId]);

  // Guests and already-provisioned users render immediately.
  if (!isPublicMapRoute || !user || isSuperAdmin || activeTenantId || dismissedOnMap) {
    return <>{children}</>;
  }

  if (isAutoProvisioning || isProvisioningWorkspace) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="flex h-screen items-center justify-center bg-canvas text-fg-primary"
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
            <p className="text-xs text-fg-secondary">
              Preparing your personal workspace and permissions...
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (provisioningError) {
    return (
      <div
        className="flex min-h-screen items-center justify-center bg-surface-50 p-6 text-surface-900"
        data-testid="map-workspace-provisioning-error"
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
              onClick={() => setDismissedOnMap(true)}
              className="min-h-[44px] flex-1 font-semibold"
            >
              Continue to map
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
};

export const AppRouteShell: React.FC = () => {
  useEffect(() => {
    void ensureAuthInitialized();

    // Initialize Maps and Firestore diagnostic monitors strictly on /app/*
    void import('@/utils/mapsDiagnostics')
      .then(({ initializeMapsDiagnosticMonitor }) => {
        try {
          initializeMapsDiagnosticMonitor();
        } catch (e) {
          console.error('Failed to initialize maps diagnostic monitor:', e);
        }
      })
      .catch(() => {
        /* non-fatal diagnostic monitor load failure */
      });

    void import('@/utils/firestoreDiagnostics').catch(() => {
      /* dev-only tool */
    });
  }, []);

  return (
    <ProfileProvider>
      <WorkspaceProvider>
        <ConnectionHealthProvider>
          <CompareProvider>
            <EnvironmentalProvider>
              <ImpersonationProvider>
                <DestructiveActionProvider>
                  <LazyPersonalWorkspaceBootstrap>
                    <AppLayout />
                  </LazyPersonalWorkspaceBootstrap>
                </DestructiveActionProvider>
              </ImpersonationProvider>
            </EnvironmentalProvider>
          </CompareProvider>
        </ConnectionHealthProvider>
      </WorkspaceProvider>
    </ProfileProvider>
  );
};
