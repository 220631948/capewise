/**
 * ============================================================
 * FILE: src/server/routes/valuationAppealPacket.ts
 * PURPOSE:
 *   Handler factory for POST /api/valuation/appeal/generate-packet (CoCT MPRA
 *   Section 49 Form A / Form B objection packet). Preserves validation order,
 *   default values, seal computation, usage tracking, response shape, and error
 *   contract while rendering the multi-page A4 objection dossier exclusively
 *   through PdfDocumentEngine.
 *
 * RESPONSIBILITIES:
 *   - Validate and default the objection payload (erf, suburb, objector, values)
 *   - Reject Null-Island spatial anchors with 400 NULL_ISLAND
 *   - Delegate statutory rates to coctFY2025() (never hardcode rates)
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

import type { RequestHandler } from 'express';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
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
import {
  isValidComparableDate,
  isValidSourceReference,
} from '../../lib/comparableEvidenceValidation.ts';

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
  sourceReference: string;
}

export interface ValuationAppealPdfBuildInput {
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
  previousValuationZar: number | null;
  rollValuationZar: number;
  proposedValuationZar: number;
  suburbMedianPercentageChange: number | null;
  suburbBenchmarkSource: string | null;
  valuationReduction: number;
  currentRatesMonthly: number;
  proposedRatesMonthly: number;
  monthlySavings: number;
  fiveYearSavings: number;
  rateFactorLabel: string;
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

  engine.drawHeaderBar({
    backgroundColor: primary,
    titleColor: primaryOnColor,
    subtitleColor: primaryOnColorMuted,
    title: 'CITY OF CAPE TOWN - VALUATION SERVICES DIRECTORATE',
    subtitle: `LOCAL GOVERNMENT: MUNICIPAL PROPERTY RATES ACT (ACT NO. 6 OF 2004)\nFORM ${input.isCommercial ? 'B: NON-RESIDENTIAL' : 'A: RESIDENTIAL'} - FORMAL NOTICE OF OBJECTION (SECTION 49)`,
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
        value: input.isCommercial ? 'Business & Commercial (GB1)' : 'Single Residential 1 (SR1)',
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

  const previousValuationZar =
    typeof input.previousValuationZar === 'number' && Number.isFinite(input.previousValuationZar)
      ? input.previousValuationZar
      : null;
  const suburbMedianPercentageChange =
    typeof input.suburbMedianPercentageChange === 'number' &&
    Number.isFinite(input.suburbMedianPercentageChange)
      ? input.suburbMedianPercentageChange
      : null;

  const pctChangeFromBaseline =
    previousValuationZar !== null && previousValuationZar > 0
      ? Number(
          (
            ((input.rollValuationZar - previousValuationZar) / previousValuationZar) *
            100
          ).toFixed(1)
        )
      : null;
  const pctBadge =
    pctChangeFromBaseline !== null
      ? ` (${pctChangeFromBaseline >= 0 ? '+' : ''}${pctChangeFromBaseline}% vs GV2022)`
      : '';
  const suburbBenchmarkSubtext =
    suburbMedianPercentageChange !== null
      ? `Live CoCT suburb roll median change: ${suburbMedianPercentageChange >= 0 ? '+' : ''}${suburbMedianPercentageChange}%`
      : 'Subject valuation entry under formal Section 49 objection';

  engine.drawDualRateCards({
    left: {
      heading: 'HISTORICAL GENERAL VALUATION (GV2022)',
      figure:
        previousValuationZar !== null
          ? `R ${previousValuationZar.toLocaleString()}`
          : 'Not supplied',
      subtext:
        previousValuationZar !== null
          ? 'User-supplied / certified GV2022 baseline valuation'
          : 'Omitted (non-market ground objection)',
    },
    right: {
      heading: 'CERTIFIED VALUATION ROLL (GV2025) [OBJECTED]',
      figure: `R ${input.rollValuationZar.toLocaleString()}${pctBadge}`,
      subtext: suburbBenchmarkSubtext,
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
    bottomGap: 12,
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
        value: `R ${input.currentRatesMonthly.toLocaleString()} / mo`,
        size: 8,
      },
      {
        label: 'Proposed Monthly Rates',
        value: `R ${input.proposedRatesMonthly.toLocaleString()} / mo`,
        valueBold: true,
        valueColor: successColor,
        size: 8,
      },
    ],
    rightItems: [
      {
        label: 'Projected Monthly Savings',
        value: `R ${input.monthlySavings.toLocaleString()} / mo`,
        valueBold: true,
        valueColor: primaryDark,
        size: 8,
      },
      {
        label: '5-Year Cycle Relief',
        value: `R ${input.fiveYearSavings.toLocaleString()} ZAR`,
        valueBold: true,
        valueColor: primaryDark,
        size: 8,
      },
    ],
  });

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

  // Section 7: Comparable Sales Schedule (or Non-Market Evidence Statement)
  const citesMarketValue = input.selectedGrounds.includes('OVERSTATED_MARKET_VALUE');
  const hasUserComparables = input.compRows.length > 0;

  engine.drawSectionHeading({
    text: hasUserComparables
      ? '7. SCHEDULE OF USER-SUPPLIED VERIFIED COMPARABLE SALES EVIDENCE'
      : '7. SCHEDULE OF SUPPORTING EVIDENCE (NON-MARKET GROUNDS)',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  if (hasUserComparables) {
    engine.drawWrappedTable({
      columns: [
        { header: 'ERF #', width: 48, align: 'left' },
        { header: 'ADDRESS / SUBURB', width: 130, align: 'left' },
        { header: 'SALE DATE', width: 58, align: 'left' },
        { header: 'EXTENT', width: 48, align: 'right' },
        { header: 'SALE PRICE', width: 78, align: 'right' },
        { header: 'RATE / M²', width: 64, align: 'right' },
        { header: 'DEED / SOURCE REF', width: engine.contentWidth - 426, align: 'left' },
      ],
      rows: input.compRows.map((row) => ({
        cells: [
          { text: `Erf ${row.erfNumber}`, bold: true },
          String(row.address),
          String(row.saleDate),
          `${row.extentM2} m²`,
          { text: `R ${Number(row.salePriceZar).toLocaleString()}`, bold: true },
          `R ${Number(row.ratePerM2Zar).toLocaleString()}/m²`,
          String(row.sourceReference),
        ],
      })),
      headerBg: surface900,
      headerTextColor: white,
      borderColor: border,
      rowBg: white,
      altRowBg: cardBg,
      textColor: surface900,
      mutedColor: surface700,
      fontSize: 6.8,
      headerFontSize: 6.1,
      cellPaddingX: 4,
      cellPaddingY: 4,
      lineHeight: 8.8,
      headerHeight: 16,
      bottomGap: 12,
    });
  } else {
    engine.drawAlertBanner({
      title: 'NON-MARKET STATUTORY GROUNDS SUBMISSION',
      body: 'No comparable market sales schedule is attached because this Section 49 objection relies solely on non-market statutory grounds (rating category, cadastral extent, or physical encumbrances). Attach the relevant supporting records (zoning certificate, Surveyor-General diagram, or servitude documentation) upon municipal lodgement.',
      backgroundColor: cardBg,
      borderColor: border,
      titleColor: primaryDark,
      bodyColor: surface700,
      titleSize: 7.4,
      bodySize: 7,
      paddingX: 10,
      paddingY: 8,
      bottomGap: 12,
    });
  }

  // Section 8: Statutory Declaration & Signature
  engine.drawSectionHeading({
    text: '8. STATUTORY DECLARATION UNDER OATH (SECTION 50)',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
    keepWithNextHeight: 72,
  });

  const oathDeclarationText =
    citesMarketValue || hasUserComparables
      ? 'I, the undersigned objector / authorized representative, hereby declare under oath that the particulars and user-supplied comparable sales evidence schedule (including all cited Deeds Office or third-party source references) provided in this objection are to the best of my knowledge and belief true, correct, and verifiable. I request that the City of Cape Town Municipal Valuer review and adjust the valuation entry in accordance with Section 51 of the MPRA (Act 6 of 2004).'
      : 'I, the undersigned objector / authorized representative, hereby declare under oath that the property particulars, statutory grounds, and statement of reasons provided in this objection are to the best of my knowledge and belief true and correct. No comparable market sales evidence is relied upon in this submission. I request that the City of Cape Town Municipal Valuer review and adjust the valuation entry in accordance with Section 51 of the MPRA (Act 6 of 2004).';

  engine.drawParagraphs([
    {
      text: oathDeclarationText,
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
      const formType = raw.formType === 'FORM_B_COMMERCIAL' ? 'FORM_B_COMMERCIAL' : 'FORM_A_RESIDENTIAL';
      const isCommercial = formType === 'FORM_B_COMMERCIAL';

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

      const currentMatrix = coctFY2025(rollValuationZar, isCommercial ? 'Commercial' : 'Single Residential 1');
      const proposedMatrix = coctFY2025(proposedValuationZar, isCommercial ? 'Commercial' : 'Single Residential 1');

      const currentRatesMonthly = currentMatrix.monthlyPropertyRatesZar;
      const proposedRatesMonthly = proposedMatrix.monthlyPropertyRatesZar;
      const monthlySavings = Math.max(0, currentRatesMonthly - proposedRatesMonthly);
      const annualSavings = monthlySavings * 12;
      const fiveYearSavings = annualSavings * 5;
      const valuationReduction = Math.max(0, rollValuationZar - proposedValuationZar);

      const selectedGrounds: string[] = Array.isArray(raw.selectedGrounds)
        ? raw.selectedGrounds
            .filter((g: unknown): g is string => typeof g === 'string' && g.trim().length > 0)
            .map((g: string) => g.trim())
        : ['OVERSTATED_MARKET_VALUE'];

      if (selectedGrounds.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'At least one MPRA Section 49 statutory ground must be selected.',
          code: 'STATUTORY_GROUND_REQUIRED',
        });
      }

      const citesMarketValue = selectedGrounds.includes('OVERSTATED_MARKET_VALUE');

      const rawPreviousVal = raw.previousValuationZar ?? raw.gv2022ValuationZar;
      const parsedPreviousVal =
        rawPreviousVal !== undefined && rawPreviousVal !== null && rawPreviousVal !== ''
          ? Number(rawPreviousVal)
          : null;
      const previousValuationZar =
        parsedPreviousVal !== null && Number.isFinite(parsedPreviousVal) && parsedPreviousVal > 0
          ? Math.round(parsedPreviousVal)
          : null;

      if (citesMarketValue && previousValuationZar === null) {
        return res.status(400).json({
          success: false,
          error:
            'A verified GV2022 baseline valuation (previousValuationZar) is required when citing Overstated Market Value (Section 49(1)(a)).',
          code: 'GV2022_BASELINE_REQUIRED',
        });
      }

      const rawComparables = Array.isArray(raw.selectedComparables) ? raw.selectedComparables : [];
      const compRows: ValuationAppealComparableRow[] = [];

      for (let i = 0; i < rawComparables.length; i += 1) {
        const row = rawComparables[i] || {};
        const compErf = sanitizeAgentText(String(row.erfNumber ?? '').replace(/^erf\s*/i, '').trim(), 40);
        const compAddress = sanitizeAgentText(String(row.address ?? '').trim(), 120);
        const compSaleDate = sanitizeAgentText(String(row.saleDate ?? '').trim(), 20);
        const compExtent = Number(row.extentM2);
        const compPrice = Number(row.salePriceZar);
        const rawSourceRef =
          typeof row.sourceReference === 'string' && row.sourceReference.trim().length > 0
            ? row.sourceReference
            : typeof row.deedReference === 'string'
              ? row.deedReference
              : '';
        const compSourceRef = sanitizeAgentText(rawSourceRef.trim(), 120);

        if (
          !compErf ||
          compAddress.length < 3 ||
          !isValidComparableDate(compSaleDate) ||
          !Number.isFinite(compExtent) ||
          compExtent <= 0 ||
          !Number.isFinite(compPrice) ||
          compPrice <= 0 ||
          !isValidSourceReference(compSourceRef)
        ) {
          return res.status(400).json({
            success: false,
            error: `Comparable sale row ${i + 1} is incomplete or missing a valid Deeds Office / source reference.`,
            code: 'INVALID_COMPARABLE_EVIDENCE',
          });
        }

        const computedRate = Math.round(compPrice / compExtent);
        compRows.push({
          erfNumber: compErf,
          address: compAddress,
          saleDate: compSaleDate,
          extentM2: Math.round(compExtent),
          salePriceZar: Math.round(compPrice),
          ratePerM2Zar:
            Number.isFinite(Number(row.ratePerM2Zar)) && Number(row.ratePerM2Zar) > 0
              ? Math.round(Number(row.ratePerM2Zar))
              : computedRate,
          sourceReference: compSourceRef,
        });
      }

      if (citesMarketValue && compRows.length === 0) {
        return res.status(400).json({
          success: false,
          error:
            'At least one verified comparable sale with a Deeds Office or source reference is required when citing Overstated Market Value (Section 49(1)(a)).',
          code: 'VERIFIED_COMPARABLES_REQUIRED',
        });
      }

      const rawSuburbMedian = raw.suburbMedianPercentageChange;
      const suburbMedianPercentageChange =
        typeof rawSuburbMedian === 'number' && Number.isFinite(rawSuburbMedian)
          ? Number(rawSuburbMedian.toFixed(1))
          : null;
      const suburbBenchmarkSource =
        typeof raw.suburbBenchmarkSource === 'string' && raw.suburbBenchmarkSource.trim().length > 0
          ? sanitizeAgentText(raw.suburbBenchmarkSource.trim(), 120)
          : null;

      const defaultMotivation = citesMarketValue
        ? `Objection lodged under Section 49 of the MPRA (Act 6 of 2004). The GV2025 certified market valuation of R ${rollValuationZar.toLocaleString()} overstates the fair arm's length market value of the subject property as of 1 July 2025. User-supplied verified comparable sales support a proposed valuation of R ${proposedValuationZar.toLocaleString()}.`
        : `Objection lodged under Section 49 of the MPRA (Act 6 of 2004) on non-market statutory grounds against the GV2025 roll entry of R ${rollValuationZar.toLocaleString()}.`;

      const motivationNarrative = sanitizeAgentText(
        raw.motivationNarrative || defaultMotivation,
        2000
      );

      const packetId = `mpra-obj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const objectionNumber = `COCT-OB-2025-${erfNumber}-${Math.floor(100 + Math.random() * 900)}`;
      const timestamp = new Date().toISOString().split('.')[0] + 'Z';

      const resolvedBranding = await resolveServerTenantBranding(getDb(), tenantId);
      const rateFactorLabel = isCommercial
        ? `Commercial (Factor ${currentMatrix.band.commercialRateFactor})`
        : `Residential (Factor ${currentMatrix.band.residentialRateFactor})`;

      const { pdfBytes, drawRecords } = await buildValuationAppealPacketPdf({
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
        previousValuationZar,
        rollValuationZar,
        proposedValuationZar,
        suburbMedianPercentageChange,
        suburbBenchmarkSource,
        valuationReduction,
        currentRatesMonthly,
        proposedRatesMonthly,
        monthlySavings,
        fiveYearSavings,
        rateFactorLabel,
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
        seal: {
          hash: sealDigest,
          shortCode,
          verifiedAt: sealRecord.generatedAt,
        },
        provenance: {
          rollValuationSource: 'User-supplied / City of Cape Town GV2025 Certified Roll',
          previousValuationSource:
            previousValuationZar !== null
              ? 'User-supplied GV2022 baseline valuation'
              : 'Not supplied (non-market grounds)',
          comparablesProvenance:
            compRows.length > 0
              ? 'user_supplied_verified'
              : 'not_applicable_non_market_grounds',
          comparableSourceReferences: compRows.map((c) => c.sourceReference),
          suburbMedianPercentageChange,
          suburbBenchmarkSource,
          ratesCalculationSource: 'coctFY2025 (src/services/municipalRatesService.ts)',
        },
        summary: {
          erfNumber,
          suburb,
          previousRollValuationZar: previousValuationZar,
          currentRollValuationZar: rollValuationZar,
          proposedValuationZar,
          valuationReductionZar: valuationReduction,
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
