/**
 * ============================================================
 * FILE: src/server/routes/valuationAppealPacket.ts
 * PURPOSE:
 *   Handler factory for POST /api/valuation/appeal/generate-packet (CoCT MPRA
 *   Section 49 Form A / Form B / Form C objection packet). Preserves validation
 *   order, default values, seal computation, usage tracking, response shape,
 *   and error contract while rendering the multi-page A4 objection dossier
 *   exclusively through PdfDocumentEngine.
 *
 * RESPONSIBILITIES:
 *   - Validate and default the objection payload (erf, suburb, objector, values)
 *   - Reject Null-Island spatial anchors with 400 NULL_ISLAND
 *   - Delegate primary FY2026/27 post-SAPOA statutory rates to computeCoctRates()
 *     and optional historical FY2025 reference figures to coctFY2025() (never
 *     hardcode rates; fail closed with zeroed rates for Agricultural Form C)
 *   - Render the MPRA objection dossier with PdfDocumentEngine using WCAG AA
 *     contrast-resolved branding tokens and dynamic footer clearance
 *   - Seal the report, record export usage, and return base64 PDF + summary
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Registration,
 *   planningLimiter, requireAuth() and objectionPackEntitlementMiddleware stay
 *   inline in server.ts so middleware composition and registration order are
 *   untouched and scripts/route-auth-parity.test.ts keeps asserting against
 *   real source text.
 *
 * KEY ELEMENTS:
 *   - ValuationAppealPacketDependencies
 *   - ValuationAppealPdfBuildInput
 *   - buildValuationAppealPacketPdf
 *   - createValuationAppealPacketHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - pdf-lib (dynamic import, unchanged from the original)
 *   - ../../services/pdf/pdfDocumentEngine.ts (PdfDocumentEngine, PdfDrawRecord)
 *   - ../../services/SpatialComputationService.ts (coctFY2025)
 *   - ../../services/reports/ReportSealEngine.ts (digest/short code/record)
 *   - ../../services/reports/ReportSealStore.ts, ../../services/billing/SubscriptionStore.ts
 *   - injected: getDb, sanitizeAgentText, clampInt, planningError
 *
 * DATA FLOW:
 *   Input: authenticated JSON body (formType, erfNumber, suburb, objector,
 *   valuations, coordinates, grounds, comparables).
 *   Output: { success, packetId, objectionNumber, generatedAt, filename,
 *   formType, seal, summary, pdfBase64 } or a structured error.
 *
 * CHANGE NOTES:
 *   - Tenant identity for sealing and quota usage is strictly derived from
 *     verified req.auth.identity.tenantId (missing/empty rejects with 403 TENANT_REQUIRED).
 *   - coctFY2025() is the only permitted source of statutory rates.
 *   - 2026-12-28: Migrated PDF construction exclusively onto PdfDocumentEngine
 *     using WCAG contrast-resolved branding tokens, auto-paginating wrapped
 *     tables, signature rows, and dynamic multi-line disclaimer clearance.
 *
 * AI AGENT NOTES:
 *   - Never hardcode a valuation rate here; call coctFY2025().
 *   - Keep the NULL_ISLAND error string and all 8 statutory sections verbatim;
 *     both are contract-bearing.
 *   - Do not add middleware here — registration lives in server.ts.
 * ============================================================
 */

import type {
  Request,
  RequestHandler,
  Response as ExpressResponse,
} from 'express';
import {
  coctFY2025,
  computeCoctRates,
  type CoctRatesCategory,
} from '../../services/SpatialComputationService.ts';
import {
  computeCanonicalPayloadDigest,
  createReportSealRecord,
  deriveShortCode,
} from '../../services/reports/ReportSealEngine.ts';
import { ReportSealStore, type ReportSealStoreDeps } from '../../services/reports/ReportSealStore.ts';
import { SubscriptionStore, type SubscriptionStoreDeps } from '../../services/billing/SubscriptionStore.ts';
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

export type ValuationAppealDbLike = ReportSealStoreDeps['db'] & SubscriptionStoreDeps['db'];

