/**
 * ============================================================
 * FILE: src/services/corridor/corridorWayleaveExport.ts
 * PURPOSE:
 *   Pure-TypeScript corridor presets, WGS84 LineString coordinate parser,
 *   /pilot B2B enquiry URL builder, shareable URL query sync helpers, and
 *   analytical Wayleave Conflict & Homes-Passed PDF + BoQ CSV exporters.
 *
 * RESPONSIBILITIES:
 *   - Provide curated Cape Town fibre & civil trench corridor presets in EPSG:4326
 *   - Parse and validate pasted WGS84 LineString coordinates via validateCorridorLineString
 *   - Build sanitized /pilot B2B Team & Enterprise enquiry links reading plan names/prices
 *     from PLAN_CATALOG (never hardcoded)
 *   - Generate RFC-4180 analytical BoQ CSV containing route metrics, conflict counts,
 *     nearest distances, timestamps, and CORRIDOR_WAYLEAVE_DISCLAIMER
 *   - Dynamically import pdf-lib to generate an analytical Wayleave Conflict & Homes-Passed
 *     PDF dossier without embedding raw City of Cape Town vector geometries while
 *     COCT_COMMERCIAL_CLEARANCE_APPROVED is false
 *
 * ARCHITECTURE ROLE:
 *   Shared pure service consumed by WayleaveScreenerPage, CorridorWayleavePanel,
 *   and CorridorDossierCheckoutModal. Keeps pdf-lib dynamically imported to protect
 *   public route bundle budgets.
 *
 * KEY ELEMENTS:
 *   - WAYLEAVE_CORRIDOR_PRESETS
 *   - parseCorridorCoordinatesInput
 *   - buildWayleavePilotHref
 *   - buildCorridorBoqCsv
 *   - generateCorridorAnalyticalPdf
 *   - buildWayleaveScreenerSearchParams, parseWayleavePresetId, parseWayleaveHalfWidth
 *
 * DEPENDENCIES:
 *   - ./corridorWayleaveService (types, validateCorridorLineString, CORRIDOR_WAYLEAVE_DISCLAIMER)
 *   - ../../config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *   - ../billing/planCatalog (PLAN_CATALOG, formatZar)
 *   - pdf-lib (dynamic import inside generateCorridorAnalyticalPdf only)
 *
 * DATA FLOW:
 *   Input: Raw coordinate text or CorridorWayleaveScreeningResult
 *   Output: Validated WGS84 coordinates, sanitized /pilot URL, CSV string, or PDF Uint8Array
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial implementation for public /wayleave-screener and paid
 *     analytical dossier checkout exports.
 *
 * AI AGENT NOTES:
 *   - Never embed raw City of Cape Town vector geometries or municipal parcel layers
 *     in paid PDF or CSV outputs while COCT_COMMERCIAL_CLEARANCE_APPROVED is false.
 *   - Always include CORRIDOR_WAYLEAVE_DISCLAIMER in every exported PDF and CSV.
 *   - Never hardcode ZAR prices; read all plan and credit-pack figures from planCatalog.ts.
 * ============================================================
 */

import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../config/complianceFlags';
import { PLAN_CATALOG, type PaidPlanTier } from '../billing/planCatalog';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  DEFAULT_CORRIDOR_HALF_WIDTH_METERS,
  MAX_CORRIDOR_HALF_WIDTH_METERS,
  validateCorridorLineString,
  type CorridorLngLat,
  type CorridorWayleaveScreeningResult,
} from './corridorWayleaveService';

export interface WayleaveCorridorPreset {
  readonly id: string;
  readonly name: string;
  readonly suburb: string;
  readonly summary: string;
  readonly halfWidthMeters: number;
  readonly coordinates: readonly CorridorLngLat[];
}

