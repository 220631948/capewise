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
 *   - 2026-12-28: Hardened header banner collision bounds, section heading wrapping,
 *     status pill and table header clamping, and standardized footer clearance/clamping.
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
  sanitizePdfText,
  truncateText,
  wrapTextLines,
} from '@/services/pdf/pdfTextLayout';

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
  const page = params.pdfDoc.addPage([pageWidth, pageHeight]);

  return {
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
  };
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
  if (cursor.y - neededHeight < cursor.minY) {
    cursor.page = cursor.pdfDoc.addPage([cursor.pageWidth, cursor.pageHeight]);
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
  const bannerHeight = options.bannerHeight ?? 70;
  const bannerY = cursor.pageHeight - bannerHeight;
  const bannerColor = options.bannerColor ?? cursor.palette.primaryColor;

  cursor.page.drawRectangle({
    x: 0,
    y: bannerY,
    width: cursor.pageWidth,
    height: bannerHeight,
    color: bannerColor,
  });

  const embeddedLogo = await embedBrandingLogoInPdf(cursor.pdfDoc, options.branding, {
    maxWidth: 40,
    maxHeight: 40,
  });

  let headerTextX = cursor.marginX;
  if (embeddedLogo) {
    cursor.page.drawImage(embeddedLogo.image, {
      x: cursor.marginX,
      y: cursor.pageHeight - bannerHeight / 2 - embeddedLogo.height / 2,
      width: embeddedLogo.width,
      height: embeddedLogo.height,
    });
    headerTextX = cursor.marginX + embeddedLogo.width + 12;
  }

  const useDarkHeaderInk = options.bannerColor === cursor.palette.primaryDark;
  const titleColor = useDarkHeaderInk
    ? cursor.palette.darkHeaderText
    : cursor.palette.headerText;
  const subtextColor = useDarkHeaderInk
    ? cursor.palette.darkHeaderSubtext
    : cursor.palette.headerSubtext;

  const rightEdgeX = cursor.pageWidth - cursor.marginX;
  const availableWidth = Math.max(0, rightEdgeX - headerTextX);
  const columnGutter = 12;

  const clampedRightLines: Array<{
    text: string;
    size: number;
    font: PDFFont;
    color: RGB;
    width: number;
  }> = [];

  if (options.rightLines && options.rightLines.length > 0) {
    const maxRightColWidth = Math.max(
      0,
      Math.min(220, Math.floor(Math.max(0, availableWidth - columnGutter) * 0.42))
    );
    options.rightLines.forEach((line) => {
      const size = line.bold ? 8.5 : 7.3;
      const font = line.bold ? cursor.fontBold : cursor.fontRegular;
      const text = truncateText(line.text, font, size, maxRightColWidth, { minWidth: 0 });
      const width = font.widthOfTextAtSize(text, size);
      clampedRightLines.push({
        text,
        size,
        font,
        color: line.bold ? titleColor : subtextColor,
        width,
      });
    });
  }

  const reservedRightWidth =
    clampedRightLines.length > 0
      ? Math.max(...clampedRightLines.map((line) => line.width)) + columnGutter
      : 0;
  const leftMaxWidth = Math.max(0, availableWidth - reservedRightWidth);

  const clampedTitle = truncateText(options.title, cursor.fontBold, 14, leftMaxWidth, {
    minWidth: 0,
  });
  if (clampedTitle) {
    cursor.page.drawText(clampedTitle, {
      x: headerTextX,
      y: cursor.pageHeight - 30,
      size: 14,
      font: cursor.fontBold,
      color: titleColor,
    });
  }

  const clampedSubtitle = truncateText(options.subtitle, cursor.fontRegular, 8.2, leftMaxWidth, {
    minWidth: 0,
  });
  if (clampedSubtitle) {
    cursor.page.drawText(clampedSubtitle, {
      x: headerTextX,
      y: cursor.pageHeight - 46,
      size: 8.2,
      font: cursor.fontRegular,
      color: subtextColor,
    });
  }

  clampedRightLines.forEach((line, idx) => {
    if (!line.text) return;
    cursor.page.drawText(line.text, {
      x: rightEdgeX - line.width,
      y: cursor.pageHeight - 24 - idx * 12,
      size: line.size,
      font: line.font,
      color: line.color,
    });
  });

  cursor.y = bannerY - 16;
}

