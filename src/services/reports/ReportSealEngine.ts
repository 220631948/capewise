/**
 * ============================================================
 * FILE: src/services/reports/ReportSealEngine.ts
 * PURPOSE:
 *   Core cryptographic hashing, canonical digest, and server-side signing
 *   engine for CapeWise reports (PBI-006, PBI-042).
 *
 * INVARIANTS:
 *   - Canonical JSON sorting guarantees deterministic SHA-256 digests.
 *   - Uses crypto.createHash('sha256') for id and pdfBinarySha256.
 *   - Short-code format: "CW-" + uppercase 8-char hex prefix (unchanged).
 *   - Server-only signing (Ed25519 or HMAC-SHA256) over canonical payload
 *     digest and pdfBinarySha256 with keyId support for safe key rotation.
 *   - Never imported into Vite browser bundles (canonicalSeal.ts and
 *     browserSealDigest.ts remain strictly free of node:crypto and keys).
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added buildSealSigningInput, signSealPayload,
 *     verifyReportSealSignature, and keyId keyring resolution for Ed25519
 *     and HMAC-SHA256 server-signed seals.
 * ============================================================
 */

import crypto from 'node:crypto';
import { canonicalizeObject, deriveShortCode } from './canonicalSeal.js';
import type {
  CanonicalSealPayload,
  ReportSealRecord,
  SealSignatureAlgorithm,
  SealSignatureStatus,
} from './types.js';

export { canonicalizeObject, deriveShortCode };

export interface SealSigningKey {
  keyId: string;
  algorithm: SealSignatureAlgorithm;
  secret?: string | Buffer;
  privateKeyPem?: string;
  publicKeyPem?: string;
}

export interface SealSignatureEnvelope {
  signature: string;
  signatureAlgorithm: SealSignatureAlgorithm;
  keyId: string;
}

export interface SealSignatureVerificationResult {
  status: SealSignatureStatus;
  algorithm?: SealSignatureAlgorithm;
  keyId?: string;
  reason: string;
}

// Ephemeral per-process fallback key used ONLY in non-production environments
// when no REPORT_SEAL_* secret is configured. Never hardcoded.
let ephemeralDevHmacKey: Buffer | null = null;
const EPHEMERAL_DEV_KEY_ID = 'cw-ephemeral-dev';

function getEphemeralDevHmacKey(): Buffer {
  if (!ephemeralDevHmacKey) {
    ephemeralDevHmacKey = crypto.randomBytes(32);
  }
  return ephemeralDevHmacKey;
}

function normalizePem(pem: string): string {
  return pem.replace(/\\n/g, '\n').trim();
}

/**
 * Resolves the active server signing key from server-only environment variables.
 * Priority:
 *   1. REPORT_SEAL_ED25519_PRIVATE_KEY (Ed25519 asymmetric key)
 *   2. REPORT_SEAL_HMAC_SECRET or REPORT_SEAL_SIGNING_KEY (HMAC-SHA256)
 *   3. First signing-capable entry in REPORT_SEAL_KEYRING_JSON matching REPORT_SEAL_KEY_ID
 *   4. Ephemeral per-process HMAC key in non-production environments
 */
export function resolveActiveSigningKey(): SealSigningKey {
  const configuredKeyId = (process.env.REPORT_SEAL_KEY_ID || '').trim();

  const ed25519PrivateRaw = process.env.REPORT_SEAL_ED25519_PRIVATE_KEY;
  if (ed25519PrivateRaw && ed25519PrivateRaw.trim().length > 0) {
    const privateKeyPem = normalizePem(ed25519PrivateRaw);
    const publicKeyPem = process.env.REPORT_SEAL_ED25519_PUBLIC_KEY
      ? normalizePem(process.env.REPORT_SEAL_ED25519_PUBLIC_KEY)
      : undefined;
    return {
      keyId: configuredKeyId || 'cw-ed25519-v1',
      algorithm: 'Ed25519',
      privateKeyPem,
      publicKeyPem,
    };
  }

  const hmacSecret = process.env.REPORT_SEAL_HMAC_SECRET || process.env.REPORT_SEAL_SIGNING_KEY;
  if (hmacSecret && hmacSecret.trim().length > 0) {
    return {
      keyId: configuredKeyId || 'cw-hmac-v1',
      algorithm: 'HMAC-SHA256',
      secret: hmacSecret,
    };
  }

  const keyring = resolveVerificationKeyring();
  if (configuredKeyId && keyring[configuredKeyId]) {
    const entry = keyring[configuredKeyId];
    if (entry.privateKeyPem || entry.secret) {
      return entry;
    }
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'REPORT_SEAL_SIGNING_KEY_MISSING: Configure REPORT_SEAL_ED25519_PRIVATE_KEY or REPORT_SEAL_HMAC_SECRET in production.'
    );
  }

  return {
    keyId: configuredKeyId || EPHEMERAL_DEV_KEY_ID,
    algorithm: 'HMAC-SHA256',
    secret: getEphemeralDevHmacKey(),
  };
}

