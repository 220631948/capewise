/**
 * ============================================================
 * FILE: src/pages/app/TenantRoleEditPage.tsx
 * PURPOSE:
 *   Create or edit a tenant custom role. Loads an existing role's details,
 *   exposes the full permission catalog as toggles, and persists via the
 *   tenancy library. System roles are read-only and non-editable.
 *
 * RESPONSIBILITIES:
 *   - Load role details for editing (or initialize empty for new roles)
 *   - Toggle dataset CRUD and feature permissions from PERMISSION_CATEGORIES
 *   - Validate that tenant_admin or super_admin can modify custom roles
 *   - Create or update the role via tenancy library
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app/roles/new and /app/roles/:roleId/edit; UI over
 *   @/lib/tenancy role operations.
 *
 * KEY ELEMENTS:
 *   - TenantRoleEditPage component (named export)
 *   - PERMISSION_CATEGORIES consumption (24 canonical permissions)
 *   - togglePermission / handleSave flows
 *
 * DEPENDENCIES:
 *   - @/lib/tenancy (getTenantRoles, createTenantRole, updateTenantRole)
 *   - @/lib/permissions (PERMISSION_CATEGORIES)
 *   - @/lib/roles (canManageTeamMembers)
 *   - @/contexts/useProfile
 *   - @/components/ui (Button, Input, InlineAlert)
 *   - lucide-react icons; react-router useParams/useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     roleId route param; selected permission ids; role name/description
 *   Output:
 *     createTenantRole / updateTenantRole writes; navigation to /app/roles
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Aligned submit guard with canManageTeamMembers (matching
 *     TenantRolesPage and firestore.rules /tenants/{tenantId}/roles/{roleId}),
 *     switched to shared ALL_PERMISSIONS catalog, and replaced roleId === 'new'
 *     checks with isNewRole so /app/roles/new renders "Create Role" and never
 *     locks inputs on error.
 *   - 2026-10-17: Treat the parameterless /app/roles/new route as creation,
 *     so it renders its empty form instead of waiting for a role lookup forever.
 *   - System roles cannot be edited
 *   - 2026-09-04 UI/UX: name/description labels explicitly associated (htmlFor).
 *
 * AI AGENT NOTES:
 *   - Permission ids include both feature and dataset-CRUD (create:parcels) forms
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useProfile } from '@/contexts/useProfile';
import { canManageTeamMembers } from '@/lib/roles';
import { PERMISSION_CATEGORIES } from '@/lib/permissions';
import { getTenantRoles, createTenantRole, updateTenantRole, type TenantRole } from '@/lib/tenancy';
import { cn } from '@/lib/utils';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface TenantRoleEditPageProps {
  loadRoles?: (tenantId: string) => Promise<TenantRole[]>;
  createRole?: (tenantId: string, role: Omit<TenantRole, 'id'>) => Promise<string>;
  updateRole?: (tenantId: string, roleId: string, data: Partial<TenantRole>) => Promise<void>;
}

export const TenantRoleEditPage: React.FC<TenantRoleEditPageProps> = ({
  loadRoles = getTenantRoles,
  createRole = createTenantRole,
  updateRole = updateTenantRole,
}) => {
  const { roleId } = useParams();
  const isNewRole = !roleId || roleId === 'new';
  useRouteMeta({
    title: isNewRole ? 'Create Custom Role — CapeWise GIS' : 'Edit Custom Role — CapeWise GIS',
  });
  const navigate = useNavigate();
  const { profile } = useProfile();

  const [selectedPerms, setSelectedPerms] = useState<string[]>([]);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  
  const [loading, setLoading] = useState(!isNewRole);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isReadOnly, setIsReadOnly] = useState(false);

  useEffect(() => {
    async function loadRole() {
      if (isNewRole) {
        setIsReadOnly(false);
        setLoading(false);
        return;
      }
      if (profile?.tenantId && !isNewRole && roleId) {
        try {
          const r = await loadRoles(profile.tenantId);
          const target = r.find(role => role.id === roleId);
          if (target) {
            if (target.isSystem) {
              setError('System roles cannot be edited.');
              setIsReadOnly(true);
            } else {
              setRoleName(target.name);
              setRoleDesc(target.description);
              setSelectedPerms(target.permissions);
              setIsReadOnly(false);
            }
          } else {
            setError('Role not found.');
            setIsReadOnly(true);
          }
        } catch (err: any) {
          setError(err.message || 'Failed to load role');
          setIsReadOnly(true);
        } finally {
          setLoading(false);
        }
      } else {
        setLoading(false);
      }
    }
    loadRole();
  }, [profile, roleId, isNewRole, loadRoles]);

  const togglePermission = (permId: string) => {
    setSelectedPerms(prev => 
      prev.includes(permId) ? prev.filter(id => id !== permId) : [...prev, permId]
    );
  };

  const handleSave = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!profile?.tenantId) return;
    
    if (!canManageTeamMembers(profile?.role)) {
      setError('Only a tenant admin or super admin can modify roles.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (!isNewRole && roleId) {
        await updateRole(profile.tenantId, roleId, {
          name: roleName,
          description: roleDesc,
          permissions: selectedPerms,
        });
      } else {
        await createRole(profile.tenantId, {
          name: roleName,
          description: roleDesc,
          permissions: selectedPerms,
          color: 'bg-primary-100 text-primary-700 border-primary-200'
        });
      }
      navigate('/app/roles');
    } catch (err: any) {
      setError(err.message || 'Failed to save role');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="p-8 max-w-4xl mx-auto flex justify-center py-20">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    );
  }

  const formLocked = isReadOnly && !isNewRole;

  return (
    <div className="p-8 max-w-3xl mx-auto space-y-8 font-sans">
      <div>
        <button 
          type="button"
          onClick={() => navigate('/app/roles')}
          className="flex min-h-6 items-center text-sm text-surface-500 hover:text-surface-900 transition-colors mb-4"
        >
          <ArrowLeft className="w-4 h-4 mr-1" />
          Back to Roles
        </button>
        <h1 className="text-3xl font-bold text-surface-900 mb-2">
          {isNewRole ? 'Create Custom Role' : 'Edit Custom Role'}
        </h1>
        <p className="text-surface-500">Define access permissions for this role.</p>
      </div>

      <div className="bg-surface-50 rounded-2xl border border-surface-200 overflow-hidden shadow-sm">
        <form onSubmit={handleSave} className="p-6 space-y-6">
          {error && (
            <InlineAlert variant="error" className="p-4 text-sm">
              {error}
            </InlineAlert>
          )}
          
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="role-name-input" className="block text-xs font-bold uppercase tracking-widest text-surface-400 mb-2 ml-1">Role Name</label>
                <Input
                  id="role-name-input"
                  type="text"
                  placeholder="e.g. Field Surveyor"
                  value={roleName}
                  onChange={e => setRoleName(e.target.value)}
                  required
                  className="bg-surface-50 border-surface-200"
                  disabled={formLocked}
                />
              </div>
              
              <div>
                <label htmlFor="role-desc-input" className="block text-xs font-bold uppercase tracking-widest text-surface-400 mb-2 ml-1">Brief Description</label>
                <Input
                  id="role-desc-input"
                  type="text"
                  placeholder="e.g. Can view maps and collect field data"
                  value={roleDesc}
                  onChange={e => setRoleDesc(e.target.value)}
                  required
                  className="bg-surface-50 border-surface-200"
                  disabled={formLocked}
                />
              </div>
            </div>

            <div className="space-y-5">
              <span className="block text-xs font-bold uppercase tracking-widest text-surface-400 ml-1">Assigned Capabilities</span>
              {PERMISSION_CATEGORIES.map((category) => (
                <div key={category.id} className="space-y-3">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-surface-500 ml-1">
                    {category.group}
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {category.permissions.map((perm) => (
                      <label 
                        key={perm.id} 
                        className={cn(
                          "flex items-start gap-3 p-3 rounded-xl border transition-all cursor-pointer select-none",
                          selectedPerms.includes(perm.id) 
                            ? "bg-primary-50 border-primary-200 shadow-sm" 
                            : "bg-surface-50 border-surface-200 hover:bg-surface-50"
                        )}
                      >
                        <input 
                          type="checkbox"
                          checked={selectedPerms.includes(perm.id)}
                          onChange={() => togglePermission(perm.id)}
                          disabled={formLocked}
                          className="mt-1 h-4 w-4 rounded border-border-control text-primary-600 focus:ring-primary-500"
                        />
                        <div className="flex-1 min-w-0">
                          <p className={cn("text-sm font-bold", selectedPerms.includes(perm.id) ? "text-primary-900" : "text-surface-900")}>
                            {perm.name}
                          </p>
                          <p className="text-[11px] text-surface-500 leading-tight mt-0.5">
                            {perm.description}
                          </p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-surface-50 -mx-6 -mb-6 p-6 mt-8 flex justify-end gap-3 border-t border-surface-200">
            <Button type="button" variant="ghost" onClick={() => navigate('/app/roles')} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" size="lg" className="bg-primary-600 hover:bg-primary-700 text-fg-on-primary min-w-[120px]" disabled={saving || formLocked}>
              {saving ? 'Saving...' : (isNewRole ? 'Create Role' : 'Save Changes')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
