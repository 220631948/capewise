/**
 * ============================================================
 * FILE: src/server/services/wcgCadastreHydration.test.ts
 * PURPOSE:
 *   Unit tests for hydrateWcgProvincialCadastre() verifying AbortSignal.timeout
 *   enforcement, ArcGIS HTTP-200 { error } rejection, structured warning logs,
 *   and valid feature normalization.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by npm run test:unit and npm run test:discover.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { hydrateWcgProvincialCadastre } from './wcgCadastreHydration.ts';

describe('hydrateWcgProvincialCadastre', () => {
  test('aborts via AbortSignal.timeout and logs a structured warning when upstream hangs', async () => {
    const warnings: Array<{ message: string; meta?: Record<string, unknown> }> = [];
    const result = await hydrateWcgProvincialCadastre({
      timeoutMs: 30,
      logger: {
        warn(message, meta) {
          warnings.push({ message, meta });
        },
      },
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          const keepAlive = setTimeout(() => reject(new Error('Fallback safety timeout')), 2000);
          init?.signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(keepAlive);
              reject(init.signal?.reason ?? new Error('TimeoutError'));
            },
            { once: true }
          );
        }),
    });

    assert.equal(result, null);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].message, /falling back to local seed/i);
    assert.equal(warnings[0].meta?.timeoutMs, 30);
  });

  test('rejects ArcGIS HTTP-200 { error } payload and logs structured warning', async () => {
    const warnings: Array<{ message: string; meta?: Record<string, unknown> }> = [];
    const result = await hydrateWcgProvincialCadastre({
      logger: {
        warn(message, meta) {
          warnings.push({ message, meta });
        },
      },
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { code: 500, message: 'MapServer down' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });

    assert.equal(result, null);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].message, /ArcGIS error payload/i);
    assert.equal(warnings[0].meta?.code, 500);
  });

  test('normalizes valid WCG GeoJSON features cleanly', async () => {
    const warnings: string[] = [];
    const result = await hydrateWcgProvincialCadastre({
      logger: {
        warn(message) {
          warnings.push(message);
        },
      },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.9, -33.8] },
                properties: {
                  OBJECTID: 1,
                  PRCL_KEY: 'C01600000000000100000',
                  TAG_VALUE: '1/0',
                  MUNICNAME: 'Stellenbosch',
                  DISTRICT_N: 'Cape Winelands',
                  GEOM_AREA: 12500,
                  RD_name: 'Paarl',
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/geo+json' } }
        ),
    });

    assert.ok(result);
    assert.equal(warnings.length, 0);
    assert.equal(result.features.length, 1);
    assert.equal(result.features[0].properties?.PROVENANCE, 'WCG_SURVEYOR_GENERAL_LIVE');
    assert.equal(result.features[0].properties?.FARM_NAME, 'Paarl Farm');
    assert.equal(result.features[0].properties?.MUNICIPALITY, 'Stellenbosch');
  });
});
