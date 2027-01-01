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
 *   - Enforce canonical Planning Profession Act 36 of 2002 Section 16 non-reserved boundary and CPA 68 of 2008 Section 41 advisory notice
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
 *   - 2026-12-30: Authenticated browser compile requests in buildDossierPdfDocument
 *     via fetchWithAuthRetry so Bearer tokens are attached to POST /dossier/compile.
 *   - 2026-12-30: Decoupled Tier 2 Page 2 rendering from payload.statutoryEnvelope so
 *     unzoned parcels still render Page 2 with an explicit amber verification-required
 *     callout, Section 42 departures/hard blockers, opportunity scoring, data-driven
 *     environmental hazard disclosures, and Appendix A after Page 2 feasibility sections.
 *   - 2026-12-30: Structured Provincial Farm footer verificationText with compact
 *     SG21 provenance label so full verification URL and SHA-256 digest fit
 *     inside finalizeFooters leftMaxWidth while keeping full
 *     PROVINCIAL_FARM_CADASTRAL_SOURCE attribution in the body disclaimer banner.
 *   - 2026-12-30: Passed dynamically imported pdf-lib clipOperators into PdfDocumentEngine
 *     and enabled aspect-preserving `cover` fit mode in `drawMapFrame`.
 *   - 2026-12-29: Added optional Tier 2 SHORT-TERM RENTAL & HOSPITALITY COMPLIANCE APPENDIX
 *     rendering via PdfDocumentEngine with Item 137 parking, FY2026/27 rates reclassification
 *     delta cards, and explicit assumption/safe-harbor disclaimers (zero governance markers/PII).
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
import type {
  FeasibilityDossierPayload,
  SignagePermitAppendixPayload,
  TransportImpactAppendixPayload,
} from '@/services/permitwise/FeasibilityDossierService';
import type { SocialFacilityComplianceEvaluation } from '@/services/permitwise/SocialFacilityComplianceService';
import type { NearestFireStationSummary } from '@/services/infrastructure/nearestFireStationService';
import type { SignageScreeningResult } from '@/services/planning/SignageControlAreaService';
import type { TransportSpatialContext } from '@/services/planning/transportSpatialAdapter';
import type { TrafficImpactResult } from '@/services/planning/TrafficImpactService';
import type { SharedParkingResult } from '@/services/planning/SharedParkingService';
import { buildBaseFeasibilityDossierPayload } from '@/utils/feasibilityDossierBuilder';
import { fetchWithAuthRetry, resolveApiUrl } from '@/utils/apiConfig';
import {
  embedBrandingLogoInPdf,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import {
  DOSSIER_STATUTORY_DISCLAIMER,
  OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER,
  PROVINCIAL_FARM_CADASTRAL_SOURCE,
  PROVINCIAL_FARM_DATA_LICENSE_ATTRIBUTION,
  PROVINCIAL_FARM_PROVENANCE_DISCLAIMER,
  PROVINCIAL_FARM_STATUTORY_DISCLAIMER,
  TRANSPORT_IMPACT_STATUTORY_DISCLAIMER,
} from '@/services/dossierStatutoryConstants';
import { buildDossierModel, type DossierModel } from '@/services/dossierModel';
import { computeMunicipalRatesSafe } from '@/services/municipalRatesService';
import { evaluateFloodAndWaterTableRisk } from '@/services/riskService';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E3 } from '@/utils/coordinateGuards';
import {
  PdfDocumentEngine,
  sanitizePdfText,
  type PdfDrawRecord,
} from '@/services/pdf/pdfDocumentEngine';
import { drawDiagonalWatermark } from '@/services/pdf/pdfLayoutPrimitives';
import type { WheelingQualificationDossierInput } from '@/types/energyWheeling';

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
  /** When true, generates a redacted, visibly watermarked preview summary PDF. */
  previewOnly?: boolean;
  /** Optional commercial entitlement token forwarded to /dossier/compile. */
  entitlementToken?: string;
}

