/**
 * ============================================================
 * FILE: src/components/TenantSwitcher.tsx
 * PURPOSE:
 *   Sidebar workspace control. Renders a clean, read-only current workspace
 *   badge for standard users and workspace administrators, and provides an
 *   interactive live-tenant switcher exclusively for platform administrators.
 *
 * RESPONSIBILITIES:
 *   - Render a read-only workspace badge (expanded & collapsed) for
 *     standard_user and tenant_admin with verified organization name and ID.
 *   - For super_admin only: load live workspaces from the `tenants` collection
 *     and switch context via POST /api/admin/workspaces/switch (never
 *     POST /api/onboard).
 *   - ADM-003: verify the minted tenant claim actually took effect after
 *     re-auth and, when it did not, roll the profile write back and show a
 *     persistent failure card with a Retry action instead of reverting silently.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in the app-shell sidebar footer (CollapsibleSidebar.tsx).
 *
 * KEY ELEMENTS:
 *   - `TenantSwitcher` — React.FC<TenantSwitcherProps> (named + default export)
 *   - `TenantSwitchFailure` — ADM-003 failure state driving the persistent card
 *
 * DEPENDENCIES:
 *   - react, lucide-react, motion/react, `cn` from '@/lib/utils'
 *   - `useAuth`, `useProfile`, `useWorkspace`, `useAppStore`, `useToast`
 *   - `auth`, `db` from '@/lib/firebase'; `signInWithCustomToken`; Firestore
 *   - `auditService` from '@/services/AuditService'
 *   - `formatWorkspaceLabel` from '@/utils/displayCopy'
 *
 * DATA FLOW:
 *   Input:
 *     Auth user/claims, profile (tenantId, tenantName, role), active project,
 *     and live `tenants` registry (super_admin only).
 *   Output:
 *     Read-only badge for non-super-admins; POST /api/admin/workspaces/switch,
 *     `updateProfile`, `signInWithCustomToken`, and `auditService.logAction`
 *     for super_admin switches.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Removed static SYSTEM_TENANTS list and myTenants dropdown.
 *     Made switcher read-only for standard_user and tenant_admin in both
 *     expanded and collapsed states. Routed super_admin switches to
 *     POST /api/admin/workspaces/switch so POST /api/onboard Invariant 1 is
 *     never triggered by sidebar controls.
 *   - 2026-11-27 (ADM-003): Retained force-read claim verification and
 *     best-effort profile rollback with persistent failure card & retry.
 *
 * AI AGENT NOTES:
 *   - Only super_admin may enumerate the platform `tenants` registry.
 *   - Keep the ADM-003 claim verification + rollback and audit-log write on
 *     every super_admin switch.
 * ============================================================
 */

import React, { useState, useEffect, useRef, useId } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { auth, db } from '@/lib/firebase';
import { signInWithCustomToken } from 'firebase/auth';
import { collection, getDocs } from 'firebase/firestore';
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  Check,
  Loader2,
  RefreshCw,
  Shield,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import { auditService } from '@/services/AuditService';
import { useAppStore } from '@/store/appStore';
import { useToast } from '@/components/ui/useToast';
import { formatWorkspaceLabel } from '@/utils/displayCopy';

export interface SwitcherTenantOption {
  id: string;
  name: string;
  desc?: string;
}

export interface SwitchWorkspaceResponse {
  success: boolean;
  tenantId?: string;
  tenantName?: string;
  customToken?: string;
  error?: string;
}

export interface TenantSwitcherProps {
  isCollapsed?: boolean;
  /** Optional live-tenant loader override for unit tests (super_admin only). */
  fetchPlatformTenants?: () => Promise<SwitcherTenantOption[]>;
  /** Optional switch-endpoint caller override for unit tests. */
  requestSwitchWorkspace?: (tenantId: string, idToken: string) => Promise<SwitchWorkspaceResponse>;
  /** Optional custom-token sign-in override for unit tests. */
  signInWithToken?: (customToken: string) => Promise<void>;
  /** Optional claim read-back override for ADM-003 unit tests. */
  readSettledTenantClaim?: () => Promise<string | null>;
  /** Optional client audit-log override for unit tests. */
  logSwitchAudit?: (payload: {
    action: string;
    targetId: string;
    targetTenant: string;
    metadata: Record<string, unknown>;
  }) => Promise<unknown>;
}