/**
 * Resolves all known verification keys keyed by keyId so rotated historical
 * keys remain verifiable without invalidating previously issued seals.
 */
export function resolveVerificationKeyring(): Record<string, SealSigningKey> {
  const keyring: Record<string, SealSigningKey> = {};

  const rawKeyringJson = process.env.REPORT_SEAL_KEYRING_JSON;
  if (rawKeyringJson && rawKeyringJson.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawKeyringJson) as
        | Array<Partial<SealSigningKey>>
        | Record<string, Partial<SealSigningKey>>;
      const entries: Array<[string, Partial<SealSigningKey>]> = Array.isArray(parsed)
        ? parsed
            .filter((entry): entry is Partial<SealSigningKey> => Boolean(entry && entry.keyId))
            .map((entry) => [String(entry.keyId), entry])
        : Object.entries(parsed);
      for (const [keyId, entry] of entries) {
        if (!entry || (entry.algorithm !== 'Ed25519' && entry.algorithm !== 'HMAC-SHA256')) {
          continue;
        }
        keyring[keyId] = {
          keyId,
          algorithm: entry.algorithm,
          ...(entry.secret ? { secret: entry.secret } : {}),
          ...(entry.privateKeyPem ? { privateKeyPem: normalizePem(entry.privateKeyPem) } : {}),
          ...(entry.publicKeyPem ? { publicKeyPem: normalizePem(entry.publicKeyPem) } : {}),
        };
      }
    } catch {
      // Malformed keyring JSON is ignored safely; verification will fail closed.
    }
  }

  const configuredKeyId = (process.env.REPORT_SEAL_KEY_ID || '').trim();
  const ed25519PrivateRaw = process.env.REPORT_SEAL_ED25519_PRIVATE_KEY;
  const ed25519PublicRaw = process.env.REPORT_SEAL_ED25519_PUBLIC_KEY;
  if (ed25519PrivateRaw || ed25519PublicRaw) {
    const keyId = configuredKeyId || 'cw-ed25519-v1';
    keyring[keyId] = {
      keyId,
      algorithm: 'Ed25519',
      ...(ed25519PrivateRaw ? { privateKeyPem: normalizePem(ed25519PrivateRaw) } : {}),
      ...(ed25519PublicRaw ? { publicKeyPem: normalizePem(ed25519PublicRaw) } : {}),
    };
  }

  const hmacSecret = process.env.REPORT_SEAL_HMAC_SECRET || process.env.REPORT_SEAL_SIGNING_KEY;
  if (hmacSecret && hmacSecret.trim().length > 0) {
    const keyId = configuredKeyId || 'cw-hmac-v1';
    keyring[keyId] = {
      keyId,
      algorithm: 'HMAC-SHA256',
      secret: hmacSecret,
    };
  }

  if (process.env.NODE_ENV !== 'production' && ephemeralDevHmacKey) {
    const devKeyId = configuredKeyId || EPHEMERAL_DEV_KEY_ID;
    if (!keyring[devKeyId]) {
      keyring[devKeyId] = {
        keyId: devKeyId,
        algorithm: 'HMAC-SHA256',
        secret: ephemeralDevHmacKey,
      };
    }
    if (!keyring[EPHEMERAL_DEV_KEY_ID]) {
      keyring[EPHEMERAL_DEV_KEY_ID] = {
        keyId: EPHEMERAL_DEV_KEY_ID,
        algorithm: 'HMAC-SHA256',
        secret: ephemeralDevHmacKey,
      };
    }
  }

  return keyring;
}

