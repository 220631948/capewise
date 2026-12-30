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
 *   - @/services/pdf/pdfDocumentEngine (PdfDocumentEngine, sanitizePdfText)
 *   - @/services/branding/pdfBrandingAdapter (resolvePdfBranding, embedBrandingLogoInPdf, buildBrandedFilename, computeContrastRatio)
 *   - @/services/dossierStatutoryConstants (DOSSIER_STATUTORY_DISCLAIMER)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/utils/formatters (formatZar, formatNumberZa)
 *   - @/types/siteAssembly, @/types/tax, @/services/SpatialComputationService
 *
 * DATA FLOW:
 *   Input:
 *     Typed studio calculation payloads (assembly scenarios, CoCT rates
 *     results + snapshots, UDZ amortization schedules + pinned scenarios)
 *     plus optional Enterprise tenant branding
 *   Output:
 *     RFC 4180 CSV strings, pdf-lib Uint8Array PDF documents, and browser
 *     Blob downloads via downloadBlob()
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Migrated Assembly, Rates, and UDZ PDF builders onto
 *     PdfDocumentEngine and resolvePdfBranding for WCAG 2.1 AA contrast,
 *     Enterprise white-label branding, wrapped tables, and stacked grids.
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

import type { RGB } from 'pdf-lib';
import {
  PdfDocumentEngine,
  sanitizePdfText,
  type PdfDrawRecord,
  type StatsGridEntry,
  type WrappedTableColumn,
  type WrappedTableRow,
} from '@/services/pdf/pdfDocumentEngine';
import {
  buildBrandedFilename,
  computeContrastRatio,
  embedBrandingLogoInPdf,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  BrandingResolvedColors,
  ResolvedPdfBranding,
} from '@/services/branding/types';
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

export type ProformaBrandingInput = ResolvedPdfBranding | BrandingResolutionInput | null;

export interface ProformaPdfBuildOptions {
  /** Optional layout telemetry callback invoked with `engine.getDrawRecords()` before saving. */
  onLayoutAudit?: (records: readonly PdfDrawRecord[]) => void;
}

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
  branding?: ProformaBrandingInput;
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
  branding?: ProformaBrandingInput;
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
  branding?: ProformaBrandingInput;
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

function formatZarPdf(val: number | null | undefined): string {
  return sanitizePdfText(formatZar(val, WHOLE_ZAR_OPTIONS));
}

