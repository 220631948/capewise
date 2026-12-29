/**
 * ============================================================
 * FILE: src/server/routes/auditLogRoutes.ts
 * PURPOSE:
 *   Server-side handler and role-based action allowlist enforcement for
 *   POST /api/admin/audit-log. Prevents low-privilege users and clients
 *   from forging privileged or server-only audit events while preserving
 *   legitimate client UI telemetry and client-originated admin actions.
 *
 * RESPONSIBILITIES:
 *   - Normalize and validate client-submitted audit `action` strings
 *   - Enforce strict role-based action allowlists:
 *       * standard_user: benign UI actions only (`map_preset_saved`,
 *         `quota_warning`, `tenant_switch`) recorded with `resourceType: 'client_telemetry'`
 *       * tenant_admin / super_admin: client-originated admin and UI actions
 *         only (`impersonation_start`, `impersonation_end`, `user_restored`,
 *         `data_export`, `map_preset_saved`, `quota_warning`, `tenant_switch`)
 *         recorded with `resourceType: 'audit_action'`
 *       * server-only actions (e.g. `role.change`, `member.add`,
 *         `tenant.create`, `system.bootstrap`) are always rejected with 403
 *   - Prevent non-super-admin callers from routing entries into platform
 *     audit logs via missing, `platform`, or `default` tenant IDs
 *   - Return HTTP 403 before invoking `AuditLogService.logEvent()` so
 *     rejected attempts never reach Firestore
 *
 * ARCHITECTURE ROLE:
 *   Handler factory consumed by `server.ts`, which owns route registration
 *   and inline `requireAuth()` + `adminWriteLimiter` middleware.
 *
 * KEY ELEMENTS:
 *   - STANDARD_USER_CLIENT_AUDIT_ACTIONS
 *   - ADMIN_CLIENT_AUDIT_ACTIONS
 *   - AuditLogRouteDependencies
 *   - createPostAuditLogHandler
 *
 * DEPENDENCIES:
 *   - express (`RequestHandler` type only)
 *   - ../authGuard.ts (`AuthedRequest`, `RequesterIdentity` types only)
 *   - ../http/sendSafeError.ts
 *   - ../../services/audit/AuditLogService.ts (`AuditLogService` type only)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated POST { action, targetId?, targetTenant?, justification?, metadata? }
 *   Output: { success: true, id } on 200; 400/401/403/500 JSON errors on rejection/failure
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to enforce role-based client action allowlists and
 *     block non-super-admin routing into platform audit logs on
 *     POST /api/admin/audit-log.
 *
 * AI AGENT NOTES:
 *   - Keep `requireAuth()` inline at the `server.ts` registration site.
 *   - Never add server-only privileged actions (`role.change`, `member.add`,
 *     `tenant.create`, `system.bootstrap`) to any client allowlist.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { AuthedRequest, RequesterIdentity } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import type { AuditLogService } from '../../services/audit/AuditLogService.ts';

/**
 * Benign UI telemetry actions that an authenticated `standard_user` is
 * permitted to submit via POST /api/admin/audit-log.
 */
export const STANDARD_USER_CLIENT_AUDIT_ACTIONS: ReadonlySet<string> = new Set([
  'map_preset_saved',
  'quota_warning',
  'tenant_switch',
]);

/**
 * Client-originated actions that `tenant_admin` and `super_admin` callers
 * are permitted to submit via POST /api/admin/audit-log. Server-only
 * privileged actions (such as `role.change`, `member.add`, `tenant.create`,
 * `system.bootstrap`) are intentionally excluded and must be logged directly
 * by trusted server handlers.
 */
export const ADMIN_CLIENT_AUDIT_ACTIONS: ReadonlySet<string> = new Set([
  'impersonation_start',
  'impersonation_end',
  'user_restored',
  'data_export',
  'map_preset_saved',
  'quota_warning',
  'tenant_switch',
]);

const RESERVED_PLATFORM_TENANT_IDS: ReadonlySet<string> = new Set([
  'platform',
  'default',
]);

export interface AuditLogRouteDependencies {
  getAuditLogService: () => Pick<AuditLogService, 'logEvent'>;
}

export type AuditActionAuthorizationResult =
  | {
      allowed: true;
      action: string;
      resourceType: 'audit_action' | 'client_telemetry';
      isSuperAdmin: boolean;
    }
  | {
      allowed: false;
      status: 400 | 401 | 403;
      error: string;
    };

/**
 * Validate the caller's role and normalize/check the requested audit action
 * against the role-appropriate client allowlist.
 */
