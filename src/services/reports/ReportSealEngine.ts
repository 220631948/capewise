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
import { canonicalizeObject, deriveShortCode } from './canonicalSeal.js';
import type { CanonicalSealPayload, ReportSealRecord } from './types.js';

export { canonicalizeObject, deriveShortCode };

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

export function createReportSealRecord(
  payload: CanonicalSealPayload,
  options: {
    parcelId: string;
    reportType: 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo' | 'feasibility_dossier' | 'solar_insights_report' | 'agricultural_due_diligence_dossier';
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

/**
 * Creates a ReportSealRecord that includes the SHA-256 digest of the final
 * PDF artefact bytes (PBI-042 AC-042-01). The artefact digest binds the seal
 * to the exact document bytes, so any post-seal modification is detectable.
 */
export function createReportSealRecordWithArtifact(
  payload: CanonicalSealPayload,
  options: {
    parcelId: string;
    reportType: 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo' | 'feasibility_dossier' | 'solar_insights_report' | 'agricultural_due_diligence_dossier';
    generatedByUserId?: string;
    expiresAt?: string | null;
  },
  pdfBytes: Uint8Array | Buffer
): ReportSealRecord {
  const record = createReportSealRecord(payload, options);
  record.pdfBinarySha256 = computeArtifactDigest(pdfBytes);
  return record;
}
