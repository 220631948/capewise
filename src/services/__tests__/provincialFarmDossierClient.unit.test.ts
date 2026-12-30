/**
 * ============================================================
 * FILE: src/services/__tests__/provincialFarmDossierClient.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying browser-side provincial farm dossier export:
 *   - Pre-fetches Sentinel-2 NDVI (/api/raster/stac/ndvi) and NASA FIRMS
 *     wildfire (/api/environmental/risk) snapshots before calling
 *     POST /api/planning/dossier/generate
 *   - Degrades gracefully to null EO snapshots when EO routes fail
 *   - Surfaces typed ProvincialFarmExportError on HTTP 401 and HTTP 402
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  exportProvincialFarmDossierFromServer,
  ProvincialFarmExportError,
} from '../provincialFarmDossierClient';

describe('provincialFarmDossierClient', () => {
  const sampleParams = {
    parcelId: 'W053C009000000000162000440',
    erfNumber: '44/162',
    suburb: 'Beaufort West',
    coordinates: [22.5829, -32.3567] as [number, number],
    zoningCode: 'Agricultural',
    extentM2: 450_000,
    valuationZar: null,
    properties: {
      PRCL_KEY: 'W053C009000000000162000440',
      FARM_NAME: 'BEAUFORT WEST Farm',
      PORTION_NO: '44/162',
      RD_name: 'BEAUFORT WEST',
      DISTRICT: 'Central Karoo',
      MUNICNAME: 'Beaufort West',
      AREA_M2: 450_000,
      jurisdictionMode: 'provincial_farm',
      isProvincialFarm: true,
    },
  };

  it('fetches NDVI and wildfire snapshots, posts to /api/planning/dossier/generate, and decodes sealed PDF', async () => {
    const calls: Array<{ url: string; method: string; auth?: string; body?: Record<string, unknown> }> = [];
    const fakePdfBase64 = Buffer.from('%PDF-1.7\n%mock-sealed-pdf\n', 'ascii').toString('base64');

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, auth: headers.Authorization, body: parsedBody });

      if (url.includes('/api/raster/stac/ndvi')) {
        return new Response(
          JSON.stringify({
            scenes: [
              {
                id: 'S2A_34HBH_20260914_0_L2A',
                acquisitionDate: '2026-09-14T08:15:00Z',
                cloudCoverPercent: 5.4,
                provenance: { retrievedAt: '2026-09-15T08:00:00Z' },
              },
              {
                id: 'S2B_34HBH_20260820_0_L2A',
                acquisitionDate: '2026-08-20T08:15:00Z',
                cloudCoverPercent: 11.2,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.includes('/api/environmental/risk')) {
        return new Response(
          JSON.stringify({
            data: {
              riskTier: 'MODERATE',
              activeFiresWithin10km: 2,
              historicalFiresWithin5km: 4,
              nearestFireDistanceMeters: 8500,
              wuiDistanceMeters: null,
              dataAvailability: 'available',
              provenance: { queriedAt: '2026-09-15T08:00:00Z' },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.includes('/api/planning/dossier/generate')) {
        return new Response(
          JSON.stringify({
            success: true,
            dossierId: 'CW-FARM-CW-A1B2C3D4',
            shortCode: 'CW-A1B2C3D4',
            sha256Digest: 'A'.repeat(64),
            filename: 'CapeWise_Provincial_Farm_Dossier_W053C009000000000162000440.pdf',
            pdfBase64: fakePdfBase64,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response('Not Found', { status: 404 });
    };

    const result = await exportProvincialFarmDossierFromServer(sampleParams, {
      fetchImpl: mockFetch,
      getToken: async () => 'test-firebase-id-token',
      apiBaseUrl: 'http://127.0.0.1:3000',
      now: () => new Date('2026-09-15T08:00:00Z'),
    });

    assert.equal(Buffer.from(result.pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');
    assert.equal(result.shortCode, 'CW-A1B2C3D4');
    assert.equal(result.filename, 'CapeWise_Provincial_Farm_Dossier_W053C009000000000162000440.pdf');

    const generateCall = calls.find((c) => c.url.includes('/api/planning/dossier/generate'));
    assert.ok(generateCall, 'Expected POST /api/planning/dossier/generate call');
    assert.equal(generateCall.auth, 'Bearer test-firebase-id-token');
    const ndviBody = generateCall.body?.ndvi as Record<string, unknown>;
    const wildfireBody = generateCall.body?.wildfire as Record<string, unknown>;
    assert.equal(generateCall.body?.jurisdictionMode, 'provincial_farm');
    assert.equal(ndviBody.sceneId, 'S2A_34HBH_20260914_0_L2A');
    assert.equal(ndviBody.cloudCoverPercent, 5.4);
    assert.equal(ndviBody.sceneCount, 2);
    assert.equal(wildfireBody.riskTier, 'MODERATE');
    assert.equal(wildfireBody.activeFiresWithin10km, 2);
  });

  it('degrades gracefully when EO fetches fail by sending null EO snapshots', async () => {
    let postedBody: Record<string, unknown> | null = null;
    const fakePdfBase64 = Buffer.from('%PDF-1.7\n', 'ascii').toString('base64');

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/api/raster/stac/ndvi')) {
        throw new Error('STAC upstream timeout');
      }
      if (url.includes('/api/environmental/risk')) {
        return new Response(JSON.stringify({ code: 'UPSTREAM_UNAVAILABLE' }), { status: 502 });
      }
      if (url.includes('/api/planning/dossier/generate')) {
        postedBody = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify({
            success: true,
            shortCode: 'CW-12345678',
            sha256Digest: 'B'.repeat(64),
            filename: 'farm.pdf',
            pdfBase64: fakePdfBase64,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    const result = await exportProvincialFarmDossierFromServer(sampleParams, {
      fetchImpl: mockFetch,
      getToken: async () => 'test-token',
      apiBaseUrl: 'http://127.0.0.1:3000',
    });

    assert.equal(result.shortCode, 'CW-12345678');
    assert.equal(postedBody?.ndvi, null);
    assert.equal(postedBody?.wildfire, null);
  });

  it('throws typed ProvincialFarmExportError on HTTP 401 and HTTP 402 responses', async () => {
    const makeErrorFetch = (status: number, body: Record<string, unknown>): typeof fetch => {
      return async (input) => {
        const url = String(input);
        if (url.includes('/api/planning/dossier/generate')) {
          return new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('{}', { status: 503 });
      };
    };

    await assert.rejects(
      () =>
        exportProvincialFarmDossierFromServer(sampleParams, {
          fetchImpl: makeErrorFetch(401, { error: 'Authentication required' }),
          getToken: async () => null,
          apiBaseUrl: 'http://127.0.0.1:3000',
        }),
      (err: unknown) =>
        err instanceof ProvincialFarmExportError &&
        err.status === 401
    );

    await assert.rejects(
      () =>
        exportProvincialFarmDossierFromServer(sampleParams, {
          fetchImpl: makeErrorFetch(402, {
            error: 'Monthly dossier export quota (5) has been exhausted.',
            code: 'QUOTA_EXHAUSTED',
            upgradeUrl: '/app/settings?tab=billing',
          }),
          getToken: async () => 'test-token',
          apiBaseUrl: 'http://127.0.0.1:3000',
        }),
      (err: unknown) =>
        err instanceof ProvincialFarmExportError &&
        err.status === 402 &&
        err.code === 'QUOTA_EXHAUSTED' &&
        err.upgradeUrl === '/app/settings?tab=billing'
    );
  });
});
