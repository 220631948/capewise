/**
 * ============================================================
 * FILE: src/services/reports/provincialFarmDossierSeal.ts
 * PURPOSE:
 *   Server-side / Node-safe builder and cryptographic sealing orchestrator for
 *   Western Cape provincial farm due-diligence PDF dossiers. Renders the A4 PDF
 *   through PdfDocumentEngine (via buildProvincialFarmDossierPdf) and seals the
 *   exact output bytes through createReportSealRecordWithArtifact in
 *   ReportSealEngine.
 *
 * RESPONSIBILITIES:
 *   - Build the provincial_farm DossierModel with SALA and DWS WARMS screening
 *   - Compute canonical seal payload digest & short-code prior to PDF rendering
 *   - Render the A4 PDF via buildProvincialFarmDossierPdf
 *   - Seal the exact rendered PDF bytes via createReportSealRecordWithArtifact
 *
 * ARCHITECTURE ROLE:
 *   Server/Node report-sealing adapter kept outside browser UI bundles so
 *   node:crypto in ReportSealEngine never enters client Vite chunks.
 *
 * KEY ELEMENTS:
 *   - SealedProvincialFarmDossierResult
 *   - buildAndSealProvincialFarmDossier
 *
 * DEPENDENCIES:
 *   - @/services/dossierModel (buildDossierModel, DossierModel)
 *   - @/services/dossierPdfService (buildProvincialFarmDossierPdf)
 *   - @/services/reports/ReportSealEngine (computeCanonicalPayloadDigest, createReportSealRecordWithArtifact, deriveShortCode)
 *
 * DATA FLOW:
 *   Input:
 *     ProvincialFarmDossierPdfInput + tenantId / generatedByUserId
 *   Output:
 *     { pdfBytes, sealRecord, model } with pdfBinarySha256 bound to pdfBytes
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Accepted optional eoSource in SealProvincialFarmDossierOptions and
 *     derived 'unavailable' when both ndvi and wildfire snapshots are null.
 *   - 2026-12-29: Created to seal Western Cape provincial farm PDF dossiers
 *     using ReportSealEngine.createReportSealRecordWithArtifact.
 *
 * AI AGENT NOTES:
 *   - Never statically import this file in React client components; it pulls
 *     node:crypto transitively via ReportSealEngine.
 * ============================================================
 */

import { buildDossierModel, type DossierModel } from '@/services/dossierModel';
import {
  buildProvincialFarmDossierPdf,
  type ProvincialFarmDossierPdfInput,
} from '@/services/dossierPdfService';
import {
  dossierSealService,
  type DossierSealQuotaOptions,
} from '@/services/reports/DossierSealService';
import type { ReportSealStoreDeps } from '@/services/reports/ReportSealStore';
import type {
  CanonicalSealPayload,
  ProvincialFarmEoSource,
  ReportSealRecord,
} from '@/services/reports/types';

export interface SealProvincialFarmDossierOptions {
  tenantId: string;
  generatedByUserId?: string;
  expiresAt?: string | null;
  sealStoreDb?: ReportSealStoreDeps['db'] | null;
  quota?: DossierSealQuotaOptions | null;
  eoSource?: ProvincialFarmEoSource;
}

export interface SealedProvincialFarmDossierResult {
  pdfBytes: Uint8Array;
  sealRecord: ReportSealRecord;
  model: DossierModel;
}

/**
 * Renders a Western Cape provincial farm due-diligence PDF and seals its exact
 * output bytes via the shared DossierSealService two-phase pipeline.
 */
export async function buildAndSealProvincialFarmDossier(
  input: ProvincialFarmDossierPdfInput,
  options: SealProvincialFarmDossierOptions
): Promise<SealedProvincialFarmDossierResult> {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const model =
    input.model ??
    buildDossierModel(
      { ...input.properties, jurisdictionMode: 'provincial_farm', isProvincialFarm: true },
      input.coordinates
    );

  const prclKey = model.farmMetadata?.prclKey || `wcgp-${model.erfNumber}`;
  const eoNdviSummary = input.ndvi
    ? {
        sceneId: input.ndvi.sceneId ?? null,
        acquisitionDate: input.ndvi.acquisitionDate ?? null,
        cloudCoverPercent: input.ndvi.cloudCoverPercent ?? null,
        ndviScore: input.ndvi.ndviScore ?? null,
        sceneCount: input.ndvi.sceneCount ?? null,
        previousAcquisitionDate: input.ndvi.previousAcquisitionDate ?? null,
        retrievedAt: input.ndvi.retrievedAt ?? null,
      }
    : null;
  const eoWildfireSummary = input.wildfire
    ? {
        riskTier: input.wildfire.riskTier ?? null,
        activeFiresWithin10km: input.wildfire.activeFiresWithin10km ?? null,
        historicalFiresWithin5km: input.wildfire.historicalFiresWithin5km ?? null,
        nearestFireDistanceMeters: input.wildfire.nearestFireDistanceMeters ?? null,
        wuiDistanceMeters: input.wildfire.wuiDistanceMeters ?? null,
        queriedAt: input.wildfire.queriedAt ?? null,
      }
    : null;
  const compliance = model.agriculturalCompliance;
  const salaComplianceStatus = compliance
    ? {
        status: compliance.sala.status,
        requiresMinisterialVerification: compliance.sala.requiresMinisterialVerification,
        triggeredCount: compliance.sala.triggers.filter((trigger) => trigger.triggered).length,
      }
    : {
        status: 'unverified_insufficient_data',
        requiresMinisterialVerification: true,
        triggeredCount: 0,
      };
  const warmsComplianceStatus = compliance
    ? {
        overallStatus: compliance.warms.overallStatus,
        verifiedCount: compliance.warms.verifiedCount,
        totalCount: compliance.warms.totalCount,
      }
    : {
        overallStatus: 'unverified_manual_confirmation_required',
        verifiedCount: 0,
        totalCount: 0,
      };

  const hasAnyEoData = eoNdviSummary !== null || eoWildfireSummary !== null;
  const resolvedEoSource: ProvincialFarmEoSource = !hasAnyEoData
    ? 'unavailable'
    : options.eoSource ?? 'client_submitted';

  const canonicalPayload: CanonicalSealPayload = {
    erfNumber: model.farmMetadata?.portionNo || model.erfNumber,
    allotmentArea: model.allotmentArea,
    valuationZar: model.officialValueZar ?? 0,
    monthlyRatesZar: 0, // Agricultural tariffs are fail-closed pending municipal verification
    zoningCode: model.zoningCode,
    coordinates: [input.coordinates[0], input.coordinates[1]],
    generatedAt,
    tenantId: options.tenantId,
    eoSource: resolvedEoSource,
    eoNdviSummary,
    eoWildfireSummary,
    salaComplianceStatus,
    warmsComplianceStatus,
  };

  const sealed = await dossierSealService.sealDossier({
    payload: canonicalPayload,
    parcelId: prclKey,
    reportType: 'due_diligence_dossier',
    generatedByUserId: options.generatedByUserId,
    expiresAt: options.expiresAt ?? null,
    sealStoreDb: options.sealStoreDb ?? null,
    quota: options.quota ?? null,
    renderPdf: async ({ sealId, shortCode }) =>
      buildProvincialFarmDossierPdf({
        ...input,
        model,
        generatedAt,
        sealShortCode: shortCode,
        sealDigestHex: sealId,
      }),
  });

  return {
    pdfBytes: sealed.pdfBytes,
    sealRecord: sealed.sealRecord,
    model,
  };
}
