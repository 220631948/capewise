/**
 * ============================================================
 * FILE: src/services/reports/DossierSealService.ts
 * PURPOSE:
 *   Shared server-only two-phase cryptographic dossier sealing and
 *   transactional export-quota orchestration service.
 *
 * RESPONSIBILITIES:
 *   - Validate non-empty authenticated tenantId before quota reservation,
 *     PDF rendering, or Firestore persistence.
 *   - Optionally reserve, commit, and rollback export quota via
 *     SubscriptionStore transactional primitives.
 *   - Pre-compute canonical sealId (SHA-256) and shortCode (CW-XXXXXXXX)
 *     prior to PDF rendering so both print verbatim inside the PDF.
 *   - Bind pdfBinarySha256 to the final rendered PDF artefact bytes via
 *     ReportSealEngine.createReportSealRecordWithArtifact.
 *   - Persist the immutable ReportSealRecord via ReportSealStore.saveSeal.
 *
 * ARCHITECTURE ROLE:
 *   Server-only sealing coordinator consumed by solarDossierPdfService.ts,
 *   provincialFarmDossierSeal.ts, and planningDossierRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - DossierSealTenantError, ExportQuotaExhaustedError
 *   - DossierSealService, sealDossier
 *
 * DEPENDENCIES:
 *   - ./ReportSealEngine.js (node:crypto SHA-256 hashing)
 *   - ./ReportSealStore.js (Firestore /report_seals persistence)
 *   - ./types.js (CanonicalSealPayload, ReportSealRecord)
 *   - ../billing/SubscriptionStore.js (transactional quota reservation)
 *
 * DATA FLOW:
 *   Input:  CanonicalSealPayload, seal metadata, renderPdf callback,
 *           optional ReportSealStore / db, optional quota reservation config.
 *   Output: { pdfBytes, sealRecord, reservationId? } with pdfBinarySha256
 *           bound to pdfBytes and quota committed only on success.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to unify two-phase sealing and transactional export
 *     quota reservation across solar, planning, and provincial farm dossiers.
 *
 * AI AGENT NOTES:
 *   - Server-only: never statically import this module in React/Vite client
 *     components because ReportSealEngine pulls in node:crypto.
 *   - Never swallow ReportSealStore.saveSeal errors; failing persistence must
 *     trigger quota reservation release.
 * ============================================================
 */

import {
  computeCanonicalPayloadDigest,
  createReportSealRecordWithArtifact,
  deriveShortCode,
} from './ReportSealEngine.js';
import { ReportSealStore, type ReportSealStoreDeps } from './ReportSealStore.js';
import type { CanonicalSealPayload, ReportSealRecord } from './types.js';
import type {
  ReserveExportQuotaResult,
  SubscriptionStore,
} from '../billing/SubscriptionStore.js';
import type { PlanTier } from '../billing/types.js';

export class DossierSealTenantError extends Error {
  readonly code = 'TENANT_REQUIRED';
  readonly status = 403;

  constructor(message = 'Authenticated non-empty tenantId is required to seal a dossier.') {
    super(message);
    this.name = 'DossierSealTenantError';
  }
}

export class ExportQuotaExhaustedError extends Error {
  readonly code = 'QUOTA_EXHAUSTED';
  readonly status = 402;
  readonly planId?: PlanTier;
  readonly exportsUsed: number;
  readonly reservedCount: number;
  readonly effectiveExportsUsed: number;
  readonly exportQuota: number;
  readonly remaining: number;
  readonly currentPeriodEnd?: string;

  constructor(usage: ReserveExportQuotaResult) {
    super(
      `Monthly dossier export quota (${usage.exportQuota ?? 0}) has been exhausted. Upgrade your workspace plan in Billing & Plans or purchase a single-parcel unlock.`
    );
    this.name = 'ExportQuotaExhaustedError';
    this.planId = usage.planId;
    this.exportsUsed = usage.exportsUsed;
    this.reservedCount = usage.reservedCount;
    this.effectiveExportsUsed = usage.exportsUsed + usage.reservedCount;
    this.exportQuota = usage.exportQuota;
    this.remaining = usage.remaining;
    this.currentPeriodEnd = usage.currentPeriodEnd;
  }
}

export class ExportQuotaStoreError extends Error {
  readonly code = 'QUOTA_STORE_UNAVAILABLE';
  override readonly cause: unknown;

  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'ExportQuotaStoreError';
    this.cause = cause;
  }
}

export class SealPersistenceError extends Error {
  readonly code = 'SEAL_PERSISTENCE_UNAVAILABLE';
  override readonly cause: unknown;

  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'SealPersistenceError';
    this.cause = cause;
  }
}

export interface DossierSealQuotaOptions {
  subscriptionStore: Pick<
    SubscriptionStore,
    'reserveExportQuota' | 'commitExportReservation' | 'releaseExportReservation'
  >;
  skipQuota?: boolean;
  now?: Date | number;
  ttlMs?: number;
}

export interface DossierSealRenderContext {
  sealId: string;
  shortCode: string;
  canonicalPayload: CanonicalSealPayload;
}

