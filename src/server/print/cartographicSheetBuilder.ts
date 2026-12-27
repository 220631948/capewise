/**
 * ============================================================
 * FILE: src/server/print/cartographicSheetBuilder.ts
 * PURPOSE:
 *   Composes print-ready A4 and A3 (portrait or landscape) cartographic PDF
 *   sheets on the server using pdf-lib, complete with title block, print-DPI
 *   map frame, active-layer legend (LegendService + MAP_LAYER_REGISTRY),
 *   bearing-aligned north arrow, geodesic scale bar, EPSG:4326 + Lo19
 *   coordinate stamps, server-resolved tenant branding, optional multi-page
 *   planning dossier summary, and optional cryptographic verification footer.
 *
 * RESPONSIBILITIES:
 *   - Lay out A4/A3 portrait and landscape sheets with clean margins and clipping
 *   - Resolve active layer legends from MAP_LAYER_REGISTRY and LegendDescriptor inputs
 *   - Draw bearing-aligned north arrow, geodesic scale bar, and WGS84/Lo19 stamps
 *   - Embed server-resolved Enterprise white-label branding and PNG logo
 *   - Optionally prepend a formatted Planning Dossier Summary page
 *   - Render optional SHA-256 verification short code in the footer
 *
 * ARCHITECTURE ROLE:
 *   Server-only PDF composition module invoked by src/server/routes/mapPrintRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - getPaperDimensionsPt
 *   - resolveActiveLayerLegendEntries
 *   - buildCartographicPdfSheet
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamic import)
 *   - ../../services/branding/pdfBrandingAdapter.ts
 *   - ../../services/coordinateTransformService.ts
 *   - ../../services/legendService.ts
 *   - ../../registry/mapLayerRegistry.ts
 *   - ./cartographicMapCompositor.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial creation for server-side cartographic print pipeline.
 * ============================================================
 */

import {
  embedBrandingLogoInPdf,
  hexToRgbRatio,
} from '../../services/branding/pdfBrandingAdapter.ts';
import type { ResolvedPdfBranding } from '../../services/branding/types.ts';
import {
  formatLoDisplay,
  wgs84ToLo19,
} from '../../services/coordinateTransformService.ts';
import {
  LegendOrientation,
  LegendType,
  type LegendDescriptor,
} from '../../services/legendService.ts';
import { getLayer, resolveCanonicalId } from '../../registry/mapLayerRegistry.ts';
import type {
  CompositedMapFrame,
  MapBounds,
  PrintDpi,
  PrintOrientation,
  PrintPaperSize,
} from './cartographicMapCompositor.ts';

export interface DossierSummaryPayload {
  title: string;
  geography: string;
  createdAt?: string;
  executiveSummary: string;
  spatialFindings: string[];
  evidenceCitations: Array<{
    sourceName: string;
    custodian: string;
    date: string;
    license: string;
  }>;
}

export interface PrintSheetSealInfo {
  sha256Digest: string;
  shortCode: string;
  issuedAt: string;
}

export interface BuildCartographicPdfInput {
  title: string;
  subtitle?: string;
  paperSize: PrintPaperSize;
  orientation: PrintOrientation;
  dpi: PrintDpi;
  bounds: MapBounds;
  zoom: number;
  bearing: number;
  activeLayerIds: string[];
  customLegends?: LegendDescriptor[];
  branding: ResolvedPdfBranding;
  compositedFrame: CompositedMapFrame;
  issuedAt: string;
  seal?: PrintSheetSealInfo | null;
  dossierSummary?: DossierSummaryPayload | null;
}

export interface ResolvedLegendEntry {
  layerId: string;
  label: string;
  colorHex: string;
  category: string;
  attribution?: string;
}

const PAPER_SIZES_PT: Record<PrintPaperSize, { width: number; height: number }> = {
  A4: { width: 595.28, height: 841.89 },
  A3: { width: 841.89, height: 1190.55 },
};

export function getPaperDimensionsPt(
  paperSize: PrintPaperSize,
  orientation: PrintOrientation,
): { width: number; height: number } {
  const base = PAPER_SIZES_PT[paperSize];
  return orientation === 'landscape'
    ? { width: base.height, height: base.width }
    : { width: base.width, height: base.height };
}

/**
 * Computes the map frame box inside the sheet in PDF points.
 */
