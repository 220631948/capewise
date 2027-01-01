/**
 * ============================================================
 * FILE: src/services/cartographicPrintService.ts
 * PURPOSE:
 *   Client-side cartographic PDF print sheet composer for CapeWise GIS
 *   and Urban Planning Intelligence. Produces A4 and A3 portrait/landscape
 *   printable map sheets and structured planning dossier PDFs using
 *   dynamically loaded pdf-lib.
 *
 * RESPONSIBILITIES:
 *   - Dynamically import pdf-lib on demand so initial map chunks stay lean
 *   - Compute deterministic non-overlapping A4/A3 sheet layouts (header,
 *     map viewport frame, optional legend panel, and statutory footer)
 *   - Embed MapLibre canvas PNG snapshots with graceful vector fallback
 *   - Render vector title blocks with tenant branding via pdfBrandingAdapter
 *   - Render active-layer legends from LegendDescriptor items and the
 *     canonical mapLayerRegistry / ThematicStyles palettes with truncation
 *   - Render bearing-accurate vector north arrows and metric geodesic
 *     scale bars calibrated to viewport centre latitude and zoom
 *   - Render EPSG:4326 and Hartebeesthoek94 Lo19 (EPSG:2048) coordinate
 *     stamps while rejecting Null Island [0, 0]
 *   - Compose structured planning dossier PDFs replacing raw window.print()
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded client-side reporting engine consumed by PrintMapSheetModal
 *   on /app/map and the Advisory Planning Dossier export on /app/planning.
 *
 * KEY ELEMENTS:
 *   - getSheetDimensions, computeSheetLayout, computeFittedImageBounds
 *   - computeGeodesicScaleBar, computeNorthArrowGeometry, computeMapOverlayPlacements
 *   - formatCoordinateStamp, buildActiveLayerLegendItems
 *   - composeCartographicMapPdf, composePlanningDossierPdf
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamically imported inside async builders; type-only at top)
 *   - @/services/pdf/pdfTextLayout (sanitizePdfText, wrapTextLines, truncateText)
 *   - @/services/branding/pdfBrandingAdapter
 *   - @/services/coordinateTransformService
 *   - @/services/dossierStatutoryConstants
 *   - @/services/legendService (type-only: LegendDescriptor)
 *   - @/registry/mapLayerRegistry (getLayer, resolveCanonicalId)
 *   - @/components/map/ThematicStyles (getZoningLegendItems, getLandUseLegendItems)
 *   - @/types/domain (isNullIsland, isValidLngLat)
 *   - @/types/planning (type-only: AutomatedPlanningReport)
 *
 * DATA FLOW:
 *   Input: Sheet configuration, MapLibre snapshot data URL, viewport camera
 *     state, active layers / legend descriptors, tenant branding, or
 *     AutomatedPlanningReport payload.
 *   Output: { bytes: Uint8Array, filename: string, warnings: string[] }
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Derived geodesic scale and clamped map overlay placements
 *     from aspect-fitted snapshot bounds (falling back to mapFrame when
 *     snapshot capture fails) and measured statutory footer page labels
 *     dynamically before truncating coordinate stamps.
 *   - 2026-12-27: Delegated sanitizePdfText, wrapTextLines, and truncateText to
 *     the shared pure module src/services/pdf/pdfTextLayout.ts.
 *   - 2026-12-26: Initial creation of client-side cartographic print sheet
 *     composer and planning dossier PDF generator.
 *
 * AI AGENT NOTES:
 *   - Never convert `await import('pdf-lib')` to a static runtime import;
 *     only `import type` is permitted at module scope so `qa:lazy-chunks`
 *     stays green.
 *   - Always reject Null Island [0, 0] before calling wgs84ToLo19.
 * ============================================================
 */

