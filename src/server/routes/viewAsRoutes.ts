/**
 * ============================================================
 * FILE: src/server/routes/viewAsRoutes.ts
 * PURPOSE:
 *   Read-only Express handlers that honor `req.auth.effectiveTarget` during
 *   active View-As sessions so impersonating admins inspect target-scoped
 *   workspace data via Admin SDK without holding target Firestore credentials.
 *
 * RESPONSIBILITIES:
 *   - Serve GET /api/view-as/tenant-dashboard scoped to effectiveTarget's
 *     tenantId and uid (or the caller's own identity when not in View-As mode)
 *   - Serve GET /api/view-as/user-context returning the target user's read-only
 *     profile metadata and active View-As session status
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts behind requireAuth(). Pure dependency injection
 *   (getDb) allows unit and HTTP tests without live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - ViewAsRouteDependencies
 *   - createViewAsTenantDashboardHandler
 *   - createViewAsUserContextHandler
 *
 * DEPENDENCIES:
 *   - express (type imports only)
 *   - ../authGuard.ts (AuthedRequest)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated GET request with optional X-View-As-Token
 *   Output: Read-only JSON payload scoped to effectiveTarget (or identity)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to route impersonated frontend data views through
 *     server-enforced read-only API endpoints honoring effectiveTarget.
 *
 * AI AGENT NOTES:
 *   - Keep these routes strictly read-only (GET only).
 *   - Never allow query params to override effectiveTarget.tenantId or uid.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export interface ViewAsRouteDependencies {
  getDb: () => any;
}

function resolveEffectiveScope(req: AuthedRequest) {
  const { identity, effectiveTarget } = req.auth;
  if (effectiveTarget) {
    return {
      uid: effectiveTarget.uid,
      email: effectiveTarget.email,
      role: effectiveTarget.role,
      tenantId: effectiveTarget.tenantId,
      isViewAs: true,
      sessionId: effectiveTarget.sessionId,
      expiresAt: effectiveTarget.expiresAt,
      mode: effectiveTarget.mode,
    };
  }
  return {
    uid: identity.uid ?? req.auth.decodedToken.uid,
    email: identity.email ?? req.auth.decodedToken.email ?? null,
    role: identity.role,
    tenantId: identity.tenantId ?? null,
    isViewAs: false,
    sessionId: null,
    expiresAt: null,
    mode: null,
  };
}

/**
 * GET /api/view-as/tenant-dashboard
 * Returns tenant member list and live workspace counts scoped to the effective
 * target user's tenantId and uid (fail-closed to empty when unassigned).
 */
export function createViewAsTenantDashboardHandler(
  deps: ViewAsRouteDependencies
): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const scope = resolveEffectiveScope(req as AuthedRequest);
    const tenantId = typeof scope.tenantId === 'string' ? scope.tenantId.trim() : '';

    if (!tenantId) {
      return res.json({
        success: true,
        readOnly: scope.isViewAs,
        tenantId: null,
        tenantName: null,
        users: [],
        stats: {
          memberCount: 0,
          projectCount: 0,
          drawingsCount: 0,
          activeTasks: 0,
        },
        effectiveTarget: scope.isViewAs
          ? {
              uid: scope.uid,
              email: scope.email,
              role: scope.role,
              tenantId: scope.tenantId,
              sessionId: scope.sessionId,
              expiresAt: scope.expiresAt,
              mode: scope.mode,
            }
          : null,
      });
    }

    try {
      const [tenantSnap, usersSnap, projectsSnap, drawingsSnap, tasksSnap] =
        await Promise.all([
          db.collection('tenants').doc(tenantId).get(),
          db.collection('user_profiles').where('tenantId', '==', tenantId).get(),
          db.collection('saved_projects').where('tenantId', '==', tenantId).get(),
          db.collection('drawings').where('tenantId', '==', tenantId).get(),
          scope.uid
            ? db.collection('tasks').where('ownerUid', '==', scope.uid).get()
            : Promise.resolve({ docs: [] }),
        ]);

      const users = (usersSnap?.docs ?? []).map((doc: any) => {
        const data = doc.data() || {};
        return {
          id: doc.id,
          uid: data.uid || doc.id,
          fullName: data.fullName || data.displayName || 'Workspace Analyst',
          email: data.email || '',
          role: data.role || 'standard_user',
          tenantId: data.tenantId || tenantId,
        };
      });

      const activeTasks = (tasksSnap?.docs ?? []).filter(
        (doc: any) => (doc.data() || {}).status !== 'done'
      ).length;

      const tenantName = tenantSnap?.exists
        ? ((tenantSnap.data() || {}).name || tenantId)
        : tenantId;

      return res.json({
        success: true,
        readOnly: scope.isViewAs,
        tenantId,
        tenantName,
        users,
        stats: {
          memberCount: users.length,
          projectCount: projectsSnap?.docs?.length ?? 0,
          drawingsCount: drawingsSnap?.docs?.length ?? 0,
          activeTasks,
        },
        effectiveTarget: scope.isViewAs
          ? {
              uid: scope.uid,
              email: scope.email,
              role: scope.role,
              tenantId: scope.tenantId,
              sessionId: scope.sessionId,
              expiresAt: scope.expiresAt,
              mode: scope.mode,
            }
          : null,
      });
    } catch (err) {
      console.error('[VIEW_AS_TENANT_DASHBOARD_ERROR]', err);
      return sendSafeError(res, err, { message: 'Failed to load tenant dashboard snapshot' });
    }
  };
}

/**
 * GET /api/view-as/user-context
 * Validates the active View-As session (via requireAuth) and returns the
 * effective target user's read-only profile metadata.
 */
export function createViewAsUserContextHandler(
  deps: ViewAsRouteDependencies
): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const scope = resolveEffectiveScope(req as AuthedRequest);
    try {
      let profileData: Record<string, unknown> | null = null;
      if (scope.uid) {
        const snap = await db.collection('user_profiles').doc(scope.uid).get();
        if (snap?.exists) {
          profileData = snap.data() || null;
        }
      }

      return res.json({
        success: true,
        readOnly: scope.isViewAs,
        sessionId: scope.sessionId,
        expiresAt: scope.expiresAt,
        mode: scope.mode,
        target: {
          uid: scope.uid,
          email: scope.email,
          role: scope.role,
          tenantId: scope.tenantId,
          fullName:
            typeof profileData?.fullName === 'string'
              ? profileData.fullName
              : null,
          tenantName:
            typeof profileData?.tenantName === 'string'
              ? profileData.tenantName
              : null,
        },
      });
    } catch (err) {
      console.error('[VIEW_AS_USER_CONTEXT_ERROR]', err);
      return sendSafeError(res, err, { message: 'Failed to load View-As user context' });
    }
  };
}