export function computeMapFrameLayout(
  paperSize: PrintPaperSize,
  orientation: PrintOrientation,
): {
  pageWidth: number;
  pageHeight: number;
  margin: number;
  headerHeight: number;
  footerHeight: number;
  mapX: number;
  mapY: number;
  mapWidth: number;
  mapHeight: number;
  panelX: number;
  panelY: number;
  panelWidth: number;
  panelHeight: number;
  isSidePanel: boolean;
} {
  const { width: pageWidth, height: pageHeight } = getPaperDimensionsPt(paperSize, orientation);
  const margin = paperSize === 'A3' ? 28 : 22;
  const headerHeight = paperSize === 'A3' ? 58 : 50;
  const footerHeight = 28;
  const gap = 12;

  const contentTop = pageHeight - margin - headerHeight - 8;
  const contentBottom = margin + footerHeight + 8;
  const contentHeight = Math.max(200, contentTop - contentBottom);
  const contentWidth = pageWidth - margin * 2;

  if (orientation === 'landscape') {
    const panelWidth = paperSize === 'A3' ? 235 : 195;
    const mapWidth = contentWidth - panelWidth - gap;
    return {
      pageWidth,
      pageHeight,
      margin,
      headerHeight,
      footerHeight,
      mapX: margin,
      mapY: contentBottom,
      mapWidth,
      mapHeight: contentHeight,
      panelX: margin + mapWidth + gap,
      panelY: contentBottom,
      panelWidth,
      panelHeight: contentHeight,
      isSidePanel: true,
    };
  }

  const panelHeight = paperSize === 'A3' ? 215 : 175;
  const mapHeight = contentHeight - panelHeight - gap;
  return {
    pageWidth,
    pageHeight,
    margin,
    headerHeight,
    footerHeight,
    mapX: margin,
    mapY: contentBottom + panelHeight + gap,
    mapWidth: contentWidth,
    mapHeight,
    panelX: margin,
    panelY: contentBottom,
    panelWidth: contentWidth,
    panelHeight,
    isSidePanel: false,
  };
}

/**
 * Resolves active layer IDs and optional LegendDescriptors into normalized legend entries.
 */
export function resolveActiveLayerLegendEntries(
  activeLayerIds: string[],
  customLegends?: LegendDescriptor[],
): { descriptors: LegendDescriptor[]; entries: ResolvedLegendEntry[] } {
  const entries: ResolvedLegendEntry[] = [];
  const descriptors: LegendDescriptor[] = [];
  const seen = new Set<string>();

  if (Array.isArray(customLegends)) {
    for (const desc of customLegends) {
      if (!desc || !Array.isArray(desc.items)) continue;
      descriptors.push(desc);
      for (const item of desc.items.slice(0, 6)) {
        const key = `${desc.id}:${item.label}`;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({
          layerId: desc.id,
          label: `${desc.title}: ${item.label}`,
          colorHex: item.colour || '#0284c7',
          category: desc.classificationMethod || 'thematic',
        });
      }
    }
  }

  for (const rawId of activeLayerIds) {
    const canonical = resolveCanonicalId(rawId);
    if (seen.has(canonical)) continue;
    seen.add(canonical);

    const layer = getLayer(canonical);
    if (!layer) {
      entries.push({
        layerId: canonical,
        label: rawId.replace(/[_-]+/g, ' '),
        colorHex: '#0284c7',
        category: 'overlay',
      });
      continue;
    }

    const legendObj = typeof layer.legend === 'object' && layer.legend ? layer.legend : null;
    const primaryColor =
      (legendObj?.items?.[0]?.color && legendObj.items[0].color !== 'transparent'
        ? legendObj.items[0].color
        : null) ||
      (layer.style.outlineColor && layer.style.outlineColor !== 'transparent'
        ? layer.style.outlineColor
        : null) ||
      (layer.style.color && layer.style.color !== 'transparent' ? layer.style.color : '#0284c7');

    descriptors.push({
      id: layer.id,
      title: layer.name,
      type: LegendType.UNIQUE_VALUES,
      orientation: LegendOrientation.VERTICAL,
      items: (legendObj?.items ?? [{ label: layer.name, color: primaryColor }]).map((item, idx) => ({
        label: item.label,
        colour: item.color || primaryColor,
        index: idx,
        symbol: layer.geometryType === 'Point' ? 'circle' : 'square',
      })),
      footer: layer.attribution,
    });

    entries.push({
      layerId: layer.id,
      label: layer.name,
      colorHex: primaryColor,
      category: layer.category,
      attribution: layer.attribution,
    });
  }

  return { descriptors, entries };
}

