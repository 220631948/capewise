/**
 * ============================================================
 * FILE: src/utils/pdfGenerator.ts
 * PURPOSE:
 *   Generates and downloads an A4 statutory property dossier PDF containing
 *   cadastral identifiers, zoning details, valuation trends, and optional street-view
 *   imagery for a given erf.
 *
 * RESPONSIBILITIES:
 *   - Build the PDF layout with pdf-lib (header, cadastral card, zoning, valuation, imagery)
 *   - Fetch Street View static image first, then cadastral static-thumbnail fallback, then placeholder
 *   - Trigger a browser download of the generated PDF
 *
 * ARCHITECTURE ROLE:
 *   Reporting utility producing statutory-style property reports from parcel data.
 *
 * KEY ELEMENTS:
 *   - PropertyPDFData interface
 *   - generatePropertyPDFReport()
 *   - buildComparisonDossierPdfBytes()
 *   - generateComparisonDossierPDF()
 *
 * DEPENDENCIES:
 *   - pdf-lib (PDFDocument, rgb, StandardFonts)
 *   - getZoningDetails from '@/utils/zoningLookup'
 *   - ComparisonDossier types from '@/services/comparisonDossierService'
 *   - backend endpoints /api/streetview/static and /api/map/static-thumbnail (EPSG:4326 bbox)
 *
 * DATA FLOW:
 *   Input:
 *     PropertyPDFData (erfNumber, suburb, zoningCode, officialValue, lngLat, ...)
 *   Output:
 *     Downloads CapeWise_ERF_<erfNumber>_Property_Report.pdf
 *
 * CHANGE NOTES:
 *   - A4 dimensions 595.28 x 841.89 points.
 *   - 2026-09-14 (Task 3 de-fabrication): no valuation fallback — a missing
 *     officialValue renders "Unknown — insufficient data" and omits the
 *     trajectory block entirely; a supplied value keeps the anchored
 *     trajectory labeled illustrative. resolvePdfValuation /
 *     buildIllustrativeTrajectory are exported pure helpers for tests.
 *   - Image embedding is optional; street-view first, static-thumbnail second, placeholder last.
 *   - 2026-09-22 (CW-PAR-004-ENH): cadastral static-thumbnail fallback when WebGL/street
 *     imagery unavailable; EPSG:4326 bbox derived from lngLat with Null-Island guard.
 *   - 2026-12-28: Migrated buildPropertyPDFReportBytes to shared pdfTextLayout
 *     (sanitizePdfText, truncateText, wrapTextLines) and coordinateGuards
 *     (isValidLngLat, NULL_ISLAND_EPSILON_EXACT), allowing optional/nullable lngLat
 *     so callers never fabricate CBD coordinates.
 *
 * AI AGENT NOTES:
 *   - Imagery chain: JPEG embed, PNG embed, static-thumbnail PNG, then placeholder box.
 *   - Static bbox is EPSG:4326 [lng,lat]; reject [0,0] and out-of-range before fetch.
 *   - NEVER restore a fallback valuation literal here; unknown must stay
 *     rendered as unknown with no invented trajectory series.
 * ============================================================
 */
import { getZoningDetails } from '@/utils/zoningLookup';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import type { ComparisonDossier, ComparisonDossierEntry } from '@/services/comparisonDossierService';
import {
  COCT_DMS_2015_STATUTORY_DISCLAIMER,
  getComparisonExportFilename,
} from '@/services/comparisonDossierService';
import { formatZar } from './formatters';
import { downloadBlob } from './blobDownload';
import {
  buildBrandedFilename,
  embedBrandingLogoInPdf,
  resolveContrastForegroundRgb,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import {
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
  sanitizePdfText as sanitizeEnginePdfText,
  type PdfDrawRecord,
} from '@/services/pdf/pdfDocumentEngine';
import {
  sanitizePdfText,
  type SanitizePdfTextOptions,
} from '@/services/pdf/pdfTextLayout';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_EXACT,
} from '@/utils/coordinateGuards';

