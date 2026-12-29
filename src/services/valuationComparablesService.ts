/**
 * ============================================================
 * FILE: src/services/valuationComparablesService.ts
 * PURPOSE:
 *   Pure domain service for importing, validating, normalizing, and
 *   date-adjusting verified comparable property sales for City of Cape Town
 *   MPRA Section 49 / Section 54 valuation objections and VAB appeals.
 *
 * RESPONSIBILITIES:
 *   - Parse Deeds Office, Lightstone, and standard transfer CSV exports
 *   - Enforce mandatory provenance (sourceReference), saleDate, extent, price,
 *     and distance on every comparable row (fail-closed)
 *   - Reject Null Island [0, 0] comparable coordinates when supplied
 *   - Compute date-adjusted R/m² peer metrics relative to GV2025 (2025-07-01)
 *   - Enforce the 12-comparable maximum selection cap for PDF Section 7
 *
 * ARCHITECTURE ROLE:
 *   Zero-DOM, zero-Turf pure utility consumed by ValuationAppealService,
 *   ComparableSalesManager, ValuationAppealsPage, and ValuationAppealStudioDrawer.
 * ============================================================
 */

import type {
  ComparableAppealEvidence,
  ComparablePeerMetrics,
} from '@/types/valuationAppeal';

export const GV2025_VALUATION_DATE = '2025-07-01';
export const MAX_SELECTED_COMPARABLES = 12;

export interface ManualComparableInput {
  erfNumber: string;
  address: string;
  suburb: string;
  saleDate: string;
  salePriceZar: number;
  extentM2: number;
  distanceMeters: number;
  sourceReference: string;
  coordinates?: [number, number] | null;
}

export interface CsvRowRejection {
  rowNumber: number;
  reason: string;
}

export interface ParsedComparableCsvResult {
  valid: ComparableAppealEvidence[];
  rejected: CsvRowRejection[];
}

export interface ParseComparableCsvOptions {
  defaultSuburb?: string;
  defaultSourceReference?: string;
  subjectValuationZar?: number;
  subjectExtentM2?: number;
  annualTrendPct?: number;
  valuationBaseDate?: string;
}

/**
 * Derives annualized compound growth rate (%) from a 3-year GV2022 -> GV2025
 * suburb percentage change. Returns 0 when no live suburb benchmark exists.
 */
export function deriveAnnualizedSuburbTrendPct(
  threeYearChangePct: number | null | undefined
): number {
  if (
    threeYearChangePct === null ||
    threeYearChangePct === undefined ||
    !Number.isFinite(threeYearChangePct) ||
    threeYearChangePct <= -99
  ) {
    return 0;
  }
  const factor = Math.pow(1 + threeYearChangePct / 100, 1 / 3) - 1;
  return Number((factor * 100).toFixed(2));
}

/**
 * Parses common South African transfer date formats:
 * YYYY-MM-DD, YYYY/MM/DD, DD/MM/YYYY, DD-MM-YYYY.
 */
export function normalizeTransferDate(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  // ISO YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (isValidCalendarDate(year, month, day)) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
  }

  // SA DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    if (isValidCalendarDate(year, month, day)) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
  }

  return null;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function parseNumericField(raw: string): number {
  const cleaned = String(raw || '')
    .replace(/ZAR/gi, '')
    .replace(/R/gi, '')
    .replace(/m²|m2|sqm/gi, '')
    .replace(/km|m$/gi, '')
    .replace(/\s+/g, '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned) return Number.NaN;
  return Number(cleaned);
}

/**
 * Computes date-adjusted sale price and R/m² relative to the GV2025 valuation
 * date (2025-07-01) using the supplied annual suburb trend rate.
 */
export function computeDateAdjustedComparable(
  comp: ComparableAppealEvidence,
  subjectValuationZar: number,
  subjectExtentM2: number,
  annualTrendPct: number = 0,
  valuationBaseDate: string = GV2025_VALUATION_DATE
): ComparableAppealEvidence {
  const extent = Math.max(1, Number(comp.extentM2));
  const salePrice = Math.max(0, Number(comp.salePriceZar));
  const rawRatePerM2 = Math.round(salePrice / extent);

  const baseMs = Date.parse(`${valuationBaseDate.slice(0, 10)}T00:00:00.000Z`);
  const saleMs = Date.parse(`${comp.saleDate.slice(0, 10)}T00:00:00.000Z`);
  const daysFromValuationDate =
    Number.isFinite(baseMs) && Number.isFinite(saleMs)
      ? Math.round((baseMs - saleMs) / (24 * 60 * 60 * 1000))
      : 0;

  const safeAnnualRate = Number.isFinite(annualTrendPct) ? annualTrendPct / 100 : 0;
  const timeAdjustmentFactor = Number(
    Math.pow(1 + safeAnnualRate, daysFromValuationDate / 365.25).toFixed(4)
  );
  const adjustedSalePriceZar = Math.round(salePrice * timeAdjustmentFactor);
  const adjustedRatePerM2Zar = Math.round(adjustedSalePriceZar / extent);

  const subjectRatePerM2 =
    subjectValuationZar > 0 && subjectExtentM2 > 0
      ? subjectValuationZar / subjectExtentM2
      : 0;
  const varianceFromSubjectPercent =
    subjectRatePerM2 > 0
      ? Number((((adjustedRatePerM2Zar - subjectRatePerM2) / subjectRatePerM2) * 100).toFixed(1))
      : 0;

  return {
    ...comp,
    ratePerM2Zar: rawRatePerM2,
    daysFromValuationDate,
    timeAdjustmentFactor,
    adjustmentRateAnnualPct: Number(annualTrendPct.toFixed(2)),
    adjustedSalePriceZar,
    adjustedRatePerM2Zar,
    varianceFromSubjectPercent,
  };
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  }
  return Math.round(sorted[mid]);
}

