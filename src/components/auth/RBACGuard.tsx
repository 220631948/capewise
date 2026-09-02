/**
 * ============================================================
 * FILE: src/components/auth/RBACGuard.tsx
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
 * FILE: src/components/auth/RBACGuard.tsx
 * PURPOSE:
 *   Conditional-rendering guard that gates UI children based on the
 *   current user's role or permission set. Enforces the CapeWise
 *   three-tier access model (super_admin, tenant_admin, standard_user).
 *
 * RESPONSIBILITIES:
 *   - Allow super admins to bypass all role and permission checks.
 *   - Enforce allowedRoles / requiredRole (string or string[]) against the user's role claim.
 *   - Enforce permission lists via useAuth().hasPermission (all must pass).
 *   - Render fallback content when a check fails.
 *
 * ARCHITECTURE ROLE:
 *   Reusable auth-gating wrapper used across the UI to hide elements the
 *   current user is not entitled to see.
 *
 * KEY ELEMENTS:
 *   - RBACGuard (named export + default export).
 *   - RBACGuardProps interface (children, allowedRoles, requiredRole, permission, fallback).
 *
 * DEPENDENCIES:
 *   - @/contexts/AuthContext (useAuth: user, claims, isSuperAdmin, hasPermission).
 *
 * DATA FLOW:
 *   Input:
 *     React children and role/permission constraints via props.
 *   Output:
 *     Renders children when authorized, otherwise fallback.
 *
 * CHANGE NOTES:
 *   - User role resolution falls back to (user as any).role when claims are absent.
 *   - permission checks require ALL listed permissions to be satisfied.
 *
 * AI AGENT NOTES:
 *   - Pure render-time guard; no network or storage side effects.
 * ============================================================
 */
import React from 'react';
import { useAuth } from '@/contexts/AuthContext';

interface RBACGuardProps {
  children: React.ReactNode;
  allowedRoles?: string[];
  requiredRole?: string | string[];
  permission?: string | string[];
  fallback?: React.ReactNode;
}

export const RBACGuard: React.FC<RBACGuardProps> = ({
  children,
  allowedRoles,
  requiredRole,
  permission,
  fallback = null,
}) => {
  const { user, claims, isSuperAdmin, hasPermission } = useAuth();

  if (!user) {
    return <>{fallback}</>;
  }

  // Super admins override all role and permission restrictions
  if (isSuperAdmin()) {
    return <>{children}</>;
  }

  // Check roles (allowedRoles prop)
  if (allowedRoles && allowedRoles.length > 0) {
    const userRole = claims?.role || (user as any).role || '';
    if (!allowedRoles.includes(userRole)) {
      return <>{fallback}</>;
    }
  }

  // Check requiredRole prop (handling both string and string[])
  if (requiredRole) {
    const required = Array.isArray(requiredRole) ? requiredRole : [requiredRole];
    const userRole = claims?.role || (user as any).role || '';
    if (!required.includes(userRole)) {
      return <>{fallback}</>;
    }
  }

  // Check permissions prop (handling both string and string[])
  if (permission) {
    const permissions = Array.isArray(permission) ? permission : [permission];
    const satisfiesAll = permissions.every(p => hasPermission(p));
    if (!satisfiesAll) {
      return <>{fallback}</>;
    }
  }

  return <>{children}</>;
};

export default RBACGuard;
