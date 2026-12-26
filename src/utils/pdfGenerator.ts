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
 *
 * DEPENDENCIES:
 *   - pdf-lib (PDFDocument, rgb, StandardFonts)
 *   - getZoningDetails from '@/utils/zoningLookup'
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
 *
 * AI AGENT NOTES:
 *   - Imagery chain: JPEG embed, PNG embed, static-thumbnail PNG, then placeholder box.
 *   - Static bbox is EPSG:4326 [lng,lat]; reject [0,0] and out-of-range before fetch.
 *   - NEVER restore a fallback valuation literal here; unknown must stay
 *     rendered as unknown with no invented trajectory series.
 * ============================================================
 */
import { getZoningDetails } from '@/utils/zoningLookup';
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
      const staticUrl = `${window.location.origin}/api/streetview/static?lat=${lat}&lng=${lng}&size=600x300`;
      const imageRes = await fetch(staticUrl);
      if (imageRes.ok) {
        imageEmbedded = await embedImageBytes(await imageRes.arrayBuffer());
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
        `${window.location.origin}/api/map/static-thumbnail` +
        `?bbox=${encodeURIComponent(bbox)}&width=600&height=300&label=${encodeURIComponent(`ERF ${data.erfNumber}`)}`;
      const thumbRes = await fetch(thumbUrl);
      if (thumbRes.ok) {
        imageEmbedded = await embedImageBytes(await thumbRes.arrayBuffer());
        staticOverviewUsed = imageEmbedded;
      }
    } catch {
      imageEmbedded = false;
    }
  }

  if (staticOverviewUsed) {
    page.drawText('Static cadastral overview (WebGL/street imagery unavailable)', {
      x: margin,
      y: cursorY - imgBoxHeight - 10,
      size: 7.5,
      font: fontHelvetica,
      color: colorTextMuted,
    });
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

  // 7. Disclaimer & Watermark Footer
  page.drawLine({
    start: { x: margin, y: 48 },
    end: { x: width - margin, y: 48 },
    thickness: 0.5,
    color: colorBorder,
  });

  if (resolvedBranding.customDisclaimer) {
    page.drawText(resolvedBranding.customDisclaimer.slice(0, 110), {
      x: margin,
      y: 36,
      size: 6.5,
      font: fontHelvetica,
      color: colorTextMuted,
    });
  }

  page.drawText(`${resolvedBranding.displayName} — City of Cape Town Statutory Property Record`, {
    x: margin,
    y: 25,
    size: 7.5,
    font: fontHelvetica,
    color: colorTextMuted,
  });

  page.drawText(`Page 1 of 1`, {
    x: width - margin - 45,
    y: 25,
    size: 7.5,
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
