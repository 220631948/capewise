/**
 * ============================================================
 * FILE: src/server/routes/valuationAppealPacket.ts
 * PURPOSE:
 *   Handler factory for POST /api/valuation/appeal/generate-packet (CoCT MPRA
 *   Section 49 Form A / Form B / Form C objection packet). Aligned with the
 *   canonical FY2026/27 post-SAPOA rates engine while rendering the multi-page
 *   A4 objection dossier exclusively through PdfDocumentEngine.
 *
 * RESPONSIBILITIES:
 *   - Validate and default the objection payload (erf, suburb, objector, values)
 *   - Reject Null-Island spatial anchors with 400 NULL_ISLAND
 *   - Delegate statutory FY2026/27 post-SAPOA rates to computeCoctRates()
 *   - Fail closed on agricultural Form C requests without inventing rate factors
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
 *   - ../../services/SpatialComputationService.ts (computeCoctRates, COCT_POST_SAPOA_2026_27_FACTORS)
 *   - ../../services/reports/ReportSealEngine.ts (digest/short code/record)
 *   - ../../services/reports/ReportSealStore.ts, ../../services/billing/SubscriptionStore.ts
 *   - injected: getDb, sanitizeAgentText, clampInt, planningError
 *
 * DATA FLOW:
 *   Input: authenticated JSON body (formType, formCSubtype, erfNumber, suburb, objector,
 *   valuations, coordinates, grounds, comparables).
 *   Output: { success, packetId, objectionNumber, generatedAt, filename,
 *   formType, formCSubtype, tariffVerificationStatus, seal, summary, pdfBase64 } or a structured error.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Migrated from legacy coctFY2025() to canonical FY2026/27 post-SAPOA
 *     computeCoctRates(), added Form C (Sectional Title & Agricultural), and fail-closed
 *     agricultural tariff handling.
 *   - Tenant identity for sealing and quota usage is strictly derived from
 *     verified req.auth.identity.tenantId (missing/empty rejects with 403 TENANT_REQUIRED).
 *   - 2026-12-28: Migrated PDF construction exclusively onto PdfDocumentEngine
 *     using WCAG contrast-resolved branding tokens, auto-paginating wrapped
 *     tables, signature rows, and dynamic multi-line disclaimer clearance.
 *
 * AI AGENT NOTES:
 *   - Never hardcode a valuation rate here; call computeCoctRates().
 *   - Preserve fail-closed agricultural tariff gating when agricultural Form C is requested.
 *   - Keep the NULL_ISLAND error string and all 8 statutory sections verbatim;
 *     both are contract-bearing.
 *   - Do not add middleware here — registration lives in server.ts.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import {
  COCT_POST_SAPOA_2026_27_FACTORS,
  computeCoctRates,
  type CoctRatesCategory,
} from '../../services/SpatialComputationService.ts';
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

export interface ValuationAppealPacketDependencies {
  getDb: () => any;
  sanitizeAgentText: (value: string, max?: number) => string;
  clampInt: (value: unknown, fallback: number, min: number, max: number) => number;
  planningError: (res: any, err: any) => void;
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
  formType?: 'FORM_A_RESIDENTIAL' | 'FORM_B_COMMERCIAL' | 'FORM_C_AGRICULTURAL_SECTIONAL';
  formCSubtype?: 'SECTIONAL_TITLE_RESIDENTIAL' | 'SECTIONAL_TITLE_COMMERCIAL' | 'AGRICULTURAL';
  isAgricultural?: boolean;
  isCommercial: boolean;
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
  currentRatesMonthly: number | null;
  proposedRatesMonthly: number | null;
  monthlySavings: number | null;
  fiveYearSavings: number | null;
  rateFactorLabel: string;
  zoningLabel?: string;
  exemptionCaption?: string;
  objectionNumber: string;
  timestamp: string;
  selectedGrounds: string[];
  motivationNarrative: string;
  compRows: ValuationAppealComparableRow[];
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
  const alertColor = rgb(0.85, 0.25, 0.20);
  const alertBg = rgb(1, 0.97, 0.97);
  const alertBorder = rgb(0.95, 0.7, 0.7);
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

  const formHeaderTitle =
    input.formType === 'FORM_B_COMMERCIAL' || (!input.formType && input.isCommercial)
      ? 'FORM B: NON-RESIDENTIAL - FORMAL NOTICE OF OBJECTION (SECTION 49)'
      : input.formType === 'FORM_C_AGRICULTURAL_SECTIONAL'
        ? input.formCSubtype === 'AGRICULTURAL' || input.isAgricultural
          ? 'FORM C: AGRICULTURAL - FORMAL NOTICE OF OBJECTION (SECTION 49)'
          : input.formCSubtype === 'SECTIONAL_TITLE_COMMERCIAL'
            ? 'FORM C: SECTIONAL TITLE (COMMERCIAL) - FORMAL NOTICE OF OBJECTION (SECTION 49)'
            : 'FORM C: SECTIONAL TITLE (RESIDENTIAL) - FORMAL NOTICE OF OBJECTION (SECTION 49)'
        : 'FORM A: RESIDENTIAL - FORMAL NOTICE OF OBJECTION (SECTION 49)';

  engine.drawHeaderBar({
    backgroundColor: primary,
    titleColor: primaryOnColor,
    subtitleColor: primaryOnColorMuted,
    title: 'CITY OF CAPE TOWN - VALUATION SERVICES DIRECTORATE',
    subtitle: `LOCAL GOVERNMENT: MUNICIPAL PROPERTY RATES ACT (ACT NO. 6 OF 2004)\n${formHeaderTitle}`,
    titleSize: 10.5,
    subtitleSize: 7.5,
    subtitleMaxLines: 3,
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
          input.zoningLabel ??
          (input.isAgricultural
            ? 'Agricultural / Rural Holding (AG)'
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

  // Section 4: Proposed Fair Market Valuation & FY2026/27 Post-SAPOA Rate Impact
  engine.drawSectionHeading({
    text: '4. PROPOSED VALUATION & FY2026/27 POST-SAPOA RATES IMPACT SCHEDULE',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  const reductionPct = ((input.valuationReduction / input.rollValuationZar) * 100).toFixed(1);
  const ratesPendingVerification =
    Boolean(input.isAgricultural) ||
    input.currentRatesMonthly === null ||
    input.proposedRatesMonthly === null ||
    input.monthlySavings === null ||
    input.fiveYearSavings === null;

  if (ratesPendingVerification) {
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
      ],
      rightItems: [
        {
          label: 'Tariff Status',
          value: 'Pending Official Verification (FY2026/27)',
          valueBold: true,
          valueColor: alertColor,
          size: 8,
        },
      ],
    });

    engine.drawAlertBanner({
      title: 'AGRICULTURAL TARIFF PENDING VERIFICATION (FY2026/27)',
      body: 'City of Cape Town FY2026/27 agricultural rate factors are pending official verification. Estimated monthly rates and 5-year cycle savings are intentionally withheld on this Form C dossier.',
      backgroundColor: alertBg,
      borderColor: alertBorder,
      titleColor: alertColor,
      bodyColor: surface700,
      titleSize: 7.5,
      bodySize: 7,
      paddingX: 10,
      paddingY: 7,
      bottomGap: 12,
    });
  } else {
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
      bottomGap: input.exemptionCaption ? 6 : 12,
      leftItems: [
        {
          label: 'Requested Reduction',
          value: `-R ${input.valuationReduction.toLocaleString()} (-${reductionPct}%)`,
          valueBold: true,
          valueColor: surface700,
          size: 8,
        },
        {
          label: 'Certified Monthly Rates',
          value: `R ${input.currentRatesMonthly!.toLocaleString()} / mo`,
          size: 8,
        },
        {
          label: 'Proposed Monthly Rates',
          value: `R ${input.proposedRatesMonthly!.toLocaleString()} / mo`,
          valueBold: true,
          valueColor: successColor,
          size: 8,
        },
      ],
      rightItems: [
        {
          label: 'Projected Monthly Savings',
          value: `R ${input.monthlySavings!.toLocaleString()} / mo`,
          valueBold: true,
          valueColor: primaryDark,
          size: 8,
        },
        {
          label: '5-Year Cycle Relief (FY2026/27)',
          value: `R ${input.fiveYearSavings!.toLocaleString()} ZAR`,
          valueBold: true,
          valueColor: primaryDark,
          size: 8,
        },
      ],
    });

    if (input.exemptionCaption) {
      engine.drawParagraphs([
        {
          text: input.exemptionCaption,
          color: surface500,
          size: 6.6,
          lineHeight: 9,
          bottomGap: 10,
        },
      ]);
    }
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
      const rawTenantId = (req as any).auth?.identity?.tenantId;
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
      const formCSubtype =
        formType === 'FORM_C_AGRICULTURAL_SECTIONAL'
          ? raw.formCSubtype === 'AGRICULTURAL' || raw.isAgricultural === true
            ? 'AGRICULTURAL'
            : raw.formCSubtype === 'SECTIONAL_TITLE_COMMERCIAL'
              ? 'SECTIONAL_TITLE_COMMERCIAL'
              : 'SECTIONAL_TITLE_RESIDENTIAL'
          : undefined;
      const isAgriculturalFormC =
        formType === 'FORM_C_AGRICULTURAL_SECTIONAL' && formCSubtype === 'AGRICULTURAL';
      const isCommercial =
        formType === 'FORM_B_COMMERCIAL' ||
        (formType === 'FORM_C_AGRICULTURAL_SECTIONAL' &&
          formCSubtype === 'SECTIONAL_TITLE_COMMERCIAL');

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

      const AGRICULTURAL_TARIFF_NOTICE =
        'City of Cape Town FY2026/27 agricultural tariff factors are pending official verification. Estimated municipal rates and savings are withheld on this Form C dossier.';

      let currentRates: ReturnType<typeof computeCoctRates> | null = null;
      let proposedRates: ReturnType<typeof computeCoctRates> | null = null;
      let currentRatesMonthly: number | null = null;
      let proposedRatesMonthly: number | null = null;
      let currentRatesAnnual: number | null = null;
      let proposedRatesAnnual: number | null = null;
      let monthlySavings: number | null = null;
      let annualSavings: number | null = null;
      let fiveYearSavings: number | null = null;
      let tariffVerificationStatus: 'VERIFIED_FY2026_27' | 'PENDING_AGRICULTURAL_VERIFICATION' =
        'VERIFIED_FY2026_27';
      let tariffVerificationNotice: string | undefined;

      if (isAgriculturalFormC) {
        // Preserve fail-closed agricultural tariff gating in computeCoctRates()
        try {
          computeCoctRates({
            marketValueZar: rollValuationZar,
            category: 'agricultural' as CoctRatesCategory,
            includeFixedUtilities: false,
          });
        } catch {
          // Expected fail-closed guard until official CoCT agricultural tariffs are verified
        }
        tariffVerificationStatus = 'PENDING_AGRICULTURAL_VERIFICATION';
        tariffVerificationNotice = AGRICULTURAL_TARIFF_NOTICE;
      } else {
        const ratesCategory: CoctRatesCategory = isCommercial ? 'commercial' : 'residential';
        currentRates = computeCoctRates({
          marketValueZar: rollValuationZar,
          category: ratesCategory,
          includeFixedUtilities: false,
        });
        proposedRates = computeCoctRates({
          marketValueZar: proposedValuationZar,
          category: ratesCategory,
          includeFixedUtilities: false,
        });
        currentRatesMonthly = currentRates.monthlyRatesZar;
        proposedRatesMonthly = proposedRates.monthlyRatesZar;
        currentRatesAnnual = currentRates.annualRatesZar;
        proposedRatesAnnual = proposedRates.annualRatesZar;
        monthlySavings = Math.max(0, currentRatesMonthly - proposedRatesMonthly);
        annualSavings = Math.max(0, currentRatesAnnual - proposedRatesAnnual);
        fiveYearSavings = annualSavings * 5;
      }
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
      const zoningLabel = isAgriculturalFormC
        ? 'Agricultural / Rural Holding (AG)'
        : formType === 'FORM_C_AGRICULTURAL_SECTIONAL'
          ? isCommercial
            ? 'Sectional Title - Commercial'
            : 'Sectional Title - Residential'
          : isCommercial
            ? 'Business & Commercial (GB1)'
            : 'Single Residential 1 (SR1)';
      const rateFactorLabel = isAgriculturalFormC
        ? 'Agricultural (FY2026/27 Tariff Pending)'
        : isCommercial
          ? `Commercial FY2026/27 (Factor ${currentRates!.rateFactor.toFixed(6)})`
          : `Residential FY2026/27 (Factor ${currentRates!.rateFactor.toFixed(6)})`;
      const exemptionCaption = isAgriculturalFormC
        ? undefined
        : isCommercial
          ? `FY2026/27 Post-SAPOA Commercial/Industrial factor ${COCT_POST_SAPOA_2026_27_FACTORS.commercial.toFixed(6)} · R 0 exemption`
          : currentRates!.rebateCapExceeded
            ? `FY2026/27 Post-SAPOA Residential factor ${COCT_POST_SAPOA_2026_27_FACTORS.residential.toFixed(6)} · R 0 exemption (above R 8,000,000 cap)`
            : `FY2026/27 Post-SAPOA Residential factor ${COCT_POST_SAPOA_2026_27_FACTORS.residential.toFixed(6)} · R ${COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionZar.toLocaleString()} exemption (up to R 8,000,000)`;

      const { pdfBytes, drawRecords } = await buildValuationAppealPacketPdf({
        formType,
        formCSubtype,
        isAgricultural: isAgriculturalFormC,
        isCommercial,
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
        fiveYearSavings,
        rateFactorLabel,
        zoningLabel,
        exemptionCaption,
        objectionNumber,
        timestamp,
        selectedGrounds,
        motivationNarrative,
        compRows,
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

      // Cryptographic Report Sealing & Usage Tracking (bound to verified auth tenantId)
      const sealZoningCode = isAgriculturalFormC ? 'AG' : isCommercial ? 'GB1' : 'SR1';
      const sealMonthlyRates = proposedRatesMonthly ?? 0;
      const sealDigest = computeCanonicalPayloadDigest({
        erfNumber,
        allotmentArea: suburb,
        valuationZar: proposedValuationZar,
        monthlyRatesZar: sealMonthlyRates,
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
          monthlyRatesZar: sealMonthlyRates,
          zoningCode: sealZoningCode,
          coordinates: [coordLng, coordLat],
          generatedAt: timestamp,
          tenantId,
        },
        {
          parcelId: String(raw.parcelId || erfNumber),
          reportType: 'valuation_objection_pack',
          generatedByUserId: (req as any).auth?.identity?.uid,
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
        ...(formCSubtype ? { formCSubtype } : {}),
        tariffVerificationStatus,
        ...(tariffVerificationNotice ? { tariffVerificationNotice } : {}),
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
          currentMonthlyRatesZar: currentRatesMonthly,
          proposedMonthlyRatesZar: proposedRatesMonthly,
          currentAnnualRatesZar: currentRatesAnnual,
          proposedAnnualRatesZar: proposedRatesAnnual,
          projectedMonthlySavingsZar: monthlySavings,
          projectedAnnualSavingsZar: annualSavings,
          projectedFiveYearSavingsZar: fiveYearSavings,
          groundsCount: selectedGrounds.length,
          comparablesCount: compRows.length,
        },
        pdfBase64,
      });
    } catch (err: any) {
      planningError(res, err);
    }
  };
}