import type { PDFDocument, PDFFont, PDFPage, RGB } from 'pdf-lib';
import {
  sanitizePdfText,
  truncateText,
  wrapTextLines,
} from '@/services/pdf/pdfTextLayout';
import {
  buildBrandedFilename,
  embedBrandingLogoInPdf,
  hexToRgbRatio,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import {
  formatLoDisplay,
  wgs84ToLo19,
  type Lo19Coordinates,
} from '@/services/coordinateTransformService';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';
import type { LegendDescriptor } from '@/services/legendService';
import { getLayer, resolveCanonicalId } from '@/registry/mapLayerRegistry';
import {
  getLandUseLegendItems,
  getZoningLegendItems,
} from '@/components/map/ThematicStyles';
import { isNullIsland, isValidLngLat } from '@/types/domain';
import type { AutomatedPlanningReport } from '@/types/planning';

// ============================================================================
// Types
// ============================================================================

export type PrintPaperSize = 'A4' | 'A3';
export type PrintOrientation = 'portrait' | 'landscape';

export interface SheetDimensions {
  width: number;
  height: number;
  widthMm: number;
  heightMm: number;
}

export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SheetLayout {
  paperSize: PrintPaperSize;
  orientation: PrintOrientation;
  width: number;
  height: number;
  margin: number;
  header: LayoutBox;
  mapFrame: LayoutBox;
  legendPanel: LayoutBox | null;
  footer: LayoutBox;
}

export interface GeodesicScaleBarResult {
  distanceMeters: number;
  label: string;
  halfLabel: string;
  barWidthPt: number;
  segments: number;
  representativeFraction: number;
  metersPerPt: number;
}

export interface NorthArrowPoint {
  x: number;
  y: number;
}

export interface NorthArrowGeometry {
  bearingDeg: number;
  rotationRad: number;
  tip: NorthArrowPoint;
  rightWing: NorthArrowPoint;
  tailNotch: NorthArrowPoint;
  leftWing: NorthArrowPoint;
  labelAnchor: NorthArrowPoint;
}

export interface CoordinateStampResult {
  longitude: number;
  latitude: number;
  wgs84Label: string;
  lo19Label: string;
  lo19: Lo19Coordinates;
}

export interface CartographicLegendEntry {
  label: string;
  colour: string;
  outline?: boolean;
  groupTitle?: string;
}

export interface CartographicLegendSummary {
  entries: CartographicLegendEntry[];
  totalAvailable: number;
  truncatedCount: number;
}

export interface CartographicMapSheetOptions {
  paperSize: PrintPaperSize;
  orientation: PrintOrientation;
  title: string;
  subtitle?: string;
  notes?: string;
  contextLabel?: string;
  generatedAt?: string;
  /** PNG data URL (`data:image/png;base64,...`) captured from MapLibre canvas. */
  mapSnapshotDataUrl?: string | null;
  /** Viewport centre in EPSG:4326 `[longitude, latitude]`. */
  center: [number, number];
  /** Active MapLibre zoom level (0–24). */
  zoom: number;
  /** Active MapLibre camera bearing in degrees (0 = North up, clockwise). */
  bearing?: number;
  /** CSS pixel width of the captured map canvas for accurate geodesic scaling. */
  canvasWidthPx?: number;
  /** CSS pixel height of the captured map canvas. */
  canvasHeightPx?: number;
  /** Active layer IDs currently enabled on the map. */
  activeLayers?: string[];
  /** Optional thematic legend descriptors from LegendService. */
  legendDescriptors?: LegendDescriptor[];
  showLegend?: boolean;
  showScaleBar?: boolean;
  showNorthArrow?: boolean;
  showCoordinateStamp?: boolean;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  enterpriseEligible?: boolean;
  /** Optional injected fetch for deterministic logo tests. */
  fetchImpl?: typeof fetch;
}

export interface PlanningDossierSheetOptions {
  report: AutomatedPlanningReport;
  /** Optional parcel context */
  parcelErf?: string;
  parcelSuburb?: string;
  parcelZoning?: string;
  /** Optional parcel/geography centre in EPSG:4326 `[longitude, latitude]`. */
  center?: [number, number] | null;
  /** Optional PNG data URL map preview. */
  mapSnapshotDataUrl?: string | null;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  enterpriseEligible?: boolean;
  fetchImpl?: typeof fetch;
}

export interface ComposedPdfResult {
  bytes: Uint8Array;
  filename: string;
  warnings: string[];
}

export interface MapOverlayPlacements {
  northArrow: {
    box: LayoutBox;
    centerX: number;
    centerY: number;
  };
  scaleBar: {
    box: LayoutBox;
  };
}

// ============================================================================
// Constants & Pure Cartographic Helpers
// ============================================================================

const ISO_PORTRAIT_DIMENSIONS: Record<
  PrintPaperSize,
  { width: number; height: number; widthMm: number; heightMm: number }
> = {
  A4: { width: 595.28, height: 841.89, widthMm: 210, heightMm: 297 },
  A3: { width: 841.89, height: 1190.55, widthMm: 297, heightMm: 420 },
};

const EARTH_RADIUS_M = 6378137.0;
const MAPLIBRE_TILE_SIZE_PX = 512;
const NICE_SCALE_DISTANCES_M = [
  1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000,
  20000, 25000, 50000, 100000, 200000, 500000,
] as const;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const MAP_SNAPSHOT_INNER_PAD_PT = 2;
const NORTH_ARROW_BOX_SIZE_PT = 46;
const NORTH_ARROW_INSET_PT = 8;
const SCALE_BAR_PAD_X_PT = 8;
const SCALE_BAR_MIN_WIDTH_PT = 118;
const SCALE_BAR_HEIGHT_PT = 32;
const SCALE_BAR_INSET_PT = 10;
const FOOTER_LABEL_GUTTER_PT = 12;
const FOOTER_MIN_COORD_WIDTH_PT = 40;

export { sanitizePdfText };

export function getSheetDimensions(
  paperSize: PrintPaperSize,
  orientation: PrintOrientation
): SheetDimensions {
  const base = ISO_PORTRAIT_DIMENSIONS[paperSize];
  if (orientation === 'landscape') {
    return {
      width: base.height,
      height: base.width,
      widthMm: base.heightMm,
      heightMm: base.widthMm,
    };
  }
  return { ...base };
}

/**
 * Computes deterministic, non-overlapping layout regions in PDF coordinates
 * (origin at bottom-left, Y increasing upward).
 */
export function computeSheetLayout(options: {
  paperSize: PrintPaperSize;
  orientation: PrintOrientation;
  showLegend: boolean;
  hasSubtitleOrNotes?: boolean;
}): SheetLayout {
  const dims = getSheetDimensions(options.paperSize, options.orientation);
  const margin = options.paperSize === 'A3' ? 32 : 24;
  const gap = options.paperSize === 'A3' ? 12 : 10;

  const contentWidth = dims.width - margin * 2;
  const headerHeight = options.hasSubtitleOrNotes ? 74 : 62;
  const footerHeight = options.paperSize === 'A3' ? 54 : 50;

  const header: LayoutBox = {
    x: margin,
    y: dims.height - margin - headerHeight,
    width: contentWidth,
    height: headerHeight,
  };

  const footer: LayoutBox = {
    x: margin,
    y: margin,
    width: contentWidth,
    height: footerHeight,
  };

  const bodyBottom = footer.y + footer.height + gap;
  const bodyTop = header.y - gap;
  const bodyHeight = Math.max(120, bodyTop - bodyBottom);

  let mapFrame: LayoutBox;
  let legendPanel: LayoutBox | null = null;

  if (!options.showLegend) {
    mapFrame = {
      x: margin,
      y: bodyBottom,
      width: contentWidth,
      height: bodyHeight,
    };
  } else if (options.orientation === 'landscape') {
    const legendWidth = Math.min(
      options.paperSize === 'A3' ? 230 : 185,
      Math.round(contentWidth * 0.25)
    );
    const mapWidth = contentWidth - legendWidth - gap;
    mapFrame = {
      x: margin,
      y: bodyBottom,
      width: mapWidth,
      height: bodyHeight,
    };
    legendPanel = {
      x: margin + mapWidth + gap,
      y: bodyBottom,
      width: legendWidth,
      height: bodyHeight,
    };
  } else {
    const legendHeight = Math.min(
      options.paperSize === 'A3' ? 180 : 138,
      Math.round(bodyHeight * 0.24)
    );
    const mapHeight = bodyHeight - legendHeight - gap;
    legendPanel = {
      x: margin,
      y: bodyBottom,
      width: contentWidth,
      height: legendHeight,
    };
    mapFrame = {
      x: margin,
      y: bodyBottom + legendHeight + gap,
      width: contentWidth,
      height: mapHeight,
    };
  }

  return {
    paperSize: options.paperSize,
    orientation: options.orientation,
    width: dims.width,
    height: dims.height,
    margin,
    header,
    mapFrame,
    legendPanel,
    footer,
  };
}

/**
 * Computes the aspect-ratio-preserving contain-fit rectangle `(x, y, width, height)`
 * for an embedded snapshot inside `frame` with symmetric `innerPad`, preserving
 * the full captured map extent without cropping.
 */
export function computeFittedImageBounds(
  frame: LayoutBox,
  imageWidth: number,
  imageHeight: number,
  innerPad = MAP_SNAPSHOT_INNER_PAD_PT
): LayoutBox {
  const safePad = Math.max(0, Number.isFinite(innerPad) ? innerPad : 0);
  const availW = Math.max(1, frame.width - safePad * 2);
  const availH = Math.max(1, frame.height - safePad * 2);
  const safeImgW = Math.max(1, Number.isFinite(imageWidth) && imageWidth > 0 ? imageWidth : 1);
  const safeImgH = Math.max(1, Number.isFinite(imageHeight) && imageHeight > 0 ? imageHeight : 1);
  const imgScale = Math.min(availW / safeImgW, availH / safeImgH);
  const width = safeImgW * imgScale;
  const height = safeImgH * imgScale;
  const x = frame.x + safePad + (availW - width) / 2;
  const y = frame.y + safePad + (availH - height) / 2;
  return { x, y, width, height };
}

/**
 * Computes clamped bounding boxes for the top-right north arrow badge and
 * bottom-left geodesic scale bar badge anchored inside `bounds`.
 */
export function computeMapOverlayPlacements(
  bounds: LayoutBox,
  scaleBar: Pick<GeodesicScaleBarResult, 'barWidthPt'>
): MapOverlayPlacements {
  const northPreferredX =
    bounds.x + bounds.width - NORTH_ARROW_INSET_PT - NORTH_ARROW_BOX_SIZE_PT;
  const northPreferredY =
    bounds.y + bounds.height - NORTH_ARROW_INSET_PT - NORTH_ARROW_BOX_SIZE_PT;
  const northX = Math.max(
    bounds.x,
    Math.min(northPreferredX, bounds.x + bounds.width - NORTH_ARROW_BOX_SIZE_PT)
  );
  const northY = Math.max(
    bounds.y,
    Math.min(northPreferredY, bounds.y + bounds.height - NORTH_ARROW_BOX_SIZE_PT)
  );

  const scaleBoxWidth = Math.max(
    scaleBar.barWidthPt + SCALE_BAR_PAD_X_PT * 2,
    SCALE_BAR_MIN_WIDTH_PT
  );
  const scalePreferredX = bounds.x + SCALE_BAR_INSET_PT;
  const scalePreferredY = bounds.y + SCALE_BAR_INSET_PT;
  const scaleX = Math.max(
    bounds.x,
    Math.min(scalePreferredX, bounds.x + bounds.width - scaleBoxWidth)
  );
  const scaleY = Math.max(
    bounds.y,
    Math.min(scalePreferredY, bounds.y + bounds.height - SCALE_BAR_HEIGHT_PT)
  );

  return {
    northArrow: {
      box: {
        x: northX,
        y: northY,
        width: NORTH_ARROW_BOX_SIZE_PT,
        height: NORTH_ARROW_BOX_SIZE_PT,
      },
      centerX: northX + NORTH_ARROW_BOX_SIZE_PT / 2,
      centerY: northY + NORTH_ARROW_BOX_SIZE_PT / 2,
    },
    scaleBar: {
      box: {
        x: scaleX,
        y: scaleY,
        width: scaleBoxWidth,
        height: SCALE_BAR_HEIGHT_PT,
      },
    },
  };
}

/**
 * Formats a metric distance cleanly in metres or kilometres.
 */
export function formatMetricDistance(distanceMeters: number): string {
  if (distanceMeters >= 1000) {
    const km = distanceMeters / 1000;
    return Number.isInteger(km) ? `${km} km` : `${km.toFixed(1)} km`;
  }
  return `${Math.round(distanceMeters)} m`;
}

/**
 * Computes a geodesic metric scale bar calibrated to viewport centre latitude,
 * MapLibre zoom level (512px world tile convention), and embedded map width.
 */
export function computeGeodesicScaleBar(params: {
  latitude: number;
  zoom: number;
  mapFrameWidthPt: number;
  canvasWidthPx?: number;
  maxBarWidthPt?: number;
}): GeodesicScaleBarResult {
  const safeLat = Math.max(-85, Math.min(85, Number.isFinite(params.latitude) ? params.latitude : -33.9249));
  const safeZoom = Math.max(0, Math.min(24, Number.isFinite(params.zoom) ? params.zoom : 13));
  const mapWidthPt = Math.max(40, params.mapFrameWidthPt);
  const maxBarWidthPt = Math.max(
    48,
    Math.min(params.maxBarWidthPt ?? 150, mapWidthPt * 0.35)
  );

  // MapLibre GL JS uses 512px world tiles at zoom 0
  const latRad = (safeLat * Math.PI) / 180;
  const metersPerCssPx =
    (2 * Math.PI * EARTH_RADIUS_M * Math.cos(latRad)) /
    (MAPLIBRE_TILE_SIZE_PX * Math.pow(2, safeZoom));

  const effectiveCanvasWidthPx =
    params.canvasWidthPx && Number.isFinite(params.canvasWidthPx) && params.canvasWidthPx > 0
      ? params.canvasWidthPx
      : mapWidthPt * (96 / 72);

  const groundWidthMeters = metersPerCssPx * effectiveCanvasWidthPx;
  const metersPerPt = Math.max(1e-6, groundWidthMeters / mapWidthPt);
  const maxDistanceMeters = metersPerPt * maxBarWidthPt;

  let chosenMeters: number = NICE_SCALE_DISTANCES_M[0];
  for (const candidate of NICE_SCALE_DISTANCES_M) {
    if (candidate <= maxDistanceMeters) {
      chosenMeters = candidate;
    } else {
      break;
    }
  }

  const barWidthPt = Math.max(
    24,
    Math.min(maxBarWidthPt, chosenMeters / metersPerPt)
  );

  // 1 PDF point = 1/72 inch = 0.0003527778 metres on paper
  const METERS_PER_PDF_PT_ON_PAPER = 0.0254 / 72;
  const representativeFraction = Math.max(
    1,
    Math.round(metersPerPt / METERS_PER_PDF_PT_ON_PAPER)
  );

  return {
    distanceMeters: chosenMeters,
    label: formatMetricDistance(chosenMeters),
    halfLabel: formatMetricDistance(chosenMeters / 2),
    barWidthPt,
    segments: 4,
    representativeFraction,
    metersPerPt,
  };
}

/**
 * Computes rotated north arrow vertices in PDF space (Y upward) centred at (0,0)
 * for a given MapLibre bearing in degrees.
 *
 * When MapLibre rotates the camera clockwise by `bearingDeg`, geographic North
 * points `-bearingDeg` clockwise (i.e. `+bearingDeg` counter-clockwise) from
 * vertical up in standard Cartesian / PDF coordinates.
 */
export function computeNorthArrowGeometry(
  bearingDeg: number,
  radiusPt = 14
): NorthArrowGeometry {
  const normalized = Number.isFinite(bearingDeg) ? bearingDeg : 0;
  const rotationRad = (normalized * Math.PI) / 180;
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);

  const rotate = (px: number, py: number): NorthArrowPoint => ({
    x: Number((px * cos - py * sin).toFixed(4)),
    y: Number((px * sin + py * cos).toFixed(4)),
  });

  const tip = rotate(0, radiusPt);
  const rightWing = rotate(radiusPt * 0.42, -radiusPt * 0.62);
  const tailNotch = rotate(0, -radiusPt * 0.25);
  const leftWing = rotate(-radiusPt * 0.42, -radiusPt * 0.62);
  const labelAnchor = rotate(0, radiusPt + 7);

  return {
    bearingDeg: normalized,
    rotationRad,
    tip,
    rightWing,
    tailNotch,
    leftWing,
    labelAnchor,
  };
}

