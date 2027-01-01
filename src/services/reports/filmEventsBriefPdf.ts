/**
 * ============================================================
 * FILE: src/services/reports/filmEventsBriefPdf.ts
 * PURPOSE:
 *   Browser- and Node-safe vector A4 PDF builder for Cape Town Film & Events
 *   Location Permit Scouting Briefs using pdf-lib.
 *
 * RESPONSIBILITIES:
 *   - Render deterministic location/parcel identity, shoot/event scale preset,
 *     indicative permit tier, fail-closed coverage verdict, primary-source
 *     by-law checklist with lead times, spatial overlay & proximity summary,
 *     live Open-Meteo weather snapshot (with mandatory attribution), golden-hour
 *     and blue-hour solar lighting schedule, cryptographic seal short-code /
 *     SHA-256 digest verification link, and indicative advisory disclaimer
 *   - Sanitize and wrap all text via pdfTextLayout helpers to prevent WinAnsi
 *     encoding failures or page-overflow clipping
 *   - Remain strictly free of node:crypto so it can be lazy-loaded in browser UI
 *
 * ARCHITECTURE ROLE:
 *   Shared PDF renderer consumed by filmEventsBriefSeal.ts (server/Node) and
 *   FilmEventsScreenerPage.tsx (lazy-loaded client download).
 *
 * KEY ELEMENTS:
 *   - FilmEventsBriefPdfInput
 *   - buildFilmEventsBriefPdf()
 *
 * DEPENDENCIES:
 *   - pdf-lib (PDFDocument, StandardFonts, rgb)
 *   - ../pdf/pdfTextLayout (sanitizePdfText, wrapTextLines)
 *   - ../permitwise/filmEventsComplianceScreener (FilmEventsComplianceResult, FILM_EVENTS_STATUTORY_DISCLAIMER)
 *   - ../infrastructure/filmEventsProximityService (FilmEventsScreeningResult, OPEN_METEO_ATTRIBUTION)
 *   - ../../utils/solarPosition (DailySolarSchedule)
 *
 * DATA FLOW:
 *   Input:  FilmEventsBriefPdfInput
 *   Output: Uint8Array of valid A4 PDF bytes
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for /film-events-screener sealed PDF export.
 * ============================================================
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { sanitizePdfText, wrapTextLines } from '../pdf/pdfTextLayout';
import {
  FILM_EVENTS_STATUTORY_DISCLAIMER,
  type FilmEventsComplianceResult,
} from '../permitwise/filmEventsComplianceScreener';
import {
  OPEN_METEO_ATTRIBUTION,
  type FilmEventsScreeningResult,
} from '../infrastructure/filmEventsProximityService';
import type { DailySolarSchedule } from '../../utils/solarPosition';

export interface FilmEventsBriefPdfInput {
  parcelId: string;
  erfNumber: string;
  allotmentArea: string;
  zoningCode: string;
  coordinates: readonly [number, number]; // EPSG:4326 [lng, lat]
  shootDateIso: string;
  compliance: FilmEventsComplianceResult;
  screening: FilmEventsScreeningResult | null;
  solar: DailySolarSchedule | null;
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

function drawFooter(
  page: PDFPage,
  fontRegular: PDFFont,
  pageNumber: number,
  sealShortCode?: string,
): void {
  const footerText = sanitizePdfText(
    `CapeWise Film & Events Location Scouting Brief | Seal: ${sealShortCode || 'PENDING'} | Verify: /verify/${sealShortCode || ''} | Page ${pageNumber}`,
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
  const lines = wrapTextLines(sanitizePdfText(value), cursor.fontRegular, 9.2, CONTENT_WIDTH - 160);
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
      x: MARGIN_X + 160,
      y: cursor.y - i * 12,
      size: 9.2,
      font: cursor.fontRegular,
      color: COLOR_TEXT_DARK,
    });
  }

  cursor.y -= rowHeight;
}

function drawWrappedParagraph(
  cursor: CursorState,
  text: string,
  options?: { font?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; indentX?: number },
  sealShortCode?: string,
): void {
  const font = options?.font ?? cursor.fontRegular;
  const size = options?.size ?? 9;
  const color = options?.color ?? COLOR_TEXT_DARK;
  const indentX = options?.indentX ?? 0;
  const lines = wrapTextLines(sanitizePdfText(text), font, size, CONTENT_WIDTH - indentX);
  const lineHeight = size + 3;
  ensureSpace(cursor, lines.length * lineHeight + 4, sealShortCode);
  for (const line of lines) {
    cursor.page.drawText(line, {
      x: MARGIN_X + indentX,
      y: cursor.y,
      size,
      font,
      color,
    });
    cursor.y -= lineHeight;
  }
  cursor.y -= 3;
}

/**
 * Builds a WinAnsi-safe, A4 vector PDF scouting brief for a Cape Town film
 * shoot or municipal event location.
 */
