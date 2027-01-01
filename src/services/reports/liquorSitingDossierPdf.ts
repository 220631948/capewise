/**
 * ============================================================
 * FILE: src/services/reports/liquorSitingDossierPdf.ts
 * PURPOSE:
 *   Browser- and Node-safe vector A4 PDF builder for Western Cape Liquor Act
 *   (WCLA) Public-Interest Siting Dossiers using pdf-lib.
 *
 * RESPONSIBILITIES:
 *   - Render deterministic parcel identity, DMS 2015 zoning verdict, WCLA
 *     Section 34(1)(e) / Section 36(1)(b) / Section 59(1) screening,
 *     500m sensitive-site proximity table, per-layer attestation status,
 *     CoCT 2013 Liquor Trading By-law category and Section 6 flags,
 *     cryptographic seal short-code / SHA-256 digest, and statutory disclaimer
 *   - Sanitize and wrap all text via pdfTextLayout helpers to prevent
 *     WinAnsi encoding failures or page-overflow clipping
 *   - Remain strictly free of node:crypto so it can be lazy-loaded in browser UI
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
 *   - pdf-lib (PDFDocument, StandardFonts, rgb)
 *   - ../pdf/pdfTextLayout (sanitizePdfText, wrapTextLines)
 *   - ../permitwise/LiquorComplianceService (LiquorComplianceResult, LIQUOR_STATUTORY_DISCLAIMER)
 *   - ../permitwise/LiquorSensitiveSiteScreener (LiquorSensitiveScreeningResult)
 *
 * DATA FLOW:
 *   Input:  LiquorSitingDossierPdfInput
 *   Output: Uint8Array of valid A4 PDF bytes
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for Western Cape liquor licensing siting workbench.
 * ============================================================
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { sanitizePdfText, wrapTextLines } from '../pdf/pdfTextLayout';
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
}

const PAGE_WIDTH = 595.28; // A4 pt
const PAGE_HEIGHT = 841.89; // A4 pt
const MARGIN_X = 44;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const BOTTOM_GUARD_Y = 58;

const COLOR_HEADER_BG = rgb(0.055, 0.24, 0.38);
const COLOR_ACCENT = rgb(0.055, 0.596, 0.851);
const COLOR_TEXT_DARK = rgb(0.11, 0.14, 0.18);
const COLOR_TEXT_MUTED = rgb(0.35, 0.4, 0.46);
const COLOR_BORDER = rgb(0.84, 0.87, 0.9);
const COLOR_CARD_BG = rgb(0.96, 0.97, 0.98);
const COLOR_WARN_BG = rgb(0.99, 0.95, 0.88);
const COLOR_WARN_TEXT = rgb(0.55, 0.31, 0.04);
const COLOR_WHITE = rgb(1, 1, 1);

interface CursorState {
  doc: PDFDocument;
  page: PDFPage;
  y: number;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  pageNumber: number;
}

const VALID_SEAL_SHORT_CODE_RE = /^CW-[0-9A-F]{8}$/i;

function resolveValidSealShortCode(sealShortCode?: string): string | null {
  const trimmed = sealShortCode?.trim();
  if (!trimmed || !VALID_SEAL_SHORT_CODE_RE.test(trimmed)) {
    return null;
  }
  return trimmed.toUpperCase();
}

function drawFooter(
  page: PDFPage,
  fontRegular: PDFFont,
  pageNumber: number,
  sealShortCode?: string,
): void {
  const validShortCode = resolveValidSealShortCode(sealShortCode);
  const footerText = sanitizePdfText(
    validShortCode
      ? `CapeWise WCLA Public-Interest Siting Dossier | Seal: ${validShortCode} | Verify: https://capewise.io/verify/${validShortCode} | Page ${pageNumber}`
      : `CapeWise WCLA Public-Interest Siting Dossier | UNSEALED DRAFT - NOT FOR VERIFICATION | Page ${pageNumber}`,
  );
  page.drawLine({
    start: { x: MARGIN_X, y: 42 },
    end: { x: PAGE_WIDTH - MARGIN_X, y: 42 },
    thickness: 0.6,
    color: COLOR_BORDER,
  });
  page.drawText(footerText, {
    x: MARGIN_X,
    y: 28,
    size: 8,
    font: fontRegular,
    color: COLOR_TEXT_MUTED,
  });
}

function ensureSpace(cursor: CursorState, neededHeight: number, sealShortCode?: string): void {
  if (cursor.y - neededHeight < BOTTOM_GUARD_Y) {
    drawFooter(cursor.page, cursor.fontRegular, cursor.pageNumber, sealShortCode);
    cursor.page = cursor.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    cursor.pageNumber += 1;
    cursor.y = PAGE_HEIGHT - 50;
  }
}

function drawSectionHeading(cursor: CursorState, title: string, sealShortCode?: string): void {
  ensureSpace(cursor, 28, sealShortCode);
  cursor.y -= 8;
  cursor.page.drawText(sanitizePdfText(title), {
    x: MARGIN_X,
    y: cursor.y,
    size: 11.5,
    font: cursor.fontBold,
    color: COLOR_HEADER_BG,
  });
  cursor.y -= 5;
  cursor.page.drawLine({
    start: { x: MARGIN_X, y: cursor.y },
    end: { x: PAGE_WIDTH - MARGIN_X, y: cursor.y },
    thickness: 1,
    color: COLOR_ACCENT,
  });
  cursor.y -= 14;
}

function drawKeyValueRow(
  cursor: CursorState,
  label: string,
  value: string,
  sealShortCode?: string,
): void {
  const safeLabel = sanitizePdfText(label);
  const lines = wrapTextLines(sanitizePdfText(value), cursor.fontRegular, 9.2, CONTENT_WIDTH - 155);
  const rowHeight = Math.max(14, lines.length * 12 + 4);
  ensureSpace(cursor, rowHeight, sealShortCode);

  cursor.page.drawText(safeLabel, {
    x: MARGIN_X,
    y: cursor.y,
    size: 9.2,
    font: cursor.fontBold,
    color: COLOR_TEXT_MUTED,
  });

  for (let i = 0; i < lines.length; i += 1) {
    cursor.page.drawText(lines[i], {
      x: MARGIN_X + 155,
      y: cursor.y - i * 12,
      size: 9.2,
      font: cursor.fontRegular,
      color: COLOR_TEXT_DARK,
    });
  }
  cursor.y -= rowHeight;
}

/**
 * Generates an A4 vector PDF for a Western Cape Liquor Act (WCLA) public-interest
 * siting dossier.
 */
