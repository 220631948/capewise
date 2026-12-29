/**
 * ============================================================
 * FILE: src/services/pdf/pdfLayoutPrimitives.ts
 * PURPOSE:
 *   Shared A4 vector PDF layout primitives for CapeWise pdf-lib document
 *   builders (feasibility dossiers, property intelligence reports, and
 *   Investment Committee deal memos).
 *
 * RESPONSIBILITIES:
 *   - Provide canonical A4 geometry constants and light-paper RGB palettes
 *     derived from tenant branding or CapeWise light tokens (never dark-mode)
 *   - Provide WinAnsi-safe text sanitization and deterministic line wrapping
 *   - Provide Y-coordinate pagination cursor with ensurePageSpace() guards
 *   - Draw branded header banners with optional embedded tenant PNG logos
 *   - Draw section headings, status pills, wrapped auto-paginating tables,
 *     standardized repeatable page footers, and diagonal advisory watermarks
 *
 * ARCHITECTURE ROLE:
 *   Pure shared PDF rendering library consumed by dossierPdfService.ts,
 *   propertyReportPdfBuilder.ts, and dealMemoPdfBuilder.ts. Uses type-only
 *   pdf-lib imports so client bundles never eagerly pull vendor-pdf.
 *
 * KEY ELEMENTS:
 *   - A4_WIDTH, A4_HEIGHT, DEFAULT_MARGIN_X, DEFAULT_MIN_Y
 *   - PdfPalette, createPdfPalette
 *   - sanitizePdfText, wrapPdfLines, wrapPdfTextByWidth
 *   - PdfLayoutCursor, createPdfCursor, ensurePageSpace
 *   - drawBrandedHeaderBanner, drawSectionHeading, drawStatusPill
 *   - drawWrappedTable, drawStandardizedFooters, drawDiagonalWatermark
 *
 * DEPENDENCIES:
 *   - pdf-lib (type-only: PDFDocument, PDFPage, PDFFont, RGB, Rotation)
 *   - @/services/branding/pdfBrandingAdapter (embedBrandingLogoInPdf, resolveContrastTextPalette)
 *   - @/services/branding/types (ResolvedPdfBranding)
 *   - @/services/pdf/pdfTextLayout (sanitizePdfText, wrapTextLines)
 *
 * DATA FLOW:
 *   Input:  pdf-lib document/factories, ResolvedPdfBranding, structured layout blocks
 *   Output: deterministic vector drawing commands on A4 PDFPage instances
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Extracted reusable A4 layout primitives from dossierPdfService.ts
 *     and added wrapped tables, status pills, pagination cursor, and diagonal
 *     advisory watermark support for shared pdf-lib report pipelines.
 *
 * AI AGENT NOTES:
 *   - Never add a static runtime import of 'pdf-lib' here; keep all pdf-lib
 *     imports `import type` so lazy chunk boundaries stay intact.
 *   - Never derive colors from DOM/CSS variables; all RGB colors must remain
 *     deterministic light-paper values.
 * ============================================================
 */

import type { PDFDocument, PDFPage, PDFFont, RGB, Rotation } from 'pdf-lib';
import {
  embedBrandingLogoInPdf,
  resolveContrastTextPalette,
} from '@/services/branding/pdfBrandingAdapter';
import type { ResolvedPdfBranding } from '@/services/branding/types';
import {
  PdfDocumentEngine,
  type PdfDrawRecord,
  type WrappedTableCell,
} from '@/services/pdf/pdfDocumentEngine';
import { sanitizePdfText, wrapTextLines } from '@/services/pdf/pdfTextLayout';

const cursorEngineRegistry = new WeakMap<
  PDFDocument,
  { engine: PdfDocumentEngine; cursor: PdfLayoutCursor }
>();

/**
 * Returns the recorded PdfDocumentEngine draw telemetry for a PDFDocument
 * created via `createPdfCursor` (used by automated layout invariant tests).
 */
export function getPdfDocumentDrawRecords(pdfDoc: PDFDocument): readonly PdfDrawRecord[] {
  return cursorEngineRegistry.get(pdfDoc)?.engine.getDrawRecords() ?? [];
}

export { sanitizePdfText };

export const A4_WIDTH = 595.28;
export const A4_HEIGHT = 841.89;
export const DEFAULT_MARGIN_X = 36;
export const DEFAULT_TOP_Y = A4_HEIGHT - 44;
/**
 * Minimum body Y-coordinate above the standardized footer region.
 * Sized to clear a 3-line final-page disclaimer (top glyph at ~75.5pt) with
 * breathing room so body text never overlaps footer disclaimers.
 */
