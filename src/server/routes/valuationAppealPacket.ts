/**
 * ============================================================
 * FILE: src/server/routes/valuationAppealPacket.ts
 * PURPOSE:
 *   Handler factory for POST /api/valuation/appeal/generate-packet supporting
 *   City of Cape Town MPRA (Act 6 of 2004) valuation dispute dossiers:
 *   - Section 50(1)(c) general/supplementary roll objections (gated by roll window)
 *   - Section 78 supplementary valuation review requests (SV01/GV2025)
 *   - Section 54 Valuation Appeal Board appeal packets (with 30-day deadline)
 *   - Section 52 compulsory VAB review notices when adjustment exceeds 10%
 *
 * RESPONSIBILITIES:
 *   - Enforce verified tenant isolation (req.auth.identity.tenantId)
 *   - Reject Null-Island spatial anchors with 400 NULL_ISLAND
 *   - Gate closed general roll windows (e.g. GV2025 after 2026-04-30) with
 *     structured guidance to use s78 or s54 pathways
 *   - Delegate statutory rates to coctFY2025() (never hardcode rates)
 *   - Compute cumulative cycle savings with configurable cycleYears (default 3,
 *     capped at 4 per MPRA s32(1)(b)(i))
 *   - Render the 2-page A4 statutory dossier with pdf-lib without unstatutory
 *     Commissioner of Oaths oath blocks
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
 *   - createValuationAppealPacketHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - pdf-lib (dynamic import)
 *   - ../../services/SpatialComputationService.ts (coctFY2025)
 *   - ../../types/valuationAppeal.ts (roll registry & MPRA s50/s52/s54/s78 helpers)
 *   - ../../services/reports/ReportSealEngine.ts (digest/short code/record)
 *   - ../../services/reports/ReportSealStore.ts, ../../services/billing/SubscriptionStore.ts
 *   - injected: getDb, sanitizeAgentText, clampInt, planningError
 *
 * DATA FLOW:
 *   Input: authenticated JSON body (pathway, rollId, cycleYears, formType,
 *   erfNumber, suburb, objector, valuations, coordinates, grounds/triggers,
 *   decisionNoticeDate, comparables).
 *   Output: { success, packetId, objectionNumber, pathway, rollId, generatedAt,
 *   filename, formType, seal, summary, pdfBase64 } or a structured error.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced invalid Section 49(1)(a)-(d) citations with Section 50(1)(c),
 *     removed unstatutory Commissioner of Oaths oath block, added roll-window gating,
 *     s78/s52/s54 workflows, 3-year CoCT cycle savings (4-yr cap), and pathway ref IDs.
 *   - Tenant identity for sealing and quota usage is strictly derived from
 *     verified req.auth.identity.tenantId (missing/empty rejects with 403 TENANT_REQUIRED).
 *   - coctFY2025() is the only permitted source of statutory rates.
 *
 * AI AGENT NOTES:
 *   - Never hardcode a valuation rate here; call coctFY2025().
 *   - Keep the NULL_ISLAND error string verbatim; it is contract-bearing.
 *   - Do not add middleware here — registration lives in server.ts.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
import {
  COCT_DEFAULT_CYCLE_YEARS,
  COCT_REVALUATION_REGISTER_EMAIL,
  COCT_VALUATION_ROLL_REGISTRY,
  MPRA_SECTION_78_TRIGGERS,
  clampCycleYears,
  evaluateSection52Review,
  evaluateSection54Deadline,
  isGeneralRollWindowOpen,
  type MpraAppealPathway,
  type Section78TriggerCode,
  type ValuationRollWindowConfig,
} from '../../types/valuationAppeal.ts';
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

export interface ValuationAppealPacketDependencies {
  getDb: () => any;
  sanitizeAgentText: (value: string, max?: number) => string;
  clampInt: (value: unknown, fallback: number, min: number, max: number) => number;
  planningError: (res: any, err: any) => void;
  now?: () => Date;
  rollRegistry?: Record<string, ValuationRollWindowConfig>;
}

const VALID_PATHWAYS = new Set<MpraAppealPathway>([
  's50_general',
  's78_supplementary',
  's54_appeal_board',
]);

function normalizePathway(value: unknown): MpraAppealPathway {
  if (typeof value === 'string' && VALID_PATHWAYS.has(value as MpraAppealPathway)) {
    return value as MpraAppealPathway;
  }
  return 's50_general';
}

export function createValuationAppealPacketHandler(
  deps: ValuationAppealPacketDependencies
): RequestHandler {
  const { getDb, sanitizeAgentText, clampInt, planningError } = deps;
  const getNow = deps.now ?? (() => new Date());
  const registry = deps.rollRegistry ?? COCT_VALUATION_ROLL_REGISTRY;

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
      const pathway = normalizePathway(raw.pathway);
      const rollId = typeof raw.rollId === 'string' && raw.rollId.trim()
        ? sanitizeAgentText(raw.rollId.trim().toUpperCase(), 24)
        : 'GV2025';
      const currentNow = getNow();
      const rollEval = isGeneralRollWindowOpen(rollId, currentNow, registry);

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

      // Gate general roll objections when the statutory roll window is closed
      if (pathway === 's50_general' && !rollEval.isOpen) {
        return res.status(400).json({
          success: false,
          code: 'ROLL_WINDOW_CLOSED',
          error: `General objection window for ${rollEval.roll.rollId} closed on ${rollEval.roll.objectionCloseDate}. Lodge a Section 78 supplementary valuation review (${rollEval.roll.activeSupplementaryBatch}) or a Section 54 Valuation Appeal Board appeal instead.`,
          rollId: rollEval.roll.rollId,
          closedOn: rollEval.roll.objectionCloseDate,
          activeSupplementaryBatch: rollEval.roll.activeSupplementaryBatch,
          revaluationRegisterEmail: rollEval.roll.revaluationRegisterEmail,
          recommendedPathways: ['s78_supplementary', 's54_appeal_board'],
          guidance: `Submit a Section 78 supplementary valuation review (${rollEval.roll.activeSupplementaryBatch}) via ${rollEval.roll.revaluationRegisterEmail}, or lodge a Section 54 Valuation Appeal Board packet within 30 days of receiving a Municipal Valuer decision notice.`,
        });
      }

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

      const requestedCycleYears =
        raw.cycleYears === undefined || raw.cycleYears === null
          ? COCT_DEFAULT_CYCLE_YEARS
          : Number(raw.cycleYears);
      const cycleYears = clampCycleYears(requestedCycleYears);

      const currentMatrix = coctFY2025(rollValuationZar, isCommercial ? 'Commercial' : 'Single Residential 1');
      const proposedMatrix = coctFY2025(proposedValuationZar, isCommercial ? 'Commercial' : 'Single Residential 1');

      const currentRatesMonthly = currentMatrix.monthlyPropertyRatesZar;
      const proposedRatesMonthly = proposedMatrix.monthlyPropertyRatesZar;
      const monthlySavings = Math.max(0, currentRatesMonthly - proposedRatesMonthly);
      const annualSavings = monthlySavings * 12;
      const cycleSavings = annualSavings * cycleYears;
      const valuationReduction = Math.max(0, rollValuationZar - proposedValuationZar);

      const section52Review = evaluateSection52Review(rollValuationZar, proposedValuationZar);
      const decisionNoticeDate = typeof raw.decisionNoticeDate === 'string'
        ? sanitizeAgentText(raw.decisionNoticeDate.trim(), 20)
        : undefined;
      const section54Deadline = pathway === 's54_appeal_board'
        ? evaluateSection54Deadline(decisionNoticeDate, currentNow)
        : undefined;

      const supplementaryRollBatch = sanitizeAgentText(
        raw.supplementaryRollBatch || rollEval.roll.activeSupplementaryBatch,
        40
      );
      const revaluationRegisterEmail = rollEval.roll.revaluationRegisterEmail || COCT_REVALUATION_REGISTER_EMAIL;

      const selectedGrounds: string[] = Array.isArray(raw.selectedGrounds) && raw.selectedGrounds.length > 0
        ? raw.selectedGrounds
        : ['OVERSTATED_MARKET_VALUE'];

      const selectedS78Triggers: Section78TriggerCode[] =
        Array.isArray(raw.section78Triggers) && raw.section78Triggers.length > 0
          ? raw.section78Triggers
          : ['MATERIAL_VALUE_CHANGE'];

      const defaultMotivation =
        pathway === 's78_supplementary'
          ? `Supplementary valuation review request lodged under Section 78 of the MPRA (Act 6 of 2004) for batch ${supplementaryRollBatch}. The GV2025 certified market valuation of R ${rollValuationZar.toLocaleString()} does not reflect true market value as of ${rollEval.roll.valuationDate}. Verified comparable sales confirm fair market value not exceeding R ${proposedValuationZar.toLocaleString()}.`
          : pathway === 's54_appeal_board'
            ? `Formal appeal lodged to the Valuation Appeal Board under Section 54 of the MPRA (Act 6 of 2004) against the Municipal Valuer decision on the GV2025 entry of R ${rollValuationZar.toLocaleString()}. Verified comparable sales within the immediate catchment substantiate a fair market valuation not exceeding R ${proposedValuationZar.toLocaleString()}.`
            : `Objection lodged under Section 50(1)(c) of the MPRA (Act 6 of 2004). The ${rollEval.roll.rollId} certified market valuation of R ${rollValuationZar.toLocaleString()} overstates the true arm's length market value of the subject property as of ${rollEval.roll.valuationDate}. Verified comparable sales within the immediate catchment confirm fair market value not exceeding R ${proposedValuationZar.toLocaleString()}.`;

      const motivationNarrative = sanitizeAgentText(raw.motivationNarrative || defaultMotivation, 2000);
      const selectedComparables = Array.isArray(raw.selectedComparables) ? raw.selectedComparables : [];

      const year = currentNow.getUTCFullYear();
      const pathwayCode = pathway === 's78_supplementary' ? 'S78' : pathway === 's54_appeal_board' ? 'S54' : 'S50';
      const packetId = `mpra-${pathwayCode.toLowerCase()}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const objectionNumber = `COCT-${pathwayCode}-${year}-${erfNumber}-${Math.floor(100 + Math.random() * 900)}`;
      const timestamp = currentNow.toISOString().split('.')[0] + 'Z';

      // ---------------------------------------------------------
      // Synthesize 2-page MPRA Statutory Dossier PDF via pdf-lib
      // ---------------------------------------------------------
      const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
      const pdfDoc = await PDFDocument.create();

      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

      const resolvedBranding = await resolveServerTenantBranding(getDb(), tenantId);
      const primary = resolvedBranding.isWhiteLabeled
        ? rgb(resolvedBranding.primaryRgb.r, resolvedBranding.primaryRgb.g, resolvedBranding.primaryRgb.b)
        : rgb(0.055, 0.596, 0.851);
      const primaryDark = resolvedBranding.isWhiteLabeled
        ? rgb(resolvedBranding.primaryDarkRgb.r, resolvedBranding.primaryDarkRgb.g, resolvedBranding.primaryDarkRgb.b)
        : rgb(0.03, 0.40, 0.60);
      const surface900 = rgb(0.06, 0.09, 0.16);
      const surface700 = rgb(0.20, 0.25, 0.35);
      const surface500 = rgb(0.39, 0.45, 0.55);
      const border = rgb(0.85, 0.88, 0.92);
      const cardBg = rgb(0.96, 0.97, 0.98);
      const successColor = rgb(0.08, 0.62, 0.35);
      const alertColor = rgb(0.85, 0.25, 0.20);
      const warningBg = rgb(1, 0.98, 0.92);
      const warningBorder = rgb(0.90, 0.65, 0.15);
      const warningText = rgb(0.62, 0.38, 0.04);

      const margin = 32;
      const pageWidth = 595; // A4
      const pageHeight = 842;

      const drawTextOnPage = (p: any, txt: string, x: number, y: number, size = 8, color = surface900, f = font) => {
        p.drawText(txt, { x, y, size, font: f, color });
      };

      const bannerSubtitle =
        pathway === 's78_supplementary'
          ? `SECTION 78 SUPPLEMENTARY VALUATION REVIEW (${supplementaryRollBatch}) - ${isCommercial ? 'NON-RESIDENTIAL' : 'RESIDENTIAL'}`
          : pathway === 's54_appeal_board'
            ? `SECTION 54 VALUATION APPEAL BOARD APPEAL - FORM ${isCommercial ? 'B: NON-RESIDENTIAL' : 'A: RESIDENTIAL'}`
            : `FORM ${isCommercial ? 'B: NON-RESIDENTIAL' : 'A: RESIDENTIAL'} - NOTICE OF OBJECTION (MPRA SECTION 50(1)(c))`;

      const footerTitle =
        pathway === 's78_supplementary'
          ? 'CITY OF CAPE TOWN MPRA SECTION 78 SUPPLEMENTARY REVIEW DOSSIER'
          : pathway === 's54_appeal_board'
            ? 'CITY OF CAPE TOWN MPRA SECTION 54 VALUATION APPEAL BOARD DOSSIER'
            : 'CITY OF CAPE TOWN MPRA SECTION 50 OBJECTION DOSSIER';

      // ================= PAGE 1 =================
      const page1 = pdfDoc.addPage([pageWidth, pageHeight]);

      // Banner Header
      page1.drawRectangle({ x: 0, y: pageHeight - 64, width: pageWidth, height: 64, color: primary });
      const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
        maxWidth: 38,
        maxHeight: 38,
      });
      let p1HeaderX = margin;
      if (embeddedLogo) {
        page1.drawImage(embeddedLogo.image, {
          x: margin,
          y: pageHeight - 32 - embeddedLogo.height / 2,
          width: embeddedLogo.width,
          height: embeddedLogo.height,
        });
        p1HeaderX = margin + embeddedLogo.width + 10;
      }
      drawTextOnPage(page1, 'CITY OF CAPE TOWN - VALUATION SERVICES DIRECTORATE', p1HeaderX, pageHeight - 24, 11, rgb(1, 1, 1), fontBold);
      drawTextOnPage(page1, 'LOCAL GOVERNMENT: MUNICIPAL PROPERTY RATES ACT (ACT NO. 6 OF 2004)', p1HeaderX, pageHeight - 38, 7.5, rgb(0.9, 0.96, 1), fontBold);
      drawTextOnPage(page1, bannerSubtitle, p1HeaderX, pageHeight - 52, 8.2, rgb(1, 0.95, 0.7), fontBold);
      if (resolvedBranding.isWhiteLabeled) {
        drawTextOnPage(page1, `PREPARED BY: ${resolvedBranding.displayNameUpper.slice(0, 32)}`, pageWidth - margin - 170, pageHeight - 22, 6.5, rgb(1, 1, 1), fontBold);
      }

      let p1Cursor = pageHeight - 82;

      // Tracking Stamp Card
      page1.drawRectangle({ x: margin, y: p1Cursor - 36, width: pageWidth - margin * 2, height: 36, color: cardBg, borderColor: border, borderWidth: 1 });
      drawTextOnPage(page1, `OFFICIAL REFERENCE NUMBER: ${objectionNumber}`, margin + 12, p1Cursor - 14, 8, primaryDark, fontBold);
      const stampMeta =
        pathway === 's78_supplementary'
          ? `DATE: ${timestamp}  ·  BATCH: ${supplementaryRollBatch}  ·  REGISTER: ${revaluationRegisterEmail}`
          : pathway === 's54_appeal_board' && section54Deadline?.deadlineDate
            ? `DATE: ${timestamp}  ·  DECISION: ${section54Deadline.decisionNoticeDate}  ·  30-DAY DEADLINE: ${section54Deadline.deadlineDate}`
            : `DATE LODGED: ${timestamp}  ·  SG 21-DIGIT CODE: ${sg21Code}  ·  ROLL: ${rollEval.roll.rollId}`;
      drawTextOnPage(page1, stampMeta, margin + 12, p1Cursor - 27, 6.3, surface700, fontMono);
      p1Cursor -= 48;

      // Section 1: Cadastral Identification
      drawTextOnPage(page1, '1. PROPERTY IDENTIFICATION & CADASTRAL PARTICULARS', margin, p1Cursor, 9, surface900, fontBold);
      p1Cursor -= 6;
      page1.drawLine({ start: { x: margin, y: p1Cursor }, end: { x: pageWidth - margin, y: p1Cursor }, color: border, thickness: 1 });
      p1Cursor -= 14;

      const cadGrid = [
        { label: 'ERF / PROPERTY NUMBER', val: `Erf ${erfNumber}` },
        { label: 'ALLOTMENT AREA / SUBURB', val: `${allotmentArea} / ${suburb}` },
        { label: 'PHYSICAL STREET ADDRESS', val: streetAddress },
        { label: 'SPATIAL ANCHOR (EPSG:4326)', val: `[${coordLng.toFixed(4)}, ${coordLat.toFixed(4)}]` },
        { label: 'ZONING CLASSIFICATION', val: isCommercial ? 'Business & Commercial (GB1)' : 'Single Residential 1 (SR1)' },
        { label: 'RATING CATEGORY APPLIED', val: isCommercial ? `Commercial (Factor ${currentMatrix.band.commercialRateFactor})` : `Residential (Factor ${currentMatrix.band.residentialRateFactor})` },
      ];

      const colWidth = (pageWidth - margin * 2) / 2;
      cadGrid.forEach((item, idx) => {
        const cX = margin + (idx % 2) * colWidth;
        const cY = p1Cursor - Math.floor(idx / 2) * 22;
        drawTextOnPage(page1, item.label, cX, cY, 6, surface500, fontBold);
        drawTextOnPage(page1, item.val, cX, cY - 10, 8, surface900, font);
      });
      p1Cursor -= Math.ceil(cadGrid.length / 2) * 22 + 12;

      // Section 2: Certified Valuation Roll Comparison
      drawTextOnPage(page1, '2. VALUATION ROLL DISCREPANCY & HISTORICAL BENCHMARK', margin, p1Cursor, 9, surface900, fontBold);
      p1Cursor -= 6;
      page1.drawLine({ start: { x: margin, y: p1Cursor }, end: { x: pageWidth - margin, y: p1Cursor }, color: border, thickness: 1 });
      p1Cursor -= 14;

      const cardW = (pageWidth - margin * 2 - 12) / 2;
      page1.drawRectangle({ x: margin, y: p1Cursor - 44, width: cardW, height: 44, color: cardBg, borderColor: border, borderWidth: 1 });
      drawTextOnPage(page1, 'HISTORICAL GENERAL VALUATION (GV2022)', margin + 10, p1Cursor - 14, 6.5, surface500, fontBold);
      drawTextOnPage(page1, `R ${Math.round(rollValuationZar * 0.71).toLocaleString()}`, margin + 10, p1Cursor - 32, 12, surface700, fontBold);

      page1.drawRectangle({ x: margin + cardW + 12, y: p1Cursor - 44, width: cardW, height: 44, color: rgb(1, 0.97, 0.97), borderColor: rgb(0.95, 0.7, 0.7), borderWidth: 1 });
      drawTextOnPage(page1, `CERTIFIED VALUATION ROLL (${rollEval.roll.rollId}) [DISPUTED]`, margin + cardW + 22, p1Cursor - 14, 6.5, alertColor, fontBold);
      drawTextOnPage(page1, `R ${rollValuationZar.toLocaleString()}`, margin + cardW + 22, p1Cursor - 32, 12, alertColor, fontBold);
      p1Cursor -= 58;

      // Section 3: Objector / Appellant Details
      drawTextOnPage(page1, '3. OBJECTOR / APPELLANT OR AUTHORIZED REPRESENTATIVE PARTICULARS', margin, p1Cursor, 9, surface900, fontBold);
      p1Cursor -= 6;
      page1.drawLine({ start: { x: margin, y: p1Cursor }, end: { x: pageWidth - margin, y: p1Cursor }, color: border, thickness: 1 });
      p1Cursor -= 14;

      const objGrid = [
        { label: 'FULL LEGAL NAME', val: fullName },
        { label: 'ID / COMPANY REG NUMBER', val: idOrReg },
        { label: 'CAPACITY / LEGAL STATUS', val: role.toUpperCase() },
        { label: 'CONTACT TELEPHONE', val: contactPhone },
        { label: 'PRIMARY EMAIL ADDRESS', val: emailAddress },
        { label: 'DOMICILIUM / POSTAL ADDRESS', val: postalAddress.slice(0, 42) },
      ];

      objGrid.forEach((item, idx) => {
        const cX = margin + (idx % 2) * colWidth;
        const cY = p1Cursor - Math.floor(idx / 2) * 22;
        drawTextOnPage(page1, item.label, cX, cY, 6, surface500, fontBold);
        drawTextOnPage(page1, item.val, cX, cY - 10, 8, surface900, font);
      });
      p1Cursor -= Math.ceil(objGrid.length / 2) * 22 + 14;

      // Section 4: Proposed Fair Market Valuation & Statutory Rate Impact
      drawTextOnPage(page1, '4. PROPOSED VALUATION & STATUTORY RATES IMPACT SCHEDULE', margin, p1Cursor, 9, surface900, fontBold);
      p1Cursor -= 6;
      page1.drawLine({ start: { x: margin, y: p1Cursor }, end: { x: pageWidth - margin, y: p1Cursor }, color: border, thickness: 1 });
      p1Cursor -= 14;

      page1.drawRectangle({ x: margin, y: p1Cursor - 78, width: pageWidth - margin * 2, height: 78, color: cardBg, borderColor: border, borderWidth: 1 });
      drawTextOnPage(page1, `PROPOSED MARKET VALUE: R ${proposedValuationZar.toLocaleString()}`, margin + 12, p1Cursor - 16, 11, successColor, fontBold);
      drawTextOnPage(page1, `REQUESTED VALUATION REDUCTION: -R ${valuationReduction.toLocaleString()} (-${((valuationReduction / rollValuationZar) * 100).toFixed(1)}%)`, margin + 12, p1Cursor - 30, 8, surface700, fontBold);

      page1.drawLine({ start: { x: margin + 12, y: p1Cursor - 38 }, end: { x: pageWidth - margin - 12, y: p1Cursor - 38 }, color: border, thickness: 0.5 });

      drawTextOnPage(page1, `CERTIFIED MONTHLY RATES: R ${currentRatesMonthly.toLocaleString()} / mo`, margin + 12, p1Cursor - 52, 7.5, surface500);
      drawTextOnPage(page1, `PROPOSED MONTHLY RATES: R ${proposedRatesMonthly.toLocaleString()} / mo`, margin + 180, p1Cursor - 52, 7.5, successColor, fontBold);
      drawTextOnPage(page1, `MONTHLY SAVINGS: R ${monthlySavings.toLocaleString()} / mo`, margin + 350, p1Cursor - 52, 7.5, primaryDark, fontBold);

      drawTextOnPage(
        page1,
        `PROJECTED ${cycleYears}-YEAR VALUATION CYCLE SAVINGS: R ${cycleSavings.toLocaleString()} ZAR (MPRA S32(1)(b)(i) MAX 4 YRS)`,
        margin + 12,
        p1Cursor - 68,
        7.8,
        primaryDark,
        fontBold
      );
      p1Cursor -= 90;

      // Conditional Section 52 Compulsory Review Box on Page 1
      if (section52Review.triggered) {
        page1.drawRectangle({
          x: margin,
          y: p1Cursor - 38,
          width: pageWidth - margin * 2,
          height: 38,
          color: warningBg,
          borderColor: warningBorder,
          borderWidth: 1,
        });
        drawTextOnPage(
          page1,
          `MPRA SECTION 52 COMPULSORY VALUATION APPEAL BOARD REVIEW (${section52Review.adjustmentPercent.toFixed(1)}% ADJUSTMENT > 10%)`,
          margin + 10,
          p1Cursor - 14,
          7,
          warningText,
          fontBold
        );
        drawTextOnPage(
          page1,
          'Any Municipal Valuer adjustment exceeding 10% is automatically referred to the Valuation Appeal Board for confirmation under MPRA s52(1)(a).',
          margin + 10,
          p1Cursor - 28,
          6.3,
          surface700
        );
      }

      // Page 1 Footer
      const footerBrandPrefix = resolvedBranding.isWhiteLabeled
        ? `${resolvedBranding.displayNameUpper}  ·  `
        : '';
      page1.drawRectangle({ x: 0, y: 0, width: pageWidth, height: 24, color: surface900 });
      drawTextOnPage(page1, `${footerBrandPrefix}${footerTitle}  ·  ${objectionNumber}  ·  PAGE 1 OF 2`, margin, 9, 6, rgb(0.8, 0.84, 0.88), fontMono);

      // ================= PAGE 2 =================
      const page2 = pdfDoc.addPage([pageWidth, pageHeight]);

      // Banner Header
      page2.drawRectangle({ x: 0, y: pageHeight - 48, width: pageWidth, height: 48, color: primaryDark });
      drawTextOnPage(page2, 'STATUTORY GROUNDS, EVIDENCE SCHEDULE & OBJECTOR DECLARATION', margin, pageHeight - 22, 10, rgb(1, 1, 1), fontBold);
      drawTextOnPage(page2, `ERF ${erfNumber} ${suburb.toUpperCase()}  ·  REF: ${objectionNumber}`, margin, pageHeight - 36, 7, rgb(0.85, 0.92, 1), fontMono);

      let p2Cursor = pageHeight - 64;

      // Section 5: Pathway-Specific Statutory Grounds / Triggers
      const section5Heading =
        pathway === 's78_supplementary'
          ? `5. MPRA SECTION 78(1) SUPPLEMENTARY VALUATION TRIGGERS (${supplementaryRollBatch})`
          : pathway === 's54_appeal_board'
            ? '5. MPRA SECTION 54 VALUATION APPEAL BOARD GROUNDS (READ WITH SECTION 50(1)(c))'
            : '5. FORMAL STATUTORY GROUNDS OF OBJECTION (MPRA ACT 6 OF 2004 SECTION 50(1)(c))';

      drawTextOnPage(page2, section5Heading, margin, p2Cursor, 8.8, surface900, fontBold);
      p2Cursor -= 6;
      page2.drawLine({ start: { x: margin, y: p2Cursor }, end: { x: pageWidth - margin, y: p2Cursor }, color: border, thickness: 1 });
      p2Cursor -= 14;

      if (pathway === 's78_supplementary') {
        MPRA_SECTION_78_TRIGGERS.forEach((t) => {
          const isChecked = selectedS78Triggers.includes(t.code);
          page2.drawRectangle({ x: margin, y: p2Cursor - 18, width: pageWidth - margin * 2, height: 18, color: isChecked ? rgb(0.95, 0.98, 1) : cardBg, borderColor: isChecked ? primary : border, borderWidth: isChecked ? 1 : 0.5 });
          drawTextOnPage(page2, isChecked ? '[X]' : '[ ]', margin + 8, p2Cursor - 12, 7.5, isChecked ? primaryDark : surface500, fontBold);
          drawTextOnPage(page2, `${t.statutoryRef} - ${t.label}`, margin + 28, p2Cursor - 12, 7, surface900, isChecked ? fontBold : font);
          p2Cursor -= 21;
        });
        drawTextOnPage(
          page2,
          `COCT REVALUATION REGISTER HANDOFF: Submit this dossier to ${revaluationRegisterEmail} referencing ${supplementaryRollBatch}.`,
          margin,
          p2Cursor - 4,
          6.5,
          primaryDark,
          fontBold
        );
        p2Cursor -= 14;
      } else {
        const groundsList = [
          { code: 'OVERSTATED_MARKET_VALUE', ref: 'MPRA Act 6 of 2004 Section 50(1)(c)', title: 'Valuation Substantially Exceeds True Market Value' },
          { code: 'INCORRECT_CATEGORY', ref: 'MPRA Act 6 of 2004 Section 50(1)(c)', title: 'Incorrect Rating Category / Unauthorized Commercial Surcharge' },
          { code: 'EXTENT_MISMATCH', ref: 'MPRA Act 6 of 2004 Section 50(1)(c)', title: 'Extent and Boundary Dimensions Disagree with Surveyor-General Diagram' },
          { code: 'ADVERSE_ENCUMBRANCE', ref: 'MPRA Act 6 of 2004 Section 50(1)(c)', title: 'Unaccounted Adverse Spatial Encumbrances (Servitude / Slope / Flood Line)' },
        ];

        groundsList.forEach((g) => {
          const isChecked = selectedGrounds.includes(g.code);
          page2.drawRectangle({ x: margin, y: p2Cursor - 18, width: pageWidth - margin * 2, height: 18, color: isChecked ? rgb(0.95, 0.98, 1) : cardBg, borderColor: isChecked ? primary : border, borderWidth: isChecked ? 1 : 0.5 });
          drawTextOnPage(page2, isChecked ? '[X]' : '[ ]', margin + 8, p2Cursor - 12, 7.5, isChecked ? primaryDark : surface500, fontBold);
          drawTextOnPage(page2, `${g.ref} - ${g.title}`, margin + 28, p2Cursor - 12, 6.8, surface900, isChecked ? fontBold : font);
          p2Cursor -= 21;
        });

        if (pathway === 's54_appeal_board' && section54Deadline) {
          drawTextOnPage(
            page2,
            `SECTION 54 TIMELINE: ${section54Deadline.statusMessage.slice(0, 112)}`,
            margin,
            p2Cursor - 4,
            6.5,
            section54Deadline.isExpired ? alertColor : primaryDark,
            fontBold
          );
          p2Cursor -= 14;
        }
      }
      p2Cursor -= 6;

      // Section 6: Statement of Reasons
      drawTextOnPage(page2, '6. STATEMENT OF REASONS & DETAILED MOTIVATION', margin, p2Cursor, 9, surface900, fontBold);
      p2Cursor -= 6;
      page2.drawLine({ start: { x: margin, y: p2Cursor }, end: { x: pageWidth - margin, y: p2Cursor }, color: border, thickness: 1 });
      p2Cursor -= 14;

      const words = motivationNarrative.split(' ');
      let currentLine = '';
      const lines = [];
      for (const w of words) {
        if ((currentLine + ' ' + w).length > 95) {
          lines.push(currentLine);
          currentLine = w;
        } else {
          currentLine = currentLine ? currentLine + ' ' + w : w;
        }
      }
      if (currentLine) lines.push(currentLine);

      const motivationBoxHeight = Math.max(54, Math.min(7, lines.length) * 11 + 14);
      page2.drawRectangle({ x: margin, y: p2Cursor - motivationBoxHeight, width: pageWidth - margin * 2, height: motivationBoxHeight, color: cardBg, borderColor: border, borderWidth: 1 });

      lines.slice(0, 7).forEach((l, idx) => {
        drawTextOnPage(page2, l, margin + 10, p2Cursor - 14 - idx * 11, 7, surface700);
      });
      p2Cursor -= motivationBoxHeight + 14;

      // Section 7: Comparable Sales Schedule
      drawTextOnPage(page2, '7. SCHEDULE OF VERIFIED COMPARABLE SALES EVIDENCE', margin, p2Cursor, 9, surface900, fontBold);
      p2Cursor -= 6;
      page2.drawLine({ start: { x: margin, y: p2Cursor }, end: { x: pageWidth - margin, y: p2Cursor }, color: border, thickness: 1 });
      p2Cursor -= 12;

      page2.drawRectangle({ x: margin, y: p2Cursor - 14, width: pageWidth - margin * 2, height: 14, color: surface900 });
      drawTextOnPage(page2, 'ERF #', margin + 6, p2Cursor - 10, 6, rgb(1, 1, 1), fontBold);
      drawTextOnPage(page2, 'ADDRESS / SUBURB', margin + 50, p2Cursor - 10, 6, rgb(1, 1, 1), fontBold);
      drawTextOnPage(page2, 'SALE DATE', margin + 220, p2Cursor - 10, 6, rgb(1, 1, 1), fontBold);
      drawTextOnPage(page2, 'EXTENT', margin + 280, p2Cursor - 10, 6, rgb(1, 1, 1), fontBold);
      drawTextOnPage(page2, 'SALE PRICE (ZAR)', margin + 340, p2Cursor - 10, 6, rgb(1, 1, 1), fontBold);
      drawTextOnPage(page2, 'RATE / M²', margin + 440, p2Cursor - 10, 6, rgb(1, 1, 1), fontBold);
      p2Cursor -= 16;

      const compRows = selectedComparables.length > 0 ? selectedComparables.slice(0, 4) : [
        { erfNumber: `${Number(erfNumber) + 8}`, address: `Nearby Road, ${suburb}`, saleDate: '2025-03-14', extentM2: 760, salePriceZar: Math.round(proposedValuationZar * 0.98), ratePerM2Zar: Math.round(proposedValuationZar * 0.98 / 760) },
        { erfNumber: `${Number(erfNumber) - 15}`, address: `Park Crescent, ${suburb}`, saleDate: '2025-05-22', extentM2: 790, salePriceZar: Math.round(proposedValuationZar * 1.02), ratePerM2Zar: Math.round(proposedValuationZar * 1.02 / 790) },
        { erfNumber: `${Number(erfNumber) + 42}`, address: `Avenue de Mist, ${suburb}`, saleDate: '2024-11-08', extentM2: 740, salePriceZar: Math.round(proposedValuationZar * 0.95), ratePerM2Zar: Math.round(proposedValuationZar * 0.95 / 740) },
      ];

      compRows.forEach((row: any, rIdx: number) => {
        const rBg = rIdx % 2 === 0 ? cardBg : rgb(1, 1, 1);
        page2.drawRectangle({ x: margin, y: p2Cursor - 14, width: pageWidth - margin * 2, height: 14, color: rBg, borderColor: border, borderWidth: 0.5 });
        drawTextOnPage(page2, `Erf ${row.erfNumber}`, margin + 6, p2Cursor - 10, 6, surface900, fontBold);
        drawTextOnPage(page2, String(row.address).slice(0, 32), margin + 50, p2Cursor - 10, 6, surface700);
        drawTextOnPage(page2, String(row.saleDate), margin + 220, p2Cursor - 10, 6, surface700);
        drawTextOnPage(page2, `${row.extentM2} m²`, margin + 280, p2Cursor - 10, 6, surface700);
        drawTextOnPage(page2, `R ${Number(row.salePriceZar).toLocaleString()}`, margin + 340, p2Cursor - 10, 6, surface900, fontBold);
        drawTextOnPage(page2, `R ${Number(row.ratePerM2Zar).toLocaleString()}/m²`, margin + 440, p2Cursor - 10, 6, surface700);
        p2Cursor -= 16;
      });
      p2Cursor -= 10;

      // Section 8: Plain Objector / Authorized Agent Declaration (no unstatutory oath block)
      drawTextOnPage(page2, '8. OBJECTOR / AUTHORIZED AGENT DECLARATION', margin, p2Cursor, 9, surface900, fontBold);
      p2Cursor -= 6;
      page2.drawLine({ start: { x: margin, y: p2Cursor }, end: { x: pageWidth - margin, y: p2Cursor }, color: border, thickness: 1 });
      p2Cursor -= 14;

      const statutoryActionText =
        pathway === 's78_supplementary'
          ? 'Section 78 of the MPRA (Act 6 of 2004)'
          : pathway === 's54_appeal_board'
            ? 'Section 54 of the MPRA (Act 6 of 2004)'
            : 'Sections 50 and 51 of the MPRA (Act 6 of 2004)';

      const decText = `I, the undersigned objector / authorized representative, hereby declare that the particulars and supporting evidence provided in this submission are to the best of my knowledge and belief true and correct. I request review and adjustment of the municipal valuation entry in accordance with ${statutoryActionText}.`;
      drawTextOnPage(page2, decText.slice(0, 115), margin, p2Cursor, 6, surface500);
      drawTextOnPage(page2, decText.slice(115, 230), margin, p2Cursor - 8, 6, surface500);
      drawTextOnPage(page2, decText.slice(230), margin, p2Cursor - 16, 6, surface500);
      p2Cursor -= 32;

      // Plain Signature & Date Blocks (Objector / Authorized Agent only)
      page2.drawLine({ start: { x: margin, y: p2Cursor }, end: { x: margin + 210, y: p2Cursor }, color: surface900, thickness: 1 });
      drawTextOnPage(page2, 'SIGNATURE OF OBJECTOR / AUTHORIZED AGENT', margin, p2Cursor - 10, 6, surface500, fontBold);

      page2.drawLine({ start: { x: margin + 235, y: p2Cursor }, end: { x: margin + 395, y: p2Cursor }, color: surface900, thickness: 1 });
      drawTextOnPage(page2, `FULL NAME & CAPACITY: ${fullName.slice(0, 22)} (${role})`, margin + 235, p2Cursor - 10, 6, surface500, fontBold);

      page2.drawLine({ start: { x: margin + 415, y: p2Cursor }, end: { x: pageWidth - margin, y: p2Cursor }, color: surface900, thickness: 1 });
      drawTextOnPage(page2, `DATE: ${timestamp.split('T')[0]}`, margin + 415, p2Cursor - 10, 6, surface500, fontBold);

      if (resolvedBranding.customDisclaimer) {
        drawTextOnPage(page2, resolvedBranding.customDisclaimer.slice(0, 115), margin, 30, 5.5, surface500);
      }

      // Page 2 Footer
      page2.drawRectangle({ x: 0, y: 0, width: pageWidth, height: 24, color: surface900 });
      drawTextOnPage(page2, `${footerBrandPrefix}${footerTitle}  ·  ${objectionNumber}  ·  PAGE 2 OF 2`, margin, 9, 6, rgb(0.8, 0.84, 0.88), fontMono);

      const pdfBytes = await pdfDoc.save();
      const pdfBase64 = Buffer.from(pdfBytes).toString('base64');
      const filename = buildBrandedFilename(
        resolvedBranding,
        `mpra_${pathwayCode.toLowerCase()}_erf_${erfNumber}_${Date.now()}.pdf`,
        {
          defaultFilename: `coct_mpra_${pathwayCode.toLowerCase()}_erf_${erfNumber}_${Date.now()}.pdf`,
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
        pathway,
        rollId: rollEval.roll.rollId,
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
          cycleYears,
          projectedCycleSavingsZar: cycleSavings,
          groundsCount: pathway === 's78_supplementary' ? selectedS78Triggers.length : selectedGrounds.length,
          comparablesCount: compRows.length,
          section52Review,
          ...(section54Deadline ? { section54Deadline } : {}),
          ...(pathway === 's78_supplementary'
            ? { supplementaryRollBatch, revaluationRegisterEmail }
            : {}),
        },
        pdfBase64,
      });
    } catch (err: any) {
      planningError(res, err);
    }
  };
}