export const WAYLEAVE_CORRIDOR_PRESETS: readonly WayleaveCorridorPreset[] = Object.freeze([
  {
    id: 'century-city-bosmansdam',
    name: 'Century City — Bosmansdam Rd Fibre Trunk',
    suburb: 'Century City',
    summary: '1.4 km urban metro duct along Bosmansdam Rd adjacent to wetlands & rail crossings.',
    halfWidthMeters: 15,
    coordinates: [
      [18.5042, -33.8898],
      [18.5116, -33.8924],
      [18.5194, -33.8948],
    ],
  },
  {
    id: 'sea-point-main-road',
    name: 'Sea Point — Main Rd Coastal FTTH Spine',
    suburb: 'Sea Point',
    summary: '1.2 km high-density residential & mixed-use trench corridor along Main Rd.',
    halfWidthMeters: 15,
    coordinates: [
      [18.3845, -33.9225],
      [18.3908, -33.9175],
      [18.3965, -33.9132],
    ],
  },
  {
    id: 'bellville-voortrekker',
    name: 'Bellville — Voortrekker Rd Metro Backbone',
    suburb: 'Bellville',
    summary: '1.6 km commercial & rail-adjacent utility corridor along Voortrekker Rd.',
    halfWidthMeters: 20,
    coordinates: [
      [18.6168, -33.9022],
      [18.6252, -33.9016],
      [18.6341, -33.9011],
    ],
  },
  {
    id: 'claremont-main-road',
    name: 'Claremont — Main Rd Southern Suburbs Duct',
    suburb: 'Claremont',
    summary: '1.1 km heritage-sensitive retail & residential spine near Claremont rail corridor.',
    halfWidthMeters: 15,
    coordinates: [
      [18.4638, -33.9845],
      [18.4651, -33.9794],
      [18.4664, -33.9746],
    ],
  },
]);

export function formatCorridorCoordinatesText(coordinates: readonly CorridorLngLat[]): string {
  return JSON.stringify(
    coordinates.map(([lng, lat]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))]),
    null,
    2,
  );
}

/**
 * Parses pasted WGS84 LineString coordinates in any of three formats:
 * 1. JSON array of [lng, lat] tuples: `[[18.42, -33.92], [18.43, -33.92]]`
 * 2. GeoJSON LineString or Feature<LineString>
 * 3. Line-delimited `lng, lat` pairs
 *
 * Always validates the parsed sequence through `validateCorridorLineString`
 * so invalid coordinates and Null Island [0, 0] are rejected before any GIS call.
 */
export function parseCorridorCoordinatesInput(raw: string): [number, number][] {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Paste at least two WGS84 [longitude, latitude] coordinate pairs to screen.');
  }

  let candidate: unknown = null;

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error(
        'Coordinates could not be parsed as JSON. Provide [[lng, lat], ...] or one "lng, lat" pair per line.',
      );
    }

    if (Array.isArray(parsed)) {
      candidate = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (obj.type === 'LineString' && Array.isArray(obj.coordinates)) {
        candidate = obj.coordinates;
      } else if (
        obj.type === 'Feature' &&
        obj.geometry &&
        typeof obj.geometry === 'object' &&
        (obj.geometry as Record<string, unknown>).type === 'LineString' &&
        Array.isArray((obj.geometry as Record<string, unknown>).coordinates)
      ) {
        candidate = (obj.geometry as Record<string, unknown>).coordinates;
      } else {
        throw new Error(
          'Unsupported GeoJSON object. Paste a LineString, Feature<LineString>, or [[lng, lat], ...] array.',
        );
      }
    }
  } else {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const tuples: [number, number][] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const parts = lines[i].split(/[,\s;]+/).filter(Boolean);
      if (parts.length < 2) {
        throw new Error(
          `Line ${i + 1} must contain two numeric values in "longitude, latitude" order.`,
        );
      }
      tuples.push([Number(parts[0]), Number(parts[1])]);
    }
    candidate = tuples;
  }

  return validateCorridorLineString(candidate as readonly CorridorLngLat[]);
}

export function parseWayleavePresetId(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return WAYLEAVE_CORRIDOR_PRESETS.some((preset) => preset.id === trimmed) ? trimmed : null;
}

