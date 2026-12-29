/**
 * ============================================================
 * FILE: src/pages/app/TenantUserRolePage.tsx
 * PURPOSE:
 *   Edit a single tenant member's role and CRUD permissions. Loads the
 *   target user and available tenant roles, then persists the selection via
 *   the tenancy library, with self-demotion safeguards.
 *
 * RESPONSIBILITIES:
 *   - Load the target user and tenant role catalog
 *   - Toggle selected role and dataset CRUD permissions
 *   - Guard against unauthorized edits (owner/admin only)
 *   - Warn before self-demotion away from owner
 *   - Save via updateMemberRole
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app/team/:uid/role; UI over @/lib/tenancy.
 *
 * KEY ELEMENTS:
 *   - TenantUserRolePage component (named export)
 *   - loadData parallel fetch of users and roles
 *   - handleSave role persistence
 *   - PermissionToggle usage
 *
 * DEPENDENCIES:
 *   - @/lib/tenancy (getTenantUsers, getTenantRoles, updateMemberRole, TenantRole)
 *   - @/contexts/useProfile
 *   - @/components/ui/Button, PermissionToggle
 *   - lucide-react icons; react-router useParams/useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     uid route param; selected role id and CRUD permission ids
 *   Output:
 *     updateMemberRole write; navigation to /app/team
 *
 * CHANGE NOTES:
 *   - Self-demotion warning via ConfirmDialog (no native confirm()).
 *
 * AI AGENT NOTES:
 *   - selectedRole matches either role id or role name
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router';
import { Shield, ArrowLeft, User, Check, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useProfile } from '@/contexts/useProfile';
import { canManageTeamMembers, normalizeRole } from '@/lib/roles';
import {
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
  
  const [user, setUser] = useState<any>(null);
  useRouteMeta({
    title: user?.fullName
      ? `Edit ${user.fullName} Role — CapeWise GIS`
      : 'Edit Team Member Role — CapeWise GIS',
  });
  const [selectedRole, setSelectedRole] = useState<string>('');
  const [selectedCrud, setSelectedCrud] = useState<string[]>([]);
  const [roles, setRoles] = useState<TenantRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSelfDemotionConfirm, setShowSelfDemotionConfirm] = useState(false);

  useEffect(() => {
    async function loadData() {
      if ((profile?.tenantId || isSuperAdmin) && uid) {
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
    }
    loadData();
  }, [profile, isSuperAdmin, uid, loadUsers, loadRoles]);

  const handleSave = async (force: boolean = false) => {
    if ((!profile?.tenantId && !isSuperAdmin) || !uid) return;
    
    if (!canManageTeamMembers(profile?.role)) {
      setError('You do not have permission to modify roles.');
      return;
    }

    if (!force && user?.uid === profile?.uid && normalizeRole(profile?.role) === 'tenant_admin' && normalizeRole(selectedRole) !== 'tenant_admin') {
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

      {error && (
        <InlineAlert variant="error" className="p-4 text-sm">
          {error}
        </InlineAlert>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-1 space-y-6">
          <div className="bg-surface-50 rounded-2xl border border-surface-200 overflow-hidden shadow-sm">
            <div className="bg-surface-50 px-6 py-4 border-b border-surface-200">
              <h2 className="font-bold text-surface-900 text-sm">Assign Role</h2>
              <p className="text-xs text-surface-500 mt-1">Select the user's primary role</p>
            </div>
            <div className="p-4 space-y-2 max-h-[500px] overflow-y-auto">
              {roles.map(role => (
                <button
                  key={role.id}
                  onClick={() => setSelectedRole(role.id)}
                  className={`
                    w-full text-left p-3 rounded-lg border transition-all
                    ${selectedRole === role.id
                      ? 'border-primary-600 bg-primary-50 ring-1 ring-primary-600' 
                      : 'border-surface-200 hover:bg-surface-50 hover:border-surface-300'}
                  `}
                >
                  <div className="flex justify-between items-center">
                    <span className={`text-sm font-bold ${selectedRole === role.id ? 'text-primary-900' : 'text-surface-900'}`}>{role.name}</span>
                    {(selectedRole === role.id) && <Check className="w-4 h-4 text-primary-600" />}
                  </div>
                  <p className={`text-xs mt-1 ${selectedRole === role.id ? 'text-primary-700' : 'text-surface-500'}`}>{role.description}</p>
                </button>
              ))}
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
                  Preview of access rights granted by the {activeRoleConfig?.name} role.
                </p>
              </div>
            </div>
            
            <div className="p-0">
              {!activeRoleConfig ? (
                <div className="p-6 text-center text-surface-500 flex items-center justify-center gap-2 h-32">
                   <AlertTriangle className="w-5 h-5 text-surface-400" />
                   Select a valid role to see permissions.
                </div>
              ) : activeRoleConfig.permissions.length === 0 ? (
                <div className="p-6 text-center text-surface-500 h-32 flex items-center justify-center">
                  This role has no explicit permissions assigned.
                </div>
              ) : (
                <div className="divide-y divide-surface-100">
                  {activeRoleConfig.permissions.map(perm => (
                    <div key={perm} className="p-4 px-6 flex items-center gap-3">
                      <div className="w-6 h-6 rounded-full bg-state-success-bg text-state-success flex items-center justify-center shrink-0">
                        <Check className="w-3.5 h-3.5" />
                      </div>
                      <code className="text-xs font-mono text-surface-700 bg-surface-100 px-2 py-1 rounded">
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
                  <Shield className="w-4 h-4 text-primary-600 text-primary-600" />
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
                  <tr className="border-b border-surface-100 text-[10px] font-mono uppercase tracking-wider text-surface-400 text-surface-500">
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
                        <tr key={dataset.id} className="hover:bg-surface-50 hover:bg-surface-50/50">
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
            <div>
              <p className="text-sm font-bold text-surface-900">Save changes</p>
              <p className="text-xs text-surface-500 mt-1">Changes are applied immediately.</p>
            </div>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => navigate('/app/team')} disabled={saving}>
                Cancel
              </Button>
              <Button onClick={() => handleSave()} disabled={saving}>
                {saving ? 'Saving...' : 'Save Assignments'}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={showSelfDemotionConfirm}
        onOpenChange={setShowSelfDemotionConfirm}
        onConfirm={handleSelfDemotionConfirm}
        title="Confirm Self-Demotion"
        description="You are changing your own role away from administrator. You may lose access to these settings. Continue?"
        confirmText="Continue"
        variant="destructive"
      />
    </div>
  );
};
