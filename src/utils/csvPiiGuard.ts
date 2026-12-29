/**
 * ============================================================
 * FILE: src/utils/csvPiiGuard.ts
 * PURPOSE:
 *   Shared client- and server-side POPIA CSV screening, strict mapped
 *   parcel column allowlisting, and automated PII redaction utility.
 *   Ensures zero raw unmapped CSV columns or personal identifiers
 *   (emails, South African phone numbers, 13-digit SA ID numbers, bank/tax
 *   identifiers) are persisted into Firestore `imported_geojson` features
 *   or `import_jobs` row chunks.
 *
 * RESPONSIBILITIES:
 *   - Detect PII-bearing CSV headers and cell values for pre-upload screening.
 *   - Enforce strict column allowlisting to mapped parcel columns only.
 *   - Redact inline PII tokens inside retained text fields.
 *   - Provide deterministic summary metrics (strippedColumns, redactedValuesCount).
 *
 * ARCHITECTURE ROLE:
 *   Pure utility imported by both `src/pages/app/ImportPage.tsx` (client preview)
 *   and `src/server/routes/importRoutes.ts` (server-side enforcement before persistence).
 *
 * KEY ELEMENTS:
 *   - detectPiiInCsvDataset(headers, rows, mapping)
 *   - redactInlinePii(value)
 *   - sanitizeCsvRowForPersistence(row, mapping)
 *   - getAllowedParcelColumns(mapping, rowKeys)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: CSV headers, rows, and ImportColumnMapping
 *   Output: PII detection report and allowlisted/redacted row copies
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for POPIA CSV import compliance.
 *
 * AI AGENT NOTES:
 *   - Keep browser-safe (no Node-only imports) so ImportPage.tsx can share
 *     the exact same detection logic as importRoutes.ts.
 *   - Never persist raw unmapped `originalRow` columns into Firestore.
 * ============================================================
 */

export type CsvPrimitive = string | number | boolean | null;
export type CsvGenericRow = Record<string, CsvPrimitive>;

export interface ParcelColumnMappingLike {
  streetAddress?: string;
  erfNumber?: string;
  suburb?: string;
  latitude?: string;
  longitude?: string;
  wkt?: string;
  geojson?: string;
}

export interface CsvPiiColumnFinding {
  column: string;
  reason: 'pii_header' | 'pii_value';
  sampleCategory: 'email' | 'phone' | 'sa_id' | 'financial' | 'personal_name' | 'contact';
  affectedRowCount: number;
}

export interface CsvPiiScreeningReport {
  hasPii: boolean;
  piiColumns: CsvPiiColumnFinding[];
  unmappedColumns: string[];
  allowedColumns: string[];
  totalFlaggedCells: number;
}

export interface SanitizedCsvRowResult {
  sanitizedRow: CsvGenericRow;
  strippedColumns: string[];
  redactedValuesCount: number;
}

export const PII_REDACTED_TOKEN = '[REDACTED_PII]';

/**
 * Fallback parcel-only aliases recognized when an explicit columnMapping is
 * not provided (e.g., legacy API calls with standard parcel column names).
 */
const DEFAULT_PARCEL_COLUMN_ALIASES = new Set([
  'street_address',
  'streetaddress',
  'address',
  'erf_number',
  'erfnumber',
  'erf',
  'erf_no',
  'prty_nmbr',
  'suburb',
  'allotment',
  'allotment_area',
  'latitude',
  'lat',
  'longitude',
  'lng',
  'lon',
  'wkt',
  'geometry_wkt',
  'wkt_geometry',
  'geojson',
  'geometry',
  'geom',
]);

const PII_HEADER_PATTERNS: Array<{
  pattern: RegExp;
  category: CsvPiiColumnFinding['sampleCategory'];
}> = [
  { pattern: /(?:^|[_\-\s])(e[-_]?mail|mail)(?:$|[_\-\s])/i, category: 'email' },
  { pattern: /(?:^|[_\-\s])(phone|mobile|cell|tel|telephone|whatsapp|fax)(?:$|[_\-\s])/i, category: 'phone' },
  { pattern: /(?:^|[_\-\s])(id[_\-\s]?num|id[_\-\s]?no|sa[_\-\s]?id|identity|passport|ssn)(?:$|[_\-\s])/i, category: 'sa_id' },
  { pattern: /(?:^|[_\-\s])(bank|iban|account[_\-\s]?no|card|tax[_\-\s]?no|income|salary)(?:$|[_\-\s])/i, category: 'financial' },
  { pattern: /(?:^|[_\-\s])(owner[_\-\s]?name|client[_\-\s]?name|first[_\-\s]?name|last[_\-\s]?name|full[_\-\s]?name|surname|buyer|seller|tenant[_\-\s]?name|investor|person)(?:$|[_\-\s])/i, category: 'personal_name' },
  { pattern: /(?:^|[_\-\s])(contact|client[_\-\s]?contact|owner[_\-\s]?contact)(?:$|[_\-\s])/i, category: 'contact' },
];

// Inline PII detection regexes (South Africa focused + universal email)
const EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
// SA phone numbers: +27 XX XXX XXXX, 0027..., or 0[6-8]X XXX XXXX (with optional spaces/dashes)
const SA_PHONE_REGEX = /(?:\+27|0027|(?<!\d)0)[-\s]?[1-8]\d[-\s]?\d{3}[-\s]?\d{4}\b/g;
// 13-digit South African ID number: YYMMDD SSSS C A Z
const SA_ID_REGEX = /\b\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{4}[01]\d{2}\b/g;

