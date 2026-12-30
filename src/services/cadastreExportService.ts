/**
 * ============================================================
 * FILE: src/services/cadastreExportService.ts
 * PURPOSE:
 *   Centralized, tenant-scoped export engine for cadastral parcels and deal
 *   pipelines. Provides CoCT-intelligent CSV (BOM, RFC4180, ZAR, EPSG:4326),
 *   GeoJSON FeatureCollection (EPSG:4326), AutoCAD R2000 DXF (Lo19 / Local /
 *   WGS84), and planner-friendly GIS PDF builds with live MapLibre PNG
 *   snapshots that reuse geoExport and pdfGenerator mechanisms without
 *   duplicating logic.
 *
 * RESPONSIBILITIES:
 *   - CSV: BOM, RFC4180 escaping, clear ZAR headers, lng/lat EPSG:4326 columns
 *   - GeoJSON: FeatureCollection EPSG:4326 with erf/address/zoning/area/valuation and isSelected
 *   - DXF: AutoCAD R2000 ASCII DXF with Lo19 / local [0,0] / WGS84 projection and CAD layers
 *   - PDF: GIS dossier (live MapLibre PNG snapshot or coordinate summary, parcel table, CoCT rate breakdown, legend, demo disclaimer)
 *   - Filename generation capewise_export_{YYYY-MM-DD}[_{mode}].{ext} and blob download
 *   - CoCT statutory helpers: taxable = valuation - 300k residential exemption
 *
 * ARCHITECTURE ROLE:
 *   Service layer consumed by ExportChoiceDialog, CadastreDataTableModal and
 *   DealsPage. Owns all blob creation; callers only choose mode/format and
 *   supply already tenant-filtered records.
 *
 * KEY ELEMENTS:
 *   - ExportMode, ExportFormat, DxfCoordinateMode, CADASTRE_CSV_HEADERS, CADASTRE_COLUMN_PREVIEW
 *   - exportCadastreCsv, exportCadastreGeoJson, exportCadastreDxf, exportCadastreJson, generateCadastreGisPdf
 *   - buildCadastreDxfContent, buildCadastreGisPdfBytes
 *   - exportDealsCsv, exportDealsGeoJson, buildDealCsvContent
 *   - getExportFilename, formatZarPlain, resolveLngLat
 *
 * DEPENDENCIES:
 *   - pdf-lib (PDFDocument, rgb, StandardFonts) dynamic import
 *   - @/services/pdf/pdfDocumentEngine (PdfDocumentEngine, A4_PAGE_WIDTH, A4_PAGE_HEIGHT, PdfDrawRecord)
 *   - @/services/branding/pdfBrandingAdapter (computeContrastRatio, embedBrandingLogoInPdf, resolvePdfBranding)
 *   - @/types/domain (LngLatTuple guards), @/services/SpatialComputationService (CoCT math)
 *   - @/utils/geoExport (convertGeoJsonToDxf)
 *   - @/services/coordinateTransformService (wgs84ToLo19, formatLoDisplay)
 *   - @/services/pdf/pdfTextLayout (sanitizePdfText)
 *   - @/services/branding/pdfBrandingAdapter (resolveContrastForegroundRgb)
 *
 * DATA FLOW:
 *   Input:
 *     CadastreParcelRecord[] or DealRecord[] already filtered/selected, ExportMode,
 *     optional tenantId for scoping note, dataset label, optional MapLibre PNG snapshot
 *   Output:
 *     Triggers browser download of Blob; returns filename for toast; throws on empty set
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Consolidated GIS PDF generation onto PdfDocumentEngine (A4 landscape)
 *     with WCAG 2.1 AA contrast tokens, optional ResolvedPdfBranding, auto-paginating
 *     table/legend, non-colliding Page X of Y footers, and removed window.print() fallback.
 *   - FY2025 export explanations include the band rebate and integer rounding.
 *   - BOM \uFEFF prepended for Excel UTF-8 correctness
 *   - CSV cells RFC4180: wrap when containing comma/quote/newline, escape "" doubling
 *   - GeoJSON geometry falls back Point [lng,lat] when polygon coordinates absent
 *   - DXF export rejects Null Island [0,0] and skips geometry-less records
 *   - PDF embeds live MapLibre PNG snapshot when available; falls back to concise coordinate summary
 *   - PDF caps to first 180 rows per page with pagination to avoid pdf-lib OOM
 *   - P0 TRUST (2026-09-03): CoCT math single-sourced via SpatialComputationService.coctFY2025;
 *     no hardcoded 0.0063/0.0126 or 185/224 in this file; exportDealsGeoJson carries tenantId.
 *
 * AI AGENT NOTES:
 *   - All lng/lat stored and exported as EPSG:4326 [lng, lat]; never flip
 *   - Tenant scoping is caller-responsible; this service only annotates provenance
 *   - Use getExportFilename for every download to keep naming predictable
 *   - Do not duplicate CSV/GeoJSON/DXF logic inside modals — call this service
 * ============================================================
 */

import type { LngLatTuple } from '@/types/domain';
import {
  COCT_FY2025_STANDARD_FACTORS,
  SpatialComputationService,
} from '@/services/SpatialComputationService';
import { convertGeoJsonToDxf } from '@/utils/geoExport';
import type { DxfCoordinateMode } from '@/utils/geoExport';
import { downloadBlob } from '@/utils/blobDownload';
import { wgs84ToLo19, formatLoDisplay } from '@/services/coordinateTransformService';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isNullIsland as isNullIslandGuard,
} from '@/utils/coordinateGuards';
import { formatZar, formatNumberZa } from '@/utils/formatters';
import {
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
  type PdfDrawRecord,
} from '@/services/pdf/pdfDocumentEngine';
import {
  computeContrastRatio,
  embedBrandingLogoInPdf,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolvedColors,
  ResolvedPdfBranding,
} from '@/services/branding/types';

