/**
 * ============================================================
 * FILE: src/services/pdf/propertyReportPdfBuilder.ts
 * PURPOSE:
 *   Deterministic A4 vector PDF builder for the single-property intelligence
 *   report (replacing browser react-to-print rendering of PropertyPDFReport).
 *   Consumes buildDossierModel, buildTaxSection, and buildPlanningSection so
 *   every figure is either an official record or an explicit unknown, and
 *   renders the valuation trajectory chart as vector paths.
 *
 * RESPONSIBILITIES:
 *   - Dynamically import pdf-lib so initial client bundles stay free of vendor-pdf
 *   - Render branded cover header with tenant white-label resolution
 *   - Render Section 1: Cadastral overview (ERF, allotment, zoning, area, EPSG:4326)
 *   - Render Section 2: Valuation profile, wrapped history table, and vector
 *     valuation momentum chart (gridlines, polyline, data points, labels)
 *   - Render Section 3: Environmental risk (flood hazard index) & coastal profile
 *   - Render Section 4: UDZ Tax Position (Advisory, R10m illustrative capex,
 *     Government Gazette No. 26860 indicative-boundaries warning)
 *   - Render Section 5: Statutory development rights (DMS 2015) & HPOZ / NHRA
 *     Section 34 heritage clearance
 *   - Render standardized repeatable footers with caveat note & tenant disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Core client/Node PDF builder invoked lazily by ParcelPrintReportController
 *   (and re-exported from PropertyPDFReport.tsx).
 *
 * KEY ELEMENTS:
 *   - PropertyReportPdfOptions
 *   - buildPropertyReportPdfBytes(options): Promise<Uint8Array>
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamically imported inside buildPropertyReportPdfBytes)
 *   - @/services/dossierModel (buildDossierModel, buildTaxSection, buildPlanningSection)
 *   - @/services/branding/pdfBrandingAdapter (resolvePdfBranding)
 *   - @/services/pdf/pdfLayoutPrimitives
 *   - @/utils/formatters (formatCurrency)
 *
 * DATA FLOW:
 *   Input:  PropertyReportPdfOptions (properties, lngLat, layerId, constructionYear, branding)
 *   Output: Uint8Array containing deterministic A4 vector PDF bytes
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created shared pdf-lib pipeline for PropertyPDFReport to
 *     eliminate dark-mode token leakage and inconsistent browser pagination.
 *
 * AI AGENT NOTES:
 *   - Keep pdf-lib dynamically imported inside buildPropertyReportPdfBytes.
 *   - Never fabricate fallback money, distances, rates, or ERF-digit math.
 * ============================================================
 */

import {
  buildDossierModel,
  buildPlanningSection,
  buildStrataSection,
  buildTaxSection,
  type DossierHistoryPoint,
} from '@/services/dossierModel';
import type { StrataBudgetInputs } from '@/types/sectionalTitle';
import { resolvePdfBranding } from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import {
  createPdfCursor,
  createPdfPalette,
  drawBrandedHeaderBanner,
  drawSectionHeading,
  drawStandardizedFooters,
  drawStatusPill,
  drawWrappedTable,
  ensurePageSpace,
  resolveStatusPillColors,
  sanitizePdfText,
  wrapPdfTextByWidth,
  type PdfLayoutCursor,
  type PdfStatusTone,
} from '@/services/pdf/pdfLayoutPrimitives';
import { formatCurrency } from '@/utils/formatters';

export interface PropertyReportPdfOptions {
  properties: Record<string, unknown>;
  lngLat: [number, number];
  layerId?: string;
  constructionYear?: number | null;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  strataUnitId?: string | null;
  strataBudgetInputs?: StrataBudgetInputs | null;
  generatedAt?: Date | string;
}

const UNKNOWN_LABEL = 'Unknown - insufficient data';

