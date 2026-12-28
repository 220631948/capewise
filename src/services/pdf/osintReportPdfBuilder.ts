/**
 * ============================================================
 * FILE: src/services/pdf/osintReportPdfBuilder.ts
 * PURPOSE:
 *   Deterministic A4 light-paper vector PDF builder for OSINT feature
 *   intelligence records (replacing raw window.print() in OsintDrawer).
 *
 * RESPONSIBILITIES:
 *   - Dynamically import pdf-lib so client bundles never eagerly pull vendor-pdf
 *   - Render a branded light-paper A4 header banner with tenant white-labeling
 *   - Render explicit verification status (Verified with analyst/reason or
 *     Pending Verification with explicit fallback labels when metadata is absent)
 *   - Render spatial location details (EPSG:4326 coordinates and reference links,
 *     with explicit fallback when coordinates are missing or invalid)
 *   - Render filtered raw feature metadata in a wrapped auto-paginating table
 *     with an explicit empty-state row when no attributes are recorded
 *   - Render standardized advisory footers on every page
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded PDF builder invoked on demand by OsintDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - OsintReportPdfOptions
 *   - buildOsintReportPdfBytes(options): Promise<Uint8Array>
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamically imported inside buildOsintReportPdfBytes)
 *   - @/services/branding/pdfBrandingAdapter (resolvePdfBranding)
 *   - @/services/branding/types (BrandingResolutionInput, ResolvedPdfBranding)
 *   - @/services/pdf/pdfLayoutPrimitives
 *
 * DATA FLOW:
 *   Input:  layerId, feature properties, optional coordinates, branding, generatedAt
 *   Output: Uint8Array containing deterministic A4 vector PDF bytes
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created lazy pdf-lib OSINT feature report builder to replace
 *     window.print() in OsintDrawer.tsx.
 *
 * AI AGENT NOTES:
 *   - Keep pdf-lib dynamically imported inside buildOsintReportPdfBytes.
 *   - Handle missing verification metadata or empty properties with explicit
 *     fallback labels rather than blank sections.
 * ============================================================
 */

import { resolvePdfBranding } from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import {
  createPdfCursor,
  createPdfPalette,
  drawBrandedHeaderBanner,
  drawSectionHeading,
  drawStandardizedFooters,
  drawStatusPill,
  drawWrappedTable,
  ensurePageSpace,
  resolveStatusPillColors,
  sanitizePdfText,
  wrapPdfTextByWidth,
} from '@/services/pdf/pdfLayoutPrimitives';

export interface OsintReportPdfOptions {
  layerId: string;
  layerName?: string;
  properties?: Record<string, unknown> | null;
  coordinates?: [number, number] | null;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  generatedAt?: Date | string;
}

function formatDateLabel(input?: Date | string | null): string {
  const date =
    input instanceof Date ? input : input ? new Date(input) : new Date();
  if (Number.isNaN(date.getTime())) {
    return String(input ?? '');
  }
  return date.toISOString().slice(0, 10);
}

function isValidLngLat(coords?: [number, number] | null): coords is [number, number] {
  if (!Array.isArray(coords) || coords.length < 2) return false;
  const [lng, lat] = coords;
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng === 0 && lat === 0) return false;
  return lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90;
}

/**
 * Generates a deterministic A4 light-paper vector PDF for an OSINT feature record.
 */
