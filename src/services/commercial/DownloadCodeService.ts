/**
 * ============================================================
 * FILE: src/services/commercial/DownloadCodeService.ts
 * PURPOSE:
 *   Issues and verifies opaque, short-lived commercial artifact download
 *   redemption codes stored SHA-256 hashed in Firestore. Replaces bearer
 *   entitlement tokens in URL query strings so buyer email PII and signed
 *   tokens never appear in URLs, logs, or Referer headers.
 *
 * RESPONSIBILITIES:
 *   - Generate 256-bit cryptographically random base64url redemption codes
 *   - Store only the SHA-256 hash, sealId, orderId, and expiry in Firestore
 *   - Verify submitted redemption codes via POST against sealId and TTL
 *
 * ARCHITECTURE ROLE:
 *   Server-side commercial artifact redemption service used by
 *   GET /api/commercial/orders/:reference/status,
 *   POST /api/commercial/artifacts/:sealId/download, and
 *   POST /api/commercial/recovery/request in server.ts.
 *
 * KEY ELEMENTS:
 *   - DOWNLOAD_CODES_COLLECTION
 *   - hashDownloadCode, generateOpaqueDownloadCode
 *   - DownloadCodeService
 *
 * DEPENDENCIES:
 *   - node:crypto
 *
 * DATA FLOW:
 *   Input: sealId, optional orderId, ttlMinutes (issue) / sealId, code (verify)
 *   Output: opaque code + expiry (issue) / verification result (verify)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial implementation of opaque hashed download redemption codes.
 * ============================================================
 */

import crypto from 'node:crypto';

export const DOWNLOAD_CODES_COLLECTION = 'commercial_download_codes';
export const DEFAULT_DOWNLOAD_CODE_TTL_MINUTES = 15;

export interface DownloadCodeStoreDb {
  collection: (name: string) => {
    doc: (id: string) => {
      get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
      set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
    };
  };
}

export interface IssueDownloadCodeParams {
  sealId: string;
  orderId?: string | null;
  ttlMinutes?: number;
  now?: Date;
}

export interface IssuedDownloadCode {
  code: string;
  expiresAt: string;
}

export interface VerifyDownloadCodeResult {
  valid: boolean;
  reason?: 'MISSING_SEAL_ID' | 'DOWNLOAD_CODE_REQUIRED' | 'INVALID_CODE' | 'SEAL_MISMATCH' | 'CODE_EXPIRED';
  sealId?: string;
  expiresAt?: string;
}

export function generateOpaqueDownloadCode(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashDownloadCode(code: string): string {
  return crypto.createHash('sha256').update(code.trim(), 'utf8').digest('hex');
}

export class DownloadCodeService {
  constructor(private readonly db: DownloadCodeStoreDb) {}

  async issueDownloadCode(params: IssueDownloadCodeParams): Promise<IssuedDownloadCode> {
    const sealId = params.sealId.trim();
    if (!sealId) {
      throw new Error('MISSING_SEAL_ID');
    }

    const ttlMinutes =
      typeof params.ttlMinutes === 'number' && Number.isFinite(params.ttlMinutes) && params.ttlMinutes > 0
        ? params.ttlMinutes
        : DEFAULT_DOWNLOAD_CODE_TTL_MINUTES;

    const now = params.now ?? new Date();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000).toISOString();

    const code = generateOpaqueDownloadCode();
    const codeHash = hashDownloadCode(code);

    await this.db.collection(DOWNLOAD_CODES_COLLECTION).doc(codeHash).set({
      codeHash,
      sealId,
      orderId: params.orderId ? String(params.orderId) : null,
      createdAt,
      expiresAt,
    });

    return { code, expiresAt };
  }

  async verifyDownloadCode(params: {
    sealId: string;
    code: string;
    now?: Date;
  }): Promise<VerifyDownloadCodeResult> {
    const sealId = typeof params.sealId === 'string' ? params.sealId.trim() : '';
    const code = typeof params.code === 'string' ? params.code.trim() : '';
    if (!sealId) {
      return { valid: false, reason: 'MISSING_SEAL_ID' };
    }
    if (!code) {
      return { valid: false, reason: 'DOWNLOAD_CODE_REQUIRED' };
    }

    const codeHash = hashDownloadCode(code);
    const snap = await this.db.collection(DOWNLOAD_CODES_COLLECTION).doc(codeHash).get();
    if (!snap.exists) {
      return { valid: false, reason: 'INVALID_CODE' };
    }

    const data = snap.data() || {};
    const storedSealId = typeof data.sealId === 'string' ? data.sealId.trim() : '';
    if (!storedSealId || storedSealId !== sealId) {
      return { valid: false, reason: 'SEAL_MISMATCH' };
    }

    const expiresAt = typeof data.expiresAt === 'string' ? data.expiresAt : '';
    const expiresAtMs = Date.parse(expiresAt);
    const nowMs = (params.now ?? new Date()).getTime();
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
      return {
        valid: false,
        reason: 'CODE_EXPIRED',
        sealId: storedSealId,
        expiresAt: expiresAt || undefined,
      };
    }

    return {
      valid: true,
      sealId: storedSealId,
      expiresAt,
    };
  }
}
