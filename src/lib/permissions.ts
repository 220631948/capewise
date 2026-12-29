/**
 * ============================================================
 * FILE: src/lib/permissions.ts
 * PURPOSE:
 *   Single canonical catalog of all 24 CapeWise platform permissions (8 feature
 *   permissions + 16 dataset CRUD permissions) grouped by category, along with
 *   pure helpers to compute effective permissions for each canonical role.
 *
 * RESPONSIBILITIES:
 *   - Define PermissionDefinition and PermissionCategory types
 *   - Export PERMISSION_CATEGORIES and flattened CANONICAL_PERMISSIONS (24 items)
 *   - Compute effective granted permissions from a user's canonical role and
 *     optional explicit permission overrides
 *
 * ARCHITECTURE ROLE:
 *   Pure leaf domain module consumed by TenantRoleEditPage.tsx,
 *   TenantPermissionsPage.tsx, and src/lib/tenancy.ts so role creation and
 *   permission inspection share one authoritative permission catalog.
 *
 * KEY ELEMENTS:
 *   - PermissionDefinition, PermissionCategory (types)
 *   - PERMISSION_CATEGORIES, CANONICAL_PERMISSIONS (constants)
 *   - STANDARD_USER_DEFAULT_PERMISSIONS, TENANT_ADMIN_DEFAULT_PERMISSIONS
 *   - getEffectivePermissionsForRole (helper)
 *
 * DEPENDENCIES:
 *   - @/lib/roles (normalizeRole)
 *
 * DATA FLOW:
 *   Input:
 *     Canonical or legacy role string and optional explicit permission list
 *   Output:
 *     Categorized permission metadata and Set<string> of granted permission IDs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted unified 24-permission catalog from tenancy.ts (8
 *     feature permissions) and TenantRoleEditPage.tsx (16 dataset CRUD
 *     permissions) to eliminate drift with TenantPermissionsPage.tsx.
 *
 * AI AGENT NOTES:
 *   - Keep total canonical permissions aligned across role creation, permission
 *     reference views, and server-side RBAC checks.
 * ============================================================
 */

import { normalizeRole } from '@/lib/roles';

export interface PermissionDefinition {
  id: string;
  name: string;
  description: string;
  category: string;
}

export interface PermissionCategory {
  id: string;
  group: string;
  description: string;
  permissions: readonly PermissionDefinition[];
}

