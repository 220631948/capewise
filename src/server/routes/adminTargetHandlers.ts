/**
 * ============================================================
 * FILE: src/server/routes/adminTargetHandlers.ts
 * PURPOSE:
 *   Dependency-injected Express handlers for admin operations that target
 *   another user account (user impersonation and forced password reset).
 *
 * RESPONSIBILITIES:
 *   - Enforce tenant scoping (non-empty matching tenantId) for non-super-admin callers
 *   - Enforce target privilege checks via evaluateAdminTargetAccess so non-super-admin
 *     callers cannot impersonate or reset passwords of super_admin or higher-privilege accounts
 *   - Keep side effects (impersonation logs, custom tokens, refresh token revocation,
 *     password reset links) strictly gated behind target authorization
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts for POST /api/impersonate, POST /api/auth/impersonate,
 *   POST /api/admin/force-password-reset, POST /api/admin/create-user, and
 *   POST /api/admin/invite. Pure dependency injection allows HTTP regression
 *   tests in scripts/security-regression.test.ts to exercise the exact
 *   production handlers without live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - createImpersonateHandler(deps)
 *   - createStopImpersonationHandler(deps)
 *   - createForcePasswordResetHandler(deps)
 *   - createAdminCreateUserHandler(deps)
 *   - createAdminInviteHandler(deps)
 *
 * DEPENDENCIES:
 *   - express (type imports only)
 *   - ../authGuard (AuthedRequest, evaluateAdminTargetAccess)
 *   - ../http/sendSafeError (sendSafeError)
 *
 * DATA FLOW:
 *   Input: Authenticated Express request with targetUid/uid/email and justification
 *   Output: 400 on missing/invalid params, 403 on unauthorized role/tenant/privilege,
 *           404 on missing user (impersonate), 200 with View-As session or out-of-band
 *           delivery status (never exposing raw resetLink or inviteLink)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Enforced non-empty tenant binding on createAdminInviteHandler
 *     and extracted createAdminCreateUserHandler so unbound tenant_admin/owner
 *     callers (tenantId: null/empty) fail closed with HTTP 403 (CWE-863).
 *   - 2026-12-30: Removed inline resetLink/inviteLink responses, added justification
 *     validation, out-of-band email dispatch, and AuditLogService callbacks for
 *     POST /api/admin/force-password-reset and POST /api/admin/invite.
 *   - 2026-12-21: Created to enforce target-privilege checks in impersonateHandler
 *     and POST /api/admin/force-password-reset (CWE-269 privilege escalation fix).
 *
 * AI AGENT NOTES:
 *   - Never bypass evaluateAdminTargetAccess for non-super-admin callers.
 *   - Always return 403 before mutating logs, revoking tokens, or issuing links/tokens.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import {
  evaluateAdminTargetAccess,
  extractViewAsToken,
  type AuthedRequest,
  type TargetClaimsLike,
} from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  VIEW_AS_TTL_MS,
  createViewAsToken,
  generateViewAsSessionId,
  parseViewAsToken,
  type ViewAsSessionRecord,
} from '../viewAsSession.ts';

export interface TargetUserRecord {
  uid: string;
  email?: string;
  customClaims?: TargetClaimsLike;
}

export interface ImpersonationLogEntry {
  action: 'impersonation_start' | 'impersonation_stop';
  adminUid: string;
  targetUid: string;
  sessionId: string;
  justification: string;
  ip: string | null;
  userAgent: string | null;
  durationMs: number;
  extra: {
    adminEmail: string | null;
    targetEmail: string | null;
    mode: 'read-only';
  };
}

export interface ImpersonateHandlerDeps {
  isInitialized: () => boolean;
  verifyOrProvisionUser?: (targetUid: string) => Promise<TargetUserRecord | null>;
  getUser: (uid: string) => Promise<TargetUserRecord>;
  createSession: (session: ViewAsSessionRecord) => Promise<void>;
  logImpersonation: (entry: ImpersonationLogEntry) => Promise<void>;
  logAuditEvent?: (entry: ImpersonationLogEntry, adminRole: string | null, tenantId: string | null) => Promise<void>;
  forbiddenRoleError?: (role: string | null) => string;
  now?: () => number;
}

export interface StopImpersonationHandlerDeps {
  isInitialized: () => boolean;
  getSession: (sessionId: string) => Promise<ViewAsSessionRecord | null>;
  endSession: (sessionId: string, endedAt: string, durationMs: number) => Promise<void>;
  logImpersonation: (entry: ImpersonationLogEntry) => Promise<void>;
  logAuditEvent?: (entry: ImpersonationLogEntry, adminRole: string | null, tenantId: string | null) => Promise<void>;
  now?: () => number;
}

export interface PasswordResetDispatchResult {
  dispatched: boolean;
  channel: 'resend' | 'webhook' | 'firestore_mail_queue';
  outboxId?: string;
}

export interface ForcePasswordResetAuditEntry {
  action: 'auth.password_reset_forced';
  outcome: 'success' | 'denied' | 'error';
  adminUid: string;
  adminEmail: string | null;
  adminRole: string | null;
  tenantId: string | null;
  targetUid: string;
  targetEmail: string | null;
  justification: string;
  deliveryChannel: PasswordResetDispatchResult['channel'] | null;
  ip: string | null;
  userAgent: string | null;
  reason?: string;
}

export interface ForcePasswordResetHandlerDeps {
  isInitialized: () => boolean;
  getUser: (uid: string) => Promise<TargetUserRecord>;
  revokeRefreshTokens: (uid: string) => Promise<void>;
  generatePasswordResetLink: (email: string) => Promise<string>;
  sendPasswordResetEmail: (payload: {
    toEmail: string;
    resetLink: string;
    targetUid: string;
    tenantId: string | null;
    requestedByEmail: string | null;
  }) => Promise<PasswordResetDispatchResult>;
  logAuditEvent?: (entry: ForcePasswordResetAuditEntry) => Promise<void>;
}

export interface AdminInviteAuditEntry {
  action: 'admin.user.invited';
  outcome: 'success' | 'denied' | 'error';
  adminUid: string;
  adminEmail: string | null;
  adminRole: string | null;
  tenantId: string | null;
  targetUid: string | null;
  targetEmail: string | null;
  requestedRole: string | null;
  deliveryChannel: PasswordResetDispatchResult['channel'] | null;
  ip: string | null;
  userAgent: string | null;
  reason?: string;
}

export interface AdminInviteHandlerDeps {
  isInitialized: () => boolean;
  createUser: (input: {
    email: string;
    displayName?: string;
    emailVerified: false;
  }) => Promise<{ uid: string }>;
  setCustomUserClaims: (
    uid: string,
    claims: { role: string; tenantId: string | null }
  ) => Promise<void>;
  recordInvite: (
    uid: string,
    record: {
      email: string;
      role: string;
      tenantId: string | null;
      invitedBy: string;
      status: 'pending';
    }
  ) => Promise<void>;
  recordTenantUser: (
    uid: string,
    record: {
      tenantId: string | null;
      role: string;
      email: string;
    }
  ) => Promise<void>;
  generatePasswordResetLink: (email: string) => Promise<string>;
  sendInviteSetupEmail: (payload: {
    toEmail: string;
    resetLink: string;
    targetUid: string;
    tenantId: string | null;
    requestedByEmail: string | null;
    role: string;
    displayName?: string;
  }) => Promise<PasswordResetDispatchResult>;
  logAuditEvent?: (entry: AdminInviteAuditEntry) => Promise<void>;
}

export interface AdminCreateUserHandlerDeps {
  isInitialized: () => boolean;
  createUser: (input: {
    email: string;
    password: string;
    displayName?: string;
    emailVerified: true;
  }) => Promise<{ uid: string }>;
  setCustomUserClaims: (
    uid: string,
    claims: { role: string; tenantId: string | null }
  ) => Promise<void>;
  recordUserProfile: (
    uid: string,
    record: {
      email: string;
      fullName: string | null;
      role: string;
      tenantId: string | null;
    }
  ) => Promise<void>;
  recordLegacyUser: (
    uid: string,
    record: {
      email: string;
      name: string | null;
      role: string;
      tenantId: string | null;
    }
  ) => Promise<void>;
}

function normalizeTenantId(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

const MAX_JUSTIFICATION_LENGTH = 500;

function extractClientIp(req: Request): string | null {
  if (typeof req.ip === 'string' && req.ip.trim()) {
    return req.ip.trim();
  }
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return null;
}

function extractUserAgent(req: Request): string | null {
  const ua = req.headers['user-agent'];
  if (typeof ua === 'string' && ua.trim()) {
    return ua.trim();
  }
  return null;
}

export function createImpersonateHandler(deps: ImpersonateHandlerDeps): RequestHandler {
  return async (req: Request, res: Response, _next) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }
    const { targetUid, justification: rawJustification } = (req.body ?? {}) as {
      targetUid?: unknown;
      justification?: unknown;
    };

    if (typeof targetUid !== 'string' || !targetUid.trim()) {
      return res.status(400).json({ error: 'Missing targetUid' });
    }

    const justification =
      typeof rawJustification === 'string' ? rawJustification.trim() : '';
    if (!justification) {
      return res.status(400).json({
        error: 'A non-empty justification or ticket reference is required to start a View-As session',
        code: 'JUSTIFICATION_REQUIRED',
      });
    }
    if (justification.length > MAX_JUSTIFICATION_LENGTH) {
      return res.status(400).json({
        error: `Justification must be at most ${MAX_JUSTIFICATION_LENGTH} characters`,
        code: 'JUSTIFICATION_TOO_LONG',
      });
    }

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const adminUid = decodedToken.uid;
      const adminEmail = identity.email ?? decodedToken.email ?? null;

      const { role, isSuperAdmin: isSuper } = identity;
      const isTenantAdmin = role === 'tenant_admin' || role === 'owner';

      if (!isSuper && !isTenantAdmin) {
        console.warn(`[IMPERSONATION] Rejected request from uid: ${adminUid}, role: ${role}`);
        const msg = deps.forbiddenRoleError
          ? deps.forbiddenRoleError(role)
          : `Only administrators can impersonate. Detected role: ${role}`;
        return res.status(403).json({ error: msg });
      }

      const trimmedTargetUid = targetUid.trim();

      // Auto-provisioning creates new Auth accounts, so it is reserved for
      // platform admins. A tenant admin may only impersonate an account that
      // already exists inside their own tenant, checked just below.
      let targetUser: TargetUserRecord | null = null;
      if (isSuper && deps.verifyOrProvisionUser) {
        try {
          targetUser = await deps.verifyOrProvisionUser(trimmedTargetUid);
        } catch (verifyErr: unknown) {
          const msg = verifyErr instanceof Error ? verifyErr.message : String(verifyErr);
          const safeTargetUidForLog = trimmedTargetUid.replace(/[\r\n]/g, '');
          console.warn(
            '[IMPERSONATION] verifyOrProvisionUser warning for %s: %s',
            safeTargetUidForLog,
            msg
          );
        }
      }

      if (!targetUser) {
        try {
          targetUser = await deps.getUser(trimmedTargetUid);
        } catch {
          return res.status(404).json({
            success: false,
            error: `User account '${trimmedTargetUid}' does not exist or could not be provisioned. View-As aborted.`,
          });
        }
      }

      const targetClaims = targetUser.customClaims || {};
      const targetTenantId =
        typeof targetClaims.tenantId === 'string' && targetClaims.tenantId.trim()
          ? targetClaims.tenantId.trim()
          : null;
      const targetRole =
        typeof targetClaims.role === 'string' && targetClaims.role.trim()
          ? targetClaims.role.trim()
          : 'standard_user';

      const access = evaluateAdminTargetAccess(identity, targetClaims, 'impersonate');
      if (!access.allowed) {
        return res.status(access.status ?? 403).json({ error: access.error ?? 'Forbidden' });
      }

      const nowMs = deps.now ? deps.now() : Date.now();
      const createdAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + VIEW_AS_TTL_MS).toISOString();
      const sessionId = generateViewAsSessionId();
      const viewAsToken = createViewAsToken(sessionId);
      const ip = extractClientIp(req);
      const userAgent = extractUserAgent(req);

      const sessionRecord: ViewAsSessionRecord = {
        sessionId,
        adminUid,
        adminEmail,
        adminRole: role,
        targetUid: targetUser.uid,
        targetEmail: targetUser.email ?? null,
        targetRole,
        targetTenantId,
        justification,
        mode: 'read-only',
        createdAt,
        expiresAt,
        status: 'active',
        ip,
        userAgent,
      };

      await deps.createSession(sessionRecord);

      const logEntry: ImpersonationLogEntry = {
        action: 'impersonation_start',
        adminUid,
        targetUid: targetUser.uid,
        sessionId,
        justification,
        ip,
        userAgent,
        durationMs: 0,
        extra: {
          adminEmail,
          targetEmail: targetUser.email ?? null,
          mode: 'read-only',
        },
      };

      await deps.logImpersonation(logEntry);
      if (deps.logAuditEvent) {
        await deps.logAuditEvent(logEntry, role, isSuper ? null : (identity.tenantId ?? null));
      }

      res.json({
        viewAsToken,
        sessionId,
        expiresAt,
        mode: 'read-only',
        justification,
        target: {
          uid: targetUser.uid,
          email: targetUser.email ?? null,
          role: targetRole,
          tenantId: targetTenantId,
        },
      });
    } catch (err: unknown) {
      console.error('[IMPERSONATION_ERROR]', err);
      sendSafeError(res, err);
    }
  };
}

export function createStopImpersonationHandler(
  deps: StopImpersonationHandlerDeps
): RequestHandler {
  return async (req: Request, res: Response, _next) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    try {
      const { decodedToken, identity, effectiveTarget } = (req as AuthedRequest).auth;
      const adminUid = decodedToken.uid;
      const body = (req.body ?? {}) as { viewAsToken?: unknown; sessionId?: unknown };

      let sessionId: string | null = effectiveTarget?.sessionId ?? null;
      if (!sessionId) {
        const headerToken = extractViewAsToken(req);
        const bodyToken =
          typeof body.viewAsToken === 'string' && body.viewAsToken.trim()
            ? body.viewAsToken.trim()
            : null;
        const rawToken = headerToken || bodyToken;
        if (rawToken) {
          const parsed = parseViewAsToken(rawToken);
          if (parsed.valid) {
            sessionId = parsed.sessionId;
          }
        } else if (typeof body.sessionId === 'string' && body.sessionId.trim()) {
          sessionId = body.sessionId.trim();
        }
      }

      if (!sessionId) {
        return res.status(400).json({ error: 'Missing active View-As session token or sessionId' });
      }

      const session = await deps.getSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: 'View-As session not found' });
      }

      if (session.adminUid !== adminUid && !identity.isSuperAdmin) {
        return res.status(403).json({
          error: 'Forbidden: Cannot end another administrator\'s View-As session',
        });
      }

      const nowMs = deps.now ? deps.now() : Date.now();
      const endedAt = new Date(nowMs).toISOString();
      const createdAtMs = Date.parse(session.createdAt);
      const durationMs = Number.isFinite(createdAtMs) ? Math.max(0, nowMs - createdAtMs) : 0;

      if (session.status !== 'ended') {
        await deps.endSession(sessionId, endedAt, durationMs);
      }

      const ip = extractClientIp(req);
      const userAgent = extractUserAgent(req);
      const adminEmail = identity.email ?? decodedToken.email ?? session.adminEmail ?? null;

      const logEntry: ImpersonationLogEntry = {
        action: 'impersonation_stop',
        adminUid: session.adminUid,
        targetUid: session.targetUid,
        sessionId: session.sessionId,
        justification: session.justification,
        ip,
        userAgent,
        durationMs,
        extra: {
          adminEmail,
          targetEmail: session.targetEmail ?? null,
          mode: 'read-only',
        },
      };

      await deps.logImpersonation(logEntry);
      if (deps.logAuditEvent) {
        await deps.logAuditEvent(
          logEntry,
          identity.role,
          identity.isSuperAdmin ? null : (identity.tenantId ?? null)
        );
      }

      res.json({
        success: true,
        sessionId: session.sessionId,
        endedAt,
        durationMs,
      });
    } catch (err: unknown) {
      console.error('STOP_IMPERSONATION_ERROR', err);
      sendSafeError(res, err);
    }
  };
}

export function createForcePasswordResetHandler(
  deps: ForcePasswordResetHandlerDeps
): RequestHandler {
  return async (req: Request, res: Response) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const { uid: rawUid, justification: rawJustification } = (req.body ?? {}) as {
      uid?: unknown;
      justification?: unknown;
    };

    const uid = typeof rawUid === 'string' ? rawUid.trim() : '';
    if (!uid) {
      return res.status(400).json({ error: 'Missing required parameter: uid' });
    }

    const justification =
      typeof rawJustification === 'string' ? rawJustification.trim() : '';
    if (!justification) {
      return res.status(400).json({
        error: 'A non-empty justification or ticket reference is required to force a password reset',
        code: 'JUSTIFICATION_REQUIRED',
      });
    }
    if (justification.length > MAX_JUSTIFICATION_LENGTH) {
      return res.status(400).json({
        error: `Justification must be at most ${MAX_JUSTIFICATION_LENGTH} characters`,
        code: 'JUSTIFICATION_TOO_LONG',
      });
    }

    const adminUid = decodedToken.uid;
    const adminEmail = identity.email ?? decodedToken.email ?? null;
    const adminRole = identity.role ?? null;
    const effectiveTenantId = identity.isSuperAdmin ? null : (identity.tenantId ?? null);
    const ip = extractClientIp(req);
    const userAgent = extractUserAgent(req);

    const recordAudit = async (entry: ForcePasswordResetAuditEntry): Promise<void> => {
      if (!deps.logAuditEvent) return;
      try {
        await deps.logAuditEvent(entry);
      } catch (auditErr: unknown) {
        const errName = auditErr instanceof Error ? auditErr.name : 'AuditError';
        console.warn('[FORCE_PASSWORD_RESET_AUDIT] Failed to record audit entry:', errName);
      }
    };

    let targetEmail: string | null = null;
    let targetTenantId: string | null = effectiveTenantId;

    try {
      const targetUserRecord = await deps.getUser(uid);
      const targetClaims = targetUserRecord.customClaims || {};
      targetEmail =
        typeof targetUserRecord.email === 'string' && targetUserRecord.email.trim()
          ? targetUserRecord.email.trim()
          : null;
      if (
        !targetTenantId &&
        typeof targetClaims.tenantId === 'string' &&
        targetClaims.tenantId.trim()
      ) {
        targetTenantId = targetClaims.tenantId.trim();
      }

      const access = evaluateAdminTargetAccess(identity, targetClaims, 'reset password for');
      if (!access.allowed) {
        await recordAudit({
          action: 'auth.password_reset_forced',
          outcome: 'denied',
          adminUid,
          adminEmail,
          adminRole,
          tenantId: targetTenantId,
          targetUid: uid,
          targetEmail,
          justification,
          deliveryChannel: null,
          ip,
          userAgent,
          reason: access.error ?? 'Forbidden',
        });
        return res.status(access.status ?? 403).json({ error: access.error ?? 'Forbidden' });
      }

      if (!targetEmail) {
        await recordAudit({
          action: 'auth.password_reset_forced',
          outcome: 'error',
          adminUid,
          adminEmail,
          adminRole,
          tenantId: targetTenantId,
          targetUid: uid,
          targetEmail: null,
          justification,
          deliveryChannel: null,
          ip,
          userAgent,
          reason: 'target_missing_email',
        });
        return res.status(400).json({ error: 'Target user does not have an email address' });
      }

      await deps.revokeRefreshTokens(uid);

      const resetLink = await deps.generatePasswordResetLink(targetEmail);

      const dispatch = await deps.sendPasswordResetEmail({
        toEmail: targetEmail,
        resetLink,
        targetUid: uid,
        tenantId: targetTenantId,
        requestedByEmail: adminEmail,
      });

      await recordAudit({
        action: 'auth.password_reset_forced',
        outcome: 'success',
        adminUid,
        adminEmail,
        adminRole,
        tenantId: targetTenantId,
        targetUid: uid,
        targetEmail,
        justification,
        deliveryChannel: dispatch.channel,
        ip,
        userAgent,
      });

      res.json({
        success: true,
        emailDispatched: dispatch.dispatched,
        deliveryChannel: dispatch.channel,
        message: 'Refresh tokens revoked and password reset email dispatched out-of-band',
      });
    } catch (err: unknown) {
      const safeErrName = err instanceof Error ? err.name : 'Error';
      console.error('[FORCE_PASSWORD_RESET_ERROR]', { errorName: safeErrName });
      await recordAudit({
        action: 'auth.password_reset_forced',
        outcome: 'error',
        adminUid,
        adminEmail,
        adminRole,
        tenantId: targetTenantId,
        targetUid: uid,
        targetEmail,
        justification,
        deliveryChannel: null,
        ip,
        userAgent,
        reason: 'dispatch_or_reset_failed',
      });
      sendSafeError(res, new Error('Failed to dispatch password reset email'), {
        code: 'PASSWORD_RESET_DISPATCH_FAILED',
        message: 'Failed to dispatch password reset email',
      });
    }
  };
}

const ADMIN_INVITE_ASSIGNABLE_ROLES = ['standard_user', 'tenant_admin', 'super_admin'] as const;

export function createAdminCreateUserHandler(
  deps: AdminCreateUserHandlerDeps
): RequestHandler {
  return async (req: Request, res: Response) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { identity } = (req as AuthedRequest).auth;
    const isSuper = identity.isSuperAdmin;
    const callerTenantId = normalizeTenantId(identity.tenantId);

    const {
      email,
      password,
      displayName: rawDisplayName,
      role,
      tenantId: rawTenantId,
    } = (req.body ?? {}) as {
      email?: string;
      password?: string;
      displayName?: unknown;
      role?: string;
      tenantId?: unknown;
    };

    const normalizedTenantId = normalizeTenantId(rawTenantId);
    const displayName =
      typeof rawDisplayName === 'string' && rawDisplayName.trim()
        ? rawDisplayName.trim()
        : undefined;

    try {
      if (!isSuper && (!callerTenantId || !normalizedTenantId || callerTenantId !== normalizedTenantId)) {
        return res.status(403).json({ error: 'Forbidden: Cannot create user for a different tenant' });
      }

      if (!role || !(ADMIN_INVITE_ASSIGNABLE_ROLES as readonly string[]).includes(role)) {
        return res.status(400).json({
          error: 'Invalid role: must be standard_user, tenant_admin, or super_admin',
        });
      }
      if (!isSuper && role === 'super_admin') {
        return res.status(403).json({ error: 'Forbidden: Only super_admin can assign super_admin' });
      }

      // 1. Create user with password
      const user = await deps.createUser({
        email: email as string,
        password: password as string,
        displayName,
        emailVerified: true, // Auto verify since admin is creating
      });

      // 2. Set custom claims for tenant isolation using normalized tenantId
      await deps.setCustomUserClaims(user.uid, { role, tenantId: normalizedTenantId });

      // 3. Create user profile in firestore
      await deps.recordUserProfile(user.uid, {
        email: email as string,
        fullName: displayName ?? null,
        role,
        tenantId: normalizedTenantId,
      });

      // Keep legacy users collection synced just in case
      await deps.recordLegacyUser(user.uid, {
        email: email as string,
        name: displayName ?? null,
        role,
        tenantId: normalizedTenantId,
      });

      res.json({ success: true, uid: user.uid, message: 'User created and initialized successfully' });
    } catch (err: unknown) {
      const safeErrName = err instanceof Error ? err.name : 'Error';
      console.error('Create User Error', safeErrName);
      sendSafeError(res, err);
    }
  };
}

export function createAdminInviteHandler(
  deps: AdminInviteHandlerDeps
): RequestHandler {
  return async (req: Request, res: Response) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const isSuper = identity.isSuperAdmin;
    const callerTenantId = normalizeTenantId(identity.tenantId);
    const adminUid = decodedToken.uid;
    const adminEmail = identity.email ?? decodedToken.email ?? null;
    const adminRole = identity.role ?? null;
    const ip = extractClientIp(req);
    const userAgent = extractUserAgent(req);

    const {
      email: rawEmail,
      displayName: rawDisplayName,
      role: rawRole,
      tenantId: rawTenantId,
    } = (req.body ?? {}) as {
      email?: unknown;
      displayName?: unknown;
      role?: unknown;
      tenantId?: unknown;
    };

    const email = typeof rawEmail === 'string' ? rawEmail.trim() : '';
    const displayName =
      typeof rawDisplayName === 'string' && rawDisplayName.trim()
        ? rawDisplayName.trim()
        : undefined;
    const role = typeof rawRole === 'string' ? rawRole.trim() : '';
    const tenantId = normalizeTenantId(rawTenantId);

    const recordAudit = async (entry: AdminInviteAuditEntry): Promise<void> => {
      if (!deps.logAuditEvent) return;
      try {
        await deps.logAuditEvent(entry);
      } catch (auditErr: unknown) {
        const errName = auditErr instanceof Error ? auditErr.name : 'AuditError';
        console.warn('[ADMIN_INVITE_AUDIT] Failed to record audit entry:', errName);
      }
    };

    let createdUid: string | null = null;

    try {
      if (!isSuper && (!callerTenantId || !tenantId || callerTenantId !== tenantId)) {
        await recordAudit({
          action: 'admin.user.invited',
          outcome: 'denied',
          adminUid,
          adminEmail,
          adminRole,
          tenantId: callerTenantId,
          targetUid: null,
          targetEmail: email || null,
          requestedRole: role || null,
          deliveryChannel: null,
          ip,
          userAgent,
          reason: 'tenant_mismatch',
        });
        return res.status(403).json({ error: 'Forbidden: Cannot invite user for a different tenant' });
      }

      if (!role || !(ADMIN_INVITE_ASSIGNABLE_ROLES as readonly string[]).includes(role)) {
        return res.status(400).json({
          error: 'Invalid role: must be standard_user, tenant_admin, or super_admin',
        });
      }
      if (!isSuper && role === 'super_admin') {
        await recordAudit({
          action: 'admin.user.invited',
          outcome: 'denied',
          adminUid,
          adminEmail,
          adminRole,
          tenantId: callerTenantId,
          targetUid: null,
          targetEmail: email || null,
          requestedRole: role,
          deliveryChannel: null,
          ip,
          userAgent,
          reason: 'role_escalation_forbidden',
        });
        return res.status(403).json({ error: 'Forbidden: Only super_admin can assign super_admin' });
      }

      if (!email) {
        return res.status(400).json({ error: 'Missing required parameter: email' });
      }

      // 1. Create user without password
      const user = await deps.createUser({
        email,
        displayName,
        emailVerified: false,
      });
      createdUid = user.uid;

      // 2. Set custom claims for tenant isolation
      await deps.setCustomUserClaims(user.uid, { role, tenantId });

      // 3. Log invite in /adminInvites collection
      await deps.recordInvite(user.uid, {
        email,
        role,
        tenantId,
        invitedBy: adminUid,
        status: 'pending',
      });

      // 4. Record the user in tenant mapping
      await deps.recordTenantUser(user.uid, {
        tenantId,
        role,
        email,
      });

      // 5. Generate setup link and dispatch strictly out-of-band
      const inviteLink = await deps.generatePasswordResetLink(email);
      const dispatch = await deps.sendInviteSetupEmail({
        toEmail: email,
        resetLink: inviteLink,
        targetUid: user.uid,
        tenantId,
        requestedByEmail: adminEmail,
        role,
        displayName,
      });

      await recordAudit({
        action: 'admin.user.invited',
        outcome: 'success',
        adminUid,
        adminEmail,
        adminRole,
        tenantId: tenantId ?? callerTenantId,
        targetUid: user.uid,
        targetEmail: email,
        requestedRole: role,
        deliveryChannel: dispatch.channel,
        ip,
        userAgent,
      });

      res.json({
        success: true,
        uid: user.uid,
        emailDispatched: dispatch.dispatched,
        deliveryChannel: dispatch.channel,
        message: 'User invited and setup email dispatched out-of-band',
      });
    } catch (err: unknown) {
      const safeErrName = err instanceof Error ? err.name : 'Error';
      console.error('[ADMIN_INVITE_ERROR]', { errorName: safeErrName });
      await recordAudit({
        action: 'admin.user.invited',
        outcome: 'error',
        adminUid,
        adminEmail,
        adminRole,
        tenantId: tenantId ?? callerTenantId,
        targetUid: createdUid,
        targetEmail: email || null,
        requestedRole: role || null,
        deliveryChannel: null,
        ip,
        userAgent,
        reason: 'invite_or_dispatch_failed',
      });
      sendSafeError(res, new Error('Failed to invite user and dispatch setup email'), {
        code: 'ADMIN_INVITE_DISPATCH_FAILED',
        message: 'Failed to invite user and dispatch setup email',
      });
    }
  };
}
