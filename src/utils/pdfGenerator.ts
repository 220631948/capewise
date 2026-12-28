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
 *   - 2026-12-28: Added centralized attribution credits for Street View (Google
 *     Maps) and cadastral static-thumbnail embeds (OSM, CARTO, CSG) plus a
 *     non-overridable statutory footer that appends tenant customDisclaimer.
 *   - A4 dimensions 595.28 x 841.89 points.
 *   - 2026-09-14 (Task 3 de-fabrication): no valuation fallback — a missing
 *     officialValue renders "Unknown — insufficient data" and omits the
 *     trajectory block entirely; a supplied value keeps the anchored
 *     trajectory labeled illustrative. resolvePdfValuation /
 *     buildIllustrativeTrajectory are exported pure helpers for tests.
 *   - Image embedding is optional; street-view first, static-thumbnail second, placeholder last.
 *   - 2026-09-22 (CW-PAR-004-ENH): cadastral static-thumbnail fallback when WebGL/street
 *     imagery unavailable; EPSG:4326 bbox derived from lngLat with Null-Island guard.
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
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';
import {
  formatAttributionLine,
  type AttributionSourceId,
} from '@/registry/attributionRegistry';
import {
  buildNonOverridablePdfFooter,
  PDF_CADASTRAL_THUMBNAIL_SOURCES,
  PDF_STREETVIEW_SOURCES,
} from '@/utils/pdfFooterAttribution';

export interface PropertyPDFData {
  erfNumber: string;
  suburb: string;
  zoningCode: string;
  officialValue?: number | null;
  lngLat: [number, number];
  areaSqm?: number | null;
  layerName?: string;
  properties?: Record<string, any>;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  fetchImpl?: typeof fetch;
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
  pdfDoc.setTitle(`${resolvedBranding.displayName} - ERF ${data.erfNumber} Property Report`);
  pdfDoc.setAuthor(resolvedBranding.displayName);

  const page = pdfDoc.addPage([595.28, 841.89]); // A4 dimensions in points (72 dpi)
  const { width, height } = page.getSize();

  // Load standard fonts
  const fontHelvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontHelveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontCourier = await pdfDoc.embedFont(StandardFonts.Courier);

  // Palette definition derived from resolved tenant branding
  const colorPrimary = rgb(
    resolvedBranding.primaryRgb.r,
    resolvedBranding.primaryRgb.g,
    resolvedBranding.primaryRgb.b
  );
  const colorSecondary = rgb(0.12, 0.16, 0.23); // Slate 900
  const colorTextDark = rgb(0.1, 0.1, 0.1);
  const colorTextMuted = rgb(0.4, 0.45, 0.5);
  const colorCardBg = rgb(0.96, 0.97, 0.98);
  const colorBorder = rgb(0.85, 0.88, 0.92);

  const margin = 40;
  let cursorY = height - margin;

