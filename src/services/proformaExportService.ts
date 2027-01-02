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
 *   - buildSecondDwellingPdf, exportSecondDwellingPdf
 *   - buildStrScreenerPdf, exportStrScreenerPdf
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamically imported inside async PDF builders only)
 *   - @/services/pdf/pdfTextLayout (sanitizePdfText, wrapTextLines)
 *   - @/services/dossierStatutoryConstants (DOSSIER_STATUTORY_DISCLAIMER)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/utils/formatters (formatZar, formatNumberZa)
 *   - @/types/siteAssembly, @/types/tax, @/services/SpatialComputationService
 *   - @/services/planning/DevelopmentRightsService (type-only)
 *   - @/services/permitwise/strComplianceScreener (type-only)
 *
 * DATA FLOW:
 *   Input:
 *     Typed studio calculation payloads (assembly scenarios, CoCT rates
 *     results + snapshots, UDZ amortization schedules + pinned scenarios,
 *     Second-Dwelling screener evaluations, STR compliance & rates shock)
 *   Output:
 *     RFC 4180 CSV strings, pdf-lib Uint8Array PDF documents, and browser
 *     Blob downloads via downloadBlob()
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added lazy pdf-lib summary PDF exports for the public
 *     Second-Dwelling Screener and STR Compliance & Rates Shock Screener.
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

import type { PDFDocument, PDFFont, PDFPage, RGB } from 'pdf-lib';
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
import type { DevelopmentRightsResult } from '@/services/planning/DevelopmentRightsService';
import type {
  StrComplianceResult,
  StrRatesShockResult,
} from '@/services/permitwise/strComplianceScreener';
import type { PbsaComplianceEvaluation } from '@/services/permitwise/PbsaComplianceService';
import type { PbsaYieldResult } from '@/services/pbsaYieldService';
import type { PublicCampusWalkBandSummary } from '@/types/accessibilityScorecard';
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
}

export interface SecondDwellingPdfPayload {
  zoningCode: string;
  erfAreaSqm: number;
  existingGfaSqm?: number | null;
  parkingZone: 'Standard' | 'PT1' | 'PT2';
  erfNumber?: string | null;
  suburb?: string | null;
  sg26?: string | null;
  evaluation: DevelopmentRightsResult | null;
  isEligibleSingleResidential: boolean;
  engineeringSectors: ReadonlyArray<{ label: string; detail: string }>;
  generatedAt?: string;
}

export interface StrScreenerPdfPayload {
  compliance: StrComplianceResult;
  ratesShock: StrRatesShockResult;
  erfNumber?: string | null;
  suburb?: string | null;
  extentM2?: number | null;
  generatedAt?: string;
}

export interface PbsaScreenerPdfPayload {
  compliance: PbsaComplianceEvaluation;
  yieldResult: PbsaYieldResult;
  erfNumber?: string | null;
  suburb?: string | null;
  sg26?: string | null;
  extentM2?: number | null;
  valuationZar?: number | null;
  parkingZone: 'Standard' | 'PT1' | 'PT2';
  requestedUse: 'Auto' | 'Boarding house' | 'Institution';
  campusesWithin15Min?: readonly PublicCampusWalkBandSummary[];
  campusCatchmentStatus?: 'available' | 'unavailable' | 'timeout' | 'not_queried';
  campusCatchmentUnavailableReason?: string | null;
  popiaNotice?: string;
  generatedAt?: string;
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
  surfaceLight: RGB;
  border: RGB;
  textDark: RGB;
  textMuted: RGB;
  warningBg: RGB;
  warningText: RGB;
  successText: RGB;
}

interface PdfWriterContext {
  doc: PDFDocument;
  page: PDFPage;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  theme: PdfTheme;
  pageWidth: number;
  pageHeight: number;
  marginX: number;
  cursorY: number;
  title: string;
  subtitle: string;
}

function drawHeaderBanner(ctx: PdfWriterContext): void {
  const { page, pageWidth, pageHeight, marginX, fontBold, fontRegular, theme } = ctx;
  const bannerHeight = 64;
  page.drawRectangle({
    x: 0,
    y: pageHeight - bannerHeight,
    width: pageWidth,
    height: bannerHeight,
    color: theme.primary,
  });

  page.drawText(sanitizePdfText(ctx.title, PROFORMA_SANITIZE_OPTIONS), {
    x: marginX,
    y: pageHeight - 28,
    size: 14,
    font: fontBold,
    color: theme.surfaceLight,
  });

  page.drawText(sanitizePdfText(ctx.subtitle, PROFORMA_SANITIZE_OPTIONS), {
    x: marginX,
    y: pageHeight - 46,
    size: 8.5,
    font: fontRegular,
    color: theme.surfaceLight,
  });

  ctx.cursorY = pageHeight - bannerHeight - 20;
}

