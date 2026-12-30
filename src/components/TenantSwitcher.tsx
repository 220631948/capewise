/**
 * ============================================================
 * FILE: src/components/TenantSwitcher.tsx
 * PURPOSE:
 *   Sidebar control for switching the active municipal tenant context.
 *   On switch it re-mints Firebase custom claims, updates the profile
 *   tenancy, and re-authenticates so all downstream Firestore/API
 *   scoping follows the new workspace.
 *
 * RESPONSIBILITIES:
 *   - Renders the user's assigned sub-workspaces from `SYSTEM_TENANTS`
 *     and, for super admins, the full registry from the `tenants`
 *     collection.
 *   - `handleSwitchTenant`: audit-log the switch, POST `/api/onboard` to
 *     swap custom claims, clear transient caches, update the profile,
 *     then sign in with the freshly minted custom token.
 *   - Emits an icon-only variant when `isCollapsed` is true.
 *   - ADM-003: verifies the minted tenant claim actually took effect after
 *     re-auth and, when it did not, rolls the profile write back and shows a
 *     persistent failure card with a Retry action instead of reverting
 *     silently.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in the app-shell sidebar. It is the pivotal tenancy control:
 *   changing the tenant changes the effective data and permission scope
 *   for the entire session.
 *
 * KEY ELEMENTS:
 *   - `TenantSwitcher` — React.FC<TenantSwitcherProps> (named + default
 *     export); prop `isCollapsed?: boolean`.
 *   - `SYSTEM_TENANTS` — static CoCT default tenant list.
 *   - `TenantSwitchFailure` — record of a switch that did not take effect
 *     (tenantId, tenantName, message, rolledBack); drives the failure card.
 *   - `switchError` state — non-null while a failed switch is unresolved.
 *   - `serverSettledTenantId` — the tenant id echoed by `/api/onboard`, which
 *     lowercases and strips non-[a-z0-9_-] characters.
 *
 * DEPENDENCIES:
 *   - react, lucide-react, motion/react, `cn` from '@/lib/utils'
 *   - `useAuth`, `useProfile` from '@/contexts/...', `useWorkspace`,
 *     `useAppStore`
 *   - `auth`, `db` from '@/lib/firebase'; `signInWithCustomToken` from
 *     'firebase/auth'; Firestore `tenants` collection queries
 *   - `auditService` from '@/services/AuditService'
 *
 * DATA FLOW:
 *   Input:
 *     Auth user, profile (tenantId, role), active workspace project, and
 *     the `tenants` registry (super admins only).
 *   Output:
 *     POST /api/onboard; `updateProfile`; `signInWithCustomToken`;
 *     `auditService.logAction('tenant_switch', ...)`; cache clearing.
 *
 * CHANGE NOTES:
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-28: Standardized dark sidebar tokens to neutral-900/800 per AGENTS.md §7
 *     to prevent dark mode surface inversion and guarantee >=4.5:1 WCAG AA contrast.
 *   - Tenancy switch performs an atomic custom token exchange.
 *   - Accessibility: increased label contrast to text-surface-400 for WCAG AA compliance on dark backgrounds.
 *   - 2026-09-12 (Palette): Enhanced keyboard navigation & ARIA attributes on toggle buttons (semantic button in collapsed view, focus-visible states, aria-label, aria-expanded).
 *   - Ordering matters: claims first, then profile, then re-auth. Do not
 *     reorder or impersonation/tenancy can desync.
 *   - 2026-11-27 (ADM-003): a failed switch no longer reverts silently.
 *     `signInWithCustomToken` returns a NEW User object with the SAME uid, so
 *     the `useProfile` listener (keyed on user?.uid) does not resubscribe and
 *     AuthContext's claims refresh is asynchronous — claims.tenantId and
 *     profile.tenantId can disagree with no UI symptom. The handler now
 *     force-reads `auth.currentUser.getIdTokenResult(true)` after re-auth and
 *     compares the claim to the tenant id the server echoed, throwing when they
 *     differ. The catch block rolls the `user_profiles/{uid}` write back to the
 *     pre-switch tenant (best-effort; a failed rollback never masks the
 *     original error) and sets `switchError`, which renders a persistent
 *     `role="status"` card (expanded) or an AlertTriangle chip (collapsed)
 *     that is itself the Retry button.
 *   - The tenant id compared is ALWAYS the server-echoed one, never the raw
 *     caller input: `/api/onboard` normalizes it, so the two can legitimately
 *     differ and a comparison against the raw string would either false-fail
 *     or accept a partition the server never bound.
 *   - `activeTenantId` falls back to `SYSTEM_TENANTS[0].id`.
 *   - 2026-09-04 Noise reduction: Guarded tenant list fetch against permission-denied
 *     warnings to prevent console pollution.
 *   - 2026-09-11: Replaced unassociated label element with span for Municipal Boundary header to eliminate Chrome DevTools form accessibility issue.
 *
 * AI AGENT NOTES:
 *   - Only super admins may enumerate the platform `tenants` registry;
 *     users must not self-escalate roles (AGENTS.md §3).
 *   - The rollback write is valid only because reaching `profileCommitted`
 *     requires the server to have accepted the switch, which for a differing
 *     target tenant means super_admin: `firestore.rules` pins `tenantId` on
 *     `user_profiles/{uid}` updates for everyone else. Do not remove the
 *     `try/catch` around it — the rules can still reject (emulator drift,
 *     concurrent claim revocation) and the explicit failure card is what the
 *     operator relies on either way.
 *   - The failure card uses `state-error` for the headline and
 *     `text-surface-700 dark:text-surface-300` for the body copy; the tint is
 *     `bg-state-error/10 border-state-error/40` (matches ZoningSection's
 *     state-info precedent). Do not swap in raw accent colors.
 *   - Keep the audit-log write on every switch — it is a hard invariant.
 * ============================================================
 */