/**
 * Deterministic message signed by the server sealing key.
 * Binds both the canonical payload SHA-256 digest and the PDF artifact SHA-256 digest.
 */
export function buildSealSigningInput(canonicalDigest: string, pdfBinarySha256?: string): string {
  return `capewise-seal-v1:${canonicalDigest.toLowerCase().trim()}:${(pdfBinarySha256 ?? '').toLowerCase().trim()}`;
}

/**
 * Signs a canonical digest and optional PDF artifact digest using the configured
 * server-side cryptographic key (Ed25519 or HMAC-SHA256).
 */
export function signSealPayload(
  canonicalDigest: string,
  pdfBinarySha256?: string,
  keyOverride?: SealSigningKey
): SealSignatureEnvelope {
  const key = keyOverride ?? resolveActiveSigningKey();
  const message = Buffer.from(buildSealSigningInput(canonicalDigest, pdfBinarySha256), 'utf8');

  if (key.algorithm === 'Ed25519') {
    if (!key.privateKeyPem) {
      throw new Error(`Ed25519 private key missing for keyId "${key.keyId}"`);
    }
    const privateKey = crypto.createPrivateKey(key.privateKeyPem);
    const sig = crypto.sign(null, message, privateKey);
    return {
      signature: sig.toString('base64'),
      signatureAlgorithm: 'Ed25519',
      keyId: key.keyId,
    };
  }

  if (!key.secret) {
    throw new Error(`HMAC-SHA256 secret missing for keyId "${key.keyId}"`);
  }
  const hmacHex = crypto.createHmac('sha256', key.secret).update(message).digest('hex');
  return {
    signature: hmacHex,
    signatureAlgorithm: 'HMAC-SHA256',
    keyId: key.keyId,
  };
}

/**
 * Verifies the stored cryptographic signature on a ReportSealRecord using the
 * server keyring (supporting key rotation by keyId).
 */
export function verifyReportSealSignature(
  record: Pick<ReportSealRecord, 'id' | 'pdfBinarySha256' | 'signature' | 'signatureAlgorithm' | 'keyId'>,
  keyringOverride?: Record<string, SealSigningKey>
): SealSignatureVerificationResult {
  if (!record.signature || !record.signatureAlgorithm || !record.keyId) {
    return {
      status: 'unsigned',
      reason: 'Legacy ledger record issued before server cryptographic signing.',
    };
  }

  const keyring = keyringOverride ?? resolveVerificationKeyring();
  const key = keyring[record.keyId];
  if (!key || key.algorithm !== record.signatureAlgorithm) {
    return {
      status: 'unverifiable',
      algorithm: record.signatureAlgorithm,
      keyId: record.keyId,
      reason: `Signing key "${record.keyId}" is not available in the active verification keyring.`,
    };
  }

  const message = Buffer.from(buildSealSigningInput(record.id, record.pdfBinarySha256), 'utf8');

  try {
    if (record.signatureAlgorithm === 'Ed25519') {
      const publicKey = key.publicKeyPem
        ? crypto.createPublicKey(key.publicKeyPem)
        : key.privateKeyPem
          ? crypto.createPublicKey(crypto.createPrivateKey(key.privateKeyPem))
          : null;
      if (!publicKey) {
        return {
          status: 'unverifiable',
          algorithm: record.signatureAlgorithm,
          keyId: record.keyId,
          reason: `Public key material missing for Ed25519 key "${record.keyId}".`,
        };
      }
      const sigBuf = Buffer.from(record.signature, 'base64');
      const ok = crypto.verify(null, message, publicKey, sigBuf);
      return ok
        ? {
            status: 'valid',
            algorithm: 'Ed25519',
            keyId: record.keyId,
            reason: 'Server Ed25519 cryptographic signature verified.',
          }
        : {
            status: 'invalid',
            algorithm: 'Ed25519',
            keyId: record.keyId,
            reason: 'Server Ed25519 signature verification failed.',
          };
    }

    if (!key.secret) {
      return {
        status: 'unverifiable',
        algorithm: record.signatureAlgorithm,
        keyId: record.keyId,
        reason: `HMAC key material missing for key "${record.keyId}".`,
      };
    }

    const expectedHex = crypto.createHmac('sha256', key.secret).update(message).digest('hex');
    const actualBuf = Buffer.from(record.signature.trim().toLowerCase(), 'utf8');
    const expectedBuf = Buffer.from(expectedHex, 'utf8');
    const ok =
      actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);

    return ok
      ? {
          status: 'valid',
          algorithm: 'HMAC-SHA256',
          keyId: record.keyId,
          reason: 'Server HMAC-SHA256 cryptographic signature verified.',
        }
      : {
          status: 'invalid',
          algorithm: 'HMAC-SHA256',
          keyId: record.keyId,
          reason: 'Server HMAC-SHA256 signature verification failed.',
        };
  } catch {
    return {
      status: 'invalid',
      algorithm: record.signatureAlgorithm,
      keyId: record.keyId,
      reason: 'Cryptographic signature verification failed due to malformed signature material.',
    };
  }
}

