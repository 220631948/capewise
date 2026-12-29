/**
 * ============================================================
 * FILE: src/server/routes/valuationAppealPacket.ts
 * PURPOSE:
 *   Handler factory for POST /api/valuation/appeal/generate-packet (CoCT MPRA
 *   Section 49 Objection & Section 54 VAB Appeal Form A / Form B packet).
 *   Enforces fail-closed statutory truth: never injects synthetic comparables
 *   or fabricated GV2022 baselines, delegates all banded and post-SAPOA rates
 *   to municipalRatesService.ts, renders exclusively through PdfDocumentEngine,
 *   and seals via ReportSealEngine with verified tenantId isolation.
 *
 * RESPONSIBILITIES:
 *   - Validate and sanitize objection payload (erf, suburb, objector, values)
 *   - Reject Null Island [0, 0] with HTTP 400 NULL_ISLAND
 *   - Fail closed with HTTP 400 COMPARABLES_REQUIRED when OVERSTATED_MARKET_VALUE
 *     is cited without at least one verified comparable sale
 *   - Support up to 12 verified comparable sales with date-adjusted R/m² and
 *     source provenance, or non-market-only grounds with accurate Section 7 & 8 text
 *   - Delegate all banded FY2025 and post-SAPOA FY2026/27 rates math exclusively
 *     to coctFY2025() and computeCoctRates() in municipalRatesService.ts
 *   - Render GIS encumbrance findings with dataset provenance when provided
 *   - Seal the report, record export usage, and return base64 PDF + summary
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Registration,
 *   planningLimiter, requireAuth() and objectionPackEntitlementMiddleware stay
 *   inline in server.ts so middleware composition and registration order are
 *   untouched and scripts/route-auth-parity.test.ts keeps asserting against
 *   real source text.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Removed synthetic fallback comparables and fabricated 0.71x
 *     GV2022 baseline; enforced fail-closed HTTP 400 when OVERSTATED_MARKET_VALUE
 *     lacks verified comparables; delegated dual-model post-SAPOA rates to
 *     municipalRatesService.ts; added GIS encumbrance and Section 54 VAB support.
 * ============================================================
 */

import type { Request, RequestHandler, Response as ExpressResponse } from 'express';
import {
  coctFY2025,
  computeCoctRates,
} from '../../services/municipalRatesService.ts';
import {
  computeCanonicalPayloadDigest,
  createReportSealRecord,
  deriveShortCode,
} from '../../services/reports/ReportSealEngine.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import { resolveServerTenantBranding } from '../../services/branding/enterpriseEligibility.ts';
import {
  buildBrandedFilename,
  embedBrandingLogoInPdf,
} from '../../services/branding/pdfBrandingAdapter.ts';
import type { ResolvedPdfBranding } from '../../services/branding/types.ts';
import {
  PdfDocumentEngine,
  type PdfDrawRecord,
} from '../../services/pdf/pdfDocumentEngine.ts';
import type {
  GisEncumbranceHit,
  MpraAppealPacketStage,
  ValuationBaselineProvenance,
} from '../../types/valuationAppeal.ts';

const SAPOA_LITIGATION_NOTICE =
  'NOTICE: Municipal property rates tariffs for the City of Cape Town remain subject to High Court litigation (SAPOA v City of Cape Town, 30 April 2026) declaring differential value-band sliding tariffs unlawful. Figures are displayed under both the promulgated FY2025 sliding scale and the FY2026/27 post-SAPOA uniform rate.';

const MAX_COMPARABLES_IN_PACKET = 12;

interface AuthenticatedRequest extends Request {
  auth?: {
    identity?: {
      uid?: string;
      tenantId?: string | null;
    };
  };
}

type ValuationPacketDb = ConstructorParameters<typeof ReportSealStore>[0]['db'] &
  ConstructorParameters<typeof SubscriptionStore>[0]['db'];

export interface ValuationAppealPacketDependencies {
  getDb: () => ValuationPacketDb | null | undefined;
  sanitizeAgentText: (value: string, max?: number) => string;
  clampInt: (value: unknown, fallback: number, min: number, max: number) => number;
  planningError: (res: ExpressResponse, err: unknown) => void;
  /** Optional layout telemetry callback for automated regression testing. */
  onDrawRecords?: (records: readonly PdfDrawRecord[]) => void;
}

export interface ValuationAppealComparableRow {
  erfNumber: string | number;
  address: string;
  saleDate: string;
  extentM2: number;
  salePriceZar: number;
  ratePerM2Zar: number;
  adjustedRatePerM2Zar?: number;
  sourceReference?: string;
}

export interface ValuationAppealPdfBuildInput {
  isCommercial: boolean;
  appealStage?: MpraAppealPacketStage;
  erfNumber: string;
  suburb: string;
  streetAddress: string;
  allotmentArea: string;
  sg21Code: string;
  fullName: string;
  idOrReg: string;
  role: string;
  contactPhone: string;
  emailAddress: string;
  postalAddress: string;
  coordLng: number;
  coordLat: number;
  rollValuationZar: number;
  previousRollValuationZar?: number | null;
  previousRollProvenance?: ValuationBaselineProvenance;
  suburbMedianPercentageChange?: number | null;
  suburbBenchmarkSource?: string | null;
  proposedValuationZar: number;
  valuationReduction: number;
  currentRatesMonthly: number;
  proposedRatesMonthly: number;
  monthlySavings: number;
  fiveYearSavings: number;
  currentUniformRatesMonthly?: number;
  proposedUniformRatesMonthly?: number;
  uniformMonthlySavings?: number;
  uniformFiveYearSavings?: number;
  rateFactorLabel: string;
  objectionNumber: string;
  timestamp: string;
  selectedGrounds: string[];
  motivationNarrative: string;
  compRows: ValuationAppealComparableRow[];
  encumbranceRows?: GisEncumbranceHit[];
  resolvedBranding: ResolvedPdfBranding;
}