export interface PropertyPDFData {
  erfNumber: string;
  suburb: string;
  zoningCode: string;
  officialValue?: number | null;
  lngLat?: [number, number] | null;
  areaSqm?: number | null;
  layerName?: string;
  properties?: Record<string, any>;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  /** Optional telemetry hook receiving PdfDocumentEngine draw records for layout verification. */
  onDrawRecords?: (records: readonly PdfDrawRecord[]) => void;
}

export type PdfValuationState =
  | { kind: 'official'; value: number }
  | { kind: 'unknown' };

/**
 * Resolve the pdf-lib dossier valuation without fallback fabrication:
 * only a finite supplied officialValue counts as official, everything
 * else is unknown.
 */
export function resolvePdfValuation(
  officialValue?: number | null,
): PdfValuationState {
  return typeof officialValue === 'number' && Number.isFinite(officialValue)
    ? { kind: 'official', value: officialValue }
    : { kind: 'unknown' };
}

export interface PdfTrajectoryPoint {
  year: number;
  value: number;
}

/**
 * 6-year illustrative trajectory anchored to a genuine official base value.
 * Call ONLY when resolvePdfValuation yields official — never for unknowns.
 */
export function buildIllustrativeTrajectory(
  baseValueZar: number,
): PdfTrajectoryPoint[] {
  const years = [2020, 2021, 2022, 2023, 2024, 2025];
  return years.map((year, idx) => ({
    year,
    value: Math.round(baseValueZar * Math.pow(1.04, idx - 5)),
  }));
}

