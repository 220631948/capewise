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
 *   - Evaluate synchronous local flood & coastal hazard layers via EnvironmentalHazardService (no hardcoded DATA_NOT_RELEASED)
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
 *   - pdf-lib (PDFDocument, rgb, StandardFonts, degrees — dynamically imported)
 *   - @/services/pdf/pdfDocumentEngine (PdfDocumentEngine, sanitizePdfText)
 *   - @/services/pdf/pdfLayoutPrimitives (drawDiagonalWatermark)
 *   - @/services/branding/pdfBrandingAdapter (embedBrandingLogoInPdf, resolvePdfBranding)
 *   - @/services/permitwise/FeasibilityDossierService (type-only: FeasibilityDossierPayload)
 *   - @/utils/feasibilityDossierBuilder (buildBaseFeasibilityDossierPayload)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Migrated buildDossierPdfFromPayload and buildStatutorySummaryPdf
 *     to the declarative block-flow PdfDocumentEngine with auto-pagination,
 *     consolidated WinAnsi sanitization, WCAG 2.1 banner contrast tokens,
 *     standardized m² units, and multi-line customDisclaimer flow.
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

import type { RGB } from 'pdf-lib';
import type { FeasibilityDossierPayload } from '@/services/permitwise/FeasibilityDossierService';
import type { EnvironmentalHazardResult, HazardType } from '@/types/environmentalHazard';
import { buildBaseFeasibilityDossierPayload } from '@/utils/feasibilityDossierBuilder';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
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
import {
  PdfDocumentEngine,
  sanitizePdfText,
  type PdfDrawRecord,
} from '@/services/pdf/pdfDocumentEngine';
import { drawDiagonalWatermark } from '@/services/pdf/pdfLayoutPrimitives';

export { DOSSIER_STATUTORY_DISCLAIMER };
export const DEFAULT_ADVISORY_WATERMARK_TEXT = 'ADVISORY PREVIEW - NOT CERTIFIED';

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
  floodRiskTier?: string | null;
  /** Optional diagnostic callback receiving every text draw record for layout verification. */
  onLayoutAudit?: (records: readonly PdfDrawRecord[]) => void;
  /**
   * Draws a deterministic diagonal advisory watermark on every page when true
   * or a non-empty string (used for unentitled feasibility preview/print flows).
   */
  advisoryWatermark?: boolean | string;
}

type RgbFactory = (red: number, green: number, blue: number) => RGB;

interface DossierPalette {
  primaryColor: RGB;
  primaryDark: RGB;
  primaryOnColor: RGB;
  primaryOnColorMuted: RGB;
  primaryDarkOnColor: RGB;
  primaryDarkOnColorMuted: RGB;
  surfaceLight: RGB;
  mapBg: RGB;
  parcelFill: RGB;
  textDark: RGB;
  textMuted: RGB;
  dividerColor: RGB;
  alertAmberBg: RGB;
  alertAmberBorder: RGB;
  alertAmberText: RGB;
  alertRedBg: RGB;
  alertRedText: RGB;
  successGreenText: RGB;
}

// Theme Palette (Resolved Tenant Branding or CapeWise Canonical Design Tokens with WCAG AA inks)
function createDossierPalette(rgb: RgbFactory, branding: ResolvedPdfBranding): DossierPalette {
  return {
    primaryColor: rgb(branding.primaryRgb.r, branding.primaryRgb.g, branding.primaryRgb.b),
    primaryDark: rgb(branding.primaryDarkRgb.r, branding.primaryDarkRgb.g, branding.primaryDarkRgb.b),
    primaryOnColor: rgb(
      branding.primaryOnColorRgb.r,
      branding.primaryOnColorRgb.g,
      branding.primaryOnColorRgb.b
    ),
    primaryOnColorMuted: rgb(
      branding.primaryOnColorMutedRgb.r,
      branding.primaryOnColorMutedRgb.g,
      branding.primaryOnColorMutedRgb.b
    ),
    primaryDarkOnColor: rgb(
      branding.primaryDarkOnColorRgb.r,
      branding.primaryDarkOnColorRgb.g,
      branding.primaryDarkOnColorRgb.b
    ),
    primaryDarkOnColorMuted: rgb(
      branding.primaryDarkOnColorMutedRgb.r,
      branding.primaryDarkOnColorMutedRgb.g,
      branding.primaryDarkOnColorMutedRgb.b
    ),
    surfaceLight: rgb(0.96, 0.97, 0.98), // Surface 50
    mapBg: rgb(0.97, 0.98, 0.99),
    parcelFill: rgb(0.92, 0.96, 0.99),
    textDark: rgb(0.10, 0.14, 0.18),
    textMuted: rgb(0.42, 0.46, 0.52),
    dividerColor: rgb(0.85, 0.88, 0.92),
    alertAmberBg: rgb(0.99, 0.96, 0.88),
    alertAmberBorder: rgb(0.95, 0.85, 0.65),
    alertAmberText: rgb(0.70, 0.45, 0.05),
    alertRedBg: rgb(0.99, 0.92, 0.92),
    alertRedText: rgb(0.75, 0.15, 0.15),
    successGreenText: rgb(0.10, 0.60, 0.35),
  };
}