function drawKpiRow(
  cursor: PdfLayoutCursor,
  items: Array<{ label: string; value: string; subtext?: string; tone?: PdfStatusTone }>,
  cardHeight = 46
): void {
  ensurePageSpace(cursor, cardHeight + 10);
  const gap = 8;
  const colWidth = (cursor.contentWidth - gap * (items.length - 1)) / items.length;
  const cardBottomY = cursor.y - cardHeight;

  items.forEach((item, idx) => {
    const x = cursor.marginX + idx * (colWidth + gap);
    const toneColors = item.tone
      ? resolveStatusPillColors(cursor.palette, item.tone)
      : {
          bg: cursor.palette.surfaceLight,
          border: cursor.palette.dividerColor,
          text: cursor.palette.textDark,
        };

    cursor.page.drawRectangle({
      x,
      y: cardBottomY,
      width: colWidth,
      height: cardHeight,
      color: toneColors.bg,
      borderColor: toneColors.border,
      borderWidth: 0.6,
    });

    const label = sanitizePdfText(item.label.toUpperCase());
    cursor.page.drawText(label, {
      x: x + 8,
      y: cursor.y - 12,
      size: 6.2,
      font: cursor.fontBold,
      color: item.tone ? toneColors.text : cursor.palette.textMuted,
    });

    const valLines = wrapPdfTextByWidth(item.value, cursor.fontBold, 9.5, colWidth - 16);
    valLines.slice(0, 2).forEach((line, lineIdx) => {
      cursor.page.drawText(line, {
        x: x + 8,
        y: cursor.y - 25 - lineIdx * 10,
        size: valLines.length > 1 ? 8.2 : 9.8,
        font: cursor.fontBold,
        color: item.tone ? toneColors.text : cursor.palette.textDark,
      });
    });

    if (item.subtext && valLines.length === 1) {
      cursor.page.drawText(sanitizePdfText(item.subtext), {
        x: x + 8,
        y: cardBottomY + 5,
        size: 6.3,
        font: cursor.fontRegular,
        color: cursor.palette.textMuted,
      });
    }
  });

  cursor.y = cardBottomY - 12;
}

function drawCalloutBox(
  cursor: PdfLayoutCursor,
  title: string,
  body: string,
  tone: PdfStatusTone
): void {
  const titleLines = title
    ? wrapPdfTextByWidth(title, cursor.fontBold, 7.6, cursor.contentWidth - 20)
    : [];
  const bodyLines = wrapPdfTextByWidth(body, cursor.fontRegular, 7.2, cursor.contentWidth - 20);
  const boxHeight =
    14 +
    (titleLines.length > 0 ? titleLines.length * 10 + 2 : 0) +
    bodyLines.length * 9.8;

  ensurePageSpace(cursor, boxHeight + 10);
  const colors = resolveStatusPillColors(cursor.palette, tone);
  const boxBottomY = cursor.y - boxHeight;

  cursor.page.drawRectangle({
    x: cursor.marginX,
    y: boxBottomY,
    width: cursor.contentWidth,
    height: boxHeight,
    color: colors.bg,
    borderColor: colors.border,
    borderWidth: 0.7,
  });

  let textY = cursor.y - 12;
  for (const line of titleLines) {
    cursor.page.drawText(line, {
      x: cursor.marginX + 10,
      y: textY,
      size: 7.6,
      font: cursor.fontBold,
      color: colors.text,
    });
    textY -= 10;
  }
  if (titleLines.length > 0) {
    textY -= 2;
  }
  for (const line of bodyLines) {
    cursor.page.drawText(line, {
      x: cursor.marginX + 10,
      y: textY,
      size: 7.2,
      font: cursor.fontRegular,
      color: cursor.palette.textDark,
    });
    textY -= 9.8;
  }

  cursor.y = boxBottomY - 10;
}

/**
 * Renders the 6-Year Valuation Momentum Chart as crisp vector paths
 * (horizontal gridlines, shaded baseline, polyline segments, node circles,
 * year axis labels, and formatted value labels).
 */