export const DEFAULT_MIN_Y = 82;

export const STANDARD_FOOTER_CLEARANCE_Y = 56;
export const DISCLAIMER_FOOTER_CLEARANCE_Y = DEFAULT_MIN_Y;

/**
 * Returns the minimum cursor Y-coordinate required to keep body content
 * strictly above the standardized footer (with or without a 3-line disclaimer).
 */
export function getRequiredFooterClearance(hasCustomDisclaimer = true): number {
  return hasCustomDisclaimer ? DISCLAIMER_FOOTER_CLEARANCE_Y : STANDARD_FOOTER_CLEARANCE_Y;
}

export type RgbFactory = (red: number, green: number, blue: number) => RGB;
export type DegreesFactory = (angle: number) => Rotation;

export interface PdfPalette {
  white: RGB;
  primaryColor: RGB;
  primaryDark: RGB;
  headerText: RGB;
  headerSubtext: RGB;
  darkHeaderText: RGB;
  darkHeaderSubtext: RGB;
  primaryTintBg: RGB;
  surfaceLight: RGB;
  surfaceSubtle: RGB;
  textDark: RGB;
  textBody: RGB;
  textMuted: RGB;
  dividerColor: RGB;
  borderStrong: RGB;
  alertAmberBg: RGB;
  alertAmberBorder: RGB;
  alertAmberText: RGB;
  alertRedBg: RGB;
  alertRedBorder: RGB;
  alertRedText: RGB;
  successGreenBg: RGB;
  successGreenBorder: RGB;
  successGreenText: RGB;
  infoBlueBg: RGB;
  infoBlueBorder: RGB;
  infoBlueText: RGB;
}

export type PdfStatusTone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

/**
 * Creates a deterministic light-paper RGB palette from tenant branding
 * or canonical CapeWise light tokens. Screen `.dark` tokens never apply.
 */
export function createPdfPalette(rgb: RgbFactory, branding: ResolvedPdfBranding): PdfPalette {
  const canonicalPrimary = { r: 0.05, g: 0.60, b: 0.85 }; // Primary Blue #0e98d9
  const canonicalPrimaryDark = { r: 0.03, g: 0.40, b: 0.60 };
  const primaryContrast = branding.isWhiteLabeled
    ? { textRgb: branding.headerTextRgb, subtextRgb: branding.headerSubtextRgb }
    : resolveContrastTextPalette(canonicalPrimary);
  const darkContrast = branding.isWhiteLabeled
    ? { textRgb: branding.darkHeaderTextRgb, subtextRgb: branding.darkHeaderSubtextRgb }
    : resolveContrastTextPalette(canonicalPrimaryDark);

  const primaryColor = branding.isWhiteLabeled
    ? rgb(branding.primaryRgb.r, branding.primaryRgb.g, branding.primaryRgb.b)
    : rgb(canonicalPrimary.r, canonicalPrimary.g, canonicalPrimary.b);
  const primaryDark = branding.isWhiteLabeled
    ? rgb(branding.primaryDarkRgb.r, branding.primaryDarkRgb.g, branding.primaryDarkRgb.b)
    : rgb(canonicalPrimaryDark.r, canonicalPrimaryDark.g, canonicalPrimaryDark.b);

  return {
    white: rgb(1, 1, 1),
    primaryColor,
    primaryDark,
    headerText: rgb(
      primaryContrast.textRgb.r,
      primaryContrast.textRgb.g,
      primaryContrast.textRgb.b
    ),
    headerSubtext: rgb(
      primaryContrast.subtextRgb.r,
      primaryContrast.subtextRgb.g,
      primaryContrast.subtextRgb.b
    ),
    darkHeaderText: rgb(
      darkContrast.textRgb.r,
      darkContrast.textRgb.g,
      darkContrast.textRgb.b
    ),
    darkHeaderSubtext: rgb(
      darkContrast.subtextRgb.r,
      darkContrast.subtextRgb.g,
      darkContrast.subtextRgb.b
    ),
    primaryTintBg: rgb(0.92, 0.96, 0.99),
    surfaceLight: rgb(0.96, 0.97, 0.98),
    surfaceSubtle: rgb(0.93, 0.95, 0.97),
    textDark: rgb(0.10, 0.14, 0.18),
    textBody: rgb(0.22, 0.27, 0.33),
    textMuted: rgb(0.42, 0.46, 0.52),
    dividerColor: rgb(0.85, 0.88, 0.92),
    borderStrong: rgb(0.68, 0.73, 0.79),
    alertAmberBg: rgb(0.99, 0.96, 0.88),
    alertAmberBorder: rgb(0.92, 0.78, 0.45),
    alertAmberText: rgb(0.62, 0.38, 0.04),
    alertRedBg: rgb(0.99, 0.92, 0.92),
    alertRedBorder: rgb(0.90, 0.62, 0.62),
    alertRedText: rgb(0.72, 0.14, 0.14),
    successGreenBg: rgb(0.91, 0.98, 0.94),
    successGreenBorder: rgb(0.55, 0.85, 0.68),
    successGreenText: rgb(0.06, 0.48, 0.28),
    infoBlueBg: rgb(0.92, 0.96, 1.0),
    infoBlueBorder: rgb(0.60, 0.78, 0.96),
    infoBlueText: rgb(0.07, 0.36, 0.68),
  };
}