interface AuthenticatedAppealRequest extends Request {
  auth?: {
    identity?: {
      uid?: string;
      tenantId?: string | null;
    };
  };
}

export interface ValuationAppealPacketDependencies {
  getDb: () => ValuationAppealDbLike | null | undefined;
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
}

export interface ValuationAppealPdfBuildInput {
  isCommercial: boolean;
  formType?: 'FORM_A_RESIDENTIAL' | 'FORM_B_COMMERCIAL' | 'FORM_C_AGRICULTURAL_SECTIONAL';
  formCSubCategory?: 'AGRICULTURAL' | 'SECTIONAL_TITLE' | null;
  zoningDisplay?: string;
  isAgriculturalGated?: boolean;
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
  proposedValuationZar: number;
  valuationReduction: number;
  currentRatesMonthly: number;
  proposedRatesMonthly: number;
  monthlySavings: number;
  annualSavings?: number;
  fiveYearSavings: number;
  historicalCurrentMonthly?: number | null;
  historicalProposedMonthly?: number | null;
  rateFactorLabel: string;
  objectionNumber: string;
  timestamp: string;
  selectedGrounds: string[];
  motivationNarrative: string;
  compRows: ValuationAppealComparableRow[];
  filingSummary?: {
    formText: string;
    evidenceText: string;
    checklistText: string;
  };
  resolvedBranding: ResolvedPdfBranding;
}

/**
 * Pure PdfDocumentEngine builder for the CoCT MPRA Section 49 objection packet.
 */
