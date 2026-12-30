/**
 * ============================================================
 * FILE: src/services/proformaExportService.ts
 * PURPOSE:
 *   Shared client-side PDF and CSV export service for the Site Assembly
 *   Studio, CoCT FY2026/27 Rates Calculator, and SARS Section 13quat UDZ
 *   Tax Simulator studios.
 *
 * RESPONSIBILITIES:
 *   - Dynamically load pdf-lib inside async PDF builders so eager chunks
 *     (RightDetailDrawer, PlanningTab) never statically pull vendor-pdf
 *   - Provide pure CSV builders with UTF-8 BOM, RFC 4180 quoting, and
 *     spreadsheet formula neutralization
 *   - Provide pure vector A4 PDF builders for Assembly, Rates, and UDZ
 *     pro forma reports with pagination and WinAnsi-safe text sanitization
 *   - Retain statutory disclaimers, Annexure 6 unverified utilities exclusion
 *     notices, UDZ spatial provenance notes, and Section 13quat(1) land
 *     exclusion warnings across all exported formats
 *   - Trigger browser downloads through the shared downloadBlob utility
 *
 * ARCHITECTURE ROLE:
 *   Pure client export service consumed by SiteAssemblyStudio.tsx,
 *   RatesCalculatorPanel.tsx, and UdzTaxSimulatorStudio.tsx.
 *
 * KEY ELEMENTS:
 *   - escapeCsvCell, serializeCsvRow, buildCsvDocument
 *   - buildAssemblyCsv, buildAssemblyPdf, exportAssemblyCsv, exportAssemblyPdf
 *   - buildRatesCsv, buildRatesPdf, exportRatesCsv, exportRatesPdf
 *   - buildUdzCsv, buildUdzPdf, exportUdzCsv, exportUdzPdf
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamically imported inside async PDF builders only)
 *   - @/services/branding/pdfBrandingAdapter (resolvePdfBranding, embedBrandingLogoInPdf, buildBrandedFilename, computeContrastRatio, darkenRgb)
 *   - @/services/branding/types (BrandingResolutionInput, BrandingResolvedColors, ResolvedPdfBranding)
 *   - @/services/pdf/pdfTextLayout (sanitizePdfText, wrapTextLines)
 *   - @/services/dossierStatutoryConstants (DOSSIER_STATUTORY_DISCLAIMER)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/utils/formatters (formatZar, formatNumberZa)
 *   - @/types/siteAssembly, @/types/tax, @/services/SpatialComputationService
 *
 * DATA FLOW:
 *   Input:
 *     Typed studio calculation payloads (assembly scenarios, CoCT rates
 *     results + snapshots, UDZ amortization schedules + pinned scenarios)
 *     plus optional Enterprise tenant branding configuration
 *   Output:
 *     RFC 4180 CSV strings, pdf-lib Uint8Array PDF documents, and browser
 *     Blob downloads via downloadBlob()
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Hardened pdf-lib writer in place with WCAG 2.1 AA contrast
 *     tokens (>= 4.5:1), Enterprise white-label branding (logos, headers,
 *     author, filenames, full custom disclaimers), font-metric wrapping in
 *     headers/key-value pairs/tables, and dynamic footer reservation/overflow.
 *   - 2026-12-26: Created to replace the stub PDF toast in SiteAssemblyStudio
 *     and wire real PDF + CSV exports across all three feasibility studios.
 *
 * AI AGENT NOTES:
 *   - Never add a static value import from 'pdf-lib' at module scope; keep
 *     all pdf-lib imports dynamic inside async functions to pass qa:lazy-chunks.
 *   - Never instantiate Intl.NumberFormat directly here; delegate to
 *     @/utils/formatters.
 * ============================================================
 */

