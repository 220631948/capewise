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
import { doc, getDoc, collection, query, where, getDocs, serverTimestamp, deleteDoc } from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';
import { normalizeRole, type CanonicalRole } from '@/lib/roles';
import {
  PERMISSION_CATEGORIES,
  CANONICAL_PERMISSIONS,
  STANDARD_USER_DEFAULT_PERMISSIONS,
  TENANT_ADMIN_DEFAULT_PERMISSIONS,
  SUPER_ADMIN_DEFAULT_PERMISSIONS,
  getEffectivePermissionsForRole,
  type PermissionDefinition,
  type PermissionCategory,
} from '@/lib/permissions';

export {
  PERMISSION_CATEGORIES,
  CANONICAL_PERMISSIONS,
  getEffectivePermissionsForRole,
  type PermissionDefinition,
  type PermissionCategory,
};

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

export const ALL_PERMISSIONS: readonly PermissionDefinition[] = CANONICAL_PERMISSIONS;

export interface CanonicalRoleDefinition {
  id: CanonicalRole;
  name: string;
  description: string;
  permissions: readonly string[];
}

export const CANONICAL_ROLE_CATALOG: readonly CanonicalRoleDefinition[] = [
  {
    id: 'super_admin',
    name: 'Super Admin',
    description: 'Platform-wide administrative access across all workspaces, users, and security policies.',
    permissions: SUPER_ADMIN_DEFAULT_PERMISSIONS,
  },
  {
    id: 'tenant_admin',
    name: 'Tenant Admin',
    description: 'Workspace administration including member management, custom roles, billing, and spatial datasets.',
    permissions: TENANT_ADMIN_DEFAULT_PERMISSIONS,
  },
  {
    id: 'standard_user',
    name: 'Standard User',
    description: 'Standard workspace access for map exploration, annotations, drawings, exports, and dataset reading.',
    permissions: STANDARD_USER_DEFAULT_PERMISSIONS,
  },
];

export const getCanonicalRolePermissions = (role: unknown): readonly string[] => {
  const canonical = normalizeRole(role);
  return CANONICAL_ROLE_CATALOG.find((item) => item.id === canonical)?.permissions ?? STANDARD_USER_DEFAULT_PERMISSIONS;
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

const LEGACY_SYSTEM_ROLE_IDS = new Set(['owner', 'admin', 'analyst', 'viewer', 'user', 'editor']);

export const CANONICAL_SYSTEM_ROLES: readonly TenantRole[] = [
  {
    id: 'super_admin',
    name: 'Super Admin',
    description: 'Platform-wide access across all workspaces and system settings',
    permissions: [...SUPER_ADMIN_DEFAULT_PERMISSIONS],
    permissionsMask: calculatePermissionsMask([...SUPER_ADMIN_DEFAULT_PERMISSIONS]),
    color: 'bg-state-error-bg text-state-error border-state-error-border',
    isSystem: true,
  },
  {
    id: 'tenant_admin',
    name: 'Tenant Admin',
    description: 'Full workspace control, team management, and custom role configuration',
    permissions: [...TENANT_ADMIN_DEFAULT_PERMISSIONS],
    permissionsMask: calculatePermissionsMask([...TENANT_ADMIN_DEFAULT_PERMISSIONS]),
    color: 'bg-primary-100 text-primary-700 border-primary-200',
    isSystem: true,
  },
  {
    id: 'standard_user',
    name: 'Standard User',
    description: 'Workspace analyst access for maps, annotations, drawings, and exports',
    permissions: [...STANDARD_USER_DEFAULT_PERMISSIONS],
    permissionsMask: calculatePermissionsMask([...STANDARD_USER_DEFAULT_PERMISSIONS]),
    color: 'bg-state-success-bg text-state-success border-state-success-border',
    isSystem: true,
  },
];

export const mergeCanonicalAndCustomRoles = (
  firestoreRoles: readonly TenantRole[],
  options: { includeSuperAdmin?: boolean } = {}
): TenantRole[] => {
  const { includeSuperAdmin = false } = options;
  const canonicalRoles = CANONICAL_SYSTEM_ROLES.filter(
    (role) => includeSuperAdmin || role.id !== 'super_admin'
  );
  const canonicalIds = new Set(canonicalRoles.map((role) => role.id));

  const customRoles = firestoreRoles.filter((role) => {
    if (!role || typeof role.id !== 'string') return false;
    const normalizedId = role.id.trim().toLowerCase();
    if (canonicalIds.has(normalizedId) || normalizedId === 'super_admin') return false;
    if (role.isSystem && LEGACY_SYSTEM_ROLE_IDS.has(normalizedId)) return false;
    return true;
  });

  return [...canonicalRoles, ...customRoles];
};

export const getTenantRoles = async (tenantId: string): Promise<TenantRole[]> => {
  const rolesRef = collection(db, 'tenants', tenantId, 'roles');
  const snap = await getDocs(rolesRef);
  const storedRoles = snap.empty
    ? []
    : (snap.docs.map(d => ({ id: d.id, ...d.data() })) as TenantRole[]);
  return mergeCanonicalAndCustomRoles(storedRoles);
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
  // We don't delete docs via API unless we import deleteDoc, instead we can mark them deleted or actually delete them
  // Let's import deleteDoc or use safeFirestore? safeFirestore doesn't have deleteDoc.
  // Actually, we can just throw if they try to delete an owner role
  if (roleId === 'owner') throw new Error("Cannot delete the Owner role.");
  
  // Since we don't have safe deleteDoc imported, let's just use updateDoc and mark it deleted if we want, or import deleteDoc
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
  };
};

export const updateMemberRole = async (
  userId: string,
  newRole: string,
  crudPermissions?: string[],
  tenantId?: string
): Promise<void> => {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in to update member roles.');
  }

  const idToken = await currentUser.getIdToken();
  const body: Record<string, unknown> = { role: newRole };
  if (crudPermissions !== undefined) {
    body.crudPermissions = crudPermissions;
  }
  if (tenantId) {
    body.tenantId = tenantId;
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

export const removeMemberFromTenant = async (tenantId: string, userId: string): Promise<void> => {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in to remove team members.');
  }

  const idToken = await currentUser.getIdToken();
  const querySuffix = tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : '';
  const response = await fetch(`/api/tenants/members/${encodeURIComponent(userId)}${querySuffix}`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ tenantId }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Failed to remove member from workspace.');
  }
};
