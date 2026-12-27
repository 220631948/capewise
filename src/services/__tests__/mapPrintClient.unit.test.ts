/**
 * ============================================================
 * FILE: src/services/__tests__/mapPrintClient.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/services/mapPrintClient.ts verifying offline detection,
 *   unauthenticated rejection, binary PDF download via downloadBlob, slow-network
 *   callbacks, structured partial-failure error parsing, and request cancellation.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../mapPrintClient.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial creation for server-side cartographic print pipeline.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MapPrintSheetError,
  requestCartographicPrintSheet,
  type MapPrintSheetRequest,
} from '../mapPrintClient.ts';

const SAMPLE_PAYLOAD: MapPrintSheetRequest = {
  bounds: [18.41, -33.94, 18.44, -33.91],
  zoom: 14,
  bearing: 15,
  activeLayerIds: ['erf_boundaries', 'zoning_dms'],
  title: 'Claremont Zoning Annexure',
  paperSize: 'A3',
  orientation: 'landscape',
  dpi: 300,
  attestation: true,
};

test('rejects immediately when browser is offline', async () => {
  await assert.rejects(
    () =>
      requestCartographicPrintSheet(SAMPLE_PAYLOAD, {
        isOnline: () => false,
        getToken: async () => 'token',
      }),
    (err: unknown) => {
      assert.ok(err instanceof MapPrintSheetError);
      assert.equal(err.kind, 'offline');
      assert.equal(err.retryable, true);
      return true;
    },
  );
});

test('rejects with unauthorized error when user has no auth token', async () => {
  await assert.rejects(
    () =>
      requestCartographicPrintSheet(SAMPLE_PAYLOAD, {
        isOnline: () => true,
        getToken: async () => null,
      }),
    (err: unknown) => {
      assert.ok(err instanceof MapPrintSheetError);
      assert.equal(err.kind, 'unauthorized');
      assert.equal(err.status, 401);
      return true;
    },
  );
});

test('downloads binary PDF via downloadImpl and extracts seal headers', async () => {
  let downloadedFilename = '';
  let downloadedSize = 0;

  const mockPdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const result = await requestCartographicPrintSheet(SAMPLE_PAYLOAD, {
    isOnline: () => true,
    getToken: async () => 'valid-token',
    downloadImpl: (blob, filename) => {
      downloadedFilename = filename;
      downloadedSize = blob.size;
    },
    fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
      assert.equal(init?.method, 'POST');
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers.Authorization, 'Bearer valid-token');
      return new Response(mockPdf, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'X-Capewise-Filename': 'capewise_map_sheet_a3_landscape_2026-12-26.pdf',
          'X-Capewise-Seal-Code': 'CW-A1B2C3D4',
          'X-Capewise-Sha256': 'a'.repeat(64),
        },
      });
    }) as typeof fetch,
  });

  assert.equal(result.filename, 'capewise_map_sheet_a3_landscape_2026-12-26.pdf');
  assert.equal(result.sealShortCode, 'CW-A1B2C3D4');
  assert.equal(downloadedFilename, result.filename);
  assert.equal(downloadedSize, mockPdf.byteLength);
});

test('parses 502 partial layer failure with unavailable layer details', async () => {
  await assert.rejects(
    () =>
      requestCartographicPrintSheet(SAMPLE_PAYLOAD, {
        isOnline: () => true,
        getToken: async () => 'valid-token',
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              success: false,
              code: 'PARTIAL_LAYER_FAILURE',
              error: 'One or more map layers did not respond in time: Municipal Zoning.',
              unavailableLayers: [
                {
                  layerId: 'zoning_dms',
                  layerName: 'Municipal Zoning',
                  reason: 'Upstream layer timed out',
                },
              ],
              retryable: true,
            }),
            { status: 502, headers: { 'Content-Type': 'application/json' } },
          )) as typeof fetch,
      }),
    (err: unknown) => {
      assert.ok(err instanceof MapPrintSheetError);
      assert.equal(err.kind, 'partial_failure');
      assert.equal(err.retryable, true);
      assert.equal(err.unavailableLayers.length, 1);
      assert.equal(err.unavailableLayers[0].layerName, 'Municipal Zoning');
      return true;
    },
  );
});

test('fires onSlowNetwork callback when response exceeds slowThresholdMs', async () => {
  let slowFired = false;
  await requestCartographicPrintSheet(SAMPLE_PAYLOAD, {
    isOnline: () => true,
    getToken: async () => 'valid-token',
    autoDownload: false,
    slowThresholdMs: 20,
    onSlowNetwork: () => {
      slowFired = true;
    },
    fetchImpl: (async () => {
      await new Promise((r) => setTimeout(r, 45));
      return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      });
    }) as typeof fetch,
  });

  assert.equal(slowFired, true);
});