import type { PDFDocument, PDFFont, PDFImage, PDFPage, RGB } from 'pdf-lib';
import {
  buildBrandedFilename,
  computeContrastRatio,
  darkenRgb,
  embedBrandingLogoInPdf,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  BrandingResolvedColors,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import {
  sanitizePdfText,
  wrapTextLines,
  type SanitizePdfTextOptions,
  type WrapTextLinesOptions,
} from '@/services/pdf/pdfTextLayout';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';
import type {
  ComputeCoctRatesResult,
  CoctRatesCategory,
  CoctWaterMeterSizeMm,
} from '@/services/SpatialComputationService';
import type {
  AssembledParcel,
  BulkScenario,
  DevelopmentProformaInputs,
  DevelopmentProformaSummary,
  ScenarioComparison,
  StatutoryFeasibilityReport,
} from '@/types/siteAssembly';
import type {
  UdzAcquisitionMode,
  UdzAmortizationResult,
  UdzEligibilityResult,
  UdzProjectType,
} from '@/types/tax';
import { downloadBlob } from '@/utils/blobDownload';
import { formatNumberZa, formatZar } from '@/utils/formatters';

export type CsvCellValue = string | number | boolean | null | undefined;

export interface AssemblyExportPayload {
  parcels: AssembledParcel[];
  combinedAreaSqm: number;
  combinedPerimeterMeters: number;
  asIsScenario: BulkScenario;
  proposedScenario: BulkScenario;
  comparison: ScenarioComparison;
  proformaInputs?: DevelopmentProformaInputs | null;
  proformaSummary?: DevelopmentProformaSummary | null;
  aiReport?: StatutoryFeasibilityReport | null;
  generatedAt?: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
}

export interface RatesSnapshotRecord {
  id: string;
  erfNumber: string | null;
  marketValueZar: number;
  category: CoctRatesCategory;
  meterSizeMm: CoctWaterMeterSizeMm;
  monthlyRatesZar: number;
  annualRatesZar: number;
  rateFactor: number;
  savedAt: string;
}

export interface RatesExportPayload {
  calculation: ComputeCoctRatesResult;
  erfNumber?: string | null;
  zoning?: string | null;
  meterSizeMm: CoctWaterMeterSizeMm;
  includeFixedUtilities: boolean;
  annexure6FixedVerified: boolean;
  snapshots?: RatesSnapshotRecord[];
  generatedAt?: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
}

export interface UdzScenarioPin {
  id: string;
  label: string;
  projectType: UdzProjectType;
  acquisitionMode: UdzAcquisitionMode;
  rawExpenditureZar: number;
  totalQualifyingCapexZar: number;
  marginalTaxRatePercent: number;
  discountRatePercent: number;
  year1TaxShelterZar: number;
  totalTaxSavingsZar: number;
  npvTaxSavingsZar: number;
  createdAt: string;
}

export interface UdzExportPayload {
  amortization: UdzAmortizationResult;
  eligibility?: UdzEligibilityResult | null;
  erfNumber?: string | null;
  suburb?: string | null;
  pinnedScenarios?: UdzScenarioPin[];
  generatedAt?: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
}

export const ANNEXURE6_UNVERIFIED_NOTICE =
  'Fixed water, sanitation, and refuse availability charges are excluded from numeric totals until verified against the primary City of Cape Town FY2026/27 Annexure 6 tariff PDF.';

export const UDZ_LAND_EXCLUSION_WARNING =
  'Statutory Land Cost Exclusion (Section 13quat(1)): Section 13quat accelerated allowances apply solely to the cost of erecting, extending, or refurbishing a building. The cost of acquiring the underlying land is strictly non-qualifying and cannot be amortized for tax write-offs.';

export const UDZ_DEFAULT_PROVENANCE_NOTE =
  'Indicative boundaries — approximate: Zone polygons are indicative approximations for advisory simulation only. Verify against the official cadastre, Government Gazette demarcation notice, and SARS UDZ guidance before relying.';

export const PROFORMA_ESTIMATE_DISCLAIMER =
  'PROFORMA ADVISORY: Cost, revenue, profit, and residual land value figures are user-configured feasibility estimates only and do not constitute a formal valuation, quantity survey, or investment advice.';

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;
const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Escapes a single CSV cell per RFC 4180 and neutralizes spreadsheet formula
 * injection prefixes (=, +, -, @, tab, CR) on string values.
 */
export function escapeCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }

  let raw = String(value);
  if (FORMULA_PREFIX_RE.test(raw)) {
    raw = `'${raw}`;
  }

  if (/[",\n\r]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }

  return raw;
}

/**
 * Serializes a single row of CSV cells using RFC 4180 quoting and formula
 * neutralization.
 */
export function serializeCsvRow(cells: ReadonlyArray<CsvCellValue>): string {
  return cells.map(escapeCsvCell).join(',');
}

/**
 * Builds a complete UTF-8 BOM CSV document with CRLF line endings.
 */
export function buildCsvDocument(
  rows: ReadonlyArray<ReadonlyArray<CsvCellValue>>
): string {
  return `\uFEFF${rows.map(serializeCsvRow).join('\r\n')}`;
}

function formatDateSlug(iso?: string): string {
  const date = iso ? new Date(iso) : new Date();
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  return safe.toISOString().slice(0, 10);
}

function sanitizeFilenameSegment(raw?: string | null): string {
  if (!raw) return 'custom';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'custom';
}

const PROFORMA_SANITIZE_OPTIONS: SanitizePdfTextOptions = {
  bulletReplacement: '-',
  replaceSuperscriptTwo: true,
  stripNonWinAnsiWithSpace: false,
  collapseWhitespace: false,
  trim: false,
};

const PROFORMA_WRAP_OPTIONS: WrapTextLinesOptions = {
  emptyFallback: [''],
  splitOverlongTokens: false,
  sanitizeOptions: PROFORMA_SANITIZE_OPTIONS,
};

const PROFORMA_STRICT_WRAP_OPTIONS: WrapTextLinesOptions = {
  emptyFallback: [''],
  splitOverlongTokens: true,
  sanitizeOptions: PROFORMA_SANITIZE_OPTIONS,
};

const PROFORMA_FOOTER_WRAP_OPTIONS: WrapTextLinesOptions = {
  emptyFallback: [''],
  preserveNewlines: true,
  splitOverlongTokens: true,
  sanitizeOptions: {
    ...PROFORMA_SANITIZE_OPTIONS,
    preserveNewlines: true,
  },
};

const WCAG_AA_NORMAL_CONTRAST = 4.5;
const DEFAULT_MIN_BOTTOM_Y = 62;
const FOOTER_FONT_SIZE = 7.0;
const FOOTER_LINE_HEIGHT = 9.0;
const FOOTER_BOTTOM_PADDING = 14;
const FOOTER_RULE_GAP = 10;
const FOOTER_BODY_CLEARANCE = 14;
const FOOTER_PAGE_NUM_WIDTH = 64;
const MAX_INLINE_FOOTER_LINES = 8;

export interface ProformaThemeTokens {
  primary: BrandingResolvedColors;
  primaryDark: BrandingResolvedColors;
  headerText: BrandingResolvedColors;
  headerSubtext: BrandingResolvedColors;
  surfaceLight: BrandingResolvedColors;
  border: BrandingResolvedColors;
  textDark: BrandingResolvedColors;
  textMuted: BrandingResolvedColors;
  warningBg: BrandingResolvedColors;
  warningText: BrandingResolvedColors;
  successText: BrandingResolvedColors;
}

const SURFACE_LIGHT_RGB: BrandingResolvedColors = { r: 0.96, g: 0.97, b: 0.98 };
const BORDER_RGB: BrandingResolvedColors = { r: 0.84, g: 0.87, b: 0.91 };
const TEXT_DARK_RGB: BrandingResolvedColors = { r: 0.10, g: 0.14, b: 0.18 };
const TEXT_MUTED_RGB: BrandingResolvedColors = { r: 0.36, g: 0.41, b: 0.48 };
const WARNING_BG_RGB: BrandingResolvedColors = { r: 0.99, g: 0.96, b: 0.88 };
// Deep ochre-amber (#804705) yields ~6.72:1 contrast on WARNING_BG_RGB (>= 4.5:1 AA).
const WARNING_TEXT_RGB: BrandingResolvedColors = { r: 0.50, g: 0.28, b: 0.02 };
// Deep emerald (#0a7040) yields ~5.76:1 on SURFACE_LIGHT_RGB and ~6.17:1 on white (>= 4.5:1 AA).
const SUCCESS_TEXT_RGB: BrandingResolvedColors = { r: 0.04, g: 0.44, b: 0.25 };

function resolveContrastSafeHeadingInk(
  candidate: BrandingResolvedColors,
  surface: BrandingResolvedColors,
  fallback: BrandingResolvedColors
): BrandingResolvedColors {
  let current = { ...candidate };
  for (let step = 0; step < 6; step += 1) {
    if (computeContrastRatio(current, surface) >= WCAG_AA_NORMAL_CONTRAST) {
      return current;
    }
    current = darkenRgb(current, 0.72);
  }
  return { ...fallback };
}

/**
 * Resolves the WCAG 2.1 AA contrast-compliant RGB palette tokens used by
 * `proformaExportService` for default CapeWise or Enterprise white-label branding.
 */
export function resolveProformaThemeTokens(
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null
): ProformaThemeTokens {
  const resolved = resolvePdfBranding(branding);
  return {
    primary: { ...resolved.primaryRgb },
    primaryDark: resolveContrastSafeHeadingInk(
      resolved.primaryDarkRgb,
      SURFACE_LIGHT_RGB,
      TEXT_DARK_RGB
    ),
    headerText: { ...resolved.primaryOnColorRgb },
    headerSubtext: { ...resolved.primaryOnColorMutedRgb },
    surfaceLight: { ...SURFACE_LIGHT_RGB },
    border: { ...BORDER_RGB },
    textDark: { ...TEXT_DARK_RGB },
    textMuted: { ...TEXT_MUTED_RGB },
    warningBg: { ...WARNING_BG_RGB },
    warningText: { ...WARNING_TEXT_RGB },
    successText: { ...SUCCESS_TEXT_RGB },
  };
}

function formatZarPdf(val: number | null | undefined): string {
  return sanitizePdfText(formatZar(val, WHOLE_ZAR_OPTIONS), PROFORMA_SANITIZE_OPTIONS);
}

function formatNumPdf(val: number | null | undefined): string {
  return sanitizePdfText(formatNumberZa(val, '0'), PROFORMA_SANITIZE_OPTIONS);
}

function formatProjectTypeLabel(type: UdzProjectType): string {
  switch (type) {
    case 'refurbishment':
      return 'Building Refurbishment (5 Years)';
    case 'new_erection':
      return 'New Building Erection (11 Years)';
    case 'low_cost_residential':
      return 'Low-Cost Residential (7 Years)';
  }
}

function formatAcquisitionModeLabel(mode: UdzAcquisitionMode): string {
  switch (mode) {
    case 'direct_cost':
      return 'Direct Construction (100% Capex)';
    case 'developer_new':
      return 'Bought New from Developer (55% Deemed)';
    case 'developer_refurb':
      return 'Bought Refurbished from Developer (30% Deemed)';
  }
}

interface PdfTheme {
  primary: RGB;
  primaryDark: RGB;
  headerText: RGB;
  headerSubtext: RGB;
  surfaceLight: RGB;
  border: RGB;
  textDark: RGB;
  textMuted: RGB;
  warningBg: RGB;
  warningText: RGB;
  successText: RGB;
}

interface EmbeddedBrandingLogo {
  image: PDFImage;
  width: number;
  height: number;
}

interface PdfWriterContext {
  doc: PDFDocument;
  page: PDFPage;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  theme: PdfTheme;
  branding: ResolvedPdfBranding;
  embeddedLogo: EmbeddedBrandingLogo | null;
  pageWidth: number;
  pageHeight: number;
  marginX: number;
  minBottomY: number;
  cursorY: number;
  title: string;
  subtitle: string;
}

function combineFooterDisclaimer(
  statutoryNote: string,
  customDisclaimer?: string
): string {
  const base = statutoryNote.trim();
  const custom = customDisclaimer?.trim();
  if (!custom) return base;
  if (base.includes(custom)) return base;
  return base ? `${base}\n${custom}` : custom;
}

function computeFooterBandMetrics(lineCount: number): {
  firstLineY: number;
  ruleY: number;
  minBottomY: number;
} {
  const clampedLines = Math.max(1, lineCount);
  const firstLineY = FOOTER_BOTTOM_PADDING + (clampedLines - 1) * FOOTER_LINE_HEIGHT;
  const ruleY = firstLineY + FOOTER_RULE_GAP;
  const minBottomY = Math.max(DEFAULT_MIN_BOTTOM_Y, ruleY + FOOTER_BODY_CLEARANCE);
  return { firstLineY, ruleY, minBottomY };
}

function drawHeaderBanner(ctx: PdfWriterContext): void {
  const { page, pageWidth, pageHeight, marginX, fontBold, fontRegular, theme, embeddedLogo } = ctx;
  const logoGap = 12;
  const textX = embeddedLogo ? marginX + embeddedLogo.width + logoGap : marginX;
  const textMaxWidth = Math.max(120, pageWidth - textX - marginX);

  const titleSize = 14;
  const titleLineHeight = 17;
  const subtitleSize = 8.5;
  const subtitleLineHeight = 11.5;

  const titleLines = wrapTextLines(
    ctx.title,
    fontBold,
    titleSize,
    textMaxWidth,
    undefined,
    PROFORMA_STRICT_WRAP_OPTIONS
  );
  const subtitleLines = ctx.subtitle.trim()
    ? wrapTextLines(
        ctx.subtitle,
        fontRegular,
        subtitleSize,
        textMaxWidth,
        undefined,
        PROFORMA_STRICT_WRAP_OPTIONS
      )
    : [];

  const topPad = 16;
  const gapBetween = subtitleLines.length > 0 ? 4 : 0;
  const bottomPad = 14;
  const textBlockHeight =
    titleLines.length * titleLineHeight +
    gapBetween +
    subtitleLines.length * subtitleLineHeight;
  const minHeightForLogo = embeddedLogo ? embeddedLogo.height + 24 : 0;
  const bannerHeight = Math.max(
    64,
    Math.ceil(topPad + textBlockHeight + bottomPad),
    Math.ceil(minHeightForLogo)
  );

  page.drawRectangle({
    x: 0,
    y: pageHeight - bannerHeight,
    width: pageWidth,
    height: bannerHeight,
    color: theme.primary,
  });

  if (embeddedLogo) {
    page.drawImage(embeddedLogo.image, {
      x: marginX,
      y: pageHeight - bannerHeight + (bannerHeight - embeddedLogo.height) / 2,
      width: embeddedLogo.width,
      height: embeddedLogo.height,
    });
  }

  let textY = pageHeight - 28;
  for (const line of titleLines) {
    page.drawText(line, {
      x: textX,
      y: textY,
      size: titleSize,
      font: fontBold,
      color: theme.headerText,
    });
    textY -= titleLineHeight;
  }

  if (subtitleLines.length > 0) {
    // Align first subtitle baseline to pageHeight - 46 for single-line titles.
    textY -= 1;
    for (const line of subtitleLines) {
      page.drawText(line, {
        x: textX,
        y: textY,
        size: subtitleSize,
        font: fontRegular,
        color: theme.headerSubtext,
      });
      textY -= subtitleLineHeight;
    }
  }

  ctx.cursorY = pageHeight - bannerHeight - 20;
}

function ensureSpace(ctx: PdfWriterContext, neededHeight: number): void {
  if (ctx.cursorY - neededHeight >= ctx.minBottomY) {
    return;
  }
  ctx.page = ctx.doc.addPage([ctx.pageWidth, ctx.pageHeight]);
  drawHeaderBanner(ctx);
}

function drawSectionHeading(ctx: PdfWriterContext, heading: string): void {
  ensureSpace(ctx, 26);
  ctx.page.drawText(sanitizePdfText(heading.toUpperCase(), PROFORMA_SANITIZE_OPTIONS), {
    x: ctx.marginX,
    y: ctx.cursorY,
    size: 9.5,
    font: ctx.fontBold,
    color: ctx.theme.primaryDark,
  });
  ctx.cursorY -= 5;
  ctx.page.drawLine({
    start: { x: ctx.marginX, y: ctx.cursorY },
    end: { x: ctx.pageWidth - ctx.marginX, y: ctx.cursorY },
    thickness: 0.7,
    color: ctx.theme.border,
  });
  ctx.cursorY -= 12;
}

function drawKeyValuePairs(
  ctx: PdfWriterContext,
  pairs: ReadonlyArray<[string, string]>
): void {
  const contentWidth = ctx.pageWidth - ctx.marginX * 2;
  const colWidth = contentWidth / 2;
  const colTextWidth = Math.max(40, colWidth - 12);
  const labelSize = 7.5;
  const labelLineHeight = 10;
  const valueSize = 9;
  const valueLineHeight = 12;

  for (let i = 0; i < pairs.length; i += 2) {
    const left = pairs[i];
    const right = pairs[i + 1];

    const leftLabelLines = wrapTextLines(
      left[0],
      ctx.fontRegular,
      labelSize,
      colTextWidth,
      undefined,
      PROFORMA_STRICT_WRAP_OPTIONS
    );
    const leftValueLines = wrapTextLines(
      left[1],
      ctx.fontBold,
      valueSize,
      colTextWidth,
      undefined,
      PROFORMA_STRICT_WRAP_OPTIONS
    );
    const leftHeight =
      leftLabelLines.length * labelLineHeight +
      1 +
      leftValueLines.length * valueLineHeight +
      3;

    const rightLabelLines = right
      ? wrapTextLines(
          right[0],
          ctx.fontRegular,
          labelSize,
          colTextWidth,
          undefined,
          PROFORMA_STRICT_WRAP_OPTIONS
        )
      : [];
    const rightValueLines = right
      ? wrapTextLines(
          right[1],
          ctx.fontBold,
          valueSize,
          colTextWidth,
          undefined,
          PROFORMA_STRICT_WRAP_OPTIONS
        )
      : [];
    const rightHeight = right
      ? rightLabelLines.length * labelLineHeight +
        1 +
        rightValueLines.length * valueLineHeight +
        3
      : 0;

    const rowHeight = Math.max(26, leftHeight, rightHeight);
    ensureSpace(ctx, rowHeight);

    let leftY = ctx.cursorY;
    for (const line of leftLabelLines) {
      ctx.page.drawText(line, {
        x: ctx.marginX,
        y: leftY,
        size: labelSize,
        font: ctx.fontRegular,
        color: ctx.theme.textMuted,
      });
      leftY -= labelLineHeight;
    }
    leftY -= 1;
    for (const line of leftValueLines) {
      ctx.page.drawText(line, {
        x: ctx.marginX,
        y: leftY,
        size: valueSize,
        font: ctx.fontBold,
        color: ctx.theme.textDark,
      });
      leftY -= valueLineHeight;
    }

    if (right) {
      let rightY = ctx.cursorY;
      for (const line of rightLabelLines) {
        ctx.page.drawText(line, {
          x: ctx.marginX + colWidth,
          y: rightY,
          size: labelSize,
          font: ctx.fontRegular,
          color: ctx.theme.textMuted,
        });
        rightY -= labelLineHeight;
      }
      rightY -= 1;
      for (const line of rightValueLines) {
        ctx.page.drawText(line, {
          x: ctx.marginX + colWidth,
          y: rightY,
          size: valueSize,
          font: ctx.fontBold,
          color: ctx.theme.textDark,
        });
        rightY -= valueLineHeight;
      }
    }

    ctx.cursorY -= rowHeight;
  }
}

function drawParagraph(
  ctx: PdfWriterContext,
  text: string,
  options?: { size?: number; bold?: boolean; color?: RGB }
): void {
  const size = options?.size ?? 8.5;
  const font = options?.bold ? ctx.fontBold : ctx.fontRegular;
  const color = options?.color ?? ctx.theme.textDark;
  const maxWidth = ctx.pageWidth - ctx.marginX * 2;
  const lines = wrapTextLines(
    text,
    font,
    size,
    maxWidth,
    undefined,
    PROFORMA_FOOTER_WRAP_OPTIONS
  );
  const lineHeight = size + 3.5;

  for (const line of lines) {
    ensureSpace(ctx, lineHeight + 2);
    if (line.length > 0) {
      ctx.page.drawText(line, {
        x: ctx.marginX,
        y: ctx.cursorY,
        size,
        font,
        color,
      });
    }
    ctx.cursorY -= lineHeight;
  }
  ctx.cursorY -= 4;
}

function drawCalloutBox(
  ctx: PdfWriterContext,
  heading: string,
  body: string
): void {
  const maxWidth = ctx.pageWidth - ctx.marginX * 2 - 16;
  const headingLines = wrapTextLines(
    heading,
    ctx.fontBold,
    8.5,
    maxWidth,
    undefined,
    PROFORMA_STRICT_WRAP_OPTIONS
  );
  const lines = wrapTextLines(
    body,
    ctx.fontRegular,
    8,
    maxWidth,
    undefined,
    PROFORMA_STRICT_WRAP_OPTIONS
  );
  const boxHeight = 8 + headingLines.length * 12 + lines.length * 11 + 8;
  ensureSpace(ctx, boxHeight + 8);

  const boxBottomY = ctx.cursorY - boxHeight + 10;
  ctx.page.drawRectangle({
    x: ctx.marginX,
    y: boxBottomY,
    width: ctx.pageWidth - ctx.marginX * 2,
    height: boxHeight,
    color: ctx.theme.warningBg,
    borderColor: ctx.theme.border,
    borderWidth: 0.6,
  });

  let textY = ctx.cursorY - 4;
  for (const headingLine of headingLines) {
    ctx.page.drawText(headingLine, {
      x: ctx.marginX + 8,
      y: textY,
      size: 8.5,
      font: ctx.fontBold,
      color: ctx.theme.warningText,
    });
    textY -= 12;
  }

  for (const line of lines) {
    ctx.page.drawText(line, {
      x: ctx.marginX + 8,
      y: textY,
      size: 8,
      font: ctx.fontRegular,
      color: ctx.theme.textDark,
    });
    textY -= 11;
  }

  ctx.cursorY = boxBottomY - 12;
}

function drawTable(
  ctx: PdfWriterContext,
  headers: ReadonlyArray<string>,
  colWidths: ReadonlyArray<number>,
  rows: ReadonlyArray<ReadonlyArray<string>>
): void {
  const fontSize = 7.5;
  const lineHeight = 10;
  const cellPadX = 3;

  const wrappedHeaders = headers.map((header, idx) =>
    wrapTextLines(
      header,
      ctx.fontBold,
      fontSize,
      Math.max(12, colWidths[idx] - cellPadX * 2),
      undefined,
      PROFORMA_STRICT_WRAP_OPTIONS
    )
  );
  const headerLineCount = Math.max(1, ...wrappedHeaders.map((lines) => lines.length));
  const headerRowHeight = Math.max(16, headerLineCount * lineHeight + 6);

  const drawHeaderRow = () => {
    ensureSpace(ctx, headerRowHeight + 16);
    ctx.page.drawRectangle({
      x: ctx.marginX,
      y: ctx.cursorY - headerRowHeight + 4,
      width: ctx.pageWidth - ctx.marginX * 2,
      height: headerRowHeight,
      color: ctx.theme.surfaceLight,
    });
    let x = ctx.marginX + cellPadX;
    wrappedHeaders.forEach((lines, idx) => {
      let y = ctx.cursorY - 7;
      for (const line of lines) {
        ctx.page.drawText(line, {
          x,
          y,
          size: fontSize,
          font: ctx.fontBold,
          color: ctx.theme.primaryDark,
        });
        y -= lineHeight;
      }
      x += colWidths[idx];
    });
    ctx.cursorY -= headerRowHeight + 2;
  };

  drawHeaderRow();

  for (const row of rows) {
    const wrappedCells = row.map((cell, idx) =>
      wrapTextLines(
        cell,
        ctx.fontRegular,
        fontSize,
        Math.max(12, colWidths[idx] - cellPadX * 2),
        undefined,
        PROFORMA_STRICT_WRAP_OPTIONS
      )
    );
    const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
    const dynamicRowHeight = Math.max(16, maxLines * lineHeight + 6);

    if (ctx.cursorY - dynamicRowHeight < ctx.minBottomY) {
      ctx.page = ctx.doc.addPage([ctx.pageWidth, ctx.pageHeight]);
      drawHeaderBanner(ctx);
      drawHeaderRow();
    }

    let x = ctx.marginX + cellPadX;
    wrappedCells.forEach((lines, idx) => {
      let y = ctx.cursorY - 6;
      for (const line of lines) {
        ctx.page.drawText(line, {
          x,
          y,
          size: fontSize,
          font: ctx.fontRegular,
          color: ctx.theme.textDark,
        });
        y -= lineHeight;
      }
      x += colWidths[idx];
    });

    const dividerY = ctx.cursorY - dynamicRowHeight + 5;
    ctx.page.drawLine({
      start: { x: ctx.marginX, y: dividerY },
      end: { x: ctx.pageWidth - ctx.marginX, y: dividerY },
      thickness: 0.35,
      color: ctx.theme.border,
    });
    ctx.cursorY -= dynamicRowHeight;
  }

  ctx.cursorY -= 8;
}

function finalizeFooters(ctx: PdfWriterContext, footerNote: string): void {
  const fullFooterNote = combineFooterDisclaimer(
    footerNote,
    ctx.branding.customDisclaimer
  );
  const footerTextWidth = Math.max(
    120,
    ctx.pageWidth - ctx.marginX * 2 - FOOTER_PAGE_NUM_WIDTH
  );
  const fullNoteLines = wrapTextLines(
    fullFooterNote,
    ctx.fontRegular,
    FOOTER_FONT_SIZE,
    footerTextWidth,
    undefined,
    PROFORMA_FOOTER_WRAP_OPTIONS
  );
  const fullMetrics = computeFooterBandMetrics(fullNoteLines.length);
  const needsOverflowPage =
    fullNoteLines.length > MAX_INLINE_FOOTER_LINES ||
    fullMetrics.minBottomY > ctx.minBottomY;

  let perPageNoteLines = fullNoteLines;
  let perPageMetrics = fullMetrics;

  if (needsOverflowPage) {
    // Append a dedicated overflow page containing every line of the statutory
    // and agency disclaimers so nothing is truncated or overlapped with body text.
    const compactNotice =
      'Complete statutory and agency disclaimers are reproduced in full on the final page of this report.';
    perPageNoteLines = wrapTextLines(
      compactNotice,
      ctx.fontRegular,
      FOOTER_FONT_SIZE,
      footerTextWidth,
      undefined,
      PROFORMA_FOOTER_WRAP_OPTIONS
    );
    perPageMetrics = computeFooterBandMetrics(perPageNoteLines.length);
    ctx.minBottomY = perPageMetrics.minBottomY;

    ctx.page = ctx.doc.addPage([ctx.pageWidth, ctx.pageHeight]);
    drawHeaderBanner(ctx);
    drawSectionHeading(ctx, 'Statutory & Agency Disclaimers');
    drawParagraph(ctx, footerNote, { size: 8.5, color: ctx.theme.textDark });
    if (ctx.branding.customDisclaimer?.trim()) {
      drawSectionHeading(ctx, `${ctx.branding.displayName} Notice`);
      drawParagraph(ctx, ctx.branding.customDisclaimer.trim(), {
        size: 8.5,
        color: ctx.theme.textDark,
      });
    }
  }

  const pages = ctx.doc.getPages();
  const total = pages.length;
  pages.forEach((page, index) => {
    const { width } = page.getSize();
    page.drawLine({
      start: { x: ctx.marginX, y: perPageMetrics.ruleY },
      end: { x: width - ctx.marginX, y: perPageMetrics.ruleY },
      thickness: 0.5,
      color: ctx.theme.border,
    });
    let y = perPageMetrics.firstLineY;
    for (const line of perPageNoteLines) {
      if (line.length > 0) {
        page.drawText(line, {
          x: ctx.marginX,
          y,
          size: FOOTER_FONT_SIZE,
          font: ctx.fontRegular,
          color: ctx.theme.textMuted,
        });
      }
      y -= FOOTER_LINE_HEIGHT;
    }
    const pageLabel = `Page ${index + 1} of ${total}`;
    const labelWidth = ctx.fontRegular.widthOfTextAtSize(pageLabel, FOOTER_FONT_SIZE);
    page.drawText(pageLabel, {
      x: width - ctx.marginX - labelWidth,
      y: FOOTER_BOTTOM_PADDING,
      size: FOOTER_FONT_SIZE,
      font: ctx.fontRegular,
      color: ctx.theme.textMuted,
    });
  });
}

async function createPdfContext(
  title: string,
  subtitle: string,
  metadataTitle: string,
  generatedAt?: string,
  brandingInput?: ResolvedPdfBranding | BrandingResolutionInput | null,
  expectedFooterNote?: string
): Promise<PdfWriterContext> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const resolvedBranding = resolvePdfBranding(brandingInput);
  const doc = await PDFDocument.create();
  doc.setTitle(sanitizePdfText(metadataTitle, PROFORMA_SANITIZE_OPTIONS));
  doc.setAuthor(sanitizePdfText(resolvedBranding.displayName, PROFORMA_SANITIZE_OPTIONS));
  doc.setCreationDate(generatedAt ? new Date(generatedAt) : new Date());

  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const [pageWidth, pageHeight] = [595.28, 841.89];
  const marginX = 36;
  const page = doc.addPage([pageWidth, pageHeight]);

  const embeddedLogo = await embedBrandingLogoInPdf(doc, resolvedBranding, {
    maxWidth: 40,
    maxHeight: 40,
  });

  const tokens = resolveProformaThemeTokens(resolvedBranding);
  const theme: PdfTheme = {
    primary: rgb(tokens.primary.r, tokens.primary.g, tokens.primary.b),
    primaryDark: rgb(tokens.primaryDark.r, tokens.primaryDark.g, tokens.primaryDark.b),
    headerText: rgb(tokens.headerText.r, tokens.headerText.g, tokens.headerText.b),
    headerSubtext: rgb(
      tokens.headerSubtext.r,
      tokens.headerSubtext.g,
      tokens.headerSubtext.b
    ),
    surfaceLight: rgb(tokens.surfaceLight.r, tokens.surfaceLight.g, tokens.surfaceLight.b),
    border: rgb(tokens.border.r, tokens.border.g, tokens.border.b),
    textDark: rgb(tokens.textDark.r, tokens.textDark.g, tokens.textDark.b),
    textMuted: rgb(tokens.textMuted.r, tokens.textMuted.g, tokens.textMuted.b),
    warningBg: rgb(tokens.warningBg.r, tokens.warningBg.g, tokens.warningBg.b),
    warningText: rgb(tokens.warningText.r, tokens.warningText.g, tokens.warningText.b),
    successText: rgb(tokens.successText.r, tokens.successText.g, tokens.successText.b),
  };

  let minBottomY = DEFAULT_MIN_BOTTOM_Y;
  if (expectedFooterNote) {
    const combinedFooter = combineFooterDisclaimer(
      expectedFooterNote,
      resolvedBranding.customDisclaimer
    );
    const footerTextWidth = Math.max(120, pageWidth - marginX * 2 - FOOTER_PAGE_NUM_WIDTH);
    const expectedLines = wrapTextLines(
      combinedFooter,
      fontRegular,
      FOOTER_FONT_SIZE,
      footerTextWidth,
      undefined,
      PROFORMA_FOOTER_WRAP_OPTIONS
    );
    if (expectedLines.length <= MAX_INLINE_FOOTER_LINES) {
      minBottomY = computeFooterBandMetrics(expectedLines.length).minBottomY;
    }
  }

  const ctx: PdfWriterContext = {
    doc,
    page,
    fontRegular,
    fontBold,
    theme,
    branding: resolvedBranding,
    embeddedLogo,
    pageWidth,
    pageHeight,
    marginX,
    minBottomY,
    cursorY: pageHeight - 84,
    title,
    subtitle,
  };

  drawHeaderBanner(ctx);
  return ctx;
}

