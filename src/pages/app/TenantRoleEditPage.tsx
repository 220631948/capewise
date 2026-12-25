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
 *   - Toggle dataset CRUD and feature permissions
 *   - Validate that only organization owners can modify roles
 *   - Create or update the role via tenancy library
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app/roles/new and /app/roles/:roleId/edit; UI over
 *   @/lib/tenancy role operations.
 *
 * KEY ELEMENTS:
 *   - TenantRoleEditPage component (named export)
 *   - AVAILABLE_PERMISSIONS constant (permission catalog)
 *   - togglePermission / handleSave flows
 *
 * DEPENDENCIES:
 *   - @/lib/tenancy (getTenantRoles, createTenantRole, updateTenantRole)
 *   - @/contexts/useProfile
 *   - @/components/ui (Button, Input)
 *   - lucide-react icons; react-router useParams/useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     roleId route param; selected permission ids; role name/description
 *   Output:
 *     createTenantRole / updateTenantRole writes; navigation to /app/roles
 *
 * CHANGE NOTES:
 *   - 2026-10-17: Treat the parameterless /app/roles/new route as creation,
 *     so it renders its empty form instead of waiting for a role lookup forever.
 *   - Only the organization 'owner' role may save changes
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
import { canManageRoles } from '@/lib/roles';
import { getTenantRoles, createTenantRole, updateTenantRole } from '@/lib/tenancy';
import { cn } from '@/lib/utils';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export const TenantRoleEditPage: React.FC = () => {
  const { roleId } = useParams();
  const isNewRole = !roleId || roleId === 'new';
  useRouteMeta({
    title: isNewRole ? 'Create Custom Role — CapeWise GIS' : 'Edit Custom Role — CapeWise GIS',
  });
  const navigate = useNavigate();
  const { profile } = useProfile();

  const AVAILABLE_PERMISSIONS = [
    { id: 'read_map', name: 'Read Map', description: 'Can view the map and layer data' },
    {
      id: 'import_geojson',
      name: 'Import GeoJSON',
      description: 'Can upload and process custom spatial data',
    },
    {
      id: 'create_annotations',
      name: 'Create Annotations',
      description: 'Can add notes and observations to features',
    },
    {
      id: 'create_drawings',
      name: 'Create Drawings',
      description: 'Can use drawing tools to create custom shapes',
    },
    {
      id: 'verify_data',
      name: 'Verify Data',
      description: 'Can perform OSINT verification and location overrides',
    },
    {
      id: 'export_data',
      name: 'Export Data',
      description: 'Can export maps as PDF or feature snapshots',
    },
    {
      id: 'manage_users',
      name: 'Manage Users',
      description: 'Can invite members and change roles',
    },
    {
      id: 'manage_billing',
      name: 'Manage Billing',
      description: 'Can view and update subscription details',
    },

    // Dataset CRUD Bounds
    {
      id: 'create:parcels',
      name: 'Create Parcels',
      description: 'Can add new land parcel boundaries',
    },
    {
      id: 'read:parcels',
      name: 'Read Parcels',
      description: 'Can view detailed land parcel attributes',
    },
    {
      id: 'update:parcels',
      name: 'Update Parcels',
      description: 'Can modify existing land parcel coordinates or tags',
    },
    {
      id: 'delete:parcels',
      name: 'Delete Parcels',
      description: 'Can remove land parcel definitions',
    },

    {
      id: 'create:val_bands',
      name: 'Create Valuation Bands',
      description: 'Can add statutory sliding municipal tariff slabs',
    },
    {
      id: 'read:val_bands',
      name: 'Read Valuation Bands',
      description: 'Can view municipal valuation schedules',
    },
    {
      id: 'update:val_bands',
      name: 'Update Valuation Bands',
      description: 'Can modify tax slabs and service rates',
    },
    {
      id: 'delete:val_bands',
      name: 'Delete Valuation Bands',
      description: 'Can remove tax tier definitions',
    },

    {
      id: 'create:zoning',
      name: 'Create Zoning Schemes',
      description: 'Can define new development scheme codes',
    },
    {
      id: 'read:zoning',
      name: 'Read Zoning Schemes',
      description: 'Can view administrative zoning overlays',
    },
    {
      id: 'update:zoning',
      name: 'Update Zoning Schemes',
      description: 'Can change zoning rules and classification tags',
    },
    {
      id: 'delete:zoning',
      name: 'Delete Zoning Schemes',
      description: 'Can delete zoning classifications',
    },

    {
      id: 'create:leads',
      name: 'Create Property Leads',
      description: 'Can add commercial real-estate opportunities',
    },
    {
      id: 'read:leads',
      name: 'Read Property Leads',
      description: 'Can view commercial buyer/seller lead metadata',
    },
    {
      id: 'update:leads',
      name: 'Update Property Leads',
      description: 'Can update lead status or assign leads',
    },
    {
      id: 'delete:leads',
      name: 'Delete Property Leads',
      description: 'Can remove lead files from database',
    },
  ];

  const [selectedPerms, setSelectedPerms] = useState<string[]>([]);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');

  const [loading, setLoading] = useState(!isNewRole);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadRole() {
      if (isNewRole) {
        setLoading(false);
        return;
      }
      if (profile?.tenantId && roleId && roleId !== 'new') {
        try {
          const r = await getTenantRoles(profile.tenantId);
          const target = r.find((role) => role.id === roleId);
          if (target) {
            if (target.isSystem) {
              setError('System roles cannot be edited.');
            } else {
              setRoleName(target.name);
              setRoleDesc(target.description);
              setSelectedPerms(target.permissions);
            }
          } else {
            setError('Role not found.');
          }
        } catch (err: any) {
          setError(err.message || 'Failed to load role');
        } finally {
          setLoading(false);
        }
      }
    }
    loadRole();
  }, [profile, roleId, isNewRole]);

  const togglePermission = (permId: string) => {
    setSelectedPerms((prev) =>
      prev.includes(permId) ? prev.filter((id) => id !== permId) : [...prev, permId]
    );
  };

  const handleSave = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!profile?.tenantId) return;

    if (!canManageRoles(profile?.role)) {
      setError('Only a super admin can modify roles.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (roleId && roleId !== 'new') {
        await updateTenantRole(profile.tenantId, roleId, {
          name: roleName,
          description: roleDesc,
          permissions: selectedPerms,
        });
      } else {
        await createTenantRole(profile.tenantId, {
          name: roleName,
          description: roleDesc,
          permissions: selectedPerms,
          color: 'bg-primary-100 text-primary-700 border-primary-200',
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

  return (
    <div className="p-8 max-w-3xl mx-auto space-y-8 font-sans">
      <div>
        <button
          onClick={() => navigate('/app/roles')}
          className="flex items-center text-sm text-surface-500 hover:text-surface-900 transition-colors mb-4"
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
                <label
                  htmlFor="role-name-input"
                  className="block text-xs font-bold uppercase tracking-widest text-surface-400 mb-2 ml-1"
                >
                  Role Name
                </label>
                <Input
                  id="role-name-input"
                  type="text"
                  placeholder="e.g. Field Surveyor"
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  required
                  className="bg-surface-50 border-surface-200"
                  disabled={!!error && roleId !== 'new'}
                />
              </div>

              <div>
                <label
                  htmlFor="role-desc-input"
                  className="block text-xs font-bold uppercase tracking-widest text-surface-400 mb-2 ml-1"
                >
                  Brief Description
                </label>
                <Input
                  id="role-desc-input"
                  type="text"
                  placeholder="e.g. Can view maps and collect field data"
                  value={roleDesc}
                  onChange={(e) => setRoleDesc(e.target.value)}
                  required
                  className="bg-surface-50 border-surface-200"
                  disabled={!!error && roleId !== 'new'}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-widest text-surface-400 mb-4 ml-1">
                Assigned Capabilities
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {AVAILABLE_PERMISSIONS.map((perm) => (
                  <label
                    key={perm.id}
                    className={cn(
                      'flex items-start gap-3 p-3 rounded-xl border transition-all cursor-pointer select-none',
                      selectedPerms.includes(perm.id)
                        ? 'bg-primary-50 border-primary-200 shadow-sm'
                        : 'bg-surface-50 border-surface-200 hover:bg-surface-50'
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={selectedPerms.includes(perm.id)}
                      onChange={() => togglePermission(perm.id)}
                      className="mt-1 h-4 w-4 rounded border-surface-300 text-primary-600 focus:ring-primary-500"
                    />
                    <div className="flex-1 min-w-0">
                      <p
                        className={cn(
                          'text-sm font-bold',
                          selectedPerms.includes(perm.id) ? 'text-primary-900' : 'text-surface-900'
                        )}
                      >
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
          </div>

          <div className="bg-surface-50 -mx-6 -mb-6 p-6 mt-8 flex justify-end gap-3 border-t border-surface-200">
            <Button
              type="button"
              variant="ghost"
              onClick={() => navigate('/app/roles')}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="lg"
              className="bg-primary-600 hover:bg-primary-700 text-white min-w-[120px]"
              disabled={saving || (!!error && roleId !== 'new')}
            >
              {saving ? 'Saving...' : roleId === 'new' ? 'Create Role' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