function drawValuationTrajectoryChart(
  cursor: PdfLayoutCursor,
  history: DossierHistoryPoint[]
): void {
  const boxHeight = history.length > 0 ? 128 : 44;
  ensurePageSpace(cursor, boxHeight + 12);

  const boxBottomY = cursor.y - boxHeight;
  cursor.page.drawRectangle({
    x: cursor.marginX,
    y: boxBottomY,
    width: cursor.contentWidth,
    height: boxHeight,
    color: cursor.palette.surfaceLight,
    borderColor: cursor.palette.dividerColor,
    borderWidth: 0.6,
  });

  cursor.page.drawText('6-YEAR VALUATION MOMENTUM CHART (VECTOR)', {
    x: cursor.marginX + 10,
    y: cursor.y - 14,
    size: 7.2,
    font: cursor.fontBold,
    color: cursor.palette.textMuted,
  });

  if (history.length === 0) {
    cursor.page.drawText(sanitizePdfText(`${UNKNOWN_LABEL}: no valuation series to chart.`), {
      x: cursor.marginX + 10,
      y: cursor.y - 30,
      size: 7.5,
      font: cursor.fontRegular,
      color: cursor.palette.textMuted,
    });
    cursor.y = boxBottomY - 12;
    return;
  }

  const plotLeft = cursor.marginX + 34;
  const plotRight = cursor.marginX + cursor.contentWidth - 26;
  const plotBottom = boxBottomY + 24;
  const plotTop = cursor.y - 30;
  const plotWidth = Math.max(40, plotRight - plotLeft);
  const plotHeight = Math.max(30, plotTop - plotBottom);

  // Horizontal gridlines
  const gridLevels = [0, 0.5, 1];
  for (const ratio of gridLevels) {
    const gy = plotBottom + ratio * plotHeight;
    cursor.page.drawLine({
      start: { x: plotLeft, y: gy },
      end: { x: plotRight, y: gy },
      thickness: ratio === 0 ? 0.8 : 0.4,
      color: cursor.palette.dividerColor,
      dashArray: ratio === 0 ? undefined : [3, 3],
    });
  }

  const minVal = Math.min(...history.map((h) => h.value));
  const maxVal = Math.max(...history.map((h) => h.value));
  const range = Math.max(1, maxVal - minVal);

  const points = history.map((pt, idx) => {
    const x =
      history.length === 1
        ? plotLeft + plotWidth / 2
        : plotLeft + (idx / (history.length - 1)) * plotWidth;
    const y =
      maxVal === minVal
        ? plotBottom + plotHeight * 0.5
        : plotBottom + ((pt.value - minVal) / range) * (plotHeight - 10) + 5;
    return { ...pt, x, y };
  });

  // Polyline path segments
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    cursor.page.drawLine({
      start: { x: a.x, y: a.y },
      end: { x: b.x, y: b.y },
      thickness: 2,
      color: cursor.palette.successGreenText,
    });
  }

  // Data point markers, value labels, and year labels
  for (const pt of points) {
    cursor.page.drawCircle({
      x: pt.x,
      y: pt.y,
      size: 3.2,
      color: cursor.palette.successGreenText,
    });

    const valLabel = `R ${(pt.value / 1_000_000).toFixed(2)}M`;
    const valW = cursor.fontBold.widthOfTextAtSize(valLabel, 6.6);
    cursor.page.drawText(valLabel, {
      x: Math.max(plotLeft - 12, Math.min(plotRight - valW + 12, pt.x - valW / 2)),
      y: Math.min(plotTop + 4, pt.y + 7),
      size: 6.6,
      font: cursor.fontBold,
      color: cursor.palette.successGreenText,
    });

    const yearLabel = String(pt.year);
    const yearW = cursor.fontRegular.widthOfTextAtSize(yearLabel, 7);
    cursor.page.drawText(yearLabel, {
      x: pt.x - yearW / 2,
      y: boxBottomY + 10,
      size: 7,
      font: cursor.fontRegular,
      color: cursor.palette.textMuted,
    });
  }

  cursor.y = boxBottomY - 12;
}

/**
 * Generates an institutional A4 vector PDF for a single property intelligence report.
 */
