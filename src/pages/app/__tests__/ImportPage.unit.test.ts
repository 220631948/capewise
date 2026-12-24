/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ImportPage.unit.test.ts
 * PURPOSE:
 *   Unit and contract tests for the bulk CSV parcel import workflow:
 *   - CSV parsing (BOM stripping, RFC4180 quoted fields)
 *   - Interactive column auto-detection, validation, and preview generation
 *   - Sample CSV template validity
 *   - Enriched CSV & error report export via cadastreExportService (UTF-8 BOM,
 *     RFC4180 escaping, blank absent valuations, Null Island blanking, provenance)
 *   - Same-origin Bearer auth attachment in apiConfig.ts
 *   - ImportPage component contract (fetchWithAuthRetry usage, no bare fetch)
 *
 * RESPONSIBILITIES:
 *   - Verify pure CSV import utilities without DOM dependencies.
 *   - Verify cadastreExportService enriched CSV export contract.
 *   - Verify apiConfig.ts same-origin interceptor does not skip empty apiBase.
 *   - Verify ImportPage.tsx uses fetchWithAuthRetry for upload and status polling.
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for /app/import and supporting services.
 *
 * KEY ELEMENTS:
 *   - node:test cases for csvImportUtils, cadastreExportService, apiConfig, ImportPage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/utils/csvImportUtils
 *   - @/services/cadastreExportService
 *
 * DATA FLOW:
 *   Input: sample CSV strings and enriched row fixtures
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial test suite for bulk CSV import & cadastre enrichment.
 *
 * AI AGENT NOTES:
 *   - Keep network-free and DOM-free so this runs cleanly under `tsx --test`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SAMPLE_CSV_TEMPLATE,
  autoDetectColumnMapping,
  buildMappedPreviewRows,
  parseCsvText,
  validateColumnMapping,
} from '@/utils/csvImportUtils';
import {
  buildEnrichedImportCsvContent,
  type EnrichedImportExportRow,
} from '@/services/cadastreExportService';
import {
  POLL_INTERVAL_MS,
  STALL_TIMEOUT_MS,
  createStallTracker,
  runStallAwarePolling,
} from '@/utils/importPolling';

test('parseCsvText strips UTF-8 BOM and parses RFC4180 quoted commas and quotes', () => {
  const raw = '\uFEFFclient_ref,street_address,suburb\r\nREF-1,"42 Somerset Road, ""Unit 2""",Green Point\r\nREF-2,180 Albert Road,Woodstock\r\n';
  const parsed = parseCsvText(raw);
  assert.ok(parsed);
  assert.deepEqual(parsed.headers, ['client_ref', 'street_address', 'suburb']);
  assert.strictEqual(parsed.rows.length, 2);
  assert.strictEqual(parsed.rows[0].street_address, '42 Somerset Road, "Unit 2"');
  assert.strictEqual(parsed.rows[1].suburb, 'Woodstock');
});

test('SAMPLE_CSV_TEMPLATE parses cleanly and auto-maps all supported formats', () => {
  const parsed = parseCsvText(SAMPLE_CSV_TEMPLATE);
  assert.ok(parsed);
  assert.ok(parsed.rows.length >= 4);

  const mapping = autoDetectColumnMapping(parsed.headers);
  assert.strictEqual(mapping.streetAddress, 'street_address');
  assert.strictEqual(mapping.erfNumber, 'erf_number');
  assert.strictEqual(mapping.suburb, 'suburb');
  assert.strictEqual(mapping.latitude, 'latitude');
  assert.strictEqual(mapping.longitude, 'longitude');
  assert.strictEqual(mapping.wkt, 'wkt');

  const validation = validateColumnMapping(mapping);
  assert.strictEqual(validation.valid, true);
  assert.ok(validation.detectedModes.length >= 3);

  const preview = buildMappedPreviewRows(parsed.rows, mapping, 5);
  assert.strictEqual(preview.length, parsed.rows.length);
  assert.strictEqual(preview[0].streetAddress, '42 Somerset Road, Green Point');
  assert.strictEqual(preview[1].erfNumber, '1029');
  assert.strictEqual(preview[1].suburb, 'Cafda Village');
});

