/**
 * ============================================================
 * FILE: src/services/reports/ReportSealEngine.ts
 * PURPOSE:
 *   Core cryptographic hashing and canonical digest engine for CapeWise reports (PBI-006).
 *
 * INVARIANTS:
 *   - Canonical JSON sorting guarantees deterministic SHA-256 digests.
 *   - Uses crypto.createHash('sha256').
 *   - Short-code format: "CW-" + uppercase 8-char hex prefix.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { CanonicalSealPayload, ReportSealRecord } from './types.js';

export function canonicalizeObject(obj: Record<string, any>): string {
  const sortedKeys = Object.keys(obj).sort();
  const sortedObj: Record<string, any> = {};
  for (const key of sortedKeys) {
    const val = obj[key];
    if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      sortedObj[key] = JSON.parse(canonicalizeObject(val));
    } else {
      sortedObj[key] = val;
    }
  }
  return JSON.stringify(sortedObj);
}

export function computeCanonicalPayloadDigest(payload: CanonicalSealPayload): string {
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, any>);
  return crypto.createHash('sha256').update(canonicalJson).digest('hex').toLowerCase();
}

export function deriveShortCode(fullHexDigest: string): string {
  const clean = fullHexDigest.toLowerCase().replace(/[^a-f0-9]/g, '');
  const prefix = clean.slice(0, 8).toUpperCase();
  return `CW-${prefix}`;
}

export function createReportSealRecord(
  payload: CanonicalSealPayload,
  options: {
    parcelId: string;
    reportType: 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo' | 'feasibility_dossier';
    generatedByUserId?: string;
    expiresAt?: string | null;
  }
): ReportSealRecord {
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, any>);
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
    generatedByUserId: options.generatedByUserId,
    generatedAt: payload.generatedAt,
    expiresAt: options.expiresAt ?? null,
    reportType: options.reportType,
    canonicalJson,
  };
}

/**
 * Compute a SHA-256 digest over the final PDF artifact bytes.
 * Used for artifact-bound sealing: the seal is tied to the exact bytes
 * delivered, so any post-generation tampering changes the digest.
 */
export function computeArtifactDigest(pdfBytes: Buffer): string {
  return crypto.createHash('sha256').update(pdfBytes).digest('hex').toLowerCase();
}

/**
 * Create a report seal record bound to the final PDF artifact bytes.
 * The `artifactDigest` field stores SHA-256(pdfBytes); `pdfByteLength`
 * records the artifact size. When `pdfBytes` is omitted, the record is
 * created identically to `createReportSealRecord` (backward compatible;
 * artifactDigest/pdfByteLength are undefined).
 */
export function createArtifactBoundSealRecord(
  payload: CanonicalSealPayload,
  options: {
    parcelId: string;
    reportType: 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo' | 'feasibility_dossier';
    generatedByUserId?: string;
    expiresAt?: string | null;
    pdfBytes?: Buffer;
  }
): ReportSealRecord {
  const record = createReportSealRecord(payload, {
    parcelId: options.parcelId,
    reportType: options.reportType,
    generatedByUserId: options.generatedByUserId,
    expiresAt: options.expiresAt,
  });

  if (options.pdfBytes) {
    record.artifactDigest = computeArtifactDigest(options.pdfBytes);
    record.pdfByteLength = options.pdfBytes.length;
  }

  return record;
}