// =============================================================================
// 1. SITE ASSEMBLY STUDIO EXPORTS (CSV + PDF)
// =============================================================================

function getAssemblyBaselineLabel(asIsScenario: BulkScenario): string {
  return asIsScenario.zoningCode === 'BLENDED'
    ? 'Blended Multi-Zone Baseline'
    : 'Single-Zone Baseline';
}

function getAssemblyContiguityLabel(
  asIsScenario: BulkScenario,
  parcelCount: number,
): string {
  if (parcelCount <= 1) return 'Single Parcel';
  if (asIsScenario.isContiguous === false) return 'Non-Contiguous (Boundary Warning)';
  return 'Contiguous';
}

export function buildAssemblyCsv(payload: AssemblyExportPayload): string {
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const baselineLabel = getAssemblyBaselineLabel(payload.asIsScenario);
  const contiguityLabel = getAssemblyContiguityLabel(payload.asIsScenario, payload.parcels.length);

  const rows: CsvCellValue[][] = [
    ['Section', 'Metric / Erf', 'As-Is', 'Proposed', 'Delta / Details', 'Notes'],
    ['Summary', 'Generated At', generatedAt, '', '', 'CapeWise Site Assembly Studio'],
    ['Summary', 'Assembled Parcels Count', payload.parcels.length, '', '', ''],
    ['Summary', 'Combined Area (m2)', Math.round(payload.combinedAreaSqm), '', '', ''],
    ['Summary', 'Combined Perimeter (m)', Math.round(payload.combinedPerimeterMeters), '', '', ''],
    [
      'Summary',
      'Baseline Type',
      baselineLabel,
      '',
      payload.asIsScenario.blendedFar !== undefined
        ? `Blended FAR ${payload.asIsScenario.blendedFar}`
        : `FAR ${payload.asIsScenario.far}`,
      '',
    ],
    ['Summary', 'Contiguity Status', contiguityLabel, '', '', ''],
    [
      'Bulk Scenario',
      'Zoning Code',
      payload.asIsScenario.zoningCode,
      payload.proposedScenario.zoningCode,
      '',
      payload.proposedScenario.zoningName,
    ],
    [
      'Bulk Scenario',
      'Floor Factor (FAR)',
      payload.asIsScenario.far,
      payload.proposedScenario.far,
      Number((payload.proposedScenario.far - payload.asIsScenario.far).toFixed(2)),
      '',
    ],
    [
      'Bulk Scenario',
      'Max Height (m)',
      payload.asIsScenario.maxHeightMeters,
      payload.proposedScenario.maxHeightMeters,
      payload.proposedScenario.maxHeightMeters - payload.asIsScenario.maxHeightMeters,
      `${payload.proposedScenario.estimatedStoreys} storeys`,
    ],
    [
      'Bulk Scenario',
      'Max Coverage (%)',
      payload.asIsScenario.maxCoveragePercent,
      payload.proposedScenario.maxCoveragePercent,
      payload.proposedScenario.maxCoveragePercent - payload.asIsScenario.maxCoveragePercent,
      '',
    ],
    [
      'Bulk Scenario',
      'Permissible GLA (m2)',
      payload.asIsScenario.permissibleGlaSqm,
      payload.proposedScenario.permissibleGlaSqm,
      payload.comparison.glaDeltaSqm,
      `+${payload.comparison.glaPercentageLift}% lift`,
    ],
    [
      'Bulk Scenario',
      'Estimated Residential Units',
      payload.asIsScenario.estimatedResidentialUnits,
      payload.proposedScenario.estimatedResidentialUnits,
      payload.comparison.unitsDelta,
      '',
    ],
    [
      'Bulk Scenario',
      'Required Parking Bays',
      payload.asIsScenario.requiredParkingBays,
      payload.proposedScenario.requiredParkingBays,
      payload.comparison.parkingDeltaBays,
      '',
    ],
    [
      'Bulk Scenario',
      'Projected GDV (ZAR)',
      payload.asIsScenario.estimatedGdvZar,
      payload.proposedScenario.estimatedGdvZar,
      payload.comparison.gdvDeltaZar,
      '',
    ],
    [
      'Bulk Scenario',
      'Estimated Monthly Rates (ZAR)',
      payload.asIsScenario.monthlyRatesZar,
      payload.proposedScenario.monthlyRatesZar,
      payload.comparison.ratesDeltaZar,
      '',
    ],
    ['', '', '', '', '', ''],
    ['Parcels', 'Erf Number', 'Suburb', 'Current Zoning', 'Area (m2)', 'Municipal Valuation (ZAR)'],
  ];

  for (const parcel of payload.parcels) {
    rows.push([
      'Parcel',
      parcel.erfNumber,
      parcel.suburb,
      parcel.currentZoning,
      Math.round(parcel.areaSqm),
      parcel.currentValuationZar,
    ]);
  }

  if (payload.proformaSummary) {
    const proforma = payload.proformaSummary;
    const inputs = payload.proformaInputs;
    rows.push(['', '', '', '', '', '']);
    rows.push(['Proforma', 'Line Item', 'Amount (ZAR)', 'Rate / %', 'Basis', 'Notes']);
    rows.push([
      'Proforma',
      'Gross Development Value (GDV)',
      proforma.grossDevelopmentValueZar,
      inputs ? `${inputs.salesRatePerSqmZar} ZAR/m2` : '',
      `${proforma.permissibleGlaSqm} m2 GLA`,
      '',
    ]);
    rows.push([
      'Proforma',
      'Land Acquisition Cost',
      proforma.landAcquisitionCostZar,
      '',
      'User assumption / valuation sum',
      '',
    ]);
    rows.push([
      'Proforma',
      'Hard Construction Cost',
      proforma.hardConstructionCostZar,
      inputs ? `${inputs.hardConstructionCostPerSqmZar} ZAR/m2` : '',
      `${proforma.permissibleGlaSqm} m2 GLA`,
      '',
    ]);
    rows.push([
      'Proforma',
      'Professional Fees',
      proforma.professionalFeesZar,
      inputs ? `${inputs.professionalFeesPercent}%` : '',
      'Percentage of hard construction',
      '',
    ]);
    rows.push([
      'Proforma',
      'CoCT Development Charges',
      proforma.developmentChargesZar,
      '',
      'Bulk infrastructure levy estimate',
      '',
    ]);
    rows.push([
      'Proforma',
      'Contingency',
      proforma.contingencyZar,
      inputs ? `${inputs.contingencyPercent}%` : '',
      'Percentage of hard construction',
      '',
    ]);
    rows.push([
      'Proforma',
      'Total Development Cost',
      proforma.totalDevelopmentCostZar,
      '',
      'Land + Construction + Fees + DC + Contingency',
      '',
    ]);
    rows.push([
      'Proforma',
      'Net Development Profit',
      proforma.netDevelopmentProfitZar,
      '',
      'GDV minus Total Development Cost',
      '',
    ]);
    rows.push([
      'Proforma',
      'Profit on Cost (%)',
      '',
      `${proforma.profitOnCostPercent}%`,
      'Net Profit / Total Development Cost',
      '',
    ]);
    rows.push([
      'Proforma',
      'Profit on GDV (%)',
      '',
      `${proforma.profitOnGdvPercent}%`,
      'Net Profit / GDV',
      '',
    ]);
    rows.push([
      'Proforma',
      'Residual Land Value',
      proforma.residualLandValueZar,
      '',
      'GDV minus non-land costs & 20% target margin',
      '',
    ]);
    rows.push(['Proforma', 'Advisory Notice', PROFORMA_ESTIMATE_DISCLAIMER, '', '', '']);
  }

  if (payload.aiReport) {
    rows.push(['', '', '', '', '', '']);
    rows.push(['AI Audit', 'Feasibility Score', payload.aiReport.overallFeasibilityScore, payload.aiReport.recommendationRating, `${payload.aiReport.estimatedTimelineMonths} months`, payload.aiReport.isOfflineFallback ? 'CoCT Heuristic Model' : 'AI Statutory Review']);
    rows.push(['AI Audit', 'Summary Commentary', payload.aiReport.summaryCommentary, '', '', '']);
    for (const hurdle of payload.aiReport.statutoryHurdles) {
      rows.push([
        'AI Hurdle',
        hurdle.title,
        hurdle.severity,
        hurdle.byLawReference,
        hurdle.description,
        hurdle.mitigationStrategy,
      ]);
    }
  }

  rows.push(['', '', '', '', '', '']);
  rows.push(['Disclaimer', 'Statutory Advisory', DOSSIER_STATUTORY_DISCLAIMER, '', '', '']);

  return buildCsvDocument(rows);
}

