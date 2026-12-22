/**
 * ============================================================
 * FILE: src/lib/roles.ts
 * PURPOSE:
 *   Single canonical role-capability resolver shared by every team-management
 *   surface. Routes admit canonical roles (App.tsx RequireRole); page-level
 *   gates previously tested legacy aliases ('owner', 'admin', 'analyst',
 *   'viewer') that no canonical claim can ever equal, so a canonical
 *   tenant_admin was admitted then silently denied the action inside the page.
 *
 * RESPONSIBILITIES:
 *   - Normalize any stored role string to the canonical three-tier taxonomy
 *   - Expose capability predicates (team management, role management, read-only)
 *   - Keep client-side capability decisions in agreement with firestore.rules
 *
 * ARCHITECTURE ROLE:
 *   Pure helper consumed by src/pages/app team + role pages and by
 *   src/contexts/AuthContext.tsx (ROLE_PERMISSIONS lookup). No React, no I/O,
 *   no framework imports - safe on both client and server bundles.
 *
 * KEY ELEMENTS:
 *   - CANONICAL_ROLES
 *   - normalizeRole
 *   - isPrivilegedRole
 *   - canManageTeamMembers
 *   - canManageRoles
 *   - roleBadgeTone
 *
 * DEPENDENCIES:
 *   - none (leaf module)
 *
 * DATA FLOW:
 *   Input:
 *     Raw role string from Firebase custom claims or a users/ profile document
 *   Output:
 *     Canonical role string, or a boolean capability decision
 *
 * CHANGE NOTES:
 *   - 2026-11-27 (ADM-006/ADM-007): introduced. Replaces 14 duplicated
 *     `role === 'owner' || role === 'admin'` gates across six files.
 *   - Legacy aliases are MAPPED, never trusted: 'owner' and 'admin' both
 *     resolve to 'tenant_admin'; 'analyst' and 'viewer' to 'standard_user'.
 *   - An unknown or empty role resolves to 'standard_user' (fail-closed).
 *
 * AI AGENT NOTES:
 *   - Never add a new gate that compares a raw role string to a literal. Call a
 *     predicate from this module so client, route, and rules layers stay aligned.
 *   - Privileged aliases must be added to isPrivilegedRole AND to every
 *     firestore.rules denylist location; missing one reopens self-escalation.
 * ============================================================
 */

/**
 * Canonical three-tier taxonomy. Matches Firebase custom claims and the
 * `users` collection role field. `super_admin` is domain-global, the other
 * two are confined to one `tenantId`.
 */
export const CANONICAL_ROLES = ['super_admin', 'tenant_admin', 'standard_user'] as const;

export type CanonicalRole = (typeof CANONICAL_ROLES)[number];

/**
 * Legacy aliases observed in the wild. Kept as an explicit map rather than a
 * heuristic so an unknown value cannot silently acquire privileges.
 */
const ROLE_ALIASES: Record<string, CanonicalRole> = {
  super_admin: 'super_admin',
  superadmin: 'super_admin',
  tenant_admin: 'tenant_admin',
  tenantadmin: 'tenant_admin',
  admin: 'tenant_admin',
  owner: 'tenant_admin',
  standard_user: 'standard_user',
  standarduser: 'standard_user',
  analyst: 'standard_user',
  user: 'standard_user',
  viewer: 'standard_user',
  editor: 'standard_user',
};

/**
 * Resolve any stored role string to a canonical role. Fail-closed: unknown,
 * null, and empty inputs become 'standard_user'.
 */
export function normalizeRole(raw: unknown): CanonicalRole {
  if (typeof raw !== 'string') return 'standard_user';
  const key = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return ROLE_ALIASES[key] ?? 'standard_user';
}

/**
 * True when the role carries tenant-spanning or tenant-administrative power.
 * Used by client gates; firestore.rules enforces this independently and is
 * the authoritative boundary.
 */
export function isPrivilegedRole(raw: unknown): boolean {
  return normalizeRole(raw) !== 'standard_user';
}

/**
 * Team membership management: invite, edit member role, remove member.
 * Canonical tenant_admin (and super_admin). super_admin is domain-global.
 */
export function canManageTeamMembers(raw: unknown): boolean {
  const role = normalizeRole(raw);
  return role === 'super_admin' || role === 'tenant_admin';
}

/**
 * Role-definition management: editing permission models and role templates.
 * Stricter than team membership - super_admin only.
 */
export function canManageRoles(raw: unknown): boolean {
  return normalizeRole(raw) === 'super_admin';
}

/**
 * Billing & subscription management: viewing invoices, starting plan upgrades,
 * and canceling recurring auto-renewal. Requires tenant_admin/owner (or super_admin)
 * and, when an explicit permission list is supplied, the `manage_billing` permission.
 */
export function canManageBilling(
  rawRole: unknown,
  permissions?: readonly string[] | null
): boolean {
  const role = normalizeRole(rawRole);
  if (role === 'super_admin') return true;
  if (role !== 'tenant_admin') return false;
  if (Array.isArray(permissions)) {
    return permissions.includes('manage_billing') || permissions.includes('*:*:*');
  }
  return true;
}

/** Badge tone key consumed by team-directory UI role chips. */
export type RoleBadgeTone = 'danger' | 'primary' | 'neutral';

export function roleBadgeTone(raw: unknown): RoleBadgeTone {
  const role = normalizeRole(raw);
  if (role === 'super_admin') return 'danger';
  if (role === 'tenant_admin') return 'primary';
  return 'neutral';
}
