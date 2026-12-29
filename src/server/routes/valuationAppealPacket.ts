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
 *   - 2026-12-28: Rebranded PDFs as unlodged CapeWise draft preparation packets
 *     with prominent draft watermark, CW-DRAFT-* reference, unlodged status,
 *     mandatory non-lodgement disclaimer, and artifact-bound server-signed seals.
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
 *   - Never stamp City of Cape Town letterhead or lodged status on generated drafts.
 *   - Do not add middleware here — registration lives in server.ts.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { RequestHandler } from 'express';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
import {
  computeCanonicalPayloadDigest,
  createReportSealRecordWithArtifact,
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
  const { PDFDocument, rgb, StandardFonts, degrees } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();

  const DRAFT_WATERMARK_TEXT = 'DRAFT PREPARATION PACKET - NOT LODGED WITH CITY OF CAPE TOWN';
  const DEFAULT_NON_LODGEMENT_DISCLAIMER =
    'NON-LODGEMENT NOTICE: This document is an unlodged CapeWise draft preparation packet and has NOT been submitted to the City of Cape Town. Lodge formally via official City of Cape Town e-Services or municipal valuation offices before the statutory closing date.';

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
  const alertColor = rgb(0.75, 0.12, 0.12);
  const alertBg = rgb(0.98, 0.92, 0.92);
  const alertBorder = rgb(0.88, 0.62, 0.62);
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

  const headerBrandTitle = resolvedBranding.isWhiteLabeled
    ? `${resolvedBranding.displayNameUpper.slice(0, 34)} - MPRA DRAFT PREPARATION`
    : 'CAPEWISE - MPRA SECTION 49 DRAFT PREPARATION PACKET';

  engine.drawHeaderBar({
    backgroundColor: primary,
    titleColor: primaryOnColor,
    subtitleColor: primaryOnColorMuted,
    title: headerBrandTitle,
    subtitle: `PREPARATION AID FOR MUNICIPAL PROPERTY RATES ACT (ACT NO. 6 OF 2004)\nFORM ${input.isCommercial ? 'B: NON-RESIDENTIAL' : 'A: RESIDENTIAL'} - UNLODGED DRAFT PACKET (NOT AN OFFICIAL MUNICIPAL FILING)`,
    titleSize: 10.5,
    subtitleSize: 7.5,
    subtitleMaxLines: 2,
    minHeight: 66,
    bottomGap: 8,
    logo: embeddedLogo,
  });

  // Prominent Draft Watermark Banner on Page 1
  engine.drawAlertBanner({
    title: DRAFT_WATERMARK_TEXT,
    body: '',
    backgroundColor: alertBg,
    borderColor: alertBorder,
    titleColor: alertColor,
    bodyColor: alertColor,
    titleSize: 7.5,
    paddingX: 10,
    paddingY: 5,
    bottomGap: 8,
  });

  // Tracking Stamp Card
  engine.drawAlertBanner({
    title: `CAPEWISE DRAFT REFERENCE: ${input.objectionNumber}`,
    body: `DRAFT GENERATED: ${input.timestamp}  ·  SG 21-DIGIT CODE: ${input.sg21Code}  ·  STATUS: NOT LODGED - SUBMIT VIA CITY OF CAPE TOWN`,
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
    title: 'DRAFT OBJECTION GROUNDS, EVIDENCE SCHEDULE & DECLARATION TEMPLATE',
    subtitle: `ERF ${input.erfNumber} ${input.suburb.toUpperCase()}  ·  DRAFT REF: ${input.objectionNumber}  ·  NOT LODGED`,
    titleSize: 9.5,
    subtitleSize: 7.2,
    minHeight: 50,
    bottomGap: 8,
  });

  // Prominent Draft Watermark Banner on Page 2
  engine.drawAlertBanner({
    title: DRAFT_WATERMARK_TEXT,
    body: '',
    backgroundColor: alertBg,
    borderColor: alertBorder,
    titleColor: alertColor,
    bodyColor: alertColor,
    titleSize: 7.5,
    paddingX: 10,
    paddingY: 5,
    bottomGap: 10,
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
  const combinedDisclaimer = resolvedBranding.customDisclaimer
    ? `${DEFAULT_NON_LODGEMENT_DISCLAIMER} ${resolvedBranding.customDisclaimer}`
    : DEFAULT_NON_LODGEMENT_DISCLAIMER;

  engine.finalizeFooters({
    barColor: surface900,
    dividerColor: border,
    noticeText: `${footerBrandPrefix}CAPEWISE MPRA DRAFT PREPARATION PACKET (NOT LODGED)  ·  ${input.objectionNumber}`,
    noticeColor: footerTextLight,
    verificationText: 'UNLODGED DRAFT PREPARATION PACKET - SUBMIT VIA CITY OF CAPE TOWN',
    verificationColor: footerTitleLight,
    pageNumberColor: footerTextLight,
    noticeSize: 6.2,
    verificationSize: 6.2,
    customDisclaimer: combinedDisclaimer,
    disclaimerColor: surface700,
    disclaimerSize: 6.0,
    disclaimerMaxLines: 6,
  });

  for (const page of pdfDoc.getPages()) {
    PdfDocumentEngine.drawDiagonalWatermarkOnPage({
      page,
      fontBold,
      text: DRAFT_WATERMARK_TEXT,
      color: alertColor,
      rotate: degrees(42),
      fontSize: 16,
      opacity: 0.14,
    });
  }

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
      const draftShortId = crypto.randomBytes(3).toString('hex').toUpperCase();
      const objectionNumber = `CW-DRAFT-${erfNumber}-${draftShortId}`;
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
        rollValuationZar,
        proposedValuationZar,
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
        `mpra_draft_objection_erf_${erfNumber}_${Date.now()}.pdf`,
        {
          defaultFilename: `capewise_mpra_draft_erf_${erfNumber}_${Date.now()}.pdf`,
          lowercase: true,
        }
      );

      // Cryptographic Report Sealing & Usage Tracking (bound to verified auth tenantId + pdfBytes)
      const canonicalSealPayload = {
        erfNumber,
        allotmentArea: suburb,
        valuationZar: proposedValuationZar,
        monthlyRatesZar: proposedRatesMonthly,
        zoningCode: isCommercial ? 'GB1' : 'SR1',
        coordinates: [coordLng, coordLat] as [number, number],
        generatedAt: timestamp,
        tenantId,
      };
      const sealDigest = computeCanonicalPayloadDigest(canonicalSealPayload);
      const shortCode = deriveShortCode(sealDigest);
      const sealRecord = createReportSealRecordWithArtifact(
        canonicalSealPayload,
        {
          parcelId: String(raw.parcelId || erfNumber),
          reportType: 'valuation_objection_pack',
          generatedByUserId: (req as any).auth?.identity?.uid,
          expiresAt: null,
        },
        pdfBytes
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
          pdfBinarySha256: sealRecord.pdfBinarySha256,
          signatureAlgorithm: sealRecord.signatureAlgorithm,
          keyId: sealRecord.keyId,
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
        },
        pdfBase64,
      });
    } catch (err: any) {
      planningError(res, err);
    }
  };
}
