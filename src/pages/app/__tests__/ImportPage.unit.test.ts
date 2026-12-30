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
 *   - 2026-12-24: Added unit and contract tests for `?importLayer=` handoff,
 *     `imported_geojson` preservation with profile defaults, and bounds fitting.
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
  IMPORTED_GEOJSON_LAYER_ID,
  buildImportLayerMapHref,
  computeImportedLayerFitBounds,
  mergeImportLayerIntoActiveLayers,
  parseImportLayerParam,
} from '@/pages/app/map/importLayerDeepLink';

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

  const geojsonOnly = validateColumnMapping({ geojson: 'geojson' });
  assert.strictEqual(geojsonOnly.valid, true);
  assert.ok(geojsonOnly.detectedModes.some((m) => /GeoJSON/i.test(m)));

  const wktOnly = validateColumnMapping({ wkt: 'wkt' });
  assert.strictEqual(wktOnly.valid, true);
});

test('ImportPage, AddLayerDialog, and LayerPanel accept GeoJSON, KML, KMZ, and zipped Shapefiles with lazy normalizer loading', () => {
  const importPageSrc = fs.readFileSync(path.resolve('src/pages/app/ImportPage.tsx'), 'utf8');
  assert.ok(!importPageSrc.includes('Please upload a .csv file.'), 'ImportPage must not reject non-CSV GIS formats');
  assert.match(importPageSrc, /\.geojson.*\.kml.*\.kmz.*\.zip/i);
  assert.match(importPageSrc, /await import\(['"]@\/utils\/gisImportNormalizer['"]\)/);
  assert.ok(!/^import\s+.*from\s+['"]@\/utils\/gisImportNormalizer['"]/m.test(importPageSrc), 'ImportPage must lazy-load gisImportNormalizer');

  const addLayerSrc = fs.readFileSync(path.resolve('src/components/map/AddLayerDialog.tsx'), 'utf8');
  assert.match(addLayerSrc, /\.geojson.*\.kml.*\.kmz.*\.zip/i);
  assert.match(addLayerSrc, /to="\/app\/import"/);

  const layerPanelSrc = fs.readFileSync(path.resolve('src/components/map/LayerPanel.tsx'), 'utf8');
  assert.match(layerPanelSrc, /\.geojson.*\.kml.*\.kmz.*\.zip/i);
  assert.match(layerPanelSrc, /to="\/app\/import"/);

  const tenantDataSrc = fs.readFileSync(path.resolve('src/hooks/useTenantData.ts'), 'utf8');
  assert.match(tenantDataSrc, /await import\(['"]@\/utils\/gisImportNormalizer['"]\)/);
  assert.ok(!/^import\s+.*from\s+['"]@\/utils\/gisImportNormalizer['"]/m.test(tenantDataSrc), 'useTenantData must lazy-load gisImportNormalizer');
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

test('buildImportLayerMapHref encodes resultLayerId and ImportPage wires it conditionally', () => {
  assert.strictEqual(
    buildImportLayerMapHref('layer-2026-001'),
    '/app/map?importLayer=layer-2026-001',
  );
  assert.strictEqual(
    buildImportLayerMapHref('tenant/layer id&foo=bar+1?baz'),
    '/app/map?importLayer=tenant%2Flayer%20id%26foo%3Dbar%2B1%3Fbaz',
  );

  const importPageSrc = fs.readFileSync(path.resolve('src/pages/app/ImportPage.tsx'), 'utf8');
  assert.match(
    importPageSrc,
    /\{jobResult\.resultLayerId\s*&&\s*\([\s\S]*?<Link[\s\S]*?to=\{buildImportLayerMapHref\(jobResult\.resultLayerId\)\}[\s\S]*?View on Map/,
    'View on Map link must remain conditional on jobResult.resultLayerId and use buildImportLayerMapHref',
  );
  assert.ok(
    !/<Link\s+to=["']\/app\/map["']/.test(importPageSrc),
    'ImportPage must not link View on Map to bare /app/map',
  );
});

test('parseImportLayerParam extracts non-empty layer IDs and ignores absent or blank values', () => {
  assert.strictEqual(parseImportLayerParam(new URLSearchParams('')), null);
  assert.strictEqual(parseImportLayerParam(new URLSearchParams('erf=1234')), null);
  assert.strictEqual(parseImportLayerParam(new URLSearchParams('importLayer=')), null);
  assert.strictEqual(parseImportLayerParam(new URLSearchParams('importLayer=%20%20')), null);
  assert.strictEqual(
    parseImportLayerParam(new URLSearchParams('importLayer=layer_abc_123')),
    'layer_abc_123',
  );
  assert.strictEqual(
    parseImportLayerParam(new URLSearchParams('importLayer=tenant%2Flayer%201')),
    'tenant/layer 1',
  );
});

test('mergeImportLayerIntoActiveLayers preserves imported_geojson with profile defaults when importLayer is present and leaves cold start unchanged when absent', () => {
  const leanDefaults = ['erf_boundaries', 'zoning_dms', 'suburb_boundaries'];

  // Cold-start without ?importLayer must keep imported_geojson off
  const coldStart = mergeImportLayerIntoActiveLayers(leanDefaults, false);
  assert.deepEqual(coldStart, leanDefaults);
  assert.ok(!coldStart.includes(IMPORTED_GEOJSON_LAYER_ID));

  // With ?importLayer, profile defaults must preserve imported_geojson
  const profileDefaults = ['erf_boundaries', 'zoning_dms', 'suburb_boundaries', 'heritage_hpoz', 'flood_lines'];
  const merged = mergeImportLayerIntoActiveLayers(profileDefaults, true);
  assert.deepEqual(merged, [...profileDefaults, IMPORTED_GEOJSON_LAYER_ID]);

  // Idempotent if imported_geojson is already present
  const deduped = mergeImportLayerIntoActiveLayers(merged, true);
  assert.strictEqual(deduped.filter((id) => id === IMPORTED_GEOJSON_LAYER_ID).length, 1);
});

test('computeImportedLayerFitBounds computes EPSG:4326 bounds for multi-parcel polygons and single-point layers', () => {
  const multiParcelLayer = {
    id: 'layer-multi',
    geojson: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { erf: '2045' },
          geometry: {
            type: 'Polygon',
            coordinates: [[
              [18.410, -33.910],
              [18.412, -33.910],
              [18.412, -33.908],
              [18.410, -33.908],
              [18.410, -33.910],
            ]],
          },
        },
        {
          type: 'Feature',
          properties: { erf: '3011' },
          geometry: {
            type: 'Polygon',
            coordinates: [[
              [18.440, -33.930],
              [18.445, -33.930],
              [18.445, -33.925],
              [18.440, -33.925],
              [18.440, -33.930],
            ]],
          },
        },
      ],
    },
  };

  const multiBounds = computeImportedLayerFitBounds(multiParcelLayer);
  assert.deepEqual(multiBounds, [
    [18.41, -33.93],
    [18.445, -33.908],
  ]);

  const singlePointLayer = {
    id: 'layer-point',
    geojson: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { erf: '1001' },
          geometry: {
            type: 'Point',
            coordinates: [18.4241, -33.9249],
          },
        },
      ],
    },
  };

  const pointBounds = computeImportedLayerFitBounds(singlePointLayer);
  assert.deepEqual(pointBounds, [
    [18.4241, -33.9249],
    [18.4241, -33.9249],
  ]);

  // Supports fallback to layer.features when layer.geojson is absent
  const featuresFallback = computeImportedLayerFitBounds({
    id: 'layer-features',
    features: singlePointLayer.geojson.features,
  });
  assert.deepEqual(featuresFallback, [
    [18.4241, -33.9249],
    [18.4241, -33.9249],
  ]);
});

test('computeImportedLayerFitBounds returns null for missing, empty, non-finite, or Null Island layers without throwing', () => {
  assert.strictEqual(computeImportedLayerFitBounds(null), null);
  assert.strictEqual(computeImportedLayerFitBounds(undefined), null);
  assert.strictEqual(computeImportedLayerFitBounds({ id: 'empty', geojson: { type: 'FeatureCollection', features: [] } }), null);
  assert.strictEqual(
    computeImportedLayerFitBounds({
      id: 'null-geom',
      geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: null, properties: {} }] },
    }),
    null,
  );

  // Standalone Null Island [0, 0] must be rejected
  assert.strictEqual(
    computeImportedLayerFitBounds({
      id: 'null-island',
      geojson: {
        type: 'FeatureCollection',
        features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: {} }],
      },
    }),
    null,
  );

  // Non-finite and out-of-range coordinates must be rejected
  assert.strictEqual(
    computeImportedLayerFitBounds({
      id: 'nan-coords',
      geojson: {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', geometry: { type: 'Point', coordinates: [Number.NaN, -33.92] }, properties: {} },
          { type: 'Feature', geometry: { type: 'Point', coordinates: [Number.POSITIVE_INFINITY, -33.92] }, properties: {} },
          { type: 'Feature', geometry: { type: 'Point', coordinates: [200, -33.92] }, properties: {} },
        ],
      },
    }),
    null,
  );

  // Mixed valid Cape Town parcel + Null Island feature: Null Island feature is ignored
  const mixedBounds = computeImportedLayerFitBounds({
    id: 'mixed',
    geojson: {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: {} },
        { type: 'Feature', geometry: { type: 'Point', coordinates: [18.4241, -33.9249] }, properties: {} },
      ],
    },
  });
  assert.deepEqual(mixedBounds, [
    [18.4241, -33.9249],
    [18.4241, -33.9249],
  ]);
});

test('MapPage handles ?importLayer activation, profile-defaults guard, one-shot ref, and fitBounds', () => {
  const mapPageSrc = fs.readFileSync(path.resolve('src/pages/app/MapPage.tsx'), 'utf8');
  assert.match(mapPageSrc, /parseImportLayerParam\(searchParams\)/);
  assert.match(mapPageSrc, /mergeImportLayerIntoActiveLayers\(prev,\s*true\)/);
  assert.match(mapPageSrc, /!state\?\.focusErf\s*&&\s*!state\?\.focusDrawing\s*&&\s*!state\?\.savedMapId\s*&&\s*!importLayerParam/);
  assert.match(mapPageSrc, /mergeImportLayerIntoActiveLayers\(criticalLayers,\s*Boolean\(importLayerParam\)\)/);
  assert.match(mapPageSrc, /handledImportLayerRef\.current\s*===\s*importLayerParam/);
  assert.match(mapPageSrc, /computeImportedLayerFitBounds\(targetLayer\)/);
  assert.match(mapPageSrc, /mapRef\.current\?\.fitBounds\(bounds,\s*\{\s*padding:\s*50,\s*maxZoom:\s*16\s*\}\)/);
});

test('ImportPage and map overlay uploaders accept .geojson, .kml, .kmz, and .zip via shared server GIS endpoints', () => {
  const importPageSrc = fs.readFileSync(path.resolve('src/pages/app/ImportPage.tsx'), 'utf8');
  assert.match(importPageSrc, /\.csv,\.geojson,\.json,\.kml,\.kmz,\.zip/);
  assert.match(importPageSrc, /fetchWithAuthRetry\s*\(\s*['"]\/api\/import\/gis\/preview['"]/);
  assert.match(importPageSrc, /fetchWithAuthRetry\s*\(\s*['"]\/api\/import\/gis\/enrich['"]/);

  const useTenantDataSrc = fs.readFileSync(path.resolve('src/hooks/useTenantData.ts'), 'utf8');
  assert.match(useTenantDataSrc, /fetchWithAuthRetry\s*\(\s*['"]\/api\/import\/gis\/normalize['"]/);
  assert.match(useTenantDataSrc, /\.geojson,\.json,\.kml,\.kmz,\.zip/);

  const addLayerSrc = fs.readFileSync(path.resolve('src/components/map/AddLayerDialog.tsx'), 'utf8');
  assert.match(addLayerSrc, /SUPPORTED_GIS_OVERLAY_ACCEPT/);
  assert.match(addLayerSrc, /enrichWithCoct/);

  const layerPanelSrc = fs.readFileSync(path.resolve('src/components/map/LayerPanel.tsx'), 'utf8');
  assert.match(layerPanelSrc, /SUPPORTED_GIS_OVERLAY_ACCEPT/);
});

test('csvPiiGuard classifies PII/unmapped columns and strips raw PII values at intake', async () => {
  const { classifyCsvColumns, sanitizeCsvRowForIntake, stripPiiFromString } = await import('@/utils/csvPiiGuard');

  const classification = classifyCsvColumns(
    ['erf_number', 'suburb', 'owner_name', 'email', 'phone_number', 'id_number', 'internal_memo'],
    { erfNumber: 'erf_number', suburb: 'suburb' },
  );
  assert.deepEqual(classification.mappedColumns, ['erf_number', 'suburb']);
  assert.deepEqual(classification.piiColumns, ['owner_name', 'email', 'phone_number', 'id_number']);
  assert.deepEqual(classification.unmappedColumns, ['internal_memo']);

  const sanitized = sanitizeCsvRowForIntake(
    {
      erf_number: '1029',
      suburb: 'Cafda Village',
      owner_name: 'Jane Doe',
      email: 'jane@example.org',
      phone_number: '+27 82 555 1234',
      id_number: '8001015009087',
      internal_memo: 'VIP client',
      street_address: '42 Somerset Rd (call jane@example.org or +27 82 555 1234)',
    },
    { erfNumber: 'erf_number', suburb: 'suburb', streetAddress: 'street_address' },
  );
  assert.equal('owner_name' in sanitized.sanitizedRow, false);
  assert.equal('email' in sanitized.sanitizedRow, false);
  assert.equal('phone_number' in sanitized.sanitizedRow, false);
  assert.equal('id_number' in sanitized.sanitizedRow, false);
  assert.equal('internal_memo' in sanitized.sanitizedRow, false);
  assert.equal(sanitized.sanitizedRow.erf_number, '1029');
  assert.ok(!String(sanitized.sanitizedRow.street_address).includes('jane@example.org'));
  assert.ok(!String(sanitized.sanitizedRow.street_address).includes('555 1234'));
  assert.equal(stripPiiFromString('ID 8001015009087 test@domain.co.za').includes('8001015009087'), false);
});

test('ImportPage wires POPIA attestation checkbox, PII column warning, and hydrates without originalRow', () => {
  const importPageSrc = fs.readFileSync(path.resolve('src/pages/app/ImportPage.tsx'), 'utf8');
  assert.match(importPageSrc, /csv-popia-attestation/);
  assert.match(importPageSrc, /popiaAttestation:\s*true/);
  assert.match(importPageSrc, /classifyCsvColumns/);
  assert.ok(
    !/row\.originalRow/.test(importPageSrc),
    'ImportPage must not depend on persisted originalRow blobs for hydration or export',
  );
});

test('ImportPage polls with ?view=summary while running and fetches full status once on terminal state', () => {
  const importPageSrc = fs.readFileSync(path.resolve('src/pages/app/ImportPage.tsx'), 'utf8');
  const startPollingIdx = importPageSrc.indexOf('const startPolling = useCallback');
  const loadJobIdx = importPageSrc.indexOf('const loadJobById = useCallback', startPollingIdx);
  assert.ok(startPollingIdx > 0 && loadJobIdx > startPollingIdx, 'expected startPolling block in ImportPage.tsx');
  const startPollingBlock = importPageSrc.slice(startPollingIdx, loadJobIdx);

  assert.match(
    startPollingBlock,
    /fetchWithAuthRetry\s*\(\s*`\/api\/import\/\$\{encodeURIComponent\(jid\)\}\/status\?view=summary`\s*,?\s*\)/,
    'startPolling must poll /api/import/:jobId/status?view=summary while running',
  );
  assert.match(
    startPollingBlock,
    /body\.status === 'completed' \|\| body\.status === 'failed'[\s\S]*?fetchWithAuthRetry\s*\(\s*`\/api\/import\/\$\{encodeURIComponent\(jid\)\}\/status`\s*\)/,
    'startPolling must fetch full /api/import/:jobId/status once when job reaches completed or failed',
  );
});

test('buildEnrichedImportCsvContent produces identical CSV output for compact geometry metadata vs full GeoJSON polygon', () => {
  const baseRow = {
    row: 1,
    status: 'matched' as const,
    field: null,
    reason: null,
    originalRow: { erf: '5001' },
    erfNumber: '5001',
    address: '42 SOMERSET RD',
    suburb: 'GREEN POINT',
    zoningCode: 'GR4',
    zoningDescription: 'General Residential 4',
    extentM2: 650,
    valuationZar: null,
    lng: 18.411,
    lat: -33.909,
    provenance: 'City of Cape Town Property FeatureServer',
    verificationStatus: 'verified-source-record',
    retrievedAt: '2026-12-29T10:00:00.000Z',
  };

  const fullGeomCsv = buildEnrichedImportCsvContent(
    [
      {
        ...baseRow,
        geometry: {
          type: 'Polygon',
          coordinates: [[[18.41, -33.91], [18.412, -33.91], [18.412, -33.908], [18.41, -33.91]]],
        } as unknown as EnrichedImportExportRow['geometry'],
      },
    ],
    ['erf'],
  );
  const compactGeomCsv = buildEnrichedImportCsvContent(
    [{ ...baseRow, geometry: { type: 'Polygon' } }],
    ['erf'],
  );

  assert.strictEqual(compactGeomCsv, fullGeomCsv, 'CSV export output must be byte-identical after stripping geometry.coordinates');
});