export function computeCanonicalPayloadDigest(payload: CanonicalSealPayload): string {
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, unknown>);
  return crypto.createHash('sha256').update(canonicalJson).digest('hex').toLowerCase();
}

/**
 * Computes SHA-256 digest over the final PDF artefact bytes.
 * Used by PBI-042 to bind the cryptographic seal to the actual document bytes,
 * not just the canonical JSON payload.
 */
export function computeArtifactDigest(pdfBytes: Uint8Array | Buffer): string {
  return crypto.createHash('sha256').update(pdfBytes).digest('hex').toLowerCase();
}

function buildUnsignedReportSealRecord(
  payload: CanonicalSealPayload,
  options: {
    parcelId: string;
    reportType: 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo' | 'feasibility_dossier' | 'solar_insights_report';
    generatedByUserId?: string;
    expiresAt?: string | null;
  }
): ReportSealRecord {
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, unknown>);
  const id = crypto.createHash('sha256').update(canonicalJson).digest('hex').toLowerCase();
  const shortCode = deriveShortCode(id);

  return {
    id,
    shortCode,
    parcelId: options.parcelId,
    erfNumber: payload.erfNumber,
    allotmentArea: payload.allotmentArea,
    valuationZar: payload.valuationZar,
    monthlyRatesZar: payload.monthlyRatesZar,
    zoningCode: payload.zoningCode,
    coordinates: payload.coordinates,
    tenantId: payload.tenantId,
    ...(options.generatedByUserId ? { generatedByUserId: options.generatedByUserId } : {}),
    generatedAt: payload.generatedAt,
    expiresAt: options.expiresAt ?? null,
    reportType: options.reportType,
    canonicalJson,
  };
}

export function createReportSealRecord(
  payload: CanonicalSealPayload,
  options: {
    parcelId: string;
    reportType: 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo' | 'feasibility_dossier' | 'solar_insights_report';
    generatedByUserId?: string;
    expiresAt?: string | null;
    signingKey?: SealSigningKey;
  }
): ReportSealRecord {
  const record = buildUnsignedReportSealRecord(payload, options);
  const envelope = signSealPayload(record.id, undefined, options.signingKey);
  record.signature = envelope.signature;
  record.signatureAlgorithm = envelope.signatureAlgorithm;
  record.keyId = envelope.keyId;
  return record;
}

/**
 * Creates a ReportSealRecord that includes the SHA-256 digest of the final
 * PDF artefact bytes (PBI-042 AC-042-01) and a server-side cryptographic
 * signature over both the canonical payload digest and pdfBinarySha256.
 */
export function createReportSealRecordWithArtifact(
  payload: CanonicalSealPayload,
  options: {
    parcelId: string;
    reportType: 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo' | 'feasibility_dossier' | 'solar_insights_report';
    generatedByUserId?: string;
    expiresAt?: string | null;
    signingKey?: SealSigningKey;
  },
  pdfBytes: Uint8Array | Buffer
): ReportSealRecord {
  const record = buildUnsignedReportSealRecord(payload, options);
  record.pdfBinarySha256 = computeArtifactDigest(pdfBytes);
  const envelope = signSealPayload(record.id, record.pdfBinarySha256, options.signingKey);
  record.signature = envelope.signature;
  record.signatureAlgorithm = envelope.signatureAlgorithm;
  record.keyId = envelope.keyId;
  return record;
}