/**
 * Computes peer R/m² summary metrics across selected verified comparables.
 */
export function computeComparablePeerMetrics(
  comparables: readonly ComparableAppealEvidence[],
  subjectValuationZar: number,
  subjectExtentM2: number,
  annualTrendPct: number = 0,
  valuationBaseDate: string = GV2025_VALUATION_DATE
): ComparablePeerMetrics {
  const selected = comparables.filter((c) => c.selected).slice(0, MAX_SELECTED_COMPARABLES);
  const adjusted = selected.map((c) =>
    computeDateAdjustedComparable(
      c,
      subjectValuationZar,
      subjectExtentM2,
      annualTrendPct,
      valuationBaseDate
    )
  );

  const rawRates = adjusted.map((c) => c.ratePerM2Zar).filter((n) => Number.isFinite(n) && n > 0);
  const adjRates = adjusted
    .map((c) => c.adjustedRatePerM2Zar ?? c.ratePerM2Zar)
    .filter((n) => Number.isFinite(n) && n > 0);

  const medianRawRatePerM2Zar = medianOf(rawRates);
  const medianAdjustedRatePerM2Zar = medianOf(adjRates);
  const subjectRatePerM2Zar =
    subjectValuationZar > 0 && subjectExtentM2 > 0
      ? Math.round(subjectValuationZar / subjectExtentM2)
      : null;
  const impliedSubjectValueZar =
    medianAdjustedRatePerM2Zar !== null && subjectExtentM2 > 0
      ? Math.round(medianAdjustedRatePerM2Zar * subjectExtentM2)
      : null;

  return {
    totalCount: comparables.length,
    selectedCount: selected.length,
    medianRawRatePerM2Zar,
    medianAdjustedRatePerM2Zar,
    subjectRatePerM2Zar,
    impliedSubjectValueZar,
    adjustmentRateAnnualPct: Number(annualTrendPct.toFixed(2)),
    valuationBaseDate,
  };
}

/**
 * Validates and builds a verified comparable record from manual user entry.
 */