export async function buildPropertyPDFReportBytes(
  data: PropertyPDFData
): Promise<{ pdfBytes: Uint8Array; filename: string; branding: ResolvedPdfBranding }> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const resolvedBranding =
    data.branding !== undefined
      ? resolvePdfBranding(data.branding)
      : await fetchActiveTenantBranding();

  const pdfDoc = await PDFDocument.create();
  const safeErfNumber = sanitizeEnginePdfText(data.erfNumber) || 'N/A';
  const safeSuburb = sanitizeEnginePdfText(data.suburb) || 'Cape Town Metro';
  const safeBrandName = sanitizeEnginePdfText(resolvedBranding.displayName) || 'CapeWise';
  const safeBrandUpper =
    sanitizeEnginePdfText(resolvedBranding.displayNameUpper) || safeBrandName.toUpperCase();

  pdfDoc.setTitle(`${safeBrandName} - ERF ${safeErfNumber} Property Report`);
  pdfDoc.setAuthor(safeBrandName);

  const fontHelvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontHelveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular: fontHelvetica,
    fontBold: fontHelveticaBold,
    rgb,
    pageWidth: A4_PAGE_WIDTH,
    pageHeight: A4_PAGE_HEIGHT,
    marginX: 36,
    reservedFooterHeight: 56,
  });

  // Palette derived from resolved tenant branding with WCAG 2.1 AA contrast tokens
  const colorPrimary = rgb(
    resolvedBranding.primaryRgb.r,
    resolvedBranding.primaryRgb.g,
    resolvedBranding.primaryRgb.b
  );
  const colorPrimaryDark = rgb(
    resolvedBranding.primaryDarkRgb.r,
    resolvedBranding.primaryDarkRgb.g,
    resolvedBranding.primaryDarkRgb.b
  );
  const colorHeaderTitle = rgb(
    resolvedBranding.primaryOnColorRgb.r,
    resolvedBranding.primaryOnColorRgb.g,
    resolvedBranding.primaryOnColorRgb.b
  );
  const colorHeaderSubtitle = rgb(
    resolvedBranding.primaryOnColorMutedRgb.r,
    resolvedBranding.primaryOnColorMutedRgb.g,
    resolvedBranding.primaryOnColorMutedRgb.b
  );
  const colorSecondary = rgb(0.12, 0.16, 0.23); // Slate 900
  const colorTextDark = rgb(0.1, 0.1, 0.1);
  const colorTextMuted = rgb(0.4, 0.45, 0.5);
  const colorCardBg = rgb(0.96, 0.97, 0.98);
  const colorBorder = rgb(0.85, 0.88, 0.92);

  // Validate coordinates once using canonical EPSG:4326 + Null-Island guard
  const validLngLat: [number, number] | null =
    Array.isArray(data.lngLat) &&
    data.lngLat.length >= 2 &&
    isValidLngLat(data.lngLat[0], data.lngLat[1], NULL_ISLAND_EPSILON_EXACT)
      ? [data.lngLat[0], data.lngLat[1]]
      : null;

  // 1. Header Bar & Brand Banner
  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 36,
    maxHeight: 36,
  });

  const currentDate = new Date().toLocaleDateString('en-ZA', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  engine.drawHeaderBar({
    backgroundColor: colorPrimary,
    titleColor: colorHeaderTitle,
    subtitleColor: colorHeaderSubtitle,
    title: safeBrandUpper,
    subtitle: 'STATUTORY VALUATION & PROPERTY DOSSIER',
    titleSize: 14,
    subtitleSize: 8,
    minHeight: 64,
    bottomGap: 14,
    logo: embeddedLogo,
    metaLines: [{ text: `Date: ${currentDate}`, bold: true, size: 8.5 }],
  });

  // 2. Erf & Property Title Header
  engine.drawSectionHeading({
    text: `PROPERTY SUMMARY: ERF ${safeErfNumber}`,
    subtitle: `Location: ${safeSuburb}, City of Cape Town Metro`,
    color: colorSecondary,
    subtitleColor: colorTextMuted,
    dividerColor: colorBorder,
    size: 13.5,
    subtitleSize: 9,
    keepWithNextHeight: 60,
    bottomGap: 10,
  });

  // 3. Cadastral Details Panel
  const numericArea =
    data.areaSqm !== null && data.areaSqm !== undefined ? Number(data.areaSqm) : Number.NaN;
  const areaStr = Number.isFinite(numericArea) && numericArea > 0 ? `${numericArea.toFixed(1)} m²` : 'N/A';
  engine.drawKeyValuePanel({
    backgroundColor: colorCardBg,
    borderColor: colorBorder,
    defaultLabelColor: colorPrimaryDark,
    defaultValueColor: colorTextDark,
    leftColumnRatio: 0.5,
    leftItems: [
      { label: '', value: 'CADASTRAL IDENTIFIERS', valueBold: true, valueColor: colorPrimaryDark, size: 8.5 },
      { label: 'ERF Number', value: safeErfNumber, size: 9 },
      { label: 'Suburb / Allotment', value: safeSuburb, size: 9 },
    ],
    rightItems: [
      { label: '', value: 'SPATIAL PARAMETERS', valueBold: true, valueColor: colorPrimaryDark, size: 8.5 },
      { label: 'Extent Area', value: areaStr, size: 9 },
      {
        label: 'WGS84 Lng/Lat',
        value: validLngLat
          ? `${validLngLat[0].toFixed(5)}, ${validLngLat[1].toFixed(5)}`
          : 'Coordinates unavailable',
        size: 8.5,
      },
    ],
    bottomGap: 14,
  });

  // 4. Statutory Zoning Section
  const zoningDetails = getZoningDetails(data.zoningCode);

  engine.drawSectionHeading({
    text: 'STATUTORY ZONING & SCHEME RESTRICTIONS (CoCT DMS)',
    color: colorSecondary,
    dividerColor: colorBorder,
    size: 10.5,
    keepWithNextHeight: 80,
    bottomGap: 8,
  });

  engine.drawKeyValuePanel({
    title: `Zoning Scheme Code: ${zoningDetails.code}`,
    titleColor: colorPrimaryDark,
    titleSize: 10,
    backgroundColor: colorCardBg,
    borderColor: colorBorder,
    defaultLabelColor: colorTextMuted,
    defaultValueColor: colorTextDark,
    leftColumnRatio: 0.52,
    leftItems: [
      { label: 'Zoning Description', value: zoningDetails.name, size: 8.5 },
      { label: 'Category', value: zoningDetails.category, valueColor: colorTextMuted, size: 8.5 },
      { label: 'Max Building Height', value: zoningDetails.maxHeight, size: 8.5 },
      { label: 'Floor Factor (FAR)', value: zoningDetails.far, size: 8.5 },
    ],
    rightItems: [
      { label: 'Max Site Coverage', value: zoningDetails.maxCoverage, size: 8.5 },
      {
        label: 'Setbacks',
        value: `Street ${zoningDetails.setbacks.street} | Side ${zoningDetails.setbacks.side} | Rear ${zoningDetails.setbacks.rear}`,
        valueColor: colorTextMuted,
        size: 8,
      },
    ],
    bottomGap: 14,
  });

  // 5. Valuation Metrics & Trends
  engine.drawSectionHeading({
    text: 'MUNICIPAL VALUATION & HISTORICAL TRENDS',
    color: colorSecondary,
    dividerColor: colorBorder,
    size: 10.5,
    keepWithNextHeight: 80,
    bottomGap: 8,
  });

  const valuation = resolvePdfValuation(data.officialValue);
  const formattedVal =
    valuation.kind === 'official'
      ? sanitizePdfText(formatZar(valuation.value))
      : sanitizePdfText('Unknown — insufficient data');

  if (valuation.kind === 'official') {
    engine.drawKeyValuePanel({
      title: `Current Official Base Valuation: ${formattedVal}`,
      titleColor: colorPrimaryDark,
      titleSize: 10,
      backgroundColor: colorCardBg,
      borderColor: colorBorder,
      defaultLabelColor: colorTextMuted,
      defaultValueColor: colorTextDark,
      leftItems: [
        {
          label: '',
          value: '6-Year Estimated Valuation Trajectory (illustrative):',
          valueBold: true,
          size: 8.5,
        },
        {
          label: '',
          value: 'Trajectory illustrative only; base value from supplied official record.',
          valueColor: colorTextMuted,
          size: 7.5,
        },
      ],
      bottomGap: 8,
    });

    const trajectory = buildIllustrativeTrajectory(valuation.value);
    engine.drawMetricGrid({
      columns: 6,
      items: trajectory.map((point) => ({
        label: `${point.year}`,
        value: formatZar(point.value),
      })),
      backgroundColor: colorCardBg,
      borderColor: colorBorder,
      labelColor: colorTextMuted,
      valueColor: colorTextDark,
      labelSize: 7,
      valueSize: 7.5,
      minRowHeight: 32,
      gapX: 6,
      bottomGap: 14,
    });
  } else {
    engine.drawKeyValuePanel({
      title: `Current Official Base Valuation: ${formattedVal}`,
      titleColor: colorPrimaryDark,
      titleSize: 10,
      backgroundColor: colorCardBg,
      borderColor: colorBorder,
      defaultLabelColor: colorTextMuted,
      defaultValueColor: colorTextMuted,
      leftItems: [
        {
          label: '',
          value: 'Official valuation: Unknown — insufficient data. No trajectory available.',
          valueColor: colorTextMuted,
          size: 8.5,
        },
      ],
      bottomGap: 14,
    });
  }

  // 6. Associated Ground View Imagery Section
  engine.drawSectionHeading({
    text: 'ASSOCIATED GROUND-LEVEL EYE VIEW & FRONTAGE',
    color: colorSecondary,
    dividerColor: colorBorder,
    size: 10.5,
    keepWithNextHeight: 150,
    bottomGap: 8,
  });

  // Imagery chain: Street View static first, cadastral static-thumbnail second.
  // Null-Island guardrail: reject missing, [0,0], and out-of-range EPSG:4326 before fetch.
  let embeddedImage: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  let staticOverviewUsed = false;

  async function tryEmbedImageBytes(imageBytes: ArrayBuffer) {
    try {
      return await pdfDoc.embedJpg(imageBytes);
    } catch {
      try {
        return await pdfDoc.embedPng(imageBytes);
      } catch {
        return null;
      }
    }
  }

  if (validLngLat) {
    const [lng, lat] = validLngLat;
    try {
      const staticUrl = `${window.location.origin}/api/streetview/static?lat=${lat}&lng=${lng}&size=600x300`;
      const imageRes = await fetchWithAuthRetry(staticUrl);
      if (imageRes.ok) {
        embeddedImage = await tryEmbedImageBytes(await imageRes.arrayBuffer());
      }
    } catch {
      embeddedImage = null;
    }

    if (!embeddedImage) {
      try {
        const dLng = 0.005;
        const dLat = 0.0035;
        const bbox = `${lng - dLng},${lat - dLat},${lng + dLng},${lat + dLat}`;
        const thumbUrl =
          `${window.location.origin}/api/map/static-thumbnail` +
          `?bbox=${encodeURIComponent(bbox)}&width=600&height=300&label=${encodeURIComponent(`ERF ${safeErfNumber}`)}`;
        const thumbRes = await fetch(thumbUrl);
        if (thumbRes.ok) {
          embeddedImage = await tryEmbedImageBytes(await thumbRes.arrayBuffer());
          staticOverviewUsed = Boolean(embeddedImage);
        }
      } catch {
        embeddedImage = null;
      }
    }
  }

  engine.drawMapFrame({
    height: 136,
    embeddedImage,
    fallbackTitle: 'GROUND-LEVEL PARCEL FRONTAGE PANORAMA',
    fallbackPrimaryLabel: `ERF ${safeErfNumber}`,
    fallbackSecondaryLabel: validLngLat
      ? `Lat ${validLngLat[1].toFixed(6)}°, Lng ${validLngLat[0].toFixed(6)}°`
      : 'Coordinates unavailable',
    backgroundColor: rgb(0.92, 0.94, 0.96),
    borderColor: colorBorder,
    parcelFillColor: rgb(0.96, 0.98, 1),
    parcelBorderColor: colorPrimary,
    titleColor: colorPrimaryDark,
    primaryLabelColor: colorSecondary,
    secondaryLabelColor: colorTextMuted,
    compassColor: colorPrimaryDark,
    bottomGap: staticOverviewUsed ? 4 : 12,
  });

  if (staticOverviewUsed) {
    engine.drawParagraphs({
      text: 'Static cadastral overview (WebGL/street imagery unavailable)',
      color: colorTextMuted,
      size: 7.5,
      bottomGap: 10,
    });
  }

  // 7. Standardized Footer & Dynamic Multi-Line Custom Disclaimer
  engine.finalizeFooters({
    dividerColor: colorBorder,
    noticeText: `${safeBrandName} — City of Cape Town Statutory Property Record`,
    noticeColor: colorTextMuted,
    verificationText: `ERF ${safeErfNumber} | ${safeSuburb}`,
    verificationColor: colorPrimaryDark,
    pageNumberColor: colorTextMuted,
    noticeSize: 7,
    verificationSize: 6.8,
    customDisclaimer: resolvedBranding.customDisclaimer,
    disclaimerColor: colorTextMuted,
    disclaimerSize: 6.5,
    disclaimerMaxLines: 3,
  });

  data.onDrawRecords?.(engine.getDrawRecords());

  const pdfBytes = await pdfDoc.save();
  const filename = buildBrandedFilename(
    resolvedBranding,
    `ERF_${safeErfNumber}_Property_Report.pdf`,
    { defaultFilename: `CapeWise_ERF_${safeErfNumber}_Property_Report.pdf` }
  );
  return { pdfBytes, filename, branding: resolvedBranding };
}

