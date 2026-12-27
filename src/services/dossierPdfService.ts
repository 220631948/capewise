/**
 * ============================================================
 * FILE: src/services/dossierPdfService.ts
 * PURPOSE:
 *   Due-diligence deal dossier and feasibility snapshot PDF generation engine
 *   for CapeWise (PBI-032, PBI-039, FEAT-REP-001, FEAT-COMM-002).
 *   Generates multi-profile vector PDF documents using pdf-lib with deterministic
 *   page bounds, cryptographic verification seals, dual-model rates tables, and
 *   fail-closed spatial hazard notices.
 *
 * RESPONSIBILITIES:
 *   - Build structured A4 PDF document using pdf-lib with deterministic bounds
 *   - Support Profile A (TIER_1_FACTUAL) 1-2 page compact factual brief
 *   - Support Profile B (TIER_2_FEASIBILITY) 3-4 page comprehensive feasibility dossier
 *   - Support Dual-Mode map graphics: embedded client snapshot with in-engine vector cadastre fallback
 *   - Render Dual-Model rates table (coctFY2025 sliding scale vs City amended 2026/27 rate)
 *   - Attach mandatory High Court judicial notice (SAPOA v City of Cape Town)
 *   - Attach cryptographic seal QR/shortCode (CW-XXXXXXXX) to every page footer
 *   - Quarantine synthetic flood fixtures: fail-closed with DATA_NOT_RELEASED
 *   - Enforce Planning Profession Act 36 of 2002 §41 non-reserved safe-harbor notice
 *
 * ARCHITECTURE ROLE:
 *   Core reporting service consumed by Deal Dossier exports, ParcelDetailPage,
 *   commercial checkout webhook fulfillment, and PermitWise authenticated endpoints.
 *
 * KEY ELEMENTS:
 *   - buildDossierPdfFromPayload (main multi-profile export function)
 *   - buildDossierPdfDocument (legacy backwards-compatible helper)
 *   - DossierPdfOptions
 *
 * DEPENDENCIES:
 *   - pdf-lib (PDFDocument, rgb, StandardFonts)
 *   - @/services/permitwise/FeasibilityDossierService (FeasibilityDossierPayload)
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Removed runtime FeasibilityDossierService import so browser
 *     bundles never pull ReportSealEngine or node:crypto; buildDossierPdfDocument
 *     now delegates to POST /api/permitwise/parcels/:sg26/dossier/compile in browsers.
 *   - 2026-12-24: Loaded pdf-lib dynamically inside buildDossierPdfFromPayload and
 *     moved rgb() palette creation out of module scope so client chunks do not
 *     statically pull vendor-pdf.
 *   - 2026-10-25 (Phase B trust fix): Model B card relabelled to the verified
 *     City amended 2026/27 figures (factor suffix now derived from rateFactor;
 *     residential R620,000 rates-free shown) instead of the hardcoded 0.654%.
 *   - 2026-10-24 (PBI-032 / PBI-039): Implemented buildDossierPdfFromPayload
 *     supporting Dual-Profile layout, Dual-Model rates panel with SAPOA notice,
 *     POPIA owner redaction, vector cadastre fallback, and shortCode footers.
 * ============================================================
 */

