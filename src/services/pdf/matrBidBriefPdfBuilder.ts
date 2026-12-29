/**
 * ============================================================
 * FILE: src/services/pdf/matrBidBriefPdfBuilder.ts
 * PURPOSE:
 *   Deterministic A4 vector PDF builder for the Municipal Asset Transfer
 *   Regulations (MATR) Bid Underwriting Brief exported from /app/disposals.
 *   Renders disposal terms, fail-closed DMS 2015 bulk/parking rights,
 *   canonical coctFY2025() municipal rates, SARS Section 13quat UDZ
 *   eligibility, live HousingSuitabilityService MCDA criteria breakdowns,
 *   MATR compliance checklist, mandatory GV2025/MATR disclaimers, CoCT Open
 *   Data Policy attribution, and cryptographic verification block for /verify.
 *
 * RESPONSIBILITIES:
 *   - Dynamically import pdf-lib so initial client bundles stay free of vendor-pdf
 *   - Render branded MATR Bid Underwriting Brief header with tenant white-label support
 *   - Fail closed by rendering "Unavailable" whenever cadastre match, zoning,
 *     erf extent, or reserve price is missing
 *   - Render Section 1: Municipal Disposal & Cadastral Summary
 *   - Render Section 2: DMS 2015 Bulk Rights & Parking Relief
 *   - Render Section 3: Statutory Municipal Rates (coctFY2025) & UDZ Eligibility
 *   - Render Section 4: Live Housing Suitability MCDA Breakdown
 *   - Render Section 5: MATR Due-Diligence Checklist & Disclaimers
 *   - Render Section 6: Cryptographic Verification Block (/verify)
 *
 * ARCHITECTURE ROLE:
 *   Lazy client/Node PDF builder invoked on demand by DisposalUnderwritingDrawer.
 *
 * KEY ELEMENTS:
 *   - MatrBidBriefPdfOptions
 *   - buildMatrBidBriefPdfBytes(options): Promise<Uint8Array>
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamically imported inside buildMatrBidBriefPdfBytes)
 *   - @/types/disposals (MunicipalDisposalRecord, DisposalCommercialClearance)
 *   - @/services/branding/pdfBrandingAdapter (resolvePdfBranding)
 *   - @/services/pdf/pdfLayoutPrimitives
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input:  MatrBidBriefPdfOptions (disposal, commercialClearance, sealShortCode?, sealDigest?, branding?, generatedAt?)
 *   Output: Uint8Array containing deterministic A4 vector PDF bytes
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for municipal disposal workbench MATR PDF handoff.
 *
 * AI AGENT NOTES:
 *   - Keep pdf-lib dynamically imported inside buildMatrBidBriefPdfBytes.
 *   - Never hardcode municipal rates; read ratesEstimate computed via coctFY2025().
 *   - Never include internal governance markers in PDF copy.
 * ============================================================
 */

import type {
  DisposalCommercialClearance,
  MunicipalDisposalRecord,
} from '@/types/disposals';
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
  drawWrappedTable,
  ensurePageSpace,
  sanitizePdfText,
  wrapPdfTextByWidth,
  type PdfStatusTone,
} from '@/services/pdf/pdfLayoutPrimitives';
import { formatZar } from '@/utils/formatters';

export interface MatrBidBriefPdfOptions {
  disposal: MunicipalDisposalRecord;
  commercialClearance?: DisposalCommercialClearance | null;
  attribution?: string;
  gv2025Disclaimer?: string;
  matrDisclaimer?: string;
  sealShortCode?: string | null;
  sealDigest?: string | null;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  generatedAt?: Date | string;
}

const DEFAULT_ATTRIBUTION =
  'City of Cape Town Open Data Portal — Property Management, Corporate GIS, Urban Mobility & Transport Directorates (City of Cape Town Open Data Policy, approved 3 December 2020).';
const DEFAULT_GV2025_DISCLAIMER =
  'Indicative municipal rates estimate derived via CoCT FY2025 tariff schedule (GV2025). Verify against the official City of Cape Town Valuation Roll and rates clearance certificate before bidding.';
const DEFAULT_MATR_DISCLAIMER =
  'Advisory screening brief only. Municipal land disposals are governed by the Municipal Asset Transfer Regulations (MATR) and City of Cape Town Immovable Property By-Law; this brief is not legal, financial, or tender advice and does not constitute bid submission.';

