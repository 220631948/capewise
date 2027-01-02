/**
 * ============================================================
 * FILE: src/lib/tenancy.ts
 * PURPOSE:
 *   Static tenancy model for the CapeWise RBAC system. Defines the Tenant
 *   interface, the permission flag matrix (PermissionFlags), the ordered
 *   permission list, and the helper functions used to resolve and validate
 *   permissions per role within a tenant.
 *
 * RESPONSIBILITIES:
 *   - Define Tenant and PermissionFlags types
 *   - Enumerate PERMISSION_LIST and permission-set helper functions
 *   - Resolve permission flags for tenant roles and custom permission arrays
 *
 * ARCHITECTURE ROLE:
 *   Pure domain/data module underpinning authorization checks in UI guards
 *   and tenant-scoped operations.
 *
 * KEY ELEMENTS:
 *   - Tenant, PermissionFlags, PERMISSION_LIST, PERMISSION_CATEGORIES,
 *     ALL_PERMISSIONS, CANONICAL_ROLE_CATALOG (exported)
 *   - getCanonicalRolePermissions, calculatePermissionsMask, hasPermission
 *     (exported helper functions)
 *
 * DEPENDENCIES:
 *   - ./firebase, ./safeFirestore, ./roles
 *
 * DATA FLOW:
 *   Input:
 *     roles, permissions arrays, tenant objects
 *   Output:
 *     resolved PermissionFlags, canonical role catalogs, and boolean permission checks
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Replaced legacy owner/analyst/viewer fallbacks in getTenantRoles
 *     with canonical system roles derived from CANONICAL_ROLE_CATALOG merged with
 *     workspace custom roles, added customRoleId/customRoleName support to
 *     addMemberToTenant and updateMemberRole, and protected canonical roles from deletion.
 *   - 2026-12-28: Extracted shared 24-permission PERMISSION_CATEGORIES catalog,
 *     ALL_PERMISSIONS, CANONICAL_ROLE_CATALOG, and getCanonicalRolePermissions
 *     so TenantRoleEditPage, TenantUserRolePage, and TenantPermissionsPage share
 *     a single canonical source of truth.
 *   - Replaced the previous leading comment block with this header
 *   - 2026-11-29 ADM-011: Tenant gained OPTIONAL `tier` and `contactEmail`.
 *     Both are absent-by-default and must never be synthesised by a caller.
 *
 * AI AGENT NOTES:
 *   - Permission names must stay in sync with backend role definitions
 * ============================================================
 */
import { 
  db, 
  auth 
} from './firebase';
import { doc, getDoc, collection, query, where, getDocs, serverTimestamp, increment, deleteDoc } from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';
import { normalizeRole, type CanonicalRole } from '@/lib/roles';

export interface TenantSettingsValues {
  name: string;
  primaryDomain: string;
  currency: string;
  language: string;
  timezone: string;
  mfaEnabled: boolean;
  passwordExpiration: string;
  sessionTimeout: string;
  auditLogEnabled: boolean;
  themeAccent: string;
  whiteLabeling: boolean;
  defaultZoom: string;
  logoUrl: string;
  customDisclaimer: string;
  billingLegalName: string;
  billingVatNumber: string;
  billingAddress: string;
}

export const DEFAULT_TENANT_SETTINGS: Omit<TenantSettingsValues, 'name'> = {
  primaryDomain: 'cityanalysts.com',
  currency: 'ZAR',
  language: 'English',
  timezone: 'UTC+2 (SAST)',
  mfaEnabled: true,
  passwordExpiration: '90',
  sessionTimeout: '30',
  auditLogEnabled: true,
  themeAccent: 'indigo',
  whiteLabeling: false,
  defaultZoom: '11',
  logoUrl: '',
  customDisclaimer: '',
  billingLegalName: '',
  billingVatNumber: '',
  billingAddress: '',
};

