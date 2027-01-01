/**
 * ============================================================
 * FILE: src/services/reports/filmEventsBriefSeal.ts
 * PURPOSE:
 *   Server-side / Node-safe builder and cryptographic sealing orchestrator for
 *   Cape Town Film & Events Location Permit Scouting Briefs. Renders the A4
 *   vector PDF via buildFilmEventsBriefPdf and seals its exact output bytes
 *   via DossierSealService with reportType 'film_events_scouting_brief'.
 *
 * RESPONSIBILITIES:
 *   - Build canonical CanonicalSealPayload including film/event mode, scale
 *     preset, permit tier, shoot date, and UNKNOWN_COVERAGE layer count
 *   - Compute deterministic SHA-256 payload digest and CW- short-code
 *   - Render the A4 PDF via buildFilmEventsBriefPdf
 *   - Seal the rendered PDF artefact bytes for /verify/:sealId verification
 *
 * ARCHITECTURE ROLE:
 *   Server/Node report-sealing adapter kept outside browser Vite bundles so
 *   node:crypto in ReportSealEngine never enters client chunks.
 *
 * KEY ELEMENTS:
 *   - SealFilmEventsBriefOptions
 *   - SealedFilmEventsBriefResult
 *   - buildAndSealFilmEventsBrief()
 *
 * DEPENDENCIES:
 *   - ./filmEventsBriefPdf (buildFilmEventsBriefPdf, FilmEventsBriefPdfInput)
 *   - ./DossierSealService (dossierSealService, DossierSealQuotaOptions)
 *   - ./ReportSealStore (ReportSealStoreDeps)
 *   - ./types (CanonicalSealPayload, ReportSealRecord)
 *
 * DATA FLOW:
 *   Input:  FilmEventsBriefPdfInput + tenantId / sealStoreDb options
 *   Output: { pdfBytes, sealRecord } with reportType === 'film_events_scouting_brief'
 *           and pdfBinarySha256 bound to exact pdfBytes
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for /film-events-screener sealed PDF briefs.
 *
 * AI AGENT NOTES:
 *   - Never statically import this file in React client components; it pulls
 *     node:crypto transitively via DossierSealService / ReportSealEngine.
 * ============================================================
 */

import {
  buildFilmEventsBriefPdf,
  type FilmEventsBriefPdfInput,
} from './filmEventsBriefPdf';
import {
  dossierSealService,
  type DossierSealQuotaOptions,
} from './DossierSealService';
import type { ReportSealStoreDeps } from './ReportSealStore';
import type { CanonicalSealPayload, ReportSealRecord } from './types';

export interface SealFilmEventsBriefOptions {
  tenantId: string;
  valuationZar?: number;
  monthlyRatesZar?: number;
  generatedByUserId?: string;
  expiresAt?: string | null;
  sealStoreDb?: ReportSealStoreDeps['db'] | null;
  quota?: DossierSealQuotaOptions | null;
}

export interface SealedFilmEventsBriefResult {
  pdfBytes: Uint8Array;
  sealRecord: ReportSealRecord;
}

/**
 * Renders a Cape Town Film & Events Location Permit Scouting Brief PDF and
 * cryptographically seals its exact output bytes via DossierSealService.
 */
export async function buildAndSealFilmEventsBrief(
  input: FilmEventsBriefPdfInput,
  options: SealFilmEventsBriefOptions,
): Promise<SealedFilmEventsBriefResult> {
  const generatedAt = input.generatedAt ?? new Date().toISOString();

  const canonicalPayload: CanonicalSealPayload = {
    erfNumber: input.erfNumber,
    allotmentArea: input.allotmentArea,
    valuationZar: options.valuationZar ?? 0,
    monthlyRatesZar: options.monthlyRatesZar ?? 0,
    zoningCode: input.zoningCode || 'UNVERIFIED',
    coordinates: [input.coordinates[0], input.coordinates[1]],
    generatedAt,
    tenantId: options.tenantId,
    filmEventsMode: input.compliance.mode,
    filmEventsScalePreset: input.compliance.scalePreset,
    filmEventsPermitTier: input.compliance.tierCode,
    filmEventsShootDate: input.shootDateIso,
    filmEventsUnknownCoverageCount: input.compliance.unknownCoverageLayers.length,
  };

  const sealed = await dossierSealService.sealDossier({
    payload: canonicalPayload,
    parcelId: input.parcelId,
    reportType: 'film_events_scouting_brief',
    generatedByUserId: options.generatedByUserId,
    expiresAt: options.expiresAt ?? null,
    sealStoreDb: options.sealStoreDb ?? null,
    quota: options.quota ?? null,
    renderPdf: async ({ sealId, shortCode }) =>
      buildFilmEventsBriefPdf({
        ...input,
        generatedAt,
        sealShortCode: shortCode,
        sealDigestHex: sealId,
      }),
  });

  return {
    pdfBytes: sealed.pdfBytes,
    sealRecord: sealed.sealRecord,
  };
}
