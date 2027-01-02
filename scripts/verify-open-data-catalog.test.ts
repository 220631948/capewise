/**
 * ============================================================
 * FILE: scripts/verify-open-data-catalog.test.ts
 * PURPOSE:
 *   Offline unit tests (mocked fetch) for scripts/verify-open-data-catalog.ts
 *   validating exact-case keyFields verification, WCG MapServer layers=show:...
 *   layer-ID verification, and COCT_ODP_LAYERS vs mapLayerRegistry.ts
 *   geometryType contract verification without live network calls.
 *
 * RESPONSIBILITIES:
 *   - Verify probeCuratedDataset() passes when all keyFields exist in meta.fields
 *     with exact case, and fails on missing fields or case-mismatched fields
 *   - Verify parseMapServerExportLayerIds() and probeWcgMapServerSource() parse
 *     layers=show:... IDs and fail live sources with nonexistent MapServer IDs
 *   - Verify probeOdpRegistryGeometries() matches live ArcGIS geometryType to
 *     mapLayerRegistry.ts entries and fails on geometry mismatches (e.g. Point
 *     registered against esriGeometryPolygon)
 *
 * ARCHITECTURE ROLE:
 *   Offline CI-safe unit test automatically discovered by npm run test:discover.
 *   Ensures verifier contract logic is covered on every PR without making live
 *   network requests to municipal/provincial servers.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./verify-open-data-catalog
 *   - ../src/types/openData
 *   - ../src/contracts/MapSourceContract
 *   - ../src/registry/mapLayerRegistry
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created offline unit tests for keyFields, WCG MapServer
 *     layer-ID, and COCT_ODP_LAYERS geometry verification contracts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  mapArcGisGeometryToRegistryType,
  normalizeCoctAgolServiceUrl,
  parseMapServerExportLayerIds,
  probeCoctHubItems,
  probeCuratedDataset,
  probeFailoverMirrors,
  probeOdpRegistryGeometries,
  probeWcgMapServerSource,
  runVerification,
} from './verify-open-data-catalog';
import {
  COCT_AGOL_SERVICES,
  COCT_AGOL_SERVICES_CATALOG_URL,
  COCT_AGSEXT_FAILOVER_BASE,
  COCT_HUB_ITEM_IDS,
  COCT_ODP_LAYERS,
  WCG_MIRROR_FALLBACK_BY_PRIMARY_URL,
  WCG_SERVICES,
} from '../src/registry/gisEndpoints';
import { CCT_CONNECTOR_FIELD_PROJECTIONS } from '../src/source_connectors/cctOpenDataClient';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { OpenDatasetItem } from '../src/types/openData';
import type { MapSourceContract } from '../src/contracts/MapSourceContract';
import type { CanonicalLayerDefinition } from '../src/registry/mapLayerRegistry';
import type { GisContractSnapshot } from './verify-open-data-catalog';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSampleDataset(overrides: Partial<OpenDatasetItem> = {}): OpenDatasetItem {
  return {
    id: 'test-parcels',
    title: 'Test Land Parcels',
    category: 'cadastre',
    description: 'Test dataset',
    serviceUrl: 'https://example.test/arcgis/rest/services/Test/FeatureServer',
    layerId: 0,
    geometryType: 'polygon',
    attribution: 'Test',
    updateCycle: 'Monthly',
    license: 'Open',
    color: '#0e98d9',
    recordCountEstimate: '100',
    featured: false,
    tags: ['test'],
    keyFields: ['STR_NAME', 'PRTY_NMBR'],
    sourcePortal: 'City of Cape Town ODP',
    ...overrides,
  };
}

describe('verify-open-data-catalog offline contracts', () => {
  describe('curated dataset keyFields exact-case validation', () => {
    it('passes when all declared keyFields exist in meta.fields with exact case', async () => {
      const ds = makeSampleDataset({ keyFields: ['STR_NAME', 'Shape__Area'] });
      const mockFetch = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('/query?')) {
          return jsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Polygon', coordinates: [[[18.4, -33.9], [18.5, -33.9], [18.5, -34.0], [18.4, -33.9]]] },
                properties: { STR_NAME: 'LONG', Shape__Area: 420 },
              },
            ],
          });
        }
        return jsonResponse({
          name: 'Land Parcels',
          type: 'Feature Layer',
          geometryType: 'esriGeometryPolygon',
          fields: [{ name: 'OBJECTID' }, { name: 'STR_NAME' }, { name: 'Shape__Area' }],
        });
      }) as typeof fetch;

      const result = await probeCuratedDataset(ds, 5000, mockFetch);
      assert.equal(result.passed, true);
      assert.deepEqual(result.missingKeyFields, []);
      assert.deepEqual(result.errors, []);
    });

    it('fails on missing keyFields and exact-case mismatches', async () => {
      const ds = makeSampleDataset({
        keyFields: ['STR_NAME', 'SHAPE_Area', 'NONEXISTENT_FIELD'],
      });
      const mockFetch = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('/query?')) {
          return jsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Polygon', coordinates: [[[18.4, -33.9], [18.5, -33.9], [18.5, -34.0], [18.4, -33.9]]] },
                properties: {},
              },
            ],
          });
        }
        return jsonResponse({
          name: 'Land Parcels',
          type: 'Feature Layer',
          geometryType: 'esriGeometryPolygon',
          fields: [{ name: 'STR_NAME' }, { name: 'Shape__Area' }],
        });
      }) as typeof fetch;

      const result = await probeCuratedDataset(ds, 5000, mockFetch);
      assert.equal(result.passed, false);
      assert.deepEqual(result.missingKeyFields, ['SHAPE_Area', 'NONEXISTENT_FIELD']);
      assert.ok(
        result.errors.some((e) => e.includes('SHAPE_Area') && e.includes('NONEXISTENT_FIELD')),
        `Expected error naming missing keyFields, got: ${result.errors.join('; ')}`,
      );
    });
  });

  describe('WCG MapServer layers=show:... validation', () => {
    it('parses MapServer root and requested layer IDs from export URLs', () => {
      const parsed = parseMapServerExportLayerIds(
        'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/AfriGIS_MainAdminBoundaries/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&layers=show:16,18&size=256,256&f=image',
      );
      assert.equal(
        parsed.mapServerUrl,
        'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/AfriGIS_MainAdminBoundaries/MapServer',
      );
      assert.deepEqual(parsed.layerIds, [16, 18]);
    });

    it('passes a live WCG MapServer source when all requested IDs exist upstream', async () => {
      const liveSource: MapSourceContract = {
        id: 'wcgp-admin-boundaries',
        label: 'Admin Boundaries',
        category: 'open-contextual',
        status: 'live',
        health: 'healthy',
        mapLibreSource: {
          type: 'raster',
          tiles: [
            'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/AfriGIS_MainAdminBoundaries/MapServer/export?bbox={bbox-epsg-3857}&layers=show:16,18&f=image',
          ],
          tileSize: 256,
        },
        mapLibreLayers: [],
        license: 'WCG',
        attribution: 'WCG',
        coverage: 'WC',
        isRenderable: true,
        isQueryable: true,
        userMessages: [],
      };

      const mockFetch = (async () =>
        jsonResponse({
          layers: [
            { id: 0, name: 'Main Towns' },
            { id: 8, name: 'Suburbs' },
            { id: 16, name: 'Magisterial Districts' },
            { id: 18, name: 'Provincial Boundary' },
          ],
        })) as typeof fetch;

      const result = await probeWcgMapServerSource(liveSource, 5000, mockFetch);
      assert.equal(result.passed, true);
      assert.deepEqual(result.requestedLayerIds, [16, 18]);
      assert.deepEqual(result.missingLayerIds, []);
    });

    it('fails a live WCG MapServer source when requested layer IDs do not exist upstream', async () => {
      const driftedSource: MapSourceContract = {
        id: 'wcgp-admin-boundaries',
        label: 'Admin Boundaries',
        category: 'open-contextual',
        status: 'live',
        health: 'healthy',
        mapLibreSource: {
          type: 'raster',
          tiles: [
            'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/AfriGIS_MainAdminBoundaries/MapServer/export?bbox={bbox-epsg-3857}&layers=show:13,17&f=image',
          ],
          tileSize: 256,
        },
        mapLibreLayers: [],
        license: 'WCG',
        attribution: 'WCG',
        coverage: 'WC',
        isRenderable: true,
        isQueryable: true,
        userMessages: [],
      };

      const mockFetch = (async () =>
        jsonResponse({
          layers: [
            { id: 0, name: 'Main Towns' },
            { id: 8, name: 'Suburbs' },
            { id: 16, name: 'Magisterial Districts' },
            { id: 18, name: 'Provincial Boundary' },
          ],
        })) as typeof fetch;

      const result = await probeWcgMapServerSource(driftedSource, 5000, mockFetch);
      assert.equal(result.passed, false);
      assert.deepEqual(result.missingLayerIds, [13, 17]);
      assert.ok(result.errors.some((e) => e.includes('13, 17')));
    });
  });

  describe('COCT_ODP_LAYERS vs mapLayerRegistry geometryType validation', () => {
    it('maps ArcGIS geometryType strings to mapLayerRegistry GeometryType values', () => {
      assert.equal(mapArcGisGeometryToRegistryType('esriGeometryPoint'), 'Point');
      assert.equal(mapArcGisGeometryToRegistryType('esriGeometryMultipoint'), 'Point');
      assert.equal(mapArcGisGeometryToRegistryType('esriGeometryPolyline'), 'LineString');
      assert.equal(mapArcGisGeometryToRegistryType('esriGeometryPolygon'), 'Polygon');
      assert.equal(mapArcGisGeometryToRegistryType(null), 'unknown');
    });

    it('passes when live geometryType matches registered layer and fails on mismatch', async () => {
      const endpoints = {
        electricitySubstations: {
          serviceUrl: 'https://example.test/ODP_SPLIT_1/FeatureServer',
          layerId: 0,
          url: 'https://example.test/ODP_SPLIT_1/FeatureServer/0',
        },
        libraries: {
          serviceUrl: 'https://example.test/ODP_SPLIT_1/FeatureServer',
          layerId: 15,
          url: 'https://example.test/ODP_SPLIT_1/FeatureServer/15',
        },
      };

      const makeReg = (
        id: string,
        url: string,
        geometryType: CanonicalLayerDefinition['geometryType'],
      ) =>
        ({
          id,
          name: id,
          category: 'infrastructure',
          sourceType: 'vector',
          geometryType,
          url,
        }) as unknown as CanonicalLayerDefinition;

      const mockFetch = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('/0?f=json')) {
          return jsonResponse({
            name: 'Electricity Generation and Distribution Districts',
            geometryType: 'esriGeometryPolygon',
          });
        }
        return jsonResponse({
          name: 'Libraries',
          geometryType: 'esriGeometryPoint',
        });
      }) as typeof fetch;

      const passing = await probeOdpRegistryGeometries(
        endpoints,
        [
          makeReg('electricity_substations', endpoints.electricitySubstations.url, 'Polygon'),
          makeReg('libraries', endpoints.libraries.url, 'Point'),
        ],
        5000,
        mockFetch,
      );
      assert.equal(passing.every((r) => r.passed), true);
      assert.equal(
        passing.reduce((sum, r) => sum + r.mismatches.length, 0),
        0,
      );

      const failing = await probeOdpRegistryGeometries(
        endpoints,
        [
          makeReg('electricity_substations', endpoints.electricitySubstations.url, 'Point'),
          makeReg('libraries', endpoints.libraries.url, 'Point'),
        ],
        5000,
        mockFetch,
      );
      const elec = failing.find((r) => r.endpointKey === 'electricitySubstations');
      assert.ok(elec);
      assert.equal(elec.passed, false);
      assert.equal(elec.mismatches.length, 1);
      assert.equal(elec.mismatches[0].registeredGeometryType, 'Point');
      assert.equal(elec.mismatches[0].liveGeometryType, 'Polygon');
    });
  });

  describe('CoCT Hub item URL contract validation', () => {
    it('no longer points COCT_HUB_ITEM_IDS.serviceRequests to stale 2023 item da3b6d46845e4671bde500e8de7e1d3e', () => {
      assert.notEqual(
        COCT_HUB_ITEM_IDS.serviceRequests,
        'da3b6d46845e4671bde500e8de7e1d3e',
        'COCT_HUB_ITEM_IDS.serviceRequests must not point to the stale schema_jan2023_iso item',
      );
    });

    it('fails when a Hub item resolves to schema_jan2023_iso/FeatureServer instead of Service_Requests_2023_until_20_May_2026/FeatureServer', async () => {
      const mockFetch = (async () =>
        jsonResponse({
          id: 'da3b6d46845e4671bde500e8de7e1d3e',
          url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/schema_jan2023_iso/FeatureServer',
        })) as typeof fetch;

      const [result] = await probeCoctHubItems(
        5000,
        mockFetch,
        { serviceRequests: 'da3b6d46845e4671bde500e8de7e1d3e' },
        { serviceRequests: COCT_AGOL_SERVICES.serviceRequests },
      );

      assert.equal(result.passed, false);
      assert.equal(
        result.resolvedServiceUrl,
        'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/schema_jan2023_iso/FeatureServer',
      );
      assert.equal(result.expectedServiceUrl, COCT_AGOL_SERVICES.serviceRequests);
      assert.ok(
        result.errors.some(
          (e) =>
            e.includes('schema_jan2023_iso/FeatureServer') &&
            e.includes('Service_Requests_2023_until_20_May_2026/FeatureServer'),
        ),
        `Expected mismatch error naming both resolved and expected URLs, got: ${result.errors.join('; ')}`,
      );
    });

    it('passes when resolved Hub URL matches COCT_AGOL_SERVICES[key] case-insensitively on /arcgis/rest/services/', async () => {
      const mixedCaseUrl = COCT_AGOL_SERVICES.serviceRequests.replace(
        '/arcgis/rest/services/',
        '/ArcGIS/rest/services/',
      );
      assert.equal(
        normalizeCoctAgolServiceUrl(`${mixedCaseUrl}/`),
        normalizeCoctAgolServiceUrl(COCT_AGOL_SERVICES.serviceRequests),
      );

      const mockFetch = (async () =>
        jsonResponse({
          id: '90711027d33940b5a06e96ad8a8f7ede',
          url: `${mixedCaseUrl}/`,
        })) as typeof fetch;

      const [result] = await probeCoctHubItems(
        5000,
        mockFetch,
        { serviceRequests: '90711027d33940b5a06e96ad8a8f7ede' },
        { serviceRequests: COCT_AGOL_SERVICES.serviceRequests },
      );

      assert.equal(result.passed, true);
      assert.deepEqual(result.errors, []);
    });
  });

  describe('failover mirror probes and operational split layer registration', () => {
    it('registers the 4 operational split layers in COCT_ODP_LAYERS and CCT_CONNECTOR_FIELD_PROJECTIONS', () => {
      const expectedUrls = [
        COCT_ODP_LAYERS.bdmSubmittedCases.url,
        COCT_ODP_LAYERS.lumSubmittedCases.url,
        COCT_ODP_LAYERS.electricityTransmissionCapacity.url,
        COCT_ODP_LAYERS.electricityDistributionCapacity.url,
      ];
      assert.ok(expectedUrls[0].endsWith('/ODP_SPLIT_11/FeatureServer/1'));
      assert.ok(expectedUrls[1].endsWith('/ODP_SPLIT_11/FeatureServer/2'));
      assert.ok(expectedUrls[2].endsWith('/ODP_SPLIT_12/FeatureServer/36'));
      assert.ok(expectedUrls[3].endsWith('/ODP_SPLIT_12/FeatureServer/37'));

      const projectedEndpoints = new Set(CCT_CONNECTOR_FIELD_PROJECTIONS.map((p) => p.endpoint));
      for (const url of expectedUrls) {
        assert.ok(
          projectedEndpoints.has(url),
          `Expected ${url} to be registered in CCT_CONNECTOR_FIELD_PROJECTIONS`,
        );
      }
    });

    it('probes COCT_AGSEXT_FAILOVER_BASE and all 10 WCG_MIRROR_FALLBACK_BY_PRIMARY_URL endpoints and surfaces failures', async () => {
      const wcgMirrorUrls = Object.values(WCG_MIRROR_FALLBACK_BY_PRIMARY_URL);
      assert.equal(wcgMirrorUrls.length, 10);

      const failingMirror = wcgMirrorUrls[0];
      const mockFetch = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url === `${COCT_AGSEXT_FAILOVER_BASE}?f=json`) {
          return jsonResponse({ folders: [], services: [{ name: 'Theme_Based/ODP_SPLIT_1', type: 'FeatureServer' }] });
        }
        if (url === `${failingMirror}?f=json`) {
          return jsonResponse({ error: { code: 500, message: 'Mirror offline' } }, 200);
        }
        return jsonResponse({
          name: 'WCG Mirror Layer',
          geometryType: 'esriGeometryPoint',
        });
      }) as typeof fetch;

      const results = await probeFailoverMirrors(5000, mockFetch);
      assert.equal(results.length, 11);

      const coctFailover = results.find((r) => r.kind === 'coct_agsext_failover');
      assert.ok(coctFailover);
      assert.equal(coctFailover.mirrorUrl, COCT_AGSEXT_FAILOVER_BASE);
      assert.equal(coctFailover.passed, true);

      const broken = results.find((r) => r.mirrorUrl === failingMirror);
      assert.ok(broken);
      assert.equal(broken.passed, false);
      assert.ok(broken.errors.some((e) => e.includes('Mirror offline')));

      const passingWcg = results.filter((r) => r.kind === 'wcg_mirror' && r.passed);
      assert.equal(passingWcg.length, 9);
    });
  });

  describe('runVerification() metadata cache deduplication and full probe coverage', () => {
    it('fetches each unique COCT_ODP_LAYERS ?f=json URL at most once and probes operational layers and failover mirrors', async () => {
      const snapshotPath = resolve(import.meta.dirname, '../src/registry/gisContractSnapshot.json');
      const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8')) as GisContractSnapshot;

      const metaByUrl = new Map<
        string,
        { name: string; type: string; geometryType: string | null; fields: Array<{ name: string }> }
      >();
      for (const entry of Object.values(snapshot.curatedDatasets)) {
        metaByUrl.set(`${entry.serviceUrl}/${entry.layerId}`, {
          name: entry.upstreamName,
          type: entry.geometryType === 'table' ? 'Table' : 'Feature Layer',
          geometryType: entry.arcgisGeometryType,
          fields: entry.fields.map((name) => ({ name })),
        });
      }
      for (const entry of Object.values(snapshot.coctOdpLayers)) {
        metaByUrl.set(entry.url, {
          name: entry.upstreamName,
          type: 'Feature Layer',
          geometryType: entry.arcgisGeometryType,
          fields: entry.fields.map((name) => ({ name })),
        });
      }

      const wcgMapByUrl = new Map(
        Object.values(snapshot.wcgMapServers).map((entry) => [entry.serviceUrl, entry]),
      );
      const hubUrlByItemId = new Map<string, string>();
      for (const [key, itemId] of Object.entries(COCT_HUB_ITEM_IDS)) {
        if (itemId && key in COCT_AGOL_SERVICES) {
          hubUrlByItemId.set(
            itemId,
            COCT_AGOL_SERVICES[key as keyof typeof COCT_AGOL_SERVICES],
          );
        }
      }

      const catalogServices = Object.values(COCT_AGOL_SERVICES).map((serviceUrl) => {
        const name = serviceUrl.split('/arcgis/rest/services/')[1].replace(/\/FeatureServer$/, '');
        return { name, type: 'FeatureServer', url: serviceUrl };
      });

      const wcgMirrorSet = new Set(Object.values(WCG_MIRROR_FALLBACK_BY_PRIMARY_URL));
      const fetchCounts = new Map<string, number>();

      const mockFetch = (async (input: string | URL | Request) => {
        const url = String(input);
        fetchCounts.set(url, (fetchCounts.get(url) ?? 0) + 1);

        if (url === WCG_SERVICES.healthProbeUrl) {
          return jsonResponse({ folders: ['SpatialDataWarehouse'], services: [{ name: 'Test', type: 'MapServer' }] });
        }
        if (url === COCT_AGOL_SERVICES_CATALOG_URL) {
          return jsonResponse({ services: catalogServices });
        }
        if (url === `${COCT_AGSEXT_FAILOVER_BASE}?f=json`) {
          return jsonResponse({ folders: [], services: [{ name: 'Theme_Based/ODP_SPLIT_11', type: 'FeatureServer' }] });
        }
        if (url.startsWith('https://www.arcgis.com/sharing/rest/content/items/')) {
          const itemId = url.split('/items/')[1]?.split('?')[0] ?? '';
          return jsonResponse({ id: itemId, url: hubUrlByItemId.get(itemId) });
        }
        if (url.includes('/query?')) {
          const base = url.split('/query?')[0];
          const meta = metaByUrl.get(base);
          const isTable = meta?.type === 'Table';
          const geom = isTable
            ? null
            : meta?.geometryType === 'esriGeometryPoint'
              ? { type: 'Point', coordinates: [18.4241, -33.9249] }
              : meta?.geometryType === 'esriGeometryPolyline'
                ? { type: 'LineString', coordinates: [[18.42, -33.92], [18.43, -33.93]] }
                : {
                    type: 'Polygon',
                    coordinates: [[[18.42, -33.92], [18.43, -33.92], [18.43, -33.93], [18.42, -33.92]]],
                  };
          return jsonResponse({
            type: 'FeatureCollection',
            features: [{ type: 'Feature', geometry: geom, properties: { OBJECTID: 1 } }],
          });
        }
        if (url.endsWith('?f=json')) {
          const base = url.slice(0, -'?f=json'.length);
          const wcgMap = wcgMapByUrl.get(base);
          if (wcgMap) {
            return jsonResponse({ layers: wcgMap.layers });
          }
          const meta = metaByUrl.get(base);
          if (meta) {
            return jsonResponse(meta);
          }
          if (wcgMirrorSet.has(base)) {
            return jsonResponse({ name: 'WCG Mirror', geometryType: 'esriGeometryPoint' });
          }
        }
        return jsonResponse({ error: { code: 404, message: `Unmocked URL: ${url}` } }, 404);
      }) as typeof fetch;

      const { report } = await runVerification({ timeoutMs: 5000, snapshotPath, fetchFn: mockFetch });

      assert.equal(
        report.summary.allPassed,
        true,
        `Expected full mocked verification to pass, got report summary: ${JSON.stringify(report.summary)}`,
      );

      // Every unique COCT_ODP_LAYERS URL must be fetched via ?f=json at most once
      const uniqueOdpUrls = new Set(Object.values(COCT_ODP_LAYERS).map((ep) => ep.url));
      for (const odpUrl of uniqueOdpUrls) {
        const metaUrl = `${odpUrl}?f=json`;
        assert.equal(
          fetchCounts.get(metaUrl) ?? 0,
          1,
          `Expected exactly 1 metadata fetch for ${metaUrl}, got ${fetchCounts.get(metaUrl) ?? 0}`,
        );
      }

      // Operational split layers probed
      const probedOdpKeys = new Set(report.coctOdpLayers.map((l) => l.key));
      assert.ok(probedOdpKeys.has('bdmSubmittedCases'));
      assert.ok(probedOdpKeys.has('lumSubmittedCases'));
      assert.ok(probedOdpKeys.has('electricityTransmissionCapacity'));
      assert.ok(probedOdpKeys.has('electricityDistributionCapacity'));

      // Failover mirrors probed (1 CoCT failover + 10 WCG mirrors = 11)
      assert.equal(report.summary.failoverMirrorsTotal, 11);
      assert.equal(report.summary.failoverMirrorsPassed, 11);
      assert.equal(fetchCounts.get(`${COCT_AGSEXT_FAILOVER_BASE}?f=json`), 1);
      for (const mirrorUrl of wcgMirrorSet) {
        assert.equal(
          fetchCounts.get(`${mirrorUrl}?f=json`),
          1,
          `Expected 1 metadata fetch for WCG mirror ${mirrorUrl}`,
        );
      }
    });
  });
});
