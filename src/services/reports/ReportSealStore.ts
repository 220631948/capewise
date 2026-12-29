/**
 * ============================================================
 * FILE: src/services/reports/ReportSealStore.ts
 * PURPOSE:
 *   Firestore repository for /report_seals with dual-identifier lookup (PBI-006)
 *   and server-side seal-minting entitlement/tenant attribution guard.
 *
 * INVARIANTS:
 *   - Primary document ID: 64-char lowercase SHA-256 hex digest.
 *   - Secondary index: shortCode field (e.g. "CW-A1B2C3D4").
 *   - Immutable: Seals cannot be updated once created.
 *   - Guarded persistence: saveSeal() fails closed unless given a verified
 *     entitlement context whose server-resolved tenantId matches record.tenantId.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added server-side seal-minting guard (VerifiedSealWriteContext,
 *     SealGuardError) rejecting writes that omit verified tenant or entitlement context.
 *   - 2026-11-04 (merge-conflict repair): removed committed conflict markers that had been
 *     inserted around `getSupersedingSeal`; the method was never disabled. No behaviour change.
 *   - 2026-11-04 (seal persistence): saveSeal now drops `undefined` properties
 *     before writing; Firestore rejects documents containing them.
 * ============================================================
 */

import { computeArtifactDigest } from './ReportSealEngine.js';
import type { ReportSealRecord, PublicVerificationResult } from './types.js';

export type VerifiedSealEntitlementSource =
  | 'per_parcel_token'
  | 'subscription'
  | 'super_admin'
  | 'commercial_webhook'
  | 'concierge';

export interface VerifiedSealWriteContext {
  readonly verified: true;
  readonly tenantId: string;
  readonly entitlementSource: VerifiedSealEntitlementSource;
  readonly uid?: string;
}

export type SealGuardErrorCode =
  | 'SEAL_ENTITLEMENT_REQUIRED'
  | 'SEAL_TENANT_REQUIRED'
  | 'SEAL_TENANT_MISMATCH';

export class SealGuardError extends Error {
  readonly code: SealGuardErrorCode;
  readonly status: number;

  constructor(code: SealGuardErrorCode, message: string, status = 403) {
    super(message);
    this.name = 'SealGuardError';
    this.code = code;
    this.status = status;
  }
}

export function assertVerifiedSealWriteContext(
  record: Pick<ReportSealRecord, 'tenantId'>,
  context?: VerifiedSealWriteContext | null
): VerifiedSealWriteContext {
  if (!context || context.verified !== true || !context.entitlementSource) {
    throw new SealGuardError(
      'SEAL_ENTITLEMENT_REQUIRED',
      'Verified entitlement context is required before persisting a permanent report seal.',
      402
    );
  }

  const contextTenantId = typeof context.tenantId === 'string' ? context.tenantId.trim() : '';
  if (!contextTenantId) {
    throw new SealGuardError(
      'SEAL_TENANT_REQUIRED',
      'A verified server-resolved tenant identifier is required before persisting a report seal.',
      403
    );
  }

  const recordTenantId = typeof record.tenantId === 'string' ? record.tenantId.trim() : '';
  if (!recordTenantId) {
    throw new SealGuardError(
      'SEAL_TENANT_REQUIRED',
      'Report seal record must include a non-empty verified tenantId.',
      403
    );
  }

  if (recordTenantId !== contextTenantId) {
    throw new SealGuardError(
      'SEAL_TENANT_MISMATCH',
      'Report seal tenantId does not match the verified caller tenant context.',
      403
    );
  }

  return context;
}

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

  async saveSeal(
    record: ReportSealRecord,
    context?: VerifiedSealWriteContext | null
  ): Promise<void> {
    assertVerifiedSealWriteContext(record, context);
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

  const computedDigest = computeArtifactDigest(pdfBytes);
  const storedDigest = record.pdfBinarySha256;

  if (!storedDigest) {
    return {
      status: 'unregistered',
      sealId: record.id,
      shortCode: record.shortCode,
      verifiedAt: now,
      attestationText: 'Seal record has no artefact digest — artefact-bound verification unavailable',
      integrityClaim: 'No pdfBinarySha256 on record — artefact integrity cannot be verified',
      issuerAuthenticityClaim: 'Seal exists but was issued before artefact binding (pre-PBI-042)',
      sourceTruthClaim: 'Cannot confirm — no artefact digest on record',
      professionalApprovalClaim: 'Not applicable — artefact-bound seal not present',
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
      attestationText: 'Artefact digest matches sealed record — document intact',
      integrityClaim: `SHA-256 of PDF bytes (${computedDigest.slice(0, 16)}…) matches sealed record digest`,
      issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine (PBI-042)',
      sourceTruthClaim: 'Data sourced from CoCT DMS 2015 and GV2025 roll',
      professionalApprovalClaim: 'Not a substitute for SACPLAN-registered professional advice',
    };
  }

  return {
    status: 'tampered',
    sealId: record.id,
    shortCode: record.shortCode,
    verifiedAt: now,
    attestationText: 'PDF bytes differ from sealed digest — document may have been altered',
    integrityClaim: `SHA-256 of supplied PDF bytes (${computedDigest.slice(0, 16)}…) does NOT match sealed record digest (${storedDigest.slice(0, 16)}…)`,
    issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine (PBI-042) but artefact integrity failed',
    sourceTruthClaim: 'Cannot confirm source truth — artefact bytes have been modified post-seal',
    professionalApprovalClaim: 'Not applicable — artefact integrity failed, professional approval void',
  };
}