export function parseWayleaveHalfWidth(raw: string | null): number {
  if (!raw) return DEFAULT_CORRIDOR_HALF_WIDTH_METERS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > MAX_CORRIDOR_HALF_WIDTH_METERS) {
    return DEFAULT_CORRIDOR_HALF_WIDTH_METERS;
  }
  return Math.round(parsed);
}

export function buildWayleaveScreenerSearchParams(input: {
  presetId?: string | null;
  halfWidthMeters?: number;
}): URLSearchParams {
  const params = new URLSearchParams();
  if (input.presetId) {
    params.set('preset', input.presetId);
  }
  if (
    typeof input.halfWidthMeters === 'number' &&
    Number.isFinite(input.halfWidthMeters) &&
    input.halfWidthMeters >= 1
  ) {
    params.set('width', String(Math.round(input.halfWidthMeters)));
  }
  return params;
}

export function formatZarAmount(amountZar: number): string {
  return `R${Math.round(amountZar).toLocaleString('en-ZA').replace(/\u00a0/g, ',')}`;
}

export interface WayleavePilotHrefOptions {
  source: string;
  planTier?: Exclude<PaidPlanTier, 'pro'>;
  suburb?: string | null;
  result?: CorridorWayleaveScreeningResult | null;
  creditPackName?: string | null;
}

/**
 * Builds a sanitized `/pilot` URL with corridor intent, source tag, and route
 * summary prefilled so B2B engineering leads can submit in one step.
 */
export function buildWayleavePilotHref(options: WayleavePilotHrefOptions): string {
  const params = new URLSearchParams();
  params.set('intent', 'team_workspace');

  const safeSource = options.source.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  params.set('source', safeSource || 'wayleave_screener');

  const safeSuburb = (options.suburb ?? '').trim().slice(0, 80);
  if (safeSuburb) {
    params.set('suburb', safeSuburb);
  }

  const noteParts: string[] = [];
  if (options.planTier) {
    const plan = PLAN_CATALOG[options.planTier];
    noteParts.push(
      `Interested in CapeWise ${plan.name} (${formatZarAmount(plan.monthlyPriceZar)}/mo, up to ${plan.maxUsers} seats) for recurring corridor wayleave screening.`,
    );
  } else if (options.creditPackName) {
    noteParts.push(
      `Interested in CapeWise prepaid credit pack (${options.creditPackName}) for wayleave conflict dossiers.`,
    );
  } else {
    noteParts.push('Interested in a Team or Enterprise workspace for recurring wayleave screening.');
  }

  if (options.result) {
    const r = options.result;
    const flaggedCount = r.conflicts.filter((c) => c.status === 'conflict').length;
    const unverifiedCount = r.conflicts.filter((c) => c.status === 'unverified').length;
    const homesText =
      r.homesPassedStatus === 'verified' && r.homesPassedCount !== null
        ? `${r.homesPassedCount} homes passed (${r.homesPassedPerKm ?? 0}/km)`
        : 'homes passed unverified';
    noteParts.push(
      `Corridor: ${r.corridorName.slice(0, 80)} | Length: ${r.geometry.trenchLengthKm.toFixed(2)} km (±${r.geometry.halfWidthMeters}m) | ${homesText} | Layers: ${flaggedCount} conflict, ${unverifiedCount} unverified.`,
    );
  }

  params.set('note', noteParts.join(' ').slice(0, 600));
  return `/pilot?${params.toString()}`;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safeFormula = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safeFormula)) {
    return `"${safeFormula.replace(/"/g, '""')}"`;
  }
  return safeFormula;
}

/**
 * Generates an analytical Wayleave Conflict & Homes-Passed BoQ CSV.
 * Contains only analytical metrics, conflict counts, nearest distances,
 * timestamps, and CORRIDOR_WAYLEAVE_DISCLAIMER — never raw CoCT vector
 * geometries or municipal parcel layers while COCT_COMMERCIAL_CLEARANCE_APPROVED is false.
 */