export function authorizeClientAuditAction(
  identity: RequesterIdentity,
  rawAction: unknown,
): AuditActionAuthorizationResult {
  if (!identity.uid) {
    return { allowed: false, status: 401, error: 'Unauthenticated identity' };
  }

  const trimmedAction = typeof rawAction === 'string' ? rawAction.trim() : '';
  if (!trimmedAction || trimmedAction.length > 128) {
    return {
      allowed: false,
      status: 400,
      error: 'action is required (max 128 chars)',
    };
  }

  const normalizedAction = trimmedAction.toLowerCase();
  const isSuperAdmin = identity.isSuperAdmin === true || identity.role === 'super_admin';
  const isTenantAdmin = identity.role === 'tenant_admin';
  const isStandardUser = identity.role === 'standard_user';

  if (isSuperAdmin || isTenantAdmin) {
    if (!ADMIN_CLIENT_AUDIT_ACTIONS.has(normalizedAction)) {
      return {
        allowed: false,
        status: 403,
        error: 'Audit action is not permitted for client submission',
      };
    }
    return {
      allowed: true,
      action: normalizedAction,
      resourceType: 'audit_action',
      isSuperAdmin,
    };
  }

  if (isStandardUser) {
    if (!STANDARD_USER_CLIENT_AUDIT_ACTIONS.has(normalizedAction)) {
      return {
        allowed: false,
        status: 403,
        error: 'Audit action is not permitted for this role',
      };
    }
    return {
      allowed: true,
      action: normalizedAction,
      resourceType: 'client_telemetry',
      isSuperAdmin: false,
    };
  }

  return {
    allowed: false,
    status: 403,
    error: 'Insufficient role to record audit events',
  };
}

/**
 * POST /api/admin/audit-log handler factory.
 */
export function createPostAuditLogHandler(
  deps: AuditLogRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const { identity } = (req as AuthedRequest).auth;
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};

    const authz = authorizeClientAuditAction(identity, body.action);
    if (authz.allowed === false) {
      return res.status(authz.status).json({ error: authz.error });
    }

    const requestedTenant = typeof body.targetTenant === 'string' ? body.targetTenant.trim() : '';
    const targetId = typeof body.targetId === 'string' ? body.targetId.trim() : '';
    const justification = typeof body.justification === 'string' ? body.justification : '';
    const metadata =
      body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
        ? (body.metadata as Record<string, unknown>)
        : {};

    // Tenant scope comes from the verified token, never from the request body:
    // a client-supplied tenantId would otherwise let any authenticated user
    // write into another tenant's audit collection. Non-super-admin identities
    // with reserved platform tenant IDs (`platform`, `default`) are rejected so
    // they cannot route entries into `/platform/auditLogs/entries`.
    const wantsPlatformScope =
      !requestedTenant || requestedTenant === 'system' || requestedTenant === 'none';
    let tenantId: string | undefined;
    if (authz.isSuperAdmin) {
      // Super Admin actions are platform-scoped exclusively so foreign tenant
      // IDs and Super Admin emails never appear in another tenant's scoped
      // audit trail.
      tenantId = undefined;
    } else {
      const normalizedTenantId =
        typeof identity.tenantId === 'string' ? identity.tenantId.trim() : '';
      if (
        !normalizedTenantId ||
        RESERVED_PLATFORM_TENANT_IDS.has(normalizedTenantId.toLowerCase())
      ) {
        return res
          .status(403)
          .json({ error: 'Audit entries require a tenant-scoped identity' });
      }
      tenantId = normalizedTenantId;
    }

    const tenantMismatch =
      !authz.isSuperAdmin &&
      Boolean(requestedTenant) &&
      !wantsPlatformScope &&
      requestedTenant !== tenantId;

    try {
      const entry = await deps.getAuditLogService().logEvent(
        {
          ...(tenantId ? { tenantId } : {}),
          action: authz.action,
          outcome: 'success',
          actor: {
            uid: identity.uid!,
            email: identity.email ?? undefined,
            role: identity.role || undefined,
            rawIp: req.ip,
            userAgent: typeof req.get('user-agent') === 'string' ? req.get('user-agent') : undefined,
          },
          resourceType: authz.resourceType,
          resourceId: targetId || undefined,
          metadata: {
            ...metadata,
            ...(justification ? { justification } : {}),
            // The tenant actually used is the token's; record what the client
            // claimed so a mismatch stays visible in the trail itself.
            ...(tenantMismatch ? { requestedTenant } : {}),
          },
        },
        { strict: true },
      );
      return res.json({ success: true, id: entry.id });
    } catch (err) {
      console.error('[AUDIT_LOG_ROUTE] Failed to persist audit entry:', err);
      return sendSafeError(res, err, { message: 'Failed to record audit log' });
    }
  };
}
