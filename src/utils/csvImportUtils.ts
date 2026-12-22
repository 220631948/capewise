/**
 * ============================================================
 * FILE: src/utils/csvImportUtils.ts
 * PURPOSE:
 *   Pure client-side CSV parsing, interactive column auto-mapping,
 *   validation, mapped-row preview generation, and downloadable
 *   sample CSV template helpers for ImportPage.
 *
 * RESPONSIBILITIES:
 *   - Parse RFC4180 CSV text (UTF-8 BOM stripping, quoted commas/quotes).
 *   - Auto-detect common column headers into CapeWise semantic fields:
 *     streetAddress, erfNumber, suburb, latitude, longitude, wkt, geojson.
 *   - Validate that a column mapping covers at least one valid resolution mode.
 *   - Provide a sample CSV template demonstrating address, erf + suburb,
 *     WGS84 coordinate, and legacy WKT formats.
 *
 * ARCHITECTURE ROLE:
 *   Pure utility module consumed by src/pages/app/ImportPage.tsx and unit tests.
 *
 * KEY ELEMENTS:
 *   - CsvRow, ColumnMapping, SemanticImportField
 *   - parseCsvText, autoDetectColumnMapping, validateColumnMapping
 *   - buildMappedPreviewRows, SAMPLE_CSV_TEMPLATE, downloadSampleCsvTemplate
 *
 * DEPENDENCIES:
 *   - None (zero external dependencies)
 *
 * DATA FLOW:
 *   Input: raw CSV text or parsed rows + column mapping
 *   Output: structured rows, auto-detected mapping, preview rows, sample CSV
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial implementation for bulk CSV import workflow.
 *
 * AI AGENT NOTES:
 *   - Keep pure and DOM-optional (except downloadSampleCsvTemplate) so Node tests
 *     can exercise all parsing and mapping logic without jsdom.
 * ============================================================
 */

export interface CsvRow {
  [key: string]: string | number | boolean | null;
}

export type SemanticImportField =
  'streetAddress' | 'erfNumber' | 'suburb' | 'latitude' | 'longitude' | 'wkt' | 'geojson';

export interface ColumnMapping {
  streetAddress?: string;
  erfNumber?: string;
  suburb?: string;
  latitude?: string;
  longitude?: string;
  wkt?: string;
  geojson?: string;
}

export interface SemanticFieldMeta {
  key: SemanticImportField;
  label: string;
  hint: string;
}

export const SEMANTIC_IMPORT_FIELDS: SemanticFieldMeta[] = [
  { key: 'streetAddress', label: 'Street Address', hint: 'e.g. 5 Retreat Road, Cafda Village' },
  { key: 'erfNumber', label: 'Erf Number', hint: 'e.g. 1029 (pair with Suburb or Geometry)' },
  { key: 'suburb', label: 'Suburb', hint: 'e.g. Claremont, Green Point, Woodstock' },
  { key: 'latitude', label: 'Latitude (WGS84)', hint: 'e.g. -33.9249 (EPSG:4326)' },
  { key: 'longitude', label: 'Longitude (WGS84)', hint: 'e.g. 18.4241 (EPSG:4326)' },
  { key: 'wkt', label: 'WKT Geometry', hint: 'Legacy: POINT (18.4241 -33.9249)' },
  {
    key: 'geojson',
    label: 'GeoJSON Geometry',
    hint: 'Legacy: {"type":"Point","coordinates":[18.42,-33.92]}',
  },
];

const HEADER_ALIASES: Record<SemanticImportField, string[]> = {
  streetAddress: [
    'street_address',
    'streetaddress',
    'address',
    'full_address',
    'fulladdress',
    'property_address',
    'site_address',
    'location',
    'street',
  ],
  erfNumber: [
    'erf_number',
    'erfnumber',
    'erf_no',
    'erfno',
    'erf',
    'prty_nmbr',
    'parcel_id',
    'parcelid',
    'id',
  ],
  suburb: [
    'suburb',
    'ofc_sbrb_name',
    'town',
    'town_name',
    'allotment',
    'allotment_area',
    'neighbourhood',
    'neighborhood',
  ],
  latitude: ['latitude', 'lat', 'coord_lat', 'y_coord'],
  longitude: ['longitude', 'lng', 'lon', 'long', 'coord_lng', 'coord_lon', 'x_coord'],
  wkt: ['wkt', 'geometry_wkt', 'wkt_geometry', 'geom_wkt'],
  geojson: ['geojson', 'geometry', 'geom', 'geojson_geometry'],
};

function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      values.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  values.push(current);
  return values;
}

/**
 * Parse raw CSV text into headers and row objects.
 * Strips UTF-8 BOM (\uFEFF) if present and handles RFC4180 double-quoted fields.
 */
