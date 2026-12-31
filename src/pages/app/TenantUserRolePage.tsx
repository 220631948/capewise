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
 *   - 2026-12-28: Switched role picker and effective-permission preview to
 *     canonical three-tier roles (CANONICAL_ROLE_CATALOG + normalizeRole),
 *     gated member mutations behind canManageRoles (super_admin only), and
 *     added a read-only permission view for tenant_admin.
 *   - Self-demotion warning via ConfirmDialog (no native confirm()).
 *
 * AI AGENT NOTES:
 *   - selectedRole always holds a canonical role ('super_admin' | 'tenant_admin' | 'standard_user')
 * ============================================================
 */
import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router';
import { Shield, ArrowLeft, User, Check, Lock } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageLoadingState } from '@/components/ui/PageLoadingState';
import { useProfile } from '@/contexts/useProfile';
import { canManageRoles, normalizeRole, type CanonicalRole } from '@/lib/roles';
import {
  ALL_PERMISSIONS,
  CANONICAL_ROLE_CATALOG,
  getTenantUsers,
  updateMemberRole,
} from '@/lib/tenancy';
import { PermissionToggle } from '@/components/ui/PermissionToggle';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Table, TableHead } from '@/components/ui/Table';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface TenantUserRolePageProps {
  loadUsers?: (tenantId?: string | null) => Promise<any[]>;
  saveMemberRole?: (userId: string, newRole: string, crudPermissions?: string[]) => Promise<void>;
}

const PERMISSION_NAME_BY_ID = new Map(ALL_PERMISSIONS.map((perm) => [perm.id, perm.name]));

export const TenantUserRolePage: React.FC<TenantUserRolePageProps> = ({
  loadUsers = getTenantUsers,
  saveMemberRole = updateMemberRole,
}) => {
  const { uid } = useParams();
  const navigate = useNavigate();
  const { profile } = useProfile();
  const canEditMemberRole = canManageRoles(profile?.role);
  
  const [user, setUser] = useState<any>(null);
  useRouteMeta({
    title: user?.fullName
      ? `${canEditMemberRole ? 'Edit' : 'View'} ${user.fullName} Role — CapeWise GIS`
      : `${canEditMemberRole ? 'Edit' : 'View'} Team Member Role — CapeWise GIS`,
  });
  const [selectedRole, setSelectedRole] = useState<CanonicalRole>('standard_user');
  const [selectedCrud, setSelectedCrud] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSelfDemotionConfirm, setShowSelfDemotionConfirm] = useState(false);

  const loadData = useCallback(async () => {
    if (!uid || (!canEditMemberRole && !profile?.tenantId)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const uLists = await loadUsers(canEditMemberRole ? null : profile?.tenantId);
      const targetUser = uLists.find(u => u.uid === uid);
      if (targetUser) {
        setUser(targetUser);
        setSelectedRole(normalizeRole(targetUser.role));
        setSelectedCrud(targetUser.crudPermissions || []);
      } else {
        setError('User not found in this organization.');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load user data');
    } finally {
      setLoading(false);
    }
  }, [profile, uid, canEditMemberRole, loadUsers]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSave = async (force: boolean = false) => {
    if (!uid) return;
    
    if (!canEditMemberRole) {
      setError('Only a super admin can modify member roles.');
      return;
    }

    if (
      !force &&
      user?.uid === profile?.uid &&
      normalizeRole(profile?.role) === 'super_admin' &&
      normalizeRole(selectedRole) !== 'super_admin'
    ) {
       setShowSelfDemotionConfirm(true);
       return;
    }

    setSaving(true);
    setError(null);
    try {
      await saveMemberRole(uid, selectedRole, selectedCrud);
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
    CANONICAL_ROLE_CATALOG.find(r => r.id === selectedRole) ?? CANONICAL_ROLE_CATALOG[2];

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
          onRetry={() => { void loadData(); }}
          className="w-full"
        />
        <Button variant="secondary" className="mt-4" onClick={() => navigate('/app/team')}>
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
          Member role reassignment and user-level dataset overrides are restricted to Super Admins. You can inspect this member&apos;s current canonical role and effective permissions below.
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
              {CANONICAL_ROLE_CATALOG.map(role => {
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