function ensureSpace(ctx: PdfWriterContext, neededHeight: number): void {
  const minBottomY = 62;
  if (ctx.cursorY - neededHeight >= minBottomY) {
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

  for (let i = 0; i < pairs.length; i += 2) {
    ensureSpace(ctx, 26);
    const left = pairs[i];
    const right = pairs[i + 1];

    ctx.page.drawText(sanitizePdfText(left[0], PROFORMA_SANITIZE_OPTIONS), {
      x: ctx.marginX,
      y: ctx.cursorY,
      size: 7.5,
      font: ctx.fontRegular,
      color: ctx.theme.textMuted,
    });
    ctx.page.drawText(sanitizePdfText(left[1], PROFORMA_SANITIZE_OPTIONS), {
      x: ctx.marginX,
      y: ctx.cursorY - 11,
      size: 9,
      font: ctx.fontBold,
      color: ctx.theme.textDark,
    });

    if (right) {
      ctx.page.drawText(sanitizePdfText(right[0], PROFORMA_SANITIZE_OPTIONS), {
        x: ctx.marginX + colWidth,
        y: ctx.cursorY,
        size: 7.5,
        font: ctx.fontRegular,
        color: ctx.theme.textMuted,
      });
      ctx.page.drawText(sanitizePdfText(right[1], PROFORMA_SANITIZE_OPTIONS), {
        x: ctx.marginX + colWidth,
        y: ctx.cursorY - 11,
        size: 9,
        font: ctx.fontBold,
        color: ctx.theme.textDark,
      });
    }

    ctx.cursorY -= 26;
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
  const lines = wrapTextLines(text, font, size, maxWidth, undefined, PROFORMA_WRAP_OPTIONS);
  const lineHeight = size + 3.5;

  for (const line of lines) {
    ensureSpace(ctx, lineHeight + 2);
    ctx.page.drawText(line, {
      x: ctx.marginX,
      y: ctx.cursorY,
      size,
      font,
      color,
    });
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
  const lines = wrapTextLines(body, ctx.fontRegular, 8, maxWidth, undefined, PROFORMA_WRAP_OPTIONS);
  const boxHeight = 20 + lines.length * 11 + 8;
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
  ctx.page.drawText(sanitizePdfText(heading, PROFORMA_SANITIZE_OPTIONS), {
    x: ctx.marginX + 8,
    y: textY,
    size: 8.5,
    font: ctx.fontBold,
    color: ctx.theme.warningText,
  });
  textY -= 12;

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
  const rowHeight = 16;
  const drawHeaderRow = () => {
    ensureSpace(ctx, rowHeight * 2);
    ctx.page.drawRectangle({
      x: ctx.marginX,
      y: ctx.cursorY - 12,
      width: ctx.pageWidth - ctx.marginX * 2,
      height: rowHeight,
      color: ctx.theme.surfaceLight,
    });
    let x = ctx.marginX + 4;
    headers.forEach((header, idx) => {
      ctx.page.drawText(sanitizePdfText(header, PROFORMA_SANITIZE_OPTIONS), {
        x,
        y: ctx.cursorY - 7,
        size: 7.5,
        font: ctx.fontBold,
        color: ctx.theme.primaryDark,
      });
      x += colWidths[idx];
    });
    ctx.cursorY -= rowHeight + 2;
  };

  drawHeaderRow();

  for (const row of rows) {
    if (ctx.cursorY - rowHeight < 62) {
      ctx.page = ctx.doc.addPage([ctx.pageWidth, ctx.pageHeight]);
      drawHeaderBanner(ctx);
      drawHeaderRow();
    }

    let x = ctx.marginX + 4;
    row.forEach((cell, idx) => {
      const safeCell = sanitizePdfText(cell, PROFORMA_SANITIZE_OPTIONS);
      const maxChars = Math.max(8, Math.floor((colWidths[idx] - 6) / 4.2));
      const truncated =
        safeCell.length > maxChars ? `${safeCell.slice(0, maxChars - 3)}...` : safeCell;
      ctx.page.drawText(truncated, {
        x,
        y: ctx.cursorY - 6,
        size: 7.5,
        font: ctx.fontRegular,
        color: ctx.theme.textDark,
      });
      x += colWidths[idx];
    });

    ctx.page.drawLine({
      start: { x: ctx.marginX, y: ctx.cursorY - 11 },
      end: { x: ctx.pageWidth - ctx.marginX, y: ctx.cursorY - 11 },
      thickness: 0.35,
      color: ctx.theme.border,
    });
    ctx.cursorY -= rowHeight;
  }

  ctx.cursorY -= 8;
}

function finalizeFooters(ctx: PdfWriterContext, footerNote: string): void {
  const pages = ctx.doc.getPages();
  const total = pages.length;
  pages.forEach((page, index) => {
    const { width } = page.getSize();
    page.drawLine({
      start: { x: ctx.marginX, y: 46 },
      end: { x: width - ctx.marginX, y: 46 },
      thickness: 0.5,
      color: ctx.theme.border,
    });
    const noteLines = wrapTextLines(
      footerNote,
      ctx.fontRegular,
      6.2,
      width - ctx.marginX * 2 - 60,
      undefined,
      PROFORMA_WRAP_OPTIONS
    );
    let y = 37;
    for (const line of noteLines.slice(0, 3)) {
      page.drawText(line, {
        x: ctx.marginX,
        y,
        size: 6.2,
        font: ctx.fontRegular,
        color: ctx.theme.textMuted,
      });
      y -= 8;
    }
    page.drawText(`Page ${index + 1} of ${total}`, {
      x: width - ctx.marginX - 48,
      y: 22,
      size: 7,
      font: ctx.fontRegular,
      color: ctx.theme.textMuted,
    });
  });
}

async function createPdfContext(
  title: string,
  subtitle: string,
  metadataTitle: string,
  generatedAt?: string
): Promise<PdfWriterContext> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(sanitizePdfText(metadataTitle, PROFORMA_SANITIZE_OPTIONS));
  doc.setAuthor('CapeWise Urban Property Intelligence');
  doc.setCreationDate(generatedAt ? new Date(generatedAt) : new Date());

  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const [pageWidth, pageHeight] = [595.28, 841.89];
  const page = doc.addPage([pageWidth, pageHeight]);

  const theme: PdfTheme = {
    primary: rgb(0.05, 0.60, 0.85),
    primaryDark: rgb(0.03, 0.40, 0.60),
    surfaceLight: rgb(0.96, 0.97, 0.98),
    border: rgb(0.84, 0.87, 0.91),
    textDark: rgb(0.10, 0.14, 0.18),
    textMuted: rgb(0.40, 0.45, 0.52),
    warningBg: rgb(0.99, 0.96, 0.88),
    warningText: rgb(0.68, 0.42, 0.05),
    successText: rgb(0.08, 0.55, 0.34),
  };

  const ctx: PdfWriterContext = {
    doc,
    page,
    fontRegular,
    fontBold,
    theme,
    pageWidth,
    pageHeight,
    marginX: 36,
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
      'Excl. VAT',
      'FY 2025/26 CoCT MPBL Item 139 six-service advisory estimate (net demand lift)',
      'Advisory estimate only; formally assessed by CoCT civil engineers',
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
    const isUnverifiedOffline =
      Boolean(payload.aiReport.isOfflineFallback) || payload.aiReport.overallFeasibilityScore === null;
    rows.push(['', '', '', '', '', '']);
    if (isUnverifiedOffline) {
      rows.push([
        'AI Audit',
        'AI Statutory Review Status',
        'UNVERIFIED',
        'AI Unavailable (Offline)',
        'Unverified',
        'AI review unavailable; deterministic CoCT DMS 2015 & FY 2025/26 MPBL Item 139 facts only — no fabricated scores or engineering approvals',
      ]);
      rows.push([
        'AI Audit',
        'Water & Sewer Capacity',
        payload.aiReport.infrastructureImpact.waterSewerCapacity,
        '',
        '',
        'Manual verification required',
      ]);
      rows.push([
        'AI Audit',
        'Electrical Grid Supply',
        payload.aiReport.infrastructureImpact.electricalGridSupply,
        '',
        '',
        'Manual verification required',
      ]);
      rows.push([
        'AI Audit',
        'Traffic & Access Score',
        payload.aiReport.infrastructureImpact.trafficAndAccessScore ?? 'Unverified',
        '',
        '',
        'Manual verification required',
      ]);
    } else {
      rows.push([
        'AI Audit',
        'Feasibility Score',
        payload.aiReport.overallFeasibilityScore,
        payload.aiReport.recommendationRating,
        payload.aiReport.estimatedTimelineMonths !== null
          ? `${payload.aiReport.estimatedTimelineMonths} months`
          : 'Unverified',
        'AI Statutory Review',
      ]);
    }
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
  const ctx = await createPdfContext(
    'CAPEWISE SITE ASSEMBLY DOSSIER',
    `${payload.parcels.length} Assembled Erven | ${formatNumPdf(Math.round(payload.combinedAreaSqm))} m2 Merged Extent | Generated ${formatDateSlug(generatedAt)}`,
    `CapeWise Site Assembly Dossier - ${payload.parcels.length} Parcels`,
    generatedAt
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
          'FY 2025/26 MPBL Item 139 advisory estimate (excl. VAT)',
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
    const isUnverifiedOffline =
      Boolean(payload.aiReport.isOfflineFallback) || payload.aiReport.overallFeasibilityScore === null;
    drawSectionHeading(ctx, 'AI Statutory Planning Feasibility Review');

    if (isUnverifiedOffline) {
      drawCalloutBox(
        ctx,
        'AI REVIEW UNAVAILABLE - UNVERIFIED',
        'AI statutory feasibility review was unavailable when this dossier was generated. No numeric feasibility score, traffic score, space allocation, or engineering capacity approval has been fabricated. Only deterministic CoCT DMS 2015 envelope parameters and advisory FY 2025/26 MPBL Item 139 Development Charges are shown.',
      );
      drawKeyValuePairs(ctx, [
        ['Feasibility Index', 'Unverified (AI Unavailable)'],
        ['Estimated Approval Timeline', 'Unverified - manual planning review required'],
        ['Water & Sewer Capacity', payload.aiReport.infrastructureImpact.waterSewerCapacity],
        ['Electrical Grid Supply', payload.aiReport.infrastructureImpact.electricalGridSupply],
        [
          'Traffic & Access Score',
          payload.aiReport.infrastructureImpact.trafficAndAccessScore !== null
            ? `${payload.aiReport.infrastructureImpact.trafficAndAccessScore} / 100`
            : 'Unverified',
        ],
      ]);
    } else {
      drawKeyValuePairs(ctx, [
        [
          'Feasibility Index',
          `${payload.aiReport.overallFeasibilityScore} / 100 (${payload.aiReport.recommendationRating.replace(/_/g, ' ')})`,
        ],
        [
          'Estimated Approval Timeline',
          payload.aiReport.estimatedTimelineMonths !== null
            ? `~${payload.aiReport.estimatedTimelineMonths} months`
            : 'Unverified',
        ],
      ]);
    }

    drawParagraph(ctx, payload.aiReport.summaryCommentary);

    if (!isUnverifiedOffline && payload.aiReport.recommendedMix.length > 0) {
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
  const bytes = await buildAssemblyPdf(payload);
  const filename = `capewise-assembly-dossier-${formatDateSlug(payload.generatedAt)}.pdf`;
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
  const ctx = await createPdfContext(
    'CAPEWISE MUNICIPAL RATES ESTIMATE (FY2026/27)',
    `City of Cape Town Post-SAPOA Uniform Factors | ${erfLabel}${payload.zoning ? ` (${payload.zoning})` : ''} | Generated ${formatDateSlug(generatedAt)}`,
    `CapeWise CoCT FY2026/27 Rates Estimate - ${erfLabel}`,
    generatedAt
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
  const bytes = await buildRatesPdf(payload);
  const erfSlug = sanitizeFilenameSegment(payload.erfNumber);
  const filename = `capewise-rates-fy2026-27-${erfSlug}-${formatDateSlug(payload.generatedAt)}.pdf`;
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

  const ctx = await createPdfContext(
    'CAPEWISE SARS SECTION 13QUAT UDZ TAX REPORT',
    `${parcelLabel} | ${formatProjectTypeLabel(amortization.projectType)} | Generated ${formatDateSlug(generatedAt)}`,
    `CapeWise UDZ Section 13quat Tax Report - ${parcelLabel}`,
    generatedAt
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

  finalizeFooters(ctx, `${amortization.statutoryReference} | ${DOSSIER_STATUTORY_DISCLAIMER}`);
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
  const bytes = await buildUdzPdf(payload);
  const erfSlug = sanitizeFilenameSegment(payload.erfNumber);
  const filename = `capewise-udz-13quat-${erfSlug}-${formatDateSlug(payload.generatedAt)}.pdf`;
  downloadBlob(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), filename);
  return filename;
}

// =============================================================================
// 4. SECOND-DWELLING SCREENER SUMMARY PDF EXPORT (MPBL SECTION 35)
// =============================================================================

export async function buildSecondDwellingPdf(
  payload: SecondDwellingPdfPayload
): Promise<Uint8Array> {
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const parcelLabel = payload.erfNumber
    ? `Erf ${payload.erfNumber}${payload.suburb ? ` (${payload.suburb})` : ''}`
    : payload.sg26
      ? `SG26 ${payload.sg26}`
      : 'Manual Screening';
  const zoningDisplay = payload.zoningCode.trim()
    ? payload.zoningCode.trim().toUpperCase()
    : 'Unzoned / Missing';

  const ctx = await createPdfContext(
    'CAPEWISE SECOND-DWELLING SCREENER SUMMARY',
    `CoCT DMS 2015 / MPBL Section 35 | ${parcelLabel} | Generated ${formatDateSlug(generatedAt)}`,
    `CapeWise Second-Dwelling Screener Summary - ${parcelLabel}`,
    generatedAt
  );

  drawSectionHeading(ctx, 'Parcel & Screening Inputs');
  const inputPairs: Array<[string, string]> = [
    ['Parcel Context', parcelLabel],
    ['DMS 2015 Zoning Code', zoningDisplay],
    ['Erf Area', `${formatNumPdf(payload.erfAreaSqm)} m2`],
    [
      'Existing Main Dwelling GFA',
      payload.existingGfaSqm && payload.existingGfaSqm > 0
        ? `${formatNumPdf(payload.existingGfaSqm)} m2`
        : 'Not specified (120 m2 statutory ceiling)',
    ],
    ['Public Transport Parking Zone', payload.parkingZone],
  ];
  if (payload.sg26) {
    inputPairs.push(['SG26 Parcel Code', payload.sg26]);
  }
  drawKeyValuePairs(ctx, inputPairs);

  if (payload.isEligibleSingleResidential && payload.evaluation?.secondaryDwelling) {
    const { evaluation } = payload;
    const secondary = evaluation.secondaryDwelling;
    drawSectionHeading(ctx, 'Indicative Second-Dwelling Envelope');
    drawKeyValuePairs(ctx, [
      ['Eligibility Status', `Eligible (${secondary.policyReference})`],
      [
        'Right Classification',
        evaluation.zoningCode === 'SR2'
          ? 'Primary Right (Item 26(a))'
          : 'Additional Use Right (Item 21(b) / MPBL Section 35)',
      ],
      ['Max Second-Dwelling Floor Space', `${formatNumPdf(secondary.maxFootprintSqm)} m2`],
      [
        'Site Coverage Ceiling',
        `${evaluation.coveragePct}% (max ${formatNumPdf(evaluation.maxCoverageSqm)} m2 combined)`,
      ],
      [
        'Height Limits',
        `${secondary.maxHeightWallPlateM.toFixed(1)}m wall plate / ${secondary.maxHeightRoofM.toFixed(1)}m top of roof`,
      ],
      [
        'Parking Requirement',
        `${evaluation.parkingStandard.secondaryDwellingBays} additional bay(s) (${evaluation.parkingStandard.totalBaysRequired} total)`,
      ],
    ]);

    drawSectionHeading(ctx, 'Statutory Building Line Setbacks (5-Tier Erf Band)');
    drawKeyValuePairs(ctx, [
      ['Street Boundary Setback', `${evaluation.setbacks.streetSetbackM.toFixed(1)}m`],
      ['Common Boundary Setback', `${evaluation.setbacks.commonSetbackM.toFixed(1)}m`],
      ['Rear Boundary Setback', `${evaluation.setbacks.rearSetbackM.toFixed(1)}m`],
    ]);

    if (secondary.conditions.length > 0) {
      drawSectionHeading(ctx, 'Key MPBL Section 35 Conditions');
      for (const condition of secondary.conditions) {
        drawParagraph(ctx, `- ${condition}`, { size: 8 });
      }
    }
  } else {
    drawCalloutBox(
      ctx,
      'SR1 / SR2 ELIGIBILITY REQUIREMENT (MPBL SECTION 35)',
      payload.zoningCode.trim()
        ? `The selected zoning (${zoningDisplay}) is outside Single Residential 1 (SR1) and Single Residential 2 (SR2). Automatic MPBL Section 35 second-dwelling rights do not apply to commercial, industrial, general residential, or unzoned parcels.`
        : 'This parcel does not have an indexed zoning code, so CapeWise will not assume SR1 or fabricate second-dwelling rights.'
    );
  }

  drawSectionHeading(ctx, 'MPBL Item 139 Development Charges Advisory');
  drawParagraph(
    ctx,
    'Adding a self-contained second dwelling may trigger municipal Development Charges (DCs) under City of Cape Town Municipal Planning By-Law Item 139 across five civil engineering sectors:',
    { size: 8 }
  );
  for (const sector of payload.engineeringSectors) {
    drawParagraph(ctx, `- ${sector.label}: ${sector.detail}`, { size: 8 });
  }
  drawParagraph(
    ctx,
    'Actual monetary Development Charges liability is determined by municipal civil engineering calculations during building plan approval and is not a CapeWise tariff estimate.',
    { size: 7.8, color: ctx.theme.textMuted }
  );

  finalizeFooters(ctx, DOSSIER_STATUTORY_DISCLAIMER);
  return ctx.doc.save();
}

export async function exportSecondDwellingPdf(
  payload: SecondDwellingPdfPayload
): Promise<string> {
  const bytes = await buildSecondDwellingPdf(payload);
  const parcelSlug = sanitizeFilenameSegment(payload.erfNumber || payload.sg26);
  const filename = `capewise-second-dwelling-${parcelSlug}-${formatDateSlug(payload.generatedAt)}.pdf`;
  downloadBlob(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), filename);
  return filename;
}

// =============================================================================
// 5. SHORT-TERM RENTAL COMPLIANCE & RATES SHOCK SUMMARY PDF EXPORT
// =============================================================================

export async function buildStrScreenerPdf(
  payload: StrScreenerPdfPayload
): Promise<Uint8Array> {
  const { compliance, ratesShock } = payload;
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const parcelLabel = payload.erfNumber
    ? `Erf ${payload.erfNumber}${payload.suburb ? ` (${payload.suburb})` : ''}`
    : 'Manual STR Scenario';

  const ctx = await createPdfContext(
    'CAPEWISE STR COMPLIANCE & RATES SHOCK SUMMARY',
    `CoCT DMS 2015 & FY2026/27 Rates | ${parcelLabel} | Generated ${formatDateSlug(generatedAt)}`,
    `CapeWise STR Compliance & Rates Shock Summary - ${parcelLabel}`,
    generatedAt
  );

  drawSectionHeading(ctx, 'Property & Letting Scenario');
  const scenarioPairs: Array<[string, string]> = [
    ['Parcel Context', parcelLabel],
    ['Base DMS 2015 Zoning', `${compliance.zoneCode} - ${compliance.zoneName}`],
    ['Guest Bedrooms Let Short-Term', String(compliance.guestRooms)],
    [
      'Operator Occupancy',
      compliance.residentOperator ? 'Resident owner/operator lives on site' : 'Non-resident / whole-unit let',
    ],
    ['Municipal Roll Valuation', formatZarPdf(ratesShock.marketValueZar)],
  ];
  if (typeof payload.extentM2 === 'number' && Number.isFinite(payload.extentM2) && payload.extentM2 > 0) {
    scenarioPairs.push(['Parcel Extent', `${formatNumPdf(Math.round(payload.extentM2))} m2`]);
  }
  drawKeyValuePairs(ctx, scenarioPairs);

  drawSectionHeading(ctx, 'Indicative DMS 2015 Zoning Pathway');
  const pathwayPairs: Array<[string, string]> = [
    ['Regulatory Pathway', compliance.pathwayLabel],
    ['Canonical DMS Use', compliance.canonicalUseName],
    ['Statutory Citation', compliance.statutoryCitation],
    ['Application Type', compliance.applicationType ?? 'None required under indicative pathway'],
  ];
  if (compliance.maxPayingGuestsNote) {
    pathwayPairs.push(['Occupancy Cap Note', compliance.maxPayingGuestsNote]);
  }
  drawKeyValuePairs(ctx, pathwayPairs);
  drawParagraph(ctx, compliance.summary, { size: 8.2 });

  if (compliance.conditions.length > 0) {
    for (const condition of compliance.conditions) {
      drawParagraph(ctx, `- ${condition}`, { size: 8 });
    }
  }

  drawSectionHeading(ctx, 'FY2026/27 Residential-to-Commercial Rates Shock (0% VAT)');
  drawKeyValuePairs(ctx, [
    [
      'Residential Property Rates',
      `${formatZarPdf(ratesShock.residential.monthlyRatesZar)}/mo (${formatZarPdf(ratesShock.residential.annualRatesZar)}/yr)`,
    ],
    [
      'Commercial Property Rates',
      `${formatZarPdf(ratesShock.commercial.monthlyRatesZar)}/mo (${formatZarPdf(ratesShock.commercial.annualRatesZar)}/yr)`,
    ],
    ['Estimated Monthly Rates Shock', `+${formatZarPdf(ratesShock.monthlyDeltaZar)} / month`],
    ['Estimated Annual Rates Shock', `+${formatZarPdf(ratesShock.annualDeltaZar)} / year`],
    [
      'Effective Rates Multiplier',
      ratesShock.effectiveMultiplier !== null
        ? `${ratesShock.effectiveMultiplier.toFixed(2)}x residential rates`
        : `${ratesShock.baseFactorRatio.toFixed(2)}x base tariff ratio`,
    ],
    [
      'Residential Exemption Lost',
      `${formatZarPdf(ratesShock.residentialExemptionLostZar)} (R 620,000 residential threshold forfeited)`,
    ],
  ]);

  drawSectionHeading(ctx, 'Statutory Disclaimers');
  drawParagraph(ctx, `- ${compliance.disclaimer}`, { size: 8 });
  for (const disclaimer of ratesShock.disclaimers) {
    drawParagraph(ctx, `- ${disclaimer}`, { size: 8 });
  }

  finalizeFooters(ctx, DOSSIER_STATUTORY_DISCLAIMER);
  return ctx.doc.save();
}

export async function exportStrScreenerPdf(
  payload: StrScreenerPdfPayload
): Promise<string> {
  const bytes = await buildStrScreenerPdf(payload);
  const parcelSlug = sanitizeFilenameSegment(payload.erfNumber);
  const filename = `capewise-str-screener-${parcelSlug}-${formatDateSlug(payload.generatedAt)}.pdf`;
  downloadBlob(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), filename);
  return filename;
}

// =============================================================================
// 6. PBSA STUDENT ACCOMMODATION COMPLIANCE & NSFAS BED-YIELD SUMMARY PDF EXPORT
// =============================================================================

export async function buildPbsaScreenerPdf(
  payload: PbsaScreenerPdfPayload
): Promise<Uint8Array> {
  const { compliance, yieldResult } = payload;
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const parcelLabel = payload.erfNumber
    ? `Erf ${payload.erfNumber}${payload.suburb ? ` (${payload.suburb})` : ''}`
    : payload.sg26
      ? `SG26 ${payload.sg26}`
      : 'Manual PBSA Scenario';

  const ctx = await createPdfContext(
    'CAPEWISE PBSA COMPLIANCE & BED-YIELD SUMMARY',
    `CoCT DMS 2015 & NSFAS Underwriting | ${parcelLabel} | Generated ${formatDateSlug(generatedAt)}`,
    `CapeWise PBSA Compliance & Bed-Yield Summary - ${parcelLabel}`,
    generatedAt
  );

  drawSectionHeading(ctx, 'Parcel & Student Housing Scenario');
  const scenarioPairs: Array<[string, string]> = [
    ['Parcel Context', parcelLabel],
    [
      'Base DMS 2015 Zoning',
      compliance.zoningName
        ? `${compliance.zoningCode} - ${compliance.zoningName}`
        : compliance.zoningCode,
    ],
    ['Requested Use Pathway', payload.requestedUse],
    ['DMS Item 137 Parking Area', payload.parkingZone],
  ];
  if (payload.sg26) {
    scenarioPairs.push(['SG26 Code', payload.sg26]);
  }
  if (typeof payload.extentM2 === 'number' && Number.isFinite(payload.extentM2) && payload.extentM2 > 0) {
    scenarioPairs.push(['Parcel Extent', `${formatNumPdf(Math.round(payload.extentM2))} m2`]);
  }
  if (typeof payload.valuationZar === 'number' && Number.isFinite(payload.valuationZar) && payload.valuationZar > 0) {
    scenarioPairs.push(['Property Valuation / Capex', formatZarPdf(payload.valuationZar)]);
  }
  drawKeyValuePairs(ctx, scenarioPairs);

  drawSectionHeading(ctx, 'DMS 2015 Compliance & Item 137 Parking');
  const compliancePairs: Array<[string, string]> = [
    ['Compliance Verdict', compliance.status.replace(/_/g, ' ')],
    ['Applicable Use Category', compliance.applicableUseCategory],
    ['Boarding House Right', compliance.boardingHouseRight],
    ['Institution Right', compliance.institutionRight],
    ['Required Application', compliance.requiredApplication],
    ['Policy Reference', compliance.policyReference],
    [
      'Item 137 Off-Street Parking',
      compliance.parking
        ? `${compliance.parking.totalBaysRequired} bays (${compliance.parking.ratioPerUnit} per ${compliance.parking.unitBasis}, ${compliance.parking.parkingZone})`
        : 'Unavailable without verified base zoning',
    ],
  ];
  drawKeyValuePairs(ctx, compliancePairs);
  drawParagraph(ctx, compliance.summary, { size: 8.2 });
  for (const condition of compliance.conditions) {
    drawParagraph(ctx, `- ${condition}`, { size: 8 });
  }

  drawSectionHeading(ctx, 'University Campus Walk-Band Catchment');
  if (payload.campusCatchmentStatus === 'available') {
    const campuses = payload.campusesWithin15Min ?? [];
    if (campuses.length > 0) {
      drawKeyValuePairs(
        ctx,
        campuses.map((c) => [`${c.institution} - ${c.campusName}`, `${c.walkBandMinutes}-min pedestrian walk band`])
      );
    } else {
      drawParagraph(
        ctx,
        'No tracked Western Cape university campuses fall within the 15-minute routed pedestrian contour.',
        { size: 8.2 }
      );
    }
  } else {
    drawParagraph(
      ctx,
      payload.campusCatchmentUnavailableReason ||
        'Pedestrian routing contours were not available for this scenario; no synthetic radial buffer was fabricated.',
      { size: 8.2, color: ctx.theme.textMuted }
    );
  }

  drawSectionHeading(ctx, 'NSFAS Per-Bed Yield & FY2026/27 Rates Shock');
  if (yieldResult.status === 'COMPUTED') {
    const yieldPairs: Array<[string, string]> = [
      ['Bed Count', String(yieldResult.bedCount)],
      ['Monthly Rent per Bed', formatZarPdf(yieldResult.monthlyRentPerBedZar)],
      ['Academic Occupancy Months', `${yieldResult.academicMonths} months`],
      ['Operating Expense Ratio', `${yieldResult.operatingExpenseRatioPct}%`],
      ['Gross Academic Revenue', formatZarPdf(yieldResult.grossAcademicRevenueZar)],
      ['Annual Rent per Bed', formatZarPdf(yieldResult.annualRentPerBedZar)],
      ['Operating Expenses (Excl. Rates)', formatZarPdf(yieldResult.totalOperatingExpensesExRatesZar)],
      [
        'Residential Municipal Rates (FY2026/27)',
        `${formatZarPdf(yieldResult.residentialRatesCase.annualMunicipalRatesZar)}/yr (${formatZarPdf(yieldResult.residentialRatesCase.monthlyMunicipalRatesZar)}/mo)`,
      ],
      [
        'Commercial Municipal Rates (FY2026/27)',
        `${formatZarPdf(yieldResult.commercialRatesCase.annualMunicipalRatesZar)}/yr (${formatZarPdf(yieldResult.commercialRatesCase.monthlyMunicipalRatesZar)}/mo)`,
      ],
      ['Annual Rates Reclassification Shock', `+${formatZarPdf(yieldResult.annualNetIncomeImpactZar)} / year`],
      ['NOI (Residential Rates Case)', formatZarPdf(yieldResult.residentialRatesCase.netOperatingIncomeZar)],
      ['NOI (Commercial Rates Case)', formatZarPdf(yieldResult.commercialRatesCase.netOperatingIncomeZar)],
      ['Per-Bed Net Income / Yr (Commercial)', formatZarPdf(yieldResult.commercialRatesCase.perBedNetAnnualIncomeZar)],
      [
        'Implied Cap Rate (Commercial)',
        yieldResult.commercialRatesCase.impliedCapRatePct !== null
          ? `${yieldResult.commercialRatesCase.impliedCapRatePct.toFixed(2)}%`
          : 'N/A (valuation not provided)',
      ],
      [
        'NSFAS Annual Cap Comparison',
        yieldResult.nsfasComparison.status === 'CONFIGURED'
          ? `Cap ${formatZarPdf(yieldResult.nsfasComparison.configuredCapZar)}/yr | Variance ${yieldResult.nsfasComparison.variancePerBedZar >= 0 ? '+' : ''}${formatZarPdf(yieldResult.nsfasComparison.variancePerBedZar)} (${yieldResult.nsfasComparison.withinCap ? 'Within cap' : 'Above cap'})`
          : 'Not configured (user-supplied cap blank)',
      ],
    ];
    drawKeyValuePairs(ctx, yieldPairs);
  } else {
    drawParagraph(ctx, `Yield Underwriting Pending: ${yieldResult.reason}`, {
      size: 8.2,
      color: ctx.theme.textMuted,
    });
  }

  drawSectionHeading(ctx, 'Mandatory Statutory, NSFAS & Privacy Disclaimers');
  drawParagraph(ctx, `- ${compliance.statutoryDisclaimer}`, { size: 7.8 });
  drawParagraph(ctx, `- ${yieldResult.disclaimer}`, { size: 7.8 });
  if (payload.popiaNotice) {
    drawParagraph(ctx, `- ${payload.popiaNotice}`, { size: 7.8 });
  }

  finalizeFooters(ctx, DOSSIER_STATUTORY_DISCLAIMER);
  return ctx.doc.save();
}

export async function exportPbsaScreenerPdf(
  payload: PbsaScreenerPdfPayload
): Promise<string> {
  const bytes = await buildPbsaScreenerPdf(payload);
  const parcelSlug = sanitizeFilenameSegment(payload.erfNumber || payload.sg26);
  const filename = `capewise-pbsa-screener-${parcelSlug}-${formatDateSlug(payload.generatedAt)}.pdf`;
  downloadBlob(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), filename);
  return filename;
}
