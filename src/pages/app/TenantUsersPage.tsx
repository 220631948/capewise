/**
 * ============================================================
 * FILE: src/pages/app/TenantUsersPage.tsx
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
 * FILE: src/pages/app/TenantUsersPage.tsx
 * PURPOSE:
 *   Tenant team directory with search and role filtering. Lists users within
 *   the current tenant (or globally for super admin), supports impersonation,
 *   member removal, and tenant data seeding.
 *
 * RESPONSIBILITIES:
 *   - Load and display tenant (or super-admin global) user list
 *   - Search/filter users by name, email, uid, and role
 *   - Trigger impersonation sessions into the map workspace
 *   - Remove members (owner/admin gated) and seed tenant data
 *
 * ARCHITECTURE ROLE:
 *   Route-level tenant workspace page; uses the tenancy library and RBACGuard.
 *
 * KEY ELEMENTS:
 *   - TenantUsersPage component (named export)
 *   - loadData user/tenant loader
 *   - handleImpersonateClick / handleRemoveUser / handleSeed
 *   - filteredUsers search derivation
 *
 * DEPENDENCIES:
 *   - @/lib/tenancy (getTenantUsers, getTenant, removeMemberFromTenant)
 *   - @/utils/seedTenancy (seedTenantData)
 *   - @/contexts/useProfile, ImpersonationContext
 *   - @/components/auth/RBACGuard
 *   - @/components/ui/Button
 *   - lucide-react icons; react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     profile role/tenantId; Firestore users via tenancy lib
 *   Output:
 *     Team directory UI; impersonation; member removal; seeding
 *
 * CHANGE NOTES:
 *   - Uses confirm()/alert() for removal and seeding feedback (existing behavior)
 *
 * AI AGENT NOTES:
 *   - Super admin path calls getTenantUsers(null) for global view
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useProfile } from '@/contexts/useProfile';
import { useImpersonation } from '@/contexts/ImpersonationContext';
import { getTenantUsers, getTenant, removeMemberFromTenant } from '@/lib/tenancy';
import { 
  Shield, 
  CheckCircle2, 
  Database, 
  Edit2, 
  Trash2, 
  Key, 
  Search, 
  Filter, 
  UserCheck, 
  UserPlus,
  Compass
} from 'lucide-react';
import { seedTenantData } from '@/utils/seedTenancy';
import { Button } from '@/components/ui/Button';
import { RBACGuard } from '@/components/auth/RBACGuard';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/useToast';

export const TenantUsersPage: React.FC = () => {
  const navigate = useNavigate();
  const { profile, isSuperAdmin, isTenantAdmin } = useProfile();
  const { impersonateUser } = useImpersonation();
  const [users, setUsers] = useState<any[]>([]);
  const [tenant, setTenant] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [impersonatingUid, setImpersonatingUid] = useState<string | null>(null);
  const { toast } = useToast();
  const [userToRemove, setUserToRemove] = useState<any | null>(null);

  // UX Search and Filtering State (Miller's Law / Hick's Law)
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState('all');

  const canManage = isSuperAdmin || isTenantAdmin || profile?.role === 'owner' || profile?.role === 'admin';

  const handleImpersonateClick = async (targetUid: string) => {
    if (!profile) return;
    setImpersonatingUid(targetUid);
    try {
      await impersonateUser(targetUid);
      navigate('/app/map'); 
    } catch (err: any) {
      toast({
        title: "Impersonation Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setImpersonatingUid(null);
    }
  };

  const handleRemoveUser = (user: any) => {
    setUserToRemove(user);
  };

  const handleRemoveUserConfirm = async () => {
    if (!profile?.tenantId || !userToRemove || (profile?.role !== 'owner' && profile?.role !== 'admin')) return;

    try {
      await removeMemberFromTenant(profile.tenantId, userToRemove.uid);
      const u = await getTenantUsers(profile.tenantId);
      setUsers(u);
      toast({
        title: "User Removed",
        description: `Successfully removed ${userToRemove.fullName || 'user'} from the organization.`,
        variant: "success",
      });
    } catch (err: any) {
      toast({
        title: "Removal Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setUserToRemove(null);
    }
  };

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await seedTenantData();
      toast({
        title: "Seeding Completed",
        description: "Tenant seeding completed. Refreshing workspace data...",
        variant: "success",
      });
      setTimeout(() => {
        window.location.reload();
      }, 1500);
    } catch (err: any) {
      toast({
        title: "Seeding Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setSeeding(false);
    }
  };

  useEffect(() => {
    async function loadData() {
      if (profile?.role === 'superadmin') {
         const u = await getTenantUsers(null);
         setTenant({ name: "SuperAdmin Global View" });
         setUsers(u);
      } else if (profile?.tenantId) {
        const [t, u] = await Promise.all([
          getTenant(profile.tenantId),
          getTenantUsers(profile.tenantId)
        ]);
        setTenant(t);
        setUsers(u);
      }
      setLoading(false);
    }
    loadData();
  }, [profile]);

  // Handle Search and Filter transformations
  const filteredUsers = users.filter(user => {
    const matchesSearch = 
      (user.fullName || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (user.email || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (user.uid || '').toLowerCase().includes(searchQuery.toLowerCase());
    
    const matchesRole = 
      selectedRoleFilter === 'all' || 
      (user.role || '').toLowerCase() === selectedRoleFilter.toLowerCase();

    return matchesSearch && matchesRole;
  });

  if (loading) {
    return (
      <div id="tenant-users-loading" className="p-8 max-w-5xl mx-auto flex flex-col items-center justify-center py-24 space-y-4">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-600"></div>
        <p className="text-sm font-mono text-surface-500 uppercase tracking-widest animate-pulse">Loading Workspace Team Directory...</p>
      </div>
    );
  }

  return (
    <div id="tenant-users-container" className="p-8 max-w-5xl mx-auto space-y-8 font-sans">
      {/* Top Header Panel Section */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 border-b border-surface-100 pb-6">
        <div className="space-y-1">
          <h1 className="text-3xl font-extrabold text-surface-900 tracking-tight font-display flex items-center gap-2">
            <UserCheck className="w-8 h-8 text-primary-600" />
            Team Directory
          </h1>
          <p className="text-surface-500 text-sm">
            Configure access credentials, roles, and administrative bypasses for <strong className="text-surface-700">{tenant?.name || 'your organization'}</strong>.
          </p>
          <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-100 text-surface-800 text-xs border border-surface-200">
            <span className="font-semibold">Current Session Active Role:</span>
            <span className="font-mono bg-surface-50 px-1.5 py-0.5 rounded border border-surface-300 font-bold uppercase text-[10px] text-primary-700">
              {profile?.role || 'user'}
            </span>
            {isSuperAdmin && <span className="text-[10px] bg-red-100 text-red-800 px-1 border border-red-200 rounded uppercase font-extrabold ml-1">Admin Override</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          {canManage && (
            <Button 
              size="lg" 
              onClick={() => navigate('/app/team/invite')}
              className="bg-primary-600 hover:bg-primary-700 text-white shadow-md text-sm font-bold min-h-[44px] px-5 rounded-xl cursor-pointer flex items-center gap-2"
            >
              <UserPlus className="w-4 h-4" /> 
              Invite Member
            </Button>
          )}
          {isSuperAdmin && (
            <Button 
              variant="outline" 
              size="lg" 
              className="text-xs font-bold border-primary-200 text-primary-600 hover:bg-primary-50 min-h-[44px]"
              onClick={handleSeed}
              disabled={seeding}
            >
              <Database className="w-4 h-4 mr-2" /> {seeding ? 'Seeding...' : 'Seed Sample Org'}
            </Button>
          )}
        </div>
      </div>

      {/* Grid containing Filters and Search Controls (Jakob's Law & Miller's Law) */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        
        {/* Left Side: Filter Rails */}
        <div className="md:col-span-1 space-y-4">
          <div className="bg-surface-50 p-5 rounded-2xl border border-surface-200 shadow-sm space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-widest text-surface-400 flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5" />
              Role Segregation
            </h2>
            <div className="flex flex-col gap-1">
              {[
                { id: 'all', label: 'All Teammates', count: users.length },
                { id: 'owner', label: 'Owners', count: users.filter(u => u.role === 'owner').length },
                { id: 'admin', label: 'Admins', count: users.filter(u => u.role === 'admin' || u.role === 'tenant_admin').length },
                { id: 'analyst', label: 'Analysts', count: users.filter(u => u.role === 'analyst').length },
                { id: 'viewer', label: 'Viewers', count: users.filter(u => u.role === 'viewer').length },
              ].map(item => (
                <button
                  key={item.id}
                  onClick={() => setSelectedRoleFilter(item.id)}
                  className={cn(
                    "w-full text-left px-3 py-2 rounded-lg text-xs font-semibold flex justify-between items-center transition-all cursor-pointer",
                    selectedRoleFilter === item.id 
                      ? "bg-primary-50 text-primary-700 font-bold" 
                      : "text-surface-600 hover:bg-surface-50 hover:text-surface-900"
                  )}
                >
                  <span>{item.label}</span>
                  <span className={cn(
                    "px-2 py-0.5 rounded-full text-[10px] font-mono",
                    selectedRoleFilter === item.id ? "bg-primary-200 text-primary-800" : "bg-surface-100 text-surface-500"
                  )}>
                    {item.count}
                  </span>
                </button>
              ))}
            </div>
          </div>
          
          <div className="bg-gradient-to-br from-primary-900 to-surface-900 text-white p-5 rounded-2xl shadow-md space-y-3">
            <Compass className="w-6 h-6 text-primary-300" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-primary-200">Regulatory Security</h3>
            <p className="text-[11px] text-primary-100 leading-relaxed">
              Every member assigned to this spatial boundary must undergo validation check-ups. Use direct credentials impersonation only with active audit protocols.
            </p>
          </div>
        </div>

        {/* Right Side: Search and List Database */}
        <div className="md:col-span-3 space-y-4">
          
          {/* Action search control */}
          <div className="relative">
            <label htmlFor="team-directory-search-input" className="sr-only">Search by full name, email alias, or user UID</label>
            <Search className="w-4 h-4 text-surface-400 absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              id="team-directory-search-input"
              name="teamDirectorySearch"
              type="text"
              placeholder="Search by full name, email alias, or user UID..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              aria-label="Search by full name, email alias, or user UID"
              className="w-full pl-10 pr-4 py-3 rounded-xl bg-surface-50 border border-surface-200 text-sm outline-0 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 placeholder-surface-400 transition-all shadow-xs"
            />
          </div>

          {/* Members Table */}
          <div className="bg-surface-50 rounded-2xl border border-surface-200 overflow-hidden shadow-sm">
            <div className="px-6 py-4 bg-surface-50 border-b border-surface-200 flex flex-col sm:flex-row gap-2 justify-between items-start sm:items-center">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-widest text-surface-500">
                  Interactive Records ({filteredUsers.length} listed)
                </h2>
              </div>
              {(profile?.role === 'owner' || profile?.role === 'admin') && (
                <button 
                  onClick={() => navigate('/app/roles')}
                  className="text-xs font-bold tracking-tight text-primary-600 hover:text-primary-700 cursor-pointer flex items-center gap-1 bg-transparent border-0 outline-0"
                >
                  <Shield className="w-3.5 h-3.5" /> Define Roles & Access Models
                </button>
              )}
            </div>
            
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-surface-200 text-2xs uppercase tracking-wider text-surface-400 bg-surface-50 font-mono font-bold">
                    <th className="px-6 py-3.5">System Identifiers & Profile</th>
                    <th className="px-6 py-3.5">Security Role</th>
                    <th className="px-6 py-3.5">Access State</th>
                    <th className="px-6 py-3.5 text-right">Activity Period</th>
                    <th className="px-6 py-3.5 text-right">Database Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-surface-400 text-sm">
                        No team members matching filter query. Create or invite users above.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map(u => (
                      <tr key={u.uid} className="hover:bg-surface-50 transition-colors">
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-primary-100 flex items-center justify-center text-primary-700 font-bold text-xs uppercase shrink-0">
                              {u.fullName?.substring(0, 2) || u.email?.substring(0, 2) || u.uid.substring(0, 2)}
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-surface-900 truncate">{u.fullName || 'Unnamed Analyst'}</div>
                              <div className="text-[10px] text-surface-400 font-mono truncate">{u.email || u.uid}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-1.5">
                            <Shield className="w-3 h-3 text-surface-400 shrink-0" />
                            <span className={cn(
                              "text-[9px] font-extrabold uppercase tracking-widest px-2 py-0.5 rounded border-sm",
                              u.role === 'owner' ? "bg-rose-50 text-rose-600 border-rose-100" :
                              u.role === 'admin' || u.role === 'tenant_admin' ? "bg-primary-50 text-primary-600 border-primary-100" :
                              u.role === 'analyst' ? "bg-cyan-50 text-cyan-600 border-cyan-100" :
                              "bg-emerald-50 text-emerald-600 border-emerald-100"
                            )}>
                              {u.role || 'viewer'}
                            </span>
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-bold">
                            <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" /> Active
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right text-xs text-surface-400 font-mono">
                          {u.createdAt?.toDate?.()?.toLocaleDateString() || 'N/A'}
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <RBACGuard allowedRoles={['super_admin', 'tenant_admin']} fallback={
                              <span className="text-surface-400 text-xs italic font-medium">Read Only</span>
                            }>
                              {u.uid !== profile?.uid && (
                                <button 
                                  onClick={() => handleImpersonateClick(u.uid)}
                                  disabled={impersonatingUid === u.uid}
                                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 hover:text-amber-800 border border-amber-500/20 text-[10px] font-bold cursor-pointer transition-all h-8 select-none"
                                  title="Gain safe administrative viewport bypass"
                                >
                                  <Key className="h-3 w-3" />
                                  <span>Login As</span>
                                </button>
                              )}
                              {u.uid !== profile?.uid && (
                                <button 
                                  onClick={() => navigate('/app/team/' + u.uid + '/edit')}
                                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-primary-50 hover:bg-primary-100 text-primary-700 hover:text-primary-800 border border-primary-200 text-[10px] font-bold cursor-pointer transition-all h-8 select-none"
                                >
                                  <Edit2 className="h-3 w-3" />
                                  <span>Edit</span>
                                </button>
                              )}
                              {u.uid !== profile?.uid && (
                                <button 
                                  onClick={() => handleRemoveUser(u)}
                                  className="flex items-center gap-0.5 px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 hover:text-rose-700 border border-rose-200 text-[10px] font-bold cursor-pointer transition-all h-8 select-none"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>Delete</span>
                                </button>
                              )}
                            </RBACGuard>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

        </div>
      </div>
      <ConfirmDialog
        open={!!userToRemove}
        onOpenChange={(o) => !o && setUserToRemove(null)}
        onConfirm={handleRemoveUserConfirm}
        title="Remove Team Member"
        description={`Are you sure you want to remove ${userToRemove?.fullName || userToRemove?.email || 'this user'} from the organization?`}
        confirmText="Remove"
        variant="destructive"
      />
    </div>
  );
};