export interface Tenant {
  id: string;
  name: string;
  ownerId: string;
  createdAt: any;
  maxUsers: number;
  currentUsers: number;
  status: 'active' | 'suspended';
  workspaceType?: 'personal' | 'organization';
  // Optional commercial metadata (ADM-011). Both fields are absent-by-default:
  // they render only when a tenant document actually carries them, and no
  // fallback, placeholder, or inferred value is ever synthesised for them.
  // Adding them here does NOT seed them - existing tenant docs simply have
  // neither until an admin sets one. Do not turn this into a required field.
  tier?: 'pilot' | 'standard' | 'enterprise';
  contactEmail?: string;
  // Optional persisted organization settings (hydrated with DEFAULT_TENANT_SETTINGS when absent)
  primaryDomain?: string;
  currency?: string;
  language?: string;
  timezone?: string;
  mfaEnabled?: boolean;
  passwordExpiration?: string;
  sessionTimeout?: string;
  auditLogEnabled?: boolean;
  themeAccent?: string;
  whiteLabeling?: boolean;
  defaultZoom?: string;
  logoUrl?: string;
  customDisclaimer?: string;
  // Optional SARS tax invoice billing profile fields
  billingLegalName?: string;
  billingVatNumber?: string;
  billingAddress?: string;
}

export function resolveTenantSettings(tenant?: Partial<Tenant> | null): TenantSettingsValues {
  return {
    name: tenant?.name ?? '',
    primaryDomain: tenant?.primaryDomain ?? DEFAULT_TENANT_SETTINGS.primaryDomain,
    currency: tenant?.currency ?? DEFAULT_TENANT_SETTINGS.currency,
    language: tenant?.language ?? DEFAULT_TENANT_SETTINGS.language,
    timezone: tenant?.timezone ?? DEFAULT_TENANT_SETTINGS.timezone,
    mfaEnabled: tenant?.mfaEnabled ?? DEFAULT_TENANT_SETTINGS.mfaEnabled,
    passwordExpiration: tenant?.passwordExpiration ?? DEFAULT_TENANT_SETTINGS.passwordExpiration,
    sessionTimeout: tenant?.sessionTimeout ?? DEFAULT_TENANT_SETTINGS.sessionTimeout,
    auditLogEnabled: tenant?.auditLogEnabled ?? DEFAULT_TENANT_SETTINGS.auditLogEnabled,
    themeAccent: tenant?.themeAccent ?? DEFAULT_TENANT_SETTINGS.themeAccent,
    whiteLabeling: tenant?.whiteLabeling ?? DEFAULT_TENANT_SETTINGS.whiteLabeling,
    defaultZoom: tenant?.defaultZoom ?? DEFAULT_TENANT_SETTINGS.defaultZoom,
    logoUrl: tenant?.logoUrl ?? DEFAULT_TENANT_SETTINGS.logoUrl,
    customDisclaimer: tenant?.customDisclaimer ?? DEFAULT_TENANT_SETTINGS.customDisclaimer,
    billingLegalName: tenant?.billingLegalName ?? DEFAULT_TENANT_SETTINGS.billingLegalName,
    billingVatNumber: tenant?.billingVatNumber ?? DEFAULT_TENANT_SETTINGS.billingVatNumber,
    billingAddress: tenant?.billingAddress ?? DEFAULT_TENANT_SETTINGS.billingAddress,
  };
}

export enum PermissionFlags {
  READ_MAP = 1 << 0,
  IMPORT_GEOJSON = 1 << 1,
  CREATE_ANNOTATIONS = 1 << 2,
  CREATE_DRAWINGS = 1 << 3,
  VERIFY_DATA = 1 << 4,
  EXPORT_DATA = 1 << 5,
  MANAGE_USERS = 1 << 6,
  MANAGE_BILLING = 1 << 7,
}