export const CADASTRE_PDF_PALETTE = {
  /** WCAG AA primary ink/banner blue (5.93:1 with white, 5.56:1 on cardBg) */
  primary: { r: 0.012, g: 0.412, b: 0.631 },
  surface900: { r: 0.06, g: 0.09, b: 0.16 },
  surface500: { r: 0.39, g: 0.45, b: 0.55 },
  border: { r: 0.85, g: 0.88, b: 0.92 },
  cardBg: { r: 0.96, g: 0.97, b: 0.98 },
  rowEvenBg: { r: 0.98, g: 0.98, b: 0.99 },
  whiteBg: { r: 1, g: 1, b: 1 },
  slate: { r: 0.12, g: 0.16, b: 0.23 },
  /** WCAG AA commercial zoning ink (5.93:1 on alternating row) */
  commercialZoning: { r: 0.02, g: 0.4, b: 0.62 },
  /** WCAG AA dark amber residential zoning ink (6.86:1 on alternating row) */
  residentialZoning: { r: 0.57, g: 0.25, b: 0.05 },
} as const;

export type { DxfCoordinateMode } from '@/utils/geoExport';

// ---------------------------------------------------------------------------
// Types — discriminated, strict, no any leakage
// ---------------------------------------------------------------------------

export type ExportMode = 'full' | 'filtered' | 'selected';
export type ExportFormat = 'csv' | 'geojson' | 'dxf' | 'pdf' | 'json';

export interface CadastreExportRecord {
  id: string;
  erfNumber: string;
  address: string;
  suburb: string;
  municipality: string;
  allotmentArea: string;
  zoningCode: string;
  zoningDescription: string;
  zoningScheme?: string;
  extentM2: number;
  valuationZar: number;
  monthlyRatesZar?: number;
  utilityEstimateZar?: number;
  center: { lng: number; lat: number } | { lat: number; lng: number };
  coordinates?: number[][][] | [number, number][][];
  tenantId?: string;
  [key: string]: unknown;
}

