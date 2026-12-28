/**
 * ============================================================
 * FILE: src/utils/pdfFooterAttribution.ts
 * PURPOSE:
 *   Shared helper for formatting non-overridable statutory notices,
 *   mandatory third-party dataset attributions, and optional tenant
 *   branding disclaimers across all CapeWise PDF export pipelines.
 *
 * RESPONSIBILITIES:
 *   - Guarantee statutory disclaimers and active source credits are always
 *     emitted first and can never be suppressed by branding.customDisclaimer
 *   - Append branding.customDisclaimer separately after mandatory lines
 *   - Provide canonical source-ID presets for Street View, cadastral
 *     thumbnails, cartographic map sheets, and dossier map snapshots
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency PDF text composition helper consumed by pdfGenerator.ts,
 *   cartographicPrintService.ts, and dossierPdfService.ts.
 *
 * KEY ELEMENTS:
 *   - NonOverridablePdfFooterInput, NonOverridablePdfFooterResult
 *   - buildNonOverridablePdfFooter
 *   - PDF_STREETVIEW_SOURCES, PDF_CADASTRAL_THUMBNAIL_SOURCES
 *   - PDF_BASEMAP_SNAPSHOT_SOURCES, PDF_DEFAULT_CARTOGRAPHIC_SOURCES
 *
 * DEPENDENCIES:
 *   - @/registry/attributionRegistry (AttributionSourceId, formatAttributionLine)
 *
 * DATA FLOW:
 *   Input: Statutory notice, active AttributionSourceId list, optional customDisclaimer.
 *   Output: Structured non-overridable footer lines ready for pdf-lib layout.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created shared non-overridable PDF footer helper.
 *
 * AI AGENT NOTES:
 *   - Never allow customDisclaimer to replace or truncate statutoryNotice
 *     or attributionLine.
 *   - Keep this module free of pdf-lib runtime imports so lazy-chunk boundaries
 *     remain intact.
 * ============================================================
 */

import {
  formatAttributionLine,
  type AttributionSourceId,
} from '@/registry/attributionRegistry';

export const PDF_STREETVIEW_SOURCES: readonly AttributionSourceId[] = [
  'google_maps',
] as const;

export const PDF_CADASTRAL_THUMBNAIL_SOURCES: readonly AttributionSourceId[] = [
  'osm',
  'carto',
  'csg',
] as const;

export const PDF_BASEMAP_SNAPSHOT_SOURCES: readonly AttributionSourceId[] = [
  'coct',
  'csg',
  'wcg',
  'esri',
  'osm',
  'carto',
  'copernicus',
] as const;

export const PDF_DEFAULT_CARTOGRAPHIC_SOURCES: readonly AttributionSourceId[] = [
  'coct',
  'csg',
  'esri',
  'osm',
  'carto',
] as const;

export interface NonOverridablePdfFooterInput {
  statutoryNotice: string;
  sourceIds: readonly AttributionSourceId[];
  customDisclaimer?: string | null;
  attributionPrefix?: string;
}

export interface NonOverridablePdfFooterResult {
  statutoryNotice: string;
  attributionLine: string;
  customDisclaimer: string | null;
  requiredLines: string[];
  allLines: string[];
}

/**
 * Formats mandatory statutory text and active source attributions as
 * non-overridable lines, and appends any tenant customDisclaimer after them.
 */
export function buildNonOverridablePdfFooter(
  input: NonOverridablePdfFooterInput
): NonOverridablePdfFooterResult {
  const statutoryNotice = input.statutoryNotice.trim();
  const prefix = input.attributionPrefix ?? 'Data & Map Credits: ';
  const formattedSources = formatAttributionLine(input.sourceIds);
  const attributionLine = formattedSources ? `${prefix}${formattedSources}` : '';
  const trimmedCustom = input.customDisclaimer?.trim() ?? '';
  const customDisclaimer = trimmedCustom.length > 0 ? trimmedCustom : null;

  const requiredLines = [statutoryNotice, attributionLine].filter((line) => line.length > 0);
  const allLines = customDisclaimer ? [...requiredLines, customDisclaimer] : [...requiredLines];

  return {
    statutoryNotice,
    attributionLine,
    customDisclaimer,
    requiredLines,
    allLines,
  };
}
