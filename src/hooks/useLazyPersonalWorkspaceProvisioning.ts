/**
 * ============================================================
 * FILE: src/hooks/useLazyPersonalWorkspaceProvisioning.ts
 * PURPOSE:
 *   Session-scoped lazy personal workspace provisioning coordinator for
 *   authenticated tenantless users entering `/app/*` routes. Ensures
 *   personal workspace provisioning runs at most once per user session,
 *   never runs for unauthenticated guests, existing organization members,
 *   or super_admins, and never blocks `/join` or `/register-tenant`.
 *
 * RESPONSIBILITIES:
 *   - Export pure predicate `shouldTriggerLazyPersonalWorkspaceProvisioning`
 *   - Track attempted user UIDs in a session-scoped Set to guarantee
 *     once-per-session execution without retry loops
 *   - Expose `isAutoProvisioning`, `provisioningError`, and `retryProvisioning`
 *     so `/app/*` guards can render loading and retry UI cleanly
 *
 * ARCHITECTURE ROLE:
 *   Shared hook consumed by `TenantAuthGuard` and `AppRouteShell` to move
 *   personal workspace provisioning out of sign-in/sign-up into lazy `/app/*`
 *   entry.
 *
 * KEY ELEMENTS:
 *   - LazyProvisioningDecisionInput (interface)
 *   - shouldTriggerLazyPersonalWorkspaceProvisioning (pure helper)
 *   - useLazyPersonalWorkspaceProvisioning (hook)
 *   - resetLazyPersonalWorkspaceAttemptsForTest (test helper)
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useRef, useState)
 *   - firebase/auth (User type only)
 *
 * DATA FLOW:
 *   Input: auth/profile state, pathname, provisionPersonalWorkspace callback
 *   Output: { isAutoProvisioning, provisioningError, retryProvisioning }
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to replace eager sign-in/sign-up provisioning with
 *     lazy once-per-session `/app/*` provisioning.
 *
 * AI AGENT NOTES:
 *   - Never trigger provisioning when user is null (preserves public-first
 *     guest access on `/app/map` and `/app/map3d`).
 *   - Never trigger provisioning when activeTenantId is present or user is
 *     super_admin.
 * ============================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';

export interface LazyProvisioningDecisionInput {
  userUid: string | null | undefined;
  isAuthReady: boolean;
  authLoading: boolean;
  profileLoading: boolean;
  isProvisioningWorkspace: boolean;
  isSuperAdmin: boolean;
  forceBypass: boolean;
  activeTenantId: string | null | undefined;
  pathname: string;
  hasAttemptedForUid: boolean;
}

const EXCLUDED_PROVISIONING_PATHS = new Set(['/join', '/register-tenant']);

/**
 * Pure decision gate determining whether entering an `/app/*` route should
 * lazily provision a personal workspace for the current user.
 */
export function shouldTriggerLazyPersonalWorkspaceProvisioning(
  input: LazyProvisioningDecisionInput,
): boolean {
  if (!input.userUid) return false;
  if (!input.isAuthReady || input.authLoading || input.profileLoading) return false;
  if (input.isProvisioningWorkspace) return false;
  if (input.isSuperAdmin || input.forceBypass) return false;
  if (typeof input.activeTenantId === 'string' && input.activeTenantId.trim().length > 0) {
    return false;
  }
  if (EXCLUDED_PROVISIONING_PATHS.has(input.pathname)) return false;
  if (input.hasAttemptedForUid) return false;
  return true;
}

/**
 * Module-scoped set of UIDs for which lazy provisioning has already been
 * attempted during this browser session. Prevents duplicate calls across
 * `/app/map` -> `/app/settings` transitions and prevents infinite loops on
 * server failure.
 */
const attemptedProvisioningUids = new Set<string>();

export function hasAttemptedLazyProvisioningForUid(uid: string | null | undefined): boolean {
  if (!uid) return false;
  return attemptedProvisioningUids.has(uid);
}

export function resetLazyPersonalWorkspaceAttemptsForTest(): void {
  attemptedProvisioningUids.clear();
}

export interface UseLazyPersonalWorkspaceProvisioningOptions {
  user: User | null;
  isAuthReady: boolean;
  authLoading: boolean;
  profileLoading: boolean;
  isProvisioningWorkspace: boolean;
  isSuperAdmin: boolean;
  forceBypass?: boolean;
  activeTenantId: string | null | undefined;
  pathname: string;
  provisionPersonalWorkspace?: (firebaseUser?: User | null) => Promise<void>;
}

export interface UseLazyPersonalWorkspaceProvisioningResult {
  isAutoProvisioning: boolean;
  provisioningError: string | null;
  retryProvisioning: () => Promise<void>;
}

export function useLazyPersonalWorkspaceProvisioning(
  options: UseLazyPersonalWorkspaceProvisioningOptions,
): UseLazyPersonalWorkspaceProvisioningResult {
  const {
    user,
    isAuthReady,
    authLoading,
    profileLoading,
    isProvisioningWorkspace,
    isSuperAdmin,
    forceBypass = false,
    activeTenantId,
    pathname,
    provisionPersonalWorkspace,
  } = options;

  const [isAutoProvisioning, setIsAutoProvisioning] = useState(false);
  const [provisioningError, setProvisioningError] = useState<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Clear error state once tenancy resolves or the user signs out.
  useEffect(() => {
    if (!user || activeTenantId || isSuperAdmin) {
      setProvisioningError(null);
      setIsAutoProvisioning(false);
    }
  }, [user, activeTenantId, isSuperAdmin]);

  const executeProvisioning = useCallback(
    async (targetUser: User) => {
      if (!provisionPersonalWorkspace) {
        if (isMountedRef.current) {
          setProvisioningError('Workspace provisioning is currently unavailable.');
        }
        return;
      }

      attemptedProvisioningUids.add(targetUser.uid);
      if (isMountedRef.current) {
        setProvisioningError(null);
        setIsAutoProvisioning(true);
      }

      try {
        await provisionPersonalWorkspace(targetUser);
        if (isMountedRef.current) {
          setProvisioningError(null);
        }
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message.trim()
            ? err.message
            : 'Unable to set up your personal workspace right now. Please try again.';
        if (isMountedRef.current) {
          setProvisioningError(message);
        }
      } finally {
        if (isMountedRef.current) {
          setIsAutoProvisioning(false);
        }
      }
    },
    [provisionPersonalWorkspace],
  );

  useEffect(() => {
    if (!user) return;
    const shouldTrigger = shouldTriggerLazyPersonalWorkspaceProvisioning({
      userUid: user.uid,
      isAuthReady,
      authLoading,
      profileLoading,
      isProvisioningWorkspace: isProvisioningWorkspace || isAutoProvisioning,
      isSuperAdmin,
      forceBypass,
      activeTenantId,
      pathname,
      hasAttemptedForUid: attemptedProvisioningUids.has(user.uid),
    });

    if (shouldTrigger) {
      void executeProvisioning(user);
    }
  }, [
    user,
    isAuthReady,
    authLoading,
    profileLoading,
    isProvisioningWorkspace,
    isAutoProvisioning,
    isSuperAdmin,
    forceBypass,
    activeTenantId,
    pathname,
    executeProvisioning,
  ]);

  const retryProvisioning = useCallback(async () => {
    if (!user) return;
    await executeProvisioning(user);
  }, [user, executeProvisioning]);

  return {
    isAutoProvisioning,
    provisioningError,
    retryProvisioning,
  };
}
