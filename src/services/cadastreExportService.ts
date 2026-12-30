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
 *   - pdf-lib (PDFDocument, rgb, StandardFonts) dynamic/static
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
 *   - 2026-12-29: Hardened GIS PDF exporter with sanitizePdfText, WCAG 2.1 AA
 *     contrast palette, 60pt legend pagination guard, unified per-page footer
 *     stamping, and removed the window.print() fallback on PDF errors.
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
import { auditService } from '@/services/AuditService';
import { getLayer } from '@/registry/mapLayerRegistry';

const CADASTRE_LAYER_META = getLayer('erf_boundaries');
const CADASTRE_EXPORT_ATTRIBUTION =
  CADASTRE_LAYER_META?.attribution ?? 'City of Cape Town / Western Cape Government';
const CADASTRE_EXPORT_LICENSE =
  CADASTRE_LAYER_META?.license ??
  'City of Cape Town Open Data Terms of Use (capetown.gov.za/General/Terms-of-use-open-data)';
const DEALS_EXPORT_ATTRIBUTION = 'CapeWise Tenant Deal Pipeline';
const DEALS_EXPORT_LICENSE = 'Tenant-owned workspace data — internal use only';

async function logDataExportAudit(params: {
  scope: string;
  format: string;
  layerIds: string[];
  recordCount: number;
  filename: string;
  tenantId?: string | null;
}): Promise<void> {
  await auditService.logAction({
    action: 'data_export',
    targetId: params.filename,
    targetTenant: params.tenantId ?? '',
    metadata: {
      scope: params.scope,
      format: params.format,
      layerIds: params.layerIds,
      recordCount: params.recordCount,
      filename: params.filename,
    },
  });
}
import { sanitizePdfText } from '@/services/pdf/pdfTextLayout';
import { resolveContrastForegroundRgb } from '@/services/branding/pdfBrandingAdapter';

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
  'CreatedAt',
  'UpdatedAt',
  'TargetClose',
  'Zoning',
  'FAR',
] as const;

/**
 * Explicit allowlist of non-PII original CSV columns permitted to pass through
 * enriched bulk-import exports by default (POPIA data minimization).
 */
export const ALLOWED_IMPORT_ORIGINAL_HEADERS = new Set<string>([
  'client_ref',
  'ref',
  'reference',
  'external_id',
  'id',
  'parcel_id',
  'parcelid',
  'erf',
  'erf_no',
  'erfno',
  'erf_number',
  'erfnumber',
  'erf_nmbr',
  'prty_nmbr',
  'sg_no',
  'sg26',
  'sg26_code',
  'sg_code',
  'address',
  'street_address',
  'streetaddress',
  'full_address',
  'fulladdress',
  'full_addr',
  'addr',
  'property_address',
  'site_address',
  'location',
  'street',
  'suburb',
  'suburb_name',
  'ofc_sbrb_name',
  'town',
  'town_name',
  'allotment',
  'allotment_area',
  'municipality',
  'city',
  'province',
  'postal_code',
  'zoning',
  'zoning_code',
  'extent',
  'extent_m2',
  'area',
  'area_sqm',
  'valuation',
  'valuation_zar',
  'lat',
  'latitude',
  'coord_lat',
  'y_coord',
  'lng',
  'lon',
  'long',
  'longitude',
  'coord_lng',
  'coord_lon',
  'x_coord',
  'wkt',
  'geometry',
  'geojson',
]);

function isAllowedImportOriginalHeader(header: string): boolean {
  const normalized = header.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ALLOWED_IMPORT_ORIGINAL_HEADERS.has(normalized);
}

export interface SanitizedCadastreExportRecord {
  id: string;
  erfNumber: string;
  address: string;
  suburb: string;
  municipality: string;
  allotmentArea: string;
  zoningCode: string;
  zoningDescription: string;
  zoningScheme: string;
  extentM2: number;
  valuationZar: number;
  monthlyRatesZar: number | null;
  utilityEstimateZar: number | null;
  center: { lng: number; lat: number };
  coordinates: number[][][] | [number, number][][] | null;
  tenantId: string | null;
}

