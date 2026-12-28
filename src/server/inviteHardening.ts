/**
 * ============================================================
 * FILE: src/server/inviteHardening.ts
 * PURPOSE:
 *   Security hardening primitives for CapeWise invitation endpoints:
 *   explicit origin allowlisting for claim URLs, per-account exponential
 *   backoff lockout for invite validation probing, and transactional
 *   tenant seat-cap enforcement for admin invite creation.
 *
 * RESPONSIBILITIES:
 *   - Validate Origin headers against an explicit server-side allowlist
 *     before constructing emailed invite claim URLs
 *   - Enforce per-UID failed-attempt tracking and exponential backoff
 *     lockouts on POST /api/invite/validate
 *   - Enforce transactional tenant seat-cap checks (currentUsers < maxUsers
 *     and requestedSeats <= remainingSeats) with optional atomic seat
 *     reservation and rollback compensation
 *
 * ARCHITECTURE ROLE:
 *   Pure/injectable server security helper imported by server.ts and
 *   verified offline by src/server/inviteHardening.test.ts.
 *
 * KEY ELEMENTS:
 *   - resolveAllowedInviteClaimBaseUrl, DEFAULT_APP_BASE_URL
 *   - isValidEmailAddress
 *   - InviteValidateLockoutTracker, isPenalizedInviteValidateErrorCode
 *   - TenantSeatCapError, checkAndReserveTenantSeatCapacity, releaseReservedTenantSeat
 *
 * DEPENDENCIES:
 *   - ./corsConfig (PRODUCTION_CORS_ORIGINS, getDevCorsOrigins, parseExtraCorsOrigins)
 *   - ../services/billing/planCatalog (PLAN_CATALOG)
 *   - ../services/billing/types (PlanTier)
 *
 * DATA FLOW:
 *   Input:  Origin header + runtime config; caller UID + validation outcomes;
 *           Firestore instance + tenantId + requested seat count
 *   Output: Allowlisted base URL; lockout decision with Retry-After seconds;
 *           transactional seat-capacity confirmation or structured 404/409 error
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to harden POST /api/tenants/invites,
 *     POST /api/invite/validate, POST /api/admin/invite, and
 *     POST /api/admin/invites in place with legacy compatibility.
 *   - 2026-12-28: Added linear-time, backtracking-free isValidEmailAddress
 *     to remediate CodeQL polynomial-redos alert on POST /api/admin/invite.
 * ============================================================
 */

import {
  PRODUCTION_CORS_ORIGINS,
  getDevCorsOrigins,
  parseExtraCorsOrigins,
} from './corsConfig.ts';
import { PLAN_CATALOG } from '../services/billing/planCatalog.ts';
import type { PlanTier } from '../services/billing/types.ts';

export const DEFAULT_APP_BASE_URL = 'https://capewise.co.za';

export interface InviteOriginAllowlistConfig {
  nodeEnv?: string;
  port: number | string;
  corsOriginsEnv?: string;
  appBaseUrl?: string;
}

function parseStrictOrigin(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    const normalizedInput = trimmed.replace(/\/$/, '');
    if (normalizedInput !== parsed.origin) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function normalizeFallbackBaseUrl(raw?: string): string {
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return raw.trim().replace(/\/$/, '');
      }
    } catch {
      // Fall through to default
    }
  }
  return DEFAULT_APP_BASE_URL;
}

/**
 * Validates an incoming `Origin` header against the explicit server-side
 * allowlist and falls back to `APP_BASE_URL` (or `https://capewise.co.za`)
 * whenever the header is absent, malformed, or not allowlisted.
 */