export async function generatePropertyPDFReport(data: PropertyPDFData): Promise<void> {
  const { pdfBytes, filename } = await buildPropertyPDFReportBytes(data);
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  downloadBlob(blob, filename);
}

// ---------------------------------------------------------------------------
// Multi-Parcel Comparison Underwriting Dossier PDF (A4 Landscape, max 4 parcels)
// ---------------------------------------------------------------------------

const COMPARISON_DOSSIER_SANITIZE_OPTIONS: SanitizePdfTextOptions = {
  bulletReplacement: '*',
  replaceSuperscriptTwo: true,
  asciiOnly: true,
};

function sanitizeComparisonCell(text: string): string {
  return sanitizePdfText(text, COMPARISON_DOSSIER_SANITIZE_OPTIONS) || 'Not available';
}

function formatDossierDevelopmentControls(entry: ComparisonDossierEntry): string {
  const rules = entry.dmsRules;
  if (!rules) return 'Not available';
  const parts: string[] = [];
  if (rules.maxFloorFactor !== null) parts.push(`FAR ${rules.maxFloorFactor}`);
  if (rules.maxCoveragePct !== null) parts.push(`Cov ${rules.maxCoveragePct}%`);
  if (rules.maxHeightM !== null) parts.push(`H ${rules.maxHeightM}m`);
  return parts.length > 0 ? parts.join(' | ') : 'Not specified in DMS schedule';
}