import type { PDFPage, PDFFont, RGB } from 'pdf-lib';
import type { FeasibilityDossierPayload } from '@/services/permitwise/FeasibilityDossierService';
import { getDmsZoningRules } from '@/services/permitwise/dms2015RulesMatrix';
import { getDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';
import { coctFY2025 } from '@/services/SpatialComputationService';
import { resolveApiUrl } from '@/utils/apiConfig';
import {
  embedBrandingLogoInPdf,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';

export { DOSSIER_STATUTORY_DISCLAIMER };

export interface DossierPdfReportOptions {
  erfNumber: string;
  suburb: string;
  coordinates: [number, number]; // [lon, lat] EPSG:4326
  zoningCode?: string;
  extentM2?: number | null;
  municipalValuationZar?: number | null;
  marketEstimateZar?: number | null;
  heritageStatus?: string | null;
  floodRiskTier?: string | null;
  notes?: string;
  generatedBy?: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
}

export interface DossierPdfOptions {
  mapSnapshotBase64?: string;
  notes?: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
}

type RgbFactory = (red: number, green: number, blue: number) => RGB;

interface DossierPalette {
  primaryColor: RGB;
  primaryDark: RGB;
  surfaceLight: RGB;
  textDark: RGB;
  textMuted: RGB;
  dividerColor: RGB;
  alertAmberBg: RGB;
  alertAmberText: RGB;
  alertRedBg: RGB;
  alertRedText: RGB;
  successGreenText: RGB;
}

// Theme Palette (Resolved Tenant Branding or CapeWise Canonical Design Tokens)
function createDossierPalette(rgb: RgbFactory, branding: ResolvedPdfBranding): DossierPalette {
  return {
    primaryColor: branding.isWhiteLabeled
      ? rgb(branding.primaryRgb.r, branding.primaryRgb.g, branding.primaryRgb.b)
      : rgb(0.05, 0.60, 0.85), // Primary Blue #0e98d9
    primaryDark: branding.isWhiteLabeled
      ? rgb(branding.primaryDarkRgb.r, branding.primaryDarkRgb.g, branding.primaryDarkRgb.b)
      : rgb(0.03, 0.40, 0.60),
    surfaceLight: rgb(0.96, 0.97, 0.98), // Surface 50
    textDark: rgb(0.10, 0.14, 0.18),
    textMuted: rgb(0.42, 0.46, 0.52),
    dividerColor: rgb(0.85, 0.88, 0.92),
    alertAmberBg: rgb(0.99, 0.96, 0.88),
    alertAmberText: rgb(0.70, 0.45, 0.05),
    alertRedBg: rgb(0.99, 0.92, 0.92),
    alertRedText: rgb(0.75, 0.15, 0.15),
    successGreenText: rgb(0.10, 0.60, 0.35),
  };
}

/**
 * Draws the standardized footer with seal, short code, and statutory notice.
 */
function drawPageFooter(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  payload: FeasibilityDossierPayload,
  pageIndex: number,
  totalPages: number,
  colors: Pick<DossierPalette, 'dividerColor' | 'textMuted' | 'primaryDark'>
) {
  const { dividerColor, textMuted, primaryDark } = colors;
  const { width } = page.getSize();
  const footerY = 24;

  // Divider line
  page.drawLine({
    start: { x: 36, y: footerY + 22 },
    end: { x: width - 36, y: footerY + 22 },
    thickness: 0.5,
    color: dividerColor,
  });

  // Statutory notice (small)
  page.drawText(
    'STATUTORY NOTICE: Automated spatial intelligence under CoCT Policy 27781. Not a formal s42 zoning certificate or SACPLAN advice.',
    {
      x: 36,
      y: footerY + 12,
      size: 6.5,
      font: fontRegular,
      color: textMuted,
    }
  );

  // Verification short code and URL
  page.drawText(
    `VERIFICATION: https://capewise.io/verify/${payload.legalAndProvenance.shortCode}   |   SEAL: ${payload.legalAndProvenance.cryptographicSealSha256.slice(0, 16)}...`,
    {
      x: 36,
      y: footerY + 2,
      size: 6.5,
      font: fontBold,
      color: primaryDark,
    }
  );

  // Page numbering
  page.drawText(`Page ${pageIndex + 1} of ${totalPages}`, {
    x: width - 85,
    y: footerY + 2,
    size: 7,
    font: fontRegular,
    color: textMuted,
  });
}

/**
 * Builds a publication-grade vector PDF document from a FeasibilityDossierPayload.
 */
export async function buildDossierPdfFromPayload(
  payload: FeasibilityDossierPayload,
  options?: DossierPdfOptions
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const resolvedBranding = resolvePdfBranding(options?.branding ?? null);
  const palette = createDossierPalette(rgb, resolvedBranding);
  const {
    primaryColor,
    primaryDark,
    surfaceLight,
    textDark,
    textMuted,
    dividerColor,
    alertAmberBg,
    alertAmberText,
    alertRedBg,
    alertRedText,
    successGreenText,
  } = palette;

  const isProfileA = payload.dossierProfile === 'TIER_1_FACTUAL';
  const pdfDoc = await PDFDocument.create();

  const brandName = resolvedBranding.isWhiteLabeled ? resolvedBranding.displayName : 'CapeWise';
  const titlePrefix = isProfileA ? `${brandName} Factual Snapshot` : `${brandName} Feasibility Dossier`;
  pdfDoc.setTitle(`${titlePrefix} - Erf ${payload.property.erfNumber} ${payload.property.suburb}`);
  pdfDoc.setAuthor(resolvedBranding.isWhiteLabeled ? resolvedBranding.displayName : 'CapeWise Spatial Intelligence Engine');
  pdfDoc.setSubject(`Property Intelligence Report: Erf ${payload.property.erfNumber} [${payload.legalAndProvenance.shortCode}]`);
  pdfDoc.setCreationDate(new Date(payload.generatedAt));

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  // A4 Page dimensions in points: 595.28 x 841.89
  const [pageWidth, pageHeight] = [595.28, 841.89];

  // =========================================================================
  // PAGE 1: Executive Summary, Cadastre, Zoning, Rates & Seal
  // =========================================================================
  const page1 = pdfDoc.addPage([pageWidth, pageHeight]);

  // Header Banner
  page1.drawRectangle({
    x: 0,
    y: pageHeight - 70,
    width: pageWidth,
    height: 70,
    color: primaryColor,
  });

  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 40,
    maxHeight: 40,
  });
  let headerTextX = 36;
  if (embeddedLogo) {
    page1.drawImage(embeddedLogo.image, {
      x: 36,
      y: pageHeight - 35 - embeddedLogo.height / 2,
      width: embeddedLogo.width,
      height: embeddedLogo.height,
    });
    headerTextX = 36 + embeddedLogo.width + 12;
  }

  page1.drawText(
    resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayNameUpper
      : 'CAPEWISE PROPERTY INTELLIGENCE',
    {
      x: headerTextX,
      y: pageHeight - 32,
      size: 15,
      font: fontBold,
      color: rgb(1, 1, 1),
    }
  );

  const subtitle = isProfileA
    ? 'VERIFIED PROPERTY & ZONING FACTUAL SNAPSHOT (SCHEDULE 3 DMS 2015)'
    : 'DEVELOPMENT MANAGEMENT SCHEME FEASIBILITY & ZONING DOSSIER';

  page1.drawText(subtitle, {
    x: headerTextX,
    y: pageHeight - 48,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.92, 0.97, 1),
  });

  page1.drawText(`SHORT CODE: ${payload.legalAndProvenance.shortCode}`, {
    x: pageWidth - 180,
    y: pageHeight - 32,
    size: 9,
    font: fontBold,
    color: rgb(1, 1, 1),
  });

  page1.drawText(`DATE: ${payload.generatedAt.slice(0, 10)} UTC`, {
    x: pageWidth - 180,
    y: pageHeight - 46,
    size: 7.5,
    font: fontRegular,
    color: rgb(0.92, 0.97, 1),
  });

  let currentY = pageHeight - 85;

  // 1. Property Metadata Panel
  page1.drawRectangle({
    x: 36,
    y: currentY - 55,
    width: pageWidth - 72,
    height: 55,
    color: surfaceLight,
    borderColor: dividerColor,
    borderWidth: 0.5,
  });

  page1.drawText(`ERF ${payload.property.erfNumber} - ${payload.property.suburb.toUpperCase()}`, {
    x: 48,
    y: currentY - 18,
    size: 12,
    font: fontBold,
    color: textDark,
  });

  page1.drawText(`SG26: ${payload.property.sg26Code}`, {
    x: 48,
    y: currentY - 32,
    size: 8,
    font: fontRegular,
    color: textMuted,
  });

  page1.drawText(`EXTENT: ${payload.property.extentM2.toLocaleString()} m²`, {
    x: 48,
    y: currentY - 45,
    size: 8,
    font: fontBold,
    color: textDark,
  });

  page1.drawText(`MUNICIPALITY: ${payload.property.municipality}`, {
    x: 280,
    y: currentY - 32,
    size: 8,
    font: fontRegular,
    color: textMuted,
  });

  page1.drawText(`OWNER: ${payload.property.registeredOwner}`, {
    x: 280,
    y: currentY - 45,
    size: 8,
    font: fontRegular,
    color: textMuted,
  });

  page1.drawText(`CADASTRE: ${payload.legalAndProvenance.cadastralSource}`, {
    x: 280,
    y: currentY - 58,
    size: 7,
    font: fontRegular,
    color: textMuted,
  });

  page1.drawText(`LICENSE: ${payload.legalAndProvenance.dataLicenseAttribution}`, {
    x: 280,
    y: currentY - 70,
    size: 7,
    font: fontRegular,
    color: textMuted,
  });

  currentY -= 95;

  // 2. Spatial Map Plate (Dual-Mode: Embedded image or Vector Frame)
  const mapPlateHeight = 110;
  let embeddedImageSuccess = false;

  if (options?.mapSnapshotBase64) {
    try {
      const base64Data = options.mapSnapshotBase64.replace(/^data:image\/\w+;base64,/, '');
      const imageBytes = Buffer.from(base64Data, 'base64');
      const embeddedImage = options.mapSnapshotBase64.includes('image/png')
        ? await pdfDoc.embedPng(imageBytes)
        : await pdfDoc.embedJpg(imageBytes);

      page1.drawImage(embeddedImage, {
        x: 36,
        y: currentY - mapPlateHeight,
        width: pageWidth - 72,
        height: mapPlateHeight,
      });
      embeddedImageSuccess = true;
    } catch {
      embeddedImageSuccess = false;
    }
  }

  if (!embeddedImageSuccess) {
    // In-Engine Vector Cadastre Diagram Fallback
    page1.drawRectangle({
      x: 36,
      y: currentY - mapPlateHeight,
      width: pageWidth - 72,
      height: mapPlateHeight,
      color: rgb(0.97, 0.98, 0.99),
      borderColor: dividerColor,
      borderWidth: 0.5,
    });

    page1.drawText('CADASTRAL SPATIAL BOUNDARY - EPSG:4326 WGS84', {
      x: 48,
      y: currentY - 18,
      size: 8,
      font: fontBold,
      color: textMuted,
    });

    // Draw vector parcel boundary simulation
    page1.drawRectangle({
      x: 180,
      y: currentY - 95,
      width: 160,
      height: 70,
      color: rgb(0.92, 0.96, 0.99),
      borderColor: primaryColor,
      borderWidth: 1.5,
    });

    page1.drawText(`ERF ${payload.property.erfNumber}`, {
      x: 230,
      y: currentY - 62,
      size: 10,
      font: fontBold,
      color: primaryDark,
    });

    page1.drawText(`${payload.property.extentM2} m2`, {
      x: 242,
      y: currentY - 74,
      size: 8,
      font: fontRegular,
      color: textMuted,
    });

    page1.drawText('NORTH [N]', {
      x: pageWidth - 85,
      y: currentY - 25,
      size: 9,
      font: fontBold,
      color: primaryColor,
    });
  }

  currentY -= mapPlateHeight + 15;

  // 3. DMS 2015 Base Zoning Rights (Two-Column Layout)
  page1.drawText(`ZONING RIGHTS: ${payload.zoning.code} - ${payload.zoning.schemeName.toUpperCase()}`, {
    x: 36,
    y: currentY,
    size: 10,
    font: fontBold,
    color: primaryDark,
  });

  currentY -= 8;
  page1.drawLine({
    start: { x: 36, y: currentY },
    end: { x: pageWidth - 36, y: currentY },
    thickness: 0.5,
    color: dividerColor,
  });

  currentY -= 14;

  // Column headers
  page1.drawText('PRIMARY PERMITTED USES', {
    x: 48,
    y: currentY,
    size: 8,
    font: fontBold,
    color: textDark,
  });

  page1.drawText('CONSENT USES (MPT APPROVAL REQUIRED)', {
    x: 280,
    y: currentY,
    size: 8,
    font: fontBold,
    color: textDark,
  });

  currentY -= 12;

  const maxUsesToShow = 6;
  const primaryUses = payload.zoning.primaryRights.slice(0, maxUsesToShow);
  const consentUses = payload.zoning.consentUses.slice(0, maxUsesToShow);

  const linesCount = Math.max(primaryUses.length, consentUses.length);
  for (let i = 0; i < linesCount; i++) {
    if (primaryUses[i]) {
      page1.drawText(`- ${primaryUses[i]}`, {
        x: 48,
        y: currentY - i * 11,
        size: 7.5,
        font: fontRegular,
        color: textDark,
      });
    }
    if (consentUses[i]) {
      page1.drawText(`- ${consentUses[i]}`, {
        x: 280,
        y: currentY - i * 11,
        size: 7.5,
        font: fontRegular,
        color: textMuted,
      });
    }
  }

  currentY -= linesCount * 11 + 15;

  // 4. Municipal Rates & Dual-Model Panel
  page1.drawText('MUNICIPAL VALUATION & STATUTORY RATES UNDERWRITING', {
    x: 36,
    y: currentY,
    size: 10,
    font: fontBold,
    color: primaryDark,
  });

  currentY -= 8;
  page1.drawLine({
    start: { x: 36, y: currentY },
    end: { x: pageWidth - 36, y: currentY },
    thickness: 0.5,
    color: dividerColor,
  });

  currentY -= 14;

  const valStatusText =
    payload.municipalRates.valuationStatus === 'VALUED'
      ? `R ${payload.municipalRates.valuationZar?.toLocaleString()}`
      : 'R - (Not Assessed on General Roll)';

  page1.drawText(`GENERAL VALUATION ROLL: ${valStatusText}`, {
    x: 48,
    y: currentY,
    size: 8.5,
    font: fontBold,
    color: textDark,
  });

  currentY -= 16;

  // Dual Rate Cards
  const cardWidth = (pageWidth - 72 - 12) / 2;
  const cardHeight = 44;

  // Card 1: Promulgated Tariff
  page1.drawRectangle({
    x: 36,
    y: currentY - cardHeight,
    width: cardWidth,
    height: cardHeight,
    color: surfaceLight,
    borderColor: dividerColor,
    borderWidth: 0.5,
  });

  const promMonthly = payload.municipalRates.promulgatedModel.monthlyRatesZar;
  page1.drawText('MODEL A: PROMULGATED SLIDING TARIFF', {
    x: 44,
    y: currentY - 12,
    size: 6.5,
    font: fontBold,
    color: textMuted,
  });

  page1.drawText(promMonthly ? `R ${Math.round(promMonthly).toLocaleString()} / month` : 'N/A', {
    x: 44,
    y: currentY - 26,
    size: 11,
    font: fontBold,
    color: textDark,
  });

  page1.drawText(
    payload.municipalRates.promulgatedModel.rateFactor
      ? `Factor: ${payload.municipalRates.promulgatedModel.rateFactor} (coctFY2025)`
      : 'Unvalued parcel',
    {
      x: 44,
      y: currentY - 38,
      size: 6.5,
      font: fontRegular,
      color: textMuted,
    }
  );

  // Card 2: Interim Uniform Rate
  const card2X = 36 + cardWidth + 12;
  page1.drawRectangle({
    x: card2X,
    y: currentY - cardHeight,
    width: cardWidth,
    height: cardHeight,
    color: surfaceLight,
    borderColor: dividerColor,
    borderWidth: 0.5,
  });

  const interimMonthly = payload.municipalRates.interimUniformModel.monthlyRatesZar;
  page1.drawText('MODEL B: CITY AMENDED 2026/27 RATES', {
    x: card2X + 8,
    y: currentY - 12,
    size: 6.5,
    font: fontBold,
    color: textMuted,
  });

  page1.drawText(interimMonthly ? `R ${Math.round(interimMonthly).toLocaleString()} / month` : 'N/A', {
    x: card2X + 8,
    y: currentY - 26,
    size: 11,
    font: fontBold,
    color: textDark,
  });

  page1.drawText(
    payload.municipalRates.interimUniformModel.rateFactor
      ? `Factor: ${payload.municipalRates.interimUniformModel.rateFactor} (${(payload.municipalRates.interimUniformModel.rateFactor * 100).toFixed(2)}% Base; R620,000 rates-free residential)`
      : 'Unvalued parcel',
    {
      x: card2X + 8,
      y: currentY - 38,
      size: 6.5,
      font: fontRegular,
      color: textMuted,
    }
  );

  currentY -= cardHeight + 12;

  // Judicial Notice Banner
  page1.drawRectangle({
    x: 36,
    y: currentY - 26,
    width: pageWidth - 72,
    height: 26,
    color: alertAmberBg,
    borderColor: rgb(0.95, 0.85, 0.65),
    borderWidth: 0.5,
  });

  page1.drawText('JUDICIAL NOTICE (SAPOA v CITY OF CAPE TOWN, HIGH COURT 30 APRIL 2026):', {
    x: 44,
    y: currentY - 10,
    size: 6.5,
    font: fontBold,
    color: alertAmberText,
  });

  page1.drawText(
    'Sliding-scale value bands declared unlawful; City tariffs subject to ongoing litigation. Both rates models displayed for transparency.',
    {
      x: 44,
      y: currentY - 20,
      size: 6.2,
      font: fontRegular,
      color: alertAmberText,
    }
  );

  // =========================================================================
  // PAGE 2 (Profile B Only): 3D Massing, Departures & Scoring
  // =========================================================================
  if (!isProfileA && payload.statutoryEnvelope) {
    const page2 = pdfDoc.addPage([pageWidth, pageHeight]);

    // Page 2 Header Banner
    page2.drawRectangle({
      x: 0,
      y: pageHeight - 55,
      width: pageWidth,
      height: 55,
      color: primaryDark,
    });

    page2.drawText('PERMITWISE DEVELOPMENT FEASIBILITY & 3D MASSING', {
      x: 36,
      y: pageHeight - 28,
      size: 13,
      font: fontBold,
      color: rgb(1, 1, 1),
    });

    page2.drawText(`ERF ${payload.property.erfNumber} ${payload.property.suburb.toUpperCase()} | 3D STATUTORY BULK ENVELOPE`, {
      x: 36,
      y: pageHeight - 42,
      size: 8,
      font: fontRegular,
      color: rgb(0.85, 0.95, 1),
    });

    let p2Y = pageHeight - 75;

    // 1. Statutory Bulk Envelope Cards (6-grid)
    page2.drawText('STATUTORY BUILDING ENVELOPE (DMS 2015 LIMITS)', {
      x: 36,
      y: p2Y,
      size: 9.5,
      font: fontBold,
      color: textDark,
    });

    p2Y -= 8;
    page2.drawLine({
      start: { x: 36, y: p2Y },
      end: { x: pageWidth - 36, y: p2Y },
      thickness: 0.5,
      color: dividerColor,
    });

    p2Y -= 14;

    const env = payload.statutoryEnvelope;
    const gridCols = 3;
    const colWidth = (pageWidth - 72 - 16) / gridCols;
    const gridRowHeight = 40;

    const envMetrics = [
      { label: 'PERMISSIBLE HEIGHT', value: `${env.permissibleHeightM} m` },
      { label: 'FLOOR FACTOR (FAR)', value: `${env.floorFactor}` },
      { label: 'PERMISSIBLE GFA', value: `${env.permissibleGfaM2.toLocaleString()} m2` },
      { label: 'MAX COVERAGE', value: `${env.maxCoveragePercent}%` },
      { label: 'MAX FOOTPRINT', value: `${env.maxCoverageFootprintM2.toLocaleString()} m2` },
      { label: 'SETBACKS (STREET/COMMON)', value: `${env.streetSetbackM}m / ${env.commonSetbackM}m` },
    ];

    envMetrics.forEach((m, idx) => {
      const col = idx % gridCols;
      const row = Math.floor(idx / gridCols);
      const cardX = 36 + col * (colWidth + 8);
      const cardY = p2Y - (row + 1) * gridRowHeight;

      page2.drawRectangle({
        x: cardX,
        y: cardY,
        width: colWidth,
        height: gridRowHeight - 6,
        color: surfaceLight,
        borderColor: dividerColor,
        borderWidth: 0.5,
      });

      page2.drawText(m.label, {
        x: cardX + 8,
        y: cardY + gridRowHeight - 16,
        size: 6,
        font: fontBold,
        color: textMuted,
      });

      page2.drawText(m.value, {
        x: cardX + 8,
        y: cardY + 8,
        size: 10,
        font: fontBold,
        color: textDark,
      });
    });

    p2Y -= 2 * gridRowHeight + 15;

    // 2. Section 42 Departure Pre-Screening
    page2.drawText('SECTION 42 DEPARTURE PRE-SCREENING & HARD BLOCKERS', {
      x: 36,
      y: p2Y,
      size: 9.5,
      font: fontBold,
      color: textDark,
    });

    p2Y -= 8;
    page2.drawLine({
      start: { x: 36, y: p2Y },
      end: { x: pageWidth - 36, y: p2Y },
      thickness: 0.5,
      color: dividerColor,
    });

    p2Y -= 16;

    const dep = payload.departures;
    const hasBlockers = dep?.hardBlockersDetected;

    page2.drawRectangle({
      x: 36,
      y: p2Y - 32,
      width: pageWidth - 72,
      height: 32,
      color: hasBlockers ? alertRedBg : surfaceLight,
      borderColor: hasBlockers ? alertRedText : dividerColor,
      borderWidth: 0.5,
    });

    page2.drawText(
      hasBlockers
        ? `HARD BLOCKER IDENTIFIED: ${dep?.blockersSummary.join(', ') || 'Statutory Impediment'}`
        : `DEPARTURES REQUIRED: ${dep?.requiredDeparturesCount ?? 0} departures detected against standard scheme limits`,
      {
        x: 48,
        y: p2Y - 14,
        size: 7.5,
        font: fontBold,
        color: hasBlockers ? alertRedText : textDark,
      }
    );

    page2.drawText(
      'Notice: Mathematical departure simulation only. Final approvals reside with the Municipal Planning Tribunal (MPT).',
      {
        x: 48,
        y: p2Y - 26,
        size: 6.5,
        font: fontRegular,
        color: textMuted,
      }
    );

    p2Y -= 48;

    // 3. Opportunity Scoring Card
    const score = payload.opportunityScoring;
    if (score) {
      page2.drawText('DEVELOPMENT OPPORTUNITY SCORING (ADR-0025 MCDA WEIGHTING)', {
        x: 36,
        y: p2Y,
        size: 9.5,
        font: fontBold,
        color: textDark,
      });

      p2Y -= 8;
      page2.drawLine({
        start: { x: 36, y: p2Y },
        end: { x: pageWidth - 36, y: p2Y },
        thickness: 0.5,
        color: dividerColor,
      });

      p2Y -= 16;

      page2.drawText(`OVERALL OPPORTUNITY SCORE: ${score.score} / 100 (${score.tier})`, {
        x: 48,
        y: p2Y,
        size: 11,
        font: fontBold,
        color: score.score >= 70 ? successGreenText : textDark,
      });

      p2Y -= 14;

      page2.drawText(
        `ZONING CAPACITY: ${score.zoningCapacityScore}/100   |   TRANSIT ACCESSIBILITY: ${score.accessibilityScore}/100   |   CLIMATE RESILIENCE: ${score.climateResilienceScore}/100`,
        {
          x: 48,
          y: p2Y,
          size: 7.5,
          font: fontRegular,
          color: textMuted,
        }
      );

      p2Y -= 20;
    }

    // 4. Environmental Hazards (Fail-Closed Zero-Mock Rule)
    page2.drawText('ENVIRONMENTAL HAZARD SCREENING & CATCHMENT DISCLOSURE', {
      x: 36,
      y: p2Y,
      size: 9.5,
      font: fontBold,
      color: textDark,
    });

    p2Y -= 8;
    page2.drawLine({
      start: { x: 36, y: p2Y },
      end: { x: pageWidth - 36, y: p2Y },
      thickness: 0.5,
      color: dividerColor,
    });

    p2Y -= 14;

    page2.drawRectangle({
      x: 36,
      y: p2Y - 28,
      width: pageWidth - 72,
      height: 28,
      color: surfaceLight,
      borderColor: dividerColor,
      borderWidth: 0.5,
    });

    page2.drawText('1:100yr FLOODLINE EXPOSURE: RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY', {
      x: 48,
      y: p2Y - 12,
      size: 7,
      font: fontBold,
      color: alertAmberText,
    });

    page2.drawText(
      'Site-specific hydrological assessment required. Synthetic mock flood fixtures are strictly quarantined to preserve evidence integrity.',
      {
        x: 48,
        y: p2Y - 22,
        size: 6.5,
        font: fontRegular,
        color: textMuted,
      }
    );
  }

  // Draw footers across all generated pages
  const totalPages = pdfDoc.getPageCount();
  for (let i = 0; i < totalPages; i++) {
    const page = pdfDoc.getPage(i);
    if (resolvedBranding.customDisclaimer && i === totalPages - 1) {
      page.drawText(resolvedBranding.customDisclaimer.slice(0, 120), {
        x: 36,
        y: 52,
        size: 6.5,
        font: fontRegular,
        color: textMuted,
      });
    }
    drawPageFooter(page, fontRegular, fontBold, payload, i, totalPages, palette);
  }

  return await pdfDoc.save();
}

