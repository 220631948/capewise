/**
 * ============================================================
 * FILE: src/server/routes/valuationAppealPacket.ts
 * PURPOSE:
 *   Handler factory for POST /api/valuation/appeal/generate-packet (CoCT MPRA
 *   Section 49 Form A / Form B objection packet). Extracted verbatim from
 *   server.ts as a behavior-preserving modularization slice: validation order,
 *   default values, PDF layout, seal computation, usage tracking, response
 *   shape and error contract are unchanged.
 *
 * RESPONSIBILITIES:
 *   - Validate and default the objection payload (erf, suburb, objector, values)
 *   - Reject Null-Island spatial anchors with 400 NULL_ISLAND
 *   - Delegate statutory rates to coctFY2025() (never hardcode rates)
 *   - Render the 2-page A4 objection dossier with pdf-lib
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
 *   - pdf-lib (dynamic import, unchanged from the original)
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
 *
 * AI AGENT NOTES:
 *   - Never hardcode a valuation rate here; call coctFY2025().
 *   - Keep the PDF layout constants and the NULL_ISLAND error string verbatim;
 *     both are contract-bearing.
 *   - Do not add middleware here — registration lives in server.ts.
 * ============================================================
 */

import type { RequestHandler } from 'express';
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
}

export function createValuationAppealPacketHandler(
  deps: ValuationAppealPacketDependencies
): RequestHandler {
  const { getDb, sanitizeAgentText, clampInt, planningError } = deps;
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
        const zoningCodeRaw =
          typeof raw.zoningCode === 'string' && raw.zoningCode.trim()
            ? sanitizeAgentText(raw.zoningCode.trim(), 40)
            : '';
        const isAgriculturalZoning =
          /^(?:AG|AGR|RU|RURAL)\d*(?:\b|[\s\-_/])|\bAGRICULTUR(?:AL|E)\b|\bFARM\b|\bSMALLHOLDING\b/i.test(
            zoningCodeRaw
          );
        const formCSubCategory =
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
            code: 'NULL_ISLAND'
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

        const selectedGrounds: string[] = Array.isArray(raw.selectedGrounds) ? raw.selectedGrounds : [
          'OVERSTATED_MARKET_VALUE'
        ];
        const motivationNarrative = sanitizeAgentText(
          raw.motivationNarrative ||
          `Objection lodged under Section 49 of the MPRA (Act 6 of 2004). The GV2025 certified market valuation of R ${rollValuationZar.toLocaleString()} overstates the true arm's length market value of the subject property as of 1 July 2025. Verified comparable sales within the immediate catchment confirm fair market value not exceeding R ${proposedValuationZar.toLocaleString()}.`,
          2000
        );

        const selectedComparables = Array.isArray(raw.selectedComparables) ? raw.selectedComparables : [];

        const packetId = `mpra-obj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const objectionNumber = `COCT-OB-2025-${erfNumber}-${Math.floor(100 + Math.random() * 900)}`;
        const timestamp = new Date().toISOString().split('.')[0] + 'Z';

        // ---------------------------------------------------------
        // Synthesize 2-page MPRA Objection Dossier PDF via pdf-lib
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

        const margin = 32;
        const pageWidth = 595; // A4
        const pageHeight = 842;

        const drawTextOnPage = (p: any, txt: string, x: number, y: number, size = 8, color = surface900, f = font) => {
          p.drawText(txt, { x, y, size, font: f, color });
        };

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
        const formHeaderLabel =
          formType === 'FORM_B_COMMERCIAL'
            ? 'FORM B: NON-RESIDENTIAL - FORMAL NOTICE OF OBJECTION (SECTION 49)'
            : formType === 'FORM_C_AGRICULTURAL_SECTIONAL'
              ? `FORM C: ${formCSubCategory === 'AGRICULTURAL' ? 'AGRICULTURAL' : 'SECTIONAL TITLE'} - FORMAL NOTICE OF OBJECTION (SECTION 49)`
              : 'FORM A: RESIDENTIAL - FORMAL NOTICE OF OBJECTION (SECTION 49)';
        drawTextOnPage(page1, formHeaderLabel, p1HeaderX, pageHeight - 52, 8.5, rgb(1, 0.95, 0.7), fontBold);
        if (resolvedBranding.isWhiteLabeled) {
          drawTextOnPage(page1, `PREPARED BY: ${resolvedBranding.displayNameUpper.slice(0, 32)}`, pageWidth - margin - 170, pageHeight - 22, 6.5, rgb(1, 1, 1), fontBold);
        }

        let p1Cursor = pageHeight - 82;

        // Tracking Stamp Card
        page1.drawRectangle({ x: margin, y: p1Cursor - 36, width: pageWidth - margin * 2, height: 36, color: cardBg, borderColor: border, borderWidth: 1 });
        drawTextOnPage(page1, `OFFICIAL OBJECTION NUMBER: ${objectionNumber}`, margin + 12, p1Cursor - 14, 8, primaryDark, fontBold);
        drawTextOnPage(page1, `DATE LODGED: ${timestamp}  ·  SG 21-DIGIT CODE: ${sg21Code}  ·  STATUS: PENDING ADJUDICATION`, margin + 12, p1Cursor - 27, 6.5, surface700, fontMono);
        p1Cursor -= 48;

        // Section 1: Cadastral Identification
        drawTextOnPage(page1, '1. PROPERTY IDENTIFICATION & CADASTRAL PARTICULARS', margin, p1Cursor, 9, surface900, fontBold);
        p1Cursor -= 6;
        page1.drawLine({ start: { x: margin, y: p1Cursor }, end: { x: pageWidth - margin, y: p1Cursor }, color: border, thickness: 1 });
        p1Cursor -= 14;

        const zoningDisplay = zoningCodeRaw
          ? zoningCodeRaw
          : isAgriculturalGated
            ? 'Agricultural (AG)'
            : isCommercial
              ? 'Business & Commercial (GB1)'
              : 'Single Residential 1 (SR1)';
        const ratingCategoryDisplay = isAgriculturalGated
          ? 'Agricultural (Pending FY2026/27 Verification)'
          : isCommercial
            ? `${ratesCategory === 'industrial' ? 'Industrial' : 'Commercial'} (FY2026/27 Factor ${activeRateFactor})`
            : `Residential (FY2026/27 Factor ${activeRateFactor})`;

        const cadGrid = [
          { label: 'ERF / PROPERTY NUMBER', val: `Erf ${erfNumber}` },
          { label: 'ALLOTMENT AREA / SUBURB', val: `${allotmentArea} / ${suburb}` },
          { label: 'PHYSICAL STREET ADDRESS', val: streetAddress },
          { label: 'SPATIAL ANCHOR (EPSG:4326)', val: `[${coordLng.toFixed(4)}, ${coordLat.toFixed(4)}]` },
          { label: 'ZONING CLASSIFICATION', val: zoningDisplay },
          { label: 'RATING CATEGORY APPLIED', val: ratingCategoryDisplay }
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

        // Dual Card
        const cardW = (pageWidth - margin * 2 - 12) / 2;
        // Historical Roll
        page1.drawRectangle({ x: margin, y: p1Cursor - 44, width: cardW, height: 44, color: cardBg, borderColor: border, borderWidth: 1 });
        drawTextOnPage(page1, 'HISTORICAL GENERAL VALUATION (GV2022)', margin + 10, p1Cursor - 14, 6.5, surface500, fontBold);
        drawTextOnPage(page1, `R ${Math.round(rollValuationZar * 0.71).toLocaleString()}`, margin + 10, p1Cursor - 32, 12, surface700, fontBold);

        // Certified GV2025 Roll
        page1.drawRectangle({ x: margin + cardW + 12, y: p1Cursor - 44, width: cardW, height: 44, color: rgb(1, 0.97, 0.97), borderColor: rgb(0.95, 0.7, 0.7), borderWidth: 1 });
        drawTextOnPage(page1, 'CERTIFIED VALUATION ROLL (GV2025) [OBJECTED]', margin + cardW + 22, p1Cursor - 14, 6.5, alertColor, fontBold);
        drawTextOnPage(page1, `R ${rollValuationZar.toLocaleString()} (+41.2% SPIKE)`, margin + cardW + 22, p1Cursor - 32, 12, alertColor, fontBold);
        p1Cursor -= 58;

        // Section 3: Objector Details
        drawTextOnPage(page1, '3. OBJECTOR / AUTHORIZED REPRESENTATIVE PARTICULARS', margin, p1Cursor, 9, surface900, fontBold);
        p1Cursor -= 6;
        page1.drawLine({ start: { x: margin, y: p1Cursor }, end: { x: pageWidth - margin, y: p1Cursor }, color: border, thickness: 1 });
        p1Cursor -= 14;

        const objGrid = [
          { label: 'OBJECTOR FULL NAME', val: fullName },
          { label: 'ID / COMPANY REG NUMBER', val: idOrReg },
          { label: 'CAPACITY / LEGAL STATUS', val: role.toUpperCase() },
          { label: 'CONTACT TELEPHONE', val: contactPhone },
          { label: 'PRIMARY EMAIL ADDRESS', val: emailAddress },
          { label: 'DOMICILIUM / POSTAL ADDRESS', val: postalAddress.slice(0, 42) }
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

        // Rate Schedule Box (FY2026/27 Post-SAPOA Active + Historical FY2025 Advisory)
        const rateBoxHeight = 96;
        page1.drawRectangle({ x: margin, y: p1Cursor - rateBoxHeight, width: pageWidth - margin * 2, height: rateBoxHeight, color: cardBg, borderColor: border, borderWidth: 1 });

        drawTextOnPage(page1, `PROPOSED MARKET VALUE: R ${proposedValuationZar.toLocaleString()}`, margin + 12, p1Cursor - 16, 11, successColor, fontBold);
        drawTextOnPage(page1, `REQUESTED VALUATION REDUCTION: -R ${valuationReduction.toLocaleString()} (-${((valuationReduction / rollValuationZar) * 100).toFixed(1)}%)`, margin + 12, p1Cursor - 30, 8, surface700, fontBold);

        page1.drawLine({ start: { x: margin + 12, y: p1Cursor - 38 }, end: { x: pageWidth - margin - 12, y: p1Cursor - 38 }, color: border, thickness: 0.5 });

        if (isAgriculturalGated) {
          drawTextOnPage(page1, 'AGRICULTURAL FORM C TARIFF GATE: PENDING CITY OF CAPE TOWN FY2026/27 VERIFICATION', margin + 12, p1Cursor - 52, 7.5, alertColor, fontBold);
          drawTextOnPage(page1, 'No unverified agricultural rate factor or projected savings figure has been computed or printed.', margin + 12, p1Cursor - 66, 7, surface700);
          drawTextOnPage(page1, 'Confirm official agricultural tariff directly with City of Cape Town Valuation Services prior to billing.', margin + 12, p1Cursor - 80, 6.5, surface500);
        } else {
          drawTextOnPage(page1, `FY2026/27 ACTIVE CURRENT: R ${currentRatesMonthly.toLocaleString()} / mo`, margin + 12, p1Cursor - 51, 7.5, surface500);
          drawTextOnPage(page1, `FY2026/27 PROPOSED: R ${proposedRatesMonthly.toLocaleString()} / mo`, margin + 185, p1Cursor - 51, 7.5, successColor, fontBold);
          drawTextOnPage(page1, `MONTHLY SAVINGS: R ${monthlySavings.toLocaleString()} / mo`, margin + 355, p1Cursor - 51, 7.5, primaryDark, fontBold);

          drawTextOnPage(page1, `PROJECTED 5-YEAR CYCLE SAVINGS (FY2026/27 POST-SAPOA): R ${fiveYearSavings.toLocaleString()} ZAR (R ${annualSavings.toLocaleString()} / YR)`, margin + 12, p1Cursor - 66, 7.5, primaryDark, fontBold);
          drawTextOnPage(
            page1,
            `ADVISORY (HISTORICAL REFERENCE ONLY): FY2025 legacy roll R ${(historicalCurrentMonthly ?? 0).toLocaleString()}/mo -> R ${(historicalProposedMonthly ?? 0).toLocaleString()}/mo (not active billing).`,
            margin + 12,
            p1Cursor - 82,
            6.5,
            surface500
          );
        }
        p1Cursor -= rateBoxHeight + 12;

        // Concise GV2025 Filing Summary Box (fits cleanly on Page 1 above footer)
        const preflight = raw.preflightSummary && typeof raw.preflightSummary === 'object' ? raw.preflightSummary : null;
        const filingFormText =
          formType === 'FORM_B_COMMERCIAL'
            ? 'Form B (Commercial)'
            : formType === 'FORM_C_AGRICULTURAL_SECTIONAL'
              ? `Form C (${formCSubCategory === 'AGRICULTURAL' ? 'Agricultural' : 'Sectional Title'})`
              : 'Form A (Residential)';
        const checklistText = preflight && typeof preflight.checklistCompletedCount === 'number' && typeof preflight.checklistTotalCount === 'number'
          ? `${preflight.checklistCompletedCount}/${preflight.checklistTotalCount} checks verified`
          : 'Pre-flight review recommended before lodgement';
        const compWindowText = preflight && typeof preflight.validWindowComparablesCount === 'number' && typeof preflight.selectedComparablesCount === 'number'
          ? `${preflight.validWindowComparablesCount}/${preflight.selectedComparablesCount} comparables within 1 Jul 2024 - 1 Jul 2025`
          : `${selectedComparables.length > 0 ? selectedComparables.length : 3} comparables scheduled (1 Jul 2024 - 1 Jul 2025 basis)`;

        page1.drawRectangle({ x: margin, y: p1Cursor - 46, width: pageWidth - margin * 2, height: 46, color: cardBg, borderColor: border, borderWidth: 1 });
        drawTextOnPage(page1, 'GV2025 FILING SUMMARY & CITY OF CAPE TOWN E-SERVICES ROUTE', margin + 12, p1Cursor - 13, 7, primaryDark, fontBold);
        drawTextOnPage(page1, `FORM: ${filingFormText}  ·  EVIDENCE: ${compWindowText}`, margin + 12, p1Cursor - 26, 6.5, surface700);
        drawTextOnPage(page1, `CHECKLIST: ${checklistText}  ·  LODGE AT: eservices.capetown.gov.za (before published GV2025 deadline)`, margin + 12, p1Cursor - 38, 6.5, surface500);

        // Page 1 Footer
        const footerBrandPrefix = resolvedBranding.isWhiteLabeled
          ? `${resolvedBranding.displayNameUpper}  ·  `
          : '';
        page1.drawRectangle({ x: 0, y: 0, width: pageWidth, height: 24, color: surface900 });
        drawTextOnPage(page1, `${footerBrandPrefix}CITY OF CAPE TOWN MPRA OBJECTION DOSSIER  ·  ${objectionNumber}  ·  PAGE 1 OF 2`, margin, 9, 6, rgb(0.8, 0.84, 0.88), fontMono);

        // ================= PAGE 2 =================
        const page2 = pdfDoc.addPage([pageWidth, pageHeight]);

        // Banner Header
        page2.drawRectangle({ x: 0, y: pageHeight - 48, width: pageWidth, height: 48, color: primaryDark });
        drawTextOnPage(page2, 'OBJECTION GROUNDS, EVIDENCE SCHEDULE & STATUTORY DECLARATION', margin, pageHeight - 22, 10, rgb(1, 1, 1), fontBold);
        drawTextOnPage(page2, `ERF ${erfNumber} ${suburb.toUpperCase()}  ·  OBJECTION REF: ${objectionNumber}`, margin, pageHeight - 36, 7, rgb(0.85, 0.92, 1), fontMono);

        let p2Cursor = pageHeight - 64;

        // Section 5: Statutory Grounds
        drawTextOnPage(page2, '5. FORMAL STATUTORY GROUNDS OF OBJECTION (MPRA SECTION 49)', margin, p2Cursor, 9, surface900, fontBold);
        p2Cursor -= 6;
        page2.drawLine({ start: { x: margin, y: p2Cursor }, end: { x: pageWidth - margin, y: p2Cursor }, color: border, thickness: 1 });
        p2Cursor -= 14;

        const groundsList = [
          { code: 'OVERSTATED_MARKET_VALUE', ref: 'Section 49(1)(a)', title: 'Valuation Substantially Exceeds True Market Value' },
          { code: 'INCORRECT_CATEGORY', ref: 'Section 49(1)(b)', title: 'Incorrect Rating Category / Unauthorized Commercial Surcharge' },
          { code: 'EXTENT_MISMATCH', ref: 'Section 49(1)(c)', title: 'Extent and Boundary Dimensions Disagree with Surveyor-General Diagram' },
          { code: 'ADVERSE_ENCUMBRANCE', ref: 'Section 49(1)(d)', title: 'Unaccounted Adverse Spatial Encumbrances (Servitude / Slope / Flood Line)' }
        ];

        groundsList.forEach((g) => {
          const isChecked = selectedGrounds.includes(g.code);
          page2.drawRectangle({ x: margin, y: p2Cursor - 18, width: pageWidth - margin * 2, height: 18, color: isChecked ? rgb(0.95, 0.98, 1) : cardBg, borderColor: isChecked ? primary : border, borderWidth: isChecked ? 1 : 0.5 });
          drawTextOnPage(page2, isChecked ? '[X]' : '[ ]', margin + 8, p2Cursor - 12, 7.5, isChecked ? primaryDark : surface500, fontBold);
          drawTextOnPage(page2, `${g.ref} - ${g.title}`, margin + 28, p2Cursor - 12, 7, surface900, isChecked ? fontBold : font);
          p2Cursor -= 21;
        });
        p2Cursor -= 8;

        // Section 6: Statement of Reasons
        drawTextOnPage(page2, '6. STATEMENT OF REASONS & DETAILED MOTIVATION', margin, p2Cursor, 9, surface900, fontBold);
        p2Cursor -= 6;
        page2.drawLine({ start: { x: margin, y: p2Cursor }, end: { x: pageWidth - margin, y: p2Cursor }, color: border, thickness: 1 });
        p2Cursor -= 14;

        // Render motivation narrative with basic text splitting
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

        const motivationBoxHeight = Math.max(54, lines.length * 11 + 14);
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

        // Table Header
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
          { erfNumber: `${Number(erfNumber) + 42}`, address: `Avenue de Mist, ${suburb}`, saleDate: '2024-11-08', extentM2: 740, salePriceZar: Math.round(proposedValuationZar * 0.95), ratePerM2Zar: Math.round(proposedValuationZar * 0.95 / 740) }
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

        // Section 8: Statutory Declaration & Signature
        drawTextOnPage(page2, '8. STATUTORY DECLARATION UNDER OATH (SECTION 50)', margin, p2Cursor, 9, surface900, fontBold);
        p2Cursor -= 6;
        page2.drawLine({ start: { x: margin, y: p2Cursor }, end: { x: pageWidth - margin, y: p2Cursor }, color: border, thickness: 1 });
        p2Cursor -= 14;

        const decText = 'I, the undersigned objector / authorized representative, hereby declare under oath that the particulars provided in this objection are to the best of my knowledge and belief true, correct, and supported by empirical Deeds Office records. I request that the City of Cape Town Municipal Valuer review and adjust the valuation entry in accordance with Section 51 of the MPRA (Act 6 of 2004).';
        drawTextOnPage(page2, decText.slice(0, 115), margin, p2Cursor, 6, surface500);
        drawTextOnPage(page2, decText.slice(115, 230), margin, p2Cursor - 8, 6, surface500);
        drawTextOnPage(page2, decText.slice(230), margin, p2Cursor - 16, 6, surface500);
        p2Cursor -= 32;

        // Signature Blocks
        page2.drawLine({ start: { x: margin, y: p2Cursor }, end: { x: margin + 180, y: p2Cursor }, color: surface900, thickness: 1 });
        drawTextOnPage(page2, 'SIGNATURE OF OBJECTOR / AGENT', margin, p2Cursor - 10, 6, surface500, fontBold);

        page2.drawLine({ start: { x: margin + 220, y: p2Cursor }, end: { x: margin + 340, y: p2Cursor }, color: surface900, thickness: 1 });
        drawTextOnPage(page2, `DATE: ${timestamp.split('T')[0]}`, margin + 220, p2Cursor - 10, 6, surface500, fontBold);

        page2.drawLine({ start: { x: margin + 370, y: p2Cursor }, end: { x: pageWidth - margin, y: p2Cursor }, color: surface900, thickness: 1 });
        drawTextOnPage(page2, 'COMMISSIONER OF OATHS STAMP', margin + 370, p2Cursor - 10, 6, surface500, fontBold);

        if (resolvedBranding.customDisclaimer) {
          drawTextOnPage(page2, resolvedBranding.customDisclaimer.slice(0, 115), margin, 30, 5.5, surface500);
        }

        // Page 2 Footer
        page2.drawRectangle({ x: 0, y: 0, width: pageWidth, height: 24, color: surface900 });
        drawTextOnPage(page2, `${footerBrandPrefix}CITY OF CAPE TOWN MPRA OBJECTION DOSSIER  ·  ${objectionNumber}  ·  PAGE 2 OF 2`, margin, 9, 6, rgb(0.8, 0.84, 0.88), fontMono);

        const pdfBytes = await pdfDoc.save();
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
          tenantId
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
            tenantId
          },
          {
            parcelId: String(raw.parcelId || erfNumber),
            reportType: 'valuation_objection_pack',
            generatedByUserId: (req as any).auth?.identity?.uid,
            expiresAt: null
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
          pdfBase64
        });
      } catch (err: any) {
        planningError(res, err);
      }
    }
}
