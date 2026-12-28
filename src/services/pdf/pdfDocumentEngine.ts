/**
 * ============================================================
 * FILE: src/services/pdf/pdfDocumentEngine.ts
 * PURPOSE:
 *   Pure declarative block-flow PDF layout engine wrapping a pdf-lib PDFDocument
 *   with an A4 content frame, consolidated WinAnsi text sanitization, metric-based
 *   horizontal clamping, WCAG-safe banner foreground consumption, and automatic
 *   page creation before content can collide with the reserved footer band.
 *
 * RESPONSIBILITIES:
 *   - Provide a single consolidated WinAnsi text sanitizer (`sanitizePdfText`)
 *     normalizing planning/math symbols and emoji while preserving Afrikaans
 *     diacritics, `§`, and `m²`
 *   - Enforce horizontal bounds (`marginX` to `pageWidth - marginX`) and vertical
 *     footer clearance (`reservedFooterHeight`) on every body text draw call
 *   - Provide reusable declarative block primitives: header bars with logo &
 *     right-aligned metadata, auto-sizing 1/2-column key-value panels, two-column
 *     lists, auto-sizing alert banners, metric card grids, dual rate cards,
 *     centered map/vector cadastre frames, key-value rows, paragraphs, and
 *     multi-line custom disclaimers
 *   - Stamp accurate `Page X of Y` footers across all generated pages
 *
 * ARCHITECTURE ROLE:
 *   Pure domain/layout module shared by `dossierPdfService.ts` and
 *   `cartographicPrintService.ts` (for `sanitizePdfText`). Uses type-only
 *   `pdf-lib` imports to preserve `npm run qa:lazy-chunks` bundle boundaries.
 *
 * KEY ELEMENTS:
 *   - sanitizePdfText, wrapTextToWidth, truncateTextToWidth
 *   - PdfDocumentEngine, A4_PAGE_WIDTH, A4_PAGE_HEIGHT, DEFAULT_MARGIN_X, DEFAULT_RESERVED_FOOTER_HEIGHT
 *   - HeaderBarBlock, KeyValuePanelBlock, TwoColumnListBlock, AlertBannerBlock,
 *     MetricGridBlock, DualRateCardsBlock, MapFrameBlock, KeyValueRowsBlock
 *
 * DEPENDENCIES:
 *   - pdf-lib (type-only: PDFDocument, PDFFont, PDFImage, PDFPage, RGB)
 *
 * DATA FLOW:
 *   Input:
 *     Runtime `pdf-lib` PDFDocument + embedded regular/bold fonts + RGB factory +
 *     declarative layout block specifications
 *   Output:
 *     Mutated PDFDocument pages with guaranteed margin, footer, and WinAnsi
 *     invariants plus optional draw-call telemetry for layout verification
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added optional `sourceIds` support to `FooterSpec` and
 *     `finalizeFooters` routed through `buildNonOverridablePdfFooter` so
 *     mandatory statutory and dataset attribution lines render cleanly inside
 *     the reserved footer band.
 *   - 2026-12-27: Created to replace manual Y-cursor arithmetic and fixed-height
 *     cards in `dossierPdfService.ts` and consolidate WinAnsi sanitization.
 *
 * AI AGENT NOTES:
 *   - Never add a runtime `import ... from 'pdf-lib'` in this file; keep all
 *     `pdf-lib` imports type-only so client lazy-chunk boundaries remain intact.
 *   - Never hardcode white RGB values for banner text; always consume caller-
 *     supplied WCAG contrast-resolved foreground RGB tokens.
 * ============================================================
 */

import type { PDFDocument, PDFFont, PDFImage, PDFPage, RGB } from 'pdf-lib';
import type { AttributionSourceId } from '@/registry/attributionRegistry';
import { buildNonOverridablePdfFooter } from '@/utils/pdfFooterAttribution';

export const A4_PAGE_WIDTH = 595.28;
export const A4_PAGE_HEIGHT = 841.89;
export const DEFAULT_MARGIN_X = 36;
export const DEFAULT_RESERVED_FOOTER_HEIGHT = 56;
export const DEFAULT_CONTINUATION_TOP_MARGIN = 44;

export type PdfRgbFactory = (red: number, green: number, blue: number) => RGB;

export interface SanitizePdfTextOptions {
  preserveNewlines?: boolean;
}

/**
 * Consolidated WinAnsi sanitizer for pdf-lib StandardFonts (Helvetica / Times / Courier).
 * Normalizes common planning, mathematical, typographic, and whitespace characters
 * while preserving printable ASCII (`0x20-0x7E`) and WinAnsi Latin-1 characters
 * (`0xA1-0xFF`, excluding soft hyphen `0xAD`) such as Afrikaans diacritics, `§`, and `m²`.
 */
