/**
 * ============================================================
 * FILE: src/services/pdf/dealMemoPdfBuilder.ts
 * PURPOSE:
 *   Deterministic A4 vector PDF builder for the Investment Committee (IC)
 *   Deal Acquisition Memo (replacing browser react-to-print rendering of
 *   DealMemoPDFReport). Combines deal commercial terms, canonical coctFY2025()
 *   statutory underwriting, fail-closed DMS 2015 zoning via resolveDossierZoningInfo,
 *   spatial findings with exact light-paper confidence pills, due diligence
 *   verification audit rows, and an unsplit Investment Committee sign-off block.
 *
 * RESPONSIBILITIES:
 *   - Dynamically import pdf-lib so initial client bundles stay free of vendor-pdf
 *   - Render branded IC Memo header with tenant white-label resolution
 *   - Render due-diligence status banner with exact light-paper tones
 *   - Render Section 1: Executive Summary & Acquisition Commercial Terms
 *   - Render Section 2: Statutory Rates & Municipal Utility Overhead table
 *   - Render Section 3: Cadastral Extent & DMS 2015 Zoning Development Envelope
 *     (fail-closed when unverified: warning banner + "Unavailable" placeholders)
 *   - Render Section 4: Spatial Evidence & Environmental Constraints with
 *     VERIFIED / COMPUTED / ESTIMATED / UNAVAILABLE status pills
 *   - Render Section 5: Due Diligence Verification Audit Trail with status pills
 *   - Render Section 6: Unsplit Investment Committee Sign-off Block guarded by
 *     ensurePageSpace() so signature blocks never split across pages
 *   - Render standardized repeatable footers across all pages
 *
 * ARCHITECTURE ROLE:
 *   Core client/Node PDF builder invoked lazily by DealDossierDrawer
 *   (and re-exported from DealMemoPDFReport.tsx).
 *
 * KEY ELEMENTS:
 *   - DealMemoPdfDeal, DealMemoPdfOptions
 *   - buildDealMemoPdfBytes(options): Promise<Uint8Array>
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamically imported inside buildDealMemoPdfBytes)
 *   - @/types/domain (DealRecord, DEAL_STAGE_LABELS)
 *   - @/services/SpatialComputationService (coctFY2025)
 *   - @/components/deals/dealZoningUtils (resolveDossierZoningInfo, UNVERIFIED_ZONING_CODE)
 *   - @/services/branding/pdfBrandingAdapter (resolvePdfBranding)
 *   - @/services/pdf/pdfLayoutPrimitives
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input:  DealMemoPdfOptions (deal, branding, generatedAt)
 *   Output: Uint8Array containing deterministic A4 vector PDF bytes
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extended DealMemoPdfOptions with optional reviewed executiveSummary
 *     and added paginated Executive Summary & Advisory Notice rendering in Section 1.
 *   - 2026-12-27: Created shared pdf-lib pipeline for DealMemoPDFReport to
 *     eliminate dark-mode badge leakage and mid-block pagination splits.
 *   - 2026-12-29: Added optional executiveSummary narrative block with
 *     provenance and advisory label to DealMemoPdfOptions.
 *
 * AI AGENT NOTES:
 *   - Keep pdf-lib dynamically imported inside buildDealMemoPdfBytes.
 *   - Never hardcode municipal valuation rates — always delegate to coctFY2025()
 *     when frozen statutoryUnderwriting is absent.
 *   - Never fabricate General Residential 4, 15m, or 60% when zoningEnvelope is absent.
 * ============================================================
 */

import type { DealRecord } from '@/types/domain';
import { DEAL_STAGE_LABELS } from '@/types/domain';
import { coctFY2025 } from '@/services/SpatialComputationService';
import {
  resolveDossierZoningInfo,
  UNVERIFIED_ZONING_CODE,
} from '@/components/deals/dealZoningUtils';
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
  type PdfStatusTone,
} from '@/services/pdf/pdfLayoutPrimitives';
import { formatZar } from '@/utils/formatters';

export type DealMemoPdfDeal = DealRecord & {
  zoning?: string;
  floorFactor?: number;
  capRate?: number;
  monthlyRatesZar?: number;
  netAnnualYield?: number;
};

export interface DealMemoPdfOptions {
  deal: DealMemoPdfDeal;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  generatedAt?: Date | string;
  executiveSummary?: string;
  executiveSummaryProvenance?: 'gemini' | 'fallback';
  isDemoFixture?: boolean;
}