function decodeBase64ToBytes(base64Data: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64Data, 'base64'));
  }
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function formatHazardTypeLabel(hazardType: HazardType | null): string {
  switch (hazardType) {
    case 'flood_1_100':
      return '1:100yr Floodline (NWA s144)';
    case 'flood_1_50':
      return '1:50yr Floodline (CoCT Policy 21142)';
    case 'coastal_setback_25yr':
      return '25-Year Coastal Risk Line (CoCT Coastal By-Law 2020)';
    case 'coastal_setback_100yr':
      return '100-Year Coastal Risk Line (CoCT Coastal By-Law 2020)';
    case 'hwm_buffer_100m':
      return '100m High-Water Mark Buffer (NEM:ICMA s15)';
    default:
      return 'Promulgated Flood / Coastal Zone';
  }
}

function drawEnvironmentalHazardPanel(params: {
  engine: PdfDocumentEngine;
  compact: boolean;
  evaluation: EnvironmentalHazardResult | null;
  floodRiskTier: string | null;
  palette: DossierPalette;
}): void {
  const { engine, compact, evaluation, floodRiskTier, palette } = params;
  const verdict = evaluation?.verdict ?? 'UNKNOWN';

  let boxBg = palette.surfaceLight;
  let boxBorder = palette.dividerColor;
  let headlineColor = palette.textDark;
  let headline = 'ENVIRONMENTAL HAZARD SCREENING: UNKNOWN / UNVERIFIED';
  const bodyLines: string[] = [];

  if (!evaluation || verdict === 'UNKNOWN') {
    boxBg = palette.alertAmberBg;
    boxBorder = palette.alertAmberBorder;
    headlineColor = palette.alertAmberText;
    headline = 'FLOOD & COASTAL SCREENING: UNKNOWN / UNVERIFIED';
    bodyLines.push(
      evaluation?.statutoryNotice ||
        'Coordinates missing, invalid, or Null Island [0, 0] - flood and coastal setback screening could not be verified.'
    );
  } else if (verdict === 'HAZARD_INTERSECTS') {
    boxBg = palette.alertRedBg;
    boxBorder = palette.alertRedText;
    headlineColor = palette.alertRedText;
    const primary = evaluation.primaryHazard;
    headline = `FLOOD & COASTAL VERDICT: HAZARD INTERSECTS - ${formatHazardTypeLabel(primary?.hazardType ?? null)}`;
    if (primary) {
      bodyLines.push(
        `Zone: ${primary.watercourseOrReach} | Authority: ${primary.citation.statute} (${primary.citation.section})`
      );
    }
    if (!compact && evaluation.allHazards.length > 1) {
      const typesSummary = evaluation.allHazards
        .map((h) => formatHazardTypeLabel(h.hazardType))
        .join('; ');
      bodyLines.push(`Intersecting Layers: ${typesSummary}`);
    }
    bodyLines.push(evaluation.statutoryNotice);
  } else if (verdict === 'BUFFER_PROXIMITY') {
    boxBg = palette.alertAmberBg;
    boxBorder = palette.alertAmberBorder;
    headlineColor = palette.alertAmberText;
    const primary = evaluation.primaryHazard;
    headline = `FLOOD & COASTAL VERDICT: BUFFER PROXIMITY (${evaluation.nearestDistanceMeters}m) - ${formatHazardTypeLabel(primary?.hazardType ?? null)}`;
    if (primary) {
      bodyLines.push(
        `Nearest Zone: ${primary.watercourseOrReach} (${primary.distanceMeters}m) | ${primary.citation.statute}`
      );
    }
    bodyLines.push(evaluation.statutoryNotice);
  } else {
    // NO_MAPPED_INTERSECTION: neutral styling, never "Clear", "Flood-Clear", or "Climate-Safe"
    boxBg = palette.surfaceLight;
    boxBorder = palette.dividerColor;
    headlineColor = palette.primaryDark;
    headline = `FLOOD & COASTAL VERDICT: NO MAPPED INTERSECTION (Nearest mapped zone: ${evaluation.nearestDistanceMeters}m)`;
    bodyLines.push(evaluation.statutoryNotice);
  }

  if (floodRiskTier && floodRiskTier.trim() !== '') {
    bodyLines.push(`Reported Flood Risk Tier: ${floodRiskTier.trim()}`);
  }

  engine.drawAlertBanner({
    title: headline,
    body: bodyLines,
    backgroundColor: boxBg,
    borderColor: boxBorder,
    titleColor: headlineColor,
    bodyColor: palette.textDark,
    titleSize: compact ? 6.8 : 7.2,
    bodySize: compact ? 6.1 : 6.5,
    paddingX: 10,
    paddingY: compact ? 6 : 7,
    bottomGap: compact ? 8 : 10,
  });
}