export function sanitizePdfText(
  value: string,
  options?: SanitizePdfTextOptions
): string {
  if (!value) return '';

  const normalized = String(value)
    .replace(/\r\n?/g, '\n')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/[\u2212\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u202f\u00a0]/g, ' ')
    .replace(/[\u2713\u2714]/g, 'OK')
    .replace(/[\u2717\u2718]/g, 'X')
    .replace(/(?:\u00ad|\u200b|\u200c|\u200d|\ufeff|\ufe0e|\ufe0f)/g, '')
    // Strip surrogate pairs (emoji and astral-plane symbols)
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ' ');

  if (options?.preserveNewlines) {
    return normalized
      .split('\n')
      .map((line) =>
        line
          .replace(/[^\x20-\x7e\u00a1-\u00ff]/g, ' ')
          .replace(/[ \t]+/g, ' ')
          .trim()
      )
      .join('\n')
      .trim();
  }

  return normalized
    .replace(/[^\x20-\x7e\u00a1-\u00ff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Truncates text with an ASCII ellipsis so its measured width in `font` at `fontSize`
 * never exceeds `maxWidth`. Always sanitizes input first.
 */
export function truncateTextToWidth(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string {
  const clean = sanitizePdfText(text);
  if (!clean || maxWidth <= 0) return '';
  if (font.widthOfTextAtSize(clean, fontSize) <= maxWidth) {
    return clean;
  }
  const ellipsis = '...';
  if (font.widthOfTextAtSize(ellipsis, fontSize) > maxWidth) {
    return '';
  }
  let end = clean.length;
  while (end > 1) {
    const candidate = `${clean.slice(0, end).trimEnd()}${ellipsis}`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      return candidate;
    }
    end -= 1;
  }
  return ellipsis;
}

/**
 * Splits a single overlong token (e.g. a URL or unbroken code) into chunks that
 * each fit within `maxWidth`.
 */
function splitOversizedWord(
  word: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
    return [word];
  }
  const parts: string[] = [];
  let remaining = word;
  while (remaining.length > 0) {
    let sliceLen = remaining.length;
    while (sliceLen > 1 && font.widthOfTextAtSize(remaining.slice(0, sliceLen), fontSize) > maxWidth) {
      sliceLen -= 1;
    }
    parts.push(remaining.slice(0, sliceLen));
    remaining = remaining.slice(sliceLen);
  }
  return parts;
}

/**
 * Wraps text into lines measured with actual `pdf-lib` font metrics so every
 * returned line has width <= `maxWidth`. Preserves explicit newline breaks.
 */
export function wrapTextToWidth(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
  maxLines?: number
): string[] {
  const clean = sanitizePdfText(text, { preserveNewlines: true });
  if (!clean || maxWidth <= 0) return [];

  const paragraphs = clean.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      if (maxLines && lines.length >= maxLines) break;
      continue;
    }

    const rawWords = para.split(' ');
    const words: string[] = [];
    for (const w of rawWords) {
      if (font.widthOfTextAtSize(w, fontSize) > maxWidth) {
        words.push(...splitOversizedWord(w, font, fontSize, maxWidth));
      } else {
        words.push(w);
      }
    }

    let current = '';
    for (let i = 0; i < words.length; i += 1) {
      const word = words[i];
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          if (maxLines && lines.length >= maxLines) {
            // Re-attach remaining text onto the final line and truncate with ellipsis
            const remainder = [lines.pop()!, word, ...words.slice(i + 1)].join(' ');
            lines.push(truncateTextToWidth(remainder, font, fontSize, maxWidth));
            return lines;
          }
        }
        current = word;
      }
    }

    if (current) {
      lines.push(current);
      if (maxLines && lines.length >= maxLines) {
        break;
      }
    }
  }

  if (maxLines && lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = truncateTextToWidth(kept[maxLines - 1], font, fontSize, maxWidth);
    return kept;
  }

  return lines;
}

export interface PdfDrawRecord {
  pageIndex: number;
  zone: 'header' | 'body' | 'footer';
  text: string;
  x: number;
  y: number;
  width: number;
  size: number;
}

export interface PdfEngineOptions {
  pdfDoc: PDFDocument;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  rgb: PdfRgbFactory;
  pageWidth?: number;
  pageHeight?: number;
  marginX?: number;
  reservedFooterHeight?: number;
  continuationTopMargin?: number;
}

export interface HeaderMetaLine {
  text: string;
  bold?: boolean;
  size?: number;
}

export interface HeaderBarBlock {
  backgroundColor: RGB;
  /** WCAG AA contrast-resolved primary ink color (never hardcoded white). */
  titleColor: RGB;
  /** WCAG AA contrast-resolved secondary ink color (never hardcoded white). */
  subtitleColor: RGB;
  title: string;
  subtitle?: string;
  titleSize?: number;
  subtitleSize?: number;
  minHeight?: number;
  bottomGap?: number;
  logo?: { image: PDFImage; width: number; height: number } | null;
  metaLines?: HeaderMetaLine[];
}

export interface SectionHeadingBlock {
  text: string;
  color: RGB;
  dividerColor: RGB;
  size?: number;
  /** Minimum height below heading to keep together on the same page. */
  keepWithNextHeight?: number;
  bottomGap?: number;
}

export interface KeyValueItem {
  label: string;
  value: string;
  labelColor?: RGB;
  valueColor?: RGB;
  valueBold?: boolean;
  size?: number;
}

export interface KeyValuePanelBlock {
  title?: string;
  titleColor?: RGB;
  titleSize?: number;
  backgroundColor: RGB;
  borderColor: RGB;
  defaultLabelColor: RGB;
  defaultValueColor: RGB;
  leftItems: KeyValueItem[];
  rightItems?: KeyValueItem[];
  /** Width ratio for left column when rightItems are present (default 0.43). */
  leftColumnRatio?: number;
  paddingX?: number;
  paddingY?: number;
  bottomGap?: number;
}

export interface TwoColumnListBlock {
  leftHeading: string;
  rightHeading: string;
  leftItems: string[];
  rightItems: string[];
  headingColor: RGB;
  leftItemColor: RGB;
  rightItemColor: RGB;
  headingSize?: number;
  itemSize?: number;
  lineHeight?: number;
  bulletPrefix?: string;
  bottomGap?: number;
}

export interface AlertBannerBlock {
  title?: string;
  body?: string | string[];
  backgroundColor: RGB;
  borderColor: RGB;
  titleColor: RGB;
  bodyColor: RGB;
  titleSize?: number;
  bodySize?: number;
  paddingX?: number;
  paddingY?: number;
  bottomGap?: number;
}

export interface MetricGridItem {
  label: string;
  value: string;
}

export interface MetricGridBlock {
  items: MetricGridItem[];
  columns?: number;
  backgroundColor: RGB;
  borderColor: RGB;
  labelColor: RGB;
  valueColor: RGB;
  labelSize?: number;
  valueSize?: number;
  minRowHeight?: number;
  gapX?: number;
  gapY?: number;
  bottomGap?: number;
}

export interface RateCardSpec {
  heading: string;
  figure: string;
  subtext: string;
}

export interface DualRateCardsBlock {
  left: RateCardSpec;
  right: RateCardSpec;
  backgroundColor: RGB;
  borderColor: RGB;
  headingColor: RGB;
  figureColor: RGB;
  subtextColor: RGB;
  gap?: number;
  bottomGap?: number;
}

export interface MapFrameBlock {
  height?: number;
  embeddedImage?: PDFImage | null;
  fallbackTitle: string;
  fallbackPrimaryLabel: string;
  fallbackSecondaryLabel: string;
  backgroundColor: RGB;
  borderColor: RGB;
  parcelFillColor: RGB;
  parcelBorderColor: RGB;
  titleColor: RGB;
  primaryLabelColor: RGB;
  secondaryLabelColor: RGB;
  compassColor: RGB;
  bottomGap?: number;
}

