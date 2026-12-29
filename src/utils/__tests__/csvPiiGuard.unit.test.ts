/**
 * ============================================================
 * FILE: src/utils/__tests__/csvPiiGuard.unit.test.ts
 * PURPOSE:
 *   Unit tests for POPIA CSV PII detection, mapped parcel column
 *   allowlisting, and inline PII redaction.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectPiiInCsvDataset,
  getAllowedParcelColumns,
  redactInlinePii,
  sanitizeCsvRowForPersistence,
  PII_REDACTED_TOKEN,
} from '../csvPiiGuard.ts';

test('detectPiiInCsvDataset flags PII headers and values (email, phone, SA ID)', () => {
  const headers = ['erf_number', 'street_address', 'owner_email', 'notes'];
  const rows = [
    {
      erf_number: '1029',
      street_address: '12 Main Road',
      owner_email: 'owner@example.co.za',
      notes: 'Call +27 82 555 1234 or ID 8501015009087',
    },
  ];
  const mapping = { erfNumber: 'erf_number', streetAddress: 'street_address' };
  const result = detectPiiInCsvDataset(headers, rows, mapping);

  assert.strictEqual(result.hasPii, true);
  assert.ok(result.piiColumns.some((c) => c.column === 'owner_email'));
  assert.ok(result.piiColumns.some((c) => c.column === 'notes'));
  assert.deepEqual(result.unmappedColumns.sort(), ['notes', 'owner_email']);
});

test('sanitizeCsvRowForPersistence allowlists only mapped parcel columns and redacts inline PII', () => {
  const mapping = {
    erfNumber: 'Parcel_Erf',
    streetAddress: 'Site_Addr',
    suburb: 'Suburb',
  };
  const rawRow = {
    Parcel_Erf: '2045',
    Site_Addr: '42 Somerset Rd (contact john@example.com or 082-555-1234)',
    Suburb: 'Green Point',
    Owner_Name: 'John Citizen',
    SA_ID_Number: '9001015009087',
    Phone: '+27 82 555 1234',
  };

  const allowed = getAllowedParcelColumns(mapping, Object.keys(rawRow));
  assert.ok(allowed.has('Parcel_Erf'));
  assert.ok(!allowed.has('Owner_Name'));

  const { sanitizedRow, strippedColumns, redactedValuesCount } = sanitizeCsvRowForPersistence(rawRow, mapping);

  assert.strictEqual(sanitizedRow.Parcel_Erf, '2045');
  assert.strictEqual(sanitizedRow.Suburb, 'Green Point');
  assert.ok(!('Owner_Name' in sanitizedRow));
  assert.ok(!('SA_ID_Number' in sanitizedRow));
  assert.ok(!('Phone' in sanitizedRow));
  assert.deepEqual(strippedColumns.sort(), ['Owner_Name', 'Phone', 'SA_ID_Number']);
  assert.strictEqual(redactedValuesCount, 1);
  assert.ok(!String(sanitizedRow.Site_Addr).includes('john@example.com'));
  assert.ok(!String(sanitizedRow.Site_Addr).includes('082-555-1234'));
  assert.ok(String(sanitizedRow.Site_Addr).includes(PII_REDACTED_TOKEN));
});

test('redactInlinePii redacts SA ID numbers, emails, and SA phone numbers', () => {
  const { value, redacted } = redactInlinePii('ID 8501015009087 email test@domain.co.za tel +27 21 555 0100');
  const text = String(value);
  assert.strictEqual(redacted, true);
  assert.ok(!text.includes('8501015009087'));
  assert.ok(!text.includes('test@domain.co.za'));
  assert.ok(!text.includes('+27 21 555 0100'));
});
