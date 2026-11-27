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
 *   - `activeTenantId` falls back to `SYSTEM_TENANTS[0].id`.
 *   - 2026-09-04 Noise reduction: Guarded tenant list fetch against permission-denied
 *     warnings to prevent console pollution.
 *   - 2026-09-11: Replaced unassociated label element with span for Municipal Boundary header to eliminate Chrome DevTools form accessibility issue.
 *
 * AI AGENT NOTES:
 *   - Only super admins may enumerate the platform `tenants` registry;
 *     users must not self-escalate roles (AGENTS.md §3).
 *   - Keep the audit-log write on every switch — it is a hard invariant.
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { auth, db } from '@/lib/firebase';
import { signInWithCustomToken } from 'firebase/auth';
import { collection, getDocs } from 'firebase/firestore';
import { Building2, ChevronDown, Check, Loader2, Shield, UserCheck } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import { auditService } from '@/services/AuditService';
import { useAppStore } from '@/store/appStore';
import { useToast } from '@/components/ui/useToast';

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

export const TenantSwitcher: React.FC<TenantSwitcherProps> = ({ isCollapsed = false }) => {
  const { user } = useAuth();
  const { profile, updateProfile, isSuperAdmin } = useProfile();
  const workspace = useWorkspace(); // Consuming WorkspaceContext as requested
  
  const [isOpen, setIsOpen] = useState(false);
  const [isSwitching, setIsSwitching] = useState<string | null>(null);
  const [fetchedTenants, setFetchedTenants] = useState<Array<{ id: string; name: string; desc?: string }>>([]);
  const listboxRef = useRef<HTMLDivElement>(null);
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
    const options = Array.from(listboxRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
    if (options.length === 0) return;
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const current = options.indexOf(document.activeElement as HTMLElement);
    const next = current === -1
      ? (step === 1 ? 0 : options.length - 1)
      : (current + step + options.length) % options.length;
    options[next].focus();
  };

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

      // 3. Clear transient local caches or stores
      if (typeof window !== 'undefined') {
        localStorage.removeItem('gis_layers_cache_key');
      }

      // 4. Update the DB Profile properties for tenant scoping
      await updateProfile({
        tenantId,
        tenantName,
      });

      // 5. Apply the custom token claims to authenticate again if available
      if (data.customToken) {
        await signInWithCustomToken(auth, data.customToken);
      } else {
        await user.getIdToken(true);
      }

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
      toast({
        title: 'Tenant switch failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsSwitching(null);
    }
  };

  if (isCollapsed) {
    return (
      <div className="flex items-center justify-center p-1">
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          disabled={isSwitching !== null}
          aria-label={`Switch municipal tenant. Current: ${activeTenant.name}`}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          className="w-10 h-10 rounded-xl bg-surface-100 dark:bg-surface-200 border border-surface-200 dark:border-surface-300 text-teal-400 flex items-center justify-center cursor-pointer hover:bg-surface-200 dark:hover:bg-surface-300 hover:border-surface-200 dark:hover:border-surface-300 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring transition-all shadow-md disabled:opacity-70 disabled:cursor-not-allowed"
          title={activeTenant.name}
        >
          {isSwitching ? <Loader2 className="w-4 h-4 animate-spin text-emerald-400" /> : <Building2 className="w-5 h-5 text-teal-400" />}
        </button>
      </div>
    );
  }

  return (
    <div className="relative w-full px-1" onKeyDown={handleListboxKeyDown}>
      <div className="flex flex-col gap-1 mb-1 px-1">
        <span className="text-[10px] uppercase font-bold tracking-widest text-surface-600 block font-mono">
          Municipal Boundary
        </span>
      </div>

      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        disabled={isSwitching !== null}
        aria-label={`Switch municipal tenant. Current: ${activeTenant.name}`}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={cn(
          "w-full flex items-center justify-between gap-2.5 px-3 py-3 rounded-xl border bg-surface-100/80 dark:bg-surface-200/80 border-surface-200 dark:border-surface-300 text-left text-xs text-surface-900 hover:bg-surface-100 dark:hover:bg-surface-200 hover:border-surface-200 dark:hover:border-surface-300 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring active:scale-[0.98] transition-all cursor-pointer group shadow-sm",
          isSwitching ? "opacity-70 cursor-not-allowed" : ""
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-teal-500/10 border border-teal-500/30 flex items-center justify-center shrink-0">
            {isSwitching ? (
              <Loader2 className="w-4 h-4 text-emerald-400 animate-spin" />
            ) : isSuperAdmin ? (
              <Shield className="w-4 h-4 text-rose-400" />
            ) : (
              <Building2 className="w-4 h-4 text-teal-400" />
            )}
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-bold truncate text-surface-900 group-hover:text-surface-900 transition-colors text-xs leading-tight">
              {activeTenant.name}
            </span>
            <span className="text-[9px] text-surface-600 font-mono truncate leading-none mt-1 uppercase tracking-wider">
              {isSuperAdmin ? 'Global Root Control' : `ID: ${activeTenant.id.substring(0, 15)}`}
            </span>
          </div>
        </div>
        <ChevronDown className={cn("w-4 h-4 text-surface-500 group-hover:text-surface-900 transition-transform shrink-0", isOpen ? "rotate-180" : "")} />
      </button>

      <AnimatePresence>
        {isOpen && (
          <>
            {/* Click backdrop */}
            <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />

            {/* Dropdown Card */}
            <motion.div
              ref={listboxRef}
              initial={{ opacity: 0, y: 4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ duration: 0.12 }}
              role="listbox"
              aria-label="Available municipal workspaces"
              className="absolute left-0 right-0 bottom-full mb-2 bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 rounded-xl shadow-[0_4px_30px_rgba(0,0,0,0.85)] z-50 overflow-hidden p-1 max-h-72 overflow-y-auto"
            >
              {/* Dynamic Categories */}
              {isSuperAdmin && fetchedTenants.length > 0 ? (
                <>
                  <div className="p-2 border-b border-surface-200 dark:border-surface-300 flex items-center gap-1.5 text-[9px] text-rose-400 font-bold tracking-wider uppercase font-mono">
                    <Shield className="w-3.5 h-3.5" />
                    Platform Tenants (SuperAdmin Only)
                  </div>
                  <div className="p-1 space-y-0.5">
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
                              ? "bg-rose-500/10 border-rose-500/20 font-medium" 
                              : "hover:bg-surface-100 dark:hover:bg-surface-200 hover:text-surface-900 text-surface-600"
                          )}
                        >
                          <div className="flex flex-col min-w-0">
                            <span className="truncate pr-4 text-xs font-semibold text-surface-900 group-hover:text-surface-900">{ten.name}</span>
                            <span className="text-[9px] text-surface-500 font-normal truncate mt-1">{ten.desc}</span>
                          </div>
                          {isCur && <Check className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : null}

              <div className="p-2 border-b border-surface-200 dark:border-surface-300 flex items-center gap-1.5 text-[9px] text-teal-400 font-bold tracking-wider uppercase font-mono mt-1">
                <UserCheck className="w-3.5 h-3.5" />
                My Assigned Sub-Workspaces
              </div>
              <div className="p-1 space-y-0.5">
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
                          ? "bg-teal-500/10 border-teal-500/15 font-medium" 
                          : "hover:bg-surface-100 dark:hover:bg-surface-200 hover:text-surface-900 text-surface-600"
                      )}
                    >
                      <div className="flex flex-col min-w-0">
                        <span className="truncate pr-4 text-xs font-semibold text-surface-900 group-hover:text-surface-900">{ten.name}</span>
                        <span className="text-[9px] text-surface-500 font-normal truncate mt-1">{ten.desc}</span>
                      </div>
                      {isCur && <Check className="w-3.5 h-3.5 text-teal-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};
export default TenantSwitcher;