export async function buildFilmEventsBriefPdf(
  input: FilmEventsBriefPdfInput,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  const cursor: CursorState = {
    doc,
    page,
    y: PAGE_HEIGHT - 108,
    fontRegular,
    fontBold,
    pageNumber: 1,
  };

  // Top Header Banner
  page.drawRectangle({
    x: 0,
    y: PAGE_HEIGHT - 92,
    width: PAGE_WIDTH,
    height: 92,
    color: COLOR_HEADER_BG,
  });

  page.drawText(sanitizePdfText('CAPEWISE FILM & EVENTS PERMIT SCOUTING BRIEF'), {
    x: MARGIN_X,
    y: PAGE_HEIGHT - 38,
    size: 15,
    font: fontBold,
    color: COLOR_WHITE,
  });
  page.drawText(
    sanitizePdfText(
      `Indicative Municipal By-Law, Spatial Proximity, Weather & Solar Brief | Generated ${generatedAt.slice(0, 19).replace('T', ' ')} UTC`,
    ),
    {
      x: MARGIN_X,
      y: PAGE_HEIGHT - 56,
      size: 8.8,
      font: fontRegular,
      color: COLOR_WHITE,
    },
  );
  page.drawText(
    sanitizePdfText(
      `Seal Short-Code: ${input.sealShortCode || 'UNSEALED PREVIEW'}   |   Report Type: film_events_scouting_brief`,
    ),
    {
      x: MARGIN_X,
      y: PAGE_HEIGHT - 74,
      size: 8.8,
      font: fontBold,
      color: COLOR_WHITE,
    },
  );

  // 1. Location & Permit Classification Summary
  drawSectionHeading(cursor, '1. Location Identity & Indicative Permit Tier', input.sealShortCode);
  drawKeyValueRow(cursor, 'Erf / Location Ref:', `${input.erfNumber || 'Coordinate Screen'} (${input.allotmentArea || 'Cape Town Metro'})`, input.sealShortCode);
  drawKeyValueRow(
    cursor,
    'Coordinates (EPSG:4326):',
    `[${input.coordinates[0].toFixed(5)}, ${input.coordinates[1].toFixed(5)}]`,
    input.sealShortCode,
  );
  drawKeyValueRow(cursor, 'Zoning (if resolved):', input.zoningCode || 'Not resolved', input.sealShortCode);
  drawKeyValueRow(cursor, 'Shoot / Event Date:', input.shootDateIso, input.sealShortCode);
  drawKeyValueRow(
    cursor,
    'Mode & Scale Preset:',
    `${input.compliance.mode === 'film' ? 'Film Production' : 'Municipal Event'} - ${input.compliance.tierLabel}`,
    input.sealShortCode,
  );
  drawKeyValueRow(cursor, 'Primary Authority:', input.compliance.authorityOffice, input.sealShortCode);
  drawKeyValueRow(
    cursor,
    'Overall Screening Status:',
    `${input.compliance.overallStatus} (${input.compliance.overallStatusLabel})`,
    input.sealShortCode,
  );
  drawKeyValueRow(
    cursor,
    'Minimum Lead Time:',
    `${input.compliance.minimumLeadTimeWorkingDays} working days (${input.compliance.estimatedReviewWindowLabel})`,
    input.sealShortCode,
  );

  drawWrappedParagraph(
    cursor,
    input.compliance.overallStatusSummary,
    { size: 9, color: COLOR_TEXT_DARK },
    input.sealShortCode,
  );

  // Fail-closed UNKNOWN_COVERAGE callout if applicable
  if (input.compliance.hasUnknownCoverage) {
    const warnLines = wrapTextLines(
      sanitizePdfText(
        `COVERAGE WARNING (UNKNOWN_COVERAGE): ${input.compliance.unknownCoverageLayers.join(', ') || 'One or more upstream layers could not be verified'}. Manual verification with the City of Cape Town is required before confirming site clearance.`,
      ),
      fontBold,
      8.8,
      CONTENT_WIDTH - 20,
    );
    const boxHeight = warnLines.length * 12 + 14;
    ensureSpace(cursor, boxHeight + 8, input.sealShortCode);
    cursor.page.drawRectangle({
      x: MARGIN_X,
      y: cursor.y - boxHeight + 10,
      width: CONTENT_WIDTH,
      height: boxHeight,
      color: COLOR_WARN_BG,
      borderColor: COLOR_WARN_TEXT,
      borderWidth: 0.8,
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

  // 2. Cited By-Law Checklist & Lead Times
  drawSectionHeading(cursor, '2. Required Permit Checklist & Statutory Citations', input.sealShortCode);
  for (const item of input.compliance.checklist) {
    const headerLine = `${item.required ? '[REQUIRED]' : '[VERIFY]'} ${item.title} (${item.leadTimeWorkingDays} working days)`;
    drawWrappedParagraph(cursor, headerLine, { font: fontBold, size: 9.2, color: COLOR_TEXT_DARK }, input.sealShortCode);
    drawWrappedParagraph(
      cursor,
      `Authority: ${item.authority} | Citation: ${item.citationText}`,
      { size: 8.4, color: COLOR_TEXT_MUTED, indentX: 10 },
      input.sealShortCode,
    );
    drawWrappedParagraph(
      cursor,
      item.reason,
      { size: 8.6, color: COLOR_TEXT_DARK, indentX: 10 },
      input.sealShortCode,
    );
  }

  // 3. Spatial Overlays, Parks, Parking, Transit & Emergency Proximity
  drawSectionHeading(cursor, '3. Spatial Overlays & Proximity Provenance', input.sealShortCode);
  if (input.screening) {
    const layerEntries = Object.values(input.screening.layers);
    for (const layer of layerEntries) {
      const summaryText =
        layer.status === 'AVAILABLE'
          ? `${layer.count ?? 0} match${layer.count === 1 ? '' : 'es'}${layer.items.length > 0 ? ` (nearest: ${layer.items[0].name}, ${layer.items[0].distanceMeters} m)` : ''}`
          : `UNKNOWN_COVERAGE (${layer.unavailableReason || 'unavailable'})`;
      drawKeyValueRow(cursor, `${layer.label}:`, summaryText, input.sealShortCode);
    }
    const fire = input.screening.nearestFireStation;
    drawKeyValueRow(
      cursor,
      'Nearest Fire Station:',
      fire.status === 'AVAILABLE' && fire.name
        ? `${fire.name} (${fire.distanceMeters ?? 0} m)`
        : `UNKNOWN_COVERAGE (${fire.unavailableReason || 'unavailable'})`,
      input.sealShortCode,
    );
  } else {
    drawWrappedParagraph(
      cursor,
      'Spatial proximity layers were not queried at the time of export (UNKNOWN_COVERAGE).',
      { size: 9, color: COLOR_WARN_TEXT },
      input.sealShortCode,
    );
  }

  // 4. Live Weather & Solar Lighting Schedule
  drawSectionHeading(cursor, '4. Live Shoot Weather & Golden-Hour Solar Schedule', input.sealShortCode);
  if (input.screening?.weather.status === 'AVAILABLE') {
    const w = input.screening.weather;
    drawKeyValueRow(
      cursor,
      'Current Conditions:',
      `${w.conditionDescription || 'Observed'} | Temp: ${w.temperatureC ?? '--'} C (feels like ${w.apparentTemperatureC ?? '--'} C)`,
      input.sealShortCode,
    );
    drawKeyValueRow(
      cursor,
      'Wind & Precipitation:',
      `Wind: ${w.windSpeedKmh ?? '--'} km/h (gusts ${w.windGustsKmh ?? '--'} km/h) | Rain: ${w.precipitationMm ?? '--'} mm | Humidity: ${w.relativeHumidityPercent ?? '--'}%`,
      input.sealShortCode,
    );
  } else {
    drawKeyValueRow(
      cursor,
      'Live Weather:',
      `UNKNOWN_COVERAGE (${input.screening?.weather.unavailableReason || 'not queried'})`,
      input.sealShortCode,
    );
  }
  drawKeyValueRow(cursor, 'Weather Attribution:', OPEN_METEO_ATTRIBUTION, input.sealShortCode);

  if (input.solar) {
    drawKeyValueRow(
      cursor,
      'Sunrise / Sunset (SAST):',
      `Sunrise ${input.solar.sunriseLocalSast ?? '--'} | Solar Noon ${input.solar.solarNoonLocalSast} (${input.solar.solarNoonPosition.elevationDegrees} deg, ${input.solar.solarNoonPosition.compassDirection}) | Sunset ${input.solar.sunsetLocalSast ?? '--'}`,
      input.sealShortCode,
    );
    drawKeyValueRow(
      cursor,
      'Morning Blue / Golden:',
      `Blue ${input.solar.morningBlueHour.startLocalSast ?? '--'}-${input.solar.morningBlueHour.endLocalSast ?? '--'} | Golden ${input.solar.morningGoldenHour.startLocalSast ?? '--'}-${input.solar.morningGoldenHour.endLocalSast ?? '--'}`,
      input.sealShortCode,
    );
    drawKeyValueRow(
      cursor,
      'Evening Golden / Blue:',
      `Golden ${input.solar.eveningGoldenHour.startLocalSast ?? '--'}-${input.solar.eveningGoldenHour.endLocalSast ?? '--'} | Blue ${input.solar.eveningBlueHour.startLocalSast ?? '--'}-${input.solar.eveningBlueHour.endLocalSast ?? '--'}`,
      input.sealShortCode,
    );
  }

  // 5. Cryptographic Seal & Indicative Disclaimer
  drawSectionHeading(cursor, '5. Cryptographic Seal & Advisory Disclaimer', input.sealShortCode);
  drawKeyValueRow(cursor, 'Seal Short-Code:', input.sealShortCode || 'PENDING', input.sealShortCode);
  drawKeyValueRow(cursor, 'SHA-256 Digest:', input.sealDigestHex || 'PENDING', input.sealShortCode);
  drawKeyValueRow(
    cursor,
    'Verification Path:',
    input.sealShortCode ? `/verify/${input.sealShortCode}` : '/verify',
    input.sealShortCode,
  );

  const disclaimerLines = wrapTextLines(
    sanitizePdfText(input.compliance.disclaimer || FILM_EVENTS_STATUTORY_DISCLAIMER),
    fontRegular,
    8.2,
    CONTENT_WIDTH - 16,
  );
  const disclaimerHeight = disclaimerLines.length * 11 + 14;
  ensureSpace(cursor, disclaimerHeight + 10, input.sealShortCode);
  cursor.page.drawRectangle({
    x: MARGIN_X,
    y: cursor.y - disclaimerHeight + 10,
    width: CONTENT_WIDTH,
    height: disclaimerHeight,
    color: COLOR_CARD_BG,
    borderColor: COLOR_BORDER,
    borderWidth: 0.7,
  });
  for (let i = 0; i < disclaimerLines.length; i += 1) {
    cursor.page.drawText(disclaimerLines[i], {
      x: MARGIN_X + 8,
      y: cursor.y - 3 - i * 11,
      size: 8.2,
      font: fontRegular,
      color: COLOR_TEXT_MUTED,
    });
  }

  drawFooter(cursor.page, cursor.fontRegular, cursor.pageNumber, input.sealShortCode);

  doc.setTitle(sanitizePdfText(`CapeWise Film & Events Scouting Brief - ${input.erfNumber || 'Cape Town'}`));
  doc.setSubject(sanitizePdfText('Indicative Cape Town Film & Events Location Permit Scouting Brief'));
  doc.setCreator('CapeWise GIS');

  return doc.save();
}