export function parseCsvText(text: string): { headers: string[]; rows: CsvRow[] } | null {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r\n|\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return null;

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  if (headers.every((h) => h === '')) return null;

  const rows: CsvRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const values = parseCsvLine(lines[i]);
    const row: CsvRow = {};
    headers.forEach((h, idx) => {
      if (!h) return;
      row[h] = values[idx] !== undefined ? values[idx].trim() : null;
    });
    rows.push(row);
  }
  return { headers: headers.filter(Boolean), rows };
}

/**
 * Auto-detect semantic column mapping from CSV headers using normalized aliases.
 * Each source column is assigned to at most one semantic field.
 */
export function autoDetectColumnMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const usedHeaders = new Set<string>();
  const normalizedHeaders = headers.map((raw) => ({
    raw,
    norm: raw
      .toLowerCase()
      .trim()
      .replace(/[\s-]+/g, '_'),
  }));

  for (const field of Object.keys(HEADER_ALIASES) as SemanticImportField[]) {
    const aliases = HEADER_ALIASES[field];
    const match = normalizedHeaders.find(
      (h) => !usedHeaders.has(h.raw) && aliases.includes(h.norm)
    );
    if (match) {
      mapping[field] = match.raw;
      usedHeaders.add(match.raw);
    }
  }

  return mapping;
}

export interface MappingValidationResult {
  valid: boolean;
  detectedModes: string[];
  message: string | null;
}

/**
 * Validate whether the active column mapping provides at least one supported
 * parcel resolution mode (street address, erf + suburb, lat + lng, WKT, or GeoJSON).
 */
export function validateColumnMapping(mapping: ColumnMapping): MappingValidationResult {
  const detectedModes: string[] = [];

  if (mapping.streetAddress) detectedModes.push('Street Address geocoding + CoCT cadastre');
  if (mapping.erfNumber && mapping.suburb) detectedModes.push('Erf + Suburb CoCT cadastre lookup');
  if (mapping.latitude && mapping.longitude)
    detectedModes.push('WGS84 Coordinates + CoCT cadastre');
  if (mapping.wkt && mapping.erfNumber) detectedModes.push('Legacy WKT Geometry');
  if (mapping.geojson && mapping.erfNumber) detectedModes.push('Legacy GeoJSON Geometry');

  if (detectedModes.length === 0) {
    if (mapping.erfNumber && !mapping.suburb && !mapping.wkt && !mapping.geojson) {
      return {
        valid: false,
        detectedModes,
        message:
          'Map a Suburb column alongside Erf Number (or map a Street Address, Latitude + Longitude, WKT, or GeoJSON column).',
      };
    }
    if ((mapping.latitude && !mapping.longitude) || (!mapping.latitude && mapping.longitude)) {
      return {
        valid: false,
        detectedModes,
        message: 'Map both Latitude and Longitude columns to import coordinates.',
      };
    }
    return {
      valid: false,
      detectedModes,
      message:
        'Map at least one location method: Street Address, Erf Number + Suburb, Latitude + Longitude, or Erf Number + WKT/GeoJSON.',
    };
  }

  return { valid: true, detectedModes, message: null };
}

export interface MappedPreviewRow {
  rowNumber: number;
  streetAddress: string;
  erfNumber: string;
  suburb: string;
  coordinates: string;
  geometry: string;
}

export function buildMappedPreviewRows(
  rows: CsvRow[],
  mapping: ColumnMapping,
  limit = 10
): MappedPreviewRow[] {
  return rows.slice(0, limit).map((row, idx) => {
    const read = (col?: string) => (col && row[col] != null ? String(row[col]).trim() : '');
    const lat = read(mapping.latitude);
    const lng = read(mapping.longitude);
    const wkt = read(mapping.wkt);
    const geojson = read(mapping.geojson);

    return {
      rowNumber: idx + 1,
      streetAddress: read(mapping.streetAddress),
      erfNumber: read(mapping.erfNumber),
      suburb: read(mapping.suburb),
      coordinates: lat || lng ? `${lng || '—'}, ${lat || '—'}` : '',
      geometry: wkt || geojson,
    };
  });
}

export const SAMPLE_CSV_TEMPLATE = [
  'client_ref,street_address,erf_number,suburb,latitude,longitude,wkt',
  'PORT-001,"42 Somerset Road, Green Point",,Green Point,,,',
  'PORT-002,,1029,Cafda Village,,,',
  'PORT-003,"180 Albert Road, Woodstock",,Woodstock,,,',
  'PORT-004,,,Claremont,-33.9840,18.4650,',
  'PORT-005,,6721,Cape Town CBD,,,"POINT (18.4200 -33.9250)"',
].join('\r\n');

export function downloadSampleCsvTemplate(filename = 'capewise_bulk_import_template.csv'): void {
  const blob = new Blob(['\uFEFF' + SAMPLE_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.setAttribute('download', filename);
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