/**
 * Validates an EPSG:4326 `[longitude, latitude]` coordinate (rejecting Null
 * Island `[0, 0]` and out-of-range coordinates) and formats both WGS84 and
 * Hartebeesthoek94 Lo19 (`EPSG:2048`) labels.
 */
export function formatCoordinateStamp(
  center: [number, number]
): CoordinateStampResult {
  const [lng, lat] = center;
  if (isNullIsland([lng, lat])) {
    throw new Error('Null Island [0, 0] rejected for cartographic coordinate stamp.');
  }
  if (!isValidLngLat([lng, lat])) {
    throw new Error(`Coordinates [${lng}, ${lat}] exceed valid EPSG:4326 bounds.`);
  }

  const lo19 = wgs84ToLo19(lng, lat);
  const lngDir = lng >= 0 ? 'E' : 'W';
  const latDir = lat >= 0 ? 'N' : 'S';
  const wgs84Label = `EPSG:4326 [${lng.toFixed(5)}, ${lat.toFixed(5)}] (${Math.abs(lat).toFixed(4)} deg ${latDir}, ${Math.abs(lng).toFixed(4)} deg ${lngDir})`;
  const lo19Label = `EPSG:2048 ${formatLoDisplay(lo19)}`;

  return {
    longitude: lng,
    latitude: lat,
    wgs84Label,
    lo19Label,
    lo19,
  };
}

/**
 * Builds a normalized list of legend swatches from LegendDescriptor items and
 * active map layer IDs, truncating cleanly when items exceed `maxItems`.
 */