export const PERMISSION_LIST = [
  { id: 'read_map', flag: PermissionFlags.READ_MAP, name: 'Read Map', description: 'Can view the map and layer data' },
  { id: 'import_geojson', flag: PermissionFlags.IMPORT_GEOJSON, name: 'Import GeoJSON', description: 'Can upload and process custom spatial data' },
  { id: 'create_annotations', flag: PermissionFlags.CREATE_ANNOTATIONS, name: 'Create Annotations', description: 'Can add notes and observations to features' },
  { id: 'create_drawings', flag: PermissionFlags.CREATE_DRAWINGS, name: 'Create Drawings', description: 'Can use drawing tools to create custom shapes' },
  { id: 'verify_data', flag: PermissionFlags.VERIFY_DATA, name: 'Verify Data', description: 'Can perform OSINT verification and location overrides' },
  { id: 'export_data', flag: PermissionFlags.EXPORT_DATA, name: 'Export Data', description: 'Can export maps as PDF or feature snapshots' },
  { id: 'manage_users', flag: PermissionFlags.MANAGE_USERS, name: 'Manage Users', description: 'Can invite members and change roles' },
  { id: 'manage_billing', flag: PermissionFlags.MANAGE_BILLING, name: 'Manage Billing', description: 'Can view and update subscription details' },
];

export interface PermissionDefinition {
  id: string;
  name: string;
  description: string;
  flag?: PermissionFlags;
}

export interface PermissionCategory {
  id: string;
  group: string;
  permissions: readonly PermissionDefinition[];
}

export const PERMISSION_CATEGORIES: readonly PermissionCategory[] = [
  {
    id: 'map_spatial',
    group: 'Map & Spatial Data',
    permissions: [
      PERMISSION_LIST[0],
      PERMISSION_LIST[1],
      PERMISSION_LIST[2],
      PERMISSION_LIST[3],
      PERMISSION_LIST[4],
      PERMISSION_LIST[5],
    ],
  },
  {
    id: 'workspace_admin',
    group: 'Workspace Administration',
    permissions: [
      PERMISSION_LIST[6],
      PERMISSION_LIST[7],
    ],
  },
  {
    id: 'dataset_parcels',
    group: 'Land Parcels Dataset',
    permissions: [
      { id: 'create:parcels', name: 'Create Parcels', description: 'Can add new land parcel boundaries' },
      { id: 'read:parcels', name: 'Read Parcels', description: 'Can view detailed land parcel attributes' },
      { id: 'update:parcels', name: 'Update Parcels', description: 'Can modify existing land parcel coordinates or tags' },
      { id: 'delete:parcels', name: 'Delete Parcels', description: 'Can remove land parcel definitions' },
    ],
  },
  {
    id: 'dataset_val_bands',
    group: 'Valuation Bands Dataset',
    permissions: [
      { id: 'create:val_bands', name: 'Create Valuation Bands', description: 'Can add statutory sliding municipal tariff slabs' },
      { id: 'read:val_bands', name: 'Read Valuation Bands', description: 'Can view municipal valuation schedules' },
      { id: 'update:val_bands', name: 'Update Valuation Bands', description: 'Can modify tax slabs and service rates' },
      { id: 'delete:val_bands', name: 'Delete Valuation Bands', description: 'Can remove tax tier definitions' },
    ],
  },
  {
    id: 'dataset_zoning',
    group: 'Zoning Schemes Dataset',
    permissions: [
      { id: 'create:zoning', name: 'Create Zoning Schemes', description: 'Can define new development scheme codes' },
      { id: 'read:zoning', name: 'Read Zoning Schemes', description: 'Can view administrative zoning overlays' },
      { id: 'update:zoning', name: 'Update Zoning Schemes', description: 'Can change zoning rules and classification tags' },
      { id: 'delete:zoning', name: 'Delete Zoning Schemes', description: 'Can delete zoning classifications' },
    ],
  },
  {
    id: 'dataset_leads',
    group: 'Property Leads Dataset',
    permissions: [
      { id: 'create:leads', name: 'Create Property Leads', description: 'Can add commercial real-estate opportunities' },
      { id: 'read:leads', name: 'Read Property Leads', description: 'Can view commercial buyer/seller lead metadata' },
      { id: 'update:leads', name: 'Update Property Leads', description: 'Can update lead status or assign leads' },
      { id: 'delete:leads', name: 'Delete Property Leads', description: 'Can remove lead files from database' },
    ],
  },
];

