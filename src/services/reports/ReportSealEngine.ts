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
import type {
  AgentOsintRunSealPayload,
  CanonicalSealPayload,
  FieldInspectionSealPayload,
  ReportSealRecord,
  ReportSealType,
} from './types.js';

const CAPE_TOWN_DEFAULT_COORDS: [number, number] = [18.4241, -33.9249];

function canonicalizeValue(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map((item) => canonicalizeValue(item));
  }
  if (val !== null && typeof val === 'object') {
    const record = val as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const sortedObj: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      const entry = record[key];
      if (entry !== undefined) {
        sortedObj[key] = canonicalizeValue(entry);
      }
    }
    return sortedObj;
  }
  return val;
}

export function canonicalizeObject(obj: Record<string, any>): string {
  return JSON.stringify(canonicalizeValue(obj));
}

export function computeCanonicalPayloadDigest(payload: CanonicalSealPayload): string {
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, any>);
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

export function deriveShortCode(fullHexDigest: string): string {
  const clean = fullHexDigest.toLowerCase().replace(/[^a-f0-9]/g, '');
  const prefix = clean.slice(0, 8).toUpperCase();
  return `CW-${prefix}`;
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
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, any>);
  const id = crypto.createHash('sha256').update(canonicalJson).digest('hex').toLowerCase();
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
  const canonicalJson = canonicalizeObject(payload as unknown as Record<string, any>);
  const id = crypto.createHash('sha256').update(canonicalJson).digest('hex').toLowerCase();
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