/**
 * Builds a multi-parcel A4 landscape underwriting dossier PDF as raw bytes.
 * Bounded to the first 4 parcels in `dossier.entries`.
 */
export async function buildComparisonDossierPdfBytes(
  dossier: ComparisonDossier,
  options?: { onDrawRecords?: (records: readonly PdfDrawRecord[]) => void }
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // A4 Landscape: 841.89 x 595.28 pt
  const pageWidth = A4_PAGE_HEIGHT;
  const pageHeight = A4_PAGE_WIDTH;
  const margin = 32;

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular,
    fontBold,
    rgb,
    pageWidth,
    pageHeight,
    marginX: margin,
    reservedFooterHeight: 54,
    continuationTopMargin: 36,
  });

  const colorBrand = rgb(0.055, 0.596, 0.851); // CapeWise primary-500 (#0e98d9)
  const headerBgRaw = { r: 0.08, g: 0.14, b: 0.22 };
  const colorHeaderBg = rgb(headerBgRaw.r, headerBgRaw.g, headerBgRaw.b);
  const headerContrast = resolveContrastForegroundRgb(headerBgRaw);
  const colorHeaderTitle = rgb(headerContrast.primary.r, headerContrast.primary.g, headerContrast.primary.b);
  const colorHeaderSub = rgb(headerContrast.muted.r, headerContrast.muted.g, headerContrast.muted.b);
  const colorTextDark = rgb(0.1, 0.12, 0.15);
  const colorTextMuted = rgb(0.4, 0.44, 0.5);
  const colorRowBg = rgb(1, 1, 1);
  const colorRowAlt = rgb(0.96, 0.97, 0.99);
  const colorBorder = rgb(0.84, 0.87, 0.91);
  const colorNoticeBg = rgb(0.95, 0.97, 1.0);

  const entries = dossier.entries.slice(0, 4);
  const scoreById = new Map(dossier.scores.map((s) => [s.id, s]));

  // Header Bar
  engine.drawHeaderBar({
    backgroundColor: colorHeaderBg,
    titleColor: colorHeaderTitle,
    subtitleColor: colorHeaderSub,
    title: 'CAPEWISE GIS - MULTI-PARCEL UNDERWRITING DOSSIER',
    subtitle: sanitizeComparisonCell(
      `Comparing ${entries.length} parcel${entries.length === 1 ? '' : 's'} | Weights: Extent ${dossier.weights.extent}, Affordability ${dossier.weights.affordability}, Evidence ${dossier.weights.evidence}`
    ),
    titleSize: 13,
    subtitleSize: 8.5,
    minHeight: 54,
    bottomGap: 14,
    accentStripColor: colorBrand,
    accentStripHeight: 3,
    metaLines: [
      {
        text: sanitizeComparisonCell(
          `Generated: ${dossier.generatedAt.slice(0, 19).replace('T', ' ')} UTC | Schema v${dossier.schemaVersion}`
        ),
        bold: false,
        size: 7.5,
      },
    ],
  });

  // 1. Scenario Ranking Summary
  engine.drawSectionHeading({
    text: '1. SCENARIO WEIGHTING & RANKING SUMMARY',
    color: colorHeaderBg,
    dividerColor: colorBorder,
    size: 10,
    keepWithNextHeight: 40,
    bottomGap: 8,
  });

  if (dossier.scores.length > 0) {
    engine.drawAlertBanner({
      body: dossier.scores.map((s) =>
        sanitizeComparisonCell(
          `#${s.rank} ${s.label} - Total: ${s.total !== null ? `${s.total}/100` : 'Insufficient data'} (Extent: ${s.extent ?? 'N/A'}, Affordability: ${s.affordability ?? 'N/A'}, Evidence: ${s.evidence ?? 'N/A'}${s.missing.length > 0 ? `, Missing: ${s.missing.join(', ')}` : ''})`
        )
      ),
      backgroundColor: colorRowAlt,
      borderColor: colorBorder,
      titleColor: colorHeaderBg,
      bodyColor: colorTextDark,
      bodySize: 8,
      paddingX: 10,
      paddingY: 7,
      bottomGap: 12,
    });
  } else {
    engine.drawAlertBanner({
      body: 'Add at least 2 parcels with extent or valuation data to produce a deterministic ranking.',
      backgroundColor: colorRowAlt,
      borderColor: colorBorder,
      titleColor: colorHeaderBg,
      bodyColor: colorTextMuted,
      bodySize: 8.5,
      paddingX: 10,
      paddingY: 8,
      bottomGap: 12,
    });
  }

  // 2. Side-by-Side Parcel Attribute Matrix
  engine.drawSectionHeading({
    text: '2. SIDE-BY-SIDE PARCEL ATTRIBUTE & DMS 2015 MATRIX',
    color: colorHeaderBg,
    dividerColor: colorBorder,
    size: 10,
    keepWithNextHeight: 48,
    bottomGap: 8,
  });

  const labelColWidth = 135;
  const colCount = Math.max(1, entries.length);
  const dataColWidth = (engine.contentWidth - labelColWidth) / colCount;

  const tableColumns = [
    { header: 'ATTRIBUTE', width: labelColWidth },
    ...(entries.length > 0
      ? entries.map((entry) => {
          const score = scoreById.get(entry.id);
          const colTitle = `${score ? `#${score.rank} ` : ''}${entry.title}`;
          return {
            header: sanitizeComparisonCell(colTitle),
            width: dataColWidth,
          };
        })
      : [{ header: 'NO PARCELS', width: dataColWidth }]),
  ];

  const matrixRows: Array<{ label: string; getValue: (e: ComparisonDossierEntry) => string }> = [
    { label: 'Erf Number', getValue: (e) => e.erfNumber ?? 'Not available' },
    {
      label: 'Address / Suburb',
      getValue: (e) => [e.address, e.suburb || e.allotmentArea].filter(Boolean).join(', ') || 'Not available',
    },
    {
      label: 'Extent (m2)',
      getValue: (e) => (e.extentM2 !== null ? `${Math.round(e.extentM2).toLocaleString('en-ZA')} m2` : 'Not available'),
    },
    {
      label: 'Official Valuation',
      getValue: (e) => (e.valuationZar !== null ? formatZar(e.valuationZar) : 'Not available'),
    },
    {
      label: 'Monthly Rates (CoCT)',
      getValue: (e) => (e.monthlyRatesZar !== null ? `${formatZar(e.monthlyRatesZar)} / mo` : 'Not available'),
    },
    {
      label: 'Total Utility + Rates',
      getValue: (e) =>
        e.totalMonthlyUtilityEstimateZar !== null
          ? `${formatZar(e.totalMonthlyUtilityEstimateZar)} / mo`
          : 'Not available',
    },
    {
      label: 'Base Zone & Category',
      getValue: (e) =>
        [e.zoningCode, e.zoningCategory].filter(Boolean).join(' - ') || e.zoningName || 'Not available',
    },
    {
      label: 'DMS 2015 Primary Uses',
      getValue: (e) =>
        e.dmsRules && e.dmsRules.primaryUses.length > 0
          ? e.dmsRules.primaryUses.slice(0, 5).join(', ')
          : 'Not available',
    },
    {
      label: 'DMS 2015 Consent Uses',
      getValue: (e) =>
        e.dmsRules && e.dmsRules.consentUses.length > 0
          ? e.dmsRules.consentUses.slice(0, 5).join(', ')
          : 'None listed',
    },
    {
      label: 'Development Controls',
      getValue: formatDossierDevelopmentControls,
    },
    {
      label: 'Coordinates (EPSG:4326)',
      getValue: (e) =>
        e.center ? `[${e.center.lng.toFixed(5)}, ${e.center.lat.toFixed(5)}]` : 'Not available',
    },
    {
      label: 'Source & Verification',
      getValue: (e) =>
        `${e.provenance.sourceName} (${e.provenance.verificationStatus}) @ ${e.provenance.retrievedAt.slice(0, 10)}`,
    },
  ];

  engine.drawWrappedTable({
    columns: tableColumns,
    rows: matrixRows.map((row) => ({
      cells: [
        { text: sanitizeComparisonCell(row.label), bold: true },
        ...(entries.length > 0
          ? entries.map((e) => {
              const val = sanitizeComparisonCell(row.getValue(e));
              return { text: val, muted: val === 'Not available' };
            })
          : [{ text: 'Not available', muted: true }]),
      ],
    })),
    headerBg: colorHeaderBg,
    headerTextColor: colorHeaderTitle,
    borderColor: colorBorder,
    rowBg: colorRowBg,
    altRowBg: colorRowAlt,
    textColor: colorTextDark,
    mutedColor: colorTextMuted,
    fontSize: 7.5,
    headerFontSize: 7.5,
    cellPaddingX: 6,
    cellPaddingY: 4,
    lineHeight: 9.5,
    headerHeight: 22,
    uppercaseHeaders: false,
    bottomGap: 10,
  });

  // Statutory Notice box
  const noticeText = sanitizeComparisonCell(
    dossier.statutoryDisclaimer || COCT_DMS_2015_STATUTORY_DISCLAIMER
  );
  engine.drawAlertBanner({
    title: 'STATUTORY NOTICE (CoCT DMS 2015)',
    body: noticeText,
    backgroundColor: colorNoticeBg,
    borderColor: colorBrand,
    titleColor: colorHeaderBg,
    bodyColor: colorTextDark,
    titleSize: 7.5,
    bodySize: 7,
    paddingX: 8,
    paddingY: 6,
    bottomGap: 8,
  });

  const provenanceSources = Array.from(
    new Set(entries.map((e) => `${e.provenance.sourceName} (${e.provenance.verificationStatus})`))
  ).join('; ');

  engine.finalizeFooters({
    dividerColor: colorBorder,
    noticeText: sanitizeComparisonCell(
      `Sources: ${provenanceSources || 'City of Cape Town Open Data'} | CoCT DMS 2015 Indicative Schedule`
    ),
    noticeColor: colorTextMuted,
    verificationText: 'CapeWise Multi-Parcel Underwriting Dossier',
    verificationColor: colorHeaderBg,
    pageNumberColor: colorTextMuted,
    noticeSize: 7,
    verificationSize: 7,
  });

  options?.onDrawRecords?.(engine.getDrawRecords());

  return pdfDoc.save();
}

/**
 * Generates and downloads a multi-parcel PDF underwriting dossier.
 */
export async function generateComparisonDossierPDF(
  dossier: ComparisonDossier
): Promise<string> {
  const pdfBytes = await buildComparisonDossierPdfBytes(dossier);
  const filename = getComparisonExportFilename('pdf', dossier.generatedAt.slice(0, 10));
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  downloadBlob(blob, filename);
  return filename;
}