export interface KeyValueRowItem {
  label: string;
  value: string;
}

export interface KeyValueRowsBlock {
  rows: KeyValueRowItem[];
  labelColor: RGB;
  valueColor: RGB;
  labelColumnWidth?: number;
  size?: number;
  lineHeight?: number;
  bottomGap?: number;
}

export interface ParagraphBlock {
  text: string;
  color: RGB;
  size?: number;
  lineHeight?: number;
  indentX?: number;
  boldFirstLine?: boolean;
  bottomGap?: number;
}

export interface FooterSpec {
  dividerColor: RGB;
  noticeText: string;
  noticeColor: RGB;
  verificationText: string;
  verificationColor: RGB;
  pageNumberColor: RGB;
  noticeSize?: number;
  verificationSize?: number;
  sourceIds?: readonly AttributionSourceId[];
}

/**
 * Pure declarative block-flow PDF layout engine.
 */
export class PdfDocumentEngine {
  readonly pdfDoc: PDFDocument;
  readonly fontRegular: PDFFont;
  readonly fontBold: PDFFont;
  readonly rgb: PdfRgbFactory;
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly marginX: number;
  readonly contentWidth: number;
  readonly contentRight: number;
  readonly reservedFooterHeight: number;
  readonly continuationTopMargin: number;

  private pages: PDFPage[] = [];
  private currentPageIndex = -1;
  private currentY = 0;
  private drawRecords: PdfDrawRecord[] = [];

  constructor(options: PdfEngineOptions) {
    this.pdfDoc = options.pdfDoc;
    this.fontRegular = options.fontRegular;
    this.fontBold = options.fontBold;
    this.rgb = options.rgb;
    this.pageWidth = options.pageWidth ?? A4_PAGE_WIDTH;
    this.pageHeight = options.pageHeight ?? A4_PAGE_HEIGHT;
    this.marginX = options.marginX ?? DEFAULT_MARGIN_X;
    this.contentWidth = this.pageWidth - this.marginX * 2;
    this.contentRight = this.pageWidth - this.marginX;
    this.reservedFooterHeight = options.reservedFooterHeight ?? DEFAULT_RESERVED_FOOTER_HEIGHT;
    this.continuationTopMargin = options.continuationTopMargin ?? DEFAULT_CONTINUATION_TOP_MARGIN;
  }

  get pageCount(): number {
    return this.pages.length;
  }

  get cursorY(): number {
    return this.currentY;
  }

  get remainingHeight(): number {
    return Math.max(0, this.currentY - this.reservedFooterHeight);
  }

  get currentPage(): PDFPage {
    if (this.currentPageIndex < 0) {
      return this.addPage();
    }
    return this.pages[this.currentPageIndex];
  }

  getDrawRecords(): readonly PdfDrawRecord[] {
    return this.drawRecords;
  }

  /**
   * Adds a fresh A4 page and positions the flow cursor at the top margin.
   */
  addPage(topMargin = this.continuationTopMargin): PDFPage {
    const page = this.pdfDoc.addPage([this.pageWidth, this.pageHeight]);
    this.pages.push(page);
    this.currentPageIndex = this.pages.length - 1;
    this.currentY = this.pageHeight - topMargin;
    return page;
  }

  /**
   * Ensures at least `neededHeight` points remain above the reserved footer band.
   * Automatically starts a new page when the block would otherwise touch the footer.
   */
  ensureSpace(neededHeight: number): PDFPage {
    if (this.currentPageIndex < 0) {
      return this.addPage();
    }
    if (this.currentY - neededHeight < this.reservedFooterHeight) {
      return this.addPage();
    }
    return this.pages[this.currentPageIndex];
  }

  advanceCursor(delta: number): void {
    this.currentY -= delta;
  }

  /**
   * Single sanitized, width-clamped text draw choke point.
   */
  drawSafeText(params: {
    page?: PDFPage;
    pageIndex?: number;
    zone: 'header' | 'body' | 'footer';
    text: string;
    x: number;
    y: number;
    maxWidth: number;
    font: PDFFont;
    size: number;
    color: RGB;
    align?: 'left' | 'right' | 'center';
  }): number {
    const page = params.page ?? this.currentPage;
    const pageIndex = params.pageIndex ?? this.currentPageIndex;

    const clampedX = Math.max(this.marginX, params.x);
    const availableRight = Math.max(0, this.contentRight - clampedX);
    const effectiveMaxWidth = Math.min(params.maxWidth, availableRight);

    const safe = truncateTextToWidth(params.text, params.font, params.size, effectiveMaxWidth);
    if (!safe) return 0;

    const measuredWidth = params.font.widthOfTextAtSize(safe, params.size);
    let drawX = clampedX;
    if (params.align === 'right') {
      drawX = Math.max(clampedX, clampedX + effectiveMaxWidth - measuredWidth);
    } else if (params.align === 'center') {
      drawX = Math.max(clampedX, clampedX + (effectiveMaxWidth - measuredWidth) / 2);
    }

    // Final hard clamp to content frame
    if (drawX + measuredWidth > this.contentRight + 0.01) {
      drawX = Math.max(this.marginX, this.contentRight - measuredWidth);
    }

    page.drawText(safe, {
      x: drawX,
      y: params.y,
      size: params.size,
      font: params.font,
      color: params.color,
    });

    this.drawRecords.push({
      pageIndex,
      zone: params.zone,
      text: safe,
      x: drawX,
      y: params.y,
      width: measuredWidth,
      size: params.size,
    });

    return measuredWidth;
  }

