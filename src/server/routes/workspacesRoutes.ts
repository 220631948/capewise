/**
 * ============================================================
 * FILE: src/server/routes/workspacesRoutes.ts
 * PURPOSE:
 *   Handler factories for workspace listing, super-admin seat limit overrides,
 *   and super-admin workspace context switching.
 * RESPONSIBILITIES:
 *   - GET /api/workspaces: fail closed to an empty list when a non-super-admin
 *     has no assigned tenantId; fetch only tenants/{tenantId} for assigned
 *     non-super-admins; list up to 100 tenants for verified super-admins.
 *   - PATCH /api/admin/workspaces/:tenantId/seats: super-admin-only audited
 *     update of tenants/{tenantId}.maxUsers with active-seat floor validation.
 *   - POST /api/admin/workspaces/switch: super-admin-only context switch that
 *     verifies target tenant existence, mints a scoped custom token preserving
 *     super-admin privileges, records an immutable audit entry, and returns
 *     the settled tenantId without touching POST /api/onboard Invariant 1.
 * ARCHITECTURE ROLE:
 *   Handler factories consumed by server.ts, which owns registration and the
 *   requireAuth() / adminRequireRole(['super_admin']) guards.
 *   Consumers: server.ts, workspacesRoutes.test.ts.
 * KEY ELEMENTS:
 *   - WorkspacesRouteDependencies, createWorkspacesHandler
 *   - UpdateWorkspaceSeatsDependencies, createUpdateWorkspaceSeatsHandler
 *   - SwitchWorkspaceDependencies, createSwitchWorkspaceHandler
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - firebase-admin/auth Auth (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../../services/audit/AuditLogService.ts AuditLogInput (type only)
 *   - injected at registration: getDb, getAdminAuth, getAuditLogService
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated request with req.auth populated by auth guard.
 *   Output: Structured JSON responses + Firestore/Auth/AuditLog side effects.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added createUpdateWorkspaceSeatsHandler and
 *     createSwitchWorkspaceHandler for super_admin workspace administration.
 *   - Extracted from server.ts to fix CWE-639 IDOR where unassigned non-super-admins
 *     bypassed the tenant filter and queried tenants.limit(100), and where assigned
 *     non-super-admins queried by a nonexistent tenantId field instead of doc ID.
 *
 * AI AGENT NOTES:
 *   - Keep requireAuth() / adminRequireRole(['super_admin']) inline at the
 *     registration site in server.ts.
 *   - Never fall back to a collection scan for non-super-admin callers.
 *   - Never relax POST /api/onboard Invariant 1; super-admin switching lives
 *     exclusively on POST /api/admin/workspaces/switch.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { Auth } from 'firebase-admin/auth';
import type { AuthedRequest } from '../authGuard.ts';
import type { AuditLogInput } from '../../services/audit/AuditLogService.ts';

export interface WorkspaceFirestoreDocSnap {
  id: string;
  exists: boolean;
  data: () => Record<string, unknown> | undefined;
}

export interface WorkspaceFirestoreDocRef {
  get: () => Promise<WorkspaceFirestoreDocSnap>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
}

export interface WorkspaceFirestoreCollectionRef {
  doc: (id: string) => WorkspaceFirestoreDocRef;
  limit: (n: number) => {
    get: () => Promise<{ docs: WorkspaceFirestoreDocSnap[] }>;
  };
}

export interface WorkspaceFirestoreLike {
  collection: (name: string) => WorkspaceFirestoreCollectionRef;
}

export interface WorkspacesRouteDependencies {
  getDb: () => WorkspaceFirestoreLike | null;
}

export interface AuditLogWriter {
  logEvent: (input: AuditLogInput) => Promise<unknown>;
}

export interface UpdateWorkspaceSeatsDependencies {
  getDb: () => WorkspaceFirestoreLike | null;
  getAuditLogService: () => AuditLogWriter;
}

export interface SwitchWorkspaceDependencies {
  getDb: () => WorkspaceFirestoreLike | null;
  getAdminAuth: () => Auth | null;
  getAuditLogService: () => AuditLogWriter;
}

const MAX_SEAT_OVERRIDE = 10000;

function sanitizeTenantId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

/** GET /api/workspaces — list workspaces visible to the authenticated caller. */
export function createWorkspacesHandler(
  deps: WorkspacesRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    const { isSuperAdmin: isSuper, tenantId: rawCallerTenantId } = (req as AuthedRequest).auth.identity;

    try {
      let dbWorkspaces: Array<{ id: string; name: string }> = [];

      if (!isSuper) {
        const callerTenantId = typeof rawCallerTenantId === 'string' ? rawCallerTenantId.trim() : '';
        if (!callerTenantId) {
          return res.json({ success: true, workspaces: [] });
        }

        if (db) {
          try {
            const doc = await db.collection('tenants').doc(callerTenantId).get();
            if (doc.exists) {
              const data = doc.data() || {};
              const name = typeof data.name === 'string' && data.name ? data.name : doc.id;
              dbWorkspaces = [{ id: doc.id, name }];
            }
          } catch (dbErr: unknown) {
            console.warn('[API Workspaces DB fetch fallback]', dbErr instanceof Error ? dbErr.message : String(dbErr));
          }
        }
      } else if (db) {
        try {
          const snapshots = await db.collection('tenants').limit(100).get();
          dbWorkspaces = snapshots.docs.map((doc) => {
            const data = doc.data() || {};
            const name = typeof data.name === 'string' && data.name ? data.name : doc.id;
            return {
              id: doc.id,
              name,
            };
          });
        } catch (dbErr: unknown) {
          console.warn('[API Workspaces DB fetch fallback]', dbErr instanceof Error ? dbErr.message : String(dbErr));
        }
      }

      res.json({ success: true, workspaces: dbWorkspaces });
    } catch (err: unknown) {
      console.error('[API Workspaces Error]', err);
      res.status(500).json({ success: false, error: 'Failed to fetch workspaces', code: 'WORKSPACES_FETCH_FAILED' });
    }
  };
}