export const ALL_PERMISSIONS: readonly PermissionDefinition[] = PERMISSION_CATEGORIES.flatMap(
  (category) => category.permissions
);

export interface CanonicalRoleDefinition {
  id: CanonicalRole;
  name: string;
  description: string;
  permissions: readonly string[];
}

const STANDARD_USER_PERMISSIONS: readonly string[] = [
  'read_map',
  'create_annotations',
  'create_drawings',
  'export_data',
  'read:parcels',
  'read:val_bands',
  'read:zoning',
  'read:leads',
];

const TENANT_ADMIN_PERMISSIONS: readonly string[] = [
  'read_map',
  'import_geojson',
  'create_annotations',
  'create_drawings',
  'verify_data',
  'export_data',
  'manage_users',
  'manage_billing',
  'create:parcels',
  'read:parcels',
  'update:parcels',
  'read:val_bands',
  'read:zoning',
  'create:leads',
  'read:leads',
  'update:leads',
  'delete:leads',
];

const SUPER_ADMIN_PERMISSIONS: readonly string[] = ALL_PERMISSIONS.map((perm) => perm.id);

export const CANONICAL_ROLE_CATALOG: readonly CanonicalRoleDefinition[] = [
  {
    id: 'super_admin',
    name: 'Super Admin',
    description: 'Platform-wide administrative access across all workspaces, users, and security policies.',
    permissions: SUPER_ADMIN_PERMISSIONS,
  },
  {
    id: 'tenant_admin',
    name: 'Tenant Admin',
    description: 'Workspace administration including member invitations, custom roles, billing, and spatial datasets.',
    permissions: TENANT_ADMIN_PERMISSIONS,
  },
  {
    id: 'standard_user',
    name: 'Standard User',
    description: 'Standard workspace access for map exploration, annotations, drawings, exports, and dataset reading.',
    permissions: STANDARD_USER_PERMISSIONS,
  },
];

export const getCanonicalRolePermissions = (role: unknown): readonly string[] => {
  const canonical = normalizeRole(role);
  return CANONICAL_ROLE_CATALOG.find((item) => item.id === canonical)?.permissions ?? STANDARD_USER_PERMISSIONS;
};

export const calculatePermissionsMask = (permissions: string[]): number => {
   return permissions.reduce((mask, permId) => {
      const perm = PERMISSION_LIST.find(p => p.id === permId);
      return perm ? (mask | perm.flag) : mask;
   }, 0);
};

export const hasPermission = (mask: number, flag: PermissionFlags): boolean => {
   return (mask & flag) === flag;
};

export interface TenantRole {
  id: string;
  name: string;
  description: string;
  permissions: string[];
  permissionsMask?: number; // bit-level encoded permissions
  color: string;
  isSystem?: boolean; // Protect default roles from deletion
}

const CANONICAL_ROLE_COLORS: Record<CanonicalRole, string> = {
  super_admin: 'bg-state-error-bg text-state-error border-state-error-border',
  tenant_admin: 'bg-primary-tint-strong text-fg-primary-tint border-primary-tint',
  standard_user: 'bg-state-success-bg text-state-success border-state-success-border',
};

const CANONICAL_ROLE_ID_SET = new Set<string>(CANONICAL_ROLE_CATALOG.map((role) => role.id));

export const buildCanonicalSystemTenantRoles = (): TenantRole[] =>
  CANONICAL_ROLE_CATALOG.map((def) => {
    const permissions = [...def.permissions];
    return {
      id: def.id,
      name: def.name,
      description: def.description,
      permissions,
      permissionsMask: calculatePermissionsMask(permissions),
      color: CANONICAL_ROLE_COLORS[def.id],
      isSystem: true,
    };
  });

