/**
 * ============================================================
 * FILE: src/server/viewAsSession.ts
 * PURPOSE:
 *   Server-side View-As session creation, token signing/parsing, and
 *   Firestore-backed validation for scoped read-only admin impersonation.
 *
 * RESPONSIBILITIES:
 *   - Generate cryptographically random session IDs and optional HMAC-signed
 *     View-As tokens (never Firebase custom tokens)
 *   - Validate X-View-As-Token headers against impersonation_sessions/{sessionId}
 *     checking active status, expiry, admin UID binding, live admin role, and
 *     tenant/privilege access
 *   - Enforce the read-only HTTP method allowlist (GET/HEAD plus POST stop routes)
 *
 * ARCHITECTURE ROLE:
 *   Consumed by src/server/authGuard.ts, src/server/routes/adminTargetHandlers.ts,
 *   and server.ts. Pure dependency injection (getDb) allows unit and HTTP tests
 *   without live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - VIEW_AS_HEADER, VIEW_AS_TTL_MS, VIEW_AS_STOP_PATHS
 *   - ViewAsSessionRecord, createViewAsToken, parseViewAsToken
 *   - isAllowedViewAsRequest, createViewAsSessionValidator
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - ./authGuard.ts (EffectiveTarget, RequesterIdentity, evaluateAdminTargetAccess)
 *
 * DATA FLOW:
 *   Input: Raw X-View-As-Token string and verified admin RequesterIdentity
 *   Output: ViewAsSessionValidationResult ({ valid: true, effectiveTarget } or
 *           { valid: false, status: 401 | 403, code, error })
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace Firebase custom-token switching with
 *     server-enforced read-only View-As sessions.
 *
 * AI AGENT NOTES:
 *   - Never mint Firebase custom tokens or call revokeRefreshTokens here.
 *   - Always fail closed when session is missing, ended, expired, or mismatched.
 * ============================================================
 */

import crypto from 'node:crypto';
import {
  evaluateAdminTargetAccess,
  type EffectiveTarget,
  type RequesterIdentity,
  type ViewAsSessionValidationResult,
} from './authGuard.ts';

export const VIEW_AS_HEADER = 'x-view-as-token';
export const VIEW_AS_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const VIEW_AS_STOP_PATHS = new Set<string>([
  '/api/auth/stop-impersonation',
  '/api/stop-impersonation',
]);

export interface ViewAsSessionRecord {
  sessionId: string;
  adminUid: string;
  adminEmail: string | null;
  adminRole: string | null;
  targetUid: string;
  targetEmail: string | null;
  targetRole: string | null;
  targetTenantId: string | null;
  justification: string;
  mode: 'read-only';
  createdAt: string;
  expiresAt: string;
  status: 'active' | 'ended';
  endedAt?: string;
  durationMs?: number;
  ip?: string | null;
  userAgent?: string | null;
}

function getSigningSecret(): string | null {
  const secret = process.env.VIEW_AS_TOKEN_SECRET?.trim();
  return secret ? secret : null;
}

function signSessionId(sessionId: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(sessionId).digest('base64url');
}

export function generateViewAsSessionId(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function createViewAsToken(sessionId: string): string {
  const secret = getSigningSecret();
  if (!secret) {
    return sessionId;
  }
  const sig = signSessionId(sessionId, secret);
  return `${sessionId}.${sig}`;
}

export function parseViewAsToken(rawToken: string): { valid: true; sessionId: string } | { valid: false } {
  const token = rawToken.trim();
  if (!token || token.length > 256) {
    return { valid: false };
  }

  const secret = getSigningSecret();
  if (secret) {
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return { valid: false };
    }
    const [sessionId, providedSig] = parts;
    const expectedSig = signSessionId(sessionId, secret);
    const providedBuf = Buffer.from(providedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return { valid: false };
    }
    return { valid: true, sessionId };
  }

  // Opaque sessionId format (base64url characters only)
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(token)) {
    return { valid: false };
  }
  return { valid: true, sessionId: token };
}

export function isAuthorizedViewAsAdmin(identity: RequesterIdentity): boolean {
  if (identity.isSuperAdmin) return true;
  return identity.role === 'tenant_admin' || identity.role === 'owner';
}

export function normalizeRequestPath(rawPath: string): string {
  const withoutQuery = rawPath.split('?')[0] || '';
  if (withoutQuery.length > 1 && withoutQuery.endsWith('/')) {
    return withoutQuery.slice(0, -1);
  }
  return withoutQuery;
}

