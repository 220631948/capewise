/**
 * ============================================================
 * FILE: src/services/corridor/corridorWayleaveExportService.ts
 * PURPOSE:
 *   Paid analytical PDF and Bill-of-Quantities (BoQ) CSV export generators for
 *   Cape Town linear corridor wayleave screening results. Outputs route metrics,
 *   homes-passed-per-km BoQ density, per-layer conflict counts, nearest
 *   distances, itemized conflict summaries, timestamps, and
 *   CORRIDOR_WAYLEAVE_DISCLAIMER — strictly omitting raw CoCT vector geometries.
 *
 * RESPONSIBILITIES:
 *   - Build RFC-4180 BoQ CSV export (`buildCorridorBoqCsv`)
 *   - Build A4 analytical PDF export (`buildCorridorAnalyticalPdf`) using
 *     dynamically imported `pdf-lib` so public bundles stay lean
 *   - Preserve fail-closed `unverified` statuses and error reasons verbatim
 *   - Never serialize raw CoCT vector geometries (GeoJSON polygons/polylines)
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded export service invoked by WayleaveScreenerPage once dossier
 *   checkout is unlocked, and tested directly in unit tests.
 *
 * KEY ELEMENTS:
 *   - buildCorridorBoqCsv(result)
 *   - buildCorridorAnalyticalPdf(result)
 *   - formatWayleaveExportFilename(corridorName, extension)
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamically imported inside buildCorridorAnalyticalPdf)
 *   - ../pdf/pdfTextLayout (sanitizePdfText, wrapTextLines)
 *   - ./corridorWayleaveService (CorridorWayleaveScreeningResult, CORRIDOR_WAYLEAVE_DISCLAIMER)
 *
 * DATA FLOW:
 *   Input:  CorridorWayleaveScreeningResult
 *   Output: CSV UTF-8 string or A4 PDF Uint8Array (zero raw CoCT vector geometries)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for gated /wayleave-screener paid exports.
 *
 * AI AGENT NOTES:
 *   - Never statically import `pdf-lib` at top level (protects qa:lazy-chunks).
 *   - Never include raw CoCT GeoJSON geometries (`lineFeature`, `bufferFeature`,
 *     or upstream polygon/polyline coordinate arrays) in paid CSV or PDF outputs.
 * ============================================================
 */

import { sanitizePdfText, wrapTextLines } from '../pdf/pdfTextLayout';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  type CorridorWayleaveScreeningResult,
} from './corridorWayleaveService';

function escapeCsvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  // Neutralize spreadsheet formula injection on leading =, +, -, @
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function csvRow(cells: ReadonlyArray<string | number | null | undefined>): string {
  return cells.map(escapeCsvField).join(',');
}

/**
 * Generates a safe lowercase filename slug for corridor PDF/CSV exports.
 */
export function formatWayleaveExportFilename(
  corridorName: string,
  extension: 'pdf' | 'csv',
): string {
  const slug = corridorName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `capewise-wayleave-${slug || 'corridor'}.${extension}`;
}

/**
 * Builds an analytical Bill-of-Quantities (BoQ) & wayleave conflict CSV.
 * Contains route metrics, homes-passed-per-km BoQ metrics, per-layer conflict
 * counts, nearest distances, itemized conflict summaries, timestamps, and
 * CORRIDOR_WAYLEAVE_DISCLAIMER. Never includes raw CoCT vector geometries.
 */
