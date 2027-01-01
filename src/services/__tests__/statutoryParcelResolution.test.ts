/**
 * ============================================================
 * FILE: src/services/__tests__/statutoryParcelResolution.test.ts
 * PURPOSE:
 *   Unit and contract tests for `resolveParcelByErf`, live GeoJSON
 *   FeatureCollection parsing, EPSG:4326 centroid & Null-Island rejection,
 *   Tier-2 demo badging, Heritage API/Service parity, and dynamic `pdf-lib`
 *   statutory dossier PDF synthesis.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveParcelByErf,
  CADASTRE_PARCELS_STORE_PROVENANCE,
} from '../../source_connectors/cctOpenDataClient.ts';
import { HeritageService, handleHeritageRequest } from '../planning/HeritageService.ts';
import {
  ODP_SPLIT_3_HPOZ_URL,
  clearLiveHpozCache,
} from '../planning/hpozLiveAdapter.ts';
import {
  buildProxiedHpozUrl,
  fetchLiveHeritageScreening,
} from '../statutoryDossierClient.ts';
import { buildStatutorySummaryPdf } from '../dossierPdfService.ts';

describe('resolveParcelByErf & statutory pipeline contracts', () => {
  it('parses live ArcGIS GeoJSON FeatureCollection with EPSG:4326 centroid and null valuation', async () => {
    const liveFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 987654,
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.460, -33.980],
                [18.462, -33.980],
                [18.462, -33.982],
                [18.460, -33.982],
                [18.460, -33.980],
              ],
            ],
          },
          properties: {
            OBJECTID: 987654,
            SG26_CODE: 'C01600070005555500000',
            PRTY_NMBR: '55555',
            OFC_SBRB_NAME: 'CLAREMONT',
            ADR_NO: '12',
            STR_NAME: 'GROVE',
            LU_STR_NAME_TYPE: 'AVENUE',
            ZONING: 'Single Residential 1 (SR1)',
            Shape__Area: 812.4,
          },
        },
      ],
    };

    const resolved = await resolveParcelByErf('55555', {
      tier2Store: [],
      searchFn: async () => liveFeatureCollection,
    });

    assert.ok(resolved, 'Live parcel should resolve from FeatureCollection');
    assert.strictEqual(resolved.parcelId, 'cct-987654');
    assert.strictEqual(resolved.erfNumber, '55555');
    assert.strictEqual(resolved.suburb, 'CLAREMONT');
    assert.strictEqual(resolved.zoningCode, 'SR1');
    assert.strictEqual(resolved.extentM2, 812);
    assert.strictEqual(resolved.municipalValuationZar, null, 'Must never fabricate default R2.5M valuation for live parcels');
    assert.strictEqual(resolved.provenance, 'live-cadastre');
    assert.strictEqual(resolved.isDemoFixture, false);
    assert.ok(resolved.coordinates[0] > 18.45 && resolved.coordinates[0] < 18.47);
    assert.ok(resolved.coordinates[1] < -33.97 && resolved.coordinates[1] > -33.99);
  });

  it('rejects Null Island [0,0] and invalid geometries in live FeatureCollection', async () => {
    const nullIslandCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 1,
          geometry: { type: 'Point', coordinates: [0, 0] },
          properties: { OBJECTID: 1, PRTY_NMBR: '99999' },
        },
      ],
    };

    const resolved = await resolveParcelByErf('99999', {
      tier2Store: [],
      searchFn: async () => nullIslandCollection,
    });
    assert.strictEqual(resolved, null, 'Null Island [0,0] geometry must be rejected');
  });

  it('badges Tier-2 store hits with DEMO_FIXTURE_CADASTRE only in demo mode', async () => {
    const prevDemoMode = process.env.CAPEWISE_DEMO_MODE;
    try {
      delete process.env.CAPEWISE_DEMO_MODE;
      const prodResolved = await resolveParcelByErf('1029', {
        searchFn: async () => ({ type: 'FeatureCollection', features: [] }),
      });
      assert.strictEqual(prodResolved, null, 'Production mode must not fall back to CADASTRE_PARCELS_STORE');

      process.env.CAPEWISE_DEMO_MODE = 'true';
      const resolved = await resolveParcelByErf('1029', {
        searchFn: async () => ({ type: 'FeatureCollection', features: [] }),
      });
      assert.ok(resolved, 'Tier-2 fixture Erf 1029 should resolve in demo mode');
      assert.strictEqual(resolved.provenance, CADASTRE_PARCELS_STORE_PROVENANCE);
      assert.strictEqual(resolved.isDemoFixture, true);
      assert.strictEqual(resolved.erfNumber, '1029');
      assert.strictEqual(resolved.municipalValuationZar, 1450000);
    } finally {
      if (prevDemoMode === undefined) delete process.env.CAPEWISE_DEMO_MODE;
      else process.env.CAPEWISE_DEMO_MODE = prevDemoMode;
    }
  });

  it('aligns fetchLiveHeritageScreening with GET /api/planning/heritage/:parcelId and HeritageService.checkHeritageStatusLive', async () => {
    const bokaapCoords: [number, number] = [18.4135, -33.9210];

    // Invoke handleHeritageRequest directly to capture canonical API output
    let apiStatus = 0;
    let apiBody: any = null;
    await handleHeritageRequest(
      {
        params: { parcelId: 'cct-live-bo-kaap' },
        query: { lng: bokaapCoords[0], lat: bokaapCoords[1] },
        user: { uid: 'test-user' },
      },
      {
        status: (code: number) => {
          apiStatus = code;
          return {
            json: (data: any) => {
              apiBody = data;
            },
          };
        },
        json: (data: any) => {
          apiBody = data;
        },
      },
      { live: false }
    );

    assert.strictEqual(apiStatus, 200);
    assert.strictEqual(apiBody.assessment.verdict, 'INSIDE_MAPPED_HPOZ');

    // Verify client calls GET /api/planning/heritage/:parcelId and returns identical verdict & provenance
    const clientResult = await fetchLiveHeritageScreening(
      'cct-live-bo-kaap',
      bokaapCoords,
      undefined,
      {
        getToken: async () => 'mock-bearer',
        apiBaseUrl: 'http://localhost:3000',
        fetchImpl: async () =>
          new Response(JSON.stringify(apiBody), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      }
    );

    assert.strictEqual(clientResult.verdict, apiBody.assessment.verdict);
    assert.strictEqual(clientResult.datasetId, apiBody.assessment.datasetId);
    assert.strictEqual(clientResult.dataSource, apiBody.assessment.dataSource);

    // Verify unauthenticated guest also calls GET /api/planning/heritage/:parcelId WITHOUT Authorization header
    const guestRequests: Array<{ url: string; headers: Record<string, string> }> = [];
    const liveApiBody = {
      ...apiBody,
      data: { ...apiBody.data, dataSource: 'cct-odp-split3-live' },
      assessment: { ...apiBody.assessment, dataSource: 'cct-odp-split3-live' },
    };
    const guestResult = await fetchLiveHeritageScreening(
      'cct-live-bo-kaap',
      bokaapCoords,
      { yearBuilt: 1954 },
      {
        getToken: async () => null,
        apiBaseUrl: 'http://localhost:3000',
        fetchImpl: async (input, init) => {
          guestRequests.push({
            url: String(input),
            headers: (init?.headers ?? {}) as Record<string, string>,
          });
          return new Response(JSON.stringify(liveApiBody), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      }
    );

    assert.strictEqual(guestRequests.length, 1, 'Guest should issue exactly one request to Express API');
    assert.ok(
      guestRequests[0].url.startsWith('http://localhost:3000/api/planning/heritage/cct-live-bo-kaap?'),
      `Guest should call Express heritage endpoint, got: ${guestRequests[0].url}`
    );
    assert.ok(guestRequests[0].url.includes('yearBuilt=1954'), 'Guest request should forward yearBuilt');
    assert.strictEqual(
      'Authorization' in guestRequests[0].headers,
      false,
      'Guest request must not send an Authorization header'
    );
    assert.strictEqual(guestResult.dataSource, 'cct-odp-split3-live');
    assert.strictEqual(guestResult.verdict, 'INSIDE_MAPPED_HPOZ');

    // Direct HeritageService check for outside-mapped parcel never claims "heritage-clear"
    const durbanville = await HeritageService.checkHeritageStatusLive(
      [18.65, -33.83],
      undefined,
      {
        fetchImpl: async () => {
          throw new Error('offline');
        },
      }
    );
    assert.strictEqual(durbanville.verdict, 'OUTSIDE_MAPPED_EXTENT');
    assert.ok(
      durbanville.provenanceNote.toLowerCase().includes('does not mean heritage-clear'),
      'Outside mapped HPOZ must explicitly note it is not heritage-clear'
    );
  });

  it('routes unauthenticated guest HPOZ fallback fetches through /api/proxy on the API origin and reuses 15-minute browser cache', async () => {
    clearLiveHpozCache();

    const liveHpozGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 101,
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.410, -33.924],
                [18.418, -33.924],
                [18.418, -33.918],
                [18.410, -33.918],
                [18.410, -33.924],
              ],
            ],
          },
          properties: {
            OBJECTID: 101,
            CNSR_AREA: 'Bo-Kaap HPOZ Live',
            GZT_NMBR: 'PG 8120',
            GZT_DATE: '2019-03-29',
            STTS: 'Promulgated',
            GRD: 'Grade 1',
            HPO: 'HPOZ',
            ML: 'National',
            STMT_SGNF: 'Historic Bo-Kaap precinct',
          },
        },
      ],
    };

    const proxyUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.includes('/api/planning/heritage/')) {
        return new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      proxyUrls.push(url);
      return new Response(JSON.stringify(liveHpozGeoJson), {
        status: 200,
        headers: { 'Content-Type': 'application/geo+json' },
      });
    };

    try {
      const apiOrigin = 'https://capewise-fd-dev-api.azurewebsites.net';
      const firstResult = await fetchLiveHeritageScreening(
        'erf-1423',
        [18.4135, -33.9210],
        undefined,
        {
          getToken: async () => null,
          apiBaseUrl: apiOrigin,
          fetchImpl: mockFetch,
        }
      );

      assert.strictEqual(firstResult.verdict, 'INSIDE_MAPPED_HPOZ');
      assert.strictEqual(firstResult.dataSource, 'cct-odp-split3-live');
      assert.strictEqual(firstResult.liveFallbackReason, null);
      assert.strictEqual(firstResult.zoneName, 'Bo-Kaap HPOZ Live');
      assert.strictEqual(proxyUrls.length, 1, 'Expected exactly one proxied upstream fetch');

      const parsedProxyReq = new URL(proxyUrls[0]);
      assert.strictEqual(parsedProxyReq.origin, apiOrigin);
      assert.strictEqual(parsedProxyReq.pathname, '/api/proxy');
      const proxiedTarget = parsedProxyReq.searchParams.get('url');
      assert.ok(proxiedTarget, 'Expected ?url= query parameter on /api/proxy request');
      assert.strictEqual(
        new URL(proxiedTarget).origin + new URL(proxiedTarget).pathname,
        ODP_SPLIT_3_HPOZ_URL
      );

      // Subsequent screening within 15-minute TTL must reuse in-browser cache without re-fetching
      const secondResult = await fetchLiveHeritageScreening(
        'erf-5001',
        [18.6480, -33.8340],
        { yearBuilt: 2018 },
        {
          getToken: async () => null,
          apiBaseUrl: apiOrigin,
          fetchImpl: mockFetch,
        }
      );

      assert.strictEqual(secondResult.verdict, 'OUTSIDE_MAPPED_EXTENT');
      assert.strictEqual(secondResult.dataSource, 'cct-odp-split3-live');
      assert.strictEqual(secondResult.liveFallbackReason, null);
      assert.strictEqual(
        proxyUrls.length,
        1,
        'Second guest fallback screening within 15 minutes must reuse in-browser HPOZ cache'
      );

      // Helper contract check
      const built = buildProxiedHpozUrl(`${ODP_SPLIT_3_HPOZ_URL}?f=geojson`, apiOrigin);
      assert.strictEqual(
        built,
        `${apiOrigin}/api/proxy?url=${encodeURIComponent(`${ODP_SPLIT_3_HPOZ_URL}?f=geojson`)}`
      );
    } finally {
      clearLiveHpozCache();
    }
  });

  it('builds a valid vector PDF summary with provenance and statutory disclaimer', async () => {
    const bytes = await buildStatutorySummaryPdf({
      dossierType: 'rezoning',
      title: 'Rezoning Application Summary',
      erfNumber: '55555',
      parcelId: 'cct-987654',
      suburb: 'Claremont',
      projectId: 'proj-1',
      dossierId: 'sd-001',
      version: 2,
      coordinates: [18.461, -33.981],
      provenance: {
        parcelSource: 'live-cadastre',
        heritageSource: null,
        datasetId: 'cct-property-featureserver',
        retrievedAt: '2026-12-25T10:00:00.000Z',
      },
      sections: [
        {
          heading: 'Proposed Rights',
          rows: [
            { label: 'Current Zoning', value: 'SR1' },
            { label: 'Proposed Zoning', value: 'GR2' },
          ],
        },
      ],
      narrative: 'Advisory planning motivation draft.',
      disclaimer: 'STATUTORY ADVISORY: Non-authoritative pre-screening summary.',
    });

    assert.ok(bytes instanceof Uint8Array);
    assert.ok(bytes.byteLength > 1000, 'PDF bytes should be non-trivial');
    const header = Buffer.from(bytes.slice(0, 5)).toString('ascii');
    assert.strictEqual(header, '%PDF-');
  });
});