  // 1. Header Bar & Brand Banner
  page.drawRectangle({
    x: 0,
    y: height - 60,
    width: width,
    height: 60,
    color: colorPrimary,
  });

  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 36,
    maxHeight: 36,
  });
  let headerTextX = margin;
  if (embeddedLogo) {
    page.drawImage(embeddedLogo.image, {
      x: margin,
      y: height - 30 - embeddedLogo.height / 2,
      width: embeddedLogo.width,
      height: embeddedLogo.height,
    });
    headerTextX = margin + embeddedLogo.width + 12;
  }

  page.drawText(resolvedBranding.displayNameUpper, {
    x: headerTextX,
    y: height - 35,
    size: 14,
    font: fontHelveticaBold,
    color: rgb(1, 1, 1),
  });

  page.drawText('STATUTORY VALUATION & PROPERTY DOSSIER', {
    x: headerTextX,
    y: height - 50,
    size: 8,
    font: fontHelvetica,
    color: rgb(0.88, 0.95, 1),
  });

  const currentDate = new Date().toLocaleDateString('en-ZA', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  page.drawText(`Date: ${currentDate}`, {
    x: width - margin - 120,
    y: height - 42,
    size: 9,
    font: fontCourier,
    color: rgb(1, 1, 1),
  });

  cursorY = height - 80;

  // 2. Erf & Property Title Header
  page.drawText(`PROPERTY SUMMARY: ERF ${data.erfNumber}`, {
    x: margin,
    y: cursorY,
    size: 16,
    font: fontHelveticaBold,
    color: colorSecondary,
  });

  page.drawText(`Location: ${data.suburb}, City of Cape Town Metro`, {
    x: margin,
    y: cursorY - 16,
    size: 10,
    font: fontHelvetica,
    color: colorTextMuted,
  });

  cursorY -= 40;

  // 3. Cadastral Details Table / Card
  page.drawRectangle({
    x: margin,
    y: cursorY - 70,
    width: width - (margin * 2),
    height: 70,
    color: colorCardBg,
    borderColor: colorBorder,
    borderWidth: 1,
  });

  const col1X = margin + 15;
  const col2X = margin + 280;

  page.drawText('CADASTRAL IDENTIFIERS', {
    x: col1X,
    y: cursorY - 18,
    size: 9,
    font: fontHelveticaBold,
    color: colorPrimary,
  });

  page.drawText(`ERF Number: ${data.erfNumber}`, {
    x: col1X,
    y: cursorY - 35,
    size: 10,
    font: fontHelvetica,
    color: colorTextDark,
  });

  page.drawText(`Suburb / Allotment: ${data.suburb}`, {
    x: col1X,
    y: cursorY - 52,
    size: 10,
    font: fontHelvetica,
    color: colorTextDark,
  });

  page.drawText('SPATIAL PARAMETERS', {
    x: col2X,
    y: cursorY - 18,
    size: 9,
    font: fontHelveticaBold,
    color: colorPrimary,
  });

  const areaStr = data.areaSqm ? `${Number(data.areaSqm).toFixed(1)} m²` : 'N/A';
  page.drawText(`Extent Area: ${areaStr}`, {
    x: col2X,
    y: cursorY - 35,
    size: 10,
    font: fontHelvetica,
    color: colorTextDark,
  });

  page.drawText(`WGS84 Lng/Lat: ${data.lngLat[0].toFixed(5)}, ${data.lngLat[1].toFixed(5)}`, {
    x: col2X,
    y: cursorY - 52,
    size: 9,
    font: fontCourier,
    color: colorTextDark,
  });

  cursorY -= 90;

  // 4. Statutory Zoning Section
  const zoningDetails = getZoningDetails(data.zoningCode);

  page.drawText('STATUTORY ZONING & SCHEME RESTRICTIONS (CoCT DMS)', {
    x: margin,
    y: cursorY,
    size: 12,
    font: fontHelveticaBold,
    color: colorSecondary,
  });

  cursorY -= 15;

  page.drawRectangle({
    x: margin,
    y: cursorY - 110,
    width: width - (margin * 2),
    height: 110,
    color: colorCardBg,
    borderColor: colorBorder,
    borderWidth: 1,
  });

  page.drawText(`Zoning Scheme Code: ${zoningDetails.code}`, {
    x: col1X,
    y: cursorY - 18,
    size: 10,
    font: fontHelveticaBold,
    color: colorPrimary,
  });

  page.drawText(`Zoning Description: ${zoningDetails.name}`, {
    x: col1X,
    y: cursorY - 33,
    size: 9,
    font: fontHelvetica,
    color: colorTextDark,
  });

  page.drawText(`Category: ${zoningDetails.category}`, {
    x: col1X,
    y: cursorY - 48,
    size: 9,
    font: fontHelvetica,
    color: colorTextMuted,
  });

  // Grid of parameters
  page.drawText(`Max Building Height: ${zoningDetails.maxHeight}`, {
    x: col1X,
    y: cursorY - 68,
    size: 9,
    font: fontHelvetica,
    color: colorTextDark,
  });

  page.drawText(`Floor Factor (FAR): ${zoningDetails.far}`, {
    x: col1X,
    y: cursorY - 83,
    size: 9,
    font: fontHelvetica,
    color: colorTextDark,
  });

  page.drawText(`Max Site Coverage: ${zoningDetails.maxCoverage}`, {
    x: col2X,
    y: cursorY - 68,
    size: 9,
    font: fontHelvetica,
    color: colorTextDark,
  });

  page.drawText(`Setbacks: Street ${zoningDetails.setbacks.street} | Side ${zoningDetails.setbacks.side} | Rear ${zoningDetails.setbacks.rear}`, {
    x: col1X,
    y: cursorY - 98,
    size: 8.5,
    font: fontHelvetica,
    color: colorTextMuted,
  });

  cursorY -= 130;

  // 5. Valuation Metrics & Trends
  page.drawText('MUNICIPAL VALUATION & HISTORICAL TRENDS', {
    x: margin,
    y: cursorY,
    size: 12,
    font: fontHelveticaBold,
    color: colorSecondary,
  });

  cursorY -= 15;

  const valuation = resolvePdfValuation(data.officialValue);
  const formattedVal =
    valuation.kind === 'official'
      ? formatZar(valuation.value)
      : 'Unknown — insufficient data';

  page.drawRectangle({
    x: margin,
    y: cursorY - 100,
    width: width - (margin * 2),
    height: 100,
    color: colorCardBg,
    borderColor: colorBorder,
    borderWidth: 1,
  });

  page.drawText(`Current Official Base Valuation: ${formattedVal}`, {
    x: col1X,
    y: cursorY - 20,
    size: 11,
    font: fontHelveticaBold,
    color: colorPrimary,
  });

  if (valuation.kind === 'official') {
    page.drawText('6-Year Estimated Valuation Trajectory (illustrative):', {
      x: col1X,
      y: cursorY - 38,
      size: 9,
      font: fontHelveticaBold,
      color: colorTextDark,
    });

    const trajectory = buildIllustrativeTrajectory(valuation.value);
    trajectory.forEach((point, idx) => {
      const valStr = formatZar(point.value);
      const yrX = col1X + (idx * 80);
      page.drawText(`${point.year}:`, { x: yrX, y: cursorY - 55, size: 8, font: fontHelveticaBold, color: colorTextMuted });
      page.drawText(valStr, { x: yrX, y: cursorY - 68, size: 7.5, font: fontCourier, color: colorTextDark });
    });

    page.drawText('Trajectory illustrative only; base value from supplied official record.', {
      x: col1X,
      y: cursorY - 90,
      size: 7.5,
      font: fontHelvetica,
      color: colorTextMuted,
    });
  } else {
    page.drawText('Official valuation: Unknown — insufficient data. No trajectory available.', {
      x: col1X,
      y: cursorY - 38,
      size: 9,
      font: fontHelvetica,
      color: colorTextMuted,
    });
  }

  cursorY -= 120;

  // 6. Associated Ground View Imagery Section
  page.drawText('ASSOCIATED GROUND-LEVEL EYE VIEW & FRONTAGE', {
    x: margin,
    y: cursorY,
    size: 12,
    font: fontHelveticaBold,
    color: colorSecondary,
  });

  cursorY -= 15;

  const imgBoxWidth = width - (margin * 2);
  const imgBoxHeight = 150;

  // Imagery chain: Street View static first, cadastral static-thumbnail second.
  // Null-Island guardrail: reject [0,0] and out-of-range EPSG:4326 before fetch.
  let imageEmbedded = false;
  let streetViewUsed = false;
  let staticOverviewUsed = false;
  const [lng, lat] = data.lngLat;
  const coordsValid =
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    !(lng === 0 && lat === 0) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90;
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost';

  async function embedImageBytes(imageBytes: ArrayBuffer): Promise<boolean> {
    let embeddedImage;
    try {
      embeddedImage = await pdfDoc.embedJpg(imageBytes);
    } catch {
      try {
        embeddedImage = await pdfDoc.embedPng(imageBytes);
      } catch {
        return false;
      }
    }
    if (!embeddedImage) return false;
    page.drawImage(embeddedImage, {
      x: margin,
      y: cursorY - imgBoxHeight,
      width: imgBoxWidth,
      height: imgBoxHeight,
    });
    return true;
  }

  if (coordsValid) {
    try {
      const staticUrl = `${origin}/api/streetview/static?lat=${lat}&lng=${lng}&size=600x300`;
      const imageRes = data.fetchImpl
        ? await data.fetchImpl(staticUrl)
        : await fetchWithAuthRetry(staticUrl);
      if (imageRes.ok) {
        imageEmbedded = await embedImageBytes(await imageRes.arrayBuffer());
        streetViewUsed = imageEmbedded;
      }
    } catch {
      imageEmbedded = false;
    }
  }

  if (!imageEmbedded && coordsValid) {
    try {
      const dLng = 0.005;
      const dLat = 0.0035;
      const bbox = `${lng - dLng},${lat - dLat},${lng + dLng},${lat + dLat}`;
      const thumbUrl =
        `${origin}/api/map/static-thumbnail` +
        `?bbox=${encodeURIComponent(bbox)}&width=600&height=300&label=${encodeURIComponent(`ERF ${data.erfNumber}`)}`;
      const thumbRes = data.fetchImpl ? await data.fetchImpl(thumbUrl) : await fetch(thumbUrl);
      if (thumbRes.ok) {
        imageEmbedded = await embedImageBytes(await thumbRes.arrayBuffer());
        staticOverviewUsed = imageEmbedded;
      }
    } catch {
      imageEmbedded = false;
    }
  }

  if (streetViewUsed) {
    page.drawText(
      sanitizePdfText(`Street-level frontage imagery | ${formatAttributionLine(PDF_STREETVIEW_SOURCES)}`),
      {
        x: margin,
        y: cursorY - imgBoxHeight - 10,
        size: 7,
        font: fontHelvetica,
        color: colorTextMuted,
      }
    );
  } else if (staticOverviewUsed) {
    page.drawText(
      sanitizePdfText(
        `Static cadastral overview | ${formatAttributionLine(PDF_CADASTRAL_THUMBNAIL_SOURCES)}`
      ),
      {
        x: margin,
        y: cursorY - imgBoxHeight - 10,
        size: 7,
        font: fontHelvetica,
        color: colorTextMuted,
      }
    );
  }

  if (!imageEmbedded) {
    // Fallback Image Card placeholder in PDF
    page.drawRectangle({
      x: margin,
      y: cursorY - imgBoxHeight,
      width: imgBoxWidth,
      height: imgBoxHeight,
      color: rgb(0.92, 0.94, 0.96),
      borderColor: colorBorder,
      borderWidth: 1,
    });

    page.drawText('GROUND-LEVEL PARCEL FRONTAGE PANORAMA', {
      x: margin + (imgBoxWidth / 2) - 120,
      y: cursorY - (imgBoxHeight / 2) + 10,
      size: 10,
      font: fontHelveticaBold,
      color: colorPrimary,
    });

    page.drawText(`Coordinates: Latitude ${data.lngLat[1].toFixed(6)}°, Longitude ${data.lngLat[0].toFixed(6)}°`, {
      x: margin + (imgBoxWidth / 2) - 140,
      y: cursorY - (imgBoxHeight / 2) - 10,
      size: 9,
      font: fontCourier,
      color: colorTextMuted,
    });
  }

  cursorY -= (imgBoxHeight + 20);

  // 7. Non-Overridable Statutory, Attribution & Branding Footer
  const footerSourceIds: AttributionSourceId[] = [
    'coct',
    'csg',
    ...(streetViewUsed ? PDF_STREETVIEW_SOURCES : []),
    ...(staticOverviewUsed ? PDF_CADASTRAL_THUMBNAIL_SOURCES : []),
  ];
  const footerPayload = buildNonOverridablePdfFooter({
    statutoryNotice: DOSSIER_STATUTORY_DISCLAIMER,
    sourceIds: footerSourceIds,
    customDisclaimer: resolvedBranding.customDisclaimer,
  });

  page.drawLine({
    start: { x: margin, y: 74 },
    end: { x: width - margin, y: 74 },
    thickness: 0.5,
    color: colorBorder,
  });

  let footerLineY = 65;
  const statutoryLines = wrapTextToLines(footerPayload.statutoryNotice, 130, 2);
  for (const line of statutoryLines) {
    page.drawText(line, {
      x: margin,
      y: footerLineY,
      size: 5.8,
      font: fontHelvetica,
      color: colorTextMuted,
    });
    footerLineY -= 7.2;
  }

  const attributionLines = wrapTextToLines(footerPayload.attributionLine, 130, 2);
  for (const line of attributionLines) {
    page.drawText(line, {
      x: margin,
      y: footerLineY,
      size: 5.8,
      font: fontHelvetica,
      color: colorTextMuted,
    });
    footerLineY -= 7.2;
  }

  if (footerPayload.customDisclaimer) {
    page.drawText(sanitizePdfText(footerPayload.customDisclaimer).slice(0, 125), {
      x: margin,
      y: Math.max(30, footerLineY),
      size: 5.8,
      font: fontHelvetica,
      color: colorTextMuted,
    });
  }

  page.drawText(`${resolvedBranding.displayName} — City of Cape Town Statutory Property Record`, {
    x: margin,
    y: 18,
    size: 7,
    font: fontHelvetica,
    color: colorTextMuted,
  });

  page.drawText(`Page 1 of 1`, {
    x: width - margin - 45,
    y: 18,
    size: 7,
    font: fontHelvetica,
    color: colorTextMuted,
  });

  const pdfBytes = await pdfDoc.save();
  const filename = buildBrandedFilename(
    resolvedBranding,
    `ERF_${data.erfNumber}_Property_Report.pdf`,
    { defaultFilename: `CapeWise_ERF_${data.erfNumber}_Property_Report.pdf` }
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

function sanitizePdfText(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/\u00B2/g, '2')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapTextToLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return ['Not available'];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) break;
      }
      current = word.length > maxCharsPerLine ? `${word.slice(0, maxCharsPerLine - 3)}...` : word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] =
      last.length > maxCharsPerLine - 3
        ? `${last.slice(0, Math.max(1, maxCharsPerLine - 3))}...`
        : `${last}...`;
  }
  return lines.length > 0 ? lines : ['Not available'];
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
  dossier: ComparisonDossier
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  // A4 Landscape: 841.89 x 595.28 pt
  const pageWidth = 841.89;
  const pageHeight = 595.28;
  const margin = 32;
  const contentWidth = pageWidth - margin * 2;

  const colorBrand = rgb(0.055, 0.596, 0.851); // CapeWise primary-500 (#0e98d9)
  const colorHeaderBg = rgb(0.08, 0.14, 0.22);
  const colorTextDark = rgb(0.1, 0.12, 0.15);
  const colorTextMuted = rgb(0.4, 0.44, 0.5);
  const colorRowAlt = rgb(0.96, 0.97, 0.99);
  const colorBorder = rgb(0.84, 0.87, 0.91);
  const colorNoticeBg = rgb(0.95, 0.97, 1.0);

  const entries = dossier.entries.slice(0, 4);
  const scoreById = new Map(dossier.scores.map((s) => [s.id, s]));

  const page1 = pdfDoc.addPage([pageWidth, pageHeight]);

  const drawHeader = (page: typeof page1, subtitle: string) => {
    page.drawRectangle({
      x: 0,
      y: pageHeight - 54,
      width: pageWidth,
      height: 54,
      color: colorHeaderBg,
    });
    page.drawRectangle({
      x: 0,
      y: pageHeight - 57,
      width: pageWidth,
      height: 3,
      color: colorBrand,
    });
    page.drawText('CAPEWISE GIS - MULTI-PARCEL UNDERWRITING DOSSIER', {
      x: margin,
      y: pageHeight - 28,
      size: 13,
      font: fontBold,
      color: rgb(1, 1, 1),
    });
    page.drawText(sanitizePdfText(subtitle), {
      x: margin,
      y: pageHeight - 44,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.8, 0.88, 0.95),
    });
    page.drawText(
      sanitizePdfText(`Generated: ${dossier.generatedAt.slice(0, 19).replace('T', ' ')} UTC | Schema v${dossier.schemaVersion}`),
      {
        x: pageWidth - margin - 265,
        y: pageHeight - 36,
        size: 8,
        font: fontMono,
        color: rgb(0.9, 0.95, 1),
      }
    );
  };

  const drawFooter = (page: typeof page1, pageNum: number, totalPages: number) => {
    const provenanceSources = Array.from(
      new Set(entries.map((e) => `${e.provenance.sourceName} (${e.provenance.verificationStatus})`))
    ).join('; ');
    page.drawLine({
      start: { x: margin, y: 34 },
      end: { x: pageWidth - margin, y: 34 },
      thickness: 0.5,
      color: colorBorder,
    });
    page.drawText(
      sanitizePdfText(`Sources: ${provenanceSources || 'City of Cape Town Open Data'} | CoCT DMS 2015 Indicative Schedule`),
      {
        x: margin,
        y: 20,
        size: 7,
        font: fontRegular,
        color: colorTextMuted,
      }
    );
    page.drawText(`Page ${pageNum} of ${totalPages}`, {
      x: pageWidth - margin - 52,
      y: 20,
      size: 7.5,
      font: fontBold,
      color: colorTextMuted,
    });
  };

  // --- PAGE 1: Scenario Ranking Summary + Side-by-Side Attribute Matrix ---
  drawHeader(
    page1,
    `Comparing ${entries.length} parcel${entries.length === 1 ? '' : 's'} | Weights: Extent ${dossier.weights.extent}, Affordability ${dossier.weights.affordability}, Evidence ${dossier.weights.evidence}`
  );

  let cursorY = pageHeight - 74;

  // Scenario Ranking Summary Banner
  page1.drawText('1. SCENARIO WEIGHTING & RANKING SUMMARY', {
    x: margin,
    y: cursorY,
    size: 10,
    font: fontBold,
    color: colorHeaderBg,
  });
  cursorY -= 14;

  const summaryBoxHeight = Math.max(46, 22 + Math.max(1, dossier.scores.length) * 13);
  page1.drawRectangle({
    x: margin,
    y: cursorY - summaryBoxHeight,
    width: contentWidth,
    height: summaryBoxHeight,
    color: colorRowAlt,
    borderColor: colorBorder,
    borderWidth: 0.75,
  });

  if (dossier.scores.length > 0) {
    let scoreY = cursorY - 14;
    for (const s of dossier.scores) {
      const line = `#${s.rank} ${s.label} - Total: ${s.total !== null ? `${s.total}/100` : 'Insufficient data'} (Extent: ${s.extent ?? 'N/A'}, Affordability: ${s.affordability ?? 'N/A'}, Evidence: ${s.evidence ?? 'N/A'}${s.missing.length > 0 ? `, Missing: ${s.missing.join(', ')}` : ''})`;
      page1.drawText(sanitizePdfText(line).slice(0, 138), {
        x: margin + 10,
        y: scoreY,
        size: 8,
        font: s.rank === 1 ? fontBold : fontMono,
        color: s.rank === 1 ? colorHeaderBg : colorTextDark,
      });
      scoreY -= 13;
    }
  } else {
    page1.drawText('Add at least 2 parcels with extent or valuation data to produce a deterministic ranking.', {
      x: margin + 10,
      y: cursorY - 22,
      size: 8.5,
      font: fontRegular,
      color: colorTextMuted,
    });
  }

  cursorY -= summaryBoxHeight + 16;

  // Side-by-Side Parcel Attribute Matrix
  page1.drawText('2. SIDE-BY-SIDE PARCEL ATTRIBUTE & DMS 2015 MATRIX', {
    x: margin,
    y: cursorY,
    size: 10,
    font: fontBold,
    color: colorHeaderBg,
  });
  cursorY -= 12;

  const labelColWidth = 135;
  const colCount = Math.max(1, entries.length);
  const dataColWidth = (contentWidth - labelColWidth) / colCount;
  const maxCharsPerCell = Math.max(18, Math.floor((dataColWidth - 12) / 4.4));

  // Table header row
  const headerRowHeight = 24;
  page1.drawRectangle({
    x: margin,
    y: cursorY - headerRowHeight,
    width: contentWidth,
    height: headerRowHeight,
    color: colorHeaderBg,
  });
  page1.drawText('ATTRIBUTE', {
    x: margin + 6,
    y: cursorY - 15,
    size: 8,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  entries.forEach((entry, idx) => {
    const colX = margin + labelColWidth + idx * dataColWidth;
    const score = scoreById.get(entry.id);
    const colTitle = `${score ? `#${score.rank} ` : ''}${entry.title}`;
    page1.drawText(sanitizePdfText(colTitle).slice(0, maxCharsPerCell), {
      x: colX + 6,
      y: cursorY - 15,
      size: 8,
      font: fontBold,
      color: rgb(1, 1, 1),
    });
  });
  cursorY -= headerRowHeight;

  const matrixRows: Array<{ label: string; getValue: (e: ComparisonDossierEntry) => string; maxLines?: number }> = [
    { label: 'Erf Number', getValue: (e) => e.erfNumber ?? 'Not available' },
    {
      label: 'Address / Suburb',
      getValue: (e) => [e.address, e.suburb || e.allotmentArea].filter(Boolean).join(', ') || 'Not available',
      maxLines: 2,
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
      maxLines: 2,
    },
    {
      label: 'DMS 2015 Primary Uses',
      getValue: (e) =>
        e.dmsRules && e.dmsRules.primaryUses.length > 0
          ? e.dmsRules.primaryUses.slice(0, 5).join(', ')
          : 'Not available',
      maxLines: 2,
    },
    {
      label: 'DMS 2015 Consent Uses',
      getValue: (e) =>
        e.dmsRules && e.dmsRules.consentUses.length > 0
          ? e.dmsRules.consentUses.slice(0, 5).join(', ')
          : 'None listed',
      maxLines: 2,
    },
    {
      label: 'Development Controls',
      getValue: formatDossierDevelopmentControls,
      maxLines: 2,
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
      maxLines: 2,
    },
  ];

  let activePage = page1;
  const pages: Array<typeof page1> = [page1];

  for (let rowIdx = 0; rowIdx < matrixRows.length; rowIdx++) {
    const row = matrixRows[rowIdx];
    const maxLines = row.maxLines ?? 1;
    const cellLines = entries.map((e) => wrapTextToLines(row.getValue(e), maxCharsPerCell, maxLines));
    const lineCount = Math.max(1, ...cellLines.map((l) => l.length));
    const rowHeight = Math.max(18, lineCount * 10 + 8);

    // Overflow to page 2 if we would collide with the statutory notice + footer
    if (cursorY - rowHeight < 92) {
      activePage = pdfDoc.addPage([pageWidth, pageHeight]);
      pages.push(activePage);
      drawHeader(activePage, 'Multi-Parcel Attribute Matrix (Continued)');
      cursorY = pageHeight - 74;
    }

    if (rowIdx % 2 === 1) {
      activePage.drawRectangle({
        x: margin,
        y: cursorY - rowHeight,
        width: contentWidth,
        height: rowHeight,
        color: colorRowAlt,
      });
    }

    activePage.drawRectangle({
      x: margin,
      y: cursorY - rowHeight,
      width: contentWidth,
      height: rowHeight,
      borderColor: colorBorder,
      borderWidth: 0.4,
    });

    activePage.drawText(sanitizePdfText(row.label), {
      x: margin + 6,
      y: cursorY - 12,
      size: 7.5,
      font: fontBold,
      color: colorTextDark,
    });

    entries.forEach((_, colIdx) => {
      const colX = margin + labelColWidth + colIdx * dataColWidth;
      const lines = cellLines[colIdx];
      lines.forEach((line, lineIdx) => {
        activePage.drawText(line, {
          x: colX + 6,
          y: cursorY - 12 - lineIdx * 10,
          size: 7.5,
          font: fontRegular,
          color: line === 'Not available' ? colorTextMuted : colorTextDark,
        });
      });
    });

    cursorY -= rowHeight;
  }

  // Statutory Notice box on the final page
  const noticeText = dossier.statutoryDisclaimer || COCT_DMS_2015_STATUTORY_DISCLAIMER;
  const noticeLines = wrapTextToLines(noticeText, 130, 3);
  const noticeHeight = noticeLines.length * 10 + 18;
  if (cursorY - noticeHeight < 44) {
    activePage = pdfDoc.addPage([pageWidth, pageHeight]);
    pages.push(activePage);
    drawHeader(activePage, 'Statutory Notice & Data Provenance');
    cursorY = pageHeight - 74;
  } else {
    cursorY -= 10;
  }

  activePage.drawRectangle({
    x: margin,
    y: cursorY - noticeHeight,
    width: contentWidth,
    height: noticeHeight,
    color: colorNoticeBg,
    borderColor: colorBrand,
    borderWidth: 0.75,
  });
  activePage.drawText('STATUTORY NOTICE (CoCT DMS 2015)', {
    x: margin + 8,
    y: cursorY - 11,
    size: 7.5,
    font: fontBold,
    color: colorHeaderBg,
  });
  noticeLines.forEach((line, idx) => {
    activePage.drawText(line, {
      x: margin + 8,
      y: cursorY - 22 - idx * 10,
      size: 7,
      font: fontRegular,
      color: colorTextDark,
    });
  });

  pages.forEach((p, idx) => drawFooter(p, idx + 1, pages.length));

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
