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
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
import {
  computeCanonicalPayloadDigest,
  createReportSealRecord,
  deriveShortCode,
} from '../../services/reports/ReportSealEngine.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import { computeEvidenceProvenanceDigest } from '../../services/valuation/valuationEvidenceService.ts';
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

const SYNTHETIC_STREET_PATTERNS = [
  /\bnearby road\b/i,
  /\bpark crescent\b/i,
  /\bavenue de mist\b/i,
  /\bvictoria way\b/i,
];

interface ValidatedComparableRow {
  erfNumber: string;
  address: string;
  suburb: string;
  saleDate: string;
  salePriceZar: number;
  extentM2: number;
  ratePerM2Zar: number;
  transferReference: string;
  deedNumber: string;
  providerName: string;
  sourceType: 'provider' | 'manual_user_entry';
  retrievedAt: string;
}

function validateComparableEntries(
  rawList: unknown,
  fallbackSuburb: string,
  sanitizeAgentText: (value: string, max?: number) => string
): { valid: true; rows: ValidatedComparableRow[] } | { valid: false; error: string } {
  if (rawList === undefined || rawList === null) {
    return { valid: true, rows: [] };
  }
  if (!Array.isArray(rawList)) {
    return { valid: false, error: 'selectedComparables must be an array.' };
  }

  const rows: ValidatedComparableRow[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') {
      return { valid: false, error: `Comparable entry at index ${i} must be an object.` };
    }
    const rec = item as Record<string, any>;
    const rawId = typeof rec.id === 'string' ? rec.id.trim() : '';
    const rawSourceType = typeof rec.sourceType === 'string'
      ? rec.sourceType.trim()
      : typeof rec.provenance?.sourceType === 'string'
        ? rec.provenance.sourceType.trim()
        : '';
    const rawTier = typeof rec.provenanceTier === 'string'
      ? rec.provenanceTier.trim()
      : typeof rec.provenance?.tier === 'string'
        ? rec.provenance.tier.trim()
        : '';

    if (/^comp-sale-\d+-/i.test(rawId) || rawSourceType === 'synthetic' || rawTier === 'UNAVAILABLE') {
      return {
        valid: false,
        error: `Comparable entry at index ${i} was rejected because synthetic or unavailable records cannot be submitted in an MPRA Section 49 objection.`,
      };
    }

    if (rawSourceType !== 'provider' && rawSourceType !== 'manual_user_entry') {
      return {
        valid: false,
        error: `Comparable entry at index ${i} is missing a valid sourceType ('provider' or 'manual_user_entry').`,
      };
    }

    const erfNumber = sanitizeAgentText(String(rec.erfNumber || ''), 32).replace(/^erf\s*/i, '').trim();
    const address = sanitizeAgentText(String(rec.address || ''), 120).trim();
    const suburb = sanitizeAgentText(String(rec.suburb || fallbackSuburb), 80).trim();
    const saleDate = sanitizeAgentText(String(rec.saleDate || ''), 24).trim();
    const salePriceZar = Number(rec.salePriceZar);
    const extentM2 = Number(rec.extentM2);
    const transferReference = sanitizeAgentText(
      String(
        rec.transferReference ||
          rec.deedNumber ||
          rec.provenance?.transferReference ||
          rec.provenance?.deedNumber ||
          ''
      ),
      64
    ).trim();
    const deedNumber = sanitizeAgentText(
      String(rec.deedNumber || rec.provenance?.deedNumber || transferReference),
      64
    ).trim();
    const providerName = sanitizeAgentText(
      String(rec.providerName || rec.provenance?.providerName || ''),
      80
    ).trim();
    const retrievedAt = sanitizeAgentText(
      String(rec.retrievedAt || rec.provenance?.retrievedAt || ''),
      40
    ).trim();

    if (!erfNumber || !address || !saleDate || !Number.isFinite(Date.parse(saleDate))) {
      return {
        valid: false,
        error: `Comparable entry at index ${i} must include a valid erfNumber, address, and ISO saleDate.`,
      };
    }
    if (!Number.isFinite(salePriceZar) || salePriceZar <= 0 || !Number.isFinite(extentM2) || extentM2 <= 0) {
      return {
        valid: false,
        error: `Comparable entry at index ${i} must include positive salePriceZar and extentM2 values.`,
      };
    }
    if (!transferReference || !providerName) {
      return {
        valid: false,
        error: `Comparable entry at index ${i} must include a verified transferReference/deedNumber and providerName attribution.`,
      };
    }
    if (
      rawSourceType === 'provider' &&
      SYNTHETIC_STREET_PATTERNS.some((pattern) => pattern.test(address))
    ) {
      return {
        valid: false,
        error: `Comparable entry at index ${i} matched a disallowed synthetic placeholder address.`,
      };
    }

    const ratePerM2Zar =
      Number.isFinite(Number(rec.ratePerM2Zar)) && Number(rec.ratePerM2Zar) > 0
        ? Math.round(Number(rec.ratePerM2Zar))
        : Math.round(salePriceZar / extentM2);

    rows.push({
      erfNumber,
      address,
      suburb,
      saleDate,
      salePriceZar: Math.round(salePriceZar),
      extentM2: Math.round(extentM2),
      ratePerM2Zar,
      transferReference,
      deedNumber,
      providerName,
      sourceType: rawSourceType,
      retrievedAt,
    });
  }

  return { valid: true, rows };
}