export function buildManualComparable(
  input: ManualComparableInput,
  options: {
    subjectValuationZar?: number;
    subjectExtentM2?: number;
    annualTrendPct?: number;
    idPrefix?: string;
  } = {}
): { comparable: ComparableAppealEvidence | null; error: string | null } {
  const erfNumber = String(input.erfNumber || '').replace(/^erf\s*/i, '').trim();
  const address = String(input.address || '').trim();
  const suburb = String(input.suburb || '').trim();
  const sourceReference = String(input.sourceReference || '').trim();
  const saleDate = normalizeTransferDate(input.saleDate);
  const salePriceZar = Number(input.salePriceZar);
  const extentM2 = Number(input.extentM2);
  const distanceMeters = Number(input.distanceMeters);

  if (!erfNumber) return { comparable: null, error: 'Erf number is required.' };
  if (!address) return { comparable: null, error: 'Street address is required.' };
  if (!sourceReference) {
    return {
      comparable: null,
      error: 'Source reference (e.g. Title Deed number or Lightstone report ID) is required.',
    };
  }
  if (!saleDate) {
    return { comparable: null, error: 'Valid sale date (YYYY-MM-DD or DD/MM/YYYY) is required.' };
  }
  if (!Number.isFinite(salePriceZar) || salePriceZar <= 0) {
    return { comparable: null, error: 'Sale price (ZAR) must be greater than zero.' };
  }
  if (!Number.isFinite(extentM2) || extentM2 <= 0) {
    return { comparable: null, error: 'Land extent (m²) must be greater than zero.' };
  }
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
    return { comparable: null, error: 'Distance from subject (meters) must be 0 or greater.' };
  }
  if (input.coordinates) {
    const [lng, lat] = input.coordinates;
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || (lng === 0 && lat === 0)) {
      return {
        comparable: null,
        error: 'Comparable coordinates cannot be anchored on [0, 0].',
      };
    }
  }

  const base: ComparableAppealEvidence = {
    id: `${options.idPrefix ?? 'manual'}-${erfNumber}-${saleDate}-${Date.now().toString(36)}`,
    erfNumber,
    address,
    suburb: suburb || 'Cape Town',
    saleDate,
    salePriceZar: Math.round(salePriceZar),
    extentM2: Math.round(extentM2),
    ratePerM2Zar: Math.round(salePriceZar / extentM2),
    distanceMeters: Math.round(distanceMeters),
    varianceFromSubjectPercent: 0,
    selected: true,
    sourceReference,
    importSource: 'manual-entry',
    coordinates: input.coordinates ?? null,
  };

  return {
    comparable: computeDateAdjustedComparable(
      base,
      options.subjectValuationZar ?? 0,
      options.subjectExtentM2 ?? 0,
      options.annualTrendPct ?? 0
    ),
    error: null,
  };
}

