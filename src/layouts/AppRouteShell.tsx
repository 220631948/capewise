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
 *   - @/contexts/TenantBrandingContext (TenantBrandingProvider)
 *   - @/layouts/AppLayout (AppLayout)
 *
 * DATA FLOW:
 *   Input: /app/* route mount
 *   Output: Provider-wrapped AppLayout tree
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Mounted TenantBrandingProvider inside ImpersonationProvider
 *     so active tenant branding is session-scoped to /app/* routes and
 *     automatically resets on tenant switch, impersonation toggle, or logout.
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
import React, { useEffect } from 'react';
import { ensureAuthInitialized } from '@/contexts/AuthContext';
import { ProfileProvider } from '@/contexts/useProfile';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { CompareProvider } from '@/contexts/CompareContext';
import { EnvironmentalProvider } from '@/contexts/EnvironmentalContext';
import { ImpersonationProvider } from '@/contexts/ImpersonationContext';
import { TenantBrandingProvider } from '@/contexts/TenantBrandingContext';
import { DestructiveActionProvider } from '@/contexts/DestructiveActionContext';
import { AppLayout } from '@/layouts/AppLayout';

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
                <TenantBrandingProvider>
                  <DestructiveActionProvider>
                    <AppLayout />
                  </DestructiveActionProvider>
                </TenantBrandingProvider>
              </ImpersonationProvider>
            </EnvironmentalProvider>
          </CompareProvider>
        </ConnectionHealthProvider>
      </WorkspaceProvider>
    </ProfileProvider>
  );
};
