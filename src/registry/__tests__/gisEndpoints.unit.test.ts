/**
 * ============================================================
 * FILE: src/registry/__tests__/gisEndpoints.unit.test.ts
 * PURPOSE:
 *   Static and runtime unit tests verifying that CoCT and WCG GIS endpoints
 *   are centralized in src/registry/gisEndpoints.ts with zero retired
 *   /arcgis/Hosted/ or /server/ URLs, that WesternCapeProvider.checkHealth()
 *   probes WCG /server2/, and that all 6 STORY_CHAPTERS resolve to verified
 *   spatial datasets in CURATED_OPEN_DATASETS.
 *
 * RESPONSIBILITIES:
 *   - Verify openDataCatalogService.ts, WesternCapeProvider.ts,
 *     OdpAmenitySources.ts, and mapLayerRegistry.ts import from gisEndpoints
 *     and contain no duplicate hardcoded CoCT ODP_SPLIT_* or WCG URLs
 *   - Verify CURATED_OPEN_DATASETS tabular classifications and migrated paths
 *   - Verify all 6 STORY_CHAPTERS resolve to spatial curated datasets
 *   - Verify WesternCapeProvider.checkHealth() probes WCG_SERVICES.healthProbeUrl
 *
 * ARCHITECTURE ROLE:
 *   Offline CI-safe unit test discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/registry/gisEndpoints
 *   - @/services/openDataCatalogService
 *   - @/services/geospatialProviders/WesternCapeProvider
 *   - @/components/landing/SpatialStorySection
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite for centralized GIS endpoints and
 *     landing story deep-link contracts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  COCT_AGOL_LAYERS,
  COCT_AGSEXT_THEME_BASE,
  COCT_HUB_ITEM_IDS,
  COCT_ODP_LAYERS,
  resetResolvedHubUrlCache,
  resolveCoctHubServiceUrl,
  WCG_SERVER2_BASE,
  WCG_SERVICES,
} from '@/registry/gisEndpoints';
import {
  CURATED_OPEN_DATASETS,
  getOpenDatasetById,
} from '@/services/openDataCatalogService';
import { WesternCapeProvider } from '@/services/geospatialProviders/WesternCapeProvider';
import { STORY_CHAPTERS } from '@/components/landing/SpatialStorySection';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

describe('GIS endpoint centralization contract', () => {
  const CONSUMER_FILES = [
    'src/services/openDataCatalogService.ts',
    'src/services/geospatialProviders/WesternCapeProvider.ts',
    'src/sources/OdpAmenitySources.ts',
    'src/registry/mapLayerRegistry.ts',
  ];

  for (const relPath of CONSUMER_FILES) {
    it(`${relPath} imports from gisEndpoints and has zero duplicate or retired GIS URLs`, () => {
      const raw = readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
      const code = stripComments(raw);

      assert.match(
        code,
        /from ['"](@\/registry\/gisEndpoints|\.\.\/registry\/gisEndpoints|\.\/gisEndpoints)['"]/,
        `${relPath} must import canonical endpoints from gisEndpoints`,
      );

      assert.equal(
        /esapqa\.capetown\.gov\.za\/arcgis\/rest\/services\/Hosted/i.test(code),
        false,
        `${relPath} must not contain retired /arcgis/rest/services/Hosted/ URLs`,
      );

      assert.equal(
        /gis\.westerncape\.gov\.za\/server\//i.test(code),
        false,
        `${relPath} must not contain retired gis.westerncape.gov.za/server/ URLs`,
      );

      assert.equal(
        /https?:\/\/esapqa\.capetown\.gov\.za/i.test(code),
        false,
        `${relPath} must not hardcode esapqa.capetown.gov.za URLs directly`,
      );

      assert.equal(
        /https?:\/\/gis\.westerncape\.gov\.za/i.test(code),
        false,
        `${relPath} must not hardcode gis.westerncape.gov.za URLs directly`,
      );

      assert.equal(
        /https?:\/\/services6\.arcgis\.com/i.test(code),
        false,
        `${relPath} must not hardcode services6.arcgis.com URLs directly`,
      );
    });
  }

  it('CURATED_OPEN_DATASETS fixes migrated CoCT /agsext/, WCG /server2/, and tabular classifications', () => {
    assert.equal(CURATED_OPEN_DATASETS.length, 16);

    const parking = getOpenDatasetById('cct-parking-zones');
    assert.ok(parking);
    assert.equal(parking.serviceUrl, COCT_ODP_LAYERS.parkingPt1.serviceUrl);
    assert.equal(parking.layerId, 6);
    assert.equal(parking.geometryType, 'polygon');

    const myciti = getOpenDatasetById('cct-myciti-stations');
    assert.ok(myciti);
    assert.ok(myciti.serviceUrl.startsWith(COCT_AGSEXT_THEME_BASE));
    assert.equal(myciti.layerId, 10);

    const wcg = getOpenDatasetById('wcg-provincial-cadastre');
    assert.ok(wcg);
    assert.ok(wcg.serviceUrl.startsWith(WCG_SERVER2_BASE));
    assert.equal(wcg.layerId, 2);

    const expectedTables = [
      'cct-valuations-2022-2025',
      'cct-building-plans',
      'cct-service-requests',
      'cct-suburb-water-billing',
      'cct-air-quality-pm10',
      'cct-property-disposals',
    ];
    for (const id of expectedTables) {
      const ds = getOpenDatasetById(id);
      assert.ok(ds, `Missing dataset ${id}`);
      assert.equal(ds.geometryType, 'table', `${id} must be classified as geometryType 'table'`);
    }
  });

  it('all 6 STORY_CHAPTERS resolve to verified spatial datasets in CURATED_OPEN_DATASETS', () => {
    assert.equal(STORY_CHAPTERS.length, 6);
    for (const chapter of STORY_CHAPTERS) {
      const ds = getOpenDatasetById(chapter.datasetId);
      assert.ok(ds, `Story chapter "${chapter.id}" references unknown datasetId "${chapter.datasetId}"`);
      assert.notEqual(
        ds.geometryType,
        'table',
        `Story chapter "${chapter.id}" must reference a spatial dataset, not tabular "${chapter.datasetId}"`,
      );
    }
  });

  it('WesternCapeProvider.checkHealth() probes WCG /server2/ via /api/proxy and reports ready on HTTP 200', async () => {
    const prevFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify({ folders: ['SpatialDataWarehouse'], services: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const provider = new WesternCapeProvider();
      const health = await provider.checkHealth();
      assert.equal(health.status, 'ready');
      assert.equal(requestedUrls.length, 1);
      assert.equal(
        requestedUrls[0],
        `/api/proxy?url=${encodeURIComponent(WCG_SERVICES.healthProbeUrl)}`,
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});

describe('resolveCoctHubServiceUrl caching and null short-circuiting', () => {
  const FALLBACK_URL = COCT_AGOL_LAYERS.serviceRequests.serviceUrl;

  it('short-circuits immediately to staticFallbackUrl when itemId is null', async () => {
    resetResolvedHubUrlCache();
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    };

    const resolved = await resolveCoctHubServiceUrl(
      'serviceRequests',
      FALLBACK_URL,
      mockFetch,
      1_700_000_000_000,
      { ...COCT_HUB_ITEM_IDS, serviceRequests: null },
    );

    assert.equal(resolved, FALLBACK_URL);
    assert.equal(fetchCalls, 0);
    resetResolvedHubUrlCache();
  });

  it('caches positive services6.arcgis.com URL resolutions for 6 hours and re-fetches on expiry', async () => {
    resetResolvedHubUrlCache();
    let fetchCalls = 0;
    const resolvedServiceUrl =
      'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/schema_jan2023_iso/FeatureServer';
    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ url: `${resolvedServiceUrl}/` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const t0 = 1_700_000_000_000;
    const first = await resolveCoctHubServiceUrl('serviceRequests', FALLBACK_URL, mockFetch, t0);
    const second = await resolveCoctHubServiceUrl(
      'serviceRequests',
      FALLBACK_URL,
      mockFetch,
      t0 + 5 * 3600 * 1000,
    );
    const afterExpiry = await resolveCoctHubServiceUrl(
      'serviceRequests',
      FALLBACK_URL,
      mockFetch,
      t0 + 6 * 3600 * 1000 + 1,
    );

    assert.equal(first, resolvedServiceUrl);
    assert.equal(second, resolvedServiceUrl);
    assert.equal(afterExpiry, resolvedServiceUrl);
    assert.equal(fetchCalls, 2);
    resetResolvedHubUrlCache();
  });

  it('caches fallback URL for 15 minutes on HTTP 200 CONT_0001 error and re-fetches after negative TTL expiry', async () => {
    resetResolvedHubUrlCache();
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          error: {
            code: 400,
            messageCode: 'CONT_0001',
            message: 'Item does not exist or is inaccessible.',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const t0 = 1_700_000_000_000;
    const first = await resolveCoctHubServiceUrl('valuations2022_2025', FALLBACK_URL, mockFetch, t0);
    const withinNegativeTtl = await resolveCoctHubServiceUrl(
      'valuations2022_2025',
      FALLBACK_URL,
      mockFetch,
      t0 + 14 * 60 * 1000,
    );
    assert.equal(first, FALLBACK_URL);
    assert.equal(withinNegativeTtl, FALLBACK_URL);
    assert.equal(fetchCalls, 1);

    const afterNegativeExpiry = await resolveCoctHubServiceUrl(
      'valuations2022_2025',
      FALLBACK_URL,
      mockFetch,
      t0 + 15 * 60 * 1000 + 1,
    );
    assert.equal(afterNegativeExpiry, FALLBACK_URL);
    assert.equal(fetchCalls, 2);
    resetResolvedHubUrlCache();
  });
});