/**
 * PATCH /api/admin/workspaces/:tenantId/seats — super_admin-only audited
 * update of tenants/{tenantId}.maxUsers.
 */
export function createUpdateWorkspaceSeatsHandler(
  deps: UpdateWorkspaceSeatsDependencies,
): RequestHandler {
  return async (req, res) => {
    const { decodedToken, identity } = (req as AuthedRequest).auth;
    if (!identity.isSuperAdmin) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Only platform administrators can override workspace seat limits.',
        code: 'FORBIDDEN',
      });
    }

    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({
        success: false,
        error: 'Database service is unavailable.',
        code: 'DB_UNAVAILABLE',
      });
    }

    const sanitizedTenantId = sanitizeTenantId(req.params?.tenantId);
    if (!sanitizedTenantId || sanitizedTenantId.length < 3) {
      return res.status(400).json({
        success: false,
        error: 'Invalid workspace identifier.',
        code: 'INVALID_TENANT_ID',
      });
    }

    const rawMaxUsers = req.body?.maxUsers;
    const maxUsers = typeof rawMaxUsers === 'number' ? rawMaxUsers : Number(rawMaxUsers);
    if (!Number.isInteger(maxUsers) || maxUsers < 1 || maxUsers > MAX_SEAT_OVERRIDE) {
      return res.status(400).json({
        success: false,
        error: `Seat limit must be a whole number between 1 and ${MAX_SEAT_OVERRIDE}.`,
        code: 'INVALID_MAX_USERS',
      });
    }

    try {
      const tenantRef = db.collection('tenants').doc(sanitizedTenantId);
      const tenantSnap = await tenantRef.get();
      if (!tenantSnap.exists) {
        return res.status(404).json({
          success: false,
          error: 'Workspace not found.',
          code: 'TENANT_NOT_FOUND',
        });
      }

      const tenantData = tenantSnap.data() || {};
      const currentUsers = Number.isFinite(Number(tenantData.currentUsers))
        ? Math.max(0, Number(tenantData.currentUsers))
        : 1;
      const previousMaxUsers = Number.isFinite(Number(tenantData.maxUsers))
        ? Number(tenantData.maxUsers)
        : null;

      if (maxUsers < currentUsers) {
        return res.status(400).json({
          success: false,
          error: `Cannot set seat limit (${maxUsers}) below currently active members (${currentUsers}).`,
          code: 'SEAT_LIMIT_BELOW_ACTIVE_USERS',
        });
      }

      const updatedAt = new Date().toISOString();
      await tenantRef.set(
        {
          maxUsers,
          updatedAt,
        },
        { merge: true },
      );

      try {
        await deps.getAuditLogService().logEvent({
          tenantId: sanitizedTenantId,
          action: 'tenant.seats.override',
          outcome: 'success',
          actor: {
            uid: decodedToken.uid,
            email: decodedToken.email,
            role: 'super_admin',
            rawIp: req.ip,
          },
          resourceType: 'tenant',
          resourceId: sanitizedTenantId,
          metadata: {
            previousMaxUsers,
            maxUsers,
            currentUsers,
          },
        });
      } catch (auditErr) {
        console.warn('[API Admin Workspace Seats] Failed to record audit log:', auditErr);
      }

      return res.json({
        success: true,
        tenantId: sanitizedTenantId,
        maxUsers,
        currentUsers,
        updatedAt,
      });
    } catch (err: unknown) {
      console.error('[API Admin Workspace Seats Error]', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to update workspace seat limit.',
        code: 'WORKSPACE_SEATS_UPDATE_FAILED',
      });
    }
  };
}