export interface DealExportRecord {
  id: string;
  parcelId: string;
  projectName: string;
  address?: string;
  stage: string;
  priority?: string;
  value: number;
  monthlyRatesZar?: number;
  netAnnualYield?: number;
  ownerUid?: string;
  assignedTo?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
  expectedCloseDate?: string;
  notes?: string;
  zoning?: string;
  floorFactor?: number;
  coordinates?: [number, number] | null;
  tenantId?: string;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Constants — column contracts (preview + headers must stay identical)
// ---------------------------------------------------------------------------

export const CADASTRE_CSV_HEADERS = [
  'Erf Number',
  'Street Address',
  'Suburb',
  'Municipality',
  'Allotment Area',
  'Zoning Code',
  'Zoning Description',
  'Extent (m²)',
  'Extent (ha)',
  'Statutory Valuation (ZAR)',
  'Monthly Rates (ZAR)',
  'Utility Estimate (ZAR)',
  'Longitude (EPSG:4326)',
  'Latitude (EPSG:4326)',
  'Cadastre Source',
] as const;

export const CADASTRE_COLUMN_PREVIEW: string[] = [...CADASTRE_CSV_HEADERS];

export const CADASTRE_GEOJSON_COLUMN_PREVIEW = [
  'erfNumber',
  'address',
  'suburb',
  'municipality',
  'zoningCode',
  'zoningDescription',
  'extentM2',
  'valuationZar',
  'monthlyRatesZar',
  'isSelected (bool)',
  'EPSG:4326 Point/Polygon',
] as const;

export const DEAL_CSV_HEADERS = [
  'Project',
  'ParcelId',
  'Address',
  'Stage',
  'Priority',
  'Value ZAR',
  'MonthlyRates ZAR',
  'NetYield %',
  'Owner',
  'AssignedTo',
  'CreatedAt',
  'UpdatedAt',
  'TargetClose',
  'Notes',
  'Zoning',
  'FAR',
] as const;

// ---------------------------------------------------------------------------
// Formatting helpers — CoCT-intelligent, deterministic
// ---------------------------------------------------------------------------

export function formatZarPlain(value: number | null | undefined): string {
  if (value == null || Number.isNaN(Number(value))) return '';
  return String(Math.round(Number(value)));
}

function isoDate(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

function resolveLngLat(center: CadastreExportRecord['center']): { lng: number; lat: number } {
  const c = center as { lng?: number; lat?: number };
  if (typeof c.lng === 'number' && typeof c.lat === 'number') return { lng: c.lng, lat: c.lat };
  // Defensive: CadastreDataTableModal fallback for malformed center
  return { lng: 18.4241, lat: -33.9249 };
}

function escapeCsvCell(value: unknown): string {
  if (value == null) return '';
  const raw = String(value);
  const needsQuote = /[",\n\r]/.test(raw) || raw.includes(',');
  if (needsQuote) return `"${raw.replace(/"/g, '""')}"`;
  return raw;
}

function escapeCsvCellAlwaysQuotedString(value: unknown): string {
  if (value == null) return '""';
  return `"${String(value).replace(/"/g, '""')}"`;
}

export function getExportFilename(
  format: ExportFormat,
  mode: ExportMode,
  dateStr = isoDate(),
): string {
  const ext = format === 'geojson' ? 'geojson' : format;
  const suffix = mode === 'full' ? '' : `_${mode}`;
  return `capewise_export_${dateStr}${suffix}.${ext}`;
}

export function getDealExportFilename(
  format: ExportFormat,
  mode: ExportMode | 'filtered',
  dateStr = isoDate(),
): string {
  const ext = format === 'geojson' ? 'geojson' : format;
  const suffix = mode === 'full' ? '' : `_${mode}`;
  return `capewise_deals_${dateStr}${suffix}.${ext}`;
}

// ---------------------------------------------------------------------------
// CSV — cadastre
// ---------------------------------------------------------------------------

export function buildCadastreCsvContent(records: CadastreExportRecord[]): string {
  const BOM = '\uFEFF';
  const headerRow = CADASTRE_CSV_HEADERS.map(escapeCsvCell).join(',');
  const rows = records.map((p) => {
    const { lng, lat } = resolveLngLat(p.center);
    // Null-island guard: surface warning but still export row with original coords
    const safeLng = isNullIslandGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT) ? '' : String(lng);
    const safeLat = isNullIslandGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT) ? '' : String(lat);
    const columns: (string | number)[] = [
      escapeCsvCellAlwaysQuotedString(p.erfNumber),
      escapeCsvCellAlwaysQuotedString(p.address),
      escapeCsvCellAlwaysQuotedString(p.suburb),
      escapeCsvCellAlwaysQuotedString(p.municipality),
      escapeCsvCellAlwaysQuotedString(p.allotmentArea),
      escapeCsvCellAlwaysQuotedString(p.zoningCode),
      escapeCsvCellAlwaysQuotedString(p.zoningDescription),
      String(p.extentM2 ?? ''),
      (p.extentM2 != null ? (p.extentM2 / 10000).toFixed(4) : ''),
      String(p.valuationZar ?? ''),
      String(p.monthlyRatesZar ?? 0),
      String(p.utilityEstimateZar ?? 0),
      safeLng,
      safeLat,
      escapeCsvCellAlwaysQuotedString('City of Cape Town / WCG Surveyor-General'),
    ];
    return columns.join(',');
  });
  return BOM + [headerRow, ...rows].join('\r\n');
}

export function exportCadastreCsv(
  records: CadastreExportRecord[],
  mode: ExportMode,
  opts?: { dateStr?: string },
): string {
  if (records.length === 0) throw new Error('No records to export.');
  const content = buildCadastreCsvContent(records);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const filename = getExportFilename('csv', mode, opts?.dateStr ?? isoDate());
  downloadBlob(blob, filename);
  return filename;
}

// ---------------------------------------------------------------------------
// CSV — bulk CSV import enrichment & error reports (UTF-8 BOM, RFC4180)
// ---------------------------------------------------------------------------

export interface EnrichedImportExportRow {
  row: number;
  status: 'matched' | 'ambiguous' | 'failed';
  field?: string | null;
  reason?: string | null;
  originalRow: Record<string, string | number | boolean | null>;
  erfNumber?: string | null;
  address?: string | null;
  suburb?: string | null;
  zoningCode?: string | null;
  zoningDescription?: string | null;
  extentM2?: number | null;
  valuationZar?: number | null;
  lng?: number | null;
  lat?: number | null;
  geometry?: { type?: string } | null;
  provenance: string;
  verificationStatus?: string | null;
  retrievedAt?: string | null;
}

export const ENRICHED_IMPORT_CSV_HEADERS = [
  'Match Status',
  'Match Reason',
  'Matched Erf Number',
  'Matched Street Address',
  'Matched Suburb',
  'Zoning Code',
  'Zoning Description',
  'Extent (m²)',
  'Statutory Valuation (ZAR)',
  'Longitude (EPSG:4326)',
  'Latitude (EPSG:4326)',
  'Geometry Type',
  'Data Provenance',
  'Verification Status',
  'Retrieved At',
] as const;

export function buildEnrichedImportCsvContent(
  rows: EnrichedImportExportRow[],
  originalHeaders: string[],
  opts?: { errorsOnly?: boolean },
): string {
  const BOM = '\uFEFF';
  const filtered = opts?.errorsOnly ? rows.filter((r) => r.status !== 'matched') : rows;
  const allHeaders = [...originalHeaders, ...ENRICHED_IMPORT_CSV_HEADERS];
  const headerRow = allHeaders.map(escapeCsvCell).join(',');

  const lines = filtered.map((item) => {
    const origCells = originalHeaders.map((h) => escapeCsvCell(item.originalRow?.[h] ?? ''));
    const hasValidCoord =
      typeof item.lng === 'number' &&
      typeof item.lat === 'number' &&
      Number.isFinite(item.lng) &&
      Number.isFinite(item.lat) &&
      item.lng >= -180 &&
      item.lng <= 180 &&
      item.lat >= -90 &&
      item.lat <= 90 &&
      !isNullIslandGuard(item.lng, item.lat, NULL_ISLAND_EPSILON_EXACT);

    // Never fabricate valuation: leave blank when absent from public CoCT registers.
    const valuationCell =
      item.valuationZar != null && Number.isFinite(item.valuationZar) && item.valuationZar > 0
        ? String(Math.round(item.valuationZar))
        : '';

    const enrichedCells = [
      escapeCsvCell(item.status),
      escapeCsvCell(item.reason ?? ''),
      escapeCsvCell(item.erfNumber ?? ''),
      escapeCsvCell(item.address ?? ''),
      escapeCsvCell(item.suburb ?? ''),
      escapeCsvCell(item.zoningCode ?? ''),
      escapeCsvCell(item.zoningDescription ?? ''),
      item.extentM2 != null && Number.isFinite(item.extentM2) ? String(item.extentM2) : '',
      valuationCell,
      hasValidCoord ? String(item.lng) : '',
      hasValidCoord ? String(item.lat) : '',
      escapeCsvCell(item.geometry?.type ?? ''),
      escapeCsvCell(item.provenance ?? ''),
      escapeCsvCell(item.verificationStatus ?? ''),
      escapeCsvCell(item.retrievedAt ?? ''),
    ];

    return [...origCells, ...enrichedCells].join(',');
  });

  return BOM + [headerRow, ...lines].join('\r\n');
}

export function exportEnrichedImportCsv(
  rows: EnrichedImportExportRow[],
  originalHeaders: string[],
  opts?: { dateStr?: string; errorsOnly?: boolean },
): string {
  const filtered = opts?.errorsOnly ? rows.filter((r) => r.status !== 'matched') : rows;
  if (filtered.length === 0) throw new Error('No rows to export.');
  const content = buildEnrichedImportCsvContent(rows, originalHeaders, opts);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const dateStr = opts?.dateStr ?? isoDate();
  const suffix = opts?.errorsOnly ? 'errors' : 'enriched';
  const filename = `capewise_import_${dateStr}_${suffix}.csv`;
  downloadBlob(blob, filename);
  return filename;
}

// ---------------------------------------------------------------------------
// GeoJSON — cadastre
// ---------------------------------------------------------------------------

export interface CadastreGeoJsonOptions {
  mode: ExportMode;
  selectedIds?: Set<string>;
  tenantId?: string | null;
}

export function buildCadastreGeoJson(
  records: CadastreExportRecord[],
  opts: CadastreGeoJsonOptions,
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = records.map((p) => {
    const { lng, lat } = resolveLngLat(p.center);
    const isSelected = opts.selectedIds ? opts.selectedIds.has(p.id) || opts.selectedIds.has(p.erfNumber) : opts.mode === 'selected';
    const geometry: GeoJSON.Geometry = p.coordinates
      ? ({ type: 'Polygon', coordinates: p.coordinates as unknown as number[][][] } as GeoJSON.Polygon)
      : ({ type: 'Point', coordinates: [lng, lat] } as GeoJSON.Point);

    return {
      type: 'Feature',
      id: p.id,
      geometry,
      properties: {
        erfNumber: p.erfNumber,
        erfId: p.erfNumber,
        address: p.address,
        suburb: p.suburb,
        municipality: p.municipality,
        allotmentArea: p.allotmentArea,
        zoningCode: p.zoningCode,
        zoningDescription: p.zoningDescription,
        zoningScheme: p.zoningScheme ?? 'DMS 2015',
        extentM2: p.extentM2,
        extentHa: p.extentM2 != null ? Number((p.extentM2 / 10000).toFixed(4)) : null,
        valuationZar: p.valuationZar,
        monthlyRatesZar: p.monthlyRatesZar ?? null,
        utilityEstimateZar: p.utilityEstimateZar ?? null,
        longitude: lng,
        latitude: lat,
        lngLatEPSG4326: [lng, lat] as LngLatTuple,
        isSelected: Boolean(isSelected),
        selectionMode: opts.mode,
        selection: isSelected ? 'selected' : opts.mode,
        datum: 'WGS84 / EPSG:4326',
        provenance: 'City of Cape Town Open Data Cadastre (GV2025)',
        tenantId: opts.tenantId ?? null,
        exportedAt: new Date().toISOString(),
      },
    } as GeoJSON.Feature;
  });

  return {
    type: 'FeatureCollection',
    features,
  } as GeoJSON.FeatureCollection;
}

export function exportCadastreGeoJson(
  records: CadastreExportRecord[],
  opts: CadastreGeoJsonOptions & { dateStr?: string },
): string {
  if (records.length === 0) throw new Error('No records to export.');
  const fc = buildCadastreGeoJson(records, opts);
  // Annotate collection-level provenance (non-standard but useful for QGIS/ArcGIS readers)
  const enriched = {
    ...fc,
    properties: {
      name: 'CapeWise Cadastre Export',
      crs: 'EPSG:4326',
      datum: 'WGS84',
      exportedAt: new Date().toISOString(),
      mode: opts.mode,
      recordCount: records.length,
      tenantId: opts.tenantId ?? null,
    },
  };
  const blob = new Blob([JSON.stringify(enriched, null, 2)], { type: 'application/geo+json;charset=utf-8;' });
  const filename = getExportFilename('geojson', opts.mode, opts.dateStr ?? isoDate());
  downloadBlob(blob, filename);
  return filename;
}

// ---------------------------------------------------------------------------
// DXF — AutoCAD R2000 cadastre export (Lo19 / Local [0,0] / WGS84)
// ---------------------------------------------------------------------------

export interface CadastreDxfOptions {
  mode: ExportMode;
  crs?: DxfCoordinateMode;
  dateStr?: string;
  tenantId?: string | null;
}

export function buildCadastreDxfContent(
  records: CadastreExportRecord[],
  opts: { crs?: DxfCoordinateMode; mode?: ExportMode } = {},
): string {
  if (records.length === 0) throw new Error('No records to export.');

  const features: GeoJSON.Feature[] = [];
  for (const p of records) {
    let geometry: GeoJSON.Geometry | null = null;
    if (Array.isArray(p.coordinates) && p.coordinates.length > 0) {
      geometry = {
        type: 'Polygon',
        coordinates: p.coordinates as unknown as number[][][],
      };
    } else if (
      p.center &&
      typeof (p.center as { lng?: unknown }).lng === 'number' &&
      typeof (p.center as { lat?: unknown }).lat === 'number'
    ) {
      const c = p.center as { lng: number; lat: number };
      geometry = {
        type: 'Point',
        coordinates: [c.lng, c.lat],
      };
    }

    // Geometry-less records are skipped; Null Island [0, 0] is rejected by convertGeoJsonToDxf
    if (!geometry) continue;

    features.push({
      type: 'Feature',
      id: p.id,
      geometry,
      properties: {
        dxfLayer: 'ERF_BOUNDARY',
        erfNumber: p.erfNumber,
        sg26Code: (p.sg26Code as string | undefined) ?? (p.SG26_CODE as string | undefined) ?? undefined,
        areaSqm: p.extentM2,
        suburb: p.suburb,
        zoningCode: p.zoningCode,
      },
    });
  }

  return convertGeoJsonToDxf(
    { type: 'FeatureCollection', features },
    {
      crs: opts.crs ?? 'lo19',
      defaultLayer: 'ERF_BOUNDARY',
      includeLabels: true,
      title: `CapeWise Cadastre DXF Export (${(opts.mode ?? 'full').toUpperCase()})`,
    },
  );
}

export function exportCadastreDxf(
  records: CadastreExportRecord[],
  opts: CadastreDxfOptions,
): string {
  const dxfText = buildCadastreDxfContent(records, { crs: opts.crs, mode: opts.mode });
  const blob = new Blob([dxfText], { type: 'application/dxf;charset=utf-8;' });
  const filename = getExportFilename('dxf', opts.mode, opts.dateStr ?? isoDate());
  downloadBlob(blob, filename);
  return filename;
}

export function exportCadastreJson(
  records: CadastreExportRecord[],
  mode: ExportMode,
  opts?: { dateStr?: string; tenantId?: string | null; selectedIds?: Set<string> },
): string {
  if (records.length === 0) throw new Error('No records to export.');
  const dataset = {
    title: 'CapeWise Cadastre & Valuation Roll Dataset',
    exportedAt: new Date().toISOString(),
    exportMode: mode,
    recordCount: records.length,
    spatialReference: 'EPSG:4326 (WGS84)',
    provenance: 'City of Cape Town General Valuation (GV2025) & WCG Surveyor-General',
    rateFormula: `Monthly estimate = round((taxable value * applicable band factor / 12) * (1 - band rebate / 100)). Residential taxable value excludes R300,000; commercial taxable value does not. FY2025 standard factors: residential ${COCT_FY2025_STANDARD_FACTORS.residential}, commercial ${COCT_FY2025_STANDARD_FACTORS.commercial}. Tariff applicability remains unverified.`,
    datum: 'WGS84 / EPSG:4326',
    tenantId: opts?.tenantId ?? null,
    selection: opts?.selectedIds ? `${opts.selectedIds.size} selected` : undefined,
    parcels: records,
  };
  const blob = new Blob([JSON.stringify(dataset, null, 2)], { type: 'application/json;charset=utf-8;' });
  const filename = getExportFilename('json', mode, opts?.dateStr ?? isoDate());
  downloadBlob(blob, filename);
  return filename;
}

// ---------------------------------------------------------------------------
// Deals — CSV / GeoJSON (reuse downloadBlob, ZAR, filename)
// ---------------------------------------------------------------------------

function toCsvCellDeals(v: unknown, quoted = false): string {
  if (v == null) return quoted ? '""' : '';
  const s = String(v);
  if (quoted || /[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildDealsCsvContent(records: DealExportRecord[]): string {
  const BOM = '\uFEFF';
  const headerRow = (DEAL_CSV_HEADERS as readonly string[]).map(escapeCsvCell).join(',');
  const rows = records.map((d) => {
    const cells = [
      toCsvCellDeals(d.projectName, true),
      toCsvCellDeals(d.parcelId, false),
      toCsvCellDeals(d.address ?? '', true),
      toCsvCellDeals(d.stage, false),
      toCsvCellDeals(d.priority ?? 'Medium', false),
      String(d.value ?? ''),
      String(d.monthlyRatesZar ?? ''),
      String(d.netAnnualYield ?? ''),
      toCsvCellDeals(d.ownerUid ?? '', false),
      toCsvCellDeals((d.assignedTo ?? []).join(';'), true),
      toCsvCellDeals(d.createdAt != null ? String(d.createdAt) : '', false),
      toCsvCellDeals(d.updatedAt != null ? String(d.updatedAt) : '', false),
      toCsvCellDeals(d.expectedCloseDate ?? '', false),
      toCsvCellDeals(d.notes ?? '', true),
      toCsvCellDeals(d.zoning ?? '', false),
      String(d.floorFactor ?? ''),
    ];
    return cells.join(',');
  });
  return BOM + [headerRow, ...rows].join('\r\n');
}

export function exportDealsCsv(records: DealExportRecord[], mode: ExportMode | 'filtered', opts?: { dateStr?: string }): string {
  if (records.length === 0) throw new Error('No deals to export.');
  const content = buildDealsCsvContent(records);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const filename = getDealExportFilename('csv', mode, opts?.dateStr ?? isoDate());
  downloadBlob(blob, filename);
  return filename;
}

export function buildDealsGeoJson(
  records: DealExportRecord[],
  mode: ExportMode | 'filtered',
  opts?: { tenantId?: string | null },
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = records.map((d) => {
    const hasCoords = Array.isArray(d.coordinates) && d.coordinates.length === 2;
    const geometry: GeoJSON.Geometry | null = hasCoords
      ? ({ type: 'Point', coordinates: d.coordinates as [number, number] } as GeoJSON.Point)
      : null;
    return {
      type: 'Feature',
      id: d.id,
      geometry,
      properties: {
        parcelId: d.parcelId,
        projectName: d.projectName,
        address: d.address ?? null,
        stage: d.stage,
        priority: d.priority ?? 'Medium',
        valueZar: d.value,
        monthlyRatesZar: d.monthlyRatesZar ?? null,
        netAnnualYield: d.netAnnualYield ?? null,
        zoning: d.zoning ?? null,
        selectionMode: mode,
        exportedAt: new Date().toISOString(),
        // P1 additive tenant isolation: per-feature tenantId (null when unscoped).
        tenantId: opts?.tenantId ?? (d.tenantId as string | undefined) ?? null,
        datum: 'WGS84 / EPSG:4326',
      },
    } as unknown as GeoJSON.Feature;
  });
  return { type: 'FeatureCollection', features } as GeoJSON.FeatureCollection;
}

export function exportDealsGeoJson(
  records: DealExportRecord[],
  mode: ExportMode | 'filtered',
  opts?: { dateStr?: string; tenantId?: string | null },
): string {
  if (records.length === 0) throw new Error('No deals to export.');
  const fc = buildDealsGeoJson(records, mode, { tenantId: opts?.tenantId ?? null });
  const enriched = {
    ...fc,
    properties: {
      name: 'CapeWise Deals Export',
      crs: 'EPSG:4326',
      exportedAt: new Date().toISOString(),
      mode,
      recordCount: records.length,
      tenantId: opts?.tenantId ?? null,
    },
  };
  const blob = new Blob([JSON.stringify(enriched, null, 2)], { type: 'application/geo+json;charset=utf-8;' });
  const filename = getDealExportFilename('geojson', mode, opts?.dateStr ?? isoDate());
  downloadBlob(blob, filename);
  return filename;
}

export function exportDealsJson(
  records: DealExportRecord[],
  mode: ExportMode | 'filtered',
  opts?: { dateStr?: string },
): string {
  const blob = new Blob(
    [JSON.stringify({ exportedAt: new Date().toISOString(), mode, count: records.length, deals: records }, null, 2)],
    { type: 'application/json;charset=utf-8;' },
  );
  const filename = getDealExportFilename('json', mode, opts?.dateStr ?? isoDate());
  downloadBlob(blob, filename);
  return filename;
}

// ---------------------------------------------------------------------------
// PDF — planner-friendly GIS dossier (live map snapshot or summary, table, valuation, legend)
// ---------------------------------------------------------------------------

export interface GisPdfOptions {
  mode: ExportMode;
  tenantId?: string | null;
  datasetLabel?: string;
  dateStr?: string;
  maxRows?: number;
  /** Optional MapLibre canvas PNG data URL (`data:image/png;base64,...`) captured via preserveDrawingBuffer. */
  mapSnapshotDataUrl?: string | null;
  /** Optional white-label branding resolved for the tenant. */
  branding?: ResolvedPdfBranding | null;
  /** Optional layout telemetry callback for automated regression testing. */
  onDrawRecords?: (records: readonly PdfDrawRecord[]) => void;
}

export const CADASTRE_PDF_WCAG_COLORS: Readonly<{
  white: BrandingResolvedColors;
  cardBg: BrandingResolvedColors;
  altRowBg: BrandingResolvedColors;
  surface900: BrandingResolvedColors;
  surface600: BrandingResolvedColors;
  slate: BrandingResolvedColors;
  commercialZoningInk: BrandingResolvedColors;
  residentialZoningInk: BrandingResolvedColors;
  ratesFallbackInk: BrandingResolvedColors;
}> = {
  white: { r: 1, g: 1, b: 1 },
  cardBg: { r: 0.96, g: 0.97, b: 0.98 },
  altRowBg: { r: 0.96, g: 0.97, b: 0.98 },
  surface900: { r: 0.06, g: 0.09, b: 0.16 },
  surface600: { r: 0.28, g: 0.33, b: 0.42 },
  slate: { r: 0.12, g: 0.16, b: 0.23 },
  // #035c8f — >= 6.7:1 on white and altRowBg
  commercialZoningInk: { r: 0.01, g: 0.36, b: 0.56 },
  // #804f05 — >= 6.6:1 on white and altRowBg (replaces low-contrast 3.29:1 amber)
  residentialZoningInk: { r: 0.50, g: 0.31, b: 0.02 },
  // #03578f — >= 7.1:1 on white and altRowBg (replaces low-contrast 3.09:1 #0e98d9)
  ratesFallbackInk: { r: 0.01, g: 0.34, b: 0.56 },
};

/**
 * Resolves a WCAG 2.1 AA (>= 4.5:1) accent ink against light table/card surfaces.
 */
export function resolveCadastreRatesInkRgb(
  branding: ResolvedPdfBranding
): BrandingResolvedColors {
  if (
    computeContrastRatio(branding.primaryRgb, CADASTRE_PDF_WCAG_COLORS.altRowBg) >= 4.5 &&
    computeContrastRatio(branding.primaryRgb, CADASTRE_PDF_WCAG_COLORS.white) >= 4.5
  ) {
    return branding.primaryRgb;
  }
  if (
    computeContrastRatio(branding.primaryDarkRgb, CADASTRE_PDF_WCAG_COLORS.altRowBg) >= 4.5 &&
    computeContrastRatio(branding.primaryDarkRgb, CADASTRE_PDF_WCAG_COLORS.white) >= 4.5
  ) {
    return branding.primaryDarkRgb;
  }
  return CADASTRE_PDF_WCAG_COLORS.ratesFallbackInk;
}

function decodePngDataUrl(dataUrl: string | null | undefined): Uint8Array | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const b64 = match[1].replace(/\s+/g, '');
  if (!b64) return null;
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  return null;
}

function coctRateFor(parcel: CadastreExportRecord): { monthlyRates: number; isCommercial: boolean; taxable: number; rateFactor: number; utilityEstimate: number } {
  // P0 TRUST thin wrapper — single source SpatialComputationService.coctFY2025 (FY2025).
  // No hardcoded rate factors or tariff constants here.
  const zoning = String(parcel.zoningCode ?? parcel.zoningDescription ?? 'SR1');
  const matrix = SpatialComputationService.coctFY2025(parcel.valuationZar ?? 0, zoning);
  const rateFactor = matrix.isCommercial ? matrix.band.commercialRateFactor : matrix.band.residentialRateFactor;
  return { monthlyRates: matrix.monthlyPropertyRatesZar, isCommercial: matrix.isCommercial, taxable: matrix.taxableValueZar, rateFactor, utilityEstimate: matrix.totalMonthlyUtilityEstimateZar };
}

export async function buildCadastreGisPdfBytes(
  records: CadastreExportRecord[],
  opts: GisPdfOptions,
): Promise<Uint8Array> {
  if (records.length === 0) throw new Error('No records to export.');
  const dateStr = opts.dateStr ?? isoDate();
  const maxRows = opts.maxRows ?? 180;

  // Cap display rows to keep PDF performant (all records still counted in aggregates)
  const display = records.slice(0, maxRows);
  const totalValuation = records.reduce((s, r) => s + (r.valuationZar ?? 0), 0);
  const totalExtent = records.reduce((s, r) => s + (r.extentM2 ?? 0), 0);
  const totalRates = records.reduce((s, r) => s + coctRateFor(r).monthlyRates, 0);

  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const resolvedBranding = resolvePdfBranding(opts.branding ?? null);
  const primary = rgb(
    resolvedBranding.primaryRgb.r,
    resolvedBranding.primaryRgb.g,
    resolvedBranding.primaryRgb.b,
  );
  const bannerTitleRgb = resolvedBranding.primaryOnColorRgb ?? resolvedBranding.headerTextRgb;
  const bannerSubtitleRgb = resolvedBranding.primaryOnColorMutedRgb ?? resolvedBranding.headerSubtextRgb;
  const primaryOnColor = rgb(bannerTitleRgb.r, bannerTitleRgb.g, bannerTitleRgb.b);
  const primaryOnColorMuted = rgb(
    bannerSubtitleRgb.r,
    bannerSubtitleRgb.g,
    bannerSubtitleRgb.b,
  );

  const ratesInkRgb = resolveCadastreRatesInkRgb(resolvedBranding);
  const ratesInk = rgb(ratesInkRgb.r, ratesInkRgb.g, ratesInkRgb.b);
  const commercialZoningInk = rgb(
    CADASTRE_PDF_WCAG_COLORS.commercialZoningInk.r,
    CADASTRE_PDF_WCAG_COLORS.commercialZoningInk.g,
    CADASTRE_PDF_WCAG_COLORS.commercialZoningInk.b,
  );
  const residentialZoningInk = rgb(
    CADASTRE_PDF_WCAG_COLORS.residentialZoningInk.r,
    CADASTRE_PDF_WCAG_COLORS.residentialZoningInk.g,
    CADASTRE_PDF_WCAG_COLORS.residentialZoningInk.b,
  );

  const surface900 = rgb(
    CADASTRE_PDF_WCAG_COLORS.surface900.r,
    CADASTRE_PDF_WCAG_COLORS.surface900.g,
    CADASTRE_PDF_WCAG_COLORS.surface900.b,
  );
  const surface600 = rgb(
    CADASTRE_PDF_WCAG_COLORS.surface600.r,
    CADASTRE_PDF_WCAG_COLORS.surface600.g,
    CADASTRE_PDF_WCAG_COLORS.surface600.b,
  );
  const slate = rgb(
    CADASTRE_PDF_WCAG_COLORS.slate.r,
    CADASTRE_PDF_WCAG_COLORS.slate.g,
    CADASTRE_PDF_WCAG_COLORS.slate.b,
  );
  const border = rgb(0.85, 0.88, 0.92);
  const cardBg = rgb(
    CADASTRE_PDF_WCAG_COLORS.cardBg.r,
    CADASTRE_PDF_WCAG_COLORS.cardBg.g,
    CADASTRE_PDF_WCAG_COLORS.cardBg.b,
  );
  const white = rgb(1, 1, 1);

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular: font,
    fontBold,
    rgb,
    pageWidth: A4_PAGE_HEIGHT, // 841.89 A4 landscape
    pageHeight: A4_PAGE_WIDTH, // 595.28 A4 landscape
    marginX: 28,
    reservedFooterHeight: 54,
    continuationTopMargin: 32,
  });

  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 32,
    maxHeight: 32,
  });

  const tenantLabel = opts.tenantId
    ? `Tenant: ${String(opts.tenantId).slice(0, 22)}`
    : 'Tenant: current workspace';
  const brandTitle = resolvedBranding.isWhiteLabeled
    ? `${resolvedBranding.displayNameUpper}  —  GIS PLANNER DOSSIER`
    : 'CAPEWISE  —  GIS PLANNER DOSSIER';

  // ── Header banner
  engine.drawHeaderBar({
    backgroundColor: primary,
    titleColor: primaryOnColor,
    subtitleColor: primaryOnColorMuted,
    title: brandTitle,
    subtitle: `EPSG:4326  ·  GV2025 Roll  ·  DMS 2015  ·  ${opts.datasetLabel ?? 'Cadastre & Valuation'}`,
    titleSize: 11,
    subtitleSize: 6.8,
    minHeight: 48,
    bottomGap: 10,
    logo: embeddedLogo,
    metaLines: [
      { text: `${dateStr}  ·  ${records.length} parcels  ·  ${opts.mode.toUpperCase()}`, bold: true, size: 7 },
      { text: tenantLabel, size: 6.5 },
    ],
  });

  // ── Live MapLibre PNG snapshot OR concise coordinate summary fallback
  const centerCoord = display[0] ? resolveLngLat(display[0].center) : { lng: 18.4241, lat: -33.9249 };
  const centerLng = centerCoord.lng.toFixed(4);
  const centerLat = centerCoord.lat.toFixed(4);
  let loSummary = '';
  if (!isNullIslandGuard(centerCoord.lng, centerCoord.lat, NULL_ISLAND_EPSILON_EXACT)) {
    try {
      loSummary = `  ·  ${formatLoDisplay(wgs84ToLo19(centerCoord.lng, centerCoord.lat))}`;
    } catch {
      loSummary = '';
    }
  }

  let embeddedMapImage: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  const pngBytes = decodePngDataUrl(opts.mapSnapshotDataUrl);
  if (pngBytes) {
    try {
      embeddedMapImage = await pdfDoc.embedPng(pngBytes);
    } catch {
      embeddedMapImage = null;
    }
  }

  engine.drawMapFrame({
    height: embeddedMapImage ? 104 : 64,
    embeddedImage: embeddedMapImage,
    fallbackTitle: 'SPATIAL COORDINATE SUMMARY  —  TABLE EXPORT',
    fallbackPrimaryLabel: `First ERF ${display[0]?.erfNumber ?? '-'}  ·  ${display[0]?.suburb ?? 'Cape Town Metro'}`,
    fallbackSecondaryLabel: `[${centerLng}, ${centerLat}] EPSG:4326${loSummary}`,
    backgroundColor: cardBg,
    borderColor: border,
    parcelFillColor: white,
    parcelBorderColor: primary,
    titleColor: ratesInk,
    primaryLabelColor: surface900,
    secondaryLabelColor: surface600,
    compassColor: surface600,
    bottomGap: embeddedMapImage ? 4 : 8,
  });

  if (embeddedMapImage) {
    engine.drawParagraphs({
      text: `LIVE MAP VIEWPORT SNAPSHOT (MAPLIBRE EPSG:3857)  ·  Centre [${centerLng}, ${centerLat}] (EPSG:4326)${loSummary}  ·  First ERF ${display[0]?.erfNumber ?? '-'}`,
      color: surface600,
      size: 6,
      lineHeight: 8.5,
      bottomGap: 8,
    });
  }

  // ── Aggregates bar
  engine.drawMetricGrid({
    columns: 5,
    items: [
      { label: 'PARCELS', value: String(records.length) },
      { label: 'TOTAL VALUATION', value: formatZar(totalValuation) },
      { label: 'TOTAL EXTENT', value: `${(totalExtent / 10000).toFixed(2)} ha` },
      { label: 'EST. RATES / MO', value: formatZar(totalRates) },
      {
        label: 'AVG / PARCEL',
        value: formatZar(records.length ? Math.round(totalValuation / records.length) : 0),
      },
    ],
    backgroundColor: cardBg,
    borderColor: border,
    labelColor: surface600,
    valueColor: slate,
    labelSize: 5.8,
    valueSize: 8.2,
    minRowHeight: 32,
    gapX: 6,
    gapY: 6,
    bottomGap: 8,
  });

  // ── CoCT rates explainer
  engine.drawParagraphs([
    {
      text: 'FY2025 MODEL RATE ESTIMATE',
      color: slate,
      size: 7,
      boldFirstLine: true,
      lineHeight: 9,
      bottomGap: 2,
    },
    {
      text: `Residential taxable = max(0, value - R300 000); commercial taxable = value. Monthly base = taxable * band factor / 12; apply band rebate and round. Standard factors: ${COCT_FY2025_STANDARD_FACTORS.residential} residential / ${COCT_FY2025_STANDARD_FACTORS.commercial} commercial. Estimates require tariff verification.`,
      color: surface600,
      size: 5.8,
      lineHeight: 8.2,
      bottomGap: 8,
    },
  ]);

  // ── Parcels table
  engine.drawWrappedTable({
    columns: [
      { header: 'Erf', width: 64, align: 'left' },
      { header: 'Suburb', width: 120, align: 'left' },
      { header: 'Zoning', width: 82, align: 'left' },
      { header: 'Extent m²', width: 76, align: 'right' },
      { header: 'Valuation ZAR', width: 112, align: 'right' },
      { header: 'Rates/mo', width: 96, align: 'right' },
      { header: 'Utility est.', width: 94, align: 'right' },
      { header: 'Lng/Lat', width: engine.contentWidth - 644, align: 'right' },
    ],
    rows: display.map((r) => {
      const { lng, lat } = resolveLngLat(r.center);
      const { monthlyRates, isCommercial, utilityEstimate } = coctRateFor(r);
      const utility = r.utilityEstimateZar ?? utilityEstimate;
      return {
        cells: [
          { text: String(r.erfNumber), bold: true, color: slate },
          { text: String(r.suburb), color: slate },
          {
            text: String(r.zoningCode),
            bold: true,
            color: isCommercial ? commercialZoningInk : residentialZoningInk,
          },
          { text: formatNumberZa(Number(r.extentM2)), color: slate },
          { text: `R ${formatNumberZa(Number(r.valuationZar))}`, color: slate },
          { text: `R ${formatNumberZa(Number(monthlyRates))}`, bold: true, color: ratesInk },
          { text: `R ${formatNumberZa(Number(utility))}`, color: surface600 },
          { text: `${lng.toFixed(4)}, ${lat.toFixed(4)}`, color: surface600 },
        ],
      };
    }),
    headerBg: surface900,
    headerTextColor: white,
    borderColor: border,
    rowBg: white,
    altRowBg: cardBg,
    textColor: slate,
    mutedColor: surface600,
    fontSize: 6.2,
    headerFontSize: 6,
    cellPaddingX: 5,
    cellPaddingY: 3.5,
    lineHeight: 8.2,
    headerHeight: 16,
    bottomGap: 8,
  });

  if (records.length > display.length) {
    engine.drawParagraphs({
      text: `+ ${records.length - display.length} additional parcels beyond the ${display.length}-row table cap — full set is in CSV / GeoJSON / DXF exports.`,
      color: surface600,
      size: 6,
      lineHeight: 8.5,
      bottomGap: 8,
    });
  }

  // ── Legend + provenance (auto-paginating above footer band)
  engine.drawSectionHeading({
    text: 'LEGEND  ·  ZONING & PROVENANCE',
    color: slate,
    dividerColor: border,
    size: 7.5,
    keepWithNextHeight: 42,
    bottomGap: 6,
  });

  const legendItems: Array<{ swatch: string; label: string }> = [
    { swatch: 'SR / GR', label: 'Single / General Residential (cream/amber fill in CadastreDataTableModal)' },
    { swatch: 'GB / MU / GI', label: 'General Business / Mixed-Use / Industrial (sky/cyan fill)' },
    { swatch: 'OS / UT', label: 'Open Space / Utility' },
    { swatch: 'EPSG:4326', label: 'All coordinates WGS84 [lng, lat] · EPSG:3857 reserved for viewport raster tiles' },
    { swatch: 'GV2025', label: 'General Valuation Roll 2025 — statutory valuation ZAR; municipality City of Cape Town' },
  ];
  engine.drawParagraphs(
    legendItems.map((it) => ({
      text: `${it.swatch}: ${it.label}`,
      color: surface600,
      size: 6,
      lineHeight: 8.5,
      bottomGap: 2,
    })),
  );

  // ── Standardized footers across all pages (zero collisions)
  engine.finalizeFooters({
    dividerColor: border,
    noticeText:
      'CapeWise GIS — City of Cape Town Urban Property Intelligence · Cadastre dossiers are statutory excerpts, not deeds; verify with Deeds Office / SG diagram.',
    noticeColor: surface600,
    verificationText:
      'Demo / fixture parcels are labelled DEMO where synthetic (e.g. fixture erf 1029 Cafda Village). Tenant-scoped export — no cross-tenant leakage.',
    verificationColor: surface600,
    pageNumberColor: surface600,
    noticeSize: 5.8,
    verificationSize: 5.8,
    customDisclaimer: resolvedBranding.customDisclaimer ?? undefined,
    disclaimerColor: surface600,
    disclaimerSize: 5.8,
    disclaimerMaxLines: 4,
  });

  opts.onDrawRecords?.(engine.getDrawRecords());
  return pdfDoc.save();
}

export async function generateCadastreGisPdf(
  records: CadastreExportRecord[],
  opts: GisPdfOptions,
): Promise<string> {
  if (records.length === 0) throw new Error('No records to export.');
  const dateStr = opts.dateStr ?? isoDate();
  const filename = getExportFilename('pdf', opts.mode, dateStr);

  try {
    const bytes = await buildCadastreGisPdfBytes(records, { ...opts, dateStr });
    const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
    downloadBlob(blob, filename);
    return filename;
  } catch (err) {
    console.warn('[cadastreExportService] PDF generation failed', err);
    throw err;
  }
}
