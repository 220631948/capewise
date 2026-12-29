/**
 * ============================================================
 * FILE: src/server/dealRooms/dealRoomToken.ts
 * PURPOSE:
 *   HMAC-SHA256 signed expiring token generation and timing-safe
 *   verification for external client deal rooms (/share/room/:token).
 *
 * RESPONSIBILITIES:
 *   - Sign compact base64url tokens embedding roomId, tenantId, expiry, and nonce
 *   - Verify signatures with crypto.timingSafeEqual to prevent timing attacks
 *   - Fail closed on missing, malformed, tampered, or expired tokens
 *
 * ARCHITECTURE ROLE:
 *   Cryptographic token boundary used by src/server/routes/dealRoomsRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - DealRoomTokenPayload
 *   - DealRoomTokenVerificationResult
 *   - resolveDealRoomTokenSecret
 *   - signDealRoomToken
 *   - verifyDealRoomToken
 *
 * DEPENDENCIES:
 *   - node:crypto
 * ============================================================
 */

import crypto from 'node:crypto';

export interface DealRoomTokenPayload {
  /** Deal room ID */
  rid: string;
  /** Owning tenant ID */
  tid: string;
  /** Expiration timestamp in Unix milliseconds */
  exp: number;
  /** Per-room token nonce for rotation/revocation binding */
  jti: string;
}

export interface DealRoomTokenVerificationResult {
  valid: boolean;
  payload?: DealRoomTokenPayload;
  reason?: 'missing' | 'malformed' | 'invalid_signature' | 'expired';
}

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9\-_:.]{0,127}$/;

export function resolveDealRoomTokenSecret(explicitSecret?: string): string {
  if (typeof explicitSecret === 'string' && explicitSecret.trim().length >= 16) {
    return explicitSecret.trim();
  }
  const envSecret =
    process.env.DEAL_ROOM_TOKEN_SECRET ||
    process.env.MAPS_MEDIA_TOKEN_SECRET ||
    process.env.FIREBASE_PRIVATE_KEY ||
    '';
  if (envSecret.trim().length >= 16) {
    return envSecret.trim();
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

function normalizeTokenClaim(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const codes: number[] = [];
  for (let i = 0; i < trimmed.length; i += 1) {
    codes.push(trimmed.charCodeAt(i));
  }
  return String.fromCharCode(...codes);
}

function computeSignature(encodedPayload: string, secret: string): string {
  const secretBuf = Buffer.from(secret, 'utf8');
  return crypto
    .createHmac('sha256', secretBuf)
    .update(encodedPayload)
    .digest('base64url');
}

export function signDealRoomToken(
  payload: DealRoomTokenPayload,
  secret?: string,
): string {
  const normalizedPayload: DealRoomTokenPayload = {
    rid: normalizeTokenClaim(payload.rid),
    tid: normalizeTokenClaim(payload.tid),
    exp: Math.floor(Number(payload.exp)),
    jti: normalizeTokenClaim(payload.jti),
  };
  const resolvedSecret = resolveDealRoomTokenSecret(secret);
  const encodedPayload = Buffer.from(JSON.stringify(normalizedPayload), 'utf8').toString('base64url');
  const signature = computeSignature(encodedPayload, resolvedSecret);
  return `${encodedPayload}.${signature}`;
}

export function verifyDealRoomToken(
  rawToken: unknown,
  options: { secret?: string; nowMs?: number } = {},
): DealRoomTokenVerificationResult {
  if (typeof rawToken !== 'string' || !rawToken.trim()) {
    return { valid: false, reason: 'missing' };
  }

  const token = rawToken.trim();
  if (token.length > 1024) {
    return { valid: false, reason: 'malformed' };
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'malformed' };
  }

  const [encodedPayload, providedSig] = parts;
  const resolvedSecret = resolveDealRoomTokenSecret(options.secret);
  const expectedSig = computeSignature(encodedPayload, resolvedSecret);

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { valid: false, reason: 'invalid_signature' };
  }

  let parsed: unknown;
  try {
    const json = Buffer.from(encodedPayload, 'base64url').toString('utf8');
    parsed = JSON.parse(json);
  } catch {
    return { valid: false, reason: 'malformed' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, reason: 'malformed' };
  }

  const candidate = parsed as Record<string, unknown>;
  const rid = typeof candidate.rid === 'string' ? candidate.rid : '';
  const tid = typeof candidate.tid === 'string' ? candidate.tid : '';
  const jti = typeof candidate.jti === 'string' ? candidate.jti : '';
  const exp = typeof candidate.exp === 'number' && Number.isFinite(candidate.exp) ? candidate.exp : NaN;

  if (!SAFE_ID_RE.test(rid) || !SAFE_ID_RE.test(tid) || !SAFE_ID_RE.test(jti) || !Number.isFinite(exp)) {
    return { valid: false, reason: 'malformed' };
  }

  const payload: DealRoomTokenPayload = { rid, tid, exp, jti };
  const nowMs = options.nowMs ?? Date.now();
  if (nowMs >= exp) {
    return { valid: false, reason: 'expired', payload };
  }

  return { valid: true, payload };
}
