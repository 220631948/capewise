/**
 * ============================================================
 * FILE: src/services/spatial/nemaScopingPdfExporter.ts
 * PURPOSE:
 *   Lazy-loaded branded Specialist-Study Scoping Pack PDF generator for
 *   the deterministic NEMA multi-theme pre-screener.
 *
 * RESPONSIBILITIES:
 *   - Dynamically import pdf-lib (preserving client bundle boundaries)
 *   - Apply tenant or canonical CapeWise branding via pdfBrandingAdapter
 *   - Render 5-theme sensitivity verdicts & ratings, NEMA process route,
 *     triggered Listing Notice 1/2/3 activities, required specialist studies,
 *     competent authorities, dataset provenance, commercial clearance notice,
 *     and mandatory statutory safe-harbor disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Dynamically imported by src/pages/app/EnvironmentalPage.tsx on PDF export.
 *   Never statically imported by MapPage or RightDetailDrawer.
 * ============================================================
 */

import {
  buildBrandedFilename,
  embedBrandingLogoInPdf,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import {
  PdfDocumentEngine,
  sanitizePdfText,
} from '@/services/pdf/pdfDocumentEngine';
import type { NemaScreeningResult } from '@/types/nemaScreening';

export interface NemaScopingPdfOptions {
  projectId: string | null;
  dossierId: string | null;
  version: number;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
}

export interface NemaScopingPdfArtifact {
  bytes: Uint8Array;
  filename: string;
}

export async function buildNemaScopingPackPdf(
  result: NemaScreeningResult,
  options: NemaScopingPdfOptions = {
    projectId: null,
    dossierId: null,
    version: 1,
  }
): Promise<NemaScopingPdfArtifact> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const resolvedBranding = resolvePdfBranding(options.branding ?? null);

  const primaryColor = rgb(
    resolvedBranding.primaryRgb.r,
    resolvedBranding.primaryRgb.g,
    resolvedBranding.primaryRgb.b
  );
  const primaryDark = rgb(
    resolvedBranding.primaryDarkRgb.r,
    resolvedBranding.primaryDarkRgb.g,
    resolvedBranding.primaryDarkRgb.b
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
  const surfaceLight = rgb(0.96, 0.97, 0.98);
  const textDark = rgb(0.1, 0.14, 0.18);
  const textMuted = rgb(0.42, 0.46, 0.52);
  const dividerColor = rgb(0.85, 0.88, 0.92);
  const alertAmberBg = rgb(0.99, 0.96, 0.88);
  const alertAmberBorder = rgb(0.95, 0.85, 0.65);
  const alertAmberText = rgb(0.65, 0.4, 0.05);

  const pdfDoc = await PDFDocument.create();
  const titleText = `NEMA Specialist-Study Scoping Pack - Erf ${result.parcel.erfNumber}`;
  pdfDoc.setTitle(sanitizePdfText(titleText));
  pdfDoc.setAuthor(
    sanitizePdfText(
      resolvedBranding.isWhiteLabeled
        ? resolvedBranding.displayName
        : 'CapeWise Environmental Pre-Screening Engine'
    )
  );
  pdfDoc.setSubject(
    sanitizePdfText(`NEMA Multi-Theme Pre-Screener | ${result.processRouteLabel}`)
  );
  pdfDoc.setCreationDate(new Date(result.evaluatedAt));

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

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

  // 1. Branded Header Bar
  engine.drawHeaderBar({
    backgroundColor: primaryColor,
    titleColor: primaryOnColor,
    subtitleColor: primaryOnColorMuted,
    title: resolvedBranding.isWhiteLabeled
      ? resolvedBranding.displayNameUpper
      : 'CAPEWISE NEMA SPECIALIST-STUDY SCOPING PACK',
    subtitle: 'DETERMINISTIC MULTI-THEME PRE-SCREENING & LISTING NOTICE CHECKLIST',
    titleSize: 13,
    subtitleSize: 8.5,
    minHeight: 70,
    bottomGap: 14,
    logo: embeddedLogo,
    metaLines: [
      { text: `ROUTE: ${result.processRoute}`, bold: true, size: 8 },
      {
        text: `v${options.version} | ${result.evaluatedAt.slice(0, 10)}`,
        bold: false,
        size: 7.5,
      },
    ],
  });

  // 2. Parcel & Geometry Summary Panel
  const coordsLabel = result.parcel.coordinates
    ? `[${result.parcel.coordinates[0].toFixed(5)}, ${result.parcel.coordinates[1].toFixed(5)}] (EPSG:4326)`
    : 'Unavailable / Invalid Coordinates';
  const extentLabel =
    result.parcel.extentM2 !== null
      ? `${result.parcel.extentM2.toLocaleString()} m2`
      : 'Not specified';

  engine.drawKeyValuePanel({
    title: `PARCEL: ERF ${result.parcel.erfNumber} - ${result.parcel.suburb.toUpperCase()}`,
    titleColor: textDark,
    titleSize: 10.5,
    backgroundColor: surfaceLight,
    borderColor: dividerColor,
    defaultLabelColor: textDark,
    defaultValueColor: textMuted,
    paddingX: 12,
    paddingY: 8,
    bottomGap: 14,
    leftItems: [
      {
        label: 'PARCEL ID / EXTENT',
        value: `${result.parcel.parcelId}   |   Extent: ${extentLabel}   |   Source: ${result.parcel.parcelProvenance}`,
        size: 7.5,
      },
      {
        label: 'CENTROID & ROUTE',
        value: `${coordsLabel}   |   ${result.processRouteLabel}`,
        valueBold: true,
        valueColor: primaryDark,
        size: 7.5,
      },
      {
        label: 'PROJECT / DOSSIER',
        value: `Project: ${options.projectId || 'Unlinked'}   |   Dossier: ${options.dossierId || 'Unsaved'}`,
        size: 7,
      },
    ],
  });

  // 3. Five-Theme Sensitivity Verdicts
  engine.drawSectionHeading({
    text: '1. FIVE-THEME ENVIRONMENTAL SENSITIVITY VERDICTS',
    color: primaryDark,
    dividerColor,
    size: 9.5,
    keepWithNextHeight: 32,
    bottomGap: 8,
  });

  engine.drawKeyValueRows({
    rows: result.themeList.map((theme) => {
      const distStr =
        theme.nearestDistanceMeters !== null ? `${theme.nearestDistanceMeters} m` : 'N/A';
      return {
        label: `${theme.label} (${theme.verdict})`,
        value: `Sensitivity: ${theme.sensitivityRating} | Distance: ${distStr}. ${theme.summary} [Source: ${theme.provenance.datasetTitle} - ${theme.provenance.sourcePortal}]`,
      };
    }),
    labelColor: textDark,
    valueColor: textMuted,
    labelColumnWidth: 165,
    size: 7.5,
    lineHeight: 10.5,
    bottomGap: 10,
  });

  // 4. NEMA Process Route & Triggered Listing Notice Activities
  engine.drawSectionHeading({
    text: '2. NEMA LISTING NOTICE 1, 2 & 3 TRIGGERS AND PROCESS ROUTE',
    color: primaryDark,
    dividerColor,
    size: 9.5,
    keepWithNextHeight: 32,
    bottomGap: 8,
  });

  engine.drawKeyValueRows({
    rows: [
      {
        label: 'Recommended Process Route',
        value: `${result.processRouteLabel} (${result.processRoute})`,
      },
      {
        label: 'Routing Rationale',
        value: result.processRouteRationale,
      },
    ],
    labelColor: textDark,
    valueColor: textMuted,
    labelColumnWidth: 165,
    size: 7.5,
    lineHeight: 10.5,
    bottomGap: 8,
  });

  if (result.triggeredActivities.length === 0) {
    engine.drawParagraphs({
      text: 'No Listing Notice 1, 2, or 3 numerical thresholds exceeded from current checklist inputs. Pre-Application Consultation and site verification remain mandatory.',
      size: 7.5,
      lineHeight: 10.5,
      color: textMuted,
      indentX: 6,
      bottomGap: 10,
    });
  } else {
    engine.drawKeyValueRows({
      rows: result.triggeredActivities.map((act) => ({
        label: `[${act.listingNotice}] ${act.activityNumber}`,
        value: `${act.title} (${act.governmentNotice}). Trigger: ${act.triggerReason}`,
      })),
      labelColor: textDark,
      valueColor: textMuted,
      labelColumnWidth: 165,
      size: 7.5,
      lineHeight: 10.5,
      bottomGap: 10,
    });
  }

  // 5. Required Specialist Studies
  engine.drawSectionHeading({
    text: '3. REQUIRED SPECIALIST STUDIES',
    color: primaryDark,
    dividerColor,
    size: 9.5,
    keepWithNextHeight: 28,
    bottomGap: 8,
  });

  engine.drawKeyValueRows({
    rows: result.specialistStudies.map((study) => ({
      label: `[${study.priority.toUpperCase()}] ${study.discipline}`,
      value: study.scopeSummary,
    })),
    labelColor: textDark,
    valueColor: textMuted,
    labelColumnWidth: 165,
    size: 7.5,
    lineHeight: 10.5,
    bottomGap: 10,
  });

  // 6. Competent Authorities
  engine.drawSectionHeading({
    text: '4. COMPETENT & COMMENTING AUTHORITIES',
    color: primaryDark,
    dividerColor,
    size: 9.5,
    keepWithNextHeight: 28,
    bottomGap: 8,
  });

  engine.drawKeyValueRows({
    rows: result.competentAuthorities.map((ca) => ({
      label: `${ca.name} (${ca.role})`,
      value: `${ca.statute}. ${ca.reason}`,
    })),
    labelColor: textDark,
    valueColor: textMuted,
    labelColumnWidth: 165,
    size: 7.5,
    lineHeight: 10.5,
    bottomGap: 10,
  });

  // 7. Commercial Clearance & Statutory Safe-Harbor Notice
  engine.drawSectionHeading({
    text: '5. DATASET PROVENANCE, CLEARANCE GATE & STATUTORY SAFE HARBOR',
    color: primaryDark,
    dividerColor,
    size: 9.5,
    keepWithNextHeight: 40,
    bottomGap: 8,
  });

  engine.drawAlertBanner({
    title: `COMMERCIAL CLEARANCE GATE: ${result.commercialClearanceGate.status}`,
    body: result.commercialClearanceGate.notice,
    backgroundColor: alertAmberBg,
    borderColor: alertAmberBorder,
    titleColor: alertAmberText,
    bodyColor: textDark,
    bodySize: 7,
    paddingX: 8,
    paddingY: 7,
    bottomGap: 8,
  });

  engine.drawAlertBanner({
    title: 'MANDATORY STATUTORY SAFE-HARBOR DISCLAIMER',
    body: result.statutoryDisclaimer,
    backgroundColor: surfaceLight,
    borderColor: dividerColor,
    titleColor: primaryDark,
    bodyColor: textDark,
    bodySize: 7,
    paddingX: 8,
    paddingY: 7,
    bottomGap: 8,
  });

  if (resolvedBranding.customDisclaimer) {
    engine.drawCustomDisclaimer(resolvedBranding.customDisclaimer, {
      backgroundColor: surfaceLight,
      borderColor: dividerColor,
      textColor: textMuted,
    });
  }

  engine.finalizeFooters({
    dividerColor,
    noticeText:
      'STATUTORY NOTICE: Non-authoritative environmental pre-screening brief. Formal determination requires DFFE Screening Tool & registered EAP verification.',
    noticeColor: textMuted,
    verificationText: `PARCEL: Erf ${result.parcel.erfNumber}  |  PROVENANCE: ${result.parcel.parcelProvenance}  |  ROUTE: ${result.processRoute}`,
    verificationColor: primaryDark,
    pageNumberColor: textMuted,
    noticeSize: 6.3,
    verificationSize: 6.3,
  });

  const safeErf = result.parcel.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_') || 'parcel';
  const filename = buildBrandedFilename(
    resolvedBranding,
    `nema-scoping-pack-erf-${safeErf}.pdf`
  );
  const bytes = await pdfDoc.save();
  return { bytes, filename };
}