export async function buildOsintReportPdfBytes(
  options: OsintReportPdfOptions
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const resolvedBranding = resolvePdfBranding(options.branding ?? null);
  const palette = createPdfPalette(rgb, resolvedBranding);
  const props = options.properties ?? {};
  const layerLabel =
    options.layerName?.trim() ||
    options.layerId.replace(/^layer-/, '').replace(/_/g, ' ').trim() ||
    'OSINT Feature';
  const generatedDate = formatDateLabel(options.generatedAt);

  const isVerified = Boolean(props.isVerified);
  const verifiedBy =
    typeof props.verifiedBy === 'string' && props.verifiedBy.trim().length > 0
      ? props.verifiedBy.trim()
      : 'Unattributed analyst';
  const verifiedReason =
    typeof props.verifiedReason === 'string' && props.verifiedReason.trim().length > 0
      ? props.verifiedReason.trim()
      : 'No verification rationale recorded.';

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(
    sanitizePdfText(`${resolvedBranding.displayName} OSINT Intelligence Report - ${layerLabel}`)
  );
  pdfDoc.setAuthor(sanitizePdfText(resolvedBranding.displayName));
  pdfDoc.setSubject(sanitizePdfText(`OSINT Feature Report (${layerLabel})`));
  pdfDoc.setCreator(sanitizePdfText(resolvedBranding.displayName));

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const cursor = createPdfCursor({
    pdfDoc,
    fontRegular,
    fontBold,
    palette,
    rgb,
  });

  await drawBrandedHeaderBanner(cursor, {
    branding: resolvedBranding,
    title: `${resolvedBranding.displayName.toUpperCase()} — OSINT INTELLIGENCE REPORT`,
    subtitle: `Open-Source Intelligence Observation · Layer: ${layerLabel}`,
    rightLines: [
      { text: isVerified ? 'LOCATION VERIFIED' : 'PENDING VERIFICATION', bold: true },
      { text: `Generated: ${generatedDate}` },
    ],
  });

  // 1. Verification Status Box
  drawSectionHeading(
    cursor,
    '1. VERIFICATION STATUS',
    'Advisory open-data provenance and analyst verification metadata'
  );

  const statusTone = isVerified ? 'success' : 'warning';
  const statusColors = resolveStatusPillColors(palette, statusTone);
  const statusSummary = isVerified
    ? `Verified by analyst: ${verifiedBy}. Rationale: "${verifiedReason}"`
    : 'This feature is derived from open data and is pending spatial verification. Treat all attributes as advisory until verified.';
  const statusLines = wrapPdfTextByWidth(
    statusSummary,
    cursor.fontRegular,
    8.2,
    cursor.contentWidth - 20
  );
  const boxHeight = 28 + statusLines.length * 11;
  ensurePageSpace(cursor, boxHeight + 10);

  const boxBottomY = cursor.y - boxHeight;
  cursor.page.drawRectangle({
    x: cursor.marginX,
    y: boxBottomY,
    width: cursor.contentWidth,
    height: boxHeight,
    color: statusColors.bg,
    borderColor: statusColors.border,
    borderWidth: 0.7,
  });

  drawStatusPill(cursor.page, cursor.fontBold, palette, {
    x: cursor.marginX + 10,
    y: cursor.y - 20,
    label: isVerified ? 'VERIFIED' : 'PENDING VERIFICATION',
    tone: statusTone,
  });

  statusLines.forEach((line, idx) => {
    cursor.page.drawText(line, {
      x: cursor.marginX + 10,
      y: cursor.y - 34 - idx * 11,
      size: 8.2,
      font: cursor.fontRegular,
      color: statusColors.text,
    });
  });

  cursor.y = boxBottomY - 14;

  // 2. Spatial Location & Reference Comparison
  drawSectionHeading(
    cursor,
    '2. SPATIAL LOCATION & REFERENCE COMPARISON',
    'WGS84 (EPSG:4326) point coordinates for independent verification'
  );

  const hasCoords = isValidLngLat(options.coordinates);
  const latStr = hasCoords ? options.coordinates[1].toFixed(6) : 'Unavailable';
  const lngStr = hasCoords ? options.coordinates[0].toFixed(6) : 'Unavailable';
  const googleMapsUrl = hasCoords
    ? `https://www.google.com/maps/search/?api=1&query=${options.coordinates[1]},${options.coordinates[0]}`
    : 'Unavailable (valid coordinates required)';
  const osmUrl = hasCoords
    ? `https://www.openstreetmap.org/?mlat=${options.coordinates[1]}&mlon=${options.coordinates[0]}#map=18/${options.coordinates[1]}/${options.coordinates[0]}`
    : 'Unavailable (valid coordinates required)';

  drawWrappedTable(
    cursor,
    [
      { header: 'Field', width: 150 },
      { header: 'Value', width: cursor.contentWidth - 150 },
    ],
    [
      { cells: [{ text: 'Layer Identifier', bold: true }, options.layerId || 'Unknown'] },
      { cells: [{ text: 'Layer Name', bold: true }, layerLabel] },
      { cells: [{ text: 'Latitude (EPSG:4326)', bold: true }, latStr] },
      { cells: [{ text: 'Longitude (EPSG:4326)', bold: true }, lngStr] },
      { cells: [{ text: 'Google Maps Reference', bold: true }, googleMapsUrl] },
      { cells: [{ text: 'OpenStreetMap Reference', bold: true }, osmUrl] },
    ]
  );

  // 3. Feature Attributes / Raw Metadata
  drawSectionHeading(
    cursor,
    '3. RECORDED FEATURE ATTRIBUTES',
    'Non-empty metadata fields extracted from the selected OSINT layer'
  );

  const filteredEntries = Object.entries(props).filter(([key, value]) => {
    if (key.startsWith('SHAPE') || key === 'OBJECTID') return false;
    if (value === null || value === undefined || value === '') return false;
    return true;
  });

  const attributeRows =
    filteredEntries.length > 0
      ? filteredEntries.map(([key, value]) => ({
          cells: [
            { text: key, bold: true },
            typeof value === 'object' ? JSON.stringify(value) : String(value),
          ],
        }))
      : [
          {
            cells: [
              { text: 'No attributes', muted: true },
              {
                text: 'No non-empty metadata attributes were recorded on this feature.',
                muted: true,
              },
            ],
          },
        ];

  drawWrappedTable(
    cursor,
    [
      { header: 'Attribute Key', width: 170 },
      { header: 'Recorded Value', width: cursor.contentWidth - 170 },
    ],
    attributeRows
  );

  drawStandardizedFooters(pdfDoc, {
    fontRegular,
    fontBold,
    palette,
    statutoryNotice:
      'Advisory OSINT observation only — not authoritative legal, cadastral, or valuation data. Verify independently before commercial reliance.',
    secondaryLine: `${resolvedBranding.displayName} · OSINT Feature Export · ${generatedDate}`,
    customDisclaimer: resolvedBranding.customDisclaimer,
  });

  return pdfDoc.save();
}
