/**
 * ============================================================
 * FILE: src/server/routes/memberRoleRoutes.ts
 * PURPOSE:
 *   Server-mediated member role assignment endpoint
 *   (PATCH /api/tenants/members/:uid/role) allowing super_admin callers and
 *   same-tenant tenant_admin callers to update a member's canonical role,
 *   workspace custom role, and CRUD permission overrides while keeping
 *   Firebase Auth custom claims, /users/{uid}, and /user_profiles/{uid}
 *   synchronized and recording an immutable audit log entry.
 *
 * RESPONSIBILITIES:
 *   - Authorize super_admin callers and same-tenant tenant_admin callers
 *   - Enforce target access checks via resolveEffectiveTargetClaims and
 *     evaluateAdminTargetAccess so tenant_admin cannot edit cross-tenant
 *     accounts, edit super_admin accounts, or assign the super_admin role
 *   - Prevent demoting the last active tenant_admin in a multi-member workspace
 *   - Validate supplied customRoleId against /tenants/{tenantId}/roles/{roleId}
 *     and clear customRoleId/customRoleName when assigning a canonical role
 *   - Sync Firebase Auth custom claims, /users/{uid}, and /user_profiles/{uid}
 *   - Record a structured role.change audit event via AuditLogService
 *
 * ARCHITECTURE ROLE:
 *   Dependency-injected Express handler module mounted in server.ts behind
 *   requireAuth(). Pure dependency injection enables direct unit testing
 *   without live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - createUpdateMemberRoleHandler(deps)
 *   - UpdateMemberRoleHandlerDeps
 *   - ASSIGNABLE_CANONICAL_ROLES
 *
 * DEPENDENCIES:
 *   - express (type imports only)
 *   - ../authGuard (AuthedRequest, evaluateAdminTargetAccess, resolveEffectiveTargetClaims)
 *   - ../http/sendSafeError (sendSafeError)
 *   - ../../lib/roles (normalizeRole, CanonicalRole)
 *   - ../../services/audit/AuditLogService (AuditLogInput)
 *
 * DATA FLOW:
 *   Input: Authenticated PATCH /api/tenants/members/:uid/role with
 *          { role, crudPermissions?, customRoleId?, customRoleName? }
 *   Output: 200 with updated role metadata, or 400/403/404/409/500 structured error
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created server-mediated member role assignment handler to
 *     unblock sole workspace admin promotion before POPIA account deletion
 *     and move member role mutations off direct client Firestore writes.
 *
 * AI AGENT NOTES:
 *   - Never bypass evaluateAdminTargetAccess for non-super-admin callers.
 *   - Never trust client-supplied customRoleName; always derive it from the
 *     authoritative /tenants/{tenantId}/roles/{customRoleId} document.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import {
  evaluateAdminTargetAccess,
  resolveEffectiveTargetClaims,
  type AuthedRequest,
  type TargetClaimsLike,
} from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { normalizeRole, type CanonicalRole } from '../../lib/roles.ts';
import type { AuditLogInput } from '../../services/audit/AuditLogService.ts';

export const ASSIGNABLE_CANONICAL_ROLES: readonly CanonicalRole[] = [
  'standard_user',
  'tenant_admin',
  'super_admin',
];

const ASSIGNABLE_ROLE_SET = new Set<string>(ASSIGNABLE_CANONICAL_ROLES);
const INACTIVE_MEMBER_STATUSES = new Set(['disabled', 'deleted', 'inactive', 'suspended']);

export interface MemberAuthRecord {
  uid: string;
  email?: string;
  customClaims?: TargetClaimsLike & Record<string, unknown>;
}

export interface MemberFirestoreRecord {
  uid: string;
  role?: string;
  tenantId?: string | null;
  status?: string;
  customRoleId?: string | null;
  customRoleName?: string | null;
  crudPermissions?: string[];
  isSuperAdmin?: boolean;
  superadmin?: boolean;
  [key: string]: unknown;
}

export interface CustomRoleRecord {
  id: string;
  name?: string;
  isSystem?: boolean;
  status?: string;
  active?: boolean;
  permissions?: string[];
}

export interface UpdateMemberRoleHandlerDeps {
  isInitialized: () => boolean;
  getAuthUser: (uid: string) => Promise<MemberAuthRecord | null>;
  setCustomUserClaims: (uid: string, claims: Record<string, unknown>) => Promise<void>;
  getUserDoc: (uid: string) => Promise<MemberFirestoreRecord | null>;
  listTenantUsers: (tenantId: string) => Promise<MemberFirestoreRecord[]>;
  getTenantCustomRole: (tenantId: string, roleId: string) => Promise<CustomRoleRecord | null>;
  updateUserDocuments: (
    uid: string,
    userUpdate: Record<string, unknown>,
    profileUpdate: Record<string, unknown>
  ) => Promise<void>;
  logAuditEvent?: (input: AuditLogInput) => Promise<unknown>;
  serverTimestamp: () => unknown;
}

function isActiveMember(member: MemberFirestoreRecord): boolean {
  if (typeof member.status !== 'string' || !member.status.trim()) {
    return true;
  }
  return !INACTIVE_MEMBER_STATUSES.has(member.status.trim().toLowerCase());
}

function parseCrudPermissions(
  raw: unknown
): { ok: true; provided: false } | { ok: true; provided: true; value: string[] } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, provided: false };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'crudPermissions must be an array of permission strings.' };
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) {
      return { ok: false, error: 'crudPermissions must contain only non-empty strings.' };
    }
    const perm = item.trim();
    if (!seen.has(perm)) {
      seen.add(perm);
      normalized.push(perm);
    }
  }
  return { ok: true, provided: true, value: normalized };
}

export function createUpdateMemberRoleHandler(deps: UpdateMemberRoleHandlerDeps): RequestHandler {
  return async (req: Request, res: Response) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const rawUid = typeof req.params?.uid === 'string' ? req.params.uid.trim() : '';
    if (!rawUid) {
      return res.status(400).json({ error: 'Missing target user ID.' });
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requestedRole = typeof body.role === 'string' ? body.role.trim() : '';
    if (!requestedRole || !ASSIGNABLE_ROLE_SET.has(requestedRole)) {
      return res.status(400).json({
        error: `Invalid role. Allowed roles: ${ASSIGNABLE_CANONICAL_ROLES.join(', ')}.`,
      });
    }
    const nextRole = requestedRole as CanonicalRole;

    const crudParse = parseCrudPermissions(body.crudPermissions);
    if ('error' in crudParse) {
      return res.status(400).json({ error: crudParse.error });
    }

    const rawCustomRoleId = body.customRoleId;
    if (
      rawCustomRoleId !== undefined &&
      rawCustomRoleId !== null &&
      typeof rawCustomRoleId !== 'string'
    ) {
      return res.status(400).json({ error: 'customRoleId must be a string or null.' });
    }
    const requestedCustomRoleId =
      typeof rawCustomRoleId === 'string' && rawCustomRoleId.trim() ? rawCustomRoleId.trim() : null;

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const isSuper = identity.isSuperAdmin || normalizeRole(identity.role) === 'super_admin';
      const isTenantAdmin = normalizeRole(identity.role) === 'tenant_admin';

      if (!isSuper && !isTenantAdmin) {
        return res.status(403).json({
          error: 'Forbidden: Only workspace admins or super admins can update member roles.',
        });
      }

      if (!isSuper && (!identity.tenantId || !identity.tenantId.trim())) {
        return res.status(403).json({
          error: 'Forbidden: Caller is not associated with a workspace.',
        });
      }

      if (!isSuper && nextRole === 'super_admin') {
        return res.status(403).json({
          error: 'Forbidden: Only a super admin can assign the super_admin role.',
        });
      }

      if (requestedCustomRoleId && nextRole !== 'standard_user') {
        return res.status(400).json({
          error: 'Workspace custom roles must be assigned with the standard_user canonical role.',
        });
      }

      const [targetUserDoc, targetAuthUser] = await Promise.all([
        deps.getUserDoc(rawUid),
        deps.getAuthUser(rawUid),
      ]);

      if (!targetUserDoc || !targetAuthUser) {
        return res.status(404).json({ error: 'Target user not found.' });
      }

      const effectiveTargetClaims = resolveEffectiveTargetClaims(
        targetAuthUser.customClaims,
        targetUserDoc
      );

      const access = evaluateAdminTargetAccess(
        identity,
        effectiveTargetClaims,
        'update the role of'
      );
      if (!access.allowed) {
        return res.status(access.status ?? 403).json({
          error: access.error ?? 'Forbidden: Insufficient permissions to update this member.',
        });
      }

      const targetTenantId =
        (typeof targetUserDoc.tenantId === 'string' && targetUserDoc.tenantId.trim()) ||
        (typeof targetAuthUser.customClaims?.tenantId === 'string' &&
          targetAuthUser.customClaims.tenantId.trim()) ||
        null;

      const previousRole = normalizeRole(effectiveTargetClaims.role ?? targetUserDoc.role);

      // Last-admin protection: reject demoting the sole workspace admin in a multi-member workspace.
      if (previousRole === 'tenant_admin' && nextRole !== 'tenant_admin' && targetTenantId) {
        const tenantMembers = await deps.listTenantUsers(targetTenantId);
        const otherMembers = tenantMembers.filter((m) => m.uid !== rawUid);
        if (otherMembers.length > 0) {
          const hasAnotherActiveAdmin = otherMembers.some(
            (m) => isActiveMember(m) && normalizeRole(m.role) === 'tenant_admin'
          );
          if (!hasAnotherActiveAdmin) {
            return res.status(409).json({
              error:
                'Cannot demote the last workspace admin in a multi-member workspace. Promote another active teammate to Workspace Admin first.',
              code: 'LAST_WORKSPACE_ADMIN',
            });
          }
        }
      }

      // Validate customRoleId against the target tenant's active custom roles, or clear it on canonical role assignment.
      let resolvedCustomRoleId: string | null = null;
      let resolvedCustomRoleName: string | null = null;

      if (requestedCustomRoleId) {
        if (!targetTenantId) {
          return res.status(400).json({
            error: 'Cannot assign a workspace custom role to a user without a workspace.',
            code: 'INVALID_CUSTOM_ROLE',
          });
        }
        const customRoleDoc = await deps.getTenantCustomRole(targetTenantId, requestedCustomRoleId);
        const isInactive =
          !customRoleDoc ||
          customRoleDoc.isSystem === true ||
          customRoleDoc.active === false ||
          (typeof customRoleDoc.status === 'string' &&
            INACTIVE_MEMBER_STATUSES.has(customRoleDoc.status.trim().toLowerCase()));

        if (isInactive) {
          return res.status(400).json({
            error: 'Selected custom role does not exist or is no longer active in this workspace.',
            code: 'INVALID_CUSTOM_ROLE',
          });
        }

        resolvedCustomRoleId = customRoleDoc.id;
        resolvedCustomRoleName =
          typeof customRoleDoc.name === 'string' && customRoleDoc.name.trim()
            ? customRoleDoc.name.trim()
            : customRoleDoc.id;
      }

      // 1. Synchronize Firebase Auth custom claims
      const nextClaims: Record<string, unknown> = {
        ...(targetAuthUser.customClaims ?? {}),
        role: nextRole,
        isSuperAdmin: nextRole === 'super_admin',
      };
      if (nextRole !== 'super_admin') {
        delete nextClaims.superadmin;
      }
      if (targetTenantId) {
        nextClaims.tenantId = targetTenantId;
      }
      await deps.setCustomUserClaims(rawUid, nextClaims);

      // 2. Synchronize /users/{uid} and /user_profiles/{uid}
      const timestamp = deps.serverTimestamp();
      const sharedFields: Record<string, unknown> = {
        role: nextRole,
        roles: [nextRole],
        isSuperAdmin: nextRole === 'super_admin',
        superadmin: nextRole === 'super_admin',
        customRoleId: resolvedCustomRoleId,
        customRoleName: resolvedCustomRoleName,
        updatedAt: timestamp,
      };
      if (crudParse.provided) {
        sharedFields.crudPermissions = crudParse.value;
      }

      await deps.updateUserDocuments(rawUid, { ...sharedFields }, { ...sharedFields });

      // 3. Record structured audit log event
      if (deps.logAuditEvent) {
        try {
          await deps.logAuditEvent({
            tenantId: targetTenantId ?? undefined,
            action: 'role.change',
            outcome: 'success',
            actor: {
              uid: decodedToken.uid,
              email: decodedToken.email,
              role: identity.role || undefined,
              rawIp: req.ip,
            },
            resourceType: 'user',
            resourceId: rawUid,
            metadata: {
              previousRole,
              newRole: nextRole,
              previousCustomRoleId: targetUserDoc.customRoleId ?? null,
              customRoleId: resolvedCustomRoleId,
              customRoleName: resolvedCustomRoleName,
              crudPermissionsUpdated: crudParse.provided,
            },
          });
        } catch (auditErr) {
          console.warn('[API MemberRole] Failed to record audit log:', auditErr);
        }
      }

      return res.json({
        success: true,
        uid: rawUid,
        role: nextRole,
        tenantId: targetTenantId,
        customRoleId: resolvedCustomRoleId,
        customRoleName: resolvedCustomRoleName,
        ...(crudParse.provided ? { crudPermissions: crudParse.value } : {}),
      });
    } catch (err) {
      console.error('[API MemberRole] Failed to update member role:', err);
      return sendSafeError(res, err, { message: 'Failed to update member role.' });
    }
  };
}