export function buildActiveLayerLegendItems(
  activeLayers: string[] = [],
  legendDescriptors: LegendDescriptor[] = [],
  maxItems = 18
): CartographicLegendSummary {
  const allEntries: CartographicLegendEntry[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (entry: CartographicLegendEntry) => {
    const key = `${entry.groupTitle ?? ''}::${entry.label}`.toLowerCase();
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    allEntries.push(entry);
  };

  // 1. Explicit thematic LegendDescriptor items from LegendService
  for (const descriptor of legendDescriptors) {
    for (const item of descriptor.items) {
      pushUnique({
        label: item.label,
        colour: item.colour || '#0e98d9',
        groupTitle: descriptor.title,
      });
    }
  }

  // 2. Active registry layers (deduplicated via canonical ID)
  const canonicalSeen = new Set<string>();
  for (const rawId of activeLayers) {
    const canonicalId = resolveCanonicalId(rawId);
    if (canonicalSeen.has(canonicalId)) continue;
    canonicalSeen.add(canonicalId);

    if (canonicalId === 'zoning_dms') {
      for (const zItem of getZoningLegendItems()) {
        pushUnique({
          label: zItem.label,
          colour: zItem.color,
          groupTitle: 'Property Zoning (DMS)',
        });
      }
      continue;
    }

    if (
      canonicalId === 'single_residential' ||
      canonicalId === 'general_business' ||
      canonicalId === 'mixed_land_use' ||
      canonicalId === 'public_open_space' ||
      canonicalId === 'municipal_utility_reserves' ||
      canonicalId === 'private_business_property'
    ) {
      const landUseItems = getLandUseLegendItems();
      const layerDef = getLayer(canonicalId);
      const matched = landUseItems.find((item) =>
        layerDef?.name
          ? item.label.toLowerCase().includes(layerDef.name.toLowerCase().split(' ')[0])
          : false
      );
      pushUnique({
        label: layerDef?.name ?? canonicalId,
        colour: matched?.color ?? layerDef?.style?.color ?? '#0e98d9',
        groupTitle: 'Land Use Overlay',
      });
      continue;
    }

    const layerDef = getLayer(canonicalId);
    if (!layerDef) {
      pushUnique({
        label: rawId.replace(/[_-]+/g, ' '),
        colour: '#0e98d9',
        groupTitle: 'Active Layer',
      });
      continue;
    }

    const outlineOnly = (layerDef.style?.fillOpacity ?? 1) === 0;
    if (layerDef.legend && typeof layerDef.legend !== 'string' && layerDef.legend.items.length > 0) {
      for (const item of layerDef.legend.items) {
        pushUnique({
          label: item.label,
          colour: item.color || layerDef.style?.color || '#0e98d9',
          outline: outlineOnly,
          groupTitle: layerDef.name,
        });
      }
    } else {
      pushUnique({
        label: layerDef.name,
        colour: layerDef.style?.color || '#0e98d9',
        outline: outlineOnly,
        groupTitle: layerDef.category,
      });
    }
  }

  const limit = Math.max(1, maxItems);
  const entries = allEntries.slice(0, limit);
  const truncatedCount = Math.max(0, allEntries.length - entries.length);

  return {
    entries,
    totalAvailable: allEntries.length,
    truncatedCount,
  };
}

// ============================================================================
// Internal PDF Drawing Helpers
// ============================================================================

function decodePngDataUrl(dataUrl?: string | null): Uint8Array | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  const prefix = 'data:image/png;base64,';
  if (!trimmed.startsWith(prefix)) return null;
  const base64 = trimmed.slice(prefix.length);
  if (!base64) return null;

  try {
    let bytes: Uint8Array;
    if (typeof Buffer !== 'undefined') {
      bytes = new Uint8Array(Buffer.from(base64, 'base64'));
    } else {
      const binary = atob(base64);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
    }
    if (bytes.byteLength < PNG_SIGNATURE.length) return null;
    for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
      if (bytes[i] !== PNG_SIGNATURE[i]) return null;
    }
    return bytes;
  } catch {
    return null;
  }
}

type RgbFactory = (r: number, g: number, b: number) => RGB;

interface SheetPalette {
  accent: RGB;
  accentDark: RGB;
  paper: RGB;
  panelBg: RGB;
  border: RGB;
  borderStrong: RGB;
  inkDark: RGB;
  inkMuted: RGB;
  white: RGB;
}

function createSheetPalette(
  rgb: RgbFactory,
  branding: ResolvedPdfBranding
): SheetPalette {
  return {
    accent: rgb(branding.primaryRgb.r, branding.primaryRgb.g, branding.primaryRgb.b),
    accentDark: rgb(
      branding.primaryDarkRgb.r,
      branding.primaryDarkRgb.g,
      branding.primaryDarkRgb.b
    ),
    paper: rgb(1, 1, 1),
    panelBg: rgb(0.965, 0.973, 0.984),
    border: rgb(0.82, 0.85, 0.89),
    borderStrong: rgb(0.18, 0.23, 0.30),
    inkDark: rgb(0.08, 0.12, 0.18),
    inkMuted: rgb(0.38, 0.44, 0.52),
    white: rgb(1, 1, 1),
  };
}

async function drawSharedCartographicHeader(params: {
  pdfDoc: PDFDocument;
  page: PDFPage;
  box: LayoutBox;
  title: string;
  subtitle?: string;
  contextLabel?: string;
  dateLabel: string;
  scaleLabel?: string;
  branding: ResolvedPdfBranding;
  palette: SheetPalette;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  fontMono: PDFFont;
  fetchImpl?: typeof fetch;
  warnings: string[];
}): Promise<void> {
  const {
    pdfDoc,
    page,
    box,
    title,
    subtitle,
    contextLabel,
    dateLabel,
    scaleLabel,
    branding,
    palette,
    fontRegular,
    fontBold,
    fontMono,
    fetchImpl,
    warnings,
  } = params;

  // Header container + top accent rule
  page.drawRectangle({
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    color: palette.panelBg,
    borderColor: palette.border,
    borderWidth: 1,
  });
  page.drawRectangle({
    x: box.x,
    y: box.y + box.height - 4,
    width: box.width,
    height: 4,
    color: palette.accent,
  });

  // Tenant logo or canonical badge box on left
  const badgeSize = 34;
  const badgeX = box.x + 10;
  const badgeY = box.y + (box.height - 4 - badgeSize) / 2;

  let logoDrawn = false;
  if (branding.isWhiteLabeled && (branding.logoPngBytes || branding.logoUrl)) {
    const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, branding, {
      maxWidth: badgeSize,
      maxHeight: badgeSize,
      fetchImpl,
    });
    if (embeddedLogo) {
      const logoX = badgeX + (badgeSize - embeddedLogo.width) / 2;
      const logoY = badgeY + (badgeSize - embeddedLogo.height) / 2;
      page.drawImage(embeddedLogo.image, {
        x: logoX,
        y: logoY,
        width: embeddedLogo.width,
        height: embeddedLogo.height,
      });
      logoDrawn = true;
    } else {
      warnings.push('Tenant logo could not be fetched or decoded; rendered agency badge instead.');
    }
  }

  if (!logoDrawn) {
    page.drawRectangle({
      x: badgeX,
      y: badgeY,
      width: badgeSize,
      height: badgeSize,
      color: palette.accent,
    });
    const badgeText = sanitizePdfText(branding.badgeText).slice(0, 3);
    const badgeTextWidth = fontBold.widthOfTextAtSize(badgeText, 12);
    page.drawText(badgeText, {
      x: badgeX + (badgeSize - badgeTextWidth) / 2,
      y: badgeY + 11,
      size: 12,
      font: fontBold,
      color: palette.white,
    });
  }

  // Right metadata column
  const metaWidth = Math.min(195, box.width * 0.34);
  const metaX = box.x + box.width - metaWidth - 10;
  const titleX = badgeX + badgeSize + 10;
  const titleMaxWidth = Math.max(120, metaX - titleX - 10);

  // Agency kicker
  page.drawText(
    truncateText(branding.displayNameUpper, fontBold, 7, titleMaxWidth),
    {
      x: titleX,
      y: box.y + box.height - 17,
      size: 7,
      font: fontBold,
      color: palette.accentDark,
    }
  );

  // Main sheet title
  page.drawText(truncateText(title, fontBold, 13.5, titleMaxWidth), {
    x: titleX,
    y: box.y + box.height - 34,
    size: 13.5,
    font: fontBold,
    color: palette.inkDark,
  });

  // Optional subtitle / notes
  if (subtitle && subtitle.trim().length > 0) {
    page.drawText(truncateText(subtitle, fontRegular, 8, titleMaxWidth), {
      x: titleX,
      y: box.y + box.height - 48,
      size: 8,
      font: fontRegular,
      color: palette.inkMuted,
    });
  }

  if (contextLabel && contextLabel.trim().length > 0) {
    page.drawText(
      truncateText(`Context: ${contextLabel}`, fontMono, 7, titleMaxWidth),
      {
        x: titleX,
        y: box.y + 8,
        size: 7,
        font: fontMono,
        color: palette.inkMuted,
      }
    );
  }

  // Vertical divider before metadata block
  page.drawLine({
    start: { x: metaX - 6, y: box.y + 8 },
    end: { x: metaX - 6, y: box.y + box.height - 10 },
    thickness: 0.75,
    color: palette.border,
  });

  page.drawText(
    truncateText(`DATE: ${dateLabel}`, fontMono, 7.2, metaWidth),
    {
      x: metaX,
      y: box.y + box.height - 19,
      size: 7.2,
      font: fontMono,
      color: palette.inkDark,
    }
  );

  if (scaleLabel) {
    page.drawText(truncateText(scaleLabel, fontMono, 7.2, metaWidth), {
      x: metaX,
      y: box.y + box.height - 32,
      size: 7.2,
      font: fontMono,
      color: palette.inkDark,
    });
  }

  page.drawText(
    truncateText('CRS: EPSG:4326 / Lo19 (EPSG:2048)', fontMono, 6.8, metaWidth),
    {
      x: metaX,
      y: box.y + 10,
      size: 6.8,
      font: fontMono,
      color: palette.inkMuted,
    }
  );
}

