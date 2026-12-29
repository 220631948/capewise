/**
 * ============================================================
 * FILE: src/server/routes/adminWorkspacesRoutes.ts
 * PURPOSE:
 *   Role-scoped Express route handlers for workspace seat governance:
 *   - GET /api/admin/workspaces
 *   - PATCH /api/admin/workspaces/:tenantId/seats
 *
 * RESPONSIBILITIES:
 *   - Return all tenant workspaces for super_admin callers and only the
 *     token-verified tenantId document for tenant_admin callers (fail closed
 *     with empty list and zero Firestore reads when tenantId is absent).
 *   - Normalize tenant documents to canonical Tenant fields (id, name,
 *     currentUsers, maxUsers, status, and optional tier/contactEmail only
 *     when present on the Firestore document).
 *   - Enforce tenant isolation on seat updates so tenant_admin callers can
 *     only modify their own workspace.
 *   - Execute seat limit updates atomically inside a Firestore transaction
 *     that reads fresh currentUsers, rejects non-integer or below-active
 *     values with structured JSON errors, updates maxUsers and updatedAt,
 *     and appends an immutable audit log entry under
 *     /tenants/{tenantId}/auditLogs/{logId}.
 *
 * ARCHITECTURE ROLE:
 *   Handler factories consumed by server.ts, which owns route registration
 *   with rate limiters (adminReadLimiter / adminWriteLimiter) ahead of
 *   adminRequireRole(['tenant_admin', 'super_admin']).
 *
 * KEY ELEMENTS:
 *   - AdminWorkspaceRecord
 *   - AdminWorkspacesRouteDependencies
 *   - normalizeTenantWorkspace
 *   - createAdminListWorkspacesHandler
 *   - createAdminUpdateWorkspaceSeatsHandler
 *
 * DEPENDENCIES:
 *   - node:crypto (randomUUID)
 *   - express RequestHandler (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../http/sendSafeError.ts
 *   - ../../services/audit/AuditLogService.ts (hashIpAddress, redactAuditMetadata)
 *
 * DATA FLOW:
 *   Input:
 *     Authenticated Express requests with req.auth populated by adminRequireRole.
 *   Output:
 *     Structured JSON responses with canonical workspace records or error payloads.
 *
 * CHANGE NOTES:
 *   - Created to back /app/workspaces with role-scoped server reads and
 *     transactional, audited seat mutations.
 *
 * AI AGENT NOTES:
 *   - Keep adminRequireRole(['tenant_admin', 'super_admin']) and
 *     adminWriteLimiter inline at the registration sites in server.ts.
 *   - Never synthesize placeholder tier or contactEmail values when absent.
 *   - Keep maxUsers and currentUsers field names identical to POST /api/tenants/invites.
 * ============================================================
 */

import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { hashIpAddress, redactAuditMetadata } from '../../services/audit/AuditLogService.ts';

export type CanonicalTenantTier = 'pilot' | 'standard' | 'enterprise';

export interface AdminWorkspaceRecord {
  id: string;
  name: string;
  currentUsers: number;
  maxUsers: number;
  status: 'active' | 'suspended';
  tier?: CanonicalTenantTier;
  contactEmail?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface WorkspaceDocSnapshotLike {
  id: string;
  exists?: boolean;
  data?: () => Record<string, unknown> | undefined;
}

export interface WorkspaceDocRefLike {
  get(): Promise<WorkspaceDocSnapshotLike>;
  collection(name: string): {
    doc(id: string): WorkspaceDocRefLike;
  };
}

export interface WorkspaceTransactionLike<TDocRef = WorkspaceDocRefLike> {
  get(ref: TDocRef): Promise<WorkspaceDocSnapshotLike>;
  update(ref: TDocRef, data: Record<string, unknown>): unknown;
  set(ref: TDocRef, data: Record<string, unknown>): unknown;
}

export interface WorkspaceFirestoreLike<TDocRef extends WorkspaceDocRefLike = WorkspaceDocRefLike> {
  collection(name: string): {
    doc(id: string): TDocRef;
    get(): Promise<{ docs?: ReadonlyArray<WorkspaceDocSnapshotLike> }>;
  };
  runTransaction<T>(fn: (tx: WorkspaceTransactionLike<TDocRef>) => Promise<T>): Promise<T>;
}

export interface AdminWorkspacesRouteDependencies {
  getDb: () => WorkspaceFirestoreLike | null | undefined;
}

const VALID_TIERS = new Set<CanonicalTenantTier>(['pilot', 'standard', 'enterprise']);

class WorkspaceSeatError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'WorkspaceSeatError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function toIsoTimestamp(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: unknown }).toDate === 'function') {
    const date = (value as { toDate: () => Date }).toDate();
    if (date instanceof Date && !Number.isNaN(date.getTime())) {
      return date.toISOString();
    }
  }
  return undefined;
}

