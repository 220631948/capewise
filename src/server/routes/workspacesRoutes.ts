/**
 * ============================================================
 * FILE: src/server/routes/workspacesRoutes.ts
 * PURPOSE:
 *   Handler factories for multi-tenant workspace directory, membership
 *   listing, audited cross-tenant workspace switching, and super-admin
 *   seat-limit overrides:
 *     - GET /api/workspaces
 *     - GET /api/workspaces/memberships
 *     - POST /api/workspaces/switch
 *     - PATCH /api/workspaces/:tenantId/seats
 *
 * RESPONSIBILITIES:
 *   - Fail closed to an empty workspace list when an unassigned non-super-admin
 *     calls GET /api/workspaces without querying Firestore
 *   - Enrich workspace directory records with live currentUsers, maxUsers, and
 *     subscription plan tier from PLAN_CATALOG
 *   - Return caller's verified active memberships (with lazy backfill from
 *     users/{uid}.tenantId) on GET /api/workspaces/memberships
 *   - Validate active membership (or super_admin privilege) on POST /api/workspaces/switch,
 *     mint fresh custom claims via Admin SDK, mirror active workspace to users/{uid}
 *     and user_profiles/{uid}, record an immutable audit event, and return a customToken
 *   - Restrict direct maxUsers overrides on PATCH /api/workspaces/:tenantId/seats
 *     strictly to super_admin callers with immutable audit logging
 *
 * ARCHITECTURE ROLE:
 *   Handler factory module consumed by server.ts, which owns route registration
 *   and inline requireAuth() guards. Consumers: server.ts, workspacesRoutes.test.ts.
 *
 * KEY ELEMENTS:
 *   - WorkspacesRouteDependencies, WorkspaceDirectoryRecord, WorkspaceMembershipView
 *   - createWorkspacesHandler
 *   - createWorkspaceMembershipsHandler
 *   - createSwitchWorkspaceHandler
 *   - createUpdateWorkspaceSeatsHandler
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - firebase-admin/auth Auth (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../../services/billing/planCatalog.ts (PLAN_CATALOG)
 *   - ../../services/tenancy/TenantMembershipService.ts
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated Express requests with req.auth populated by requireAuth().
 *   Output: Structured JSON responses; 400/403/404/409/500 on validation or authorization failures.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added GET /api/workspaces/memberships, POST /api/workspaces/switch,
 *     PATCH /api/workspaces/:tenantId/seats, and live billing/seat enrichment on
 *     GET /api/workspaces while preserving CWE-639 fail-closed tenant isolation.
 *   - Extracted from server.ts to fix CWE-639 IDOR where unassigned non-super-admins
 *     bypassed the tenant filter and queried tenants.limit(100), and where assigned
 *     non-super-admins queried by a nonexistent tenantId field instead of doc ID.
 *
 * AI AGENT NOTES:
 *   - Keep requireAuth() inline at every registration site in server.ts.
 *   - Never fall back to a collection scan for non-super-admin callers.
 *   - Never allow non-super-admins to switch into a tenant without an active
 *     server-verified membership record, or to override maxUsers directly.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { Auth } from 'firebase-admin/auth';
import type { AuthedRequest } from '../authGuard.ts';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';
import type { PlanTier, SubscriptionRecord } from '../../services/billing/types.ts';
import {
  TenantMembershipService,
  membershipDocId,
  normalizeMembershipRole,
  resolveEffectiveMaxUsers,
  resolveWorkspacePlanId,
  type MembershipRole,
} from '../../services/tenancy/TenantMembershipService.ts';

export interface WorkspaceAuditLogger {
  logEvent: (event: {
    tenantId: string;
    action: string;
    outcome: 'success' | 'denied';
    actor: {
      uid: string;
      email?: string;
      role?: string;
      rawIp?: string;
    };
    resourceType: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
  }) => Promise<unknown>;
}

export interface WorkspacesRouteDependencies {
  getDb: () => any;
  getAdminAuth?: () => Auth | null;
  getAuditLogService?: () => WorkspaceAuditLogger | null;
}

export interface WorkspaceDirectoryRecord {
  id: string;
  name: string;
  planId: PlanTier;
  planName: string;
  tier: string;
  currentUsers: number;
  maxUsers: number;
  adminEmail: string;
  createdAt: string;
  status: 'active' | 'suspended' | 'trial';
  workspaceType: 'personal' | 'organization';
  canOverrideSeats: boolean;
}

export interface WorkspaceMembershipView {
  id: string;
  uid: string;
  tenantId: string;
  tenantName: string;
  role: MembershipRole;
  status: 'active';
  isActive: boolean;
  currentUsers: number;
  maxUsers: number;
  planId: PlanTier;
  planName: string;
  workspaceType: 'personal' | 'organization';
}

function nonEmptyString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function coerceIsoDate(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value && typeof (value as { toDate?: () => Date }).toDate === 'function') {
    try {
      return (value as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return new Date(0).toISOString();
    }
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return '';
}

function coerceWorkspaceStatus(raw: unknown): 'active' | 'suspended' | 'trial' {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : 'active';
  if (s === 'suspended' || s === 'trial') return s;
  return 'active';
}

async function fetchSubscriptionSafe(db: any, tenantId: string): Promise<Partial<SubscriptionRecord> | null> {
  if (!db) return null;
  try {
    const col = db.collection('subscriptions');
    if (typeof col?.doc !== 'function') return null;
    const snap = await col.doc(tenantId).get();
    return snap?.exists ? (snap.data() as Partial<SubscriptionRecord>) : null;
  } catch {
    return null;
  }
}

async function resolveLiveSeatMetrics(
  db: any,
  membershipService: TenantMembershipService,
  tenantId: string,
  tenantData: Record<string, unknown>
): Promise<{
  planId: PlanTier;
  planName: string;
  currentUsers: number;
  maxUsers: number;
}> {
  const [subscription, activeMemberCount] = await Promise.all([
    fetchSubscriptionSafe(db, tenantId),
    membershipService.countActiveMembersForTenant(tenantId),
  ]);

  const planId = resolveWorkspacePlanId(tenantData, subscription);
  const planName = PLAN_CATALOG[planId].name;
  const maxUsers = resolveEffectiveMaxUsers(tenantData, subscription);

  const storedCurrent = Number(tenantData.currentUsers);
  const currentUsers =
    activeMemberCount !== null && activeMemberCount > 0
      ? Math.max(activeMemberCount, Number.isFinite(storedCurrent) && storedCurrent > 0 ? Math.floor(storedCurrent) : 0)
      : Number.isFinite(storedCurrent) && storedCurrent > 0
        ? Math.floor(storedCurrent)
        : 1;

  return { planId, planName, currentUsers, maxUsers };
}

function buildDirectoryRecord(
  tenantId: string,
  tenantData: Record<string, unknown>,
  metrics: { planId: PlanTier; planName: string; currentUsers: number; maxUsers: number },
  canOverrideSeats: boolean
): WorkspaceDirectoryRecord {
  return {
    id: tenantId,
    name: nonEmptyString(tenantData.name) || nonEmptyString(tenantData.tenantName) || tenantId,
    planId: metrics.planId,
    planName: metrics.planName,
    tier: metrics.planId,
    currentUsers: metrics.currentUsers,
    maxUsers: metrics.maxUsers,
    adminEmail: nonEmptyString(tenantData.adminEmail) || nonEmptyString(tenantData.ownerEmail) || '',
    createdAt: coerceIsoDate(tenantData.createdAt),
    status: coerceWorkspaceStatus(tenantData.status),
    workspaceType: tenantData.workspaceType === 'personal' ? 'personal' : 'organization',
    canOverrideSeats,
  };
}

/** GET /api/workspaces — list workspaces visible to the authenticated caller with live seat/plan metadata. */
export function createWorkspacesHandler(
  deps: WorkspacesRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    const { identity, decodedToken } = (req as AuthedRequest).auth;
    const isSuper = identity.isSuperAdmin === true || identity.role === 'super_admin';
    const rawCallerTenantId = identity.tenantId;
    const callerUid = nonEmptyString(decodedToken?.uid || identity.uid);

    try {
      let dbWorkspaces: WorkspaceDirectoryRecord[] = [];

      if (!isSuper) {
        const callerTenantId = typeof rawCallerTenantId === 'string' ? rawCallerTenantId.trim() : '';
        if (!callerTenantId) {
          // Fail closed with zero Firestore calls for unassigned non-super-admins (CWE-639).
          return res.json({ success: true, workspaces: [] });
        }

        if (db) {
          const membershipService = new TenantMembershipService(db);
          const candidateTenantIds = new Set<string>([callerTenantId]);

          // Include any additional workspaces where this caller holds an active tenant_admin membership.
          if (callerUid && identity.role === 'tenant_admin') {
            try {
              const memberships = await membershipService.listActiveMembershipsForUser(callerUid);
              for (const m of memberships) {
                if (m.role === 'tenant_admin' && m.tenantId) {
                  candidateTenantIds.add(m.tenantId);
                }
              }
            } catch {
              // Fall back cleanly to the caller's active tenantId.
            }
          }

          const results: WorkspaceDirectoryRecord[] = [];
          for (const tenantId of candidateTenantIds) {
            try {
              const doc = await db.collection('tenants').doc(tenantId).get();
              if (doc?.exists) {
                const data = doc.data() || {};
                const metrics = await resolveLiveSeatMetrics(db, membershipService, doc.id, data);
                results.push(buildDirectoryRecord(doc.id, data, metrics, false));
              }
            } catch (dbErr) {
              console.warn('[API Workspaces DB fetch fallback]', dbErr instanceof Error ? dbErr.message : String(dbErr));
            }
          }
          dbWorkspaces = results;
        }
      } else if (db) {
        try {
          const membershipService = new TenantMembershipService(db);
          const snapshots = await db.collection('tenants').limit(100).get();
          const docs = Array.isArray(snapshots?.docs) ? snapshots.docs : [];
          dbWorkspaces = await Promise.all(
            docs.map(async (doc: { id: string; data: () => Record<string, unknown> | undefined }) => {
              const data = doc.data() || {};
              const metrics = await resolveLiveSeatMetrics(db, membershipService, doc.id, data);
              return buildDirectoryRecord(doc.id, data, metrics, true);
            })
          );
        } catch (dbErr) {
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

/** GET /api/workspaces/memberships — return caller's verified active memberships + live plan/seat metrics. */
export function createWorkspaceMembershipsHandler(
  deps: WorkspacesRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({
        success: false,
        error: 'Database not initialized',
        code: 'DB_UNAVAILABLE',
      });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = nonEmptyString(decodedToken?.uid || identity.uid);
    if (!uid) {
      return res.status(401).json({
        success: false,
        error: 'Authenticated user required',
        code: 'UNAUTHENTICATED',
      });
    }

    const isSuper = identity.isSuperAdmin === true || identity.role === 'super_admin';
    const activeTenantId = nonEmptyString(identity.tenantId) || null;

    try {
      const membershipService = new TenantMembershipService(db);

      // Lazily backfill legacy users/{uid}.tenantId bindings into tenant_memberships.
      await membershipService.ensureBackfilledMembershipForUser(uid, {
        tenantId: activeTenantId,
        role: identity.role,
        email: decodedToken?.email || identity.email,
      });

      const activeMemberships = await membershipService.listActiveMembershipsForUser(uid);

      const memberships: WorkspaceMembershipView[] = await Promise.all(
        activeMemberships.map(async (m) => {
          const tenantSnap = await db.collection('tenants').doc(m.tenantId).get().catch(() => null);
          const tenantData = tenantSnap?.exists ? (tenantSnap.data() || {}) : {};
          const metrics = await resolveLiveSeatMetrics(db, membershipService, m.tenantId, tenantData);
          const liveName = nonEmptyString(tenantData.name) || m.tenantName || m.tenantId;
          return {
            id: m.id,
            uid: m.uid,
            tenantId: m.tenantId,
            tenantName: liveName,
            role: m.role,
            status: 'active' as const,
            isActive: m.tenantId === activeTenantId,
            currentUsers: metrics.currentUsers,
            maxUsers: metrics.maxUsers,
            planId: metrics.planId,
            planName: metrics.planName,
            workspaceType: tenantData.workspaceType === 'personal' ? 'personal' : 'organization',
          };
        })
      );

      let platformWorkspaces: WorkspaceMembershipView[] = [];
      if (isSuper) {
        const snapshots = await db.collection('tenants').limit(100).get().catch(() => ({ docs: [] }));
        const docs = Array.isArray(snapshots?.docs) ? snapshots.docs : [];
        platformWorkspaces = await Promise.all(
          docs.map(async (doc: { id: string; data: () => Record<string, unknown> | undefined }) => {
            const data = doc.data() || {};
            const metrics = await resolveLiveSeatMetrics(db, membershipService, doc.id, data);
            return {
              id: membershipDocId(uid, doc.id),
              uid,
              tenantId: doc.id,
              tenantName: nonEmptyString(data.name) || nonEmptyString(data.tenantName) || doc.id,
              role: 'super_admin' as const,
              status: 'active' as const,
              isActive: doc.id === activeTenantId,
              currentUsers: metrics.currentUsers,
              maxUsers: metrics.maxUsers,
              planId: metrics.planId,
              planName: metrics.planName,
              workspaceType: data.workspaceType === 'personal' ? 'personal' : 'organization',
            };
          })
        );
      }

      const uniqueTargetIds = new Set<string>(memberships.map((m) => m.tenantId));
      for (const pw of platformWorkspaces) {
        uniqueTargetIds.add(pw.tenantId);
      }

      return res.json({
        success: true,
        activeTenantId,
        isSuperAdmin: isSuper,
        canSwitch: uniqueTargetIds.size > 1,
        memberships,
        ...(isSuper ? { platformWorkspaces } : {}),
      });
    } catch (err: unknown) {
      console.error('[API Workspace Memberships Error]', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to load workspace memberships',
        code: 'MEMBERSHIPS_FETCH_FAILED',
      });
    }
  };
}

/** POST /api/workspaces/switch — validate membership (or super_admin), mint claims, mirror profile, audit log. */
export function createSwitchWorkspaceHandler(
  deps: WorkspacesRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    const adminAuth = deps.getAdminAuth?.() ?? null;
    if (!db || !adminAuth) {
      return res.status(500).json({
        success: false,
        error: 'Firebase Admin not initialized',
        code: 'ADMIN_UNAVAILABLE',
      });
    }

    const rawTenantId = req.body?.tenantId;
    const targetTenantId = typeof rawTenantId === 'string' ? rawTenantId.trim() : '';
    if (!targetTenantId || targetTenantId.includes('/') || targetTenantId.length > 128) {
      return res.status(400).json({
        success: false,
        error: 'A valid target workspace identifier is required.',
        code: 'INVALID_TENANT_ID',
      });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = nonEmptyString(decodedToken?.uid || identity.uid);
    if (!uid) {
      return res.status(401).json({
        success: false,
        error: 'Authenticated user required',
        code: 'UNAUTHENTICATED',
      });
    }

    const isSuper = identity.isSuperAdmin === true || identity.role === 'super_admin';
    const previousTenantId = nonEmptyString(identity.tenantId) || null;

    try {
      const membershipService = new TenantMembershipService(db);

      // Ensure legacy single-tenant binding is backfilled before checking memberships.
      await membershipService.ensureBackfilledMembershipForUser(uid, {
        tenantId: previousTenantId,
        role: identity.role,
        email: decodedToken?.email || identity.email,
      });

      const membership = await membershipService.getMembership(uid, targetTenantId);

      // Non-super-admins MUST hold an active verified membership for the target tenant.
      if (!isSuper) {
        if (!membership || membership.status !== 'active') {
          return res.status(403).json({
            success: false,
            error: 'You do not have an active membership in the requested workspace.',
            code: 'MEMBERSHIP_REQUIRED',
          });
        }
      }

      // Verify target tenant exists
      const tenantSnap = await db.collection('tenants').doc(targetTenantId).get();
      if (!tenantSnap?.exists) {
        return res.status(404).json({
          success: false,
          error: 'Target workspace was not found.',
          code: 'TENANT_NOT_FOUND',
        });
      }

      const tenantData = tenantSnap.data() || {};
      const targetTenantName =
        nonEmptyString(tenantData.name) ||
        nonEmptyString(tenantData.tenantName) ||
        membership?.tenantName ||
        targetTenantId;

      // Determine target role: super_admin preserves platform privilege; regular members use verified membership role.
      let targetRole: MembershipRole;
      if (isSuper) {
        targetRole = 'super_admin';
      } else {
        const normalized = normalizeMembershipRole(membership?.role);
        targetRole = normalized === 'super_admin' ? 'standard_user' : normalized;
      }

      // Read existing Firebase Auth custom claims to preserve unrelated flags cleanly.
      let existingClaims: Record<string, unknown> = {};
      if (typeof adminAuth.getUser === 'function') {
        try {
          const authUser = await adminAuth.getUser(uid);
          if (authUser?.customClaims && typeof authUser.customClaims === 'object') {
            existingClaims = { ...authUser.customClaims };
          }
        } catch {
          // Fall back to empty claims object when getUser is unavailable.
        }
      }

      const nextClaims: Record<string, unknown> = {
        ...existingClaims,
        role: targetRole,
        tenantId: targetTenantId,
      };
      if (isSuper) {
        nextClaims.superadmin = true;
        nextClaims.isSuperAdmin = true;
      } else {
        delete nextClaims.superadmin;
        delete nextClaims.isSuperAdmin;
      }

      const nowIso = new Date().toISOString();

      // 1. Update Firebase Auth custom claims
      await adminAuth.setCustomUserClaims(uid, nextClaims);

      // 2. Mirror active workspace to users/{uid} and user_profiles/{uid} via Admin SDK
      const writes: Promise<unknown>[] = [
        db.collection('users').doc(uid).set(
          {
            uid,
            tenantId: targetTenantId,
            role: targetRole,
            roles: [targetRole],
            isSuperAdmin: isSuper,
            updatedAt: nowIso,
          },
          { merge: true }
        ),
        db.collection('user_profiles').doc(uid).set(
          {
            uid,
            tenantId: targetTenantId,
            tenantName: targetTenantName,
            role: targetRole,
            updatedAt: nowIso,
          },
          { merge: true }
        ),
      ];

      if (membership) {
        writes.push(
          db.collection('tenant_memberships').doc(membership.id).set(
            {
              tenantName: targetTenantName,
              lastSwitchedAt: nowIso,
              updatedAt: nowIso,
            },
            { merge: true }
          )
        );
      }

      await Promise.all(writes);

      // 3. Mint fresh custom token carrying updated claims
      const customToken = await adminAuth.createCustomToken(uid, nextClaims);

      // 4. Record immutable audit event
      const auditLogger = deps.getAuditLogService?.() ?? null;
      if (auditLogger) {
        try {
          await auditLogger.logEvent({
            tenantId: targetTenantId,
            action: 'tenant.workspace.switched',
            outcome: 'success',
            actor: {
              uid,
              email: decodedToken?.email || identity.email || undefined,
              role: targetRole,
              rawIp: req.ip,
            },
            resourceType: 'tenant_membership',
            resourceId: membershipDocId(uid, targetTenantId),
            metadata: {
              previousTenantId,
              targetTenantId,
              targetTenantName,
              assignedRole: targetRole,
              switchedAsSuperAdmin: isSuper,
            },
          });
        } catch (auditErr) {
          console.warn('[API Workspaces Switch] Failed to record audit log:', auditErr);
        }
      }

      return res.json({
        success: true,
        tenantId: targetTenantId,
        tenantName: targetTenantName,
        role: targetRole,
        customToken,
      });
    } catch (err: unknown) {
      console.error('[API Workspaces Switch Error]', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to switch workspace.',
        code: 'WORKSPACE_SWITCH_FAILED',
      });
    }
  };
}

/** PATCH /api/workspaces/:tenantId/seats — audited super_admin maxUsers override. */
export function createUpdateWorkspaceSeatsHandler(
  deps: WorkspacesRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({
        success: false,
        error: 'Database not initialized',
        code: 'DB_UNAVAILABLE',
      });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const isSuper = identity.isSuperAdmin === true || identity.role === 'super_admin';
    if (!isSuper) {
      return res.status(403).json({
        success: false,
        error: 'Direct seat overrides require platform administrator privileges. Upgrade your plan in Billing & Plans.',
        code: 'SUPER_ADMIN_REQUIRED',
        upgradeUrl: '/app/settings?tab=billing',
      });
    }

    const tenantId = typeof req.params?.tenantId === 'string' ? req.params.tenantId.trim() : '';
    if (!tenantId || tenantId.includes('/') || tenantId.length > 128) {
      return res.status(400).json({
        success: false,
        error: 'A valid workspace identifier is required.',
        code: 'INVALID_TENANT_ID',
      });
    }

    const rawMaxUsers = req.body?.maxUsers;
    const maxUsers = typeof rawMaxUsers === 'number' ? rawMaxUsers : Number(rawMaxUsers);
    if (!Number.isInteger(maxUsers) || maxUsers < 1 || maxUsers > 5000) {
      return res.status(400).json({
        success: false,
        error: 'Maximum seats must be a whole number between 1 and 5000.',
        code: 'INVALID_MAX_USERS',
      });
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : '';

    try {
      const tenantRef = db.collection('tenants').doc(tenantId);
      const tenantSnap = await tenantRef.get();
      if (!tenantSnap?.exists) {
        return res.status(404).json({
          success: false,
          error: 'Workspace not found.',
          code: 'TENANT_NOT_FOUND',
        });
      }

      const tenantData = tenantSnap.data() || {};
      const membershipService = new TenantMembershipService(db);
      const metrics = await resolveLiveSeatMetrics(db, membershipService, tenantId, tenantData);

      if (maxUsers < metrics.currentUsers) {
        return res.status(409).json({
          success: false,
          error: `Cannot set maximum seats (${maxUsers}) below currently active members (${metrics.currentUsers}).`,
          code: 'SEAT_LIMIT_BELOW_ACTIVE_USERS',
          currentUsers: metrics.currentUsers,
          maxUsers,
        });
      }

      const nowIso = new Date().toISOString();
      const actorUid = nonEmptyString(decodedToken?.uid || identity.uid);

      await tenantRef.set(
        {
          maxUsers,
          seatOverrideBy: actorUid,
          seatOverrideAt: nowIso,
          ...(reason ? { seatOverrideReason: reason } : {}),
          updatedAt: nowIso,
        },
        { merge: true }
      );

      // Keep subscriptions/{tenantId}.maxUsers in parity if a subscription document exists.
      try {
        const subRef = db.collection('subscriptions').doc(tenantId);
        const subSnap = await subRef.get();
        if (subSnap?.exists) {
          await subRef.set({ maxUsers, updatedAt: nowIso }, { merge: true });
        }
      } catch {
        // Non-fatal if subscriptions collection is absent in minimal mocks.
      }

      const auditLogger = deps.getAuditLogService?.() ?? null;
      if (auditLogger) {
        try {
          await auditLogger.logEvent({
            tenantId,
            action: 'tenant.seats.overridden',
            outcome: 'success',
            actor: {
              uid: actorUid,
              email: decodedToken?.email || identity.email || undefined,
              role: 'super_admin',
              rawIp: req.ip,
            },
            resourceType: 'tenant',
            resourceId: tenantId,
            metadata: {
              previousMaxUsers: metrics.maxUsers,
              nextMaxUsers: maxUsers,
              currentUsers: metrics.currentUsers,
              reason: reason || null,
            },
          });
        } catch (auditErr) {
          console.warn('[API Workspaces Seats] Failed to record audit log:', auditErr);
        }
      }

      return res.json({
        success: true,
        tenantId,
        previousMaxUsers: metrics.maxUsers,
        maxUsers,
        currentUsers: metrics.currentUsers,
      });
    } catch (err: unknown) {
      console.error('[API Workspaces Seats Error]', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to update workspace seat allocation.',
        code: 'SEAT_UPDATE_FAILED',
      });
    }
  };
}
