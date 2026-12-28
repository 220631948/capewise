/**
 * ============================================================
 * FILE: src/services/reports/ReportSealingGateway.ts
 * PURPOSE:
 *   Server-authoritative cryptographic sealing gateway for CapeWise dossiers
 *   and reports. Acts as the sole writer to /report_seals across the repository.
 *
 * RESPONSIBILITIES:
 *   - Compute canonicalJson, id (SHA-256 of canonicalJson), shortCode (CW-XXXXXXXX),
 *     and pdfBinarySha256 (SHA-256 of final PDF bytes) in one atomic operation.
 *   - Guarantee every persisted ReportSealRecord satisfies:
 *       1. SHA-256(canonicalJson) === id
 *       2. Non-empty 64-char lowercase hex pdfBinarySha256
 *       3. Explicit dossierProfile ('TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY')
 *   - Support render-with-seal callbacks so the authoritative sealId and shortCode
 *     are stamped into the PDF before hashing its exact final bytes.
 *   - Persist records through ReportSealStore.saveSeal with write-once immutability.
 *
 * ARCHITECTURE ROLE:
 *   Server-only gateway consumed by commercialArtifactService.ts, server.ts,
 *   planningDossierRoutes.ts, valuationAppealPacket.ts, and solarDossierPdfService.ts.
 *   Must NEVER be imported by client-side Vite bundles.
 *
 * KEY ELEMENTS:
 *   - ReportSealingGateway
 *   - sealAndPersistReport
 *   - SealReportInput
 *   - SealReportResult
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - ./ReportSealEngine
 *   - ./ReportSealStore
 *   - ./types
 *
 * DATA FLOW:
 *   Input: CanonicalSealPayload, report metadata (parcelId, reportType, dossierProfile),
 *          and either renderPdf callback or final pdfBytes, plus optional sealStore/db.
 *   Output: { sealRecord, pdfBytes, pdfBinarySha256 } with persisted immutable seal.
 * ============================================================
 */

import crypto from 'node:crypto';
import {
  canonicalizeObject,
  createReportSealRecordWithArtifact,
  deriveShortCode,
} from './ReportSealEngine.js';
import { ReportSealStore, type ReportSealStoreDeps } from './ReportSealStore.js';
import type {
  CanonicalSealPayload,
  ReportSealRecord,
  SealDossierProfile,
} from './types.js';

export interface SealPreviewContext {
  sealId: string;
  shortCode: string;
  canonicalJson: string;
}

export interface SealReportInput {
  canonicalPayload: CanonicalSealPayload;
  parcelId: string;
  reportType: ReportSealRecord['reportType'];
  dossierProfile: SealDossierProfile;
  generatedByUserId?: string;
  expiresAt?: string | null;
  supersedesSealId?: string;
  statutorySchemeVersion?: string;
  zoningRuleHash?: string;
  /**
   * Renders the final PDF bytes using the gateway-computed authoritative
   * sealId and shortCode so the PDF footer matches the trust ledger.
   */
  renderPdf?: (context: SealPreviewContext) => Promise<Uint8Array | Buffer> | Uint8Array | Buffer;
  /**
   * Pre-rendered final PDF bytes (used when the PDF does not embed the
   * seal shortCode or already obtained it).
   */
  pdfBytes?: Uint8Array | Buffer;
  /**
   * Optional hook invoked after computing sealRecord and pdfBinarySha256
   * but before persisting the seal record (e.g. uploading PDF to Azure Blob).
   */
  beforePersist?: (artifact: SealReportResult) => Promise<void>;
}

export interface SealReportResult {
  sealRecord: ReportSealRecord;
  pdfBytes: Uint8Array;
  pdfBinarySha256: string;
}

export interface ReportSealingGatewayDeps {
  sealStore?: ReportSealStore;
  db?: ReportSealStoreDeps['db'] | null;
}

