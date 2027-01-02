/**
 * ============================================================
 * FILE: src/pages/app/TenantUserRolePage.tsx
 * PURPOSE:
 *   Edit a single tenant member's role and CRUD permissions. Loads the
 *   target user and available tenant roles, then persists the selection via
 *   the tenancy library, with self-demotion safeguards.
 *
 * RESPONSIBILITIES:
 *   - Load the target user and resolve their canonical role (super_admin, tenant_admin, standard_user)
 *   - Preview effective permissions for the selected canonical role
 *   - Restrict member role and dataset override edits to super_admin (matching firestore.rules)
 *   - Render a clear read-only permission view for tenant_admin users
 *   - Warn before self-demotion away from super_admin
 *   - Save via updateMemberRole
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app/team/:uid/edit; UI over @/lib/tenancy.
 *
 * KEY ELEMENTS:
 *   - TenantUserRolePage component (named export)
 *   - CANONICAL_ROLE_CATALOG role selector and effective permission preview
 *   - handleSave role persistence (super_admin gated)
 *   - PermissionToggle usage for super_admin; read-only status badges for tenant_admin
 *
 * DEPENDENCIES:
 *   - @/lib/tenancy (ALL_PERMISSIONS, CANONICAL_ROLE_CATALOG, getTenantUsers, updateMemberRole)
 *   - @/lib/roles (canManageRoles, normalizeRole)
 *   - @/contexts/useProfile
 *   - @/components/ui/Button, PermissionToggle, InlineAlert, ConfirmDialog, Table
 *   - lucide-react icons; react-router useParams/useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     uid route param; selected canonical role id and CRUD permission ids
 *   Output:
 *     updateMemberRole write (super_admin only); navigation to /app/team
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Gated member role editing behind canManageTeamMembers so
 *     same-tenant tenant_admin users can promote teammates and assign active
 *     workspace custom roles via the server-mediated role API, while hiding
 *     super_admin assignment and blocking super_admin target edits for
 *     non-super-admins.
 *   - 2026-12-31: Loaded workspace custom roles alongside CANONICAL_ROLE_CATALOG,
 *     enabled custom role assignment (persisting standard_user + customRoleId +
 *     permissions) with effective-permissions preview, added deleted-custom-role
 *     fallback notice, and added Retry recovery on load failures.
 *   - 2026-12-28: Switched role picker and effective-permission preview to
 *     canonical three-tier roles (CANONICAL_ROLE_CATALOG + normalizeRole),
 *     gated member mutations behind canManageRoles (super_admin only), and
 *     added a read-only permission view for tenant_admin.
 *   - Self-demotion warning via ConfirmDialog (no native confirm()).
 *
 * AI AGENT NOTES:
 *   - selectedRoleId holds either a canonical role ('super_admin' | 'tenant_admin' | 'standard_user')
 *     or an active workspace custom role id ('role-*')
 * ============================================================
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router';
import { Shield, ArrowLeft, User, Check, Lock } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageLoadingState } from '@/components/ui/PageLoadingState';
import { auth } from '@/lib/firebase';
import { useProfile } from '@/contexts/useProfile';
import { canManageRoles, canManageTeamMembers, normalizeRole } from '@/lib/roles';
import {
  ALL_PERMISSIONS,
  CANONICAL_ROLE_CATALOG,
  getTenantRoles,
  getTenantUsers,
  updateMemberRole,
  type TenantRole,
  type UpdateMemberRoleCustomOptions,
} from '@/lib/tenancy';
import { PermissionToggle } from '@/components/ui/PermissionToggle';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Table, TableHead } from '@/components/ui/Table';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface TenantUserRolePageProps {
  loadUsers?: (tenantId?: string | null) => Promise<any[]>;
  loadRoles?: (tenantId: string) => Promise<TenantRole[]>;
  saveMemberRole?: (
    userId: string,
    newRole: string,
    crudPermissions?: string[],
    customRole?: UpdateMemberRoleCustomOptions
  ) => Promise<void>;
}

const PERMISSION_NAME_BY_ID = new Map(ALL_PERMISSIONS.map((perm) => [perm.id, perm.name]));

export const TenantUserRolePage: React.FC<TenantUserRolePageProps> = ({
  loadUsers = getTenantUsers,
  loadRoles = getTenantRoles,
  saveMemberRole = updateMemberRole,
}) => {
  const { uid } = useParams();
  const navigate = useNavigate();
  const { profile } = useProfile();
  const isSuperAdmin = canManageRoles(profile?.role);
  const canManageTeam = canManageTeamMembers(profile?.role);

  const [user, setUser] = useState<any>(null);
  const targetIsSuperAdmin = normalizeRole(user?.role) === 'super_admin';
  const canEditMemberRole = canManageTeam && (isSuperAdmin || !targetIsSuperAdmin);
  useRouteMeta({
    title: user?.fullName
      ? `${canEditMemberRole ? 'Edit' : 'View'} ${user.fullName} Role — CapeWise GIS`
      : `${canEditMemberRole ? 'Edit' : 'View'} Team Member Role — CapeWise GIS`,
  });
  const [selectedRoleId, setSelectedRoleId] = useState<string>('standard_user');
  const [customRoles, setCustomRoles] = useState<TenantRole[]>([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [rolesError, setRolesError] = useState<string | null>(null);
  const [deletedCustomRoleNotice, setDeletedCustomRoleNotice] = useState<string | null>(null);
  const [selectedCrud, setSelectedCrud] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSelfDemotionConfirm, setShowSelfDemotionConfirm] = useState(false);

  const loadUserData = useCallback(async () => {
    if (!uid || (!isSuperAdmin && !profile?.tenantId)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const uLists = await loadUsers(isSuperAdmin ? null : profile?.tenantId);
      const targetUser = uLists.find(u => u.uid === uid);
      if (targetUser) {
        setUser(targetUser);
        setSelectedRoleId(normalizeRole(targetUser.role));
        setSelectedCrud(targetUser.crudPermissions || []);
      } else {
        setUser(null);
        setError('User not found in this organization.');
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load user data');
    } finally {
      setLoading(false);
    }
  }, [profile?.tenantId, uid, isSuperAdmin, loadUsers]);

  useEffect(() => {
    void loadUserData();
  }, [loadUserData]);

  const roleTenantId = user?.tenantId || profile?.tenantId || '';

  const loadWorkspaceRoles = useCallback(async () => {
    if (!roleTenantId || (loadRoles === getTenantRoles && !auth.currentUser)) return;
    setRolesLoading(true);
    setRolesError(null);
    try {
      const allRoles = await loadRoles(roleTenantId);
      const workspaceCustom = allRoles.filter((r) => !r.isSystem);
      setCustomRoles(workspaceCustom);
      if (user?.customRoleId) {
        const matched = workspaceCustom.find((r) => r.id === user.customRoleId);
        if (matched) {
          setSelectedRoleId(matched.id);
          setDeletedCustomRoleNotice(null);
        } else {
          setSelectedRoleId('standard_user');
          setDeletedCustomRoleNotice(
            `This member's previously assigned custom role (${user.customRoleName || user.customRoleId}) is no longer active. Their role has fallen back to Standard User.`
          );
        }
      } else {
        setDeletedCustomRoleNotice(null);
      }
    } catch (err: unknown) {
      setRolesError(err instanceof Error ? err.message : 'Failed to load workspace custom roles.');
    } finally {
      setRolesLoading(false);
    }
  }, [roleTenantId, loadRoles, user?.customRoleId, user?.customRoleName]);

  useEffect(() => {
    if (user && roleTenantId) {
      void loadWorkspaceRoles();
    }
  }, [user, roleTenantId, loadWorkspaceRoles]);

  const visibleCanonicalRoles = useMemo(
    () => CANONICAL_ROLE_CATALOG.filter((role) => isSuperAdmin || role.id !== 'super_admin'),
    [isSuperAdmin]
  );

  const selectedCustomRole = useMemo(
    () => customRoles.find((r) => r.id === selectedRoleId) ?? null,
    [customRoles, selectedRoleId]
  );

  const handleSave = async (force: boolean = false) => {
    if (!uid) return;
    
    if (!canEditMemberRole) {
      setError(
        targetIsSuperAdmin && !isSuperAdmin
          ? 'Only a Super Admin can modify a Super Admin account.'
          : 'You do not have permission to modify this member\'s role.'
      );
      return;
    }

    const effectiveCanonicalRole = selectedCustomRole ? 'standard_user' : normalizeRole(selectedRoleId);

    if (!isSuperAdmin && effectiveCanonicalRole === 'super_admin') {
      setError('Only a Super Admin can assign the Super Admin role.');
      return;
    }

    const currentCallerRole = normalizeRole(profile?.role);
    const isSelfDemotion =
      user?.uid === profile?.uid &&
      ((currentCallerRole === 'super_admin' && effectiveCanonicalRole !== 'super_admin') ||
        (currentCallerRole === 'tenant_admin' && effectiveCanonicalRole !== 'tenant_admin'));

    if (!force && isSelfDemotion) {
      setShowSelfDemotionConfirm(true);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (selectedCustomRole) {
        const mergedPermissions = Array.from(
          new Set([...selectedCustomRole.permissions, ...selectedCrud])
        );
        await saveMemberRole(uid, 'standard_user', mergedPermissions, {
          customRoleId: selectedCustomRole.id,
          customRoleName: selectedCustomRole.name,
        });
      } else {
        await saveMemberRole(uid, effectiveCanonicalRole, selectedCrud, {
          customRoleId: null,
          customRoleName: null,
        });
      }
      navigate('/app/team');
    } catch (err: any) {
      setError(err.message || 'Failed to update user role');
    } finally {
      setSaving(false);
    }
  };

  const handleSelfDemotionConfirm = () => {
    setShowSelfDemotionConfirm(false);
    handleSave(true);
  };

  const activeRoleConfig =
    selectedCustomRole ??
    CANONICAL_ROLE_CATALOG.find(r => r.id === selectedRoleId) ??
    CANONICAL_ROLE_CATALOG[2];

  if (loading) {
    return (
      <PageLoadingState
        heading="Loading team member role"
        className="p-8 max-w-4xl mx-auto py-20"
      />
    );
  }

  if (error && !user) {
    return (
      <div className="p-8 max-w-4xl mx-auto flex flex-col items-center">
        <ErrorState
          headingLevel={1}
          title="Failed to load team member"
          description={error}
          onRetry={() => { void loadUserData(); }}
          className="w-full"
        />
        <Button type="button" variant="outline" className="mt-4" onClick={() => navigate('/app/team')}>
          Return to Team
        </Button>
      </div>
    );
  }

  return (
    <div className="p-8 max-w-4xl mx-auto space-y-8 font-sans">
      <div>
        <button 
          type="button"
          onClick={() => navigate('/app/team')}
          className="flex min-h-6 items-center text-sm text-surface-500 hover:text-surface-900 transition-colors mb-4"
        >
          <ArrowLeft className="w-4 h-4 mr-1" />
          Back to Team
        </button>
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-primary-tint-strong rounded-full flex items-center justify-center text-fg-primary-tint">
            <User className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-3xl font-bold text-surface-900">{user?.fullName || 'Unnamed User'}</h1>
            <p className="text-surface-500">{user?.email}</p>
          </div>
        </div>
      </div>

      {!canEditMemberRole && (
        <InlineAlert variant="info" title="Read-Only Permission View" className="p-4 text-sm">
          {targetIsSuperAdmin && !isSuperAdmin
            ? 'Super Admin accounts can only be modified by a Super Admin. You can inspect this member\'s current canonical role and effective permissions below.'
            : 'Member role reassignment and user-level dataset overrides require Workspace Admin or Super Admin access. You can inspect this member\'s current canonical role and effective permissions below.'}
        </InlineAlert>
      )}

      {deletedCustomRoleNotice && (
        <InlineAlert variant="warning" title="Custom Role No Longer Active" className="p-4 text-sm">
          {deletedCustomRoleNotice}
        </InlineAlert>
      )}

      {error && (
        <InlineAlert variant="error" className="p-4 text-sm">
          {error}
        </InlineAlert>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-1 space-y-6">
          <div className="bg-surface-50 rounded-2xl border border-surface-200 overflow-hidden shadow-sm">
            <div className="bg-surface-50 px-6 py-4 border-b border-surface-200">
              <h2 className="font-bold text-surface-900 text-sm">
                {canEditMemberRole ? 'Assign Role' : 'Assigned Role'}
              </h2>
              <p className="text-xs text-surface-500 mt-1">
                {canEditMemberRole
                  ? "Select a canonical or workspace custom role"
                  : "Current role assigned to this member"}
              </p>
            </div>
            <div className="p-4 space-y-2 max-h-[500px] overflow-y-auto">
              {visibleCanonicalRoles.map(role => {
                const isSelected = selectedRoleId === role.id;
                return (
                  <button
                    key={role.id}
                    type="button"
                    disabled={!canEditMemberRole}
                    aria-pressed={isSelected}
                    onClick={() => canEditMemberRole && setSelectedRoleId(role.id)}
                    className={`
                      w-full text-left p-3 rounded-lg border transition-all
                      ${isSelected
                        ? 'border-primary-600 bg-primary-tint ring-1 ring-primary-600' 
                        : 'border-surface-200 hover:bg-surface-50 hover:border-surface-300'}
                      ${!canEditMemberRole ? 'cursor-default opacity-80' : 'cursor-pointer'}
                    `}
                  >
                    <div className="flex justify-between items-center">
                      <span className={`text-sm font-bold ${isSelected ? 'text-primary-900' : 'text-surface-900'}`}>{role.name}</span>
                      {isSelected && <Check className="w-4 h-4 text-primary-600" aria-hidden="true" />}
                    </div>
                    <p className={`text-xs mt-1 ${isSelected ? 'text-primary-700' : 'text-surface-500'}`}>{role.description}</p>
                  </button>
                );
              })}

              {customRoles.length > 0 && (
                <div className="pt-3 mt-3 border-t border-surface-200 space-y-2">
                  <p className="px-1 text-[10px] font-bold uppercase tracking-wider text-fg-secondary font-mono">
                    Workspace Custom Roles
                  </p>
                  {customRoles.map(role => {
                    const isSelected = selectedRoleId === role.id;
                    return (
                      <button
                        key={role.id}
                        type="button"
                        disabled={!canEditMemberRole}
                        aria-pressed={isSelected}
                        onClick={() => canEditMemberRole && setSelectedRoleId(role.id)}
                        className={`
                          w-full text-left p-3 rounded-lg border transition-all
                          ${isSelected
                            ? 'border-primary-600 bg-primary-tint ring-1 ring-primary-600'
                            : 'border-surface-200 hover:bg-surface-50 hover:border-surface-300'}
                          ${!canEditMemberRole ? 'cursor-default opacity-80' : 'cursor-pointer'}
                        `}
                      >
                        <div className="flex justify-between items-center gap-2">
                          <span className={`text-sm font-bold ${isSelected ? 'text-primary-900' : 'text-surface-900'}`}>{role.name}</span>
                          {isSelected && <Check className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />}
                        </div>
                        <p className={`text-xs mt-1 ${isSelected ? 'text-primary-700' : 'text-surface-500'}`}>{role.description}</p>
                      </button>
                    );
                  })}
                </div>
              )}

              {rolesLoading && (
                <p className="px-1 pt-2 text-xs text-surface-500">Loading workspace custom roles...</p>
              )}

              {rolesError && (
                <InlineAlert variant="error" title="Custom roles unavailable" className="mt-2 p-3 text-xs">
                  <p>{rolesError}</p>
                  <div className="mt-2">
                    <Button type="button" size="sm" variant="outline" onClick={loadWorkspaceRoles}>
                      Retry
                    </Button>
                  </div>
                </InlineAlert>
              )}
            </div>
          </div>
        </div>

        <div className="lg:col-span-2 space-y-6">
          <div className="bg-surface-50 rounded-2xl border border-surface-200 overflow-hidden shadow-sm">
            <div className="px-6 py-4 border-b border-surface-200 flex justify-between items-center bg-surface-50">
              <div>
                <h2 className="font-bold text-surface-900 text-sm flex items-center gap-2">
                  <Shield className="w-4 h-4 text-primary-600" />
                  Effective Permissions
                </h2>
                <p className="text-xs text-surface-500 mt-1">
                  Preview of access rights granted by the {activeRoleConfig.name} role ({activeRoleConfig.permissions.length} granted).
                </p>
              </div>
            </div>
            
            <div className="p-0">
              {activeRoleConfig.permissions.length === 0 ? (
                <div className="p-6 text-center text-surface-500 h-32 flex items-center justify-center">
                  This role has no explicit permissions assigned.
                </div>
              ) : (
                <div className="divide-y divide-surface-100">
                  {activeRoleConfig.permissions.map(perm => (
                    <div key={perm} className="p-4 px-6 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-6 h-6 rounded-full bg-state-success-bg text-state-success flex items-center justify-center shrink-0">
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        </div>
                        <span className="text-xs font-semibold text-surface-900 truncate">
                          {PERMISSION_NAME_BY_ID.get(perm) ?? perm}
                        </span>
                      </div>
                      <code className="text-xs font-mono text-surface-700 bg-surface-100 px-2 py-1 rounded shrink-0">
                        {perm}
                      </code>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Granular CRUD Overrides Matrix */}
          <div className="bg-surface-50 rounded-2xl border border-surface-200 overflow-hidden shadow-sm">
            <div className="px-6 py-4 border-b border-surface-200 flex justify-between items-center bg-surface-50">
              <div>
                <h2 id="crud-overrides-matrix-heading" className="font-bold text-surface-900 text-sm flex items-center gap-2">
                  <Shield className="w-4 h-4 text-primary-600" />
                  Granular CRUD Overrides Matrix
                </h2>
                <p className="text-xs text-surface-500 mt-1">
                  Explicit, user-specific data-level permissions for critical Cape Town spatial registers.
                </p>
              </div>
            </div>

            <div className="p-6">
              <Table aria-labelledby="crud-overrides-matrix-heading" className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-surface-100 text-[10px] font-mono uppercase tracking-wider text-surface-500">
                    <TableHead className="h-auto py-2.5 px-4 font-semibold text-inherit">Authoritative Dataset</TableHead>
                    <TableHead className="h-auto py-2.5 px-4 text-center font-semibold text-state-success">Create</TableHead>
                    <TableHead className="h-auto py-2.5 px-4 text-center font-semibold text-primary-600">Read</TableHead>
                    <TableHead className="h-auto py-2.5 px-4 text-center font-semibold text-state-warning">Update</TableHead>
                    <TableHead className="h-auto py-2.5 px-4 text-center font-semibold text-state-error">Delete</TableHead>
                  </tr>
                </thead>
                  <tbody className="divide-y divide-surface-100">
                    {[
                      { id: 'parcels', label: 'Land Parcels Registry' },
                      { id: 'val_bands', label: 'Valuation Tariff Bands' },
                      { id: 'zoning', label: 'Zoning Code Overlays' },
                      { id: 'leads', label: 'Commercial Real-Estate Leads' }
                    ].map((dataset) => {
                      return (
                        <tr key={dataset.id} className="hover:bg-surface-50/50">
                          <td className="py-3.5 px-4 text-xs font-semibold text-surface-800">
                            {dataset.label}
                            <code className="text-caption font-mono text-fg-secondary block mt-0.5 font-normal">
                              registry:{dataset.id}
                            </code>
                          </td>
                          {['create', 'read', 'update', 'delete'].map((action) => {
                            const permId = `${action}:${dataset.id}`;
                            const isChecked = selectedCrud.includes(permId);
                            return (
                              <td key={action} className="py-3.5 px-4 text-center align-middle">
                                <div className="inline-flex items-center justify-center">
                                  {canEditMemberRole ? (
                                    <PermissionToggle
                                      userId={uid || ''}
                                      datasetId={dataset.id}
                                      permissionType={action as 'create' | 'read' | 'update' | 'delete'}
                                      initialState={isChecked}
                                      onToggleSuccess={() => {
                                        setSelectedCrud(prev =>
                                          prev.includes(permId)
                                            ? prev.filter(p => p !== permId)
                                            : [...prev, permId]
                                        );
                                      }}
                                    />
                                  ) : (
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                        isChecked
                                          ? 'bg-state-success-bg text-state-success border-state-success-border'
                                          : 'bg-surface-100 text-surface-500 border-surface-200'
                                      }`}
                                    >
                                      {isChecked ? (
                                        <>
                                          <Check className="w-3 h-3" aria-hidden="true" />
                                          <span>Granted</span>
                                        </>
                                      ) : (
                                        <>
                                          <Lock className="w-3 h-3" aria-hidden="true" />
                                          <span>Off</span>
                                        </>
                                      )}
                                    </span>
                                  )}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
            </div>
          </div>

          <div className="bg-surface-50 rounded-2xl border border-surface-200 overflow-hidden shadow-sm p-6 flex justify-between items-center">
            {canEditMemberRole ? (
              <>
                <div>
                  <p className="text-sm font-bold text-surface-900">Save changes</p>
                  <p className="text-xs text-surface-500 mt-1">Changes are applied immediately.</p>
                </div>
                <div className="flex gap-3">
                  <Button type="button" variant="outline" onClick={() => navigate('/app/team')} disabled={saving}>
                    Cancel
                  </Button>
                  <Button type="button" onClick={() => handleSave()} disabled={saving}>
                    {saving ? 'Saving...' : 'Save Assignments'}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div>
                  <p className="text-sm font-bold text-surface-900">Read-only access</p>
                  <p className="text-xs text-surface-500 mt-1">
                    {targetIsSuperAdmin && !isSuperAdmin
                      ? 'Contact a Super Admin to change this Super Admin account.'
                      : 'Contact a Workspace Admin or Super Admin to change this member\'s role.'}
                  </p>
                </div>
                <Button type="button" variant="outline" onClick={() => navigate('/app/team')}>
                  Back to Team
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={showSelfDemotionConfirm}
        onOpenChange={setShowSelfDemotionConfirm}
        onConfirm={handleSelfDemotionConfirm}
        title="Confirm Self-Demotion"
        description={
          isSuperAdmin
            ? 'You are changing your own role away from Super Admin. You may lose access to these settings. Continue?'
            : 'You are changing your own role away from Workspace Admin. You may lose access to team management settings. Continue?'
        }
        confirmText="Continue"
        variant="destructive"
      />
    </div>
  );
};
