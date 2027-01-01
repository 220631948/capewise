/**
 * ============================================================
 * FILE: src/services/__tests__/openDataQueryOrchestrator.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying centralized Open-Data query orchestration:
 *   mode-keyed caching (preview never satisfies higher-limit modes),
 *   multi-page ArcGIS REST resultOffset pagination with exceededTransferLimit,
 *   safety cap truncation notices, AbortSignal cancellation, and capability guards.
 *
 * RESPONSIBILITIES:
 *   - Verify preview cache never satisfies map, spreadsheet, or export requests
 *   - Verify multi-page resultOffset iteration for both spatial and tabular datasets
 *   - Verify safety caps (maxPages / maxRows) emit truncated=true and safety_cap reason
 *   - Verify AbortSignal aborts cleanly with AbortError
 *   - Verify getDatasetCapabilities, queryOpenDatasetGeoJson table delegation (no f=geojson),
 *     and exportDatasetToGeoJson tabular rejection
 *
 * ARCHITECTURE ROLE:
 *   Offline CI-safe unit test suite discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/openDataQueryOrchestrator
 *   - @/services/openDataCatalogService
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for unified dataset querying, pagination, and capability guards.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  OpenDataQueryOrchestrator,
  isAbortError,
  type OpenDataQueryProgress,
} from '@/services/openDataQueryOrchestrator';
import {
  OpenDataQueryError,
  exportDatasetToGeoJson,
  getDatasetCapabilities,
  getOpenDatasetById,
  queryOpenDatasetGeoJson,
} from '@/services/openDataCatalogService';

function decodeProxyTarget(proxyUrl: string): URL {
  const raw = decodeURIComponent(proxyUrl.replace('/api/proxy?url=', ''));
  return new URL(raw);
}

describe('getDatasetCapabilities & service-level tabular guards', () => {
  it('derives spatial vs tabular capabilities from geometryType', () => {
    const spatialCaps = getDatasetCapabilities('polygon');
    assert.deepEqual(spatialCaps, {
      isSpatial: true,
      isTabular: false,
      canAddToMap: true,
      canExportGeoJson: true,
      canExportCsv: true,
      canOpenSpreadsheet: true,
    });

    const tableCaps = getDatasetCapabilities('table');
    assert.deepEqual(tableCaps, {
      isSpatial: false,
      isTabular: true,
      canAddToMap: false,
      canExportGeoJson: false,
      canExportCsv: true,
      canOpenSpreadsheet: true,
    });
  });

  it('routes queryOpenDatasetGeoJson for tabular datasets through f=json and returnGeometry=false (never f=geojson)', async () => {
    const valuations = getOpenDatasetById('cct-valuations-2022-2025')!;
    assert.equal(valuations.geometryType, 'table');

    let requestedUrl = '';
    const mockFetch = (async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return new Response(
        JSON.stringify({
          features: [{ attributes: { OBJECTID: 1, OFFICIAL_SUBURB: 'NEWLANDS' } }],
          exceededTransferLimit: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const payload = await queryOpenDatasetGeoJson(valuations, {
      limit: 20,
      fetchFn: mockFetch,
    });

    const upstream = decodeProxyTarget(requestedUrl);
    assert.equal(upstream.searchParams.get('f'), 'json');
    assert.equal(upstream.searchParams.get('returnGeometry'), 'false');
    assert.equal(upstream.searchParams.get('outSR'), null);
    assert.equal(payload.recordCount, 1);
    assert.equal(payload.featureCollection.features[0].properties?.OFFICIAL_SUBURB, 'NEWLANDS');
  });

  it('rejects tabular payloads in exportDatasetToGeoJson with UNSUPPORTED_FORMAT', () => {
    assert.throws(
      () =>
        exportDatasetToGeoJson({
          datasetId: 'cct-valuations-2022-2025',
          datasetTitle: 'Municipal Valuations Roll',
          featureCollection: { type: 'FeatureCollection', features: [] },
          fetchedAt: new Date().toISOString(),
          recordCount: 0,
          geometryType: 'table',
          color: '#10b981',
        }),
      (err: unknown) =>
        err instanceof OpenDataQueryError && err.code === 'UNSUPPORTED_FORMAT',
    );
  });
});

describe('OpenDataQueryOrchestrator — mode-keyed caching, pagination, caps, and abort', () => {
  it('keys cache by dataset ID and mode so 15-row preview never satisfies map, spreadsheet, or export', async () => {
    const myciti = getOpenDatasetById('cct-myciti-stations')!;
    const orchestrator = new OpenDataQueryOrchestrator();
    const requestedLimits: number[] = [];

    const mockFetch = (async (input: RequestInfo | URL) => {
      const upstream = decodeProxyTarget(String(input));
      const limit = Number(upstream.searchParams.get('resultRecordCount') ?? '0');
      requestedLimits.push(limit);

      const features = Array.from({ length: limit }, (_, idx) => ({
        type: 'Feature',
        id: idx + 1,
        geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
        properties: { STOP_NAME: `Stop ${idx + 1}` },
      }));

      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features,
          exceededTransferLimit: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const preview = await orchestrator.fetch(myciti, 'preview', { fetchFn: mockFetch });
    assert.equal(preview.recordCount, 15);

    // Repeat preview hits cache (no extra fetch)
    const previewCached = await orchestrator.fetch(myciti, 'preview', { fetchFn: mockFetch });
    assert.equal(previewCached.recordCount, 15);
    assert.equal(requestedLimits.length, 1);

    // Map mode must NOT reuse 15-row preview
    const mapPayload = await orchestrator.fetch(myciti, 'map', { fetchFn: mockFetch });
    assert.equal(mapPayload.recordCount, 100);

    // Spreadsheet mode must NOT reuse preview or map
    const sheetPayload = await orchestrator.fetch(myciti, 'spreadsheet', { fetchFn: mockFetch });
    assert.equal(sheetPayload.recordCount, 250);

    // Export mode must NOT reuse preview, map, or spreadsheet
    const exportPayload = await orchestrator.fetch(myciti, 'export', { fetchFn: mockFetch });
    assert.equal(exportPayload.recordCount, 500);

    assert.deepEqual(requestedLimits, [15, 100, 250, 500]);
  });

  it('iterates resultOffset across multiple pages when exceededTransferLimit is true and reports progress', async () => {
    const valuations = getOpenDatasetById('cct-valuations-2022-2025')!;
    const orchestrator = new OpenDataQueryOrchestrator();
    const seenOffsets: Array<string | null> = [];
    const progressEvents: OpenDataQueryProgress[] = [];

    const mockFetch = (async (input: RequestInfo | URL) => {
      const upstream = decodeProxyTarget(String(input));
      assert.equal(upstream.searchParams.get('f'), 'json');
      assert.equal(upstream.searchParams.get('returnGeometry'), 'false');

      const offsetParam = upstream.searchParams.get('resultOffset');
      seenOffsets.push(offsetParam);
      const offset = Number(offsetParam ?? '0');

      const isFinalPage = offset >= 20;
      const batchSize = isFinalPage ? 5 : 10;
      const features = Array.from({ length: batchSize }, (_, i) => ({
        attributes: {
          OBJECTID: offset + i + 1,
          OFFICIAL_SUBURB: `Suburb ${offset + i + 1}`,
        },
      }));

      return new Response(
        JSON.stringify({
          features,
          exceededTransferLimit: !isFinalPage,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const result = await orchestrator.fetch(valuations, 'export', {
      pageSize: 10,
      maxPages: 5,
      maxRows: 50,
      fetchFn: mockFetch,
      onProgress: p => progressEvents.push(p),
    });

    assert.deepEqual(seenOffsets, [null, '10', '20']);
    assert.equal(result.recordCount, 25);
    assert.equal(result.pagesFetched, 3);
    assert.equal(result.truncated, false);
    assert.equal(progressEvents.length, 3);
    assert.equal(progressEvents[2].rowsFetched, 25);
  });

  it('advances resultOffset by raw upstream count on spatial pages with Null-Island points and flags safety-cap truncation', async () => {
    const myciti = getOpenDatasetById('cct-myciti-stations')!;
    const orchestrator = new OpenDataQueryOrchestrator();
    const seenOffsets: Array<string | null> = [];

    const mockFetch = (async (input: RequestInfo | URL) => {
      const upstream = decodeProxyTarget(String(input));
      assert.equal(upstream.searchParams.get('f'), 'geojson');
      const offsetParam = upstream.searchParams.get('resultOffset');
      seenOffsets.push(offsetParam);
      const offset = Number(offsetParam ?? '0');

      // Return 4 raw features per page: 3 valid Cape Town points + 1 Null Island [0, 0]
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: offset + 1,
              geometry: { type: 'Point', coordinates: [18.42, -33.92] },
              properties: { STOP_NAME: `Valid ${offset + 1}` },
            },
            {
              type: 'Feature',
              id: offset + 2,
              geometry: { type: 'Point', coordinates: [18.43, -33.93] },
              properties: { STOP_NAME: `Valid ${offset + 2}` },
            },
            {
              type: 'Feature',
              id: offset + 3,
              geometry: { type: 'Point', coordinates: [18.44, -33.94] },
              properties: { STOP_NAME: `Valid ${offset + 3}` },
            },
            {
              type: 'Feature',
              id: offset + 4,
              geometry: { type: 'Point', coordinates: [0, 0] },
              properties: { STOP_NAME: 'Null Island' },
            },
          ],
          properties: { exceededTransferLimit: true },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const result = await orchestrator.fetch(myciti, 'export', {
      pageSize: 4,
      maxPages: 2,
      maxRows: 100,
      fetchFn: mockFetch,
    });

    assert.deepEqual(seenOffsets, [null, '4']);
    assert.equal(result.recordCount, 6); // 3 valid per page * 2 pages
    assert.equal(result.pagesFetched, 2);
    assert.equal(result.truncated, true);
    assert.equal(result.truncationReason, 'safety_cap');
  });

  it('aborts paginated export cleanly when AbortSignal triggers between pages', async () => {
    const valuations = getOpenDatasetById('cct-valuations-2022-2025')!;
    const orchestrator = new OpenDataQueryOrchestrator();
    const controller = new AbortController();
    let calls = 0;

    const mockFetch = (async () => {
      calls += 1;
      if (calls === 1) {
        controller.abort();
      }
      return new Response(
        JSON.stringify({
          features: [{ attributes: { OBJECTID: calls } }],
          exceededTransferLimit: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    await assert.rejects(
      () =>
        orchestrator.fetch(valuations, 'export', {
          pageSize: 1,
          maxPages: 5,
          maxRows: 5,
          signal: controller.signal,
          fetchFn: mockFetch,
        }),
      (err: unknown) => isAbortError(err),
    );
    assert.equal(calls, 1);
  });

  it('rejects map mode for tabular datasets via capability validation', async () => {
    const valuations = getOpenDatasetById('cct-valuations-2022-2025')!;
    const orchestrator = new OpenDataQueryOrchestrator();

    await assert.rejects(
      () => orchestrator.fetch(valuations, 'map'),
      (err: unknown) =>
        err instanceof OpenDataQueryError && err.code === 'UNSUPPORTED_FORMAT',
    );
  });
});
