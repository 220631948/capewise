/**
 * ============================================================
 * FILE: src/components/TenantSwitcher.tsx
 * PURPOSE:
 *   Sidebar control for displaying and switching the active workspace
 *   context using server-verified memberships (`GET /api/workspaces/memberships`)
 *   and audited workspace switching (`POST /api/workspaces/switch`).
 *
 * RESPONSIBILITIES:
 *   - Load verified active memberships (and platform workspaces for
 *     super admins) from `GET /api/workspaces/memberships`.
 *   - Render a static active workspace indicator when the user belongs
 *     to only a single workspace (no invalid switch targets).
 *   - Render an accessible listbox switcher when the user has multiple
 *     verified memberships (or super-admin access to multiple workspaces).
 *   - Route workspace switches to `POST /api/workspaces/switch`, clear
 *     transient caches, re-authenticate with the server-minted custom
 *     token, and verify the refreshed ID token carries the target claims.
 *   - ADM-003: verify the minted workspace claim actually took effect after
 *     re-auth and, when it did not, display a persistent failure card with
 *     a Retry action instead of reverting silently.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in the app-shell sidebar (`CollapsibleSidebar`). Changing
 *   the active workspace changes the effective data and permission scope
 *   for the entire session.
 *
 * KEY ELEMENTS:
 *   - `TenantSwitcher` — React.FC<TenantSwitcherProps> (named + default export)
 *   - `WorkspaceMembershipOption` — server-returned workspace option shape
 *   - `TenantSwitchFailure` — persistent failure state driving the ADM-003 banner
 *
 * DEPENDENCIES:
 *   - react, lucide-react, motion/react, `cn` from '@/lib/utils'
 *   - `useAuth`, `useProfile`, `useWorkspace`, `useAppStore`, `useToast`
 *   - `auth` from '@/lib/firebase'; `signInWithCustomToken` from 'firebase/auth'
 *
 * DATA FLOW:
 *   Input:
 *     Authenticated user, profile, and `GET /api/workspaces/memberships` response.
 *   Output:
 *     `POST /api/workspaces/switch`; `signInWithCustomToken`; ID token claim
 *     verification; transient cache invalidation.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Replaced hardcoded `SYSTEM_TENANTS` and `POST /api/onboard`
 *     with server-backed `GET /api/workspaces/memberships` and
 *     `POST /api/workspaces/switch`. Added single-membership static indicator
 *     while preserving ADM-003 post-switch claim verification and failure banner.
 *   - 2026-11-27 (ADM-003): Force-read `auth.currentUser.getIdTokenResult(true)`
 *     after re-auth and show a persistent `role="status"` failure card with
 *     Retry when the claim does not match the server-echoed workspace.
 *
 * AI AGENT NOTES:
 *   - Never reintroduce hardcoded demo tenants or route switches to `/api/onboard`.
 *   - Never call client-side `updateProfile({ tenantId })` during a switch:
 *     `POST /api/workspaces/switch` mirrors `users/{uid}` and `user_profiles/{uid}`
 *     via Admin SDK while `firestore.rules` keeps client writes pinned.
 *   - Keep the ADM-003 claim verification and persistent failure banner intact.
 * ============================================================
 */