  /**
   * Full-bleed header bar with optional logo, wrapped title/subtitle,
   * right-aligned metadata column with strict gutter, and WCAG contrast foregrounds.
   */
  drawHeaderBar(spec: HeaderBarBlock): void {
    const page = this.currentPageIndex < 0 ? this.addPage(0) : this.currentPage;
    const topY = this.pageHeight;

    const titleSize = spec.titleSize ?? 14.5;
    const subtitleSize = spec.subtitleSize ?? 8.5;
    const minHeight = spec.minHeight ?? 70;
    const bottomGap = spec.bottomGap ?? 14;
    const columnGap = 12;

    const logoWidth = spec.logo ? spec.logo.width : 0;
    const leftX = spec.logo ? this.marginX + logoWidth + 12 : this.marginX;

    const metaLines = spec.metaLines ?? [];
    let metaMaxWidth = 0;
    for (const m of metaLines) {
      const mFont = m.bold ? this.fontBold : this.fontRegular;
      const mSize = m.size ?? (m.bold ? 9 : 7.5);
      const clean = sanitizePdfText(m.text);
      const w = mFont.widthOfTextAtSize(clean, mSize);
      if (w > metaMaxWidth) metaMaxWidth = w;
    }
    const cappedMetaWidth = metaLines.length > 0 ? Math.min(Math.max(metaMaxWidth, 90), 175) : 0;
    const leftMaxWidth =
      cappedMetaWidth > 0
        ? Math.max(120, this.contentRight - cappedMetaWidth - columnGap - leftX)
        : Math.max(120, this.contentRight - leftX);

    const titleLines = wrapTextToWidth(spec.title, this.fontBold, titleSize, leftMaxWidth, 2);
    const subtitleLines = spec.subtitle
      ? wrapTextToWidth(spec.subtitle, this.fontRegular, subtitleSize, leftMaxWidth, 2)
      : [];

    const titleLineHeight = titleSize + 2.5;
    const subtitleLineHeight = subtitleSize + 2.5;
    const leftContentHeight =
      14 +
      titleLines.length * titleLineHeight +
      (subtitleLines.length > 0 ? 3 + subtitleLines.length * subtitleLineHeight : 0) +
      10;

    const metaContentHeight =
      metaLines.length > 0 ? 16 + metaLines.length * 14 + 10 : 0;

    const logoMinHeight = spec.logo ? spec.logo.height + 16 : 0;
    const bannerHeight = Math.max(minHeight, leftContentHeight, metaContentHeight, logoMinHeight);

    page.drawRectangle({
      x: 0,
      y: topY - bannerHeight,
      width: this.pageWidth,
      height: bannerHeight,
      color: spec.backgroundColor,
    });

    if (spec.logo) {
      page.drawImage(spec.logo.image, {
        x: this.marginX,
        y: topY - bannerHeight / 2 - spec.logo.height / 2,
        width: spec.logo.width,
        height: spec.logo.height,
      });
    }

    // Vertically center left text block within banner
    const textBlockHeight =
      titleLines.length * titleLineHeight +
      (subtitleLines.length > 0 ? 3 + subtitleLines.length * subtitleLineHeight : 0);
    let textY = topY - (bannerHeight - textBlockHeight) / 2 - titleSize + 2;

    for (const line of titleLines) {
      this.drawSafeText({
        page,
        zone: 'header',
        text: line,
        x: leftX,
        y: textY,
        maxWidth: leftMaxWidth,
        font: this.fontBold,
        size: titleSize,
        color: spec.titleColor,
      });
      textY -= titleLineHeight;
    }

    if (subtitleLines.length > 0) {
      textY -= 1;
      for (const line of subtitleLines) {
        this.drawSafeText({
          page,
          zone: 'header',
          text: line,
          x: leftX,
          y: textY,
          maxWidth: leftMaxWidth,
          font: this.fontRegular,
          size: subtitleSize,
          color: spec.subtitleColor,
        });
        textY -= subtitleLineHeight;
      }
    }

    if (metaLines.length > 0) {
      const metaX = this.contentRight - cappedMetaWidth;
      const metaBlockHeight = metaLines.length * 14;
      let metaY = topY - (bannerHeight - metaBlockHeight) / 2 - 9;
      for (const m of metaLines) {
        const mFont = m.bold ? this.fontBold : this.fontRegular;
        const mSize = m.size ?? (m.bold ? 9 : 7.5);
        this.drawSafeText({
          page,
          zone: 'header',
          text: m.text,
          x: metaX,
          y: metaY,
          maxWidth: cappedMetaWidth,
          font: mFont,
          size: mSize,
          color: m.bold ? spec.titleColor : spec.subtitleColor,
          align: 'right',
        });
        metaY -= 14;
      }
    }

    this.currentY = topY - bannerHeight - bottomGap;
  }

  /**
   * Section heading with horizontal divider line and orphan-prevention space guard.
   */
  drawSectionHeading(spec: SectionHeadingBlock): void {
    const size = spec.size ?? 9.5;
    const lineHeight = size + 3;
    const wrapped = wrapTextToWidth(spec.text, this.fontBold, size, this.contentWidth);
    const headingHeight = wrapped.length * lineHeight + 6;
    const bottomGap = spec.bottomGap ?? 10;
    const keepWithNext = spec.keepWithNextHeight ?? 28;

    const page = this.ensureSpace(headingHeight + bottomGap + keepWithNext);

    let y = this.currentY - size;
    for (const line of wrapped) {
      this.drawSafeText({
        page,
        zone: 'body',
        text: line,
        x: this.marginX,
        y,
        maxWidth: this.contentWidth,
        font: this.fontBold,
        size,
        color: spec.color,
      });
      y -= lineHeight;
    }

    const dividerY = this.currentY - headingHeight + 2;
    page.drawLine({
      start: { x: this.marginX, y: dividerY },
      end: { x: this.contentRight, y: dividerY },
      thickness: 0.5,
      color: spec.dividerColor,
    });

    this.currentY = dividerY - bottomGap;
  }