function toNonNegativeInt(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  return fallback;
}

/**
 * Normalize a raw Firestore tenant document into canonical Tenant fields.
 * Optional `tier` and `contactEmail` are included only when actually present
 * on the document — never synthesized.
 */
export function normalizeTenantWorkspace(
  id: string,
  data: Record<string, unknown>,
): AdminWorkspaceRecord {
  const rawName =
    (typeof data.name === 'string' && data.name.trim()) ||
    (typeof data.tenantName === 'string' && data.tenantName.trim()) ||
    id;

  const currentUsers = toNonNegativeInt(data.currentUsers, 0);
  const maxUsers = toNonNegativeInt(data.maxUsers, Math.max(currentUsers, 1));
  const status: 'active' | 'suspended' = data.status === 'suspended' ? 'suspended' : 'active';

  const record: AdminWorkspaceRecord = {
    id,
    name: rawName,
    currentUsers,
    maxUsers,
    status,
  };

  if (typeof data.tier === 'string') {
    const normalizedTier = data.tier.trim().toLowerCase() as CanonicalTenantTier;
    if (VALID_TIERS.has(normalizedTier)) {
      record.tier = normalizedTier;
    }
  }

  if (typeof data.contactEmail === 'string' && data.contactEmail.trim().length > 0) {
    record.contactEmail = data.contactEmail.trim();
  }

  const createdAt = toIsoTimestamp(data.createdAt);
  if (createdAt) {
    record.createdAt = createdAt;
  }

  const updatedAt = toIsoTimestamp(data.updatedAt);
  if (updatedAt) {
    record.updatedAt = updatedAt;
  }

  return record;
}

function resolveOptionalIpHash(rawIp?: string | null): string | undefined {
  try {
    return hashIpAddress(rawIp);
  } catch {
    return undefined;
  }
}

/**
 * GET /api/admin/workspaces
 * Returns all tenant documents for super_admin and only the caller's own
 * tenant document for tenant_admin.
 */
export function createAdminListWorkspacesHandler(
  deps: AdminWorkspacesRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized', code: 'DB_UNAVAILABLE' });
    }

    const { identity } = (req as AuthedRequest).auth;
    const isSuperAdmin = identity.isSuperAdmin === true || identity.role === 'super_admin';
    const isTenantAdmin = identity.role === 'tenant_admin';

    if (!isSuperAdmin && !isTenantAdmin) {
      return res.status(403).json({
        error: 'Workspace administration requires tenant_admin or super_admin privileges.',
        code: 'INSUFFICIENT_ROLE',
      });
    }

    try {
      if (isSuperAdmin) {
        const snapshot = await db.collection('tenants').get();
        const workspaces: AdminWorkspaceRecord[] = (snapshot.docs || []).map(
          (doc: WorkspaceDocSnapshotLike) =>
            normalizeTenantWorkspace(doc.id, doc.data?.() || {}),
        );
        return res.json({ success: true, workspaces });
      }

      const callerTenantId = typeof identity.tenantId === 'string' ? identity.tenantId.trim() : '';
      if (!callerTenantId) {
        return res.json({ success: true, workspaces: [] });
      }

      const tenantDoc = await db.collection('tenants').doc(callerTenantId).get();
      if (!tenantDoc.exists) {
        return res.json({ success: true, workspaces: [] });
      }

      const workspace = normalizeTenantWorkspace(
        tenantDoc.id,
        (tenantDoc.data?.() || {}) as Record<string, unknown>,
      );
      return res.json({ success: true, workspaces: [workspace] });
    } catch (err) {
      return sendSafeError(res, err, {
        message: 'Failed to load workspaces',
        code: 'ADMIN_WORKSPACES_FETCH_FAILED',
      });
    }
  };
}

/**
 * PATCH /api/admin/workspaces/:tenantId/seats
 * Atomically validates maxUsers >= currentUsers inside a Firestore transaction,
 * updates maxUsers and updatedAt, and writes an immutable audit log entry.
 */
