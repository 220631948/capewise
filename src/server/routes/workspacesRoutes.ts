/**
 * ============================================================
 * FILE: src/server/routes/workspacesRoutes.ts
 * PURPOSE:
 *   Handler factory for GET /api/workspaces. Enforces fail-closed tenant
 *   isolation for non-super-admin callers and performs direct document lookup
 *   on tenants/{tenantId} instead of scanning the tenants collection.
 * RESPONSIBILITIES:
 *   - Fail closed to an empty workspace list when a non-super-admin has no
 *     assigned tenantId (null, undefined, or whitespace-only) without querying
 *     Firestore
 *   - Fetch only the caller's tenant document by ID for assigned non-super-admins
 *   - List up to 100 tenants for verified super-admin callers
 * ARCHITECTURE ROLE:
 *   Handler factory consumed by server.ts, which owns registration and the
 *   requireAuth() guard. Consumers: server.ts, workspacesRoutes.test.ts.
 * KEY ELEMENTS:
 *   - WorkspacesRouteDependencies
 *   - createWorkspacesHandler
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - injected at registration: getDb
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated request with req.auth.identity populated by requireAuth().
 *   Output: { success: true, workspaces: Array<{ id: string; name: string }> }; 500 JSON on unexpected errors.
 *
 * CHANGE NOTES:
 *   - Extracted from server.ts to fix CWE-639 IDOR where unassigned non-super-admins
 *     bypassed the tenant filter and queried tenants.limit(100), and where assigned
 *     non-super-admins queried by a nonexistent tenantId field instead of doc ID.
 *
 * AI AGENT NOTES:
 *   - Keep requireAuth() inline at the registration site in server.ts.
 *   - Never fall back to a collection scan for non-super-admin callers.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import { isSuperAdminClaims, type AuthedRequest } from '../authGuard.ts';

export interface WorkspacesRouteDependencies {
  getDb: () => any;
}

/** GET /api/workspaces — list workspaces visible to the authenticated caller (or effectiveTarget during View-As). */
export function createWorkspacesHandler(
  deps: WorkspacesRouteDependencies,
): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    const { identity, effectiveTarget } = (req as AuthedRequest).auth;
    const isSuper = effectiveTarget
      ? isSuperAdminClaims({ role: effectiveTarget.role })
      : identity.isSuperAdmin;
    const rawCallerTenantId = effectiveTarget
      ? effectiveTarget.tenantId
      : identity.tenantId;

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
              dbWorkspaces = [{ id: doc.id, name: data.name || doc.id }];
            }
          } catch (dbErr) {
            console.warn('[API Workspaces DB fetch fallback]', (dbErr as any)?.message);
          }
        }
      } else if (db) {
        try {
          const snapshots = await db.collection('tenants').limit(100).get();
          dbWorkspaces = snapshots.docs.map((doc: any) => {
            const data = doc.data() || {};
            return {
              id: doc.id,
              name: data.name || doc.id,
            };
          });
        } catch (dbErr) {
          console.warn('[API Workspaces DB fetch fallback]', (dbErr as any)?.message);
        }
      }

      res.json({ success: true, workspaces: dbWorkspaces });
    } catch (err: any) {
      console.error('[API Workspaces Error]', err);
      res.status(500).json({ success: false, error: 'Failed to fetch workspaces', code: 'WORKSPACES_FETCH_FAILED' });
    }
  };
}