function drawSharedStatutoryFooter(params: {
  page: PDFPage;
  box: LayoutBox;
  branding: ResolvedPdfBranding;
  palette: SheetPalette;
  fontRegular: PDFFont;
  fontMono: PDFFont;
  coordinateStamp: CoordinateStampResult | null;
  pageLabel: string;
}): void {
  const {
    page,
    box,
    branding,
    palette,
    fontRegular,
    fontMono,
    coordinateStamp,
    pageLabel,
  } = params;

  page.drawRectangle({
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    color: palette.panelBg,
    borderColor: palette.border,
    borderWidth: 0.75,
  });

  const padX = 8;
  const innerWidth = box.width - padX * 2;
  let textY = box.y + box.height - 12;

  const pageLabelClean = sanitizePdfText(pageLabel);
  const pageLabelWidth = fontMono.widthOfTextAtSize(pageLabelClean, 6.8);
  const coordMaxWidth = Math.max(
    FOOTER_MIN_COORD_WIDTH_PT,
    innerWidth - pageLabelWidth - FOOTER_LABEL_GUTTER_PT
  );

  if (coordinateStamp) {
    const coordLine = `${coordinateStamp.wgs84Label}   |   ${coordinateStamp.lo19Label}`;
    page.drawText(truncateText(coordLine, fontMono, 6.8, coordMaxWidth), {
      x: box.x + padX,
      y: textY,
      size: 6.8,
      font: fontMono,
      color: palette.inkDark,
    });
  } else {
    page.drawText(
      truncateText('Coordinate stamp omitted or unavailable', fontMono, 6.8, coordMaxWidth),
      {
        x: box.x + padX,
        y: textY,
        size: 6.8,
        font: fontMono,
        color: palette.inkMuted,
      }
    );
  }

  page.drawText(pageLabelClean, {
    x: box.x + box.width - padX - pageLabelWidth,
    y: textY,
    size: 6.8,
    font: fontMono,
    color: palette.inkMuted,
  });

  textY -= 10;
  const disclaimer = branding.customDisclaimer ?? DOSSIER_STATUTORY_DISCLAIMER;
  const lines = wrapTextLines(disclaimer, fontRegular, 6.2, innerWidth, 3);
  for (const line of lines) {
    page.drawText(line, {
      x: box.x + padX,
      y: textY,
      size: 6.2,
      font: fontRegular,
      color: palette.inkMuted,
    });
    textY -= 8.2;
  }
}

function drawNorthArrowOverlay(params: {
  page: PDFPage;
  centerX: number;
  centerY: number;
  bearingDeg: number;
  palette: SheetPalette;
  fontBold: PDFFont;
  fontMono: PDFFont;
}): void {
  const { page, centerX, centerY, bearingDeg, palette, fontBold, fontMono } = params;
  const boxSize = NORTH_ARROW_BOX_SIZE_PT;
  const boxX = centerX - boxSize / 2;
  const boxY = centerY - boxSize / 2;

  // Crisp backing badge inside map corner
  page.drawRectangle({
    x: boxX,
    y: boxY,
    width: boxSize,
    height: boxSize,
    color: palette.paper,
    opacity: 0.92,
    borderColor: palette.borderStrong,
    borderWidth: 0.8,
  });

  const radius = 12;
  const arrowCenterY = centerY - 2;
  const geom = computeNorthArrowGeometry(bearingDeg, radius);

  // Compass ring
  page.drawCircle({
    x: centerX,
    y: arrowCenterY,
    size: radius + 3,
    borderColor: palette.border,
    borderWidth: 0.6,
  });

  const absTip = { x: centerX + geom.tip.x, y: arrowCenterY + geom.tip.y };
  const absRight = { x: centerX + geom.rightWing.x, y: arrowCenterY + geom.rightWing.y };
  const absNotch = { x: centerX + geom.tailNotch.x, y: arrowCenterY + geom.tailNotch.y };
  const absLeft = { x: centerX + geom.leftWing.x, y: arrowCenterY + geom.leftWing.y };

  // Draw vector pointer edges (thick accent stroke for north spear + outline)
  page.drawLine({
    start: absNotch,
    end: absTip,
    thickness: 2.2,
    color: palette.accentDark,
  });
  page.drawLine({
    start: absTip,
    end: absRight,
    thickness: 1.5,
    color: palette.inkDark,
  });
  page.drawLine({
    start: absRight,
    end: absNotch,
    thickness: 1.1,
    color: palette.inkDark,
  });
  page.drawLine({
    start: absNotch,
    end: absLeft,
    thickness: 1.1,
    color: palette.inkDark,
  });
  page.drawLine({
    start: absLeft,
    end: absTip,
    thickness: 1.5,
    color: palette.accentDark,
  });

  // "N" indicator at top of badge
  const nWidth = fontBold.widthOfTextAtSize('N', 8.5);
  page.drawText('N', {
    x: centerX - nWidth / 2,
    y: boxY + boxSize - 10,
    size: 8.5,
    font: fontBold,
    color: palette.inkDark,
  });

  if (Math.abs(bearingDeg) >= 0.5) {
    const bText = `${Math.round(bearingDeg)} deg`;
    const bw = fontMono.widthOfTextAtSize(bText, 5.5);
    page.drawText(bText, {
      x: centerX - bw / 2,
      y: boxY + 2.5,
      size: 5.5,
      font: fontMono,
      color: palette.inkMuted,
    });
  }
}