export async function buildLiquorSitingDossierPdf(
  input: LiquorSitingDossierPdfInput,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const generatedAt = input.generatedAt ?? new Date().toISOString();

  doc.setTitle(sanitizePdfText(`WCLA Liquor Siting Dossier - Erf ${input.erfNumber}`));
  doc.setAuthor('CapeWise Regulatory Intelligence');
  doc.setSubject('Western Cape Liquor Act 4 of 2008 & CoCT 2013 Liquor By-law Siting Screening');
  doc.setCreator('CapeWise ReportSealEngine');

  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const firstPage = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  const cursor: CursorState = {
    doc,
    page: firstPage,
    y: PAGE_HEIGHT - 40,
    fontRegular,
    fontBold,
    pageNumber: 1,
  };

  // Top Header Banner
  const bannerHeight = 76;
  cursor.page.drawRectangle({
    x: 0,
    y: PAGE_HEIGHT - bannerHeight,
    width: PAGE_WIDTH,
    height: bannerHeight,
    color: COLOR_HEADER_BG,
  });

  cursor.page.drawText(
    sanitizePdfText('WESTERN CAPE LIQUOR LICENSING SITING DOSSIER'),
    {
      x: MARGIN_X,
      y: PAGE_HEIGHT - 30,
      size: 14,
      font: fontBold,
      color: COLOR_WHITE,
    },
  );
  cursor.page.drawText(
    sanitizePdfText(
      `WCLA Act 4 of 2008 (Sections 34(1), 36(1)(b) & 59(1)) | CoCT DMS 2015 | CoCT 2013 Liquor By-law`,
    ),
    {
      x: MARGIN_X,
      y: PAGE_HEIGHT - 48,
      size: 9,
      font: fontRegular,
      color: rgb(0.84, 0.92, 0.98),
    },
  );
  cursor.page.drawText(
    sanitizePdfText(
      `Generated: ${generatedAt}  |  Seal Code: ${input.sealShortCode || 'UNSEALED'}`,
    ),
    {
      x: MARGIN_X,
      y: PAGE_HEIGHT - 64,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.75, 0.87, 0.95),
    },
  );

  cursor.y = PAGE_HEIGHT - bannerHeight - 20;

  // Section 1: Parcel & Application Summary
  drawSectionHeading(cursor, '1. Parcel Identity & Proposed Liquor Licence', input.sealShortCode);
  drawKeyValueRow(cursor, 'Parcel / Erf Number', `Erf ${input.erfNumber} (${input.parcelId})`, input.sealShortCode);
  drawKeyValueRow(cursor, 'Allotment / Suburb', input.allotmentArea, input.sealShortCode);
  drawKeyValueRow(
    cursor,
    'Coordinates (EPSG:4326)',
    `${input.coordinates[0].toFixed(6)}, ${input.coordinates[1].toFixed(6)} [lng, lat]`,
    input.sealShortCode,
  );
  drawKeyValueRow(
    cursor,
    'Base Zoning',
    input.compliance.normalizedZoneCode
      ? `${input.compliance.normalizedZoneCode} — ${input.compliance.zoneName}`
      : `${input.zoningCode || 'Unavailable'} (Unverified / Fail-Closed)`,
    input.sealShortCode,
  );
  drawKeyValueRow(
    cursor,
    'Licence Category',
    `${input.compliance.licenceType === 'off_consumption' ? 'Off-Consumption' : 'On-Consumption'} (${input.compliance.mappedStatutoryUseName})`,
    input.sealShortCode,
  );

  // Section 2: DMS 2015 Zoning Rights & WCLA Section 36(1)(b) Prerequisites
  drawSectionHeading(cursor, '2. CoCT DMS 2015 Zoning & WCLA Section 36(1)(b) Prerequisites', input.sealShortCode);
  drawKeyValueRow(cursor, 'DMS 2015 Verdict', input.compliance.status.replace(/_/g, ' '), input.sealShortCode);
  drawKeyValueRow(cursor, 'DMS Item Citation', input.compliance.dmsItemReference, input.sealShortCode);
  drawKeyValueRow(cursor, 'WCLA Section 36(1)(b) Citation', input.compliance.wclaSection36.statutoryCitation, input.sealShortCode);
  drawKeyValueRow(cursor, 'WCLA Section 36(1)(b) Requirement', input.compliance.wclaSection36.requiredDocument, input.sealShortCode);
  drawKeyValueRow(cursor, 'Planning Application', input.compliance.wclaSection36.municipalApplicationType || 'None required (Primary Right)', input.sealShortCode);
  drawKeyValueRow(cursor, 'Assessment Summary', input.compliance.wclaSection36.summary, input.sealShortCode);

  // Section 3: CoCT 2013 Liquor By-law Trading Hours (WCLA Section 59(1))
  drawSectionHeading(cursor, '3. CoCT 2013 Liquor By-law Trading Hours (WCLA Section 59(1))', input.sealShortCode);
  const th = input.compliance.tradingHours;
  drawKeyValueRow(cursor, 'Municipal By-law Category', th.categoryLabel, input.sealShortCode);
  drawKeyValueRow(cursor, 'Standard Trading Days', th.standardTradingDays, input.sealShortCode);
  drawKeyValueRow(cursor, 'Standard Trading Hours', `${th.standardOpeningTime} - ${th.standardClosingTime}`, input.sealShortCode);
  drawKeyValueRow(
    cursor,
    'Section 6 Extended Hours',
    th.extendedHoursEligible
      ? `Eligible up to ${th.maxExtendedClosingTime}${th.section6ExtendedHoursRequired ? ' (APPLICATION REQUIRED FOR PROPOSED WINDOW)' : ''}`
      : 'Not eligible beyond standard ceiling',
    input.sealShortCode,
  );
  drawKeyValueRow(
    cursor,
    'Sunday Trading',
    th.sundayHoursWindow || 'Not permitted by default',
    input.sealShortCode,
  );
  for (const flag of th.flags) {
    drawKeyValueRow(cursor, 'Trading-Hours Flag', flag, input.sealShortCode);
  }

  // Section 4: 500m Sensitive-Site Spatial Screening (WCLA Section 34(1)(e) & 2011 Regulations)
  drawSectionHeading(cursor, '4. 500m Sensitive-Site Spatial Screening (WCLA Section 34(1)(e))', input.sealShortCode);

  if (!input.sensitiveScreening) {
    drawKeyValueRow(
      cursor,
      'Screening Status',
      'UNVERIFIED — Spatial buffer screening was not executed prior to export. Manual DLO confirmation required.',
      input.sealShortCode,
    );
  } else {
    const ss = input.sensitiveScreening;
    drawKeyValueRow(cursor, 'Buffer Completeness', ss.completenessStatus, input.sealShortCode);

    if (ss.clearApprovalBlocked && ss.blockedReason) {
      const warnLines = wrapTextLines(sanitizePdfText(ss.blockedReason), fontBold, 8.8, CONTENT_WIDTH - 20);
      const boxHeight = warnLines.length * 12 + 14;
      ensureSpace(cursor, boxHeight + 6, input.sealShortCode);
      cursor.page.drawRectangle({
        x: MARGIN_X,
        y: cursor.y - boxHeight + 10,
        width: CONTENT_WIDTH,
        height: boxHeight,
        color: COLOR_WARN_BG,
        borderColor: COLOR_WARN_TEXT,
        borderWidth: 0.7,
      });
      for (let i = 0; i < warnLines.length; i += 1) {
        cursor.page.drawText(warnLines[i], {
          x: MARGIN_X + 10,
          y: cursor.y - 4 - i * 12,
          size: 8.8,
          font: fontBold,
          color: COLOR_WARN_TEXT,
        });
      }
      cursor.y -= boxHeight + 6;
    }

    if (ss.wardBoundary) {
      drawKeyValueRow(
        cursor,
        'Ward & Subcouncil Notice',
        `Ward ${ss.wardBoundary.wardNumber || 'Unresolved'} | Subcouncil: ${ss.wardBoundary.subcouncil || 'Unresolved'} | Suburb: ${ss.wardBoundary.suburbName || input.allotmentArea}`,
        input.sealShortCode,
      );
    } else {
      drawKeyValueRow(
        cursor,
        'Ward & Subcouncil Notice',
        'Unverified — Confirm municipal ward boundary manually before serving WCLA notices.',
        input.sealShortCode,
      );
    }

    // Per-layer Attestations
    const layerEntries = [
      ss.layers.schools,
      ss.layers.health,
      ss.layers.suburbWards,
      ss.layers.overpassSensitiveSites,
    ];
    for (const layer of layerEntries) {
      drawKeyValueRow(
        cursor,
        `Layer: ${layer.layer}`,
        `${layer.status} (${layer.provenance})${layer.reason ? ` — ${layer.reason}` : ''}`,
        input.sealShortCode,
      );
    }

    // Proximity list (top 15 within 500m)
    drawKeyValueRow(
      cursor,
      `Sites Within ${ss.radiusMeters}m`,
      `Total: ${ss.summaryCounts.total} (Schools: ${ss.summaryCounts.schools}, Health: ${ss.summaryCounts.healthFacilities}, Worship: ${ss.summaryCounts.placesOfWorship}, Aged Care: ${ss.summaryCounts.agedCare}, Rehab: ${ss.summaryCounts.rehabilitationCentres})`,
      input.sealShortCode,
    );

    const topSites = ss.sites.slice(0, 15);
    for (const site of topSites) {
      drawKeyValueRow(
        cursor,
        `${site.distanceMeters}m — ${site.categoryLabel}`,
        `${site.name} (${site.wclaClause}) [${site.sourceLayer}]`,
        input.sealShortCode,
      );
    }
  }

  // Section 5: Cryptographic Seal & Statutory Disclaimer
  const validShortCode = resolveValidSealShortCode(input.sealShortCode);
  const hasValidDigest = Boolean(input.sealDigestHex && /^[0-9a-f]{64}$/i.test(input.sealDigestHex.trim()));
  drawSectionHeading(cursor, '5. Cryptographic Seal & Statutory Disclaimer', input.sealShortCode);
  if (validShortCode && hasValidDigest) {
    drawKeyValueRow(cursor, 'Seal Short-Code', validShortCode, input.sealShortCode);
    drawKeyValueRow(cursor, 'Verification URL', `https://capewise.io/verify/${validShortCode}`, input.sealShortCode);
    drawKeyValueRow(cursor, 'Payload SHA-256 Digest', input.sealDigestHex!.trim(), input.sealShortCode);
  } else {
    drawKeyValueRow(
      cursor,
      'Seal Status',
      'UNSEALED DRAFT - NOT REGISTERED FOR PUBLIC VERIFICATION',
      undefined,
    );
    drawKeyValueRow(
      cursor,
      'Payload SHA-256 Digest',
      'UNSEALED DRAFT (Server sealing required for cryptographic registration)',
      undefined,
    );
  }

  const disclaimerLines = wrapTextLines(
    sanitizePdfText(input.compliance.statutoryDisclaimer || LIQUOR_STATUTORY_DISCLAIMER),
    fontRegular,
    8.5,
    CONTENT_WIDTH - 20,
  );
  const discBoxHeight = disclaimerLines.length * 11.5 + 16;
  ensureSpace(cursor, discBoxHeight + 8, input.sealShortCode);
  cursor.page.drawRectangle({
    x: MARGIN_X,
    y: cursor.y - discBoxHeight + 10,
    width: CONTENT_WIDTH,
    height: discBoxHeight,
    color: COLOR_CARD_BG,
    borderColor: COLOR_BORDER,
    borderWidth: 0.7,
  });
  for (let i = 0; i < disclaimerLines.length; i += 1) {
    cursor.page.drawText(disclaimerLines[i], {
      x: MARGIN_X + 10,
      y: cursor.y - 4 - i * 11.5,
      size: 8.5,
      font: fontRegular,
      color: COLOR_TEXT_MUTED,
    });
  }
  cursor.y -= discBoxHeight + 8;

  drawFooter(cursor.page, cursor.fontRegular, cursor.pageNumber, input.sealShortCode);
  return doc.save();
}
