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
 *   - @/services/pdf/pdfTextLayout (sanitizePdfText, truncateText, wrapTextLines)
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
 *   - 2026-12-27: Created to replace manual Y-cursor arithmetic and fixed-height
 *     cards in `dossierPdfService.ts` and consolidate WinAnsi sanitization.
 *   - 2026-12-28: Delegated sanitizePdfText, truncateTextToWidth, and
 *     wrapTextToWidth to the shared parameterized `pdfTextLayout.ts` module.
 *
 * AI AGENT NOTES:
 *   - Never add a runtime `import ... from 'pdf-lib'` in this file; keep all
 *     `pdf-lib` imports type-only so client lazy-chunk boundaries remain intact.
 *   - Never hardcode white RGB values for banner text; always consume caller-
 *     supplied WCAG contrast-resolved foreground RGB tokens.
 * ============================================================
 */

import type { PDFDocument, PDFFont, PDFImage, PDFPage, RGB, Rotation } from 'pdf-lib';
import {
  sanitizePdfText as sanitizeSharedPdfText,
  truncateText as truncateSharedPdfText,
  wrapTextLines as wrapSharedPdfTextLines,
} from '@/services/pdf/pdfTextLayout';

export const A4_PAGE_WIDTH = 595.28;
export const A4_PAGE_HEIGHT = 841.89;
export const DEFAULT_MARGIN_X = 36;
export const DEFAULT_RESERVED_FOOTER_HEIGHT = 56;
export const DEFAULT_CONTINUATION_TOP_MARGIN = 44;

export type PdfRgbFactory = (red: number, green: number, blue: number) => RGB;

export interface SanitizePdfTextOptions {
  preserveNewlines?: boolean;
}

const DOCUMENT_ENGINE_SANITIZE_OPTIONS = {
  checkmarkReplacement: 'OK',
} as const;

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
  return sanitizeSharedPdfText(
    value,
    options?.preserveNewlines
      ? { ...DOCUMENT_ENGINE_SANITIZE_OPTIONS, preserveNewlines: true }
      : DOCUMENT_ENGINE_SANITIZE_OPTIONS
  );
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
  return truncateSharedPdfText(text, font, fontSize, maxWidth, {
    minWidth: 0,
    sanitizeOptions: DOCUMENT_ENGINE_SANITIZE_OPTIONS,
  });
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
  return wrapSharedPdfTextLines(text, font, fontSize, maxWidth, maxLines, {
    minWidth: 0,
    preserveNewlines: true,
    overflowStrategy: 'reattach-remainder',
    sanitizeOptions: {
      ...DOCUMENT_ENGINE_SANITIZE_OPTIONS,
      preserveNewlines: true,
    },
  });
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
  title?: string;
  subtitle?: string;
  titleSize?: number;
  subtitleSize?: number;
  subtitleMaxLines?: number;
  minHeight?: number;
  bottomGap?: number;
  logo?: { image: PDFImage; width: number; height: number } | null;
  metaLines?: HeaderMetaLine[];
  accentStripColor?: RGB;
  accentStripHeight?: number;
}

export interface SectionHeadingBlock {
  text: string;
  color: RGB;
  dividerColor: RGB;
  size?: number;
  subtitle?: string;
  subtitleColor?: RGB;
  subtitleSize?: number;
  /** Minimum height below heading to keep together on the same page. */
  keepWithNextHeight?: number;
  bottomGap?: number;
}

export interface HeadingBandBlock {
  text: string;
  backgroundColor: RGB;
  /** WCAG AA contrast-resolved foreground ink (never hardcoded white). */
  textColor: RGB;
  size?: number;
  paddingX?: number;
  paddingY?: number;
  keepWithNextHeight?: number;
  bottomGap?: number;
}

export interface StatusPillColors {
  bg: RGB;
  border: RGB;
  text: RGB;
}

export interface StatusPillBlock {
  label: string;
  colors: StatusPillColors;
  fontSize?: number;
  paddingX?: number;
  height?: number;
  maxWidth?: number;
  /** Optional explicit coordinates; when omitted, draws at current flow cursor and advances cursor. */
  x?: number;
  y?: number;
  page?: PDFPage;
  pageIndex?: number;
  bottomGap?: number;
}