/**
 * POST /api/admin/workspaces/switch — super_admin-only workspace context
 * switch. Verifies target tenant, mints a scoped custom token preserving
 * super_admin privileges, logs an immutable audit entry, and returns the
 * settled tenantId.
 */
export function createSwitchWorkspaceHandler(
  deps: SwitchWorkspaceDependencies,
): RequestHandler {
  return async (req, res) => {
    const { decodedToken, identity } = (req as AuthedRequest).auth;
    if (!identity.isSuperAdmin) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Only platform administrators can switch workspace context.',
        code: 'FORBIDDEN',
      });
    }

    const db = deps.getDb();
    const adminAuth = deps.getAdminAuth();
    if (!db || !adminAuth) {
      return res.status(500).json({
        success: false,
        error: 'Authentication service is unavailable.',
        code: 'AUTH_PROVIDER_UNAVAILABLE',
      });
    }

    const sanitizedTenantId = sanitizeTenantId(req.body?.tenantId);
    if (!sanitizedTenantId || sanitizedTenantId.length < 3) {
      return res.status(400).json({
        success: false,
        error: 'Invalid workspace identifier: must be at least 3 alphanumeric characters.',
        code: 'INVALID_TENANT_ID',
      });
    }

    try {
      const tenantSnap = await db.collection('tenants').doc(sanitizedTenantId).get();
      if (!tenantSnap.exists) {
        return res.status(404).json({
          success: false,
          error: 'Target workspace does not exist.',
          code: 'TENANT_NOT_FOUND',
        });
      }

      const tenantData = tenantSnap.data() || {};
      const tenantName =
        typeof tenantData.name === 'string' && tenantData.name.trim()
          ? tenantData.name.trim()
          : sanitizedTenantId;

      const uid = decodedToken.uid;
      let existingClaims: Record<string, unknown> = {};
      if (typeof adminAuth.getUser === 'function') {
        try {
          const authUser = await adminAuth.getUser(uid);
          if (authUser?.customClaims && typeof authUser.customClaims === 'object') {
            existingClaims = { ...authUser.customClaims };
          }
        } catch {
          // Proceed with verified super_admin claims if getUser is unavailable.
        }
      }

      const nextClaims: Record<string, unknown> = {
        ...existingClaims,
        role: 'super_admin',
        isSuperAdmin: true,
        superadmin: true,
        tenantId: sanitizedTenantId,
      };

      await adminAuth.setCustomUserClaims(uid, nextClaims);
      const customToken = await adminAuth.createCustomToken(uid, nextClaims);

      // Keep server-side users/{uid} mirror aligned with the switched context.
      try {
        await db.collection('users').doc(uid).set(
          {
            tenantId: sanitizedTenantId,
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
        );
      } catch (mirrorErr) {
        console.warn('[API Admin Workspace Switch] Failed to update users mirror:', mirrorErr);
      }

      try {
        await deps.getAuditLogService().logEvent({
          tenantId: sanitizedTenantId,
          action: 'tenant.switch',
          outcome: 'success',
          actor: {
            uid,
            email: decodedToken.email,
            role: 'super_admin',
            rawIp: req.ip,
          },
          resourceType: 'tenant',
          resourceId: sanitizedTenantId,
          metadata: {
            previousTenantId: identity.tenantId ?? null,
            targetTenantId: sanitizedTenantId,
            tenantName,
          },
        });
      } catch (auditErr) {
        console.warn('[API Admin Workspace Switch] Failed to record audit log:', auditErr);
      }

      return res.json({
        success: true,
        tenantId: sanitizedTenantId,
        tenantName,
        customToken,
      });
    } catch (err: unknown) {
      console.error('[API Admin Workspace Switch Error]', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to switch workspace context.',
        code: 'WORKSPACE_SWITCH_FAILED',
      });
    }
  };
}