/**
 * Wraps text into lines bounded by character count, preserving blank paragraphs.
 */
export function wrapPdfLines(text: string, maxChars: number): string[] {
  const safeMax = Math.max(8, maxChars);
  const paragraphs = String(text ?? '').split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= safeMax) {
        current += ` ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [''];
}

/**
 * Wraps sanitized text using actual PDFFont glyph metrics to fit within `maxWidth` points.
 */
export function wrapPdfTextByWidth(
  rawText: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  return wrapTextLines(rawText, font, fontSize, maxWidth, undefined, {
    minWidth: 24,
    emptyFallback: [''],
  });
}

export interface PdfLayoutCursor {
  pdfDoc: PDFDocument;
  page: PDFPage;
  y: number;
  pageWidth: number;
  pageHeight: number;
  marginX: number;
  contentWidth: number;
  minY: number;
  topY: number;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  palette: PdfPalette;
  rgb: RgbFactory;
  engine: PdfDocumentEngine;
}

export function createPdfCursor(params: {
  pdfDoc: PDFDocument;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  palette: PdfPalette;
  rgb: RgbFactory;
  pageWidth?: number;
  pageHeight?: number;
  marginX?: number;
  minY?: number;
  topY?: number;
}): PdfLayoutCursor {
  const pageWidth = params.pageWidth ?? A4_WIDTH;
  const pageHeight = params.pageHeight ?? A4_HEIGHT;
  const marginX = params.marginX ?? DEFAULT_MARGIN_X;
  const minY = params.minY ?? DEFAULT_MIN_Y;
  const topY = params.topY ?? pageHeight - 44;
  const engine = new PdfDocumentEngine({
    pdfDoc: params.pdfDoc,
    fontRegular: params.fontRegular,
    fontBold: params.fontBold,
    rgb: params.rgb,
    pageWidth,
    pageHeight,
    marginX,
    reservedFooterHeight: minY,
    continuationTopMargin: pageHeight - topY,
  });
  const page = engine.addPage(pageHeight - topY);

  const cursor: PdfLayoutCursor = {
    pdfDoc: params.pdfDoc,
    page,
    y: topY,
    pageWidth,
    pageHeight,
    marginX,
    contentWidth: pageWidth - marginX * 2,
    minY,
    topY,
    fontRegular: params.fontRegular,
    fontBold: params.fontBold,
    palette: params.palette,
    rgb: params.rgb,
    engine,
  };

  cursorEngineRegistry.set(params.pdfDoc, { engine, cursor });
  return cursor;
}

/**
 * Ensures at least `neededHeight` points remain above `cursor.minY`.
 * If not, appends a fresh A4 page and resets `cursor.y` to `cursor.topY`.
 * Returns true if a new page was created.
 */
export function ensurePageSpace(
  cursor: PdfLayoutCursor,
  neededHeight: number,
  onNewPage?: (cursor: PdfLayoutCursor) => void
): boolean {
  cursor.engine.syncCursor(cursor.page, cursor.y);
  if (cursor.y - neededHeight < cursor.minY) {
    const newPage = cursor.engine.addPage(cursor.pageHeight - cursor.topY);
    cursor.page = newPage;
    cursor.y = cursor.topY;
    onNewPage?.(cursor);
    return true;
  }
  return false;
}

export interface BrandedHeaderBannerOptions {
  branding: ResolvedPdfBranding;
  title: string;
  subtitle: string;
  rightLines?: Array<{ text: string; bold?: boolean }>;
  bannerHeight?: number;
  bannerColor?: RGB;
}

/**
 * Draws a full-width branded header banner at the top of the current page,
 * embedding the tenant's PNG logo when configured, and updates `cursor.y`.
 */
export async function drawBrandedHeaderBanner(
  cursor: PdfLayoutCursor,
  options: BrandedHeaderBannerOptions
): Promise<void> {
  cursor.engine.syncCursor(cursor.page, cursor.y);
  const bannerColor = options.bannerColor ?? cursor.palette.primaryColor;
  const embeddedLogo = await embedBrandingLogoInPdf(cursor.pdfDoc, options.branding, {
    maxWidth: 40,
    maxHeight: 40,
  });

  const useDarkHeaderInk = options.bannerColor === cursor.palette.primaryDark;
  const titleColor = useDarkHeaderInk
    ? cursor.palette.darkHeaderText
    : cursor.palette.headerText;
  const subtextColor = useDarkHeaderInk
    ? cursor.palette.darkHeaderSubtext
    : cursor.palette.headerSubtext;

  cursor.engine.drawHeaderBar({
    backgroundColor: bannerColor,
    titleColor,
    subtitleColor: subtextColor,
    title: options.title,
    subtitle: options.subtitle,
    titleSize: 14,
    subtitleSize: 8.2,
    minHeight: options.bannerHeight ?? 70,
    bottomGap: 16,
    logo: embeddedLogo,
    metaLines: options.rightLines?.map((line) => ({
      text: line.text,
      bold: line.bold,
      size: line.bold ? 8.5 : 7.3,
    })),
  });

  cursor.page = cursor.engine.currentPage;
  cursor.y = cursor.engine.cursorY;
}

/**
 * Draws a section title + horizontal divider rule with pagination protection
 * and width-clamped wrapping via PdfDocumentEngine.
 */
export function drawSectionHeading(
  cursor: PdfLayoutCursor,
  title: string,
  subtitle?: string,
  minFollowingSpace = 44
): void {
  cursor.engine.syncCursor(cursor.page, cursor.y);
  cursor.engine.drawSectionHeading({
    text: title,
    color: cursor.palette.primaryDark,
    dividerColor: cursor.palette.dividerColor,
    size: 10,
    subtitle,
    subtitleColor: cursor.palette.textMuted,
    subtitleSize: 7.2,
    keepWithNextHeight: minFollowingSpace,
    bottomGap: 12,
  });
  cursor.page = cursor.engine.currentPage;
  cursor.y = cursor.engine.cursorY;
}

export function resolveStatusPillColors(
  palette: PdfPalette,
  tone: PdfStatusTone
): { bg: RGB; border: RGB; text: RGB } {
  switch (tone) {
    case 'success':
      return {
        bg: palette.successGreenBg,
        border: palette.successGreenBorder,
        text: palette.successGreenText,
      };
    case 'warning':
      return {
        bg: palette.alertAmberBg,
        border: palette.alertAmberBorder,
        text: palette.alertAmberText,
      };
    case 'error':
      return {
        bg: palette.alertRedBg,
        border: palette.alertRedBorder,
        text: palette.alertRedText,
      };
    case 'info':
      return {
        bg: palette.infoBlueBg,
        border: palette.infoBlueBorder,
        text: palette.infoBlueText,
      };
    case 'neutral':
    default:
      return {
        bg: palette.surfaceSubtle,
        border: palette.dividerColor,
        text: palette.textBody,
      };
  }
}

/**
 * Draws an exact light-paper status pill and returns its rendered width.
 */
export function drawStatusPill(
  page: PDFPage,
  fontBold: PDFFont,
  palette: PdfPalette,
  options: {
    x: number;
    y: number;
    label: string;
    tone: PdfStatusTone;
    fontSize?: number;
    paddingX?: number;
    height?: number;
    maxWidth?: number;
  }
): number {
  const colors = resolveStatusPillColors(palette, options.tone);
  return PdfDocumentEngine.drawStatusPillOnPage({
    page,
    fontBold,
    x: options.x,
    y: options.y,
    label: options.label,
    colors,
    fontSize: options.fontSize,
    paddingX: options.paddingX,
    height: options.height,
    maxWidth: options.maxWidth,
    marginX: DEFAULT_MARGIN_X,
  });
}

export interface PdfTableColumn {
  header: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

export interface PdfTableCell {
  text: string;
  bold?: boolean;
  muted?: boolean;
  pillTone?: PdfStatusTone;
}

export interface PdfTableRow {
  cells: Array<string | PdfTableCell>;
  highlightBg?: RGB;
  isSummaryRow?: boolean;
}

/**
 * Draws a multi-column wrapped table that automatically paginates without
 * splitting any row mid-line and repeats the header row on continuation pages.
 */
export function drawWrappedTable(
  cursor: PdfLayoutCursor,
  columns: PdfTableColumn[],
  rows: PdfTableRow[],
  options?: {
    fontSize?: number;
    headerFontSize?: number;
    cellPaddingX?: number;
    cellPaddingY?: number;
    lineHeight?: number;
  }
): void {
  cursor.engine.syncCursor(cursor.page, cursor.y);
  cursor.engine.drawWrappedTable({
    columns,
    rows: rows.map((row) => ({
      highlightBg: row.highlightBg,
      isSummaryRow: row.isSummaryRow,
      cells: row.cells.map((cell): string | WrappedTableCell => {
        if (typeof cell === 'string') return cell;
        return {
          text: cell.text,
          bold: cell.bold,
          muted: cell.muted,
          pillColors: cell.pillTone
            ? resolveStatusPillColors(cursor.palette, cell.pillTone)
            : undefined,
        };
      }),
    })),
    headerBg: cursor.palette.surfaceSubtle,
    headerTextColor: cursor.palette.textDark,
    borderColor: cursor.palette.dividerColor,
    summaryBorderColor: cursor.palette.borderStrong,
    rowBg: cursor.palette.white,
    summaryBg: cursor.palette.surfaceLight,
    textColor: cursor.palette.textDark,
    mutedColor: cursor.palette.textMuted,
    fontSize: options?.fontSize,
    headerFontSize: options?.headerFontSize,
    cellPaddingX: options?.cellPaddingX,
    cellPaddingY: options?.cellPaddingY,
    lineHeight: options?.lineHeight,
    bottomGap: 10,
  });
  cursor.page = cursor.engine.currentPage;
  cursor.y = cursor.engine.cursorY;
}

export interface StandardizedFooterOptions {
  fontRegular: PDFFont;
  fontBold: PDFFont;
  palette: Pick<PdfPalette, 'dividerColor' | 'textMuted' | 'primaryDark'>;
  statutoryNotice: string;
  secondaryLine: string;
  customDisclaimer?: string;
  marginX?: number;
}

/**
 * Draws standardized repeatable footers with divider, statutory notice,
 * secondary verification/provenance line, optional final-page tenant
 * disclaimer (with dynamic vertical clearance), and "Page X of Y" numbering
 * via PdfDocumentEngine.
 */
export function drawStandardizedFooters(
  pdfDoc: PDFDocument,
  options: StandardizedFooterOptions
): void {
  const registered = cursorEngineRegistry.get(pdfDoc);
  let engine: PdfDocumentEngine;

  if (registered) {
    engine = registered.engine;
    engine.syncCursor(registered.cursor.page, registered.cursor.y);
  } else {
    const firstPage = pdfDoc.getPageCount() > 0 ? pdfDoc.getPage(0) : null;
    const size = firstPage ? firstPage.getSize() : { width: A4_WIDTH, height: A4_HEIGHT };
    engine = new PdfDocumentEngine({
      pdfDoc,
      fontRegular: options.fontRegular,
      fontBold: options.fontBold,
      rgb: (() => options.palette.textMuted) as RgbFactory,
      pageWidth: size.width,
      pageHeight: size.height,
      marginX: options.marginX ?? DEFAULT_MARGIN_X,
      reservedFooterHeight: DEFAULT_MIN_Y,
    });
    engine.adoptExistingPages(DEFAULT_MIN_Y);
  }

  engine.finalizeFooters({
    dividerColor: options.palette.dividerColor,
    noticeText: options.statutoryNotice,
    noticeColor: options.palette.textMuted,
    verificationText: options.secondaryLine,
    verificationColor: options.palette.primaryDark,
    pageNumberColor: options.palette.textMuted,
    noticeSize: 6.4,
    verificationSize: 6.4,
    customDisclaimer: options.customDisclaimer,
    disclaimerColor: options.palette.textMuted,
    disclaimerSize: 6.5,
    disclaimerMaxLines: 3,
  });

  if (registered) {
    registered.cursor.page = engine.currentPage;
    registered.cursor.y = engine.cursorY;
  }
}

/**
 * Draws a deterministic semi-transparent diagonal advisory watermark across a page
 * (used on unentitled feasibility dossier previews).
 */
export function drawDiagonalWatermark(
  page: PDFPage,
  fontBold: PDFFont,
  text: string,
  rgb: RgbFactory,
  degrees: DegreesFactory
): void {
  PdfDocumentEngine.drawDiagonalWatermarkOnPage({
    page,
    fontBold,
    text,
    color: rgb(0.55, 0.12, 0.12),
    rotate: degrees(45),
    fontSize: 30,
    opacity: 0.14,
  });
}
