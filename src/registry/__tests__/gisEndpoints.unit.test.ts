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
 *   - 2026-12-31: Added offline unit tests for live CoCT AGOL catalog discovery
 *     (24-hour positive caching, 5-minute negative caching, single-flight coalescing,
 *     multi-match tie-breaking, URL validation, and structured fallback warnings).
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
  COCT_AGOL_ORG_BASE,
  COCT_AGOL_SERVICES,
  COCT_AGOL_SERVICES_CATALOG_URL,
  COCT_AGSEXT_FAILOVER_BASE,
  COCT_AGSEXT_THEME_BASE,
  COCT_CATALOG_NEGATIVE_TTL_MS,
  COCT_CATALOG_POSITIVE_TTL_MS,
  COCT_HUB_ITEM_IDS,
  COCT_ODP_LAYERS,
  WCG_MIRROR_FALLBACK_BY_PRIMARY_URL,
  WCG_SERVER2_BASE,
  WCG_SERVICES,
  fetchWithCoctFailover,
  getActiveCoctThemeBase,
  resetCoctCatalogCache,
  resetCoctFailoverState,
  resetResolvedHubUrlCache,
  resolveCoctHubServiceUrl,
  selectCoctCatalogServices,
  type CoctCatalogDatasetKey,
  type CoctCatalogServiceEntry,
} from '@/registry/gisEndpoints';
import { CCT_OPEN_DATA_CONFIG } from '@/config/cctOpenDataConfig';
import {
  CURATED_OPEN_DATASETS,
  getOpenDatasetById,
} from '@/services/openDataCatalogService';
import { WesternCapeProvider } from '@/services/geospatialProviders/WesternCapeProvider';
import { STORY_CHAPTERS } from '@/components/landing/SpatialStorySection';
import { MAP_LAYERS, getVectorLayerConfig } from '@/registry/mapLayerRegistry';
import { WcgpAdminBoundariesSource, WcgpZoningSource } from '@/sources/WcgpSources';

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
    'src/sources/WcgpSources.ts',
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

  it('WcgpSources uses centralized WCG_SERVICES URLs and verified live layer IDs', () => {
    const adminTiles = (WcgpAdminBoundariesSource.mapLibreSource as { tiles?: string[] }).tiles ?? [];
    assert.equal(adminTiles.length, 1);
    assert.ok(adminTiles[0].startsWith(`${WCG_SERVICES.adminBoundariesMapServer}/export?`));
    assert.ok(adminTiles[0].includes('layers=show:16,18'));
    assert.equal(adminTiles[0].includes('show:13,17'), false);

    const zoningTiles = (WcgpZoningSource.mapLibreSource as { tiles?: string[] }).tiles ?? [];
    assert.equal(zoningTiles.length, 1);
    assert.ok(
      zoningTiles[0].startsWith(
        `${WCG_SERVICES.provincialSpatialDevelopmentFrameworksMapServer}/export?`,
      ),
    );
    assert.equal(zoningTiles[0].includes('show:0'), false);
    assert.equal(WcgpZoningSource.status, 'offline');
  });

  it('registers electricity_substations as Polygon with preserved ID and aliases', () => {
    const elec = MAP_LAYERS.find((layer) => layer.id === 'electricity_substations');
    assert.ok(elec, 'Expected electricity_substations in MAP_LAYERS');
    assert.equal(elec.geometryType, 'Polygon');
    assert.equal(elec.url, COCT_ODP_LAYERS.electricityDistributionDistricts.url);
    assert.deepEqual(elec.aliases, ['electricity_generation', 'substations', 'power_lines']);
    assert.equal(COCT_ODP_LAYERS.electricityTransmissionCapacity.layerId, 36);
    assert.equal(COCT_ODP_LAYERS.electricityDistributionCapacity.layerId, 37);
  });

  it('registers Hub item IDs and static services6.arcgis.com billing endpoints for electricity and water', () => {
    assert.match(COCT_HUB_ITEM_IDS.suburbElectricityBilling, /^[a-f0-9]{32}$/);
    assert.match(COCT_HUB_ITEM_IDS.suburbWaterBilling, /^[a-f0-9]{32}$/);
    assert.ok(
      COCT_AGOL_SERVICES.suburbElectricityBilling.includes(
        'Suburb_Level_Electricity_Billing_2021_to_March_2026/FeatureServer',
      ),
    );
    assert.ok(
      COCT_AGOL_SERVICES.suburbWaterBilling.includes(
        'Suburb_Level_Water_Billing_2021_to_March_2026/FeatureServer',
      ),
    );
    assert.equal(
      CCT_OPEN_DATA_CONFIG.suburbElectricityBillingEndpoint,
      COCT_AGOL_LAYERS.suburbElectricityBilling.url,
    );
    assert.equal(
      CCT_OPEN_DATA_CONFIG.suburbWaterBillingEndpoint,
      COCT_AGOL_LAYERS.suburbWaterBilling.url,
    );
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

function buildMock54ServiceCatalog(): CoctCatalogServiceEntry[] {
  const realNames = [
    '2023_Cape_Town_Emissions_Summary',
    '2024_Household_Survey',
    'Air_Quality___Nitrogen_Dioxide(NO2)_2022_to_2024',
    'Air_Quality___Ozone(O3)_2022_to_2024',
    'Air_Quality___Particulate_Matter(PM10)_2022_to_2024',
    'Air_Quality___Sulphur_Dioxide(SO2)_2022_to_2024',
    'Building_Plan_Approvals_2014_to_2025',
    'Cape_Town_Industrial_Survey_2016',
    'Circulation_Statistics_Feb_to_May_2026',
    'City_Of_Cape_Town_Prepaid_Electricity_Sites',
    'Crash_Data_Statistics_2019_to_2024',
    'Dam_Levels_from_2000',
    'Fire_Incidence_2009_to_2016',
    'FireIncidence_Combined',
    'GLM_2m',
    'Inland_water_quality_2017_to_2022',
    'Library_Membership_1June26',
    'LoadShed_gdb',
    'Loadshedding_Extended_Status',
    'Main_Station_Load_on_Busbar_with_Spare_Breaker',
    'Main_Substations_Load_Profiles',
    'Municipal_Arrears_2024_to_2025_for_Subcouncils',
    'Municipal_Arrears_Suburbs_and_Service_Type_2025_to_Mar2026',
    'Open_Data_System_Energy',
    'Prepaid_Electricity_by_Suburbs_and_Tariffs_January_2024_to_February_2026',
    'Prepaid_Electricity_Vendors_(3rd_party)',
    'Property',
    'Property_Disposals_Jan_2025_to_June_2026',
    'Rainfall_from_2000',
    'Recycler_Collection_Areas_Cape_Town_',
    'Recycler_Services_by_Location_Cape_Town_',
    'Requests_for_Quotations_Awarded_2020_to_April_2026',
    'schema_jan2023_iso',
    'service_requests_2023_01_02_spatial',
    'Service_Requests_2023_until_20_May_2026',
    'Service_Requests_Oct24',
    'SmartCape_2026',
    'SmartCape_from_2026',
    'Street_People_Survey_2015',
    'Suburb_Level_Electricity_Billing_2021_to_March_2026',
    'Suburb_Level_Water_Billing_2021_to_March_2026',
    'survey123_ee0e9a9999164512845cd72d5a7cb7ef_form',
    'Switching_Substation_Load_Profile',
    'Tender_Awards_2021_to_2026',
    'Tree_Canopies',
    'Valuation_Suburb_2018_and_2022',
    'Valuation_suburbs_2012_and_2015',
    'Valuations_Suburbs_for_2022_and_2025',
    'Waste_Recyclers',
    'Wetlands',
    'Wetlands_Drummond',
    'Zoning',
    'Minibus_taxi_fares_surveyed_between_2023_2025_Rev2_06112026',
    'Population_Estimates_2026_(Suburb_Level)',
  ];
  return realNames.map((name) => ({
    name,
    type: 'FeatureServer',
    // Mirror live ArcGIS REST catalog casing (/ArcGIS/rest/services/)
    url: `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/ArcGIS/rest/services/${name}/FeatureServer`,
  }));
}

describe('CoCT AGOL live catalog discovery (resolveCoctHubServiceUrl)', () => {
  it('resolves all 6 dataset keys from a mocked 54-service catalog with 1 fetch and 24-hour positive caching', async () => {
    resetCoctCatalogCache();
    const catalogServices = buildMock54ServiceCatalog();
    assert.equal(catalogServices.length, 54);

    let fetchCount = 0;
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: string | URL | Request) => {
      fetchCount += 1;
      requestedUrls.push(String(input));
      return new Response(JSON.stringify({ services: catalogServices }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const baseNow = 1_700_000_000_000;
    const keys: CoctCatalogDatasetKey[] = [
      'serviceRequests',
      'suburbElectricityBilling',
      'suburbWaterBilling',
      'valuations2022_2025',
      'buildingPlans',
      'propertyDisposals',
    ];

    for (const key of keys) {
      const resolved = await resolveCoctHubServiceUrl(
        key,
        'https://fallback.invalid/FeatureServer',
        mockFetch,
        baseNow,
      );
      assert.equal(resolved, COCT_AGOL_SERVICES[key]);
      assert.ok(resolved.startsWith(`${COCT_AGOL_ORG_BASE}/`));
      assert.ok(resolved.endsWith('/FeatureServer'));
    }

    assert.equal(fetchCount, 1);
    assert.equal(requestedUrls[0], COCT_AGOL_SERVICES_CATALOG_URL);

    // Still cached just before 24 hours
    const stillCached = await resolveCoctHubServiceUrl(
      'serviceRequests',
      'https://fallback.invalid/FeatureServer',
      mockFetch,
      baseNow + COCT_CATALOG_POSITIVE_TTL_MS - 1_000,
    );
    assert.equal(stillCached, COCT_AGOL_SERVICES.serviceRequests);
    assert.equal(fetchCount, 1);

    // Refetches after 24-hour expiry
    const afterExpiry = await resolveCoctHubServiceUrl(
      'serviceRequests',
      'https://fallback.invalid/FeatureServer',
      mockFetch,
      baseNow + COCT_CATALOG_POSITIVE_TTL_MS + 1,
    );
    assert.equal(afterExpiry, COCT_AGOL_SERVICES.serviceRequests);
    assert.equal(fetchCount, 2);
  });

  it('caches upstream errors negatively for 5 minutes across 3 sequential + 3 concurrent calls with 1 fetch total', async () => {
    resetCoctCatalogCache();
    let fetchCount = 0;
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    const failingFetch = (async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ error: { code: 503, message: 'Service Unavailable' } }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const baseNow = 1_700_100_000_000;
    const fallbackUrl = COCT_AGOL_SERVICES.serviceRequests;

    try {
      // 3 sequential calls
      for (let i = 0; i < 3; i += 1) {
        const url = await resolveCoctHubServiceUrl(
          'serviceRequests',
          fallbackUrl,
          failingFetch,
          baseNow + i * 1_000,
        );
        assert.equal(url, fallbackUrl);
      }

      // 3 concurrent calls
      const concurrent = await Promise.all([
        resolveCoctHubServiceUrl('serviceRequests', fallbackUrl, failingFetch, baseNow + 10_000),
        resolveCoctHubServiceUrl('valuations2022_2025', COCT_AGOL_SERVICES.valuations2022_2025, failingFetch, baseNow + 10_000),
        resolveCoctHubServiceUrl('buildingPlans', COCT_AGOL_SERVICES.buildingPlans, failingFetch, baseNow + 10_000),
      ]);
      assert.deepEqual(concurrent, [
        fallbackUrl,
        COCT_AGOL_SERVICES.valuations2022_2025,
        COCT_AGOL_SERVICES.buildingPlans,
      ]);

      assert.equal(fetchCount, 1);
      assert.equal(warnings.length, 1);
      const parsedWarn = JSON.parse(warnings[0]) as { event: string; reason: string };
      assert.equal(parsedWarn.event, 'coct_agol_catalog_fetch_failed');
      assert.equal(parsedWarn.reason, 'http_503');

      // After 5-minute negative cache expiry, retries upstream
      await resolveCoctHubServiceUrl(
        'serviceRequests',
        fallbackUrl,
        failingFetch,
        baseNow + COCT_CATALOG_NEGATIVE_TTL_MS + 1,
      );
      assert.equal(fetchCount, 2);
    } finally {
      console.warn = origWarn;
    }
  });

  it('coalesces concurrent Promise.all calls on a cold cache into 1 upstream fetch', async () => {
    resetCoctCatalogCache();
    let fetchCount = 0;
    let releaseFetch: (() => void) | null = null;
    const gate = new Promise<void>((resolveGate) => {
      releaseFetch = resolveGate;
    });

    const deferredFetch = (async () => {
      fetchCount += 1;
      await gate;
      return new Response(JSON.stringify({ services: buildMock54ServiceCatalog() }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const baseNow = 1_700_200_000_000;
    const pending = Promise.all([
      resolveCoctHubServiceUrl('serviceRequests', COCT_AGOL_SERVICES.serviceRequests, deferredFetch, baseNow),
      resolveCoctHubServiceUrl('valuations2022_2025', COCT_AGOL_SERVICES.valuations2022_2025, deferredFetch, baseNow),
      resolveCoctHubServiceUrl('suburbWaterBilling', COCT_AGOL_SERVICES.suburbWaterBilling, deferredFetch, baseNow),
    ]);

    assert.equal(fetchCount, 1);
    releaseFetch?.();
    const results = await pending;
    assert.deepEqual(results, [
      COCT_AGOL_SERVICES.serviceRequests,
      COCT_AGOL_SERVICES.valuations2022_2025,
      COCT_AGOL_SERVICES.suburbWaterBilling,
    ]);
    assert.equal(fetchCount, 1);
  });

  it('negatively caches empty-match outcomes for 5 minutes and emits structured warning', async () => {
    resetCoctCatalogCache();
    let fetchCount = 0;
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    const partialFetch = (async () => {
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          services: [
            {
              name: 'Service_Requests_2023_until_20_May_2026',
              type: 'FeatureServer',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const baseNow = 1_700_300_000_000;
    try {
      const fallback = COCT_AGOL_SERVICES.buildingPlans;
      const first = await resolveCoctHubServiceUrl('buildingPlans', fallback, partialFetch, baseNow);
      assert.equal(first, fallback);
      assert.equal(fetchCount, 1);
      assert.equal(warnings.length, 1);
      const parsedWarn = JSON.parse(warnings[0]) as { event: string; key: string };
      assert.equal(parsedWarn.event, 'coct_agol_catalog_key_fallback');
      assert.equal(parsedWarn.key, 'buildingPlans');

      // Within 5 minutes: served from negative empty-match cache without refetching
      const second = await resolveCoctHubServiceUrl(
        'buildingPlans',
        fallback,
        partialFetch,
        baseNow + COCT_CATALOG_NEGATIVE_TTL_MS - 1_000,
      );
      assert.equal(second, fallback);
      assert.equal(fetchCount, 1);

      // Past 5 minutes: retries catalog for the unmatched key
      await resolveCoctHubServiceUrl(
        'buildingPlans',
        fallback,
        partialFetch,
        baseNow + COCT_CATALOG_NEGATIVE_TTL_MS + 1,
      );
      assert.equal(fetchCount, 2);
    } finally {
      console.warn = origWarn;
    }
  });

  it('deterministically selects canonical date-range services over spatial or older variants regardless of order', () => {
    const unordered: CoctCatalogServiceEntry[] = [
      { name: 'Service_Requests_Oct24', type: 'FeatureServer' },
      { name: 'service_requests_2023_01_02_spatial', type: 'FeatureServer' },
      { name: 'Service_Requests_2023_until_20_May_2026', type: 'FeatureServer' },
      { name: 'Valuation_suburbs_2012_and_2015', type: 'FeatureServer' },
      { name: 'Valuation_Suburb_2018_and_2022', type: 'FeatureServer' },
      { name: 'Valuations_Suburbs_for_2022_and_2025', type: 'FeatureServer' },
    ];

    const selected = selectCoctCatalogServices(unordered);
    assert.equal(
      selected.get('serviceRequests')?.name,
      'Service_Requests_2023_until_20_May_2026',
    );
    assert.equal(
      selected.get('serviceRequests')?.url,
      COCT_AGOL_SERVICES.serviceRequests,
    );
    assert.equal(
      selected.get('valuations2022_2025')?.name,
      'Valuations_Suburbs_for_2022_and_2025',
    );

    // Newer republished date-range service wins deterministically
    const withNewer = selectCoctCatalogServices([
      ...unordered,
      { name: 'Service_Requests_2023_until_15_August_2026', type: 'FeatureServer' },
    ]);
    assert.equal(
      withNewer.get('serviceRequests')?.name,
      'Service_Requests_2023_until_15_August_2026',
    );
  });

  it('rejects non-FeatureServer entries and untrusted or malformed URLs', () => {
    const invalidEntries: CoctCatalogServiceEntry[] = [
      {
        name: 'Service_Requests_2023_until_20_May_2026',
        type: 'MapServer',
        url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests_2023_until_20_May_2026/MapServer',
      },
      {
        name: 'Building_Plan_Approvals_2014_to_2025',
        type: 'FeatureServer',
        url: 'https://evil.example.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer',
      },
      {
        name: 'Property_Disposals_Jan_2025_to_June_2026',
        type: 'FeatureServer',
        url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property_Disposals_Jan_2025_to_June_2026/MapServer',
      },
      {
        name: 'Suburb_Level_Water_Billing_2021_to_March_2026',
        type: 'FeatureServer',
        url: 'https://services6.arcgis.com/OTHERORG/arcgis/rest/services/Suburb_Level_Water_Billing_2021_to_March_2026/FeatureServer',
      },
      {
        name: 'Valuations_Suburbs_for_2022_and_2025/../Other',
        type: 'FeatureServer',
      },
    ];

    const selected = selectCoctCatalogServices(invalidEntries);
    assert.equal(selected.size, 0);
  });

  it('negatively caches HTTP 200 ArcGIS json.error payloads and clears cache via resetResolvedHubUrlCache', async () => {
    resetResolvedHubUrlCache();
    let fetchCount = 0;
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    const errorPayloadFetch = (async () => {
      fetchCount += 1;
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
    }) as typeof fetch;

    const baseNow = 1_700_400_000_000;
    const fallback = COCT_AGOL_SERVICES.valuations2022_2025;

    try {
      const first = await resolveCoctHubServiceUrl('valuations2022_2025', fallback, errorPayloadFetch, baseNow);
      const cached = await resolveCoctHubServiceUrl(
        'valuations2022_2025',
        fallback,
        errorPayloadFetch,
        baseNow + COCT_CATALOG_NEGATIVE_TTL_MS - 1_000,
      );
      assert.equal(first, fallback);
      assert.equal(cached, fallback);
      assert.equal(fetchCount, 1);
      assert.equal(warnings.length, 1);
      const parsed = JSON.parse(warnings[0]) as { event: string; reason: string };
      assert.equal(parsed.event, 'coct_agol_catalog_fetch_failed');
      assert.equal(parsed.reason, 'arcgis_error_400');

      resetResolvedHubUrlCache();
      await resolveCoctHubServiceUrl('valuations2022_2025', fallback, errorPayloadFetch, baseNow);
      assert.equal(fetchCount, 2);
    } finally {
      console.warn = origWarn;
      resetResolvedHubUrlCache();
    }
  });

  it('retains all 5 canonical COCT_HUB_ITEM_IDS keys with 32-char hex item IDs', () => {
    const keys: CoctCatalogDatasetKey[] = [
      'serviceRequests',
      'suburbWaterBilling',
      'valuations2022_2025',
      'buildingPlans',
      'propertyDisposals',
    ];
    for (const key of keys) {
      const itemId = COCT_HUB_ITEM_IDS[key];
      assert.ok(typeof itemId === 'string' && /^[a-f0-9]{32}$/.test(itemId), `Expected 32-char hex ID for ${key}`);
    }
  });

  it('chains WCG SpatialDataWarehouse secondary mirrors without altering primary CoCT layer URLs', () => {
    const expectedPairs: Array<{ layerId: string; primary: string; mirror: string }> = [
      { layerId: 'schools', primary: COCT_ODP_LAYERS.schools.url, mirror: WCG_SERVICES.schools.url },
      { layerId: 'health_care', primary: COCT_ODP_LAYERS.health.url, mirror: WCG_SERVICES.healthFacilities.url },
      { layerId: 'libraries', primary: COCT_ODP_LAYERS.libraries.url, mirror: WCG_SERVICES.libraries.url },
      { layerId: 'sports_grounds', primary: COCT_ODP_LAYERS.sportsGrounds.url, mirror: WCG_SERVICES.sportsGroundsCapeTown.url },
      { layerId: 'taxi_routes', primary: COCT_ODP_LAYERS.taxiRoutes.url, mirror: WCG_SERVICES.taxiRoutes.url },
      { layerId: 'train_stations', primary: COCT_ODP_LAYERS.trainStations.url, mirror: WCG_SERVICES.trainStations.url },
      { layerId: 'odp_myciti_stops', primary: COCT_ODP_LAYERS.mycitiStops.url, mirror: WCG_SERVICES.mycitiStops.url },
    ];

    for (const { layerId, primary, mirror } of expectedPairs) {
      assert.ok(mirror.startsWith(`${WCG_SERVER2_BASE}/`), `Expected WCG mirror for ${layerId}`);
      assert.equal(WCG_MIRROR_FALLBACK_BY_PRIMARY_URL[primary], mirror);
      const cfg = getVectorLayerConfig(layerId);
      assert.ok(cfg, `Expected VectorLayerConfig for ${layerId}`);
      assert.equal(cfg.url, primary, `${layerId} must preserve canonical primary URL`);
      assert.equal(cfg.fallbackUrl, mirror, `${layerId} must attach WCG secondary mirror URL`);
    }

    // Coastal polyline layer must NOT be mapped as a fallback for inland flood-hazard polygons
    assert.equal(
      WCG_MIRROR_FALLBACK_BY_PRIMARY_URL[COCT_AGOL_LAYERS.floodLinesAndRiskAreas.url],
      undefined,
    );
  });
});