function formatNumPdf(val: number | null | undefined): string {
  return sanitizePdfText(formatNumberZa(val, '0'));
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

const WCAG_AA_NORMAL_MIN = 4.5;

const PROFORMA_WHITE_RGB: BrandingResolvedColors = { r: 1, g: 1, b: 1 };
const PROFORMA_SURFACE_LIGHT_RGB: BrandingResolvedColors = { r: 0.96, g: 0.97, b: 0.98 };
const PROFORMA_ALT_ROW_RGB: BrandingResolvedColors = { r: 0.98, g: 0.985, b: 0.992 };
const PROFORMA_BORDER_RGB: BrandingResolvedColors = { r: 0.84, g: 0.87, b: 0.91 };
const PROFORMA_TEXT_DARK_RGB: BrandingResolvedColors = { r: 0.10, g: 0.14, b: 0.18 };
const PROFORMA_TEXT_MUTED_RGB: BrandingResolvedColors = { r: 0.34, g: 0.39, b: 0.46 };
const PROFORMA_WARNING_BG_RGB: BrandingResolvedColors = { r: 0.99, g: 0.96, b: 0.88 };
const PROFORMA_WARNING_BORDER_RGB: BrandingResolvedColors = { r: 0.85, g: 0.72, b: 0.45 };
// Dark amber (#78350f, ~8.28:1 contrast on PROFORMA_WARNING_BG_RGB)
const PROFORMA_WARNING_TITLE_RGB: BrandingResolvedColors = { r: 0.47, g: 0.21, b: 0.06 };

export interface ProformaPdfPaletteColors {
  primaryBg: BrandingResolvedColors;
  headerTitleInk: BrandingResolvedColors;
  headerSubtitleInk: BrandingResolvedColors;
  headingInk: BrandingResolvedColors;
  white: BrandingResolvedColors;
  surfaceLight: BrandingResolvedColors;
  altRowBg: BrandingResolvedColors;
  border: BrandingResolvedColors;
  textDark: BrandingResolvedColors;
  textMuted: BrandingResolvedColors;
  warningBg: BrandingResolvedColors;
  warningBorder: BrandingResolvedColors;
  warningTitleInk: BrandingResolvedColors;
}

/**
 * Resolves WCAG 2.1 AA compliant normalized sRGB tokens for proforma PDFs from
 * a `ResolvedPdfBranding` object. Guarantees >= 4.5:1 contrast for banner text,
 * section/table headings, muted labels, and dark-amber warning callout headings.
 */
export function resolveProformaPdfPaletteColors(
  branding: ResolvedPdfBranding
): ProformaPdfPaletteColors {
  const headingInk =
    computeContrastRatio(branding.primaryDarkRgb, PROFORMA_SURFACE_LIGHT_RGB) >= WCAG_AA_NORMAL_MIN
      ? branding.primaryDarkRgb
      : PROFORMA_TEXT_DARK_RGB;

  return {
    primaryBg: branding.primaryRgb,
    headerTitleInk: branding.primaryOnColorRgb,
    headerSubtitleInk: branding.primaryOnColorMutedRgb,
    headingInk,
    white: PROFORMA_WHITE_RGB,
    surfaceLight: PROFORMA_SURFACE_LIGHT_RGB,
    altRowBg: PROFORMA_ALT_ROW_RGB,
    border: PROFORMA_BORDER_RGB,
    textDark: PROFORMA_TEXT_DARK_RGB,
    textMuted: PROFORMA_TEXT_MUTED_RGB,
    warningBg: PROFORMA_WARNING_BG_RGB,
    warningBorder: PROFORMA_WARNING_BORDER_RGB,
    warningTitleInk: PROFORMA_WARNING_TITLE_RGB,
  };
}

interface ProformaPdfTheme {
  primaryBg: RGB;
  headerTitleInk: RGB;
  headerSubtitleInk: RGB;
  headingInk: RGB;
  white: RGB;
  surfaceLight: RGB;
  altRowBg: RGB;
  border: RGB;
  textDark: RGB;
  textMuted: RGB;
  warningBg: RGB;
  warningBorder: RGB;
  warningTitleInk: RGB;
}

interface ProformaPdfSession {
  engine: PdfDocumentEngine;
  branding: ResolvedPdfBranding;
  theme: ProformaPdfTheme;
}

async function createProformaPdfSession(params: {
  titleSuffix: string;
  subtitle: string;
  metadataTitleSuffix: string;
  generatedAt: string;
  brandingInput?: ProformaBrandingInput;
}): Promise<ProformaPdfSession> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const branding = resolvePdfBranding(params.brandingInput ?? null);
  const colors = resolveProformaPdfPaletteColors(branding);
  const toRgb = (c: BrandingResolvedColors): RGB => rgb(c.r, c.g, c.b);

  const theme: ProformaPdfTheme = {
    primaryBg: toRgb(colors.primaryBg),
    headerTitleInk: toRgb(colors.headerTitleInk),
    headerSubtitleInk: toRgb(colors.headerSubtitleInk),
    headingInk: toRgb(colors.headingInk),
    white: toRgb(colors.white),
    surfaceLight: toRgb(colors.surfaceLight),
    altRowBg: toRgb(colors.altRowBg),
    border: toRgb(colors.border),
    textDark: toRgb(colors.textDark),
    textMuted: toRgb(colors.textMuted),
    warningBg: toRgb(colors.warningBg),
    warningBorder: toRgb(colors.warningBorder),
    warningTitleInk: toRgb(colors.warningTitleInk),
  };

  const pdfDoc = await PDFDocument.create();
  const brandPrefix = branding.isWhiteLabeled ? branding.displayName : 'CapeWise';
  pdfDoc.setTitle(sanitizePdfText(`${brandPrefix} ${params.metadataTitleSuffix}`));
  pdfDoc.setAuthor(sanitizePdfText(branding.displayName));
  pdfDoc.setCreationDate(new Date(params.generatedAt));

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular,
    fontBold,
    rgb,
  });

  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, branding, {
    maxWidth: 36,
    maxHeight: 36,
  });

  const headerTitlePrefix = branding.isWhiteLabeled ? branding.displayNameUpper : 'CAPEWISE';
  engine.drawHeaderBar({
    backgroundColor: theme.primaryBg,
    titleColor: theme.headerTitleInk,
    subtitleColor: theme.headerSubtitleInk,
    title: `${headerTitlePrefix} ${params.titleSuffix}`,
    subtitle: params.subtitle,
    titleSize: 13.5,
    subtitleSize: 8.2,
    minHeight: 68,
    bottomGap: 14,
    logo: embeddedLogo,
    metaLines: [
      { text: `GENERATED ${formatDateSlug(params.generatedAt)}`, bold: false, size: 7.5 },
    ],
  });

  return { engine, branding, theme };
}