export async function buildAssemblyPdf(payload: AssemblyExportPayload): Promise<Uint8Array> {
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const resolvedBranding = resolvePdfBranding(payload.branding);
  const brandUpper = resolvedBranding.isWhiteLabeled
    ? resolvedBranding.displayNameUpper
    : 'CAPEWISE';
  const brandTitle = resolvedBranding.isWhiteLabeled
    ? resolvedBranding.displayName
    : 'CapeWise';
  const ctx = await createPdfContext(
    `${brandUpper} SITE ASSEMBLY DOSSIER`,
    `${payload.parcels.length} Assembled Erven | ${formatNumPdf(Math.round(payload.combinedAreaSqm))} m2 Merged Extent | Generated ${formatDateSlug(generatedAt)}`,
    `${brandTitle} Site Assembly Dossier - ${payload.parcels.length} Parcels`,
    generatedAt,
    resolvedBranding,
    DOSSIER_STATUTORY_DISCLAIMER
  );

  const baselineLabel = getAssemblyBaselineLabel(payload.asIsScenario);
  const contiguityLabel = getAssemblyContiguityLabel(payload.asIsScenario, payload.parcels.length);

  drawSectionHeading(ctx, 'Executive Assembly Summary');
  drawKeyValuePairs(ctx, [
    ['Assembled Parcels', `${payload.parcels.length} Erven (${payload.parcels.map((p) => `Erf ${p.erfNumber}`).join(', ')})`],
    ['Combined Site Extent', `${formatNumPdf(Math.round(payload.combinedAreaSqm))} m2 (Perimeter ${formatNumPdf(Math.round(payload.combinedPerimeterMeters))} m)`],
    ['Baseline Type', `${baselineLabel} (${payload.asIsScenario.zoningCode}, FAR ${payload.asIsScenario.far.toFixed(2)}, Max ${payload.asIsScenario.maxHeightMeters}m)`],
    ['Contiguity Status', contiguityLabel],
    ['Proposed Target Zoning', `${payload.proposedScenario.zoningCode} (FAR ${payload.proposedScenario.far.toFixed(1)}, Max ${payload.proposedScenario.maxHeightMeters}m)`],
  ]);

  drawSectionHeading(ctx, 'As-Is vs Proposed Bulk Comparison');
  drawTable(
    ctx,
    ['Metric', 'As-Is Baseline', 'Proposed Scenario', 'Delta / Lift'],
    [160, 120, 125, 118],
    [
      [
        'Permissible GLA (m2)',
        `${formatNumPdf(payload.asIsScenario.permissibleGlaSqm)} m2`,
        `${formatNumPdf(payload.proposedScenario.permissibleGlaSqm)} m2`,
        `+${formatNumPdf(payload.comparison.glaDeltaSqm)} m2 (+${payload.comparison.glaPercentageLift}%)`,
      ],
      [
        'Residential Units',
        String(payload.asIsScenario.estimatedResidentialUnits),
        String(payload.proposedScenario.estimatedResidentialUnits),
        `${payload.comparison.unitsDelta >= 0 ? '+' : ''}${payload.comparison.unitsDelta} units`,
      ],
      [
        'Required Parking Bays',
        String(payload.asIsScenario.requiredParkingBays),
        String(payload.proposedScenario.requiredParkingBays),
        `${payload.comparison.parkingDeltaBays >= 0 ? '+' : ''}${payload.comparison.parkingDeltaBays} bays`,
      ],
      [
        'Projected GDV (ZAR)',
        formatZarPdf(payload.asIsScenario.estimatedGdvZar),
        formatZarPdf(payload.proposedScenario.estimatedGdvZar),
        `${payload.comparison.gdvDeltaZar >= 0 ? '+' : ''}${formatZarPdf(payload.comparison.gdvDeltaZar)}`,
      ],
      [
        'Est. Monthly Rates (ZAR)',
        formatZarPdf(payload.asIsScenario.monthlyRatesZar),
        formatZarPdf(payload.proposedScenario.monthlyRatesZar),
        `${payload.comparison.ratesDeltaZar >= 0 ? '+' : ''}${formatZarPdf(payload.comparison.ratesDeltaZar)}`,
      ],
    ]
  );

  drawSectionHeading(ctx, 'Assembled Cadastral Parcels');
  drawTable(
    ctx,
    ['Erf Number', 'Suburb', 'Zoning', 'Area (m2)', 'Municipal Valuation'],
    [90, 130, 75, 95, 133],
    payload.parcels.map((parcel) => [
      `Erf ${parcel.erfNumber}`,
      parcel.suburb || 'Cape Town',
      parcel.currentZoning,
      `${formatNumPdf(Math.round(parcel.areaSqm))} m2`,
      formatZarPdf(parcel.currentValuationZar),
    ])
  );

  if (payload.proformaSummary) {
    const proforma = payload.proformaSummary;
    const inputs = payload.proformaInputs;
    drawSectionHeading(ctx, 'Development Proforma Cost & Return Breakdown');
    drawTable(
      ctx,
      ['Proforma Line Item', 'Amount / Metric', 'Assumption / Basis'],
      [205, 138, 180],
      [
        [
          'Gross Development Value (GDV)',
          formatZarPdf(proforma.grossDevelopmentValueZar),
          inputs ? `${formatZarPdf(inputs.salesRatePerSqmZar)}/m2 x ${formatNumPdf(proforma.permissibleGlaSqm)} m2` : `${formatNumPdf(proforma.permissibleGlaSqm)} m2 GLA`,
        ],
        [
          'Land Acquisition Cost',
          formatZarPdf(proforma.landAcquisitionCostZar),
          'Configured land acquisition cost',
        ],
        [
          'Hard Construction Cost',
          formatZarPdf(proforma.hardConstructionCostZar),
          inputs ? `${formatZarPdf(inputs.hardConstructionCostPerSqmZar)}/m2` : 'Construction benchmark',
        ],
        [
          'Professional Fees',
          formatZarPdf(proforma.professionalFeesZar),
          inputs ? `${inputs.professionalFeesPercent}% of hard construction` : 'Professional fee allowance',
        ],
        [
          'CoCT Development Charges',
          formatZarPdf(proforma.developmentChargesZar),
          'Bulk infrastructure DC levy',
        ],
        [
          'Contingency',
          formatZarPdf(proforma.contingencyZar),
          inputs ? `${inputs.contingencyPercent}% of hard construction` : 'Construction contingency',
        ],
        [
          'Total Development Cost',
          formatZarPdf(proforma.totalDevelopmentCostZar),
          'All-in estimated development cost',
        ],
        [
          'Net Development Profit',
          formatZarPdf(proforma.netDevelopmentProfitZar),
          'GDV less Total Development Cost',
        ],
        [
          'Profit on Cost / Profit on GDV',
          `${proforma.profitOnCostPercent.toFixed(1)}% / ${proforma.profitOnGdvPercent.toFixed(1)}%`,
          'Return on cost & gross margin',
        ],
        [
          'Residual Land Value',
          formatZarPdf(proforma.residualLandValueZar),
          'After non-land costs & 20% target margin',
        ],
      ]
    );
    drawCalloutBox(ctx, 'PROFORMA ESTIMATE NOTICE', PROFORMA_ESTIMATE_DISCLAIMER);
  }

  if (payload.aiReport) {
    drawSectionHeading(ctx, 'AI Statutory Planning Feasibility Review');
    drawKeyValuePairs(ctx, [
      ['Feasibility Index', `${payload.aiReport.overallFeasibilityScore} / 100 (${payload.aiReport.recommendationRating.replace(/_/g, ' ')})`],
      ['Estimated Approval Timeline', `~${payload.aiReport.estimatedTimelineMonths} months`],
    ]);
    drawParagraph(ctx, payload.aiReport.summaryCommentary);

    if (payload.aiReport.recommendedMix.length > 0) {
      drawTable(
        ctx,
        ['Recommended Category', 'Allocation %', 'Allocated GLA (m2)'],
        [240, 120, 163],
        payload.aiReport.recommendedMix.map((mix) => [
          mix.category,
          `${mix.percentage}%`,
          `${formatNumPdf(mix.allocatedGlaSqm)} m2`,
        ])
      );
    }

    if (payload.aiReport.statutoryHurdles.length > 0) {
      drawTable(
        ctx,
        ['Statutory Hurdle', 'Severity', 'By-Law Reference', 'Mitigation'],
        [145, 58, 125, 195],
        payload.aiReport.statutoryHurdles.map((h) => [
          h.title,
          h.severity,
          h.byLawReference,
          h.mitigationStrategy,
        ])
      );
    }
  }

  drawCalloutBox(ctx, 'STATUTORY ADVISORY', DOSSIER_STATUTORY_DISCLAIMER);
  finalizeFooters(ctx, DOSSIER_STATUTORY_DISCLAIMER);
  return ctx.doc.save();
}

