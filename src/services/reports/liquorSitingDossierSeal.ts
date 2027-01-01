/**
 * ============================================================
 * FILE: src/services/reports/liquorSitingDossierSeal.ts
 * PURPOSE:
 *   Server-side / Node-safe builder and cryptographic sealing orchestrator for
 *   Western Cape Liquor Act (WCLA) public-interest siting dossiers. Renders the
 *   A4 vector PDF via buildLiquorSitingDossierPdf and seals its exact output
 *   bytes via ReportSealEngine.createReportSealRecordWithArtifact with
 *   reportType 'liquor_siting_dossier'.
 *
 * RESPONSIBILITIES:
 *   - Build canonical CanonicalSealPayload including liquor licence category,
 *     500m sensitive-site count, and screening completeness status
 *   - Compute deterministic SHA-256 payload digest and CW- short-code
 *   - Render the A4 PDF via buildLiquorSitingDossierPdf
 *   - Seal the rendered PDF artefact bytes via createReportSealRecordWithArtifact
 *
 * ARCHITECTURE ROLE:
 *   Server/Node report-sealing adapter kept outside browser Vite bundles so
 *   node:crypto in ReportSealEngine never enters client chunks.
 *
 * KEY ELEMENTS:
 *   - SealLiquorSitingDossierOptions
 *   - SealedLiquorSitingDossierResult
 *   - buildAndSealLiquorSitingDossier()
 *
 * DEPENDENCIES:
 *   - ./liquorSitingDossierPdf (buildLiquorSitingDossierPdf, LiquorSitingDossierPdfInput)
 *   - ./ReportSealEngine (computeCanonicalPayloadDigest, createReportSealRecordWithArtifact, deriveShortCode)
 *   - ./types (CanonicalSealPayload, ReportSealRecord)
 *
 * DATA FLOW:
 *   Input:  LiquorSitingDossierPdfInput + tenantId / valuationZar / monthlyRatesZar
 *   Output: { pdfBytes, sealRecord } with reportType === 'liquor_siting_dossier'
 *           and pdfBinarySha256 bound to exact pdfBytes
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for Western Cape liquor licensing siting workbench.
 *
 * AI AGENT NOTES:
 *   - Never statically import this file in React client components; it pulls
 *     node:crypto transitively via ReportSealEngine.
 * ============================================================
 */

import {
  buildLiquorSitingDossierPdf,
  type LiquorSitingDossierPdfInput,
} from './liquorSitingDossierPdf';
import {
  dossierSealService,
  type DossierSealQuotaOptions,
} from './DossierSealService';
import type { ReportSealStoreDeps } from './ReportSealStore';
import type { CanonicalSealPayload, ReportSealRecord } from './types';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '../branding/types';

export interface SealLiquorSitingDossierOptions {
  tenantId: string;
  valuationZar?: number;
  monthlyRatesZar?: number;
  generatedByUserId?: string;
  expiresAt?: string | null;
  sealStoreDb?: ReportSealStoreDeps['db'] | null;
  quota?: DossierSealQuotaOptions | null;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
}

export interface SealedLiquorSitingDossierResult {
  pdfBytes: Uint8Array;
  sealRecord: ReportSealRecord;
}

/**
 * Renders a WCLA public-interest liquor siting dossier PDF and cryptographically
 * seals its exact output bytes via the shared DossierSealService two-phase pipeline.
 */
export async function buildAndSealLiquorSitingDossier(
  input: LiquorSitingDossierPdfInput,
  options: SealLiquorSitingDossierOptions,
): Promise<SealedLiquorSitingDossierResult> {
  const generatedAt = input.generatedAt ?? new Date().toISOString();

  const canonicalPayload: CanonicalSealPayload = {
    erfNumber: input.erfNumber,
    allotmentArea: input.allotmentArea,
    valuationZar: options.valuationZar ?? 0,
    monthlyRatesZar: options.monthlyRatesZar ?? 0,
    zoningCode: input.compliance.normalizedZoneCode ?? input.zoningCode,
    coordinates: [input.coordinates[0], input.coordinates[1]],
    generatedAt,
    tenantId: options.tenantId,
    liquorLicenceCategory: `${input.compliance.licenceType}:${input.compliance.venueSubtype}`,
    liquorSensitiveSiteCount500m: input.sensitiveScreening?.summaryCounts.total ?? 0,
    liquorScreeningCompleteness: input.sensitiveScreening?.completenessStatus ?? 'UNVERIFIED',
  };

  const sealed = await dossierSealService.sealDossier({
    payload: canonicalPayload,
    parcelId: input.parcelId,
    reportType: 'liquor_siting_dossier',
    generatedByUserId: options.generatedByUserId,
    expiresAt: options.expiresAt ?? null,
    sealStoreDb: options.sealStoreDb ?? null,
    quota: options.quota ?? null,
    renderPdf: async ({ sealId, shortCode }) =>
      buildLiquorSitingDossierPdf({
        ...input,
        generatedAt,
        sealShortCode: shortCode,
        sealDigestHex: sealId,
        branding: options.branding ?? input.branding,
      }),
  });

  return {
    pdfBytes: sealed.pdfBytes,
    sealRecord: sealed.sealRecord,
  };
}
