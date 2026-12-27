/**
 * ============================================================
 * FILE: src/services/dealPipelinePdfService.ts
 * PURPOSE:
 *   Dedicated vector A4 PDF builder for Deal Pipeline exports from
 *   DealsPage / ExportChoiceDialog. Dynamically imports `pdf-lib` so
 *   `vendor-pdf` is never pulled statically into the initial DealsPage
 *   client bundle.
 *
 * RESPONSIBILITIES:
 *   - Dynamically import `pdf-lib` inside the async PDF builder
 *   - Resolve tenant branding via `resolvePdfBranding` / `fetchActiveTenantBranding`
 *   - Embed optional tenant PNG logos safely via `embedBrandingLogoInPdf`
 *   - Render an A4 landscape acquisition pipeline summary with KPIs,
 *     paginated deal rows, verified DMS 2015 zoning codes, explicit
 *     `UNVERIFIED` badges where zoning data is absent, and CoCT FY2025 rates
 *   - Render an explicit `DEMO` notice when exporting synthetic fixtures
 *   - Include statutory CoCT FY2025 MPRA disclaimers on every page footer
 *
 * ARCHITECTURE ROLE:
 *   Client-side reporting service consumed by DealsPage.tsx when the
 *   analyst selects PDF in ExportChoiceDialog (`format === 'pdf'`).
 *
 * KEY ELEMENTS:
 *   - DealPipelinePdfRow, DealPipelinePdfOptions interfaces
 *   - buildDealPipelinePdfBytes(rows, options): pure Uint8Array builder
 *   - exportDealsPdf(rows, options): builds and downloads `.pdf` via downloadBlob
 *
 * DEPENDENCIES:
 *   - pdf-lib (type-only at module scope; dynamic `import('pdf-lib')` at runtime)
 *   - @/services/branding/pdfBrandingAdapter (resolvePdfBranding, embedBrandingLogoInPdf, buildBrandedFilename)
 *   - @/services/branding/clientBranding (fetchActiveTenantBranding)
 *   - @/services/SpatialComputationService (coctFY2025)
 *   - @/types/domain (DEAL_STAGE_LABELS, DealStage)
 *   - @/utils/blobDownload (downloadBlob)
 *
 * DATA FLOW:
 *   Input:
 *     Enriched deal rows, export scope ('full' | 'filtered' | 'selected'),
 *     optional tenant branding / fixture flag
 *   Output:
 *     Valid A4 PDF Uint8Array and browser file download (`*.pdf`)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to replace the JSON fallback on `format === 'pdf'`
 *     in DealsPage.tsx with a real tenant-branded A4 vector PDF export.
 *
 * AI AGENT NOTES:
 *   - NEVER add a static runtime import from `pdf-lib` — keep it dynamic
 *     to preserve lazy chunk boundaries (`npm run qa:lazy-chunks`).
 *   - Zero internal governance markers in PDF output.
 * ============================================================
 */

import type { PDFPage, PDFFont, RGB } from 'pdf-lib';
import {
  buildBrandedFilename,
  embedBrandingLogoInPdf,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import { coctFY2025 } from '@/services/SpatialComputationService';
import { DEAL_STAGE_LABELS } from '@/types/domain';
import type { DealRecord, DealStage } from '@/types/domain';
import { downloadBlob } from '@/utils/blobDownload';

export type DealPipelineExportScope = 'full' | 'filtered' | 'selected';

export interface DealPipelinePdfRow extends Omit<Partial<DealRecord>, 'priority' | 'evidenceDossier'> {
  id: string;
  parcelId: string;
  projectName?: string;
  address?: string;
  stage: DealStage;
  priority?: string;
  value: number;
  zoning?: string;
  zoningCode?: string;
  isZoningVerified?: boolean;
  floorFactor?: number | null;
  monthlyRatesZar?: number;
  netAnnualYield?: number;
  expectedCloseDate?: string;
  evidenceDossier?: DealRecord['evidenceDossier'];
}

export interface DealPipelinePdfOptions {
  mode: DealPipelineExportScope;
  tenantId?: string | null;
  isUsingFixtures?: boolean;
  dateStr?: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
}

function sanitizePdfText(value: string): string {
  // WinAnsi encoding in StandardFonts supports ASCII + Latin-1 subset; normalize common punctuation
  return value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '|')
    .replace(/\u00B2/g, '2')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .trim();
}

