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
  COCT_AGSEXT_THEME_BASE,
  COCT_ODP_LAYERS,
  WCG_SERVER2_BASE,
  WCG_SERVICES,
} from '@/registry/gisEndpoints';
import {
  CURATED_OPEN_DATASETS,
  getOpenDatasetById,
} from '@/services/openDataCatalogService';
import { WesternCapeProvider } from '@/services/geospatialProviders/WesternCapeProvider';
import { STORY_CHAPTERS } from '@/components/landing/SpatialStorySection';
import { MAP_LAYERS } from '@/registry/mapLayerRegistry';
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
    assert.equal(elec.url, COCT_ODP_LAYERS.electricitySubstations.url);
    assert.deepEqual(elec.aliases, ['electricity_generation', 'substations', 'power_lines']);
  });
});
