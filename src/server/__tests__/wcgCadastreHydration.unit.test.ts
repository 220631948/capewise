/**
 * ============================================================
 * FILE: src/server/__tests__/wcgCadastreHydration.unit.test.ts
 * PURPOSE:
 *   Unit tests for bounded WCG startup hydration in
 *   src/server/wcgCadastreHydration.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify fetch receives an AbortSignal (AbortSignal.timeout)
 *   - Verify HTTP-200 ArcGIS { error } responses are rejected with structured warning
 *   - Verify timeouts / network errors log structured warnings and return null
 *     so the server continues serving src/data/wcg_provincial_cadastre_seed.json
 *   - Verify valid WCG GeoJSON enriches feature properties cleanly
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../wcgCadastreHydration
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hydrateWcgProvincialCadastre } from '../wcgCadastreHydration';

describe('wcgCadastreHydration — bounded timeout, ArcGIS error check, and seed fallback', () => {
  it('passes AbortSignal.timeout to fetch and enriches valid WCG GeoJSON features', async () => {
    let capturedSignal: AbortSignal | null | undefined;
    const warnings: Array<{ message: string; meta?: Record<string, unknown> }> = [];

    const mockFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      capturedSignal = init?.signal;
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Polygon', coordinates: [[[18.4, -33.9], [18.5, -33.9], [18.5, -33.8], [18.4, -33.9]]] },
              properties: {
                OBJECTID: 1,
                PRCL_KEY: 'C01600000000000100000',
                TAG_VALUE: '123',
                MUNICNAME: 'Stellenbosch',
                DISTRICT_N: 'Cape Winelands',
                GEOM_AREA: 4200,
                RD_name: 'Stellenbosch',
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const result = await hydrateWcgProvincialCadastre({
      fetchImpl: mockFetch,
      timeoutMs: 15_000,
      logger: { warn: (message, meta) => warnings.push({ message, meta }) },
    });

    assert.ok(capturedSignal instanceof AbortSignal, 'fetch must receive an AbortSignal');
    assert.equal(warnings.length, 0);
    assert.ok(result);
    assert.equal(result.features.length, 1);
    assert.equal(result.features[0].properties?.PROVENANCE, 'WCG_SURVEYOR_GENERAL_LIVE');
    assert.equal(result.features[0].properties?.FARM_NAME, 'Stellenbosch Farm');
    assert.equal(result.features[0].properties?.DISTRICT, 'Cape Winelands');
  });

  it('rejects HTTP-200 ArcGIS { error } payloads, logs a structured warning, and returns null for seed fallback', async () => {
    const warnings: Array<{ message: string; meta?: Record<string, unknown> }> = [];

    const mockFetch = (async () =>
      new Response(
        JSON.stringify({ error: { code: 500, message: 'SG_PlanningCadastre offline' } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch;

    const result = await hydrateWcgProvincialCadastre({
      fetchImpl: mockFetch,
      logger: { warn: (message, meta) => warnings.push({ message, meta }) },
    });

    assert.equal(result, null);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].message, /ArcGIS error/);
    assert.equal(warnings[0].meta?.errorCode, 500);
  });

  it('aborts cleanly on timeout, logs a structured warning, and preserves seed fallback', async () => {
    const warnings: Array<{ message: string; meta?: Record<string, unknown> }> = [];

    const mockFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      return await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          reject(signal.reason ?? new DOMException('Timed out', 'TimeoutError'));
          return;
        }
        // Keep event loop ref'd (simulating an open socket) until AbortSignal.timeout fires
        const keepAlive = setTimeout(() => {
          reject(new Error('Expected AbortSignal.timeout to fire before keepAlive'));
        }, 2000);
        signal?.addEventListener('abort', () => {
          clearTimeout(keepAlive);
          reject(signal.reason ?? new DOMException('Timed out', 'TimeoutError'));
        });
      });
    }) as unknown as typeof fetch;

    const result = await hydrateWcgProvincialCadastre({
      fetchImpl: mockFetch,
      timeoutMs: 25,
      logger: { warn: (message, meta) => warnings.push({ message, meta }) },
    });

    assert.equal(result, null);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].message, /WCG startup hydration error/);
    assert.equal(warnings[0].meta?.timeoutMs, 25);
  });
});
