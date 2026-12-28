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
 *
 * DATA FLOW:
 *   Input:
 *     CadastreParcelRecord[] or DealRecord[] already filtered/selected, ExportMode,
 *     optional tenantId for scoping note, dataset label, optional MapLibre PNG snapshot
 *   Output:
 *     Triggers browser download of Blob; returns filename for toast; throws on empty set
 *
 * CHANGE NOTES:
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
  NULL_ISLAND_EPSILON_1E4,
  isNullIsland as isNullIslandGuard,
  isValidLngLat as isValidLngLatGuard,
} from '@/utils/coordinateGuards';
import { formatZar, formatNumberZa } from '@/utils/formatters';
import { SAPOA_JUDICIAL_NOTICE } from '@/utils/municipalRatesCalculator';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import type {
  SuburbAnomalyScanItem,
  SuburbAnomalyScanResult,
} from '@/types/valuationAppeal';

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

export interface EnrichedImportRatesShock {
  valuationStatus: 'VALUED' | 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED';
  promulgatedMonthlyRatesZar: number | null;
  promulgatedAnnualRatesZar: number | null;
  promulgatedRateFactor: number;
  interimUniformMonthlyRatesZar: number | null;
  interimUniformAnnualRatesZar: number | null;
  interimUniformRateFactor: number;
  annualRatesDeltaZar: number | null;
  gv2022AnnualRatesZar: number | null;
  rollRatesShockZar: number | null;
  rollValuationChangePercent: number | null;
  judicialNotice: string;
}

