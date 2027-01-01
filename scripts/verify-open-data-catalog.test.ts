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
  ALL_CONNECTOR_FIELD_PROJECTIONS,
  mapArcGisGeometryToRegistryType,
  parseMapServerExportLayerIds,
  probeCuratedDataset,
  probeOdpRegistryGeometries,
  probeWcgMapServerSource,
  validateConnectorFieldsAgainstMetadata,
} from './verify-open-data-catalog';
import { SIGNAGE_FIELD_PROJECTIONS } from '../src/services/planning/signageSpatialAdapter';
import type { OpenDatasetItem } from '../src/types/openData';
import type { MapSourceContract } from '../src/contracts/MapSourceContract';
import type { CanonicalLayerDefinition } from '../src/registry/mapLayerRegistry';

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

  describe('signage adapter field projection drift checks', () => {
    it('registers all five SIGNAGE_FIELD_PROJECTIONS in ALL_CONNECTOR_FIELD_PROJECTIONS and fails when required fields are missing', () => {
      assert.equal(SIGNAGE_FIELD_PROJECTIONS.length, 5);
      for (const spec of SIGNAGE_FIELD_PROJECTIONS) {
        assert.ok(
          ALL_CONNECTOR_FIELD_PROJECTIONS.some((p) => p.id === spec.id),
          `Expected ${spec.id} to be included in ALL_CONNECTOR_FIELD_PROJECTIONS`,
        );

        const passing = validateConnectorFieldsAgainstMetadata(spec, {
          status: 200,
          ok: true,
          body: { fields: spec.requiredFields.map((name) => ({ name })) },
        });
        assert.equal(passing.passed, true, `${spec.id} should pass when all required fields exist`);
        assert.deepEqual(passing.missingFields, []);

        const missingField = spec.requiredFields[spec.requiredFields.length - 1];
        const failing = validateConnectorFieldsAgainstMetadata(spec, {
          status: 200,
          ok: true,
          body: {
            fields: spec.requiredFields
              .filter((name) => name !== missingField)
              .map((name) => ({ name })),
          },
        });
        assert.equal(failing.passed, false, `${spec.id} should fail when ${missingField} is missing`);
        assert.deepEqual(failing.missingFields, [missingField]);
      }
    });
  });
});
