/**
 * ============================================================
 * FILE: src/utils/csvPiiGuard.ts
 * PURPOSE:
 *   Shared client/server POPIA s10 data-minimisation and PII stripping
 *   utilities for bulk CSV parcel imports. Classifies uploaded headers into
 *   allowlisted parcel columns, detected PII columns, and unmapped columns,
 *   and strips PII patterns from cell values before enrichment or storage.
 *
 * RESPONSIBILITIES:
 *   - Detect PII-bearing CSV headers (names, emails, phones, SA ID numbers,
 *     tax/bank identifiers, free-text contact fields).
 *   - Classify CSV headers against an optional ColumnMapping so the UI can
 *     warn users before upload and the server can enforce the same allowlist.
 *   - Strip email addresses, South African 13-digit ID numbers, and phone
 *     numbers from string cell values.
 *   - Filter raw CSV rows down to allowlisted parcel columns only.
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript utility shared between src/pages/app/ImportPage.tsx,
 *   src/server/routes/importRoutes.ts, and unit tests.
 *
 * KEY ELEMENTS:
 *   - isPiiHeader(header)
 *   - stripPiiFromValue(value)
 *   - classifyCsvColumns(headers, mapping?)
 *   - sanitizeCsvRowForIntake(row, mapping?)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: CSV headers, rows, and optional semantic ColumnMapping.
 *   Output: Column classification report and sanitized allowlisted rows.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial POPIA s10 column allowlist & PII stripping guard.
 *
 * AI AGENT NOTES:
 *   - Never allow unmapped or PII-bearing columns through to Firestore
 *     imported_geojson features or import_jobs row chunks.
 * ============================================================
 */

export type CsvCellValue = string | number | boolean | null;
export type CsvRowLike = Record<string, CsvCellValue>;

export interface ParcelColumnMappingLike {
  streetAddress?: string;
  erfNumber?: string;
  suburb?: string;
  latitude?: string;
  longitude?: string;
  wkt?: string;
  geojson?: string;
}

/**
 * Canonical normalized aliases accepted for unmapped CSV intake when no
 * explicit columnMapping is provided. Only parcel location/geometry keys are
 * allowlisted; all other columns are dropped before enrichment and storage.
 */
const ALLOWLISTED_PARCEL_ALIASES = new Set<string>([
  // Street address
  'street_address',
  'streetaddress',
  'address',
  'full_address',
  'fulladdress',
  'full_addr',
  'addr',
  'property_address',
  'site_address',
  'location',
  'street',
  // Erf / parcel number
  'erf_number',
  'erfnumber',
  'erf_no',
  'erfno',
  'erf_nmbr',
  'erf',
  'prty_nmbr',
  'parcel_id',
  'parcelid',
  'sg_no',
  'id',
  // Suburb / allotment
  'suburb',
  'suburb_name',
  'ofc_sbrb_name',
  'town',
  'town_name',
  'allotment',
  'allotment_area',
  'neighbourhood',
  'neighborhood',
  // Coordinates
  'latitude',
  'lat',
  'coord_lat',
  'y_coord',
  'longitude',
  'lng',
  'lon',
  'long',
  'coord_lng',
  'coord_lon',
  'x_coord',
  // Geometry
  'wkt',
  'geometry_wkt',
  'wkt_geometry',
  'geom_wkt',
  'geojson',
  'geometry',
  'geom',
  'geojson_geometry',
]);

/**
 * Header patterns indicating personal information (POPIA s1/s10).
 * Checked against normalized lowercase underscore-separated header names.
 */
const PII_HEADER_PATTERNS: RegExp[] = [
  /(^|_)(owner|owners|registered_owner|owner_name|seller|buyer|tenant|lessee|lessor|landlord|occupant|resident|client|customer|investor|lead|agent|broker|person|individual|applicant)(_|$)/i,
  /^(?:name|full_name|first_name|last_name|given_name|family_name|surname)$|(^|_)(full_name|first_name|last_name|given_name|family_name|surname|contact_name|person_name)(_|$)/i,
  /(^|_)(email|e_mail|mail|email_address)(_|$)/i,
  /(^|_)(phone|mobile|cell|cellphone|tel|telephone|whatsapp|fax|contact|contact_number|contact_details|contact_info)(_|$)/i,
  /(^|_)(id_number|id_no|sa_id|identity|identity_number|national_id|passport|passport_number|ssn|tax|tax_number|vat_number|reg_number|registration_number)(_|$)/i,
  /(^|_)(bank|bank_account|account_number|iban|swift|salary|income|dob|date_of_birth|birth_date|gender|race|ethnicity)(_|$)/i,
];