function drawScaleBarOverlay(params: {
  page: PDFPage;
  x: number;
  y: number;
  scaleBar: GeodesicScaleBarResult;
  palette: SheetPalette;
  fontBold: PDFFont;
  fontMono: PDFFont;
}): void {
  const { page, x, y, scaleBar, palette, fontBold, fontMono } = params;
  const padX = SCALE_BAR_PAD_X_PT;
  const padY = 6;
  const barHeight = 5;
  const boxWidth = Math.max(scaleBar.barWidthPt + padX * 2, SCALE_BAR_MIN_WIDTH_PT);
  const boxHeight = SCALE_BAR_HEIGHT_PT;

  page.drawRectangle({
    x,
    y,
    width: boxWidth,
    height: boxHeight,
    color: palette.paper,
    opacity: 0.92,
    borderColor: palette.borderStrong,
    borderWidth: 0.8,
  });

  const barX = x + padX;
  const barY = y + padY + 9;
  const segWidth = scaleBar.barWidthPt / scaleBar.segments;

  for (let i = 0; i < scaleBar.segments; i += 1) {
    page.drawRectangle({
      x: barX + i * segWidth,
      y: barY,
      width: segWidth,
      height: barHeight,
      color: i % 2 === 0 ? palette.inkDark : palette.paper,
      borderColor: palette.inkDark,
      borderWidth: 0.7,
    });
  }

  // Labels: 0, midpoint, full distance
  page.drawText('0', {
    x: barX,
    y: barY + barHeight + 3,
    size: 6.5,
    font: fontMono,
    color: palette.inkDark,
  });

  const halfWidth = fontMono.widthOfTextAtSize(scaleBar.halfLabel, 6.5);
  page.drawText(scaleBar.halfLabel, {
    x: barX + scaleBar.barWidthPt / 2 - halfWidth / 2,
    y: barY + barHeight + 3,
    size: 6.5,
    font: fontMono,
    color: palette.inkMuted,
  });

  const fullWidth = fontBold.widthOfTextAtSize(scaleBar.label, 6.8);
  page.drawText(scaleBar.label, {
    x: barX + scaleBar.barWidthPt - fullWidth,
    y: barY + barHeight + 3,
    size: 6.8,
    font: fontBold,
    color: palette.inkDark,
  });

  // Representative fraction below bar
  const rfText = `Approx. Scale 1 : ${scaleBar.representativeFraction.toLocaleString('en-US')}`;
  page.drawText(rfText, {
    x: barX,
    y: y + 4.5,
    size: 6,
    font: fontMono,
    color: palette.inkMuted,
  });
}

function drawLegendPanel(params: {
  page: PDFPage;
  box: LayoutBox;
  legend: CartographicLegendSummary;
  orientation: PrintOrientation;
  palette: SheetPalette;
  rgb: RgbFactory;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  fontMono: PDFFont;
}): void {
  const {
    page,
    box,
    legend,
    orientation,
    palette,
    rgb,
    fontRegular,
    fontBold,
    fontMono,
  } = params;

  page.drawRectangle({
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    color: palette.panelBg,
    borderColor: palette.border,
    borderWidth: 1,
  });

  const pad = 10;
  page.drawText('ACTIVE LAYER LEGEND', {
    x: box.x + pad,
    y: box.y + box.height - 16,
    size: 8,
    font: fontBold,
    color: palette.accentDark,
  });
  page.drawLine({
    start: { x: box.x + pad, y: box.y + box.height - 22 },
    end: { x: box.x + box.width - pad, y: box.y + box.height - 22 },
    thickness: 0.75,
    color: palette.border,
  });

  if (legend.entries.length === 0) {
    page.drawText('Basemap only (no thematic overlays active).', {
      x: box.x + pad,
      y: box.y + box.height - 38,
      size: 7.5,
      font: fontRegular,
      color: palette.inkMuted,
    });
    return;
  }

  const columns = orientation === 'portrait' ? 3 : 1;
  const colGap = 10;
  const colWidth = (box.width - pad * 2 - colGap * (columns - 1)) / columns;
  const rowHeight = 14;
  const startY = box.y + box.height - 35;
  const minY = box.y + (legend.truncatedCount > 0 ? 22 : 10);
  const maxRowsPerCol = Math.max(1, Math.floor((startY - minY) / rowHeight) + 1);
  const maxDrawable = maxRowsPerCol * columns;

  const drawable = legend.entries.slice(0, maxDrawable);
  const overflow = legend.truncatedCount + Math.max(0, legend.entries.length - drawable.length);

  drawable.forEach((entry, idx) => {
    const col = Math.floor(idx / maxRowsPerCol);
    const row = idx % maxRowsPerCol;
    const itemX = box.x + pad + col * (colWidth + colGap);
    const itemY = startY - row * rowHeight;

    const swatchColorRatio = hexToRgbRatio(entry.colour);
    const swatchRgb = rgb(swatchColorRatio.r, swatchColorRatio.g, swatchColorRatio.b);

    page.drawRectangle({
      x: itemX,
      y: itemY - 1,
      width: 9,
      height: 9,
      color: entry.outline ? palette.paper : swatchRgb,
      borderColor: entry.outline ? swatchRgb : palette.borderStrong,
      borderWidth: entry.outline ? 1.4 : 0.5,
    });

    const labelText = truncateText(entry.label, fontRegular, 7.2, colWidth - 15);
    page.drawText(labelText, {
      x: itemX + 13,
      y: itemY + 0.5,
      size: 7.2,
      font: fontRegular,
      color: palette.inkDark,
    });
  });

  if (overflow > 0) {
    page.drawText(`+ ${overflow} more active layer item${overflow === 1 ? '' : 's'} omitted`, {
      x: box.x + pad,
      y: box.y + 8,
      size: 6.8,
      font: fontMono,
      color: palette.inkMuted,
    });
  }
}

// ============================================================================
// Main Async PDF Composers (Dynamically Importing pdf-lib)
// ============================================================================

/**
 * Composes an A4 or A3 cartographic map sheet PDF on the client using
 * dynamically imported `pdf-lib`.
 */