export async function buildPropertyReportPdfBytes(
  options: PropertyReportPdfOptions
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const resolvedBranding = resolvePdfBranding(options.branding ?? null);
  const palette = createPdfPalette(rgb, resolvedBranding);

  const model = buildDossierModel(options.properties, options.lngLat);
  const taxSection = buildTaxSection(options.properties, options.lngLat);
  const planningSection = buildPlanningSection(options.properties, options.lngLat, {
    yearBuilt:
      options.constructionYear ??
      (options.properties?.yearBuilt as number | null | undefined) ??
      (options.properties?.constructionYear as number | null | undefined),
  });

  const generatedDate =
    options.generatedAt instanceof Date
      ? options.generatedAt
      : options.generatedAt
      ? new Date(options.generatedAt)
      : new Date();
  const safeDate = Number.isNaN(generatedDate.getTime()) ? new Date() : generatedDate;

  const pdfDoc = await PDFDocument.create();
  const brandName = resolvedBranding.isWhiteLabeled ? resolvedBranding.displayName : 'CapeWise';
  pdfDoc.setTitle(
    sanitizePdfText(`${brandName} Property Intelligence Report - Erf ${model.erfNumber}`)
  );
  pdfDoc.setAuthor(
    resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayName
      : 'CapeWise Spatial Intelligence Engine'
  );
  pdfDoc.setSubject(
    sanitizePdfText(`Property Intelligence Report: Erf ${model.erfNumber} (${model.allotmentArea})`)
  );
  pdfDoc.setCreationDate(safeDate);

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const cursor = createPdfCursor({
    pdfDoc,
    fontRegular,
    fontBold,
    palette,
    rgb,
  });

  // Cover Header Banner
  await drawBrandedHeaderBanner(cursor, {
    branding: resolvedBranding,
    title: resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayNameUpper
      : 'CAPEWISE URBAN PROPERTY INTELLIGENCE',
    subtitle: 'CAPE TOWN URBAN PROPERTY INTELLIGENCE REPORT',
    rightLines: [
      { text: 'SPATIAL RECORD', bold: true },
      { text: `DATE: ${safeDate.toISOString().slice(0, 10)} UTC` },
    ],
  });

  // =========================================================================
  // SECTION 1: PROPERTY CADASTRAL OVERVIEW
  // =========================================================================
  drawSectionHeading(cursor, '1. PROPERTY CADASTRAL OVERVIEW', undefined, 88);
  const cadastralBoxHeight = 64;
  const cadastralBottom = cursor.y - cadastralBoxHeight;
  cursor.page.drawRectangle({
    x: cursor.marginX,
    y: cadastralBottom,
    width: cursor.contentWidth,
    height: cadastralBoxHeight,
    color: palette.surfaceLight,
    borderColor: palette.dividerColor,
    borderWidth: 0.6,
  });

  const col2X = cursor.marginX + cursor.contentWidth / 2 + 8;
  const drawField = (x: number, y: number, label: string, value: string) => {
    cursor.page.drawText(sanitizePdfText(label.toUpperCase()), {
      x,
      y,
      size: 6.4,
      font: fontBold,
      color: palette.textMuted,
    });
    cursor.page.drawText(sanitizePdfText(value), {
      x,
      y: y - 11,
      size: 8.6,
      font: fontBold,
      color: palette.textDark,
    });
  };

  drawField(cursor.marginX + 10, cursor.y - 14, 'Property Reference', `ERF ${model.erfNumber} (${model.allotmentArea})`);
  drawField(col2X, cursor.y - 14, 'Zoning Classification', model.zoningCode);
  drawField(
    cursor.marginX + 10,
    cursor.y - 42,
    'Estimated Area',
    model.areaSqm !== null ? `${model.areaSqm.toFixed(1)} sqm` : UNKNOWN_LABEL
  );
  const hasValidLngLat =
    Array.isArray(options.lngLat) &&
    Number.isFinite(options.lngLat[0]) &&
    Number.isFinite(options.lngLat[1]);
  drawField(
    col2X,
    cursor.y - 42,
    'Coordinates (EPSG:4326 Lng/Lat)',
    hasValidLngLat
      ? `${options.lngLat[0].toFixed(5)}, ${options.lngLat[1].toFixed(5)}`
      : UNKNOWN_LABEL
  );
  cursor.y = cadastralBottom - 14;

  // =========================================================================
  // SECTION 2: VALUATION PROFILE & DECADAL TRAJECTORY
  // =========================================================================
  const hasHistory = model.history.length > 0;
  const historyAllEstimated = hasHistory && model.history.every((t) => t.estimated);

  drawSectionHeading(cursor, '2. VALUATION PROFILE & DECADAL TRAJECTORY', undefined, 100);
  drawKpiRow(cursor, [
    {
      label: 'Official Value (Base)',
      value: model.officialValueZar !== null ? formatCurrency(model.officialValueZar) : UNKNOWN_LABEL,
      tone: model.officialValueZar !== null ? 'success' : 'neutral',
    },
    {
      label: 'Annual Growth Momentum',
      value: !hasHistory
        ? UNKNOWN_LABEL
        : historyAllEstimated
        ? 'Estimated trajectory'
        : 'Recorded series',
      tone: hasHistory ? 'success' : 'neutral',
    },
    {
      label: 'Confidence Categorization',
      value: model.dataQuality.valuation === 'official' ? 'Official record' : UNKNOWN_LABEL,
      tone: model.dataQuality.valuation === 'official' ? 'success' : 'neutral',
    },
  ]);

  const historyRows = hasHistory
    ? model.history.map((point) => ({
        cells: [
          { text: String(point.year), bold: true },
          { text: formatCurrency(point.value) },
          {
            text: point.estimated
              ? 'Estimated back-calculation (official anchor)'
              : 'On record',
            muted: true,
          },
        ],
      }))
    : [
        {
          cells: [
            { text: '-', muted: true },
            { text: `${UNKNOWN_LABEL}: no official valuation history on record.`, muted: true },
            { text: 'Unavailable', muted: true },
          ],
        },
      ];

  drawWrappedTable(
    cursor,
    [
      { header: 'Year', width: 70 },
      { header: 'Historical / Estimated Value', width: 170 },
      { header: 'Market Comp Momentum', width: cursor.contentWidth - 240 },
    ],
    historyRows
  );

  drawValuationTrajectoryChart(cursor, model.history);

  // =========================================================================
  // SECTION 3: ENVIRONMENTAL RISK & COASTAL PROFILE
  // =========================================================================
  drawSectionHeading(cursor, '3. ENVIRONMENTAL RISK & COASTAL PROFILE', undefined, 90);
  const isFloodRisk = model.dataQuality.risk === 'derived-flood-flag';
  const zoningKnown = model.zoningCode !== 'N/A';

  const floodTone: PdfStatusTone =
    model.riskTrend === 'High'
      ? 'error'
      : model.riskTrend === 'Moderate'
      ? 'warning'
      : model.riskTrend === 'Low'
      ? 'success'
      : 'neutral';

  const floodBody =
    model.riskScore !== null
      ? `Risk classification is marked as ${model.riskTrend.toUpperCase()} (${model.riskScore}/100).${
          isFloodRisk
            ? ' The property falls near or within the City of Cape Town 1:100 year flood line buffer zones.'
            : ''
        }`
      : `${UNKNOWN_LABEL}: flood exposure is unassessed${
          !zoningKnown ? ' - insufficient zoning data' : ' - no flood-flag zoning signal on record'
        }.`;

  const coastBody =
    model.distanceToCoastKm !== null
      ? `Proximal seaside boundary: ${model.distanceToCoastKm} km from sea line (measured).`
      : `${UNKNOWN_LABEL}: no measured shoreline distance on record.`;

  drawCalloutBox(cursor, 'FLOOD HAZARD VULNERABILITY INDEX', floodBody, floodTone);
  drawCalloutBox(
    cursor,
    'COASTAL SEA-LEVEL & CLIMATE COMPLIANCE',
    coastBody,
    model.distanceToCoastKm !== null ? 'success' : 'neutral'
  );

  // =========================================================================
  // SECTION 4: UDZ TAX POSITION (ADVISORY)
  // =========================================================================
  drawSectionHeading(
    cursor,
    '4. UDZ TAX POSITION (ADVISORY)',
    'ILLUSTRATIVE - NOT TAX ADVICE',
    110
  );

  const udzEligibilityBody =
    !taxSection.coordValid || !taxSection.eligibility
      ? `${UNKNOWN_LABEL}: no valid parcel coordinates for UDZ assessment.`
      : taxSection.eligibility.isEligible
      ? `Inside UDZ: ${taxSection.eligibility.zoneName} - Section 13quad accelerated allowances may apply (advisory only; confirm with a registered tax practitioner).`
      : `Outside UDZ - nearest zone ${taxSection.eligibility.nearestZoneName}, approx ${(
          taxSection.eligibility.distanceMeters / 1000
        ).toFixed(1)} km away.`;

  drawCalloutBox(
    cursor,
    'SARS SECTION 13QUAD ELIGIBILITY',
    udzEligibilityBody,
    taxSection.eligibility?.isEligible ? 'success' : 'neutral'
  );

  drawKpiRow(cursor, [
    {
      label: 'Illustrative Capex (Refurb)',
      value: taxSection.illustration
        ? formatCurrency(taxSection.illustration.totalQualifyingCapexZar)
        : UNKNOWN_LABEL,
    },
    {
      label: 'Illustrative 5-Yr Tax Saving',
      value: taxSection.illustration
        ? formatCurrency(taxSection.illustration.totalTaxSavingsZar)
        : UNKNOWN_LABEL,
    },
    {
      label: 'Illustrative NPV of Saving',
      value: taxSection.illustration
        ? formatCurrency(taxSection.illustration.npvTaxSavingsZar)
        : UNKNOWN_LABEL,
    },
  ]);

  drawCalloutBox(
    cursor,
    'INDICATIVE BOUNDARY NOTICE (GAZETTE NO. 26860)',
    'Illustrative 5-year refurbishment example on a fixed R10m capex - not parcel data, not tax advice. UDZ boundaries in this report are INDICATIVE approximations - verify against Government Gazette No. 26860 before any filing.',
    'warning'
  );

  // =========================================================================
  // SECTION 5: STATUTORY DEVELOPMENT RIGHTS & HERITAGE CLEARANCE (ADVISORY)
  // =========================================================================
  drawSectionHeading(
    cursor,
    '5. STATUTORY DEVELOPMENT RIGHTS & HERITAGE CLEARANCE (ADVISORY)',
    'STATUTORY SCHEME - CITY OF CAPE TOWN DEVELOPMENT MANAGEMENT SCHEME (DMS 2015)',
    120
  );

  // 5.1 Heritage Protection Overlay Zone (HPOZ) & Section 34 NHRA Screener
  const heritage = planningSection.heritage;
  let heritageTone: PdfStatusTone = 'neutral';
  let heritageSummary = `${UNKNOWN_LABEL}: no valid parcel coordinates for heritage assessment.`;
  if (planningSection.coordValid && heritage) {
    if (heritage.verdict === 'INSIDE_MAPPED_HPOZ' || heritage.status === 'inside') {
      heritageTone = 'warning';
      heritageSummary = `Inside Promulgated HPOZ: ${heritage.zoneName} (${heritage.grade}, ${heritage.protectionTier} Heritage Protection). Statutory Trigger: Section 34 NHRA permit required for any alteration, addition, or demolition of structures older than 60 years.${
        heritage.proclamationGazette ? ` Proclamation: ${heritage.proclamationGazette}.` : ''
      }`;
    } else if (heritage.verdict === 'WITHIN_50M_BUFFER' || heritage.status === 'buffer_50m') {
      heritageTone = 'info';
      heritageSummary = `Adjacent to Promulgated HPOZ: Within 50m of ${heritage.zoneName} (${heritage.grade}). Advisory review: Contextual streetscape and height assessment recommended under MPBL s.162.`;
    } else {
      heritageTone = 'success';
      heritageSummary =
        'Outside Mapped HPOZ Extent - No mapped heritage overlay restrictions on record. Statutory Notice: Section 34 NHRA 60-year structure demolition protection applies province-wide regardless of overlay boundary.';
    }
    if (heritage.section34) {
      heritageSummary += ` | Section 34 Screener (${heritage.section34.source}${
        heritage.section34.yearBuilt ? `, Year: ${heritage.section34.yearBuilt}` : ''
      }): ${heritage.section34.advisoryNotice}`;
    }
  }

  ensurePageSpace(cursor, 24);
  if (heritage) {
    drawStatusPill(cursor.page, fontBold, palette, {
      x: cursor.marginX,
      y: cursor.y - 14,
      label: `HPOZ VERDICT: ${heritage.verdict}`,
      tone: heritageTone,
      maxWidth: 260,
    });
    cursor.y -= 20;
  }

  drawCalloutBox(
    cursor,
    'HERITAGE PROTECTION OVERLAY CLEARANCE (NHRA ACT 25 OF 1999)',
    heritageSummary,
    heritageTone
  );

  // 5.2 DMS 2015 Rights & Envelopes
  const rights = planningSection.developmentRights;
  if (rights) {
    drawKpiRow(cursor, [
      {
        label: 'Zoning Classification',
        value: rights.zoningCode,
        subtext: rights.zoningCategory,
      },
      {
        label: 'Site Coverage Ceiling',
        value: `${rights.coveragePct}%`,
        subtext: `Max ${rights.maxCoverageSqm.toLocaleString()} m2`,
      },
      {
        label: 'Max Permissible Bulk',
        value: `${rights.maxGfaSqm.toLocaleString()} m2`,
        subtext: 'Gross Floor Area (GFA)',
      },
    ]);

    if (rights.secondaryDwelling) {
      drawKpiRow(cursor, [
        {
          label: 'Second Dwelling Status',
          value: rights.secondaryDwelling.permitted ? 'Primary Right' : 'Consent Required',
          tone: rights.secondaryDwelling.permitted ? 'success' : 'warning',
        },
        {
          label: 'Max Floor Space',
          value: `${rights.secondaryDwelling.maxFootprintSqm} m2`,
        },
        {
          label: 'Height Limit',
          value: `${rights.secondaryDwelling.maxHeightRoofM}m`,
        },
        {
          label: 'Parking Required',
          value: `${rights.parkingStandard.secondaryDwellingBays} bay(s)`,
        },
      ]);
    }

    if (rights.commercialBulk) {
      drawKpiRow(cursor, [
        {
          label: 'Commercial Floor Factor',
          value: `FAR ${rights.commercialBulk.floorFactor.toFixed(1)}`,
        },
        {
          label: 'Commercial Max Height',
          value: `${rights.commercialBulk.maxHeightM}m`,
        },
        {
          label: 'Commercial Max GFA',
          value: `${rights.commercialBulk.maxPermissibleGfaSqm.toLocaleString()} m2`,
        },
      ]);

      drawCalloutBox(
        cursor,
        'COMMERCIAL PERMITTED USES',
        rights.commercialBulk.primaryUses.join(', '),
        'neutral'
      );
    }

    drawKpiRow(cursor, [
      {
        label: 'Street Boundary Setback',
        value: `${rights.setbacks.streetSetbackM.toFixed(1)}m`,
      },
      {
        label: 'Common Boundary Setback',
        value: `${rights.setbacks.commonSetbackM.toFixed(1)}m`,
      },
      {
        label: 'Rear Boundary Setback',
        value: `${rights.setbacks.rearSetbackM.toFixed(1)}m`,
      },
    ]);
  }

  drawCalloutBox(
    cursor,
    'STATUTORY DEVELOPMENT MANAGEMENT SCHEME DISCLAIMER',
    'Development rights are governed by the City of Cape Town Development Management Scheme (DMS 2015). Confirm all rights, zoning certificates, and setbacks with the City of Cape Town before submitting building plans or financial commitments.',
    'warning'
  );

  // =========================================================================
  // SECTION 6: SECTIONAL TITLE & STRATA DUE-DILIGENCE (BUYER PACK)
  // =========================================================================
  const strataSection = buildStrataSection(options.properties, {
    selectedUnitId: options.strataUnitId,
    budgetInputs: options.strataBudgetInputs,
  });

  if (strataSection) {
    drawSectionHeading(cursor, '6. Sectional Title & Strata Due-Diligence (Buyer Pack)');

    const pqTone: PdfStatusTone =
      strataSection.pqIntegrityStatus === 'BALANCED'
        ? 'success'
        : strataSection.pqIntegrityStatus === 'PQ_ROUNDING_DISCREPANCY'
          ? 'warning'
          : strataSection.pqIntegrityStatus === 'PQ_SUM_INTEGRITY_VIOLATION'
            ? 'error'
            : 'neutral';

    drawKpiRow(cursor, [
      {
        label: 'Scheme Reference',
        value: `${strataSection.schemeName} (${strataSection.schemeNumber})`,
        subtext: `${strataSection.status} | ${strataSection.provenance}`,
      },
      {
        label: 'PQ Integrity Sum',
        value:
          strataSection.pqSum !== null
            ? `${(strataSection.pqSum * 100).toFixed(4)}%`
            : UNKNOWN_LABEL,
        subtext: strataSection.pqIntegrityStatus ?? UNKNOWN_LABEL,
        tone: pqTone,
      },
      {
        label: 'Registered Sections',
        value: `${strataSection.totalSections} sections`,
        subtext:
          strataSection.totalFloorAreaSqm !== null
            ? `${strataSection.totalFloorAreaSqm.toLocaleString()} m2 | Reg ${strataSection.registrationDate ?? 'N/A'}`
            : `Reg ${strataSection.registrationDate ?? 'N/A'}`,
      },
    ]);

    if (strataSection.selectedUnit) {
      const unit = strataSection.selectedUnit;
      const valText =
        unit.municipalValuationZar !== null
          ? formatCurrency(unit.municipalValuationZar)
          : unit.derivedValuationZar !== null
            ? `${formatCurrency(unit.derivedValuationZar)} (Derived)`
            : UNKNOWN_LABEL;

      drawKpiRow(cursor, [
        {
          label: `Section ${unit.sectionNumber}${unit.doorNumber ? ` (${unit.doorNumber})` : ''}`,
          value: `PQ ${(unit.participationQuota * 100).toFixed(4)}%`,
          subtext: `${unit.floorAreaM2} m2 | ${unit.useType}`,
        },
        {
          label: 'Unit Valuation & Rates Provenance',
          value: valText,
          subtext: unit.ratesProvenance,
        },
        {
          label: 'CoCT FY2025 Monthly Rates',
          value:
            unit.monthlyMunicipalRatesZar !== null
              ? formatCurrency(unit.monthlyMunicipalRatesZar)
              : UNKNOWN_LABEL,
          subtext: 'City of Cape Town GV2025 tariff',
        },
      ]);

      if (strataSection.budgetInputs) {
        drawKpiRow(cursor, [
          {
            label: 'Monthly Admin Levy (Modeled)',
            value: formatCurrency(unit.holdingCosts.monthlyAdminLevyZar),
            subtext: 'User-modeled advisory estimate',
          },
          {
            label: 'CSOS 10-Yr Reserve (STSMA Reg 2)',
            value: formatCurrency(unit.holdingCosts.monthlyReserveContributionZar),
            subtext: 'User-modeled advisory estimate',
          },
          {
            label: 'Special Levy (Monthly Share)',
            value: formatCurrency(unit.holdingCosts.monthlySpecialLevyZar),
          },
          {
            label: 'Combined Monthly Holding Cost',
            value:
              unit.holdingCosts.combinedMonthlyHoldingCostZar !== null
                ? formatCurrency(unit.holdingCosts.combinedMonthlyHoldingCostZar)
                : UNKNOWN_LABEL,
            subtext: 'Levy + Reserve + CoCT Rates',
            tone: unit.holdingCosts.combinedMonthlyHoldingCostZar !== null ? 'info' : 'warning',
          },
        ]);
      }

      drawCalloutBox(
        cursor,
        'ADVISORY BUDGET NOTICE',
        strataSection.budgetAdvisoryLabel,
        'neutral'
      );

      if (unit.exclusiveUseAreas.length > 0) {
        drawWrappedTable(
          cursor,
          [
            { header: 'EUA Identifier', width: 95 },
            { header: 'Type', width: 85 },
            { header: 'Floor Area', width: 80, align: 'right' },
            { header: 'Statutory Origin', width: cursor.contentWidth - 260 },
          ],
          unit.exclusiveUseAreas.map((eua) => ({
            cells: [
              { text: eua.euaIdentifier, bold: true },
              eua.euaType,
              eua.floorAreaM2 !== null ? `${eua.floorAreaM2} m2` : 'Unknown',
              {
                text: eua.isUnrecordedRule
                  ? 'BODY_CORPORATE_RULE_UNRECORDED (STSMA Section 10 Warning)'
                  : 'NOTARIAL_DEED_OF_CESSION',
                pillTone: eua.isUnrecordedRule ? 'warning' : 'success',
              },
            ],
          }))
        );
      }
    }

    drawCalloutBox(
      cursor,
      'STSMA SECTION 10 EXCLUSIVE USE AREA DISCLAIMER',
      strataSection.euaDisclaimer,
      'warning'
    );
  }

  // Standardized repeatable footers on all pages
  drawStandardizedFooters(pdfDoc, {
    fontRegular,
    fontBold,
    palette,
    statutoryNotice: `CONFIDENTIALITY & CAVEAT: Prepared for ${resolvedBranding.displayName}. Figures appear only where official records exist; unknown fields stay unknown.`,
    secondaryLine: `ERF ${model.erfNumber} (${model.allotmentArea})  |  COORDS: [${options.lngLat[0].toFixed(5)}, ${options.lngLat[1].toFixed(5)}]  |  GENERATED: ${safeDate.toISOString().slice(0, 10)}`,
    customDisclaimer: resolvedBranding.customDisclaimer,
  });

  return await pdfDoc.save();
}
