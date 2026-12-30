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
 *   - 2026-12-30: Included Sentinel-2 NDVI summary, NASA FIRMS wildfire summary,
 *     and SALA/DWS WARMS agricultural compliance fields in CanonicalSealPayload
 *     so EO or compliance mutations change the canonical SHA-256 digest and short code.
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
  computeCanonicalPayloadDigest,
  createReportSealRecordWithArtifact,
  deriveShortCode,
} from '@/services/reports/ReportSealEngine';
import type {
  CanonicalSealAgriculturalCompliance,
  CanonicalSealNdviSummary,
  CanonicalSealPayload,
  CanonicalSealWildfireSummary,
  ReportSealRecord,
} from '@/services/reports/types';

export interface SealProvincialFarmDossierOptions {
  tenantId: string;
  generatedByUserId?: string;
  expiresAt?: string | null;
}

export interface SealedProvincialFarmDossierResult {
  pdfBytes: Uint8Array;
  sealRecord: ReportSealRecord;
  model: DossierModel;
}

/**
 * Renders a Western Cape provincial farm due-diligence PDF and seals its exact
 * output bytes with ReportSealEngine.createReportSealRecordWithArtifact.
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

  const rawAcquisitionDate = input.ndvi?.acquisitionDate?.trim() || null;
  const ndviAvailable = Boolean(rawAcquisitionDate);
  const ndviSummary: CanonicalSealNdviSummary = {
    available: ndviAvailable,
    acquisitionDate: rawAcquisitionDate,
    cloudCoverPercent:
      ndviAvailable &&
      typeof input.ndvi?.cloudCoverPercent === 'number' &&
      Number.isFinite(input.ndvi.cloudCoverPercent)
        ? Number(input.ndvi.cloudCoverPercent.toFixed(2))
        : null,
  };

  const rawRiskTier = input.wildfire?.riskTier?.trim() || null;
  const wildfireAvailable = Boolean(
    rawRiskTier && rawRiskTier.toUpperCase() !== 'UNAVAILABLE'
  );
  const wildfireSummary: CanonicalSealWildfireSummary = {
    available: wildfireAvailable,
    riskTier: wildfireAvailable ? rawRiskTier : 'UNAVAILABLE',
    activeFiresWithin10km:
      wildfireAvailable &&
      typeof input.wildfire?.activeFiresWithin10km === 'number' &&
      Number.isFinite(input.wildfire.activeFiresWithin10km)
        ? input.wildfire.activeFiresWithin10km
        : null,
  };

  const agriculturalCompliance: CanonicalSealAgriculturalCompliance = {
    salaStatus: model.agriculturalCompliance?.sala.status ?? 'unverified_insufficient_data',
    warmsOverallStatus:
      model.agriculturalCompliance?.warms.overallStatus ??
      'unverified_manual_confirmation_required',
    warmsVerifiedCount: model.agriculturalCompliance?.warms.verifiedCount ?? 0,
  };

  const canonicalPayload: CanonicalSealPayload = {
    erfNumber: model.farmMetadata?.portionNo || model.erfNumber,
    allotmentArea: model.allotmentArea,
    valuationZar: model.officialValueZar ?? 0,
    monthlyRatesZar: 0, // Agricultural tariffs are fail-closed pending municipal verification
    zoningCode: model.zoningCode,
    coordinates: [input.coordinates[0], input.coordinates[1]],
    generatedAt,
    tenantId: options.tenantId,
    ndviSummary,
    wildfireSummary,
    agriculturalCompliance,
  };

  const payloadDigest = computeCanonicalPayloadDigest(canonicalPayload);
  const shortCode = deriveShortCode(payloadDigest);

  const pdfBytes = await buildProvincialFarmDossierPdf({
    ...input,
    model,
    generatedAt,
    sealShortCode: shortCode,
    sealDigestHex: payloadDigest,
  });

  const sealRecord = createReportSealRecordWithArtifact(
    canonicalPayload,
    {
      parcelId: prclKey,
      reportType: 'due_diligence_dossier',
      generatedByUserId: options.generatedByUserId,
      expiresAt: options.expiresAt ?? null,
    },
    pdfBytes
  );

  return {
    pdfBytes,
    sealRecord,
    model,
  };
}