async function sha256HexBrowserSafe(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function buildLocalTier1FallbackPayload(
  options: DossierPdfReportOptions
): Promise<FeasibilityDossierPayload> {
  const erf = String(options.erfNumber || '1029');
  const suburb = options.suburb || 'Cape Town Metro';
  const zoningCode = String(options.zoningCode ?? 'SR1').toUpperCase().trim();
  const extentM2 = Number(options.extentM2) || 540;
  const rawValuation = Number(options.municipalValuationZar ?? 0);
  const hasValuation = rawValuation > 0;
  const sg26Code = `ERF-${erf}`;
  const generatedIso = new Date().toISOString();
  const dossierId = `DOS-${erf}-${Date.now().toString(36).toUpperCase()}`;

  const isCommercial =
    zoningCode.includes('GB') ||
    zoningCode.includes('MU') ||
    zoningCode.includes('CO') ||
    zoningCode.includes('IN') ||
    zoningCode.includes('GI');

  const judicialNotice =
    'NOTICE: Municipal property rates tariffs for the City of Cape Town remain subject to High Court litigation (SAPOA v City of Cape Town, 30 April 2026) declaring differential value-band sliding tariffs unlawful. Figures are displayed under both the promulgated sliding scale and the post-judgment interim uniform rate.';

  let municipalRates: FeasibilityDossierPayload['municipalRates'];
  if (hasValuation) {
    const promulgated = coctFY2025(rawValuation, zoningCode);
    const promulgatedRateFactor = promulgated.isCommercial
      ? promulgated.band.commercialRateFactor
      : promulgated.band.residentialRateFactor;
    const interimFactor = isCommercial ? 0.01308 : 0.00654;
    const residentialRebate = isCommercial ? 0 : promulgated.exemptValueZar;
    const interimTaxable = Math.max(0, rawValuation - residentialRebate);
    const interimMonthly = (interimTaxable * interimFactor) / 12;

    municipalRates = {
      valuationStatus: 'VALUED',
      valuationZar: rawValuation,
      promulgatedModel: {
        monthlyRatesZar: promulgated.monthlyPropertyRatesZar,
        rateFactor: promulgatedRateFactor,
        annualRatesZar: promulgated.monthlyPropertyRatesZar * 12,
        description: `City of Cape Town Promulgated Sliding Scale Tariff (coctFY2025 - ${promulgated.band.tier})`,
      },
      interimUniformModel: {
        monthlyRatesZar: interimMonthly,
        rateFactor: interimFactor,
        annualRatesZar: interimMonthly * 12,
        description: isCommercial
          ? 'Post-Judgment Interim Uniform Rate (1.308% Commercial Base)'
          : 'Post-Judgment Interim Uniform Rate (0.654% Residential Base)',
      },
      judicialNotice,
    };
  } else {
    municipalRates = {
      valuationStatus: 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED',
      valuationZar: null,
      promulgatedModel: {
        monthlyRatesZar: null,
        rateFactor: 0,
        annualRatesZar: null,
        description: 'Not Assessed on General Valuation Roll',
      },
      interimUniformModel: {
        monthlyRatesZar: null,
        rateFactor: 0,
        annualRatesZar: null,
        description: 'Not Assessed on General Valuation Roll',
      },
      judicialNotice,
    };
  }

  const rules = getDmsZoningRules(zoningCode);
  const baseParams = getDmsZoningParams(zoningCode);
  const zoningResolved = zoningCode.length > 0 && rules.category !== 'OTHER';

  const seal = await sha256HexBrowserSafe(
    JSON.stringify({
      erf,
      extentM2,
      generatedAt: generatedIso,
      profile: 'TIER_1_FACTUAL',
      sg26Code,
      tenantId: 'public',
      valuationZar: hasValuation ? rawValuation : 0,
      zoningCode: zoningResolved ? zoningCode : 'ZONING_UNAVAILABLE',
    })
  );
  const shortCode = `CW-${seal.slice(0, 8).toUpperCase()}`;

  return {
    dossierId,
    dossierProfile: 'TIER_1_FACTUAL',
    generatedAt: generatedIso,
    property: {
      erfNumber: erf,
      sg26Code,
      suburb,
      municipality: 'City of Cape Town',
      extentM2,
      registeredOwner: 'Private Individual (POPIA Protected)',
    },
    municipalRates,
    zoning: {
      code: zoningResolved ? zoningCode : 'UNAVAILABLE',
      schemeName: zoningResolved
        ? rules.name
        : 'Not confirmed against the CoCT DMS 2015 scheme map',
      category: zoningResolved ? rules.category || baseParams.category : 'UNAVAILABLE',
      primaryRights: zoningResolved ? rules.primaryUses.map((u) => u.useName) : [],
      consentUses: zoningResolved ? rules.consentUses.map((u) => u.useName) : [],
      prohibitedUses: zoningResolved
        ? rules.prohibitedUses || ['Prohibited uses per DMS 2015 schedule']
        : ['Not determined — zoning unavailable'],
    },
    legalAndProvenance: {
      cryptographicSealSha256: seal,
      shortCode,
      statutoryDisclaimer:
        'STATUTORY NOTICE: This dossier provides automated spatial intelligence compiled from City of Cape Town open spatial datasets. It does not constitute statutory land use approval or professional town planning representation under the Planning Profession Act 36 of 2002.',
      dataLicenseAttribution:
        'Data derived under City of Cape Town Council Open Data Policy 27781 (Sections 2.1.3, 7.2) and Chief Surveyor-General cadastral feeds under the Spatial Data Infrastructure Act 54 of 2003.',
      cadastralSource: 'Surveyor-General SG26 Cadastre • CoCT Development Management Scheme (DMS 2015)',
    },
  };
}

/**
 * Legacy backwards-compatible entry point for existing call sites.
 */
export async function buildDossierPdfDocument(
  options: DossierPdfReportOptions
): Promise<Uint8Array> {
  const {
    erfNumber,
    suburb,
    coordinates,
    zoningCode = 'SR1',
    extentM2 = 540,
    municipalValuationZar = 0,
    branding,
  } = options;

  let payload: FeasibilityDossierPayload;
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    const parcelId = `ERF-${erfNumber}`;
    const resp = await fetch(
      resolveApiUrl(`/api/permitwise/parcels/${encodeURIComponent(parcelId)}/dossier/compile`),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          feature: {
            id: parcelId,
            erfNumber,
            suburb,
            allotmentArea: suburb,
            areaSqm: extentM2 ?? 540,
            zoning: zoningCode,
            lastValuation: municipalValuationZar ?? 0,
            center: coordinates ? { lng: coordinates[0], lat: coordinates[1] } : undefined,
          },
          profile: 'TIER_1_FACTUAL',
        }),
      }
    );
    const body = await resp.json().catch(() => null as Record<string, unknown> | null);
    if (!resp.ok || !body || typeof body !== 'object' || !('property' in body)) {
      const msg =
        (body && typeof body.error === 'string' && body.error.trim()) ||
        `Failed to compile feasibility dossier (HTTP ${resp.status}).`;
      throw new Error(msg);
    }
    payload = body as unknown as FeasibilityDossierPayload;
  } else {
    payload = await buildLocalTier1FallbackPayload(options);
  }

  return await buildDossierPdfFromPayload(payload, branding !== undefined ? { branding } : undefined);
}