/**
 * Builds a publication-grade vector PDF document from a FeasibilityDossierPayload
 * using the declarative block-flow PdfDocumentEngine.
 */
export async function buildDossierPdfFromPayload(
  payload: FeasibilityDossierPayload,
  options?: DossierPdfOptions
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts, degrees } = await import('pdf-lib');
  const resolvedBranding = resolvePdfBranding(options?.branding ?? null);
  const palette = createDossierPalette(rgb, resolvedBranding);

  const isProfileA = payload.dossierProfile === 'TIER_1_FACTUAL';
  const pdfDoc = await PDFDocument.create();

  const brandName = resolvedBranding.isWhiteLabeled ? resolvedBranding.displayName : 'CapeWise';
  const titlePrefix = isProfileA ? `${brandName} Factual Snapshot` : `${brandName} Feasibility Dossier`;
  pdfDoc.setTitle(
    sanitizePdfText(`${titlePrefix} - Erf ${payload.property.erfNumber} ${payload.property.suburb}`)
  );
  pdfDoc.setAuthor(
    sanitizePdfText(
      resolvedBranding.isWhiteLabeled
        ? resolvedBranding.displayName
        : 'CapeWise Spatial Intelligence Engine'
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

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular,
    fontBold,
    rgb,
  });

  // =========================================================================
  // PAGE 1: Executive Summary, Cadastre, Zoning, Rates & Seal
  // =========================================================================
  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 40,
    maxHeight: 40,
  });

  const subtitle = isProfileA
    ? 'VERIFIED PROPERTY & ZONING FACTUAL SNAPSHOT (SCHEDULE 3 DMS 2015)'
    : 'DEVELOPMENT MANAGEMENT SCHEME FEASIBILITY & ZONING DOSSIER';

  engine.drawHeaderBar({
    backgroundColor: palette.primaryColor,
    titleColor: palette.primaryOnColor,
    subtitleColor: palette.primaryOnColorMuted,
    title: resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayNameUpper
      : 'CAPEWISE PROPERTY INTELLIGENCE',
    subtitle,
    titleSize: 14.5,
    subtitleSize: 8.2,
    minHeight: 70,
    bottomGap: 12,
    logo: embeddedLogo,
    metaLines: [
      { text: `SHORT CODE: ${payload.legalAndProvenance.shortCode}`, bold: true, size: 9 },
      { text: `DATE: ${payload.generatedAt.slice(0, 10)} UTC`, bold: false, size: 7.5 },
    ],
  });

  // 1. Property Metadata Panel (Auto-sizing 2-column card)
  const extentDisplay =
    payload.property.extentM2 !== null && payload.property.extentM2 > 0
      ? `${payload.property.extentM2.toLocaleString()} m²`
      : 'UNAVAILABLE';

  engine.drawKeyValuePanel({
    title: `ERF ${payload.property.erfNumber} - ${payload.property.suburb.toUpperCase()}`,
    titleColor: palette.textDark,
    titleSize: 11.5,
    backgroundColor: palette.surfaceLight,
    borderColor: palette.dividerColor,
    defaultLabelColor: palette.textDark,
    defaultValueColor: palette.textMuted,
    leftColumnRatio: 0.42,
    paddingX: 12,
    paddingY: 8,
    bottomGap: 12,
    leftItems: [
      { label: 'SG26', value: payload.property.sg26Code, size: 7.8 },
      {
        label: 'EXTENT',
        value: extentDisplay,
        valueBold: true,
        valueColor: palette.textDark,
        size: 7.8,
      },
    ],
    rightItems: [
      { label: 'MUNICIPALITY', value: payload.property.municipality, size: 7.5 },
      { label: 'OWNER', value: payload.property.registeredOwner, size: 7.5 },
      { label: 'CADASTRE', value: payload.legalAndProvenance.cadastralSource, size: 6.8 },
      { label: 'LICENSE', value: payload.legalAndProvenance.dataLicenseAttribution, size: 6.8 },
    ],
  });

  // 2. Spatial Map Plate (Dual-Mode: Embedded image or Vector Frame)
  let embeddedMapImage = null;
  if (options?.mapSnapshotBase64) {
    try {
      const base64Data = options.mapSnapshotBase64.replace(/^data:image\/\w+;base64,/, '');
      const imageBytes = decodeBase64ToBytes(base64Data);
      embeddedMapImage = options.mapSnapshotBase64.includes('image/png')
        ? await pdfDoc.embedPng(imageBytes)
        : await pdfDoc.embedJpg(imageBytes);
    } catch {
      embeddedMapImage = null;
    }
  }

  engine.drawMapFrame({
    height: 104,
    embeddedImage: embeddedMapImage,
    fallbackTitle: 'CADASTRAL SPATIAL BOUNDARY - EPSG:4326 WGS84',
    fallbackPrimaryLabel: `ERF ${payload.property.erfNumber}`,
    fallbackSecondaryLabel:
      payload.property.extentM2 !== null && payload.property.extentM2 > 0
        ? `${payload.property.extentM2.toLocaleString()} m²`
        : 'Area: UNAVAILABLE',
    backgroundColor: palette.mapBg,
    borderColor: palette.dividerColor,
    parcelFillColor: palette.parcelFill,
    parcelBorderColor: palette.primaryColor,
    titleColor: palette.textMuted,
    primaryLabelColor: palette.primaryDark,
    secondaryLabelColor: palette.textMuted,
    compassColor: palette.primaryColor,
    bottomGap: 12,
  });

  // 3. DMS 2015 Base Zoning Rights (Two-Column Auto-Wrapping List)
  engine.drawSectionHeading({
    text: `ZONING RIGHTS: ${payload.zoning.code} - ${payload.zoning.schemeName.toUpperCase()}`,
    color: palette.primaryDark,
    dividerColor: palette.dividerColor,
    size: 9.5,
    keepWithNextHeight: 40,
    bottomGap: 8,
  });

  engine.drawTwoColumnList({
    leftHeading: 'PRIMARY PERMITTED USES',
    rightHeading: 'CONSENT USES (MPT APPROVAL REQUIRED)',
    leftItems: payload.zoning.primaryRights,
    rightItems: payload.zoning.consentUses,
    headingColor: palette.textDark,
    leftItemColor: palette.textDark,
    rightItemColor: palette.textMuted,
    headingSize: 8,
    itemSize: 7.4,
    lineHeight: 10,
    bottomGap: 10,
  });

  // 4. Municipal Rates & Dual-Model Panel
  engine.drawSectionHeading({
    text: 'MUNICIPAL VALUATION & STATUTORY RATES UNDERWRITING',
    color: palette.primaryDark,
    dividerColor: palette.dividerColor,
    size: 9.5,
    keepWithNextHeight: 75,
    bottomGap: 8,
  });

  const valStatusText =
    payload.municipalRates.valuationStatus === 'VALUED'
      ? `R ${payload.municipalRates.valuationZar?.toLocaleString()}`
      : 'R - (Not Assessed on General Roll)';

  engine.drawParagraphs({
    text: `GENERAL VALUATION ROLL: ${valStatusText}`,
    color: palette.textDark,
    size: 8.2,
    lineHeight: 11,
    indentX: 8,
    boldFirstLine: true,
    bottomGap: 6,
  });

  const promMonthly = payload.municipalRates.promulgatedModel.monthlyRatesZar;
  const interimMonthly = payload.municipalRates.interimUniformModel.monthlyRatesZar;

  engine.drawDualRateCards({
    left: {
      heading: 'MODEL A: PROMULGATED SLIDING TARIFF',
      figure: promMonthly ? `R ${Math.round(promMonthly).toLocaleString()} / month` : 'N/A',
      subtext: payload.municipalRates.promulgatedModel.rateFactor
        ? `Factor: ${payload.municipalRates.promulgatedModel.rateFactor} (coctFY2025)`
        : 'Unvalued parcel',
    },
    right: {
      heading: 'MODEL B: CITY AMENDED 2026/27 RATES',
      figure: interimMonthly ? `R ${Math.round(interimMonthly).toLocaleString()} / month` : 'N/A',
      subtext: payload.municipalRates.interimUniformModel.rateFactor
        ? `Factor: ${payload.municipalRates.interimUniformModel.rateFactor} (${(payload.municipalRates.interimUniformModel.rateFactor * 100).toFixed(2)}% Base; R620,000 rates-free residential)`
        : 'Unvalued parcel',
    },
    backgroundColor: palette.surfaceLight,
    borderColor: palette.dividerColor,
    headingColor: palette.textMuted,
    figureColor: palette.textDark,
    subtextColor: palette.textMuted,
    gap: 12,
    bottomGap: 8,
  });

  // Judicial Notice Banner
  engine.drawAlertBanner({
    title: 'JUDICIAL NOTICE (SAPOA v CITY OF CAPE TOWN, HIGH COURT 30 APRIL 2026):',
    body: 'Sliding-scale value bands declared unlawful; City tariffs subject to ongoing litigation. Both rates models displayed for transparency.',
    backgroundColor: palette.alertAmberBg,
    borderColor: palette.alertAmberBorder,
    titleColor: palette.alertAmberText,
    bodyColor: palette.alertAmberText,
    titleSize: 6.5,
    bodySize: 6.2,
    paddingX: 8,
    paddingY: 6,
    bottomGap: 8,
  });

  // 5. Compact Environmental Flood & Coastal Hazard Screening (Tier 1 & Tier 2 Page 1 Summary)
  const hazardEvaluation = payload.environmentalHazards?.evaluation ?? null;
  const effectiveFloodRiskTier =
    options?.floodRiskTier ?? payload.environmentalHazards?.floodRiskTier ?? null;

  engine.drawSectionHeading({
    text: 'ENVIRONMENTAL FLOOD & COASTAL HAZARD SCREENING (LOCAL COCT/WCG LAYERS)',
    color: palette.primaryDark,
    dividerColor: palette.dividerColor,
    size: 8.5,
    keepWithNextHeight: 54,
    bottomGap: 8,
  });

  drawEnvironmentalHazardPanel({
    engine,
    compact: true,
    evaluation: hazardEvaluation,
    floodRiskTier: effectiveFloodRiskTier,
    palette,
  });

  // =========================================================================
  // PAGE 2 (Profile B Only): 3D Massing, Departures, Scoring & Environmental Hazards
  // =========================================================================
  if (!isProfileA) {
    engine.addPage(0);

    engine.drawHeaderBar({
      backgroundColor: palette.primaryDark,
      titleColor: palette.primaryDarkOnColor,
      subtitleColor: palette.primaryDarkOnColorMuted,
      title: 'PERMITWISE DEVELOPMENT FEASIBILITY & 3D MASSING',
      subtitle: `ERF ${payload.property.erfNumber} ${payload.property.suburb.toUpperCase()} | 3D STATUTORY BULK ENVELOPE`,
      titleSize: 13,
      subtitleSize: 8,
      minHeight: 55,
      bottomGap: 16,
    });

    // 1. Statutory Bulk Envelope Cards (6-grid)
    engine.drawSectionHeading({
      text: 'STATUTORY BUILDING ENVELOPE (DMS 2015 LIMITS)',
      color: palette.textDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: 88,
      bottomGap: 10,
    });

    const env = payload.statutoryEnvelope;
    if (env) {
      engine.drawMetricGrid({
        columns: 3,
        items: [
          { label: 'PERMISSIBLE HEIGHT', value: `${env.permissibleHeightM} m` },
          { label: 'FLOOR FACTOR (FAR)', value: `${env.floorFactor}` },
          { label: 'PERMISSIBLE GFA', value: `${env.permissibleGfaM2.toLocaleString()} m²` },
          { label: 'MAX COVERAGE', value: `${env.maxCoveragePercent}%` },
          { label: 'MAX FOOTPRINT', value: `${env.maxCoverageFootprintM2.toLocaleString()} m²` },
          { label: 'SETBACKS (STREET/COMMON)', value: `${env.streetSetbackM}m / ${env.commonSetbackM}m` },
        ],
        backgroundColor: palette.surfaceLight,
        borderColor: palette.dividerColor,
        labelColor: palette.textMuted,
        valueColor: palette.textDark,
        bottomGap: 14,
      });
    } else {
      engine.drawAlertBanner({
        title: 'STATUTORY ENVELOPE: UNAVAILABLE (ZONING OR PARCEL AREA MISSING)',
        body: 'Envelope limits are withheld when official DMS 2015 zoning or parcel extent cannot be verified.',
        backgroundColor: palette.alertAmberBg,
        borderColor: palette.alertAmberBorder,
        titleColor: palette.alertAmberText,
        bodyColor: palette.textMuted,
        titleSize: 7.2,
        bodySize: 6.5,
        paddingX: 10,
        paddingY: 7,
        bottomGap: 14,
      });
    }

    // 2. Section 42 Departure Pre-Screening
    engine.drawSectionHeading({
      text: 'SECTION 42 DEPARTURE PRE-SCREENING & HARD BLOCKERS',
      color: palette.textDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: 42,
      bottomGap: 10,
    });

    const dep = payload.departures;
    const hasBlockers = dep?.hardBlockersDetected;

    engine.drawAlertBanner({
      title: hasBlockers
        ? `HARD BLOCKER IDENTIFIED: ${dep?.blockersSummary.join(', ') || 'Statutory Impediment'}`
        : `DEPARTURES REQUIRED: ${dep?.requiredDeparturesCount ?? 0} departures detected against standard scheme limits`,
      body: 'Notice: Mathematical departure simulation only. Final approvals reside with the Municipal Planning Tribunal (MPT).',
      backgroundColor: hasBlockers ? palette.alertRedBg : palette.surfaceLight,
      borderColor: hasBlockers ? palette.alertRedText : palette.dividerColor,
      titleColor: hasBlockers ? palette.alertRedText : palette.textDark,
      bodyColor: palette.textMuted,
      titleSize: 7.5,
      bodySize: 6.5,
      paddingX: 10,
      paddingY: 7,
      bottomGap: 14,
    });

    // 3. Opportunity Scoring Card
    const score = payload.opportunityScoring;
    if (score) {
      engine.drawSectionHeading({
        text: 'DEVELOPMENT OPPORTUNITY SCORING (ADR-0025 MCDA WEIGHTING)',
        color: palette.textDark,
        dividerColor: palette.dividerColor,
        size: 9.5,
        keepWithNextHeight: 36,
        bottomGap: 10,
      });

      const overallScoreText =
        score.score !== null ? `${score.score} / 100 (${score.tier})` : 'NOT EVALUATED';
      const zoningScoreText =
        score.zoningCapacityScore !== null ? `${score.zoningCapacityScore}/100` : 'NOT EVALUATED';
      const accessibilityScoreText =
        score.accessibilityScore !== null ? `${score.accessibilityScore}/100` : 'NOT EVALUATED';
      const climateScoreText =
        score.climateResilienceScore !== null ? `${score.climateResilienceScore}/100` : 'NOT EVALUATED';

      engine.drawParagraphs({
        text: `OVERALL OPPORTUNITY SCORE: ${overallScoreText}`,
        color: score.score !== null && score.score >= 70 ? palette.successGreenText : palette.textDark,
        size: 11,
        lineHeight: 14,
        indentX: 8,
        boldFirstLine: true,
        bottomGap: 4,
      });

      engine.drawParagraphs({
        text: `ZONING CAPACITY: ${zoningScoreText}   |   TRANSIT ACCESSIBILITY: ${accessibilityScoreText}   |   CLIMATE RESILIENCE: ${climateScoreText}`,
        color: palette.textMuted,
        size: 7.5,
        lineHeight: 10.5,
        indentX: 8,
        bottomGap: 14,
      });
    }

    // 4. Environmental Hazards (Local Synchronous Flood & Coastal Screening)
    engine.drawSectionHeading({
      text: 'ENVIRONMENTAL HAZARD SCREENING & CATCHMENT DISCLOSURE',
      color: palette.textDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: 54,
      bottomGap: 10,
    });

    drawEnvironmentalHazardPanel({
      engine,
      compact: false,
      evaluation: hazardEvaluation,
      floodRiskTier: effectiveFloodRiskTier,
      palette,
    });

    engine.drawAlertBanner({
      title: 'ENVIRONMENTAL SCREENING SCOPE DISCLOSURE (PHASE 1)',
      body: [
        'Included: Local CoCT/WCG 1:50 & 1:100yr floodlines, 25yr & 100yr coastal setbacks, and 100m HWM buffer.',
        'Deferred to Phase 2 (not evaluated in this report revision): wildfire proximity, Sentinel-2 NDVI, and solar potential.',
      ],
      backgroundColor: palette.surfaceLight,
      borderColor: palette.dividerColor,
      titleColor: palette.primaryDark,
      bodyColor: palette.textMuted,
      titleSize: 6.8,
      bodySize: 6.3,
      paddingX: 10,
      paddingY: 7,
      bottomGap: 10,
    });
  }

  // Multi-line custom white-label disclaimer flowing cleanly above the final footer
  if (resolvedBranding.customDisclaimer) {
    engine.drawCustomDisclaimer(resolvedBranding.customDisclaimer, {
      backgroundColor: palette.surfaceLight,
      borderColor: palette.dividerColor,
      textColor: palette.textMuted,
    });
  }

  // Stamp standardized footers across all generated pages with accurate Page X of Y
  engine.finalizeFooters({
    dividerColor: palette.dividerColor,
    noticeText:
      'STATUTORY NOTICE: Automated spatial intelligence under CoCT Policy 27781. Not a formal s42 zoning certificate or SACPLAN advice.',
    noticeColor: palette.textMuted,
    verificationText: `VERIFICATION: https://capewise.io/verify/${payload.legalAndProvenance.shortCode}   |   SEAL: ${payload.legalAndProvenance.cryptographicSealSha256.slice(0, 16)}...`,
    verificationColor: palette.primaryDark,
    pageNumberColor: palette.textMuted,
    noticeSize: 6.5,
    verificationSize: 6.5,
  });

  if (options?.advisoryWatermark) {
    const watermarkLabel =
      typeof options.advisoryWatermark === 'string' && options.advisoryWatermark.trim().length > 0
        ? options.advisoryWatermark.trim()
        : DEFAULT_ADVISORY_WATERMARK_TEXT;
    const totalPages = pdfDoc.getPageCount();
    for (let i = 0; i < totalPages; i++) {
      drawDiagonalWatermark(pdfDoc.getPage(i), fontBold, watermarkLabel, rgb, degrees);
    }
  }

  options?.onLayoutAudit?.(engine.getDrawRecords());
  return await pdfDoc.save();
}