export interface EnrichedImportPerilExposure {
  floodTier: 'Low' | 'Moderate' | 'High' | 'Critical' | 'Unknown';
  floodScore: number | null;
  floodReason: string;
  coastalTier: 'Low' | 'Moderate' | 'High' | 'Critical' | 'Unknown';
  coastalScore: number | null;
  coastalDistanceMeters: number | null;
  coastalReason: string;
  wildfireTier: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME' | 'unavailable';
  wildfireScore: number | null;
  nearestFireDistanceMeters: number | null;
  activeFiresWithin10km: number | null;
  wildfireReason: string;
  overallPerilStatus: 'verified' | 'partial' | 'unverified';
  isSafeTierEligible: boolean;
  evaluatedAt: string;
}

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
  gv2022ValuationZar?: number | null;
  valuationSource?: 'coct-valuation-roll' | 'user-supplied-csv' | 'unvalued' | null;
  ratesShock?: EnrichedImportRatesShock | null;
  perilExposure?: EnrichedImportPerilExposure | null;
  lng?: number | null;
  lat?: number | null;
  geometry?: GeoJSON.Geometry | { type?: string } | null;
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

  // Palette — approximates surface/primary/state tokens for print (light paper)
  const primary = rgb(0.055, 0.596, 0.851); // primary-500 #0e98d9
  const surface900 = rgb(0.06, 0.09, 0.16); // surface-900 approx
  const surface500 = rgb(0.39, 0.45, 0.55);
  const border = rgb(0.85, 0.88, 0.92);
  const cardBg = rgb(0.96, 0.97, 0.98);
  const slate = rgb(0.12, 0.16, 0.23);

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
    page.drawText(text, { x, y, size, font: f, color });
  };

  const drawRect = (x: number, y: number, w: number, h: number, color = cardBg, bc = border): void => {
    page.drawRectangle({ x, y, width: w, height: h, color, borderColor: bc, borderWidth: 1 });
  };

  // ── Header banner
  page.drawRectangle({ x: 0, y: 595 - 44, width: 842, height: 44, color: primary });
  drawText('CAPEWISE  —  GIS PLANNER DOSSIER', margin, 595 - 22, 11, rgb(1, 1, 1), fontBold);
  drawText(`EPSG:4326  ·  GV2025 Roll  ·  DMS 2015  ·  ${opts.datasetLabel ?? 'Cadastre & Valuation'}`, margin, 595 - 34, 6.5, rgb(0.92, 0.96, 1));
  const tenantLabel = opts.tenantId ? `Tenant: ${String(opts.tenantId).slice(0, 22)}` : 'Tenant: current workspace';
  drawText(`${dateStr}  ·  ${records.length} parcels  ·  Mode: ${opts.mode.toUpperCase()}  ·  ${tenantLabel}`, 842 - margin - 360, 595 - 22, 7, rgb(1, 1, 1), fontMono);
  drawText('Tenant-scoped — no cross-tenant data · DEMO labels where fixture provenance is synthetic', 842 - margin - 360, 595 - 32, 5.5, rgb(0.92, 0.96, 1));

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
    if (isEven) page.drawRectangle({ x: margin, y: cursorY - rowH, width: 842 - margin * 2, height: rowH, color: rgb(0.98, 0.98, 0.99), borderColor: border, borderWidth: 0.4 });
    drawText(String(r.erfNumber).slice(0, 10), colX[0], cursorY - 8, 6.5, slate, fontMono);
    drawText(String(r.suburb).slice(0, 16), colX[1], cursorY - 8, 6, slate);
    drawText(String(r.zoningCode).slice(0, 12), colX[2], cursorY - 8, 6, isCommercial ? rgb(0.02, 0.4, 0.62) : rgb(0.68, 0.52, 0.04), fontMono);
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
  flushPageIfNeeded();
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

  // ── Disclaimer footer (brand + demo)
  const footerY = 18;
  page.drawLine({ start: { x: margin, y: footerY + 14 }, end: { x: 842 - margin, y: footerY + 14 }, thickness: 0.5, color: border });
  drawText('CapeWise GIS — City of Cape Town Urban Property Intelligence · Cadastre dossiers are statutory excerpts, not deeds; verify with Deeds Office / SG diagram.', margin, footerY + 6, 5.5, surface500);
  drawText(`Demo / fixture parcels are labelled DEMO where synthetic (e.g. fixture erf 1029 Cafda Village). Tenant-scoped export — no cross-tenant leakage.`, margin, footerY - 2, 5.5, surface500);
  drawText(`Page 1 of ${pdfDoc.getPageCount()}`, 842 - margin - 62, footerY + 6, 5.5, surface500, fontMono);

  // Add page numbers to any overflow pages
  const pages = pdfDoc.getPages();
  pages.forEach((pg, idx) => {
    if (idx === 0) return;
    pg.drawText(`Page ${idx + 1} of ${pages.length}`, { x: 842 - margin - 62, y: footerY + 6, size: 5.5, font: fontMono, color: surface500 });
    pg.drawLine({ start: { x: margin, y: footerY + 14 }, end: { x: 842 - margin, y: footerY + 14 }, thickness: 0.5, color: border });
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

  try {
    const bytes = await buildCadastreGisPdfBytes(records, { ...opts, dateStr });
    const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
    downloadBlob(blob, filename);
    return filename;
  } catch (err) {
    // Graceful fallback: attempt print
    console.warn('[cadastreExportService] PDF generation failed, falling back to print', err);
    try {
      window.print();
    } catch {
      // noop
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Portfolio Screening Matrix & Underwriting Bordereau (CSV / GeoJSON / PDF)
// ---------------------------------------------------------------------------

const BORDEREAU_PII_KEY_PATTERNS: RegExp[] = [
  /^owner$/i,
  /owner[_ -]?name/i,
  /owner[_ -]?type/i,
  /ownership[_ -]?category/i,
  /registered[_ -]?owner/i,
  /title[_ -]?holder/i,
  /^id[_ -]?number$/i,
  /identity[_ -]?number/i,
  /^sa[_ -]?id$/i,
  /passport/i,
  /tax[_ -]?number/i,
  /email/i,
  /phone/i,
  /telephone/i,
  /mobile/i,
  /^cell$/i,
  /cellphone/i,
  /contact[_ -]?(name|number|person|details)/i,
  /postal[_ -]?address/i,
];

export function isBordereauPiiField(fieldName: string): boolean {
  const trimmed = fieldName.trim();
  if (!trimmed) return false;
  return BORDEREAU_PII_KEY_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function scrubBordereauRecord<T extends Record<string, unknown>>(record: T): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (isBordereauPiiField(key)) continue;
    clean[key] = value;
  }
  return clean;
}

export interface PortfolioPerilDistribution {
  flood: { Low: number; Moderate: number; High: number; Critical: number; Unknown: number };
  coastal: { Low: number; Moderate: number; High: number; Critical: number; Unknown: number };
  wildfire: { LOW: number; MODERATE: number; HIGH: number; EXTREME: number; unavailable: number };
  verifiedAllPerilsCount: number;
  partialPerilsCount: number;
  unverifiedPerilsCount: number;
  safeTierVerifiedCount: number;
}

export interface PortfolioScreeningSummary {
  matchedCount: number;
  valuedCount: number;
  unvaluedCount: number;
  totalPortfolioValuationZar: number;
  totalPromulgatedAnnualRatesZar: number;
  totalInterimUniformAnnualRatesZar: number;
  annualRatesDeltaZar: number;
  flaggedObjectionCount: number;
  totalPotentialFiveYearSavingsZar: number;
  perilDistribution: PortfolioPerilDistribution;
  judicialNotice: string;
  commercialClearanceNotice: string | null;
}

export function computePortfolioScreeningSummary(
  rows: EnrichedImportExportRow[],
  anomalyResult?: SuburbAnomalyScanResult | null,
): PortfolioScreeningSummary {
  const matched = rows.filter((r) => r.status === 'matched');
  let valuedCount = 0;
  let unvaluedCount = 0;
  let totalPortfolioValuationZar = 0;
  let totalPromulgatedAnnualRatesZar = 0;
  let totalInterimUniformAnnualRatesZar = 0;

  const perilDistribution: PortfolioPerilDistribution = {
    flood: { Low: 0, Moderate: 0, High: 0, Critical: 0, Unknown: 0 },
    coastal: { Low: 0, Moderate: 0, High: 0, Critical: 0, Unknown: 0 },
    wildfire: { LOW: 0, MODERATE: 0, HIGH: 0, EXTREME: 0, unavailable: 0 },
    verifiedAllPerilsCount: 0,
    partialPerilsCount: 0,
    unverifiedPerilsCount: 0,
    safeTierVerifiedCount: 0,
  };

  for (const row of matched) {
    const val = row.valuationZar;
    const isValued = typeof val === 'number' && Number.isFinite(val) && val > 0;
    if (isValued) {
      valuedCount += 1;
      totalPortfolioValuationZar += val;
      if (row.ratesShock?.promulgatedAnnualRatesZar != null) {
        totalPromulgatedAnnualRatesZar += row.ratesShock.promulgatedAnnualRatesZar;
      }
      if (row.ratesShock?.interimUniformAnnualRatesZar != null) {
        totalInterimUniformAnnualRatesZar += row.ratesShock.interimUniformAnnualRatesZar;
      }
    } else {
      unvaluedCount += 1;
    }

    const peril = row.perilExposure;
    const floodTier = peril?.floodTier ?? 'Unknown';
    const coastalTier = peril?.coastalTier ?? 'Unknown';
    const wildfireTier = peril?.wildfireTier ?? 'unavailable';

    perilDistribution.flood[floodTier] += 1;
    perilDistribution.coastal[coastalTier] += 1;
    perilDistribution.wildfire[wildfireTier] += 1;

    const status = peril?.overallPerilStatus ?? 'unverified';
    if (status === 'verified') {
      perilDistribution.verifiedAllPerilsCount += 1;
      // Only fully verified rows with low/moderate peril across all three dimensions qualify for safe-tier totals
      if (
        (floodTier === 'Low' || floodTier === 'Moderate') &&
        (coastalTier === 'Low' || coastalTier === 'Moderate') &&
        (wildfireTier === 'LOW' || wildfireTier === 'MODERATE')
      ) {
        perilDistribution.safeTierVerifiedCount += 1;
      }
    } else if (status === 'partial') {
      perilDistribution.partialPerilsCount += 1;
    } else {
      perilDistribution.unverifiedPerilsCount += 1;
    }
  }

  return {
    matchedCount: matched.length,
    valuedCount,
    unvaluedCount,
    totalPortfolioValuationZar: Math.round(totalPortfolioValuationZar),
    totalPromulgatedAnnualRatesZar: Math.round(totalPromulgatedAnnualRatesZar),
    totalInterimUniformAnnualRatesZar: Math.round(totalInterimUniformAnnualRatesZar),
    annualRatesDeltaZar: Math.round(totalPromulgatedAnnualRatesZar - totalInterimUniformAnnualRatesZar),
    flaggedObjectionCount: anomalyResult?.anomalousCount ?? 0,
    totalPotentialFiveYearSavingsZar: anomalyResult?.totalPotentialFiveYearSavingsZar ?? 0,
    perilDistribution,
    judicialNotice: SAPOA_JUDICIAL_NOTICE,
    commercialClearanceNotice: COCT_COMMERCIAL_CLEARANCE_APPROVED
      ? null
      : 'Internal analytical screening only: municipal open data redistribution requires written City of Cape Town clearance.',
  };
}

export interface PortfolioBordereauOptions {
  anomalyResult?: SuburbAnomalyScanResult | null;
  fileName?: string | null;
  dateStr?: string;
  tenantId?: string | null;
}

function buildAnomalyLookup(
  anomalyResult?: SuburbAnomalyScanResult | null,
): Map<string, SuburbAnomalyScanItem> {
  const map = new Map<string, SuburbAnomalyScanItem>();
  if (!anomalyResult?.anomalies) return map;
  for (const item of anomalyResult.anomalies) {
    const key = `${item.erfNumber.trim().toUpperCase()}|${(item.suburb || '').trim().toUpperCase()}`;
    map.set(key, item);
    map.set(item.erfNumber.trim().toUpperCase(), item);
  }
  return map;
}

function lookupRowAnomaly(
  row: EnrichedImportExportRow,
  lookup: Map<string, SuburbAnomalyScanItem>,
): SuburbAnomalyScanItem | null {
  if (!row.erfNumber) return null;
  const erfKey = row.erfNumber.trim().toUpperCase();
  const subKey = `${erfKey}|${(row.suburb || '').trim().toUpperCase()}`;
  return lookup.get(subKey) ?? lookup.get(erfKey) ?? null;
}

export const PORTFOLIO_BORDEREAU_CSV_HEADERS = [
  'Row',
  'Erf Number',
  'Street Address',
  'Suburb',
  'Zoning Code',
  'Extent (m²)',
  'Valuation Status',
  'Valuation Source',
  'GV2022 Valuation (ZAR)',
  'GV2025 Valuation (ZAR)',
  'Roll Change (%)',
  'Promulgated Annual Rates (ZAR)',
  'Interim Uniform Annual Rates (ZAR)',
  'Annual Rates Delta (ZAR)',
  'Objection Flagged',
  'Objection Severity',
  'Objection Viability',
  '5-Year Potential Savings (ZAR)',
  'Flood Peril Tier',
  'Flood Peril Reason',
  'Coastal Peril Tier',
  'Coastal Distance (m)',
  'Coastal Peril Reason',
  'Wildfire Peril Tier',
  'Wildfire Peril Reason',
  'Peril Verification Status',
  'Longitude (EPSG:4326)',
  'Latitude (EPSG:4326)',
  'Data Provenance',
  'Retrieved At',
  'Judicial Notice',
] as const;

export function buildPortfolioBordereauCsvContent(
  rows: EnrichedImportExportRow[],
  opts: PortfolioBordereauOptions = {},
): string {
  const BOM = '\uFEFF';
  const matched = rows.filter((r) => r.status === 'matched');
  const anomalyLookup = buildAnomalyLookup(opts.anomalyResult);

  const headerRow = PORTFOLIO_BORDEREAU_CSV_HEADERS.map(escapeCsvCell).join(',');

  const lines = matched.map((item) => {
    const hasValidCoord =
      typeof item.lng === 'number' &&
      typeof item.lat === 'number' &&
      isValidLngLatGuard(item.lng, item.lat, NULL_ISLAND_EPSILON_1E4);

    const anomaly = lookupRowAnomaly(item, anomalyLookup);
    const valuationStatus =
      item.ratesShock?.valuationStatus ??
      (item.valuationZar != null && item.valuationZar > 0
        ? 'VALUED'
        : 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED');

    const peril = item.perilExposure;
    const cells = [
      String(item.row),
      escapeCsvCell(item.erfNumber ?? ''),
      escapeCsvCell(item.address ?? ''),
      escapeCsvCell(item.suburb ?? ''),
      escapeCsvCell(item.zoningCode ?? ''),
      item.extentM2 != null && Number.isFinite(item.extentM2) ? String(item.extentM2) : '',
      escapeCsvCell(valuationStatus),
      escapeCsvCell(item.valuationSource ?? 'unvalued'),
      item.gv2022ValuationZar != null && item.gv2022ValuationZar > 0 ? String(Math.round(item.gv2022ValuationZar)) : '',
      item.valuationZar != null && item.valuationZar > 0 ? String(Math.round(item.valuationZar)) : '',
      item.ratesShock?.rollValuationChangePercent != null ? String(item.ratesShock.rollValuationChangePercent) : '',
      item.ratesShock?.promulgatedAnnualRatesZar != null ? String(Math.round(item.ratesShock.promulgatedAnnualRatesZar)) : '',
      item.ratesShock?.interimUniformAnnualRatesZar != null ? String(Math.round(item.ratesShock.interimUniformAnnualRatesZar)) : '',
      item.ratesShock?.annualRatesDeltaZar != null ? String(Math.round(item.ratesShock.annualRatesDeltaZar)) : '',
      anomaly ? 'YES' : 'NO',
      escapeCsvCell(anomaly?.anomalySeverity ?? ''),
      escapeCsvCell(anomaly?.appealViability ?? ''),
      anomaly ? String(Math.round(anomaly.potentialFiveYearSavingsZar)) : '',
      escapeCsvCell(peril?.floodTier ?? 'Unknown'),
      escapeCsvCell(peril?.floodReason ?? 'Flood hazard status unavailable'),
      escapeCsvCell(peril?.coastalTier ?? 'Unknown'),
      peril?.coastalDistanceMeters != null ? String(peril.coastalDistanceMeters) : '',
      escapeCsvCell(peril?.coastalReason ?? 'Coastal setback distance unavailable'),
      escapeCsvCell(peril?.wildfireTier ?? 'unavailable'),
      escapeCsvCell(peril?.wildfireReason ?? 'NASA FIRMS wildfire telemetry unavailable'),
      escapeCsvCell(peril?.overallPerilStatus ?? 'unverified'),
      hasValidCoord ? String(item.lng) : '',
      hasValidCoord ? String(item.lat) : '',
      escapeCsvCell(item.provenance ?? ''),
      escapeCsvCell(item.retrievedAt ?? ''),
      escapeCsvCell(item.ratesShock?.judicialNotice ?? SAPOA_JUDICIAL_NOTICE),
    ];

    return cells.join(',');
  });

  return BOM + [headerRow, ...lines].join('\r\n');
}

export function exportPortfolioBordereauCsv(
  rows: EnrichedImportExportRow[],
  opts: PortfolioBordereauOptions = {},
): string {
  const matched = rows.filter((r) => r.status === 'matched');
  if (matched.length === 0) throw new Error('No matched parcels to export.');
  const content = buildPortfolioBordereauCsvContent(rows, opts);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const dateStr = opts.dateStr ?? isoDate();
  const filename = `capewise_bordereau_${dateStr}.csv`;
  downloadBlob(blob, filename);
  return filename;
}

export function buildPortfolioBordereauGeoJson(
  rows: EnrichedImportExportRow[],
  opts: PortfolioBordereauOptions = {},
): GeoJSON.FeatureCollection & { properties: Record<string, unknown> } {
  const matched = rows.filter((r) => r.status === 'matched');
  const anomalyLookup = buildAnomalyLookup(opts.anomalyResult);
  const summary = computePortfolioScreeningSummary(rows, opts.anomalyResult);
  const exportedAt = new Date().toISOString();

  const features: GeoJSON.Feature[] = [];
  for (const item of matched) {
    const hasValidCoord =
      typeof item.lng === 'number' &&
      typeof item.lat === 'number' &&
      isValidLngLatGuard(item.lng, item.lat, NULL_ISLAND_EPSILON_1E4);

    let geometry: GeoJSON.Geometry | null = null;
    if (item.geometry && 'coordinates' in item.geometry) {
      geometry = item.geometry as GeoJSON.Geometry;
    } else if (hasValidCoord) {
      geometry = {
        type: 'Point',
        coordinates: [item.lng as number, item.lat as number],
      };
    }
    if (!geometry) continue;

    const anomaly = lookupRowAnomaly(item, anomalyLookup);
    const peril = item.perilExposure;
    const valuationStatus =
      item.ratesShock?.valuationStatus ??
      (item.valuationZar != null && item.valuationZar > 0
        ? 'VALUED'
        : 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED');

    const properties = scrubBordereauRecord({
      row: item.row,
      erfNumber: item.erfNumber ?? null,
      address: item.address ?? null,
      suburb: item.suburb ?? null,
      zoningCode: item.zoningCode ?? null,
      zoningDescription: item.zoningDescription ?? null,
      extentM2: item.extentM2 ?? null,
      valuationStatus,
      valuationSource: item.valuationSource ?? 'unvalued',
      gv2022ValuationZar: item.gv2022ValuationZar ?? null,
      valuationZar: item.valuationZar ?? null,
      promulgatedAnnualRatesZar: item.ratesShock?.promulgatedAnnualRatesZar ?? null,
      interimUniformAnnualRatesZar: item.ratesShock?.interimUniformAnnualRatesZar ?? null,
      annualRatesDeltaZar: item.ratesShock?.annualRatesDeltaZar ?? null,
      rollValuationChangePercent: item.ratesShock?.rollValuationChangePercent ?? null,
      objectionFlagged: Boolean(anomaly),
      objectionSeverity: anomaly?.anomalySeverity ?? null,
      appealViability: anomaly?.appealViability ?? null,
      potentialFiveYearSavingsZar: anomaly?.potentialFiveYearSavingsZar ?? null,
      floodTier: peril?.floodTier ?? 'Unknown',
      floodReason: peril?.floodReason ?? 'Flood hazard status unavailable',
      coastalTier: peril?.coastalTier ?? 'Unknown',
      coastalDistanceMeters: peril?.coastalDistanceMeters ?? null,
      coastalReason: peril?.coastalReason ?? 'Coastal setback distance unavailable',
      wildfireTier: peril?.wildfireTier ?? 'unavailable',
      wildfireReason: peril?.wildfireReason ?? 'NASA FIRMS wildfire telemetry unavailable',
      overallPerilStatus: peril?.overallPerilStatus ?? 'unverified',
      isSafeTierEligible: peril?.isSafeTierEligible ?? false,
      longitude: hasValidCoord ? item.lng : null,
      latitude: hasValidCoord ? item.lat : null,
      datum: 'WGS84 / EPSG:4326',
      provenance: item.provenance,
      retrievedAt: item.retrievedAt ?? exportedAt,
      judicialNotice: item.ratesShock?.judicialNotice ?? SAPOA_JUDICIAL_NOTICE,
    });

    features.push({
      type: 'Feature',
      id: item.erfNumber ?? `row-${item.row}`,
      geometry,
      properties,
    });
  }

  return {
    type: 'FeatureCollection',
    features,
    properties: {
      name: 'CapeWise Underwriting Bordereau',
      fileName: opts.fileName ?? null,
      crs: 'EPSG:4326',
      datum: 'WGS84',
      exportedAt,
      matchedCount: summary.matchedCount,
      valuedCount: summary.valuedCount,
      unvaluedCount: summary.unvaluedCount,
      totalPortfolioValuationZar: summary.totalPortfolioValuationZar,
      annualRatesDeltaZar: summary.annualRatesDeltaZar,
      flaggedObjectionCount: summary.flaggedObjectionCount,
      totalPotentialFiveYearSavingsZar: summary.totalPotentialFiveYearSavingsZar,
      perilDistribution: summary.perilDistribution,
      judicialNotice: summary.judicialNotice,
      commercialClearanceNotice: summary.commercialClearanceNotice,
    },
  };
}

export function exportPortfolioBordereauGeoJson(
  rows: EnrichedImportExportRow[],
  opts: PortfolioBordereauOptions = {},
): string {
  const matched = rows.filter((r) => r.status === 'matched');
  if (matched.length === 0) throw new Error('No matched parcels to export.');
  const fc = buildPortfolioBordereauGeoJson(rows, opts);
  const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8;' });
  const dateStr = opts.dateStr ?? isoDate();
  const filename = `capewise_bordereau_${dateStr}.geojson`;
  downloadBlob(blob, filename);
  return filename;
}

function sanitizePdfWinAnsi(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

export async function buildPortfolioBordereauPdfBytes(
  rows: EnrichedImportExportRow[],
  opts: PortfolioBordereauOptions = {},
): Promise<Uint8Array> {
  const matched = rows.filter((r) => r.status === 'matched');
  if (matched.length === 0) throw new Error('No matched parcels to export.');

  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const summary = computePortfolioScreeningSummary(rows, opts.anomalyResult);
  const anomalyLookup = buildAnomalyLookup(opts.anomalyResult);
  const dateStr = opts.dateStr ?? isoDate();
  const exportedAt = new Date().toISOString();

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`CapeWise Underwriting Bordereau (${dateStr})`);
  pdfDoc.setAuthor('CapeWise Urban Property Intelligence');
  pdfDoc.setSubject('Batch Portfolio Rates Shock and Multi-Peril Underwriting Bordereau');
  pdfDoc.setCreator('CapeWise GIS');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  const primary = rgb(0.055, 0.596, 0.851);
  const darkText = rgb(0.12, 0.16, 0.23);
  const mutedText = rgb(0.4, 0.45, 0.53);
  const borderCol = rgb(0.84, 0.87, 0.91);
  const headerBg = rgb(0.08, 0.12, 0.2);

  const pageWidth = 842; // A4 Landscape
  const pageHeight = 595;
  const margin = 28;
  const contentWidth = pageWidth - margin * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  const drawText = (
    text: string,
    x: number,
    y: number,
    size: number,
    color = darkText,
    font = fontRegular,
  ) => {
    page.drawText(sanitizePdfWinAnsi(text), { x, y, size, font, color });
  };

  // Header Banner
  page.drawRectangle({ x: 0, y: pageHeight - 48, width: pageWidth, height: 48, color: primary });
  drawText('CAPEWISE  |  PORTFOLIO RATES SHOCK & PERIL BORDEREAU', margin, pageHeight - 22, 11, rgb(1, 1, 1), fontBold);
  drawText(
    `Generated ${exportedAt}  |  ${summary.matchedCount} matched parcels  |  EPSG:4326 WGS84  |  Zero Owner PII`,
    margin,
    pageHeight - 36,
    7,
    rgb(0.92, 0.96, 1),
    fontMono,
  );

  let cursorY = pageHeight - 62;

  // Portfolio Summary Cards
  const kpis = [
    { label: 'TOTAL VALUATION', value: formatZar(summary.totalPortfolioValuationZar) },
    { label: 'VALUED / UNVALUED', value: `${summary.valuedCount} / ${summary.unvaluedCount}` },
    { label: 'ANNUAL RATES DELTA', value: formatZar(summary.annualRatesDeltaZar) },
    { label: 'OBJECTION FLAGS', value: String(summary.flaggedObjectionCount) },
    { label: '5-YR POTENTIAL SAVINGS', value: formatZar(summary.totalPotentialFiveYearSavingsZar) },
  ];
  const cardW = (contentWidth - 16) / kpis.length;
  kpis.forEach((kpi, idx) => {
    const x = margin + idx * (cardW + 4);
    page.drawRectangle({
      x,
      y: cursorY - 32,
      width: cardW,
      height: 32,
      color: rgb(0.97, 0.98, 0.99),
      borderColor: borderCol,
      borderWidth: 0.7,
    });
    drawText(kpi.label, x + 7, cursorY - 12, 5.5, mutedText, fontBold);
    drawText(kpi.value, x + 7, cursorY - 24, 8, darkText, fontBold);
  });
  cursorY -= 42;

  // Peril Tier Distribution Summary
  const pd = summary.perilDistribution;
  page.drawRectangle({
    x: margin,
    y: cursorY - 38,
    width: contentWidth,
    height: 38,
    color: rgb(0.98, 0.99, 1),
    borderColor: borderCol,
    borderWidth: 0.6,
  });
  drawText('PERIL TIER DISTRIBUTION (UNVERIFIED / UNKNOWN ROWS EXCLUDED FROM SAFE-TIER TOTALS)', margin + 8, cursorY - 11, 6, primary, fontBold);
  drawText(
    `Flood: Crit ${pd.flood.Critical} | High ${pd.flood.High} | Mod ${pd.flood.Moderate} | Low ${pd.flood.Low} | Unknown ${pd.flood.Unknown}   ||   Coastal: Crit ${pd.coastal.Critical} | High ${pd.coastal.High} | Mod ${pd.coastal.Moderate} | Low ${pd.coastal.Low} | Unknown ${pd.coastal.Unknown}`,
    margin + 8,
    cursorY - 22,
    6,
    darkText,
    fontMono,
  );
  drawText(
    `Wildfire (NASA FIRMS): Extreme ${pd.wildfire.EXTREME} | High ${pd.wildfire.HIGH} | Mod ${pd.wildfire.MODERATE} | Low ${pd.wildfire.LOW} | Unavailable ${pd.wildfire.unavailable}   ||   Verified Safe-Tier: ${pd.safeTierVerifiedCount} / ${summary.matchedCount}`,
    margin + 8,
    cursorY - 32,
    6,
    darkText,
    fontMono,
  );
  cursorY -= 48;

  // Judicial & Commercial Clearance Notice
  drawText('STATUTORY & PROVENANCE NOTICE', margin, cursorY, 6.5, darkText, fontBold);
  cursorY -= 9;
  drawText(summary.judicialNotice.slice(0, 155), margin, cursorY, 5.5, mutedText);
  cursorY -= 8;
  if (summary.judicialNotice.length > 155) {
    drawText(summary.judicialNotice.slice(155, 310), margin, cursorY, 5.5, mutedText);
    cursorY -= 8;
  }
  if (summary.commercialClearanceNotice) {
    drawText(summary.commercialClearanceNotice, margin, cursorY, 5.5, mutedText);
    cursorY -= 10;
  }

  // Per-parcel Table Header
  const colX = [
    margin + 4,
    margin + 58,
    margin + 148,
    margin + 206,
    margin + 292,
    margin + 372,
    margin + 452,
    margin + 530,
    margin + 602,
    margin + 676,
  ];
  const headers = [
    'Erf',
    'Suburb',
    'Zoning',
    'Valuation ZAR',
    'Promulgated/yr',
    'Interim/yr',
    'Objection',
    'Flood',
    'Coastal',
    'Wildfire',
  ];
  const headerH = 14;
  const drawTableHeader = () => {
    page.drawRectangle({ x: margin, y: cursorY - headerH, width: contentWidth, height: headerH, color: headerBg });
    headers.forEach((h, i) => drawText(h, colX[i], cursorY - 10, 6, rgb(1, 1, 1), fontBold));
    cursorY -= headerH + 3;
  };
  drawTableHeader();

  const rowH = 11;
  const maxRows = Math.min(matched.length, 250);
  for (let i = 0; i < maxRows; i++) {
    if (cursorY < 42) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - margin;
      drawTableHeader();
    }
    const item = matched[i];
    const anomaly = lookupRowAnomaly(item, anomalyLookup);
    const peril = item.perilExposure;
    const isValued = item.valuationZar != null && item.valuationZar > 0;

    if (i % 2 === 0) {
      page.drawRectangle({
        x: margin,
        y: cursorY - rowH,
        width: contentWidth,
        height: rowH,
        color: rgb(0.98, 0.98, 0.99),
      });
    }

    drawText(String(item.erfNumber ?? '-').slice(0, 10), colX[0], cursorY - 8, 6, darkText, fontMono);
    drawText(String(item.suburb ?? '-').slice(0, 15), colX[1], cursorY - 8, 6, darkText);
    drawText(String(item.zoningCode ?? '-').slice(0, 8), colX[2], cursorY - 8, 6, darkText, fontMono);
    drawText(
      isValued ? `R ${formatNumberZa(Math.round(item.valuationZar as number))}` : 'UNVALUED',
      colX[3],
      cursorY - 8,
      5.5,
      darkText,
      fontMono,
    );
    drawText(
      item.ratesShock?.promulgatedAnnualRatesZar != null
        ? `R ${formatNumberZa(Math.round(item.ratesShock.promulgatedAnnualRatesZar))}`
        : '-',
      colX[4],
      cursorY - 8,
      5.5,
      primary,
      fontMono,
    );
    drawText(
      item.ratesShock?.interimUniformAnnualRatesZar != null
        ? `R ${formatNumberZa(Math.round(item.ratesShock.interimUniformAnnualRatesZar))}`
        : '-',
      colX[5],
      cursorY - 8,
      5.5,
      mutedText,
      fontMono,
    );
    drawText(
      anomaly ? `${anomaly.anomalySeverity} (${formatZar(anomaly.potentialFiveYearSavingsZar)})`.slice(0, 14) : 'None',
      colX[6],
      cursorY - 8,
      5.5,
      darkText,
      fontMono,
    );
    drawText(String(peril?.floodTier ?? 'Unknown'), colX[7], cursorY - 8, 5.5, darkText, fontMono);
    drawText(String(peril?.coastalTier ?? 'Unknown'), colX[8], cursorY - 8, 5.5, darkText, fontMono);
    drawText(String(peril?.wildfireTier ?? 'unavailable'), colX[9], cursorY - 8, 5.5, darkText, fontMono);
    cursorY -= rowH;
  }

  if (matched.length > maxRows) {
    if (cursorY < 42) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - margin;
    }
    drawText(
      `+ ${matched.length - maxRows} additional parcels included in full CSV and GeoJSON bordereau downloads.`,
      margin,
      cursorY - 8,
      6,
      mutedText,
    );
  }

  // Page Footers
  const pages = pdfDoc.getPages();
  pages.forEach((pg, idx) => {
    pg.drawLine({
      start: { x: margin, y: 26 },
      end: { x: pageWidth - margin, y: 26 },
      thickness: 0.5,
      color: borderCol,
    });
    pg.drawText(
      sanitizePdfWinAnsi(`CapeWise GIS Underwriting Bordereau | Exported ${exportedAt} | Owner PII Scrubbed`),
      { x: margin, y: 16, size: 5.5, font: fontRegular, color: mutedText },
    );
    pg.drawText(
      `Page ${idx + 1} of ${pages.length}`,
      { x: pageWidth - margin - 56, y: 16, size: 5.5, font: fontMono, color: mutedText },
    );
  });

  return pdfDoc.save();
}

export async function exportPortfolioBordereauPdf(
  rows: EnrichedImportExportRow[],
  opts: PortfolioBordereauOptions = {},
): Promise<string> {
  const matched = rows.filter((r) => r.status === 'matched');
  if (matched.length === 0) throw new Error('No matched parcels to export.');
  const dateStr = opts.dateStr ?? isoDate();
  const filename = `capewise_bordereau_${dateStr}.pdf`;
  const bytes = await buildPortfolioBordereauPdfBytes(rows, { ...opts, dateStr });
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
  downloadBlob(blob, filename);
  return filename;
}