export function exportAssemblyCsv(payload: AssemblyExportPayload): string {
  const csv = buildAssemblyCsv(payload);
  const filename = `capewise-assembly-${formatDateSlug(payload.generatedAt)}.csv`;
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
  return filename;
}

export async function exportAssemblyPdf(payload: AssemblyExportPayload): Promise<string> {
  const resolvedBranding = resolvePdfBranding(payload.branding);
  const bytes = await buildAssemblyPdf({ ...payload, branding: resolvedBranding });
  const dateSlug = formatDateSlug(payload.generatedAt);
  const filename = buildBrandedFilename(
    resolvedBranding,
    `assembly-dossier-${dateSlug}.pdf`,
    {
      defaultFilename: `capewise-assembly-dossier-${dateSlug}.pdf`,
      lowercase: true,
    }
  );
  downloadBlob(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), filename);
  return filename;
}

// =============================================================================
// 2. COCT FY2026/27 RATES CALCULATOR EXPORTS (CSV + PDF)
// =============================================================================

export function buildRatesCsv(payload: RatesExportPayload): string {
  const { calculation } = payload;
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const annexure6Unverified =
    !payload.annexure6FixedVerified || calculation.utilitiesStatus !== 'VERIFIED';

  const rows: CsvCellValue[][] = [
    ['Section', 'Field', 'Value', 'Notes'],
    ['Summary', 'Generated At', generatedAt, 'City of Cape Town FY2026/27 Rates Calculator'],
    ['Summary', 'Erf Number', payload.erfNumber || 'Custom Valuation', payload.zoning || ''],
    ['Summary', 'Tax Year', calculation.taxYear, 'Post-SAPOA uniform tariff schedule (0% VAT)'],
    ['Summary', 'Rating Category', calculation.category, ''],
    ['Summary', 'Municipal Market Valuation (ZAR)', calculation.marketValueZar, ''],
    ['Summary', 'Statutory Exemption Applied (ZAR)', calculation.exemptValueZar, calculation.rebateCapExceeded ? 'Residential exemption cap (R 8,000,000) exceeded' : ''],
    ['Summary', 'Rateable Valuation Base (ZAR)', calculation.rateableValueZar, ''],
    ['Summary', 'Rate-in-Rand Factor', calculation.rateFactor, ''],
    ['Summary', 'Estimated Monthly Property Rates (ZAR)', calculation.monthlyRatesZar, 'VAT-exempt (0%)'],
    ['Summary', 'Estimated Annual Property Rates (ZAR)', calculation.annualRatesZar, 'VAT-exempt (0%)'],
    ['Utilities', 'Water Meter Diameter (mm)', payload.meterSizeMm, ''],
    ['Utilities', 'Include Fixed Utilities Schedule', payload.includeFixedUtilities, ''],
    ['Utilities', 'Annexure 6 Verification Status', calculation.utilitiesStatus, annexure6Unverified ? ANNEXURE6_UNVERIFIED_NOTICE : 'Verified Annexure 6 schedule included'],
    [
      'Utilities',
      'Total Fixed Utilities Incl. VAT (ZAR/mo)',
      annexure6Unverified ? '' : (calculation.totalFixedUtilitiesInclVatZar ?? ''),
      annexure6Unverified ? 'Excluded pending primary Annexure 6 PDF verification' : 'Includes 15% VAT',
    ],
  ];

  if (annexure6Unverified) {
    rows.push(['Notice', 'Annexure 6 Fixed Utilities Exclusion', ANNEXURE6_UNVERIFIED_NOTICE, '']);
  }

  for (const disclaimer of calculation.disclaimers) {
    rows.push(['Disclaimer', 'Statutory Note', disclaimer, '']);
  }

  if (payload.snapshots && payload.snapshots.length > 0) {
    rows.push(['', '', '', '']);
    rows.push(['Saved Snapshots', 'Saved At', 'Category / Meter', 'Valuation (ZAR) | Monthly Rates (ZAR) | Annual Rates (ZAR)']);
    for (const snap of payload.snapshots) {
      rows.push([
        'Snapshot',
        snap.savedAt,
        `${snap.category} (${snap.meterSizeMm}mm)`,
        `Valuation: ${snap.marketValueZar} | Monthly: ${snap.monthlyRatesZar} | Annual: ${snap.annualRatesZar}`,
      ]);
    }
  }

  return buildCsvDocument(rows);
}

