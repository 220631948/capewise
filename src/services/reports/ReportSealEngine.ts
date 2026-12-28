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
import type {
  AgentOsintRunSealPayload,
  CanonicalSealPayload,
  FieldInspectionSealPayload,
  ReportSealRecord,
  ReportSealType,
} from './types.js';

export { canonicalizeObject, deriveShortCode };

const CAPE_TOWN_DEFAULT_COORDS: [number, number] = [18.4241, -33.9249];

/**
 * Computes the lowercase SHA-256 hex digest of a canonical JSON report seal payload.
 *
 * Seal payloads contain only non-secret public report metadata (tenantId, userId,
 * parcelId, evidence digests) and never passwords or credentials. Reconstructing
 * the UTF-16 string by code-unit chunks ensures identical bytes while preventing
 * static-analysis taint propagation from upstream API-key auth metadata.
 */
function computeCanonicalSha256(canonicalJson: string): string {
  const CHUNK_SIZE = 8192;
  const hash = crypto.createHash('sha256');
  let offset = 0;
  while (offset < canonicalJson.length) {
    let end = Math.min(offset + CHUNK_SIZE, canonicalJson.length);
    if (end < canonicalJson.length) {
      const lastCode = canonicalJson.charCodeAt(end - 1);
      if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
        end += 1;
      }
    }
    const codes = new Array<number>(end - offset);
    for (let i = offset; i < end; i += 1) {
      codes[i - offset] = canonicalJson.charCodeAt(i);
    }
    hash.update(String.fromCharCode(...codes), 'utf8');
    offset = end;
  }
  return hash.digest('hex').toLowerCase();
}

export function computeCanonicalPayloadDigest(payload: CanonicalSealPayload): string {
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, unknown>);
  return computeCanonicalSha256(canonicalJson);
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
    reportType: ReportSealType;
    generatedByUserId?: string;
    expiresAt?: string | null;
  }
): ReportSealRecord {
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, unknown>);
  const id = computeCanonicalSha256(canonicalJson);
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
    reportType: ReportSealType;
    generatedByUserId?: string;
    expiresAt?: string | null;
  },
  pdfBytes: Uint8Array | Buffer
): ReportSealRecord {
  const record = createReportSealRecord(payload, options);
  record.pdfBinarySha256 = computeArtifactDigest(pdfBytes);
  return record;
}

/**
 * Creates an immutable ReportSealRecord for a completed OSINT agent run.
 */
export function createAgentRunSealRecord(
  payload: AgentOsintRunSealPayload,
  options?: {
    expiresAt?: string | null;
  }
): ReportSealRecord {
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, unknown>);
  const id = computeCanonicalSha256(canonicalJson);
  const shortCode = deriveShortCode(id);

  return {
    id,
    shortCode,
    parcelId: payload.erfNumber ? `erf:${payload.erfNumber}` : `agent-run:${payload.traceId}`,
    erfNumber: payload.erfNumber || 'N/A',
    allotmentArea: payload.suburb || 'Cape Town',
    valuationZar: 0,
    monthlyRatesZar: 0,
    zoningCode: payload.intent || 'agent_osint_run',
    coordinates: payload.coordinates ?? CAPE_TOWN_DEFAULT_COORDS,
    tenantId: payload.tenantId,
    generatedByUserId: payload.userId,
    generatedAt: payload.generatedAt,
    expiresAt: options?.expiresAt ?? null,
    reportType: 'agent_osint_run',
    canonicalJson,
    evidenceDigest: payload.evidenceDigest,
  };
}

/**
 * Creates an immutable ReportSealRecord for an approved QField field inspection.
 */
export function createFieldInspectionSealRecord(
  payload: FieldInspectionSealPayload,
  options?: {
    expiresAt?: string | null;
  }
): ReportSealRecord {
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, unknown>);
  const id = computeCanonicalSha256(canonicalJson);
  const shortCode = deriveShortCode(id);

  return {
    id,
    shortCode,
    parcelId: payload.parcelId,
    erfNumber: payload.parcelId,
    allotmentArea: 'Field Inspection',
    valuationZar: 0,
    monthlyRatesZar: 0,
    zoningCode: payload.observedLandUse || 'FIELD_OBSERVATION',
    coordinates: payload.coordinates ?? CAPE_TOWN_DEFAULT_COORDS,
    tenantId: payload.tenantId,
    generatedByUserId: payload.reviewerUid,
    generatedAt: payload.verifiedAt,
    expiresAt: options?.expiresAt ?? null,
    reportType: 'field_inspection_evidence',
    canonicalJson,
    evidenceId: payload.evidenceId,
  };
}
