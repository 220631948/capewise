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
      <div className="flex items-center justify-center h-screen bg-slate-950">
        <div className="flex flex-col items-center gap-4">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-emerald-500 border-r-2 border-r-emerald-500/30"></div>
          <div className="space-y-2 text-center">
            <h3 className="text-sm font-bold uppercase tracking-widest text-emerald-400">Verifying GIS Credentials</h3>
            <p className="text-xs text-slate-500">Loading secure workspace session...</p>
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