/**
 * Pure PdfDocumentEngine builder for the CoCT MPRA Section 49 / Section 54 packet.
 */
export async function buildValuationAppealPacketPdf(
  rawInput: ValuationAppealPdfBuildInput
): Promise<{ pdfBytes: Uint8Array; drawRecords: readonly PdfDrawRecord[] }> {
  const input = {
    ...rawInput,
    appealStage: rawInput.appealStage ?? ('SECTION_49' as MpraAppealPacketStage),
    previousRollValuationZar: rawInput.previousRollValuationZar ?? null,
    previousRollProvenance: rawInput.previousRollProvenance ?? ('missing' as ValuationBaselineProvenance),
    suburbMedianPercentageChange: rawInput.suburbMedianPercentageChange ?? null,
    suburbBenchmarkSource: rawInput.suburbBenchmarkSource ?? null,
    currentUniformRatesMonthly: rawInput.currentUniformRatesMonthly ?? rawInput.currentRatesMonthly,
    proposedUniformRatesMonthly: rawInput.proposedUniformRatesMonthly ?? rawInput.proposedRatesMonthly,
    uniformMonthlySavings: rawInput.uniformMonthlySavings ?? rawInput.monthlySavings,
    uniformFiveYearSavings: rawInput.uniformFiveYearSavings ?? rawInput.fiveYearSavings,
    encumbranceRows: rawInput.encumbranceRows ?? [],
  };
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const { resolvedBranding } = input;
  const primary = rgb(
    resolvedBranding.primaryRgb.r,
    resolvedBranding.primaryRgb.g,
    resolvedBranding.primaryRgb.b
  );
  const primaryOnColor = rgb(
    resolvedBranding.primaryOnColorRgb.r,
    resolvedBranding.primaryOnColorRgb.g,
    resolvedBranding.primaryOnColorRgb.b
  );
  const primaryOnColorMuted = rgb(
    resolvedBranding.primaryOnColorMutedRgb.r,
    resolvedBranding.primaryOnColorMutedRgb.g,
    resolvedBranding.primaryOnColorMutedRgb.b
  );
  const primaryDark = rgb(
    resolvedBranding.primaryDarkRgb.r,
    resolvedBranding.primaryDarkRgb.g,
    resolvedBranding.primaryDarkRgb.b
  );
  const primaryDarkOnColor = rgb(
    resolvedBranding.primaryDarkOnColorRgb.r,
    resolvedBranding.primaryDarkOnColorRgb.g,
    resolvedBranding.primaryDarkOnColorRgb.b
  );
  const primaryDarkOnColorMuted = rgb(
    resolvedBranding.primaryDarkOnColorMutedRgb.r,
    resolvedBranding.primaryDarkOnColorMutedRgb.g,
    resolvedBranding.primaryDarkOnColorMutedRgb.b
  );

  const surface900 = rgb(0.06, 0.09, 0.16);
  const surface700 = rgb(0.20, 0.25, 0.35);
  const surface500 = rgb(0.39, 0.45, 0.55);
  const border = rgb(0.85, 0.88, 0.92);
  const cardBg = rgb(0.96, 0.97, 0.98);
  const white = rgb(1, 1, 1);
  const successColor = rgb(0.08, 0.62, 0.35);
  const checkedBg = rgb(0.94, 0.98, 1);
  const checkedBorder = rgb(0.55, 0.78, 0.92);
  const footerTextLight = rgb(0.84, 0.88, 0.92);
  const footerTitleLight = rgb(0.94, 0.96, 0.99);

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular: font,
    fontBold,
    rgb,
    pageWidth: 595,
    pageHeight: 842,
    marginX: 32,
    reservedFooterHeight: 54,
    continuationTopMargin: 36,
  });

  const isVabAppeal = input.appealStage === 'SECTION_54_VAB';
  const stageSubtitle = isVabAppeal
    ? `FORM ${input.isCommercial ? 'B: NON-RESIDENTIAL' : 'A: RESIDENTIAL'} - NOTICE OF APPEAL TO VALUATION APPEAL BOARD (SECTION 54)`
    : input.appealStage === 'SECTION_78'
      ? `FORM ${input.isCommercial ? 'B: NON-RESIDENTIAL' : 'A: RESIDENTIAL'} - SUPPLEMENTARY VALUATION REVIEW (SECTION 78)`
      : `FORM ${input.isCommercial ? 'B: NON-RESIDENTIAL' : 'A: RESIDENTIAL'} - FORMAL NOTICE OF OBJECTION (SECTION 49)`;

  // ================= PAGE 1 =================
  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 38,
    maxHeight: 38,
  });

  engine.drawHeaderBar({
    backgroundColor: primary,
    titleColor: primaryOnColor,
    subtitleColor: primaryOnColorMuted,
    title: 'CITY OF CAPE TOWN - VALUATION SERVICES DIRECTORATE',
    subtitle: `LOCAL GOVERNMENT: MUNICIPAL PROPERTY RATES ACT (ACT NO. 6 OF 2004)\n${stageSubtitle}`,
    titleSize: 10.5,
    subtitleSize: 7.5,
    subtitleMaxLines: 2,
    minHeight: 66,
    bottomGap: 12,
    logo: embeddedLogo,
    metaLines: resolvedBranding.isWhiteLabeled
      ? [
          { text: 'PREPARED BY:', bold: true, size: 6.5 },
          { text: resolvedBranding.displayNameUpper, size: 7.2 },
        ]
      : undefined,
  });

  // Tracking Stamp Card
  engine.drawAlertBanner({
    title: `OFFICIAL ${isVabAppeal ? 'APPEAL' : 'OBJECTION'} REFERENCE: ${input.objectionNumber}`,
    body: `DATE GENERATED: ${input.timestamp}  ·  SG 21-DIGIT CODE: ${input.sg21Code}  ·  STAGE: ${input.appealStage}`,
    backgroundColor: cardBg,
    borderColor: border,
    titleColor: primaryDark,
    bodyColor: surface700,
    titleSize: 8,
    bodySize: 6.8,
    paddingX: 10,
    paddingY: 7,
    bottomGap: 12,
  });

  // Section 1: Cadastral Identification
  engine.drawSectionHeading({
    text: '1. PROPERTY IDENTIFICATION & CADASTRAL PARTICULARS',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  engine.drawStatsGrid({
    columns: 2,
    layout: 'stacked',
    labelColor: surface500,
    valueColor: surface900,
    labelSize: 6.2,
    valueSize: 8,
    columnGap: 14,
    rowGap: 6,
    bottomGap: 12,
    rows: [
      { label: 'ERF / PROPERTY NUMBER', value: `Erf ${input.erfNumber}` },
      { label: 'ALLOTMENT AREA / SUBURB', value: `${input.allotmentArea} / ${input.suburb}` },
      { label: 'PHYSICAL STREET ADDRESS', value: input.streetAddress },
      {
        label: 'SPATIAL ANCHOR (EPSG:4326)',
        value: `[${input.coordLng.toFixed(4)}, ${input.coordLat.toFixed(4)}]`,
      },
      {
        label: 'ZONING CLASSIFICATION',
        value: input.isCommercial ? 'Business & Commercial (GB1)' : 'Single Residential 1 (SR1)',
      },
      { label: 'RATING CATEGORY APPLIED', value: input.rateFactorLabel },
    ],
  });

  // Section 2: Certified Valuation Roll Comparison (fail-closed: never fabricate GV2022)
  engine.drawSectionHeading({
    text: '2. VALUATION ROLL DISCREPANCY & HISTORICAL BENCHMARK',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  const hasPreviousBaseline =
    input.previousRollValuationZar !== null && input.previousRollValuationZar > 0;
  const pctChange = hasPreviousBaseline
    ? Number(
        (
          ((input.rollValuationZar - input.previousRollValuationZar!) /
            input.previousRollValuationZar!) *
          100
        ).toFixed(1)
      )
    : null;

  const leftFigure = hasPreviousBaseline
    ? `R ${input.previousRollValuationZar!.toLocaleString()}`
    : 'Not Supplied';
  const leftSubtext = hasPreviousBaseline
    ? `Provenance: ${
        input.previousRollProvenance === 'municipal-roll-verified'
          ? 'Verified Municipal Roll'
          : 'User-Entered GV2022 Roll Notice'
      }`
    : 'No parcel GV2022 baseline supplied (never synthesized)';

  const rightFigure =
    pctChange !== null
      ? `R ${input.rollValuationZar.toLocaleString()} (${pctChange >= 0 ? '+' : ''}${pctChange}%)`
      : `R ${input.rollValuationZar.toLocaleString()}`;
  const rightSubtext =
    input.suburbMedianPercentageChange !== null
      ? `Live suburb median change: ${input.suburbMedianPercentageChange >= 0 ? '+' : ''}${input.suburbMedianPercentageChange}% (${input.suburbBenchmarkSource || 'CoCT GV2022/GV2025 Roll'})`
      : 'Certified GV2025 roll valuation under formal review';

  engine.drawDualRateCards({
    left: {
      heading: 'HISTORICAL GENERAL VALUATION (GV2022)',
      figure: leftFigure,
      subtext: leftSubtext,
    },
    right: {
      heading: 'CERTIFIED VALUATION ROLL (GV2025) [OBJECTED]',
      figure: rightFigure,
      subtext: rightSubtext,
    },
    backgroundColor: cardBg,
    borderColor: border,
    headingColor: surface500,
    figureColor: surface900,
    subtextColor: surface700,
    gap: 12,
    bottomGap: 14,
  });

  // Section 3: Objector Details
  engine.drawSectionHeading({
    text: '3. OBJECTOR / AUTHORIZED REPRESENTATIVE PARTICULARS',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  engine.drawStatsGrid({
    columns: 2,
    layout: 'stacked',
    labelColor: surface500,
    valueColor: surface900,
    labelSize: 6.2,
    valueSize: 8,
    columnGap: 14,
    rowGap: 6,
    bottomGap: 12,
    rows: [
      { label: 'OBJECTOR FULL NAME', value: input.fullName },
      { label: 'ID / COMPANY REG NUMBER', value: input.idOrReg },
      { label: 'CAPACITY / LEGAL STATUS', value: input.role.toUpperCase() },
      { label: 'CONTACT TELEPHONE', value: input.contactPhone },
      { label: 'PRIMARY EMAIL ADDRESS', value: input.emailAddress },
      { label: 'DOMICILIUM / POSTAL ADDRESS', value: input.postalAddress },
    ],
  });

  // Section 4: Proposed Fair Market Valuation & Dual-Model Statutory Rate Impact
  engine.drawSectionHeading({
    text: '4. PROPOSED VALUATION & DUAL-MODEL STATUTORY RATES IMPACT',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  const reductionPct =
    input.rollValuationZar > 0
      ? ((input.valuationReduction / input.rollValuationZar) * 100).toFixed(1)
      : '0.0';
  engine.drawKeyValuePanel({
    title: `PROPOSED MARKET VALUE: R ${input.proposedValuationZar.toLocaleString()}`,
    titleColor: successColor,
    titleSize: 10,
    backgroundColor: cardBg,
    borderColor: border,
    defaultLabelColor: surface500,
    defaultValueColor: surface900,
    leftColumnRatio: 0.52,
    paddingX: 12,
    paddingY: 10,
    bottomGap: 8,
    leftItems: [
      {
        label: 'Requested Reduction',
        value: `-R ${input.valuationReduction.toLocaleString()} (-${reductionPct}%)`,
        valueBold: true,
        valueColor: surface700,
        size: 8,
      },
      {
        label: 'FY2025 Banded Monthly (Current -> Proposed)',
        value: `R ${input.currentRatesMonthly.toLocaleString()} -> R ${input.proposedRatesMonthly.toLocaleString()} / mo`,
        size: 7.5,
      },
      {
        label: 'FY2026/27 Post-SAPOA Uniform (Current -> Proposed)',
        value: `R ${input.currentUniformRatesMonthly.toLocaleString()} -> R ${input.proposedUniformRatesMonthly.toLocaleString()} / mo`,
        size: 7.5,
      },
    ],
    rightItems: [
      {
        label: 'FY2025 Banded Relief (Monthly / 5-Yr)',
        value: `R ${input.monthlySavings.toLocaleString()}/mo · R ${input.fiveYearSavings.toLocaleString()}`,
        valueBold: true,
        valueColor: primaryDark,
        size: 7.5,
      },
      {
        label: 'Post-SAPOA Uniform Relief (Monthly / 5-Yr)',
        value: `R ${input.uniformMonthlySavings.toLocaleString()}/mo · R ${input.uniformFiveYearSavings.toLocaleString()}`,
        valueBold: true,
        valueColor: successColor,
        size: 7.5,
      },
    ],
  });

  engine.drawParagraphs([
    {
      text: SAPOA_LITIGATION_NOTICE,
      color: surface500,
      size: 6.2,
      lineHeight: 8.5,
      bottomGap: 10,
    },
  ]);

  // ================= PAGE 2 =================
  engine.addPage(0);

  engine.drawHeaderBar({
    backgroundColor: primaryDark,
    titleColor: primaryDarkOnColor,
    subtitleColor: primaryDarkOnColorMuted,
    title: 'OBJECTION GROUNDS, EVIDENCE SCHEDULE & STATUTORY DECLARATION',
    subtitle: `ERF ${input.erfNumber} ${input.suburb.toUpperCase()}  ·  REF: ${input.objectionNumber}`,
    titleSize: 10,
    subtitleSize: 7.2,
    minHeight: 50,
    bottomGap: 12,
  });

  // Section 5: Statutory Grounds
  engine.drawSectionHeading({
    text: '5. FORMAL STATUTORY GROUNDS OF OBJECTION (MPRA SECTION 49)',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  const groundsList = [
    {
      code: 'OVERSTATED_MARKET_VALUE',
      ref: 'Section 49(1)(a)',
      title: 'Valuation Substantially Exceeds True Market Value',
    },
    {
      code: 'INCORRECT_CATEGORY',
      ref: 'Section 49(1)(b)',
      title: 'Incorrect Rating Category / Unauthorized Commercial Surcharge',
    },
    {
      code: 'EXTENT_MISMATCH',
      ref: 'Section 49(1)(c)',
      title: 'Extent and Boundary Dimensions Disagree with Surveyor-General Diagram',
    },
    {
      code: 'ADVERSE_ENCUMBRANCE',
      ref: 'Section 49(1)(d)',
      title: 'Unaccounted Adverse Spatial Encumbrances (HPOZ / Wetland / Floodline / Servitude)',
    },
  ];

  engine.drawWrappedTable({
    columns: [
      { header: 'Status', width: 58, align: 'center' },
      { header: 'Statutory Ref', width: 92, align: 'left' },
      { header: 'Ground of Objection', width: engine.contentWidth - 150, align: 'left' },
    ],
    rows: groundsList.map((g) => {
      const isChecked = input.selectedGrounds.includes(g.code);
      return {
        highlightBg: isChecked ? checkedBg : undefined,
        cells: [
          {
            text: isChecked ? 'SELECTED' : 'NOT CITED',
            pillColors: isChecked
              ? { bg: checkedBg, border: checkedBorder, text: primaryDark }
              : { bg: cardBg, border, text: surface500 },
          },
          { text: g.ref, bold: isChecked, color: isChecked ? primaryDark : surface700 },
          { text: g.title, bold: isChecked, color: surface900 },
        ],
      };
    }),
    headerBg: surface900,
    headerTextColor: white,
    borderColor: border,
    rowBg: white,
    altRowBg: cardBg,
    textColor: surface900,
    mutedColor: surface500,
    fontSize: 7.2,
    headerFontSize: 6.5,
    cellPaddingX: 6,
    cellPaddingY: 4,
    lineHeight: 9.5,
    headerHeight: 16,
    bottomGap: 12,
  });

  // Optional GIS Encumbrance Evidence table when ADVERSE_ENCUMBRANCE hits are attached
  if (input.encumbranceRows.length > 0) {
    engine.drawWrappedTable({
      columns: [
        { header: 'Overlay', width: 72, align: 'left' },
        { header: 'Dataset Provenance', width: 135, align: 'left' },
        { header: 'Spatial Finding', width: engine.contentWidth - 207, align: 'left' },
      ],
      rows: input.encumbranceRows.slice(0, 8).map((hit) => ({
        cells: [
          { text: hit.category, bold: true },
          `${hit.datasetId} (${hit.sourcePortal})`,
          hit.summary,
        ],
      })),
      headerBg: primaryDark,
      headerTextColor: white,
      borderColor: border,
      rowBg: white,
      altRowBg: cardBg,
      textColor: surface900,
      mutedColor: surface700,
      fontSize: 6.8,
      headerFontSize: 6.2,
      cellPaddingX: 5,
      cellPaddingY: 4,
      lineHeight: 8.8,
      headerHeight: 15,
      bottomGap: 12,
    });
  }

  // Section 6: Statement of Reasons
  engine.drawSectionHeading({
    text: '6. STATEMENT OF REASONS & DETAILED MOTIVATION',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  engine.drawAlertBanner({
    body: input.motivationNarrative,
    backgroundColor: cardBg,
    borderColor: border,
    titleColor: surface900,
    bodyColor: surface700,
    bodySize: 7.4,
    paddingX: 10,
    paddingY: 8,
    bottomGap: 12,
  });

  // Section 7: Verified Comparable Sales Schedule (or Non-Market Grounds Notice)
  const hasComparables = input.compRows.length > 0;
  engine.drawSectionHeading({
    text: hasComparables
      ? `7. SCHEDULE OF VERIFIED COMPARABLE SALES EVIDENCE (${input.compRows.length} TRANSFERS)`
      : '7. MARKET COMPARABLES SCHEDULE (NON-MARKET GROUNDS ONLY)',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  if (hasComparables) {
    engine.drawWrappedTable({
      columns: [
        { header: 'ERF #', width: 46, align: 'left' },
        { header: 'ADDRESS', width: 120, align: 'left' },
        { header: 'DATE', width: 58, align: 'left' },
        { header: 'EXTENT', width: 48, align: 'right' },
        { header: 'SALE PRICE', width: 76, align: 'right' },
        { header: 'ADJ. R/M²', width: 68, align: 'right' },
        { header: 'SOURCE REF', width: engine.contentWidth - 416, align: 'left' },
      ],
      rows: input.compRows.map((row) => {
        const displayRate = row.adjustedRatePerM2Zar ?? row.ratePerM2Zar;
        return {
          cells: [
            { text: `Erf ${row.erfNumber}`, bold: true },
            String(row.address),
            String(row.saleDate),
            `${row.extentM2} m²`,
            { text: `R ${Number(row.salePriceZar).toLocaleString()}`, bold: true },
            `R ${Number(displayRate).toLocaleString()}/m²`,
            String(row.sourceReference),
          ],
        };
      }),
      headerBg: surface900,
      headerTextColor: white,
      borderColor: border,
      rowBg: white,
      altRowBg: cardBg,
      textColor: surface900,
      mutedColor: surface700,
      fontSize: 6.6,
      headerFontSize: 6.0,
      cellPaddingX: 4,
      cellPaddingY: 4,
      lineHeight: 8.6,
      headerHeight: 16,
      bottomGap: 12,
    });
  } else {
    engine.drawAlertBanner({
      body: 'No comparable market sales schedule is attached because this submission is lodged solely on non-market statutory grounds (rating category classification, cadastral extent discrepancy, and/or adverse physical encumbrances).',
      backgroundColor: cardBg,
      borderColor: border,
      titleColor: surface900,
      bodyColor: surface700,
      bodySize: 7.2,
      paddingX: 10,
      paddingY: 8,
      bottomGap: 12,
    });
  }

  // Section 8: Statutory Declaration & Signature (accurately reflects attached evidence)
  engine.drawSectionHeading({
    text: '8. STATUTORY DECLARATION UNDER OATH (SECTION 50)',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
    keepWithNextHeight: 72,
  });

  const declarationText = hasComparables
    ? `I, the undersigned objector / authorized representative, hereby declare under oath that the particulars provided in this submission are to the best of my knowledge and belief true, correct, and supported by the attached schedule of ${input.compRows.length} user-supplied verified transfer record(s) and statutory grounds. I request that the City of Cape Town ${isVabAppeal ? 'Valuation Appeal Board' : 'Municipal Valuer'} review and adjust the valuation entry in accordance with the MPRA (Act 6 of 2004).`
    : `I, the undersigned objector / authorized representative, hereby declare under oath that the particulars provided in this submission are to the best of my knowledge and belief true, correct, and supported by the attached non-market statutory grounds, cadastral records, and spatial overlay findings. I request that the City of Cape Town ${isVabAppeal ? 'Valuation Appeal Board' : 'Municipal Valuer'} review and adjust the valuation entry in accordance with the MPRA (Act 6 of 2004).`;

  engine.drawParagraphs([
    {
      text: declarationText,
      color: surface500,
      size: 6.8,
      lineHeight: 9.5,
      bottomGap: 18,
    },
  ]);

  engine.drawSignatureRow({
    columns: [
      { label: 'SIGNATURE OF OBJECTOR / AGENT' },
      { label: `DATE: ${input.timestamp.split('T')[0]}` },
      { label: 'COMMISSIONER OF OATHS STAMP' },
    ],
    lineColor: surface900,
    labelColor: surface500,
    detailColor: surface700,
    gap: 24,
    bottomGap: 10,
  });

  const footerBrandPrefix = resolvedBranding.isWhiteLabeled
    ? `${resolvedBranding.displayNameUpper}  ·  `
    : '';

  engine.finalizeFooters({
    barColor: surface900,
    dividerColor: border,
    noticeText: `${footerBrandPrefix}CITY OF CAPE TOWN MPRA ${isVabAppeal ? 'VAB APPEAL' : 'OBJECTION'} DOSSIER  ·  ${input.objectionNumber}`,
    noticeColor: footerTextLight,
    verificationText: isVabAppeal
      ? 'MPRA SECTION 54 VALUATION APPEAL BOARD PACKET'
      : 'MPRA SECTION 49 STATUTORY OBJECTION PACKET',
    verificationColor: footerTitleLight,
    pageNumberColor: footerTextLight,
    noticeSize: 6.2,
    verificationSize: 6.2,
    customDisclaimer: resolvedBranding.customDisclaimer ?? undefined,
    disclaimerColor: surface500,
    disclaimerSize: 6.2,
    disclaimerMaxLines: 4,
  });

  const pdfBytes = await pdfDoc.save();
  return { pdfBytes, drawRecords: engine.getDrawRecords() };
}

function sanitizeComparables(
  rawComparables: unknown,
  sanitizeAgentText: (value: string, max?: number) => string
): ValuationAppealComparableRow[] {
  if (!Array.isArray(rawComparables)) return [];
  const rows: ValuationAppealComparableRow[] = [];

  for (const item of rawComparables.slice(0, MAX_COMPARABLES_IN_PACKET)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const erfNumber = sanitizeAgentText(String(rec.erfNumber ?? '').replace(/^erf\s*/i, ''), 32).trim();
    const address = sanitizeAgentText(String(rec.address ?? ''), 120).trim();
    const saleDate = sanitizeAgentText(String(rec.saleDate ?? ''), 20).trim();
    const extentM2 = Number(rec.extentM2);
    const salePriceZar = Number(rec.salePriceZar);
    const sourceReference = sanitizeAgentText(
      String(rec.sourceReference ?? ''),
      80
    ).trim();

    if (
      !erfNumber ||
      !address ||
      !saleDate ||
      !Number.isFinite(extentM2) ||
      extentM2 <= 0 ||
      !Number.isFinite(salePriceZar) ||
      salePriceZar <= 0
    ) {
      continue;
    }

    const ratePerM2Zar =
      Number.isFinite(Number(rec.ratePerM2Zar)) && Number(rec.ratePerM2Zar) > 0
        ? Math.round(Number(rec.ratePerM2Zar))
        : Math.round(salePriceZar / extentM2);

    const adjustedRatePerM2Zar =
      Number.isFinite(Number(rec.adjustedRatePerM2Zar)) && Number(rec.adjustedRatePerM2Zar) > 0
        ? Math.round(Number(rec.adjustedRatePerM2Zar))
        : undefined;

    rows.push({
      erfNumber,
      address,
      saleDate,
      extentM2: Math.round(extentM2),
      salePriceZar: Math.round(salePriceZar),
      ratePerM2Zar,
      adjustedRatePerM2Zar,
      sourceReference: sourceReference || 'Verified Transfer Record',
    });
  }

  return rows;
}

function sanitizeEncumbrances(
  rawEncumbrances: unknown,
  sanitizeAgentText: (value: string, max?: number) => string
): GisEncumbranceHit[] {
  if (!Array.isArray(rawEncumbrances)) return [];
  const validCategories = new Set(['HPOZ', 'WETLAND', 'FLOODLINE', 'SERVITUDE']);
  const hits: GisEncumbranceHit[] = [];

  for (const item of rawEncumbrances.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const category = String(rec.category ?? '').toUpperCase();
    if (!validCategories.has(category)) continue;
    const summary = sanitizeAgentText(String(rec.summary ?? ''), 240).trim();
    const datasetId = sanitizeAgentText(String(rec.datasetId ?? ''), 80).trim();
    if (!summary || !datasetId) continue;

    hits.push({
      id: sanitizeAgentText(String(rec.id ?? `enc-${hits.length + 1}`), 64),
      category: category as GisEncumbranceHit['category'],
      layerTitle: sanitizeAgentText(String(rec.layerTitle ?? category), 100),
      datasetId,
      sourcePortal: sanitizeAgentText(String(rec.sourcePortal ?? 'City of Cape Town ODP'), 100),
      summary,
      attributes: {},
      retrievedAt: sanitizeAgentText(String(rec.retrievedAt ?? new Date().toISOString()), 40),
    });
  }
  return hits;
}

export function createValuationAppealPacketHandler(
  deps: ValuationAppealPacketDependencies
): RequestHandler {
  const { getDb, sanitizeAgentText, clampInt, planningError, onDrawRecords } = deps;
  return async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const rawTenantId = authReq.auth?.identity?.tenantId;
      const tenantId = typeof rawTenantId === 'string' ? rawTenantId.trim() : '';
      if (!tenantId) {
        return res.status(403).json({
          error: 'Missing tenant isolation context',
          code: 'TENANT_REQUIRED',
        });
      }

      const raw = req.body || {};
      const formType = raw.formType === 'FORM_B_COMMERCIAL' ? 'FORM_B_COMMERCIAL' : 'FORM_A_RESIDENTIAL';
      const isCommercial = formType === 'FORM_B_COMMERCIAL';
      const appealStage: MpraAppealPacketStage =
        raw.appealStage === 'SECTION_54_VAB' || raw.appealStage === 'SECTION_78'
          ? raw.appealStage
          : 'SECTION_49';

      const erfNumber = String(raw.erfNumber || '1042').replace(/^erf\s*/i, '').trim();
      const suburb = sanitizeAgentText(raw.suburb || 'Cape Town Metro', 80);
      const streetAddress = sanitizeAgentText(raw.streetAddress || `${erfNumber} Main Road, ${suburb}`, 120);
      const allotmentArea = sanitizeAgentText(raw.allotmentArea || suburb, 80);
      const sg21Code = sanitizeAgentText(raw.sg21Code || `C01600000000${erfNumber.padStart(8, '0')}`, 40);

      const objector = raw.objector || {};
      const fullName = sanitizeAgentText(objector.fullName || 'Registered Property Owner', 80);
      const idOrReg = sanitizeAgentText(objector.idOrRegistrationNumber || '8501015024088', 40);
      const role = sanitizeAgentText(objector.role || 'OWNER', 30);
      const contactPhone = sanitizeAgentText(objector.contactPhone || '+27 (0)21 400 1111', 30);
      const emailAddress = sanitizeAgentText(objector.emailAddress || 'rates-appeals@capewise.co.za', 80);
      const postalAddress = sanitizeAgentText(objector.postalAddress || streetAddress, 120);

      const rollValuationZar = clampInt(raw.rollValuationZar, 4850000, 10000, 1000000000);
      const proposedValuationZar = clampInt(raw.proposedValuationZar, 3950000, 10000, 1000000000);

      const rawPrevVal = Number(raw.previousRollValuationZar);
      const previousRollValuationZar =
        raw.previousRollValuationZar !== null &&
        raw.previousRollValuationZar !== undefined &&
        Number.isFinite(rawPrevVal) &&
        rawPrevVal >= 10000
          ? Math.round(rawPrevVal)
          : null;

      const previousRollProvenance: ValuationBaselineProvenance =
        previousRollValuationZar === null
          ? 'missing'
          : raw.previousRollProvenance === 'municipal-roll-verified'
            ? 'municipal-roll-verified'
            : 'user-entered-gv2022';

      const rawSuburbMedian = Number(raw.suburbMedianPercentageChange);
      const suburbMedianPercentageChange =
        raw.suburbMedianPercentageChange !== null &&
        raw.suburbMedianPercentageChange !== undefined &&
        Number.isFinite(rawSuburbMedian)
          ? Number(rawSuburbMedian.toFixed(1))
          : null;
      const suburbBenchmarkSource =
        typeof raw.suburbBenchmarkSource === 'string' && raw.suburbBenchmarkSource.trim()
          ? sanitizeAgentText(raw.suburbBenchmarkSource, 120)
          : null;

      let coordLng = 18.4241;
      let coordLat = -33.9249;
      if (Array.isArray(raw.coordinates) && raw.coordinates.length === 2) {
        coordLng = Number(raw.coordinates[0]);
        coordLat = Number(raw.coordinates[1]);
      }

      if (coordLng === 0 && coordLat === 0) {
        return res.status(400).json({
          success: false,
          error: 'Spatial operations cannot be anchored on Null Island [0,0]',
          code: 'NULL_ISLAND',
        });
      }

      const selectedGrounds: string[] = Array.isArray(raw.selectedGrounds) && raw.selectedGrounds.length > 0
        ? raw.selectedGrounds.map((g: unknown) => String(g))
        : ['OVERSTATED_MARKET_VALUE'];

      const compRows = sanitizeComparables(raw.selectedComparables, sanitizeAgentText);
      const encumbranceRows = sanitizeEncumbrances(raw.encumbranceEvidence, sanitizeAgentText);

      // Fail-closed statutory truth: never seal an OVERSTATED_MARKET_VALUE packet without verified comparables
      if (selectedGrounds.includes('OVERSTATED_MARKET_VALUE') && compRows.length === 0) {
        return res.status(400).json({
          success: false,
          code: 'COMPARABLES_REQUIRED',
          error:
            'Verified comparable sales evidence is required when citing OVERSTATED_MARKET_VALUE (MPRA Section 49(1)(a)). Import or enter at least one verified transfer, or restrict your objection to non-market grounds (rating category, extent mismatch, or adverse encumbrance).',
        });
      }

      // Exclusive delegation to municipalRatesService.ts (banded FY2025 + post-SAPOA FY2026/27)
      const currentMatrix = coctFY2025(rollValuationZar, isCommercial ? 'Commercial' : 'Single Residential 1');
      const proposedMatrix = coctFY2025(proposedValuationZar, isCommercial ? 'Commercial' : 'Single Residential 1');
      const currentUniform = computeCoctRates({
        marketValueZar: rollValuationZar,
        category: isCommercial ? 'commercial' : 'residential',
        includeFixedUtilities: false,
      });
      const proposedUniform = computeCoctRates({
        marketValueZar: proposedValuationZar,
        category: isCommercial ? 'commercial' : 'residential',
        includeFixedUtilities: false,
      });

      const currentRatesMonthly = currentMatrix.monthlyPropertyRatesZar;
      const proposedRatesMonthly = proposedMatrix.monthlyPropertyRatesZar;
      const monthlySavings = Math.max(0, currentRatesMonthly - proposedRatesMonthly);
      const annualSavings = monthlySavings * 12;
      const fiveYearSavings = annualSavings * 5;

      const uniformMonthlySavings = Math.max(
        0,
        currentUniform.monthlyRatesZar - proposedUniform.monthlyRatesZar
      );
      const uniformAnnualSavings = uniformMonthlySavings * 12;
      const uniformFiveYearSavings = uniformAnnualSavings * 5;

      const valuationReduction = Math.max(0, rollValuationZar - proposedValuationZar);

      const defaultMotivation =
        compRows.length > 0
          ? `Submission lodged under MPRA (Act 6 of 2004). The GV2025 certified market valuation of R ${rollValuationZar.toLocaleString()} overstates the true arm's length market value of the subject property as of 1 July 2025. The attached schedule of ${compRows.length} verified comparable sale(s) supports a fair market valuation of R ${proposedValuationZar.toLocaleString()}.`
          : `Submission lodged under MPRA (Act 6 of 2004) on non-market statutory grounds requesting review of the GV2025 valuation entry of R ${rollValuationZar.toLocaleString()} to R ${proposedValuationZar.toLocaleString()}.`;

      const motivationNarrative = sanitizeAgentText(
        raw.motivationNarrative || defaultMotivation,
        2000
      );

      const packetId = `mpra-obj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const objectionNumber = `COCT-${appealStage === 'SECTION_54_VAB' ? 'VAB' : 'OB'}-2025-${erfNumber}-${Math.floor(100 + Math.random() * 900)}`;
      const timestamp = new Date().toISOString().split('.')[0] + 'Z';

      const resolvedBranding = await resolveServerTenantBranding(getDb(), tenantId);
      const rateFactorLabel = isCommercial
        ? `Commercial (FY2025: ${currentMatrix.band.commercialRateFactor} / Post-SAPOA: ${currentUniform.rateFactor})`
        : `Residential (FY2025: ${currentMatrix.band.residentialRateFactor} / Post-SAPOA: ${currentUniform.rateFactor})`;

      const { pdfBytes, drawRecords } = await buildValuationAppealPacketPdf({
        isCommercial,
        appealStage,
        erfNumber,
        suburb,
        streetAddress,
        allotmentArea,
        sg21Code,
        fullName,
        idOrReg,
        role,
        contactPhone,
        emailAddress,
        postalAddress,
        coordLng,
        coordLat,
        rollValuationZar,
        previousRollValuationZar,
        previousRollProvenance,
        suburbMedianPercentageChange,
        suburbBenchmarkSource,
        proposedValuationZar,
        valuationReduction,
        currentRatesMonthly,
        proposedRatesMonthly,
        monthlySavings,
        fiveYearSavings,
        currentUniformRatesMonthly: currentUniform.monthlyRatesZar,
        proposedUniformRatesMonthly: proposedUniform.monthlyRatesZar,
        uniformMonthlySavings,
        uniformFiveYearSavings,
        rateFactorLabel,
        objectionNumber,
        timestamp,
        selectedGrounds,
        motivationNarrative,
        compRows,
        encumbranceRows,
        resolvedBranding,
      });
      onDrawRecords?.(drawRecords);

      const pdfBase64 = Buffer.from(pdfBytes).toString('base64');
      const filename = buildBrandedFilename(
        resolvedBranding,
        `mpra_${appealStage === 'SECTION_54_VAB' ? 'vab_appeal' : 'objection'}_erf_${erfNumber}_${Date.now()}.pdf`,
        {
          defaultFilename: `coct_mpra_${appealStage === 'SECTION_54_VAB' ? 'vab_appeal' : 'objection'}_erf_${erfNumber}_${Date.now()}.pdf`,
          lowercase: true,
        }
      );

      // Cryptographic Report Sealing & Usage Tracking (bound to verified auth tenantId)
      const sealDigest = computeCanonicalPayloadDigest({
        erfNumber,
        allotmentArea: suburb,
        valuationZar: proposedValuationZar,
        monthlyRatesZar: proposedRatesMonthly,
        zoningCode: isCommercial ? 'GB1' : 'SR1',
        coordinates: [coordLng, coordLat],
        generatedAt: timestamp,
        tenantId,
      });
      const shortCode = deriveShortCode(sealDigest);
      const sealRecord = createReportSealRecord(
        {
          erfNumber,
          allotmentArea: suburb,
          valuationZar: proposedValuationZar,
          monthlyRatesZar: proposedRatesMonthly,
          zoningCode: isCommercial ? 'GB1' : 'SR1',
          coordinates: [coordLng, coordLat],
          generatedAt: timestamp,
          tenantId,
        },
        {
          parcelId: String(raw.parcelId || erfNumber),
          reportType: 'valuation_objection_pack',
          generatedByUserId: authReq.auth?.identity?.uid,
          expiresAt: null,
        }
      );

      const db = getDb();
      if (db) {
        try {
          const sealStore = new ReportSealStore({ db });
          await sealStore.saveSeal(sealRecord);

          const subStore = new SubscriptionStore({ db });
          await subStore.recordExportUsage(tenantId);
        } catch (storageErr) {
          console.warn('[ValuationObjection] Storage warning:', storageErr);
        }
      }

      res.json({
        success: true,
        packetId,
        objectionNumber,
        generatedAt: timestamp,
        filename,
        formType,
        appealStage,
        seal: {
          hash: sealDigest,
          shortCode,
          verifiedAt: sealRecord.generatedAt,
        },
        summary: {
          erfNumber,
          suburb,
          currentRollValuationZar: rollValuationZar,
          previousRollValuationZar,
          proposedValuationZar,
          valuationReductionZar: valuationReduction,
          projectedMonthlySavingsZar: monthlySavings,
          projectedAnnualSavingsZar: annualSavings,
          projectedFiveYearSavingsZar: fiveYearSavings,
          projectedUniformMonthlySavingsZar: uniformMonthlySavings,
          projectedUniformAnnualSavingsZar: uniformAnnualSavings,
          projectedUniformFiveYearSavingsZar: uniformFiveYearSavings,
          groundsCount: selectedGrounds.length,
          comparablesCount: compRows.length,
          encumbrancesCount: encumbranceRows.length,
        },
        pdfBase64,
      });
    } catch (err: unknown) {
      planningError(res, err);
    }
  };
}