export function resolveAllowedInviteClaimBaseUrl(
  originHeader: string | string[] | undefined,
  config: InviteOriginAllowlistConfig,
): string {
  const fallbackBaseUrl = normalizeFallbackBaseUrl(config.appBaseUrl);
  const fallbackOrigin = parseStrictOrigin(new URL(fallbackBaseUrl).origin);

  const allowedOrigins = new Set<string>([
    ...PRODUCTION_CORS_ORIGINS,
    DEFAULT_APP_BASE_URL,
    ...parseExtraCorsOrigins(config.corsOriginsEnv),
  ]);
  if (fallbackOrigin) {
    allowedOrigins.add(fallbackOrigin);
  }
  if (config.nodeEnv !== 'production') {
    for (const devOrigin of getDevCorsOrigins(config.port)) {
      allowedOrigins.add(devOrigin);
    }
  }

  const candidate = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  const parsedCandidate = parseStrictOrigin(candidate);
  if (parsedCandidate && allowedOrigins.has(parsedCandidate)) {
    return parsedCandidate;
  }
  return fallbackBaseUrl;
}

const PENALIZED_INVITE_VALIDATE_ERROR_CODES = new Set<string>([
  'MISSING_INVITE_CODE',
  'INVALID_INVITE',
  'INVITE_NOT_FOUND',
  'INVITE_EXPIRED_OR_REVOKED',
  'INVITE_EXHAUSTED',
  'INVITE_EMAIL_MISMATCH',
]);

export function isPenalizedInviteValidateErrorCode(code?: string): boolean {
  return typeof code === 'string' && PENALIZED_INVITE_VALIDATE_ERROR_CODES.has(code);
}

export interface InviteValidateLockoutOptions {
  failureThreshold?: number;
  baseLockoutMs?: number;
  maxLockoutMs?: number;
  windowMs?: number;
  maxEntries?: number;
  now?: () => number;
}

export interface InviteValidateLockoutStatus {
  locked: boolean;
  failures: number;
  retryAfterSeconds: number;
  lockedUntilMs: number | null;
}

interface LockoutEntry {
  failures: number;
  lastFailureAt: number;
  lockedUntil: number;
}

/**
 * Per-account exponential backoff lockout tracker for POST /api/invite/validate.
 * Starts locking once an account reaches `failureThreshold` invalid attempts,
 * doubling the lockout duration on each additional invalid attempt up to `maxLockoutMs`.
 */
export class InviteValidateLockoutTracker {
  private readonly entries = new Map<string, LockoutEntry>();
  private readonly failureThreshold: number;
  private readonly baseLockoutMs: number;
  private readonly maxLockoutMs: number;
  private readonly windowMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: InviteValidateLockoutOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 5;
    this.baseLockoutMs = options.baseLockoutMs ?? 30_000;
    this.maxLockoutMs = options.maxLockoutMs ?? 15 * 60 * 1000;
    this.windowMs = options.windowMs ?? 30 * 60 * 1000;
    this.maxEntries = options.maxEntries ?? 5_000;
    this.now = options.now ?? (() => Date.now());
  }

  public check(accountKey: string): InviteValidateLockoutStatus {
    const now = this.now();
    const entry = this.entries.get(accountKey);
    if (!entry) {
      return { locked: false, failures: 0, retryAfterSeconds: 0, lockedUntilMs: null };
    }

    if (entry.lockedUntil > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000));
      return {
        locked: true,
        failures: entry.failures,
        retryAfterSeconds,
        lockedUntilMs: entry.lockedUntil,
      };
    }

    if (now - entry.lastFailureAt >= this.windowMs) {
      this.entries.delete(accountKey);
      return { locked: false, failures: 0, retryAfterSeconds: 0, lockedUntilMs: null };
    }

    return {
      locked: false,
      failures: entry.failures,
      retryAfterSeconds: 0,
      lockedUntilMs: null,
    };
  }

  public recordFailure(accountKey: string): InviteValidateLockoutStatus {
    const now = this.now();
    this.pruneIfNeeded(now);

    const existing = this.entries.get(accountKey);
    const shouldReset = existing && existing.lockedUntil <= now && now - existing.lastFailureAt >= this.windowMs;
    const failures = shouldReset || !existing ? 1 : existing.failures + 1;

    let lockedUntil = 0;
    if (failures >= this.failureThreshold) {
      const exponent = Math.min(failures - this.failureThreshold, 10);
      const lockoutMs = Math.min(this.maxLockoutMs, this.baseLockoutMs * 2 ** exponent);
      lockedUntil = now + lockoutMs;
    }

    this.entries.set(accountKey, {
      failures,
      lastFailureAt: now,
      lockedUntil,
    });

    const locked = lockedUntil > now;
    const retryAfterSeconds = locked ? Math.max(1, Math.ceil((lockedUntil - now) / 1000)) : 0;
    return {
      locked,
      failures,
      retryAfterSeconds,
      lockedUntilMs: locked ? lockedUntil : null,
    };
  }

  public recordSuccess(accountKey: string): void {
    this.entries.delete(accountKey);
  }

  private pruneIfNeeded(now: number): void {
    if (this.entries.size < this.maxEntries) {
      return;
    }
    for (const [key, entry] of this.entries.entries()) {
      if (entry.lockedUntil <= now && now - entry.lastFailureAt >= this.windowMs) {
        this.entries.delete(key);
      }
    }
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
  }
}