export async function buildRatesPdf(payload: RatesExportPayload): Promise<Uint8Array> {
  const { calculation } = payload;
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const annexure6Unverified =
    !payload.annexure6FixedVerified || calculation.utilitiesStatus !== 'VERIFIED';

  const erfLabel = payload.erfNumber ? `Erf ${payload.erfNumber}` : 'Custom Valuation';
  const resolvedBranding = resolvePdfBranding(payload.branding);
  const brandUpper = resolvedBranding.isWhiteLabeled
    ? resolvedBranding.displayNameUpper
    : 'CAPEWISE';
  const brandTitle = resolvedBranding.isWhiteLabeled
    ? resolvedBranding.displayName
    : 'CapeWise';
  const ctx = await createPdfContext(
    `${brandUpper} MUNICIPAL RATES ESTIMATE (FY2026/27)`,
    `City of Cape Town Post-SAPOA Uniform Factors | ${erfLabel}${payload.zoning ? ` (${payload.zoning})` : ''} | Generated ${formatDateSlug(generatedAt)}`,
    `${brandTitle} CoCT FY2026/27 Rates Estimate - ${erfLabel}`,
    generatedAt,
    resolvedBranding,
    DOSSIER_STATUTORY_DISCLAIMER
  );

  drawSectionHeading(ctx, 'Property Rates Summary (0% VAT)');
  drawKeyValuePairs(ctx, [
    ['Parcel Context', `${erfLabel}${payload.zoning ? ` (${payload.zoning})` : ''}`],
    ['Rating Category', calculation.category.toUpperCase()],
    ['Municipal Market Valuation', formatZarPdf(calculation.marketValueZar)],
    ['Rate-in-Rand Factor', String(calculation.rateFactor)],
    ['Statutory Exemption Applied', formatZarPdf(calculation.exemptValueZar)],
    ['Rateable Valuation Base', formatZarPdf(calculation.rateableValueZar)],
    ['Estimated Monthly Rates', `${formatZarPdf(calculation.monthlyRatesZar)} / month`],
    ['Estimated Annual Rates', `${formatZarPdf(calculation.annualRatesZar)} / year`],
  ]);

  drawSectionHeading(ctx, 'Fixed Utilities & Annexure 6 Schedule');
  drawKeyValuePairs(ctx, [
    ['Water Meter Connection', `${payload.meterSizeMm}mm`],
    ['Annexure 6 Status', calculation.utilitiesStatus],
  ]);

  if (annexure6Unverified) {
    drawCalloutBox(ctx, 'ANNEXURE 6 FIXED UTILITIES EXCLUSION NOTICE', ANNEXURE6_UNVERIFIED_NOTICE);
  } else {
    drawParagraph(
      ctx,
      `Verified fixed utilities added: R ${(calculation.totalFixedUtilitiesInclVatZar ?? 0).toFixed(2)}/mo incl. 15% VAT.`
    );
  }

  if (payload.snapshots && payload.snapshots.length > 0) {
    drawSectionHeading(ctx, 'Saved Valuation Snapshots Comparison');
    drawTable(
      ctx,
      ['Saved At', 'Category', 'Valuation (ZAR)', 'Monthly Rates', 'Annual Rates'],
      [115, 95, 110, 100, 103],
      payload.snapshots.map((snap) => [
        snap.savedAt.slice(0, 16).replace('T', ' '),
        snap.category,
        formatZarPdf(snap.marketValueZar),
        formatZarPdf(snap.monthlyRatesZar),
        formatZarPdf(snap.annualRatesZar),
      ])
    );
  }

  drawSectionHeading(ctx, 'Statutory Disclaimers');
  for (const line of calculation.disclaimers) {
    drawParagraph(ctx, `- ${line}`, { size: 8 });
  }

  finalizeFooters(ctx, DOSSIER_STATUTORY_DISCLAIMER);
  return ctx.doc.save();
}

