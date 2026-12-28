/**
 * ============================================================
 * FILE: src/services/reports/PdfArtifactSealingService.ts
 * PURPOSE:
 *   Shared server-side PDF artifact sealing pipeline used by all CapeWise
 *   dossier generators (planning, PermitWise, commercial, and solar).
 *
 * RESPONSIBILITIES:
 *   - Derive deterministic seal identifiers (sealId, shortCode, canonicalJson)
 *     BEFORE rendering PDF bytes so documents can embed their true seal identity
 *   - Invoke the caller's PDF renderer to produce exact final PDF bytes
 *   - Compute pdfBinarySha256 over the exact final PDF bytes returned to callers
 *   - Run optional pre-persistence hooks (such as blob upload) before ledger write
 *   - Persist the ReportSealRecord to ReportSealStore and fail closed on write errors
 *
 * ARCHITECTURE ROLE:
 *   Single authoritative server-side sealing service bridging ReportSealEngine,
 *   PDF generators, and ReportSealStore so every generated PDF passes
 *   POST /api/reports/verify/:sealId/artifact on first submission.
 *
 * KEY ELEMENTS:
 *   - PreparedSealIdentity
 *   - SealPdfArtifactInput
 *   - SealPdfArtifactResult
 *   - sealPdfArtifactPipeline
 *
 * DEPENDENCIES:
 *   - ./ReportSealEngine.ts (canonicalizeObject, computeArtifactDigest, createReportSealRecord, deriveShortCode)
 *   - ./ReportSealStore.ts (ReportSealStore, ReportSealStoreDeps)
 *   - ./types.ts (CanonicalSealPayload, ReportSealRecord)
 *
 * DATA FLOW:
 *   Input: Canonical payload (or prebuilt canonical JSON + record metadata),
 *          PDF render callback, optional beforePersist hook, optional sealStore/db.
 *   Output: { sealRecord, pdfBytes, pdfBinarySha256, extra }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to unify PDF sealing across planning, PermitWise,
 *     commercial, and solar dossier pipelines.
 *
 * AI AGENT NOTES:
 *   - pdfBinarySha256 MUST always be computed on the exact final Uint8Array
 *     returned to the caller; never mutate PDF bytes after hashing.
 *   - Persistence errors MUST propagate (fail closed); never swallow them.
 * ============================================================
 */

import crypto from 'node:crypto';
import {
  computeArtifactDigest,
  createReportSealRecord,
  deriveShortCode,
} from './ReportSealEngine.ts';
import { ReportSealStore, type ReportSealStoreDeps } from './ReportSealStore.ts';
import type { CanonicalSealPayload, ReportSealRecord } from './types.ts';

export interface PreparedSealIdentity {
  sealId: string;
  shortCode: string;
  canonicalJson: string;
  baseRecord: ReportSealRecord;
}

export interface SealRecordMetadataOverrides {
  id?: string;
  shortCode?: string;
  canonicalJson: string;
  parcelId: string;
  erfNumber: string;
  allotmentArea: string;
  valuationZar: number;
  monthlyRatesZar: number;
  zoningCode: string;
  coordinates: [number, number];
  tenantId: string;
  generatedByUserId?: string;
  generatedAt: string;
  expiresAt?: string | null;
  reportType: ReportSealRecord['reportType'];
}