export const mergeCanonicalAndCustomRoles = (customDocs: TenantRole[]): TenantRole[] => {
  const systemRoles = buildCanonicalSystemTenantRoles();
  const customRoles: TenantRole[] = [];
  const seen = new Set<string>(CANONICAL_ROLE_ID_SET);

  for (const docItem of customDocs) {
    if (!docItem || typeof docItem.id !== 'string') continue;
    const id = docItem.id.trim();
    if (!id || seen.has(id) || docItem.isSystem === true) continue;
    seen.add(id);
    const permissions = Array.isArray(docItem.permissions)
      ? docItem.permissions.filter((p): p is string => typeof p === 'string')
      : [];
    customRoles.push({
      ...docItem,
      id,
      name: typeof docItem.name === 'string' && docItem.name.trim() ? docItem.name.trim() : id,
      description: typeof docItem.description === 'string' ? docItem.description : '',
      permissions,
      permissionsMask:
        typeof docItem.permissionsMask === 'number'
          ? docItem.permissionsMask
          : calculatePermissionsMask(permissions),
      color:
        typeof docItem.color === 'string' && docItem.color.trim()
          ? docItem.color
          : 'bg-primary-tint-strong text-fg-primary-tint border-primary-tint',
      isSystem: false,
    });
  }

  return [...systemRoles, ...customRoles];
};

export const getTenantRoles = async (tenantId: string): Promise<TenantRole[]> => {
  const rolesRef = collection(db, 'tenants', tenantId, 'roles');
  const snap = await getDocs(rolesRef);
  const docs = snap.docs.map(d => ({ id: d.id, ...d.data() })) as TenantRole[];
  return mergeCanonicalAndCustomRoles(docs);
};

export const createTenantRole = async (tenantId: string, role: Omit<TenantRole, 'id'>) => {
  const roleId = `role-${Math.random().toString(36).substring(2, 9)}`;
  const roleRef = doc(db, 'tenants', tenantId, 'roles', roleId);
  await setDoc(roleRef, { ...role, isSystem: false });
  return roleId;
};

export const updateTenantRole = async (tenantId: string, roleId: string, data: Partial<TenantRole>) => {
  const roleRef = doc(db, 'tenants', tenantId, 'roles', roleId);
  await updateDoc(roleRef, data);
};

export const deleteTenantRole = async (tenantId: string, roleId: string) => {
  if (roleId === 'owner' || CANONICAL_ROLE_ID_SET.has(roleId)) {
    throw new Error('Cannot delete a system role.');
  }

  await deleteDoc(doc(db, 'tenants', tenantId, 'roles', roleId));
};

export const getTenant = async (tenantId: string) => {
  const docRef = doc(db, 'tenants', tenantId);
  const snap = await getDoc(docRef);
  return snap.exists() ? snap.data() as Tenant : null;
};

export const getTenantUsers = async (tenantId?: string | null): Promise<any[]> => {
  const usersRef = collection(db, 'users');
  const q = tenantId 
    ? query(usersRef, where('tenantId', '==', tenantId))
    : query(usersRef);
  const snap = await getDocs(q);
  // Exclude orphaned/blank user docs (no email and no display name) so they do
  // not render as empty team-directory rows or inflate the tenant user count
  // (ADM-011: reconcile 4 DEMO vs 3 listed, clean blank user rows).
  return snap.docs
    .map(d => ({ uid: d.id, ...d.data() }) as Record<string, unknown>)
    .filter(u => Boolean(u.email || u.fullName || u.displayName));
};

export const updateTenant = async (tenantId: string, data: Partial<Tenant>) => {
  const docRef = doc(db, 'tenants', tenantId);
  await updateDoc(docRef, { ...data, updatedAt: serverTimestamp() });
};

