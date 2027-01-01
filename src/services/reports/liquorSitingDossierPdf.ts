/**
 * ============================================================
 * FILE: src/services/reports/liquorSitingDossierPdf.ts
 * PURPOSE:
 *   Browser- and Node-safe vector A4 PDF builder for Western Cape Liquor Act
 *   (WCLA) Public-Interest Siting Dossiers built on PdfDocumentEngine and
 *   resolvePdfBranding.
 *
 * RESPONSIBILITIES:
 *   - Render deterministic parcel identity, DMS 2015 zoning verdict, WCLA
 *     Section 34(1)(e) / Section 36(1)(b) / Section 59(1) screening,
 *     500m sensitive-site proximity table, per-layer attestation status,
 *     CoCT 2013 Liquor Trading By-law category and Section 6 flags,
 *     cryptographic seal short-code / SHA-256 digest, and statutory disclaimer
 *   - Delegate all layout, WinAnsi sanitization, wrapped key-value rows,
 *     orphan-guarded section headings, alert banners, and Page X of Y footers
 *     exclusively to PdfDocumentEngine
 *   - Resolve Enterprise white-label branding and WCAG AA contrast-safe banner
 *     tokens via resolvePdfBranding (defaulting to canonical CapeWise branding)
 *   - Dynamically import pdf-lib and remain strictly free of node:crypto so it
 *     can be lazy-loaded in browser bundles without violating qa:lazy-chunks
 *
 * ARCHITECTURE ROLE:
 *   Shared PDF renderer consumed by liquorSitingDossierSeal.ts (server/Node)
 *   and LiquorSitingWorkbench.tsx (lazy-loaded client download).
 *
 * KEY ELEMENTS:
 *   - LiquorSitingDossierPdfInput
 *   - buildLiquorSitingDossierPdf()
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamically imported inside buildLiquorSitingDossierPdf)
 *   - ../pdf/pdfDocumentEngine (PdfDocumentEngine, A4_PAGE_WIDTH, A4_PAGE_HEIGHT, sanitizePdfText)
 *   - ../branding/pdfBrandingAdapter (resolvePdfBranding, embedBrandingLogoInPdf)
 *   - ../permitwise/LiquorComplianceService (LiquorComplianceResult, LIQUOR_STATUTORY_DISCLAIMER)
 *   - ../permitwise/LiquorSensitiveSiteScreener (LiquorSensitiveScreeningResult)
 *
 * DATA FLOW:
 *   Input:  LiquorSitingDossierPdfInput
 *   Output: Uint8Array of valid A4 PDF bytes
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for Western Cape liquor licensing siting workbench.
 *   - 2027-01-01: Migrated onto PdfDocumentEngine and resolvePdfBranding for
 *     wrapped key-value labels, orphan-guarded headings, Page X of Y footers,
 *     Enterprise white-labeling, and draw-record layout telemetry.
 * ============================================================
 */

import {
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
  sanitizePdfText,
  type KeyValueRowItem,
  type PdfDrawRecord,
} from '../pdf/pdfDocumentEngine';
import {
  embedBrandingLogoInPdf,
  resolvePdfBranding,
} from '../branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '../branding/types';
import {
  LIQUOR_STATUTORY_DISCLAIMER,
  type LiquorComplianceResult,
} from '../permitwise/LiquorComplianceService';
import type { LiquorSensitiveScreeningResult } from '../permitwise/LiquorSensitiveSiteScreener';

export interface LiquorSitingDossierPdfInput {
  parcelId: string;
  erfNumber: string;
  allotmentArea: string;
  zoningCode: string;
  coordinates: readonly [number, number]; // EPSG:4326 [lng, lat]
  compliance: LiquorComplianceResult;
  sensitiveScreening: LiquorSensitiveScreeningResult | null;
  generatedAt?: string;
  sealShortCode?: string;
  sealDigestHex?: string;
  /** Optional tenant white-label branding configuration (defaults to canonical CapeWise). */
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  /** Optional layout telemetry callback receiving all PdfDocumentEngine draw records. */
  onDrawRecords?: (records: readonly PdfDrawRecord[]) => void;
}

const MARGIN_X = 44;
const RESERVED_FOOTER_HEIGHT = 60;
const CONTINUATION_TOP_MARGIN = 44;
const LABEL_COLUMN_WIDTH = 168;
const SECTION_KEEP_WITH_NEXT_HEIGHT = 48;

function resolveDeterministicDate(isoString: string): Date {
  const parsed = Date.parse(isoString);
  return Number.isNaN(parsed) ? new Date(0) : new Date(parsed);
}