function drawProformaSection(
  session: ProformaPdfSession,
  heading: string,
  keepWithNextHeight = 32
): void {
  session.engine.drawSectionHeading({
    text: heading.toUpperCase(),
    color: session.theme.headingInk,
    dividerColor: session.theme.border,
    size: 9.5,
    keepWithNextHeight,
    bottomGap: 10,
  });
}

function drawProformaKeyValueGrid(
  session: ProformaPdfSession,
  pairs: ReadonlyArray<readonly [string, string]>
): void {
  const rows: StatsGridEntry[] = pairs.map(([label, value]) => ({
    label,
    value,
    valueBold: true,
  }));
  session.engine.drawStatsGrid({
    rows,
    columns: 2,
    layout: 'stacked',
    labelColor: session.theme.textMuted,
    valueColor: session.theme.textDark,
    labelSize: 7.4,
    valueSize: 8.4,
    columnGap: 14,
    rowGap: 6,
    bottomGap: 10,
  });
}

function drawProformaTable(
  session: ProformaPdfSession,
  columns: WrappedTableColumn[],
  rows: ReadonlyArray<ReadonlyArray<string>>
): void {
  const tableRows: WrappedTableRow[] = rows.map((cells) => ({
    cells: [...cells],
  }));
  session.engine.drawWrappedTable({
    columns,
    rows: tableRows,
    headerBg: session.theme.surfaceLight,
    headerTextColor: session.theme.headingInk,
    borderColor: session.theme.border,
    rowBg: session.theme.white,
    altRowBg: session.theme.altRowBg,
    textColor: session.theme.textDark,
    mutedColor: session.theme.textMuted,
    fontSize: 7.5,
    headerFontSize: 7.2,
    cellPaddingX: 5,
    cellPaddingY: 4,
    lineHeight: 9.5,
    headerHeight: 19,
    uppercaseHeaders: false,
    bottomGap: 10,
  });
}

function drawProformaWarningBanner(
  session: ProformaPdfSession,
  title: string,
  body: string
): void {
  session.engine.drawAlertBanner({
    title,
    body,
    backgroundColor: session.theme.warningBg,
    borderColor: session.theme.warningBorder,
    titleColor: session.theme.warningTitleInk,
    bodyColor: session.theme.textDark,
    titleSize: 8.2,
    bodySize: 7.8,
    paddingX: 10,
    paddingY: 7,
    bottomGap: 10,
  });
}