export interface SealDossierParams {
  payload: CanonicalSealPayload;
  parcelId: string;
  reportType: ReportSealRecord['reportType'];
  generatedByUserId?: string;
  expiresAt?: string | null;
  renderPdf: (ctx: DossierSealRenderContext) => Promise<Uint8Array>;
  sealStore?: Pick<ReportSealStore, 'saveSeal'> | null;
  sealStoreDb?: ReportSealStoreDeps['db'] | null;
  quota?: DossierSealQuotaOptions | null;
}

export interface SealDossierResult {
  pdfBytes: Uint8Array;
  sealRecord: ReportSealRecord;
  reservationId?: string;
}

/**
 * Checks whether a Firestore-like handle supports writing to /report_seals.
 * Allows read-only test doubles (e.g. branding-only DB stubs without `.set`)
 * to opt out cleanly while still propagating real write failures when `.set`
 * is present.
 */
export function hasWritableSealStoreDb(db: unknown): db is ReportSealStoreDeps['db'] {
  if (!db || typeof db !== 'object') return false;
  const candidate = db as { collection?: unknown };
  if (typeof candidate.collection !== 'function') return false;
  try {
    const col = (candidate.collection as (name: string) => unknown)('report_seals');
    if (!col || typeof col !== 'object' || typeof (col as { doc?: unknown }).doc !== 'function') {
      return false;
    }
    const doc = (col as { doc: (id: string) => unknown }).doc('_capability_probe');
    return Boolean(doc && typeof doc === 'object' && typeof (doc as { set?: unknown }).set === 'function');
  } catch {
    return false;
  }
}

export class DossierSealService {
  /**
   * Executes the unified two-phase sealing pipeline:
   * 1. Validate non-empty authenticated tenantId.
   * 2. Optionally reserve 1 export quota slot via SubscriptionStore.
   * 3. Pre-compute canonical sealId & shortCode.
   * 4. Render PDF via caller callback with pre-computed seal values.
   * 5. Bind pdfBinarySha256 to final PDF bytes and persist via ReportSealStore.
   * 6. Commit quota reservation on success; release reservation on any error.
   */
  async sealDossier(params: SealDossierParams): Promise<SealDossierResult> {
    const rawTenantId = params.payload?.tenantId;
    if (typeof rawTenantId !== 'string' || rawTenantId.trim().length === 0) {
      throw new DossierSealTenantError();
    }
    const tenantId = rawTenantId.trim();

    const canonicalPayload: CanonicalSealPayload = {
      ...params.payload,
      tenantId,
    };

    const quotaOpts = params.quota && !params.quota.skipQuota ? params.quota : null;
    let reservationId: string | undefined;

    if (quotaOpts) {
      let reservation: ReserveExportQuotaResult;
      try {
        reservation = await quotaOpts.subscriptionStore.reserveExportQuota(tenantId, {
          ...(quotaOpts.now !== undefined ? { now: quotaOpts.now } : {}),
          ...(quotaOpts.ttlMs !== undefined ? { ttlMs: quotaOpts.ttlMs } : {}),
        });
      } catch (quotaErr) {
        if (quotaErr instanceof ExportQuotaExhaustedError) {
          throw quotaErr;
        }
        throw new ExportQuotaStoreError(quotaErr);
      }
      if (!reservation.allowed || !reservation.reservationId) {
        throw new ExportQuotaExhaustedError(reservation);
      }
      reservationId = reservation.reservationId;
    }

    try {
      const sealId = computeCanonicalPayloadDigest(canonicalPayload);
      const shortCode = deriveShortCode(sealId);

      const pdfBytes = await params.renderPdf({
        sealId,
        shortCode,
        canonicalPayload,
      });

      const sealRecord = createReportSealRecordWithArtifact(
        canonicalPayload,
        {
          parcelId: params.parcelId,
          reportType: params.reportType,
          generatedByUserId: params.generatedByUserId,
          expiresAt: params.expiresAt ?? null,
        },
        pdfBytes
      );

      const store =
        params.sealStore ??
        (params.sealStoreDb ? new ReportSealStore({ db: params.sealStoreDb }) : null);

      if (store) {
        try {
          await store.saveSeal(sealRecord);
        } catch (sealErr) {
          throw new SealPersistenceError(sealErr);
        }
      }

      if (quotaOpts && reservationId) {
        await quotaOpts.subscriptionStore.commitExportReservation(tenantId, reservationId, {
          ...(quotaOpts.now !== undefined ? { now: quotaOpts.now } : {}),
        });
      }

      return {
        pdfBytes,
        sealRecord,
        ...(reservationId ? { reservationId } : {}),
      };
    } catch (err) {
      if (quotaOpts && reservationId) {
        try {
          await quotaOpts.subscriptionStore.releaseExportReservation(tenantId, reservationId, {
            ...(quotaOpts.now !== undefined ? { now: quotaOpts.now } : {}),
          });
        } catch (releaseErr) {
          console.warn('[SEAL] Failed to release export quota reservation after error:', releaseErr);
        }
      }
      throw err;
    }
  }
}

export const dossierSealService = new DossierSealService();

export async function sealDossier(params: SealDossierParams): Promise<SealDossierResult> {
  return dossierSealService.sealDossier(params);
}
