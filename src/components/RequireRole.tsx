/**
 * ============================================================
 * FILE: src/components/RequireRole.tsx
 * PURPOSE: Prevent privileged page components from mounting for insufficient roles.
 * RESPONSIBILITIES:
 *   - Wait for authentication readiness and redirect guests to sign-in.
 *   - Force-refresh custom claims once before denying a privileged route, so a
 *     super_admin grant made mid-session (after the initial sign-in) is honored
 *     on SPA navigation without requiring a hard page refresh (ADM-002).
 *   - Resolve route permission from trusted claims, without email authority.
 *   - Show a clear denial before child components can read privileged data.
 * ARCHITECTURE ROLE: Client route boundary composed with existing auth/tenant guards.
 * KEY ELEMENTS: hasAllowedRouteRole, RequireRole.
 * DEPENDENCIES: React, react-router, AuthContext.
 * DATA FLOW: Input: resolved claims and permitted roles. Output: pending, guest
 *   redirect, access denial, or authorized child content.
 * CHANGE NOTES:
 *   - 2026-11-27 (ADM-002): Refresh custom claims once before denying so a
 *     super_admin role granted mid-session is honored on SPA navigation without
 *     a hard refresh.
 *   - 2026-11-12: Denial now names required role via roleNames map ("Super admin" / "Tenant admin") + "Ask your administrator to grant it". "Return to map" link retained.
 *   - 2026-10-17: Added fail-closed route role gating; no backend or rule relaxation.
 *   - Existing verified super-admin claim aliases retain their current meaning.
 * AI AGENT NOTES:
 *   - Client checks never replace backend, Firestore, or tenant authorization.
 *   - Never grant a role from an email address or a browser bypass flag.
 * ============================================================
 */
import React, { useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';

type RouteRole = 'tenant_admin' | 'super_admin';

export function hasAllowedRouteRole(
  claims: Record<string, unknown> | null | undefined,
  allowedRoles: readonly RouteRole[]
): boolean {
  if (!claims) return false;
  const superAdmin =
    claims.role === 'super_admin' || claims.role === 'superadmin' || claims.superadmin === true;
  if (superAdmin) return allowedRoles.includes('super_admin');
  return claims.role === 'tenant_admin' && allowedRoles.includes('tenant_admin');
}

export function RequireRole({
  allowedRoles,
  children,
}: {
  allowedRoles: readonly RouteRole[];
  children: React.ReactNode;
}) {
  const { user, claims, loading, isAuthReady, refreshCustomClaims } = useAuth();
  const location = useLocation();
  const [refreshing, setRefreshing] = useState(false);
  const [evaluated, setEvaluated] = useState(false);
  if (loading || !isAuthReady)
    return (
      <div role="status" aria-live="polite" className="p-6 text-surface-700 dark:text-surface-300">
        Checking access…
      </div>
    );
  if (!user) return <Navigate to="/sign-in" state={{ from: location }} replace />;
  if (hasAllowedRouteRole(claims, allowedRoles)) return <>{children}</>;
  // Claims are resolved but the role is insufficient. Refresh once (a super_admin
  // grant mid-session may not yet be reflected in the cached claims), then deny
  // if the role is still insufficient. This avoids an immediate false denial on
  // SPA navigation into a super_admin-protected route.
  if (!evaluated && refreshCustomClaims && !refreshing) {
    setEvaluated(true);
    setRefreshing(true);
    refreshCustomClaims().finally(() => setRefreshing(false));
    return (
      <div role="status" aria-live="polite" className="p-6 text-surface-700 dark:text-surface-300">
        Checking access…
      </div>
    );
  }
  if (refreshing)
    return (
      <div role="status" aria-live="polite" className="p-6 text-surface-700 dark:text-surface-300">
        Checking access…
      </div>
    );
  const roleNames = allowedRoles
    .map((r) => (r === 'super_admin' ? 'Super admin' : 'Tenant admin'))
    .join(' or ');
  return (
    <section role="alert" className="p-6 space-y-4 text-surface-900 dark:text-surface-50">
      <h1 className="text-xl font-semibold">Access restricted</h1>
      <p>
        This page requires the <strong>{roleNames}</strong> role. Ask your administrator to grant
        it, then return to the map.
      </p>
      <Link
        to="/app/map"
        className="inline-flex min-h-[44px] items-center rounded px-3 text-primary-600 dark:text-primary-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
      >
        Return to map
      </Link>
    </section>
  );
}
