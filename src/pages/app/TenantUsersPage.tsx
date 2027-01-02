/**
 * ============================================================
 * FILE: src/pages/app/TenantUsersPage.tsx
 * PURPOSE:
 *   Tenant team directory with search and role filtering. Lists users within
 *   the current tenant (or globally for super admin), supports impersonation
 *   and member removal.
 *
 * RESPONSIBILITIES:
 *   - Load and display tenant (or super-admin global) user list
 *   - Search/filter users by name, email, uid, and role
 *   - Trigger impersonation sessions into the map workspace
 *   - Remove members (owner/admin gated)
 *
 * ARCHITECTURE ROLE:
 *   Route-level tenant workspace page; uses the tenancy library and RBACGuard.
 *
 * KEY ELEMENTS:
 *   - TenantUsersPage component (named export)
 *   - loadData user/tenant loader
 *   - handleImpersonateClick / handleRemoveUser
 *   - filteredUsers search derivation
 *
 * DEPENDENCIES:
 *   - @/lib/tenancy (getTenantUsers, getTenant, removeMemberFromTenant)
 *   - @/contexts/useProfile, ImpersonationContext
 *   - @/components/auth/RBACGuard
 *   - @/components/ui/Button
 *   - lucide-react icons; react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     profile role/tenantId; Firestore users via tenancy lib
 *   Output:
 *     Team directory UI; impersonation; member removal
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Gated member role Edit action behind canManageTeamMembers
 *     (matching the server-mediated PATCH /api/tenants/members/:uid/role API),
 *     hiding Edit on super_admin rows for non-super-admins while keeping
 *     Delete and global directory view restricted to super_admin.
 *   - 2026-12-31: Added try/catch/finally error handling with InlineAlert and Retry
 *     button on initial directory load, and displayed customRoleName when assigned.
 *   - 2026-12-28: Aligned /app/roles link with canManageTeamMembers (matching
 *     TenantRolesPage and firestore.rules), gated client member edit/removal
 *     controls behind canManageRoles (super_admin only) to match firestore.rules
 *     /users/{uid} rules, and added an inline read-only notice for tenant_admin.
 *   - Removal feedback via ConfirmDialog + useToast (no native confirm()/alert()).
 *   - 2026-09-04 UI/UX: users table gains caption/scope/tabular-nums; invalid
 *     text-2xs thead fixed to 11px.
 *   - 2026-09-27: removed the 'Seed Sample Org' button, handleSeed, and the
 *     seedTenantData helper - backend POST /api/seed was deleted for security
 *     (unauthenticated password minting) and no compatible replacement route
 *     exists (the ALLOW_DEV_SEED bootstrap only seeds an empty database).
 *   - 2026-11-29 ADM-011: tier badge + contact email render ONLY when the
 *     Firestore tenant document actually carries them. No fallback, no
 *     placeholder, no "TBD" - synthesising a tier value is the fabrication class
 *     ADM-002b exists to kill and the fields are absent-by-default on existing
 *     tenant documents.
 *   - 2026-11-29 token sweep case 1: the Admin Override chip moved from
 *     red-100/red-800/red-200 off-palette colours to state-error/10,
 *     state-error and state-error/20, matching the sanctioned chip pattern at
 *     SpatialDiagnosticsOverlay.tsx:499. Verified 4.99:1 light / 6.35:1 dark.
 *
 * AI AGENT NOTES:
 *   - Super admin path calls getTenantUsers(null) for global view
 * ============================================================
 */
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router';
import { useProfile } from '@/contexts/useProfile';
import { useImpersonation } from '@/contexts/ImpersonationContext';
import { ViewAsJustificationDialog } from '@/components/admin/ViewAsJustificationDialog';
import { getTenantUsers, getTenant, removeMemberFromTenant, type Tenant } from '@/lib/tenancy';
import { toFirestoreDate } from '@/lib/firestoreUtils';
import { formatRoleLabel } from '@/utils/displayCopy';
import { 
  Shield, 
  CheckCircle2, 
  Edit2, 
  Trash2, 
  Key, 
  Search, 
  Filter, 
  UserCheck, 
  UserPlus,
  Compass
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PageLoadingState } from '@/components/ui/PageLoadingState';
import { ActionItemContext } from '@/components/ui/ActionItemContext';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { RBACGuard } from '@/components/auth/RBACGuard';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/useToast';
import { TenantInviteManager } from '@/components/admin/TenantInviteManager';
import { normalizeRole, roleBadgeTone, canManageTeamMembers, canManageRoles } from '@/lib/roles';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useActionLabelIds } from '@/hooks/useActionLabelIds';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';