function sanitizePdfText(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E°±²³·–—•]/g, ' ')
    .replace(/°/g, ' deg')
    .replace(/–|—/g, '-')
    .replace(/·|•/g, '|')
    .replace(/²/g, '2')
    .replace(/³/g, '3')
    .replace(/±/g, '+/-')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word.slice(0, maxChars);
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

/**
 * Builds the complete A4 or A3 cartographic PDF document bytes using pdf-lib.
 */
export async function buildCartographicPdfSheet(
  input: BuildCartographicPdfInput,
): Promise<Uint8Array> {
  const {
    PDFDocument,
    StandardFonts,
    rgb,
    pushGraphicsState,
    popGraphicsState,
    rectangle,
    clip,
    endPath,
  } = await import('pdf-lib');

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizePdfText(input.title));
  pdfDoc.setAuthor(sanitizePdfText(input.branding.displayName));
  pdfDoc.setCreator('CapeWise Cartographic Print Service');
  pdfDoc.setCreationDate(new Date(input.issuedAt));

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  const primary = rgb(
    input.branding.primaryRgb.r,
    input.branding.primaryRgb.g,
    input.branding.primaryRgb.b,
  );
  const surface900 = rgb(0.06, 0.09, 0.16);
  const surface700 = rgb(0.2, 0.25, 0.33);
  const surface500 = rgb(0.39, 0.45, 0.55);
  const border = rgb(0.82, 0.86, 0.9);
  const panelBg = rgb(0.97, 0.98, 0.99);
  const white = rgb(1, 1, 1);

  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, input.branding, {
    maxWidth: 34,
    maxHeight: 34,
  });

  const totalPages = input.dossierSummary ? 2 : 1;

  // -------------------------------------------------------------------------
  // Optional Page 1: Advisory Planning Dossier Summary (for PlanningPage.tsx)
  // -------------------------------------------------------------------------
  if (input.dossierSummary) {
    const summaryDims = getPaperDimensionsPt('A4', 'portrait');
    const summaryPage = pdfDoc.addPage([summaryDims.width, summaryDims.height]);
    const m = 28;

    summaryPage.drawRectangle({
      x: 0,
      y: summaryDims.height - 56,
      width: summaryDims.width,
      height: 56,
      color: primary,
    });

    let hx = m;
    if (embeddedLogo) {
      summaryPage.drawImage(embeddedLogo.image, {
        x: m,
        y: summaryDims.height - 28 - embeddedLogo.height / 2,
        width: embeddedLogo.width,
        height: embeddedLogo.height,
      });
      hx = m + embeddedLogo.width + 10;
    }

    summaryPage.drawText(sanitizePdfText(input.branding.displayNameUpper), {
      x: hx,
      y: summaryDims.height - 24,
      size: 12,
      font: fontBold,
      color: white,
    });
    summaryPage.drawText('ADVISORY PLANNING DOSSIER & CARTOGRAPHIC ANNEXURE', {
      x: hx,
      y: summaryDims.height - 40,
      size: 7.5,
      font: fontBold,
      color: rgb(0.9, 0.95, 1),
    });

    let cy = summaryDims.height - 80;
    summaryPage.drawText(sanitizePdfText(input.dossierSummary.title), {
      x: m,
      y: cy,
      size: 13,
      font: fontBold,
      color: surface900,
    });
    cy -= 16;
    summaryPage.drawText(
      sanitizePdfText(
        `Study Area: ${input.dossierSummary.geography} | Compiled: ${input.dossierSummary.createdAt || input.issuedAt}`,
      ),
      { x: m, y: cy, size: 8, font, color: surface500 },
    );
    cy -= 20;

    summaryPage.drawText('1. EXECUTIVE PLANNING SUMMARY (ADVISORY)', {
      x: m,
      y: cy,
      size: 9,
      font: fontBold,
      color: surface900,
    });
    cy -= 8;
    summaryPage.drawLine({
      start: { x: m, y: cy },
      end: { x: summaryDims.width - m, y: cy },
      color: border,
      thickness: 1,
    });
    cy -= 14;

    const summaryLines = wrapLines(input.dossierSummary.executiveSummary, 95, 8);
    for (const line of summaryLines) {
      summaryPage.drawText(line, { x: m, y: cy, size: 8.5, font, color: surface700 });
      cy -= 12;
    }
    cy -= 12;

    summaryPage.drawText('2. SPATIAL FINDINGS & POLICY RECOMMENDATIONS', {
      x: m,
      y: cy,
      size: 9,
      font: fontBold,
      color: surface900,
    });
    cy -= 8;
    summaryPage.drawLine({
      start: { x: m, y: cy },
      end: { x: summaryDims.width - m, y: cy },
      color: border,
      thickness: 1,
    });
    cy -= 14;

    for (const finding of input.dossierSummary.spatialFindings.slice(0, 8)) {
      const lines = wrapLines(`- ${finding}`, 92, 2);
      for (const line of lines) {
        if (cy < 150) break;
        summaryPage.drawText(line, { x: m + 4, y: cy, size: 8, font, color: surface700 });
        cy -= 11;
      }
      cy -= 3;
    }
    cy -= 10;

    if (input.dossierSummary.evidenceCitations.length > 0 && cy > 110) {
      summaryPage.drawText('3. EVIDENCE SOURCES & DATA CUSTODIANS', {
        x: m,
        y: cy,
        size: 9,
        font: fontBold,
        color: surface900,
      });
      cy -= 8;
      summaryPage.drawLine({
        start: { x: m, y: cy },
        end: { x: summaryDims.width - m, y: cy },
        color: border,
        thickness: 1,
      });
      cy -= 13;

      for (const cit of input.dossierSummary.evidenceCitations.slice(0, 6)) {
        if (cy < 62) break;
        const line = sanitizePdfText(
          `${cit.sourceName} | Custodian: ${cit.custodian} | Date: ${cit.date} | License: ${cit.license}`,
        ).slice(0, 105);
        summaryPage.drawText(line, { x: m, y: cy, size: 7, font, color: surface500 });
        cy -= 10;
      }
    }

    // Advisory footer
    summaryPage.drawRectangle({ x: 0, y: 0, width: summaryDims.width, height: 26, color: surface900 });
    const sealTag = input.seal ? ` | SEAL: ${input.seal.shortCode}` : '';
    summaryPage.drawText(
      sanitizePdfText(
        `${input.branding.displayNameUpper}${sealTag} | ADVISORY ONLY - NOT STATUTORY APPROVAL | PAGE 1 OF ${totalPages}`,
      ),
      { x: m, y: 9, size: 6.5, font: fontMono, color: rgb(0.84, 0.88, 0.92) },
    );
  }

  // -------------------------------------------------------------------------
  // Main Cartographic Map Sheet Page (A4 or A3, Portrait or Landscape)
  // -------------------------------------------------------------------------
  const layout = computeMapFrameLayout(input.paperSize, input.orientation);
  const page = pdfDoc.addPage([layout.pageWidth, layout.pageHeight]);

  // Header Banner
  page.drawRectangle({
    x: 0,
    y: layout.pageHeight - layout.headerHeight,
    width: layout.pageWidth,
    height: layout.headerHeight,
    color: primary,
  });

  let headerTextX = layout.margin;
  if (embeddedLogo) {
    page.drawImage(embeddedLogo.image, {
      x: layout.margin,
      y: layout.pageHeight - layout.headerHeight / 2 - embeddedLogo.height / 2,
      width: embeddedLogo.width,
      height: embeddedLogo.height,
    });
    headerTextX = layout.margin + embeddedLogo.width + 10;
  }

  page.drawText(sanitizePdfText(input.branding.displayNameUpper), {
    x: headerTextX,
    y: layout.pageHeight - 20,
    size: input.paperSize === 'A3' ? 11 : 9.5,
    font: fontBold,
    color: rgb(0.9, 0.95, 1),
  });
  page.drawText(sanitizePdfText(input.title).slice(0, 88), {
    x: headerTextX,
    y: layout.pageHeight - (input.paperSize === 'A3' ? 39 : 35),
    size: input.paperSize === 'A3' ? 14 : 11.5,
    font: fontBold,
    color: white,
  });

  const metaBadge = `${input.paperSize} ${input.orientation.toUpperCase()} | ${input.dpi} DPI | ${input.compositedFrame.scaleBar.scaleLabel}`;
  const metaWidth = fontMono.widthOfTextAtSize(metaBadge, 7.5);
  page.drawText(metaBadge, {
    x: layout.pageWidth - layout.margin - metaWidth,
    y: layout.pageHeight - 22,
    size: 7.5,
    font: fontMono,
    color: white,
  });
  const issuedLine = `ISSUED: ${input.issuedAt}`;
  const issuedWidth = fontMono.widthOfTextAtSize(issuedLine, 6.5);
  page.drawText(issuedLine, {
    x: layout.pageWidth - layout.margin - issuedWidth,
    y: layout.pageHeight - 36,
    size: 6.5,
    font: fontMono,
    color: rgb(0.88, 0.94, 1),
  });

  // -------------------------------------------------------------------------
  // Map Frame: Clipped Backdrop + Tiles + Projected Vector Parcels
  // -------------------------------------------------------------------------
  const backdropImage = await pdfDoc.embedPng(input.compositedFrame.backdropPng);

  page.pushOperators(
    pushGraphicsState(),
    rectangle(layout.mapX, layout.mapY, layout.mapWidth, layout.mapHeight),
    clip(),
    endPath(),
  );

  page.drawImage(backdropImage, {
    x: layout.mapX,
    y: layout.mapY,
    width: layout.mapWidth,
    height: layout.mapHeight,
  });

  // Composite fetched raster tiles if available
  for (const tile of input.compositedFrame.tiles) {
    try {
      const img =
        tile.contentType === 'image/png'
          ? await pdfDoc.embedPng(tile.bytes)
          : await pdfDoc.embedJpg(tile.bytes);
      page.drawImage(img, {
        x: layout.mapX + tile.normX * layout.mapWidth,
        y: layout.mapY + tile.normY * layout.mapHeight,
        width: tile.normWidth * layout.mapWidth,
        height: tile.normHeight * layout.mapHeight,
      });
    } catch {
      // Skip malformed tile bytes gracefully
    }
  }

  // Render projected cadastral parcel vector overlays
  const parcelOutline = rgb(0.88, 0.19, 0.34);
  for (const parcel of input.compositedFrame.parcels) {
    for (let i = 0; i < parcel.ring.length; i++) {
      const [x1n, y1n] = parcel.ring[i];
      const [x2n, y2n] = parcel.ring[(i + 1) % parcel.ring.length];
      page.drawLine({
        start: {
          x: layout.mapX + x1n * layout.mapWidth,
          y: layout.mapY + y1n * layout.mapHeight,
        },
        end: {
          x: layout.mapX + x2n * layout.mapWidth,
          y: layout.mapY + y2n * layout.mapHeight,
        },
        color: parcelOutline,
        thickness: 0.9,
      });
    }
    if (parcel.erfNumber) {
      const cx = layout.mapX + parcel.centroid[0] * layout.mapWidth;
      const cy = layout.mapY + parcel.centroid[1] * layout.mapHeight;
      if (
        cx > layout.mapX + 12 &&
        cx < layout.mapX + layout.mapWidth - 28 &&
        cy > layout.mapY + 12 &&
        cy < layout.mapY + layout.mapHeight - 12
      ) {
        page.drawText(sanitizePdfText(parcel.erfNumber).slice(0, 10), {
          x: cx - 8,
          y: cy - 3,
          size: 5.5,
          font: fontBold,
          color: surface900,
        });
      }
    }
  }

  // Center crosshair marker
  const mapCx = layout.mapX + layout.mapWidth / 2;
  const mapCy = layout.mapY + layout.mapHeight / 2;
  page.drawLine({
    start: { x: mapCx - 8, y: mapCy },
    end: { x: mapCx + 8, y: mapCy },
    color: primary,
    thickness: 1.2,
  });
  page.drawLine({
    start: { x: mapCx, y: mapCy - 8 },
    end: { x: mapCx, y: mapCy + 8 },
    color: primary,
    thickness: 1.2,
  });

  page.pushOperators(popGraphicsState());

  // Crisp map frame border
  page.drawRectangle({
    x: layout.mapX,
    y: layout.mapY,
    width: layout.mapWidth,
    height: layout.mapHeight,
    borderColor: surface900,
    borderWidth: 1.2,
  });

  // Corner WGS84 coordinate neatline labels
  const nwLabel = `${input.bounds.maxLat.toFixed(4)}, ${input.bounds.minLng.toFixed(4)}`;
  const seLabel = `${input.bounds.minLat.toFixed(4)}, ${input.bounds.maxLng.toFixed(4)}`;
  page.drawRectangle({
    x: layout.mapX + 4,
    y: layout.mapY + layout.mapHeight - 14,
    width: fontMono.widthOfTextAtSize(nwLabel, 6) + 6,
    height: 11,
    color: white,
    opacity: 0.88,
  });
  page.drawText(nwLabel, {
    x: layout.mapX + 7,
    y: layout.mapY + layout.mapHeight - 11,
    size: 6,
    font: fontMono,
    color: surface900,
  });

  const seW = fontMono.widthOfTextAtSize(seLabel, 6) + 6;
  page.drawRectangle({
    x: layout.mapX + layout.mapWidth - seW - 4,
    y: layout.mapY + 4,
    width: seW,
    height: 11,
    color: white,
    opacity: 0.88,
  });
  page.drawText(seLabel, {
    x: layout.mapX + layout.mapWidth - seW - 1,
    y: layout.mapY + 7,
    size: 6,
    font: fontMono,
    color: surface900,
  });

  // -------------------------------------------------------------------------
  // Bearing-Aligned North Arrow (top-right inside map frame)
  // -------------------------------------------------------------------------
  const compassRadius = 18;
  const compassX = layout.mapX + layout.mapWidth - 30;
  const compassY = layout.mapY + layout.mapHeight - 30;

  page.drawCircle({
    x: compassX,
    y: compassY,
    size: compassRadius,
    color: white,
    opacity: 0.92,
    borderColor: surface900,
    borderWidth: 0.9,
  });

  // Rotate arrow by -bearing so it points toward Geographic North
  const northRad = ((-input.bearing) * Math.PI) / 180;
  const sinN = Math.sin(northRad);
  const cosN = Math.cos(northRad);
  const tipX = compassX + sinN * 12;
  const tipY = compassY + cosN * 12;
  const tailX = compassX - sinN * 9;
  const tailY = compassY - cosN * 9;
  const wingLeftX = compassX - cosN * 4.5 - sinN * 3;
  const wingLeftY = compassY + sinN * 4.5 - cosN * 3;
  const wingRightX = compassX + cosN * 4.5 - sinN * 3;
  const wingRightY = compassY - sinN * 4.5 - cosN * 3;

  page.drawLine({ start: { x: tailX, y: tailY }, end: { x: tipX, y: tipY }, color: surface900, thickness: 1.5 });
  page.drawLine({ start: { x: wingLeftX, y: wingLeftY }, end: { x: tipX, y: tipY }, color: primary, thickness: 1.6 });
  page.drawLine({ start: { x: wingRightX, y: wingRightY }, end: { x: tipX, y: tipY }, color: surface900, thickness: 1.6 });
  page.drawText('N', {
    x: compassX - 3,
    y: compassY - 15,
    size: 7,
    font: fontBold,
    color: surface900,
  });

  // -------------------------------------------------------------------------
  // Geodesic Scale Bar (bottom-left inside map frame)
  // -------------------------------------------------------------------------
  const sb = input.compositedFrame.scaleBar;
  const sbPad = 8;
  const sbBoxW = sb.barWidthPt + 24;
  const sbBoxH = 30;
  const sbX = layout.mapX + sbPad;
  const sbY = layout.mapY + sbPad;

  page.drawRectangle({
    x: sbX,
    y: sbY,
    width: sbBoxW,
    height: sbBoxH,
    color: white,
    opacity: 0.92,
    borderColor: border,
    borderWidth: 0.7,
  });

  const barStartX = sbX + 10;
  const barY = sbY + 13;
  const segW = sb.barWidthPt / sb.segments;
  for (let s = 0; s < sb.segments; s++) {
    page.drawRectangle({
      x: barStartX + s * segW,
      y: barY,
      width: segW,
      height: 5,
      color: s % 2 === 0 ? surface900 : white,
      borderColor: surface900,
      borderWidth: 0.6,
    });
  }
  page.drawText('0', { x: barStartX - 1, y: barY + 7, size: 6, font: fontMono, color: surface900 });
  page.drawText(sb.halfLabel, {
    x: barStartX + sb.barWidthPt / 2 - 10,
    y: barY + 7,
    size: 6,
    font: fontMono,
    color: surface900,
  });
  page.drawText(sb.barLabel, {
    x: barStartX + sb.barWidthPt - 14,
    y: barY + 7,
    size: 6,
    font: fontMono,
    color: surface900,
  });
  page.drawText(`Scale ${sb.scaleLabel} (Geodesic)`, {
    x: barStartX,
    y: sbY + 4,
    size: 5.5,
    font: fontBold,
    color: surface500,
  });

  // -------------------------------------------------------------------------
  // Cartographic Info & Active-Layer Legend Panel
  // -------------------------------------------------------------------------
  page.drawRectangle({
    x: layout.panelX,
    y: layout.panelY,
    width: layout.panelWidth,
    height: layout.panelHeight,
    color: panelBg,
    borderColor: border,
    borderWidth: 0.9,
  });

  const { entries: legendEntries } = resolveActiveLayerLegendEntries(
    input.activeLayerIds,
    input.customLegends,
  );

  const [centerLng, centerLat] = input.compositedFrame.center;
  const lo19 = wgs84ToLo19(centerLng, centerLat);
  const lo19Formatted = formatLoDisplay(lo19);

  const px = layout.panelX + 10;
  let py = layout.panelY + layout.panelHeight - 16;

  if (layout.isSidePanel) {
    // Side panel (Landscape): Legend on top, CRS & Sheet Metadata below
    page.drawText('ACTIVE MAP LEGEND', { x: px, y: py, size: 8, font: fontBold, color: primary });
    py -= 6;
    page.drawLine({
      start: { x: px, y: py },
      end: { x: layout.panelX + layout.panelWidth - 10, y: py },
      color: border,
      thickness: 0.7,
    });
    py -= 13;

    if (legendEntries.length === 0) {
      page.drawText('Base cartographic grid only', { x: px, y: py, size: 7, font, color: surface500 });
      py -= 14;
    } else {
      const maxItems = input.paperSize === 'A3' ? 16 : 10;
      for (const entry of legendEntries.slice(0, maxItems)) {
        const swatchRgb = hexToRgbRatio(entry.colorHex);
        page.drawRectangle({
          x: px,
          y: py - 2,
          width: 9,
          height: 9,
          color: rgb(swatchRgb.r, swatchRgb.g, swatchRgb.b),
          borderColor: surface700,
          borderWidth: 0.5,
        });
        page.drawText(sanitizePdfText(entry.label).slice(0, 32), {
          x: px + 14,
          y: py,
          size: 7,
          font: fontBold,
          color: surface900,
        });
        py -= 13;
      }
    }

    // Coordinate Reference & Sheet Info block pinned near bottom of side panel
    let metaY = layout.panelY + 132;
    page.drawLine({
      start: { x: px, y: metaY + 12 },
      end: { x: layout.panelX + layout.panelWidth - 10, y: metaY + 12 },
      color: border,
      thickness: 0.7,
    });
    page.drawText('COORDINATE REFERENCE', { x: px, y: metaY, size: 7.5, font: fontBold, color: primary });
    metaY -= 12;
    page.drawText(`WGS84 (EPSG:4326):`, { x: px, y: metaY, size: 6.5, font: fontBold, color: surface500 });
    metaY -= 10;
    page.drawText(`${centerLng.toFixed(5)} E, ${centerLat.toFixed(5)} N`, {
      x: px,
      y: metaY,
      size: 7,
      font: fontMono,
      color: surface900,
    });
    metaY -= 13;
    page.drawText('Hartebeesthoek94 Lo19 (EPSG:2048):', {
      x: px,
      y: metaY,
      size: 6.5,
      font: fontBold,
      color: surface500,
    });
    metaY -= 10;
    page.drawText(sanitizePdfText(lo19Formatted).slice(0, 34), {
      x: px,
      y: metaY,
      size: 6.5,
      font: fontMono,
      color: surface900,
    });
    metaY -= 14;
    page.drawText(`Zoom: ${input.zoom.toFixed(1)} | Bearing: ${Math.round(input.bearing)} deg`, {
      x: px,
      y: metaY,
      size: 6.5,
      font: fontMono,
      color: surface700,
    });
    metaY -= 12;
    page.drawText(`Frame: ${input.compositedFrame.pixelWidth}x${input.compositedFrame.pixelHeight} px @ ${input.dpi} DPI`, {
      x: px,
      y: metaY,
      size: 6.5,
      font: fontMono,
      color: surface700,
    });

    if (input.compositedFrame.unavailableLayers.length > 0) {
      metaY -= 13;
      const names = input.compositedFrame.unavailableLayers.map((u) => u.layerName).join(', ');
      page.drawText(sanitizePdfText(`Omitted layers: ${names}`).slice(0, 36), {
        x: px,
        y: metaY,
        size: 6,
        font,
        color: rgb(0.75, 0.25, 0.15),
      });
    }

    if (input.seal) {
      metaY -= 15;
      page.drawText(`SEAL CODE: ${input.seal.shortCode}`, {
        x: px,
        y: metaY,
        size: 7,
        font: fontMono,
        color: primary,
      });
    }
  } else {
    // Bottom panel (Portrait): 2 columns (Left: Legend, Right: CRS & Sheet Metadata)
    const halfW = (layout.panelWidth - 28) / 2;
    const rightX = px + halfW + 12;

    page.drawText('ACTIVE MAP LEGEND', { x: px, y: py, size: 8, font: fontBold, color: primary });
    page.drawText('COORDINATE REFERENCE & SCALE', { x: rightX, y: py, size: 8, font: fontBold, color: primary });
    py -= 6;
    page.drawLine({
      start: { x: px, y: py },
      end: { x: layout.panelX + layout.panelWidth - 10, y: py },
      color: border,
      thickness: 0.7,
    });
    py -= 13;

    let ly = py;
    if (legendEntries.length === 0) {
      page.drawText('Base cartographic grid only', { x: px, y: ly, size: 7, font, color: surface500 });
    } else {
      for (const entry of legendEntries.slice(0, 8)) {
        const swatchRgb = hexToRgbRatio(entry.colorHex);
        page.drawRectangle({
          x: px,
          y: ly - 2,
          width: 9,
          height: 9,
          color: rgb(swatchRgb.r, swatchRgb.g, swatchRgb.b),
          borderColor: surface700,
          borderWidth: 0.5,
        });
        page.drawText(sanitizePdfText(entry.label).slice(0, 36), {
          x: px + 14,
          y: ly,
          size: 7,
          font: fontBold,
          color: surface900,
        });
        ly -= 13;
      }
    }

    let ry = py;
    page.drawText(`WGS84 (EPSG:4326): ${centerLng.toFixed(5)} E, ${centerLat.toFixed(5)} N`, {
      x: rightX,
      y: ry,
      size: 7,
      font: fontMono,
      color: surface900,
    });
    ry -= 13;
    page.drawText(`Lo19 (EPSG:2048): ${sanitizePdfText(lo19Formatted)}`, {
      x: rightX,
      y: ry,
      size: 6.5,
      font: fontMono,
      color: surface900,
    });
    ry -= 13;
    page.drawText(
      `Extent: [${input.bounds.minLng.toFixed(4)}, ${input.bounds.minLat.toFixed(4)}] to [${input.bounds.maxLng.toFixed(4)}, ${input.bounds.maxLat.toFixed(4)}]`,
      { x: rightX, y: ry, size: 6.2, font: fontMono, color: surface700 },
    );
    ry -= 13;
    page.drawText(
      `Scale: ${sb.scaleLabel} | Zoom: ${input.zoom.toFixed(1)} | Bearing: ${Math.round(input.bearing)} deg`,
      { x: rightX, y: ry, size: 6.5, font: fontMono, color: surface700 },
    );
    ry -= 13;
    page.drawText(
      `Print Frame: ${input.compositedFrame.pixelWidth}x${input.compositedFrame.pixelHeight} px @ ${input.dpi} DPI`,
      { x: rightX, y: ry, size: 6.5, font: fontMono, color: surface700 },
    );
    if (input.seal) {
      ry -= 14;
      page.drawText(
        `VERIFICATION SEAL: ${input.seal.shortCode} (SHA-256: ${input.seal.sha256Digest.slice(0, 16)}...)`,
        { x: rightX, y: ry, size: 6.5, font: fontMono, color: primary },
      );
    }
  }

  // -------------------------------------------------------------------------
  // Footer Bar with Branding & Optional Verification Short Code
  // -------------------------------------------------------------------------
  page.drawRectangle({
    x: 0,
    y: 0,
    width: layout.pageWidth,
    height: layout.footerHeight,
    color: surface900,
  });

  const footerLeft = input.seal
    ? `${input.branding.displayNameUpper} | VERIFICATION CODE: ${input.seal.shortCode} | SHA-256: ${input.seal.sha256Digest.slice(0, 16)}...`
    : `${input.branding.displayNameUpper} | CARTOGRAPHIC PRINT SHEET | EPSG:4326 & LO19`;
  page.drawText(sanitizePdfText(footerLeft), {
    x: layout.margin,
    y: 10,
    size: 6.5,
    font: fontMono,
    color: rgb(0.84, 0.88, 0.92),
  });

  const pageLabel = `PAGE ${totalPages} OF ${totalPages}`;
  const pageLabelW = fontMono.widthOfTextAtSize(pageLabel, 6.5);
  page.drawText(pageLabel, {
    x: layout.pageWidth - layout.margin - pageLabelW,
    y: 10,
    size: 6.5,
    font: fontMono,
    color: rgb(0.84, 0.88, 0.92),
  });

  return pdfDoc.save();
}