const DEAL_MEMO_EXECUTIVE_SUMMARY_ADVISORY =
  'ADVISORY NOTICE: Non-authoritative underwriting summary prepared for Investment Committee review. Independently verify all statutory valuations, DMS 2015 zoning rights, and due-diligence conditions against certified City of Cape Town records prior to commitment.';

const DEAL_MEMO_ZAR_OPTIONS = { fallback: 'R 0' } as const;

function formatDateLabel(isoString?: string | Date | null): string {
  const date =
    isoString instanceof Date
      ? isoString
      : isoString
      ? new Date(isoString)
      : new Date();
  if (Number.isNaN(date.getTime())) {
    return String(isoString ?? '');
  }
  return date.toISOString().slice(0, 10);
}

function mapConfidenceTierToTone(tier: string): PdfStatusTone {
  switch (String(tier ?? '').toUpperCase()) {
    case 'VERIFIED':
      return 'success';
    case 'COMPUTED':
      return 'info';
    case 'ESTIMATED':
      return 'warning';
    case 'UNAVAILABLE':
    default:
      return 'neutral';
  }
}

function mapChecklistStatusToTone(status: string): PdfStatusTone {
  switch (String(status ?? '').toLowerCase()) {
    case 'verified':
      return 'success';
    case 'waived':
      return 'neutral';
    case 'pending':
    default:
      return 'warning';
  }
}

/**
 * Generates an institutional A4 vector PDF for the Investment Committee Deal Memo.
 */