export function buildCorridorBoqCsv(
  result: CorridorWayleaveScreeningResult,
  options?: { sealShortCode?: string | null; generatedAt?: string },
): string {
  const generatedAt = options?.generatedAt ?? new Date().toISOString();
  const rows: Array<Array<string | number | null>> = [
    ['CapeWise Analytical Wayleave Conflict & Homes-Passed BoQ'],
    ['Disclaimer', CORRIDOR_WAYLEAVE_DISCLAIMER],
    ['Commercial Vector Redistribution Cleared', COCT_COMMERCIAL_CLEARANCE_APPROVED ? 'Yes' : 'No (Analytical Summary Only — No Raw Municipal Vectors)'],
    ['Generated At (UTC)', generatedAt],
    ['Screened At (UTC)', result.retrievedAt],
    ...(options?.sealShortCode ? [['Reference Code', options.sealShortCode]] : []),
    [],
    ['SECTION 1: CORRIDOR ROUTE & HOMES-PASSED BOQ METRICS'],
    ['Metric', 'Value', 'Unit / Status'],
    ['Corridor Name', result.corridorName, 'Analytical Corridor'],
    ['Geodesic Trench Length (m)', Math.round(result.geometry.trenchLengthMeters), 'meters'],
    ['Geodesic Trench Length (km)', result.geometry.trenchLengthKm.toFixed(3), 'kilometers'],
    ['Corridor Reserve Half-Width', result.geometry.halfWidthMeters, 'meters (±)'],
    [
      'Estimated Homes Passed',
      result.homesPassedStatus === 'verified' && result.homesPassedCount !== null
        ? result.homesPassedCount
        : 'UNVERIFIED',
      result.homesPassedStatus === 'verified'
        ? 'verified'
        : `unverified (${result.homesPassedError ?? 'upstream unavailable'})`,
    ],
    [
      'Homes Passed Density',
      result.homesPassedStatus === 'verified' && result.homesPassedPerKm !== null
        ? result.homesPassedPerKm.toFixed(1)
        : 'UNVERIFIED',
      'homes/km',
    ],
    [
      'Road Centerline Segments Intersected',
      result.roadStatus === 'verified' && result.roadSegmentCount !== null
        ? result.roadSegmentCount
        : 'UNVERIFIED',
      result.roadStatus,
    ],
    [],
    ['SECTION 2: WAYLEAVE CONFLICT LAYER SUMMARY'],
    ['Layer', 'Dataset Reference', 'Status', 'Overlap Count', 'Nearest Distance (m)', 'Retrieved At (UTC)', 'Notes'],
    ...result.conflicts.map((layer) => [
      layer.label,
      layer.datasetName,
      layer.status.toUpperCase(),
      layer.status === 'unverified' ? 'UNVERIFIED' : layer.overlapCount,
      layer.nearestDistanceMeters !== null ? layer.nearestDistanceMeters : 'N/A',
      layer.retrievedAt,
      layer.errorReason ?? (layer.status === 'conflict' ? 'Manual wayleave verification required' : 'No overlap detected in corridor buffer'),
    ]),
    [],
    ['SECTION 3: ITEMIZED CONFLICT MARKERS (ANALYTICAL SUMMARY ONLY)'],
    ['Layer', 'Feature Label', 'Distance to Centerline (m)'],
    ...(result.conflictMarkers.length > 0
      ? result.conflictMarkers.map((marker) => [
          marker.layerLabel,
          marker.label,
          marker.distanceMeters,
        ])
      : [['None', 'No intersecting conflict markers detected on verified layers', 'N/A']]),
    [],
    ['Advisory Notice', CORRIDOR_WAYLEAVE_DISCLAIMER],
  ];

  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

function sanitizePdfText(value: string): string {
  // Standard pdf-lib WinAnsi fonts cannot encode certain Unicode symbols; normalize safely.
  return value
    .replace(/\u00b1/g, '+/-')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function wrapTextLines(text: string, maxChars: number): string[] {
  const words = sanitizePdfText(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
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
  return lines;
}

/**
 * Generates an analytical Wayleave Conflict & Homes-Passed PDF dossier using
 * dynamically imported `pdf-lib`.
 * Strictly excludes raw City of Cape Town vector geometries and municipal
 * parcel layers while COCT_COMMERCIAL_CLEARANCE_APPROVED is false.
 */
export async function generateCorridorAnalyticalPdf(
  result: CorridorWayleaveScreeningResult,
  options?: { buyerEmail?: string | null; sealShortCode?: string | null; generatedAt?: string },
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const generatedAt = options?.generatedAt ?? new Date().toISOString();
  const pageWidth = 595.28; // A4 portrait
  const pageHeight = 841.89;
  const margin = 44;
  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin + 36) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  const drawText = (
    text: string,
    x: number,
    size: number,
    opts?: { bold?: boolean; color?: ReturnType<typeof rgb> },
  ) => {
    page.drawText(sanitizePdfText(text), {
      x,
      y,
      size,
      font: opts?.bold ? fontBold : fontRegular,
      color: opts?.color ?? rgb(0.12, 0.16, 0.22),
    });
  };

  // Header band
  drawText('CAPEWISE ANALYTICAL WAYLEAVE & HOMES-PASSED DOSSIER', margin, 14, {
    bold: true,
    color: rgb(0.05, 0.48, 0.72),
  });
  y -= 18;
  drawText(result.corridorName, margin, 12, { bold: true });
  y -= 14;
  drawText(
    `Screened: ${result.retrievedAt}   |   Exported: ${generatedAt}${options?.sealShortCode ? `   |   Ref: ${options.sealShortCode}` : ''}`,
    margin,
    8.5,
    { color: rgb(0.35, 0.4, 0.48) },
  );
  if (options?.buyerEmail) {
    y -= 12;
    drawText(`Prepared for: ${options.buyerEmail}`, margin, 8.5, {
      color: rgb(0.35, 0.4, 0.48),
    });
  }
  y -= 16;

  // Compliance guard banner
  const disclaimerLines = wrapTextLines(CORRIDOR_WAYLEAVE_DISCLAIMER, 92);
  const boxHeight = disclaimerLines.length * 11 + 14;
  page.drawRectangle({
    x: margin,
    y: y - boxHeight + 6,
    width: pageWidth - margin * 2,
    height: boxHeight,
    color: rgb(0.99, 0.96, 0.88),
    borderColor: rgb(0.85, 0.58, 0.1),
    borderWidth: 1,
  });
  y -= 8;
  for (const line of disclaimerLines) {
    drawText(line, margin + 8, 8.5, { color: rgb(0.42, 0.27, 0.03) });
    y -= 11;
  }
  y -= 14;

  // Section 1: Route & BoQ Metrics
  drawText('1. CORRIDOR ROUTE & HOMES-PASSED BOQ SUMMARY', margin, 11, { bold: true });
  y -= 15;
  const metrics: Array<[string, string]> = [
    [
      'Geodesic Trench Length',
      `${Math.round(result.geometry.trenchLengthMeters).toLocaleString('en-US')} m (${result.geometry.trenchLengthKm.toFixed(3)} km)`,
    ],
    ['Corridor Reserve Half-Width', `+/-${result.geometry.halfWidthMeters} m`],
    [
      'Homes Passed',
      result.homesPassedStatus === 'verified' && result.homesPassedCount !== null
        ? `${result.homesPassedCount.toLocaleString('en-US')} (${result.homesPassedPerKm?.toFixed(1) ?? '0.0'} homes/km)`
        : `UNVERIFIED (${result.homesPassedError ?? 'upstream address layer unavailable'})`,
    ],
    [
      'Road Centerline Segments',
      result.roadStatus === 'verified' && result.roadSegmentCount !== null
        ? String(result.roadSegmentCount)
        : `UNVERIFIED (${result.roadError ?? 'upstream road layer unavailable'})`,
    ],
    [
      'Municipal Vector Export Status',
      COCT_COMMERCIAL_CLEARANCE_APPROVED
        ? 'Commercial clearance approved'
        : 'Analytical summary only (no raw CoCT vector geometries or parcel layers included)',
    ],
  ];

  for (const [label, value] of metrics) {
    ensureSpace(16);
    drawText(`${label}:`, margin, 9.5, { bold: true });
    drawText(value, margin + 175, 9.5);
    y -= 14;
  }
  y -= 10;

  // Section 2: Wayleave Conflict Layers
  ensureSpace(40);
  drawText('2. WAYLEAVE CONFLICT LAYER ASSESSMENT (FAIL-CLOSED)', margin, 11, { bold: true });
  y -= 16;
  drawText('Layer', margin, 9, { bold: true });
  drawText('Status', margin + 185, 9, { bold: true });
  drawText('Overlaps', margin + 265, 9, { bold: true });
  drawText('Nearest (m)', margin + 330, 9, { bold: true });
  drawText('Dataset / Notes', margin + 405, 9, { bold: true });
  y -= 13;

  for (const layer of result.conflicts) {
    ensureSpace(22);
    const statusColor =
      layer.status === 'conflict'
        ? rgb(0.75, 0.14, 0.14)
        : layer.status === 'unverified'
          ? rgb(0.72, 0.45, 0.04)
          : rgb(0.06, 0.52, 0.32);

    drawText(layer.label, margin, 9);
    drawText(layer.status.toUpperCase(), margin + 185, 9, { bold: true, color: statusColor });
    drawText(
      layer.status === 'unverified' ? 'UNVERIFIED' : String(layer.overlapCount),
      margin + 265,
      9,
    );
    drawText(
      layer.nearestDistanceMeters !== null ? `${layer.nearestDistanceMeters} m` : 'N/A',
      margin + 330,
      9,
    );
    const noteText =
      layer.status === 'unverified'
        ? layer.errorReason ?? 'Upstream timeout/error'
        : layer.datasetName;
    drawText(noteText.slice(0, 32), margin + 405, 8.5, { color: rgb(0.35, 0.4, 0.48) });
    y -= 14;
  }
  y -= 12;

  // Section 3: Itemized Conflict Markers (Analytical Labels & Distances Only)
  ensureSpace(40);
  drawText('3. ITEMIZED CONFLICT MARKERS (ANALYTICAL DISTANCES ONLY)', margin, 11, { bold: true });
  y -= 15;
  if (result.conflictMarkers.length === 0) {
    drawText(
      result.hasUnverifiedLayers
        ? 'No intersecting markers confirmed on verified layers; unverified layers require manual municipal confirmation.'
        : 'No intersecting conflict markers detected within the screened corridor buffer.',
      margin,
      9,
      { color: rgb(0.35, 0.4, 0.48) },
    );
    y -= 14;
  } else {
    drawText('Layer', margin, 9, { bold: true });
    drawText('Conflict Feature Label', margin + 150, 9, { bold: true });
    drawText('Distance to Centerline', margin + 390, 9, { bold: true });
    y -= 13;
    for (const marker of result.conflictMarkers.slice(0, 25)) {
      ensureSpace(15);
      drawText(marker.layerLabel.slice(0, 26), margin, 8.5);
      drawText(marker.label.slice(0, 44), margin + 150, 8.5);
      drawText(`${marker.distanceMeters} m`, margin + 390, 8.5);
      y -= 13;
    }
  }

  // Footer disclaimer on final page
  y = Math.min(y - 16, margin + 28);
  for (const line of wrapTextLines(CORRIDOR_WAYLEAVE_DISCLAIMER, 100)) {
    page.drawText(sanitizePdfText(line), {
      x: margin,
      y,
      size: 7.5,
      font: fontRegular,
      color: rgb(0.4, 0.45, 0.52),
    });
    y -= 9.5;
  }

  return pdfDoc.save();
}