function parseOptionalPositiveZar(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(1000000000, Math.max(10000, Math.floor(n)));
}

export function createValuationAppealPacketHandler(
  deps: ValuationAppealPacketDependencies
): RequestHandler {
  const { getDb, sanitizeAgentText, planningError } = deps;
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

        const rollValuationZar = parseOptionalPositiveZar(raw.rollValuationZar);
        const proposedValuationZar = parseOptionalPositiveZar(raw.proposedValuationZar);
        if (!rollValuationZar || !proposedValuationZar) {
          return res.status(400).json({
            success: false,
            error: 'Valid positive rollValuationZar and proposedValuationZar figures are required.',
            code: 'INVALID_VALUATION',
          });
        }

        const previousRollValuationZar = parseOptionalPositiveZar(raw.previousRollValuationZar);
        const previousRollProviderLabel = sanitizeAgentText(
          String(raw.previousRollProvenance?.providerName || ''),
          48
        ).trim();
        const currentRollProviderLabel = sanitizeAgentText(
          String(raw.currentRollProvenance?.providerName || ''),
          48
        ).trim();

        const compValidation = validateComparableEntries(
          raw.selectedComparables,
          suburb,
          sanitizeAgentText
        );
        if (compValidation.valid === false) {
          return res.status(400).json({
            success: false,
            error: compValidation.error,
            code: 'INVALID_COMPARABLE_EVIDENCE',
          });
        }
        const validatedComparables = compValidation.rows;

        const currentMatrix = coctFY2025(rollValuationZar, isCommercial ? 'Commercial' : 'Single Residential 1');
        const proposedMatrix = coctFY2025(proposedValuationZar, isCommercial ? 'Commercial' : 'Single Residential 1');

        const currentRatesMonthly = currentMatrix.monthlyPropertyRatesZar;
        const proposedRatesMonthly = proposedMatrix.monthlyPropertyRatesZar;
        const monthlySavings = Math.max(0, currentRatesMonthly - proposedRatesMonthly);
        const annualSavings = monthlySavings * 12;
        const fiveYearSavings = annualSavings * 5;
        const valuationReduction = Math.max(0, rollValuationZar - proposedValuationZar);

        const actualVariancePct =
          previousRollValuationZar && previousRollValuationZar > 0
            ? Number((((rollValuationZar - previousRollValuationZar) / previousRollValuationZar) * 100).toFixed(1))
            : null;

        const selectedGrounds: string[] = Array.isArray(raw.selectedGrounds) ? raw.selectedGrounds : [
          'OVERSTATED_MARKET_VALUE'
        ];
        const motivationNarrative = sanitizeAgentText(
          raw.motivationNarrative ||
          `Objection lodged under Section 49 of the MPRA (Act 6 of 2004). The GV2025 certified market valuation of R ${rollValuationZar.toLocaleString()} overstates the true arm's length market value of the subject property as of 1 July 2025. Requested fair market value: R ${proposedValuationZar.toLocaleString()}.`,
          2000
        );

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
        drawTextOnPage(page1, `FORM ${isCommercial ? 'B: NON-RESIDENTIAL' : 'A: RESIDENTIAL'} - FORMAL NOTICE OF OBJECTION (SECTION 49)`, p1HeaderX, pageHeight - 52, 8.5, rgb(1, 0.95, 0.7), fontBold);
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

        const cadGrid = [
          { label: 'ERF / PROPERTY NUMBER', val: `Erf ${erfNumber}` },
          { label: 'ALLOTMENT AREA / SUBURB', val: `${allotmentArea} / ${suburb}` },
          { label: 'PHYSICAL STREET ADDRESS', val: streetAddress },
          { label: 'SPATIAL ANCHOR (EPSG:4326)', val: `[${coordLng.toFixed(4)}, ${coordLat.toFixed(4)}]` },
          { label: 'ZONING CLASSIFICATION', val: isCommercial ? 'Business & Commercial (GB1)' : 'Single Residential 1 (SR1)' },
          { label: 'RATING CATEGORY APPLIED', val: isCommercial ? `Commercial (Factor ${currentMatrix.band.commercialRateFactor})` : `Residential (Factor ${currentMatrix.band.residentialRateFactor})` }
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
        // Historical Roll (GV2022) — verified figure or "Not provided"
        page1.drawRectangle({ x: margin, y: p1Cursor - 48, width: cardW, height: 48, color: cardBg, borderColor: border, borderWidth: 1 });
        drawTextOnPage(page1, 'HISTORICAL GENERAL VALUATION (GV2022)', margin + 10, p1Cursor - 13, 6.5, surface500, fontBold);
        drawTextOnPage(
          page1,
          previousRollValuationZar ? `R ${previousRollValuationZar.toLocaleString()}` : 'Not provided',
          margin + 10,
          p1Cursor - 29,
          11,
          surface700,
          fontBold
        );
        drawTextOnPage(
          page1,
          previousRollValuationZar
            ? `Source: ${previousRollProviderLabel || 'Declared Municipal Roll'}`
            : 'Source: Historical GV2022 roll figure unavailable',
          margin + 10,
          p1Cursor - 41,
          5.5,
          surface500
        );

        // Certified GV2025 Roll with actual computed variance
        const varianceLabel =
          actualVariancePct !== null
            ? ` (${actualVariancePct >= 0 ? '+' : ''}${actualVariancePct.toFixed(1)}% vs GV2022)`
            : '';
        page1.drawRectangle({ x: margin + cardW + 12, y: p1Cursor - 48, width: cardW, height: 48, color: rgb(1, 0.97, 0.97), borderColor: rgb(0.95, 0.7, 0.7), borderWidth: 1 });
        drawTextOnPage(page1, 'CERTIFIED VALUATION ROLL (GV2025) [OBJECTED]', margin + cardW + 22, p1Cursor - 13, 6.5, alertColor, fontBold);
        drawTextOnPage(
          page1,
          `R ${rollValuationZar.toLocaleString()}${varianceLabel}`,
          margin + cardW + 22,
          p1Cursor - 29,
          10.5,
          alertColor,
          fontBold
        );
        drawTextOnPage(
          page1,
          `Source: ${currentRollProviderLabel || 'Declared GV2025 Municipal Roll'}`,
          margin + cardW + 22,
          p1Cursor - 41,
          5.5,
          surface500
        );
        p1Cursor -= 62;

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

        // Rate Schedule Box
        page1.drawRectangle({ x: margin, y: p1Cursor - 78, width: pageWidth - margin * 2, height: 78, color: cardBg, borderColor: border, borderWidth: 1 });

        drawTextOnPage(page1, `PROPOSED MARKET VALUE: R ${proposedValuationZar.toLocaleString()}`, margin + 12, p1Cursor - 16, 11, successColor, fontBold);
        drawTextOnPage(page1, `REQUESTED VALUATION REDUCTION: -R ${valuationReduction.toLocaleString()} (-${((valuationReduction / rollValuationZar) * 100).toFixed(1)}%)`, margin + 12, p1Cursor - 30, 8, surface700, fontBold);

        page1.drawLine({ start: { x: margin + 12, y: p1Cursor - 38 }, end: { x: pageWidth - margin - 12, y: p1Cursor - 38 }, color: border, thickness: 0.5 });

        drawTextOnPage(page1, `CERTIFIED MONTHLY RATES: R ${currentRatesMonthly.toLocaleString()} / mo`, margin + 12, p1Cursor - 52, 7.5, surface500);
        drawTextOnPage(page1, `PROPOSED MONTHLY RATES: R ${proposedRatesMonthly.toLocaleString()} / mo`, margin + 180, p1Cursor - 52, 7.5, successColor, fontBold);
        drawTextOnPage(page1, `MONTHLY SAVINGS: R ${monthlySavings.toLocaleString()} / mo`, margin + 350, p1Cursor - 52, 7.5, primaryDark, fontBold);

        drawTextOnPage(page1, `PROJECTED 5-YEAR VALUATION CYCLE SAVINGS: R ${fiveYearSavings.toLocaleString()} ZAR (CUMULATIVE TAX RELIEF)`, margin + 12, p1Cursor - 68, 8, primaryDark, fontBold);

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

        // Section 7: Comparable Sales Schedule (strictly verified/manual entries — zero fabricated fallbacks)
        drawTextOnPage(page2, '7. SCHEDULE OF COMPARABLE SALES EVIDENCE & PROVENANCE', margin, p2Cursor, 9, surface900, fontBold);
        p2Cursor -= 6;
        page2.drawLine({ start: { x: margin, y: p2Cursor }, end: { x: pageWidth - margin, y: p2Cursor }, color: border, thickness: 1 });
        p2Cursor -= 12;

        const compRows = validatedComparables.slice(0, 4);

        if (compRows.length > 0) {
          // Table Header
          page2.drawRectangle({ x: margin, y: p2Cursor - 14, width: pageWidth - margin * 2, height: 14, color: surface900 });
          drawTextOnPage(page2, 'ERF #', margin + 6, p2Cursor - 10, 5.5, rgb(1, 1, 1), fontBold);
          drawTextOnPage(page2, 'ADDRESS', margin + 44, p2Cursor - 10, 5.5, rgb(1, 1, 1), fontBold);
          drawTextOnPage(page2, 'DEED / REF', margin + 170, p2Cursor - 10, 5.5, rgb(1, 1, 1), fontBold);
          drawTextOnPage(page2, 'SALE DATE', margin + 245, p2Cursor - 10, 5.5, rgb(1, 1, 1), fontBold);
          drawTextOnPage(page2, 'EXTENT', margin + 300, p2Cursor - 10, 5.5, rgb(1, 1, 1), fontBold);
          drawTextOnPage(page2, 'SALE PRICE', margin + 348, p2Cursor - 10, 5.5, rgb(1, 1, 1), fontBold);
          drawTextOnPage(page2, 'PROVENANCE', margin + 430, p2Cursor - 10, 5.5, rgb(1, 1, 1), fontBold);
          p2Cursor -= 16;

          compRows.forEach((row, rIdx) => {
            const rBg = rIdx % 2 === 0 ? cardBg : rgb(1, 1, 1);
            page2.drawRectangle({ x: margin, y: p2Cursor - 16, width: pageWidth - margin * 2, height: 16, color: rBg, borderColor: border, borderWidth: 0.5 });
            drawTextOnPage(page2, `Erf ${row.erfNumber}`.slice(0, 11), margin + 6, p2Cursor - 11, 5.5, surface900, fontBold);
            drawTextOnPage(page2, row.address.slice(0, 25), margin + 44, p2Cursor - 11, 5.5, surface700);
            drawTextOnPage(page2, row.transferReference.slice(0, 15), margin + 170, p2Cursor - 11, 5.5, primaryDark, fontMono);
            drawTextOnPage(page2, row.saleDate.slice(0, 10), margin + 245, p2Cursor - 11, 5.5, surface700);
            drawTextOnPage(page2, `${row.extentM2} m²`, margin + 300, p2Cursor - 11, 5.5, surface700);
            drawTextOnPage(page2, `R ${row.salePriceZar.toLocaleString()}`, margin + 348, p2Cursor - 11, 5.5, surface900, fontBold);
            const provTag =
              row.sourceType === 'provider'
                ? `${row.providerName}`.slice(0, 20)
                : `Manual: ${row.providerName}`.slice(0, 20);
            drawTextOnPage(page2, provTag, margin + 430, p2Cursor - 11, 5.5, surface500);
            p2Cursor -= 18;
          });
        } else {
          page2.drawRectangle({ x: margin, y: p2Cursor - 28, width: pageWidth - margin * 2, height: 28, color: cardBg, borderColor: border, borderWidth: 0.75 });
          drawTextOnPage(
            page2,
            'No comparable sales schedule attached to this submission.',
            margin + 10,
            p2Cursor - 12,
            7,
            surface700,
            fontBold
          );
          drawTextOnPage(
            page2,
            'Objection relies on submitted municipal valuation roll particulars, statutory grounds, and supporting annexures.',
            margin + 10,
            p2Cursor - 22,
            6,
            surface500
          );
          p2Cursor -= 32;
        }
        p2Cursor -= 10;

        // Section 8: Statutory Declaration & Signature (accurately reflects attached evidence)
        drawTextOnPage(page2, '8. STATUTORY DECLARATION UNDER OATH (SECTION 50)', margin, p2Cursor, 9, surface900, fontBold);
        p2Cursor -= 6;
        page2.drawLine({ start: { x: margin, y: p2Cursor }, end: { x: pageWidth - margin, y: p2Cursor }, color: border, thickness: 1 });
        p2Cursor -= 14;

        const hasManualComp = compRows.some((r) => r.sourceType === 'manual_user_entry');
        const decText =
          compRows.length === 0
            ? 'I, the undersigned objector / authorized representative, hereby declare under oath that the particulars and statutory grounds provided in this objection are to the best of my knowledge and belief true and correct. No comparable sales schedule is attached to this submission. I request that the City of Cape Town Municipal Valuer review and adjust the valuation entry in accordance with Section 51 of the MPRA (Act 6 of 2004).'
            : hasManualComp
              ? 'I, the undersigned objector / authorized representative, hereby declare under oath that the particulars provided in this objection, including the attached comparable sales schedule and declared transfer references, are to the best of my knowledge and belief true and correct. I request that the City of Cape Town Municipal Valuer review and adjust the valuation entry in accordance with Section 51 of the MPRA (Act 6 of 2004).'
              : 'I, the undersigned objector / authorized representative, hereby declare under oath that the particulars provided in this objection are to the best of my knowledge and belief true, correct, and supported by the attached registered Deeds Office comparable sales records. I request that the City of Cape Town Municipal Valuer review and adjust the valuation entry in accordance with Section 51 of the MPRA (Act 6 of 2004).';

        const decWords = decText.split(' ');
        const decLines: string[] = [];
        let decLine = '';
        for (const dw of decWords) {
          if ((decLine + ' ' + dw).length > 108) {
            decLines.push(decLine);
            decLine = dw;
          } else {
            decLine = decLine ? decLine + ' ' + dw : dw;
          }
        }
        if (decLine) decLines.push(decLine);
        decLines.slice(0, 4).forEach((dl, idx) => {
          drawTextOnPage(page2, dl, margin, p2Cursor - idx * 8, 6, surface500);
        });
        p2Cursor -= decLines.slice(0, 4).length * 8 + 16;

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

        // Bind evidence provenance hash into ReportSealEngine digest
        const evidenceProvenanceHash = computeEvidenceProvenanceDigest({
          gv2022Roll: previousRollValuationZar
            ? {
                marketValueZar: previousRollValuationZar,
                provenance: raw.previousRollProvenance ?? null,
              }
            : null,
          gv2025Roll: {
            marketValueZar: rollValuationZar,
            provenance: raw.currentRollProvenance ?? null,
          },
          comparables: compRows,
        });

        // Cryptographic Report Sealing & Usage Tracking (bound to verified auth tenantId)
        const sealPayload = {
          erfNumber,
          allotmentArea: suburb,
          valuationZar: proposedValuationZar,
          monthlyRatesZar: proposedRatesMonthly,
          zoningCode: isCommercial ? 'GB1' : 'SR1',
          coordinates: [coordLng, coordLat] as [number, number],
          generatedAt: timestamp,
          tenantId,
          evidenceProvenanceHash,
        };
        const sealDigest = computeCanonicalPayloadDigest(sealPayload);
        const shortCode = deriveShortCode(sealDigest);
        const sealRecord = createReportSealRecord(
          sealPayload,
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
            evidenceProvenanceHash,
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
            groundsCount: selectedGrounds.length,
            comparablesCount: compRows.length
          },
          pdfBase64
        });
      } catch (err: any) {
        planningError(res, err);
      }
    }
}