test('validateColumnMapping rejects incomplete mappings (erf-only without suburb or single coord)', () => {
  const erfOnly = validateColumnMapping({ erfNumber: 'erf_no' });
  assert.strictEqual(erfOnly.valid, false);
  assert.match(erfOnly.message ?? '', /suburb/i);

  const latOnly = validateColumnMapping({ latitude: 'lat' });
  assert.strictEqual(latOnly.valid, false);
  assert.match(latOnly.message ?? '', /longitude/i);

  const addressOnly = validateColumnMapping({ streetAddress: 'addr' });
  assert.strictEqual(addressOnly.valid, true);
});

test('buildEnrichedImportCsvContent emits UTF-8 BOM RFC4180 CSV with provenance, blank absent valuation, and Null Island guard', () => {
  const enrichedRows: EnrichedImportExportRow[] = [
    {
      row: 1,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: { client_ref: 'P-1', address: '42 Somerset Road, Green Point' },
      erfNumber: '2045',
      address: '42 SOMERSET RD, GREEN POINT',
      suburb: 'GREEN POINT',
      zoningCode: 'GR4',
      zoningDescription: 'General Residential 4 (GR4)',
      extentM2: 720.5,
      valuationZar: null, // absent from CoCT register — must stay blank
      lng: 18.411,
      lat: -33.908,
      geometry: { type: 'Polygon' },
      provenance: 'City of Cape Town Property FeatureServer (services6.arcgis.com) + OpenCage geocoder',
      verificationStatus: 'verified-source-record',
      retrievedAt: '2026-12-21T10:00:00.000Z',
    },
    {
      row: 2,
      status: 'failed',
      field: 'coordinates',
      reason: 'Null Island [0,0] rejected',
      originalRow: { client_ref: 'P-2', address: 'Bad Row' },
      erfNumber: null,
      address: null,
      suburb: null,
      zoningCode: null,
      zoningDescription: null,
      extentM2: null,
      valuationZar: null,
      lng: 0,
      lat: 0,
      geometry: null,
      provenance: 'Unmatched',
      verificationStatus: 'unmatched',
      retrievedAt: '2026-12-21T10:00:00.000Z',
    },
  ];

  const csv = buildEnrichedImportCsvContent(enrichedRows, ['client_ref', 'address']);
  assert.ok(csv.startsWith('\uFEFF'), 'must start with UTF-8 BOM');
  const lines = csv.slice(1).split('\r\n');
  assert.strictEqual(lines.length, 3, 'header + 2 data rows');
  assert.ok(lines[0].includes('client_ref,address,Match Status,Match Reason,Matched Erf Number'));
  assert.ok(lines[0].includes('Data Provenance'));

  // Row 1: matched, valuation column is blank (not fabricated), provenance present
  assert.ok(lines[1].includes('"42 Somerset Road, Green Point"'));
  assert.ok(lines[1].includes(',matched,,2045,'));
  assert.ok(lines[1].includes(',720.5,,18.411,-33.908,Polygon,'));
  assert.ok(lines[1].includes('City of Cape Town Property FeatureServer'));

  // Row 2: Null Island [0,0] must be blanked in exported coordinates
  assert.ok(!lines[2].includes(',0,0,'), 'Null Island [0,0] must never be exported');

  // Errors-only report excludes matched rows
  const errCsv = buildEnrichedImportCsvContent(enrichedRows, ['client_ref', 'address'], { errorsOnly: true });
  const errLines = errCsv.slice(1).split('\r\n');
  assert.strictEqual(errLines.length, 2, 'header + 1 failed row');
  assert.ok(errLines[1].includes('P-2'));
});