export interface TenantSeatCapErrorDetails {
  currentUsers?: number;
  maxUsers?: number;
  remainingSeats?: number;
  upgradeRequired?: boolean;
  upgradeUrl?: string;
}

export class TenantSeatCapError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: TenantSeatCapErrorDetails;

  constructor(
    message: string,
    code: string,
    statusCode: number,
    details: TenantSeatCapErrorDetails = {},
  ) {
    super(message);
    this.name = 'TenantSeatCapError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }

  public toResponseBody(): Record<string, unknown> {
    return {
      error: this.message,
      code: this.code,
      ...this.details,
    };
  }
}

export interface SeatCapFirestoreLike {
  collection: (name: string) => {
    doc: (id: string) => unknown;
  };
  runTransaction: <T>(
    fn: (tx: {
      get: (docRef: unknown) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
      update: (docRef: unknown, data: Record<string, unknown>) => unknown;
    }) => Promise<T>,
  ) => Promise<T>;
}

export interface TenantSeatCheckResult {
  tenantId: string;
  tenantName: string;
  currentUsers: number;
  maxUsers: number;
  remainingSeats: number;
  reservedSeat: boolean;
}

function resolvePlanMaxUsers(subscriptionData: Record<string, unknown> | undefined): number | undefined {
  if (!subscriptionData) return undefined;
  if (typeof subscriptionData.maxUsers === 'number' && Number.isFinite(subscriptionData.maxUsers)) {
    return subscriptionData.maxUsers;
  }
  const planId = subscriptionData.planId;
  if (typeof planId === 'string' && Object.prototype.hasOwnProperty.call(PLAN_CATALOG, planId)) {
    return PLAN_CATALOG[planId as PlanTier]?.maxUsers;
  }
  return undefined;
}

/**
 * Atomically verifies tenant seat capacity inside a Firestore transaction.
 * Rejects with `404 TENANT_NOT_FOUND` if the tenant does not exist, or
 * `409 SEAT_LIMIT_REACHED` if `currentUsers >= maxUsers` or `requestedSeats > remainingSeats`.
 * When `options.reserveSeat` is true, atomically increments `currentUsers` on `tenants/{tenantId}`.
 */