function normalizeBytes(bytes: Uint8Array | Buffer): Uint8Array {
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

export class ReportSealingGateway {
  private readonly sealStore: ReportSealStore | null;

  constructor(deps: ReportSealingGatewayDeps = {}) {
    if (deps.sealStore) {
      this.sealStore = deps.sealStore;
    } else if (deps.db) {
      this.sealStore = new ReportSealStore({ db: deps.db });
    } else {
      this.sealStore = null;
    }
  }

  /**
   * Atomically computes canonicalJson, sealId, shortCode, renders/accepts the
   * final PDF bytes, binds pdfBinarySha256, verifies all cryptographic invariants,
   * and persists the immutable ReportSealRecord when a store/db is configured.
   */
  async sealAndPersist(input: SealReportInput): Promise<SealReportResult> {
    if (!input.canonicalPayload || typeof input.canonicalPayload !== 'object') {
      throw new Error('INVALID_SEAL_PAYLOAD: canonicalPayload is required.');
    }
    if (
      input.dossierProfile !== 'TIER_1_FACTUAL' &&
      input.dossierProfile !== 'TIER_2_FEASIBILITY'
    ) {
      throw new Error(
        `INVALID_DOSSIER_PROFILE: explicit dossierProfile is required, received "${String(input.dossierProfile)}".`
      );
    }

    // 1. Derive authoritative canonicalJson, sealId, and shortCode from CanonicalSealPayload
    const canonicalJson = canonicalizeObject(
      input.canonicalPayload as unknown as Record<string, unknown>
    );
    const sealId = crypto.createHash('sha256').update(canonicalJson).digest('hex').toLowerCase();
    const shortCode = deriveShortCode(sealId);

    // 2. Render or accept final PDF bytes with the authoritative sealId & shortCode
    let rawPdfBytes: Uint8Array | Buffer | undefined;
    if (typeof input.renderPdf === 'function') {
      rawPdfBytes = await input.renderPdf({ sealId, shortCode, canonicalJson });
    } else {
      rawPdfBytes = input.pdfBytes;
    }

    if (!rawPdfBytes || rawPdfBytes.byteLength === 0) {
      throw new Error('MISSING_PDF_ARTIFACT: non-empty PDF bytes are required to bind pdfBinarySha256.');
    }

    const pdfBytes = normalizeBytes(rawPdfBytes);

    // 3. Assemble complete ReportSealRecord with artifact digest and explicit dossierProfile
    const sealRecord = createReportSealRecordWithArtifact(
      input.canonicalPayload,
      {
        parcelId: input.parcelId,
        reportType: input.reportType,
        dossierProfile: input.dossierProfile,
        generatedByUserId: input.generatedByUserId,
        expiresAt: input.expiresAt ?? null,
        supersedesSealId: input.supersedesSealId,
        statutorySchemeVersion: input.statutorySchemeVersion,
        zoningRuleHash: input.zoningRuleHash,
      },
      pdfBytes
    );

    // 4. Enforce gateway cryptographic invariants before persistence
    const verifiedCanonicalDigest = crypto
      .createHash('sha256')
      .update(sealRecord.canonicalJson)
      .digest('hex')
      .toLowerCase();
    if (verifiedCanonicalDigest !== sealRecord.id || sealRecord.id !== sealId) {
      throw new Error('SEAL_DIGEST_INVARIANT_VIOLATION: SHA-256(canonicalJson) !== sealRecord.id.');
    }
    if (!sealRecord.pdfBinarySha256 || !/^[a-f0-9]{64}$/.test(sealRecord.pdfBinarySha256)) {
      throw new Error('SEAL_ARTIFACT_INVARIANT_VIOLATION: pdfBinarySha256 must be a 64-char hex digest.');
    }

    const result: SealReportResult = {
      sealRecord,
      pdfBytes,
      pdfBinarySha256: sealRecord.pdfBinarySha256,
    };

    // 5. Optional pre-persist side effect (e.g., Azure Blob upload before ledger commit)
    if (typeof input.beforePersist === 'function') {
      await input.beforePersist(result);
    }

    // 6. Persist via the sole ReportSealStore.saveSeal call site in the repository
    if (this.sealStore) {
      await this.sealStore.saveSeal(sealRecord);
    }

    return result;
  }
}

/**
 * Convenience helper for one-shot server sealing and persistence through ReportSealingGateway.
 */
export async function sealAndPersistReport(
  input: SealReportInput,
  deps: ReportSealingGatewayDeps = {}
): Promise<SealReportResult> {
  const gateway = new ReportSealingGateway(deps);
  return gateway.sealAndPersist(input);
}