export function buildCorridorBoqCsv(result: CorridorWayleaveScreeningResult): string {
  const lines: string[] = [];
  const disclaimerText = result.disclaimer || CORRIDOR_WAYLEAVE_DISCLAIMER;

  lines.push(csvRow(['Section', 'Metric / Layer', 'Value / Status', 'Unit / Detail', 'Timestamp (UTC)']));
  lines.push(
    csvRow(['Route Summary', 'Corridor Name', result.corridorName, 'Analytical BoQ & Wayleave Report', result.retrievedAt]),
  );
  lines.push(
    csvRow(['Route Summary', 'Geodesic Trench Length (m)', result.geometry.trenchLengthMeters.toFixed(2), 'meters', result.retrievedAt]),
  );
  lines.push(
    csvRow(['Route Summary', 'Geodesic Trench Length (km)', result.geometry.trenchLengthKm.toFixed(4), 'kilometers', result.retrievedAt]),
  );
  lines.push(
    csvRow(['Route Summary', 'Corridor Half-Width', result.geometry.halfWidthMeters, 'meters (each side)', result.retrievedAt]),
  );
  lines.push(
    csvRow([
      'BoQ Density',
      'Aggregate Homes Passed',
      result.homesPassedStatus === 'verified' && result.homesPassedCount !== null
        ? result.homesPassedCount
        : 'unverified',
      result.homesPassedStatus === 'verified'
        ? 'verified CoCT address points in corridor buffer'
        : result.homesPassedError || 'Address point layer unverified',
      result.retrievedAt,
    ]),
  );
  lines.push(
    csvRow([
      'BoQ Density',
      'Homes Passed per km',
      result.homesPassedStatus === 'verified' && result.homesPassedPerKm !== null
        ? result.homesPassedPerKm.toFixed(1)
        : 'unverified',
      'homes / km',
      result.retrievedAt,
    ]),
  );
  lines.push(
    csvRow([
      'BoQ Density',
      'Road Centerline Segments',
      result.roadStatus === 'verified' && result.roadSegmentCount !== null
        ? result.roadSegmentCount
        : 'unverified',
      result.roadStatus === 'verified'
        ? 'intersecting CoCT road segments'
        : result.roadError || 'Road centerline layer unverified',
      result.retrievedAt,
    ]),
  );

  lines.push('');
  lines.push(
    csvRow([
      'Wayleave Layer',
      'Status',
      'Conflict Count',
      'Nearest Distance (m)',
      'Dataset Attribution',
      'Retrieved At (UTC)',
      'Verification Note',
    ]),
  );

  for (const layer of result.conflicts) {
    lines.push(
      csvRow([
        layer.label,
        layer.status,
        layer.overlapCount,
        layer.nearestDistanceMeters !== null ? layer.nearestDistanceMeters : 'N/A',
        layer.datasetName,
        layer.retrievedAt,
        layer.status === 'unverified'
          ? layer.errorReason || 'Upstream layer unavailable (fail-closed unverified)'
          : layer.status === 'conflict'
            ? `${layer.overlapCount} overlap(s) inside ±${result.geometry.halfWidthMeters}m corridor`
            : 'No intersecting features inside corridor buffer',
      ]),
    );
  }

  lines.push('');
  lines.push(csvRow(['Itemized Conflict #', 'Layer', 'Feature Reference', 'Distance to Centerline (m)', 'Retrieved At (UTC)']));
  if (result.conflictMarkers.length === 0) {
    lines.push(csvRow(['-', 'None', 'No itemized conflict markers recorded', 'N/A', result.retrievedAt]));
  } else {
    result.conflictMarkers.forEach((marker, idx) => {
      lines.push(
        csvRow([
          idx + 1,
          marker.layerLabel,
          marker.label,
          marker.distanceMeters,
          result.retrievedAt,
        ]),
      );
    });
  }

  lines.push('');
  lines.push(csvRow(['Disclaimer', disclaimerText]));
  lines.push(
    csvRow([
      'Data Attribution',
      'Derived analytical summary from City of Cape Town Open Data Portal layers. Raw municipal vector geometries are excluded from commercial exports.',
    ]),
  );

  return lines.join('\r\n');
}

/**
 * Builds a clean A4 analytical PDF report using dynamically imported `pdf-lib`.
 * Includes route metrics, BoQ homes-passed-per-km density, per-layer conflict
 * counts, nearest distances, itemized conflict summaries, timestamps, and
 * CORRIDOR_WAYLEAVE_DISCLAIMER. Strictly excludes raw CoCT vector geometries.
 */