import React, { useState, useEffect, useRef, useId, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { auth, db } from '@/lib/firebase';
import { signInWithCustomToken } from 'firebase/auth';
import { collection, getDocs } from 'firebase/firestore';
import { AlertTriangle, Building2, ChevronDown, Check, Loader2, RefreshCw, Shield, UserCheck } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import { auditService } from '@/services/AuditService';
import { invalidateTenantBrandingCache } from '@/services/branding/clientBranding';
import { useAppStore } from '@/store/appStore';
import { useToast } from '@/components/ui/useToast';
import { usePopupKeyboard } from '@/hooks/usePopupKeyboard';

// Static/default municipal tenants in Cape Town
const SYSTEM_TENANTS = [
  { id: 'tenant_coct_statutory', name: 'CoCT Statutory Valuation', desc: 'Central Municipal Records' },
  { id: 'tenant_primary', name: 'CT Southern Suburbs Hub', desc: 'Suburbs Property Portfolio' },
  { id: 'tenant_tygervalley', name: 'TygerValley Planning Hub', desc: 'Northern Districts Scheme' },
  { id: 'tenant_coct_milnerton', name: 'Milnerton Logistics District', desc: 'Saldanha Rail Corridor' },
];

interface TenantSwitcherProps {
  isCollapsed?: boolean;
}

/**
 * ADM-003: a failed workspace switch that leaves the UI and the server-side
 * authorization in disagreement. The tenant switch is a multi-step sequence
 * (server claim mint -> profile write -> custom-token re-auth), so any step can
 * fail after the previous ones already committed. Reverting silently is the
 * defect: the operator cannot tell which partition they are actually in. This
 * record makes the failure explicit and carries enough state to retry it.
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

export const TenantSwitcher: React.FC<TenantSwitcherProps> = ({ isCollapsed = false }) => {
  const { user } = useAuth();
  const { profile, updateProfile, isSuperAdmin } = useProfile();
  const workspace = useWorkspace(); // Consuming WorkspaceContext as requested
  
  const [isOpen, setIsOpen] = useState(false);
  const [isSwitching, setIsSwitching] = useState<string | null>(null);
  const [fetchedTenants, setFetchedTenants] = useState<Array<{ id: string; name: string; desc?: string }>>([]);
  const [switchError, setSwitchError] = useState<TenantSwitchFailure | null>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const switcherDescId = useId();
  const listboxId = useId();
  const platformGroupLabelId = useId();
  const assignedGroupLabelId = useId();
  const { toast } = useToast();

  const closeListbox = useCallback(() => {
    setIsOpen(false);
  }, []);

  /** Escape closes the listbox and restores focus; Arrow/Home/End move focus between tenant options. */
  const { onKeyDown: handleListboxKeyDown } = usePopupKeyboard({
    isOpen,
    onClose: closeListbox,
    containerRef: listboxRef,
    triggerRef,
    itemSelector: '[role="option"]',
    initialFocusStrategy: 'selected-or-first',
  });

  // Fetch all tenants from database if super_admin to provide global registry access
  useEffect(() => {
    let isMounted = true;
    async function fetchAllTenants() {
      try {
        const snap = await getDocs(collection(db, 'tenants'));
        if (!snap.empty && isMounted) {
          const list = snap.docs.map(doc => ({
            id: doc.id,
            name: doc.data().name || doc.id,
            desc: doc.data().description || 'Municipal partition dataset'
          }));
          setFetchedTenants(list);
        }
      } catch (err: any) {
        if (err?.code === 'permission-denied' || String(err?.message || err).includes('permission-denied') || String(err?.message || err).includes('Missing or insufficient permissions')) {
          // Expected in development or restricted environments; clean fallback to SYSTEM_TENANTS
          return;
        }
        console.warn('[TenantSwitcher] Failed to load list of workspace tenants from database.', err);
      }
    }
    if (user && isSuperAdmin) {
      fetchAllTenants();
    }
    return () => { isMounted = false; };
  }, [user, isSuperAdmin]);

  const activeTenantId = profile?.tenantId || (user as any)?.tenantId || SYSTEM_TENANTS[0].id;

  // Compile Tenants List
  // My Tenants (Assigned/Default static ones)
  const myTenants = SYSTEM_TENANTS;
  
  // Platform Tenants (Full registry available mainly to SuperAdmins)
  const platformTenants = fetchedTenants.length > 0 
    ? fetchedTenants 
    : SYSTEM_TENANTS.map(t => ({ ...t, desc: 'Global Platform Tenant' }));

  const activeTenant = platformTenants.find(t => t.id === activeTenantId) || 
                       myTenants.find(t => t.id === activeTenantId) || 
                       { id: activeTenantId, name: profile?.tenantName || 'Municipal Hub', desc: 'Current Active Partition' };

  const handleSwitchTenant = async (tenantId: string, tenantName: string) => {
    if (!user || tenantId === activeTenantId || isSwitching) return;

    setIsSwitching(tenantId);
    setIsOpen(false);
    setSwitchError(null);
    // ADM-003: captured BEFORE any write so a late failure can be rolled back to
    // a known-good partition instead of leaving the UI half-migrated.
    const previousTenantId = activeTenantId;
    // True once the server has minted the new claim and the profile write has
    // landed; only then does a failure leave two sources of truth disagreeing.
    let profileCommitted = false;
    let serverSettledTenantId: string | null = null;
    console.log(`[TenantSwitcher] Swapping tenant context to ${tenantName} (ID: ${tenantId})`);

    try {
      // 1. Log transition attempt
      await auditService.logAction({
        action: 'tenant_switch',
        targetId: tenantId,
        targetTenant: tenantId,
        metadata: {
          previousTenantId: activeTenantId,
          tenantName,
          workspaceId: workspace?.activeProject?.id || 'none'
        }
      });

      // 2. Refresh tokens and custom claims
      const idToken = await user.getIdToken(true);
      const response = await fetch('/api/onboard', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          tenantId,
          tenantName,
          role: profile?.role || 'user'
        })
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to assign custom claims key swap.');
      }

      // ADM-003: trust the server's normalised tenant id, never the raw input.
      // /api/onboard lowercases and strips non-[a-z0-9_-] characters, so the
      // caller's string and the minted claim can legitimately differ, and a
      // comparison against the raw input would either false-fail or silently
      // accept a partition the server never bound.
      serverSettledTenantId = typeof data.tenantId === 'string' && data.tenantId
        ? data.tenantId
        : tenantId;

      // 3. Clear transient local caches or stores
      if (typeof window !== 'undefined') {
        localStorage.removeItem('gis_layers_cache_key');
      }
      invalidateTenantBrandingCache();

      // 4. Update the DB Profile properties for tenant scoping
      await updateProfile({
        tenantId: serverSettledTenantId,
        tenantName,
      });
      profileCommitted = true;

      // 5. Apply the custom token claims to authenticate again if available
      if (data.customToken) {
        await signInWithCustomToken(auth, data.customToken);
      } else {
        await user.getIdToken(true);
      }

      // ADM-003: verify the claim actually took effect instead of assuming it did.
      // signInWithCustomToken returns a NEW User object with the SAME uid, so the
      // profile listener in useProfile (keyed on user?.uid) does not resubscribe
      // and AuthContext's claims refresh is asynchronous. Without this read-back
      // a failed propagation leaves claims.tenantId at the OLD partition while the
      // sidebar renders the NEW one: server authorization and UI disagree, silently.
      const settledToken = await auth.currentUser?.getIdTokenResult(true);
      const settledClaimTenant = typeof settledToken?.claims?.tenantId === 'string'
        ? settledToken.claims.tenantId
        : null;
      if (settledClaimTenant !== serverSettledTenantId) {
        throw new Error(
          'Workspace did not take effect: the active tenant claim is still unchanged. ' +
          'The switch was reversed to keep the interface and server permissions in agreement.'
        );
      }

      invalidateTenantBrandingCache();

      // Update global Zustand store with active tenants
      useAppStore.setState({ isMapFullscreen: false });

      console.log(`[TenantSwitcher] Context re-route successfully completed for tenant: ${tenantName}`);
      toast({
        title: 'Tenant switched',
        description: `Active workspace is now ${tenantName}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tenant switch failed.';
      console.error('[TenantSwitcher] Switching sequence encountered an error:', err);

      // ADM-003: if the profile write already landed, the sidebar now shows the
      // requested tenant while the ID-token claims still carry the previous one.
      // Roll the write back so both sources of truth agree on the OLD partition.
      // Best-effort: a failed rollback must not mask the original error, and the
      // explicit failure card below is what tells the operator what happened.
      let rolledBack = false;
      if (profileCommitted && serverSettledTenantId && previousTenantId !== serverSettledTenantId) {
        try {
          await updateProfile({
            tenantId: previousTenantId,
            tenantName: activeTenant.name,
          });
          invalidateTenantBrandingCache();
          rolledBack = true;
          console.warn(
            `[TenantSwitcher] Rolled tenant profile back to ${previousTenantId} after a failed switch to ${serverSettledTenantId}.`
          );
        } catch (rollbackErr) {
          console.error('[TenantSwitcher] Tenant profile rollback failed; state may diverge.', rollbackErr);
        }
      }

      setSwitchError({ tenantId, tenantName, message: msg, rolledBack });
      toast({
        title: 'Tenant switch failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsSwitching(null);
    }
  };

  return (
    <div
      className={cn(
        'relative',
        isCollapsed ? 'flex flex-col items-center justify-center gap-1.5 p-1' : 'w-full px-1',
      )}
    >
      {isCollapsed ? (
        <>
          <button
            ref={triggerRef}
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            disabled={isSwitching !== null}
            aria-label={`Switch municipal tenant. Current: ${activeTenant.name}`}
            aria-haspopup="listbox"
            aria-expanded={isOpen}
            aria-controls={isOpen ? listboxId : undefined}
            className="w-10 h-10 rounded-xl bg-surface-100 dark:bg-surface-200 border border-surface-200 dark:border-surface-300 text-state-success flex items-center justify-center cursor-pointer hover:bg-surface-200 dark:hover:bg-surface-300 hover:border-surface-200 dark:hover:border-surface-300 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring transition-all shadow-md disabled:opacity-70 disabled:cursor-not-allowed"
            title={activeTenant.name}
          >
            {isSwitching ? <Loader2 className="w-4 h-4 animate-spin text-state-success" aria-hidden="true" /> : <Building2 className="w-5 h-5 text-state-success" aria-hidden="true" />}
          </button>
          {/* ADM-003: collapsed rail has room for no prose, so the failure is a
              labelled chip that doubles as the retry. Expanding the rail shows the
              full reason. */}
          {switchError && (
            <div role="status">
              <button
                type="button"
                onClick={() => handleSwitchTenant(switchError.tenantId, switchError.tenantName)}
                disabled={isSwitching !== null}
                aria-label={`Workspace switch to ${switchError.tenantName} failed: ${switchError.message} Retry the switch.`}
                title={`Switch to ${switchError.tenantName} failed: ${switchError.message} Click to retry.`}
                className="w-6 h-6 rounded-md bg-state-error/10 border border-state-error/40 text-state-error flex items-center justify-center cursor-pointer hover:bg-state-error/20 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          {/* ADM-003: a workspace switch that did not take effect must stay visible.
              A toast is transient and dismissible; this card states which partition is
              authoritative now and offers the retry, so the operator is never left
              reading a tenant label that the server does not agree with. */}
          {switchError && (
            <div
              role="status"
              className="mb-2 flex flex-col gap-1.5 rounded-xl border border-state-error/40 bg-state-error/10 px-3 py-2.5"
            >
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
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
                onClick={() => handleSwitchTenant(switchError.tenantId, switchError.tenantName)}
                disabled={isSwitching !== null}
                className="min-h-6 self-start inline-flex items-center gap-1.5 rounded-md border border-state-error/40 bg-surface-100 dark:bg-surface-200 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-state-error hover:bg-state-error/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isSwitching === switchError.tenantId
                  ? <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                  : <RefreshCw className="w-3 h-3" aria-hidden="true" />}
                Retry switch
              </button>
            </div>
          )}

          <div className="flex flex-col gap-1 mb-1 px-1">
            <span className="text-[10px] uppercase font-bold tracking-widest text-surface-600 block font-mono">
              Municipal Boundary
            </span>
          </div>

          <button
            ref={triggerRef}
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            disabled={isSwitching !== null}
            aria-describedby={switcherDescId}
            aria-haspopup="listbox"
            aria-expanded={isOpen}
            aria-controls={isOpen ? listboxId : undefined}
            className={cn(
              "w-full flex items-center justify-between gap-2.5 px-3 py-3 rounded-xl border bg-surface-100/80 dark:bg-surface-200/80 border-surface-200 dark:border-surface-300 text-left text-xs text-surface-900 hover:bg-surface-100 dark:hover:bg-surface-200 hover:border-surface-200 dark:hover:border-surface-300 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring active:scale-[0.98] transition-all cursor-pointer group shadow-sm",
              isSwitching ? "opacity-70 cursor-not-allowed" : ""
            )}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-state-success/10 border border-state-success/30 flex items-center justify-center shrink-0">
                {isSwitching ? (
                  <Loader2 className="w-4 h-4 text-state-success animate-spin" />
                ) : isSuperAdmin ? (
                  <Shield className="w-4 h-4 text-state-error" />
                ) : (
                  <Building2 className="w-4 h-4 text-state-success" />
                )}
              </div>
              <div className="flex flex-col min-w-0">
                <span className="font-bold truncate text-surface-900 group-hover:text-surface-900 transition-colors text-xs leading-tight">
                  {activeTenant.name}
                </span>
                <span className="text-caption text-surface-600 font-mono truncate leading-none mt-1 uppercase tracking-wider">
                  {isSuperAdmin ? 'Global Root Control' : `ID: ${activeTenant.id.substring(0, 15)}`}
                </span>
              </div>
            </div>
            <ChevronDown className={cn("w-4 h-4 text-surface-500 group-hover:text-surface-900 transition-transform shrink-0", isOpen ? "rotate-180" : "")} />
          </button>
          <span id={switcherDescId} className="sr-only">
            Switch municipal tenant
          </span>
        </>
      )}

      <AnimatePresence>
        {isOpen && (
          <>
            {/* Click backdrop */}
            <div aria-hidden="true" className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />

            {/* Dropdown Card */}
            <motion.div
              ref={listboxRef}
              id={listboxId}
              initial={{ opacity: 0, y: 4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ duration: 0.12 }}
              role="listbox"
              aria-label="Available municipal workspaces"
              onKeyDown={handleListboxKeyDown}
              className={cn(
                'absolute bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 rounded-xl shadow-[0_4px_30px_rgba(0,0,0,0.85)] z-50 overflow-hidden p-1 max-h-72 overflow-y-auto',
                isCollapsed ? 'left-full bottom-0 ml-2 w-64' : 'left-0 right-0 bottom-full mb-2',
              )}
            >
              {/* Dynamic Categories */}
              {isSuperAdmin && fetchedTenants.length > 0 ? (
                <div role="group" aria-labelledby={platformGroupLabelId}>
                  <div
                    id={platformGroupLabelId}
                    role="presentation"
                    className="p-2 border-b border-surface-200 dark:border-surface-300 flex items-center gap-1.5 text-caption text-state-error font-bold tracking-wider uppercase font-mono"
                  >
                    <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                    Platform Tenants (SuperAdmin Only)
                  </div>
                  <div role="presentation" className="p-1 space-y-0.5">
                    {platformTenants.map((ten) => {
                      const isCur = ten.id === activeTenantId;
                      return (
                        <button
                          type="button"
                          role="option"
                          aria-selected={isCur}
                          key={ten.id}
                          onClick={() => handleSwitchTenant(ten.id, ten.name)}
                          className={cn(
                            "w-full flex items-center justify-between text-left px-2.5 py-2.5 rounded-lg text-xs leading-none transition-colors border border-transparent cursor-pointer relative group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                            isCur 
                              ? "bg-state-error/10 border-state-error/20 font-medium" 
                              : "hover:bg-surface-100 dark:hover:bg-surface-200 hover:text-surface-900 text-surface-600"
                          )}
                        >
                          <div className="flex flex-col min-w-0">
                            <span className="truncate pr-4 text-xs font-semibold text-surface-900 group-hover:text-surface-900">{ten.name}</span>
                            <span className="text-caption text-surface-500 font-normal truncate mt-1">{ten.desc}</span>
                          </div>
                          {isCur && <Check className="w-3.5 h-3.5 text-state-error shrink-0" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div role="group" aria-labelledby={assignedGroupLabelId}>
                <div
                  id={assignedGroupLabelId}
                  role="presentation"
                  className="p-2 border-b border-surface-200 dark:border-surface-300 flex items-center gap-1.5 text-caption text-state-success font-bold tracking-wider uppercase font-mono mt-1"
                >
                  <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  My Assigned Sub-Workspaces
                </div>
                <div role="presentation" className="p-1 space-y-0.5">
                  {myTenants.map((ten) => {
                    const isCur = ten.id === activeTenantId;
                    return (
                      <button
                        type="button"
                        role="option"
                        aria-selected={isCur}
                        key={ten.id}
                        onClick={() => handleSwitchTenant(ten.id, ten.name)}
                        className={cn(
                          "w-full flex items-center justify-between text-left px-2.5 py-2.5 rounded-lg text-xs leading-none transition-colors border border-transparent cursor-pointer relative group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                          isCur 
                            ? "bg-state-success/10 border-state-success/15 font-medium" 
                            : "hover:bg-surface-100 dark:hover:bg-surface-200 hover:text-surface-900 text-surface-600"
                        )}
                      >
                        <div className="flex flex-col min-w-0">
                          <span className="truncate pr-4 text-xs font-semibold text-surface-900 group-hover:text-surface-900">{ten.name}</span>
                          <span className="text-caption text-surface-500 font-normal truncate mt-1">{ten.desc}</span>
                        </div>
                        {isCur && <Check className="w-3.5 h-3.5 text-state-success shrink-0" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};
export default TenantSwitcher;