export interface SanitizedDealExportRecord {
  id: string;
  parcelId: string;
  projectName: string;
  address: string | null;
  stage: string;
  priority: string;
  value: number;
  monthlyRatesZar: number | null;
  netAnnualYield: number | null;
  createdAt: string | null;
  updatedAt: string | null;
  expectedCloseDate: string | null;
  zoning: string | null;
  floorFactor: number | null;
  coordinates: [number, number] | null;
  tenantId: string | null;
}

export function sanitizeCadastreForExport(p: CadastreExportRecord): SanitizedCadastreExportRecord {
  const { lng, lat } = resolveLngLat(p.center);
  return {
    id: p.id,
    erfNumber: p.erfNumber,
    address: p.address,
    suburb: p.suburb,
    municipality: p.municipality,
    allotmentArea: p.allotmentArea,
    zoningCode: p.zoningCode,
    zoningDescription: p.zoningDescription,
    zoningScheme: p.zoningScheme ?? 'DMS 2015',
    extentM2: p.extentM2,
    valuationZar: p.valuationZar,
    monthlyRatesZar: p.monthlyRatesZar ?? null,
    utilityEstimateZar: p.utilityEstimateZar ?? null,
    center: { lng, lat },
    coordinates: p.coordinates ?? null,
    tenantId: p.tenantId ?? null,
  };
}

export function sanitizeDealForExport(d: DealExportRecord): SanitizedDealExportRecord {
  return {
    id: d.id,
    parcelId: d.parcelId,
    projectName: d.projectName,
    address: d.address ?? null,
    stage: d.stage,
    priority: d.priority ?? 'Medium',
    value: d.value,
    monthlyRatesZar: d.monthlyRatesZar ?? null,
    netAnnualYield: d.netAnnualYield ?? null,
    createdAt: d.createdAt != null ? String(d.createdAt) : null,
    updatedAt: d.updatedAt != null ? String(d.updatedAt) : null,
    expectedCloseDate: d.expectedCloseDate ?? null,
    zoning: d.zoning ?? null,
    floorFactor: d.floorFactor ?? null,
    coordinates: Array.isArray(d.coordinates) && d.coordinates.length === 2 ? d.coordinates : null,
    tenantId: d.tenantId ?? null,
  };
}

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

