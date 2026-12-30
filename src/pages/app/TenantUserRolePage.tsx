/**
 * ============================================================
 * FILE: src/pages/app/TenantUserRolePage.tsx
 * PURPOSE:
 *   Edit a single tenant member's role and CRUD permissions. Loads the
 *   target user and available tenant roles, then persists the selection via
 *   the tenancy library, with self-demotion safeguards.
 *
 * RESPONSIBILITIES:
 *   - Load the target user and resolve their role against canonical tiers and custom tenant roles
 *   - Preview effective permissions for the selected role
 *   - Allow tenant_admin and super_admin to edit member roles via authenticated server endpoints
 *   - Render a clear read-only permission view for non-admin users
 *   - Warn before self-demotion away from super_admin or tenant_admin
 *   - Save via updateMemberRole (PATCH /api/tenants/members/:uid/role)
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app/team/:uid/edit; UI over @/lib/tenancy.
 *
 * KEY ELEMENTS:
 *   - TenantUserRolePage component (named export)
 *   - resolveSelectedRoleId helper and mergeCanonicalAndCustomRoles catalog
 *   - handleSave role persistence (tenant_admin / super_admin gated)
 *   - PermissionToggle usage for admins; read-only status badges for non-admins
 *
 * DEPENDENCIES:
 *   - @/lib/tenancy (ALL_PERMISSIONS, getTenantUsers, getTenantRoles, updateMemberRole, mergeCanonicalAndCustomRoles)
 *   - @/lib/roles (canManageTeamMembers, normalizeRole)
 *   - @/contexts/useProfile
 *   - @/components/ui/Button, PermissionToggle, InlineAlert, ConfirmDialog, Table
 *   - lucide-react icons; react-router useParams/useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     uid route param; selected canonical or custom role id and CRUD permission ids
 *   Output:
 *     updateMemberRole server call (PATCH /api/tenants/members/:uid/role); navigation to /app/team
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Reconciled canonical three-tier roles merged with custom tenant roles,
 *     enabled tenant_admin and super_admin member role updates via authenticated server
 *     endpoints, and preserved read-only fallback for non-admin users.
 *   - Self-demotion warning via ConfirmDialog (no native confirm()).
 *
 * AI AGENT NOTES:
 *   - selectedRole holds a canonical role ('super_admin' | 'tenant_admin' | 'standard_user') or custom role ID
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router';
import { Shield, ArrowLeft, User, Check, Lock } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useProfile } from '@/contexts/useProfile';
import { canManageTeamMembers, normalizeRole } from '@/lib/roles';
import {
  ALL_PERMISSIONS,
  getTenantUsers,
  getTenantRoles,
  updateMemberRole,
  mergeCanonicalAndCustomRoles,
  type TenantRole,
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
    tenantId?: string
  ) => Promise<void>;
}

const PERMISSION_NAME_BY_ID = new Map(ALL_PERMISSIONS.map((perm) => [perm.id, perm.name]));

/**
 * Resolves a stored user role string (canonical tier, legacy alias, or custom
 * role ID) to the matching role ID in the available roles catalog so
 * `selectedRole` and `activeRoleConfig` always stay aligned.
 */
export function resolveSelectedRoleId(rawRole: unknown, availableRoles: readonly TenantRole[]): string {
  const raw = typeof rawRole === 'string' ? rawRole.trim() : '';
  if (raw) {
    const exactMatch = availableRoles.find((r) => r.id === raw);
    if (exactMatch) return exactMatch.id;
  }
  const canonical = normalizeRole(rawRole);
  const canonicalMatch = availableRoles.find((r) => r.id === canonical);
  if (canonicalMatch) return canonicalMatch.id;
  return availableRoles[0]?.id ?? canonical;
}