export async function composeCartographicMapPdf(
  options: CartographicMapSheetOptions
): Promise<ComposedPdfResult> {
  const warnings: string[] = [];
  const branding = resolvePdfBranding(options.branding ?? null, {
    enterpriseEligible: options.enterpriseEligible,
  });

  const showLegend = options.showLegend !== false;
  const showScaleBar = options.showScaleBar !== false;
  const showNorthArrow = options.showNorthArrow !== false;
  const showCoordinateStamp = options.showCoordinateStamp !== false;

  // Validate coordinate stamp (Null Island [0, 0] is strictly rejected)
  let coordinateStamp: CoordinateStampResult | null = null;
  if (showCoordinateStamp) {
    coordinateStamp = formatCoordinateStamp(options.center);
  }

  const layout = computeSheetLayout({
    paperSize: options.paperSize,
    orientation: options.orientation,
    showLegend,
    hasSubtitleOrNotes: Boolean(options.subtitle?.trim() || options.notes?.trim()),
  });

  const legendMaxItems =
    options.paperSize === 'A3'
      ? options.orientation === 'landscape'
        ? 36
        : 24
      : options.orientation === 'landscape'
        ? 22
        : 15;
  const legendSummary = buildActiveLayerLegendItems(
    options.activeLayers ?? [],
    options.legendDescriptors ?? [],
    legendMaxItems
  );

  // Dynamic import keeps pdf-lib out of eager map chunks
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizePdfText(options.title || 'CapeWise Cartographic Map Sheet'));
  pdfDoc.setAuthor(sanitizePdfText(branding.displayName));
  pdfDoc.setCreator('CapeWise Cartographic Print Composer');
  pdfDoc.setSubject('City of Cape Town Cartographic Print Sheet (EPSG:4326 / Lo19)');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  const palette = createSheetPalette(rgb, branding);
  const page = pdfDoc.addPage([layout.width, layout.height]);

  // White paper background
  page.drawRectangle({
    x: 0,
    y: 0,
    width: layout.width,
    height: layout.height,
    color: palette.paper,
  });

  // Decode and embed snapshot first so geodesic scale and overlays derive from
  // the actual aspect-fitted image bounds rather than the outer mapFrame.
  const pngBytes = decodePngDataUrl(options.mapSnapshotDataUrl);
  let embeddedMap: Awaited<ReturnType<PDFDocument['embedPng']>> | null = null;
  let fittedImageBounds: LayoutBox | null = null;
  if (pngBytes) {
    try {
      embeddedMap = await pdfDoc.embedPng(pngBytes);
      fittedImageBounds = computeFittedImageBounds(
        layout.mapFrame,
        embeddedMap.width,
        embeddedMap.height,
        MAP_SNAPSHOT_INNER_PAD_PT
      );
    } catch {
      embeddedMap = null;
      fittedImageBounds = null;
      warnings.push('Map canvas snapshot could not be embedded; rendered vector grid fallback.');
    }
  } else {
    warnings.push('Live map canvas snapshot was unavailable; rendered vector grid fallback.');
  }

  const activeMapBounds = fittedImageBounds ?? layout.mapFrame;
  const scaleBar = computeGeodesicScaleBar({
    latitude: options.center[1],
    zoom: options.zoom,
    mapFrameWidthPt: activeMapBounds.width,
    canvasWidthPx: options.canvasWidthPx,
  });

  const dateLabel = options.generatedAt
    ? options.generatedAt.slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const subtitleCombined = [options.subtitle?.trim(), options.notes?.trim()]
    .filter(Boolean)
    .join(' - ');

  await drawSharedCartographicHeader({
    pdfDoc,
    page,
    box: layout.header,
    title: options.title.trim() || 'Cape Town Cadastral Map Sheet',
    subtitle: subtitleCombined || undefined,
    contextLabel: options.contextLabel,
    dateLabel,
    scaleLabel: `SCALE: ~1:${scaleBar.representativeFraction.toLocaleString('en-US')} (Z${options.zoom.toFixed(1)})`,
    branding,
    palette,
    fontRegular,
    fontBold,
    fontMono,
    fetchImpl: options.fetchImpl,
    warnings,
  });

  // Map viewport frame
  page.drawRectangle({
    x: layout.mapFrame.x,
    y: layout.mapFrame.y,
    width: layout.mapFrame.width,
    height: layout.mapFrame.height,
    color: palette.panelBg,
    borderColor: palette.borderStrong,
    borderWidth: 1.2,
  });

  if (embeddedMap && fittedImageBounds) {
    page.drawImage(embeddedMap, {
      x: fittedImageBounds.x,
      y: fittedImageBounds.y,
      width: fittedImageBounds.width,
      height: fittedImageBounds.height,
    });
  } else {
    // Clean vector graticule fallback inside map frame
    const cx = layout.mapFrame.x + layout.mapFrame.width / 2;
    const cy = layout.mapFrame.y + layout.mapFrame.height / 2;
    page.drawLine({
      start: { x: layout.mapFrame.x + 12, y: cy },
      end: { x: layout.mapFrame.x + layout.mapFrame.width - 12, y: cy },
      thickness: 0.5,
      color: palette.border,
    });
    page.drawLine({
      start: { x: cx, y: layout.mapFrame.y + 12 },
      end: { x: cx, y: layout.mapFrame.y + layout.mapFrame.height - 12 },
      thickness: 0.5,
      color: palette.border,
    });
    const fallbackMsg = 'Map viewport canvas unavailable - coordinate reference frame';
    const msgWidth = fontMono.widthOfTextAtSize(fallbackMsg, 8);
    page.drawText(fallbackMsg, {
      x: cx - msgWidth / 2,
      y: cy + 8,
      size: 8,
      font: fontMono,
      color: palette.inkMuted,
    });
  }

  const overlayPlacements = computeMapOverlayPlacements(activeMapBounds, scaleBar);

  // Vector North Arrow (top-right inside fitted map image or fallback frame)
  if (showNorthArrow) {
    drawNorthArrowOverlay({
      page,
      centerX: overlayPlacements.northArrow.centerX,
      centerY: overlayPlacements.northArrow.centerY,
      bearingDeg: options.bearing ?? 0,
      palette,
      fontBold,
      fontMono,
    });
  }

  // Geodesic Metric Scale Bar (bottom-left inside fitted map image or fallback frame)
  if (showScaleBar) {
    drawScaleBarOverlay({
      page,
      x: overlayPlacements.scaleBar.box.x,
      y: overlayPlacements.scaleBar.box.y,
      scaleBar,
      palette,
      fontBold,
      fontMono,
    });
  }

  // Active-layer Legend Panel
  if (showLegend && layout.legendPanel) {
    drawLegendPanel({
      page,
      box: layout.legendPanel,
      legend: legendSummary,
      orientation: options.orientation,
      palette,
      rgb,
      fontRegular,
      fontBold,
      fontMono,
    });
  }

  // Statutory Advisory Footer + Coordinate Reference Stamp
  drawSharedStatutoryFooter({
    page,
    box: layout.footer,
    branding,
    palette,
    fontRegular,
    fontMono,
    coordinateStamp,
    pageLabel: `${options.paperSize} ${options.orientation.toUpperCase()} | Page 1 of 1`,
  });

  const bytes = await pdfDoc.save();
  const slug = sanitizePdfText(options.title || 'Map_Sheet')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36) || 'Map_Sheet';
  const filename = buildBrandedFilename(
    branding,
    `${slug}_${options.paperSize}_${options.orientation}_${dateLabel}.pdf`
  );

  return { bytes, filename, warnings };
}

/**
 * Composes a structured A4 PDF for the Planning Advisory Dossier, reusing
 * the shared cartographic header, tenant branding adapter, coordinate stamp,
 * and statutory advisory footer (replacing raw `window.print()`).
 */