const MATR_CHECKLIST_ITEMS: ReadonlyArray<{ item: string; reference: string; status: string }> = [
  {
    item: 'Verify Council resolution and public participation record for capital asset transfer',
    reference: 'MATR Reg. 5 & 7',
    status: 'PENDING',
  },
  {
    item: 'Confirm Surveyor-General diagram, servitudes, and title deed restrictive conditions',
    reference: 'Deeds Registries Act',
    status: 'PENDING',
  },
  {
    item: 'Confirm DMS 2015 zoning certificate, overlay zones, and PT1/PT2 parking relief',
    reference: 'CoCT MPBL (2015)',
    status: 'PENDING',
  },
  {
    item: 'Obtain latest GV2025 municipal valuation roll extract and rates clearance estimate',
    reference: 'MPRA Act 6 of 2004',
    status: 'PENDING',
  },
  {
    item: 'Verify SARS Section 13quat UDZ municipal certificate eligibility if claiming depreciation',
    reference: 'Income Tax Act s13quat',
    status: 'PENDING',
  },
];

function formatDateLabel(isoString?: string | Date | null): string {
  const date =
    isoString instanceof Date
      ? isoString
      : isoString
        ? new Date(isoString)
        : new Date();
  if (Number.isNaN(date.getTime())) return String(isoString ?? '');
  return date.toISOString().slice(0, 10);
}

function formatNumberOrUnavailable(val: number | null | undefined, suffix = ''): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 'Unavailable';
  return `${Math.round(val).toLocaleString('en-ZA')}${suffix}`;
}

function formatZarOrUnavailable(val: number | null | undefined): string {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return 'Unavailable';
  return formatZar(val, { fallback: 'Unavailable' });
}

function mapSuitabilityStatusToTone(status: string): PdfStatusTone {
  switch (status) {
    case 'favourable':
      return 'success';
    case 'neutral':
      return 'info';
    case 'restrictive':
      return 'warning';
    case 'unavailable':
    default:
      return 'neutral';
  }
}

/**
 * Generates an A4 vector PDF for a Municipal Asset Transfer Regulations (MATR)
 * Bid Underwriting Brief. Uses dynamic `pdf-lib` import to preserve lazy chunks.
 */