function truncateText(value: string, maxChars: number): string {
  const clean = sanitizePdfText(value);
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 3))}...`;
}

function formatZarPdf(value: number | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num === 0) return 'R 0';
  const rounded = Math.round(num);
  const formatted = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return rounded < 0 ? `-R ${formatted}` : `R ${formatted}`;
}

function resolveRowZoning(row: DealPipelinePdfRow): { code: string; verified: boolean } {
  const envelopeCode = row.evidenceDossier?.zoningEnvelope?.zoningCode?.trim();
  if (envelopeCode && envelopeCode.toUpperCase() !== 'UNVERIFIED') {
    return { code: envelopeCode.toUpperCase(), verified: true };
  }
  const structuredCode = (row.zoningCode ?? row.zoning ?? '').trim();
  if (structuredCode && structuredCode.toUpperCase() !== 'UNVERIFIED') {
    return {
      code: structuredCode.toUpperCase(),
      verified: Boolean(row.isZoningVerified),
    };
  }
  return { code: 'UNVERIFIED', verified: false };
}

function resolveRowMonthlyRates(row: DealPipelinePdfRow, zoningCode: string): number {
  if (typeof row.evidenceDossier?.statutoryUnderwriting?.monthlyRatesZar === 'number') {
    return row.evidenceDossier.statutoryUnderwriting.monthlyRatesZar;
  }
  if (typeof row.monthlyRatesZar === 'number' && Number.isFinite(row.monthlyRatesZar)) {
    return row.monthlyRatesZar;
  }
  const matrix = coctFY2025(row.value || 0, zoningCode === 'UNVERIFIED' ? '' : zoningCode);
  return matrix.monthlyPropertyRatesZar;
}

/**
 * Builds a tenant-branded A4 landscape vector PDF for the provided deal rows.
 * Dynamically loads `pdf-lib` to keep `DealsPage` free of static `vendor-pdf` overhead.
 */
export async function buildDealPipelinePdfBytes(
  rows: DealPipelinePdfRow[],
  options: DealPipelinePdfOptions,
): Promise<Uint8Array> {
  if (!rows || rows.length === 0) {
    throw new Error('No deals available to export to PDF.');
  }

  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');

  const branding = resolvePdfBranding(options.branding ?? null);
  const dateStr = options.dateStr ?? new Date().toISOString().slice(0, 10);
  const isDemo = Boolean(options.isUsingFixtures);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`${branding.displayName} - Deal Pipeline Report (${options.mode.toUpperCase()})`);
  pdfDoc.setCreator(branding.displayName);
  pdfDoc.setSubject('City of Cape Town Acquisition Pipeline & CoCT FY2025 Statutory Underwriting');

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);
  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, branding, {
    maxWidth: 32,
    maxHeight: 32,
  });

  const primaryColor: RGB = rgb(
    branding.primaryRgb.r,
    branding.primaryRgb.g,
    branding.primaryRgb.b,
  );
  const primaryDark: RGB = rgb(
    branding.primaryDarkRgb.r,
    branding.primaryDarkRgb.g,
    branding.primaryDarkRgb.b,
  );
  const textDark: RGB = rgb(0.10, 0.14, 0.18);
  const textMuted: RGB = rgb(0.40, 0.45, 0.52);
  const surfaceLight: RGB = rgb(0.96, 0.97, 0.98);
  const borderLight: RGB = rgb(0.84, 0.87, 0.91);
  const white: RGB = rgb(1, 1, 1);
  const amberBg: RGB = rgb(0.99, 0.95, 0.85);
  const amberBorder: RGB = rgb(0.85, 0.58, 0.12);
  const amberText: RGB = rgb(0.62, 0.36, 0.04);
  const emeraldBg: RGB = rgb(0.91, 0.98, 0.94);
  const emeraldText: RGB = rgb(0.06, 0.45, 0.28);

  const PAGE_W = 842; // A4 landscape
  const PAGE_H = 595;
  const MARGIN = 28;
  const CONTENT_W = PAGE_W - MARGIN * 2;
  const FOOTER_H = 44;

  // Aggregates across all exported rows
  const totalValueZar = rows.reduce((sum, r) => sum + (Number(r.value) || 0), 0);
  const activeCount = rows.filter((r) => r.stage !== 'closed' && r.stage !== 'lost').length;
  const avgValueZar = rows.length > 0 ? Math.round(totalValueZar / rows.length) : 0;
  const totalMonthlyRatesZar = rows.reduce((sum, r) => {
    const z = resolveRowZoning(r);
    return sum + resolveRowMonthlyRates(r, z.code);
  }, 0);
  const unverifiedCount = rows.filter((r) => !resolveRowZoning(r).verified).length;

  const pages: PDFPage[] = [];

  const drawText = (
    page: PDFPage,
    text: string,
    x: number,
    y: number,
    size = 8,
    color: RGB = textDark,
    f: PDFFont = font,
  ) => {
    page.drawText(sanitizePdfText(text), { x, y, size, font: f, color });
  };

  const drawHeader = (page: PDFPage, isContinuation: boolean): number => {
    const bannerH = 50;
    page.drawRectangle({
      x: 0,
      y: PAGE_H - bannerH,
      width: PAGE_W,
      height: bannerH,
      color: primaryColor,
    });

    let titleX = MARGIN;
    if (embeddedLogo) {
      page.drawRectangle({
        x: MARGIN,
        y: PAGE_H - 41,
        width: 34,
        height: 34,
        color: white,
      });
      page.drawImage(embeddedLogo.image, {
        x: MARGIN + (34 - embeddedLogo.width) / 2,
        y: PAGE_H - 41 + (34 - embeddedLogo.height) / 2,
        width: embeddedLogo.width,
        height: embeddedLogo.height,
      });
      titleX = MARGIN + 44;
    } else {
      page.drawRectangle({
        x: MARGIN,
        y: PAGE_H - 39,
        width: 28,
        height: 28,
        color: primaryDark,
      });
      drawText(page, branding.badgeText, MARGIN + 6, PAGE_H - 29, 10, white, fontBold);
      titleX = MARGIN + 38;
    }

    drawText(
      page,
      `${branding.displayNameUpper}  |  ACQUISITION DEAL PIPELINE${isContinuation ? ' (CONT.)' : ''}`,
      titleX,
      PAGE_H - 23,
      11.5,
      white,
      fontBold,
    );
    drawText(
      page,
      `CoCT FY2025 MPRA Rates  |  DMS 2015 Statutory Zoning  |  Scope: ${options.mode.toUpperCase()}`,
      titleX,
      PAGE_H - 38,
      7.5,
      rgb(0.92, 0.96, 1),
      font,
    );

    const metaLine = `${dateStr}  |  ${rows.length} deal${rows.length === 1 ? '' : 's'}${isDemo ? ' (DEMO)' : ''}`;
    drawText(page, metaLine, PAGE_W - MARGIN - 190, PAGE_H - 24, 8, white, fontMono);
    if (options.tenantId) {
      drawText(
        page,
        `Workspace: ${truncateText(options.tenantId, 26)}`,
        PAGE_W - MARGIN - 190,
        PAGE_H - 37,
        7,
        rgb(0.90, 0.95, 1),
        fontMono,
      );
    }

    return PAGE_H - bannerH - 14;
  };

  // Column definitions (total width = 786)
  const cols = [
    { label: 'PROJECT / ASSET', x: MARGIN + 4, w: 174 },
    { label: 'PARCEL / ERF', x: MARGIN + 180, w: 86 },
    { label: 'STAGE', x: MARGIN + 268, w: 96 },
    { label: 'PRIORITY', x: MARGIN + 366, w: 54 },
    { label: 'ZONING (DMS)', x: MARGIN + 422, w: 102 },
    { label: 'VALUATION (ZAR)', x: MARGIN + 526, w: 90 },
    { label: 'COCT RATES/MO', x: MARGIN + 618, w: 82 },
    { label: 'YIELD / CLOSE', x: MARGIN + 702, w: 82 },
  ] as const;

  const drawTableHeader = (page: PDFPage, y: number): number => {
    const h = 20;
    page.drawRectangle({
      x: MARGIN,
      y: y - h,
      width: CONTENT_W,
      height: h,
      color: primaryDark,
    });
    for (const col of cols) {
      drawText(page, col.label, col.x, y - 13, 7, white, fontBold);
    }
    return y - h - 2;
  };

  let currentPage = pdfDoc.addPage([PAGE_W, PAGE_H]);
  pages.push(currentPage);
  let cursorY = drawHeader(currentPage, false);

  // DEMO banner when exporting synthetic fixtures
  if (isDemo) {
    const demoH = 22;
    currentPage.drawRectangle({
      x: MARGIN,
      y: cursorY - demoH,
      width: CONTENT_W,
      height: demoH,
      color: amberBg,
      borderColor: amberBorder,
      borderWidth: 1,
    });
    drawText(
      currentPage,
      'DEMO FIXTURE DATASET: These rows represent synthetic sample deals for demonstration and are excluded from production pipeline totals.',
      MARGIN + 8,
      cursorY - 14,
      7.5,
      amberText,
      fontBold,
    );
    cursorY -= demoH + 10;
  }

  // Summary KPI Cards
  const cardGap = 10;
  const cardW = (CONTENT_W - cardGap * 3) / 4;
  const cardH = 44;
  const kpiCards = [
    {
      label: isDemo ? 'DEMO PIPELINE VALUE' : 'TOTAL PIPELINE VALUE',
      value: `${formatZarPdf(totalValueZar)}${isDemo ? ' DEMO' : ''}`,
      sub: `${rows.length} deal${rows.length === 1 ? '' : 's'} in ${options.mode} scope`,
    },
    {
      label: 'ACTIVE DEALS',
      value: `${activeCount} Active`,
      sub: `${rows.length - activeCount} closed / archived`,
    },
    {
      label: 'AVERAGE DEAL VALUE',
      value: formatZarPdf(avgValueZar),
      sub: unverifiedCount > 0 ? `${unverifiedCount} unverified zoning` : 'All zoning verified',
    },
    {
      label: 'TOTAL COCT RATES (FY2025)',
      value: `${formatZarPdf(totalMonthlyRatesZar)} / mo`,
      sub: 'MPRA sliding-tier formula',
    },
  ];

  kpiCards.forEach((card, idx) => {
    const x = MARGIN + idx * (cardW + cardGap);
    currentPage.drawRectangle({
      x,
      y: cursorY - cardH,
      width: cardW,
      height: cardH,
      color: surfaceLight,
      borderColor: borderLight,
      borderWidth: 1,
    });
    drawText(currentPage, card.label, x + 8, cursorY - 13, 6.5, textMuted, fontBold);
    drawText(currentPage, card.value, x + 8, cursorY - 27, 10.5, textDark, fontBold);
    drawText(currentPage, card.sub, x + 8, cursorY - 38, 6.5, textMuted, font);
  });

  cursorY -= cardH + 14;
  cursorY = drawTableHeader(currentPage, cursorY);

  // Render rows with automatic pagination
  const rowH = 24;
  rows.forEach((row, index) => {
    if (cursorY - rowH < FOOTER_H + 12) {
      currentPage = pdfDoc.addPage([PAGE_W, PAGE_H]);
      pages.push(currentPage);
      cursorY = drawHeader(currentPage, true);
      cursorY = drawTableHeader(currentPage, cursorY);
    }

    const rowY = cursorY - rowH;
    if (index % 2 === 1) {
      currentPage.drawRectangle({
        x: MARGIN,
        y: rowY,
        width: CONTENT_W,
        height: rowH,
        color: surfaceLight,
      });
    }
    currentPage.drawLine({
      start: { x: MARGIN, y: rowY },
      end: { x: MARGIN + CONTENT_W, y: rowY },
      thickness: 0.5,
      color: borderLight,
    });

    const zoning = resolveRowZoning(row);
    const monthlyRates = resolveRowMonthlyRates(row, zoning.code);
    const stageLabel = DEAL_STAGE_LABELS[row.stage] || String(row.stage || 'Lead');
    const yieldStr =
      typeof row.netAnnualYield === 'number' && Number.isFinite(row.netAnnualYield)
        ? `${row.netAnnualYield.toFixed(1)}%`
        : '-';
    const closeDate = row.expectedCloseDate ? String(row.expectedCloseDate).slice(0, 10) : '-';

    // Project & Address
    drawText(
      currentPage,
      truncateText(row.projectName || row.parcelId || 'Untitled Deal', 34),
      cols[0].x,
      rowY + 13,
      7.5,
      textDark,
      fontBold,
    );
    drawText(
      currentPage,
      truncateText(row.address || 'Cape Town Metro', 36),
      cols[0].x,
      rowY + 4,
      6.2,
      textMuted,
      font,
    );

    // Parcel / Erf
    drawText(
      currentPage,
      truncateText(row.parcelId || '-', 16),
      cols[1].x,
      rowY + 10,
      7,
      textDark,
      fontMono,
    );

    // Stage
    drawText(
      currentPage,
      truncateText(stageLabel, 18),
      cols[2].x,
      rowY + 10,
      7,
      textDark,
      font,
    );

    // Priority
    drawText(
      currentPage,
      truncateText(String(row.priority || 'Medium'), 10),
      cols[3].x,
      rowY + 10,
      7,
      textDark,
      fontBold,
    );

    // Zoning badge (Verified code vs explicit UNVERIFIED badge)
    if (zoning.verified) {
      currentPage.drawRectangle({
        x: cols[4].x,
        y: rowY + 6,
        width: 58,
        height: 13,
        color: emeraldBg,
      });
      drawText(currentPage, truncateText(zoning.code, 10), cols[4].x + 5, rowY + 10, 7, emeraldText, fontBold);
      if (typeof row.floorFactor === 'number') {
        drawText(currentPage, `FAR ${row.floorFactor}`, cols[4].x + 62, rowY + 10, 6.5, textMuted, fontMono);
      }
    } else {
      const badgeLabel = zoning.code === 'UNVERIFIED' ? 'UNVERIFIED' : `${truncateText(zoning.code, 6)} (UNVERIFIED)`;
      currentPage.drawRectangle({
        x: cols[4].x,
        y: rowY + 6,
        width: 96,
        height: 13,
        color: amberBg,
        borderColor: amberBorder,
        borderWidth: 0.6,
      });
      drawText(currentPage, badgeLabel, cols[4].x + 4, rowY + 10, 6.3, amberText, fontBold);
    }

    // Valuation ZAR
    drawText(
      currentPage,
      formatZarPdf(row.value),
      cols[5].x,
      rowY + 10,
      7.5,
      textDark,
      fontMono,
    );

    // CoCT Monthly Rates
    drawText(
      currentPage,
      `${formatZarPdf(monthlyRates)}/mo`,
      cols[6].x,
      rowY + 10,
      7.2,
      primaryDark,
      fontMono,
    );

    // Net Yield / Target Close
    drawText(currentPage, yieldStr, cols[7].x, rowY + 13, 7.2, textDark, fontMono);
    drawText(currentPage, closeDate, cols[7].x, rowY + 4, 6.2, textMuted, fontMono);

    cursorY = rowY;
  });

  // Footer with CoCT FY2025 statutory disclaimer on every page
  const totalPages = pages.length;
  const statutoryDisclaimer =
    'Statutory Notice: Property rates follow City of Cape Town Municipal Property Rates Act (MPRA) FY2025 sliding-tier schedules via coctFY2025(). Unverified zoning entries require formal DMS 2015 zoning certificate confirmation before acquisition commitment.';

  pages.forEach((p, idx) => {
    p.drawLine({
      start: { x: MARGIN, y: FOOTER_H },
      end: { x: PAGE_W - MARGIN, y: FOOTER_H },
      thickness: 0.75,
      color: borderLight,
    });
    drawText(p, truncateText(statutoryDisclaimer, 155), MARGIN, FOOTER_H - 12, 6.2, textMuted, font);
    if (branding.customDisclaimer) {
      drawText(
        p,
        truncateText(branding.customDisclaimer, 130),
        MARGIN,
        FOOTER_H - 22,
        6.2,
        textDark,
        font,
      );
    }
    drawText(
      p,
      `Prepared by ${branding.displayName}  |  Page ${idx + 1} of ${totalPages}`,
      PAGE_W - MARGIN - 190,
      FOOTER_H - 24,
      6.8,
      textMuted,
      fontMono,
    );
  });

  return pdfDoc.save();
}

/**
 * Generates and downloads a branded A4 PDF for the given deal rows.
 */
export async function exportDealsPdf(
  rows: DealPipelinePdfRow[],
  options: DealPipelinePdfOptions,
): Promise<string> {
  const resolvedBranding = options.branding
    ? resolvePdfBranding(options.branding)
    : await fetchActiveTenantBranding();

  const pdfBytes = await buildDealPipelinePdfBytes(rows, {
    ...options,
    branding: resolvedBranding,
  });

  const dateStr = options.dateStr ?? new Date().toISOString().slice(0, 10);
  const suffix = options.mode === 'full' ? 'Deals' : `Deals_${options.mode}`;
  const filename = buildBrandedFilename(resolvedBranding, `${suffix}_${dateStr}.pdf`, {
    defaultFilename: `CapeWise_${suffix}_${dateStr}.pdf`,
  });
  const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
  downloadBlob(blob, filename);
  return filename;
}