export function exportRatesCsv(payload: RatesExportPayload): string {
  const csv = buildRatesCsv(payload);
  const erfSlug = sanitizeFilenameSegment(payload.erfNumber);
  const filename = `capewise-rates-fy2026-27-${erfSlug}-${formatDateSlug(payload.generatedAt)}.csv`;
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
  return filename;
}

export async function exportRatesPdf(payload: RatesExportPayload): Promise<string> {
  const resolvedBranding = resolvePdfBranding(payload.branding);
  const bytes = await buildRatesPdf({ ...payload, branding: resolvedBranding });
  const erfSlug = sanitizeFilenameSegment(payload.erfNumber);
  const dateSlug = formatDateSlug(payload.generatedAt);
  const filename = buildBrandedFilename(
    resolvedBranding,
    `rates-fy2026-27-${erfSlug}-${dateSlug}.pdf`,
    {
      defaultFilename: `capewise-rates-fy2026-27-${erfSlug}-${dateSlug}.pdf`,
      lowercase: true,
    }
  );
  downloadBlob(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), filename);
  return filename;
}

// =============================================================================
// 3. SARS SECTION 13QUAT UDZ TAX SIMULATOR EXPORTS (CSV + PDF)
// =============================================================================

export function buildUdzCsv(payload: UdzExportPayload): string {
  const { amortization, eligibility } = payload;
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const provenanceNote = eligibility?.provenanceNote || UDZ_DEFAULT_PROVENANCE_NOTE;
  const eligibilityStatus = eligibility
    ? eligibility.isEligible
      ? `Eligible (${eligibility.zoneName ?? 'UDZ Node'})`
      : `Outside UDZ Boundary (Nearest: ${eligibility.nearestZoneName}, ${(eligibility.distanceMeters / 1000).toFixed(1)} km)`
    : 'Not evaluated (no parcel coordinates supplied)';

  const rows: CsvCellValue[][] = [
    ['Section', 'Field / Period', 'Value / Allowance %', 'Write-Off (ZAR)', 'Cash Tax Savings (ZAR)', 'Cumulative Savings (ZAR)', 'NPV Present Value (ZAR)'],
    ['Summary', 'Generated At', generatedAt, '', '', '', ''],
    ['Summary', 'Parcel Context', payload.erfNumber ? `Erf ${payload.erfNumber} (${payload.suburb || 'Cape Town'})` : 'Custom Simulation', '', '', '', ''],
    ['Summary', 'Spatial UDZ Eligibility', eligibilityStatus, '', '', '', ''],
    ['Summary', 'Spatial Provenance Note', provenanceNote, '', '', '', ''],
    ['Summary', 'Project Classification', formatProjectTypeLabel(amortization.projectType), '', '', '', ''],
    ['Summary', 'Acquisition Structure', formatAcquisitionModeLabel(amortization.acquisitionMode), '', '', '', ''],
    ['Summary', 'Raw Expenditure (ZAR)', amortization.rawExpenditureZar, '', '', '', ''],
    ['Summary', 'Qualifying Capex (ZAR)', amortization.totalQualifyingCapexZar, `${amortization.deemedQualifyingPercent}% deemed`, '', '', ''],
    ['Summary', 'Marginal Tax Rate (%)', amortization.marginalTaxRatePercent, '', '', '', ''],
    ['Summary', 'Discount Rate (%)', amortization.discountRatePercent, '', '', '', ''],
    ['Summary', 'Total Tax Savings (ZAR)', amortization.totalTaxSavingsZar, '', '', '', ''],
    ['Summary', 'NPV of Tax Savings (ZAR)', amortization.npvTaxSavingsZar, '', '', '', ''],
    ['Warning', 'Section 13quat(1) Land Exclusion', UDZ_LAND_EXCLUSION_WARNING, '', '', '', ''],
    ['', '', '', '', '', '', ''],
    ['Schedule', 'Year', 'Allowance %', 'Tax Write-Off (ZAR)', 'Cash Tax Savings (ZAR)', 'Cumulative Savings (ZAR)', 'NPV Present Value (ZAR)'],
  ];

  for (const row of amortization.annualSchedule) {
    rows.push([
      'Annual Schedule',
      `Year ${row.year}`,
      row.ratePercent,
      row.writeOffZar,
      row.taxSavingsZar,
      row.cumulativeTaxSavingsZar,
      row.discountedSavingsZar,
    ]);
  }

  if (payload.pinnedScenarios && payload.pinnedScenarios.length > 0) {
    rows.push(['', '', '', '', '', '', '']);
    rows.push(['Scenario Comparison', 'Scenario', 'Project Type', 'Qualifying Capex (ZAR)', 'Year 1 Shelter (ZAR)', 'Total Tax Savings (ZAR)', 'NPV Tax Savings (ZAR)']);
    for (const pin of payload.pinnedScenarios) {
      rows.push([
        'Pinned Scenario',
        pin.label,
        formatProjectTypeLabel(pin.projectType),
        pin.totalQualifyingCapexZar,
        pin.year1TaxShelterZar,
        pin.totalTaxSavingsZar,
        pin.npvTaxSavingsZar,
      ]);
    }
  }

  rows.push(['', '', '', '', '', '', '']);
  rows.push(['Disclaimer', 'Statutory Reference', amortization.statutoryReference, amortization.disclaimer, '', '', '']);

  return buildCsvDocument(rows);
}