export async function buildMatrBidBriefPdfBytes(
  options: MatrBidBriefPdfOptions,
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const { disposal } = options;
  const resolvedBranding = resolvePdfBranding(options.branding ?? null);
  const palette = createPdfPalette(rgb, resolvedBranding);
  const dateLabel = formatDateLabel(options.generatedAt);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(
    sanitizePdfText(`MATR Bid Underwriting Brief — Erf ${disposal.erfNumber}, ${disposal.suburb}`),
  );
  pdfDoc.setAuthor(resolvedBranding.displayName);
  pdfDoc.setSubject('Municipal Property Disposal Underwriting Brief (MATR)');
  pdfDoc.setCreator('CapeWise Property Intelligence');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  const cursor = createPdfCursor({
    pdfDoc,
    fontRegular,
    fontBold,
    palette,
    rgb,
  });

  await drawBrandedHeaderBanner(cursor, {
    branding: resolvedBranding,
    title: resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayNameUpper
      : 'MATR BID UNDERWRITING BRIEF',
    subtitle: sanitizePdfText(
      `ERF ${disposal.erfNumber} — ${disposal.suburb.toUpperCase()} | ${disposal.disposalMethod.toUpperCase()}`,
    ),
    rightLines: [
      { text: `GENERATED: ${dateLabel}`, bold: true },
      {
        text: `CADASTRE: ${disposal.cadastreMatchStatus === 'MATCHED' ? 'MATCHED' : 'UNMATCHED'}`,
      },
      ...(options.sealShortCode ? [{ text: `SEAL: ${options.sealShortCode}`, bold: true }] : []),
    ],
  });

  // Commercial clearance notice when gated
  if (options.commercialClearance && !options.commercialClearance.approved) {
    const noticeLines = wrapPdfTextByWidth(
      sanitizePdfText(options.commercialClearance.notice),
      fontRegular,
      8,
      cursor.contentWidth - 20,
    );
    const boxH = Math.max(28, noticeLines.length * 11 + 12);
    ensurePageSpace(cursor, boxH + 10);
    cursor.page.drawRectangle({
      x: cursor.marginX,
      y: cursor.y - boxH,
      width: cursor.contentWidth,
      height: boxH,
      color: palette.alertAmberBg,
      borderColor: palette.alertAmberBorder,
      borderWidth: 0.75,
    });
    let textY = cursor.y - 13;
    for (const line of noticeLines) {
      cursor.page.drawText(line, {
        x: cursor.marginX + 10,
        y: textY,
        size: 8,
        font: fontRegular,
        color: palette.alertAmberText,
      });
      textY -= 11;
    }
    cursor.y -= boxH + 12;
  }

  // Section 1: Municipal Disposal & Cadastral Summary
  drawSectionHeading(cursor, '1. MUNICIPAL DISPOSAL & CADASTRAL SUMMARY', undefined, 90);
  drawWrappedTable(
    cursor,
    [
      { header: 'Field', width: 165 },
      { header: 'Value', width: cursor.contentWidth - 265 },
      { header: 'Status', width: 100 },
    ],
    [
      {
        cells: [
          { text: 'Erf Number', bold: true },
          { text: sanitizePdfText(disposal.erfNumber) },
          { text: 'SOURCE ODP', pillTone: 'info' },
        ],
      },
      {
        cells: [
          { text: 'Suburb / Allotment', bold: true },
          { text: sanitizePdfText(disposal.suburb) },
          { text: 'SOURCE ODP', pillTone: 'info' },
        ],
      },
      {
        cells: [
          { text: 'Cadastre Match', bold: true },
          {
            text:
              disposal.cadastreMatchStatus === 'MATCHED'
                ? `Matched (${disposal.cadastreParcelId ?? 'Verified'})`
                : 'UNMATCHED_CADASTRE (excluded from spatial plotting)',
          },
          {
            text: disposal.cadastreMatchStatus === 'MATCHED' ? 'MATCHED' : 'UNMATCHED',
            pillTone: disposal.cadastreMatchStatus === 'MATCHED' ? 'success' : 'warning',
          },
        ],
      },
      {
        cells: [
          { text: 'Disposal Method', bold: true },
          { text: sanitizePdfText(disposal.disposalMethod) },
          { text: 'MATR', pillTone: 'neutral' },
        ],
      },
      {
        cells: [
          { text: 'Reserve Price', bold: true },
          { text: formatZarOrUnavailable(disposal.reservePriceZar) },
          {
            text: disposal.reservePriceZar ? 'PUBLISHED' : 'UNAVAILABLE',
            pillTone: disposal.reservePriceZar ? 'info' : 'neutral',
          },
        ],
      },
      {
        cells: [
          { text: 'Erf Extent', bold: true },
          { text: formatNumberOrUnavailable(disposal.erfAreaSqm, ' m2') },
          {
            text: disposal.erfAreaSqm ? 'CADASTRE' : 'UNAVAILABLE',
            pillTone: disposal.erfAreaSqm ? 'success' : 'neutral',
          },
        ],
      },
      {
        cells: [
          { text: 'DMS 2015 Zoning', bold: true },
          { text: disposal.zoningCode ? sanitizePdfText(disposal.zoningCode) : 'Unavailable' },
          {
            text: disposal.zoningCode ? 'VERIFIED' : 'UNAVAILABLE',
            pillTone: disposal.zoningCode ? 'success' : 'neutral',
          },
        ],
      },
      {
        cells: [
          { text: 'Coordinates (EPSG:4326)', bold: true },
          {
            text: disposal.centroid
              ? `${disposal.centroid[0].toFixed(5)}, ${disposal.centroid[1].toFixed(5)}`
              : 'Unavailable',
          },
          {
            text: disposal.centroid ? 'WGS84' : 'UNAVAILABLE',
            pillTone: disposal.centroid ? 'success' : 'neutral',
          },
        ],
      },
    ],
  );

  // Section 2: DMS 2015 Bulk Rights & Parking Relief
  drawSectionHeading(cursor, '2. DMS 2015 DEVELOPMENT RIGHTS & BULK ECONOMICS', undefined, 90);
  const uw = disposal.underwriting;
  drawWrappedTable(
    cursor,
    [
      { header: 'Underwriting Metric', width: 185 },
      { header: 'Computed Output', width: 185 },
      { header: 'Basis', width: cursor.contentWidth - 370 },
    ],
    [
      {
        cells: [
          { text: 'Max Permissible GFA', bold: true },
          { text: formatNumberOrUnavailable(uw.maxGfaSqm, ' m2') },
          { text: 'DMS 2015 Bulk', muted: true },
        ],
      },
      {
        cells: [
          { text: 'Coverage Ceiling', bold: true },
          { text: formatNumberOrUnavailable(uw.coveragePct, '%') },
          { text: 'DMS 2015 Coverage', muted: true },
        ],
      },
      {
        cells: [
          { text: 'Max Coverage Footprint', bold: true },
          { text: formatNumberOrUnavailable(uw.maxCoverageSqm, ' m2') },
          { text: 'Erf Extent x Coverage', muted: true },
        ],
      },
      {
        cells: [
          { text: 'Reserve Price / Bulk m2', bold: true },
          { text: formatZarOrUnavailable(uw.reservePricePerBulkSqmZar), bold: true },
          { text: 'Reserve / Max GFA', muted: true },
        ],
      },
      {
        cells: [
          { text: 'Parking Zone Relief', bold: true },
          { text: disposal.spatialContext.parkingZone ?? 'Unavailable' },
          { text: sanitizePdfText(disposal.spatialContext.parkingZoneName ?? 'No zone join'), muted: true },
        ],
      },
      {
        cells: [
          { text: 'Baseline Parking Bays', bold: true },
          { text: formatNumberOrUnavailable(uw.parkingBaysRequired, ' bays') },
          { text: 'PT1 / PT2 / Standard', muted: true },
        ],
      },
    ],
  );

  // Section 3: Statutory Municipal Rates (coctFY2025) & Section 13quat UDZ
  drawSectionHeading(cursor, '3. MUNICIPAL RATES (FY2025) & SECTION 13QUAT UDZ', undefined, 90);
  const rates = uw.ratesEstimate;
  const udz = disposal.spatialContext.udz;
  drawWrappedTable(
    cursor,
    [
      { header: 'Statutory Parameter', width: 185 },
      { header: 'Value', width: 185 },
      { header: 'Source / Reference', width: cursor.contentWidth - 370 },
    ],
    [
      {
        cells: [
          { text: 'Estimated Monthly Rates', bold: true },
          { text: rates ? formatZar(rates.monthlyPropertyRatesZar) : 'Unavailable', bold: true },
          { text: rates ? sanitizePdfText(rates.formulaReference) : 'Requires valuation & zoning', muted: true },
        ],
      },
      {
        cells: [
          { text: 'Monthly Utility Overhead', bold: true },
          { text: rates ? formatZar(rates.totalMonthlyUtilityEstimateZar) : 'Unavailable' },
          { text: 'CoCT FY2025 Fixed Tariffs', muted: true },
        ],
      },
      {
        cells: [
          { text: 'Section 13quat UDZ Status', bold: true },
          {
            text: udz
              ? udz.isEligible
                ? `Eligible (${udz.zoneName})`
                : 'Outside UDZ Boundary'
              : 'Unavailable',
          },
          { text: 'Income Tax Act s13quat', muted: true },
        ],
      },
      {
        cells: [
          { text: 'Distance to Nearest UDZ', bold: true },
          {
            text: udz
              ? `${udz.distanceMeters.toLocaleString('en-ZA')} m (${udz.nearestZoneName})`
              : 'Unavailable',
          },
          { text: 'Indicative Spatial Join', muted: true },
        ],
      },
      {
        cells: [
          { text: 'Nearest MyCiTi Stop', bold: true },
          {
            text:
              disposal.spatialContext.nearestTransitDistanceM !== null
                ? `${disposal.spatialContext.nearestTransitDistanceM.toLocaleString('en-ZA')} m (${disposal.spatialContext.nearestTransitStopName ?? 'MyCiTi'})`
                : 'Unavailable',
          },
          { text: 'cct-myciti-stations', muted: true },
        ],
      },
    ],
  );

  // Section 4: Live Housing Suitability MCDA Breakdown
  drawSectionHeading(cursor, '4. LIVE HOUSING SUITABILITY ASSESSMENT', undefined, 90);
  const hs = uw.housingSuitability;
  if (!hs) {
    ensurePageSpace(cursor, 24);
    cursor.page.drawText(
      'Housing suitability evaluation is Unavailable because this disposal parcel has no verified cadastre match.',
      {
        x: cursor.marginX,
        y: cursor.y - 10,
        size: 8.5,
        font: fontRegular,
        color: palette.textMuted,
      },
    );
    cursor.y -= 24;
  } else {
    drawWrappedTable(
      cursor,
      [
        { header: 'Criterion', width: 125 },
        { header: 'Score', width: 52, align: 'right' },
        { header: 'Status', width: 82 },
        { header: 'Evidence Note', width: cursor.contentWidth - 259 },
      ],
      hs.breakdown.map((b) => ({
        cells: [
          { text: sanitizePdfText(b.criterion), bold: true },
          { text: b.status === 'unavailable' ? 'N/A' : `${b.rawScore}/100` },
          {
            text: b.status.toUpperCase(),
            pillTone: mapSuitabilityStatusToTone(b.status),
          },
          { text: sanitizePdfText(b.contributionNote), muted: b.status === 'unavailable' },
        ],
      })),
    );
  }

  // Section 5: MATR Compliance Checklist & Mandatory Disclaimers
  drawSectionHeading(cursor, '5. MATR DUE-DILIGENCE CHECKLIST & STATUTORY DISCLAIMERS', undefined, 90);
  drawWrappedTable(
    cursor,
    [
      { header: 'Checklist Requirement', width: cursor.contentWidth - 220 },
      { header: 'Statutory Reference', width: 135 },
      { header: 'Status', width: 85 },
    ],
    MATR_CHECKLIST_ITEMS.map((c) => ({
      cells: [
        { text: sanitizePdfText(c.item) },
        { text: sanitizePdfText(c.reference), muted: true },
        { text: c.status, pillTone: 'warning' as PdfStatusTone },
      ],
    })),
  );

  const disclaimerTexts = [
    `Attribution: ${options.attribution ?? DEFAULT_ATTRIBUTION}`,
    `GV2025 Notice: ${options.gv2025Disclaimer ?? DEFAULT_GV2025_DISCLAIMER}`,
    `MATR Notice: ${options.matrDisclaimer ?? DEFAULT_MATR_DISCLAIMER}`,
  ];

  for (const text of disclaimerTexts) {
    const lines = wrapPdfTextByWidth(sanitizePdfText(text), fontRegular, 7.5, cursor.contentWidth);
    ensurePageSpace(cursor, lines.length * 10.5 + 6);
    for (const line of lines) {
      cursor.page.drawText(line, {
        x: cursor.marginX,
        y: cursor.y,
        size: 7.5,
        font: fontRegular,
        color: palette.textMuted,
      });
      cursor.y -= 10.5;
    }
    cursor.y -= 4;
  }

  // Section 6: Cryptographic Verification Block (/verify)
  ensurePageSpace(cursor, 76);
  drawSectionHeading(cursor, '6. CRYPTOGRAPHIC SEAL & AUTHENTICITY VERIFICATION', undefined, 60);

  const sealBoxH = 48;
  cursor.page.drawRectangle({
    x: cursor.marginX,
    y: cursor.y - sealBoxH,
    width: cursor.contentWidth,
    height: sealBoxH,
    color: palette.surfaceSubtle,
    borderColor: palette.borderStrong,
    borderWidth: 0.75,
  });

  const shortCodeLine = options.sealShortCode
    ? `Verification Short Code: ${options.sealShortCode}  |  Verify at: /verify/${options.sealShortCode}`
    : 'Verification Short Code: Pending server seal registration  |  Verify at: /verify';
  const digestLine = options.sealDigest
    ? `SHA-256 Digest: ${options.sealDigest}`
    : 'SHA-256 Digest: Bound to sealed PDF artifact bytes on registration via ReportSealEngine.';

  cursor.page.drawText(sanitizePdfText(shortCodeLine), {
    x: cursor.marginX + 10,
    y: cursor.y - 16,
    size: 8,
    font: fontBold,
    color: palette.textDark,
  });
  cursor.page.drawText(sanitizePdfText(digestLine), {
    x: cursor.marginX + 10,
    y: cursor.y - 32,
    size: 7,
    font: fontMono,
    color: palette.textBody,
  });
  cursor.y -= sealBoxH + 10;

  drawStandardizedFooters(pdfDoc, {
    fontRegular,
    fontBold,
    palette,
    statutoryNotice:
      'MATR BID BRIEF: Advisory underwriting brief only. Rates adhere to CoCT MPRA FY2025 schedules. Verify title deeds, zoning, and MATR tender rules prior to bidding.',
    secondaryLine: `ERF: ${disposal.erfNumber}  |  SUBURB: ${disposal.suburb}  |  GENERATED: ${dateLabel}`,
    customDisclaimer: resolvedBranding.customDisclaimer,
  });

  return await pdfDoc.save();
}
