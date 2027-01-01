/**
 * ============================================================
 * FILE: src/services/reports/signagePrescreenDossierSeal.ts
 * PURPOSE:
 *   Server-side / Node-safe builder and cryptographic sealing orchestrator for
 *   Cape Town Outdoor Advertising & DOOH pre-screen dossiers. Renders the A4
 *   vector PDF via buildSignagePrescreenDossierPdf and seals its exact output
 *   bytes via DossierSealService.sealDossier with reportType
 *   'signage_prescreen_dossier'.
 *
 * RESPONSIBILITIES:
 *   - Build canonical CanonicalSealPayload including authenticated tenantId,
 *     real parcel extent, control area, compliance status, and sign format
 *   - Pre-compute deterministic SHA-256 payload digest and CW- short-code
 *   - Render the A4 PDF via buildSignagePrescreenDossierPdf with server seal
 *   - Seal the rendered PDF artefact bytes and persist to ReportSealStore
 *     with transactional quota enforcement via DossierSealService
 *
 * ARCHITECTURE ROLE:
 *   Server/Node report-sealing adapter kept outside browser Vite bundles so
 *   node:crypto in ReportSealEngine never enters client chunks.
 *
 * KEY ELEMENTS:
 *   - SealSignagePrescreenDossierInput
 *   - SealSignagePrescreenDossierOptions
 *   - SealedSignagePrescreenDossierResult
 *   - buildAndSealSignagePrescreenDossier()
 *
 * DEPENDENCIES:
 *   - ../dossierPdfService (buildSignagePrescreenDossierPdf)
 *   - ../planning/SignageControlAreaService (SignageScreeningResult, SignageFormatType)
 *   - ../branding/pdfBrandingAdapter (BrandingResolutionInput, ResolvedPdfBranding)
 *   - ./DossierSealService (dossierSealService, DossierSealQuotaOptions)
 *   - ./ReportSealStore (ReportSealStoreDeps)
 *   - ./types (CanonicalSealPayload, ReportSealRecord)
 *
 * DATA FLOW:
 *   Input:  SealSignagePrescreenDossierInput + SealSignagePrescreenDossierOptions
 *   Output: { pdfBytes, sealRecord } with reportType === 'signage_prescreen_dossier'
 *           and pdfBinarySha256 bound to exact pdfBytes
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for server-side sealing of Outdoor Advertising
 *     and DOOH pre-screen dossiers.
 *
 * AI AGENT NOTES:
 *   - Never statically import this file in React client components; it pulls
 *     node:crypto transitively via ReportSealEngine.
 * ============================================================
 */

import { buildSignagePrescreenDossierPdf } from '../dossierPdfService';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '../branding/types';
import type {
  SignageFormatType,
  SignageScreeningResult,
} from '../planning/SignageControlAreaService';
import {
  dossierSealService,
  type DossierSealQuotaOptions,
} from './DossierSealService';
import type { ReportSealStoreDeps } from './ReportSealStore';
import type { CanonicalSealPayload, ReportSealRecord } from './types';

export interface SealSignagePrescreenDossierInput {
  parcelId: string;
  erfNumber: string;
  allotmentArea: string;
  zoningCode: string;
  extentM2: number;
  coordinates: readonly [number, number]; // EPSG:4326 [lng, lat]
  screening: SignageScreeningResult;
  signFormat?: SignageFormatType;
  generatedAt?: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  notes?: string;
}

export interface SealSignagePrescreenDossierOptions {
  tenantId: string;
  valuationZar?: number;
  monthlyRatesZar?: number;
  generatedByUserId?: string;
  expiresAt?: string | null;
  sealStoreDb?: ReportSealStoreDeps['db'] | null;
  quota?: DossierSealQuotaOptions | null;
}

export interface SealedSignagePrescreenDossierResult {
  pdfBytes: Uint8Array;
  sealRecord: ReportSealRecord;
}

/**
 * Renders an Outdoor Advertising & DOOH pre-screen dossier PDF and
 * cryptographically seals its exact output bytes via the shared
 * DossierSealService two-phase pipeline.
 */
export async function buildAndSealSignagePrescreenDossier(
  input: SealSignagePrescreenDossierInput,
  options: SealSignagePrescreenDossierOptions,
): Promise<SealedSignagePrescreenDossierResult> {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const normalizedZoning = (input.zoningCode || input.screening.zoningCode || '').trim().toUpperCase();

  const canonicalPayload: CanonicalSealPayload = {
    erfNumber: input.erfNumber,
    allotmentArea: input.allotmentArea,
    valuationZar: options.valuationZar ?? 0,
    monthlyRatesZar: options.monthlyRatesZar ?? 0,
    zoningCode: normalizedZoning,
    coordinates: [input.coordinates[0], input.coordinates[1]],
    generatedAt,
    tenantId: options.tenantId,
    signageControlArea: input.screening.controlArea,
    signageComplianceStatus: input.screening.complianceStatus,
    signageFormat: input.signFormat ?? 'rooftop_dooh',
    signageExtentM2: input.extentM2,
  };

  const sealed = await dossierSealService.sealDossier({
    payload: canonicalPayload,
    parcelId: input.parcelId,
    reportType: 'signage_prescreen_dossier',
    generatedByUserId: options.generatedByUserId,
    expiresAt: options.expiresAt ?? null,
    sealStoreDb: options.sealStoreDb ?? null,
    quota: options.quota ?? null,
    renderPdf: async ({ sealId, shortCode }) => {
      const rendered = await buildSignagePrescreenDossierPdf(
        {
          ...input.screening,
          erfNumber: input.erfNumber,
          parcelId: input.parcelId,
          suburb: input.allotmentArea,
          zoningCode: normalizedZoning,
          coordinates: [input.coordinates[0], input.coordinates[1]],
        },
        {
          extentM2: input.extentM2,
          municipalValuationZar: options.valuationZar ?? 0,
          branding: input.branding ?? null,
          notes: input.notes,
          seal: {
            shortCode,
            sha256Digest: sealId,
            tenantId: options.tenantId,
            generatedAt,
          },
        },
      );
      return rendered.pdfBytes;
    },
  });

  return {
    pdfBytes: sealed.pdfBytes,
    sealRecord: sealed.sealRecord,
  };
}