export interface WrappedTableColumn {
  header: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

export interface WrappedTableCell {
  text: string;
  bold?: boolean;
  muted?: boolean;
  color?: RGB;
  pillColors?: StatusPillColors;
}

export interface WrappedTableRow {
  cells: Array<string | WrappedTableCell>;
  highlightBg?: RGB;
  isSummaryRow?: boolean;
}

export interface WrappedTableBlock {
  columns: WrappedTableColumn[];
  rows: WrappedTableRow[];
  headerBg: RGB;
  headerTextColor: RGB;
  borderColor: RGB;
  summaryBorderColor?: RGB;
  rowBg: RGB;
  altRowBg?: RGB;
  summaryBg?: RGB;
  textColor: RGB;
  mutedColor: RGB;
  fontSize?: number;
  headerFontSize?: number;
  cellPaddingX?: number;
  cellPaddingY?: number;
  lineHeight?: number;
  headerHeight?: number;
  uppercaseHeaders?: boolean;
  bottomGap?: number;
}

export interface StatsGridEntry {
  label: string;
  value: string;
  valueBold?: boolean;
  valueColor?: RGB;
}

export interface StatsGridBlock {
  rows: ReadonlyArray<StatsGridEntry | readonly [string, string]>;
  columns?: number;
  labelColor: RGB;
  valueColor: RGB;
  labelSize?: number;
  valueSize?: number;
  /** When 'stacked', label renders above value; when 'inline', label and value share a row. Default: 'inline'. */
  layout?: 'inline' | 'stacked';
  labelWidth?: number;
  columnGap?: number;
  rowGap?: number;
  bottomGap?: number;
}

export interface SealBoxLine {
  text: string;
  bold?: boolean;
  color?: RGB;
  size?: number;
}

export interface SealBoxBlock {
  title: string;
  leftLines: SealBoxLine[];
  rightLines?: SealBoxLine[];
  caption?: string;
  backgroundColor: RGB;
  accentColor: RGB;
  borderColor?: RGB;
  titleColor: RGB;
  defaultTextColor: RGB;
  captionColor?: RGB;
  paddingX?: number;
  paddingY?: number;
  bottomGap?: number;
}

export interface SignatureColumnSpec {
  label: string;
  lines?: string[];
}

export interface SignatureRowBlock {
  columns: SignatureColumnSpec[];
  lineColor: RGB;
  labelColor: RGB;
  detailColor: RGB;
  gap?: number;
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

export interface HeatmapColorStop {
  r: number;
  g: number;
  b: number;
}

export interface HeatmapGridBlock {
  title?: string;
  subtitle?: string;
  /** 2D numeric matrix [row][col] (e.g. 12 months x 24 hours). */
  values: ReadonlyArray<ReadonlyArray<number>>;
  rowLabels: ReadonlyArray<string>;
  columnLabels: ReadonlyArray<string>;
  /** Stride for rendering column axis labels (e.g. 3 -> 00, 03, 06...). Default 1. */
  columnLabelStep?: number;
  /** Optional axis/legend unit suffix (e.g. 'kWh/h'). */
  unit?: string;
  /** Optional explicit min/max bounds; defaults to computed matrix min/max. */
  minValue?: number;
  maxValue?: number;
  /** Ordered RGB stops from low intensity (index 0) to high intensity (last index). */
  colorScale: ReadonlyArray<HeatmapColorStop>;
  borderColor: RGB;
  labelColor: RGB;
  titleColor: RGB;
  subtitleColor?: RGB;
  rowLabelWidth?: number;
  cellHeight?: number;
  cellGap?: number;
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
  /** Optional final-page multi-line disclaimer stamped cleanly above the footer divider. */
  customDisclaimer?: string;
  disclaimerColor?: RGB;
  disclaimerSize?: number;
  disclaimerMaxLines?: number;
  /** Optional dark full-bleed footer bar background (used on statutory forms). */
  barColor?: RGB;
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
   * Synchronizes the engine's active page and Y cursor with an external caller
   * (such as `PdfLayoutCursor` in `pdfLayoutPrimitives.ts`).
   */
  syncCursor(page: PDFPage, y: number): void {
    let idx = this.pages.indexOf(page);
    if (idx < 0) {
      this.pages.push(page);
      idx = this.pages.length - 1;
    }
    this.currentPageIndex = idx;
    this.currentY = y;
  }

  /**
   * Adopts all pages currently present on `this.pdfDoc` when an engine wraps a
   * document whose pages were created externally.
   */
  adoptExistingPages(finalPageY?: number): void {
    const docPages = this.pdfDoc.getPages();
    this.pages = [...docPages];
    if (this.pages.length > 0) {
      this.currentPageIndex = this.pages.length - 1;
      this.currentY = finalPageY ?? this.reservedFooterHeight;
    }
  }

  /**
   * Standalone width-clamped status pill helper usable both by `PdfDocumentEngine`
   * instances and legacy page-scoped callers (`pdfLayoutPrimitives.drawStatusPill`).
   */
  static drawStatusPillOnPage(params: {
    page: PDFPage;
    fontBold: PDFFont;
    x: number;
    y: number;
    label: string;
    colors: StatusPillColors;
    fontSize?: number;
    paddingX?: number;
    height?: number;
    maxWidth?: number;
    marginX?: number;
    pageWidth?: number;
    onDrawRecord?: (record: Omit<PdfDrawRecord, 'pageIndex'>) => void;
  }): number {
    const fontSize = params.fontSize ?? 6.8;
    const paddingX = params.paddingX ?? 6;
    const height = params.height ?? 14;
    const marginX = params.marginX ?? DEFAULT_MARGIN_X;
    const pageWidth = params.pageWidth ?? params.page.getSize().width;
    const contentRight = pageWidth - marginX;
    const clampedX = Math.max(marginX, params.x);
    const maxAvailWidth = Math.max(paddingX * 2 + 4, contentRight - clampedX);
    const maxPillWidth = Math.min(params.maxWidth ?? 160, maxAvailWidth);
    const maxLabelWidth = Math.max(0, maxPillWidth - paddingX * 2);

    const safeLabel = truncateTextToWidth(
      params.label.toUpperCase(),
      params.fontBold,
      fontSize,
      maxLabelWidth
    );
    const measuredWidth = safeLabel ? params.fontBold.widthOfTextAtSize(safeLabel, fontSize) : 0;
    const pillWidth = Math.min(maxPillWidth, measuredWidth + paddingX * 2);

    params.page.drawRectangle({
      x: clampedX,
      y: params.y,
      width: pillWidth,
      height,
      color: params.colors.bg,
      borderColor: params.colors.border,
      borderWidth: 0.6,
    });

    if (safeLabel) {
      const textX = clampedX + paddingX;
      const textY = params.y + (height - fontSize) / 2 + 1;
      params.page.drawText(safeLabel, {
        x: textX,
        y: textY,
        size: fontSize,
        font: params.fontBold,
        color: params.colors.text,
      });
      params.onDrawRecord?.({
        zone: 'body',
        text: safeLabel,
        x: textX,
        y: textY,
        width: measuredWidth,
        size: fontSize,
      });
    }

    return pillWidth;
  }

  /**
   * Standalone sanitized diagonal advisory watermark helper.
   */
  static drawDiagonalWatermarkOnPage(params: {
    page: PDFPage;
    fontBold: PDFFont;
    text: string;
    color: RGB;
    rotate: Rotation;
    fontSize?: number;
    opacity?: number;
  }): void {
    const { width, height } = params.page.getSize();
    const label = sanitizePdfText(params.text.toUpperCase());
    if (!label) return;
    const fontSize = params.fontSize ?? 30;
    const textWidth = params.fontBold.widthOfTextAtSize(label, fontSize);
    const angleRad = (45 * Math.PI) / 180;
    const centerX = width / 2;
    const centerY = height / 2;
    const startX = centerX - (textWidth / 2) * Math.cos(angleRad);
    const startY = centerY - (textWidth / 2) * Math.sin(angleRad);

    params.page.drawText(label, {
      x: startX,
      y: startY,
      size: fontSize,
      font: params.fontBold,
      color: params.color,
      opacity: params.opacity ?? 0.14,
      rotate: params.rotate,
    });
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

    const titleLines = wrapTextToWidth(spec.title ?? '', this.fontBold, titleSize, leftMaxWidth, 2);
    const subtitleLines = spec.subtitle
      ? wrapTextToWidth(
          spec.subtitle,
          this.fontRegular,
          subtitleSize,
          leftMaxWidth,
          spec.subtitleMaxLines ?? 2
        )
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

    if (spec.accentStripColor) {
      const stripH = spec.accentStripHeight ?? 3;
      page.drawRectangle({
        x: 0,
        y: topY - bannerHeight - stripH,
        width: this.pageWidth,
        height: stripH,
        color: spec.accentStripColor,
      });
    }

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

    const stripOffset = spec.accentStripColor ? (spec.accentStripHeight ?? 3) : 0;
    this.currentY = topY - bannerHeight - stripOffset - bottomGap;
  }