/**
 * ADM-003: a failed workspace switch that leaves the UI and the server-side
 * authorization in disagreement.
 */
interface TenantSwitchFailure {
  /** The tenant that was requested and could not be applied. */
  tenantId: string;
  tenantName: string;
  /** Operator-facing reason, already sanitised of internal marker text. */
  message: string;
  /** True when the profile write was rolled back, so the UI matches the claims. */
  rolledBack: boolean;
}

export const TenantSwitcher: React.FC<TenantSwitcherProps> = ({
  isCollapsed = false,
  fetchPlatformTenants,
  requestSwitchWorkspace,
  signInWithToken,
  readSettledTenantClaim,
  logSwitchAudit,
}) => {
  const { user, claims, isSuperAdmin: authIsSuperAdmin } = useAuth();
  const { profile, updateProfile, isSuperAdmin: profileIsSuperAdmin } = useProfile();
  const workspace = useWorkspace();

  const isSuperAdmin = Boolean(
    (typeof authIsSuperAdmin === 'function' ? authIsSuperAdmin() : authIsSuperAdmin) ||
      profileIsSuperAdmin,
  );

  const [isOpen, setIsOpen] = useState(false);
  const [isSwitching, setIsSwitching] = useState<string | null>(null);
  const [fetchedTenants, setFetchedTenants] = useState<SwitcherTenantOption[]>([]);
  const [loadingTenants, setLoadingTenants] = useState(false);
  const [tenantsError, setTenantsError] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<TenantSwitchFailure | null>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const switcherDescId = useId();
  const { toast } = useToast();

  /** Escape closes the listbox; arrow keys move focus between tenant options. */
  const handleListboxKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      setIsOpen(false);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const options = Array.from(
      listboxRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [],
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

  // Fetch live tenants from database ONLY if super_admin
  useEffect(() => {
    let isMounted = true;
    async function loadPlatformTenants() {
      setLoadingTenants(true);
      setTenantsError(null);
      try {
        if (fetchPlatformTenants) {
          const list = await fetchPlatformTenants();
          if (isMounted) setFetchedTenants(list);
        } else {
          const snap = await getDocs(collection(db, 'tenants'));
          if (isMounted) {
            const list = snap.docs.map((d) => ({
              id: d.id,
              name: d.data().name || d.id,
              desc: d.data().description || 'Customer workspace',
            }));
            setFetchedTenants(list);
          }
        }
      } catch (err: unknown) {
        if (isMounted) {
          setFetchedTenants([]);
          setTenantsError(
            err instanceof Error && err.message
              ? err.message
              : 'Unable to load platform workspaces.',
          );
        }
      } finally {
        if (isMounted) setLoadingTenants(false);
      }
    }

    if (user && isSuperAdmin) {
      void loadPlatformTenants();
    } else {
      setFetchedTenants([]);
      setLoadingTenants(false);
      setTenantsError(null);
    }

    return () => {
      isMounted = false;
    };
  }, [user, isSuperAdmin, fetchPlatformTenants]);

  if (!user) {
    return null;
  }

  const activeTenantId =
    (typeof claims?.tenantId === 'string' && claims.tenantId.trim()) ||
    (typeof profile?.tenantId === 'string' && profile.tenantId.trim()) ||
    (typeof (user as { tenantId?: unknown } | null)?.tenantId === 'string' &&
      ((user as { tenantId?: string }).tenantId?.trim() || '')) ||
    '';

  const matchedTenant = fetchedTenants.find((t) => t.id === activeTenantId);
  const activeTenantName =
    matchedTenant?.name ||
    (typeof profile?.tenantName === 'string' && profile.tenantName.trim()) ||
    formatWorkspaceLabel({
      tenantName: profile?.tenantName,
      tenantId: activeTenantId,
      fallback: 'Active Workspace',
    });

  const activeTenant: SwitcherTenantOption = {
    id: activeTenantId,
    name: activeTenantName,
    desc: matchedTenant?.desc || 'Verified workspace',
  };

  // Non-super-admin users always see a clean, read-only current workspace badge.
  if (!isSuperAdmin) {
    const shortId = activeTenant.id ? activeTenant.id.substring(0, 18) : '';
    const badgeLabel = shortId
      ? `Current workspace: ${activeTenant.name} (${shortId})`
      : `Current workspace: ${activeTenant.name}`;

    if (isCollapsed) {
      return (
        <div
          className="flex flex-col items-center justify-center p-1"
          data-testid="workspace-badge-readonly"
        >
          <div
            role="group"
            aria-label={badgeLabel}
            title={badgeLabel}
            className="w-10 h-10 rounded-xl bg-surface-100 dark:bg-surface-200 border border-surface-200 dark:border-surface-300 text-state-success flex items-center justify-center shadow-sm"
          >
            <Building2 className="w-5 h-5 text-state-success" aria-hidden="true" />
          </div>
        </div>
      );
    }

    return (
      <div className="w-full px-1" data-testid="workspace-badge-readonly">
        <div className="flex flex-col gap-1 mb-1 px-1">
          <span className="text-[10px] uppercase font-bold tracking-widest text-surface-600 block font-mono">
            Active Workspace
          </span>
        </div>
        <div
          role="group"
          aria-label={badgeLabel}
          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border bg-surface-100/80 dark:bg-surface-200/80 border-surface-200 dark:border-surface-300 text-left text-xs text-surface-900 shadow-sm"
        >
          <div className="w-8 h-8 rounded-lg bg-state-success/10 border border-state-success/30 flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4 text-state-success" aria-hidden="true" />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-bold truncate text-surface-900 text-xs leading-tight">
              {activeTenant.name}
            </span>
            <span className="text-caption text-surface-600 font-mono truncate leading-none mt-1 uppercase tracking-wider">
              {shortId ? `ID: ${shortId}` : 'Verified Workspace'}
            </span>
          </div>
        </div>
      </div>
    );
  }

  const handleSwitchTenant = async (tenantId: string, tenantName: string) => {
    if (!user || !isSuperAdmin || tenantId === activeTenantId || isSwitching) return;

    setIsSwitching(tenantId);
    setIsOpen(false);
    setSwitchError(null);
    // ADM-003: captured BEFORE any write so a late failure can be rolled back to
    // a known-good partition instead of leaving the UI half-migrated.
    const previousTenantId = activeTenantId;
    const previousTenantName = activeTenant.name;
    let profileCommitted = false;
    let serverSettledTenantId: string | null = null;

    try {
      // 1. Log client-side transition attempt
      const auditPayload = {
        action: 'tenant_switch',
        targetId: tenantId,
        targetTenant: tenantId,
        metadata: {
          previousTenantId: activeTenantId,
          tenantName,
          workspaceId: workspace?.activeProject?.id || 'none',
        },
      };
      if (logSwitchAudit) {
        await logSwitchAudit(auditPayload);
      } else {
        await auditService.logAction(auditPayload);
      }

      // 2. Call dedicated super_admin-only workspace switch endpoint (preserves /api/onboard Invariant 1)
      const idToken = await user.getIdToken(true);
      let data: SwitchWorkspaceResponse;
      if (requestSwitchWorkspace) {
        data = await requestSwitchWorkspace(tenantId, idToken);
      } else {
        const response = await fetch('/api/admin/workspaces/switch', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ tenantId }),
        });
        const parsed = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(parsed?.error || 'Failed to switch workspace context.');
        }
        data = parsed as SwitchWorkspaceResponse;
      }

      if (!data.success) {
        throw new Error(data.error || 'Failed to switch workspace context.');
      }

      // ADM-003: trust the server's normalised tenant id, never the raw input.
      serverSettledTenantId =
        typeof data.tenantId === 'string' && data.tenantId ? data.tenantId : tenantId;
      const settledTenantName =
        typeof data.tenantName === 'string' && data.tenantName ? data.tenantName : tenantName;

      // 3. Clear transient local caches
      if (typeof window !== 'undefined') {
        localStorage.removeItem('gis_layers_cache_key');
      }

      // 4. Update the DB Profile properties for tenant scoping
      await updateProfile({
        tenantId: serverSettledTenantId,
        tenantName: settledTenantName,
      });
      profileCommitted = true;

      // 5. Apply the custom token claims to authenticate again if available
      if (data.customToken) {
        if (signInWithToken) {
          await signInWithToken(data.customToken);
        } else {
          await signInWithCustomToken(auth, data.customToken);
        }
      } else {
        await user.getIdToken(true);
      }

      // ADM-003: verify the claim actually took effect instead of assuming it did.
      const settledClaimTenant = readSettledTenantClaim
        ? await readSettledTenantClaim()
        : (() =>
            auth.currentUser?.getIdTokenResult(true).then((res) =>
              typeof res?.claims?.tenantId === 'string' ? res.claims.tenantId : null,
            ) ?? Promise.resolve(null))();

      const verifiedClaimTenant = await settledClaimTenant;
      if (verifiedClaimTenant !== serverSettledTenantId) {
        throw new Error(
          'Workspace did not take effect: the active workspace claim is still unchanged. ' +
            'The switch was reversed to keep the interface and server permissions in agreement.',
        );
      }

      // Update global Zustand store
      useAppStore.setState({ isMapFullscreen: false });

      toast({
        title: 'Workspace switched',
        description: `Active workspace is now ${settledTenantName}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Workspace switch failed.';

      // ADM-003: best-effort rollback so UI profile and server claims agree on the OLD partition.
      let rolledBack = false;
      if (
        profileCommitted &&
        serverSettledTenantId &&
        previousTenantId !== serverSettledTenantId
      ) {
        try {
          await updateProfile({
            tenantId: previousTenantId,
            tenantName: previousTenantName,
          });
          rolledBack = true;
        } catch (rollbackErr) {
          console.error(
            '[TenantSwitcher] Workspace profile rollback failed; state may diverge.',
            rollbackErr,
          );
        }
      }

      setSwitchError({ tenantId, tenantName, message: msg, rolledBack });
      toast({
        title: 'Workspace switch failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsSwitching(null);
    }
  };

  if (isCollapsed) {
    return (
      <div className="flex flex-col items-center justify-center gap-1.5 p-1">
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          disabled={isSwitching !== null}
          aria-label={`Switch workspace. Current: ${activeTenant.name}`}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          className="w-10 h-10 rounded-xl bg-surface-100 dark:bg-surface-200 border border-surface-200 dark:border-surface-300 text-state-error flex items-center justify-center cursor-pointer hover:bg-surface-200 dark:hover:bg-surface-300 hover:border-surface-200 dark:hover:border-surface-300 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring transition-all shadow-md disabled:opacity-70 disabled:cursor-not-allowed"
          title={activeTenant.name}
        >
          {isSwitching ? (
            <Loader2 className="w-4 h-4 animate-spin text-state-error" />
          ) : (
            <Shield className="w-5 h-5 text-state-error" />
          )}
        </button>
        {switchError && (
          <button
            type="button"
            role="status"
            onClick={() => void handleSwitchTenant(switchError.tenantId, switchError.tenantName)}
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

  return (
    <div className="relative w-full px-1" onKeyDown={handleListboxKeyDown}>
      {/* ADM-003: persistent failure card with retry */}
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
                : 'The active workspace may not match the label; reopen this switcher before relying on it.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSwitchTenant(switchError.tenantId, switchError.tenantName)}
            disabled={isSwitching !== null}
            className="min-h-6 self-start inline-flex items-center gap-1.5 rounded-md border border-state-error/40 bg-surface-100 dark:bg-surface-200 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-state-error hover:bg-state-error/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60 disabled:cursor-not-allowed"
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
          Platform Workspace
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
          'w-full flex items-center justify-between gap-2.5 px-3 py-3 rounded-xl border bg-surface-100/80 dark:bg-surface-200/80 border-surface-200 dark:border-surface-300 text-left text-xs text-surface-900 hover:bg-surface-100 dark:hover:bg-surface-200 hover:border-surface-200 dark:hover:border-surface-300 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring active:scale-[0.98] transition-all cursor-pointer group shadow-sm',
          isSwitching ? 'opacity-70 cursor-not-allowed' : '',
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-state-error/10 border border-state-error/30 flex items-center justify-center shrink-0">
            {isSwitching ? (
              <Loader2 className="w-4 h-4 text-state-error animate-spin" />
            ) : (
              <Shield className="w-4 h-4 text-state-error" />
            )}
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-bold truncate text-surface-900 group-hover:text-surface-900 transition-colors text-xs leading-tight">
              {activeTenant.name}
            </span>
            <span className="text-caption text-surface-600 font-mono truncate leading-none mt-1 uppercase tracking-wider">
              Global Root Control
            </span>
          </div>
        </div>
        <ChevronDown
          className={cn(
            'w-4 h-4 text-surface-500 group-hover:text-surface-900 transition-transform shrink-0',
            isOpen ? 'rotate-180' : '',
          )}
        />
      </button>
      <span id={switcherDescId} className="sr-only">
        Switch active customer workspace
      </span>

      <AnimatePresence>
        {isOpen && (
          <>
            {/* Click backdrop */}
            <div
              aria-hidden="true"
              className="fixed inset-0 z-40"
              onClick={() => setIsOpen(false)}
            />

            {/* Dropdown Card */}
            <motion.div
              ref={listboxRef}
              initial={{ opacity: 0, y: 4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ duration: 0.12 }}
              role="listbox"
              aria-label="Available platform workspaces"
              className="absolute left-0 right-0 bottom-full mb-2 bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 rounded-xl shadow-[0_4px_30px_rgba(0,0,0,0.85)] z-50 overflow-hidden p-1 max-h-72 overflow-y-auto"
            >
              <div className="p-2 border-b border-surface-200 dark:border-surface-300 flex items-center gap-1.5 text-caption text-state-error font-bold tracking-wider uppercase font-mono">
                <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                Platform Workspaces
              </div>

              {loadingTenants ? (
                <div className="p-3 flex items-center gap-2 text-xs text-surface-600">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Loading workspaces...</span>
                </div>
              ) : tenantsError ? (
                <div className="p-3 text-xs text-state-error">{tenantsError}</div>
              ) : fetchedTenants.length === 0 ? (
                <div className="p-3 text-xs text-surface-600">No workspaces available.</div>
              ) : (
                <div className="p-1 space-y-0.5">
                  {fetchedTenants.map((ten) => {
                    const isCur = ten.id === activeTenantId;
                    return (
                      <button
                        type="button"
                        role="option"
                        aria-selected={isCur}
                        key={ten.id}
                        onClick={() => void handleSwitchTenant(ten.id, ten.name)}
                        className={cn(
                          'w-full flex items-center justify-between text-left px-2.5 py-2.5 rounded-lg text-xs leading-none transition-colors border border-transparent cursor-pointer relative group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                          isCur
                            ? 'bg-state-error/10 border-state-error/20 font-medium'
                            : 'hover:bg-surface-100 dark:hover:bg-surface-200 hover:text-surface-900 text-surface-600',
                        )}
                      >
                        <div className="flex flex-col min-w-0">
                          <span className="truncate pr-4 text-xs font-semibold text-surface-900 group-hover:text-surface-900">
                            {ten.name}
                          </span>
                          <span className="text-caption text-surface-500 font-normal truncate mt-1">
                            {ten.desc || ten.id}
                          </span>
                        </div>
                        {isCur && <Check className="w-3.5 h-3.5 text-state-error shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};
export default TenantSwitcher;