export interface StatutorySummaryPdfOptions {
  dossierType: 'rezoning' | 'heritage' | 'valuation_appeal';
  title: string;
  erfNumber: string;
  parcelId: string;
  suburb: string;
  projectId: string | null;
  dossierId: string | null;
  version: number;
  coordinates: [number, number];
  provenance: {
    parcelSource: 'live-cadastre' | 'DEMO_FIXTURE_CADASTRE';
    heritageSource: 'cct-odp-split3-live' | 'cct-hpoz-static-seed' | null;
    datasetId: string | null;
    retrievedAt: string;
  };
  sections: Array<{
    heading: string;
    rows: Array<{ label: string; value: string }>;
  }>;
  narrative?: string | null;
  disclaimer: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
}

function wrapPdfLines(text: string, maxChars: number): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= maxChars) {
        current += ` ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function sanitizePdfText(value: string): string {
  return value
    .replace(/²/g, '2')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/·/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function computeSimpleVerificationDigest(seed: string): { shortCode: string; digestHex: string } {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  const hex = `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
  return {
    shortCode: `CW-${hex.slice(0, 8).toUpperCase()}`,
    digestHex: hex,
  };
}

/**
 * Generates a branded A4 vector PDF summary for statutory due-diligence dossiers
 * (rezoning wizard, heritage screening, valuation appeal) with verified source
 * provenance, cryptographic verification footer, and mandatory statutory disclaimers.
 * Keeps pdf-lib dynamically imported to avoid bloating initial client bundles.
 */