  /**
   * Section heading with horizontal divider line, optional wrapped subtitle,
   * and orphan-prevention space guard.
   */
  drawSectionHeading(spec: SectionHeadingBlock): void {
    const size = spec.size ?? 9.5;
    const lineHeight = size + 3;
    const wrapped = wrapTextToWidth(spec.text, this.fontBold, size, this.contentWidth);
    const headingHeight = wrapped.length * lineHeight + 6;
    const subtitleSize = spec.subtitleSize ?? 7.2;
    const subtitleLineHeight = subtitleSize + 3;
    const wrappedSubtitle = spec.subtitle
      ? wrapTextToWidth(spec.subtitle, this.fontBold, subtitleSize, this.contentWidth)
      : [];
    const subtitleHeight = wrappedSubtitle.length > 0 ? wrappedSubtitle.length * subtitleLineHeight + 4 : 0;
    const bottomGap = spec.bottomGap ?? 10;
    const keepWithNext = spec.keepWithNextHeight ?? 28;

    const page = this.ensureSpace(headingHeight + subtitleHeight + bottomGap + keepWithNext);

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

    let nextY = dividerY - (wrappedSubtitle.length > 0 ? 4 : bottomGap);
    if (wrappedSubtitle.length > 0) {
      let subY = nextY - subtitleSize;
      for (const subLine of wrappedSubtitle) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: subLine,
          x: this.marginX,
          y: subY,
          maxWidth: this.contentWidth,
          font: this.fontBold,
          size: subtitleSize,
          color: spec.subtitleColor ?? spec.color,
        });
        subY -= subtitleLineHeight;
      }
      nextY = subY + subtitleLineHeight - bottomGap;
    }