const EMAIL_VALUE_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
// South African 13-digit ID number: YYMMDD SSSS C A Z (0/1 citizenship digit)
const SA_ID_VALUE_RE = /\b\d{6}\s?\d{4}\s?[01]\d{2}\b/g;
// South African & international phone numbers (+27 XX XXX XXXX, 0XX XXX XXXX, etc.)
const PHONE_VALUE_RE = /(?:\+27|0027|\b0)[\s.-]?[1-9]\d(?:[\s.-]?\d){7}\b/g;

export function normalizeCsvHeaderKey(header: string): string {
  return header.toLowerCase().trim().replace(/[\s-]+/g, '_');
}

export function isPiiHeader(header: string): boolean {
  const norm = normalizeCsvHeaderKey(header);
  if (!norm) return false;
  // Never flag explicit parcel/suburb/town/street headers as PII
  if (ALLOWLISTED_PARCEL_ALIASES.has(norm)) return false;
  return PII_HEADER_PATTERNS.some((re) => re.test(norm));
}

export function valueContainsPii(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  EMAIL_VALUE_RE.lastIndex = 0;
  SA_ID_VALUE_RE.lastIndex = 0;
  PHONE_VALUE_RE.lastIndex = 0;
  return EMAIL_VALUE_RE.test(value) || SA_ID_VALUE_RE.test(value) || PHONE_VALUE_RE.test(value);
}

/**
 * Strips detected email addresses, SA 13-digit ID numbers, and phone numbers
 * from a string value. Returns null if the resulting value is empty.
 */
export function stripPiiFromString(value: string): string {
  const cleaned = value
    .replace(EMAIL_VALUE_RE, '')
    .replace(SA_ID_VALUE_RE, '')
    .replace(PHONE_VALUE_RE, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;/|-]+|[\s,;/|-]+$/g, '')
    .trim();
  return cleaned;
}

export function stripPiiFromCellValue(value: CsvCellValue): CsvCellValue {
  if (typeof value !== 'string') return value;
  if (!valueContainsPii(value)) return value;
  return stripPiiFromString(value);
}

export interface CsvColumnClassification {
  mappedColumns: string[];
  piiColumns: string[];
  unmappedColumns: string[];
  strippedColumns: string[];
}

/**
 * Classifies CSV headers into:
 *  - mappedColumns: explicitly mapped parcel columns (or recognized parcel aliases when mapping is empty)
 *  - piiColumns: headers matching PII patterns (always stripped)
 *  - unmappedColumns: other unmapped non-parcel headers (also stripped)
 *  - strippedColumns: union of piiColumns + unmappedColumns
 */
export function classifyCsvColumns(
  headers: string[],
  mapping?: ParcelColumnMappingLike | null,
): CsvColumnClassification {
  const explicitMapped = new Set<string>();
  if (mapping) {
    for (const col of Object.values(mapping)) {
      if (typeof col === 'string' && col.trim().length > 0) {
        explicitMapped.add(col);
      }
    }
  }
  const hasExplicitMapping = explicitMapped.size > 0;

  const mappedColumns: string[] = [];
  const piiColumns: string[] = [];
  const unmappedColumns: string[] = [];

  for (const header of headers) {
    if (isPiiHeader(header)) {
      piiColumns.push(header);
      continue;
    }
    if (hasExplicitMapping) {
      if (explicitMapped.has(header)) {
        mappedColumns.push(header);
      } else {
        unmappedColumns.push(header);
      }
    } else if (ALLOWLISTED_PARCEL_ALIASES.has(normalizeCsvHeaderKey(header))) {
      mappedColumns.push(header);
    } else {
      unmappedColumns.push(header);
    }
  }

  return {
    mappedColumns,
    piiColumns,
    unmappedColumns,
    strippedColumns: [...piiColumns, ...unmappedColumns],
  };
}

/**
 * Filters a single CSV row down to allowlisted parcel columns only, stripping
 * PII headers, unmapped columns, and PII patterns embedded in cell values.
 */
export function sanitizeCsvRowForIntake(
  row: CsvRowLike,
  mapping?: ParcelColumnMappingLike | null,
): { sanitizedRow: CsvRowLike; strippedColumns: string[]; piiColumns: string[] } {
  const headers = Object.keys(row);
  const classification = classifyCsvColumns(headers, mapping);
  const allowedSet = new Set(classification.mappedColumns);

  const sanitizedRow: CsvRowLike = {};
  for (const key of headers) {
    if (!allowedSet.has(key)) continue;
    sanitizedRow[key] = stripPiiFromCellValue(row[key]);
  }

  return {
    sanitizedRow,
    strippedColumns: classification.strippedColumns,
    piiColumns: classification.piiColumns,
  };
}