export async function composePlanningDossierPdf(
  options: PlanningDossierSheetOptions
): Promise<ComposedPdfResult> {
  const warnings: string[] = [];
  const { report } = options;
  const branding = resolvePdfBranding(options.branding ?? null, {
    enterpriseEligible: options.enterpriseEligible,
  });

  let coordinateStamp: CoordinateStampResult | null = null;
  if (options.center) {
    try {
      coordinateStamp = formatCoordinateStamp(options.center);
    } catch {
      warnings.push('Invalid or Null Island parcel coordinate omitted from dossier stamp.');
    }
  }

  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizePdfText(report.title || 'Advisory Planning Dossier'));
  pdfDoc.setAuthor(sanitizePdfText(branding.displayName));
  pdfDoc.setCreator('CapeWise Urban Planning Intelligence');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);
  const palette = createSheetPalette(rgb, branding);

  const dims = getSheetDimensions('A4', 'portrait');
  const margin = 28;
  const contentWidth = dims.width - margin * 2;
  const headerHeight = 68;
  const footerHeight = 52;
  const minCursorY = margin + footerHeight + 16;

  const pages: PDFPage[] = [];
  const createPage = (): PDFPage => {
    const p = pdfDoc.addPage([dims.width, dims.height]);
    p.drawRectangle({
      x: 0,
      y: 0,
      width: dims.width,
      height: dims.height,
      color: palette.paper,
    });
    pages.push(p);
    return p;
  };

  let page = createPage();
  const dateLabel = (report.createdAt || new Date().toISOString()).slice(0, 10);
  const contextParts = [
    report.targetGeography,
    options.parcelErf ? `ERF ${options.parcelErf}` : undefined,
    options.parcelSuburb,
    options.parcelZoning ? `Zoning ${options.parcelZoning}` : undefined,
  ].filter(Boolean);

  await drawSharedCartographicHeader({
    pdfDoc,
    page,
    box: {
      x: margin,
      y: dims.height - margin - headerHeight,
      width: contentWidth,
      height: headerHeight,
    },
    title: report.title || 'Advisory Planning Dossier',
    subtitle: 'Advisory Planning Dossier - Not Statutory Approval',
    contextLabel: contextParts.join(' | '),
    dateLabel,
    scaleLabel: `TYPE: ${report.reportType.replace(/_/g, ' ').toUpperCase()}`,
    branding,
    palette,
    fontRegular,
    fontBold,
    fontMono,
    fetchImpl: options.fetchImpl,
    warnings,
  });

  let cursorY = dims.height - margin - headerHeight - 16;

  const ensureSpace = (neededPt: number) => {
    if (cursorY - neededPt < minCursorY) {
      page = createPage();
      cursorY = dims.height - margin - 20;
    }
  };

  const drawSectionHeading = (heading: string) => {
    ensureSpace(24);
    page.drawText(sanitizePdfText(heading.toUpperCase()), {
      x: margin,
      y: cursorY,
      size: 8.5,
      font: fontBold,
      color: palette.accentDark,
    });
    page.drawLine({
      start: { x: margin, y: cursorY - 4 },
      end: { x: margin + contentWidth, y: cursorY - 4 },
      thickness: 0.75,
      color: palette.border,
    });
    cursorY -= 16;
  };

  // Optional embedded map snapshot
  const snapBytes = decodePngDataUrl(options.mapSnapshotDataUrl);
  if (snapBytes) {
    try {
      const embeddedMap = await pdfDoc.embedPng(snapBytes);
      const boxH = 140;
      ensureSpace(boxH + 14);
      page.drawRectangle({
        x: margin,
        y: cursorY - boxH,
        width: contentWidth,
        height: boxH,
        color: palette.panelBg,
        borderColor: palette.borderStrong,
        borderWidth: 0.8,
      });
      const scale = Math.min(
        (contentWidth - 6) / Math.max(1, embeddedMap.width),
        (boxH - 6) / Math.max(1, embeddedMap.height)
      );
      const drawW = embeddedMap.width * scale;
      const drawH = embeddedMap.height * scale;
      page.drawImage(embeddedMap, {
        x: margin + (contentWidth - drawW) / 2,
        y: cursorY - boxH + (boxH - drawH) / 2,
        width: drawW,
        height: drawH,
      });
      cursorY -= boxH + 14;
    } catch {
      warnings.push('Planning dossier map preview could not be embedded.');
    }
  }

  // 1. Executive Summary
  drawSectionHeading('Executive Planning Summary (Estimate - Verify Before Use)');
  const summaryLines = wrapTextLines(
    `[estimate] ${report.executiveSummary || 'No executive summary provided.'}`,
    fontRegular,
    8.5,
    contentWidth - 16
  );
  const summaryBoxH = Math.max(28, summaryLines.length * 11.5 + 14);
  ensureSpace(summaryBoxH + 10);
  page.drawRectangle({
    x: margin,
    y: cursorY - summaryBoxH,
    width: contentWidth,
    height: summaryBoxH,
    color: palette.panelBg,
    borderColor: palette.border,
    borderWidth: 0.75,
  });
  let lineY = cursorY - 14;
  for (const line of summaryLines) {
    page.drawText(line, {
      x: margin + 8,
      y: lineY,
      size: 8.5,
      font: fontRegular,
      color: palette.inkDark,
    });
    lineY -= 11.5;
  }
  cursorY -= summaryBoxH + 14;

  // 2. Spatial Findings & Policy Recommendations
  drawSectionHeading('Spatial Findings & Policy Recommendations');
  if (report.spatialFindings.length === 0) {
    ensureSpace(14);
    page.drawText('No spatial findings recorded.', {
      x: margin + 4,
      y: cursorY,
      size: 8.2,
      font: fontRegular,
      color: palette.inkMuted,
    });
    cursorY -= 14;
  } else {
    for (const finding of report.spatialFindings) {
      const wrapped = wrapTextLines(`- [advisory] ${finding}`, fontRegular, 8.2, contentWidth - 10);
      ensureSpace(wrapped.length * 11 + 4);
      for (const line of wrapped) {
        page.drawText(line, {
          x: margin + 4,
          y: cursorY,
          size: 8.2,
          font: fontRegular,
          color: palette.inkDark,
        });
        cursorY -= 11;
      }
      cursorY -= 3;
    }
  }
  cursorY -= 8;

  // 3. Key Indicators (if present)
  if (report.keyIndicators && report.keyIndicators.length > 0) {
    drawSectionHeading('Key Observatory Indicators');
    for (const indicator of report.keyIndicators.slice(0, 10)) {
      ensureSpace(15);
      const rowText = `${indicator.title}: ${indicator.currentValue} ${indicator.unit} (${indicator.confidenceRating} - ${indicator.sourceCustodian})`;
      page.drawText(truncateText(rowText, fontMono, 7.4, contentWidth - 8), {
        x: margin + 4,
        y: cursorY,
        size: 7.4,
        font: fontMono,
        color: palette.inkDark,
      });
      cursorY -= 13;
    }
    cursorY -= 6;
  }

  // 4. Statutory Rule Summary (if present)
  if (report.statutoryRuleSummary) {
    drawSectionHeading('Statutory Rule Context');
    const ruleLines = wrapTextLines(report.statutoryRuleSummary, fontRegular, 8.2, contentWidth - 8);
    ensureSpace(ruleLines.length * 11 + 8);
    for (const line of ruleLines) {
      page.drawText(line, {
        x: margin + 4,
        y: cursorY,
        size: 8.2,
        font: fontRegular,
        color: palette.inkDark,
      });
      cursorY -= 11;
    }
    cursorY -= 8;
  }

  // 5. Evidence Citations
  drawSectionHeading(`Evidence Citations (${report.evidenceCitations.length})`);
  if (report.evidenceCitations.length === 0) {
    ensureSpace(14);
    page.drawText('No evidence citations attached.', {
      x: margin + 4,
      y: cursorY,
      size: 7.5,
      font: fontRegular,
      color: palette.inkMuted,
    });
    cursorY -= 14;
  } else {
    for (const cit of report.evidenceCitations) {
      const citLine = `${cit.sourceName} | Custodian: ${cit.custodian} | Date: ${cit.date} | License: ${cit.license}`;
      const wrapped = wrapTextLines(citLine, fontMono, 7, contentWidth - 8);
      ensureSpace(wrapped.length * 10 + 4);
      for (const line of wrapped) {
        page.drawText(line, {
          x: margin + 4,
          y: cursorY,
          size: 7,
          font: fontMono,
          color: palette.inkMuted,
        });
        cursorY -= 10;
      }
      cursorY -= 2;
    }
  }

  // Stamp statutory footer onto every page
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    drawSharedStatutoryFooter({
      page: p,
      box: {
        x: margin,
        y: margin,
        width: contentWidth,
        height: footerHeight,
      },
      branding,
      palette,
      fontRegular,
      fontMono,
      coordinateStamp,
      pageLabel: `A4 PORTRAIT | Page ${idx + 1} of ${totalPages}`,
    });
  });

  const bytes = await pdfDoc.save();
  const slug = sanitizePdfText(report.targetGeography || report.title || 'Planning_Dossier')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36) || 'Planning_Dossier';
  const filename = buildBrandedFilename(
    branding,
    `Planning_Dossier_${slug}_${dateLabel}.pdf`
  );

  return { bytes, filename, warnings };
}