function detectValuePiiCategory(
  value: CsvPrimitive,
): CsvPiiColumnFinding['sampleCategory'] | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  EMAIL_REGEX.lastIndex = 0;
  if (EMAIL_REGEX.test(trimmed)) return 'email';

  SA_ID_REGEX.lastIndex = 0;
  if (SA_ID_REGEX.test(trimmed)) return 'sa_id';

  SA_PHONE_REGEX.lastIndex = 0;
  if (SA_PHONE_REGEX.test(trimmed)) return 'phone';

  return null;
}

/**
 * Redacts inline emails, SA ID numbers, and SA phone numbers from a string value.
 */
export function redactInlinePii(value: CsvPrimitive): { value: CsvPrimitive; redacted: boolean } {
  if (typeof value !== 'string') return { value, redacted: false };
  let out = value;
  let redacted = false;

  const nextEmail = out.replace(EMAIL_REGEX, PII_REDACTED_TOKEN);
  if (nextEmail !== out) {
    out = nextEmail;
    redacted = true;
  }

  const nextId = out.replace(SA_ID_REGEX, PII_REDACTED_TOKEN);
  if (nextId !== out) {
    out = nextId;
    redacted = true;
  }

  const nextPhone = out.replace(SA_PHONE_REGEX, PII_REDACTED_TOKEN);
  if (nextPhone !== out) {
    out = nextPhone;
    redacted = true;
  }

  return { value: out, redacted };
}

/**
 * Returns the exact set of CSV column names allowed for persistence based on
 * the active parcel column mapping. Only mapped parcel columns (or standard
 * parcel geometry/erf/suburb/address columns when mapping is omitted) are kept.
 */
export function getAllowedParcelColumns(
  mapping: ParcelColumnMappingLike | null | undefined,
  rowKeys: string[],
): Set<string> {
  const allowed = new Set<string>();
  const mappedValues = mapping
    ? [
        mapping.streetAddress,
        mapping.erfNumber,
        mapping.suburb,
        mapping.latitude,
        mapping.longitude,
        mapping.wkt,
        mapping.geojson,
      ].filter((col): col is string => typeof col === 'string' && col.trim().length > 0)
    : [];

  if (mappedValues.length > 0) {
    for (const col of mappedValues) {
      allowed.add(col);
    }
    return allowed;
  }

  for (const key of rowKeys) {
    if (DEFAULT_PARCEL_COLUMN_ALIASES.has(key.trim().toLowerCase())) {
      allowed.add(key);
    }
  }
  return allowed;
}

/**
 * Screens parsed CSV headers and rows for PII columns, inline PII values,
 * and unmapped columns that will be stripped on upload.
 */
export function detectPiiInCsvDataset(
  headers: string[],
  rows: CsvGenericRow[],
  mapping?: ParcelColumnMappingLike | null,
): CsvPiiScreeningReport {
  const allowedSet = getAllowedParcelColumns(mapping, headers);
  const piiColumns: CsvPiiColumnFinding[] = [];
  const unmappedColumns: string[] = [];
  let totalFlaggedCells = 0;

  for (const header of headers) {
    if (!allowedSet.has(header)) {
      unmappedColumns.push(header);
    }

    const headerMatch = PII_HEADER_PATTERNS.find((entry) => entry.pattern.test(header));
    let valueHits = 0;
    let detectedCategory: CsvPiiColumnFinding['sampleCategory'] | null = headerMatch?.category ?? null;

    for (const row of rows) {
      const cat = detectValuePiiCategory(row[header] ?? null);
      if (cat) {
        valueHits += 1;
        if (!detectedCategory) detectedCategory = cat;
      }
    }

    if (headerMatch || valueHits > 0) {
      totalFlaggedCells += valueHits;
      piiColumns.push({
        column: header,
        reason: headerMatch ? 'pii_header' : 'pii_value',
        sampleCategory: detectedCategory ?? 'contact',
        affectedRowCount: valueHits > 0 ? valueHits : rows.length,
      });
    }
  }

  return {
    hasPii: piiColumns.length > 0,
    piiColumns,
    unmappedColumns,
    allowedColumns: Array.from(allowedSet),
    totalFlaggedCells,
  };
}

/**
 * Produces a strictly allowlisted, PII-redacted copy of a CSV row for persistence.
 * Strips all unmapped columns and redacts any inline PII tokens in kept fields.
 */
export function sanitizeCsvRowForPersistence(
  row: CsvGenericRow,
  mapping?: ParcelColumnMappingLike | null,
): SanitizedCsvRowResult {
  const keys = Object.keys(row);
  const allowedSet = getAllowedParcelColumns(mapping, keys);
  const sanitizedRow: CsvGenericRow = {};
  const strippedColumns: string[] = [];
  let redactedValuesCount = 0;

  for (const key of keys) {
    if (!allowedSet.has(key)) {
      strippedColumns.push(key);
      continue;
    }
    // Even if a user explicitly maps a PII-named header, redact inline PII tokens
    const { value, redacted } = redactInlinePii(row[key] ?? null);
    if (redacted) {
      redactedValuesCount += 1;
    }
    sanitizedRow[key] = value;
  }

  return {
    sanitizedRow,
    strippedColumns,
    redactedValuesCount,
  };
}