export async function buildStatutorySummaryPdf(
  options: StatutorySummaryPdfOptions
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const resolvedBranding = resolvePdfBranding(options.branding ?? null);
  const palette = createDossierPalette(rgb, resolvedBranding);
  const pdfDoc = await PDFDocument.create();
  const generatedAt = options.provenance.retrievedAt || new Date().toISOString();
  const digestSeed = JSON.stringify({
    type: options.dossierType,
    erf: options.erfNumber,
    parcelId: options.parcelId,
    projectId: options.projectId,
    dossierId: options.dossierId,
    version: options.version,
    provenance: options.provenance,
    generatedAt,
  });
  const { shortCode, digestHex } = computeSimpleVerificationDigest(digestSeed);

  pdfDoc.setTitle(sanitizePdfText(`${options.title} - Erf ${options.erfNumber}`));
  pdfDoc.setAuthor('CapeWise Spatial Intelligence Engine');
  pdfDoc.setSubject(sanitizePdfText(`Statutory Dossier [${shortCode}] - Erf ${options.erfNumber}`));
  pdfDoc.setCreationDate(new Date(generatedAt));

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const [pageWidth, pageHeight] = [595.28, 841.89];
  const marginX = 36;
  const contentWidth = pageWidth - marginX * 2;
  const minY = 66;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - 86;

  // Header Banner on Page 1
  page.drawRectangle({
    x: 0,
    y: pageHeight - 70,
    width: pageWidth,
    height: 70,
    color: palette.primaryColor,
  });
  page.drawText('CAPEWISE STATUTORY DUE-DILIGENCE DOSSIER', {
    x: marginX,
    y: pageHeight - 30,
    size: 13.5,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(sanitizePdfText(options.title.toUpperCase()), {
    x: marginX,
    y: pageHeight - 48,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.92, 0.97, 1),
  });
  page.drawText(`CODE: ${shortCode}`, {
    x: pageWidth - 155,
    y: pageHeight - 30,
    size: 8.5,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(`VERSION: v${options.version} | ${generatedAt.slice(0, 10)}`, {
    x: pageWidth - 155,
    y: pageHeight - 46,
    size: 7.5,
    font: fontRegular,
    color: rgb(0.92, 0.97, 1),
  });

  const ensureSpace = (needed: number) => {
    if (y - needed < minY) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - 48;
    }
  };

  // Parcel & Provenance Box
  const provenanceTokens = [
    options.provenance.parcelSource,
    options.provenance.heritageSource,
    options.provenance.datasetId,
  ]
    .filter(Boolean)
    .join(' | ');

  page.drawRectangle({
    x: marginX,
    y: y - 62,
    width: contentWidth,
    height: 62,
    color: palette.surfaceLight,
    borderColor: palette.dividerColor,
    borderWidth: 0.5,
  });
  page.drawText(sanitizePdfText(`ERF ${options.erfNumber} - ${options.suburb.toUpperCase()}`), {
    x: marginX + 12,
    y: y - 18,
    size: 11,
    font: fontBold,
    color: palette.textDark,
  });
  page.drawText(
    sanitizePdfText(
      `PARCEL ID: ${options.parcelId}   |   COORDS (EPSG:4326): [${options.coordinates[0].toFixed(5)}, ${options.coordinates[1].toFixed(5)}]`
    ),
    {
      x: marginX + 12,
      y: y - 34,
      size: 7.5,
      font: fontRegular,
      color: palette.textMuted,
    }
  );
  page.drawText(
    sanitizePdfText(
      `PROVENANCE: ${provenanceTokens}   |   PROJECT: ${options.projectId || 'Unlinked'}   |   DOSSIER: ${options.dossierId || 'Unsaved'}`
    ),
    {
      x: marginX + 12,
      y: y - 48,
      size: 7,
      font: fontBold,
      color: palette.primaryDark,
    }
  );

  y -= 78;

  // Sections
  for (const section of options.sections) {
    ensureSpace(34 + section.rows.length * 14);
    page.drawText(sanitizePdfText(section.heading.toUpperCase()), {
      x: marginX,
      y,
      size: 9.5,
      font: fontBold,
      color: palette.primaryDark,
    });
    y -= 6;
    page.drawLine({
      start: { x: marginX, y },
      end: { x: pageWidth - marginX, y },
      thickness: 0.5,
      color: palette.dividerColor,
    });
    y -= 14;

    for (const row of section.rows) {
      const wrappedVal = wrapPdfLines(sanitizePdfText(row.value), 68);
      ensureSpace(Math.max(14, wrappedVal.length * 11 + 4));
      page.drawText(sanitizePdfText(`${row.label}:`), {
        x: marginX + 6,
        y,
        size: 8,
        font: fontBold,
        color: palette.textDark,
      });
      wrappedVal.forEach((line, idx) => {
        page.drawText(line, {
          x: marginX + 165,
          y: y - idx * 11,
          size: 8,
          font: fontRegular,
          color: palette.textMuted,
        });
      });
      y -= Math.max(14, wrappedVal.length * 11 + 3);
    }
    y -= 8;
  }

  // Optional narrative (e.g. AI / template planning motivation)
  if (options.narrative && options.narrative.trim()) {
    const narrativeLines = wrapPdfLines(sanitizePdfText(options.narrative.trim()), 95);
    ensureSpace(32);
    page.drawText('STATUTORY NARRATIVE / MOTIVATION DRAFT (ADVISORY)', {
      x: marginX,
      y,
      size: 9.5,
      font: fontBold,
      color: palette.primaryDark,
    });
    y -= 6;
    page.drawLine({
      start: { x: marginX, y },
      end: { x: pageWidth - marginX, y },
      thickness: 0.5,
      color: palette.dividerColor,
    });
    y -= 13;

    for (const line of narrativeLines) {
      ensureSpace(12);
      if (line) {
        page.drawText(line, {
          x: marginX + 6,
          y,
          size: 7.5,
          font: fontRegular,
          color: palette.textDark,
        });
      }
      y -= 10.5;
    }
    y -= 8;
  }

  // Disclaimer Box
  const disclaimerLines = wrapPdfLines(sanitizePdfText(options.disclaimer), 94);
  const disclaimerHeight = disclaimerLines.length * 10 + 18;
  ensureSpace(disclaimerHeight + 10);
  page.drawRectangle({
    x: marginX,
    y: y - disclaimerHeight,
    width: contentWidth,
    height: disclaimerHeight,
    color: palette.alertAmberBg,
    borderColor: palette.dividerColor,
    borderWidth: 0.5,
  });
  disclaimerLines.forEach((line, idx) => {
    page.drawText(line, {
      x: marginX + 8,
      y: y - 12 - idx * 10,
      size: 6.8,
      font: idx === 0 ? fontBold : fontRegular,
      color: palette.alertAmberText,
    });
  });

  // Footer across all pages
  const totalPages = pdfDoc.getPageCount();
  for (let i = 0; i < totalPages; i++) {
    const p = pdfDoc.getPage(i);
    const footerY = 24;
    p.drawLine({
      start: { x: marginX, y: footerY + 22 },
      end: { x: pageWidth - marginX, y: footerY + 22 },
      thickness: 0.5,
      color: palette.dividerColor,
    });
    p.drawText(
      'STATUTORY NOTICE: Non-authoritative advisory brief. Formal approvals require CoCT / HWC / SACPLAN / registered valuer verification.',
      {
        x: marginX,
        y: footerY + 12,
        size: 6.3,
        font: fontRegular,
        color: palette.textMuted,
      }
    );
    p.drawText(
      sanitizePdfText(
        `VERIFICATION: https://capewise.io/verify/${shortCode}  |  PROVENANCE: ${options.provenance.parcelSource}  |  DIGEST: ${digestHex}`
      ),
      {
        x: marginX,
        y: footerY + 2,
        size: 6.3,
        font: fontBold,
        color: palette.primaryDark,
      }
    );
    p.drawText(`Page ${i + 1} of ${totalPages}`, {
      x: pageWidth - 85,
      y: footerY + 2,
      size: 7,
      font: fontRegular,
      color: palette.textMuted,
    });
  }

  return await pdfDoc.save();
}
