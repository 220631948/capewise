/**
 * ============================================================
 * FILE: src/services/hospitality/HospitalityPortfolioPdfService.ts
 * PURPOSE:
 *   Server-side multi-parcel STR & Hospitality Portfolio Comparison PDF builder
 *   using PdfDocumentEngine over pdf-lib, cryptographically sealed via
 *   ReportSealEngine (reportType: 'str_hospitality_portfolio_memo') and
 *   persisted in ReportSealStore for public verification on /verify.
 *
 * RESPONSIBILITIES:
 *   - Build multi-page A4 vector PDFs with executive metrics, ranked portfolio
 *     screening table, room-count & rates reclassification sensitivity table,
 *     cryptographic SHA-256 seal box, and Planning Profession Act 36 of 2002
 *     Section 41 safe-harbor disclaimer
 *   - Enforce deterministic PDF metadata timestamps for SHA-256 stability
 *   - Exclude all PII and internal governance markers from generated PDFs
 *   - Bind the final PDF bytes to a ReportSealRecord via
 *     createReportSealRecordWithArtifact and save via ReportSealStore
 *
 * ARCHITECTURE ROLE:
 *   Consumed by POST /api/hospitality/export-pdf in hospitalityRoutes.ts.
 *   Server-only module so client chunks never pull pdf-lib or node:crypto.
 *
 * KEY ELEMENTS:
 *   - HospitalityPortfolioPdfInput, HospitalityPortfolioPdfOptions
 *   - generateHospitalityPortfolioPdf()
 *
 * DEPENDENCIES:
 *   - pdf-lib (PDFDocument, rgb, StandardFonts)
 *   - ../pdf/pdfDocumentEngine (PdfDocumentEngine, PdfDrawRecord)
 *   - ../reports/ReportSealEngine (createReportSealRecord, createReportSealRecordWithArtifact)
 *   - ../reports/ReportSealStore (ReportSealStore)
 *   - ../branding/pdfBrandingAdapter (resolvePdfBranding, embedBrandingLogoInPdf)
 *   - ./HospitalityScreeningEngine (HOSPITALITY_STATUTORY_DISCLAIMER, buildRoomCountSensitivityMatrix)
 *
 * DATA FLOW:
 *   Input:  Screened portfolio results, scenario metadata, assumptions, tenantId
 *   Output: { pdfBytes, sealRecord, drawRecords }
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for /app/hospitality sealed portfolio memo export.
 * ============================================================
 */

import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import {
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
  type PdfDrawRecord,
  type SealBoxLine,
  type StatusPillColors,
} from '../pdf/pdfDocumentEngine';
import {
  createReportSealRecord,
  createReportSealRecordWithArtifact,
} from '../reports/ReportSealEngine';
import { ReportSealStore, type ReportSealStoreDeps } from '../reports/ReportSealStore';
import type { CanonicalSealPayload, ReportSealRecord } from '../reports/types';
import {
  embedBrandingLogoInPdf,
  resolvePdfBranding,
  tryFetchLogoPngBytes,
} from '../branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '../branding/types';
import {
  HOSPITALITY_STATUTORY_DISCLAIMER,
  buildRoomCountSensitivityMatrix,
} from './HospitalityScreeningEngine';
import type {
  HospitalityComplianceStatus,
  HospitalityScreenedParcel,
  RoomCountSensitivityRow,
  SeasonalYieldAssumptions,
} from '../../types/hospitality';

export interface HospitalityPortfolioPdfInput {
  scenarioName: string;
  tenantId: string;
  generatedAt: string;
  assumptions: SeasonalYieldAssumptions;
  results: HospitalityScreenedParcel[];
  focalParcelErfId?: string;
  sensitivityRows?: RoomCountSensitivityRow[];
}

export interface HospitalityPortfolioPdfOptions {
  sealStoreDb?: ReportSealStoreDeps['db'];
  generatedByUserId?: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  onDrawRecords?: (records: readonly PdfDrawRecord[]) => void;
}

