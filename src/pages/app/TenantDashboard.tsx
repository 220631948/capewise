/**
 * ============================================================
 * FILE: src/pages/app/TenantDashboard.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's pages layer, contributing to overall system architecture.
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
 * FILE: src/pages/app/TenantDashboard.tsx
 * PURPOSE:
 *   Tenant workspace administration dashboard. Summarizes organization
 *   staff, GIS assets, and pipelines, lists team members with impersonation
 *   and search, and provides user creation for tenant admins/super admins.
 *
 * RESPONSIBILITIES:
 *   - Load team members from Firestore scoped by tenantId
 *   - Render workspace stat cards and audit trail
 *   - Support impersonating tenant users into the map workspace
 *   - Create users via CreateUserModal (role gated)
 *
 * ARCHITECTURE ROLE:
 *   Tenant admin landing page in the /app section; reads user_profiles
 *   scoped to the current tenant.
 *
 * KEY ELEMENTS:
 *   - TenantDashboard component (named export)
 *   - loadData Firestore member loader
 *   - handleImpersonateUser flow
 *   - AuditTrail and CreateUserModal composition
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (db), firebase/firestore (collection, query, where, getDocs)
 *   - @/contexts/useProfile, ImpersonationContext
 *   - @/components/audit/AuditTrail, @/components/admin/CreateUserModal
 *   - lucide-react icons; react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     profile.tenantId; Firestore user_profiles query
 *   Output:
 *     Team directory UI; impersonation sessions; user creation
 *
 * CHANGE NOTES:
 *   - Some stat values are hardcoded fallbacks
 *   - Uses alert() for error feedback in places (existing behavior)
 *
 * AI AGENT NOTES:
 *   - memberCount derives from Firestore query results
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useProfile } from '@/contexts/useProfile';
import { useImpersonation } from '@/contexts/ImpersonationContext';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { Building2, Users, FolderKanban, Activity, LogIn, Search, RefreshCw, Key, UserPlus } from 'lucide-react';
import { AuditTrail } from '@/components/audit/AuditTrail';
import { CreateUserModal } from '@/components/admin/CreateUserModal';
import { useToast } from '@/components/ui/useToast';

export const TenantDashboard: React.FC = () => {
  const navigate = useNavigate();
  const { profile, isSuperAdmin } = useProfile();
  const { impersonateUser, isImpersonating } = useImpersonation();
  const { toast } = useToast();
  const [users, setUsers] = useState<any[]>([]);
  const [stats, setStats] = useState({
    memberCount: 0,
    projectCount: 4,
    drawingsCount: 8,
    activeTasks: 12
  });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [impingUid, setImpingUid] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const loadData = async () => {
    if (!profile?.tenantId) return;
    setLoading(true);
    try {
      // Find team members
      const uRef = collection(db, 'user_profiles');
      const q = query(uRef, where('tenantId', '==', profile.tenantId));
      const snap = await getDocs(q);
      const items = snap.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      const uniqueItems = Array.from(new Map(items.map(item => [item.id, item])).values());
      setUsers(uniqueItems);
      setStats({
        memberCount: items.length || 0,
        projectCount: 6,
        drawingsCount: 14,
        activeTasks: 19
      });
    } catch (e: any) {
      console.warn("Failed to fetch tenant specifics from Firestore:", e);
      toast({
        title: "Load Error",
        description: `Error fetching tenant users: ${e.message}`,
        variant: "destructive"
      });
      setUsers([]);
      setStats({
        memberCount: 0,
        projectCount: 0,
        drawingsCount: 0,
        activeTasks: 0
      });
    } finally {
      setLoading(false);
    }
  };

  const handleImpersonateUser = async (targetUid: string, targetEmail: string) => {
    if (isImpersonating) {
      toast({
        title: "Impersonation Blocked",
        description: "You are already impersonating a user. Please stop current impersonation session first.",
        variant: "warning"
      });
      return;
    }
    setImpingUid(targetUid);
    try {
      await impersonateUser(targetUid);
      // Switch to General map View to browse on behalf of the user
      navigate('/app/map');
    } catch (err: any) {
      toast({
        title: "Impersonation Error",
        description: "Could not start impersonation session: " + err.message,
        variant: "destructive"
      });
    } finally {
      setImpingUid(null);
    }
  };

  useEffect(() => {
    loadData();
  }, [profile]);

  const filteredTeam = users.filter(u =>
    u.fullName?.toLowerCase().includes(search.toLowerCase()) ||
    u.email?.toLowerCase().includes(search.toLowerCase()) ||
    u.role?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div id="tenant-dashboard-container" className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-white font-display flex items-center gap-2">
            <Building2 className="w-6 h-6 text-emerald-600 dark:text-emerald-500 shrink-0" />
            Workspace Administration — {profile?.tenantId || 'City of Cape Town Portal'}
          </h1>
          <p className="text-surface-500 text-xs mt-1">
            Overview of organization staff, GIS assets, work pipelines, and local permissions controls.
          </p>
        </div>

        <div className="flex gap-2">
          {profile?.role === 'tenant_admin' || isSuperAdmin ? (
             <button
              onClick={() => setShowCreateModal(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 border border-emerald-700 text-[11px] font-bold tracking-wide uppercase text-white hover:bg-emerald-500 hover:text-white cursor-pointer transition-colors shadow-sm"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Create User</span>
            </button>
          ) : null}
          <button
            onClick={loadData}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-xs font-semibold text-surface-700 dark:text-surface-300 hover:text-surface-900 dark:hover:text-white cursor-pointer transition-colors shadow-xs"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync Workspace</span>
          </button>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Workspace Team', value: stats.memberCount, icon: Users, desc: 'Registered active analysts', color: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-100 dark:border-emerald-500/20' },
          { label: 'Active Projects', value: stats.projectCount, icon: FolderKanban, desc: 'Pipeline dealboards active', color: 'text-cyan-600 dark:text-cyan-400 bg-cyan-50 dark:bg-cyan-500/10 border-cyan-100 dark:border-cyan-500/20' },
          { label: 'Drawings & Parcels', value: stats.drawingsCount, icon: Activity, desc: 'Layer annotations created', color: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border-amber-100 dark:border-amber-500/20' },
          { label: 'Active Tasks & Checklists', value: stats.activeTasks, icon: Key, desc: 'System checklists pending', color: 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 border-rose-100 dark:border-rose-500/20' },
        ].map((item, index) => (
          <div
            key={item.label}
            className="p-5 rounded-xl bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-900 flex items-center justify-between gap-4 shadow-sm"
          >
            <div className="space-y-1.5 min-w-0">
              <span className="text-[10px] font-mono uppercase tracking-wider text-surface-500 block">
                {item.label}
              </span>
              <span className="text-2xl font-bold text-surface-900 dark:text-white tracking-tight">
                {item.value}
              </span>
              <span className="text-[10px] text-surface-400 dark:text-surface-500 block truncate">
                {item.desc}
              </span>
            </div>
            <div className={`p-3 rounded-lg border ${item.color} shrink-0`}>
              <item.icon className="w-5 h-5" />
            </div>
          </div>
        ))}
      </div>

      {/* Team Impersonation Portal */}
      <div className="p-5 rounded-xl bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-900 shadow-md space-y-4">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-surface-200 dark:border-surface-900">
          <div>
            <h2 className="font-semibold text-surface-900 dark:text-white text-sm">Workspace Team Impersonation Portal</h2>
            <p className="text-surface-500 text-[11px] mt-0.5">
              Impersonate workspace users to browse or audit drawing datasets and checklists.
            </p>
          </div>

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-50 dark:bg-surface-900 w-full sm:max-w-xs border border-surface-200 dark:border-surface-800 focus-within:border-emerald-500 transition-all shadow-xs">
            <label htmlFor="tenant-team-search-input" className="sr-only">Search team members</label>
            <Search className="w-3.5 h-3.5 text-surface-400 dark:text-surface-500 shrink-0" />
            <input
              id="tenant-team-search-input"
              name="tenantTeamSearch"
              type="text"
              placeholder="Search team..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              aria-label="Search team members"
              className="bg-transparent border-0 text-surface-900 dark:text-white outline-none placeholder-surface-400 dark:placeholder-surface-600 text-xs w-full"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-surface-700 dark:text-surface-400">
            <thead className="bg-surface-50 dark:bg-surface-900/40 text-[10px] font-mono text-surface-500 uppercase tracking-wider border-b border-surface-100 dark:border-surface-900">
              <tr>
                <th className="py-2.5 px-3">Team Member Details</th>
                <th className="py-2.5 px-3">Primary Email</th>
                <th className="py-2.5 px-3">Organizational Role</th>
                <th className="py-2.5 px-3 text-right">Audit Workspace Session</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-900">
              {loading ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-surface-400">
                    Sourcing team list...
                  </td>
                </tr>
              ) : filteredTeam.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-surface-400">
                    No matching members.
                  </td>
                </tr>
              ) : (
                filteredTeam.map((user, index) => {
                  const isSelf = user.id === profile?.uid;
                  return (
                    <tr key={`${user.id || user.uid}-${index}`} className="hover:bg-surface-50 dark:hover:bg-surface-900/10 transition-colors">
                      <td className="py-3 px-3 font-semibold text-surface-900 dark:text-white">
                        {user.fullName || 'Workspace Analyst'}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-surface-600 dark:text-surface-300">
                        {user.email}
                      </td>
                      <td className="py-3 px-3">
                        <span className={`px-2 py-0.5 rounded text-[8px] font-bold font-mono tracking-wide border ${
                          user.role === 'tenant_admin'
                            ? "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-100 dark:border-emerald-500/20"
                            : "bg-cyan-50 dark:bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border-cyan-100 dark:border-cyan-500/20"
                        }`}>
                          {user.role?.toUpperCase()}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        {isSelf ? (
                          <span className="text-[10px] text-surface-400 dark:text-surface-500">You (Owner)</span>
                        ) : (
                          <button
                            onClick={() => handleImpersonateUser(user.id, user.email)}
                            disabled={impingUid === user.id}
                            className="inline-flex items-center gap-1 px-3 py-1 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 hover:text-emerald-600 dark:hover:text-emerald-400 hover:border-emerald-200 dark:hover:border-emerald-800 text-[10px] font-bold text-surface-700 dark:text-surface-300 rounded-md cursor-pointer transition-all disabled:opacity-45 shadow-xs"
                          >
                            <LogIn className="w-3 h-3 shrink-0" />
                            <span>{impingUid === user.id ? 'Starting...' : 'Impersonate Profile'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Trail */}
      <AuditTrail />

      {showCreateModal && (
        <CreateUserModal
          onClose={() => setShowCreateModal(false)}
          onSuccess={() => {
            toast({
              title: "User Created",
              description: "User successfully created and initialized.",
              variant: "success"
            });
            loadData();
          }}
          fixedTenantId={isSuperAdmin ? undefined : profile?.tenantId}
          isSuperAdmin={isSuperAdmin}
        />
      )}
    </div>
  );
};