export const TenantUserRolePage: React.FC<TenantUserRolePageProps> = ({
  loadUsers = getTenantUsers,
  loadRoles = getTenantRoles,
  saveMemberRole = updateMemberRole,
}) => {
  const { uid } = useParams();
  const navigate = useNavigate();
  const { profile, isSuperAdmin } = useProfile();
  const canEditMemberRole = canManageTeamMembers(profile?.role);
  
  const [user, setUser] = useState<any>(null);
  const [roles, setRoles] = useState<TenantRole[]>([]);
  useRouteMeta({
    title: user?.fullName
      ? `${canEditMemberRole ? 'Edit' : 'View'} ${user.fullName} Role — CapeWise GIS`
      : `${canEditMemberRole ? 'Edit' : 'View'} Team Member Role — CapeWise GIS`,
  });
  const [selectedRole, setSelectedRole] = useState<string>('standard_user');
  const [selectedCrud, setSelectedCrud] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSelfDemotionConfirm, setShowSelfDemotionConfirm] = useState(false);

  useEffect(() => {
    async function loadData() {
      if (!uid || (!isSuperAdmin && !profile?.tenantId)) {
        setLoading(false);
        return;
      }
      try {
        const uLists = await loadUsers(isSuperAdmin ? null : profile?.tenantId);
        const targetUser = uLists.find(u => u.uid === uid);
        const targetTenantId = targetUser?.tenantId || profile?.tenantId;
        const fetchedRoles = targetTenantId ? await loadRoles(targetTenantId) : [];
        const includeSuperAdmin =
          isSuperAdmin || normalizeRole(targetUser?.role) === 'super_admin';
        const mergedRoles = mergeCanonicalAndCustomRoles(fetchedRoles, {
          includeSuperAdmin,
        });

        if (targetUser) {
          setUser(targetUser);
          setSelectedRole(resolveSelectedRoleId(targetUser.role, mergedRoles));
          setSelectedCrud(targetUser.crudPermissions || []);
        } else {
          setError('User not found in this organization.');
        }
        setRoles(mergedRoles);
      } catch (err: any) {
        setError(err.message || 'Failed to load user data');
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [profile, isSuperAdmin, uid, loadUsers, loadRoles]);

  const handleSave = async (force: boolean = false) => {
    if ((!profile?.tenantId && !isSuperAdmin) || !uid) return;
    
    if (!canEditMemberRole) {
      setError('Only a tenant admin or super admin can modify member roles.');
      return;
    }

    const callerCanonicalRole = normalizeRole(profile?.role);
    const targetNextCanonicalRole = normalizeRole(selectedRole);
    if (
      !force &&
      user?.uid === profile?.uid &&
      ((callerCanonicalRole === 'super_admin' && targetNextCanonicalRole !== 'super_admin') ||
        (callerCanonicalRole === 'tenant_admin' && targetNextCanonicalRole !== 'tenant_admin'))
    ) {
       setShowSelfDemotionConfirm(true);
       return;
    }

    setSaving(true);
    setError(null);
    try {
      const targetTenantId = user?.tenantId || profile?.tenantId;
      await saveMemberRole(uid, selectedRole, selectedCrud, targetTenantId);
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
    roles.find(r => r.id === selectedRole) ||
    roles.find(r => r.id === normalizeRole(selectedRole)) ||
    roles.find(r => r.name.toLowerCase() === selectedRole.toLowerCase()) ||
    null;

  if (loading) {
    return (
      <div className="p-8 max-w-4xl mx-auto flex justify-center py-20">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    );
  }

  if (error && !user) {
    return (
      <div className="p-8 max-w-4xl mx-auto">
        <div className="bg-state-error-bg text-state-error p-6 rounded-lg text-sm border border-state-error-border">
          <p className="font-bold text-base mb-2">Error</p>
          <p>{error}</p>
          <Button className="mt-4" onClick={() => navigate('/app/team')}>Return to Team</Button>
        </div>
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
          <div className="w-12 h-12 bg-primary-100 rounded-full flex items-center justify-center text-primary-700">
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
          Member role reassignment and user-level dataset overrides are restricted to workspace administrators. You can inspect this member&apos;s current role and effective permissions below.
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
                  ? "Select the user's canonical workspace role"
                  : "Current canonical role assigned to this member"}
              </p>
            </div>
            <div className="p-4 space-y-2 max-h-[500px] overflow-y-auto">
              {roles.map(role => {
                const isSelected = selectedRole === role.id;
                return (
                  <button
                    key={role.id}
                    type="button"
                    disabled={!canEditMemberRole}
                    aria-pressed={isSelected}
                    onClick={() => canEditMemberRole && setSelectedRole(role.id)}
                    className={`
                      w-full text-left p-3 rounded-lg border transition-all
                      ${isSelected
                        ? 'border-primary-600 bg-primary-50 ring-1 ring-primary-600' 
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
                  {activeRoleConfig
                    ? `Preview of access rights granted by the ${activeRoleConfig.name} role (${activeRoleConfig.permissions.length} granted).`
                    : 'Select a valid role to see permissions.'}
                </p>
              </div>
            </div>
            
            <div className="p-0">
              {!activeRoleConfig ? (
                <div className="p-6 text-center text-surface-500 h-32 flex items-center justify-center">
                  Select a valid role to see permissions.
                </div>
              ) : activeRoleConfig.permissions.length === 0 ? (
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
                            <code className="text-caption font-mono text-surface-400 block mt-0.5 font-normal">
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
                  <p className="text-xs text-surface-500 mt-1">Contact a Super Admin to change this member&apos;s canonical role.</p>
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
        description="You are changing your own role away from Super Admin. You may lose access to these settings. Continue?"
        confirmText="Continue"
        variant="destructive"
      />
    </div>
  );
};