export interface HospitalityPortfolioPdfResult {
  pdfBytes: Uint8Array;
  sealRecord: ReportSealRecord;
  drawRecords: readonly PdfDrawRecord[];
}

const MARGIN = 36;
const surfaceLight = rgb(0.96, 0.97, 0.98);
const altRowBg = rgb(0.98, 0.99, 1.0);
const rowBg = rgb(1, 1, 1);
const dividerColor = rgb(0.84, 0.88, 0.92);
const textDark = rgb(0.10, 0.14, 0.19);
const textMuted = rgb(0.42, 0.46, 0.52);
const highlightBg = rgb(0.99, 0.96, 0.89);

function formatZar(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'N/A';
  const sign = value < 0 ? '-' : '';
  const rounded = Math.round(Math.abs(value));
  return `${sign}R ${rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

function formatPct(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'N/A';
  return `${value.toFixed(2)}%`;
}

function statusPillColors(status: HospitalityComplianceStatus): StatusPillColors {
  switch (status) {
    case 'PRIMARY_RIGHT':
      return {
        bg: rgb(0.88, 0.97, 0.92),
        border: rgb(0.16, 0.65, 0.42),
        text: rgb(0.06, 0.36, 0.22),
      };
    case 'ADDITIONAL_USE':
      return {
        bg: rgb(0.90, 0.95, 0.99),
        border: rgb(0.05, 0.55, 0.80),
        text: rgb(0.03, 0.32, 0.50),
      };
    case 'CONSENT_REQUIRED':
      return {
        bg: rgb(0.99, 0.95, 0.86),
        border: rgb(0.85, 0.55, 0.08),
        text: rgb(0.48, 0.28, 0.02),
      };
    case 'REZONING_REQUIRED':
      return {
        bg: rgb(0.99, 0.90, 0.90),
        border: rgb(0.80, 0.20, 0.20),
        text: rgb(0.52, 0.08, 0.08),
      };
    default:
      return {
        bg: rgb(0.93, 0.94, 0.96),
        border: rgb(0.60, 0.64, 0.70),
        text: rgb(0.28, 0.32, 0.38),
      };
  }
}

function shortStatusLabel(status: HospitalityComplianceStatus): string {
  switch (status) {
    case 'PRIMARY_RIGHT':
      return 'PRIMARY';
    case 'ADDITIONAL_USE':
      return 'ADD. USE';
    case 'CONSENT_REQUIRED':
      return 'S42(i) CONSENT';
    case 'REZONING_REQUIRED':
      return 'REZONING';
    default:
      return 'UNAVAILABLE';
  }
}

function buildCanonicalPayload(input: HospitalityPortfolioPdfInput): CanonicalSealPayload {
  const lead = input.results[0];
  const totalValuation = input.results.reduce(
    (sum, item) => sum + (item.marketValueZar ?? 0),
    0
  );
  const totalMonthlyCommRates = input.results.reduce(
    (sum, item) => sum + (item.ratesDelta?.fy2026_27.commercialMonthlyZar ?? 0),
    0
  );

  return {
    erfNumber:
      input.results.length === 1 && lead
        ? lead.erfNumber
        : `PORTFOLIO-${input.results.length}-ERVEN`,
    allotmentArea: lead?.suburb || 'City of Cape Town',
    valuationZar: Math.round(totalValuation),
    monthlyRatesZar: Math.round(totalMonthlyCommRates),
    zoningCode:
      input.results.length === 1 && lead?.zoningCode
        ? lead.zoningCode
        : 'MULTI_PARCEL_STR',
    coordinates: lead?.centroid ?? [18.4241, -33.9249],
    generatedAt: input.generatedAt,
    tenantId: input.tenantId,
  };
}

/**
 * Generates a multi-page vector STR Portfolio Comparison Memo PDF via
 * PdfDocumentEngine, binds the final bytes to a SHA-256 ReportSealRecord,
 * and persists the seal in ReportSealStore when sealStoreDb is provided.
 */
export async function generateHospitalityPortfolioPdf(
  input: HospitalityPortfolioPdfInput,
  options: HospitalityPortfolioPdfOptions = {}
): Promise<HospitalityPortfolioPdfResult> {
  const baseResolved = resolvePdfBranding(options.branding ?? null);
  const prefetchedLogoBytes =
    baseResolved.isWhiteLabeled && !baseResolved.logoPngBytes && baseResolved.logoUrl
      ? await tryFetchLogoPngBytes(baseResolved.logoUrl)
      : baseResolved.logoPngBytes ?? null;
  const resolvedBranding: ResolvedPdfBranding = {
    ...baseResolved,
    logoPngBytes: prefetchedLogoBytes,
  };

  // Pre-compute canonical seal ID & shortCode so the header/footer/seal box carry the exact CW- code
  const canonicalPayload = buildCanonicalPayload(input);
  const leadParcelId =
    input.results[0]?.erfId ?? `hospitality-portfolio-${input.results.length}`;
  const preSeal = createReportSealRecord(canonicalPayload, {
    parcelId: leadParcelId,
    reportType: 'str_hospitality_portfolio_memo',
    generatedByUserId: options.generatedByUserId,
    expiresAt: null,
  });

  const pdfDoc = await PDFDocument.create();
  const pinnedDate = new Date(input.generatedAt);
  if (!Number.isNaN(pinnedDate.getTime())) {
    pdfDoc.setCreationDate(pinnedDate);
    pdfDoc.setModificationDate(pinnedDate);
  }
  pdfDoc.setTitle(`STR Portfolio Screening Memo - ${input.scenarioName}`);
  pdfDoc.setAuthor(resolvedBranding.displayName);
  pdfDoc.setSubject('City of Cape Town STR & Hospitality Portfolio Comparison Memo');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const primaryColor = rgb(
    resolvedBranding.primaryRgb.r,
    resolvedBranding.primaryRgb.g,
    resolvedBranding.primaryRgb.b
  );
  const primaryDark = rgb(
    resolvedBranding.primaryDarkRgb.r,
    resolvedBranding.primaryDarkRgb.g,
    resolvedBranding.primaryDarkRgb.b
  );
  const primaryOnColor = rgb(
    resolvedBranding.primaryOnColorRgb.r,
    resolvedBranding.primaryOnColorRgb.g,
    resolvedBranding.primaryOnColorRgb.b
  );
  const accentStripColor = rgb(
    resolvedBranding.primaryRgb.r,
    resolvedBranding.primaryRgb.g,
    resolvedBranding.primaryRgb.b
  );

  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 110,
    maxHeight: 28,
  });

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular,
    fontBold,
    rgb,
    pageWidth: A4_PAGE_WIDTH,
    pageHeight: A4_PAGE_HEIGHT,
    marginX: MARGIN,
    reservedFooterHeight: 62,
  });

  // 1. Header Bar
  engine.drawHeaderBar({
    backgroundColor: primaryColor,
    titleColor: primaryOnColor,
    subtitleColor: primaryOnColor,
    title: 'STR & HOSPITALITY PORTFOLIO MEMO',
    subtitle: `${input.scenarioName} | ${input.results.length} Candidate Erven | CoCT DMS 2015 & FY2026/27 Rates`,
    logo: embeddedLogo,
    accentStripColor,
    metaLines: [
      { text: `Seal: ${preSeal.shortCode}`, bold: true, size: 8.5 },
      { text: `Generated: ${input.generatedAt.slice(0, 10)}`, size: 7.5 },
      { text: `Rooms: ${input.assumptions.guestRooms} | ${input.assumptions.residentOperator ? 'Resident' : 'Commercial'}`, size: 7.5 },
    ],
    bottomGap: 14,
  });

  // 2. Executive Summary Metrics
  const permittedCount = input.results.filter(
    (r) => r.compliance.status === 'PRIMARY_RIGHT' || r.compliance.status === 'ADDITIONAL_USE'
  ).length;
  const consentCount = input.results.filter(
    (r) => r.compliance.status === 'CONSENT_REQUIRED'
  ).length;
  const rezoningCount = input.results.filter(
    (r) => r.compliance.status === 'REZONING_REQUIRED'
  ).length;
  const unavailableCount = input.results.filter(
    (r) => r.compliance.status === 'ZONING_UNAVAILABLE'
  ).length;
  const topParcel = input.results.find((r) => r.rank === 1) ?? input.results[0];
  const totalRatesDeltaAnnual = input.results.reduce(
    (sum, r) => sum + (r.ratesDelta?.fy2026_27.annualDeltaZar ?? 0),
    0
  );

  engine.drawSectionHeading({
    text: '1. Portfolio Screening Overview & Underwriting Assumptions',
    color: primaryDark,
    dividerColor,
    size: 11,
    keepWithNextHeight: 75,
    bottomGap: 8,
  });

  engine.drawStatsGrid({
    columns: 2,
    layout: 'inline',
    labelColor: textMuted,
    valueColor: textDark,
    labelSize: 8,
    valueSize: 8.5,
    rows: [
      { label: 'Candidate Erven Screened', value: `${input.results.length} parcels` },
      {
        label: 'Permitted / Consent / Rezoning',
        value: `${permittedCount} permitted | ${consentCount} S42(i) | ${rezoningCount} rezoning${unavailableCount > 0 ? ` | ${unavailableCount} unavailable` : ''}`,
      },
      {
        label: 'Top Ranked Candidate',
        value: topParcel
          ? `Erf ${topParcel.erfNumber} (${topParcel.suburb}) - ${formatPct(topParcel.yieldSummary.netYieldPct)} net yield`
          : 'N/A',
        valueBold: true,
      },
      {
        label: 'Aggregate FY2026/27 Rates Delta',
        value: `${formatZar(totalRatesDeltaAnnual)} / yr (Res -> Comm)`,
        valueBold: true,
      },
      {
        label: 'Nightly ADR & OpEx',
        value: `${formatZar(input.assumptions.adrZar)} / night | OpEx ${input.assumptions.operatingExpensePct}%`,
      },
      {
        label: 'Seasonal Occupancy (Pk/Sh/Off)',
        value:
          input.assumptions.peakOccupancyPct !== null &&
          input.assumptions.shoulderOccupancyPct !== null &&
          input.assumptions.offPeakOccupancyPct !== null
            ? `${input.assumptions.peakOccupancyPct}% / ${input.assumptions.shoulderOccupancyPct}% / ${input.assumptions.offPeakOccupancyPct}% (${input.assumptions.parkingZone})`
            : 'Assumptions not supplied (fail-closed)',
      },
    ],
    bottomGap: 14,
  });

  // 3. Ranked Multi-Parcel Comparison Table
  engine.drawSectionHeading({
    text: '2. Ranked Parcel Screening Matrix (DMS 2015, Item 137 & FY2026/27 Rates)',
    color: primaryDark,
    dividerColor,
    size: 11,
    keepWithNextHeight: 80,
    bottomGap: 8,
  });

  const contentWidth = engine.contentWidth;
  engine.drawWrappedTable({
    columns: [
      { header: '#', width: 22, align: 'center' },
      { header: 'Erf / Suburb', width: 96, align: 'left' },
      { header: 'Zone', width: 38, align: 'center' },
      { header: 'STR Legality', width: 78, align: 'center' },
      { header: 'Max w/o Consent', width: 52, align: 'center' },
      { header: 'Item 137 Bays', width: 46, align: 'center' },
      { header: 'FY26/27 Delta/yr', width: 74, align: 'right' },
      { header: 'Net Yield', width: contentWidth - 406, align: 'right' },
    ],
    rows: input.results.map((item) => ({
      cells: [
        item.rank !== null ? String(item.rank) : '-',
        `Erf ${item.erfNumber}\n${item.suburb}`,
        item.zoningCode ?? 'N/A',
        {
          text: shortStatusLabel(item.compliance.status),
          pillColors: statusPillColors(item.compliance.status),
        },
        item.compliance.status === 'PRIMARY_RIGHT'
          ? 'Bulk/Pkg'
          : item.compliance.allowedRoomsWithoutConsent !== null
            ? `${item.compliance.allowedRoomsWithoutConsent} rooms`
            : 'N/A',
        item.parking ? `${item.parking.totalBaysRequired} bays` : 'N/A',
        item.ratesDelta
          ? `+${formatZar(item.ratesDelta.fy2026_27.annualDeltaZar)}`
          : 'N/A',
        {
          text: formatPct(item.yieldSummary.netYieldPct),
          bold: item.rank === 1,
        },
      ],
    })),
    headerBg: primaryDark,
    headerTextColor: primaryOnColor,
    borderColor: dividerColor,
    rowBg,
    altRowBg,
    textColor: textDark,
    mutedColor: textMuted,
    fontSize: 7.5,
    headerFontSize: 7.5,
    cellPaddingX: 4,
    cellPaddingY: 4,
    bottomGap: 14,
  });

  // 4. Room-Count & Rates Reclassification Sensitivity Matrix for Focal Parcel
  const focalParcel =
    (input.focalParcelErfId
      ? input.results.find((r) => r.erfId === input.focalParcelErfId)
      : undefined) ?? topParcel;

  if (focalParcel) {
    const sensitivityRows =
      input.sensitivityRows && input.sensitivityRows.length > 0
        ? input.sensitivityRows
        : buildRoomCountSensitivityMatrix({
            parcel: {
              erfId: focalParcel.erfId,
              erfNumber: focalParcel.erfNumber,
              suburb: focalParcel.suburb,
              centroid: focalParcel.centroid,
              zoningCode: focalParcel.zoningCode,
              marketValueZar: focalParcel.marketValueZar,
              erfAreaSqm: focalParcel.erfAreaSqm,
              parkingZone: input.assumptions.parkingZone,
            },
            assumptions: input.assumptions,
            minRooms: 1,
            maxRooms: 8,
          });

    engine.drawSectionHeading({
      text: `3. Room-Count & Rates Sensitivity (Erf ${focalParcel.erfNumber} - ${focalParcel.zoningCode ?? 'Unclassified'})`,
      subtitle: 'Highlighted rows mark exact Section 42(i) Consent Use, Rezoning, or Commercial Rates reclassification thresholds.',
      subtitleColor: textMuted,
      color: primaryDark,
      dividerColor,
      size: 11,
      keepWithNextHeight: 90,
      bottomGap: 8,
    });

    engine.drawWrappedTable({
      columns: [
        { header: 'Rooms', width: 42, align: 'center' },
        { header: 'Compliance Status', width: 92, align: 'center' },
        { header: 'Statutory Trigger', width: 108, align: 'left' },
        { header: 'Item 137', width: 52, align: 'center' },
        { header: 'Annual Rates', width: 78, align: 'right' },
        { header: 'Annual NOI', width: 82, align: 'right' },
        { header: 'Net Yield', width: contentWidth - 454, align: 'right' },
      ],
      rows: sensitivityRows.map((row) => {
        const triggerNote = row.isRezoningThreshold
          ? 'Section 42(a) Rezoning Trigger'
          : row.isConsentThreshold
            ? 'Section 42(i) Consent Trigger'
            : row.isCommercialRatesThreshold
              ? 'Commercial Rates Reclassification'
              : row.applicationType ?? 'Within base rights';
        return {
          highlightBg:
            row.isConsentThreshold || row.isRezoningThreshold || row.isCommercialRatesThreshold
              ? highlightBg
              : undefined,
          cells: [
            { text: `${row.guestRooms} rm`, bold: true },
            {
              text: shortStatusLabel(row.complianceStatus),
              pillColors: statusPillColors(row.complianceStatus),
            },
            triggerNote,
            `${row.parkingBaysRequired} bays`,
            formatZar(row.effectiveAnnualRatesZar),
            formatZar(row.netOperatingIncomeZar),
            { text: formatPct(row.netYieldPct), bold: true },
          ],
        };
      }),
      headerBg: primaryDark,
      headerTextColor: primaryOnColor,
      borderColor: dividerColor,
      rowBg,
      altRowBg,
      textColor: textDark,
      mutedColor: textMuted,
      fontSize: 7.5,
      headerFontSize: 7.5,
      cellPaddingX: 4,
      cellPaddingY: 4,
      bottomGap: 14,
    });
  }

  // 5. Cryptographic Seal & Statutory Safe-Harbor Notice
  const sealLeftLines: SealBoxLine[] = [
    { text: `Seal Short Code: ${preSeal.shortCode}`, bold: true, color: primaryDark, size: 8.5 },
    { text: `Canonical Digest: ${preSeal.id.slice(0, 32)}...`, color: textDark, size: 7.5 },
    { text: `Report Type: str_hospitality_portfolio_memo`, color: textMuted, size: 7.5 },
  ];
  const sealRightLines: SealBoxLine[] = [
    { text: 'Verify Authenticity Online:', bold: true, color: textDark, size: 8 },
    { text: `/verify/${preSeal.shortCode}`, bold: true, color: primaryDark, size: 8.5 },
    { text: 'SHA-256 artefact-bound seal', color: textMuted, size: 7.5 },
  ];

  engine.drawSealBox({
    title: 'CRYPTOGRAPHIC VERIFICATION SEAL (SHA-256)',
    leftLines: sealLeftLines,
    rightLines: sealRightLines,
    caption: HOSPITALITY_STATUTORY_DISCLAIMER,
    backgroundColor: surfaceLight,
    accentColor: primaryColor,
    borderColor: dividerColor,
    titleColor: primaryDark,
    defaultTextColor: textDark,
    captionColor: textMuted,
    bottomGap: 10,
  });

  engine.finalizeFooters({
    dividerColor,
    noticeText: resolvedBranding.isWhiteLabeled
      ? `${resolvedBranding.displayNameUpper} | STR Portfolio Comparison Memo`
      : 'CapeWise STR Portfolio Screening Studio | Advisory Underwriting Memo',
    noticeColor: textMuted,
    verificationText: `Seal ${preSeal.shortCode} | Verify at /verify/${preSeal.shortCode}`,
    verificationColor: textMuted,
    pageNumberColor: textMuted,
    customDisclaimer: resolvedBranding.customDisclaimer ?? undefined,
    disclaimerColor: textMuted,
    disclaimerSize: 6.8,
    disclaimerMaxLines: 3,
  });

  const drawRecords = engine.getDrawRecords();
  options.onDrawRecords?.(drawRecords);

  const pdfBytes = await pdfDoc.save();
  const sealRecord = createReportSealRecordWithArtifact(
    canonicalPayload,
    {
      parcelId: leadParcelId,
      reportType: 'str_hospitality_portfolio_memo',
      generatedByUserId: options.generatedByUserId,
      expiresAt: null,
    },
    pdfBytes
  );

  if (options.sealStoreDb) {
    const store = new ReportSealStore({ db: options.sealStoreDb });
    await store.saveSeal(sealRecord);
  }

  return {
    pdfBytes,
    sealRecord,
    drawRecords,
  };
}
