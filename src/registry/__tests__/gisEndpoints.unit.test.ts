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
  COCT_AGSEXT_FAILOVER_BASE,
  COCT_AGSEXT_THEME_BASE,
  COCT_ODP_LAYERS,
  fetchWithCoctFailover,
  getActiveCoctThemeBase,
  resetCoctFailoverState,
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

describe('fetchWithCoctFailover per-attempt timeout & abort semantics', () => {
  it('trips 5-minute circuit breaker and retries citymaps mirror when esapqa hangs past per-attempt timeout', async () => {
    resetCoctFailoverState();
    const calledUrls: string[] = [];
    const signals: Array<AbortSignal | null | undefined> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      signals.push(init?.signal);

      if (url.startsWith(COCT_AGSEXT_THEME_BASE)) {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              const err = new Error('The operation was aborted.');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true },
          );
        });
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    try {
      const t0 = 1_700_000_000_000;
      const res = await fetchWithCoctFailover(
        `${COCT_AGSEXT_THEME_BASE}/ODP_SPLIT_5/FeatureServer/7/query`,
        undefined,
        mockFetch,
        t0,
        30,
      );

      assert.equal(res.status, 200);
      assert.equal(calledUrls.length, 2);
      assert.ok(calledUrls[0].startsWith(COCT_AGSEXT_THEME_BASE));
      assert.ok(calledUrls[1].startsWith(COCT_AGSEXT_FAILOVER_BASE));
      assert.notEqual(signals[0], signals[1], 'mirror attempt must receive a fresh AbortSignal');
      assert.equal(signals[0]?.aborted, true);
      assert.equal(signals[1]?.aborted, false);
      assert.equal(getActiveCoctThemeBase(t0 + 60_000), COCT_AGSEXT_FAILOVER_BASE);
      assert.equal(getActiveCoctThemeBase(t0 + 5 * 60_000 + 1), COCT_AGSEXT_THEME_BASE);
    } finally {
      resetCoctFailoverState();
    }
  });

  it('aborts immediately on external init.signal without tripping breaker or contacting mirror', async () => {
    resetCoctFailoverState();
    const calledUrls: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      calledUrls.push(String(input));
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            const err = new Error('Caller cancelled');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });
    };

    try {
      const t0 = 1_700_000_000_000;

      // Case 1: pre-aborted signal
      const preAborted = new AbortController();
      preAborted.abort();
      await assert.rejects(
        () =>
          fetchWithCoctFailover(
            `${COCT_AGSEXT_THEME_BASE}/ODP_SPLIT_5/FeatureServer/7/query`,
            { signal: preAborted.signal },
            mockFetch,
            t0,
            200,
          ),
        (err: unknown) => err instanceof Error && err.name === 'AbortError',
      );
      assert.equal(calledUrls.length, 0);
      assert.equal(getActiveCoctThemeBase(t0 + 1_000), COCT_AGSEXT_THEME_BASE);

      // Case 2: mid-flight external abort
      const midFlight = new AbortController();
      setTimeout(() => midFlight.abort(), 15);
      await assert.rejects(
        () =>
          fetchWithCoctFailover(
            `${COCT_AGSEXT_THEME_BASE}/ODP_SPLIT_5/FeatureServer/7/query`,
            { signal: midFlight.signal },
            mockFetch,
            t0,
            500,
          ),
        (err: unknown) => err instanceof Error && err.name === 'AbortError',
      );
      assert.equal(calledUrls.length, 1);
      assert.ok(calledUrls[0].startsWith(COCT_AGSEXT_THEME_BASE));
      assert.equal(getActiveCoctThemeBase(t0 + 1_000), COCT_AGSEXT_THEME_BASE);
    } finally {
      resetCoctFailoverState();
    }
  });

  it('gives the mirror a full per-attempt timeout budget when primary returns HTTP 503 after most of its budget', async () => {
    resetCoctFailoverState();
    const calledUrls: string[] = [];
    const signals: Array<AbortSignal | null | undefined> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      signals.push(init?.signal);

      if (url.startsWith(COCT_AGSEXT_THEME_BASE)) {
        // Consume 50ms of the 70ms primary budget before returning 503.
        await new Promise((resolve) => setTimeout(resolve, 50));
        return new Response('Service Unavailable', { status: 503 });
      }

      // Mirror takes 45ms; would exceed a shared 70ms timer (50+45=95ms)
      // but succeeds comfortably under a fresh 70ms per-attempt budget.
      return await new Promise<Response>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(doneTimer);
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        };
        const doneTimer = setTimeout(() => {
          init?.signal?.removeEventListener('abort', onAbort);
          resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        }, 45);
        init?.signal?.addEventListener('abort', onAbort, { once: true });
      });
    };

    try {
      const t0 = 1_700_000_000_000;
      const res = await fetchWithCoctFailover(
        `${COCT_AGSEXT_THEME_BASE}/ODP_SPLIT_5/FeatureServer/7/query`,
        undefined,
        mockFetch,
        t0,
        70,
      );

      assert.equal(res.status, 200);
      assert.equal(calledUrls.length, 2);
      assert.ok(calledUrls[0].startsWith(COCT_AGSEXT_THEME_BASE));
      assert.ok(calledUrls[1].startsWith(COCT_AGSEXT_FAILOVER_BASE));
      assert.notEqual(signals[0], signals[1]);
      assert.equal(signals[1]?.aborted, false);
      assert.equal(getActiveCoctThemeBase(t0 + 60_000), COCT_AGSEXT_FAILOVER_BASE);
    } finally {
      resetCoctFailoverState();
    }
  });
});