/**
 * Draws a section title + horizontal divider rule with pagination protection.
 */
export function drawSectionHeading(
  cursor: PdfLayoutCursor,
  title: string,
  subtitle?: string,
  minFollowingSpace = 44
): void {
  const titleLines = wrapPdfTextByWidth(title, cursor.fontBold, 10, cursor.contentWidth);
  const subtitleLines = subtitle
    ? wrapPdfTextByWidth(subtitle, cursor.fontBold, 7.2, cursor.contentWidth)
    : [];
  const titleHeight = 16 + Math.max(0, titleLines.length - 1) * 12;
  const subtitleHeight = subtitleLines.length > 0 ? subtitleLines.length * 10 + 2 : 0;

  ensurePageSpace(cursor, minFollowingSpace + titleHeight + subtitleHeight);

  titleLines.forEach((line, idx) => {
    cursor.page.drawText(line, {
      x: cursor.marginX,
      y: cursor.y,
      size: 10,
      font: cursor.fontBold,
      color: cursor.palette.primaryDark,
    });
    if (idx < titleLines.length - 1) {
      cursor.y -= 12;
    }
  });
  cursor.y -= 6;
  cursor.page.drawLine({
    start: { x: cursor.marginX, y: cursor.y },
    end: { x: cursor.pageWidth - cursor.marginX, y: cursor.y },
    thickness: 0.6,
    color: cursor.palette.dividerColor,
  });
  cursor.y -= 12;

  if (subtitleLines.length > 0) {
    subtitleLines.forEach((line) => {
      cursor.page.drawText(line, {
        x: cursor.marginX,
        y: cursor.y,
        size: 7.2,
        font: cursor.fontBold,
        color: cursor.palette.textMuted,
      });
      cursor.y -= 10;
    });
    cursor.y -= 2;
  }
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
  const fontSize = options.fontSize ?? 6.8;
  const paddingX = options.paddingX ?? 6;
  const height = options.height ?? 14;
  const maxWidth = options.maxWidth ?? 160;
  const maxLabelWidth = Math.max(0, maxWidth - paddingX * 2);
  const label = truncateText(
    options.label.toUpperCase(),
    fontBold,
    fontSize,
    maxLabelWidth,
    { minWidth: 0 }
  );
  const textWidth = fontBold.widthOfTextAtSize(label, fontSize);
  const pillWidth = Math.min(maxWidth, textWidth + paddingX * 2);
  const colors = resolveStatusPillColors(palette, options.tone);

  page.drawRectangle({
    x: options.x,
    y: options.y,
    width: pillWidth,
    height,
    color: colors.bg,
    borderColor: colors.border,
    borderWidth: 0.6,
  });

  if (label) {
    page.drawText(label, {
      x: options.x + paddingX,
      y: options.y + (height - fontSize) / 2 + 1,
      size: fontSize,
      font: fontBold,
      color: colors.text,
    });
  }

  return pillWidth;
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
  const fontSize = options?.fontSize ?? 7.4;
  const headerFontSize = options?.headerFontSize ?? 7.0;
  const padX = options?.cellPaddingX ?? 6;
  const padY = options?.cellPaddingY ?? 5;
  const lineHeight = options?.lineHeight ?? 9.5;
  const headerHeight = 19;
  const totalWidth = columns.reduce((sum, col) => sum + col.width, 0);

  const drawHeaderRow = () => {
    cursor.page.drawRectangle({
      x: cursor.marginX,
      y: cursor.y - headerHeight,
      width: totalWidth,
      height: headerHeight,
      color: cursor.palette.surfaceSubtle,
      borderColor: cursor.palette.dividerColor,
      borderWidth: 0.5,
    });

    let colX = cursor.marginX;
    for (const col of columns) {
      const maxHeaderWidth = Math.max(0, col.width - padX * 2);
      const text = truncateText(
        col.header.toUpperCase(),
        cursor.fontBold,
        headerFontSize,
        maxHeaderWidth,
        { minWidth: 0 }
      );
      const textW = cursor.fontBold.widthOfTextAtSize(text, headerFontSize);
      const drawX =
        col.align === 'right'
          ? colX + col.width - padX - textW
          : col.align === 'center'
          ? colX + (col.width - textW) / 2
          : colX + padX;
      if (text) {
        cursor.page.drawText(text, {
          x: Math.max(colX + 2, drawX),
          y: cursor.y - headerHeight + 6,
          size: headerFontSize,
          font: cursor.fontBold,
          color: cursor.palette.textDark,
        });
      }
      colX += col.width;
    }

    cursor.y -= headerHeight;
  };

  ensurePageSpace(cursor, headerHeight + 22);
  drawHeaderRow();

  for (const row of rows) {
    const normalizedCells: PdfTableCell[] = row.cells.map((cell) =>
      typeof cell === 'string' ? { text: cell } : cell
    );

    const wrappedPerCol = columns.map((col, colIdx) => {
      const cell = normalizedCells[colIdx] ?? { text: '' };
      if (cell.pillTone) {
        return [sanitizePdfText(cell.text)];
      }
      const font = cell.bold || row.isSummaryRow ? cursor.fontBold : cursor.fontRegular;
      return wrapPdfTextByWidth(cell.text, font, fontSize, col.width - padX * 2);
    });

    const maxLines = Math.max(1, ...wrappedPerCol.map((lines) => lines.length));
    const rowHeight = Math.max(18, maxLines * lineHeight + padY * 2);

    ensurePageSpace(cursor, rowHeight + 4, () => {
      drawHeaderRow();
    });

    const rowBottomY = cursor.y - rowHeight;
    cursor.page.drawRectangle({
      x: cursor.marginX,
      y: rowBottomY,
      width: totalWidth,
      height: rowHeight,
      color: row.highlightBg ?? (row.isSummaryRow ? cursor.palette.surfaceLight : cursor.palette.white),
      borderColor: row.isSummaryRow ? cursor.palette.borderStrong : cursor.palette.dividerColor,
      borderWidth: row.isSummaryRow ? 0.7 : 0.4,
    });

    let colX = cursor.marginX;
    columns.forEach((col, colIdx) => {
      const cell = normalizedCells[colIdx] ?? { text: '' };
      if (cell.pillTone) {
        const pillMaxWidth = Math.max(0, col.width - 6);
        const pillLabel = truncateText(
          cell.text.toUpperCase(),
          cursor.fontBold,
          6.4,
          Math.max(0, pillMaxWidth - 10),
          { minWidth: 0 }
        );
        const pillTextW = cursor.fontBold.widthOfTextAtSize(pillLabel, 6.4);
        const pillW = Math.min(pillMaxWidth, pillTextW + 10);
        const pillX =
          col.align === 'center'
            ? colX + (col.width - pillW) / 2
            : col.align === 'right'
            ? colX + col.width - padX - pillW
            : colX + padX;
        drawStatusPill(cursor.page, cursor.fontBold, cursor.palette, {
          x: Math.max(colX + 2, pillX),
          y: rowBottomY + (rowHeight - 13) / 2,
          label: cell.text,
          tone: cell.pillTone,
          fontSize: 6.4,
          paddingX: 5,
          height: 13,
          maxWidth: pillMaxWidth,
        });
      } else {
        const lines = wrappedPerCol[colIdx];
        const font = cell.bold || row.isSummaryRow ? cursor.fontBold : cursor.fontRegular;
        const color = cell.muted ? cursor.palette.textMuted : cursor.palette.textDark;
        lines.forEach((line, lineIdx) => {
          const textW = font.widthOfTextAtSize(line, fontSize);
          const drawX =
            col.align === 'right'
              ? colX + col.width - padX - textW
              : col.align === 'center'
              ? colX + (col.width - textW) / 2
              : colX + padX;
          cursor.page.drawText(line, {
            x: Math.max(colX + 2, drawX),
            y: cursor.y - padY - fontSize - lineIdx * lineHeight,
            size: fontSize,
            font,
            color,
          });
        });
      }
      colX += col.width;
    });

    cursor.y = rowBottomY;
  }

  cursor.y -= 10;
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
 * disclaimer, and "Page X of Y" numbering across all pages.
 */
export function drawStandardizedFooters(
  pdfDoc: PDFDocument,
  options: StandardizedFooterOptions
): void {
  const marginX = options.marginX ?? DEFAULT_MARGIN_X;
  const totalPages = pdfDoc.getPageCount();
  const footerY = 24;

  for (let i = 0; i < totalPages; i++) {
    const page = pdfDoc.getPage(i);
    const { width } = page.getSize();

    if (options.customDisclaimer && i === totalPages - 1) {
      const disclaimerLines = wrapTextLines(
        options.customDisclaimer,
        options.fontRegular,
        6.5,
        width - marginX * 2,
        3
      );
      disclaimerLines.forEach((line, idx) => {
        page.drawText(line, {
          x: marginX,
          y: 52 + (disclaimerLines.length - 1 - idx) * 8.5,
          size: 6.5,
          font: options.fontRegular,
          color: options.palette.textMuted,
        });
      });
    }

    page.drawLine({
      start: { x: marginX, y: footerY + 22 },
      end: { x: width - marginX, y: footerY + 22 },
      thickness: 0.5,
      color: options.palette.dividerColor,
    });

    const pageLabel = `Page ${i + 1} of ${totalPages}`;
    const pageLabelWidth = options.fontRegular.widthOfTextAtSize(pageLabel, 7);
    const pageLabelX = width - marginX - pageLabelWidth;
    const footerGutter = 12;
    const maxFooterLeftWidth = Math.max(0, pageLabelX - marginX - footerGutter);

    const clampedStatutoryNotice = truncateText(
      options.statutoryNotice,
      options.fontRegular,
      6.4,
      maxFooterLeftWidth,
      { minWidth: 0 }
    );
    if (clampedStatutoryNotice) {
      page.drawText(clampedStatutoryNotice, {
        x: marginX,
        y: footerY + 12,
        size: 6.4,
        font: options.fontRegular,
        color: options.palette.textMuted,
      });
    }

    const clampedSecondaryLine = truncateText(
      options.secondaryLine,
      options.fontBold,
      6.4,
      maxFooterLeftWidth,
      { minWidth: 0 }
    );
    if (clampedSecondaryLine) {
      page.drawText(clampedSecondaryLine, {
        x: marginX,
        y: footerY + 2,
        size: 6.4,
        font: options.fontBold,
        color: options.palette.primaryDark,
      });
    }

    page.drawText(pageLabel, {
      x: pageLabelX,
      y: footerY + 2,
      size: 7,
      font: options.fontRegular,
      color: options.palette.textMuted,
    });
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
  const { width, height } = page.getSize();
  const label = sanitizePdfText(text.toUpperCase());
  const fontSize = 30;
  const textWidth = fontBold.widthOfTextAtSize(label, fontSize);
  const angleRad = (45 * Math.PI) / 180;
  const centerX = width / 2;
  const centerY = height / 2;
  const startX = centerX - (textWidth / 2) * Math.cos(angleRad);
  const startY = centerY - (textWidth / 2) * Math.sin(angleRad);

  page.drawText(label, {
    x: startX,
    y: startY,
    size: fontSize,
    font: fontBold,
    color: rgb(0.55, 0.12, 0.12),
    opacity: 0.14,
    rotate: degrees(45),
  });
}