export async function buildDealMemoPdfBytes(
  options: DealMemoPdfOptions
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const { deal } = options;
  const dossier = deal.evidenceDossier;
  const resolvedBranding = resolvePdfBranding(options.branding ?? null);
  const palette = createPdfPalette(rgb, resolvedBranding);

  // Resolve statutory rates math: frozen dossier underwriting or canonical coctFY2025()
  const ratesData = (() => {
    if (dossier?.statutoryUnderwriting) {
      return {
        valuationZar: dossier.statutoryUnderwriting.valuationZar,
        taxableValuationZar: dossier.statutoryUnderwriting.taxableValuationZar,
        rebateDeductionZar: dossier.statutoryUnderwriting.rebateDeductionZar,
        rateFactor: dossier.statutoryUnderwriting.rateFactor,
        monthlyRatesZar: dossier.statutoryUnderwriting.monthlyRatesZar,
        waterCharge: dossier.statutoryUnderwriting.fixedWaterTariffZar,
        electricityCharge: dossier.statutoryUnderwriting.fixedElectricityServiceZar,
        refuseCharge: dossier.statutoryUnderwriting.fixedRefuseChargeZar,
        totalMonthlyOverhead: dossier.statutoryUnderwriting.totalMonthlyMunicipalCostZar,
        formulaRef: dossier.statutoryUnderwriting.formulaReference,
        fiscalYear: dossier.statutoryUnderwriting.fiscalYear,
      };
    }

    const structuredZoning =
      dossier?.zoningEnvelope?.zoningCode ||
      deal.zoningCode ||
      deal.zoning ||
      UNVERIFIED_ZONING_CODE;
    const matrix = coctFY2025(deal.value || 0, structuredZoning);
    const factor = matrix.isCommercial
      ? matrix.band.commercialRateFactor
      : matrix.band.residentialRateFactor;

    return {
      valuationZar: deal.value || 0,
      taxableValuationZar: matrix.taxableValueZar,
      rebateDeductionZar: matrix.exemptValueZar,
      rateFactor: factor,
      monthlyRatesZar: matrix.monthlyPropertyRatesZar,
      waterCharge: matrix.monthlyWaterBaseZar,
      electricityCharge: matrix.monthlyElectricityBaseZar,
      refuseCharge: matrix.monthlyRefuseBaseZar,
      totalMonthlyOverhead: matrix.totalMonthlyUtilityEstimateZar,
      formulaRef: `CoCT MPRA FY2025 (${matrix.band.tier})`,
      fiscalYear: 'FY2025',
    };
  })();

  const zoningInfo = resolveDossierZoningInfo(deal);
  const spatialFindings = dossier?.spatialFindings ?? [];
  const dueDiligenceList = dossier?.dueDiligenceChecklist ?? [];
  const verifiedCount = dueDiligenceList.filter((item) => item.status === 'verified').length;
  const isAllVerified = dueDiligenceList.length > 0 && verifiedCount === dueDiligenceList.length;

  const generatedDate =
    options.generatedAt instanceof Date
      ? options.generatedAt
      : options.generatedAt
      ? new Date(options.generatedAt)
      : dossier?.capturedAt
      ? new Date(dossier.capturedAt)
      : new Date();
  const safeDate = Number.isNaN(generatedDate.getTime()) ? new Date() : generatedDate;

  const pdfDoc = await PDFDocument.create();
  const brandName = resolvedBranding.isWhiteLabeled ? resolvedBranding.displayName : 'CapeWise';
  pdfDoc.setTitle(
    sanitizePdfText(`${brandName} IC Acquisition Memo - ${deal.projectName} (${deal.parcelId})`)
  );
  pdfDoc.setAuthor(
    resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayName
      : 'CapeWise Spatial Intelligence Engine'
  );
  pdfDoc.setSubject(
    sanitizePdfText(`Investment Committee Deal Memo: ${deal.parcelId} [${deal.id.slice(0, 8)}]`)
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

  // Institutional Header Banner
  await drawBrandedHeaderBanner(cursor, {
    branding: resolvedBranding,
    title: resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayNameUpper
      : 'CAPEWISE URBAN PROPERTY INTELLIGENCE',
    subtitle: 'INVESTMENT COMMITTEE ACQUISITION MEMO | CONFIDENTIAL',
    rightLines: [
      { text: `DEAL ID: ${deal.id.slice(0, 8)} | ${ratesData.fiscalYear}`, bold: true },
      { text: `SNAPSHOT: ${dossier ? `v${dossier.snapshotVersion} (Audit-Proof)` : 'Live Draft'}` },
      { text: `GENERATED: ${formatDateLabel(safeDate)}` },
    ],
  });

  // Compliance / Due Diligence Status Banner
  const bannerTone: PdfStatusTone = isAllVerified ? 'success' : 'warning';
  const bannerColors = resolveStatusPillColors(palette, bannerTone);
  const bannerTitle = isAllVerified
    ? 'STATUTORY DUE DILIGENCE: FULLY VERIFIED & AUDIT-PROOF'
    : `STATUTORY DUE DILIGENCE: ADVISORY NOTICE (${dueDiligenceList.length - verifiedCount} PENDING VERIFICATION)`;
  const bannerDetail = isAllVerified
    ? 'All mandatory cadastral title deeds, zoning certificates, and statutory valuations have been verified against City of Cape Town records.'
    : 'This acquisition memo contains unverified cadastral or statutory items. Review Section 5 for outstanding due-diligence requirements before final commitment.';
  const bannerDetailLines = wrapPdfTextByWidth(bannerDetail, fontRegular, 7.1, cursor.contentWidth - 115);
  const bannerHeight = Math.max(36, 22 + bannerDetailLines.length * 9.5);
  ensurePageSpace(cursor, bannerHeight + 10);

  const bannerBottomY = cursor.y - bannerHeight;
  cursor.page.drawRectangle({
    x: cursor.marginX,
    y: bannerBottomY,
    width: cursor.contentWidth,
    height: bannerHeight,
    color: bannerColors.bg,
    borderColor: bannerColors.border,
    borderWidth: 0.7,
  });
  cursor.page.drawText(sanitizePdfText(bannerTitle), {
    x: cursor.marginX + 10,
    y: cursor.y - 13,
    size: 7.5,
    font: fontBold,
    color: bannerColors.text,
  });
  bannerDetailLines.forEach((line, idx) => {
    cursor.page.drawText(line, {
      x: cursor.marginX + 10,
      y: cursor.y - 24 - idx * 9.5,
      size: 7.1,
      font: fontRegular,
      color: palette.textDark,
    });
  });
  drawStatusPill(cursor.page, fontBold, palette, {
    x: cursor.marginX + cursor.contentWidth - 96,
    y: bannerBottomY + (bannerHeight - 15) / 2,
    label: `${verifiedCount} / ${dueDiligenceList.length} VERIFIED`,
    tone: bannerTone,
    fontSize: 6.6,
    height: 15,
    maxWidth: 88,
  });
  cursor.y = bannerBottomY - 14;

  // =========================================================================
  // SECTION 1: EXECUTIVE SUMMARY & ACQUISITION COMMERCIAL TERMS
  // =========================================================================
  drawSectionHeading(cursor, '1. EXECUTIVE SUMMARY & ACQUISITION COMMERCIAL TERMS', undefined, 90);
  const execHeight = 76;
  ensurePageSpace(cursor, execHeight + 10);
  const execBottomY = cursor.y - execHeight;
  cursor.page.drawRectangle({
    x: cursor.marginX,
    y: execBottomY,
    width: cursor.contentWidth,
    height: execHeight,
    color: palette.surfaceLight,
    borderColor: palette.dividerColor,
    borderWidth: 0.6,
  });

  // Left half: asset identity
  cursor.page.drawText('PROJECT / ASSET NAME', {
    x: cursor.marginX + 10,
    y: cursor.y - 13,
    size: 6.2,
    font: fontBold,
    color: palette.textMuted,
  });
  cursor.page.drawText(sanitizePdfText(deal.projectName), {
    x: cursor.marginX + 10,
    y: cursor.y - 25,
    size: 10.5,
    font: fontBold,
    color: palette.textDark,
  });
  cursor.page.drawText(sanitizePdfText(`Address: ${deal.address || 'Cape Town Metro'}`), {
    x: cursor.marginX + 10,
    y: cursor.y - 39,
    size: 7.6,
    font: fontRegular,
    color: palette.textBody,
  });
  cursor.page.drawText(sanitizePdfText(`Cadastral Erf ID: ${deal.parcelId}`), {
    x: cursor.marginX + 10,
    y: cursor.y - 51,
    size: 7.4,
    font: fontBold,
    color: palette.textBody,
  });
  if (dossier?.coordinates) {
    cursor.page.drawText(
      sanitizePdfText(
        `WGS84 Coordinates: [${dossier.coordinates[0].toFixed(5)}, ${dossier.coordinates[1].toFixed(5)}] (EPSG:4326)`
      ),
      {
        x: cursor.marginX + 10,
        y: cursor.y - 63,
        size: 6.8,
        font: fontRegular,
        color: palette.textMuted,
      }
    );
  }

  // Right half: 2x2 commercial KPI mini-cards
  const rightX = cursor.marginX + cursor.contentWidth * 0.52;
  const miniGap = 6;
  const miniW = (cursor.contentWidth * 0.48 - 10 - miniGap) / 2;
  const miniH = 30;
  const kpiCards = [
    {
      label: 'ACQUISITION VALUE',
      value: formatZar(deal.value, DEAL_MEMO_ZAR_OPTIONS),
      color: palette.successGreenText,
    },
    {
      label: 'TARGET NET YIELD',
      value: `${deal.netAnnualYield ?? 8.5}%`,
      color: palette.alertAmberText,
    },
    {
      label: 'PIPELINE STAGE',
      value: DEAL_STAGE_LABELS[deal.stage] || deal.stage,
      color: palette.textDark,
    },
    {
      label: 'PRIORITY & TARGET DATE',
      value: `${deal.priority} | ${formatDateLabel(deal.expectedCloseDate)}`,
      color: palette.textBody,
    },
  ];
  kpiCards.forEach((card, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cx = rightX + col * (miniW + miniGap);
    const cy = cursor.y - 8 - (row + 1) * miniH - row * 4;
    cursor.page.drawRectangle({
      x: cx,
      y: cy,
      width: miniW,
      height: miniH,
      color: palette.white,
      borderColor: palette.dividerColor,
      borderWidth: 0.5,
    });
    cursor.page.drawText(card.label, {
      x: cx + 6,
      y: cy + miniH - 10,
      size: 5.8,
      font: fontBold,
      color: palette.textMuted,
    });
    cursor.page.drawText(sanitizePdfText(card.value), {
      x: cx + 6,
      y: cy + 7,
      size: 7.8,
      font: fontBold,
      color: card.color,
    });
  });

  cursor.y = execBottomY - 14;

  // Optional Reviewed Underwriting Executive Summary & Advisory Notice
  const trimmedExecutiveSummary = options.executiveSummary?.trim();
  if (trimmedExecutiveSummary) {
    const provenanceLabel =
      options.executiveSummaryProvenance === 'gemini'
        ? 'GEMINI AI DRAFT — ADVISORY'
        : options.executiveSummaryProvenance === 'fallback'
        ? 'DETERMINISTIC FALLBACK — ADVISORY'
        : null;
    const narrativeHeaderTitle = options.isDemoFixture
      ? 'UNDERWRITING EXECUTIVE SUMMARY & KEY RISKS (DEMO FIXTURE · ADVISORY)'
      : 'UNDERWRITING EXECUTIVE SUMMARY & KEY RISKS (REVIEWED DRAFT)';

    const rawParagraphs = trimmedExecutiveSummary
      .split(/\r?\n/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    const wrappedLines: string[] = [];
    for (const para of rawParagraphs) {
      const lines = wrapPdfTextByWidth(para, fontRegular, 7.3, cursor.contentWidth - 20);
      wrappedLines.push(...lines);
      wrappedLines.push('');
    }
    if (wrappedLines.length > 0 && wrappedLines[wrappedLines.length - 1] === '') {
      wrappedLines.pop();
    }

    const advisoryLines = wrapPdfTextByWidth(
      DEAL_MEMO_EXECUTIVE_SUMMARY_ADVISORY,
      fontRegular,
      6.7,
      cursor.contentWidth - 20
    );

    const lineHeight = 9.8;
    const advisoryLineHeight = 9;
    const headerBarHeight = 20;
    const footerPadding = 10;

    // Render header bar + wrapped narrative lines with clean page breaks
    ensurePageSpace(cursor, headerBarHeight + lineHeight * Math.min(4, Math.max(1, wrappedLines.length)) + footerPadding);

    const headerBottomY = cursor.y - headerBarHeight;
    cursor.page.drawRectangle({
      x: cursor.marginX,
      y: headerBottomY,
      width: cursor.contentWidth,
      height: headerBarHeight,
      color: palette.surfaceLight,
      borderColor: palette.dividerColor,
      borderWidth: 0.6,
    });
    cursor.page.drawText(sanitizePdfText(narrativeHeaderTitle), {
      x: cursor.marginX + 10,
      y: cursor.y - 13,
      size: 7.2,
      font: fontBold,
      color: palette.primaryDark,
    });
    if (provenanceLabel) {
      drawStatusPill(cursor.page, fontBold, palette, {
        x: cursor.marginX + cursor.contentWidth - 148,
        y: headerBottomY + 3,
        label: provenanceLabel,
        tone: options.executiveSummaryProvenance === 'gemini' ? 'info' : 'warning',
        fontSize: 5.8,
        height: 14,
        maxWidth: 140,
      });
    }

    cursor.y = headerBottomY - 8;

    for (const line of wrappedLines) {
      if (line === '') {
        cursor.y -= 4;
        continue;
      }
      ensurePageSpace(cursor, lineHeight + 6);
      cursor.page.drawText(sanitizePdfText(line), {
        x: cursor.marginX + 10,
        y: cursor.y - 7,
        size: 7.3,
        font: fontRegular,
        color: palette.textBody,
      });
      cursor.y -= lineHeight;
    }

    cursor.y -= 4;
    const advisoryBoxHeight = Math.max(24, 12 + advisoryLines.length * advisoryLineHeight);
    ensurePageSpace(cursor, advisoryBoxHeight + 10);
    const advisoryBottomY = cursor.y - advisoryBoxHeight;
    cursor.page.drawRectangle({
      x: cursor.marginX,
      y: advisoryBottomY,
      width: cursor.contentWidth,
      height: advisoryBoxHeight,
      color: palette.alertAmberBg,
      borderColor: palette.alertAmberBorder,
      borderWidth: 0.6,
    });
    advisoryLines.forEach((line, idx) => {
      cursor.page.drawText(sanitizePdfText(line), {
        x: cursor.marginX + 10,
        y: cursor.y - 11 - idx * advisoryLineHeight,
        size: 6.7,
        font: fontRegular,
        color: palette.alertAmberText,
      });
    });
    cursor.y = advisoryBottomY - 14;
  }

  // =========================================================================
  // SECTION 2: STATUTORY RATES & MUNICIPAL UTILITY OVERHEAD
  // =========================================================================
  drawSectionHeading(cursor, '2. STATUTORY RATES & MUNICIPAL UTILITY OVERHEAD', undefined, 110);
  drawWrappedTable(
    cursor,
    [
      { header: 'Cost Category', width: 135 },
      { header: 'Basis & Statutory Formula', width: 215 },
      { header: 'Rate / Factor', width: 78, align: 'right' },
      { header: 'Monthly (ZAR)', width: cursor.contentWidth - 428, align: 'right' },
    ],
    [
      {
        cells: [
          { text: 'Municipal Property Rates', bold: true },
          {
            text: `Taxable Valuation: ${formatZar(ratesData.taxableValuationZar, DEAL_MEMO_ZAR_OPTIONS)} (after ${formatZar(ratesData.rebateDeductionZar, DEAL_MEMO_ZAR_OPTIONS)} statutory rebate)`,
            muted: true,
          },
          { text: `${(ratesData.rateFactor * 100).toFixed(2)}% p.a.` },
          { text: formatZar(ratesData.monthlyRatesZar, DEAL_MEMO_ZAR_OPTIONS), bold: true },
        ],
      },
      {
        cells: [
          { text: 'Water Base Service Access', bold: true },
          { text: 'City of Cape Town bulk infrastructure access tariff', muted: true },
          { text: 'Fixed', muted: true },
          { text: formatZar(ratesData.waterCharge, DEAL_MEMO_ZAR_OPTIONS) },
        ],
      },
      {
        cells: [
          { text: 'Electricity Infrastructure Access', bold: true },
          { text: 'Standard domestic/business grid connection availability fee', muted: true },
          { text: 'Fixed', muted: true },
          { text: formatZar(ratesData.electricityCharge, DEAL_MEMO_ZAR_OPTIONS) },
        ],
      },
      {
        cells: [
          { text: 'Refuse & Waste Disposal', bold: true },
          { text: 'City solid waste domestic container removal tariff', muted: true },
          { text: 'Fixed', muted: true },
          { text: formatZar(ratesData.refuseCharge, DEAL_MEMO_ZAR_OPTIONS) },
        ],
      },
      {
        isSummaryRow: true,
        highlightBg: palette.surfaceLight,
        cells: [
          { text: 'TOTAL MONTHLY MUNICIPAL OVERHEAD', bold: true },
          { text: ratesData.formulaRef, muted: true },
          { text: ratesData.fiscalYear, muted: true },
          {
            text: `${formatZar(ratesData.totalMonthlyOverhead, DEAL_MEMO_ZAR_OPTIONS)} / mo`,
            bold: true,
          },
        ],
      },
    ]
  );

  // =========================================================================
  // SECTION 3: CADASTRAL EXTENT & DMS 2015 ZONING DEVELOPMENT ENVELOPE
  // =========================================================================
  drawSectionHeading(
    cursor,
    '3. CADASTRAL EXTENT & DMS 2015 ZONING DEVELOPMENT ENVELOPE',
    undefined,
    110
  );

  if (!zoningInfo.isVerified) {
    const warnText =
      'UNVERIFIED ZONING ENVELOPE: No frozen DMS 2015 zoning envelope was captured for this deal. Development parameters below are unavailable until verified against City of Cape Town zoning records.';
    const warnLines = wrapPdfTextByWidth(warnText, fontBold, 7.2, cursor.contentWidth - 20);
    const warnH = warnLines.length * 10 + 14;
    ensurePageSpace(cursor, warnH + 8);
    const warnBottom = cursor.y - warnH;
    cursor.page.drawRectangle({
      x: cursor.marginX,
      y: warnBottom,
      width: cursor.contentWidth,
      height: warnH,
      color: palette.alertAmberBg,
      borderColor: palette.alertAmberBorder,
      borderWidth: 0.7,
    });
    warnLines.forEach((line, idx) => {
      cursor.page.drawText(line, {
        x: cursor.marginX + 10,
        y: cursor.y - 12 - idx * 10,
        size: 7.2,
        font: idx === 0 ? fontBold : fontRegular,
        color: palette.alertAmberText,
      });
    });
    cursor.y = warnBottom - 8;
  }

  // 4-column zoning parameter cards
  const zCards = [
    { label: 'BASE ZONING CODE', value: zoningInfo.zoningCode },
    {
      label: 'FLOOR FACTOR (FAR)',
      value: zoningInfo.floorFactor != null ? `${zoningInfo.floorFactor} FAR` : 'Unavailable',
    },
    {
      label: 'MAX HEIGHT LIMIT',
      value: zoningInfo.maxHeightMeters != null ? `${zoningInfo.maxHeightMeters}m` : 'Unavailable',
    },
    {
      label: 'MAX GROUND COVERAGE',
      value:
        zoningInfo.maxCoveragePercent != null ? `${zoningInfo.maxCoveragePercent}%` : 'Unavailable',
    },
  ];
  const zCardH = 38;
  ensurePageSpace(cursor, zCardH + 10);
  const zGap = 8;
  const zCardW = (cursor.contentWidth - zGap * 3) / 4;
  const zBottom = cursor.y - zCardH;
  zCards.forEach((card, idx) => {
    const x = cursor.marginX + idx * (zCardW + zGap);
    cursor.page.drawRectangle({
      x,
      y: zBottom,
      width: zCardW,
      height: zCardH,
      color: palette.surfaceLight,
      borderColor: palette.dividerColor,
      borderWidth: 0.6,
    });
    cursor.page.drawText(card.label, {
      x: x + 8,
      y: cursor.y - 12,
      size: 6,
      font: fontBold,
      color: palette.textMuted,
    });
    cursor.page.drawText(sanitizePdfText(card.value), {
      x: x + 8,
      y: zBottom + 10,
      size: 9,
      font: fontBold,
      color: idx === 1 && zoningInfo.floorFactor != null ? palette.primaryDark : palette.textDark,
    });
  });
  cursor.y = zBottom - 8;

  // Permissible uses box
  const usesText =
    zoningInfo.primaryPermittedUses.length > 0
      ? zoningInfo.primaryPermittedUses.join(', ')
      : 'Unavailable - verify official DMS 2015 zoning certificate prior to Investment Committee commitment.';
  const usesLines = wrapPdfTextByWidth(usesText, fontRegular, 7.2, cursor.contentWidth - 20);
  const usesBoxH = 22 + usesLines.length * 9.5;
  ensurePageSpace(cursor, usesBoxH + 12);
  const usesBottom = cursor.y - usesBoxH;
  cursor.page.drawRectangle({
    x: cursor.marginX,
    y: usesBottom,
    width: cursor.contentWidth,
    height: usesBoxH,
    color: palette.surfaceLight,
    borderColor: palette.dividerColor,
    borderWidth: 0.6,
  });
  cursor.page.drawText('PERMISSIBLE USES UNDER SCHEME RULES:', {
    x: cursor.marginX + 10,
    y: cursor.y - 12,
    size: 6.8,
    font: fontBold,
    color: palette.textDark,
  });
  usesLines.forEach((line, idx) => {
    cursor.page.drawText(line, {
      x: cursor.marginX + 10,
      y: cursor.y - 23 - idx * 9.5,
      size: 7.2,
      font: fontRegular,
      color: palette.textBody,
    });
  });
  cursor.y = usesBottom - 14;

  // =========================================================================
  // SECTION 4: SPATIAL EVIDENCE & ENVIRONMENTAL CONSTRAINTS
  // =========================================================================
  drawSectionHeading(
    cursor,
    `4. SPATIAL EVIDENCE & ENVIRONMENTAL CONSTRAINTS (${spatialFindings.length})`,
    undefined,
    60
  );

  if (spatialFindings.length === 0) {
    ensurePageSpace(cursor, 34);
    const emptyBottom = cursor.y - 26;
    cursor.page.drawRectangle({
      x: cursor.marginX,
      y: emptyBottom,
      width: cursor.contentWidth,
      height: 26,
      color: palette.surfaceLight,
      borderColor: palette.dividerColor,
      borderWidth: 0.5,
    });
    cursor.page.drawText(
      'No spatial overlay constraints or buffer conflicts recorded at deal capture time.',
      {
        x: cursor.marginX + 10,
        y: emptyBottom + 9,
        size: 7.5,
        font: fontRegular,
        color: palette.textMuted,
      }
    );
    cursor.y = emptyBottom - 12;
  } else {
    drawWrappedTable(
      cursor,
      [
        { header: 'Finding / Overlay', width: 130 },
        { header: 'Data Source', width: 105 },
        { header: 'Confidence', width: 82, align: 'center' },
        { header: 'Details & Statutory Impact', width: cursor.contentWidth - 317 },
      ],
      spatialFindings.map((finding) => ({
        cells: [
          { text: finding.title, bold: true },
          { text: finding.source, muted: true },
          {
            text: String(finding.tier),
            pillTone: mapConfidenceTierToTone(String(finding.tier)),
          },
          { text: finding.details },
        ],
      }))
    );
  }

  // =========================================================================
  // SECTION 5: DUE DILIGENCE VERIFICATION AUDIT TRAIL
  // =========================================================================
  drawSectionHeading(
    cursor,
    `5. DUE DILIGENCE VERIFICATION AUDIT TRAIL (${verifiedCount}/${dueDiligenceList.length} VERIFIED)`,
    undefined,
    60
  );

  if (dueDiligenceList.length === 0) {
    ensurePageSpace(cursor, 34);
    const emptyBottom = cursor.y - 26;
    cursor.page.drawRectangle({
      x: cursor.marginX,
      y: emptyBottom,
      width: cursor.contentWidth,
      height: 26,
      color: palette.surfaceLight,
      borderColor: palette.dividerColor,
      borderWidth: 0.5,
    });
    cursor.page.drawText('No outstanding due diligence requirements itemized.', {
      x: cursor.marginX + 10,
      y: emptyBottom + 9,
      size: 7.5,
      font: fontRegular,
      color: palette.textMuted,
    });
    cursor.y = emptyBottom - 12;
  } else {
    drawWrappedTable(
      cursor,
      [
        { header: 'Category', width: 78 },
        { header: 'Verification Requirement', width: 165 },
        { header: 'Status', width: 74, align: 'center' },
        { header: 'Audit Notes / Reason Flagged', width: cursor.contentWidth - 317 },
      ],
      dueDiligenceList.map((item) => ({
        highlightBg: item.status === 'verified' ? palette.successGreenBg : undefined,
        cells: [
          { text: item.category.toUpperCase(), muted: true },
          { text: item.title, bold: true },
          {
            text: item.status.toUpperCase(),
            pillTone: mapChecklistStatusToTone(item.status),
          },
          { text: item.notes || '-', muted: true },
        ],
      }))
    );
  }

  // =========================================================================
  // SECTION 6: UNSPLIT INVESTMENT COMMITTEE SIGN-OFF BLOCK
  // =========================================================================
  // Reserve full block height so the Investment Committee sign-off block
  // NEVER splits across a page boundary.
  const SIGN_OFF_BLOCK_HEIGHT = 112;
  ensurePageSpace(cursor, SIGN_OFF_BLOCK_HEIGHT);

  cursor.page.drawLine({
    start: { x: cursor.marginX, y: cursor.y },
    end: { x: cursor.pageWidth - cursor.marginX, y: cursor.y },
    thickness: 1.5,
    color: palette.textDark,
  });
  cursor.y -= 14;

  cursor.page.drawText('INVESTMENT COMMITTEE REVIEW & FINAL ACQUISITION SIGN-OFF', {
    x: cursor.marginX,
    y: cursor.y,
    size: 8.2,
    font: fontBold,
    color: palette.textDark,
  });
  cursor.y -= 24;

  const signers = [
    'Acquisition Manager',
    'Chief Investment Officer (CIO)',
    'Legal & Conveyancing Counsel',
  ];
  const sigGap = 16;
  const sigW = (cursor.contentWidth - sigGap * 2) / 3;

  signers.forEach((role, idx) => {
    const sx = cursor.marginX + idx * (sigW + sigGap);
    cursor.page.drawLine({
      start: { x: sx, y: cursor.y },
      end: { x: sx + sigW, y: cursor.y },
      thickness: 0.7,
      color: palette.borderStrong,
    });
    cursor.page.drawText(role, {
      x: sx,
      y: cursor.y - 12,
      size: 7.5,
      font: fontBold,
      color: palette.textDark,
    });
    cursor.page.drawText('Signature: ______________________', {
      x: sx,
      y: cursor.y - 26,
      size: 6.8,
      font: fontRegular,
      color: palette.textMuted,
    });
    cursor.page.drawText('Date: ___________________________', {
      x: sx,
      y: cursor.y - 38,
      size: 6.8,
      font: fontRegular,
      color: palette.textMuted,
    });
  });

  cursor.y -= 56;
  cursor.page.drawText(
    sanitizePdfText(
      `Prepared by ${resolvedBranding.displayName} for confidential underwriting purposes only. Statutory rates formulas adhere to City of Cape Town MPRA FY2025 schedules.`
    ),
    {
      x: cursor.marginX,
      y: cursor.y,
      size: 6.5,
      font: fontRegular,
      color: palette.textMuted,
    }
  );

  // Standardized repeatable footers on all pages
  drawStandardizedFooters(pdfDoc, {
    fontRegular,
    fontBold,
    palette,
    statutoryNotice:
      'CONFIDENTIAL IC MEMO: Statutory rates adhere to CoCT MPRA FY2025 schedules. Verify title deeds and zoning certificates prior to commitment.',
    secondaryLine: `DEAL: ${deal.id.slice(0, 8)}  |  PARCEL: ${deal.parcelId}  |  STAGE: ${DEAL_STAGE_LABELS[deal.stage] || deal.stage}`,
    customDisclaimer: resolvedBranding.customDisclaimer,
  });

  return await pdfDoc.save();
}