export function isAllowedViewAsRequest(method: string | undefined, path: string): boolean {
  const upperMethod = (method || 'GET').toUpperCase();
  if (upperMethod === 'GET' || upperMethod === 'HEAD') {
    return true;
  }
  if (upperMethod === 'POST') {
    const normalized = normalizeRequestPath(path);
    return VIEW_AS_STOP_PATHS.has(normalized);
  }
  return false;
}

export function validateViewAsSessionRecord(
  session: ViewAsSessionRecord | null | undefined,
  adminIdentity: RequesterIdentity,
  nowMs: number = Date.now(),
): ViewAsSessionValidationResult {
  if (!isAuthorizedViewAsAdmin(adminIdentity)) {
    return {
      valid: false,
      status: 403,
      code: 'VIEW_AS_UNAUTHORIZED',
      error: 'View-As session requires an active administrator role',
    };
  }

  if (!session) {
    return {
      valid: false,
      status: 401,
      code: 'VIEW_AS_INVALID',
      error: 'View-As session does not exist',
    };
  }

  if (session.status !== 'active') {
    return {
      valid: false,
      status: 401,
      code: 'VIEW_AS_ENDED',
      error: 'View-As session has ended',
    };
  }

  const expiresAtMs = Date.parse(session.expiresAt);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
    return {
      valid: false,
      status: 401,
      code: 'VIEW_AS_EXPIRED',
      error: 'View-As session has expired',
    };
  }

  if (!adminIdentity.uid || session.adminUid !== adminIdentity.uid) {
    return {
      valid: false,
      status: 403,
      code: 'VIEW_AS_ADMIN_MISMATCH',
      error: 'View-As session does not match authenticated administrator',
    };
  }

  const access = evaluateAdminTargetAccess(
    adminIdentity,
    {
      role: session.targetRole ?? 'standard_user',
      tenantId: session.targetTenantId,
    },
    'view as',
  );
  if (!access.allowed) {
    return {
      valid: false,
      status: 403,
      code: 'VIEW_AS_FORBIDDEN',
      error: access.error ?? 'Forbidden: View-As target access denied',
    };
  }

  const effectiveTarget: EffectiveTarget = {
    uid: session.targetUid,
    email: session.targetEmail ?? null,
    role: session.targetRole ?? null,
    tenantId: session.targetTenantId ?? null,
    sessionId: session.sessionId,
    mode: 'read-only',
    expiresAt: session.expiresAt,
    justification: session.justification,
  };

  return { valid: true, effectiveTarget };
}

export function createViewAsSessionValidator(
  getDb: () => FirebaseFirestore.Firestore | null,
): (token: string, adminIdentity: RequesterIdentity) => Promise<ViewAsSessionValidationResult> {
  return async (token: string, adminIdentity: RequesterIdentity) => {
    if (!isAuthorizedViewAsAdmin(adminIdentity)) {
      return {
        valid: false,
        status: 403,
        code: 'VIEW_AS_UNAUTHORIZED',
        error: 'View-As session requires an active administrator role',
      };
    }

    const parsed = parseViewAsToken(token);
    if (!parsed.valid) {
      return {
        valid: false,
        status: 401,
        code: 'VIEW_AS_INVALID',
        error: 'Invalid View-As session token',
      };
    }

    const db = getDb();
    if (!db) {
      return {
        valid: false,
        status: 500,
        code: 'AUTH_PROVIDER_UNAVAILABLE',
        error: 'Session store unavailable',
      };
    }

    const snap = await db.collection('impersonation_sessions').doc(parsed.sessionId).get();
    if (!snap.exists) {
      return {
        valid: false,
        status: 401,
        code: 'VIEW_AS_INVALID',
        error: 'View-As session does not exist',
      };
    }

    const data = snap.data() as Partial<ViewAsSessionRecord> | undefined;
    const session: ViewAsSessionRecord = {
      sessionId: snap.id,
      adminUid: String(data?.adminUid ?? ''),
      adminEmail: typeof data?.adminEmail === 'string' ? data.adminEmail : null,
      adminRole: typeof data?.adminRole === 'string' ? data.adminRole : null,
      targetUid: String(data?.targetUid ?? ''),
      targetEmail: typeof data?.targetEmail === 'string' ? data.targetEmail : null,
      targetRole: typeof data?.targetRole === 'string' ? data.targetRole : null,
      targetTenantId: typeof data?.targetTenantId === 'string' ? data.targetTenantId : null,
      justification: typeof data?.justification === 'string' ? data.justification : '',
      mode: 'read-only',
      createdAt: typeof data?.createdAt === 'string' ? data.createdAt : '',
      expiresAt: typeof data?.expiresAt === 'string' ? data.expiresAt : '',
      status: data?.status === 'active' ? 'active' : 'ended',
    };

    return validateViewAsSessionRecord(session, adminIdentity);
  };
}