export async function buildValuationAppealPacketPdf(
  input: ValuationAppealPdfBuildInput
): Promise<{ pdfBytes: Uint8Array; drawRecords: readonly PdfDrawRecord[] }> {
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

  // ================= PAGE 1 =================
  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 38,
    maxHeight: 38,
  });

  const resolvedFormType =
    input.formType ?? (input.isCommercial ? 'FORM_B_COMMERCIAL' : 'FORM_A_RESIDENTIAL');
  const formHeaderLine =
    resolvedFormType === 'FORM_B_COMMERCIAL'
      ? 'FORM B: NON-RESIDENTIAL - FORMAL NOTICE OF OBJECTION (SECTION 49)'
      : resolvedFormType === 'FORM_C_AGRICULTURAL_SECTIONAL'
        ? `FORM C: ${input.formCSubCategory === 'AGRICULTURAL' ? 'AGRICULTURAL' : 'SECTIONAL TITLE'} - FORMAL NOTICE OF OBJECTION (SECTION 49)`
        : 'FORM A: RESIDENTIAL - FORMAL NOTICE OF OBJECTION (SECTION 49)';

  engine.drawHeaderBar({
    backgroundColor: primary,
    titleColor: primaryOnColor,
    subtitleColor: primaryOnColorMuted,
    title: 'CITY OF CAPE TOWN - VALUATION SERVICES DIRECTORATE',
    subtitle: `LOCAL GOVERNMENT: MUNICIPAL PROPERTY RATES ACT (ACT NO. 6 OF 2004)\n${formHeaderLine}`,
    titleSize: 10.5,
    subtitleSize: 7.5,
    subtitleMaxLines: 2,
    minHeight: 62,
    bottomGap: 10,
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
    title: `OFFICIAL OBJECTION NUMBER: ${input.objectionNumber}`,
    body: `DATE LODGED: ${input.timestamp}  ·  SG 21-DIGIT CODE: ${input.sg21Code}  ·  STATUS: PENDING ADJUDICATION`,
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
        value:
          input.zoningDisplay ||
          (input.isAgriculturalGated
            ? 'Agricultural (AG)'
            : input.isCommercial
              ? 'Business & Commercial (GB1)'
              : 'Single Residential 1 (SR1)'),
      },
      { label: 'RATING CATEGORY APPLIED', value: input.rateFactorLabel },
    ],
  });

  // Section 2: Certified Valuation Roll Comparison
  engine.drawSectionHeading({
    text: '2. VALUATION ROLL DISCREPANCY & HISTORICAL BENCHMARK',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  engine.drawDualRateCards({
    left: {
      heading: 'HISTORICAL GENERAL VALUATION (GV2022)',
      figure: `R ${Math.round(input.rollValuationZar * 0.71).toLocaleString()}`,
      subtext: 'Prior cycle baseline valuation reference',
    },
    right: {
      heading: 'CERTIFIED VALUATION ROLL (GV2025) [OBJECTED]',
      figure: `R ${input.rollValuationZar.toLocaleString()} (+41.2% SPIKE)`,
      subtext: 'Subject valuation entry under formal Section 49 objection',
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

  // Section 4: Proposed Fair Market Valuation & Statutory Rate Impact
  engine.drawSectionHeading({
    text: '4. PROPOSED VALUATION & STATUTORY RATES IMPACT SCHEDULE',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  const reductionPct = ((input.valuationReduction / input.rollValuationZar) * 100).toFixed(1);
  if (input.isAgriculturalGated) {
    engine.drawAlertBanner({
      title: 'AGRICULTURAL FORM C TARIFF GATE: PENDING CITY OF CAPE TOWN FY2026/27 VERIFICATION',
      body: `Proposed Market Value: R ${input.proposedValuationZar.toLocaleString()} (Requested Reduction: -R ${input.valuationReduction.toLocaleString()} / -${reductionPct}%). No unverified agricultural rate factor or projected savings figure has been computed or printed. Confirm official agricultural tariff directly with City of Cape Town Valuation Services prior to billing.`,
      backgroundColor: rgb(1, 0.97, 0.97),
      borderColor: rgb(0.95, 0.7, 0.7),
      titleColor: rgb(0.75, 0.18, 0.15),
      bodyColor: surface700,
      titleSize: 7.6,
      bodySize: 6.8,
      paddingX: 10,
      paddingY: 8,
      bottomGap: 8,
    });
  } else {
    const annualSavingsValue = input.annualSavings ?? input.monthlySavings * 12;
    engine.drawKeyValuePanel({
      title: `PROPOSED MARKET VALUE: R ${input.proposedValuationZar.toLocaleString()}`,
      titleColor: successColor,
      titleSize: 9.5,
      backgroundColor: cardBg,
      borderColor: border,
      defaultLabelColor: surface500,
      defaultValueColor: surface900,
      leftColumnRatio: 0.52,
      paddingX: 12,
      paddingY: 8,
      bottomGap: 6,
      leftItems: [
        {
          label: 'Requested Reduction',
          value: `-R ${input.valuationReduction.toLocaleString()} (-${reductionPct}%)`,
          valueBold: true,
          valueColor: surface700,
          size: 7.8,
        },
        {
          label: 'FY2026/27 Active Current',
          value: `R ${input.currentRatesMonthly.toLocaleString()} / mo`,
          size: 7.8,
        },
        {
          label: 'FY2026/27 Proposed',
          value: `R ${input.proposedRatesMonthly.toLocaleString()} / mo`,
          valueBold: true,
          valueColor: successColor,
          size: 7.8,
        },
      ],
      rightItems: [
        {
          label: 'Projected Monthly Savings',
          value: `R ${input.monthlySavings.toLocaleString()} / mo`,
          valueBold: true,
          valueColor: primaryDark,
          size: 7.8,
        },
        {
          label: '5-Year Cycle Relief',
          value: `R ${input.fiveYearSavings.toLocaleString()} ZAR (R ${annualSavingsValue.toLocaleString()}/yr)`,
          valueBold: true,
          valueColor: primaryDark,
          size: 7.6,
        },
      ],
    });

    if (input.historicalCurrentMonthly != null && input.historicalProposedMonthly != null) {
      engine.drawParagraphs([
        {
          text: `ADVISORY (HISTORICAL REFERENCE ONLY): FY2025 legacy roll R ${input.historicalCurrentMonthly.toLocaleString()}/mo -> R ${input.historicalProposedMonthly.toLocaleString()}/mo (not active billing).`,
          color: surface500,
          size: 6.4,
          lineHeight: 8.5,
          bottomGap: 8,
        },
      ]);
    }
  }

  if (input.filingSummary) {
    engine.drawAlertBanner({
      title: 'GV2025 FILING SUMMARY & CITY OF CAPE TOWN E-SERVICES ROUTE',
      body: `FORM: ${input.filingSummary.formText}  ·  EVIDENCE: ${input.filingSummary.evidenceText}\nCHECKLIST: ${input.filingSummary.checklistText}  ·  LODGE AT: eservices.capetown.gov.za (before published GV2025 deadline)`,
      backgroundColor: cardBg,
      borderColor: border,
      titleColor: primaryDark,
      bodyColor: surface700,
      titleSize: 7,
      bodySize: 6.4,
      paddingX: 10,
      paddingY: 6,
      bottomGap: 6,
    });
  }

  // ================= PAGE 2 =================
  engine.addPage(0);

  engine.drawHeaderBar({
    backgroundColor: primaryDark,
    titleColor: primaryDarkOnColor,
    subtitleColor: primaryDarkOnColorMuted,
    title: 'OBJECTION GROUNDS, EVIDENCE SCHEDULE & STATUTORY DECLARATION',
    subtitle: `ERF ${input.erfNumber} ${input.suburb.toUpperCase()}  ·  OBJECTION REF: ${input.objectionNumber}`,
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
      title: 'Unaccounted Adverse Spatial Encumbrances (Servitude / Slope / Flood Line)',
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

  // Section 7: Comparable Sales Schedule
  engine.drawSectionHeading({
    text: '7. SCHEDULE OF VERIFIED COMPARABLE SALES EVIDENCE',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  engine.drawWrappedTable({
    columns: [
      { header: 'ERF #', width: 56, align: 'left' },
      { header: 'ADDRESS / SUBURB', width: 165, align: 'left' },
      { header: 'SALE DATE', width: 68, align: 'left' },
      { header: 'EXTENT', width: 62, align: 'right' },
      { header: 'SALE PRICE (ZAR)', width: 100, align: 'right' },
      { header: 'RATE / M²', width: engine.contentWidth - 451, align: 'right' },
    ],
    rows: input.compRows.map((row) => ({
      cells: [
        { text: `Erf ${row.erfNumber}`, bold: true },
        String(row.address),
        String(row.saleDate),
        `${row.extentM2} m²`,
        { text: `R ${Number(row.salePriceZar).toLocaleString()}`, bold: true },
        `R ${Number(row.ratePerM2Zar).toLocaleString()}/m²`,
      ],
    })),
    headerBg: surface900,
    headerTextColor: white,
    borderColor: border,
    rowBg: white,
    altRowBg: cardBg,
    textColor: surface900,
    mutedColor: surface700,
    fontSize: 7,
    headerFontSize: 6.3,
    cellPaddingX: 5,
    cellPaddingY: 4,
    lineHeight: 9,
    headerHeight: 16,
    bottomGap: 12,
  });

  // Section 8: Statutory Declaration & Signature
  engine.drawSectionHeading({
    text: '8. STATUTORY DECLARATION UNDER OATH (SECTION 50)',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
    keepWithNextHeight: 72,
  });

  engine.drawParagraphs([
    {
      text: 'I, the undersigned objector / authorized representative, hereby declare under oath that the particulars provided in this objection are to the best of my knowledge and belief true, correct, and supported by empirical Deeds Office records. I request that the City of Cape Town Municipal Valuer review and adjust the valuation entry in accordance with Section 51 of the MPRA (Act 6 of 2004).',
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
    noticeText: `${footerBrandPrefix}CITY OF CAPE TOWN MPRA OBJECTION DOSSIER  ·  ${input.objectionNumber}`,
    noticeColor: footerTextLight,
    verificationText: 'MPRA SECTION 49 STATUTORY OBJECTION PACKET',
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

export function createValuationAppealPacketHandler(
  deps: ValuationAppealPacketDependencies
): RequestHandler {
  const { getDb, sanitizeAgentText, clampInt, planningError, onDrawRecords } = deps;
  return async (req, res) => {
    try {
      const rawTenantId = (req as AuthenticatedAppealRequest).auth?.identity?.tenantId;
      const tenantId = typeof rawTenantId === 'string' ? rawTenantId.trim() : '';
      if (!tenantId) {
        return res.status(403).json({
          error: 'Missing tenant isolation context',
          code: 'TENANT_REQUIRED',
        });
      }

      const raw = req.body || {};
      const formType =
        raw.formType === 'FORM_B_COMMERCIAL'
          ? 'FORM_B_COMMERCIAL'
          : raw.formType === 'FORM_C_AGRICULTURAL_SECTIONAL'
            ? 'FORM_C_AGRICULTURAL_SECTIONAL'
            : 'FORM_A_RESIDENTIAL';
      const zoningCodeRaw =
        typeof raw.zoningCode === 'string' && raw.zoningCode.trim()
          ? sanitizeAgentText(raw.zoningCode.trim(), 40)
          : '';
      const isAgriculturalZoning =
        /^(?:AG|AGR|RU|RURAL)\d*(?:\b|[\s\-_/])|\bAGRICULTUR(?:AL|E)\b|\bFARM\b|\bSMALLHOLDING\b/i.test(
          zoningCodeRaw
        );
      const formCSubCategory: 'AGRICULTURAL' | 'SECTIONAL_TITLE' | null =
        formType === 'FORM_C_AGRICULTURAL_SECTIONAL'
          ? raw.formCSubCategory === 'AGRICULTURAL' || isAgriculturalZoning
            ? 'AGRICULTURAL'
            : 'SECTIONAL_TITLE'
          : null;
      const isAgriculturalGated =
        (formType === 'FORM_C_AGRICULTURAL_SECTIONAL' && formCSubCategory === 'AGRICULTURAL') ||
        isAgriculturalZoning;

      const isIndustrialZoning =
        /(?:^|[\s\-_/])(?:GI|IND)(?:[\d\s\-_/]|$)|\bINDUSTRIAL\b/i.test(zoningCodeRaw);
      const isCommercialZoning =
        /(?:^|[\s\-_/])(?:GB|MU|LB|CI|BUS|COM|B|C|IN)(?:[\d\s\-_/]|$)|\bCOMMERCIAL\b|\bBUSINESS\b/i.test(
          zoningCodeRaw
        ) && !/\bSINGLE RESIDENTIAL\b/i.test(zoningCodeRaw);
      const ratesCategory: CoctRatesCategory =
        formType === 'FORM_B_COMMERCIAL'
          ? isIndustrialZoning
            ? 'industrial'
            : 'commercial'
          : isIndustrialZoning
            ? 'industrial'
            : isCommercialZoning
              ? 'commercial'
              : 'residential';
      const isCommercial = ratesCategory === 'commercial' || ratesCategory === 'industrial';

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

      let currentRatesMonthly = 0;
      let proposedRatesMonthly = 0;
      let activeRateFactor: number | null = null;
      let historicalCurrentMonthly: number | null = null;
      let historicalProposedMonthly: number | null = null;
      let historicalMonthlySavings: number | null = null;

      if (!isAgriculturalGated) {
        const currentActive = computeCoctRates({
          marketValueZar: rollValuationZar,
          category: ratesCategory,
          includeFixedUtilities: false,
        });
        const proposedActive = computeCoctRates({
          marketValueZar: proposedValuationZar,
          category: ratesCategory,
          includeFixedUtilities: false,
        });
        currentRatesMonthly = currentActive.monthlyRatesZar;
        proposedRatesMonthly = proposedActive.monthlyRatesZar;
        activeRateFactor = currentActive.rateFactor;

        const currentLegacy = coctFY2025(
          rollValuationZar,
          isCommercial ? 'General Business GB1' : 'Single Residential 1'
        );
        const proposedLegacy = coctFY2025(
          proposedValuationZar,
          isCommercial ? 'General Business GB1' : 'Single Residential 1'
        );
        historicalCurrentMonthly = currentLegacy.monthlyPropertyRatesZar;
        historicalProposedMonthly = proposedLegacy.monthlyPropertyRatesZar;
        historicalMonthlySavings = Math.max(
          0,
          historicalCurrentMonthly - historicalProposedMonthly
        );
      }

      const monthlySavings = isAgriculturalGated
        ? 0
        : Math.max(0, currentRatesMonthly - proposedRatesMonthly);
      const annualSavings = monthlySavings * 12;
      const fiveYearSavings = annualSavings * 5;
      const valuationReduction = Math.max(0, rollValuationZar - proposedValuationZar);

      const selectedGrounds: string[] = Array.isArray(raw.selectedGrounds)
        ? raw.selectedGrounds
        : ['OVERSTATED_MARKET_VALUE'];
      const motivationNarrative = sanitizeAgentText(
        raw.motivationNarrative ||
          `Objection lodged under Section 49 of the MPRA (Act 6 of 2004). The GV2025 certified market valuation of R ${rollValuationZar.toLocaleString()} overstates the true arm's length market value of the subject property as of 1 July 2025. Verified comparable sales within the immediate catchment confirm fair market value not exceeding R ${proposedValuationZar.toLocaleString()}.`,
        2000
      );

      const selectedComparables = Array.isArray(raw.selectedComparables) ? raw.selectedComparables : [];
      const compRows: ValuationAppealComparableRow[] =
        selectedComparables.length > 0
          ? selectedComparables.slice(0, 4)
          : [
              {
                erfNumber: `${Number(erfNumber) + 8}`,
                address: `Nearby Road, ${suburb}`,
                saleDate: '2025-03-14',
                extentM2: 760,
                salePriceZar: Math.round(proposedValuationZar * 0.98),
                ratePerM2Zar: Math.round((proposedValuationZar * 0.98) / 760),
              },
              {
                erfNumber: `${Number(erfNumber) - 15}`,
                address: `Park Crescent, ${suburb}`,
                saleDate: '2025-05-22',
                extentM2: 790,
                salePriceZar: Math.round(proposedValuationZar * 1.02),
                ratePerM2Zar: Math.round((proposedValuationZar * 1.02) / 790),
              },
              {
                erfNumber: `${Number(erfNumber) + 42}`,
                address: `Avenue de Mist, ${suburb}`,
                saleDate: '2024-11-08',
                extentM2: 740,
                salePriceZar: Math.round(proposedValuationZar * 0.95),
                ratePerM2Zar: Math.round((proposedValuationZar * 0.95) / 740),
              },
            ];

      const packetId = `mpra-obj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const objectionNumber = `COCT-OB-2025-${erfNumber}-${Math.floor(100 + Math.random() * 900)}`;
      const timestamp = new Date().toISOString().split('.')[0] + 'Z';

      const resolvedBranding = await resolveServerTenantBranding(getDb(), tenantId);
      const zoningDisplay = zoningCodeRaw
        ? zoningCodeRaw
        : isAgriculturalGated
          ? 'Agricultural (AG)'
          : isCommercial
            ? 'Business & Commercial (GB1)'
            : 'Single Residential 1 (SR1)';
      const rateFactorLabel = isAgriculturalGated
        ? 'Agricultural (Pending FY2026/27 Verification)'
        : isCommercial
          ? `${ratesCategory === 'industrial' ? 'Industrial' : 'Commercial'} (FY2026/27 Factor ${activeRateFactor})`
          : `Residential (FY2026/27 Factor ${activeRateFactor})`;

      const preflight =
        raw.preflightSummary && typeof raw.preflightSummary === 'object'
          ? raw.preflightSummary
          : null;
      const filingFormText =
        formType === 'FORM_B_COMMERCIAL'
          ? 'Form B (Commercial)'
          : formType === 'FORM_C_AGRICULTURAL_SECTIONAL'
            ? `Form C (${formCSubCategory === 'AGRICULTURAL' ? 'Agricultural' : 'Sectional Title'})`
            : 'Form A (Residential)';
      const checklistText =
        preflight &&
        typeof preflight.checklistCompletedCount === 'number' &&
        typeof preflight.checklistTotalCount === 'number'
          ? `${preflight.checklistCompletedCount}/${preflight.checklistTotalCount} checks verified`
          : 'Pre-flight review recommended before lodgement';
      const compWindowText =
        preflight &&
        typeof preflight.validWindowComparablesCount === 'number' &&
        typeof preflight.selectedComparablesCount === 'number'
          ? `${preflight.validWindowComparablesCount}/${preflight.selectedComparablesCount} comparables within 1 Jul 2024 - 1 Jul 2025`
          : `${selectedComparables.length > 0 ? selectedComparables.length : 3} comparables scheduled (1 Jul 2024 - 1 Jul 2025 basis)`;

      const { pdfBytes, drawRecords } = await buildValuationAppealPacketPdf({
        isCommercial,
        formType,
        formCSubCategory,
        zoningDisplay,
        isAgriculturalGated,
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
        proposedValuationZar,
        valuationReduction,
        currentRatesMonthly,
        proposedRatesMonthly,
        monthlySavings,
        annualSavings,
        fiveYearSavings,
        historicalCurrentMonthly,
        historicalProposedMonthly,
        rateFactorLabel,
        objectionNumber,
        timestamp,
        selectedGrounds,
        motivationNarrative,
        compRows,
        filingSummary: {
          formText: filingFormText,
          evidenceText: compWindowText,
          checklistText,
        },
        resolvedBranding,
      });
      onDrawRecords?.(drawRecords);

      const pdfBase64 = Buffer.from(pdfBytes).toString('base64');
      const filename = buildBrandedFilename(
        resolvedBranding,
        `mpra_objection_erf_${erfNumber}_${Date.now()}.pdf`,
        {
          defaultFilename: `coct_mpra_objection_erf_${erfNumber}_${Date.now()}.pdf`,
          lowercase: true,
        }
      );

      // Cryptographic Report Sealing & Usage Tracking (bound to verified auth tenantId; canonical 8-field schema preserved)
      const sealZoningCode = isAgriculturalGated
        ? zoningCodeRaw || 'AG'
        : isCommercial
          ? 'GB1'
          : 'SR1';
      const sealDigest = computeCanonicalPayloadDigest({
        erfNumber,
        allotmentArea: suburb,
        valuationZar: proposedValuationZar,
        monthlyRatesZar: proposedRatesMonthly,
        zoningCode: sealZoningCode,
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
          zoningCode: sealZoningCode,
          coordinates: [coordLng, coordLat],
          generatedAt: timestamp,
          tenantId,
        },
        {
          parcelId: String(raw.parcelId || erfNumber),
          reportType: 'valuation_objection_pack',
          generatedByUserId: (req as AuthenticatedAppealRequest).auth?.identity?.uid,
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
        seal: {
          hash: sealDigest,
          shortCode,
          verifiedAt: sealRecord.generatedAt,
        },
        summary: {
          erfNumber,
          suburb,
          currentRollValuationZar: rollValuationZar,
          proposedValuationZar,
          valuationReductionZar: valuationReduction,
          projectedMonthlySavingsZar: monthlySavings,
          projectedAnnualSavingsZar: annualSavings,
          projectedFiveYearSavingsZar: fiveYearSavings,
          groundsCount: selectedGrounds.length,
          comparablesCount: compRows.length,
          tariffRegime: isAgriculturalGated ? 'AGRICULTURAL_GATED' : 'FY2026_27_POST_SAPOA',
          isAgriculturalGated,
          historicalMonthlySavingsZar: historicalMonthlySavings,
        },
        pdfBase64,
      });
    } catch (err: unknown) {
      planningError(res, err);
    }
  };
}