export function createAdminUpdateWorkspaceSeatsHandler(
  deps: AdminWorkspacesRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized', code: 'DB_UNAVAILABLE' });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const isSuperAdmin = identity.isSuperAdmin === true || identity.role === 'super_admin';
    const isTenantAdmin = identity.role === 'tenant_admin';

    if (!isSuperAdmin && !isTenantAdmin) {
      return res.status(403).json({
        error: 'Seat allocation updates require tenant_admin or super_admin privileges.',
        code: 'INSUFFICIENT_ROLE',
      });
    }

    const rawParam = req.params.tenantId;
    const targetTenantId = (Array.isArray(rawParam) ? rawParam[0] : rawParam || '').trim();
    if (!targetTenantId) {
      return res.status(400).json({
        error: 'A valid tenantId is required.',
        code: 'INVALID_TENANT_ID',
      });
    }

    if (!isSuperAdmin) {
      const callerTenantId = typeof identity.tenantId === 'string' ? identity.tenantId.trim() : '';
      if (!callerTenantId) {
        return res.status(403).json({
          error: 'Tenant context is required to update workspace seat allocations.',
          code: 'TENANT_REQUIRED',
        });
      }
      if (callerTenantId !== targetTenantId) {
        return res.status(403).json({
          error: 'Tenant administrators can only update seat allocations for their own workspace.',
          code: 'TENANT_MISMATCH',
        });
      }
    }

    const rawMaxUsers = req.body?.maxUsers;
    if (
      typeof rawMaxUsers !== 'number' ||
      !Number.isInteger(rawMaxUsers) ||
      !Number.isSafeInteger(rawMaxUsers) ||
      rawMaxUsers < 1
    ) {
      return res.status(400).json({
        error: 'maxUsers must be a positive whole number.',
        code: 'INVALID_SEAT_COUNT',
      });
    }

    const requestedMaxUsers = rawMaxUsers;

    try {
      const updatedWorkspace = await db.runTransaction(async (tx) => {
        const tenantRef = db.collection('tenants').doc(targetTenantId);
        const tenantSnap = await tx.get(tenantRef);

        if (!tenantSnap.exists) {
          throw new WorkspaceSeatError(404, 'TENANT_NOT_FOUND', 'Workspace not found.');
        }

        const data = (tenantSnap.data?.() || {}) as Record<string, unknown>;
        const currentUsers = toNonNegativeInt(data.currentUsers, 0);
        const previousMaxUsers =
          typeof data.maxUsers === 'number' && Number.isFinite(data.maxUsers) && data.maxUsers >= 0
            ? Math.floor(data.maxUsers)
            : null;

        if (requestedMaxUsers < currentUsers) {
          throw new WorkspaceSeatError(
            409,
            'SEAT_COUNT_BELOW_ACTIVE',
            `Cannot set maximum seats (${requestedMaxUsers}) below currently active members (${currentUsers}).`,
            { currentUsers, requestedMaxUsers },
          );
        }

        const nowIso = new Date().toISOString();
        tx.update(tenantRef, {
          maxUsers: requestedMaxUsers,
          updatedAt: nowIso,
        });

        const auditId = randomUUID();
        const auditRef = tenantRef.collection('auditLogs').doc(auditId);
        const maskedEmail = decodedToken.email
          ? redactAuditMetadata({ email: decodedToken.email }).email
          : undefined;
        const ipHash = resolveOptionalIpHash(req.ip);

        const auditEntry: Record<string, unknown> = {
          id: auditId,
          tenantId: targetTenantId,
          scope: 'tenant',
          action: 'tenant.seats.updated',
          actor: {
            uid: decodedToken.uid,
            ...(maskedEmail ? { email: maskedEmail } : {}),
            role: identity.role || (isSuperAdmin ? 'super_admin' : 'tenant_admin'),
            ...(ipHash ? { ipHash } : {}),
          },
          resourceType: 'tenant',
          resourceId: targetTenantId,
          outcome: 'success',
          metadata: {
            previousMaxUsers,
            maxUsers: requestedMaxUsers,
            currentUsers,
          },
          timestamp: nowIso,
        };

        tx.set(auditRef, auditEntry);

        return normalizeTenantWorkspace(targetTenantId, {
          ...data,
          maxUsers: requestedMaxUsers,
          updatedAt: nowIso,
        });
      });

      return res.json({ success: true, workspace: updatedWorkspace });
    } catch (err) {
      if (err instanceof WorkspaceSeatError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          ...(err.details ?? {}),
        });
      }
      return sendSafeError(res, err, {
        message: 'Failed to update workspace seat allocation',
        code: 'WORKSPACE_SEAT_UPDATE_FAILED',
      });
    }
  };
}