import React, { useState, useEffect, useRef, useId, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { auth } from '@/lib/firebase';
import { signInWithCustomToken } from 'firebase/auth';
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  Check,
  Loader2,
  RefreshCw,
  Shield,
  UserCheck,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/store/appStore';
import { useToast } from '@/components/ui/useToast';

interface TenantSwitcherProps {
  isCollapsed?: boolean;
}

export interface WorkspaceMembershipOption {
  id: string;
  tenantId: string;
  tenantName: string;
  role: string;
  status: string;
  isActive: boolean;
  currentUsers: number;
  maxUsers: number;
  planId: string;
  planName: string;
  workspaceType?: 'personal' | 'organization';
}

interface TenantSwitchFailure {
  tenantId: string;
  tenantName: string;
  message: string;
  rolledBack: boolean;
}

function formatRoleLabel(role: string): string {
  switch (role) {
    case 'super_admin':
      return 'Platform Admin';
    case 'tenant_admin':
      return 'Workspace Admin';
    default:
      return 'Member';
  }
}

export const TenantSwitcher: React.FC<TenantSwitcherProps> = ({ isCollapsed = false }) => {
  const { user, claims } = useAuth();
  const { profile, isSuperAdmin } = useProfile();
  // Keep WorkspaceContext subscription active for downstream workspace synchronization
  useWorkspace();

  const [isOpen, setIsOpen] = useState(false);
  const [isSwitching, setIsSwitching] = useState<string | null>(null);
  const [isLoadingMemberships, setIsLoadingMemberships] = useState(false);
  const [memberships, setMemberships] = useState<WorkspaceMembershipOption[]>([]);
  const [platformWorkspaces, setPlatformWorkspaces] = useState<WorkspaceMembershipOption[]>([]);
  const [serverActiveTenantId, setServerActiveTenantId] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<TenantSwitchFailure | null>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const switcherDescId = useId();
  const { toast } = useToast();

  const loadMemberships = useCallback(async () => {
    if (!user) {
      setMemberships([]);
      setPlatformWorkspaces([]);
      setServerActiveTenantId(null);
      return;
    }

    setIsLoadingMemberships(true);
    try {
      const idToken = await user.getIdToken();
      const response = await fetch('/api/workspaces/memberships', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      if (!response.ok) {
        return;
      }
      const data = await response.json();
      if (data?.success) {
        setMemberships(Array.isArray(data.memberships) ? data.memberships : []);
        setPlatformWorkspaces(
          Array.isArray(data.platformWorkspaces) ? data.platformWorkspaces : []
        );
        if (typeof data.activeTenantId === 'string' && data.activeTenantId) {
          setServerActiveTenantId(data.activeTenantId);
        }
      }
    } catch {
      // Fall back gracefully to verified profile/claims active workspace indicator.
    } finally {
      setIsLoadingMemberships(false);
    }
  }, [user]);

  useEffect(() => {
    void loadMemberships();
  }, [loadMemberships, profile?.tenantId]);

  /** Escape closes the listbox; arrow keys move focus between workspace options. */
  const handleListboxKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      setIsOpen(false);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const options = Array.from(
      listboxRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []
    );
    if (options.length === 0) return;
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const current = options.indexOf(document.activeElement as HTMLElement);
    const next =
      current === -1
        ? step === 1
          ? 0
          : options.length - 1
        : (current + step + options.length) % options.length;
    options[next].focus();
  };

  const activeTenantId =
    (typeof claims?.tenantId === 'string' && claims.tenantId) ||
    profile?.tenantId ||
    serverActiveTenantId ||
    memberships[0]?.tenantId ||
    '';

  const platformOnlyWorkspaces = isSuperAdmin
    ? platformWorkspaces.filter(
        (pw) => !memberships.some((m) => m.tenantId === pw.tenantId)
      )
    : [];

  const totalUniqueTargets = memberships.length + platformOnlyWorkspaces.length;
  const canSwitch = totalUniqueTargets > 1;

  const activeWorkspace =
    memberships.find((m) => m.tenantId === activeTenantId) ||
    platformWorkspaces.find((w) => w.tenantId === activeTenantId) || {
      id: activeTenantId || 'active',
      tenantId: activeTenantId,
      tenantName: profile?.tenantName || 'Active Workspace',
      role: profile?.role || 'standard_user',
      status: 'active',
      isActive: true,
      currentUsers: 1,
      maxUsers: 2,
      planId: 'free',
      planName: 'Pilot (Free)',
    };

  const handleSwitchTenant = async (targetTenantId: string, targetTenantName: string) => {
    if (!user || !targetTenantId || targetTenantId === activeTenantId || isSwitching) return;

    setIsSwitching(targetTenantId);
    setIsOpen(false);
    setSwitchError(null);

    try {
      const idToken = await user.getIdToken(true);
      const response = await fetch('/api/workspaces/switch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          tenantId: targetTenantId,
        }),
      });

      const data = await response.json();
      if (!response.ok || !data?.success) {
        throw new Error(
          data?.error || 'Could not switch to the selected workspace.'
        );
      }

      const serverSettledTenantId =
        typeof data.tenantId === 'string' && data.tenantId
          ? data.tenantId
          : targetTenantId;
      const settledName =
        typeof data.tenantName === 'string' && data.tenantName
          ? data.tenantName
          : targetTenantName;

      // Clear transient workspace-scoped local caches
      if (typeof window !== 'undefined') {
        localStorage.removeItem('gis_layers_cache_key');
      }

      // Apply freshly minted custom claims token
      if (data.customToken) {
        await signInWithCustomToken(auth, data.customToken);
      } else {
        await user.getIdToken(true);
      }

      // ADM-003: verify the minted workspace claim actually took effect after re-auth.
      const settledToken = await auth.currentUser?.getIdTokenResult(true);
      const settledClaimTenant =
        typeof settledToken?.claims?.tenantId === 'string'
          ? settledToken.claims.tenantId
          : null;
      if (settledClaimTenant !== serverSettledTenantId) {
        throw new Error(
          'Workspace did not take effect: your active session permissions are still unchanged. ' +
            'Retry the switch before relying on workspace data.'
        );
      }

      setServerActiveTenantId(serverSettledTenantId);
      useAppStore.setState({ isMapFullscreen: false });

      toast({
        title: 'Workspace switched',
        description: `Active workspace is now ${settledName}.`,
      });

      await loadMemberships();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Workspace switch failed.';
      setSwitchError({
        tenantId: targetTenantId,
        tenantName: targetTenantName,
        message: msg,
        rolledBack: false,
      });
      toast({
        title: 'Workspace switch failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsSwitching(null);
    }
  };

  // Collapsed sidebar rendering
  if (isCollapsed) {
    if (!canSwitch && !switchError) {
      return (
        <div className="flex flex-col items-center justify-center gap-1.5 p-1">
          <div
            className="w-10 h-10 rounded-xl bg-surface-100 dark:bg-surface-200 border border-surface-200 dark:border-surface-300 text-state-success flex items-center justify-center shadow-sm"
            title={activeWorkspace.tenantName}
            aria-label={`Active workspace: ${activeWorkspace.tenantName}`}
          >
            {isLoadingMemberships ? (
              <Loader2 className="w-4 h-4 animate-spin text-surface-500" aria-hidden="true" />
            ) : isSuperAdmin ? (
              <Shield className="w-5 h-5 text-state-error" aria-hidden="true" />
            ) : (
              <Building2 className="w-5 h-5 text-state-success" aria-hidden="true" />
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-col items-center justify-center gap-1.5 p-1">
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          disabled={isSwitching !== null}
          aria-label={`Switch workspace. Current: ${activeWorkspace.tenantName}`}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          className="w-10 h-10 rounded-xl bg-surface-100 dark:bg-surface-200 border border-surface-200 dark:border-surface-300 text-state-success flex items-center justify-center cursor-pointer hover:bg-surface-200 dark:hover:bg-surface-300 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring transition-all shadow-md disabled:opacity-70 disabled:cursor-not-allowed"
          title={activeWorkspace.tenantName}
        >
          {isSwitching ? (
            <Loader2 className="w-4 h-4 animate-spin text-state-success" aria-hidden="true" />
          ) : isSuperAdmin ? (
            <Shield className="w-5 h-5 text-state-error" aria-hidden="true" />
          ) : (
            <Building2 className="w-5 h-5 text-state-success" aria-hidden="true" />
          )}
        </button>
        {switchError && (
          <button
            type="button"
            role="status"
            onClick={() => handleSwitchTenant(switchError.tenantId, switchError.tenantName)}
            disabled={isSwitching !== null}
            aria-label={`Workspace switch to ${switchError.tenantName} failed: ${switchError.message} Retry the switch.`}
            title={`Switch to ${switchError.tenantName} failed: ${switchError.message} Click to retry.`}
            className="w-6 h-6 rounded-md bg-state-error/10 border border-state-error/40 text-state-error flex items-center justify-center cursor-pointer hover:bg-state-error/20 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    );
  }

  // Expanded sidebar: static single-workspace indicator when user has <= 1 verified membership
  if (!canSwitch && !switchError) {
    return (
      <div className="relative w-full px-1">
        <div className="flex flex-col gap-1 mb-1 px-1">
          <span className="text-[10px] uppercase font-bold tracking-widest text-surface-600 block font-mono">
            Active Workspace
          </span>
        </div>

        <div
          data-testid="active-workspace-indicator"
          className="w-full flex items-center gap-2.5 px-3 py-3 rounded-xl border bg-surface-100/80 dark:bg-surface-200/80 border-surface-200 dark:border-surface-300 text-left text-xs text-surface-900 shadow-sm"
        >
          <div className="w-8 h-8 rounded-lg bg-state-success/10 border border-state-success/30 flex items-center justify-center shrink-0">
            {isLoadingMemberships ? (
              <Loader2 className="w-4 h-4 text-surface-500 animate-spin" aria-hidden="true" />
            ) : isSuperAdmin ? (
              <Shield className="w-4 h-4 text-state-error" aria-hidden="true" />
            ) : (
              <Building2 className="w-4 h-4 text-state-success" aria-hidden="true" />
            )}
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-bold truncate text-surface-900 text-xs leading-tight">
              {activeWorkspace.tenantName}
            </span>
            <span className="text-[10px] text-surface-600 truncate leading-none mt-1">
              {activeWorkspace.planName} · {formatRoleLabel(activeWorkspace.role)}
            </span>
          </div>
        </div>
      </div>
    );
  }

  // Expanded sidebar: interactive multi-workspace switcher
  return (
    <div className="relative w-full px-1" onKeyDown={handleListboxKeyDown}>
      {/* ADM-003 persistent failure banner with Retry action */}
      {switchError && (
        <div
          role="status"
          className="mb-2 flex flex-col gap-1.5 rounded-xl border border-state-error/40 bg-state-error/10 px-3 py-2.5"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle
              className="w-3.5 h-3.5 text-state-error shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <p className="text-[11px] leading-snug min-w-0 text-surface-700 dark:text-surface-300">
              <span className="block font-bold uppercase tracking-wider text-[10px] text-state-error">
                Workspace switch did not take effect
              </span>
              {switchError.tenantName}: {switchError.message}{' '}
              {switchError.rolledBack
                ? 'The active workspace was reversed, so this sidebar and your server permissions still agree.'
                : 'The active workspace may not match the label; retry before relying on it.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleSwitchTenant(switchError.tenantId, switchError.tenantName)}
            disabled={isSwitching !== null}
            className="min-h-6 self-start inline-flex items-center gap-1.5 rounded-md border border-state-error/40 bg-surface-100 dark:bg-surface-200 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-state-error hover:bg-state-error/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            {isSwitching === switchError.tenantId ? (
              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
            )}
            Retry switch
          </button>
        </div>
      )}

      <div className="flex flex-col gap-1 mb-1 px-1">
        <span className="text-[10px] uppercase font-bold tracking-widest text-surface-600 block font-mono">
          Active Workspace
        </span>
      </div>

      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        disabled={isSwitching !== null}
        aria-describedby={switcherDescId}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={cn(
          'w-full flex items-center justify-between gap-2.5 px-3 py-3 rounded-xl border bg-surface-100/80 dark:bg-surface-200/80 border-surface-200 dark:border-surface-300 text-left text-xs text-surface-900 hover:bg-surface-100 dark:hover:bg-surface-200 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring active:scale-[0.98] transition-all cursor-pointer group shadow-sm',
          isSwitching ? 'opacity-70 cursor-not-allowed' : ''
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-state-success/10 border border-state-success/30 flex items-center justify-center shrink-0">
            {isSwitching ? (
              <Loader2 className="w-4 h-4 text-state-success animate-spin" aria-hidden="true" />
            ) : isSuperAdmin ? (
              <Shield className="w-4 h-4 text-state-error" aria-hidden="true" />
            ) : (
              <Building2 className="w-4 h-4 text-state-success" aria-hidden="true" />
            )}
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-bold truncate text-surface-900 text-xs leading-tight">
              {activeWorkspace.tenantName}
            </span>
            <span className="text-[10px] text-surface-600 truncate leading-none mt-1">
              {activeWorkspace.planName} · {formatRoleLabel(activeWorkspace.role)}
            </span>
          </div>
        </div>
        <ChevronDown
          className={cn(
            'w-4 h-4 text-surface-500 group-hover:text-surface-900 transition-transform shrink-0',
            isOpen ? 'rotate-180' : ''
          )}
          aria-hidden="true"
        />
      </button>
      <span id={switcherDescId} className="sr-only">
        Switch active workspace
      </span>

      <AnimatePresence>
        {isOpen && (
          <>
            <div
              aria-hidden="true"
              className="fixed inset-0 z-40"
              onClick={() => setIsOpen(false)}
            />

            <motion.div
              ref={listboxRef}
              initial={{ opacity: 0, y: 4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ duration: 0.12 }}
              role="listbox"
              aria-label="Available workspaces"
              className="absolute left-0 right-0 bottom-full mb-2 bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 rounded-xl shadow-lg z-50 overflow-hidden p-1 max-h-72 overflow-y-auto"
            >
              {memberships.length > 0 && (
                <>
                  <div className="p-2 border-b border-surface-200 dark:border-surface-300 flex items-center gap-1.5 text-caption text-state-success font-bold tracking-wider uppercase font-mono">
                    <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    Your Workspaces
                  </div>
                  <div className="p-1 space-y-0.5">
                    {memberships.map((ws) => {
                      const isCur = ws.tenantId === activeTenantId;
                      return (
                        <button
                          type="button"
                          role="option"
                          aria-selected={isCur}
                          key={ws.tenantId}
                          onClick={() => handleSwitchTenant(ws.tenantId, ws.tenantName)}
                          className={cn(
                            'w-full flex items-center justify-between text-left px-2.5 py-2.5 rounded-lg text-xs leading-none transition-colors border border-transparent cursor-pointer relative group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                            isCur
                              ? 'bg-state-success/10 border-state-success/15 font-medium'
                              : 'hover:bg-surface-100 dark:hover:bg-surface-200 hover:text-surface-900 text-surface-600'
                          )}
                        >
                          <div className="flex flex-col min-w-0">
                            <span className="truncate pr-4 text-xs font-semibold text-surface-900">
                              {ws.tenantName}
                            </span>
                            <span className="text-[10px] text-surface-500 font-normal truncate mt-1">
                              {ws.planName} · {ws.currentUsers}/{ws.maxUsers} seats ·{' '}
                              {formatRoleLabel(ws.role)}
                            </span>
                          </div>
                          {isCur && (
                            <Check
                              className="w-3.5 h-3.5 text-state-success shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {isSuperAdmin && platformOnlyWorkspaces.length > 0 && (
                <>
                  <div className="p-2 border-b border-surface-200 dark:border-surface-300 flex items-center gap-1.5 text-caption text-state-error font-bold tracking-wider uppercase font-mono mt-1">
                    <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                    Platform Directory
                  </div>
                  <div className="p-1 space-y-0.5">
                    {platformOnlyWorkspaces.map((ws) => {
                      const isCur = ws.tenantId === activeTenantId;
                      return (
                        <button
                          type="button"
                          role="option"
                          aria-selected={isCur}
                          key={ws.tenantId}
                          onClick={() => handleSwitchTenant(ws.tenantId, ws.tenantName)}
                          className={cn(
                            'w-full flex items-center justify-between text-left px-2.5 py-2.5 rounded-lg text-xs leading-none transition-colors border border-transparent cursor-pointer relative group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                            isCur
                              ? 'bg-state-error/10 border-state-error/20 font-medium'
                              : 'hover:bg-surface-100 dark:hover:bg-surface-200 hover:text-surface-900 text-surface-600'
                          )}
                        >
                          <div className="flex flex-col min-w-0">
                            <span className="truncate pr-4 text-xs font-semibold text-surface-900">
                              {ws.tenantName}
                            </span>
                            <span className="text-[10px] text-surface-500 font-normal truncate mt-1">
                              {ws.planName} · {ws.currentUsers}/{ws.maxUsers} seats
                            </span>
                          </div>
                          {isCur && (
                            <Check
                              className="w-3.5 h-3.5 text-state-error shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};

export default TenantSwitcher;
