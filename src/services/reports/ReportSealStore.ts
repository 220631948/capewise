/**
 * ============================================================
 * FILE: src/services/reports/ReportSealStore.ts
 * PURPOSE:
 *   Firestore repository for /report_seals with dual-identifier lookup (PBI-006).
 *
 * INVARIANTS:
 *   - Primary document ID: 64-char lowercase SHA-256 hex digest.
 *   - Secondary index: shortCode field (e.g. "CW-A1B2C3D4").
 *   - Immutable: Seals cannot be updated once created.
 *
 * CHANGE NOTES:
 *   - 2026-11-04 (merge-conflict repair): removed committed conflict markers that had been
 *     inserted around `getSupersedingSeal`; the method was never disabled. No behaviour change.
 *   - 2026-11-04 (seal persistence): saveSeal now drops `undefined` properties
 *     before writing; Firestore rejects documents containing them.
 *   - 2026-12-28: Verified server signatures on artifact checks, returned
 *     'artifact_unregistered' for legacy records lacking pdfBinarySha256, and
 *     added explicit non-ECTA Section 13 attestation wording.
 * ============================================================
 */

import {
  computeArtifactDigest,
  verifyReportSealSignature,
} from './ReportSealEngine.js';
import type { ReportSealRecord, PublicVerificationResult } from './types.js';

export interface ReportSealStoreDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => any;
      where: (field: string, op: string, val: any) => any;
    };
  };
}

/**
 * Recursively removes `undefined` object properties so Firestore does not
 * reject a record whose optional fields were never supplied.
 */
function stripUndefinedDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripUndefinedDeep);
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, stripUndefinedDeep(entry)])
    );
  }
  return value;
}

export class ReportSealStore {
  private collectionName = 'report_seals';

  constructor(private deps: ReportSealStoreDeps) {}

  async saveSeal(record: ReportSealRecord): Promise<void> {
    const docRef = this.deps.db.collection(this.collectionName).doc(record.id);
    // Firestore rejects any `undefined` in a document; optional record fields
    // that were never supplied must be absent, not undefined.
    await docRef.set(stripUndefinedDeep(record) as Record<string, unknown>);
  }

  async getSealById(id: string): Promise<ReportSealRecord | null> {
    const cleanId = id.toLowerCase().trim();
    const docRef = this.deps.db.collection(this.collectionName).doc(cleanId);
    const snap = await docRef.get();
    if (!snap.exists) {
      return null;
    }
    return snap.data() as ReportSealRecord;
  }

  async getSealByShortCode(shortCode: string): Promise<ReportSealRecord | null> {
    const formatted = shortCode.toUpperCase().trim();
    const codeToSearch = formatted.startsWith('CW-') ? formatted : `CW-${formatted}`;

    const querySnap = await this.deps.db
      .collection(this.collectionName)
      .where('shortCode', '==', codeToSearch)
      .limit(1)
      .get();

    if (querySnap.empty || querySnap.docs.length === 0) {
      return null;
    }

    return querySnap.docs[0].data() as ReportSealRecord;
  }

  async getSealByIdOrShortCode(query: string): Promise<ReportSealRecord | null> {
    const clean = query.trim();
    if (clean.length === 64) {
      const byId = await this.getSealById(clean);
      if (byId) return byId;
    }

    return this.getSealByShortCode(clean);
  }

  /**
   * Reverse lookup for immutable supersession (PBI-035).
   * Finds any newer seal that references the original seal as its superseded baseline.
   */
  async getSupersedingSeal(originalSealId: string): Promise<ReportSealRecord | null> {
    const cleanId = originalSealId.trim();
    try {
      const querySnap = await this.deps.db
        .collection(this.collectionName)
        .where('supersedesSealId', '==', cleanId)
        .limit(1)
        .get();

      if (querySnap.empty || querySnap.docs.length === 0) {
        return null;
      }

      return querySnap.docs[0].data() as ReportSealRecord;
    } catch (_err) {
      return null;
    }
  }

  /**
   * Verifies artefact-bound integrity: computes SHA-256 over the supplied PDF
   * bytes and compares it against the record's stored pdfBinarySha256.
   * Returns a PublicVerificationResult with separate claim fields
   * (PBI-042 AC-042-02, AC-042-06).
   *
   * - 'verified'   when stored pdfBinarySha256 matches computed digest
   * - 'tampered'   when stored pdfBinarySha256 differs from computed digest
   * - 'unregistered' when no record exists for the seal id
   */
  async verifyArtifactIntegrity(
    record: ReportSealRecord | null,
    pdfBytes: Uint8Array | Buffer
  ): Promise<PublicVerificationResult> {
    return verifyArtifactIntegrity(record, pdfBytes);
  }
}

/**
 * Verifies artefact-bound integrity: computes SHA-256 over the supplied PDF
 * bytes and compares it against the record's stored pdfBinarySha256.
 * Returns a PublicVerificationResult with separate claim fields
 * (PBI-042 AC-042-02, AC-042-06).
 *
 * - 'verified'   when stored pdfBinarySha256 matches computed digest
 * - 'tampered'   when stored pdfBinarySha256 differs from computed digest
 * - 'unregistered' when no record exists for the seal id
 */