test('ImportPage uses fetchWithAuthRetry (never bare fetch) and wires template, mapper, and enriched CSV export', () => {
  const importPageSrc = fs.readFileSync(path.resolve('src/pages/app/ImportPage.tsx'), 'utf8');
  assert.match(importPageSrc, /fetchWithAuthRetry\s*\(\s*['"]\/api\/import\/csv['"]/);
  assert.match(importPageSrc, /fetchWithAuthRetry\s*\(\s*`\/api\/import\/\$\{encodeURIComponent\(jid\)\}\/status`/);
  assert.ok(!/\bawait\s+fetch\s*\(/.test(importPageSrc), 'ImportPage must not call bare fetch()');
  assert.match(importPageSrc, /downloadSampleCsvTemplate/);
  assert.match(importPageSrc, /exportEnrichedImportCsv/);
});

test('apiConfig.ts installApiFetchInterceptor does not skip fetch wrapping when apiBase is empty (same-origin)', () => {
  const apiConfigSrc = fs.readFileSync(path.resolve('src/utils/apiConfig.ts'), 'utf8');
  // Ensure the old early return `if (!apiBase) { ... return; }` before `window.fetch =` is gone
  const fnIdx = apiConfigSrc.indexOf('export function installApiFetchInterceptor');
  const fetchPatchIdx = apiConfigSrc.indexOf('window.fetch = function', fnIdx);
  const xhrPatchIdx = apiConfigSrc.indexOf('XMLHttpRequest.prototype.open', fnIdx);
  assert.ok(fnIdx > 0 && fetchPatchIdx > fnIdx && xhrPatchIdx > fetchPatchIdx);

  const beforeFetchPatch = apiConfigSrc.slice(fnIdx, fetchPatchIdx);
  assert.ok(
    !/if\s*\(\s*!apiBase\s*\)/.test(beforeFetchPatch),
    'installApiFetchInterceptor must still patch window.fetch when apiBase is empty in same-origin deployments',
  );
  assert.match(apiConfigSrc, /if\s*\(\s*!headers\.has\(['"]Authorization['"]\)\s*\)/);
});

test('resolveInitialActiveLayers activates imported_geojson on ?importLayer= while preserving Lean Core Default cap', async () => {
  const { resolveInitialActiveLayers } = await import('@/pages/app/map/useMapSessionBinding');

  // Default without importLayer omits imported_geojson
  const defaults = resolveInitialActiveLayers(undefined, null, false);
  assert.deepEqual(defaults, ['erf_boundaries', 'zoning_dms', 'suburb_boundaries']);

  // Lean Core Default cap (>5 saved layers collapses to 2 core layers when no importLayer)
  const capped = resolveInitialActiveLayers(
    ['erf_boundaries', 'zoning_dms', 'suburb_boundaries', 'flood_zones', 'heritage_sites', 'bus_routes'],
    null,
    false,
  );
  assert.deepEqual(capped, ['erf_boundaries', 'zoning_dms']);

  // With importLayer param, imported_geojson is automatically added
  const withImport = resolveInitialActiveLayers(undefined, 'import-layer-123', false);
  assert.ok(withImport.includes('imported_geojson'));
  assert.ok(withImport.includes('erf_boundaries'));

  // Lighthouse audit still returns empty list
  assert.deepEqual(resolveInitialActiveLayers(undefined, 'import-layer-123', true), []);
});

test('ImportPage wires deep-linked map URLs, Recent Imports history, URL jobId sync, bookmarks/watchlists, and inline retry', () => {
  const importPageSrc = fs.readFileSync(path.resolve('src/pages/app/ImportPage.tsx'), 'utf8');
  assert.match(importPageSrc, /\/app\/map\?importLayer=/);
  assert.match(importPageSrc, /params\.set\(['"]erf['"]/);
  assert.match(importPageSrc, /params\.set\(['"]importLayer['"]/);
  assert.match(importPageSrc, /fetchWithAuthRetry\s*\(\s*['"]\/api\/import\/history['"]/);
  assert.match(importPageSrc, /useSearchParams/);
  assert.match(importPageSrc, /useProjects/);
  assert.match(importPageSrc, /useBookmarks/);
  assert.match(importPageSrc, /useWatchlists/);
  assert.match(importPageSrc, /Recent Imports/);
  assert.match(importPageSrc, /Retry Selected/);

  const mapPageSrc = fs.readFileSync(path.resolve('src/pages/app/MapPage.tsx'), 'utf8');
  assert.match(mapPageSrc, /searchParams\.get\(['"]importLayer['"]\)/);
  assert.match(mapPageSrc, /fittedImportLayerRef/);
  assert.match(mapPageSrc, /importedLayers\.find\(\(layer\) => layer\.id === importLayerParam\)/);
});