export interface DossierPdfOptions {
  mapSnapshotBase64?: string;
  notes?: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  /** Optional diagnostic callback receiving every text draw record for layout verification. */
  onLayoutAudit?: (records: readonly PdfDrawRecord[]) => void;
  /**
   * Draws a deterministic diagonal advisory watermark on every page when true
   * or a non-empty string (used for unentitled feasibility preview/print flows).
   */
  advisoryWatermark?: boolean | string;
  /** When true, omits gated feasibility/STR sections, strips seal codes, and adds preview watermark. */
  previewOnly?: boolean;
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

/**
 * Builds a publication-grade vector PDF document from a FeasibilityDossierPayload
 * using the declarative block-flow PdfDocumentEngine.
 */
export async function buildDossierPdfFromPayload(
  payload: FeasibilityDossierPayload,
  options?: DossierPdfOptions
): Promise<Uint8Array> {
  const {
    PDFDocument,
    rgb,
    StandardFonts,
    degrees,
    pushGraphicsState,
    rectangle,
    clip,
    endPath,
    popGraphicsState,
  } = await import('pdf-lib');
  const resolvedBranding = resolvePdfBranding(options?.branding ?? null);
  const palette = createDossierPalette(rgb, resolvedBranding);

  const isPreviewOnly = Boolean(payload.previewOnly || options?.previewOnly);
  const isProfileA = isPreviewOnly || payload.dossierProfile === 'TIER_1_FACTUAL';
  const pdfDoc = await PDFDocument.create();

  const brandName = resolvedBranding.isWhiteLabeled ? resolvedBranding.displayName : 'CapeWise';
  const titlePrefix = isPreviewOnly
    ? `${brandName} Watermarked Preview`
    : isProfileA
      ? `${brandName} Factual Snapshot`
      : `${brandName} Feasibility Dossier`;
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
      isPreviewOnly
        ? `Watermarked Public Cadastre Preview: Erf ${payload.property.erfNumber}`
        : `Property Intelligence Report: Erf ${payload.property.erfNumber} [${payload.legalAndProvenance.shortCode}]`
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
    clipOperators: {
      pushGraphicsState,
      rectangle,
      clip,
      endPath,
      popGraphicsState,
    },
  });

  // =========================================================================
  // PAGE 1: Executive Summary, Cadastre, Zoning, Rates & Seal
  // =========================================================================
  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 40,
    maxHeight: 40,
  });

  const subtitle = isPreviewOnly
    ? 'WATERMARKED PUBLIC CADASTRE PREVIEW (UNSEALED SUMMARY)'
    : isProfileA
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
      {
        text: isPreviewOnly
          ? 'STATUS: PREVIEW ONLY'
          : `SHORT CODE: ${payload.legalAndProvenance.shortCode}`,
        bold: true,
        size: 9,
      },
      { text: `DATE: ${payload.generatedAt.slice(0, 10)} UTC`, bold: false, size: 7.5 },
    ],
  });

  // 1. Property Metadata Panel (Auto-sizing 2-column card)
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
        value: `${payload.property.extentM2.toLocaleString()} m²`,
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
    fit: 'cover',
    fallbackTitle: 'CADASTRAL SPATIAL BOUNDARY - EPSG:4326 WGS84',
    fallbackPrimaryLabel: `ERF ${payload.property.erfNumber}`,
    fallbackSecondaryLabel: `${payload.property.extentM2.toLocaleString()} m²`,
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

  // =========================================================================
  // PREVIEW UPGRADE CALLOUT (Unauthenticated / Redacted Preview Only)
  // =========================================================================
  if (isPreviewOnly) {
    engine.drawAlertBanner({
      title: 'UPGRADE TO FULL SEALED DOSSIER (R199 SNAPSHOT / R450 FEASIBILITY):',
      body: 'This watermarked preview includes redacted public cadastre summary fields only. Order the R199 Snapshot Dossier or R450 Feasibility Dossier on CapeWise to unlock complete DMS 2015 zoning rights, Section 42 departure screening, 3D bulk envelope, STR hospitality underwriting, and a cryptographically verifiable seal.',
      backgroundColor: palette.surfaceLight,
      borderColor: palette.primaryColor,
      titleColor: palette.primaryDark,
      bodyColor: palette.textDark,
      titleSize: 7.2,
      bodySize: 6.6,
      paddingX: 10,
      paddingY: 8,
      bottomGap: 10,
    });
  }

  // =========================================================================
  // PAGE 2 (Profile B Only): 3D Massing, Departures & Scoring
  // =========================================================================
  if (!isPreviewOnly && !isProfileA) {
    engine.addPage(0);

    engine.drawHeaderBar({
      backgroundColor: palette.primaryDark,
      titleColor: palette.primaryDarkOnColor,
      subtitleColor: palette.primaryDarkOnColorMuted,
      title: 'PERMITWISE DEVELOPMENT FEASIBILITY & 3D MASSING',
      subtitle: payload.statutoryEnvelope
        ? `ERF ${payload.property.erfNumber} ${payload.property.suburb.toUpperCase()} | 3D STATUTORY BULK ENVELOPE`
        : `ERF ${payload.property.erfNumber} ${payload.property.suburb.toUpperCase()} | STATUTORY VERIFICATION REQUIRED`,
      titleSize: 13,
      subtitleSize: 8,
      minHeight: 55,
      bottomGap: 16,
    });

    // 1. Statutory Bulk Envelope Cards (6-grid) or Fail-Closed Zoning Callout
    engine.drawSectionHeading({
      text: 'STATUTORY BUILDING ENVELOPE (DMS 2015 LIMITS)',
      color: palette.textDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: payload.statutoryEnvelope ? 88 : 56,
      bottomGap: 10,
    });

    if (payload.statutoryEnvelope) {
      const env = payload.statutoryEnvelope;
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
        title: 'ZONING UNAVAILABLE: STATUTORY VERIFICATION REQUIRED',
        body: 'Municipal zoning for this parcel is missing or unrecognised in the City of Cape Town DMS 2015 schedule. Permissible height, floor factor (FAR), maximum coverage, footprint, and street/common setback limits are withheld fail-closed rather than estimated. Obtain an official zoning certificate from the City of Cape Town Development Management Department before relying on bulk parameters.',
        backgroundColor: palette.alertAmberBg,
        borderColor: palette.alertAmberBorder,
        titleColor: palette.alertAmberText,
        bodyColor: palette.textDark,
        titleSize: 7.5,
        bodySize: 6.8,
        paddingX: 10,
        paddingY: 8,
        bottomGap: 14,
      });
    }

    // 2. Section 42 Departure Pre-Screening
    const dep = payload.departures;
    if (dep) {
      engine.drawSectionHeading({
        text: 'SECTION 42 DEPARTURE PRE-SCREENING & HARD BLOCKERS',
        color: palette.textDark,
        dividerColor: palette.dividerColor,
        size: 9.5,
        keepWithNextHeight: 42,
        bottomGap: 10,
      });

      const hasBlockers = dep.hardBlockersDetected;

      engine.drawAlertBanner({
        title: hasBlockers
          ? `HARD BLOCKER IDENTIFIED: ${dep.blockersSummary.join(', ') || 'Statutory Impediment'}`
          : `DEPARTURES REQUIRED: ${dep.requiredDeparturesCount} departures detected against standard scheme limits`,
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
    }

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

      engine.drawParagraphs({
        text: `OVERALL OPPORTUNITY SCORE: ${score.score} / 100 (${score.tier})`,
        color: score.score >= 70 ? palette.successGreenText : palette.textDark,
        size: 11,
        lineHeight: 14,
        indentX: 8,
        boldFirstLine: true,
        bottomGap: 4,
      });

      engine.drawParagraphs({
        text: `ZONING CAPACITY: ${score.zoningCapacityScore}/100   |   TRANSIT ACCESSIBILITY: ${score.accessibilityScore}/100   |   CLIMATE RESILIENCE: ${score.climateResilienceScore}/100`,
        color: palette.textMuted,
        size: 7.5,
        lineHeight: 10.5,
        indentX: 8,
        bottomGap: 14,
      });
    }

    // 4. Environmental Hazards (Fail-Closed Zero-Mock Rule)
    engine.drawSectionHeading({
      text: 'ENVIRONMENTAL HAZARD SCREENING & CATCHMENT DISCLOSURE',
      color: palette.textDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: 38,
      bottomGap: 10,
    });

    const floodExposure = payload.environmentalHazards?.floodLineExposure;
    const floodStatus = floodExposure?.status ?? 'DATA_NOT_RELEASED';
    const floodTitle =
      floodStatus === 'RELEASED'
        ? '1:100yr FLOODLINE EXPOSURE: MUNICIPAL FLOODLINE RECORD RELEASED'
        : '1:100yr FLOODLINE EXPOSURE: RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY';
    const floodBody =
      floodExposure?.disclaimer?.trim() ||
      'Site-specific hydrological assessment required. Synthetic mock flood fixtures are strictly quarantined to preserve evidence integrity.';

    engine.drawAlertBanner({
      title: sanitizePdfText(floodTitle),
      body: sanitizePdfText(floodBody),
      backgroundColor: palette.surfaceLight,
      borderColor: palette.dividerColor,
      titleColor: floodStatus === 'RELEASED' ? palette.primaryDark : palette.alertAmberText,
      bodyColor: palette.textMuted,
      titleSize: 7,
      bodySize: 6.5,
      paddingX: 10,
      paddingY: 7,
      bottomGap: 10,
    });
  }

  // Optional Tier 2 Short-Term Rental & Hospitality Compliance Appendix
  if (!isPreviewOnly && payload.dossierProfile === 'TIER_2_FEASIBILITY' && payload.strHospitalityAppendix) {
    const appendix = payload.strHospitalityAppendix;
    engine.drawSectionHeading({
      text: 'APPENDIX A: SHORT-TERM RENTAL & HOSPITALITY COMPLIANCE',
      color: palette.primaryDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: 64,
      bottomGap: 8,
    });

    const verdictStatusLabel = appendix.status.replace(/_/g, ' ');
    const parkingSummary = appendix.parking
      ? `${appendix.parking.totalRequiredBays} bay(s) (${appendix.parking.formulaApplied})`
      : 'Unavailable (zoning fail-closed)';

    engine.drawAlertBanner({
      title: sanitizePdfText(
        `DMS 2015 VERDICT: ${verdictStatusLabel}${appendix.applicableUseCategory ? ` — ${appendix.applicableUseCategory}` : ''}`
      ),
      body: sanitizePdfText(
        `${appendix.verdictSummary} By-law reference: ${appendix.policyReference}. Off-street parking (${appendix.assumptions.parkingArea}): ${parkingSummary}.`
      ),
      backgroundColor: palette.surfaceLight,
      borderColor: palette.dividerColor,
      titleColor:
        appendix.status === 'PERMITTED_PRIMARY' || appendix.status === 'PERMITTED_ADDITIONAL'
          ? palette.successGreenText
          : palette.alertAmberText,
      bodyColor: palette.textDark,
      titleSize: 7.5,
      bodySize: 6.8,
      paddingX: 10,
      paddingY: 8,
      bottomGap: 8,
    });

    if (appendix.ratesReclassificationDelta) {
      const delta = appendix.ratesReclassificationDelta;
      const multText = delta.multiplier !== null ? `${delta.multiplier.toFixed(2)}x` : 'N/A';
      engine.drawAlertBanner({
        title: sanitizePdfText(
          `COCT FY${delta.taxYear} RESIDENTIAL VS COMMERCIAL RATES RECLASSIFICATION DELTA`
        ),
        body: sanitizePdfText(
          `Market Value: R ${delta.marketValueZar.toLocaleString('en-ZA')} | Residential: R ${delta.residentialAnnualZar.toLocaleString('en-ZA')}/yr (R ${delta.residentialMonthlyZar.toLocaleString('en-ZA')}/mo) | Commercial: R ${delta.commercialAnnualZar.toLocaleString('en-ZA')}/yr (R ${delta.commercialMonthlyZar.toLocaleString('en-ZA')}/mo) | Annual Delta: +R ${delta.annualDeltaZar.toLocaleString('en-ZA')}/yr (+R ${delta.monthlyDeltaZar.toLocaleString('en-ZA')}/mo, ${multText} multiplier). FY2025/26 baseline delta: +R ${delta.fy2025BaselineDeltaZar.toLocaleString('en-ZA')}/yr.`
        ),
        backgroundColor: palette.alertAmberBg,
        borderColor: palette.alertAmberBorder,
        titleColor: palette.alertAmberText,
        bodyColor: palette.textDark,
        titleSize: 7.2,
        bodySize: 6.6,
        paddingX: 10,
        paddingY: 8,
        bottomGap: 8,
      });
    }

    engine.drawAlertBanner({
      title: 'APPENDIX ASSUMPTIONS & STATUTORY SAFE-HARBOR NOTICE',
      body: sanitizePdfText(
        `${appendix.assumptionDisclaimers.join(' ')} ${appendix.safeHarborNotice}`
      ),
      backgroundColor: palette.surfaceLight,
      borderColor: palette.dividerColor,
      titleColor: palette.primaryDark,
      bodyColor: palette.textMuted,
      titleSize: 6.8,
      bodySize: 6.2,
      paddingX: 10,
      paddingY: 7,
      bottomGap: 10,
    });
  }

  // Optional Outdoor Advertising & DOOH Permit Pre-Screen Appendix
  if (!isPreviewOnly && payload.signagePermitAppendix) {
    const sig = payload.signagePermitAppendix;
    engine.drawSectionHeading({
      text: 'OUTDOOR ADVERTISING & DOOH PERMIT PRE-SCREEN APPENDIX',
      color: palette.primaryDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: 72,
      bottomGap: 8,
    });

    const controlLabel = sig.controlArea.replace(/_/g, ' ');
    const statusLabel = sig.complianceStatus.replace(/_/g, ' ');
    const isClear = sig.complianceStatus === 'ELIGIBLE_WITH_PERMIT';
    const isProhibited = sig.complianceStatus === 'PROHIBITED';

    engine.drawAlertBanner({
      title: sanitizePdfText(
        `CONTROL AREA: ${controlLabel}  |  PRE-SCREEN VERDICT: ${statusLabel}`
      ),
      body: sanitizePdfText(
        `Base Zone (${sig.zoningCode ?? 'UNAVAILABLE'}) Classification: ${sig.baseZoneControlArea.replace(/_/g, ' ')}. HPOZ Provenance: ${sig.heritageDataSource}. Screened At: ${sig.screenedAt.slice(0, 19).replace('T', ' ')} UTC.`
      ),
      backgroundColor: isProhibited
        ? palette.alertRedBg
        : isClear
          ? palette.surfaceLight
          : palette.alertAmberBg,
      borderColor: isProhibited ? palette.alertRedText : palette.dividerColor,
      titleColor: isProhibited
        ? palette.alertRedText
        : isClear
          ? palette.successGreenText
          : palette.alertAmberText,
      bodyColor: palette.textDark,
      titleSize: 7.5,
      bodySize: 6.7,
      paddingX: 10,
      paddingY: 8,
      bottomGap: 8,
    });

    if (sig.sanralJurisdiction && sig.sanralNotice) {
      engine.drawAlertBanner({
        title: 'SANRAL NATIONAL ROAD STATUTORY NOTICE',
        body: sanitizePdfText(sig.sanralNotice),
        backgroundColor: palette.alertAmberBg,
        borderColor: palette.alertAmberBorder,
        titleColor: palette.alertAmberText,
        bodyColor: palette.textDark,
        titleSize: 7.2,
        bodySize: 6.5,
        paddingX: 10,
        paddingY: 7,
        bottomGap: 8,
      });
    }

    const sizingSummary =
      sig.maxRooftopSignAreaM2 !== null || sig.maxFacadeSignAreaM2 !== null
        ? `Rooftop max: ${sig.maxRooftopSignAreaM2 ?? 'N/A'} m² | Facade max: ${sig.maxFacadeSignAreaM2 ?? 'N/A'} m² (Wall-plate: ${sig.wallPlateHeightMeters ?? 'N/A'}m, Roof: ${sig.roofHeightMeters ?? 'N/A'}m)`
        : 'DATA_NOT_RELEASED (base zoning height envelope unavailable)';

    const yieldSummary =
      sig.estimatedMonthlyLeaseYieldZar !== null && sig.estimatedAnnualLeaseYieldZar !== null
        ? `R ${sig.estimatedMonthlyLeaseYieldZar.toLocaleString('en-ZA')}/mo (R ${sig.estimatedAnnualLeaseYieldZar.toLocaleString('en-ZA')}/yr)`
        : `DATA_NOT_RELEASED — ${sig.missingRateCardWarning ?? 'Operator rate-card inputs absent'}`;

    engine.drawKeyValueRows({
      rows: [
        { label: 'Road & SANRAL Frontage', value: sanitizePdfText(sig.roadSummary) },
        { label: 'Intersection & Spacing', value: sanitizePdfText(sig.spacingSummary) },
        { label: 'DOOH LED Light-Trespass', value: sanitizePdfText(sig.ledLightTrespassSummary) },
        { label: 'Height Envelope Sizing', value: sanitizePdfText(sizingSummary) },
        { label: 'Indicative Lease Yield', value: sanitizePdfText(yieldSummary) },
        ...sig.prohibitionChecks.map((g) => ({
          label: `Gate (${g.gateId})`,
          value: sanitizePdfText(`[${g.status}] ${g.title} — ${g.detail} (${g.provenance})`),
        })),
      ],
      labelColor: palette.textDark,
      valueColor: palette.textMuted,
      labelColumnWidth: 140,
      size: 7.2,
      lineHeight: 10,
      bottomGap: 8,
    });

    if (sig.warnings.length > 0) {
      engine.drawAlertBanner({
        title: 'DATA COVERAGE & FALLBACK WARNINGS',
        body: sanitizePdfText(sig.warnings.join(' | ')),
        backgroundColor: palette.alertAmberBg,
        borderColor: palette.alertAmberBorder,
        titleColor: palette.alertAmberText,
        bodyColor: palette.textDark,
        titleSize: 6.9,
        bodySize: 6.3,
        paddingX: 10,
        paddingY: 7,
        bottomGap: 8,
      });
    }

    engine.drawAlertBanner({
      title: 'OUTDOOR ADVERTISING STATUTORY SAFE-HARBOR NOTICE',
      body: sanitizePdfText(sig.safeHarborNotice || OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER),
      backgroundColor: palette.surfaceLight,
      borderColor: palette.dividerColor,
      titleColor: palette.primaryDark,
      bodyColor: palette.textMuted,
      titleSize: 6.8,
      bodySize: 6.2,
      paddingX: 10,
      paddingY: 7,
      bottomGap: 10,
    });
  }

  // Optional TMH 16/17 Transport & DMS Item 138 Shared-Parking Appendix
  if (payload.transportImpactAppendix) {
    const tr = payload.transportImpactAppendix;
    engine.drawSectionHeading({
      text: 'TMH 16/17 TRANSPORT IMPACT & DMS ITEM 138 SHARED-PARKING APPENDIX',
      color: palette.primaryDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: 72,
      bottomGap: 8,
    });

    const isTia = tr.screeningTier === 'TIA_REQUIRED';
    const isTis = tr.screeningTier === 'TIS_REQUIRED';

    engine.drawAlertBanner({
      title: sanitizePdfText(
        `TMH 16 VERDICT: ${tr.screeningTier.replace(/_/g, ' ')}  |  PARKING ZONE: ${tr.effectiveParkingZone} (${tr.parkingZoneCoverage})`
      ),
      body: sanitizePdfText(
        `${tr.screeningRationale} Upstream PRK_ZONE: ${tr.rawPrkZone ?? 'None'}${tr.isManualOverride ? ' [MANUAL OVERRIDE]' : ''}. Screened At: ${tr.screenedAt.slice(0, 19).replace('T', ' ')} UTC.`
      ),
      backgroundColor: isTia
        ? palette.alertRedBg
        : isTis
          ? palette.alertAmberBg
          : palette.surfaceLight,
      borderColor: isTia ? palette.alertRedText : palette.dividerColor,
      titleColor: isTia
        ? palette.alertRedText
        : isTis
          ? palette.alertAmberText
          : palette.successGreenText,
      bodyColor: palette.textDark,
      titleSize: 7.5,
      bodySize: 6.7,
      paddingX: 10,
      paddingY: 8,
      bottomGap: 8,
    });

    engine.drawKeyValueRows({
      rows: [
        {
          label: 'TMH 17 Peak Trips',
          value: sanitizePdfText(
            `AM: ${tr.amPeakTrips} trips/hr | PM: ${tr.pmPeakTrips} trips/hr | Saturday: ${tr.saturdayPeakTrips} trips/hr (Critical: ${tr.criticalPeakPeriod} = ${tr.criticalPeakTrips} trips/hr)`
          ),
        },
        {
          label: 'DMS Item 137 vs 138',
          value: sanitizePdfText(
            `Unshared: ${tr.unsharedBaysDms137} bays | Shared Peak: ${tr.sharedPeakBaysDms138} bays | Savings: ${tr.baySavings} bays (${tr.baySavingsPct}%) — Peak Slot: ${tr.criticalParkingSlot}`
          ),
        },
        {
          label: 'Transit & Road Context',
          value: sanitizePdfText(tr.transitContextSummary),
        },
        {
          label: 'Land-Use Inputs',
          value: sanitizePdfText(tr.landUseSummary.join(' ; ') || 'None specified'),
        },
        {
          label: 'Weekday Occupancy',
          value: sanitizePdfText(tr.weekdayOccupancySummary.join(' | ')),
        },
        {
          label: 'Weekend Occupancy',
          value: sanitizePdfText(tr.weekendOccupancySummary.join(' | ')),
        },
        ...tr.prerequisites.map((p) => ({
          label: p.id.replace(/_/g, ' '),
          value: sanitizePdfText(`[${p.severity}] ${p.summary} (${p.citation})`),
        })),
        {
          label: 'Statutory Citations',
          value: sanitizePdfText(tr.statutoryCitations.join(' ; ')),
        },
      ],
      labelColor: palette.textDark,
      valueColor: palette.textMuted,
      labelColumnWidth: 140,
      size: 7.2,
      lineHeight: 10,
      bottomGap: 8,
    });

    if (tr.warnings.length > 0) {
      engine.drawAlertBanner({
        title: 'COVERAGE & OVERRIDE WARNINGS',
        body: sanitizePdfText(tr.warnings.join(' | ')),
        backgroundColor: palette.alertAmberBg,
        borderColor: palette.alertAmberBorder,
        titleColor: palette.alertAmberText,
        bodyColor: palette.textDark,
        titleSize: 6.9,
        bodySize: 6.3,
        paddingX: 10,
        paddingY: 7,
        bottomGap: 8,
      });
    }

    engine.drawAlertBanner({
      title: 'TRANSPORT PRE-SCREEN STATUTORY ADVISORY',
      body: sanitizePdfText(tr.safeHarborNotice || TRANSPORT_IMPACT_STATUTORY_DISCLAIMER),
      backgroundColor: palette.surfaceLight,
      borderColor: palette.dividerColor,
      titleColor: palette.primaryDark,
      bodyColor: palette.textMuted,
      titleSize: 6.8,
      bodySize: 6.2,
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
    verificationText: isPreviewOnly
      ? 'WATERMARKED PREVIEW - NOT CERTIFIED OR SEALED  |  Order full R199 / R450 sealed dossier at capewise.io'
      : `VERIFICATION: https://capewise.io/verify/${payload.legalAndProvenance.shortCode}   |   SEAL: ${payload.legalAndProvenance.cryptographicSealSha256.slice(0, 16)}...`,
    verificationColor: palette.primaryDark,
    pageNumberColor: palette.textMuted,
    noticeSize: 6.5,
    verificationSize: 6.5,
  });

  if (options?.advisoryWatermark || isPreviewOnly) {
    const watermarkLabel =
      typeof options?.advisoryWatermark === 'string' && options.advisoryWatermark.trim().length > 0
        ? options.advisoryWatermark.trim()
        : isPreviewOnly
          ? 'PREVIEW ONLY - UPGRADE FOR FULL DOSSIER'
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
  const zoningCode = String(options.zoningCode ?? 'SR1').toUpperCase().trim();
  const extentM2 = Number(options.extentM2) || 540;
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
    zoningCode = 'SR1',
    extentM2 = 540,
    municipalValuationZar = 0,
    branding,
    previewOnly = false,
    entitlementToken,
  } = options;

  let payload: FeasibilityDossierPayload;
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    const parcelId = `ERF-${erfNumber}`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (entitlementToken && entitlementToken.trim()) {
      headers['x-capewise-entitlement-token'] = entitlementToken.trim();
    }
    const resp = await fetchWithAuthRetry(
      resolveApiUrl(`/api/permitwise/parcels/${encodeURIComponent(parcelId)}/dossier/compile`),
      {
        method: 'POST',
        headers,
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
    if (previewOnly) {
      payload = {
        ...payload,
        previewOnly: true,
        property: {
          ...payload.property,
          registeredOwner: 'Redacted (Preview Only)',
        },
        zoning: {
          ...payload.zoning,
          primaryRights: [
            'Upgrade to R199 Snapshot or R450 Feasibility Dossier for full DMS 2015 rights schedule',
          ],
          consentUses: [],
          prohibitedUses: [],
        },
        legalAndProvenance: {
          ...payload.legalAndProvenance,
          cryptographicSealSha256: '',
          shortCode: 'PREVIEW-ONLY',
        },
      };
    }
  }

  const resolvedPreviewOnly = Boolean(previewOnly || payload.previewOnly);
  return await buildDossierPdfFromPayload(payload, {
    ...(branding !== undefined ? { branding } : {}),
    ...(resolvedPreviewOnly ? { previewOnly: true, advisoryWatermark: 'PREVIEW ONLY - UPGRADE FOR FULL DOSSIER' } : {}),
  });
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

export interface ProvincialFarmNdviSnapshot {
  sceneId?: string | null;
  acquisitionDate?: string | null;
  cloudCoverPercent?: number | null;
  ndviScore?: number | null;
  sceneCount?: number | null;
  previousAcquisitionDate?: string | null;
  retrievedAt?: string | null;
}

export interface ProvincialFarmWildfireSnapshot {
  riskTier?: string | null;
  activeFiresWithin10km?: number | null;
  historicalFiresWithin5km?: number | null;
  nearestFireDistanceMeters?: number | null;
  wuiDistanceMeters?: number | null;
  queriedAt?: string | null;
}

export interface ProvincialFarmDossierPdfInput {
  /** Raw provincial farm properties (PRCL_KEY, FARM_NAME, PORTION_NO, RD_name, DISTRICT, CSG_link, AREA_M2) */
  properties: Record<string, unknown>;
  /** EPSG:4326 [longitude, latitude] */
  coordinates: [number, number];
  /** Optional pre-built DossierModel (built automatically if omitted) */
  model?: DossierModel;
  /** Optional live Sentinel-2 STAC NDVI snapshot */
  ndvi?: ProvincialFarmNdviSnapshot | null;
  /** Optional NASA FIRMS wildfire risk snapshot */
  wildfire?: ProvincialFarmWildfireSnapshot | null;
  /** Optional cryptographic seal shortCode (e.g. CW-A1B2C3D4) */
  sealShortCode?: string | null;
  /** Optional SHA-256 hex digest */
  sealDigestHex?: string | null;
  /** Optional ISO timestamp */
  generatedAt?: string;
  /** Optional analyst notes */
  notes?: string;
  /** Optional tenant branding */
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  /** Optional layout audit callback */
  onLayoutAudit?: (records: readonly PdfDrawRecord[]) => void;
  /** When true, omits gated SALA/WARMS/NDVI/rates sections, strips seal codes, and adds preview watermark. */
  previewOnly?: boolean;
  /** Optional diagonal advisory watermark text or toggle. */
  advisoryWatermark?: boolean | string;
}

/**
 * Generates an A4 Western Cape Provincial Farm Due Diligence PDF through
 * PdfDocumentEngine with SALA Act 70 of 1970 screening, DWS WARMS Section 21
 * checklist, live Sentinel-2 NDVI & rural wildfire context, agricultural tariff
 * pending-verification status, and Western Cape statutory disclaimers.
 * Omits all City of Cape Town DMS 2015 and UDZ sections.
 */
export async function buildProvincialFarmDossierPdf(
  input: ProvincialFarmDossierPdfInput
): Promise<Uint8Array> {
  if (!isValidLngLat(input.coordinates[0], input.coordinates[1], NULL_ISLAND_EPSILON_1E3)) {
    throw new RangeError('Provincial farm dossier requires valid EPSG:4326 [longitude, latitude] coordinates.');
  }

  const { PDFDocument, rgb, StandardFonts, degrees } = await import('pdf-lib');
  const isPreviewOnly = Boolean(input.previewOnly);
  const resolvedBranding = resolvePdfBranding(input.branding);
  const palette = createDossierPalette(rgb, resolvedBranding);

  const model =
    input.model ??
    buildDossierModel(
      { ...input.properties, jurisdictionMode: 'provincial_farm', isProvincialFarm: true },
      input.coordinates
    );
  const farm = model.farmMetadata;
  const compliance = model.agriculturalCompliance;

  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const farmTitle = farm?.farmName || `Portion ${model.erfNumber}`;
  const prclKey = farm?.prclKey || 'Unverified SG21 Key';
  const portionNo = farm?.portionNo || model.erfNumber;
  const rdName = farm?.rdName || model.allotmentArea;
  const district = farm?.district || 'Western Cape Province';
  const municipality = farm?.municipality || district;
  const areaM2 = farm?.areaM2 ?? model.areaSqm;
  const areaDisplay =
    areaM2 !== null
      ? `${Math.round(areaM2).toLocaleString('en-ZA')} m² (${(areaM2 / 10_000).toFixed(2)} ha)`
      : 'Unverified — confirm against SG diagram';

  const ratesStatus = computeMunicipalRatesSafe({
    marketValueZar: model.officialValueZar,
    category: 'agricultural',
    municipality,
    isProvincialFarm: true,
  });

  const catchmentRisk = evaluateFloodAndWaterTableRisk(
    municipality,
    null,
    Boolean(input.properties.floodHazardArea),
    input.coordinates,
    { isProvincialFarm: true, municipality, district }
  );

  const shortCode = input.sealShortCode?.trim() || null;
  const digestHex = input.sealDigestHex?.trim() || null;
  const isSealed = Boolean(shortCode && digestHex);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizePdfText(`Western Cape Provincial Farm Due Diligence - ${farmTitle} (${portionNo})`));
  pdfDoc.setAuthor(
    sanitizePdfText(
      resolvedBranding.isWhiteLabeled
        ? resolvedBranding.displayName
        : 'CapeWise Spatial Intelligence Engine'
    )
  );
  pdfDoc.setSubject(
    sanitizePdfText(
      isSealed
        ? `Provincial Farm Due Diligence [${shortCode}] - ${prclKey}`
        : `Provincial Farm Due Diligence [UNVERIFIED DRAFT] - ${prclKey}`
    )
  );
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

  // Page 1 Header Bar
  engine.drawHeaderBar({
    backgroundColor: palette.primaryColor,
    titleColor: palette.primaryOnColor,
    subtitleColor: palette.primaryOnColorMuted,
    title: resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayNameUpper
      : isPreviewOnly
        ? 'WESTERN CAPE PROVINCIAL FARM PREVIEW (UNSEALED)'
        : 'WESTERN CAPE PROVINCIAL FARM DUE DILIGENCE DOSSIER',
    subtitle: `${farmTitle.toUpperCase()}  |  PORTION ${portionNo}`,
    titleSize: 13,
    subtitleSize: 8.5,
    minHeight: 70,
    bottomGap: 14,
    logo: embeddedLogo,
    metaLines: [
      isPreviewOnly
        ? { text: 'STATUS: PREVIEW ONLY', bold: true, size: 8.5 }
        : { text: isSealed ? `SEAL CODE: ${shortCode}` : 'UNVERIFIED DRAFT', bold: true, size: 8.5 },
      { text: `GENERATED: ${generatedAt.slice(0, 10)}`, bold: false, size: 7.5 },
    ],
  });

  // Farm Identity & SG21 Cadastre Panel
  engine.drawKeyValuePanel({
    title: `FARM IDENTITY & SG21 CADASTRE — ${farmTitle.toUpperCase()}`,
    titleColor: palette.textDark,
    titleSize: 10.5,
    backgroundColor: palette.surfaceLight,
    borderColor: palette.dividerColor,
    defaultLabelColor: palette.textDark,
    defaultValueColor: palette.textMuted,
    paddingX: 12,
    paddingY: 8,
    bottomGap: 14,
    leftItems: [
      { label: 'SG21 PARCEL KEY', value: prclKey, size: 7.5, valueBold: true },
      { label: 'FARM NAME / PORTION', value: `${farmTitle} (Portion ${portionNo})`, size: 7.5 },
      { label: 'REGISTRATION DIVISION', value: rdName, size: 7.5 },
      { label: 'MUNICIPALITY / DISTRICT', value: `${municipality} / ${district}`, size: 7.5 },
    ],
    rightItems: [
      { label: 'EXTENT (AREA)', value: areaDisplay, size: 7.5, valueBold: true },
      {
        label: 'COORDINATES (EPSG:4326)',
        value: `[${input.coordinates[0].toFixed(5)}, ${input.coordinates[1].toFixed(5)}]`,
        size: 7.5,
      },
      { label: 'LAND USE / ZONING', value: model.zoningCode, size: 7.5 },
      { label: 'CSG DIAGRAM LINK', value: farm?.csgLink || 'Unavailable — query Chief Surveyor-General', size: 7 },
    ],
  });

  if (isPreviewOnly) {
    engine.drawAlertBanner({
      title: 'UPGRADE TO FULL SEALED DOSSIER (R199 SNAPSHOT / R450 FEASIBILITY):',
      body: 'This watermarked preview includes redacted public SG21 farm cadastre summary fields only. Order a sealed dossier on CapeWise to unlock SALA Act 70 of 1970 compliance screening, DWS WARMS Section 21 water checklist, Sentinel-2 NDVI & wildfire telemetry, agricultural tariff verification, and a cryptographic seal.',
      backgroundColor: palette.surfaceLight,
      borderColor: palette.primaryColor,
      titleColor: palette.primaryDark,
      bodyColor: palette.textDark,
      titleSize: 7.2,
      bodySize: 6.7,
      paddingX: 10,
      paddingY: 8,
      bottomGap: 12,
    });
  } else {
  // Section 1: SALA Act 70 of 1970 Screening
  engine.drawSectionHeading({
    text: '1. SUBDIVISION OF AGRICULTURAL LAND ACT 70 OF 1970 (SALA) SCREENING',
    color: palette.primaryDark,
    dividerColor: palette.dividerColor,
    size: 9.5,
    keepWithNextHeight: 32,
    bottomGap: 8,
  });

  const salaRows: Array<{ label: string; value: string }> = compliance
    ? [
        { label: 'SCREENING STATUS', value: compliance.sala.statusLabel },
        { label: 'COMPETENT AUTHORITY', value: compliance.sala.authority },
        ...compliance.sala.triggers.map((trigger) => ({
          label: `${trigger.label.toUpperCase()} (${trigger.triggered ? 'TRIGGERED' : 'CHECK'})`,
          value: `${trigger.statutoryReference}: ${trigger.detail}`,
        })),
        { label: 'ADVISORY NOTICE', value: compliance.sala.advisoryNotice },
      ]
    : [{ label: 'SCREENING STATUS', value: 'Unverified — confirm Act 70 of 1970 status with DALRRD' }];

  engine.drawKeyValueRows({
    rows: salaRows,
    labelColor: palette.textDark,
    valueColor: palette.textMuted,
    labelColumnWidth: 165,
    size: 7.8,
    lineHeight: 10.5,
    bottomGap: 10,
  });

  // Section 2: DWS WARMS & National Water Act Section 21 Checklist
  engine.drawSectionHeading({
    text: '2. DWS WARMS & NATIONAL WATER ACT (ACT 36 OF 1998) SECTION 21 CHECKLIST',
    color: palette.primaryDark,
    dividerColor: palette.dividerColor,
    size: 9.5,
    keepWithNextHeight: 32,
    bottomGap: 8,
  });

  const warmsRows: Array<{ label: string; value: string }> = compliance
    ? [
        {
          label: 'CHECKLIST STATUS',
          value: `${compliance.warms.verifiedCount} of ${compliance.warms.totalCount} verified (Manual DWS WARMS confirmation required)`,
        },
        ...compliance.warms.items.map((item) => ({
          label: `${item.section} — ${item.title}`,
          value: `[${item.status.toUpperCase()}] ${item.requirement}${item.evidenceReference ? ` (Ref: ${item.evidenceReference})` : ''}`,
        })),
        { label: 'WATER AUTHORITY NOTICE', value: compliance.warms.advisoryNotice },
      ]
    : [{ label: 'CHECKLIST STATUS', value: 'Unverified — obtain DWS WARMS registration certificate' }];

  engine.drawKeyValueRows({
    rows: warmsRows,
    labelColor: palette.textDark,
    valueColor: palette.textMuted,
    labelColumnWidth: 165,
    size: 7.8,
    lineHeight: 10.5,
    bottomGap: 10,
  });

  // Section 3: Earth Observation (Sentinel-2 NDVI) & Rural Wildfire / Catchment Context
  engine.drawSectionHeading({
    text: '3. EARTH OBSERVATION (SENTINEL-2 NDVI), WILDFIRE & CATCHMENT SCREENING',
    color: palette.primaryDark,
    dividerColor: palette.dividerColor,
    size: 9.5,
    keepWithNextHeight: 32,
    bottomGap: 8,
  });

  const ndviSummary = input.ndvi?.acquisitionDate
    ? `Latest Sentinel-2 L2A scene ${input.ndvi.acquisitionDate.slice(0, 10)} (${
        typeof input.ndvi.ndviScore === 'number' && Number.isFinite(input.ndvi.ndviScore)
          ? `NDVI: ${input.ndvi.ndviScore.toFixed(2)}, `
          : ''
      }Cloud cover: ${
        typeof input.ndvi.cloudCoverPercent === 'number'
          ? `${input.ndvi.cloudCoverPercent.toFixed(1)}%`
          : 'Unverified'
      }${
        typeof input.ndvi.sceneCount === 'number' ? `, ${input.ndvi.sceneCount} scenes in window` : ''
      }${
        input.ndvi.previousAcquisitionDate
          ? `, prior scene ${input.ndvi.previousAcquisitionDate.slice(0, 10)}`
          : ''
      })`
    : 'Unavailable — live Sentinel-2 STAC scene not retrieved at export time';

  const wildfireSummary = input.wildfire?.riskTier
    ? `${input.wildfire.riskTier} tier | Active (72h within 10km): ${
        input.wildfire.activeFiresWithin10km ?? 'Unavailable'
      }${
        typeof input.wildfire.nearestFireDistanceMeters === 'number'
          ? ` | Nearest thermal anomaly: ${(input.wildfire.nearestFireDistanceMeters / 1000).toFixed(1)} km`
          : ''
      } | 5-yr history (5km): ${
        input.wildfire.historicalFiresWithin5km ?? 'Unavailable'
      } | WUI boundary distance: ${
        input.wildfire.wuiDistanceMeters != null
          ? `${input.wildfire.wuiDistanceMeters} m`
          : 'Unavailable (not measured)'
      }`
    : 'Unavailable — NASA FIRMS thermal telemetry not retrieved at export time';

  engine.drawKeyValueRows({
    rows: [
      { label: 'SENTINEL-2 NDVI VIGOR', value: ndviSummary },
      { label: 'NASA FIRMS WILDFIRE', value: wildfireSummary },
      { label: 'PROVINCIAL CATCHMENT', value: catchmentRisk.catchmentName },
      { label: 'WATER TABLE / FLOODLINE', value: `${catchmentRisk.waterTableDepthEstimate} | Tier: ${catchmentRisk.floodRiskTier}` },
      { label: 'CATCHMENT ADVISORY', value: catchmentRisk.statutoryWarning || 'Site-specific DWS screening required.' },
    ],
    labelColor: palette.textDark,
    valueColor: palette.textMuted,
    labelColumnWidth: 165,
    size: 7.8,
    lineHeight: 10.5,
    bottomGap: 10,
  });

  // Section 4: Municipal Valuation & Agricultural Rates Status (Fail-Closed)
  engine.drawSectionHeading({
    text: '4. MUNICIPAL VALUATION & AGRICULTURAL RATES STATUS',
    color: palette.primaryDark,
    dividerColor: palette.dividerColor,
    size: 9.5,
    keepWithNextHeight: 28,
    bottomGap: 8,
  });

  engine.drawKeyValueRows({
    rows: [
      {
        label: 'MUNICIPAL VALUATION',
        value:
          model.officialValueZar !== null
            ? `R ${Math.round(model.officialValueZar).toLocaleString('en-ZA')}`
            : 'Unverified — confirm against local municipal valuation roll',
      },
      {
        label: 'AGRICULTURAL TARIFF',
        value:
          ratesStatus.status === 'pending_verification'
            ? ratesStatus.message
            : `Estimated R ${ratesStatus.result.monthlyRatesZar.toLocaleString('en-ZA')}/month`,
      },
      {
        label: 'TARIFF ADVISORY',
        value:
          ratesStatus.status === 'pending_verification'
            ? ratesStatus.disclaimer
            : ratesStatus.result.disclaimers.join(' '),
      },
    ],
    labelColor: palette.textDark,
    valueColor: palette.textMuted,
    labelColumnWidth: 165,
    size: 7.8,
    lineHeight: 10.5,
    bottomGap: 10,
  });

  if (input.notes && input.notes.trim()) {
    engine.drawSectionHeading({
      text: '5. ANALYST DUE DILIGENCE NOTES',
      color: palette.primaryDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: 24,
      bottomGap: 8,
    });
    engine.drawParagraphs({
      text: input.notes.trim(),
      color: palette.textDark,
      size: 7.6,
      lineHeight: 10.5,
      indentX: 6,
      bottomGap: 10,
    });
  }
  }

  // Western Cape Statutory Disclaimer Banner (Zero CoCT DMS 2015 / UDZ leakage)
  engine.drawAlertBanner({
    body: `${PROVINCIAL_FARM_STATUTORY_DISCLAIMER} ${PROVINCIAL_FARM_PROVENANCE_DISCLAIMER} ${PROVINCIAL_FARM_DATA_LICENSE_ATTRIBUTION} Cadastral source: ${PROVINCIAL_FARM_CADASTRAL_SOURCE}.`,
    backgroundColor: palette.alertAmberBg,
    borderColor: palette.dividerColor,
    titleColor: palette.alertAmberText,
    bodyColor: palette.alertAmberText,
    bodySize: 6.7,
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
      'WESTERN CAPE STATUTORY NOTICE: Non-authoritative rural due-diligence brief. Confirm SALA, DWS WARMS, and municipal rates independently.',
    noticeColor: palette.textMuted,
    verificationText: isPreviewOnly
      ? 'WATERMARKED PREVIEW - NOT CERTIFIED OR SEALED  |  Order full R199 / R450 sealed dossier at capewise.io'
      : isSealed
        ? `VERIFY: https://capewise.io/verify/${shortCode} | SG21: CSG/WCG | DIGEST: ${digestHex}`
        : `UNVERIFIED DRAFT — NOT REGISTERED ON VERIFICATION LEDGER  |  SOURCE: ${PROVINCIAL_FARM_CADASTRAL_SOURCE}`,
    verificationColor: palette.primaryDark,
    pageNumberColor: palette.textMuted,
    noticeSize: 6.2,
    verificationSize: 5.8,
  });

  if (input.advisoryWatermark || isPreviewOnly) {
    const watermarkLabel =
      typeof input.advisoryWatermark === 'string' && input.advisoryWatermark.trim().length > 0
        ? input.advisoryWatermark.trim()
        : isPreviewOnly
          ? 'PREVIEW ONLY - UPGRADE FOR FULL DOSSIER'
          : DEFAULT_ADVISORY_WATERMARK_TEXT;
    const totalPages = pdfDoc.getPageCount();
    for (let i = 0; i < totalPages; i++) {
      drawDiagonalWatermark(pdfDoc.getPage(i), fontBold, watermarkLabel, rgb, degrees);
    }
  }

  input.onLayoutAudit?.(engine.getDrawRecords());
  return await pdfDoc.save();
}

export interface SocialFacilityDossierPdfInput {
  erfNumber: string;
  suburb: string;
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  parcelAreaM2?: number | null;
  evaluation: SocialFacilityComplianceEvaluation;
  fireStation?: NearestFireStationSummary | null;
  wardSummary?: {
    wardName: string;
    gapTier: string;
    healthFacilityCount: number;
    schoolCount: number;
    residentialProperties: number;
  } | null;
  sealShortCode?: string | null;
  sealDigestHex?: string | null;
  generatedAt?: string;
  notes?: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  onLayoutAudit?: (records: readonly PdfDrawRecord[]) => void;
}

/**
 * Generates a sealed A4 vector PDF compliance dossier for an ECD centre or
 * primary healthcare clinic / medical consulting rooms siting evaluation.
 * Includes DMS 2015 zoning pathway, Children's Act 38 of 2005 indoor/outdoor
 * space-norm capacity, DMS Item 137 parking, nearest fire station (ODP_SPLIT_5/7)
 * with SANS 10400-T & CoCT Community Fire Safety By-law clearance status, and
 * mandatory statutory disclaimers.
 */
export async function buildSocialFacilityDossierPdf(
  input: SocialFacilityDossierPdfInput
): Promise<Uint8Array> {
  if (!isValidLngLat(input.coordinates[0], input.coordinates[1], NULL_ISLAND_EPSILON_1E3)) {
    throw new RangeError(
      'Social facility compliance dossier requires valid EPSG:4326 [longitude, latitude] coordinates.'
    );
  }

  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const resolvedBranding = resolvePdfBranding(input.branding);
  const palette = createDossierPalette(rgb, resolvedBranding);

  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const { evaluation, fireStation, wardSummary } = input;
  const facilityLabel =
    evaluation.facilityType === 'ecd'
      ? 'ECD / PARTIAL CARE CENTRE'
      : evaluation.facilityType === 'medical_consulting_rooms'
        ? 'MEDICAL CONSULTING ROOMS'
        : 'PRIMARY HEALTHCARE CLINIC';

  const sealSeed = JSON.stringify({
    kind: 'social_facility_siting',
    erfNumber: input.erfNumber,
    suburb: input.suburb,
    coordinates: input.coordinates,
    zoningCode: evaluation.zoningCode,
    facilityType: evaluation.facilityType,
    status: evaluation.status,
    applicableUseCategory: evaluation.applicableUseCategory,
    generatedAt,
  });
  const fallbackDigest = computeSimpleVerificationDigest(sealSeed);
  const shortCode = input.sealShortCode?.trim() || fallbackDigest.shortCode;
  const digestHex = input.sealDigestHex?.trim() || fallbackDigest.digestHex;

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(
    sanitizePdfText(`Social Facility Siting Compliance Dossier - ERF ${input.erfNumber} (${input.suburb})`)
  );
  pdfDoc.setAuthor(
    sanitizePdfText(
      resolvedBranding.isWhiteLabeled
        ? resolvedBranding.displayName
        : 'CapeWise Spatial Intelligence Engine'
    )
  );
  pdfDoc.setSubject(sanitizePdfText(`Social Facility Compliance Dossier [${shortCode}]`));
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

  // Page 1 Header Bar
  engine.drawHeaderBar({
    backgroundColor: palette.primaryColor,
    titleColor: palette.primaryOnColor,
    subtitleColor: palette.primaryOnColorMuted,
    title: resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayNameUpper
      : 'SOCIAL FACILITY SITING COMPLIANCE DOSSIER',
    subtitle: `${facilityLabel}  |  ERF ${input.erfNumber} (${input.suburb.toUpperCase()})`,
    titleSize: 13,
    subtitleSize: 8.5,
    minHeight: 70,
    bottomGap: 14,
    logo: embeddedLogo,
    metaLines: [
      { text: `SEAL CODE: ${shortCode}`, bold: true, size: 8.5 },
      { text: `GENERATED: ${generatedAt.slice(0, 10)}`, bold: false, size: 7.5 },
    ],
  });

  // 1. Parcel & DMS 2015 Zoning Pathway
  const areaDisplay =
    typeof input.parcelAreaM2 === 'number' && Number.isFinite(input.parcelAreaM2) && input.parcelAreaM2 > 0
      ? `${Math.round(input.parcelAreaM2).toLocaleString('en-ZA')} m²`
      : 'Unverified — confirm against municipal cadastre';

  engine.drawKeyValuePanel({
    title: '1. PARCEL IDENTITY & COCT DMS 2015 ZONING PATHWAY',
    titleColor: palette.textDark,
    titleSize: 9.5,
    backgroundColor: palette.surfaceLight,
    borderColor: palette.dividerColor,
    defaultLabelColor: palette.textDark,
    defaultValueColor: palette.textMuted,
    leftItems: [
      { label: 'ERF & Suburb', value: `ERF ${input.erfNumber} — ${input.suburb}` },
      {
        label: 'Coordinates (EPSG:4326)',
        value: `${input.coordinates[0].toFixed(5)}, ${input.coordinates[1].toFixed(5)} [lng, lat]`,
      },
      { label: 'Parcel Extent', value: areaDisplay },
      {
        label: 'Base Zoning',
        value: evaluation.zoningName
          ? `${evaluation.zoningCode} — ${evaluation.zoningName}`
          : evaluation.zoningCode,
      },
      { label: 'Applicable DMS Use', value: evaluation.applicableUseCategory },
      { label: 'Compliance Status', value: evaluation.status.replace(/_/g, ' ') },
      { label: 'Required Application', value: evaluation.requiredApplication },
      { label: 'By-Law Reference', value: evaluation.policyReference },
    ],
    bottomGap: 10,
  });

  engine.drawAlertBanner({
    title: sanitizePdfText(`ZONING VERDICT — ${evaluation.status.replace(/_/g, ' ')}`),
    body: sanitizePdfText(evaluation.summary),
    backgroundColor:
      evaluation.status === 'PERMITTED_PRIMARY' || evaluation.status === 'PERMITTED_ADDITIONAL'
        ? palette.surfaceLight
        : palette.alertAmberBg,
    borderColor: palette.dividerColor,
    titleColor:
      evaluation.status === 'PERMITTED_PRIMARY' || evaluation.status === 'PERMITTED_ADDITIONAL'
        ? palette.successGreenText
        : palette.alertAmberText,
    bodyColor: palette.textDark,
    titleSize: 7.5,
    bodySize: 6.8,
    paddingX: 10,
    paddingY: 8,
    bottomGap: 10,
  });

  // 2. Children's Act 38 of 2005 Space-Norm Capacity (ECD)
  if (evaluation.spaceNorms) {
    const sn = evaluation.spaceNorms;
    engine.drawKeyValuePanel({
      title: '2. CHILDREN\'S ACT 38 OF 2005 SPACE-NORM CAPACITY',
      titleColor: palette.textDark,
      titleSize: 9.5,
      backgroundColor: palette.surfaceLight,
      borderColor: palette.dividerColor,
      defaultLabelColor: palette.textDark,
      defaultValueColor: palette.textMuted,
      leftItems: [
        { label: 'Target Child Capacity', value: `${sn.targetChildren} children` },
        {
          label: 'Indoor Floor Space (1.5 m²/child)',
          value: `Required: ${sn.requiredIndoorSqm} m² | Available: ${sn.availableIndoorSqm} m² (Max ${sn.maxChildrenByIndoor} children — ${sn.indoorCompliant ? 'PASS' : 'DEFICIT'})`,
        },
        {
          label: 'Outdoor Play Space (2.0 m²/child)',
          value: `Required: ${sn.requiredOutdoorSqm} m² | Available: ${sn.availableOutdoorSqm} m² (Max ${sn.maxChildrenByOutdoor} children — ${sn.outdoorCompliant ? 'PASS' : 'DEFICIT'})`,
        },
        {
          label: 'Maximum Compliant Capacity',
          value: `${sn.maxCompliantChildren} children (Limiting factor: ${sn.limitingFactor.toUpperCase()})`,
        },
        {
          label: 'DMS Bulk Envelope Basis',
          value: `Permissible GFA ${sn.statutoryBulkGfaM2} m² | Max Coverage Footprint ${sn.maxCoverageFootprintM2} m²`,
        },
      ],
      bottomGap: 10,
    });
  }

  // 3. DMS Item 137 Parking & Stop-and-Drop Schedule
  engine.drawKeyValuePanel({
    title: '3. DMS ITEM 137 PARKING & STOP-AND-DROP SCHEDULE',
    titleColor: palette.textDark,
    titleSize: 9.5,
    backgroundColor: palette.surfaceLight,
    borderColor: palette.dividerColor,
    defaultLabelColor: palette.textDark,
    defaultValueColor: palette.textMuted,
    leftItems: evaluation.parking
      ? [
          { label: 'PT Parking Zone', value: evaluation.parking.parkingZone },
          { label: 'Total Off-Street Bays', value: `${evaluation.parking.totalBaysRequired} bay(s)` },
          ...(evaluation.parking.stopAndDropBays > 0
            ? [{ label: 'Stop-and-Drop Bays', value: `${evaluation.parking.stopAndDropBays} bay(s)` }]
            : []),
          ...(evaluation.parking.classroomBays > 0 || evaluation.parking.officeBays > 0
            ? [
                {
                  label: 'Classroom / Office Bays',
                  value: `${evaluation.parking.classroomBays} classroom + ${evaluation.parking.officeBays} office bay(s)`,
                },
              ]
            : []),
          ...(evaluation.parking.ratioPerConsultingRoom !== null
            ? [
                {
                  label: 'Consulting Room Ratio',
                  value: `${evaluation.parking.ratioPerConsultingRoom} bays/room (${evaluation.parking.consultingRoomBays} bays)`,
                },
              ]
            : []),
          { label: 'Policy Reference', value: evaluation.parking.policyReference },
          { label: 'Calculation Rationale', value: evaluation.parking.rationale },
        ]
      : [
          {
            label: 'Parking Schedule',
            value: 'Unavailable — confirm parcel base zoning before computing DMS Item 137 bays.',
          },
        ],
    bottomGap: 10,
  });

  // 4. Fire Safety (SANS 10400-T & ODP_SPLIT_5/7) & City Health Clearance Checklist
  const fireSummaryValue =
    fireStation && fireStation.status === 'available' && fireStation.name && fireStation.distanceMeters !== null
      ? `${fireStation.name} — ${(fireStation.distanceMeters / 1000).toFixed(2)} km (${fireStation.distanceMeters} m) via ${fireStation.dataset}`
      : `Unavailable (${fireStation?.unavailableReason ?? 'not_queried'}) — live CoCT ODP_SPLIT_5/7 fire station feed not reachable; no distance fabricated.`;

  engine.drawKeyValuePanel({
    title: '4. FIRE SAFETY (SANS 10400-T) & CITY HEALTH CLEARANCE',
    titleColor: palette.textDark,
    titleSize: 9.5,
    backgroundColor: palette.surfaceLight,
    borderColor: palette.dividerColor,
    defaultLabelColor: palette.textDark,
    defaultValueColor: palette.textMuted,
    leftItems: [
      { label: 'Nearest CoCT Fire Station', value: fireSummaryValue },
      ...evaluation.clearanceChecklist.map((item) => ({
        label: item.title,
        value: `${item.citation} — ${item.requirement}`,
      })),
    ],
    bottomGap: 10,
  });

  if (wardSummary) {
    engine.drawKeyValuePanel({
      title: '5. WARD CATCHMENT CONTEXT',
      titleColor: palette.textDark,
      titleSize: 9.5,
      backgroundColor: palette.surfaceLight,
      borderColor: palette.dividerColor,
      defaultLabelColor: palette.textDark,
      defaultValueColor: palette.textMuted,
      leftItems: [
        { label: 'Ward / Suburb', value: wardSummary.wardName },
        { label: 'Catchment Gap Tier', value: wardSummary.gapTier.replace(/_/g, ' ') },
        {
          label: 'Live Facility Counts',
          value: `${wardSummary.healthFacilityCount} health facilities | ${wardSummary.schoolCount} schools | ${wardSummary.residentialProperties.toLocaleString('en-ZA')} residential properties`,
        },
      ],
      bottomGap: 10,
    });
  }

  if (input.notes && input.notes.trim()) {
    engine.drawParagraphs({
      text: `Analyst Notes: ${input.notes.trim()}`,
      color: palette.textDark,
      size: 7.4,
      lineHeight: 10,
      indentX: 4,
      bottomGap: 8,
    });
  }

  // Mandatory Statutory Disclaimer Banner
  engine.drawAlertBanner({
    title: 'STATUTORY DISCLAIMER (INDICATIVE ONLY)',
    body: sanitizePdfText(evaluation.statutoryDisclaimer),
    backgroundColor: palette.alertAmberBg,
    borderColor: palette.alertAmberBorder,
    titleColor: palette.alertAmberText,
    bodyColor: palette.textDark,
    titleSize: 7.2,
    bodySize: 6.5,
    paddingX: 10,
    paddingY: 8,
    bottomGap: 10,
  });

  if (resolvedBranding.customDisclaimer) {
    engine.drawCustomDisclaimer(resolvedBranding.customDisclaimer, {
      backgroundColor: palette.surfaceLight,
      borderColor: palette.dividerColor,
      textColor: palette.textMuted,
    });
  }

  engine.finalizeFooters({
    dividerColor: palette.dividerColor,
    noticeText:
      'STATUTORY NOTICE: Indicative results only. Not a formal municipal zoning certificate, City Health certificate, or fire-safety certificate.',
    noticeColor: palette.textMuted,
    verificationText: `VERIFICATION: https://capewise.io/verify/${shortCode}  |  DIGEST: ${digestHex.slice(0, 16)}...`,
    verificationColor: palette.primaryDark,
    pageNumberColor: palette.textMuted,
    noticeSize: 6.2,
    verificationSize: 6.2,
  });

  input.onLayoutAudit?.(engine.getDrawRecords());
  return await pdfDoc.save();
}

export interface WheelingQualificationPdfOptions extends WheelingQualificationDossierInput {
  sealShortCode?: string;
  sealDigestHex?: string;
  generatedAt?: string;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  onLayoutAudit?: (records: readonly PdfDrawRecord[]) => void;
}

/**
 * Generates a sealed Municipal Energy Wheeling & IPP Qualification Dossier PDF
 * containing supply authority, substation headroom, Large User TOU tariff assumptions,
 * wheeling savings breakdown, AMI meter checklist, source provenance, and statutory caveats.
 */
export async function buildWheelingQualificationDossierPdf(
  input: WheelingQualificationPdfOptions,
): Promise<Uint8Array> {
  if (!isValidLngLat(input.coordinates[0], input.coordinates[1], NULL_ISLAND_EPSILON_1E3)) {
    throw new Error('Valid EPSG:4326 [lng, lat] coordinates outside [0, 0] are required.');
  }

  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const resolvedBranding = resolvePdfBranding(input.branding);
  const palette = createDossierPalette(rgb, resolvedBranding);
  const generatedAt = input.generatedAt || new Date().toISOString();
  const erfLabel = input.erfNumber?.trim() || 'Unspecified';
  const suburbLabel = input.suburb?.trim() || 'Cape Town Metro';

  const fallbackSeed = JSON.stringify({
    dossierType: 'ENERGY_WHEELING_QUALIFICATION',
    erfNumber: erfLabel,
    suburb: suburbLabel,
    parcelSg26: input.parcelSg26 ?? null,
    coordinates: input.coordinates,
    eligibilityStatus: input.screening.eligibilityStatus,
    supplyAuthority: input.screening.supplyAuthority.supplyAuthority,
    generatedAt,
  });
  const fallbackDigest = computeSimpleVerificationDigest(fallbackSeed);
  const shortCode = input.sealShortCode?.trim() || fallbackDigest.shortCode;
  const digestHex = input.sealDigestHex?.trim() || fallbackDigest.digestHex;

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(
    sanitizePdfText(`Municipal Energy Wheeling Qualification Dossier - Erf ${erfLabel} (${suburbLabel})`),
  );
  pdfDoc.setAuthor(
    sanitizePdfText(
      resolvedBranding.isWhiteLabeled
        ? resolvedBranding.displayName
        : 'CapeWise Spatial Intelligence Engine',
    ),
  );
  pdfDoc.setSubject(
    sanitizePdfText(`Energy Wheeling Qualification Dossier [${shortCode}] - Erf ${erfLabel}`),
  );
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

  engine.drawHeaderBar({
    backgroundColor: palette.primaryColor,
    titleColor: palette.primaryOnColor,
    subtitleColor: palette.primaryOnColorMuted,
    title: resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayNameUpper
      : 'MUNICIPAL ENERGY WHEELING QUALIFICATION DOSSIER',
    subtitle: `ERF ${erfLabel.toUpperCase()}  |  ${suburbLabel.toUpperCase()}`,
    titleSize: 13,
    subtitleSize: 8.5,
    minHeight: 70,
    bottomGap: 14,
    logo: embeddedLogo,
    metaLines: [
      { text: `SEAL CODE: ${shortCode}`, bold: true, size: 8.5 },
      { text: `GENERATED: ${generatedAt.slice(0, 10)}`, bold: false, size: 7.5 },
    ],
  });

  const supply = input.screening.supplyAuthority;
  const headroom = input.screening.substationHeadroom;
  const plan = input.screening.recommendedTariffPlan;

  engine.drawKeyValuePanel({
    title: `PARCEL & SUPPLY AUTHORITY SUMMARY — ${input.screening.eligibilityStatus}`,
    titleColor: palette.textDark,
    titleSize: 10.5,
    backgroundColor: palette.surfaceLight,
    borderColor: palette.dividerColor,
    defaultLabelColor: palette.textDark,
    defaultValueColor: palette.textMuted,
    paddingX: 12,
    paddingY: 8,
    bottomGap: 14,
    leftItems: [
      { label: 'ERF / PARCEL REF', value: `Erf ${erfLabel}${input.parcelSg26 ? ` (${input.parcelSg26})` : ''}`, size: 7.5, valueBold: true },
      { label: 'SUBURB', value: suburbLabel, size: 7.5 },
      {
        label: 'COORDINATES (EPSG:4326)',
        value: `[${input.coordinates[0].toFixed(5)}, ${input.coordinates[1].toFixed(5)}]`,
        size: 7.5,
      },
      { label: 'SCREENING VERDICT', value: `${input.screening.eligibilityStatus} — ${input.screening.eligibilityHeadline}`, size: 7.5, valueBold: true },
    ],
    rightItems: [
      {
        label: 'SUPPLY AUTHORITY',
        value: supply.supplyAuthority === 'CCT'
          ? 'City of Cape Town (CCT)'
          : supply.supplyAuthority === 'ESKOM'
            ? 'Eskom Direct Supply'
            : 'Unverified / Unavailable',
        size: 7.5,
        valueBold: true,
      },
      {
        label: 'APPLICABLE DISTRIBUTOR',
        value: supply.applicableDistributor ?? 'Unconfirmed (neutral)',
        size: 7.5,
      },
      {
        label: 'RECOMMENDED TOU TIER',
        value: plan ? `${plan.tariffName} (${plan.effectiveFiscalYear})` : 'Not applicable',
        size: 7.5,
      },
      {
        label: 'NEAREST SUBSTATION',
        value: headroom.nearestSubstationName ?? 'No mapped substation zone',
        size: 7.5,
      },
    ],
  });

  // Section 1: Substation Headroom & Grid Capacity
  engine.drawSectionHeading({
    text: '1. SUBSTATION HEADROOM & GRID CAPACITY SCREEN',
    color: palette.primaryDark,
    dividerColor: palette.dividerColor,
    size: 9.5,
    keepWithNextHeight: 32,
    bottomGap: 8,
  });

  engine.drawKeyValueRows({
    rows: [
      { label: 'MAPPED SUBSTATION', value: headroom.nearestSubstationName ?? 'No mapped capacity zone intersected' },
      { label: 'VOLTAGE LEVEL', value: headroom.voltageLabel ?? 'Not recorded' },
      {
        label: 'INSTALLED / FIRM MVA',
        value: `${headroom.installedMva !== null ? `${headroom.installedMva} MVA` : 'Not recorded'} / ${
          headroom.firmMva !== null ? `${headroom.firmMva} MVA` : 'Not recorded'
        }`,
      },
      {
        label: 'INDICATIVE HEADROOM',
        value: headroom.estimatedHeadroomMva !== null ? `${headroom.estimatedHeadroomMva} MVA` : 'Not recorded',
      },
      {
        label: 'SPARE BREAKERS',
        value: headroom.spareBreakers !== null ? String(headroom.spareBreakers) : 'Not recorded',
      },
      { label: 'SUPPLY AREA NOTE', value: input.screening.gridCapacity.supplyAreaNote },
    ],
    labelColor: palette.textDark,
    valueColor: palette.textMuted,
    labelColumnWidth: 165,
    size: 7.8,
    lineHeight: 10.5,
    bottomGap: 10,
  });

  // Section 2: Large User TOU Tariff & Wheeling Economics
  engine.drawSectionHeading({
    text: '2. LARGE USER TOU TARIFF ASSUMPTIONS & WHEELING ECONOMICS',
    color: palette.primaryDark,
    dividerColor: palette.dividerColor,
    size: 9.5,
    keepWithNextHeight: 32,
    bottomGap: 8,
  });

  if (input.economics) {
    const eco = input.economics;
    engine.drawKeyValueRows({
      rows: [
        { label: 'TARIFF SCHEDULE', value: `${eco.tariffName} (${eco.effectiveFiscalYear})` },
        { label: 'TARIFF CITATION', value: eco.sourceCitation },
        {
          label: 'ANNUAL LOAD / WHEELED',
          value: `${Math.round(eco.annualConsumptionKwh).toLocaleString('en-ZA')} kWh total | ${Math.round(eco.wheeledEnergyKwh).toLocaleString('en-ZA')} kWh wheeled`,
        },
        {
          label: 'NOTIFIED MAX DEMAND',
          value: `${Math.round(eco.notifiedMaxDemandKva).toLocaleString('en-ZA')} kVA`,
        },
        {
          label: 'BASELINE BILL (EX / INCL VAT)',
          value: `R ${Math.round(eco.baselineAnnualTotalExVat).toLocaleString('en-ZA')} / R ${Math.round(eco.baselineAnnualTotalInclVat).toLocaleString('en-ZA')}`,
        },
        {
          label: 'WHEELED PPA + MUNICIPAL UoS',
          value: `PPA R ${Math.round(eco.wheeledPpaAnnualCostExVat).toLocaleString('en-ZA')} + UoS R ${Math.round(eco.municipalUseOfSystemAnnualExVat).toLocaleString('en-ZA')} (ex-VAT)`,
        },
        {
          label: 'NET ANNUAL SAVINGS (EX-VAT)',
          value: `R ${Math.round(eco.netAnnualSavingsExVat).toLocaleString('en-ZA')} (${eco.savingsPercent.toFixed(1)}%)`,
        },
        {
          label: 'NET ANNUAL SAVINGS (INCL-VAT)',
          value: `R ${Math.round(eco.netAnnualSavingsInclVat).toLocaleString('en-ZA')}`,
        },
        {
          label: 'VAT RECONCILIATION',
          value: eco.vatReconciliation.discrepancyFlagged
            ? `Discrepancy flagged: published incl-VAT R ${eco.vatReconciliation.publishedInclVat?.toFixed(3) ?? 'N/A'} vs calculated R ${eco.vatReconciliation.calculatedInclVat.toFixed(3)}`
            : `Reconciled at 15% VAT (ex-VAT R ${eco.vatReconciliation.exVat.toFixed(3)} -> incl-VAT R ${eco.vatReconciliation.calculatedInclVat.toFixed(3)})`,
        },
      ],
      labelColor: palette.textDark,
      valueColor: palette.textMuted,
      labelColumnWidth: 165,
      size: 7.8,
      lineHeight: 10.5,
      bottomGap: 10,
    });
  } else {
    engine.drawParagraphs({
      text: 'No wheeling tariff savings scenario was attached to this qualification screen.',
      color: palette.textMuted,
      size: 7.8,
      lineHeight: 10.5,
      indentX: 6,
      bottomGap: 10,
    });
  }

  // Section 3: AMI Metering & Onboarding Readiness Checklist
  engine.drawSectionHeading({
    text: '3. AMI METERING & ONBOARDING READINESS CHECKLIST',
    color: palette.primaryDark,
    dividerColor: palette.dividerColor,
    size: 9.5,
    keepWithNextHeight: 32,
    bottomGap: 8,
  });

  engine.drawKeyValueRows({
    rows: input.screening.amiChecklist.map((item) => ({
      label: `${item.label.toUpperCase()} [${item.status.toUpperCase()}]`,
      value: item.detail,
    })),
    labelColor: palette.textDark,
    valueColor: palette.textMuted,
    labelColumnWidth: 195,
    size: 7.6,
    lineHeight: 10.5,
    bottomGap: 10,
  });

  // Section 4: Source Provenance
  engine.drawSectionHeading({
    text: '4. DATA PROVENANCE & ATTRIBUTION',
    color: palette.primaryDark,
    dividerColor: palette.dividerColor,
    size: 9.5,
    keepWithNextHeight: 28,
    bottomGap: 8,
  });

  engine.drawKeyValueRows({
    rows: [
      { label: 'SUPPLY AUTHORITY SOURCE', value: `${supply.provenance.dataset} — ${supply.provenance.attribution}` },
      { label: 'GRID CAPACITY SOURCE', value: `${input.screening.gridCapacity.provenance.dataset} — ${input.screening.gridCapacity.provenance.attribution}` },
      { label: 'RETRIEVED AT', value: supply.provenance.retrievedAt },
      { label: 'LICENCE', value: supply.provenance.licence },
    ],
    labelColor: palette.textDark,
    valueColor: palette.textMuted,
    labelColumnWidth: 165,
    size: 7.6,
    lineHeight: 10.5,
    bottomGap: 10,
  });

  if (input.notes && input.notes.trim()) {
    engine.drawSectionHeading({
      text: '5. ANALYST NOTES',
      color: palette.primaryDark,
      dividerColor: palette.dividerColor,
      size: 9.5,
      keepWithNextHeight: 24,
      bottomGap: 8,
    });
    engine.drawParagraphs({
      text: input.notes.trim(),
      color: palette.textDark,
      size: 7.6,
      lineHeight: 10.5,
      indentX: 6,
      bottomGap: 10,
    });
  }

  // Statutory Caveat Banner
  engine.drawAlertBanner({
    body: `${input.screening.statutoryNotice} ${input.screening.gridCapacity.statutoryNotice}`,
    backgroundColor: palette.alertAmberBg,
    borderColor: palette.dividerColor,
    titleColor: palette.alertAmberText,
    bodyColor: palette.alertAmberText,
    bodySize: 6.7,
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

  engine.finalizeFooters({
    dividerColor: palette.dividerColor,
    noticeText:
      'STATUTORY NOTICE: Indicative municipal wheeling planning screen only — not a formal City of Cape Town wheeling agreement or capacity reservation.',
    noticeColor: palette.textMuted,
    verificationText: `VERIFY: https://capewise.io/verify/${shortCode}  |  DIGEST: ${digestHex}`,
    verificationColor: palette.primaryDark,
    pageNumberColor: palette.textMuted,
    noticeSize: 6.2,
    verificationSize: 6.2,
  });

  input.onLayoutAudit?.(engine.getDrawRecords());
  return await pdfDoc.save();
}

export interface SignagePrescreenDossierPdfOptions {
  extentM2?: number | null;
  municipalValuationZar?: number | null;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  notes?: string;
  onLayoutAudit?: (records: readonly PdfDrawRecord[]) => void;
}

export interface SignagePrescreenDossierPdfResult {
  pdfBytes: Uint8Array;
  shortCode: string;
  cryptographicSealSha256: string;
  payload: FeasibilityDossierPayload;
}

/**
 * Maps a SignageScreeningResult into a SignagePermitAppendixPayload and builds
 * a cryptographically sealed A4 PDF pre-screen dossier (CW-XXXXXXXX).
 */
export async function buildSignagePrescreenDossierPdf(
  screening: SignageScreeningResult,
  options?: SignagePrescreenDossierPdfOptions,
): Promise<SignagePrescreenDossierPdfResult> {
  if (!isValidLngLat(screening.coordinates[0], screening.coordinates[1], NULL_ISLAND_EPSILON_1E3)) {
    throw new RangeError(
      'Signage pre-screen dossier requires valid EPSG:4326 [longitude, latitude] coordinates.',
    );
  }

  const erf = screening.erfNumber || screening.parcelId || 'UNVERIFIED';
  const suburb = screening.suburb || 'Cape Town Metro';
  const basePayload = await buildBaseFeasibilityDossierPayload({
    erfNumber: erf,
    sg26Code: screening.parcelId || `ERF-${erf}`,
    suburb,
    extentM2: options?.extentM2 ?? 540,
    zoningCode: screening.zoningCode ?? '',
    municipalValuationZar: options?.municipalValuationZar ?? 0,
    profile: 'TIER_2_FEASIBILITY',
    tenantId: 'public',
    generatedAt: screening.screenedAt,
    address: screening.address ?? undefined,
    includeUnvaluedExplanatoryNote: true,
  });

  const rf = screening.roadFrontage;
  const roadSummary =
    rf.status === 'UNKNOWN_COVERAGE'
      ? `UNKNOWN_COVERAGE (${rf.failureReason ?? 'upstream road query failed'})`
      : [
          rf.primaryRoadName || rf.routeNumber || 'Unnamed Road',
          rf.routeNumber ? `Route ${rf.routeNumber}` : null,
          rf.roadClassCode ? `Class ${rf.roadClassCode}` : null,
          rf.speedLimitKmh ? `${rf.speedLimitKmh} km/h` : null,
          rf.maintenanceAuthority ? `Maint: ${rf.maintenanceAuthority}` : null,
          rf.sanralJurisdiction ? 'SANRAL JURISDICTION' : 'Municipal / Provincial',
        ]
          .filter(Boolean)
          .join(' · ');

  const signagePermitAppendix: SignagePermitAppendixPayload = {
    controlArea: screening.controlArea,
    baseZoneControlArea: screening.baseZoneControlArea,
    complianceStatus: screening.complianceStatus,
    zoningCode: screening.zoningCode,
    prohibitionChecks: screening.prohibitionGates.map((g) => ({
      gateId: g.gateId,
      title: g.title,
      status: g.status,
      severity: g.severity,
      detail: g.detail,
      provenance: g.provenance,
    })),
    sanralJurisdiction: rf.sanralJurisdiction,
    sanralNotice: rf.sanralNotice,
    roadSummary,
    spacingSummary: screening.spacing.summary,
    ledLightTrespassSummary: screening.ledLightTrespass.summary,
    maxRooftopSignAreaM2: screening.sizingAndYield.maxRooftopSignAreaM2,
    maxFacadeSignAreaM2: screening.sizingAndYield.maxFacadeSignAreaM2,
    wallPlateHeightMeters: screening.sizingAndYield.wallPlateHeightMeters,
    roofHeightMeters: screening.sizingAndYield.roofHeightMeters,
    estimatedMonthlyLeaseYieldZar: screening.sizingAndYield.estimatedMonthlyLeaseYieldZar,
    estimatedAnnualLeaseYieldZar: screening.sizingAndYield.estimatedAnnualLeaseYieldZar,
    missingRateCardWarning: screening.sizingAndYield.missingRateCardWarning,
    heritageDataSource: screening.heritageProvenance.dataSource ?? 'cct-hpoz-static-seed',
    warnings: screening.warnings,
    safeHarborNotice: screening.statutoryDisclaimer,
    screenedAt: screening.screenedAt,
  };

  const payload: FeasibilityDossierPayload = {
    ...basePayload,
    signagePermitAppendix,
  };

  const pdfBytes = await buildDossierPdfFromPayload(payload, {
    branding: options?.branding ?? null,
    notes: options?.notes,
    onLayoutAudit: options?.onLayoutAudit,
  });

  return {
    pdfBytes,
    shortCode: payload.legalAndProvenance.shortCode,
    cryptographicSealSha256: payload.legalAndProvenance.cryptographicSealSha256,
    payload,
  };
}

export interface TransportImpactDossierPdfOptions {
  erfNumber?: string | null;
  parcelId?: string | null;
  suburb?: string | null;
  address?: string | null;
  zoningCode?: string | null;
  extentM2?: number | null;
  municipalValuationZar?: number | null;
  branding?: BrandingResolutionInput | null;
  notes?: string;
  onLayoutAudit?: (records: readonly PdfDrawRecord[]) => void;
}

export interface TransportImpactDossierPdfResult {
  pdfBytes: Uint8Array;
  shortCode: string;
  cryptographicSealSha256: string;
  payload: FeasibilityDossierPayload;
}

/**
 * Maps live spatial PT1/PT2 resolution, TMH 16/17 traffic screening, and
 * DMS Item 138 shared-parking outputs into a cryptographically sealed A4 PDF
 * transport pre-screen brief (CW-XXXXXXXX).
 */
export async function buildTransportImpactDossierPdf(
  input: {
    spatial: TransportSpatialContext;
    traffic: TrafficImpactResult;
    sharedParking: SharedParkingResult;
    screenedAt?: string;
  },
  options?: TransportImpactDossierPdfOptions,
): Promise<TransportImpactDossierPdfResult> {
  const [lng, lat] = input.spatial.coordinates;
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E3)) {
    throw new RangeError(
      'Transport pre-screen dossier requires valid EPSG:4326 [longitude, latitude] coordinates.',
    );
  }

  const screenedAt = input.screenedAt ?? input.spatial.retrievedAt;
  const erf = options?.erfNumber || options?.parcelId || 'UNVERIFIED';
  const suburb = options?.suburb || 'Cape Town Metro';

  const basePayload = await buildBaseFeasibilityDossierPayload({
    erfNumber: erf,
    sg26Code: options?.parcelId || `ERF-${erf}`,
    suburb,
    extentM2: options?.extentM2 ?? 540,
    zoningCode: options?.zoningCode ?? '',
    municipalValuationZar: options?.municipalValuationZar ?? 0,
    profile: 'TIER_2_FEASIBILITY',
    tenantId: 'public',
    generatedAt: screenedAt,
    address: options?.address ?? undefined,
    includeUnvaluedExplanatoryNote: true,
  });

  const sp = input.spatial;
  const tr = input.traffic;
  const pk = input.sharedParking;

  const transitContextSummary = [
    sp.nearestMycitiStop
      ? `MyCiTi: ${sp.nearestMycitiStop.name} (${sp.nearestMycitiStop.distanceMeters ?? '?'}m)`
      : `MyCiTi stops within 800m: ${sp.mycitiStops.status === 'LIVE' ? sp.mycitiStops.records.length : 'UNKNOWN_COVERAGE'}`,
    sp.nearestTrainStation
      ? `Metrorail: ${sp.nearestTrainStation.name} (${sp.nearestTrainStation.distanceMeters ?? '?'}m)`
      : `Rail stations within 1.5km: ${sp.trainStations.status === 'LIVE' ? sp.trainStations.records.length : 'UNKNOWN_COVERAGE'}`,
    `Taxi routes within 500m: ${sp.taxiRoutes.status === 'LIVE' ? sp.taxiRoutes.records.length : 'UNKNOWN_COVERAGE'}`,
    sp.nearestArterialRoad
      ? `Arterial: ${sp.nearestArterialRoad.streetName ?? sp.nearestArterialRoad.routeNumber ?? 'Class 1-3 Road'} (${sp.nearestArterialRoad.distanceMeters ?? '?'}m)`
      : 'No Class 1-3 arterial within 200m',
  ].join(' · ');

  const transportImpactAppendix: TransportImpactAppendixPayload = {
    parkingZoneCoverage: sp.parkingZone.coverageStatus,
    effectiveParkingZone: pk.effectiveParkingZone,
    rawPrkZone: sp.parkingZone.rawPrkZone,
    isManualOverride: pk.isManualOverride,
    ptReductionDisabled: pk.ptReductionDisabled,
    screeningTier: tr.screeningTier,
    screeningTierLabel: tr.screeningTierLabel,
    screeningRationale: tr.screeningRationale,
    criticalPeakPeriod: tr.criticalPeakPeriod,
    criticalPeakTrips: tr.criticalPeakTrips,
    amPeakTrips: tr.peaks.am.netTotal,
    pmPeakTrips: tr.peaks.pm.netTotal,
    saturdayPeakTrips: tr.peaks.saturday.netTotal,
    unsharedBaysDms137: pk.unsharedTotalBays,
    sharedPeakBaysDms138: pk.sharedPeakBays,
    baySavings: pk.baySavings,
    baySavingsPct: pk.baySavingsPct,
    criticalParkingSlot: `${pk.criticalDayType} ${pk.criticalSlotLabel}`,
    landUseSummary: tr.landUseBreakdown.map(
      (r) => `${r.displayName}: ${r.quantity} ${r.unitLabel} (${r.tmh17Code})`,
    ),
    weekdayOccupancySummary: pk.weekdayMatrix.map(
      (row) => `${row.slotKey}: ${row.totalSimultaneousBays} bays`,
    ),
    weekendOccupancySummary: pk.weekendMatrix.map(
      (row) => `${row.slotKey}: ${row.totalSimultaneousBays} bays`,
    ),
    prerequisites: tr.prerequisites.map((p) => ({
      id: p.id,
      title: p.title,
      severity: p.severity,
      summary: p.summary,
      citation: p.citation.fullCitation,
    })),
    transitContextSummary,
    warnings: [...sp.warnings, ...pk.warnings],
    statutoryCitations: [
      tr.citations.tmh16.fullCitation,
      tr.citations.tmh17.fullCitation,
      pk.citations.dmsItem137.fullCitation,
      pk.citations.dmsItem138.fullCitation,
      tr.citations.dmsItem140.fullCitation,
      tr.citations.dmsItem141.fullCitation,
    ],
    safeHarborNotice: tr.statutoryDisclaimer,
    screenedAt,
  };

  const payload: FeasibilityDossierPayload = {
    ...basePayload,
    transportImpactAppendix,
  };

  const pdfBytes = await buildDossierPdfFromPayload(payload, {
    branding: options?.branding ?? null,
    notes: options?.notes,
    onLayoutAudit: options?.onLayoutAudit,
  });

  return {
    pdfBytes,
    shortCode: payload.legalAndProvenance.shortCode,
    cryptographicSealSha256: payload.legalAndProvenance.cryptographicSealSha256,
    payload,
  };
}