export async function exportCadastreCsv(
  records: CadastreExportRecord[],
  mode: ExportMode,
  opts?: { dateStr?: string; tenantId?: string | null },
): Promise<string> {
  if (records.length === 0) throw new Error('No records to export.');
  const content = buildCadastreCsvContent(records);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const filename = getExportFilename('csv', mode, opts?.dateStr ?? isoDate());
  await logDataExportAudit({
    scope: `cadastre:${mode}`,
    format: 'csv',
    layerIds: ['erf_boundaries'],
    recordCount: records.length,
    filename,
    tenantId: opts?.tenantId ?? null,
  });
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
  const allowlistedHeaders = originalHeaders.filter(isAllowedImportOriginalHeader);
  const allHeaders = [...allowlistedHeaders, ...ENRICHED_IMPORT_CSV_HEADERS];
  const headerRow = allHeaders.map(escapeCsvCell).join(',');

  const lines = filtered.map((item) => {
    const origCells = allowlistedHeaders.map((h) => escapeCsvCell(item.originalRow?.[h] ?? ''));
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

export async function exportEnrichedImportCsv(
  rows: EnrichedImportExportRow[],
  originalHeaders: string[],
  opts?: { dateStr?: string; errorsOnly?: boolean; tenantId?: string | null },
): Promise<string> {
  const filtered = opts?.errorsOnly ? rows.filter((r) => r.status !== 'matched') : rows;
  if (filtered.length === 0) throw new Error('No rows to export.');
  const content = buildEnrichedImportCsvContent(rows, originalHeaders, opts);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const dateStr = opts?.dateStr ?? isoDate();
  const suffix = opts?.errorsOnly ? 'errors' : 'enriched';
  const filename = `capewise_import_${dateStr}_${suffix}.csv`;
  await logDataExportAudit({
    scope: opts?.errorsOnly ? 'import:errors' : 'import:enriched',
    format: 'csv',
    layerIds: ['erf_boundaries'],
    recordCount: filtered.length,
    filename,
    tenantId: opts?.tenantId ?? null,
  });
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
        attribution: CADASTRE_EXPORT_ATTRIBUTION,
        license: CADASTRE_EXPORT_LICENSE,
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

export async function exportCadastreGeoJson(
  records: CadastreExportRecord[],
  opts: CadastreGeoJsonOptions & { dateStr?: string },
): Promise<string> {
  if (records.length === 0) throw new Error('No records to export.');
  const fc = buildCadastreGeoJson(records, opts);
  // Annotate collection-level provenance (non-standard but useful for QGIS/ArcGIS readers)
  const enriched = {
    ...fc,
    properties: {
      name: 'CapeWise Cadastre Export',
      crs: 'EPSG:4326',
      datum: 'WGS84',
      attribution: CADASTRE_EXPORT_ATTRIBUTION,
      license: CADASTRE_EXPORT_LICENSE,
      exportedAt: new Date().toISOString(),
      mode: opts.mode,
      recordCount: records.length,
      tenantId: opts.tenantId ?? null,
    },
  };
  const blob = new Blob([JSON.stringify(enriched, null, 2)], { type: 'application/geo+json;charset=utf-8;' });
  const filename = getExportFilename('geojson', opts.mode, opts.dateStr ?? isoDate());
  await logDataExportAudit({
    scope: `cadastre:${opts.mode}`,
    format: 'geojson',
    layerIds: ['erf_boundaries'],
    recordCount: records.length,
    filename,
    tenantId: opts.tenantId ?? null,
  });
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
        attribution: CADASTRE_EXPORT_ATTRIBUTION,
        license: CADASTRE_EXPORT_LICENSE,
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

export async function exportCadastreDxf(
  records: CadastreExportRecord[],
  opts: CadastreDxfOptions,
): Promise<string> {
  const dxfText = buildCadastreDxfContent(records, { crs: opts.crs, mode: opts.mode });
  const blob = new Blob([dxfText], { type: 'application/dxf;charset=utf-8;' });
  const filename = getExportFilename('dxf', opts.mode, opts.dateStr ?? isoDate());
  await logDataExportAudit({
    scope: `cadastre:${opts.mode}`,
    format: 'dxf',
    layerIds: ['erf_boundaries'],
    recordCount: records.length,
    filename,
    tenantId: opts.tenantId ?? null,
  });
  downloadBlob(blob, filename);
  return filename;
}

export function buildCadastreJsonPayload(
  records: CadastreExportRecord[],
  mode: ExportMode,
  opts?: { tenantId?: string | null; selectedIds?: Set<string> },
) {
  return {
    title: 'CapeWise Cadastre & Valuation Roll Dataset',
    exportedAt: new Date().toISOString(),
    exportMode: mode,
    recordCount: records.length,
    spatialReference: 'EPSG:4326 (WGS84)',
    provenance: 'City of Cape Town General Valuation (GV2025) & WCG Surveyor-General',
    attribution: CADASTRE_EXPORT_ATTRIBUTION,
    license: CADASTRE_EXPORT_LICENSE,
    rateFormula: `Monthly estimate = round((taxable value * applicable band factor / 12) * (1 - band rebate / 100)). Residential taxable value excludes R300,000; commercial taxable value does not. FY2025 standard factors: residential ${COCT_FY2025_STANDARD_FACTORS.residential}, commercial ${COCT_FY2025_STANDARD_FACTORS.commercial}. Tariff applicability remains unverified.`,
    datum: 'WGS84 / EPSG:4326',
    tenantId: opts?.tenantId ?? null,
    ...(opts?.selectedIds ? { selection: `${opts.selectedIds.size} selected` } : {}),
    parcels: records.map(sanitizeCadastreForExport),
  };
}

export async function exportCadastreJson(
  records: CadastreExportRecord[],
  mode: ExportMode,
  opts?: { dateStr?: string; tenantId?: string | null; selectedIds?: Set<string> },
): Promise<string> {
  if (records.length === 0) throw new Error('No records to export.');
  const dataset = buildCadastreJsonPayload(records, mode, opts);
  const blob = new Blob([JSON.stringify(dataset, null, 2)], { type: 'application/json;charset=utf-8;' });
  const filename = getExportFilename('json', mode, opts?.dateStr ?? isoDate());
  await logDataExportAudit({
    scope: `cadastre:${mode}`,
    format: 'json',
    layerIds: ['erf_boundaries'],
    recordCount: records.length,
    filename,
    tenantId: opts?.tenantId ?? null,
  });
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
    const safe = sanitizeDealForExport(d);
    const cells = [
      toCsvCellDeals(safe.projectName, true),
      toCsvCellDeals(safe.parcelId, false),
      toCsvCellDeals(safe.address ?? '', true),
      toCsvCellDeals(safe.stage, false),
      toCsvCellDeals(safe.priority, false),
      String(safe.value ?? ''),
      String(safe.monthlyRatesZar ?? ''),
      String(safe.netAnnualYield ?? ''),
      toCsvCellDeals(safe.createdAt ?? '', false),
      toCsvCellDeals(safe.updatedAt ?? '', false),
      toCsvCellDeals(safe.expectedCloseDate ?? '', false),
      toCsvCellDeals(safe.zoning ?? '', false),
      String(safe.floorFactor ?? ''),
    ];
    return cells.join(',');
  });
  return BOM + [headerRow, ...rows].join('\r\n');
}

export async function exportDealsCsv(
  records: DealExportRecord[],
  mode: ExportMode | 'filtered',
  opts?: { dateStr?: string; tenantId?: string | null },
): Promise<string> {
  if (records.length === 0) throw new Error('No deals to export.');
  const content = buildDealsCsvContent(records);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const filename = getDealExportFilename('csv', mode, opts?.dateStr ?? isoDate());
  await logDataExportAudit({
    scope: `deals:${mode}`,
    format: 'csv',
    layerIds: ['deals'],
    recordCount: records.length,
    filename,
    tenantId: opts?.tenantId ?? null,
  });
  downloadBlob(blob, filename);
  return filename;
}

export function buildDealsGeoJson(
  records: DealExportRecord[],
  mode: ExportMode | 'filtered',
  opts?: { tenantId?: string | null },
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = records.map((d) => {
    const safe = sanitizeDealForExport(d);
    const hasCoords = Array.isArray(safe.coordinates) && safe.coordinates.length === 2;
    const geometry: GeoJSON.Geometry | null = hasCoords
      ? ({ type: 'Point', coordinates: safe.coordinates as [number, number] } as GeoJSON.Point)
      : null;
    return {
      type: 'Feature',
      id: safe.id,
      geometry,
      properties: {
        parcelId: safe.parcelId,
        projectName: safe.projectName,
        address: safe.address,
        stage: safe.stage,
        priority: safe.priority,
        valueZar: safe.value,
        monthlyRatesZar: safe.monthlyRatesZar,
        netAnnualYield: safe.netAnnualYield,
        zoning: safe.zoning,
        selectionMode: mode,
        exportedAt: new Date().toISOString(),
        attribution: DEALS_EXPORT_ATTRIBUTION,
        license: DEALS_EXPORT_LICENSE,
        // P1 additive tenant isolation: per-feature tenantId (null when unscoped).
        tenantId: opts?.tenantId ?? safe.tenantId ?? null,
        datum: 'WGS84 / EPSG:4326',
      },
    } as unknown as GeoJSON.Feature;
  });
  return { type: 'FeatureCollection', features } as GeoJSON.FeatureCollection;
}

export async function exportDealsGeoJson(
  records: DealExportRecord[],
  mode: ExportMode | 'filtered',
  opts?: { dateStr?: string; tenantId?: string | null },
): Promise<string> {
  if (records.length === 0) throw new Error('No deals to export.');
  const fc = buildDealsGeoJson(records, mode, { tenantId: opts?.tenantId ?? null });
  const enriched = {
    ...fc,
    properties: {
      name: 'CapeWise Deals Export',
      crs: 'EPSG:4326',
      attribution: DEALS_EXPORT_ATTRIBUTION,
      license: DEALS_EXPORT_LICENSE,
      exportedAt: new Date().toISOString(),
      mode,
      recordCount: records.length,
      tenantId: opts?.tenantId ?? null,
    },
  };
  const blob = new Blob([JSON.stringify(enriched, null, 2)], { type: 'application/geo+json;charset=utf-8;' });
  const filename = getDealExportFilename('geojson', mode, opts?.dateStr ?? isoDate());
  await logDataExportAudit({
    scope: `deals:${mode}`,
    format: 'geojson',
    layerIds: ['deals'],
    recordCount: records.length,
    filename,
    tenantId: opts?.tenantId ?? null,
  });
  downloadBlob(blob, filename);
  return filename;
}

export function buildDealsJsonPayload(
  records: DealExportRecord[],
  mode: ExportMode | 'filtered',
) {
  return {
    exportedAt: new Date().toISOString(),
    mode,
    count: records.length,
    attribution: DEALS_EXPORT_ATTRIBUTION,
    license: DEALS_EXPORT_LICENSE,
    deals: records.map(sanitizeDealForExport),
  };
}

export async function exportDealsJson(
  records: DealExportRecord[],
  mode: ExportMode | 'filtered',
  opts?: { dateStr?: string; tenantId?: string | null },
): Promise<string> {
  if (records.length === 0) throw new Error('No deals to export.');
  const payload = buildDealsJsonPayload(records, mode);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
  const filename = getDealExportFilename('json', mode, opts?.dateStr ?? isoDate());
  await logDataExportAudit({
    scope: `deals:${mode}`,
    format: 'json',
    layerIds: ['deals'],
    recordCount: records.length,
    filename,
    tenantId: opts?.tenantId ?? null,
  });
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
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  // Palette — WCAG 2.1 AA compliant inks (>= 4.5:1) for print (light paper)
  const primary = rgb(
    CADASTRE_PDF_PALETTE.primary.r,
    CADASTRE_PDF_PALETTE.primary.g,
    CADASTRE_PDF_PALETTE.primary.b,
  );
  const bannerContrast = resolveContrastForegroundRgb(CADASTRE_PDF_PALETTE.primary);
  const bannerPrimaryInk = rgb(
    bannerContrast.primary.r,
    bannerContrast.primary.g,
    bannerContrast.primary.b,
  );
  const bannerMutedInk = rgb(
    bannerContrast.muted.r,
    bannerContrast.muted.g,
    bannerContrast.muted.b,
  );
  const surface900 = rgb(
    CADASTRE_PDF_PALETTE.surface900.r,
    CADASTRE_PDF_PALETTE.surface900.g,
    CADASTRE_PDF_PALETTE.surface900.b,
  );
  const surface500 = rgb(
    CADASTRE_PDF_PALETTE.surface500.r,
    CADASTRE_PDF_PALETTE.surface500.g,
    CADASTRE_PDF_PALETTE.surface500.b,
  );
  const border = rgb(
    CADASTRE_PDF_PALETTE.border.r,
    CADASTRE_PDF_PALETTE.border.g,
    CADASTRE_PDF_PALETTE.border.b,
  );
  const cardBg = rgb(
    CADASTRE_PDF_PALETTE.cardBg.r,
    CADASTRE_PDF_PALETTE.cardBg.g,
    CADASTRE_PDF_PALETTE.cardBg.b,
  );
  const rowEvenBg = rgb(
    CADASTRE_PDF_PALETTE.rowEvenBg.r,
    CADASTRE_PDF_PALETTE.rowEvenBg.g,
    CADASTRE_PDF_PALETTE.rowEvenBg.b,
  );
  const slate = rgb(
    CADASTRE_PDF_PALETTE.slate.r,
    CADASTRE_PDF_PALETTE.slate.g,
    CADASTRE_PDF_PALETTE.slate.b,
  );
  const commercialZoningInk = rgb(
    CADASTRE_PDF_PALETTE.commercialZoning.r,
    CADASTRE_PDF_PALETTE.commercialZoning.g,
    CADASTRE_PDF_PALETTE.commercialZoning.b,
  );
  const residentialZoningInk = rgb(
    CADASTRE_PDF_PALETTE.residentialZoning.r,
    CADASTRE_PDF_PALETTE.residentialZoning.g,
    CADASTRE_PDF_PALETTE.residentialZoning.b,
  );

  const addPage = (): ReturnType<typeof pdfDoc.addPage> => pdfDoc.addPage([842, 595]); // A4 landscape for table
  let page: ReturnType<typeof pdfDoc.addPage> = addPage();
  const margin = 24;

  const drawText = (
    text: string,
    x: number,
    y: number,
    size = 7,
    color = rgb(0.12, 0.12, 0.12),
    f = font,
  ): void => {
    const safeText = sanitizePdfText(text);
    if (!safeText) return;
    page.drawText(safeText, { x, y, size, font: f, color });
  };

  const drawRect = (x: number, y: number, w: number, h: number, color = cardBg, bc = border): void => {
    page.drawRectangle({ x, y, width: w, height: h, color, borderColor: bc, borderWidth: 1 });
  };

  // ── Header banner
  page.drawRectangle({ x: 0, y: 595 - 44, width: 842, height: 44, color: primary });
  drawText('CAPEWISE  —  GIS PLANNER DOSSIER', margin, 595 - 22, 11, bannerPrimaryInk, fontBold);
  drawText(`EPSG:4326  ·  GV2025 Roll  ·  DMS 2015  ·  ${opts.datasetLabel ?? 'Cadastre & Valuation'}`, margin, 595 - 34, 6.5, bannerMutedInk);
  const tenantLabel = opts.tenantId ? `Tenant: ${String(opts.tenantId).slice(0, 22)}` : 'Tenant: current workspace';
  drawText(`${dateStr}  ·  ${records.length} parcels  ·  Mode: ${opts.mode.toUpperCase()}  ·  ${tenantLabel}`, 842 - margin - 360, 595 - 22, 7, bannerPrimaryInk, fontMono);
  drawText('Tenant-scoped — no cross-tenant data · DEMO labels where fixture provenance is synthetic', 842 - margin - 360, 595 - 32, 5.5, bannerMutedInk);

  let cursorY = 595 - 58;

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

  const fullBoxW = 842 - margin * 2;
  if (embeddedMapImage) {
    const snapBoxH = 118;
    const headerBarH = 18;
    drawRect(margin, cursorY - snapBoxH, fullBoxW, snapBoxH);
    drawText('LIVE MAP VIEWPORT SNAPSHOT  —  MAPLIBRE (EPSG:3857)', margin + 10, cursorY - 12, 7, primary, fontBold);
    drawText(
      `Centre [${centerLng}, ${centerLat}] (EPSG:4326)${loSummary}  ·  First ERF ${display[0]?.erfNumber ?? '—'}`,
      margin + 235,
      cursorY - 12,
      6,
      surface500,
      fontMono,
    );
    const padX = 8;
    const padBottom = 6;
    const availW = fullBoxW - padX * 2;
    const availH = snapBoxH - headerBarH - padBottom;
    const scale = Math.min(availW / Math.max(1, embeddedMapImage.width), availH / Math.max(1, embeddedMapImage.height));
    const drawW = embeddedMapImage.width * scale;
    const drawH = embeddedMapImage.height * scale;
    const imgX = margin + padX + (availW - drawW) / 2;
    const imgY = cursorY - snapBoxH + padBottom + (availH - drawH) / 2;
    page.drawImage(embeddedMapImage, {
      x: imgX,
      y: imgY,
      width: drawW,
      height: drawH,
    });
    cursorY -= snapBoxH + 10;
  } else {
    // Graceful fallback when exported from a table view with no active MapLibre canvas
    const summaryH = 56;
    drawRect(margin, cursorY - summaryH, fullBoxW, summaryH);
    drawText('SPATIAL COORDINATE SUMMARY  —  TABLE EXPORT', margin + 12, cursorY - 15, 7, primary, fontBold);
    drawText(
      `Representative centre [${centerLng}, ${centerLat}] (EPSG:4326)${loSummary}`,
      margin + 12,
      cursorY - 29,
      6.5,
      slate,
      fontMono,
    );
    drawText(
      `First ERF ${display[0]?.erfNumber ?? '—'}  ·  ${display[0]?.suburb ?? 'Cape Town Metro'}  ·  ${records.length} parcels in scope  ·  Export DXF for AutoCAD Lo19 or GeoJSON for QGIS.`,
      margin + 12,
      cursorY - 43,
      6,
      surface500,
    );
    cursorY -= summaryH + 10;
  }

  // ── Aggregates bar
  const aggCards = [
    { label: 'Parcels', value: String(records.length) },
    { label: 'Total Valuation', value: formatZar(totalValuation) },
    { label: 'Total Extent', value: `${(totalExtent / 10000).toFixed(2)} ha` },
    { label: 'Est. Rates / mo', value: formatZar(totalRates) },
    { label: 'Avg / parcel', value: formatZar(records.length ? Math.round(totalValuation / records.length) : 0) },
  ];
  const cardW = (842 - margin * 2 - 16) / aggCards.length;
  aggCards.forEach((c, i) => {
    const x = margin + i * (cardW + 4);
    drawRect(x, cursorY - 32, cardW, 32);
    drawText(c.label.toUpperCase(), x + 8, cursorY - 12, 5.5, surface500, fontBold);
    drawText(c.value, x + 8, cursorY - 24, 8, slate, fontBold);
  });
  cursorY -= 42;

  // ── CoCT rates explainer
  drawText('FY2025 MODEL RATE ESTIMATE', margin, cursorY, 7, slate, fontBold);
  cursorY -= 10;
  drawText(
    `Residential taxable = max(0, value - R300 000); commercial taxable = value. Monthly base = taxable * band factor / 12; apply band rebate and round. Standard factors: ${COCT_FY2025_STANDARD_FACTORS.residential} residential / ${COCT_FY2025_STANDARD_FACTORS.commercial} commercial. Estimates require tariff verification.`,
    margin,
    cursorY,
    5.5,
    surface500,
  );
  cursorY -= 12;

  // ── Table header
  const colX = [margin + 4, margin + 68, margin + 170, margin + 268, margin + 342, margin + 452, margin + 560, margin + 652];
  const headers = ['Erf', 'Suburb', 'Zoning', 'Extent m²', 'Valuation ZAR', 'Rates/mo', 'Utility est.', 'Lng/Lat'];
  const headerH = 14;
  page.drawRectangle({ x: margin, y: cursorY - headerH, width: 842 - margin * 2, height: headerH, color: surface900 });
  headers.forEach((h, i) => drawText(h, colX[i], cursorY - 10, 6, rgb(1, 1, 1), fontBold));
  cursorY -= headerH + 4;

  const rowH = 11;
  const flushPageIfNeeded = (): void => {
    if (cursorY < 44) {
      page = addPage();
      cursorY = 595 - margin;
      // repeat mini header
      page.drawRectangle({ x: margin, y: cursorY - headerH, width: 842 - margin * 2, height: headerH, color: surface900 });
      headers.forEach((h, i) => drawText(h, colX[i], cursorY - 10, 6, rgb(1, 1, 1), fontBold));
      cursorY -= headerH + 4;
    }
  };

  for (let idx = 0; idx < display.length; idx++) {
    flushPageIfNeeded();
    const r = display[idx];
    const { lng, lat } = resolveLngLat(r.center);
    const { monthlyRates, isCommercial, utilityEstimate } = coctRateFor(r);
    const utility = (r.utilityEstimateZar ?? utilityEstimate);
    const isEven = idx % 2 === 0;
    if (isEven) page.drawRectangle({ x: margin, y: cursorY - rowH, width: 842 - margin * 2, height: rowH, color: rowEvenBg, borderColor: border, borderWidth: 0.4 });
    drawText(String(r.erfNumber).slice(0, 10), colX[0], cursorY - 8, 6.5, slate, fontMono);
    drawText(String(r.suburb).slice(0, 16), colX[1], cursorY - 8, 6, slate);
    drawText(String(r.zoningCode).slice(0, 12), colX[2], cursorY - 8, 6, isCommercial ? commercialZoningInk : residentialZoningInk, fontMono);
    drawText(formatNumberZa(Number(r.extentM2)), colX[3], cursorY - 8, 6, slate, fontMono);
    drawText(`R ${formatNumberZa(Number(r.valuationZar))}`, colX[4], cursorY - 8, 6, slate, fontMono);
    drawText(`R ${formatNumberZa(Number(monthlyRates))}`, colX[5], cursorY - 8, 6, primary, fontMono);
    drawText(`R ${formatNumberZa(Number(utility))}`, colX[6], cursorY - 8, 6, surface500, fontMono);
    drawText(`${lng.toFixed(4)}, ${lat.toFixed(4)}`, colX[7], cursorY - 8, 5.5, surface500, fontMono);
    cursorY -= rowH;
  }

  if (records.length > display.length) {
    flushPageIfNeeded();
    drawText(
      `+ ${records.length - display.length} additional parcels beyond the ${display.length}-row table cap — full set is in CSV / GeoJSON / DXF exports.`,
      margin,
      cursorY - 8,
      6,
      surface500,
    );
    cursorY -= 14;
  }

  // ── Legend + disclaimer
  const footerY = 18;
  const footerDividerY = footerY + 14; // y = 32
  const legendBlockHeight = 60;
  cursorY -= 6;
  if (cursorY - legendBlockHeight < footerDividerY) {
    page = addPage();
    cursorY = 595 - margin;
  }
  drawText('LEGEND  ·  ZONING & PROVENANCE', margin, cursorY, 7, slate, fontBold);
  cursorY -= 12;
  const legendItems: Array<{ swatch: unknown; label: string }> = [
    { swatch: '•', label: 'SR / GR — Single / General Residential (cream/amber fill in CadastreDataTableModal)' },
    { swatch: '•', label: 'GB / MU / GI — General Business / Mixed-Use / Industrial (sky/cyan fill)' },
    { swatch: '•', label: 'OS / UT — Open Space / Utility' },
    { swatch: 'EPSG:4326', label: 'All coordinates WGS84 [lng, lat] · EPSG:3857 reserved for viewport raster tiles' },
    { swatch: 'GV2025', label: 'General Valuation Roll 2025 — statutory valuation Zar; municipality City of Cape Town' },
  ];
  legendItems.forEach((it) => {
    drawText(String(it.swatch), margin, cursorY, 6, primary, fontMono);
    drawText(String(it.label), margin + 44, cursorY, 6, surface500);
    cursorY -= 9;
  });
  cursorY -= 8;

  // ── Disclaimer footer (brand + demo) stamped on every page
  const footerLine1 = sanitizePdfText(
    'CapeWise GIS — City of Cape Town Urban Property Intelligence · Cadastre dossiers are statutory excerpts, not deeds; verify with Deeds Office / SG diagram.',
  );
  const footerLine2 = sanitizePdfText(
    'Demo / fixture parcels are labelled DEMO where synthetic (e.g. fixture erf 1029 Cafda Village). Tenant-scoped export — no cross-tenant leakage.',
  );
  const pages = pdfDoc.getPages();
  pages.forEach((pg, idx) => {
    pg.drawLine({
      start: { x: margin, y: footerDividerY },
      end: { x: 842 - margin, y: footerDividerY },
      thickness: 0.5,
      color: border,
    });
    pg.drawText(footerLine1, {
      x: margin,
      y: footerY + 6,
      size: 5.5,
      font,
      color: surface500,
    });
    pg.drawText(footerLine2, {
      x: margin,
      y: footerY - 2,
      size: 5.5,
      font,
      color: surface500,
    });
    pg.drawText(sanitizePdfText(`Page ${idx + 1} of ${pages.length}`), {
      x: 842 - margin - 62,
      y: footerY + 6,
      size: 5.5,
      font: fontMono,
      color: surface500,
    });
  });

  return pdfDoc.save();
}

export async function generateCadastreGisPdf(
  records: CadastreExportRecord[],
  opts: GisPdfOptions,
): Promise<string> {
  if (records.length === 0) throw new Error('No records to export.');
  const dateStr = opts.dateStr ?? isoDate();
  const filename = getExportFilename('pdf', opts.mode, dateStr);

  let bytes: Uint8Array;
  try {
    bytes = await buildCadastreGisPdfBytes(records, { ...opts, dateStr });
  } catch (err) {
    console.warn('[cadastreExportService] PDF generation failed', err);
    throw err;
  }

  await logDataExportAudit({
    scope: `cadastre:${opts.mode}`,
    format: 'pdf',
    layerIds: ['erf_boundaries'],
    recordCount: records.length,
    filename,
    tenantId: opts.tenantId ?? null,
  });

  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
  downloadBlob(blob, filename);
  return filename;
}