function finalizeProformaPdf(
  session: ProformaPdfSession,
  generatedAt: string,
  footerNotice: string,
  options?: ProformaPdfBuildOptions
): Promise<Uint8Array> {
  if (session.branding.customDisclaimer) {
    session.engine.drawCustomDisclaimer(session.branding.customDisclaimer, {
      backgroundColor: session.theme.surfaceLight,
      borderColor: session.theme.border,
      textColor: session.theme.textDark,
    });
  }

  session.engine.finalizeFooters({
    dividerColor: session.theme.border,
    noticeText: footerNotice,
    noticeColor: session.theme.textMuted,
    verificationText: `${session.branding.displayName} | Generated ${formatDateSlug(generatedAt)}`,
    verificationColor: session.theme.headingInk,
    pageNumberColor: session.theme.textMuted,
  });

  options?.onLayoutAudit?.(session.engine.getDrawRecords());
  return session.engine.pdfDoc.save();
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

export async function buildAssemblyPdf(
  payload: AssemblyExportPayload,
  options?: ProformaPdfBuildOptions
): Promise<Uint8Array> {
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const session = await createProformaPdfSession({
    titleSuffix: 'SITE ASSEMBLY DOSSIER',
    subtitle: `${payload.parcels.length} Assembled Erven | ${formatNumPdf(Math.round(payload.combinedAreaSqm))} m2 Merged Extent`,
    metadataTitleSuffix: `Site Assembly Dossier - ${payload.parcels.length} Parcels`,
    generatedAt,
    brandingInput: payload.branding,
  });

  const baselineLabel = getAssemblyBaselineLabel(payload.asIsScenario);
  const contiguityLabel = getAssemblyContiguityLabel(payload.asIsScenario, payload.parcels.length);

  drawProformaSection(session, 'Executive Assembly Summary');
  drawProformaKeyValueGrid(session, [
    ['Assembled Parcels', `${payload.parcels.length} Erven (${payload.parcels.map((p) => `Erf ${p.erfNumber}`).join(', ')})`],
    ['Combined Site Extent', `${formatNumPdf(Math.round(payload.combinedAreaSqm))} m2 (Perimeter ${formatNumPdf(Math.round(payload.combinedPerimeterMeters))} m)`],
    ['Baseline Type', `${baselineLabel} (${payload.asIsScenario.zoningCode}, FAR ${payload.asIsScenario.far.toFixed(2)}, Max ${payload.asIsScenario.maxHeightMeters}m)`],
    ['Contiguity Status', contiguityLabel],
    ['Proposed Target Zoning', `${payload.proposedScenario.zoningCode} (FAR ${payload.proposedScenario.far.toFixed(1)}, Max ${payload.proposedScenario.maxHeightMeters}m)`],
  ]);

  drawProformaSection(session, 'As-Is vs Proposed Bulk Comparison');
  drawProformaTable(
    session,
    [
      { header: 'Metric', width: 160 },
      { header: 'As-Is Baseline', width: 120 },
      { header: 'Proposed Scenario', width: 125 },
      { header: 'Delta / Lift', width: 118 },
    ],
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

  drawProformaSection(session, 'Assembled Cadastral Parcels');
  drawProformaTable(
    session,
    [
      { header: 'Erf Number', width: 90 },
      { header: 'Suburb', width: 130 },
      { header: 'Zoning', width: 75 },
      { header: 'Area (m2)', width: 95 },
      { header: 'Municipal Valuation', width: 133 },
    ],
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
    drawProformaSection(session, 'Development Proforma Cost & Return Breakdown');
    drawProformaTable(
      session,
      [
        { header: 'Proforma Line Item', width: 205 },
        { header: 'Amount / Metric', width: 138 },
        { header: 'Assumption / Basis', width: 180 },
      ],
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
    drawProformaWarningBanner(session, 'PROFORMA ESTIMATE NOTICE', PROFORMA_ESTIMATE_DISCLAIMER);
  }

  if (payload.aiReport) {
    drawProformaSection(session, 'AI Statutory Planning Feasibility Review');
    drawProformaKeyValueGrid(session, [
      ['Feasibility Index', `${payload.aiReport.overallFeasibilityScore} / 100 (${payload.aiReport.recommendationRating.replace(/_/g, ' ')})`],
      ['Estimated Approval Timeline', `~${payload.aiReport.estimatedTimelineMonths} months`],
    ]);
    session.engine.drawParagraphs({
      text: payload.aiReport.summaryCommentary,
      color: session.theme.textDark,
      size: 8.2,
      bottomGap: 8,
    });

    if (payload.aiReport.recommendedMix.length > 0) {
      drawProformaTable(
        session,
        [
          { header: 'Recommended Category', width: 240 },
          { header: 'Allocation %', width: 120 },
          { header: 'Allocated GLA (m2)', width: 163 },
        ],
        payload.aiReport.recommendedMix.map((mix) => [
          mix.category,
          `${mix.percentage}%`,
          `${formatNumPdf(mix.allocatedGlaSqm)} m2`,
        ])
      );
    }

    if (payload.aiReport.statutoryHurdles.length > 0) {
      drawProformaTable(
        session,
        [
          { header: 'Statutory Hurdle', width: 145 },
          { header: 'Severity', width: 58 },
          { header: 'By-Law Reference', width: 125 },
          { header: 'Mitigation', width: 195 },
        ],
        payload.aiReport.statutoryHurdles.map((h) => [
          h.title,
          h.severity,
          h.byLawReference,
          h.mitigationStrategy,
        ])
      );
    }
  }

  drawProformaWarningBanner(session, 'STATUTORY ADVISORY', DOSSIER_STATUTORY_DISCLAIMER);
  return finalizeProformaPdf(
    session,
    generatedAt,
    'STATUTORY NOTICE: Automated feasibility estimate under CoCT Policy 27781. Not a formal s42 zoning certificate or SACPLAN advice.',
    options
  );
}

export function exportAssemblyCsv(payload: AssemblyExportPayload): string {
  const csv = buildAssemblyCsv(payload);
  const filename = `capewise-assembly-${formatDateSlug(payload.generatedAt)}.csv`;
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
  return filename;
}

export async function exportAssemblyPdf(payload: AssemblyExportPayload): Promise<string> {
  const branding = resolvePdfBranding(payload.branding ?? null);
  const bytes = await buildAssemblyPdf({ ...payload, branding });
  const dateSlug = formatDateSlug(payload.generatedAt);
  const filename = buildBrandedFilename(branding, `assembly-dossier-${dateSlug}.pdf`, {
    defaultFilename: `capewise-assembly-dossier-${dateSlug}.pdf`,
  });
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

export async function buildRatesPdf(
  payload: RatesExportPayload,
  options?: ProformaPdfBuildOptions
): Promise<Uint8Array> {
  const { calculation } = payload;
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const annexure6Unverified =
    !payload.annexure6FixedVerified || calculation.utilitiesStatus !== 'VERIFIED';

  const erfLabel = payload.erfNumber ? `Erf ${payload.erfNumber}` : 'Custom Valuation';
  const session = await createProformaPdfSession({
    titleSuffix: 'MUNICIPAL RATES ESTIMATE (FY2026/27)',
    subtitle: `City of Cape Town Post-SAPOA Uniform Factors | ${erfLabel}${payload.zoning ? ` (${payload.zoning})` : ''}`,
    metadataTitleSuffix: `CoCT FY2026/27 Rates Estimate - ${erfLabel}`,
    generatedAt,
    brandingInput: payload.branding,
  });

  drawProformaSection(session, 'Property Rates Summary (0% VAT)');
  drawProformaKeyValueGrid(session, [
    ['Parcel Context', `${erfLabel}${payload.zoning ? ` (${payload.zoning})` : ''}`],
    ['Rating Category', calculation.category.toUpperCase()],
    ['Municipal Market Valuation', formatZarPdf(calculation.marketValueZar)],
    ['Rate-in-Rand Factor', String(calculation.rateFactor)],
    ['Statutory Exemption Applied', formatZarPdf(calculation.exemptValueZar)],
    ['Rateable Valuation Base', formatZarPdf(calculation.rateableValueZar)],
    ['Estimated Monthly Rates', `${formatZarPdf(calculation.monthlyRatesZar)} / month`],
    ['Estimated Annual Rates', `${formatZarPdf(calculation.annualRatesZar)} / year`],
  ]);

  drawProformaSection(session, 'Fixed Utilities & Annexure 6 Schedule');
  drawProformaKeyValueGrid(session, [
    ['Water Meter Connection', `${payload.meterSizeMm}mm`],
    ['Annexure 6 Status', calculation.utilitiesStatus],
  ]);

  if (annexure6Unverified) {
    drawProformaWarningBanner(
      session,
      'ANNEXURE 6 FIXED UTILITIES EXCLUSION NOTICE',
      ANNEXURE6_UNVERIFIED_NOTICE
    );
  } else {
    session.engine.drawParagraphs({
      text: `Verified fixed utilities added: R ${(calculation.totalFixedUtilitiesInclVatZar ?? 0).toFixed(2)}/mo incl. 15% VAT.`,
      color: session.theme.textDark,
      size: 8.2,
      bottomGap: 8,
    });
  }

  if (payload.snapshots && payload.snapshots.length > 0) {
    drawProformaSection(session, 'Saved Valuation Snapshots Comparison');
    drawProformaTable(
      session,
      [
        { header: 'Saved At', width: 115 },
        { header: 'Category', width: 95 },
        { header: 'Valuation (ZAR)', width: 110 },
        { header: 'Monthly Rates', width: 100 },
        { header: 'Annual Rates', width: 103 },
      ],
      payload.snapshots.map((snap) => [
        snap.savedAt.slice(0, 16).replace('T', ' '),
        snap.category,
        formatZarPdf(snap.marketValueZar),
        formatZarPdf(snap.monthlyRatesZar),
        formatZarPdf(snap.annualRatesZar),
      ])
    );
  }

  drawProformaSection(session, 'Statutory Disclaimers');
  session.engine.drawParagraphs(
    calculation.disclaimers.map((line) => ({
      text: `- ${line}`,
      color: session.theme.textDark,
      size: 8,
      bottomGap: 4,
    }))
  );

  drawProformaWarningBanner(session, 'STATUTORY ADVISORY', DOSSIER_STATUTORY_DISCLAIMER);
  return finalizeProformaPdf(
    session,
    generatedAt,
    'STATUTORY NOTICE: Indicative CoCT FY2026/27 municipal rates estimate. Verify against official City of Cape Town tariff notices.',
    options
  );
}

export function exportRatesCsv(payload: RatesExportPayload): string {
  const csv = buildRatesCsv(payload);
  const erfSlug = sanitizeFilenameSegment(payload.erfNumber);
  const filename = `capewise-rates-fy2026-27-${erfSlug}-${formatDateSlug(payload.generatedAt)}.csv`;
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
  return filename;
}

export async function exportRatesPdf(payload: RatesExportPayload): Promise<string> {
  const branding = resolvePdfBranding(payload.branding ?? null);
  const bytes = await buildRatesPdf({ ...payload, branding });
  const erfSlug = sanitizeFilenameSegment(payload.erfNumber);
  const dateSlug = formatDateSlug(payload.generatedAt);
  const filename = buildBrandedFilename(branding, `rates-fy2026-27-${erfSlug}-${dateSlug}.pdf`, {
    defaultFilename: `capewise-rates-fy2026-27-${erfSlug}-${dateSlug}.pdf`,
  });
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

export async function buildUdzPdf(
  payload: UdzExportPayload,
  options?: ProformaPdfBuildOptions
): Promise<Uint8Array> {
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

  const session = await createProformaPdfSession({
    titleSuffix: 'SARS SECTION 13QUAT UDZ TAX REPORT',
    subtitle: `${parcelLabel} | ${formatProjectTypeLabel(amortization.projectType)}`,
    metadataTitleSuffix: `UDZ Section 13quat Tax Report - ${parcelLabel}`,
    generatedAt,
    brandingInput: payload.branding,
  });

  drawProformaSection(session, 'Spatial Eligibility & Model Assumptions');
  drawProformaKeyValueGrid(session, [
    ['Parcel Context', parcelLabel],
    ['Spatial Eligibility Status', eligibilitySummary],
    ['Project Classification', formatProjectTypeLabel(amortization.projectType)],
    ['Acquisition Structure', formatAcquisitionModeLabel(amortization.acquisitionMode)],
    ['Qualifying Capex', `${formatZarPdf(amortization.totalQualifyingCapexZar)} (${amortization.deemedQualifyingPercent}% of ${formatZarPdf(amortization.rawExpenditureZar)})`],
    ['Tax / Discount Rates', `${amortization.marginalTaxRatePercent}% Marginal Tax | ${amortization.discountRatePercent}% NPV Discount`],
    ['Year 1 Tax Shelter', formatZarPdf(amortization.annualSchedule[0]?.taxSavingsZar ?? 0)],
    ['Total Savings / NPV', `${formatZarPdf(amortization.totalTaxSavingsZar)} Total | ${formatZarPdf(amortization.npvTaxSavingsZar)} NPV`],
  ]);

  session.engine.drawParagraphs({
    text: `Spatial Provenance (${eligibility?.boundaryQuality ?? 'indicative-approximate'}): ${provenanceNote}`,
    color: session.theme.textMuted,
    size: 7.8,
    bottomGap: 8,
  });

  drawProformaWarningBanner(
    session,
    'STATUTORY LAND COST EXCLUSION (SECTION 13QUAT(1))',
    UDZ_LAND_EXCLUSION_WARNING
  );

  drawProformaSection(
    session,
    `Annual Depreciation Amortization Schedule (${amortization.annualSchedule.length} Years)`
  );
  drawProformaTable(
    session,
    [
      { header: 'Period', width: 56 },
      { header: 'Rate %', width: 48 },
      { header: 'Tax Write-Off', width: 102 },
      { header: 'Cash Tax Savings', width: 106 },
      { header: 'Cumulative Savings', width: 108 },
      { header: 'NPV Present Value', width: 103 },
    ],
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
    drawProformaSection(session, 'Pinned Scenario Comparison');
    drawProformaTable(
      session,
      [
        { header: 'Scenario', width: 143 },
        { header: 'Qualifying Capex', width: 95 },
        { header: 'Year 1 Shelter', width: 95 },
        { header: 'Total Savings', width: 95 },
        { header: 'NPV Savings', width: 95 },
      ],
      payload.pinnedScenarios.map((pin) => [
        pin.label,
        formatZarPdf(pin.totalQualifyingCapexZar),
        formatZarPdf(pin.year1TaxShelterZar),
        formatZarPdf(pin.totalTaxSavingsZar),
        formatZarPdf(pin.npvTaxSavingsZar),
      ])
    );
  }

  drawProformaSection(session, 'Statutory Reference & Disclaimer');
  session.engine.drawParagraphs({
    text: `${amortization.statutoryReference}. ${amortization.disclaimer}`,
    color: session.theme.textDark,
    size: 8,
    bottomGap: 8,
  });

  drawProformaWarningBanner(session, 'STATUTORY ADVISORY', DOSSIER_STATUTORY_DISCLAIMER);
  return finalizeProformaPdf(
    session,
    generatedAt,
    `${amortization.statutoryReference} | Indicative simulation only — consult a registered tax practitioner.`,
    options
  );
}

export function exportUdzCsv(payload: UdzExportPayload): string {
  const csv = buildUdzCsv(payload);
  const erfSlug = sanitizeFilenameSegment(payload.erfNumber);
  const filename = `capewise-udz-13quat-${erfSlug}-${formatDateSlug(payload.generatedAt)}.csv`;
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
  return filename;
}

export async function exportUdzPdf(payload: UdzExportPayload): Promise<string> {
  const branding = resolvePdfBranding(payload.branding ?? null);
  const bytes = await buildUdzPdf({ ...payload, branding });
  const erfSlug = sanitizeFilenameSegment(payload.erfNumber);
  const dateSlug = formatDateSlug(payload.generatedAt);
  const filename = buildBrandedFilename(branding, `udz-13quat-${erfSlug}-${dateSlug}.pdf`, {
    defaultFilename: `capewise-udz-13quat-${erfSlug}-${dateSlug}.pdf`,
  });
  downloadBlob(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), filename);
  return filename;
}
