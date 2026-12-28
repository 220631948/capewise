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
 *     (isValidLngLat, NULL_ISLAND_EPSILON_EXACT), allowing nullable lngLat.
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
import {
  sanitizePdfText,
  truncateText,
  wrapTextLines,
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
  lngLat: [number, number] | null;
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
  const safeErfNumber = sanitizePdfText(data.erfNumber) || 'N/A';
  const safeSuburb = sanitizePdfText(data.suburb) || 'Cape Town Metro';
  const safeBrandName = sanitizePdfText(resolvedBranding.displayName) || 'CapeWise';
  const safeBrandUpper = sanitizePdfText(resolvedBranding.displayNameUpper) || safeBrandName.toUpperCase();

  pdfDoc.setTitle(`${safeBrandName} - ERF ${safeErfNumber} Property Report`);
  pdfDoc.setAuthor(safeBrandName);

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
  const contentWidth = width - margin * 2;
  const col1X = margin + 15;
  const col2X = margin + 280;
  const cardRightX = width - margin - 15;
  const cardInnerWidth = cardRightX - col1X;
  const col1Width = col2X - col1X - 12;
  const col2Width = cardRightX - col2X;
  let cursorY = height - margin;

  // Validate coordinates once using canonical EPSG:4326 + Null-Island guard
  const validLngLat: [number, number] | null =
    Array.isArray(data.lngLat) &&
    data.lngLat.length >= 2 &&
    isValidLngLat(data.lngLat[0], data.lngLat[1], NULL_ISLAND_EPSILON_EXACT)
      ? [data.lngLat[0], data.lngLat[1]]
      : null;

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

  const currentDate = sanitizePdfText(
    new Date().toLocaleDateString('en-ZA', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })
  );
  const dateText = truncateText(`Date: ${currentDate}`, fontCourier, 9, 145);
  const dateTextWidth = fontCourier.widthOfTextAtSize(dateText, 9);
  const dateX = width - margin - dateTextWidth;
  const headerMaxWidth = Math.max(80, dateX - headerTextX - 12);

  page.drawText(truncateText(safeBrandUpper, fontHelveticaBold, 14, headerMaxWidth), {
    x: headerTextX,
    y: height - 35,
    size: 14,
    font: fontHelveticaBold,
    color: rgb(1, 1, 1),
  });

  page.drawText(
    truncateText('STATUTORY VALUATION & PROPERTY DOSSIER', fontHelvetica, 8, headerMaxWidth),
    {
      x: headerTextX,
      y: height - 50,
      size: 8,
      font: fontHelvetica,
      color: rgb(0.88, 0.95, 1),
    }
  );

  page.drawText(dateText, {
    x: dateX,
    y: height - 42,
    size: 9,
    font: fontCourier,
    color: rgb(1, 1, 1),
  });

  cursorY = height - 80;

  // 2. Erf & Property Title Header
  page.drawText(
    truncateText(`PROPERTY SUMMARY: ERF ${safeErfNumber}`, fontHelveticaBold, 16, contentWidth),
    {
      x: margin,
      y: cursorY,
      size: 16,
      font: fontHelveticaBold,
      color: colorSecondary,
    }
  );

  page.drawText(
    truncateText(`Location: ${safeSuburb}, City of Cape Town Metro`, fontHelvetica, 10, contentWidth),
    {
      x: margin,
      y: cursorY - 16,
      size: 10,
      font: fontHelvetica,
      color: colorTextMuted,
    }
  );

  cursorY -= 40;

  // 3. Cadastral Details Table / Card
  page.drawRectangle({
    x: margin,
    y: cursorY - 70,
    width: contentWidth,
    height: 70,
    color: colorCardBg,
    borderColor: colorBorder,
    borderWidth: 1,
  });

  page.drawText(truncateText('CADASTRAL IDENTIFIERS', fontHelveticaBold, 9, col1Width), {
    x: col1X,
    y: cursorY - 18,
    size: 9,
    font: fontHelveticaBold,
    color: colorPrimary,
  });

  page.drawText(truncateText(`ERF Number: ${safeErfNumber}`, fontHelvetica, 10, col1Width), {
    x: col1X,
    y: cursorY - 35,
    size: 10,
    font: fontHelvetica,
    color: colorTextDark,
  });

  page.drawText(truncateText(`Suburb / Allotment: ${safeSuburb}`, fontHelvetica, 10, col1Width), {
    x: col1X,
    y: cursorY - 52,
    size: 10,
    font: fontHelvetica,
    color: colorTextDark,
  });

  page.drawText(truncateText('SPATIAL PARAMETERS', fontHelveticaBold, 9, col2Width), {
    x: col2X,
    y: cursorY - 18,
    size: 9,
    font: fontHelveticaBold,
    color: colorPrimary,
  });

  const numericArea =
    data.areaSqm !== null && data.areaSqm !== undefined ? Number(data.areaSqm) : Number.NaN;
  const areaStr = Number.isFinite(numericArea) && numericArea > 0 ? `${numericArea.toFixed(1)} m²` : 'N/A';
  page.drawText(truncateText(`Extent Area: ${areaStr}`, fontHelvetica, 10, col2Width), {
    x: col2X,
    y: cursorY - 35,
    size: 10,
    font: fontHelvetica,
    color: colorTextDark,
  });

  const cadastralCoordsText = validLngLat
    ? `WGS84 Lng/Lat: ${validLngLat[0].toFixed(5)}, ${validLngLat[1].toFixed(5)}`
    : 'WGS84 Lng/Lat: Coordinates unavailable';
  page.drawText(truncateText(cadastralCoordsText, fontCourier, 9, col2Width), {
    x: col2X,
    y: cursorY - 52,
    size: 9,
    font: fontCourier,
    color: colorTextDark,
  });

  cursorY -= 90;

  // 4. Statutory Zoning Section
  const zoningDetails = getZoningDetails(data.zoningCode);

  page.drawText(
    truncateText('STATUTORY ZONING & SCHEME RESTRICTIONS (CoCT DMS)', fontHelveticaBold, 12, contentWidth),
    {
      x: margin,
      y: cursorY,
      size: 12,
      font: fontHelveticaBold,
      color: colorSecondary,
    }
  );

  cursorY -= 15;

  page.drawRectangle({
    x: margin,
    y: cursorY - 110,
    width: contentWidth,
    height: 110,
    color: colorCardBg,
    borderColor: colorBorder,
    borderWidth: 1,
  });

  page.drawText(
    truncateText(`Zoning Scheme Code: ${zoningDetails.code}`, fontHelveticaBold, 10, cardInnerWidth),
    {
      x: col1X,
      y: cursorY - 18,
      size: 10,
      font: fontHelveticaBold,
      color: colorPrimary,
    }
  );

  page.drawText(
    truncateText(`Zoning Description: ${zoningDetails.name}`, fontHelvetica, 9, cardInnerWidth),
    {
      x: col1X,
      y: cursorY - 33,
      size: 9,
      font: fontHelvetica,
      color: colorTextDark,
    }
  );

  page.drawText(
    truncateText(`Category: ${zoningDetails.category}`, fontHelvetica, 9, cardInnerWidth),
    {
      x: col1X,
      y: cursorY - 48,
      size: 9,
      font: fontHelvetica,
      color: colorTextMuted,
    }
  );

  // Grid of parameters
  page.drawText(
    truncateText(`Max Building Height: ${zoningDetails.maxHeight}`, fontHelvetica, 9, col1Width),
    {
      x: col1X,
      y: cursorY - 68,
      size: 9,
      font: fontHelvetica,
      color: colorTextDark,
    }
  );

  page.drawText(
    truncateText(`Floor Factor (FAR): ${zoningDetails.far}`, fontHelvetica, 9, col1Width),
    {
      x: col1X,
      y: cursorY - 83,
      size: 9,
      font: fontHelvetica,
      color: colorTextDark,
    }
  );

  page.drawText(
    truncateText(`Max Site Coverage: ${zoningDetails.maxCoverage}`, fontHelvetica, 9, col2Width),
    {
      x: col2X,
      y: cursorY - 68,
      size: 9,
      font: fontHelvetica,
      color: colorTextDark,
    }
  );

  page.drawText(
    truncateText(
      `Setbacks: Street ${zoningDetails.setbacks.street} | Side ${zoningDetails.setbacks.side} | Rear ${zoningDetails.setbacks.rear}`,
      fontHelvetica,
      8.5,
      cardInnerWidth
    ),
    {
      x: col1X,
      y: cursorY - 98,
      size: 8.5,
      font: fontHelvetica,
      color: colorTextMuted,
    }
  );

  cursorY -= 130;

  // 5. Valuation Metrics & Trends
  page.drawText(
    truncateText('MUNICIPAL VALUATION & HISTORICAL TRENDS', fontHelveticaBold, 12, contentWidth),
    {
      x: margin,
      y: cursorY,
      size: 12,
      font: fontHelveticaBold,
      color: colorSecondary,
    }
  );

  cursorY -= 15;

  const valuation = resolvePdfValuation(data.officialValue);
  const formattedVal =
    valuation.kind === 'official'
      ? sanitizePdfText(formatZar(valuation.value))
      : sanitizePdfText('Unknown — insufficient data');

  page.drawRectangle({
    x: margin,
    y: cursorY - 100,
    width: contentWidth,
    height: 100,
    color: colorCardBg,
    borderColor: colorBorder,
    borderWidth: 1,
  });

  page.drawText(
    truncateText(`Current Official Base Valuation: ${formattedVal}`, fontHelveticaBold, 11, cardInnerWidth),
    {
      x: col1X,
      y: cursorY - 20,
      size: 11,
      font: fontHelveticaBold,
      color: colorPrimary,
    }
  );

  if (valuation.kind === 'official') {
    page.drawText(
      truncateText('6-Year Estimated Valuation Trajectory (illustrative):', fontHelveticaBold, 9, cardInnerWidth),
      {
        x: col1X,
        y: cursorY - 38,
        size: 9,
        font: fontHelveticaBold,
        color: colorTextDark,
      }
    );

    const trajectory = buildIllustrativeTrajectory(valuation.value);
    const trajectoryColWidth = 80;
    trajectory.forEach((point, idx) => {
      const valStr = truncateText(formatZar(point.value), fontCourier, 7.5, trajectoryColWidth - 4);
      const yrX = col1X + idx * trajectoryColWidth;
      page.drawText(truncateText(`${point.year}:`, fontHelveticaBold, 8, trajectoryColWidth - 4), {
        x: yrX,
        y: cursorY - 55,
        size: 8,
        font: fontHelveticaBold,
        color: colorTextMuted,
      });
      page.drawText(valStr, {
        x: yrX,
        y: cursorY - 68,
        size: 7.5,
        font: fontCourier,
        color: colorTextDark,
      });
    });

    page.drawText(
      truncateText(
        'Trajectory illustrative only; base value from supplied official record.',
        fontHelvetica,
        7.5,
        cardInnerWidth
      ),
      {
        x: col1X,
        y: cursorY - 90,
        size: 7.5,
        font: fontHelvetica,
        color: colorTextMuted,
      }
    );
  } else {
    page.drawText(
      truncateText(
        'Official valuation: Unknown — insufficient data. No trajectory available.',
        fontHelvetica,
        9,
        cardInnerWidth
      ),
      {
        x: col1X,
        y: cursorY - 38,
        size: 9,
        font: fontHelvetica,
        color: colorTextMuted,
      }
    );
  }

  cursorY -= 120;

  // 6. Associated Ground View Imagery Section
  page.drawText(
    truncateText('ASSOCIATED GROUND-LEVEL EYE VIEW & FRONTAGE', fontHelveticaBold, 12, contentWidth),
    {
      x: margin,
      y: cursorY,
      size: 12,
      font: fontHelveticaBold,
      color: colorSecondary,
    }
  );

  cursorY -= 15;

  const imgBoxWidth = contentWidth;
  const imgBoxHeight = 150;

  // Imagery chain: Street View static first, cadastral static-thumbnail second.
  // Null-Island guardrail: reject missing, [0,0], and out-of-range EPSG:4326 before fetch.
  let imageEmbedded = false;
  let staticOverviewUsed = false;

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

  if (validLngLat) {
    const [lng, lat] = validLngLat;
    try {
      const staticUrl = `${window.location.origin}/api/streetview/static?lat=${lat}&lng=${lng}&size=600x300`;
      const imageRes = await fetchWithAuthRetry(staticUrl);
      if (imageRes.ok) {
        imageEmbedded = await embedImageBytes(await imageRes.arrayBuffer());
      }
    } catch {
      imageEmbedded = false;
    }

    if (!imageEmbedded) {
      try {
        const dLng = 0.005;
        const dLat = 0.0035;
        const bbox = `${lng - dLng},${lat - dLat},${lng + dLng},${lat + dLat}`;
        const thumbUrl =
          `${window.location.origin}/api/map/static-thumbnail` +
          `?bbox=${encodeURIComponent(bbox)}&width=600&height=300&label=${encodeURIComponent(`ERF ${safeErfNumber}`)}`;
        const thumbRes = await fetch(thumbUrl);
        if (thumbRes.ok) {
          imageEmbedded = await embedImageBytes(await thumbRes.arrayBuffer());
          staticOverviewUsed = imageEmbedded;
        }
      } catch {
        imageEmbedded = false;
      }
    }
  }

  if (staticOverviewUsed) {
    page.drawText(
      truncateText(
        'Static cadastral overview (WebGL/street imagery unavailable)',
        fontHelvetica,
        7.5,
        contentWidth
      ),
      {
        x: margin,
        y: cursorY - imgBoxHeight - 10,
        size: 7.5,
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

    const placeholderTitle = truncateText(
      'GROUND-LEVEL PARCEL FRONTAGE PANORAMA',
      fontHelveticaBold,
      10,
      imgBoxWidth - 20
    );
    const placeholderTitleWidth = fontHelveticaBold.widthOfTextAtSize(placeholderTitle, 10);
    page.drawText(placeholderTitle, {
      x: margin + (imgBoxWidth - placeholderTitleWidth) / 2,
      y: cursorY - imgBoxHeight / 2 + 10,
      size: 10,
      font: fontHelveticaBold,
      color: colorPrimary,
    });

    const placeholderCoordsText = validLngLat
      ? `Coordinates: Latitude ${validLngLat[1].toFixed(6)}°, Longitude ${validLngLat[0].toFixed(6)}°`
      : 'Coordinates unavailable';
    const safePlaceholderCoords = truncateText(
      placeholderCoordsText,
      fontCourier,
      9,
      imgBoxWidth - 20
    );
    const placeholderCoordsWidth = fontCourier.widthOfTextAtSize(safePlaceholderCoords, 9);
    page.drawText(safePlaceholderCoords, {
      x: margin + (imgBoxWidth - placeholderCoordsWidth) / 2,
      y: cursorY - imgBoxHeight / 2 - 10,
      size: 9,
      font: fontCourier,
      color: colorTextMuted,
    });
  }

  cursorY -= imgBoxHeight + 20;

  // 7. Disclaimer & Watermark Footer
  const disclaimerLines = resolvedBranding.customDisclaimer
    ? wrapTextLines(resolvedBranding.customDisclaimer, fontHelvetica, 6.5, contentWidth, 2)
    : [];
  const dividerY = disclaimerLines.length > 1 ? 56 : 48;

  page.drawLine({
    start: { x: margin, y: dividerY },
    end: { x: width - margin, y: dividerY },
    thickness: 0.5,
    color: colorBorder,
  });

  if (disclaimerLines.length === 1) {
    page.drawText(disclaimerLines[0], {
      x: margin,
      y: 36,
      size: 6.5,
      font: fontHelvetica,
      color: colorTextMuted,
    });
  } else if (disclaimerLines.length >= 2) {
    page.drawText(disclaimerLines[0], {
      x: margin,
      y: 45,
      size: 6.5,
      font: fontHelvetica,
      color: colorTextMuted,
    });
    page.drawText(disclaimerLines[1], {
      x: margin,
      y: 36,
      size: 6.5,
      font: fontHelvetica,
      color: colorTextMuted,
    });
  }

  const pageLabel = 'Page 1 of 1';
  const pageLabelWidth = fontHelvetica.widthOfTextAtSize(pageLabel, 7.5);
  const footerMaxWidth = Math.max(120, contentWidth - pageLabelWidth - 12);

  page.drawText(
    truncateText(
      `${safeBrandName} — City of Cape Town Statutory Property Record`,
      fontHelvetica,
      7.5,
      footerMaxWidth
    ),
    {
      x: margin,
      y: 23,
      size: 7.5,
      font: fontHelvetica,
      color: colorTextMuted,
    }
  );

  page.drawText(pageLabel, {
    x: width - margin - pageLabelWidth,
    y: 23,
    size: 7.5,
    font: fontHelvetica,
    color: colorTextMuted,
  });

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

function wrapTextToLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const clean = sanitizePdfText(text, COMPARISON_DOSSIER_SANITIZE_OPTIONS);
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
    page.drawText(sanitizePdfText(subtitle, COMPARISON_DOSSIER_SANITIZE_OPTIONS), {
      x: margin,
      y: pageHeight - 44,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.8, 0.88, 0.95),
    });
    page.drawText(
      sanitizePdfText(
        `Generated: ${dossier.generatedAt.slice(0, 19).replace('T', ' ')} UTC | Schema v${dossier.schemaVersion}`,
        COMPARISON_DOSSIER_SANITIZE_OPTIONS
      ),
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
      sanitizePdfText(
        `Sources: ${provenanceSources || 'City of Cape Town Open Data'} | CoCT DMS 2015 Indicative Schedule`,
        COMPARISON_DOSSIER_SANITIZE_OPTIONS
      ),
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
      page1.drawText(sanitizePdfText(line, COMPARISON_DOSSIER_SANITIZE_OPTIONS).slice(0, 138), {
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
    page1.drawText(sanitizePdfText(colTitle, COMPARISON_DOSSIER_SANITIZE_OPTIONS).slice(0, maxCharsPerCell), {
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

    activePage.drawText(sanitizePdfText(row.label, COMPARISON_DOSSIER_SANITIZE_OPTIONS), {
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
