/**
 * ============================================================
 * FILE: scripts/qa/verify-gis-upstream-schema.test.mjs
 * PURPOSE:
 *   Offline fixture unit tests for scripts/qa/verify-gis-upstream-schema.mjs.
 *   Verifies schema drift detection, ArcGIS HTTP-200 { error } rejection,
 *   CoCT primary-to-fallback failover, and HEL-42 manifest scoping.
 *
 * ARCHITECTURE ROLE:
 *   QA unit test suite executed by npm run test:quality and npm run test:discover.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  COCT_PRIMARY_HOST,
  DEFAULT_FIXTURES_PATH,
  WIRED_GIS_SCHEMA_MANIFEST,
  fetchLayerMetadataWithFailover,
  validateLayerMetadata,
  verifySchemaManifest,
} from './verify-gis-upstream-schema.mjs';

describe('verify-gis-upstream-schema', () => {
  test('passes against committed offline fixtures for all wired CoCT ODP and WCG layers', async () => {
    const fixtures = JSON.parse(await readFile(DEFAULT_FIXTURES_PATH, 'utf8'));
    const report = await verifySchemaManifest(WIRED_GIS_SCHEMA_MANIFEST, async (layer) => ({
      payload: fixtures[layer.id],
      resolvedUrl: `fixture://${layer.id}`,
    }));

    assert.equal(report.ok, true, `Unexpected drift failures: ${JSON.stringify(report.results.filter((r) => !r.ok))}`);
    assert.equal(report.checkedCount, WIRED_GIS_SCHEMA_MANIFEST.length);
    assert.equal(report.failedCount, 0);
  });

  test('detects schema drift when an expected field is renamed or removed', () => {
    const layer = WIRED_GIS_SCHEMA_MANIFEST.find((l) => l.id === 'coct-odp-suburb-wards');
    assert.ok(layer);

    const drifted = validateLayerMetadata(layer, {
      name: 'Wards',
      fields: [
        { name: 'OBJECTID' },
        { name: 'WARD_NAME' },
        { name: 'WARD_CODE' },
        // SUB_COUNCIL removed/renamed
        { name: 'SUBCOUNCIL_NEW' },
      ],
    });

    assert.equal(drifted.ok, false);
    assert.deepEqual(drifted.missingFields, ['SUB_COUNCIL']);
    assert.match(drifted.reason, /Schema drift detected/);
  });

  test('fails when upstream returns an ArcGIS HTTP-200 { error } payload', () => {
    const layer = WIRED_GIS_SCHEMA_MANIFEST.find((l) => l.id === 'wcg-provincial-cadastre');
    assert.ok(layer);

    const result = validateLayerMetadata(layer, {
      error: { code: 499, message: 'Token Required' },
    });

    assert.equal(result.ok, false);
    assert.match(result.reason, /Upstream ArcGIS error \(499\)/);
  });

  test('fetchLayerMetadataWithFailover retries fallback host on 503 from citymaps', async () => {
    const layer = WIRED_GIS_SCHEMA_MANIFEST.find((l) => l.id === 'coct-odp-suburb-wards');
    assert.ok(layer);
    const requested = [];

    const loaded = await fetchLayerMetadataWithFailover(layer, {
      fetchImpl: async (url) => {
        requested.push(url);
        if (url.includes(COCT_PRIMARY_HOST)) {
          return new Response('Service Unavailable', { status: 503 });
        }
        return new Response(
          JSON.stringify({
            name: 'Wards',
            fields: [
              { name: 'OBJECTID' },
              { name: 'WARD_NAME' },
              { name: 'WARD_CODE' },
              { name: 'SUB_COUNCIL' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      },
    });

    assert.equal(requested.length, 2);
    assert.ok(requested[0].includes('citymaps.capetown.gov.za'));
    assert.ok(requested[1].includes('esapqa.capetown.gov.za'));
    assert.equal(validateLayerMetadata(layer, loaded.payload).ok, true);
  });

  test('manifest uses citymaps.capetown.gov.za as primary CoCT host and stays scoped to wired layers', () => {
    assert.ok(WIRED_GIS_SCHEMA_MANIFEST.length <= 20, 'manifest must stay scoped to wired layers (HEL-42)');
    for (const layer of WIRED_GIS_SCHEMA_MANIFEST) {
      assert.ok(
        !layer.url.includes('esapqa.capetown.gov.za'),
        `${layer.id} primary url must not hardcode esapqa.capetown.gov.za`
      );
    }
  });
});
