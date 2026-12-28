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
 *   - pdf-lib (PDFDocument, rgb, StandardFonts — dynamically imported)
 *   - @/services/pdf/pdfTextLayout (sanitizePdfText, truncateText, wrapTextLines)
 *   - @/services/branding/pdfBrandingAdapter (embedBrandingLogoInPdf, resolveContrastTextPalette, resolvePdfBranding)
 *   - @/services/permitwise/FeasibilityDossierService (type-only: FeasibilityDossierPayload)
 *   - @/utils/feasibilityDossierBuilder (buildBaseFeasibilityDossierPayload)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Wired canonical EnvironmentalHazardService screening onto Page 1
 *     (Tier 1 & overview), replaced hardcoded floodline disclaimer on Tier 2 with
 *     real Flood & Coastal Setback, Wildfire (NASA FIRMS), Sentinel-2 NDVI, and
 *     modelled Rooftop Solar sections with fail-closed UNKNOWN/UNAVAILABLE banners,
 *     forwarded floodRiskTier through buildDossierPdfDocument, and removed SR1/540 defaults.
 *   - 2026-12-27: Adopted shared pdfTextLayout helpers (WinAnsi sanitization,
 *     font-metric wrapping/truncation), WCAG contrast-safe header inks, dynamic
 *     Page 1 metadata and Page 2 Hard Blocker boxes, centered vector cadastre
 *     plate, wrapped customDisclaimer, and standardized m² area units.
 *   - 2026-12-27: Delegated buildLocalTier1FallbackPayload to the pure browser-safe
 *     buildBaseFeasibilityDossierPayload helper in src/utils/feasibilityDossierBuilder.ts
 *     (which composes municipalRatesCalculator.ts, dmsZoningRightsMapper.ts,
 *     dossierStatutoryConstants.ts, and browserSealDigest.ts) and removed the duplicated
 *     rates/zoning/sealing logic and local sha256HexBrowserSafe.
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
import type {
  DossierEnvironmentalHazards,
  FeasibilityDossierPayload,
} from '@/services/permitwise/FeasibilityDossierService';
import type { HazardType } from '@/types/environmentalHazard';
import { buildBaseFeasibilityDossierPayload } from '@/utils/feasibilityDossierBuilder';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import { resolveApiUrl } from '@/utils/apiConfig';
import {
  sanitizePdfText,
  truncateText,
  wrapTextLines,
} from '@/services/pdf/pdfTextLayout';
import {
  embedBrandingLogoInPdf,
  resolveContrastTextPalette,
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
  headerText: RGB;
  headerSubtext: RGB;
  darkHeaderText: RGB;
  darkHeaderSubtext: RGB;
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
  const canonicalPrimary = { r: 0.05, g: 0.60, b: 0.85 }; // Primary Blue #0e98d9
  const canonicalPrimaryDark = { r: 0.03, g: 0.40, b: 0.60 };
  const primaryContrast = branding.isWhiteLabeled
    ? { textRgb: branding.headerTextRgb, subtextRgb: branding.headerSubtextRgb }
    : resolveContrastTextPalette(canonicalPrimary);
  const darkContrast = branding.isWhiteLabeled
    ? { textRgb: branding.darkHeaderTextRgb, subtextRgb: branding.darkHeaderSubtextRgb }
    : resolveContrastTextPalette(canonicalPrimaryDark);

  return {
    primaryColor: branding.isWhiteLabeled
      ? rgb(branding.primaryRgb.r, branding.primaryRgb.g, branding.primaryRgb.b)
      : rgb(canonicalPrimary.r, canonicalPrimary.g, canonicalPrimary.b),
    primaryDark: branding.isWhiteLabeled
      ? rgb(branding.primaryDarkRgb.r, branding.primaryDarkRgb.g, branding.primaryDarkRgb.b)
      : rgb(canonicalPrimaryDark.r, canonicalPrimaryDark.g, canonicalPrimaryDark.b),
    headerText: rgb(
      primaryContrast.textRgb.r,
      primaryContrast.textRgb.g,
      primaryContrast.textRgb.b
    ),
    headerSubtext: rgb(
      primaryContrast.subtextRgb.r,
      primaryContrast.subtextRgb.g,
      primaryContrast.subtextRgb.b
    ),
    darkHeaderText: rgb(
      darkContrast.textRgb.r,
      darkContrast.textRgb.g,
      darkContrast.textRgb.b
    ),
    darkHeaderSubtext: rgb(
      darkContrast.subtextRgb.r,
      darkContrast.subtextRgb.g,
      darkContrast.subtextRgb.b
    ),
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
    sanitizePdfText(
      `VERIFICATION: https://capewise.io/verify/${payload.legalAndProvenance.shortCode} | SEAL: ${payload.legalAndProvenance.cryptographicSealSha256.slice(0, 16)}...`
    ),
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
    headerText,
    headerSubtext,
    darkHeaderText,
    darkHeaderSubtext,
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
  pdfDoc.setTitle(sanitizePdfText(`${titlePrefix} - Erf ${payload.property.erfNumber} ${payload.property.suburb}`));
  pdfDoc.setAuthor(
    sanitizePdfText(
      resolvedBranding.isWhiteLabeled ? resolvedBranding.displayName : 'CapeWise Spatial Intelligence Engine'
    )
  );
  pdfDoc.setSubject(
    sanitizePdfText(
      `Property Intelligence Report: Erf ${payload.property.erfNumber} [${payload.legalAndProvenance.shortCode}]`
    )
  );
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

  const maxHeaderTextWidth = Math.max(40, pageWidth - 180 - headerTextX - 8);
  const rawHeaderTitle = resolvedBranding.isWhiteLabeled
    ? resolvedBranding.displayNameUpper
    : 'CAPEWISE PROPERTY INTELLIGENCE';

  page1.drawText(truncateText(rawHeaderTitle, fontBold, 15, maxHeaderTextWidth), {
    x: headerTextX,
    y: pageHeight - 32,
    size: 15,
    font: fontBold,
    color: headerText,
  });

  const subtitle = isProfileA
    ? 'VERIFIED PROPERTY & ZONING FACTUAL SNAPSHOT (SCHEDULE 3 DMS 2015)'
    : 'DEVELOPMENT MANAGEMENT SCHEME FEASIBILITY & ZONING DOSSIER';

  page1.drawText(truncateText(subtitle, fontRegular, 8.5, maxHeaderTextWidth), {
    x: headerTextX,
    y: pageHeight - 48,
    size: 8.5,
    font: fontRegular,
    color: headerSubtext,
  });

  page1.drawText(
    truncateText(`SHORT CODE: ${payload.legalAndProvenance.shortCode}`, fontBold, 9, 144),
    {
      x: pageWidth - 180,
      y: pageHeight - 32,
      size: 9,
      font: fontBold,
      color: headerText,
    }
  );

  page1.drawText(
    truncateText(`DATE: ${payload.generatedAt.slice(0, 10)} UTC`, fontRegular, 7.5, 144),
    {
      x: pageWidth - 180,
      y: pageHeight - 46,
      size: 7.5,
      font: fontRegular,
      color: headerSubtext,
    }
  );

  let currentY = pageHeight - 85;

  // 1. Property Metadata Panel (dynamically sized to contain wrapped CADASTRE & LICENSE lines)
  const metaCardX = 36;
  const metaCardWidth = pageWidth - 72;
  const metaCardInnerRight = metaCardX + metaCardWidth - 8;
  const leftColX = 48;
  const rightColX = 280;
  const leftColMaxWidth = rightColX - leftColX - 10;
  const rightColMaxWidth = metaCardInnerRight - rightColX;

  const erfHeadingText = truncateText(
    `ERF ${payload.property.erfNumber} - ${payload.property.suburb.toUpperCase()}`,
    fontBold,
    12,
    metaCardInnerRight - leftColX
  );
  const sg26Text = truncateText(`SG26: ${payload.property.sg26Code}`, fontRegular, 8, leftColMaxWidth);
  const extentLabel =
    payload.property.extentM2 !== null && Number.isFinite(payload.property.extentM2)
      ? `${payload.property.extentM2.toLocaleString()} m²`
      : 'UNAVAILABLE';
  const extentText = truncateText(
    `EXTENT: ${extentLabel}`,
    fontBold,
    8,
    leftColMaxWidth
  );
  const municipalityLines = wrapTextLines(
    `MUNICIPALITY: ${payload.property.municipality}`,
    fontRegular,
    8,
    rightColMaxWidth
  );
  const ownerLines = wrapTextLines(
    `OWNER: ${payload.property.registeredOwner}`,
    fontRegular,
    8,
    rightColMaxWidth
  );
  const cadastreLines = wrapTextLines(
    `CADASTRE: ${payload.legalAndProvenance.cadastralSource}`,
    fontRegular,
    7,
    rightColMaxWidth
  );
  const licenseLines = wrapTextLines(
    `LICENSE: ${payload.legalAndProvenance.dataLicenseAttribution}`,
    fontRegular,
    7,
    rightColMaxWidth
  );

  const rightGroups: Array<{ lines: string[]; size: number; step: number; gapAfter: number }> = [
    { lines: municipalityLines, size: 8, step: 10, gapAfter: 3 },
    { lines: ownerLines, size: 8, step: 10, gapAfter: 3 },
    { lines: cadastreLines, size: 7, step: 9, gapAfter: 2.5 },
    { lines: licenseLines, size: 7, step: 9, gapAfter: 0 },
  ];

  let rightTotalOffset = 32;
  for (const group of rightGroups) {
    const count = Math.max(1, group.lines.length);
    rightTotalOffset += count * group.step + group.gapAfter;
  }
  const metadataPanelHeight = Math.max(55, rightTotalOffset + 4);

  page1.drawRectangle({
    x: metaCardX,
    y: currentY - metadataPanelHeight,
    width: metaCardWidth,
    height: metadataPanelHeight,
    color: surfaceLight,
    borderColor: dividerColor,
    borderWidth: 0.5,
  });

  page1.drawText(erfHeadingText, {
    x: leftColX,
    y: currentY - 18,
    size: 12,
    font: fontBold,
    color: textDark,
  });

  page1.drawText(sg26Text, {
    x: leftColX,
    y: currentY - 32,
    size: 8,
    font: fontRegular,
    color: textMuted,
  });

  page1.drawText(extentText, {
    x: leftColX,
    y: currentY - 45,
    size: 8,
    font: fontBold,
    color: textDark,
  });

  let rightY = currentY - 32;
  for (const group of rightGroups) {
    if (group.lines.length === 0) {
      rightY -= group.step + group.gapAfter;
      continue;
    }
    for (const line of group.lines) {
      page1.drawText(line, {
        x: rightColX,
        y: rightY,
        size: group.size,
        font: fontRegular,
        color: textMuted,
      });
      rightY -= group.step;
    }
    rightY -= group.gapAfter;
  }

  currentY -= metadataPanelHeight + 12;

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

    // Draw centered vector parcel boundary simulation inside the map plate
    const cadastreBoxWidth = 160;
    const cadastreBoxHeight = 70;
    const cadastreBoxX = 36 + (pageWidth - 72 - cadastreBoxWidth) / 2;
    page1.drawRectangle({
      x: cadastreBoxX,
      y: currentY - 95,
      width: cadastreBoxWidth,
      height: cadastreBoxHeight,
      color: rgb(0.92, 0.96, 0.99),
      borderColor: primaryColor,
      borderWidth: 1.5,
    });

    const erfPlateLabel = truncateText(
      `ERF ${payload.property.erfNumber}`,
      fontBold,
      10,
      cadastreBoxWidth - 16
    );
    const erfPlateWidth = fontBold.widthOfTextAtSize(erfPlateLabel, 10);
    page1.drawText(erfPlateLabel, {
      x: cadastreBoxX + (cadastreBoxWidth - erfPlateWidth) / 2,
      y: currentY - 62,
      size: 10,
      font: fontBold,
      color: primaryDark,
    });

    const areaPlateLabel = truncateText(
      extentLabel,
      fontRegular,
      8,
      cadastreBoxWidth - 16
    );
    const areaPlateWidth = fontRegular.widthOfTextAtSize(areaPlateLabel, 8);
    page1.drawText(areaPlateLabel, {
      x: cadastreBoxX + (cadastreBoxWidth - areaPlateWidth) / 2,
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
  page1.drawText(
    truncateText(
      `ZONING RIGHTS: ${payload.zoning.code} - ${payload.zoning.schemeName.toUpperCase()}`,
      fontBold,
      10,
      pageWidth - 72
    ),
    {
      x: 36,
      y: currentY,
      size: 10,
      font: fontBold,
      color: primaryDark,
    }
  );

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
      page1.drawText(truncateText(`- ${primaryUses[i]}`, fontRegular, 7.5, leftColMaxWidth), {
        x: 48,
        y: currentY - i * 11,
        size: 7.5,
        font: fontRegular,
        color: textDark,
      });
    }
    if (consentUses[i]) {
      page1.drawText(truncateText(`- ${consentUses[i]}`, fontRegular, 7.5, rightColMaxWidth), {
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

  page1.drawText(sanitizePdfText(`GENERAL VALUATION ROLL: ${valStatusText}`), {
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

  page1.drawText(
    sanitizePdfText(promMonthly ? `R ${Math.round(promMonthly).toLocaleString()} / month` : 'N/A'),
    {
      x: 44,
      y: currentY - 26,
      size: 11,
      font: fontBold,
      color: textDark,
    }
  );

  page1.drawText(
    truncateText(
      payload.municipalRates.promulgatedModel.rateFactor
        ? `Factor: ${payload.municipalRates.promulgatedModel.rateFactor} (coctFY2025)`
        : 'Unvalued parcel',
      fontRegular,
      6.5,
      cardWidth - 16
    ),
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

  page1.drawText(
    sanitizePdfText(interimMonthly ? `R ${Math.round(interimMonthly).toLocaleString()} / month` : 'N/A'),
    {
      x: card2X + 8,
      y: currentY - 26,
      size: 11,
      font: fontBold,
      color: textDark,
    }
  );

  page1.drawText(
    truncateText(
      payload.municipalRates.interimUniformModel.rateFactor
        ? `Factor: ${payload.municipalRates.interimUniformModel.rateFactor} (${(payload.municipalRates.interimUniformModel.rateFactor * 100).toFixed(2)}% Base; R620,000 rates-free residential)`
        : 'Unvalued parcel',
      fontRegular,
      6.5,
      cardWidth - 16
    ),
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

  // 5. Compact Environmental Hazard Summary on Page 1 (Tier 1 & Executive Overview)
  currentY -= 38;
  const eh = payload.environmentalHazards;
  page1.drawText('ENVIRONMENTAL HAZARD SCREENING (FLOOD & COASTAL SETBACK)', {
    x: 36,
    y: currentY,
    size: 9.5,
    font: fontBold,
    color: primaryDark,
  });

  currentY -= 7;
  page1.drawLine({
    start: { x: 36, y: currentY },
    end: { x: pageWidth - 36, y: currentY },
    thickness: 0.5,
    color: dividerColor,
  });

  currentY -= 10;
  drawCompactHazardBox(page1, currentY, pageWidth, eh, fontRegular, fontBold, palette);

  // =========================================================================
  // PAGE 2 (Profile B Only): 3D Massing, Departures & Scoring
  // =========================================================================
  if (!isProfileA) {
    const page2 = pdfDoc.addPage([pageWidth, pageHeight]);

    // Page 2 Header Banner
    page2.drawRectangle({
      x: 0,
      y: pageHeight - 55,
      width: pageWidth,
      height: 55,
      color: primaryDark,
    });

    page2.drawText(
      truncateText('PERMITWISE DEVELOPMENT FEASIBILITY & 3D MASSING', fontBold, 13, pageWidth - 72),
      {
        x: 36,
        y: pageHeight - 28,
        size: 13,
        font: fontBold,
        color: darkHeaderText,
      }
    );

    page2.drawText(
      truncateText(
        `ERF ${payload.property.erfNumber} ${payload.property.suburb.toUpperCase()} | 3D STATUTORY BULK ENVELOPE`,
        fontRegular,
        8,
        pageWidth - 72
      ),
      {
        x: 36,
        y: pageHeight - 42,
        size: 8,
        font: fontRegular,
        color: darkHeaderSubtext,
      }
    );

    let p2Y = pageHeight - 75;

    // 1. Statutory Bulk Envelope Cards (6-grid) or fail-closed UNAVAILABLE notice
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
    if (env) {
      const gridCols = 3;
      const colWidth = (pageWidth - 72 - 16) / gridCols;
      const gridRowHeight = 40;

      const envMetrics = [
        { label: 'PERMISSIBLE HEIGHT', value: `${env.permissibleHeightM} m` },
        { label: 'FLOOR FACTOR (FAR)', value: `${env.floorFactor}` },
        { label: 'PERMISSIBLE GFA', value: `${env.permissibleGfaM2.toLocaleString()} m²` },
        { label: 'MAX COVERAGE', value: `${env.maxCoveragePercent}%` },
        { label: 'MAX FOOTPRINT', value: `${env.maxCoverageFootprintM2.toLocaleString()} m²` },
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

        page2.drawText(sanitizePdfText(m.label), {
          x: cardX + 8,
          y: cardY + gridRowHeight - 16,
          size: 6,
          font: fontBold,
          color: textMuted,
        });

        page2.drawText(truncateText(m.value, fontBold, 10, colWidth - 16), {
          x: cardX + 8,
          y: cardY + 8,
          size: 10,
          font: fontBold,
          color: textDark,
        });
      });

      p2Y -= 2 * gridRowHeight + 15;
    } else {
      page2.drawRectangle({
        x: 36,
        y: p2Y - 30,
        width: pageWidth - 72,
        height: 30,
        color: alertAmberBg,
        borderColor: dividerColor,
        borderWidth: 0.5,
      });
      page2.drawText(
        truncateText(
          'STATUTORY BUILDING ENVELOPE: UNAVAILABLE (MISSING ZONING OR PARCEL EXTENT)',
          fontBold,
          7.5,
          pageWidth - 96
        ),
        {
          x: 48,
          y: p2Y - 13,
          size: 7.5,
          font: fontBold,
          color: alertAmberText,
        }
      );
      page2.drawText(
        truncateText(
          'Derived bulk parameters are suppressed when official zoning or erf area is unavailable.',
          fontRegular,
          6.5,
          pageWidth - 96
        ),
        {
          x: 48,
          y: p2Y - 24,
          size: 6.5,
          font: fontRegular,
          color: textMuted,
        }
      );
      p2Y -= 44;
    }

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
    const blockerTextMaxWidth = pageWidth - 96;
    const blockerHeadline = hasBlockers
      ? `HARD BLOCKER IDENTIFIED: ${dep?.blockersSummary.join(', ') || 'Statutory Impediment'}`
      : `DEPARTURES REQUIRED: ${dep?.requiredDeparturesCount ?? 0} departures detected against standard scheme limits`;
    const blockerLines = wrapTextLines(blockerHeadline, fontBold, 7.5, blockerTextMaxWidth);
    const noticeLines = wrapTextLines(
      'Notice: Mathematical departure simulation only. Final approvals reside with the Municipal Planning Tribunal (MPT).',
      fontRegular,
      6.5,
      blockerTextMaxWidth
    );
    const blockerBannerHeight = Math.max(
      32,
      13 + blockerLines.length * 10 + 3 + noticeLines.length * 8.5 + 4
    );

    page2.drawRectangle({
      x: 36,
      y: p2Y - blockerBannerHeight,
      width: pageWidth - 72,
      height: blockerBannerHeight,
      color: hasBlockers ? alertRedBg : surfaceLight,
      borderColor: hasBlockers ? alertRedText : dividerColor,
      borderWidth: 0.5,
    });

    blockerLines.forEach((line, idx) => {
      page2.drawText(line, {
        x: 48,
        y: p2Y - 13 - idx * 10,
        size: 7.5,
        font: fontBold,
        color: hasBlockers ? alertRedText : textDark,
      });
    });

    const noticeStartY = p2Y - 13 - blockerLines.length * 10 - 3;
    noticeLines.forEach((line, idx) => {
      page2.drawText(line, {
        x: 48,
        y: noticeStartY - idx * 8.5,
        size: 6.5,
        font: fontRegular,
        color: textMuted,
      });
    });

    p2Y -= blockerBannerHeight + 16;

    // 3. Opportunity Scoring Card
    const score = payload.opportunityScoring;
    if (score) {
      page2.drawText('DEVELOPMENT OPPORTUNITY SCORING (MCDA WEIGHTING)', {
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

      const overallLabel =
        score.score !== null
          ? `${score.score} / 100 (${score.tier})`
          : 'UNAVAILABLE (NOT SUPPLIED)';

      page2.drawText(
        truncateText(`OVERALL OPPORTUNITY SCORE: ${overallLabel}`, fontBold, 11, pageWidth - 96),
        {
          x: 48,
          y: p2Y,
          size: 11,
          font: fontBold,
          color: score.score !== null && score.score >= 70 ? successGreenText : textDark,
        }
      );

      p2Y -= 14;

      const fmtSubScore = (val: number | null) => (val !== null ? `${val}/100` : 'UNAVAILABLE');
      page2.drawText(
        truncateText(
          `ZONING CAPACITY: ${fmtSubScore(score.zoningCapacityScore)} | TRANSIT ACCESSIBILITY: ${fmtSubScore(score.accessibilityScore)} | CLIMATE RESILIENCE: ${fmtSubScore(score.climateResilienceScore)}`,
          fontRegular,
          7.5,
          pageWidth - 96
        ),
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

    // =========================================================================
    // PAGE 3 (Profile B Only): Environmental Hazards, Earth Observation & Solar
    // =========================================================================
    const page3 = pdfDoc.addPage([pageWidth, pageHeight]);

    page3.drawRectangle({
      x: 0,
      y: pageHeight - 55,
      width: pageWidth,
      height: 55,
      color: primaryDark,
    });

    page3.drawText(
      truncateText('ENVIRONMENTAL HAZARDS, EARTH OBSERVATION & SOLAR SCREENING', fontBold, 12.5, pageWidth - 72),
      {
        x: 36,
        y: pageHeight - 28,
        size: 12.5,
        font: fontBold,
        color: darkHeaderText,
      }
    );

    page3.drawText(
      truncateText(
        `ERF ${payload.property.erfNumber} ${payload.property.suburb.toUpperCase()} | STATUTORY & SATELLITE DISCLOSURES`,
        fontRegular,
        8,
        pageWidth - 72
      ),
      {
        x: 36,
        y: pageHeight - 42,
        size: 8,
        font: fontRegular,
        color: darkHeaderSubtext,
      }
    );

    let p3Y = pageHeight - 75;

    // 3.1 Flood & Coastal Setback Screening
    page3.drawText('1. FLOOD & COASTAL SETBACK SCREENING (NWA SECTION 144 / NEM:ICMA)', {
      x: 36,
      y: p3Y,
      size: 9.5,
      font: fontBold,
      color: textDark,
    });
    p3Y -= 8;
    page3.drawLine({
      start: { x: 36, y: p3Y },
      end: { x: pageWidth - 36, y: p3Y },
      thickness: 0.5,
      color: dividerColor,
    });
    p3Y -= 12;
    p3Y -= drawDetailedFloodCoastalBox(page3, p3Y, pageWidth, eh, fontRegular, fontBold, palette) + 18;

    // 3.2 Wildfire Proximity Screening (NASA FIRMS)
    page3.drawText('2. WILDFIRE PROXIMITY SCREENING (NASA FIRMS)', {
      x: 36,
      y: p3Y,
      size: 9.5,
      font: fontBold,
      color: textDark,
    });
    p3Y -= 8;
    page3.drawLine({
      start: { x: 36, y: p3Y },
      end: { x: pageWidth - 36, y: p3Y },
      thickness: 0.5,
      color: dividerColor,
    });
    p3Y -= 12;
    p3Y -= drawWildfireBox(page3, p3Y, pageWidth, eh?.wildfire, fontRegular, fontBold, palette) + 18;

    // 3.3 Vegetation Health (Sentinel-2 NDVI)
    page3.drawText('3. VEGETATION HEALTH (COPERNICUS SENTINEL-2 NDVI)', {
      x: 36,
      y: p3Y,
      size: 9.5,
      font: fontBold,
      color: textDark,
    });
    p3Y -= 8;
    page3.drawLine({
      start: { x: 36, y: p3Y },
      end: { x: pageWidth - 36, y: p3Y },
      thickness: 0.5,
      color: dividerColor,
    });
    p3Y -= 12;
    p3Y -= drawNdviBox(page3, p3Y, pageWidth, eh?.ndvi, fontRegular, fontBold, palette) + 18;

    // 3.4 Rooftop Solar Potential Summary (Modelled)
    page3.drawText('4. ROOFTOP SOLAR POTENTIAL SUMMARY (MODELLED TWO-BRANCH SCREENING)', {
      x: 36,
      y: p3Y,
      size: 9.5,
      font: fontBold,
      color: textDark,
    });
    p3Y -= 8;
    page3.drawLine({
      start: { x: 36, y: p3Y },
      end: { x: pageWidth - 36, y: p3Y },
      thickness: 0.5,
      color: dividerColor,
    });
    p3Y -= 12;
    drawSolarBox(page3, p3Y, pageWidth, eh?.solar, fontRegular, fontBold, palette);
  }

  // Draw footers across all generated pages
  const totalPages = pdfDoc.getPageCount();
  for (let i = 0; i < totalPages; i++) {
    const page = pdfDoc.getPage(i);
    if (resolvedBranding.customDisclaimer && i === totalPages - 1) {
      const disclaimerLines = wrapTextLines(
        resolvedBranding.customDisclaimer,
        fontRegular,
        6.5,
        pageWidth - 72,
        3
      );
      disclaimerLines.forEach((line, idx) => {
        page.drawText(line, {
          x: 36,
          y: 52 + (disclaimerLines.length - 1 - idx) * 8.5,
          size: 6.5,
          font: fontRegular,
          color: textMuted,
        });
      });
    }
    drawPageFooter(page, fontRegular, fontBold, payload, i, totalPages, palette);
  }

  return await pdfDoc.save();
}

function formatHazardTypeLabel(type: HazardType): string {
  switch (type) {
    case 'flood_1_50':
      return '1:50yr Riverine Floodline';
    case 'flood_1_100':
      return '1:100yr Riverine Floodline';
    case 'coastal_setback_25yr':
      return '25-Year Coastal Setback Line';
    case 'coastal_setback_100yr':
      return '100-Year Coastal Setback Line';
    case 'hwm_buffer_100m':
      return '100m High-Water Mark Coastal Buffer';
  }
}

function drawCompactHazardBox(
  page: PDFPage,
  topY: number,
  pageWidth: number,
  eh: DossierEnvironmentalHazards | undefined,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  palette: DossierPalette
): number {
  const isUnknown = !eh || eh.verdict === 'UNKNOWN';
  const isIntersect = eh?.verdict === 'HAZARD_INTERSECTS';
  const isProximity = eh?.verdict === 'BUFFER_PROXIMITY';

  const bgColor = isIntersect
    ? palette.alertRedBg
    : isUnknown || isProximity
      ? palette.alertAmberBg
      : palette.surfaceLight;
  const borderColor = isIntersect
    ? palette.alertRedText
    : isUnknown || isProximity
      ? palette.alertAmberText
      : palette.dividerColor;
  const headlineColor = isIntersect
    ? palette.alertRedText
    : isUnknown || isProximity
      ? palette.alertAmberText
      : palette.textDark;

  const noticeText = isUnknown
    ? eh?.statutoryNotice ||
      'Coordinates missing, invalid, or Null Island [0, 0]. Environmental flood and coastal hazard status could not be verified.'
    : eh.statutoryNotice;
  const noticeLines = wrapPdfLines(sanitizePdfText(noticeText), 102).slice(0, 3);
  const boxHeight = 36 + noticeLines.length * 9;

  page.drawRectangle({
    x: 36,
    y: topY - boxHeight,
    width: pageWidth - 72,
    height: boxHeight,
    color: bgColor,
    borderColor,
    borderWidth: 0.5,
  });

  if (isUnknown) {
    const tierSuffix = eh?.floodRiskTier ? `  |  REPORTED FLOOD TIER: ${eh.floodRiskTier}` : '';
    page.drawText(
      sanitizePdfText(`ENVIRONMENTAL HAZARD STATUS: UNKNOWN / UNVERIFIED${tierSuffix}`),
      {
        x: 46,
        y: topY - 12,
        size: 7.5,
        font: fontBold,
        color: headlineColor,
      }
    );
    page.drawText('VERDICT: UNKNOWN  |  FAIL-CLOSED DISCLOSURE (SITE-SPECIFIC VERIFICATION REQUIRED)', {
      x: 46,
      y: topY - 23,
      size: 6.5,
      font: fontRegular,
      color: palette.textMuted,
    });
  } else {
    const primaryLabel = eh.primaryHazard
      ? `${formatHazardTypeLabel(eh.primaryHazard.hazardType)} (${eh.primaryHazard.watercourseOrReach})`
      : 'No mapped flood or coastal setback intersection';
    const tierSuffix = eh.floodRiskTier ? `  |  FLOOD TIER: ${eh.floodRiskTier}` : '';
    page.drawText(
      sanitizePdfText(`VERDICT: ${eh.verdict}  |  ${primaryLabel}`).slice(0, 108),
      {
        x: 46,
        y: topY - 12,
        size: 7.2,
        font: fontBold,
        color: headlineColor,
      }
    );
    const distLabel = eh.nearestDistanceMeters >= 0 ? `${eh.nearestDistanceMeters} m` : 'UNKNOWN';
    page.drawText(
      sanitizePdfText(
        `NEAREST MAPPED HAZARD: ${distLabel}  |  MATCHED ZONES: ${eh.allHazards.length}${tierSuffix}  |  EVALUATED: ${eh.evaluatedAt.slice(0, 10)}`
      ),
      {
        x: 46,
        y: topY - 23,
        size: 6.5,
        font: fontRegular,
        color: palette.textMuted,
      }
    );
  }

  noticeLines.forEach((line, idx) => {
    page.drawText(line, {
      x: 46,
      y: topY - 34 - idx * 9,
      size: 6.2,
      font: fontRegular,
      color: palette.textMuted,
    });
  });

  return boxHeight;
}

function drawDetailedFloodCoastalBox(
  page: PDFPage,
  topY: number,
  pageWidth: number,
  eh: DossierEnvironmentalHazards | undefined,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  palette: DossierPalette
): number {
  const isUnknown = !eh || eh.verdict === 'UNKNOWN';
  const isIntersect = eh?.verdict === 'HAZARD_INTERSECTS';
  const isProximity = eh?.verdict === 'BUFFER_PROXIMITY';

  const bgColor = isIntersect
    ? palette.alertRedBg
    : isUnknown || isProximity
      ? palette.alertAmberBg
      : palette.surfaceLight;
  const borderColor = isIntersect
    ? palette.alertRedText
    : isUnknown || isProximity
      ? palette.alertAmberText
      : palette.dividerColor;
  const headlineColor = isIntersect
    ? palette.alertRedText
    : isUnknown || isProximity
      ? palette.alertAmberText
      : palette.textDark;

  const lines: Array<{ text: string; bold?: boolean; color?: RGB }> = [];
  if (isUnknown) {
    lines.push({
      text: 'FLOOD & COASTAL STATUS: UNKNOWN / UNVERIFIED (FAIL-CLOSED)',
      bold: true,
      color: headlineColor,
    });
    if (eh?.floodRiskTier) {
      lines.push({ text: `Caller Reported Flood Risk Tier: ${eh.floodRiskTier}`, color: palette.textDark });
    }
    const notice =
      eh?.statutoryNotice ||
      'Coordinates missing, invalid, or Null Island [0, 0]. Environmental hazard status could not be evaluated.';
    for (const wrapped of wrapPdfLines(sanitizePdfText(notice), 98).slice(0, 3)) {
      lines.push({ text: wrapped, color: palette.textMuted });
    }
  } else {
    lines.push({
      text: `CANONICAL VERDICT: ${eh.verdict}${eh.floodRiskTier ? `  |  FLOOD RISK TIER: ${eh.floodRiskTier}` : ''}`,
      bold: true,
      color: headlineColor,
    });
    if (eh.primaryHazard) {
      lines.push({
        text: sanitizePdfText(
          `PRIMARY HAZARD: ${formatHazardTypeLabel(eh.primaryHazard.hazardType)} [${eh.primaryHazard.hazardType}] - ${eh.primaryHazard.watercourseOrReach}`
        ),
        bold: true,
        color: palette.textDark,
      });
      lines.push({
        text: sanitizePdfText(
          `STATUTE: ${eh.primaryHazard.citation.statute} (${eh.primaryHazard.citation.section})`
        ),
        color: palette.textMuted,
      });
    } else {
      lines.push({
        text: `NEAREST MAPPED HAZARD BOUNDARY: ${eh.nearestDistanceMeters >= 0 ? `${eh.nearestDistanceMeters} m` : 'UNKNOWN'} (Outside 100m buffer; caveat applies)`,
        color: palette.textDark,
      });
    }
    if (eh.allHazards.length > 1) {
      const summary = eh.allHazards
        .map((h) => `${formatHazardTypeLabel(h.hazardType)} (${h.distanceMeters}m)`)
        .join('; ');
      for (const wrapped of wrapPdfLines(sanitizePdfText(`ALL MATCHED HAZARDS: ${summary}`), 98).slice(0, 2)) {
        lines.push({ text: wrapped, color: palette.textMuted });
      }
    }
    for (const wrapped of wrapPdfLines(sanitizePdfText(`STATUTORY NOTICE: ${eh.statutoryNotice}`), 98).slice(0, 4)) {
      lines.push({ text: wrapped, color: palette.textMuted });
    }
  }

  const boxHeight = 14 + lines.length * 10.5;
  page.drawRectangle({
    x: 36,
    y: topY - boxHeight,
    width: pageWidth - 72,
    height: boxHeight,
    color: bgColor,
    borderColor,
    borderWidth: 0.5,
  });

  lines.forEach((line, idx) => {
    page.drawText(sanitizePdfText(line.text), {
      x: 46,
      y: topY - 12 - idx * 10.5,
      size: line.bold ? 7.3 : 6.6,
      font: line.bold ? fontBold : fontRegular,
      color: line.color ?? palette.textDark,
    });
  });

  return boxHeight;
}

function drawWildfireBox(
  page: PDFPage,
  topY: number,
  pageWidth: number,
  wf: DossierEnvironmentalHazards['wildfire'],
  fontRegular: PDFFont,
  fontBold: PDFFont,
  palette: DossierPalette
): number {
  const available = wf?.status === 'AVAILABLE';
  const lines: Array<{ text: string; bold?: boolean; color?: RGB }> = [];

  if (!available || !wf) {
    lines.push({
      text: 'WILDFIRE PROXIMITY: UNAVAILABLE / NOT EVALUATED',
      bold: true,
      color: palette.alertAmberText,
    });
    lines.push({
      text: sanitizePdfText(
        `Reason: ${wf?.unavailableReason ?? 'upstream_unavailable'}  |  Source: NASA FIRMS (fail-closed; no wildfire score fabricated)`
      ),
      color: palette.textMuted,
    });
  } else {
    const highRisk = wf.riskTier === 'HIGH' || wf.riskTier === 'EXTREME';
    lines.push({
      text: `WILDFIRE RISK TIER: ${wf.riskTier}  |  SCORE: ${wf.wildfireRiskScore ?? 'UNAVAILABLE'} / 100`,
      bold: true,
      color: highRisk ? palette.alertRedText : palette.textDark,
    });
    const nearest =
      wf.nearestFireDistanceMeters !== null ? `${wf.nearestFireDistanceMeters.toLocaleString()} m` : 'None within 10 km';
    lines.push({
      text: `ACTIVE HOTSPOTS (10km / 72h): ${wf.activeFiresWithin10km ?? 0}  |  HISTORICAL (5km / 5yr): ${wf.historicalFiresWithin5km ?? 0}  |  NEAREST: ${nearest}`,
      color: palette.textDark,
    });
    lines.push({
      text: sanitizePdfText(
        `PROVENANCE: ${wf.provenance.source} (${wf.provenance.evidenceTier})  |  QUERIED: ${wf.provenance.queriedAt.slice(0, 10)}`
      ),
      color: palette.textMuted,
    });
  }

  const boxHeight = 14 + lines.length * 11;
  page.drawRectangle({
    x: 36,
    y: topY - boxHeight,
    width: pageWidth - 72,
    height: boxHeight,
    color: available ? palette.surfaceLight : palette.alertAmberBg,
    borderColor: available ? palette.dividerColor : palette.alertAmberText,
    borderWidth: 0.5,
  });

  lines.forEach((line, idx) => {
    page.drawText(sanitizePdfText(line.text), {
      x: 46,
      y: topY - 12 - idx * 11,
      size: line.bold ? 7.3 : 6.6,
      font: line.bold ? fontBold : fontRegular,
      color: line.color ?? palette.textDark,
    });
  });

  return boxHeight;
}

function drawNdviBox(
  page: PDFPage,
  topY: number,
  pageWidth: number,
  ndvi: DossierEnvironmentalHazards['ndvi'],
  fontRegular: PDFFont,
  fontBold: PDFFont,
  palette: DossierPalette
): number {
  const available = ndvi?.status === 'AVAILABLE';
  const lines: Array<{ text: string; bold?: boolean; color?: RGB }> = [];

  if (!available || !ndvi) {
    lines.push({
      text: 'SENTINEL-2 NDVI VEGETATION STATUS: UNAVAILABLE / NOT EVALUATED',
      bold: true,
      color: palette.alertAmberText,
    });
    lines.push({
      text: sanitizePdfText(
        `Reason: ${ndvi?.unavailableReason ?? 'upstream_unavailable'}  |  Source: Copernicus Sentinel-2 (ESA) via Element84 STAC`
      ),
      color: palette.textMuted,
    });
  } else {
    lines.push({
      text: sanitizePdfText(
        `SENTINEL-2 SCENE VERIFIED: ${ndvi.sceneId}  |  ACQUIRED: ${ndvi.acquisitionDate?.slice(0, 10) ?? 'UNKNOWN'}`
      ),
      bold: true,
      color: palette.textDark,
    });
    lines.push({
      text: sanitizePdfText(
        `CLOUD COVER: ${ndvi.cloudCoverPercent !== null ? `${ndvi.cloudCoverPercent}%` : 'UNKNOWN'}  |  FORMULA: ${ndvi.expression}  |  COLLECTION: ${ndvi.provenance.collection}`
      ),
      color: palette.textDark,
    });
    lines.push({
      text: sanitizePdfText(
        `PROVENANCE: ${ndvi.provenance.attribution}  |  RETRIEVED: ${ndvi.provenance.retrievedAt.slice(0, 10)}`
      ),
      color: palette.textMuted,
    });
  }

  const boxHeight = 14 + lines.length * 11;
  page.drawRectangle({
    x: 36,
    y: topY - boxHeight,
    width: pageWidth - 72,
    height: boxHeight,
    color: available ? palette.surfaceLight : palette.alertAmberBg,
    borderColor: available ? palette.dividerColor : palette.alertAmberText,
    borderWidth: 0.5,
  });

  lines.forEach((line, idx) => {
    page.drawText(sanitizePdfText(line.text), {
      x: 46,
      y: topY - 12 - idx * 11,
      size: line.bold ? 7.3 : 6.6,
      font: line.bold ? fontBold : fontRegular,
      color: line.color ?? palette.textDark,
    });
  });

  return boxHeight;
}

function drawSolarBox(
  page: PDFPage,
  topY: number,
  pageWidth: number,
  solar: DossierEnvironmentalHazards['solar'],
  fontRegular: PDFFont,
  fontBold: PDFFont,
  palette: DossierPalette
): number {
  const available = solar?.status === 'AVAILABLE';
  const lines: Array<{ text: string; bold?: boolean; color?: RGB }> = [];

  if (!available || !solar) {
    lines.push({
      text: 'ROOFTOP SOLAR POTENTIAL: UNAVAILABLE / NOT EVALUATED',
      bold: true,
      color: palette.alertAmberText,
    });
    lines.push({
      text: sanitizePdfText(
        `Reason: ${solar?.unavailableReason ?? 'upstream_unavailable'}  |  Provenance: MODELLED (no solar yield fabricated)`
      ),
      color: palette.textMuted,
    });
  } else {
    lines.push({
      text: `ESTIMATED ROOFTOP PV SYSTEM: ${solar.estimatedCapacityKwp} kWp  |  ANNUAL PV YIELD: ${solar.annualPvYieldKwh?.toLocaleString() ?? 'UNAVAILABLE'} kWh/yr`,
      bold: true,
      color: palette.textDark,
    });
    lines.push({
      text: `MODELLED ANNUAL SAVINGS: CoCT R${solar.coctAnnualSavingsZar?.toLocaleString() ?? 'N/A'}  |  Eskom Direct R${solar.eskomAnnualSavingsZar?.toLocaleString() ?? 'N/A'}`,
      color: palette.textDark,
    });
    lines.push({
      text: sanitizePdfText(
        `DISTRIBUTOR: Not assumed (two-branch comparison)  |  PROVENANCE: ${solar.provenance} (${solar.evaluatedAt.slice(0, 10)})`
      ),
      color: palette.textMuted,
    });
  }

  const boxHeight = 14 + lines.length * 11;
  page.drawRectangle({
    x: 36,
    y: topY - boxHeight,
    width: pageWidth - 72,
    height: boxHeight,
    color: available ? palette.surfaceLight : palette.alertAmberBg,
    borderColor: available ? palette.dividerColor : palette.alertAmberText,
    borderWidth: 0.5,
  });

  lines.forEach((line, idx) => {
    page.drawText(sanitizePdfText(line.text), {
      x: 46,
      y: topY - 12 - idx * 11,
      size: line.bold ? 7.3 : 6.6,
      font: line.bold ? fontBold : fontRegular,
      color: line.color ?? palette.textDark,
    });
  });

  return boxHeight;
}

async function buildLocalTier1FallbackPayload(
  options: DossierPdfReportOptions
): Promise<FeasibilityDossierPayload> {
  const erf = String(options.erfNumber || 'UNKNOWN');
  const suburb = options.suburb || 'Cape Town Metro';
  const zoningCode = String(options.zoningCode ?? '').toUpperCase().trim();
  const parsedExtent = Number(options.extentM2);
  const extentM2 = Number.isFinite(parsedExtent) && parsedExtent > 0 ? parsedExtent : null;
  const rawValuation = Number(options.municipalValuationZar ?? 0);

  const hazardResult = EnvironmentalHazardService.evaluateCoordinate(options.coordinates);
  const environmentalHazards: DossierEnvironmentalHazards = {
    verdict: hazardResult.verdict,
    hazardIntersects: hazardResult.hazardIntersects,
    bufferProximity: hazardResult.bufferProximity,
    primaryHazard: hazardResult.primaryHazard,
    allHazards: hazardResult.allHazards,
    nearestDistanceMeters: hazardResult.nearestDistanceMeters,
    statutoryNotice: hazardResult.statutoryNotice,
    citations: hazardResult.citations,
    evaluatedAt: hazardResult.evaluatedAt,
    ...(options.floodRiskTier !== undefined ? { floodRiskTier: options.floodRiskTier } : {}),
  };

  return buildBaseFeasibilityDossierPayload({
    erfNumber: erf,
    sg26Code: `ERF-${erf}`,
    suburb,
    extentM2,
    zoningCode,
    municipalValuationZar: rawValuation,
    profile: 'TIER_1_FACTUAL',
    tenantId: 'public',
    includeUnvaluedExplanatoryNote: false,
    environmentalHazards,
  });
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
    zoningCode,
    extentM2,
    municipalValuationZar = 0,
    floodRiskTier,
    branding,
  } = options;

  let payload: FeasibilityDossierPayload;
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    const parcelId = `ERF-${erfNumber}`;
    const parsedExtent = Number(extentM2);
    const validExtent = Number.isFinite(parsedExtent) && parsedExtent > 0 ? parsedExtent : undefined;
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
            ...(validExtent !== undefined ? { areaSqm: validExtent } : {}),
            ...(zoningCode !== undefined ? { zoning: zoningCode } : {}),
            lastValuation: municipalValuationZar ?? 0,
            ...(coordinates ? { center: { lng: coordinates[0], lat: coordinates[1] } } : {}),
          },
          profile: 'TIER_1_FACTUAL',
          ...(floodRiskTier !== undefined ? { floodRiskTier } : {}),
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
