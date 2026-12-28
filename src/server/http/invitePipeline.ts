/**
 * ============================================================
 * FILE: src/server/http/invitePipeline.ts
 * PURPOSE:
 *   Pure server-side helpers for the unified tenant invitation pipeline:
 *   canonical claim URL generation (ignoring untrusted Origin headers),
 *   pending-seat-aware tenant seat-cap evaluation, and dedicated
 *   UID+IP rate-limiting middleware for POST /api/invite/validate.
 *
 * RESPONSIBILITIES:
 *   - Build invite claim URLs exclusively from server-configured APP_BASE_URL
 *     via resolveCanonicalAppBaseUrl (never req.headers.origin)
 *   - Compute pending seat reservations from active, non-revoked, non-expired invites
 *   - Evaluate tenant seat capacity (currentUsers + pendingSeats + requestedUses <= maxUsers)
 *     and enforce open multi-use invite restrictions
 *   - Provide pre-auth (IP) and post-auth (UID + IP) rate limiters for /api/invite/validate
 *
 * ARCHITECTURE ROLE:
 *   Pure HTTP/tenancy security utility imported by server.ts and verified by
 *   scripts/invite-pipeline-hardening.test.ts.
 *
 * KEY ELEMENTS:
 *   - isValidInviteEmail
 *   - buildInviteClaimUrl
 *   - calculatePendingInviteSeats
 *   - evaluateTenantSeatCapacity
 *   - buildInviteValidateRateLimitKey
 *   - createInviteValidateRateLimiters
 *
 * DEPENDENCIES:
 *   - express, express-rate-limit
 *   - ./checkoutUrls.ts (resolveCanonicalAppBaseUrl, CheckoutUrlConfig)
 *   - ../../services/tenancy/TenantInviteService.ts (TenantInviteRecord)
 * ============================================================
 */

import type { Request, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  resolveCanonicalAppBaseUrl,
  type CheckoutUrlConfig,
} from './checkoutUrls.ts';
import type { TenantInviteRecord } from '../../services/tenancy/TenantInviteService.ts';

export interface InviteClaimLinks {
  inviteUrl: string;
  claimUrl: string;
}

/**
 * Linear-time email format validator (RFC 5321 length bounds, no backtracking regexes).
 * Rejects empty strings, whitespace/control chars, missing or multiple `@`,
 * missing local/domain parts, and domains without a non-leading/non-trailing dot.
 */
export function isValidInviteEmail(email: string): boolean {
  if (typeof email !== 'string' || email.length === 0 || email.length > 254) {
    return false;
  }
  for (let i = 0; i < email.length; i++) {
    const code = email.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return false;
    }
  }
  if (/\s/.test(email)) {
    return false;
  }
  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex > 64 || atIndex !== email.lastIndexOf('@')) {
    return false;
  }
  const domain = email.slice(atIndex + 1);
  const dotIndex = domain.indexOf('.');
  const lastDotIndex = domain.lastIndexOf('.');
  if (dotIndex <= 0 || lastDotIndex >= domain.length - 1) {
    return false;
  }
  return true;
}

/**
 * Builds the relative invite path and absolute claim URL strictly from the
 * server-configured canonical APP_BASE_URL. Never reads req.headers.origin,
 * Host, or X-Forwarded-Proto.
 */
export function buildInviteClaimUrl(
  inviteCode: string,
  config?: CheckoutUrlConfig,
): InviteClaimLinks {
  const baseUrl = resolveCanonicalAppBaseUrl(config).replace(/\/+$/, '');
  const inviteUrl = `/join?invite=${encodeURIComponent(inviteCode)}`;
  return {
    inviteUrl,
    claimUrl: `${baseUrl}${inviteUrl}`,
  };
}

/**
 * Counts remaining unused seats reserved by active, non-revoked, non-expired
 * invitations for a tenant.
 */
export function calculatePendingInviteSeats(
  invites: readonly TenantInviteRecord[],
  nowMs: number = Date.now(),
): number {
  let pending = 0;
  for (const inv of invites) {
    if (!inv || inv.active === false) continue;
    if (inv.revokedAt) continue;
    if (inv.expiresAt) {
      const expiresMs = Date.parse(inv.expiresAt);
      if (Number.isFinite(expiresMs) && expiresMs <= nowMs) continue;
    }
    const maxUses = typeof inv.maxUses === 'number' && Number.isFinite(inv.maxUses) ? inv.maxUses : 1;
    const usedCount = typeof inv.usedCount === 'number' && Number.isFinite(inv.usedCount) ? inv.usedCount : 0;
    const remaining = Math.max(0, maxUses - usedCount);
    pending += remaining;
  }
  return pending;
}