export async function checkAndReserveTenantSeatCapacity(
  db: SeatCapFirestoreLike,
  tenantId: string,
  requestedSeats = 1,
  options: { reserveSeat?: boolean } = {},
): Promise<TenantSeatCheckResult> {
  const cleanTenantId = tenantId.trim();
  const seatsNeeded = Math.max(1, Math.trunc(requestedSeats));
  const reserveSeat = options.reserveSeat === true;

  const tenantRef = db.collection('tenants').doc(cleanTenantId);
  const subscriptionRef = db.collection('subscriptions').doc(cleanTenantId);

  return db.runTransaction(async (tx) => {
    const [tenantSnap, subscriptionSnap] = await Promise.all([
      tx.get(tenantRef),
      tx.get(subscriptionRef),
    ]);

    if (!tenantSnap.exists) {
      throw new TenantSeatCapError('Tenant not found', 'TENANT_NOT_FOUND', 404);
    }

    const tenantData = tenantSnap.data() || {};
    const subscriptionData = subscriptionSnap.exists ? subscriptionSnap.data() : undefined;
    const planMaxUsers = resolvePlanMaxUsers(subscriptionData);
    const maxUsers = Number(tenantData.maxUsers ?? planMaxUsers ?? PLAN_CATALOG.free.maxUsers);
    const currentUsers = Number(tenantData.currentUsers ?? 1);
    const remainingSeats = Math.max(0, maxUsers - currentUsers);

    if (currentUsers >= maxUsers || remainingSeats <= 0) {
      throw new TenantSeatCapError(
        `Workspace seat limit reached (${currentUsers} of ${maxUsers} seats used). Upgrade your plan to add more team members.`,
        'SEAT_LIMIT_REACHED',
        409,
        {
          upgradeRequired: true,
          upgradeUrl: '/app/settings?tab=billing',
          currentUsers,
          maxUsers,
          remainingSeats: 0,
        },
      );
    }

    if (seatsNeeded > remainingSeats) {
      throw new TenantSeatCapError(
        `Requested invite capacity (${seatsNeeded}) exceeds remaining workspace seats (${remainingSeats} of ${maxUsers} available). Upgrade your plan or reduce maxUses.`,
        'SEAT_LIMIT_REACHED',
        409,
        {
          upgradeRequired: true,
          upgradeUrl: '/app/settings?tab=billing',
          currentUsers,
          maxUsers,
          remainingSeats,
        },
      );
    }

    const nextCurrentUsers = reserveSeat ? currentUsers + seatsNeeded : currentUsers;
    if (reserveSeat) {
      tx.update(tenantRef, {
        currentUsers: nextCurrentUsers,
        updatedAt: new Date().toISOString(),
      });
    }

    const tenantName =
      typeof tenantData.name === 'string' && tenantData.name.trim()
        ? tenantData.name.trim()
        : cleanTenantId;

    return {
      tenantId: cleanTenantId,
      tenantName,
      currentUsers: nextCurrentUsers,
      maxUsers,
      remainingSeats: Math.max(0, maxUsers - nextCurrentUsers),
      reservedSeat: reserveSeat,
    };
  });
}

/**
 * Compensating rollback for a seat reserved by `checkAndReserveTenantSeatCapacity`
 * when downstream user creation fails.
 */
export async function releaseReservedTenantSeat(
  db: SeatCapFirestoreLike,
  tenantId: string,
  seats = 1,
): Promise<void> {
  const cleanTenantId = tenantId.trim();
  const seatsToRelease = Math.max(1, Math.trunc(seats));
  const tenantRef = db.collection('tenants').doc(cleanTenantId);

  await db.runTransaction(async (tx) => {
    const tenantSnap = await tx.get(tenantRef);
    if (!tenantSnap.exists) return;
    const tenantData = tenantSnap.data() || {};
    const currentUsers = Number(tenantData.currentUsers ?? 0);
    const nextCurrentUsers = Math.max(0, currentUsers - seatsToRelease);
    tx.update(tenantRef, {
      currentUsers: nextCurrentUsers,
      updatedAt: new Date().toISOString(),
    });
  });
}

const MAX_EMAIL_LENGTH = 254;
const MAX_EMAIL_LOCAL_LENGTH = 64;

/**
 * Linear-time, backtracking-free email format check (RFC 5321 length bounds
 * and basic local@domain.tld structure without polynomial regex backtracking).
 */
export function isValidEmailAddress(email: string): boolean {
  if (typeof email !== 'string' || email.length === 0 || email.length > MAX_EMAIL_LENGTH) {
    return false;
  }
  for (let i = 0; i < email.length; i += 1) {
    const code = email.charCodeAt(i);
    // Reject ASCII whitespace and control characters
    if (code <= 0x20 || code === 0x7f) {
      return false;
    }
  }
  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex > MAX_EMAIL_LOCAL_LENGTH || atIndex !== email.lastIndexOf('@')) {
    return false;
  }
  const domain = email.slice(atIndex + 1);
  if (domain.length < 3 || domain.startsWith('.') || domain.endsWith('.')) {
    return false;
  }
  const dotIndex = domain.indexOf('.');
  if (dotIndex <= 0 || dotIndex === domain.length - 1 || domain.includes('..')) {
    return false;
  }
  return true;
}

