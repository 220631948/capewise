/**
 * ============================================================
 * FILE: src/services/reports/browserSealDigest.ts
 * PURPOSE:
 *   Browser-safe cryptographic hashing and canonical digest helpers for
 *   CapeWise client-side report sealing using the Web Crypto API.
 *
 * RESPONSIBILITIES:
 *   - Deterministically serialize canonical seal payloads with recursive key sorting
 *   - Compute SHA-256 hex digests via globalThis.crypto.subtle.digest
 *   - Derive verifiable CW- short codes matching ReportSealEngine.ts
 *   - Fail clearly when Web Crypto subtle hashing is unavailable in the environment
 *
 * ARCHITECTURE ROLE:
 *   Client-safe counterpart to ReportSealEngine.ts consumed by
 *   FeasibilityDossierService.ts so Vite browser bundles never import node:crypto.
 *
 * KEY ELEMENTS:
 *   - canonicalizeObject
 *   - computeCanonicalPayloadDigestAsync
 *   - computeArtifactDigestAsync
 *   - deriveShortCode
 *
 * DEPENDENCIES:
 *   - ./canonicalSeal (canonicalizeObject, deriveShortCode)
 *   - ./types (CanonicalSealPayload)
 *   - Web Crypto API (globalThis.crypto.subtle)
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial creation to replace node:crypto in browser dossier compilation
 *     while maintaining exact SHA-256 and CW- short-code parity with ReportSealEngine.ts.
 *   - 2026-12-28: Delegated canonicalizeObject and deriveShortCode to shared pure ./canonicalSeal.
 * ============================================================
 */

import { canonicalizeObject, deriveShortCode } from './canonicalSeal';
import type { CanonicalSealPayload } from './types';

export { canonicalizeObject, deriveShortCode };

function toLowerHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function digestSha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new Error(
      'Cryptographic sealing requires the Web Crypto API (crypto.subtle), which is unavailable in this browser context. Open CapeWise over HTTPS or use a supported browser and try again.'
    );
  }

  // Copy into a standalone ArrayBuffer-backed Uint8Array so subarray views and
  // Node Buffers hash their exact byte slice and satisfy Web Crypto BufferSource.
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const hashBuffer = await subtle.digest('SHA-256', copy);
  return toLowerHex(hashBuffer);
}

export async function computeCanonicalPayloadDigestAsync(
  payload: CanonicalSealPayload
): Promise<string> {
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, unknown>);
  const encoded = new TextEncoder().encode(canonicalJson);
  return digestSha256Hex(encoded);
}

export async function computeArtifactDigestAsync(pdfBytes: Uint8Array): Promise<string> {
  return digestSha256Hex(pdfBytes);
}