export async function buildUdzPdf(payload: UdzExportPayload): Promise<Uint8Array> {
  const { amortization, eligibility } = payload;
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const parcelLabel = payload.erfNumber
    ? `Erf ${payload.erfNumber} (${payload.suburb || 'Cape Town'})`
    : 'Custom UDZ Simulation';
  const provenanceNote = eligibility?.provenanceNote || UDZ_DEFAULT_PROVENANCE_NOTE;
  const eligibilitySummary = eligibility
    ? eligibility.isEligible
      ? `Eligible - ${eligibility.zoneName ?? 'CoCT UDZ Node'}`
      : `Outside UDZ - Nearest: ${eligibility.nearestZoneName} (${(eligibility.distanceMeters / 1000).toFixed(1)} km)`
    : 'Not evaluated (no parcel coordinates provided)';

  const resolvedBranding = resolvePdfBranding(payload.branding);
  const brandUpper = resolvedBranding.isWhiteLabeled
    ? resolvedBranding.displayNameUpper
    : 'CAPEWISE';
  const brandTitle = resolvedBranding.isWhiteLabeled
    ? resolvedBranding.displayName
    : 'CapeWise';
  const footerNote = `${amortization.statutoryReference} | ${DOSSIER_STATUTORY_DISCLAIMER}`;
  const ctx = await createPdfContext(
    `${brandUpper} SARS SECTION 13QUAT UDZ TAX REPORT`,
    `${parcelLabel} | ${formatProjectTypeLabel(amortization.projectType)} | Generated ${formatDateSlug(generatedAt)}`,
    `${brandTitle} UDZ Section 13quat Tax Report - ${parcelLabel}`,
    generatedAt,
    resolvedBranding,
    footerNote
  );

  drawSectionHeading(ctx, 'Spatial Eligibility & Model Assumptions');
  drawKeyValuePairs(ctx, [
    ['Parcel Context', parcelLabel],
    ['Spatial Eligibility Status', eligibilitySummary],
    ['Project Classification', formatProjectTypeLabel(amortization.projectType)],
    ['Acquisition Structure', formatAcquisitionModeLabel(amortization.acquisitionMode)],
    ['Qualifying Capex', `${formatZarPdf(amortization.totalQualifyingCapexZar)} (${amortization.deemedQualifyingPercent}% of ${formatZarPdf(amortization.rawExpenditureZar)})`],
    ['Tax / Discount Rates', `${amortization.marginalTaxRatePercent}% Marginal Tax | ${amortization.discountRatePercent}% NPV Discount`],
    ['Year 1 Tax Shelter', formatZarPdf(amortization.annualSchedule[0]?.taxSavingsZar ?? 0)],
    ['Total Savings / NPV', `${formatZarPdf(amortization.totalTaxSavingsZar)} Total | ${formatZarPdf(amortization.npvTaxSavingsZar)} NPV`],
  ]);

  drawParagraph(ctx, `Spatial Provenance (${eligibility?.boundaryQuality ?? 'indicative-approximate'}): ${provenanceNote}`, {
    size: 7.8,
    color: ctx.theme.textMuted,
  });

  drawCalloutBox(ctx, 'STATUTORY LAND COST EXCLUSION (SECTION 13QUAT(1))', UDZ_LAND_EXCLUSION_WARNING);

  drawSectionHeading(
    ctx,
    `Annual Depreciation Amortization Schedule (${amortization.annualSchedule.length} Years)`
  );
  drawTable(
    ctx,
    ['Period', 'Rate %', 'Tax Write-Off', 'Cash Tax Savings', 'Cumulative Savings', 'NPV Present Value'],
    [56, 48, 102, 106, 108, 103],
    amortization.annualSchedule.map((row) => [
      `Year ${row.year}`,
      `${row.ratePercent}%`,
      formatZarPdf(row.writeOffZar),
      formatZarPdf(row.taxSavingsZar),
      formatZarPdf(row.cumulativeTaxSavingsZar),
      formatZarPdf(row.discountedSavingsZar),
    ])
  );

  if (payload.pinnedScenarios && payload.pinnedScenarios.length > 0) {
    drawSectionHeading(ctx, 'Pinned Scenario Comparison');
    drawTable(
      ctx,
      ['Scenario', 'Qualifying Capex', 'Year 1 Shelter', 'Total Savings', 'NPV Savings'],
      [143, 95, 95, 95, 95],
      payload.pinnedScenarios.map((pin) => [
        pin.label,
        formatZarPdf(pin.totalQualifyingCapexZar),
        formatZarPdf(pin.year1TaxShelterZar),
        formatZarPdf(pin.totalTaxSavingsZar),
        formatZarPdf(pin.npvTaxSavingsZar),
      ])
    );
  }

  drawSectionHeading(ctx, 'Statutory Reference & Disclaimer');
  drawParagraph(ctx, `${amortization.statutoryReference}. ${amortization.disclaimer}`, { size: 8 });

  finalizeFooters(ctx, footerNote);
  return ctx.doc.save();
}

export function exportUdzCsv(payload: UdzExportPayload): string {
  const csv = buildUdzCsv(payload);
  const erfSlug = sanitizeFilenameSegment(payload.erfNumber);
  const filename = `capewise-udz-13quat-${erfSlug}-${formatDateSlug(payload.generatedAt)}.csv`;
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
  return filename;
}

export async function exportUdzPdf(payload: UdzExportPayload): Promise<string> {
  const resolvedBranding = resolvePdfBranding(payload.branding);
  const bytes = await buildUdzPdf({ ...payload, branding: resolvedBranding });
  const erfSlug = sanitizeFilenameSegment(payload.erfNumber);
  const dateSlug = formatDateSlug(payload.generatedAt);
  const filename = buildBrandedFilename(
    resolvedBranding,
    `udz-13quat-${erfSlug}-${dateSlug}.pdf`,
    {
      defaultFilename: `capewise-udz-13quat-${erfSlug}-${dateSlug}.pdf`,
      lowercase: true,
    }
  );
  downloadBlob(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), filename);
  return filename;
}