  /**
   * Auto-sizing bordered 1- or 2-column key-value panel.
   * Measures all wrapped lines before drawing so text never escapes the card or page.
   */
  drawKeyValuePanel(spec: KeyValuePanelBlock): void {
    const paddingX = spec.paddingX ?? 12;
    const paddingY = spec.paddingY ?? 10;
    const bottomGap = spec.bottomGap ?? 12;
    const columnGap = 12;
    const innerWidth = this.contentWidth - paddingX * 2;
    const hasRight = Boolean(spec.rightItems && spec.rightItems.length > 0);
    const leftRatio = spec.leftColumnRatio ?? 0.43;

    const leftWidth = hasRight ? Math.floor((innerWidth - columnGap) * leftRatio) : innerWidth;
    const rightWidth = hasRight ? innerWidth - columnGap - leftWidth : 0;

    const titleSize = spec.titleSize ?? 11.5;
    const titleLineHeight = titleSize + 3;
    const titleLines = spec.title
      ? wrapTextToWidth(spec.title, this.fontBold, titleSize, innerWidth)
      : [];
    const titleHeight = titleLines.length > 0 ? titleLines.length * titleLineHeight + 4 : 0;

    interface MeasuredKvItem {
      lines: string[];
      font: PDFFont;
      size: number;
      lineHeight: number;
      color: RGB;
    }

    const measureItems = (items: KeyValueItem[], colWidth: number): { measured: MeasuredKvItem[]; height: number } => {
      const measured: MeasuredKvItem[] = [];
      let totalHeight = 0;
      for (const item of items) {
        const size = item.size ?? 7.5;
        const lineHeight = size + 3;
        const font = item.valueBold ? this.fontBold : this.fontRegular;
        const combined = item.label ? `${item.label}: ${item.value}` : item.value;
        const lines = wrapTextToWidth(combined, font, size, colWidth);
        const color = item.valueColor ?? spec.defaultValueColor;
        measured.push({ lines, font, size, lineHeight, color });
        totalHeight += Math.max(1, lines.length) * lineHeight + 2;
      }
      return { measured, height: totalHeight };
    };

    const leftMeasured = measureItems(spec.leftItems, leftWidth);
    const rightMeasured = hasRight
      ? measureItems(spec.rightItems!, rightWidth)
      : { measured: [], height: 0 };

    const bodyHeight = Math.max(leftMeasured.height, rightMeasured.height);
    const panelHeight = paddingY + titleHeight + bodyHeight + paddingY - 2;

    const page = this.ensureSpace(panelHeight);
    const panelTopY = this.currentY;
    const panelBottomY = panelTopY - panelHeight;

    page.drawRectangle({
      x: this.marginX,
      y: panelBottomY,
      width: this.contentWidth,
      height: panelHeight,
      color: spec.backgroundColor,
      borderColor: spec.borderColor,
      borderWidth: 0.5,
    });

    let cursorY = panelTopY - paddingY;
    if (titleLines.length > 0) {
      for (const line of titleLines) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: line,
          x: this.marginX + paddingX,
          y: cursorY - titleSize + 2,
          maxWidth: innerWidth,
          font: this.fontBold,
          size: titleSize,
          color: spec.titleColor ?? spec.defaultLabelColor,
        });
        cursorY -= titleLineHeight;
      }
      cursorY -= 4;
    }

    const drawColumn = (items: MeasuredKvItem[], colX: number, colWidth: number, startY: number) => {
      let y = startY;
      for (const item of items) {
        for (const line of item.lines) {
          this.drawSafeText({
            page,
            zone: 'body',
            text: line,
            x: colX,
            y: y - item.size + 2,
            maxWidth: colWidth,
            font: item.font,
            size: item.size,
            color: item.color,
          });
          y -= item.lineHeight;
        }
        y -= 2;
      }
    };

    drawColumn(leftMeasured.measured, this.marginX + paddingX, leftWidth, cursorY);
    if (hasRight) {
      drawColumn(
        rightMeasured.measured,
        this.marginX + paddingX + leftWidth + columnGap,
        rightWidth,
        cursorY
      );
    }

    this.currentY = panelBottomY - bottomGap;
  }

  /**
   * Auto-wrapping, auto-paginating two-column bulleted list (e.g. Primary & Consent Uses).
   */
  drawTwoColumnList(spec: TwoColumnListBlock): void {
    const headingSize = spec.headingSize ?? 8;
    const itemSize = spec.itemSize ?? 7.5;
    const lineHeight = spec.lineHeight ?? 10.5;
    const bulletPrefix = spec.bulletPrefix ?? '- ';
    const bottomGap = spec.bottomGap ?? 12;
    const columnGap = 14;
    const insetX = 8;
    const colWidth = (this.contentWidth - insetX * 2 - columnGap) / 2;
    const leftX = this.marginX + insetX;
    const rightX = leftX + colWidth + columnGap;

    const drawColumnHeaders = (page: PDFPage) => {
      const headerY = this.currentY - headingSize;
      this.drawSafeText({
        page,
        zone: 'body',
        text: spec.leftHeading,
        x: leftX,
        y: headerY,
        maxWidth: colWidth,
        font: this.fontBold,
        size: headingSize,
        color: spec.headingColor,
      });
      this.drawSafeText({
        page,
        zone: 'body',
        text: spec.rightHeading,
        x: rightX,
        y: headerY,
        maxWidth: colWidth,
        font: this.fontBold,
        size: headingSize,
        color: spec.headingColor,
      });
      this.currentY -= headingSize + 5;
    };

    const page0 = this.ensureSpace(headingSize + 5 + lineHeight * 2);
    drawColumnHeaders(page0);

    const rowCount = Math.max(spec.leftItems.length, spec.rightItems.length);
    for (let i = 0; i < rowCount; i += 1) {
      const leftLines = spec.leftItems[i]
        ? wrapTextToWidth(`${bulletPrefix}${spec.leftItems[i]}`, this.fontRegular, itemSize, colWidth)
        : [];
      const rightLines = spec.rightItems[i]
        ? wrapTextToWidth(`${bulletPrefix}${spec.rightItems[i]}`, this.fontRegular, itemSize, colWidth)
        : [];

      const rowLines = Math.max(leftLines.length, rightLines.length, 1);
      const rowHeight = rowLines * lineHeight + 1.5;

      const prevPageIdx = this.currentPageIndex;
      const page = this.ensureSpace(rowHeight);
      if (this.currentPageIndex !== prevPageIdx) {
        drawColumnHeaders(page);
      }

      for (let li = 0; li < leftLines.length; li += 1) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: leftLines[li],
          x: leftX,
          y: this.currentY - itemSize - li * lineHeight,
          maxWidth: colWidth,
          font: this.fontRegular,
          size: itemSize,
          color: spec.leftItemColor,
        });
      }

      for (let ri = 0; ri < rightLines.length; ri += 1) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: rightLines[ri],
          x: rightX,
          y: this.currentY - itemSize - ri * lineHeight,
          maxWidth: colWidth,
          font: this.fontRegular,
          size: itemSize,
          color: spec.rightItemColor,
        });
      }

      this.currentY -= rowHeight;
    }

    this.currentY -= bottomGap;
  }

  /**
   * Auto-sizing alert banner that wraps title and body lines cleanly inside its
   * frame and automatically splits across pages if a massive blocker/disclaimer
   * list exceeds a single page's usable height.
   */
  drawAlertBanner(spec: AlertBannerBlock): void {
    const paddingX = spec.paddingX ?? 10;
    const paddingY = spec.paddingY ?? 7;
    const titleSize = spec.titleSize ?? 7;
    const bodySize = spec.bodySize ?? 6.5;
    const titleLineHeight = titleSize + 3;
    const bodyLineHeight = bodySize + 3;
    const bottomGap = spec.bottomGap ?? 12;
    const innerWidth = this.contentWidth - paddingX * 2;

    interface StyledLine {
      text: string;
      font: PDFFont;
      size: number;
      lineHeight: number;
      color: RGB;
    }

    const styledLines: StyledLine[] = [];
    if (spec.title) {
      const wrappedTitle = wrapTextToWidth(spec.title, this.fontBold, titleSize, innerWidth);
      for (const line of wrappedTitle) {
        styledLines.push({
          text: line,
          font: this.fontBold,
          size: titleSize,
          lineHeight: titleLineHeight,
          color: spec.titleColor,
        });
      }
    }

    const bodyItems = Array.isArray(spec.body)
      ? spec.body
      : spec.body
        ? [spec.body]
        : [];
    for (const paragraph of bodyItems) {
      const wrappedBody = wrapTextToWidth(paragraph, this.fontRegular, bodySize, innerWidth);
      for (const line of wrappedBody) {
        styledLines.push({
          text: line,
          font: this.fontRegular,
          size: bodySize,
          lineHeight: bodyLineHeight,
          color: spec.bodyColor,
        });
      }
    }

    if (styledLines.length === 0) return;

    const totalTextHeight = styledLines.reduce((acc, l) => acc + l.lineHeight, 0);
    const fullBoxHeight = totalTextHeight + paddingY * 2;
    const maxSinglePageHeight = this.pageHeight - this.continuationTopMargin - this.reservedFooterHeight;

    // Fast path: entire banner fits on one page
    if (fullBoxHeight <= maxSinglePageHeight) {
      const page = this.ensureSpace(fullBoxHeight);
      const boxTopY = this.currentY;
      const boxBottomY = boxTopY - fullBoxHeight;

      page.drawRectangle({
        x: this.marginX,
        y: boxBottomY,
        width: this.contentWidth,
        height: fullBoxHeight,
        color: spec.backgroundColor,
        borderColor: spec.borderColor,
        borderWidth: 0.5,
      });

      let y = boxTopY - paddingY;
      for (const line of styledLines) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: line.text,
          x: this.marginX + paddingX,
          y: y - line.size + 1,
          maxWidth: innerWidth,
          font: line.font,
          size: line.size,
          color: line.color,
        });
        y -= line.lineHeight;
      }

      this.currentY = boxBottomY - bottomGap;
      return;
    }

    // Multi-page chunked banner path for arbitrarily long lists
    let idx = 0;
    while (idx < styledLines.length) {
      const minChunkHeight = paddingY * 2 + styledLines[idx].lineHeight;
      const page = this.ensureSpace(minChunkHeight);
      const avail = this.remainingHeight - paddingY * 2;
      const chunk: StyledLine[] = [];
      let chunkTextHeight = 0;

      while (idx < styledLines.length) {
        const next = styledLines[idx];
        if (chunk.length > 0 && chunkTextHeight + next.lineHeight > avail) {
          break;
        }
        chunk.push(next);
        chunkTextHeight += next.lineHeight;
        idx += 1;
      }

      const boxHeight = chunkTextHeight + paddingY * 2;
      const boxTopY = this.currentY;
      const boxBottomY = boxTopY - boxHeight;

      page.drawRectangle({
        x: this.marginX,
        y: boxBottomY,
        width: this.contentWidth,
        height: boxHeight,
        color: spec.backgroundColor,
        borderColor: spec.borderColor,
        borderWidth: 0.5,
      });

      let y = boxTopY - paddingY;
      for (const line of chunk) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: line.text,
          x: this.marginX + paddingX,
          y: y - line.size + 1,
          maxWidth: innerWidth,
          font: line.font,
          size: line.size,
          color: line.color,
        });
        y -= line.lineHeight;
      }

      this.currentY = boxBottomY - (idx < styledLines.length ? 8 : bottomGap);
    }
  }

  /**
   * Multi-column metric card grid (e.g. 3x2 Statutory Building Envelope limits).
   */
  drawMetricGrid(spec: MetricGridBlock): void {
    const columns = Math.max(1, spec.columns ?? 3);
    const gapX = spec.gapX ?? 8;
    const gapY = spec.gapY ?? 6;
    const labelSize = spec.labelSize ?? 6;
    const valueSize = spec.valueSize ?? 10;
    const minRowHeight = spec.minRowHeight ?? 36;
    const bottomGap = spec.bottomGap ?? 14;
    const colWidth = (this.contentWidth - gapX * (columns - 1)) / columns;
    const innerWidth = colWidth - 16;

    const totalRows = Math.ceil(spec.items.length / columns);
    for (let row = 0; row < totalRows; row += 1) {
      const rowItems = spec.items.slice(row * columns, (row + 1) * columns);
      const measured = rowItems.map((item) => {
        const labelLines = wrapTextToWidth(item.label, this.fontBold, labelSize, innerWidth, 2);
        const valueLines = wrapTextToWidth(item.value, this.fontBold, valueSize, innerWidth, 2);
        const height =
          8 +
          labelLines.length * (labelSize + 2) +
          4 +
          valueLines.length * (valueSize + 2) +
          6;
        return { labelLines, valueLines, height };
      });

      const rowHeight = Math.max(minRowHeight, ...measured.map((m) => m.height));
      const page = this.ensureSpace(rowHeight);
      const rowTopY = this.currentY;
      const rowBottomY = rowTopY - rowHeight;

      measured.forEach((cell, colIdx) => {
        const cardX = this.marginX + colIdx * (colWidth + gapX);
        page.drawRectangle({
          x: cardX,
          y: rowBottomY,
          width: colWidth,
          height: rowHeight,
          color: spec.backgroundColor,
          borderColor: spec.borderColor,
          borderWidth: 0.5,
        });

        let y = rowTopY - 8 - labelSize;
        for (const line of cell.labelLines) {
          this.drawSafeText({
            page,
            zone: 'body',
            text: line,
            x: cardX + 8,
            y,
            maxWidth: innerWidth,
            font: this.fontBold,
            size: labelSize,
            color: spec.labelColor,
          });
          y -= labelSize + 2;
        }

        y -= 4;
        for (const line of cell.valueLines) {
          this.drawSafeText({
            page,
            zone: 'body',
            text: line,
            x: cardX + 8,
            y: y - (valueSize - labelSize),
            maxWidth: innerWidth,
            font: this.fontBold,
            size: valueSize,
            color: spec.valueColor,
          });
          y -= valueSize + 2;
        }
      });

      this.currentY = rowBottomY - (row < totalRows - 1 ? gapY : bottomGap);
    }
  }

  /**
   * Side-by-side equal-height Dual Rate Cards (Model A vs Model B) with wrapped subtext.
   */
  drawDualRateCards(spec: DualRateCardsBlock): void {
    const gap = spec.gap ?? 12;
    const bottomGap = spec.bottomGap ?? 10;
    const cardWidth = (this.contentWidth - gap) / 2;
    const innerWidth = cardWidth - 16;

    const headingSize = 6.5;
    const figureSize = 11;
    const subtextSize = 6.5;

    const measureCard = (card: RateCardSpec) => {
      const headingLines = wrapTextToWidth(card.heading, this.fontBold, headingSize, innerWidth, 2);
      const figureLines = wrapTextToWidth(card.figure, this.fontBold, figureSize, innerWidth, 1);
      const subtextLines = wrapTextToWidth(card.subtext, this.fontRegular, subtextSize, innerWidth, 3);
      const height =
        8 +
        headingLines.length * (headingSize + 2.5) +
        3 +
        figureLines.length * (figureSize + 2.5) +
        3 +
        subtextLines.length * (subtextSize + 2.5) +
        6;
      return { headingLines, figureLines, subtextLines, height };
    };

    const leftM = measureCard(spec.left);
    const rightM = measureCard(spec.right);
    const cardHeight = Math.max(44, leftM.height, rightM.height);

    const page = this.ensureSpace(cardHeight);
    const topY = this.currentY;
    const bottomY = topY - cardHeight;

    const drawCard = (measured: ReturnType<typeof measureCard>, cardX: number) => {
      page.drawRectangle({
        x: cardX,
        y: bottomY,
        width: cardWidth,
        height: cardHeight,
        color: spec.backgroundColor,
        borderColor: spec.borderColor,
        borderWidth: 0.5,
      });

      let y = topY - 8 - headingSize;
      for (const line of measured.headingLines) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: line,
          x: cardX + 8,
          y,
          maxWidth: innerWidth,
          font: this.fontBold,
          size: headingSize,
          color: spec.headingColor,
        });
        y -= headingSize + 2.5;
      }

      y -= 3;
      for (const line of measured.figureLines) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: line,
          x: cardX + 8,
          y: y - (figureSize - headingSize),
          maxWidth: innerWidth,
          font: this.fontBold,
          size: figureSize,
          color: spec.figureColor,
        });
        y -= figureSize + 2.5;
      }

      y -= 2;
      for (const line of measured.subtextLines) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: line,
          x: cardX + 8,
          y: y - (subtextSize - headingSize),
          maxWidth: innerWidth,
          font: this.fontRegular,
          size: subtextSize,
          color: spec.subtextColor,
        });
        y -= subtextSize + 2.5;
      }
    };

    drawCard(leftM, this.marginX);
    drawCard(rightM, this.marginX + cardWidth + gap);

    this.currentY = bottomY - bottomGap;
  }

  /**
   * Centered map snapshot or in-engine vector cadastre fallback frame.
   */
  drawMapFrame(spec: MapFrameBlock): void {
    const height = spec.height ?? 108;
    const bottomGap = spec.bottomGap ?? 14;
    const page = this.ensureSpace(height);
    const frameTopY = this.currentY;
    const frameBottomY = frameTopY - height;

    if (spec.embeddedImage) {
      page.drawImage(spec.embeddedImage, {
        x: this.marginX,
        y: frameBottomY,
        width: this.contentWidth,
        height,
      });
      page.drawRectangle({
        x: this.marginX,
        y: frameBottomY,
        width: this.contentWidth,
        height,
        borderColor: spec.borderColor,
        borderWidth: 0.5,
      });
    } else {
      page.drawRectangle({
        x: this.marginX,
        y: frameBottomY,
        width: this.contentWidth,
        height,
        color: spec.backgroundColor,
        borderColor: spec.borderColor,
        borderWidth: 0.5,
      });

      this.drawSafeText({
        page,
        zone: 'body',
        text: spec.fallbackTitle,
        x: this.marginX + 12,
        y: frameTopY - 17,
        maxWidth: this.contentWidth - 96,
        font: this.fontBold,
        size: 8,
        color: spec.titleColor,
      });

      this.drawSafeText({
        page,
        zone: 'body',
        text: 'NORTH [N]',
        x: this.contentRight - 72,
        y: frameTopY - 17,
        maxWidth: 60,
        font: this.fontBold,
        size: 8.5,
        color: spec.compassColor,
        align: 'right',
      });

      const parcelWidth = 160;
      const parcelHeight = Math.min(66, height - 34);
      const parcelX = this.marginX + (this.contentWidth - parcelWidth) / 2;
      const parcelY = frameBottomY + (height - 22 - parcelHeight) / 2;

      page.drawRectangle({
        x: parcelX,
        y: parcelY,
        width: parcelWidth,
        height: parcelHeight,
        color: spec.parcelFillColor,
        borderColor: spec.parcelBorderColor,
        borderWidth: 1.5,
      });

      this.drawSafeText({
        page,
        zone: 'body',
        text: spec.fallbackPrimaryLabel,
        x: parcelX + 8,
        y: parcelY + parcelHeight / 2 + 2,
        maxWidth: parcelWidth - 16,
        font: this.fontBold,
        size: 10,
        color: spec.primaryLabelColor,
        align: 'center',
      });

      this.drawSafeText({
        page,
        zone: 'body',
        text: spec.fallbackSecondaryLabel,
        x: parcelX + 8,
        y: parcelY + parcelHeight / 2 - 11,
        maxWidth: parcelWidth - 16,
        font: this.fontRegular,
        size: 8,
        color: spec.secondaryLabelColor,
        align: 'center',
      });
    }

    this.currentY = frameBottomY - bottomGap;
  }

  /**
   * Auto-paginating key-value rows for statutory summary tables.
   */
  drawKeyValueRows(spec: KeyValueRowsBlock): void {
    const size = spec.size ?? 8;
    const lineHeight = spec.lineHeight ?? 11;
    const labelColWidth = spec.labelColumnWidth ?? 155;
    const indentX = 6;
    const gap = 8;
    const valueX = this.marginX + indentX + labelColWidth + gap;
    const valueWidth = Math.max(80, this.contentRight - valueX);
    const bottomGap = spec.bottomGap ?? 8;

    for (const row of spec.rows) {
      const labelLines = wrapTextToWidth(`${row.label}:`, this.fontBold, size, labelColWidth);
      const valueLines = wrapTextToWidth(row.value, this.fontRegular, size, valueWidth);
      const rowLines = Math.max(labelLines.length, valueLines.length, 1);
      const rowHeight = Math.max(13, rowLines * lineHeight + 3);

      const page = this.ensureSpace(rowHeight);
      const startY = this.currentY - size;

      labelLines.forEach((line, idx) => {
        this.drawSafeText({
          page,
          zone: 'body',
          text: line,
          x: this.marginX + indentX,
          y: startY - idx * lineHeight,
          maxWidth: labelColWidth,
          font: this.fontBold,
          size,
          color: spec.labelColor,
        });
      });

      valueLines.forEach((line, idx) => {
        this.drawSafeText({
          page,
          zone: 'body',
          text: line,
          x: valueX,
          y: startY - idx * lineHeight,
          maxWidth: valueWidth,
          font: this.fontRegular,
          size,
          color: spec.valueColor,
        });
      });

      this.currentY -= rowHeight;
    }

    this.currentY -= bottomGap;
  }

  /**
   * Metric-wrapped multi-line paragraphs with line-by-line auto-pagination.
   */
  drawParagraphs(spec: ParagraphBlock): void {
    const size = spec.size ?? 7.5;
    const lineHeight = spec.lineHeight ?? size + 3;
    const indentX = spec.indentX ?? 0;
    const bottomGap = spec.bottomGap ?? 8;
    const maxWidth = Math.max(80, this.contentWidth - indentX);
    const lines = wrapTextToWidth(spec.text, this.fontRegular, size, maxWidth);

    lines.forEach((line, idx) => {
      const page = this.ensureSpace(lineHeight);
      if (line) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: line,
          x: this.marginX + indentX,
          y: this.currentY - size,
          maxWidth,
          font: idx === 0 && spec.boldFirstLine ? this.fontBold : this.fontRegular,
          size,
          color: spec.color,
        });
      }
      this.currentY -= lineHeight;
    });

    this.currentY -= bottomGap;
  }

  /**
   * Renders a multi-line white-label `customDisclaimer` block cleanly above the
   * reserved footer band, automatically adding an overflow page if needed.
   */
  drawCustomDisclaimer(
    disclaimerText: string,
    colors: { backgroundColor: RGB; borderColor: RGB; textColor: RGB }
  ): void {
    const clean = sanitizePdfText(disclaimerText, { preserveNewlines: true });
    if (!clean) return;
    this.drawAlertBanner({
      title: 'AGENCY DISCLAIMER',
      body: clean,
      backgroundColor: colors.backgroundColor,
      borderColor: colors.borderColor,
      titleColor: colors.textColor,
      bodyColor: colors.textColor,
      titleSize: 6.5,
      bodySize: 6.5,
      paddingX: 8,
      paddingY: 6,
      bottomGap: 8,
    });
  }

  /**
   * Stamps standardized footers with accurate `Page X of Y` numbering across all
   * generated pages inside the reserved footer band (below `reservedFooterHeight`).
   */
  finalizeFooters(spec: FooterSpec): void {
    const totalPages = this.pages.length;
    const footerComposition =
      spec.sourceIds && spec.sourceIds.length > 0
        ? buildNonOverridablePdfFooter({
            statutoryNotice: spec.noticeText,
            sourceIds: spec.sourceIds,
          })
        : null;
    const attributionLine = footerComposition?.attributionLine || null;
    const noticeText = footerComposition?.statutoryNotice ?? spec.noticeText;

    const footerY = attributionLine ? 20 : 24;
    const dividerY = attributionLine ? 50 : footerY + 22;
    const noticeY = attributionLine ? 41 : footerY + 12;
    const attributionY = 32;
    const verificationY = attributionLine ? 22 : footerY + 2;
    const noticeSize = spec.noticeSize ?? 6.3;
    const attributionSize = 5.4;
    const verificationSize = spec.verificationSize ?? 6.3;
    const pageNumSize = 7;

    for (let i = 0; i < totalPages; i += 1) {
      const page = this.pages[i];

      page.drawLine({
        start: { x: this.marginX, y: dividerY },
        end: { x: this.contentRight, y: dividerY },
        thickness: 0.5,
        color: spec.dividerColor,
      });

      this.drawSafeText({
        page,
        pageIndex: i,
        zone: 'footer',
        text: noticeText,
        x: this.marginX,
        y: noticeY,
        maxWidth: this.contentWidth,
        font: this.fontRegular,
        size: noticeSize,
        color: spec.noticeColor,
      });

      if (attributionLine) {
        this.drawSafeText({
          page,
          pageIndex: i,
          zone: 'footer',
          text: attributionLine,
          x: this.marginX,
          y: attributionY,
          maxWidth: this.contentWidth,
          font: this.fontRegular,
          size: attributionSize,
          color: spec.noticeColor,
        });
      }

      const pageLabel = `Page ${i + 1} of ${totalPages}`;
      const pageLabelWidth = this.fontRegular.widthOfTextAtSize(pageLabel, pageNumSize) + 8;
      const verificationMaxWidth = Math.max(120, this.contentWidth - pageLabelWidth - 8);

      this.drawSafeText({
        page,
        pageIndex: i,
        zone: 'footer',
        text: spec.verificationText,
        x: this.marginX,
        y: verificationY,
        maxWidth: verificationMaxWidth,
        font: this.fontBold,
        size: verificationSize,
        color: spec.verificationColor,
      });

      this.drawSafeText({
        page,
        pageIndex: i,
        zone: 'footer',
        text: pageLabel,
        x: this.contentRight - pageLabelWidth,
        y: verificationY,
        maxWidth: pageLabelWidth,
        font: this.fontRegular,
        size: pageNumSize,
        color: spec.pageNumberColor,
        align: 'right',
      });
    }
  }
}