export interface TenantUsersPageProps {
  loadTenant?: (tenantId: string) => Promise<Tenant | null>;
  loadUsers?: (tenantId?: string | null) => Promise<any[]>;
  removeMember?: (tenantId: string, userId: string) => Promise<void>;
}

export const TenantUsersPage: React.FC<TenantUsersPageProps> = ({
  loadTenant = getTenant,
  loadUsers = getTenantUsers,
  removeMember = removeMemberFromTenant,
}) => {
  useRouteMeta({ title: 'Team Directory — CapeWise GIS' });
  const navigate = useNavigate();
  const { profile, isSuperAdmin } = useProfile();
  const { impersonateUser, isImpersonating } = useImpersonation();
  const [users, setUsers] = useState<any[]>([]);
  const [tenant, setTenant] = useState<Partial<Tenant> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [impersonatingUid, setImpersonatingUid] = useState<string | null>(null);
  const [pendingViewAsTarget, setPendingViewAsTarget] = useState<{ uid: string; label: string } | null>(null);
  const { toast } = useToast();
  const userIds = useActionLabelIds('tenant-user');
  const [userToRemove, setUserToRemove] = useState<any | null>(null);
  const [isRemovingUser, setIsRemovingUser] = useState(false);
  const usersHeadingRef = useRef<HTMLHeadingElement | null>(null);

  // UX Search and Filtering State (Miller's Law / Hick's Law)
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState('all');

  const canManage = canManageTeamMembers(profile?.role);
  const canEditMemberRoles = canManageTeamMembers(profile?.role);
  const canRemoveMembers = canManageRoles(profile?.role);

  const handleImpersonateClick = (targetUid: string, targetLabel: string) => {
    if (!profile || isImpersonating) return;
    setPendingViewAsTarget({ uid: targetUid, label: targetLabel });
  };

  const confirmImpersonateClick = async (justification: string) => {
    if (!profile || !pendingViewAsTarget) return;
    const { uid: targetUid } = pendingViewAsTarget;
    setImpersonatingUid(targetUid);
    try {
      await impersonateUser(targetUid, justification);
      setPendingViewAsTarget(null);
      navigate('/app/map');
    } catch (err: unknown) {
      toast({
        title: "View-As Failed",
        description: err instanceof Error ? err.message : String(err),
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
    const targetTenantId = userToRemove?.tenantId || profile?.tenantId;
    if (!targetTenantId || !userToRemove || !canRemoveMembers || isRemovingUser) return;
    const target = userToRemove;
    setIsRemovingUser(true);
    try {
      await removeMember(targetTenantId, target.uid);
      const u = await loadUsers(canRemoveMembers ? null : profile?.tenantId);
      prepareUserDeleteFocus(target.uid);
      setUsers(u);
      toast({
        title: "User Removed",
        description: `Successfully removed ${target.fullName || 'user'} from the organization.`,
        variant: "success",
      });
    } catch (err: unknown) {
      toast({
        title: "Removal Failed",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    } finally {
      setIsRemovingUser(false);
      setUserToRemove(null);
    }
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      if (canManageRoles(profile?.role)) {
        const u = await loadUsers(null);
        setTenant({ name: "SuperAdmin Global View" } as Partial<Tenant>);
        setUsers(u);
      } else if (profile?.tenantId) {
        const [t, u] = await Promise.all([
          loadTenant(profile.tenantId),
          loadUsers(profile.tenantId),
        ]);
        setTenant(t);
        setUsers(u);
      }
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load workspace team directory.');
    } finally {
      setLoading(false);
    }
  }, [profile?.role, profile?.tenantId, loadTenant, loadUsers]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Handle Search and Filter transformations
  const filteredUsers = users.filter(user => {
    const matchesSearch = 
      (user.fullName || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (user.email || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (user.uid || '').toLowerCase().includes(searchQuery.toLowerCase());
    
    const matchesRole =
      selectedRoleFilter === 'all' ||
      normalizeRole(user.role) === selectedRoleFilter;

    return matchesSearch && matchesRole;
  });

  const removableUserIds = useMemo(
    () => filteredUsers.filter((u) => u.uid !== profile?.uid).map((u) => u.uid),
    [filteredUsers, profile?.uid],
  );
  const {
    registerItemRef: registerUserRef,
    prepareDeleteFocus: prepareUserDeleteFocus,
    onDialogCloseAutoFocus: handleUserDialogCloseAutoFocus,
  } = useListDeletionFocus<HTMLButtonElement>({
    itemKeys: removableUserIds,
    fallbackRef: usersHeadingRef,
  });

  if (loading) {
    return (
      <PageLoadingState
        id="tenant-users-loading"
        heading="Loading workspace team directory"
        message="Loading Workspace Team Directory..."
        className="p-8 max-w-5xl mx-auto py-24"
        contentClassName="space-y-4"
        spinnerClassName="h-10 w-10"
        messageClassName="text-sm font-mono text-surface-500 uppercase tracking-widest animate-pulse mt-0"
      />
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
          {/* ADM-011: tier + contact email render ONLY when the Firestore tenant
              document actually carries them. No fallback, no placeholder, no
              "TBD" - an invented value is the fabrication class ADM-002b exists
              to kill, and these fields are absent-by-default on existing docs. */}
          {(tenant?.tier || tenant?.contactEmail) && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-surface-600">
              {tenant?.tier && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full border border-surface-200 bg-surface-100 font-semibold uppercase tracking-wide text-[10px]">
                  {tenant.tier} tenant
                </span>
              )}
              {tenant?.contactEmail && (
                <span className="inline-flex items-center gap-1">
                  <span className="text-surface-500">Contact:</span>
                  <a
                    href={`mailto:${tenant.contactEmail}`}
                    className="text-primary-700 underline decoration-surface-300 underline-offset-2 hover:decoration-primary-500"
                  >
                    {tenant.contactEmail}
                  </a>
                </span>
              )}
            </div>
          )}
          <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-100 text-surface-800 text-xs border border-surface-200">
            <span className="font-semibold">Current Session Active Role:</span>
            <span className="font-mono bg-surface-50 px-1.5 py-0.5 rounded border border-surface-300 font-bold uppercase text-[10px] text-primary-700">
              {profile?.role || 'user'}
            </span>
            {isSuperAdmin && <span className="text-[10px] bg-state-error/10 text-state-error px-1 border border-state-error/20 rounded uppercase font-extrabold ml-1">Admin Override</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          {canManage && (
            <Button 
              size="lg" 
              onClick={() => {
                const el = document.getElementById('tenant-invite-manager');
                if (el) {
                  el.scrollIntoView({ behavior: 'smooth' });
                  const input = el.querySelector('input');
                  if (input) (input as HTMLElement).focus();
                }
              }}
              className="bg-primary-600 hover:bg-primary-700 text-white shadow-md text-sm font-bold min-h-[44px] px-5 rounded-xl cursor-pointer flex items-center gap-2"
            >
              <UserPlus className="w-4 h-4" /> 
              Invite Member
            </Button>
          )}
        </div>
      </div>

      {loadError && (
        <InlineAlert variant="error" title="Failed to load team directory" className="p-4 text-sm">
          <p>{loadError}</p>
          <div className="mt-2">
            <Button type="button" size="sm" variant="outline" onClick={loadData}>
              Retry
            </Button>
          </div>
        </InlineAlert>
      )}

      {/* Grid containing Filters and Search Controls (Jakob's Law & Miller's Law) */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        
        {/* Left Side: Filter Rails */}
        <div className="md:col-span-1 space-y-4">
          <div className="bg-surface-50 p-5 rounded-2xl border border-surface-200 shadow-sm space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-widest text-fg-secondary flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5" />
              Role Segregation
            </h2>
            <div className="flex flex-col gap-1">
              {[
                { id: 'all', label: 'All Teammates', count: users.length },
                { id: 'super_admin', label: 'Super Admins', count: users.filter(u => normalizeRole(u.role) === 'super_admin').length },
                { id: 'tenant_admin', label: 'Tenant Admins', count: users.filter(u => normalizeRole(u.role) === 'tenant_admin').length },
                { id: 'standard_user', label: 'Standard Users', count: users.filter(u => normalizeRole(u.role) === 'standard_user').length },
              ].map(item => (
                <button
                  key={item.id}
                  onClick={() => setSelectedRoleFilter(item.id)}
                  className={cn(
                    "w-full text-left px-3 py-2 rounded-lg text-xs font-semibold flex justify-between items-center transition-all cursor-pointer",
                    selectedRoleFilter === item.id 
                      ? "bg-primary-tint text-fg-primary-tint font-bold" 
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
          
          <div className="bg-primary-50 dark:bg-primary-950/40 border border-primary-200 dark:border-primary-800 text-fg-primary p-5 rounded-2xl shadow-sm space-y-3">
            <Compass className="w-6 h-6 text-primary-600 dark:text-primary-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-primary-700 dark:text-primary-300">Regulatory Security</h3>
            <p className="text-[11px] text-fg-secondary leading-relaxed">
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
              className="w-full pl-10 pr-4 py-3 rounded-xl bg-surface-50 border border-border-control text-sm outline-0 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 placeholder-surface-400 transition-all shadow-xs"
            />
          </div>

          {/* Members Table */}
          <div className="bg-surface-50 rounded-2xl border border-surface-200 overflow-hidden shadow-sm">
            <div className="px-6 py-4 bg-surface-50 border-b border-surface-200 flex flex-col sm:flex-row gap-2 justify-between items-start sm:items-center">
              <div>
                <h2
                  ref={usersHeadingRef}
                  tabIndex={-1}
                  className="text-xs font-bold uppercase tracking-widest text-surface-500 focus:outline-none"
                >
                  Interactive Records ({filteredUsers.length} listed)
                </h2>
              </div>
              {canManage && (
                <button 
                  type="button"
                  onClick={() => navigate('/app/roles')}
                  className="min-h-6 text-xs font-bold tracking-tight text-primary-600 hover:text-primary-700 cursor-pointer flex items-center gap-1 bg-transparent border-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 rounded"
                >
                  <Shield className="w-3.5 h-3.5" /> Define Roles & Access Models
                </button>
              )}
            </div>
            
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse tabular-nums">
                <caption className="sr-only">Tenant system users with security role, access state, activity period and database actions.</caption>
                <thead>
                  <tr className="border-b border-surface-200 text-[11px] uppercase tracking-wider text-fg-secondary bg-surface-50 font-mono font-bold">
                    <th scope="col" className="px-6 py-3.5">System Identifiers & Profile</th>
                    <th scope="col" className="px-6 py-3.5">Security Role</th>
                    <th scope="col" className="px-6 py-3.5">Access State</th>
                    <th scope="col" className="px-6 py-3.5 text-right">Activity Period</th>
                    <th scope="col" className="px-6 py-3.5 text-right">Database Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-fg-secondary text-sm">
                        No team members matching filter query. Create or invite users above.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map(u => {
                      const itemIds = userIds.forItem(u.uid);
                      const loginAsAction = itemIds.action('login-as');
                      const editAction = itemIds.action('edit');
                      const deleteAction = itemIds.action('delete');
                      const userLabel = u.fullName || u.email || u.uid;
                      return (
                      <tr key={u.uid} className="hover:bg-surface-50 transition-colors">
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-primary-tint-strong flex items-center justify-center text-fg-primary-tint font-bold text-xs uppercase shrink-0">
                              {u.fullName?.substring(0, 2) || u.email?.substring(0, 2) || u.uid.substring(0, 2)}
                            </div>
                            <div className="min-w-0">
                              <div id={itemIds.headingId} className="text-sm font-semibold text-surface-900 truncate">{u.fullName || 'Unnamed Analyst'}</div>
                              <div className="text-[10px] text-fg-secondary font-mono truncate">{u.email || u.uid}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-1.5">
                            <Shield className="w-3 h-3 text-surface-400 shrink-0" />
                            <span className={cn(
                              "text-[10px] font-bold tracking-wide px-2 py-0.5 rounded border-sm",
                              roleBadgeTone(u.role) === 'danger' ? "bg-state-error-bg text-state-error border-state-error-border" :
                              roleBadgeTone(u.role) === 'primary' ? "bg-primary-tint text-fg-primary-tint border-primary-tint" :
                              "bg-state-success-bg text-state-success border-state-success-border"
                            )}>
                              {u.customRoleName || formatRoleLabel(u.role)}
                            </span>
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-state-success-bg text-state-success text-caption font-bold">
                            <CheckCircle2 className="w-2.5 h-2.5 text-state-success" /> Active
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right text-xs text-fg-secondary font-mono">
                          {toFirestoreDate(u.createdAt)?.toLocaleDateString() ?? 'N/A'}
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <RBACGuard allowedRoles={['super_admin', 'tenant_admin']} fallback={
                              <span className="text-fg-secondary text-xs italic font-medium">Read Only</span>
                            }>
                              {u.uid !== profile?.uid && (
                                <button 
                                  onClick={() => handleImpersonateClick(u.uid, userLabel)}
                                  disabled={impersonatingUid === u.uid || isImpersonating}
                                  aria-labelledby={loginAsAction.labelledBy}
                                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-state-warning/10 hover:bg-state-warning/20 text-state-warning hover:text-state-warning border border-state-warning/20 text-[10px] font-bold cursor-pointer transition-all h-8 select-none disabled:opacity-40"
                                  title="Start read-only View-As session"
                                >
                                  <Key className="h-3 w-3" aria-hidden="true" />
                                  <span id={loginAsAction.labelId}>View As</span>
                                  <ActionItemContext itemName={userLabel} />
                                </button>
                              )}
                              {canEditMemberRoles &&
                                u.uid !== profile?.uid &&
                                (canRemoveMembers || normalizeRole(u.role) !== 'super_admin') && (
                                <button 
                                  type="button"
                                  onClick={() => navigate('/app/team/' + u.uid + '/edit')}
                                  disabled={isImpersonating}
                                  aria-labelledby={editAction.labelledBy}
                                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-primary-tint hover:bg-primary-tint-strong text-fg-primary-tint border border-primary-tint text-[10px] font-bold cursor-pointer transition-all h-8 select-none disabled:opacity-40"
                                >
                                  <Edit2 className="h-3 w-3" aria-hidden="true" />
                                  <span id={editAction.labelId}>Edit</span>
                                  <ActionItemContext itemName={userLabel} />
                                </button>
                              )}
                              {canRemoveMembers && u.uid !== profile?.uid && (
                                <button 
                                  ref={registerUserRef(u.uid)}
                                  type="button"
                                  onClick={() => handleRemoveUser(u)}
                                  disabled={isImpersonating}
                                  aria-labelledby={deleteAction.labelledBy}
                                  className="flex items-center gap-0.5 px-2 py-1.5 rounded-lg bg-state-error-bg hover:bg-state-error/15 text-state-error hover:text-state-error border border-state-error-border text-[10px] font-bold cursor-pointer transition-all h-8 select-none disabled:opacity-40"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span id={deleteAction.labelId}>Delete</span>
                                  <ActionItemContext itemName={userLabel} />
                                </button>
                              )}
                            </RBACGuard>
                          </div>
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

        </div>
      </div>

      {canManage && (
        <div className="pt-8 border-t border-surface-200">
          <TenantInviteManager />
        </div>
      )}
      <ConfirmDialog
        open={!!userToRemove}
        onOpenChange={(o) => !o && !isRemovingUser && setUserToRemove(null)}
        onConfirm={handleRemoveUserConfirm}
        isLoading={isRemovingUser}
        onCloseAutoFocus={handleUserDialogCloseAutoFocus}
        fallbackFocusRef={usersHeadingRef}
        title="Remove Team Member"
        description={`Are you sure you want to remove ${userToRemove?.fullName || userToRemove?.email || 'this user'} from the organization?`}
        confirmText="Remove"
        variant="destructive"
      />
      <ViewAsJustificationDialog
        open={Boolean(pendingViewAsTarget)}
        onOpenChange={(open) => {
          if (!open) setPendingViewAsTarget(null);
        }}
        targetLabel={pendingViewAsTarget?.label || pendingViewAsTarget?.uid || 'Target User'}
        isSubmitting={Boolean(impersonatingUid)}
        onConfirm={confirmImpersonateClick}
      />
    </div>
  );
};