export const PERMISSION_CATEGORIES: readonly PermissionCategory[] = [
  {
    id: 'map_and_spatial',
    group: 'Map & Spatial Tools',
    description: 'Core interactive map viewing, spatial imports, annotations, drawings, and exports.',
    permissions: [
      {
        id: 'read_map',
        name: 'Read Map',
        description: 'Can view the map and layer data',
        category: 'Map & Spatial Tools',
      },
      {
        id: 'import_geojson',
        name: 'Import GeoJSON',
        description: 'Can upload and process custom spatial data',
        category: 'Map & Spatial Tools',
      },
      {
        id: 'create_annotations',
        name: 'Create Annotations',
        description: 'Can add notes and observations to features',
        category: 'Map & Spatial Tools',
      },
      {
        id: 'create_drawings',
        name: 'Create Drawings',
        description: 'Can use drawing tools to create custom shapes',
        category: 'Map & Spatial Tools',
      },
      {
        id: 'export_data',
        name: 'Export Data',
        description: 'Can export maps as PDF or feature snapshots',
        category: 'Map & Spatial Tools',
      },
    ],
  },
  {
    id: 'verification_and_admin',
    group: 'Verification & Administration',
    description: 'Data verification controls, team membership management, and workspace billing.',
    permissions: [
      {
        id: 'verify_data',
        name: 'Verify Data',
        description: 'Can perform OSINT verification and location overrides',
        category: 'Verification & Administration',
      },
      {
        id: 'manage_users',
        name: 'Manage Users',
        description: 'Can invite members and change roles',
        category: 'Verification & Administration',
      },
      {
        id: 'manage_billing',
        name: 'Manage Billing',
        description: 'Can view and update subscription details',
        category: 'Verification & Administration',
      },
    ],
  },
  {
    id: 'dataset_parcels',
    group: 'Land Parcels Registry',
    description: 'Dataset-level create, read, update, and delete controls for land parcels.',
    permissions: [
      {
        id: 'create:parcels',
        name: 'Create Parcels',
        description: 'Can add new land parcel boundaries',
        category: 'Land Parcels Registry',
      },
      {
        id: 'read:parcels',
        name: 'Read Parcels',
        description: 'Can view detailed land parcel attributes',
        category: 'Land Parcels Registry',
      },
      {
        id: 'update:parcels',
        name: 'Update Parcels',
        description: 'Can modify existing land parcel coordinates or tags',
        category: 'Land Parcels Registry',
      },
      {
        id: 'delete:parcels',
        name: 'Delete Parcels',
        description: 'Can remove land parcel definitions',
        category: 'Land Parcels Registry',
      },
    ],
  },
  {
    id: 'dataset_val_bands',
    group: 'Valuation Bands',
    description: 'Dataset-level controls for statutory municipal valuation tariff bands.',
    permissions: [
      {
        id: 'create:val_bands',
        name: 'Create Valuation Bands',
        description: 'Can add statutory sliding municipal tariff slabs',
        category: 'Valuation Bands',
      },
      {
        id: 'read:val_bands',
        name: 'Read Valuation Bands',
        description: 'Can view municipal valuation schedules',
        category: 'Valuation Bands',
      },
      {
        id: 'update:val_bands',
        name: 'Update Valuation Bands',
        description: 'Can modify tax slabs and service rates',
        category: 'Valuation Bands',
      },
      {
        id: 'delete:val_bands',
        name: 'Delete Valuation Bands',
        description: 'Can remove tax tier definitions',
        category: 'Valuation Bands',
      },
    ],
  },
  {
    id: 'dataset_zoning',
    group: 'Zoning Schemes',
    description: 'Dataset-level controls for administrative zoning overlays and scheme codes.',
    permissions: [
      {
        id: 'create:zoning',
        name: 'Create Zoning Schemes',
        description: 'Can define new development scheme codes',
        category: 'Zoning Schemes',
      },
      {
        id: 'read:zoning',
        name: 'Read Zoning Schemes',
        description: 'Can view administrative zoning overlays',
        category: 'Zoning Schemes',
      },
      {
        id: 'update:zoning',
        name: 'Update Zoning Schemes',
        description: 'Can change zoning rules and classification tags',
        category: 'Zoning Schemes',
      },
      {
        id: 'delete:zoning',
        name: 'Delete Zoning Schemes',
        description: 'Can delete zoning classifications',
        category: 'Zoning Schemes',
      },
    ],
  },
  {
    id: 'dataset_leads',
    group: 'Property Leads',
    description: 'Dataset-level controls for commercial real-estate lead records.',
    permissions: [
      {
        id: 'create:leads',
        name: 'Create Property Leads',
        description: 'Can add commercial real-estate opportunities',
        category: 'Property Leads',
      },
      {
        id: 'read:leads',
        name: 'Read Property Leads',
        description: 'Can view commercial buyer/seller lead metadata',
        category: 'Property Leads',
      },
      {
        id: 'update:leads',
        name: 'Update Property Leads',
        description: 'Can update lead status or assign leads',
        category: 'Property Leads',
      },
      {
        id: 'delete:leads',
        name: 'Delete Property Leads',
        description: 'Can remove lead files from database',
        category: 'Property Leads',
      },
    ],
  },
] as const;

export const CANONICAL_PERMISSIONS: readonly PermissionDefinition[] = PERMISSION_CATEGORIES.flatMap(
  (category) => category.permissions
);

export const STANDARD_USER_DEFAULT_PERMISSIONS: readonly string[] = [
  'read_map',
  'import_geojson',
  'create_annotations',
  'create_drawings',
  'export_data',
  'read:parcels',
  'read:val_bands',
  'read:zoning',
  'read:leads',
];

export const TENANT_ADMIN_DEFAULT_PERMISSIONS: readonly string[] = CANONICAL_PERMISSIONS.map(
  (perm) => perm.id
);

export const SUPER_ADMIN_DEFAULT_PERMISSIONS: readonly string[] = CANONICAL_PERMISSIONS.map(
  (perm) => perm.id
);

/**
 * Compute the effective set of canonical permission IDs granted to a user based
 * on their canonical role (`super_admin`, `tenant_admin`, `standard_user`) and
 * any explicit per-user permission overrides (e.g., `crudPermissions` or custom
 * role grants).
 */
export function getEffectivePermissionsForRole(
  rawRole: unknown,
  extraPermissions?: readonly string[] | null
): Set<string> {
  const canonicalRole = normalizeRole(rawRole);
  const granted = new Set<string>();

  if (canonicalRole === 'super_admin') {
    for (const id of SUPER_ADMIN_DEFAULT_PERMISSIONS) granted.add(id);
  } else if (canonicalRole === 'tenant_admin') {
    for (const id of TENANT_ADMIN_DEFAULT_PERMISSIONS) granted.add(id);
  } else {
    for (const id of STANDARD_USER_DEFAULT_PERMISSIONS) granted.add(id);
  }

  if (Array.isArray(extraPermissions)) {
    for (const perm of extraPermissions) {
      if (typeof perm === 'string' && perm.trim()) {
        granted.add(perm.trim());
      }
    }
  }

  return granted;
}