    this.currentY = nextY;
  }

  /**
   * Full-width colored section heading band with WCAG contrast-resolved ink,
   * automatic wrapping, and orphan-prevention guard.
   */
  drawHeadingBand(spec: HeadingBandBlock): void {
    const size = spec.size ?? 11.5;
    const padX = spec.paddingX ?? 10;
    const padY = spec.paddingY ?? 5;
    const lineHeight = size + 3;
    const innerWidth = Math.max(60, this.contentWidth - padX * 2);
    const lines = wrapTextToWidth(spec.text, this.fontBold, size, innerWidth, 2);
    const bandHeight = Math.max(22, lines.length * lineHeight + padY * 2);
    const bottomGap = spec.bottomGap ?? 10;
    const keepWithNext = spec.keepWithNextHeight ?? 28;

    const page = this.ensureSpace(bandHeight + bottomGap + keepWithNext);
    const bandTopY = this.currentY;
    const bandBottomY = bandTopY - bandHeight;

    page.drawRectangle({
      x: this.marginX,
      y: bandBottomY,
      width: this.contentWidth,
      height: bandHeight,
      color: spec.backgroundColor,
    });

    const textBlockHeight = lines.length * lineHeight;
    let textY = bandTopY - (bandHeight - textBlockHeight) / 2 - size + 2;
    for (const line of lines) {
      this.drawSafeText({
        page,
        zone: 'body',
        text: line,
        x: this.marginX + padX,
        y: textY,
        maxWidth: innerWidth,
        font: this.fontBold,
        size,
        color: spec.textColor,
      });
      textY -= lineHeight;
    }

    this.currentY = bandBottomY - bottomGap;
  }

  /**
   * Width-clamped status pill. When `x` and `y` are omitted, places the pill
   * at the left margin on the current flow cursor and advances `currentY`.
   */
  drawStatusPill(spec: StatusPillBlock): number {
    const height = spec.height ?? 14;
    const isFlow = spec.x === undefined || spec.y === undefined;
    const page = isFlow ? this.ensureSpace(height + 4) : (spec.page ?? this.currentPage);
    const pageIndex = spec.pageIndex ?? Math.max(0, this.pages.indexOf(page));
    const x = spec.x ?? this.marginX;
    const y = spec.y ?? this.currentY - height;

    const pillWidth = PdfDocumentEngine.drawStatusPillOnPage({
      page,
      fontBold: this.fontBold,
      x,
      y,
      label: spec.label,
      colors: spec.colors,
      fontSize: spec.fontSize,
      paddingX: spec.paddingX,
      height,
      maxWidth: spec.maxWidth,
      marginX: this.marginX,
      pageWidth: this.pageWidth,
      onDrawRecord: (rec) => {
        this.drawRecords.push({
          ...rec,
          pageIndex,
        });
      },
    });

    if (isFlow) {
      this.currentY = y - (spec.bottomGap ?? 8);
    }

    return pillWidth;
  }

  /**
   * Multi-column wrapped auto-paginating table that repeats its header row on
   * continuation pages, clamps column widths to `contentWidth`, and routes all
   * text and status pills through width-clamped `drawSafeText` / `drawStatusPill`.
   */
  drawWrappedTable(spec: WrappedTableBlock): void {
    if (spec.columns.length === 0) return;

    const fontSize = spec.fontSize ?? 7.4;
    const headerFontSize = spec.headerFontSize ?? 7.0;
    const padX = spec.cellPaddingX ?? 6;
    const padY = spec.cellPaddingY ?? 5;
    const lineHeight = spec.lineHeight ?? 9.5;
    const headerHeight = spec.headerHeight ?? 19;
    const uppercaseHeaders = spec.uppercaseHeaders ?? true;
    const bottomGap = spec.bottomGap ?? 10;

    const rawTotalWidth = spec.columns.reduce((sum, col) => sum + Math.max(12, col.width), 0);
    const scale = rawTotalWidth > this.contentWidth ? this.contentWidth / rawTotalWidth : 1;
    const columns = spec.columns.map((col) => ({
      ...col,
      width: Math.max(12, col.width * scale),
    }));
    const totalWidth = Math.min(
      this.contentWidth,
      columns.reduce((sum, col) => sum + col.width, 0)
    );

    const drawHeaderRow = (page: PDFPage) => {
      const headerBottomY = this.currentY - headerHeight;
      page.drawRectangle({
        x: this.marginX,
        y: headerBottomY,
        width: totalWidth,
        height: headerHeight,
        color: spec.headerBg,
        borderColor: spec.borderColor,
        borderWidth: 0.5,
      });

      let colX = this.marginX;
      for (const col of columns) {
        const rawHeader = uppercaseHeaders ? col.header.toUpperCase() : col.header;
        const innerW = Math.max(8, col.width - padX * 2);
        this.drawSafeText({
          page,
          zone: 'body',
          text: rawHeader,
          x: colX + padX,
          y: headerBottomY + Math.max(4, (headerHeight - headerFontSize) / 2),
          maxWidth: innerW,
          font: this.fontBold,
          size: headerFontSize,
          color: spec.headerTextColor,
          align: col.align ?? 'left',
        });
        colX += col.width;
      }

      this.currentY = headerBottomY;
    };

    const page0 = this.ensureSpace(headerHeight + 22);
    drawHeaderRow(page0);

    spec.rows.forEach((row, rowIdx) => {
      const normalizedCells: WrappedTableCell[] = row.cells.map((cell) =>
        typeof cell === 'string' ? { text: cell } : cell
      );

      const wrappedPerCol = columns.map((col, colIdx) => {
        const cell = normalizedCells[colIdx] ?? { text: '' };
        if (cell.pillColors) {
          return [sanitizePdfText(cell.text)];
        }
        const font = cell.bold || row.isSummaryRow ? this.fontBold : this.fontRegular;
        const innerW = Math.max(8, col.width - padX * 2);
        const lines = wrapTextToWidth(cell.text, font, fontSize, innerW);
        return lines.length > 0 ? lines : [''];
      });

      const maxLines = Math.max(1, ...wrappedPerCol.map((lines) => lines.length));
      const rowHeight = Math.max(18, maxLines * lineHeight + padY * 2);

      const prevPageIdx = this.currentPageIndex;
      const page = this.ensureSpace(rowHeight + 4);
      if (this.currentPageIndex !== prevPageIdx) {
        drawHeaderRow(page);
      }

      const rowBottomY = this.currentY - rowHeight;
      const defaultRowBg =
        rowIdx % 2 === 1 && spec.altRowBg ? spec.altRowBg : spec.rowBg;
      const fillColor =
        row.highlightBg ??
        (row.isSummaryRow ? (spec.summaryBg ?? spec.rowBg) : defaultRowBg);

      page.drawRectangle({
        x: this.marginX,
        y: rowBottomY,
        width: totalWidth,
        height: rowHeight,
        color: fillColor,
        borderColor: row.isSummaryRow
          ? (spec.summaryBorderColor ?? spec.borderColor)
          : spec.borderColor,
        borderWidth: row.isSummaryRow ? 0.7 : 0.4,
      });

      let colX = this.marginX;
      columns.forEach((col, colIdx) => {
        const cell = normalizedCells[colIdx] ?? { text: '' };
        if (cell.pillColors) {
          const pillMaxW = Math.max(16, col.width - 6);
          const safePillText = truncateTextToWidth(
            cell.text.toUpperCase(),
            this.fontBold,
            6.4,
            Math.max(4, pillMaxW - 10)
          );
          const pillW = Math.min(
            pillMaxW,
            (safePillText ? this.fontBold.widthOfTextAtSize(safePillText, 6.4) : 0) + 10
          );
          const pillX =
            col.align === 'center'
              ? colX + (col.width - pillW) / 2
              : col.align === 'right'
                ? colX + col.width - padX - pillW
                : colX + padX;
          this.drawStatusPill({
            page,
            pageIndex: this.currentPageIndex,
            x: Math.max(colX + 2, pillX),
            y: rowBottomY + (rowHeight - 13) / 2,
            label: cell.text,
            colors: cell.pillColors,
            fontSize: 6.4,
            paddingX: 5,
            height: 13,
            maxWidth: pillMaxW,
          });
        } else {
          const lines = wrappedPerCol[colIdx];
          const font = cell.bold || row.isSummaryRow ? this.fontBold : this.fontRegular;
          const color = cell.color ?? (cell.muted ? spec.mutedColor : spec.textColor);
          const innerW = Math.max(8, col.width - padX * 2);
          lines.forEach((line, lineIdx) => {
            if (!line) return;
            this.drawSafeText({
              page,
              zone: 'body',
              text: line,
              x: colX + padX,
              y: this.currentY - padY - fontSize - lineIdx * lineHeight,
              maxWidth: innerW,
              font,
              size: fontSize,
              color,
              align: col.align ?? 'left',
            });
          });
        }
        colX += col.width;
      });

      this.currentY = rowBottomY;
    });

    this.currentY -= bottomGap;
  }

  /**
   * Balanced multi-column key-value stats grid indexed by `idx % columns`
   * (immune to array-reference equality bugs) with wrapping and auto-pagination.
   */
  drawStatsGrid(spec: StatsGridBlock): void {
    const columns = Math.max(1, spec.columns ?? 2);
    const columnGap = spec.columnGap ?? 14;
    const rowGap = spec.rowGap ?? 5;
    const bottomGap = spec.bottomGap ?? 10;
    const layout = spec.layout ?? 'inline';
    const labelSize = spec.labelSize ?? (layout === 'stacked' ? 6.2 : 8.5);
    const valueSize = spec.valueSize ?? (layout === 'stacked' ? 8.2 : 8.5);
    const colWidth = (this.contentWidth - columnGap * (columns - 1)) / columns;

    const normalized: StatsGridEntry[] = spec.rows.map((entry) =>
      Array.isArray(entry)
        ? { label: String(entry[0]), value: String(entry[1]) }
        : (entry as StatsGridEntry)
    );

    const totalRows = Math.ceil(normalized.length / columns);
    for (let rowIdx = 0; rowIdx < totalRows; rowIdx += 1) {
      const rowItems = normalized.slice(rowIdx * columns, (rowIdx + 1) * columns);

      if (layout === 'stacked') {
        const labelLH = labelSize + 2;
        const valueLH = valueSize + 2.5;
        const measured = rowItems.map((item) => {
          const labelLines = wrapTextToWidth(item.label, this.fontBold, labelSize, colWidth, 2);
          const valueFont = item.valueBold ? this.fontBold : this.fontRegular;
          const valueLines = wrapTextToWidth(item.value, valueFont, valueSize, colWidth, 3);
          const h =
            Math.max(1, labelLines.length) * labelLH +
            Math.max(1, valueLines.length) * valueLH +
            rowGap;
          return { item, labelLines, valueLines, valueFont, h };
        });
        const rowHeight = Math.max(20, ...measured.map((m) => m.h));
        const page = this.ensureSpace(rowHeight);
        const startY = this.currentY;

        measured.forEach((cell, colIdx) => {
          const colX = this.marginX + colIdx * (colWidth + columnGap);
          let y = startY - labelSize;
          for (const lLine of cell.labelLines) {
            this.drawSafeText({
              page,
              zone: 'body',
              text: lLine,
              x: colX,
              y,
              maxWidth: colWidth,
              font: this.fontBold,
              size: labelSize,
              color: spec.labelColor,
            });
            y -= labelLH;
          }
          let valY = startY - Math.max(1, cell.labelLines.length) * labelLH - valueSize;
          for (const vLine of cell.valueLines) {
            this.drawSafeText({
              page,
              zone: 'body',
              text: vLine,
              x: colX,
              y: valY,
              maxWidth: colWidth,
              font: cell.valueFont,
              size: valueSize,
              color: cell.item.valueColor ?? spec.valueColor,
            });
            valY -= valueLH;
          }
        });

        this.currentY = startY - rowHeight;
      } else {
        const labelW = Math.min(spec.labelWidth ?? Math.floor(colWidth * 0.48), colWidth - 40);
        const valueW = Math.max(36, colWidth - labelW - 6);
        const lineHeight = Math.max(labelSize, valueSize) + 3;

        const measured = rowItems.map((item) => {
          const labelLines = wrapTextToWidth(item.label, this.fontRegular, labelSize, labelW, 2);
          const valueFont = item.valueBold ? this.fontBold : this.fontRegular;
          const valueLines = wrapTextToWidth(item.value, valueFont, valueSize, valueW, 3);
          const lines = Math.max(1, labelLines.length, valueLines.length);
          return { item, labelLines, valueLines, valueFont, h: lines * lineHeight + rowGap };
        });
        const rowHeight = Math.max(15, ...measured.map((m) => m.h));
        const page = this.ensureSpace(rowHeight);
        const startY = this.currentY - Math.max(labelSize, valueSize);

        measured.forEach((cell, colIdx) => {
          const colX = this.marginX + colIdx * (colWidth + columnGap);
          cell.labelLines.forEach((line, lIdx) => {
            this.drawSafeText({
              page,
              zone: 'body',
              text: line,
              x: colX,
              y: startY - lIdx * lineHeight,
              maxWidth: labelW,
              font: this.fontRegular,
              size: labelSize,
              color: spec.labelColor,
            });
          });
          cell.valueLines.forEach((line, vIdx) => {
            this.drawSafeText({
              page,
              zone: 'body',
              text: line,
              x: colX + labelW + 6,
              y: startY - vIdx * lineHeight,
              maxWidth: valueW,
              font: cell.valueFont,
              size: valueSize,
              color: cell.item.valueColor ?? spec.valueColor,
            });
          });
        });

        this.currentY -= rowHeight;
      }
    }

    this.currentY -= bottomGap;
  }

  /**
   * Cryptographic seal stamp box with left accent bar, wrapped metadata lines,
   * optional right-aligned seal code column with strict gutter, and auto-sizing.
   */
  drawSealBox(spec: SealBoxBlock): void {
    const padX = spec.paddingX ?? 12;
    const padY = spec.paddingY ?? 9;
    const bottomGap = spec.bottomGap ?? 10;
    const accentWidth = 4;
    const columnGap = 12;
    const leftStartX = this.marginX + accentWidth + padX;
    const rightLines = spec.rightLines ?? [];
    const hasRight = rightLines.length > 0;

    let rightMaxWidth = 0;
    for (const rl of rightLines) {
      const f = rl.bold ? this.fontBold : this.fontRegular;
      const s = rl.size ?? 8;
      const w = f.widthOfTextAtSize(sanitizePdfText(rl.text), s);
      if (w > rightMaxWidth) rightMaxWidth = w;
    }
    const cappedRightWidth = hasRight ? Math.min(Math.max(rightMaxWidth, 100), 175) : 0;
    const leftWidth = hasRight
      ? Math.max(140, this.contentRight - padX - cappedRightWidth - columnGap - leftStartX)
      : Math.max(140, this.contentRight - padX - leftStartX);

    const titleSize = 9;
    const titleLines = wrapTextToWidth(spec.title, this.fontBold, titleSize, leftWidth, 2);

    const measuredLeft: Array<{ lines: string[]; font: PDFFont; size: number; color: RGB; lh: number }> = [];
    let leftHeight = titleLines.length * (titleSize + 3) + 3;
    for (const item of spec.leftLines) {
      const size = item.size ?? 8;
      const lh = size + 3;
      const font = item.bold ? this.fontBold : this.fontRegular;
      const lines = wrapTextToWidth(item.text, font, size, leftWidth);
      measuredLeft.push({ lines, font, size, color: item.color ?? spec.defaultTextColor, lh });
      leftHeight += Math.max(1, lines.length) * lh;
    }

    const measuredRight: Array<{ lines: string[]; font: PDFFont; size: number; color: RGB; lh: number }> = [];
    let rightHeight = 0;
    for (const item of rightLines) {
      const size = item.size ?? 8;
      const lh = size + 3.5;
      const font = item.bold ? this.fontBold : this.fontRegular;
      const lines = wrapTextToWidth(item.text, font, size, cappedRightWidth, 2);
      measuredRight.push({ lines, font, size, color: item.color ?? spec.defaultTextColor, lh });
      rightHeight += Math.max(1, lines.length) * lh;
    }

    const captionSize = 7;
    const fullInnerWidth = Math.max(120, this.contentRight - padX - leftStartX);
    const captionLines = spec.caption
      ? wrapTextToWidth(spec.caption, this.fontRegular, captionSize, fullInnerWidth)
      : [];
    const captionHeight = captionLines.length > 0 ? 4 + captionLines.length * (captionSize + 2.5) : 0;

    const boxHeight = padY + Math.max(leftHeight, rightHeight) + captionHeight + padY;
    const page = this.ensureSpace(boxHeight);
    const topY = this.currentY;
    const bottomY = topY - boxHeight;

    page.drawRectangle({
      x: this.marginX,
      y: bottomY,
      width: this.contentWidth,
      height: boxHeight,
      color: spec.backgroundColor,
      borderColor: spec.borderColor,
      borderWidth: spec.borderColor ? 0.5 : 0,
    });
    page.drawRectangle({
      x: this.marginX,
      y: bottomY,
      width: accentWidth,
      height: boxHeight,
      color: spec.accentColor,
    });

    let leftY = topY - padY - titleSize;
    for (const tLine of titleLines) {
      this.drawSafeText({
        page,
        zone: 'body',
        text: tLine,
        x: leftStartX,
        y: leftY,
        maxWidth: leftWidth,
        font: this.fontBold,
        size: titleSize,
        color: spec.titleColor,
      });
      leftY -= titleSize + 3;
    }
    leftY -= 3;

    for (const item of measuredLeft) {
      for (const line of item.lines) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: line,
          x: leftStartX,
          y: leftY,
          maxWidth: leftWidth,
          font: item.font,
          size: item.size,
          color: item.color,
        });
        leftY -= item.lh;
      }
    }

    if (hasRight) {
      const rightX = this.contentRight - padX - cappedRightWidth;
      let rightY = topY - padY - (rightLines[0]?.size ?? 8);
      for (const item of measuredRight) {
        for (const line of item.lines) {
          this.drawSafeText({
            page,
            zone: 'body',
            text: line,
            x: rightX,
            y: rightY,
            maxWidth: cappedRightWidth,
            font: item.font,
            size: item.size,
            color: item.color,
            align: 'right',
          });
          rightY -= item.lh;
        }
      }
    }

    if (captionLines.length > 0) {
      let capY = bottomY + padY + (captionLines.length - 1) * (captionSize + 2.5);
      for (const cLine of captionLines) {
        this.drawSafeText({
          page,
          zone: 'body',
          text: cLine,
          x: leftStartX,
          y: capY,
          maxWidth: fullInnerWidth,
          font: this.fontRegular,
          size: captionSize,
          color: spec.captionColor ?? spec.defaultTextColor,
        });
        capY -= captionSize + 2.5;
      }
    }

    this.currentY = bottomY - bottomGap;
  }

  /**
   * Unsplit multi-column signature row (e.g. Statutory Declaration / IC Sign-Off).
   */
  drawSignatureRow(spec: SignatureRowBlock): void {
    if (spec.columns.length === 0) return;
    const gap = spec.gap ?? 18;
    const bottomGap = spec.bottomGap ?? 10;
    const colWidth = (this.contentWidth - gap * (spec.columns.length - 1)) / spec.columns.length;
    const maxDetailLines = Math.max(0, ...spec.columns.map((c) => c.lines?.length ?? 0));
    const blockHeight = 22 + 12 + maxDetailLines * 12;

    const page = this.ensureSpace(blockHeight);
    const lineY = this.currentY - 18;

    spec.columns.forEach((col, idx) => {
      const colX = this.marginX + idx * (colWidth + gap);
      page.drawLine({
        start: { x: colX, y: lineY },
        end: { x: colX + colWidth, y: lineY },
        thickness: 0.8,
        color: spec.lineColor,
      });
      this.drawSafeText({
        page,
        zone: 'body',
        text: col.label,
        x: colX,
        y: lineY - 10,
        maxWidth: colWidth,
        font: this.fontBold,
        size: 6.5,
        color: spec.labelColor,
      });
      (col.lines ?? []).forEach((detail, dIdx) => {
        this.drawSafeText({
          page,
          zone: 'body',
          text: detail,
          x: colX,
          y: lineY - 22 - dIdx * 12,
          maxWidth: colWidth,
          font: this.fontRegular,
          size: 6.5,
          color: spec.detailColor,
        });
      });
    });

    this.currentY -= blockHeight + bottomGap;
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
  drawParagraphs(spec: ParagraphBlock | readonly ParagraphBlock[]): void {
    if (Array.isArray(spec)) {
      for (const item of spec) {
        this.drawParagraphs(item);
      }
      return;
    }
    const block = spec as ParagraphBlock;
    const size = block.size ?? 7.5;
    const lineHeight = block.lineHeight ?? size + 3;
    const indentX = block.indentX ?? 0;
    const bottomGap = block.bottomGap ?? 8;
    const maxWidth = Math.max(80, this.contentWidth - indentX);
    const lines = wrapTextToWidth(block.text, this.fontRegular, size, maxWidth);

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
          font: idx === 0 && block.boldFirstLine ? this.fontBold : this.fontRegular,
          size,
          color: block.color,
        });
      }
      this.currentY -= lineHeight;
    });

    this.currentY -= bottomGap;
  }

  /**
   * Declarative vector heatmap grid with row/column axis labels, interpolated
   * RGB cell fills, and a numeric color legend. Enforces horizontal margin
   * clamping, footer clearance via `ensureSpace`, and WinAnsi sanitization.
   */
  drawHeatmapGrid(spec: HeatmapGridBlock): void {
    const numRows = spec.values.length;
    const numCols = Math.max(
      spec.columnLabels.length,
      spec.values.reduce((acc, row) => Math.max(acc, row.length), 0)
    );
    if (numRows === 0 || numCols === 0) return;

    const titleSize = 8.8;
    const subtitleSize = 7.4;
    const axisLabelSize = 6.5;
    const legendLabelSize = 6.8;
    const cellHeight = Math.max(6, spec.cellHeight ?? 11);
    const cellGap = Math.max(0, spec.cellGap ?? 1);
    const bottomGap = spec.bottomGap ?? 10;
    const rowLabelWidth = Math.min(spec.rowLabelWidth ?? 28, Math.floor(this.contentWidth * 0.2));
    const labelToGridGap = 5;
    const gridX = this.marginX + rowLabelWidth + labelToGridGap;
    const gridWidth = Math.max(40, this.contentRight - gridX);
    const cellWidth = Math.max(
      1,
      (gridWidth - cellGap * Math.max(0, numCols - 1)) / numCols
    );

    const titleBlockHeight = spec.title ? titleSize + 4 : 0;
    const subtitleBlockHeight = spec.subtitle ? subtitleSize + 6 : 0;
    const colHeaderHeight = axisLabelSize + 5;
    const gridTotalHeight = numRows * cellHeight + Math.max(0, numRows - 1) * cellGap;
    const legendTopGap = 8;
    const legendBarHeight = 8;
    const legendTickHeight = legendLabelSize + 4;
    const totalHeight =
      titleBlockHeight +
      subtitleBlockHeight +
      colHeaderHeight +
      gridTotalHeight +
      legendTopGap +
      legendBarHeight +
      legendTickHeight +
      4;

    const page = this.ensureSpace(totalHeight);
    let cursor = this.currentY;

    if (spec.title) {
      this.drawSafeText({
        page,
        zone: 'body',
        text: spec.title,
        x: this.marginX,
        y: cursor - titleSize,
        maxWidth: this.contentWidth,
        font: this.fontBold,
        size: titleSize,
        color: spec.titleColor,
      });
      cursor -= titleBlockHeight;
    }

    if (spec.subtitle) {
      this.drawSafeText({
        page,
        zone: 'body',
        text: spec.subtitle,
        x: this.marginX,
        y: cursor - subtitleSize,
        maxWidth: this.contentWidth,
        font: this.fontRegular,
        size: subtitleSize,
        color: spec.subtitleColor ?? spec.labelColor,
      });
      cursor -= subtitleBlockHeight;
    }

    // Compute min/max across matrix if not explicitly supplied
    let minVal = spec.minValue ?? Infinity;
    let maxVal = spec.maxValue ?? -Infinity;
    if (spec.minValue === undefined || spec.maxValue === undefined) {
      for (let r = 0; r < numRows; r += 1) {
        const row = spec.values[r] ?? [];
        for (let c = 0; c < numCols; c += 1) {
          const raw = row[c] ?? 0;
          const v = Number.isFinite(raw) ? raw : 0;
          if (spec.minValue === undefined && v < minVal) minVal = v;
          if (spec.maxValue === undefined && v > maxVal) maxVal = v;
        }
      }
    }
    if (!Number.isFinite(minVal)) minVal = 0;
    if (!Number.isFinite(maxVal)) maxVal = minVal;
    const range = maxVal - minVal;

    const stops: ReadonlyArray<HeatmapColorStop> =
      spec.colorScale.length > 0
        ? spec.colorScale
        : [
            { r: 0.94, g: 0.96, b: 0.98 },
            { r: 0.95, g: 0.45, b: 0.08 },
          ];

    const interpolateColor = (t: number): RGB => {
      const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
      if (stops.length === 1) {
        return this.rgb(stops[0].r, stops[0].g, stops[0].b);
      }
      const scaled = clamped * (stops.length - 1);
      const lowIdx = Math.min(stops.length - 2, Math.floor(scaled));
      const frac = scaled - lowIdx;
      const a = stops[lowIdx];
      const b = stops[lowIdx + 1];
      return this.rgb(
        a.r + (b.r - a.r) * frac,
        a.g + (b.g - a.g) * frac,
        a.b + (b.b - a.b) * frac
      );
    };

    // Column axis labels
    const colStep = Math.max(1, Math.floor(spec.columnLabelStep ?? 1));
    const colLabelY = cursor - axisLabelSize;
    for (let c = 0; c < numCols; c += colStep) {
      const label = spec.columnLabels[c] ?? String(c);
      const colCenterX = gridX + c * (cellWidth + cellGap) + cellWidth / 2;
      const slotWidth = Math.max(cellWidth * Math.min(colStep, 3), 16);
      const idealX = colCenterX - slotWidth / 2;
      const clampedX = Math.max(gridX, Math.min(idealX, this.contentRight - slotWidth));
      this.drawSafeText({
        page,
        zone: 'body',
        text: label,
        x: clampedX,
        y: colLabelY,
        maxWidth: Math.min(slotWidth, this.contentRight - clampedX),
        font: this.fontRegular,
        size: axisLabelSize,
        color: spec.labelColor,
        align: 'center',
      });
    }
    cursor -= colHeaderHeight;

    // Matrix rows + cells
    for (let r = 0; r < numRows; r += 1) {
      const rowBottomY = cursor - cellHeight;
      const rowLabel = spec.rowLabels[r] ?? String(r + 1);

      this.drawSafeText({
        page,
        zone: 'body',
        text: rowLabel,
        x: this.marginX,
        y: rowBottomY + Math.max(1, (cellHeight - axisLabelSize) / 2),
        maxWidth: rowLabelWidth,
        font: this.fontRegular,
        size: axisLabelSize,
        color: spec.labelColor,
        align: 'right',
      });

      const rowVals = spec.values[r] ?? [];
      for (let c = 0; c < numCols; c += 1) {
        const raw = rowVals[c] ?? 0;
        const val = Number.isFinite(raw) ? raw : 0;
        const t = range > 0 ? (val - minVal) / range : 0;
        const cellX = gridX + c * (cellWidth + cellGap);
        const clampedCellW = Math.max(0.5, Math.min(cellWidth, this.contentRight - cellX));

        page.drawRectangle({
          x: cellX,
          y: rowBottomY,
          width: clampedCellW,
          height: cellHeight,
          color: interpolateColor(t),
          borderColor: spec.borderColor,
          borderWidth: 0.25,
        });
      }

      cursor = rowBottomY - (r < numRows - 1 ? cellGap : 0);
    }

    // Numeric color legend
    cursor -= legendTopGap;
    const legendBarBottomY = cursor - legendBarHeight;
    const unitSuffix = spec.unit ? ` (${spec.unit})` : '';
    const legendPrefix = `Intensity${unitSuffix}:`;
    const prefixMaxWidth = Math.min(110, this.contentWidth * 0.28);

    this.drawSafeText({
      page,
      zone: 'body',
      text: legendPrefix,
      x: this.marginX,
      y: legendBarBottomY + 1,
      maxWidth: prefixMaxWidth,
      font: this.fontBold,
      size: legendLabelSize,
      color: spec.labelColor,
    });

    const rampX = this.marginX + prefixMaxWidth + 6;
    const rampWidth = Math.min(180, Math.max(60, this.contentRight - rampX));
    const rampSegments = 20;
    const segWidth = rampWidth / rampSegments;

    for (let s = 0; s < rampSegments; s += 1) {
      const t = rampSegments > 1 ? s / (rampSegments - 1) : 0;
      page.drawRectangle({
        x: rampX + s * segWidth,
        y: legendBarBottomY,
        width: segWidth + 0.15,
        height: legendBarHeight,
        color: interpolateColor(t),
      });
    }
    page.drawRectangle({
      x: rampX,
      y: legendBarBottomY,
      width: rampWidth,
      height: legendBarHeight,
      borderColor: spec.borderColor,
      borderWidth: 0.4,
    });

    const tickY = legendBarBottomY - legendLabelSize - 2;
    const midVal = minVal + range / 2;
    const tickBoxW = Math.max(36, rampWidth / 3);
    const fmtTick = (v: number): string => v.toFixed(2);

    this.drawSafeText({
      page,
      zone: 'body',
      text: fmtTick(minVal),
      x: rampX,
      y: tickY,
      maxWidth: tickBoxW,
      font: this.fontRegular,
      size: legendLabelSize,
      color: spec.labelColor,
      align: 'left',
    });
    this.drawSafeText({
      page,
      zone: 'body',
      text: fmtTick(midVal),
      x: rampX + (rampWidth - tickBoxW) / 2,
      y: tickY,
      maxWidth: tickBoxW,
      font: this.fontRegular,
      size: legendLabelSize,
      color: spec.labelColor,
      align: 'center',
    });
    const maxTickX = Math.max(rampX, rampX + rampWidth - tickBoxW * 1.4);
    this.drawSafeText({
      page,
      zone: 'body',
      text: `${fmtTick(maxVal)}${spec.unit ? ` ${spec.unit}` : ''}`,
      x: maxTickX,
      y: tickY,
      maxWidth: Math.min(tickBoxW * 1.4, this.contentRight - maxTickX),
      font: this.fontRegular,
      size: legendLabelSize,
      color: spec.labelColor,
      align: 'right',
    });

    this.currentY = tickY - 2 - bottomGap;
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
   * generated pages inside the reserved footer band. When `customDisclaimer` is
   * provided, dynamically computes its vertical clearance above the footer divider
   * and appends an overflow page if the final page's body content would otherwise
   * collide with the multi-line disclaimer.
   */
  finalizeFooters(spec: FooterSpec): void {
    const footerY = 24;
    const dividerY = footerY + 22;
    const noticeSize = spec.noticeSize ?? 6.3;
    const verificationSize = spec.verificationSize ?? 6.3;
    const pageNumSize = 7;

    const disclaimerSize = spec.disclaimerSize ?? 6.5;
    const disclaimerLineHeight = disclaimerSize + 2;
    const disclaimerMaxLines = spec.disclaimerMaxLines ?? 3;
    const disclaimerLines = spec.customDisclaimer
      ? wrapTextToWidth(
          spec.customDisclaimer,
          this.fontRegular,
          disclaimerSize,
          this.contentWidth,
          disclaimerMaxLines
        )
      : [];

    if (disclaimerLines.length > 0 && this.pages.length > 0) {
      const lastPageIndex = this.pages.length - 1;
      const disclaimerBaseY = dividerY + 6;
      const disclaimerTopY =
        disclaimerBaseY + (disclaimerLines.length - 1) * disclaimerLineHeight + disclaimerSize;
      const requiredClearance = disclaimerTopY + 6;

      let lowestBodyY = this.currentY;
      for (const rec of this.drawRecords) {
        if (rec.pageIndex === lastPageIndex && rec.zone === 'body') {
          if (rec.y < lowestBodyY) lowestBodyY = rec.y;
        }
      }

      if (lowestBodyY < requiredClearance) {
        this.addPage();
      }
    }

    const totalPages = this.pages.length;

    for (let i = 0; i < totalPages; i += 1) {
      const page = this.pages[i];

      if (disclaimerLines.length > 0 && i === totalPages - 1) {
        const disclaimerBaseY = dividerY + 6;
        disclaimerLines.forEach((line, idx) => {
          this.drawSafeText({
            page,
            pageIndex: i,
            zone: 'footer',
            text: line,
            x: this.marginX,
            y: disclaimerBaseY + (disclaimerLines.length - 1 - idx) * disclaimerLineHeight,
            maxWidth: this.contentWidth,
            font: this.fontRegular,
            size: disclaimerSize,
            color: spec.disclaimerColor ?? spec.noticeColor,
          });
        });
      }

      if (spec.barColor) {
        page.drawRectangle({
          x: 0,
          y: 0,
          width: this.pageWidth,
          height: dividerY,
          color: spec.barColor,
        });
      } else {
        page.drawLine({
          start: { x: this.marginX, y: dividerY },
          end: { x: this.contentRight, y: dividerY },
          thickness: 0.5,
          color: spec.dividerColor,
        });
      }

      const pageLabel = `Page ${i + 1} of ${totalPages}`;
      const pageLabelWidth = this.fontRegular.widthOfTextAtSize(pageLabel, pageNumSize) + 8;
      const leftMaxWidth = Math.max(120, this.contentWidth - pageLabelWidth - 8);

      if (spec.noticeText) {
        this.drawSafeText({
          page,
          pageIndex: i,
          zone: 'footer',
          text: spec.noticeText,
          x: this.marginX,
          y: footerY + 12,
          maxWidth: this.contentWidth,
          font: this.fontRegular,
          size: noticeSize,
          color: spec.noticeColor,
        });
      }

      if (spec.verificationText) {
        this.drawSafeText({
          page,
          pageIndex: i,
          zone: 'footer',
          text: spec.verificationText,
          x: this.marginX,
          y: footerY + 2,
          maxWidth: leftMaxWidth,
          font: this.fontBold,
          size: verificationSize,
          color: spec.verificationColor,
        });
      }

      this.drawSafeText({
        page,
        pageIndex: i,
        zone: 'footer',
        text: pageLabel,
        x: this.contentRight - pageLabelWidth,
        y: footerY + 2,
        maxWidth: pageLabelWidth,
        font: this.fontRegular,
        size: pageNumSize,
        color: spec.pageNumberColor,
        align: 'right',
      });
    }
  }
}