export class SeatLimitReachedError extends Error {
  readonly code = 'SEAT_LIMIT_REACHED' as const;
  readonly upgradeRequired = true as const;
  readonly upgradeUrl: string;
  readonly currentUsers: number;
  readonly maxUsers: number;

  constructor(
    message: string,
    details: { currentUsers: number; maxUsers: number; upgradeUrl?: string }
  ) {
    super(message);
    this.name = 'SeatLimitReachedError';
    this.currentUsers = details.currentUsers;
    this.maxUsers = details.maxUsers;
    this.upgradeUrl = details.upgradeUrl || '/app/settings?tab=billing';
  }
}

export interface AddMemberInviteResult {
  success: boolean;
  inviteCode: string;
  claimUrl: string;
  emailDispatched: boolean;
  deliveryChannel?: string;
  expiresAt?: string;
  role?: string;
  roleName?: string | null;
  customRoleId?: string | null;
  customRoleName?: string | null;
}

export const addMemberToTenant = async (
  tenantId: string,
  email: string,
  role: string = 'standard_user'
): Promise<AddMemberInviteResult> => {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in to invite team members.');
  }

  const idToken = await currentUser.getIdToken();
  const response = await fetch('/api/tenants/invites', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      tenantId,
      email: email.trim().toLowerCase(),
      role,
    }),
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (response.status === 409 && payload?.code === 'SEAT_LIMIT_REACHED') {
      throw new SeatLimitReachedError(
        payload.error || 'Workspace seat limit reached. Upgrade your plan to invite more members.',
        {
          currentUsers: Number(payload.currentUsers ?? 0),
          maxUsers: Number(payload.maxUsers ?? 0),
          upgradeUrl: typeof payload.upgradeUrl === 'string' ? payload.upgradeUrl : '/app/settings?tab=billing',
        }
      );
    }
    throw new Error(payload?.error || 'Failed to send invitation.');
  }

  return {
    success: true,
    inviteCode: payload.code || payload.invite?.code || '',
    claimUrl: payload.claimUrl || payload.inviteUrl || '',
    emailDispatched: Boolean(payload.emailDispatched),
    deliveryChannel: payload.deliveryChannel,
    expiresAt: payload.expiresAt || payload.invite?.expiresAt,
    role: payload.role || payload.invite?.role,
    roleName: payload.roleName ?? payload.customRoleName ?? payload.invite?.customRoleName ?? null,
    customRoleId: payload.customRoleId ?? payload.invite?.customRoleId ?? null,
    customRoleName: payload.customRoleName ?? payload.invite?.customRoleName ?? null,
  };
};

export interface UpdateMemberRoleCustomOptions {
  customRoleId?: string | null;
  customRoleName?: string | null;
}

export const updateMemberRole = async (
  userId: string,
  newRole: string,
  crudPermissions?: string[],
  customRole?: UpdateMemberRoleCustomOptions
): Promise<void> => {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in to update member roles.');
  }

  const idToken = await currentUser.getIdToken();
  const body: Record<string, unknown> = {
    role: newRole,
  };
  if (crudPermissions !== undefined) {
    body.crudPermissions = crudPermissions;
  }
  if (customRole !== undefined) {
    body.customRoleId = customRole.customRoleId ?? null;
    body.customRoleName = customRole.customRoleId ? (customRole.customRoleName ?? null) : null;
  }

  const response = await fetch(`/api/tenants/members/${encodeURIComponent(userId)}/role`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(body),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Failed to update member role.');
  }
};

export const removeMemberFromTenant = async (tenantId: string, userId: string) => {
  const userRef = doc(db, 'users', userId);
  await updateDoc(userRef, {
    tenantId: null,
    role: null,
    updatedAt: serverTimestamp()
  });

  // Decrement tenant user count
  const tenantRef = doc(db, 'tenants', tenantId);
  await updateDoc(tenantRef, {
    currentUsers: increment(-1)
  });
};