/**
 * Generates an A4 vector PDF for a Western Cape Liquor Act (WCLA) public-interest
 * siting dossier via PdfDocumentEngine and resolvePdfBranding.
 */
export async function buildLiquorSitingDossierPdf(
  input: LiquorSitingDossierPdfInput,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');

  const doc = await PDFDocument.create();
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const fixedDate = resolveDeterministicDate(generatedAt);
  doc.setCreationDate(fixedDate);
  doc.setModificationDate(fixedDate);

  const resolvedBranding = resolvePdfBranding(input.branding);

  doc.setTitle(
    sanitizePdfText(
      `${resolvedBranding.displayName} WCLA Liquor Siting Dossier - Erf ${input.erfNumber}`,
    ),
  );
  doc.setAuthor(
    sanitizePdfText(
      resolvedBranding.isWhiteLabeled
        ? resolvedBranding.displayName
        : 'CapeWise Regulatory Intelligence',
    ),
  );
  doc.setSubject(
    'Western Cape Liquor Act 4 of 2008 & CoCT 2013 Liquor By-law Siting Screening',
  );
  doc.setCreator(
    sanitizePdfText(
      resolvedBranding.isWhiteLabeled
        ? `${resolvedBranding.displayName} Report Engine`
        : 'CapeWise ReportSealEngine',
    ),
  );

  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const primaryColor = rgb(
    resolvedBranding.primaryRgb.r,
    resolvedBranding.primaryRgb.g,
    resolvedBranding.primaryRgb.b,
  );
  const primaryDark = rgb(
    resolvedBranding.primaryDarkRgb.r,
    resolvedBranding.primaryDarkRgb.g,
    resolvedBranding.primaryDarkRgb.b,
  );
  const primaryDarkOnColor = rgb(
    resolvedBranding.primaryDarkOnColorRgb.r,
    resolvedBranding.primaryDarkOnColorRgb.g,
    resolvedBranding.primaryDarkOnColorRgb.b,
  );
  const primaryDarkOnColorMuted = rgb(
    resolvedBranding.primaryDarkOnColorMutedRgb.r,
    resolvedBranding.primaryDarkOnColorMutedRgb.g,
    resolvedBranding.primaryDarkOnColorMutedRgb.b,
  );

  const colorTextDark = rgb(0.11, 0.14, 0.18);
  const colorTextMuted = rgb(0.35, 0.4, 0.46);
  const colorBorder = rgb(0.84, 0.87, 0.9);
  const colorCardBg = rgb(0.96, 0.97, 0.98);
  const colorWarnBg = rgb(0.99, 0.95, 0.88);
  const colorWarnText = rgb(0.55, 0.31, 0.04);

  const engine = new PdfDocumentEngine({
    pdfDoc: doc,
    fontRegular,
    fontBold,
    rgb,
    pageWidth: A4_PAGE_WIDTH,
    pageHeight: A4_PAGE_HEIGHT,
    marginX: MARGIN_X,
    reservedFooterHeight: RESERVED_FOOTER_HEIGHT,
    continuationTopMargin: CONTINUATION_TOP_MARGIN,
  });

  const embeddedLogo = await embedBrandingLogoInPdf(doc, resolvedBranding, {
    maxWidth: 36,
    maxHeight: 36,
  });

  const headerTitle = resolvedBranding.isWhiteLabeled
    ? `${resolvedBranding.displayNameUpper} — WCLA LIQUOR SITING DOSSIER`
    : 'WESTERN CAPE LIQUOR LICENSING SITING DOSSIER';

  // Top Header Banner (WCAG AA contrast-resolved tokens from resolvePdfBranding)
  engine.drawHeaderBar({
    backgroundColor: primaryDark,
    titleColor: primaryDarkOnColor,
    subtitleColor: primaryDarkOnColorMuted,
    title: headerTitle,
    subtitle:
      'WCLA Act 4 of 2008 (Sections 34(1), 36(1)(b) & 59(1)) | CoCT DMS 2015 | CoCT 2013 Liquor By-law',
    titleSize: 13,
    subtitleSize: 8.2,
    minHeight: 72,
    bottomGap: 16,
    logo: embeddedLogo,
    accentStripColor: primaryColor,
    accentStripHeight: 3,
    metaLines: [
      {
        text: `Seal: ${input.sealShortCode || 'UNSEALED'}`,
        bold: true,
        size: 8.5,
      },
      {
        text: `Erf ${input.erfNumber}`,
        size: 7.5,
      },
      {
        text: generatedAt.slice(0, 19).replace('T', ' ') + ' UTC',
        size: 7.2,
      },
    ],
  });

  const drawSection = (title: string): void => {
    engine.drawSectionHeading({
      text: title,
      color: colorTextDark,
      dividerColor: primaryColor,
      size: 10.5,
      keepWithNextHeight: SECTION_KEEP_WITH_NEXT_HEIGHT,
      bottomGap: 8,
    });
  };

  const drawRows = (rows: KeyValueRowItem[], bottomGap = 8): void => {
    if (rows.length === 0) return;
    engine.drawKeyValueRows({
      rows,
      labelColor: colorTextMuted,
      valueColor: colorTextDark,
      labelColumnWidth: LABEL_COLUMN_WIDTH,
      size: 8.5,
      lineHeight: 11.5,
      bottomGap,
    });
  };

  // Section 1: Parcel & Application Summary
  drawSection('1. Parcel Identity & Proposed Liquor Licence');
  drawRows([
    {
      label: 'Parcel / Erf Number',
      value: `Erf ${input.erfNumber} (${input.parcelId})`,
    },
    {
      label: 'Allotment / Suburb',
      value: input.allotmentArea,
    },
    {
      label: 'Coordinates (EPSG:4326)',
      value: `${input.coordinates[0].toFixed(6)}, ${input.coordinates[1].toFixed(6)} [lng, lat]`,
    },
    {
      label: 'Base Zoning',
      value: input.compliance.normalizedZoneCode
        ? `${input.compliance.normalizedZoneCode} — ${input.compliance.zoneName}`
        : `${input.zoningCode || 'Unavailable'} (Unverified / Fail-Closed)`,
    },
    {
      label: 'Licence Category',
      value: `${input.compliance.licenceType === 'off_consumption' ? 'Off-Consumption' : 'On-Consumption'} (${input.compliance.mappedStatutoryUseName})`,
    },
  ]);

  // Section 2: DMS 2015 Zoning Rights & WCLA Section 36(1)(b) Prerequisites
  drawSection('2. CoCT DMS 2015 Zoning & WCLA Section 36(1)(b) Prerequisites');
  drawRows([
    {
      label: 'DMS 2015 Verdict',
      value: input.compliance.status.replace(/_/g, ' '),
    },
    {
      label: 'DMS Item Citation',
      value: input.compliance.dmsItemReference,
    },
    {
      label: 'WCLA Section 36(1)(b) Citation',
      value: input.compliance.wclaSection36.statutoryCitation,
    },
    {
      label: 'WCLA Section 36(1)(b) Requirement',
      value: input.compliance.wclaSection36.requiredDocument,
    },
    {
      label: 'Planning Application',
      value:
        input.compliance.wclaSection36.municipalApplicationType ||
        'None required (Primary Right)',
    },
    {
      label: 'Assessment Summary',
      value: input.compliance.wclaSection36.summary,
    },
  ]);

  // Section 3: CoCT 2013 Liquor By-law Trading Hours (WCLA Section 59(1))
  drawSection('3. CoCT 2013 Liquor By-law Trading Hours (WCLA Section 59(1))');
  const th = input.compliance.tradingHours;
  const tradingRows: KeyValueRowItem[] = [
    {
      label: 'Municipal By-law Category',
      value: th.categoryLabel,
    },
    {
      label: 'Standard Trading Days',
      value: th.standardTradingDays,
    },
    {
      label: 'Standard Trading Hours',
      value: `${th.standardOpeningTime} - ${th.standardClosingTime}`,
    },
    {
      label: 'Section 6 Extended Hours',
      value: th.extendedHoursEligible
        ? `Eligible up to ${th.maxExtendedClosingTime}${th.section6ExtendedHoursRequired ? ' (APPLICATION REQUIRED FOR PROPOSED WINDOW)' : ''}`
        : 'Not eligible beyond standard ceiling',
    },
    {
      label: 'Sunday Trading',
      value: th.sundayHoursWindow || 'Not permitted by default',
    },
    ...th.flags.map((flag) => ({
      label: 'Trading-Hours Flag',
      value: flag,
    })),
  ];
  drawRows(tradingRows);

  // Section 4: 500m Sensitive-Site Spatial Screening (WCLA Section 34(1)(e) & 2011 Regulations)
  drawSection('4. 500m Sensitive-Site Spatial Screening (WCLA Section 34(1)(e))');

  if (!input.sensitiveScreening) {
    drawRows([
      {
        label: 'Screening Status',
        value:
          'UNVERIFIED — Spatial buffer screening was not executed prior to export. Manual DLO confirmation required.',
      },
    ]);
  } else {
    const ss = input.sensitiveScreening;
    drawRows(
      [
        {
          label: 'Buffer Completeness',
          value: ss.completenessStatus,
        },
      ],
      ss.clearApprovalBlocked && ss.blockedReason ? 4 : 4,
    );

    if (ss.clearApprovalBlocked && ss.blockedReason) {
      engine.drawAlertBanner({
        title: 'CLEAR APPROVAL BLOCKED — INCOMPLETE SPATIAL ATTESTATION',
        body: ss.blockedReason,
        backgroundColor: colorWarnBg,
        borderColor: colorWarnText,
        titleColor: colorWarnText,
        bodyColor: colorWarnText,
        titleSize: 8.2,
        bodySize: 8.2,
        paddingX: 10,
        paddingY: 7,
        bottomGap: 8,
      });
    }

    const screeningRows: KeyValueRowItem[] = [];

    if (ss.wardBoundary) {
      screeningRows.push({
        label: 'Ward & Subcouncil Notice',
        value: `Ward ${ss.wardBoundary.wardNumber || 'Unresolved'} | Subcouncil: ${ss.wardBoundary.subcouncil || 'Unresolved'} | Suburb: ${ss.wardBoundary.suburbName || input.allotmentArea}`,
      });
    } else {
      screeningRows.push({
        label: 'Ward & Subcouncil Notice',
        value:
          'Unverified — Confirm municipal ward boundary manually before serving WCLA notices.',
      });
    }

    // Per-layer Attestations
    const layerEntries = [
      ss.layers.schools,
      ss.layers.health,
      ss.layers.suburbWards,
      ss.layers.overpassSensitiveSites,
    ];
    for (const layer of layerEntries) {
      screeningRows.push({
        label: `Layer: ${layer.layer}`,
        value: `${layer.status} (${layer.provenance})${layer.reason ? ` — ${layer.reason}` : ''}`,
      });
    }

    // Proximity summary & list (top 15 within radius)
    screeningRows.push({
      label: `Sites Within ${ss.radiusMeters}m`,
      value: `Total: ${ss.summaryCounts.total} (Schools: ${ss.summaryCounts.schools}, Health: ${ss.summaryCounts.healthFacilities}, Worship: ${ss.summaryCounts.placesOfWorship}, Aged Care: ${ss.summaryCounts.agedCare}, Rehab: ${ss.summaryCounts.rehabilitationCentres})`,
    });

    const topSites = ss.sites.slice(0, 15);
    for (const site of topSites) {
      screeningRows.push({
        label: `${site.distanceMeters}m — ${site.categoryLabel}`,
        value: `${site.name} (${site.wclaClause}) [${site.sourceLayer}]`,
      });
    }

    drawRows(screeningRows);
  }

  // Section 5: Cryptographic Seal & Statutory Disclaimer
  drawSection('5. Cryptographic Seal & Statutory Disclaimer');
  drawRows(
    [
      {
        label: 'Seal Short-Code',
        value: input.sealShortCode || 'UNSEALED',
      },
      {
        label: 'Payload SHA-256 Digest',
        value: input.sealDigestHex || 'PENDING',
      },
    ],
    6,
  );

  engine.drawAlertBanner({
    title: 'STATUTORY DISCLAIMER',
    body: input.compliance.statutoryDisclaimer || LIQUOR_STATUTORY_DISCLAIMER,
    backgroundColor: colorCardBg,
    borderColor: colorBorder,
    titleColor: colorTextDark,
    bodyColor: colorTextMuted,
    titleSize: 7.8,
    bodySize: 7.8,
    paddingX: 10,
    paddingY: 7,
    bottomGap: 8,
  });

  // Standardized footers across all pages with Page X of Y numbering
  engine.finalizeFooters({
    dividerColor: colorBorder,
    noticeText: `${resolvedBranding.displayName} WCLA Public-Interest Siting Dossier — Indicative Statutory Intelligence`,
    noticeColor: colorTextMuted,
    verificationText: `Seal: ${input.sealShortCode || 'PENDING'}${input.sealDigestHex ? ` | SHA-256: ${input.sealDigestHex.slice(0, 16).toUpperCase()}` : ''}`,
    verificationColor: colorTextDark,
    pageNumberColor: colorTextMuted,
    customDisclaimer: resolvedBranding.customDisclaimer,
    disclaimerColor: colorTextMuted,
    disclaimerSize: 6.5,
    disclaimerMaxLines: 3,
  });

  input.onDrawRecords?.(engine.getDrawRecords());
  return doc.save();
}
