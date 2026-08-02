import React, { useState, useEffect } from 'react';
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
      } catch (err) {
        console.warn('[TenantSwitcher] Failed to load list of workspace tenants from database.', err);
      }
    }
    if (user) {
      fetchAllTenants();
    }
    return () => { isMounted = false; };
  }, [user]);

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
    } catch (err) {
      console.error('[TenantSwitcher] Switching sequence encountered an error:', err);
    } finally {
      setIsSwitching(null);
    }
  };

  if (isCollapsed) {
    return (
      <div className="flex items-center justify-center p-1">
        <div 
          onClick={() => setIsOpen(!isOpen)}
          className="w-10 h-10 rounded-xl bg-slate-900 border border-slate-800 text-teal-400 flex items-center justify-center cursor-pointer hover:bg-slate-800 hover:border-slate-700 transition-all shadow-md" 
          title={activeTenant.name}
        >
          {isSwitching ? <Loader2 className="w-4 h-4 animate-spin text-emerald-400" /> : <Building2 className="w-5 h-5 text-teal-400" />}
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full px-1">
      <div className="flex flex-col gap-1 mb-1 px-1">
        <label className="text-[10px] uppercase font-bold tracking-widest text-slate-500 block font-mono">
          Municipal Boundary
        </label>
      </div>

      <button
        onClick={() => setIsOpen(!isOpen)}
        disabled={isSwitching !== null}
        className={cn(
          "w-full flex items-center justify-between gap-2.5 px-3 py-3 rounded-xl border bg-slate-950/80 border-slate-800 text-left text-xs text-slate-200 hover:bg-slate-900 hover:border-slate-700 active:scale-[0.98] transition-all cursor-pointer group shadow-sm",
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
            <span className="font-bold truncate text-slate-200 group-hover:text-white transition-colors text-xs leading-tight">
              {activeTenant.name}
            </span>
            <span className="text-[9px] text-slate-400 font-mono truncate leading-none mt-1 uppercase tracking-wider">
              {isSuperAdmin ? 'Global Root Control' : `ID: ${activeTenant.id.substring(0, 15)}`}
            </span>
          </div>
        </div>
        <ChevronDown className={cn("w-4 h-4 text-slate-400 group-hover:text-slate-200 transition-transform shrink-0", isOpen ? "rotate-180" : "")} />
      </button>

      <AnimatePresence>
        {isOpen && (
          <>
            {/* Click backdrop */}
            <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />

            {/* Dropdown Card */}
            <motion.div
              initial={{ opacity: 0, y: 4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ duration: 0.12 }}
              className="absolute left-0 right-0 bottom-full mb-2 bg-slate-950 border border-slate-800 rounded-xl shadow-[0_4px_30px_rgba(0,0,0,0.85)] z-50 overflow-hidden p-1 max-h-72 overflow-y-auto"
            >
              {/* Dynamic Categories */}
              {isSuperAdmin && fetchedTenants.length > 0 ? (
                <>
                  <div className="p-2 border-b border-slate-900 flex items-center gap-1.5 text-[9px] text-rose-400 font-bold tracking-wider uppercase font-mono">
                    <Shield className="w-3.5 h-3.5" />
                    Platform Tenants (SuperAdmin Only)
                  </div>
                  <div className="p-1 space-y-0.5">
                    {platformTenants.map((ten) => {
                      const isCur = ten.id === activeTenantId;
                      return (
                        <button
                          key={ten.id}
                          onClick={() => handleSwitchTenant(ten.id, ten.name)}
                          className={cn(
                            "w-full flex items-center justify-between text-left px-2.5 py-2.5 rounded-lg text-xs leading-none transition-colors border border-transparent cursor-pointer relative group",
                            isCur 
                              ? "bg-rose-500/10 border-rose-500/20 text-white font-medium" 
                              : "hover:bg-slate-900 hover:text-white text-slate-400"
                          )}
                        >
                          <div className="flex flex-col min-w-0">
                            <span className="truncate pr-4 text-xs font-semibold text-slate-200 group-hover:text-white">{ten.name}</span>
                            <span className="text-[9px] text-slate-500 font-normal truncate mt-1">{ten.desc}</span>
                          </div>
                          {isCur && <Check className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : null}

              <div className="p-2 border-b border-slate-900 flex items-center gap-1.5 text-[9px] text-teal-400 font-bold tracking-wider uppercase font-mono mt-1">
                <UserCheck className="w-3.5 h-3.5" />
                My Assigned Sub-Workspaces
              </div>
              <div className="p-1 space-y-0.5">
                {myTenants.map((ten) => {
                  const isCur = ten.id === activeTenantId;
                  return (
                    <button
                      key={ten.id}
                      onClick={() => handleSwitchTenant(ten.id, ten.name)}
                      className={cn(
                        "w-full flex items-center justify-between text-left px-2.5 py-2.5 rounded-lg text-xs leading-none transition-colors border border-transparent cursor-pointer relative group",
                        isCur 
                          ? "bg-teal-500/10 border-teal-500/15 text-white font-medium" 
                          : "hover:bg-slate-900 hover:text-white text-slate-400"
                      )}
                    >
                      <div className="flex flex-col min-w-0">
                        <span className="truncate pr-4 text-xs font-semibold text-slate-200 group-hover:text-white">{ten.name}</span>
                        <span className="text-[9px] text-slate-500 font-normal truncate mt-1">{ten.desc}</span>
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