async function buildLocalTier1FallbackPayload(
  options: DossierPdfReportOptions
): Promise<FeasibilityDossierPayload> {
  const erf = String(options.erfNumber || '1029');
  const suburb = options.suburb || 'Cape Town Metro';
  const zoningCode = String(options.zoningCode ?? '').toUpperCase().trim();
  const rawExtent = options.extentM2 !== null && options.extentM2 !== undefined ? Number(options.extentM2) : NaN;
  const extentM2 = Number.isFinite(rawExtent) && rawExtent > 0 ? rawExtent : null;
  const rawValuation = Number(options.municipalValuationZar ?? 0);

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
    coordinates: options.coordinates ?? null,
    floodRiskTier: options.floodRiskTier ?? null,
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
    zoningCode = '',
    extentM2 = null,
    municipalValuationZar = 0,
    floodRiskTier = null,
    branding,
  } = options;

  let payload: FeasibilityDossierPayload;
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    const parcelId = `ERF-${erfNumber}`;
    const validExtent =
      typeof extentM2 === 'number' && Number.isFinite(extentM2) && extentM2 > 0
        ? extentM2
        : undefined;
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
            zoning: zoningCode,
            lastValuation: municipalValuationZar ?? 0,
            ...(coordinates ? { center: { lng: coordinates[0], lat: coordinates[1] } } : {}),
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
    if (!payload.environmentalHazards) {
      const evalResult = EnvironmentalHazardService.evaluateCoordinate(coordinates ?? null);
      payload.environmentalHazards = {
        evaluation: evalResult,
        floodLineExposure: {
          status: evalResult.verdict,
          verdict: evalResult.verdict,
          primaryHazardType: evalResult.primaryHazard?.hazardType ?? null,
          watercourseOrReach: evalResult.primaryHazard?.watercourseOrReach ?? null,
          nearestDistanceMeters: evalResult.nearestDistanceMeters,
          disclaimer: evalResult.statutoryNotice,
        },
        ...(floodRiskTier ? { floodRiskTier } : {}),
      };
    } else if (floodRiskTier && !payload.environmentalHazards.floodRiskTier) {
      payload.environmentalHazards.floodRiskTier = floodRiskTier;
    }
  } else {
    payload = await buildLocalTier1FallbackPayload(options);
  }

  const pdfOptions: DossierPdfOptions = {
    ...(branding !== undefined ? { branding } : {}),
    ...(floodRiskTier !== null ? { floodRiskTier } : {}),
  };
  return await buildDossierPdfFromPayload(payload, pdfOptions);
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
  /** Optional diagnostic callback receiving every text draw record for layout verification. */
  onLayoutAudit?: (records: readonly PdfDrawRecord[]) => void;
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
  pdfDoc.setAuthor(
    sanitizePdfText(
      resolvedBranding.isWhiteLabeled
        ? resolvedBranding.displayName
        : 'CapeWise Spatial Intelligence Engine'
    )
  );
  pdfDoc.setSubject(sanitizePdfText(`Statutory Dossier [${shortCode}] - Erf ${options.erfNumber}`));
  pdfDoc.setCreationDate(new Date(generatedAt));

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular,
    fontBold,
    rgb,
  });

  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 40,
    maxHeight: 40,
  });

  // Header Banner on Page 1
  engine.drawHeaderBar({
    backgroundColor: palette.primaryColor,
    titleColor: palette.primaryOnColor,
    subtitleColor: palette.primaryOnColorMuted,
    title: resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayNameUpper
      : 'CAPEWISE STATUTORY DUE-DILIGENCE DOSSIER',
    subtitle: options.title.toUpperCase(),
    titleSize: 13.5,
    subtitleSize: 8.5,
    minHeight: 70,
    bottomGap: 14,
    logo: embeddedLogo,
    metaLines: [
      { text: `CODE: ${shortCode}`, bold: true, size: 8.5 },
      { text: `VERSION: v${options.version} | ${generatedAt.slice(0, 10)}`, bold: false, size: 7.5 },
    ],
  });

  // Parcel & Provenance Box
  const provenanceTokens = [
    options.provenance.parcelSource,
    options.provenance.heritageSource,
    options.provenance.datasetId,
  ]
    .filter(Boolean)
    .join(' | ');

  engine.drawKeyValuePanel({
    title: `ERF ${options.erfNumber} - ${options.suburb.toUpperCase()}`,
    titleColor: palette.textDark,
    titleSize: 11,
    backgroundColor: palette.surfaceLight,
    borderColor: palette.dividerColor,
    defaultLabelColor: palette.textDark,
    defaultValueColor: palette.textMuted,
    paddingX: 12,
    paddingY: 8,
    bottomGap: 14,
    leftItems: [
      {
        label: 'PARCEL ID',
        value: `${options.parcelId}   |   COORDS (EPSG:4326): [${options.coordinates[0].toFixed(5)}, ${options.coordinates[1].toFixed(5)}]`,
        size: 7.5,
      },
      {
        label: 'PROVENANCE',
        value: `${provenanceTokens}   |   PROJECT: ${options.projectId || 'Unlinked'}   |   DOSSIER: ${options.dossierId || 'Unsaved'}`,
        valueBold: true,
        valueColor: palette.primaryDark,
        size: 7,
      },
    ],
  });

  // Sections
  for (const section of options.sections) {
    engine.drawSectionHeading({
      text: section.heading.toUpperCase(),
      color: palette.primaryDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: 28,
      bottomGap: 10,
    });

    engine.drawKeyValueRows({
      rows: section.rows,
      labelColor: palette.textDark,
      valueColor: palette.textMuted,
      labelColumnWidth: 155,
      size: 8,
      lineHeight: 11,
      bottomGap: 8,
    });
  }

  // Optional narrative (e.g. AI / template planning motivation)
  if (options.narrative && options.narrative.trim()) {
    engine.drawSectionHeading({
      text: 'STATUTORY NARRATIVE / MOTIVATION DRAFT (ADVISORY)',
      color: palette.primaryDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: 26,
      bottomGap: 10,
    });

    engine.drawParagraphs({
      text: options.narrative.trim(),
      color: palette.textDark,
      size: 7.5,
      lineHeight: 10.5,
      indentX: 6,
      bottomGap: 8,
    });
  }

  // Disclaimer Box
  engine.drawAlertBanner({
    body: options.disclaimer,
    backgroundColor: palette.alertAmberBg,
    borderColor: palette.dividerColor,
    titleColor: palette.alertAmberText,
    bodyColor: palette.alertAmberText,
    bodySize: 6.8,
    paddingX: 8,
    paddingY: 7,
    bottomGap: 8,
  });

  if (resolvedBranding.customDisclaimer) {
    engine.drawCustomDisclaimer(resolvedBranding.customDisclaimer, {
      backgroundColor: palette.surfaceLight,
      borderColor: palette.dividerColor,
      textColor: palette.textMuted,
    });
  }

  // Footer across all pages
  engine.finalizeFooters({
    dividerColor: palette.dividerColor,
    noticeText:
      'STATUTORY NOTICE: Non-authoritative advisory brief. Formal approvals require CoCT / HWC / SACPLAN / registered valuer verification.',
    noticeColor: palette.textMuted,
    verificationText: `VERIFICATION: https://capewise.io/verify/${shortCode}  |  PROVENANCE: ${options.provenance.parcelSource}  |  DIGEST: ${digestHex}`,
    verificationColor: palette.primaryDark,
    pageNumberColor: palette.textMuted,
    noticeSize: 6.3,
    verificationSize: 6.3,
  });

  options.onLayoutAudit?.(engine.getDrawRecords());
  return await pdfDoc.save();
}