export async function buildCorridorAnalyticalPdf(
  result: CorridorWayleaveScreeningResult,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');

  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const PAGE_WIDTH = 595.28;
  const PAGE_HEIGHT = 841.89;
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
  const COLOR_ERR_TEXT = rgb(0.72, 0.14, 0.14);
  const COLOR_OK_TEXT = rgb(0.09, 0.48, 0.24);
  const COLOR_WHITE = rgb(1, 1, 1);

  let pageNumber = 1;
  let page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - 40;

  const drawFooter = () => {
    page.drawLine({
      start: { x: MARGIN_X, y: 42 },
      end: { x: PAGE_WIDTH - MARGIN_X, y: 42 },
      thickness: 0.6,
      color: COLOR_BORDER,
    });
    page.drawText(
      sanitizePdfText(
        `CapeWise Corridor Wayleave Analytical Dossier | Generated: ${result.retrievedAt} | Page ${pageNumber}`,
      ),
      {
        x: MARGIN_X,
        y: 28,
        size: 8,
        font: fontRegular,
        color: COLOR_TEXT_MUTED,
      },
    );
  };

  const ensureSpace = (neededHeight: number) => {
    if (y - neededHeight < BOTTOM_GUARD_Y) {
      drawFooter();
      pageNumber += 1;
      page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - 48;
    }
  };

  // Header Banner
  const bannerHeight = 76;
  page.drawRectangle({
    x: 0,
    y: PAGE_HEIGHT - bannerHeight,
    width: PAGE_WIDTH,
    height: bannerHeight,
    color: COLOR_HEADER_BG,
  });
  page.drawRectangle({
    x: 0,
    y: PAGE_HEIGHT - bannerHeight,
    width: PAGE_WIDTH,
    height: 3,
    color: COLOR_ACCENT,
  });

  page.drawText(sanitizePdfText('CAPEWISE CORRIDOR WAYLEAVE & BoQ ANALYTICAL DOSSIER'), {
    x: MARGIN_X,
    y: PAGE_HEIGHT - 30,
    size: 13,
    font: fontBold,
    color: COLOR_WHITE,
  });
  page.drawText(sanitizePdfText(`Corridor: ${result.corridorName}`), {
    x: MARGIN_X,
    y: PAGE_HEIGHT - 49,
    size: 10,
    font: fontRegular,
    color: COLOR_WHITE,
  });
  page.drawText(sanitizePdfText(`Screened (UTC): ${result.retrievedAt}`), {
    x: MARGIN_X,
    y: PAGE_HEIGHT - 64,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.82, 0.9, 0.96),
  });

  y = PAGE_HEIGHT - bannerHeight - 24;

  // Section 1: Route Metrics & BoQ Summary
  page.drawText(sanitizePdfText('1. ROUTE METRICS & BILL-OF-QUANTITIES (BoQ) DENSITY'), {
    x: MARGIN_X,
    y,
    size: 10.5,
    font: fontBold,
    color: COLOR_HEADER_BG,
  });
  y -= 14;

  const homesPassedText =
    result.homesPassedStatus === 'verified' && result.homesPassedCount !== null
      ? `${result.homesPassedCount.toLocaleString('en-ZA')} verified`
      : `UNVERIFIED (${result.homesPassedError || 'address layer unavailable'})`;
  const homesPerKmText =
    result.homesPassedStatus === 'verified' && result.homesPassedPerKm !== null
      ? `${result.homesPassedPerKm.toFixed(1)} homes / km`
      : 'UNVERIFIED';
  const roadSegText =
    result.roadStatus === 'verified' && result.roadSegmentCount !== null
      ? `${result.roadSegmentCount.toLocaleString('en-ZA')} intersecting segments`
      : `UNVERIFIED (${result.roadError || 'road centerline unavailable'})`;

  const metricRows: Array<[string, string]> = [
    [
      'Geodesic Trench Length',
      `${result.geometry.trenchLengthMeters.toFixed(2)} m (${result.geometry.trenchLengthKm.toFixed(4)} km)`,
    ],
    ['Corridor Half-Width Reserve', `+/- ${result.geometry.halfWidthMeters} m`],
    ['Aggregate Homes Passed', homesPassedText],
    ['Homes Passed Density (BoQ)', homesPerKmText],
    ['Road Centerline Segments', roadSegText],
    ['Screening Timestamp (UTC)', result.retrievedAt],
  ];

  const cardHeight = metricRows.length * 18 + 16;
  ensureSpace(cardHeight + 10);
  page.drawRectangle({
    x: MARGIN_X,
    y: y - cardHeight,
    width: CONTENT_WIDTH,
    height: cardHeight,
    color: COLOR_CARD_BG,
    borderColor: COLOR_BORDER,
    borderWidth: 0.75,
  });

  let rowY = y - 18;
  for (const [label, value] of metricRows) {
    page.drawText(sanitizePdfText(label), {
      x: MARGIN_X + 12,
      y: rowY,
      size: 9,
      font: fontBold,
      color: COLOR_TEXT_DARK,
    });
    page.drawText(sanitizePdfText(value), {
      x: MARGIN_X + 195,
      y: rowY,
      size: 9,
      font: fontRegular,
      color: COLOR_TEXT_DARK,
    });
    rowY -= 18;
  }

  y = y - cardHeight - 22;

  // Section 2: Per-Layer Wayleave Conflict Summary
  ensureSpace(40);
  page.drawText(sanitizePdfText('2. PER-LAYER WAYLEAVE CONFLICT SCREENING'), {
    x: MARGIN_X,
    y,
    size: 10.5,
    font: fontBold,
    color: COLOR_HEADER_BG,
  });
  y -= 16;

  // Table Header
  page.drawRectangle({
    x: MARGIN_X,
    y: y - 16,
    width: CONTENT_WIDTH,
    height: 18,
    color: COLOR_HEADER_BG,
  });
  page.drawText('Layer', { x: MARGIN_X + 8, y: y - 11, size: 8.5, font: fontBold, color: COLOR_WHITE });
  page.drawText('Status', { x: MARGIN_X + 165, y: y - 11, size: 8.5, font: fontBold, color: COLOR_WHITE });
  page.drawText('Conflicts', { x: MARGIN_X + 245, y: y - 11, size: 8.5, font: fontBold, color: COLOR_WHITE });
  page.drawText('Nearest Dist.', { x: MARGIN_X + 310, y: y - 11, size: 8.5, font: fontBold, color: COLOR_WHITE });
  page.drawText('Dataset / Note', { x: MARGIN_X + 390, y: y - 11, size: 8.5, font: fontBold, color: COLOR_WHITE });
  y -= 20;

  for (const layer of result.conflicts) {
    ensureSpace(28);
    const statusColor =
      layer.status === 'conflict'
        ? COLOR_ERR_TEXT
        : layer.status === 'unverified'
          ? COLOR_WARN_TEXT
          : COLOR_OK_TEXT;
    const nearestLabel =
      layer.nearestDistanceMeters !== null ? `${layer.nearestDistanceMeters} m` : 'N/A';
    const noteText =
      layer.status === 'unverified'
        ? layer.errorReason || 'Upstream unavailable'
        : layer.datasetName;

    page.drawLine({
      start: { x: MARGIN_X, y: y - 18 },
      end: { x: PAGE_WIDTH - MARGIN_X, y: y - 18 },
      thickness: 0.5,
      color: COLOR_BORDER,
    });
    page.drawText(sanitizePdfText(layer.label).slice(0, 28), {
      x: MARGIN_X + 8,
      y: y - 11,
      size: 8.5,
      font: fontBold,
      color: COLOR_TEXT_DARK,
    });
    page.drawText(sanitizePdfText(layer.status.toUpperCase()), {
      x: MARGIN_X + 165,
      y: y - 11,
      size: 8.5,
      font: fontBold,
      color: statusColor,
    });
    page.drawText(sanitizePdfText(String(layer.overlapCount)), {
      x: MARGIN_X + 245,
      y: y - 11,
      size: 8.5,
      font: fontRegular,
      color: COLOR_TEXT_DARK,
    });
    page.drawText(sanitizePdfText(nearestLabel), {
      x: MARGIN_X + 310,
      y: y - 11,
      size: 8.5,
      font: fontRegular,
      color: COLOR_TEXT_DARK,
    });
    page.drawText(sanitizePdfText(noteText).slice(0, 24), {
      x: MARGIN_X + 390,
      y: y - 11,
      size: 7.5,
      font: fontRegular,
      color: COLOR_TEXT_MUTED,
    });
    y -= 22;
  }

  y -= 16;

  // Section 3: Itemized Conflict Markers (analytical references only — no raw CoCT geometries)
  ensureSpace(40);
  page.drawText(sanitizePdfText('3. ITEMIZED CONFLICT MARKERS & DISTANCES'), {
    x: MARGIN_X,
    y,
    size: 10.5,
    font: fontBold,
    color: COLOR_HEADER_BG,
  });
  y -= 16;

  if (result.conflictMarkers.length === 0) {
    ensureSpace(22);
    page.drawText(
      sanitizePdfText('No intersecting wayleave conflict markers were recorded within the buffered corridor.'),
      {
        x: MARGIN_X,
        y,
        size: 9,
        font: fontRegular,
        color: COLOR_TEXT_MUTED,
      },
    );
    y -= 22;
  } else {
    for (let i = 0; i < result.conflictMarkers.length; i += 1) {
      const marker = result.conflictMarkers[i];
      ensureSpace(18);
      const line = `${i + 1}. [${marker.layerLabel}] ${marker.label} — ${marker.distanceMeters} m from centerline`;
      const wrapped = wrapTextLines(line, fontRegular, 8.5, CONTENT_WIDTH - 12);
      for (const wl of wrapped) {
        ensureSpace(14);
        page.drawText(sanitizePdfText(wl), {
          x: MARGIN_X + 6,
          y,
          size: 8.5,
          font: fontRegular,
          color: COLOR_TEXT_DARK,
        });
        y -= 13;
      }
    }
    y -= 10;
  }

  // Section 4: Advisory Disclaimer & Data Attribution
  const disclaimerText = result.disclaimer || CORRIDOR_WAYLEAVE_DISCLAIMER;
  const disclaimerLines = wrapTextLines(disclaimerText, fontRegular, 8.5, CONTENT_WIDTH - 20);
  const disclaimerBoxHeight = disclaimerLines.length * 12 + 28;
  ensureSpace(disclaimerBoxHeight + 12);

  page.drawRectangle({
    x: MARGIN_X,
    y: y - disclaimerBoxHeight,
    width: CONTENT_WIDTH,
    height: disclaimerBoxHeight,
    color: COLOR_WARN_BG,
    borderColor: COLOR_WARN_TEXT,
    borderWidth: 0.75,
  });
  page.drawText('ADVISORY WAYLEAVE DISCLAIMER', {
    x: MARGIN_X + 10,
    y: y - 14,
    size: 8.5,
    font: fontBold,
    color: COLOR_WARN_TEXT,
  });
  let dY = y - 28;
  for (const line of disclaimerLines) {
    page.drawText(sanitizePdfText(line), {
      x: MARGIN_X + 10,
      y: dY,
      size: 8.5,
      font: fontRegular,
      color: COLOR_WARN_TEXT,
    });
    dY -= 12;
  }

  drawFooter();
  return doc.save();
}
