/**
 * ============================================================
 * FILE: src/pages/app/TenantRolesPage.tsx
 * PURPOSE:
 *   Tenant role management page listing custom and system roles with user
 *   counts and permission badges. Supports creating new roles and deleting
 *   custom roles (role-gated).
 *
 * RESPONSIBILITIES:
 *   - List tenant roles and associated user counts
 *   - Render categorized permission badges per role
 *   - Delete custom roles with confirmation
 *   - Navigate to role create/edit pages
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app/roles; UI over @/lib/tenancy role queries.
 *
 * KEY ELEMENTS:
 *   - TenantRolesPage component (named export)
 *   - handleDeleteRole with confirmation
 *   - renderPermissionBadge clustering helper
 *
 * DEPENDENCIES:
 *   - @/lib/tenancy (getTenantRoles, deleteTenantRole, getTenantUsers, TenantRole)
 *   - @/contexts/useProfile
 *   - @/components/ui/Button
 *   - lucide-react icons; react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     profile.tenantId; Firestore roles and users via tenancy lib
 *   Output:
 *     Role list UI; delete writes; navigation to role editor
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added try/catch/finally error handling with InlineAlert and Retry
 *     button on role/user loading, and updated getUserCount to match custom roles
 *     via customRoleId and canonical roles via normalizeRole.
 *   - Delete feedback via ConfirmDialog + useToast (no native confirm()/alert()).
 *
 * AI AGENT NOTES:
 *   - canManage gate covers super_admin, tenant_admin, owner, and admin
 * ============================================================
 */
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router';
import { ShieldCheck, Info, Plus, Trash2, Edit2, Shield, Settings } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { ActionItemContext } from '@/components/ui/ActionItemContext';
import { useProfile } from '@/contexts/useProfile';
import { canManageTeamMembers, normalizeRole } from '@/lib/roles';
import { getTenantRoles, deleteTenantRole, TenantRole, getTenantUsers } from '@/lib/tenancy';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/useToast';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useActionLabelIds } from '@/hooks/useActionLabelIds';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';

export interface TenantRolesPageProps {
  loadRoles?: (tenantId: string) => Promise<TenantRole[]>;
  loadUsers?: (tenantId?: string | null) => Promise<any[]>;
  deleteRole?: (tenantId: string, roleId: string) => Promise<void>;
}