function splitCsvLine(line: string, delimiter: ',' | ';'): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function normalizeHeader(header: string): string {
  return header
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const HEADER_ALIASES = {
  erf: ['erf', 'erf_number', 'erf_no', 'erf_num', 'property_id', 'sg_erf', 'portion_erf'],
  address: ['address', 'street_address', 'physical_address', 'property_address', 'street'],
  suburb: ['suburb', 'allotment', 'allotment_area', 'township', 'area'],
  saleDate: ['sale_date', 'transfer_date', 'registration_date', 'date_of_sale', 'date', 'reg_date'],
  salePrice: ['sale_price', 'sale_price_zar', 'purchase_price', 'price', 'transfer_price', 'amount', 'price_zar'],
  extent: ['extent', 'extent_m2', 'land_extent', 'erf_size', 'area_sqm', 'size_m2', 'erf_extent', 'land_size'],
  distanceMeters: ['distance', 'distance_m', 'distance_meters', 'dist_m'],
  distanceKm: ['distance_km', 'dist_km'],
  sourceReference: [
    'source_reference',
    'source_ref',
    'deeds_ref',
    'title_deed',
    'title_deed_no',
    'deed_number',
    'reference',
    'source',
  ],
  lng: ['lng', 'lon', 'longitude', 'x'],
  lat: ['lat', 'latitude', 'y'],
} as const;

function findColumnIndex(headers: string[], aliases: readonly string[]): number {
  for (const alias of aliases) {
    const idx = headers.indexOf(alias);
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Parses a Deeds Office, Lightstone, or standard transfer CSV export into
 * verified ComparableAppealEvidence records with fail-closed row validation.
 */
export function parseComparableSalesCsv(
  csvText: string,
  options: ParseComparableCsvOptions = {}
): ParsedComparableCsvResult {
  const cleanText = String(csvText || '').replace(/^\uFEFF/, '').trim();
  if (!cleanText) {
    return { valid: [], rejected: [{ rowNumber: 0, reason: 'CSV content is empty.' }] };
  }

  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      valid: [],
      rejected: [{ rowNumber: 1, reason: 'CSV must include a header row and at least one data row.' }],
    };
  }

  const headerLine = lines[0];
  const delimiter: ',' | ';' =
    (headerLine.match(/;/g)?.length ?? 0) > (headerLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const headers = splitCsvLine(headerLine, delimiter).map(normalizeHeader);

  const colErf = findColumnIndex(headers, HEADER_ALIASES.erf);
  const colAddress = findColumnIndex(headers, HEADER_ALIASES.address);
  const colSuburb = findColumnIndex(headers, HEADER_ALIASES.suburb);
  const colSaleDate = findColumnIndex(headers, HEADER_ALIASES.saleDate);
  const colSalePrice = findColumnIndex(headers, HEADER_ALIASES.salePrice);
  const colExtent = findColumnIndex(headers, HEADER_ALIASES.extent);
  const colDistM = findColumnIndex(headers, HEADER_ALIASES.distanceMeters);
  const colDistKm = findColumnIndex(headers, HEADER_ALIASES.distanceKm);
  const colSource = findColumnIndex(headers, HEADER_ALIASES.sourceReference);
  const colLng = findColumnIndex(headers, HEADER_ALIASES.lng);
  const colLat = findColumnIndex(headers, HEADER_ALIASES.lat);

  if (colErf === -1 || colSaleDate === -1 || colSalePrice === -1 || colExtent === -1) {
    return {
      valid: [],
      rejected: [
        {
          rowNumber: 1,
          reason:
            'Missing required CSV columns. Expected headers for Erf, Sale Date, Sale Price, and Extent (m²).',
        },
      ],
    };
  }

  const valid: ComparableAppealEvidence[] = [];
  const rejected: CsvRowRejection[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const rowNumber = i + 1;
    const cells = splitCsvLine(lines[i], delimiter);

    const erfNumber = (cells[colErf] || '').replace(/^erf\s*/i, '').trim();
    const address = colAddress !== -1 ? (cells[colAddress] || '').trim() : '';
    const suburb =
      colSuburb !== -1 && (cells[colSuburb] || '').trim()
        ? (cells[colSuburb] || '').trim()
        : options.defaultSuburb || 'Cape Town';
    const saleDate = normalizeTransferDate(cells[colSaleDate] || '');
    const salePriceZar = parseNumericField(cells[colSalePrice] || '');
    const extentM2 = parseNumericField(cells[colExtent] || '');

    let distanceMeters = Number.NaN;
    if (colDistM !== -1 && (cells[colDistM] || '').trim()) {
      distanceMeters = parseNumericField(cells[colDistM]);
    } else if (colDistKm !== -1 && (cells[colDistKm] || '').trim()) {
      distanceMeters = parseNumericField(cells[colDistKm]) * 1000;
    }

    const sourceReference =
      (colSource !== -1 ? (cells[colSource] || '').trim() : '') ||
      (options.defaultSourceReference || '').trim();

    if (!erfNumber) {
      rejected.push({ rowNumber, reason: 'Missing erf number.' });
      continue;
    }
    if (!address) {
      rejected.push({ rowNumber, reason: 'Missing street address.' });
      continue;
    }
    if (!saleDate) {
      rejected.push({ rowNumber, reason: `Invalid sale date "${cells[colSaleDate] || ''}".` });
      continue;
    }
    if (!Number.isFinite(salePriceZar) || salePriceZar <= 0) {
      rejected.push({ rowNumber, reason: 'Invalid or non-positive sale price.' });
      continue;
    }
    if (!Number.isFinite(extentM2) || extentM2 <= 0) {
      rejected.push({ rowNumber, reason: 'Invalid or non-positive extent (m²).' });
      continue;
    }
    if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
      rejected.push({ rowNumber, reason: 'Missing or invalid distance from subject (m).' });
      continue;
    }
    if (!sourceReference) {
      rejected.push({
        rowNumber,
        reason: 'Missing mandatory source reference (Title Deed / Lightstone / Deeds Office ref).',
      });
      continue;
    }

    let coordinates: [number, number] | null = null;
    if (colLng !== -1 && colLat !== -1 && cells[colLng] && cells[colLat]) {
      const lng = Number(cells[colLng]);
      const lat = Number(cells[colLat]);
      if (!Number.isFinite(lng) || !Number.isFinite(lat) || (lng === 0 && lat === 0)) {
        rejected.push({ rowNumber, reason: 'Invalid or Null Island [0, 0] coordinates rejected.' });
        continue;
      }
      coordinates = [lng, lat];
    }

    const base: ComparableAppealEvidence = {
      id: `csv-${erfNumber}-${saleDate}-${rowNumber}`,
      erfNumber,
      address,
      suburb,
      saleDate,
      salePriceZar: Math.round(salePriceZar),
      extentM2: Math.round(extentM2),
      ratePerM2Zar: Math.round(salePriceZar / extentM2),
      distanceMeters: Math.round(distanceMeters),
      varianceFromSubjectPercent: 0,
      selected: valid.length < MAX_SELECTED_COMPARABLES,
      sourceReference,
      importSource: 'csv-import',
      coordinates,
    };

    valid.push(
      computeDateAdjustedComparable(
        base,
        options.subjectValuationZar ?? 0,
        options.subjectExtentM2 ?? 0,
        options.annualTrendPct ?? 0,
        options.valuationBaseDate ?? GV2025_VALUATION_DATE
      )
    );
  }

  return { valid, rejected };
}

export const COMPARABLE_CSV_TEMPLATE =
  'erf_number,address,suburb,sale_date,sale_price_zar,extent_m2,distance_m,source_reference\n';