export function verifyArtifactIntegrity(
  record: ReportSealRecord | null,
  pdfBytes: Uint8Array | Buffer
): PublicVerificationResult {
  const now = new Date().toISOString();

  if (!record) {
    return {
      status: 'unregistered',
      sealId: 'unknown',
      verifiedAt: now,
      attestationText: 'No seal record found for the supplied identifier',
      integrityClaim: 'No sealed artefact to compare against',
      issuerAuthenticityClaim: 'Not applicable — no seal record exists',
      sourceTruthClaim: 'Not applicable — no sealed artefact exists',
      professionalApprovalClaim: 'Not applicable — no verified seal exists',
    };
  }

  const sigResult = verifyReportSealSignature(record);
  const nonEctaNote =
    'This is a CapeWise cryptographic attestation and is NOT an accredited advanced electronic signature under ECTA Section 13 (Act 25 of 2002).';
  const issuerClaim =
    sigResult.status === 'valid'
      ? `Server-signed by CapeWise ReportSealEngine (${sigResult.algorithm}, key ${sigResult.keyId}). ${nonEctaNote}`
      : sigResult.status === 'invalid'
        ? `Cryptographic signature verification FAILED for CapeWise ReportSealEngine (key ${sigResult.keyId ?? 'unknown'}). ${nonEctaNote}`
        : sigResult.status === 'unverifiable'
          ? `Signed by CapeWise ReportSealEngine (${sigResult.algorithm ?? 'unknown'}, key ${sigResult.keyId ?? 'unknown'}), but the signing key is not in the active keyring. ${nonEctaNote}`
          : `Legacy unsigned ledger entry recorded by CapeWise ReportSealEngine prior to server signing. ${nonEctaNote}`;

  const computedDigest = computeArtifactDigest(pdfBytes);
  const storedDigest = record.pdfBinarySha256;

  if (sigResult.status === 'invalid') {
    return {
      status: 'tampered',
      sealId: record.id,
      shortCode: record.shortCode,
      verifiedAt: now,
      signatureStatus: sigResult.status,
      signatureAlgorithm: sigResult.algorithm,
      keyId: sigResult.keyId,
      attestationText: `Seal cryptographic signature verification failed — record may have been altered. ${nonEctaNote}`,
      integrityClaim: storedDigest
        ? `SHA-256 of supplied PDF bytes (${computedDigest.slice(0, 16)}…) cannot be trusted because the seal signature is invalid`
        : 'Seal signature is invalid and no pdfBinarySha256 is registered on record',
      issuerAuthenticityClaim: issuerClaim,
      sourceTruthClaim: 'Cannot confirm source truth — seal cryptographic signature failed',
      professionalApprovalClaim: 'Not applicable — seal signature verification failed',
    };
  }

  if (!storedDigest) {
    return {
      status: 'artifact_unregistered',
      sealId: record.id,
      shortCode: record.shortCode,
      erfNumber: record.erfNumber,
      allotmentArea: record.allotmentArea,
      valuationZar: record.valuationZar,
      monthlyRatesZar: record.monthlyRatesZar,
      zoningCode: record.zoningCode,
      generatedAt: record.generatedAt,
      verifiedAt: now,
      signatureStatus: sigResult.status,
      signatureAlgorithm: sigResult.algorithm,
      keyId: sigResult.keyId,
      attestationText: `Legacy seal record has no registered PDF byte hash — byte-level tamper verification is unavailable. ${nonEctaNote}`,
      integrityClaim: 'No pdfBinarySha256 on record — legacy seal predates PDF byte binding (not marked tampered)',
      issuerAuthenticityClaim: issuerClaim,
      sourceTruthClaim: 'Cannot confirm PDF byte provenance — no artefact digest on record',
      professionalApprovalClaim: 'Not a substitute for SACPLAN-registered professional advice',
    };
  }

  if (computedDigest === storedDigest) {
    return {
      status: 'verified',
      sealId: record.id,
      shortCode: record.shortCode,
      erfNumber: record.erfNumber,
      allotmentArea: record.allotmentArea,
      valuationZar: record.valuationZar,
      monthlyRatesZar: record.monthlyRatesZar,
      zoningCode: record.zoningCode,
      generatedAt: record.generatedAt,
      verifiedAt: now,
      signatureStatus: sigResult.status,
      signatureAlgorithm: sigResult.algorithm,
      keyId: sigResult.keyId,
      attestationText:
        sigResult.status === 'valid'
          ? `Artefact digest matches server-signed CapeWise seal — document intact. ${nonEctaNote}`
          : `Artefact digest matches legacy CapeWise ledger record — document intact. ${nonEctaNote}`,
      integrityClaim: `SHA-256 of PDF bytes (${computedDigest.slice(0, 16)}…) matches sealed record digest`,
      issuerAuthenticityClaim: issuerClaim,
      sourceTruthClaim: 'Data sourced from CoCT DMS 2015 and GV2025 roll',
      professionalApprovalClaim: 'Not a substitute for SACPLAN-registered professional advice',
    };
  }

  return {
    status: 'tampered',
    sealId: record.id,
    shortCode: record.shortCode,
    verifiedAt: now,
    signatureStatus: sigResult.status,
    signatureAlgorithm: sigResult.algorithm,
    keyId: sigResult.keyId,
    attestationText: `PDF bytes differ from sealed digest — document may have been altered. ${nonEctaNote}`,
    integrityClaim: `SHA-256 of supplied PDF bytes (${computedDigest.slice(0, 16)}…) does NOT match sealed record digest (${storedDigest.slice(0, 16)}…)`,
    issuerAuthenticityClaim: `${issuerClaim} Artefact byte integrity failed.`,
    sourceTruthClaim: 'Cannot confirm source truth — artefact bytes have been modified post-seal',
    professionalApprovalClaim: 'Not applicable — artefact integrity failed, professional approval void',
  };
}