export interface SeatCapacityEvaluationInput {
  currentUsers: number;
  pendingSeats: number;
  maxUsers: number;
  requestedUses: number;
  isSuperAdmin: boolean;
  isOpenMultiUse: boolean;
}

export interface SeatCapacityEvaluationResult {
  allowed: boolean;
  statusCode?: 409;
  code?: 'SEAT_LIMIT_REACHED';
  error?: string;
  currentUsers: number;
  pendingSeats: number;
  requestedSeats: number;
  availableSeats: number;
  maxUsers: number;
}

/**
 * Enforces tenant seat limits across current users, pending active invite seats,
 * and the requested invite seat count. Also ensures open multi-use invites
 * (maxUses > 1) cannot exceed available seat capacity.
 */
export function evaluateTenantSeatCapacity(
  input: SeatCapacityEvaluationInput,
): SeatCapacityEvaluationResult {
  const currentUsers = Number.isFinite(input.currentUsers) ? Math.max(0, input.currentUsers) : 0;
  const pendingSeats = Number.isFinite(input.pendingSeats) ? Math.max(0, input.pendingSeats) : 0;
  const maxUsers = Number.isFinite(input.maxUsers) ? Math.max(0, input.maxUsers) : 0;
  const requestedUses = Number.isFinite(input.requestedUses) ? Math.max(1, Math.trunc(input.requestedUses)) : 1;
  const occupiedOrReserved = currentUsers + pendingSeats;
  const availableSeats = Math.max(0, maxUsers - occupiedOrReserved);

  if (occupiedOrReserved + requestedUses > maxUsers) {
    const multiUseNote =
      input.isOpenMultiUse && !input.isSuperAdmin
        ? ` Open multi-use invitations are restricted to available workspace seat capacity (${availableSeats} available).`
        : '';
    return {
      allowed: false,
      statusCode: 409,
      code: 'SEAT_LIMIT_REACHED',
      error:
        `Workspace seat limit reached (${currentUsers} active, ${pendingSeats} pending of ${maxUsers} seats; requested ${requestedUses}).` +
        `${multiUseNote} Upgrade your plan to add more team members.`,
      currentUsers,
      pendingSeats,
      requestedSeats: requestedUses,
      availableSeats,
      maxUsers,
    };
  }

  return {
    allowed: true,
    currentUsers,
    pendingSeats,
    requestedSeats: requestedUses,
    availableSeats,
    maxUsers,
  };
}

/**
 * Computes a composite rate-limit key combining the verified Firebase UID
 * (when available after requireAuth) and the client IP address.
 */
export function buildInviteValidateRateLimitKey(req: Request): string {
  const authReq = req as Request & {
    auth?: {
      decodedToken?: { uid?: string };
      identity?: { uid?: string };
    };
  };
  const uid = authReq.auth?.decodedToken?.uid || authReq.auth?.identity?.uid || 'anonymous';
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return `${uid}:${ip}`;
}

export interface InviteValidateRateLimiterOptions {
  windowMs?: number;
  preAuthMax?: number;
  perUserMax?: number;
}

export interface InviteValidateRateLimiters {
  preAuthLimiter: RequestHandler;
  perUserLimiter: RequestHandler;
}

/**
 * Creates paired rate limiters for POST /api/invite/validate:
 * - preAuthLimiter (IP-based, 30 req / 15 min) mounted before requireAuth()
 * - perUserLimiter (UID + IP composite key, 15 req / 15 min) mounted after requireAuth()
 */
export function createInviteValidateRateLimiters(
  options: InviteValidateRateLimiterOptions = {},
): InviteValidateRateLimiters {
  const windowMs = options.windowMs ?? 15 * 60 * 1000;
  const preAuthMax = options.preAuthMax ?? 30;
  const perUserMax = options.perUserMax ?? 15;

  const rateLimitMessage = {
    success: false,
    error: 'Too many invitation validation attempts, try again later.',
    code: 'RATE_LIMITED',
  };

  const preAuthLimiter = rateLimit({
    windowMs,
    max: preAuthMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitMessage,
    validate: { trustProxy: false, forwardedHeader: false },
  });

  const perUserLimiter = rateLimit({
    windowMs,
    max: perUserMax,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: buildInviteValidateRateLimitKey,
    message: rateLimitMessage,
    validate: false,
  });

  return { preAuthLimiter, perUserLimiter };
}