export interface SealPdfArtifactInput<TExtra = undefined> {
  /**
   * Standard canonical payload hashed via ReportSealEngine.createReportSealRecord.
   * Provide either `canonicalPayload` + `sealOptions`, or `customRecord`.
   */
  canonicalPayload?: CanonicalSealPayload;
  sealOptions?: {
    parcelId: string;
    reportType: ReportSealRecord['reportType'];
    generatedByUserId?: string;
    expiresAt?: string | null;
  };
  /**
   * Pre-constructed canonical record fields for pipelines that maintain a
   * specialized canonical JSON schema (e.g., planning MCDA or commercial).
   */
  customRecord?: SealRecordMetadataOverrides;
  /**
   * Renders the final PDF bytes with the pre-derived seal identity embedded.
   */
  renderPdf: (identity: PreparedSealIdentity) => Promise<Uint8Array>;
  /**
   * Optional hook executed after PDF rendering and hashing, before Firestore
   * seal persistence (e.g. uploading the sealed bytes to Azure Blob Storage).
   */
  beforePersist?: (args: {
    sealRecord: ReportSealRecord;
    pdfBytes: Uint8Array;
    pdfBinarySha256: string;
  }) => Promise<TExtra>;
  /**
   * Optional ReportSealStore instance or Firestore-compatible db handle.
   * When provided, saveSeal() is awaited and any persistence error fails closed.
   */
  sealStore?: ReportSealStore;
  sealStoreDb?: ReportSealStoreDeps['db'] | null;
}

export interface SealPdfArtifactResult<TExtra = undefined> {
  sealRecord: ReportSealRecord;
  pdfBytes: Uint8Array;
  pdfBinarySha256: string;
  extra: TExtra;
}

function buildBaseSealRecord<TExtra>(input: SealPdfArtifactInput<TExtra>): ReportSealRecord {
  if (input.customRecord) {
    const custom = input.customRecord;
    const id = (
      custom.id ||
      crypto.createHash('sha256').update(custom.canonicalJson).digest('hex')
    ).toLowerCase();
    const shortCode = custom.shortCode || deriveShortCode(id);

    return {
      id,
      shortCode,
      parcelId: custom.parcelId,
      erfNumber: custom.erfNumber,
      allotmentArea: custom.allotmentArea,
      valuationZar: custom.valuationZar,
      monthlyRatesZar: custom.monthlyRatesZar,
      zoningCode: custom.zoningCode,
      coordinates: custom.coordinates,
      tenantId: custom.tenantId,
      ...(custom.generatedByUserId ? { generatedByUserId: custom.generatedByUserId } : {}),
      generatedAt: custom.generatedAt,
      expiresAt: custom.expiresAt ?? null,
      reportType: custom.reportType,
      canonicalJson: custom.canonicalJson,
    };
  }

  if (!input.canonicalPayload || !input.sealOptions) {
    throw new Error('sealPdfArtifactPipeline requires either canonicalPayload + sealOptions or customRecord');
  }

  return createReportSealRecord(input.canonicalPayload, input.sealOptions);
}

/**
 * Shared server-side PDF sealing pipeline:
 * 1. Derives sealId + shortCode before PDF rendering
 * 2. Renders the final PDF bytes with seal identity embedded
 * 3. Computes pdfBinarySha256 from the exact final PDF bytes
 * 4. Runs optional beforePersist hook (e.g. blob upload)
 * 5. Persists the seal record to ReportSealStore (failing closed on error)
 */
export async function sealPdfArtifactPipeline<TExtra = undefined>(
  input: SealPdfArtifactInput<TExtra>
): Promise<SealPdfArtifactResult<TExtra>> {
  const baseRecord = buildBaseSealRecord(input);
  const identity: PreparedSealIdentity = {
    sealId: baseRecord.id,
    shortCode: baseRecord.shortCode,
    canonicalJson: baseRecord.canonicalJson,
    baseRecord,
  };

  const pdfBytes = await input.renderPdf(identity);
  const pdfBinarySha256 = computeArtifactDigest(pdfBytes);

  const sealRecord: ReportSealRecord = {
    ...baseRecord,
    pdfBinarySha256,
  };

  const extra = input.beforePersist
    ? await input.beforePersist({ sealRecord, pdfBytes, pdfBinarySha256 })
    : (undefined as TExtra);

  const store =
    input.sealStore ??
    (input.sealStoreDb ? new ReportSealStore({ db: input.sealStoreDb }) : undefined);

  if (store) {
    await store.saveSeal(sealRecord);
  }

  return {
    sealRecord,
    pdfBytes,
    pdfBinarySha256,
    extra,
  };
}