export const TenantRolesPage: React.FC<TenantRolesPageProps> = ({
  loadRoles = getTenantRoles,
  loadUsers = getTenantUsers,
  deleteRole = deleteTenantRole,
}) => {
  useRouteMeta({ title: 'Roles & Custom Permissions — CapeWise GIS' });
  const navigate = useNavigate();
  const { profile, isSuperAdmin } = useProfile();
  const canManage = canManageTeamMembers(profile?.role);
  const [roles, setRoles] = useState<TenantRole[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { toast } = useToast();
  const [roleToDelete, setRoleToDelete] = useState<TenantRole | null>(null);
  const [isDeletingRole, setIsDeletingRole] = useState(false);
  const roleIds = useActionLabelIds('tenant-role');
  const rolesHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const deletableRoleIds = useMemo(
    () => roles.filter((r) => !r.isSystem).map((r) => r.id),
    [roles],
  );
  const {
    registerItemRef: registerRoleRef,
    prepareDeleteFocus: prepareRoleDeleteFocus,
    onDialogCloseAutoFocus: handleRoleDialogCloseAutoFocus,
  } = useListDeletionFocus<HTMLButtonElement>({
    itemKeys: deletableRoleIds,
    fallbackRef: rolesHeadingRef,
  });

  const loadData = useCallback(async () => {
    if (!profile?.tenantId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [r, u] = await Promise.all([
        loadRoles(profile.tenantId),
        loadUsers(profile.tenantId),
      ]);
      setRoles(r);
      setUsers(u);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load workspace roles.');
    } finally {
      setLoading(false);
    }
  }, [profile?.tenantId, loadRoles, loadUsers]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleDeleteRole = (role: TenantRole) => {
    setRoleToDelete(role);
  };

  const handleDeleteRoleConfirm = async () => {
    if (!profile?.tenantId || !canManage || !roleToDelete || isDeletingRole) return;
    const target = roleToDelete;
    setIsDeletingRole(true);
    try {
      await deleteRole(profile.tenantId, target.id);
      const r = await loadRoles(profile.tenantId);
      prepareRoleDeleteFocus(target.id);
      setRoles(r);
      toast({
        title: "Role deleted",
        description: `Custom role "${target.name}" has been successfully deleted.`,
        variant: "success",
      });
    } catch (err: unknown) {
      toast({
        title: "Failed to delete role",
        description: err instanceof Error ? err.message : "Failed to delete role",
        variant: "destructive",
      });
    } finally {
      setIsDeletingRole(false);
      setRoleToDelete(null);
    }
  };

  const getUserCount = (role: TenantRole) => {
    if (!role.isSystem) {
      return users.filter((u) => u.customRoleId === role.id).length;
    }
    return users.filter((u) => !u.customRoleId && normalizeRole(u.role) === role.id).length;
  };

  // Miller's Law: Helper to cluster/chunk permission strings visually
  const renderPermissionBadge = (perm: string) => {
    const isMap = perm.includes('map') || perm.includes('geojson') || perm.includes('drawing');
    const isAnalysis = perm.includes('analysis') || perm.includes('verify') || perm.includes('osint');
    const isAdmin = perm.includes('user') || perm.includes('billing') || perm.includes('setting');

    let categoryColor = "bg-surface-50 text-surface-700 border-surface-200";
    if (isMap) categoryColor = "bg-primary-tint text-fg-primary-tint border-primary-tint";
    if (isAnalysis) categoryColor = "bg-state-success-bg text-state-success border-state-success-border";
    if (isAdmin) categoryColor = "bg-primary-tint text-fg-primary-tint border-primary-tint";

    return (
      <div 
        key={perm} 
        className={`flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-semibold ${categoryColor} select-none`}
      >
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
        <span className="capitalize">{perm.replace(/_/g, ' ')}</span>
      </div>
    );
  };

  if (loading) {
    return (
      <div id="roles-loading" role="status" aria-live="polite" className="p-8 flex flex-col justify-center items-center py-24 space-y-4">
        <h1 className="sr-only">Loading roles and custom permissions</h1>
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
        <p className="text-sm font-mono text-surface-500 uppercase tracking-widest animate-pulse">Querying Access Schema Matrix...</p>
      </div>
    );
  }

  return (
    <div id="roles-container" className="p-8 max-w-6xl mx-auto space-y-8 font-sans">
      {/* Page Header Section */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-surface-100 pb-6">
        <div className="space-y-1">
          <h1
            ref={rolesHeadingRef}
            tabIndex={-1}
            className="text-3xl font-extrabold text-surface-900 tracking-tight font-display flex items-center gap-2 focus:outline-none"
          >
            <Shield className="w-8 h-8 text-primary-600 text-primary-600" />
            Roles & Custom Permissions
          </h1>
          <p className="text-surface-500 text-sm">
            Control data segregation, GIS layers isolation levels, and team capabilities.
          </p>
          <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-100 text-surface-800 text-xs border border-surface-200">
            <span className="font-semibold">Current Session Active Role:</span>
            <span className="font-mono bg-surface-50 px-1.5 py-0.5 rounded border border-surface-300 font-bold uppercase text-[10px] text-primary-700">
              {profile?.role || 'user'}
            </span>
            {isSuperAdmin && <span className="text-[10px] bg-state-error-bg text-state-error px-1 border border-state-error-border rounded uppercase font-extrabold ml-1">Admin Override</span>}
          </div>
        </div>
        {canManage && (
          <Button 
            onClick={() => navigate('/app/roles/new')} 
            className="bg-primary-600 hover:bg-primary-700 text-white font-bold px-5 py-2.5 rounded-xl text-sm shadow-md flex items-center gap-2 cursor-pointer min-h-[44px]"
          >
            <Plus className="w-4.5 h-4.5" /> 
            Create Custom Role
          </Button>
        )}
      </div>

      {loadError && (
        <InlineAlert variant="error" title="Failed to load roles" className="p-4 text-sm">
          <p>{loadError}</p>
          <div className="mt-2">
            <Button type="button" size="sm" variant="outline" onClick={loadData}>
              Retry
            </Button>
          </div>
        </InlineAlert>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
        
        {/* Roles Details Column (Gestalt Principles: Common Region) */}
        <div className="lg:col-span-3 space-y-6">
          {roles.map(role => {
            const itemIds = roleIds.forItem(role.id);
            const editAction = itemIds.action('edit');
            const deleteAction = itemIds.action('delete');
            return (
            <div 
              key={role.id} 
              className="bg-surface-50 p-6 rounded-2xl border border-surface-200 shadow-xs hover:shadow-md transition-shadow group relative overflow-hidden flex flex-col justify-between"
            >
              {/* Decorative background element for system roles */}
              {role.isSystem && (
                <div className="absolute top-0 right-0 p-4 opacity-5 pointer-events-none">
                  <ShieldCheck className="w-24 h-24 text-primary-900" />
                </div>
              )}
               
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 id={itemIds.headingId} className="text-lg font-bold text-surface-900 capitalize tracking-tight">{role.name}</h2>
                      <span className="text-[10px] uppercase font-bold tracking-wider px-2.5 py-0.5 rounded-full bg-surface-100 text-surface-600 font-mono">
                         {getUserCount(role)} assigned
                      </span>
                      {role.isSystem && (
                        <span className="text-[10px] uppercase font-extrabold tracking-wider px-2 py-0.5 rounded-full bg-primary-tint text-fg-primary-tint border border-primary-tint font-mono">
                          System Default
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-surface-500 leading-relaxed max-w-2xl">{role.description}</p>
                  </div>

                  {/* Desktop view actions block (Fitts's Law: Accessible targets) */}
                  {canManage && !role.isSystem && (
                    <div className="flex gap-1.5 shrink-0 opacity-100 sm:reveal-on-hover-or-focus">
                      <button
                        type="button"
                        onClick={() => navigate(`/app/roles/${role.id}/edit`)}
                        aria-labelledby={editAction.labelledBy}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary-tint hover:bg-primary-tint-strong text-fg-primary-tint font-bold text-xs cursor-pointer border border-primary-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span id={editAction.labelId}>Edit</span>
                        <ActionItemContext itemName={role.name} />
                      </button>
                      <button
                        ref={registerRoleRef(role.id)}
                        type="button"
                        onClick={() => handleDeleteRole(role)}
                        aria-labelledby={deleteAction.labelledBy}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-state-error-bg hover:bg-state-error/15 text-state-error hover:text-state-error font-bold text-xs cursor-pointer border border-state-error-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span id={deleteAction.labelId}>Delete</span>
                        <ActionItemContext itemName={role.name} />
                      </button>
                    </div>
                  )}
                </div>

                <div className="pt-4 border-t border-surface-100">
                  <h3 className="text-[10px] font-bold uppercase tracking-widest text-fg-secondary mb-3 font-mono">
                     Assigned Capabilities & Scopes
                  </h3>
                  <div className="flex flex-wrap gap-2">
                     {role.permissions.map(perm => renderPermissionBadge(perm))}
                     {role.permissions.length === 0 && (
                       <span className="text-xs text-fg-secondary italic">No specific privileges mapped to this role.</span>
                     )}
                  </div>
                </div>
              </div>
            </div>
            );
          })}
        </div>

        {/* Informational Guidelines Side Column */}
        <div className="space-y-6">
          <div className="bg-primary-900 text-primary-50 p-6 rounded-2xl shadow-lg space-y-4 border border-primary-800">
            <div className="w-10 h-10 bg-white/10 rounded-xl flex items-center justify-center">
              <Info className="w-5 h-5 text-primary-200" />
            </div>
            <h2 className="font-bold text-sm tracking-tight">Enterprise ABAC Enforcement</h2>
            <p className="text-xs text-primary-100 leading-relaxed">
              Permissions are actively asserted across standard client routing and deep inside secure server API proxy layers. Multi-tenant segmentation ensures strict data boundaries.
            </p>
          </div>

          <div className="bg-surface-50 border border-surface-200 p-6 rounded-2xl space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-widest text-surface-500 flex items-center gap-1.5">
              <Settings className="w-3.5 h-3.5" />
              Usage Instructions
            </h2>
            <div className="space-y-4">
              <div className="flex gap-3">
                <div className="w-6 h-6 rounded-full bg-primary-tint-strong text-fg-primary-tint flex items-center justify-center text-[10px] font-bold shrink-0">1</div>
                <p className="text-[11px] text-surface-600 leading-normal">
                  <strong>Standard Analysts</strong> should be assigned the general analysis and spatial draw permissions.
                </p>
              </div>
              <div className="flex gap-3">
                <div className="w-6 h-6 rounded-full bg-primary-tint-strong text-fg-primary-tint flex items-center justify-center text-[10px] font-bold shrink-0">2</div>
                <p className="text-[11px] text-surface-600 leading-normal">
                  Avoid giving <strong>Viewer</strong> accounts import and write privileges to safeguard original CoCT statutory valuation registries.
                </p>
              </div>
            </div>
          </div>
        </div>

      </div>

      <ConfirmDialog
        open={!!roleToDelete}
        onOpenChange={(o) => !o && !isDeletingRole && setRoleToDelete(null)}
        onConfirm={handleDeleteRoleConfirm}
        isLoading={isDeletingRole}
        onCloseAutoFocus={handleRoleDialogCloseAutoFocus}
        fallbackFocusRef={rolesHeadingRef}
        title="Delete Custom Role"
        description={`Are you sure you want to delete the custom role "${roleToDelete?.name}"? This cannot be undone.`}
        confirmText="Delete"
        variant="destructive"
      />
    </div>
  );
};
