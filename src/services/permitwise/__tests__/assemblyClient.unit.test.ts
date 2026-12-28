/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/assemblyClient.unit.test.ts
 * PURPOSE:
 *   Unit tests for assemblyClient — SG26 extraction, EPSG:4326 [lng, lat] and
 *   [0, 0] coordinate validation, 20-parcel cap enforcement, Bearer auth header,
 *   sequential evaluate -> consolidation-yield handoff, and discriminated
 *   outcomes (ok, unauthorized, offline, invalid_sg26, rate_limited, error).
 *
 * RESPONSIBILITIES:
 *   - Verify extractAssemblySg26 extracts valid 18-26 char SG26 keys
 *   - Verify validateAssemblyGeometryCoordinates rejects [0, 0] and out-of-bounds
 *   - Verify 20-parcel cap is enforced before any network fetch
 *   - Verify evaluateAssemblyAndYield forwards assemblyEvaluation to /consolidation-yield
 *   - Verify HTTP 200 / 401 / 429 / 500 / timeout / offline outcome mapping
 *
 * ARCHITECTURE ROLE:
 *   Focused node:test suite using injected fetchImpl/getToken without network calls.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AssembledParcel } from '@/types/siteAssembly';
import { evaluateAssembly } from '../CadastralAssemblyService';
import { ConsolidationYieldService } from '../ConsolidationYieldService';
import {
  extractAssemblySg26,
  validateAssemblyGeometryCoordinates,
  toCadastralParcelInputs,
  evaluateSiteAssembly,
  evaluateAssemblyAndYield,
  MAX_ASSEMBLY_PARCELS_CLIENT,
} from '../assemblyClient';

function makeParcel(
  overrides: Partial<AssembledParcel> & { id: string; erfNumber: string; lngStart: number },
): AssembledParcel {
  const { lngStart, ...rest } = overrides;
  return {
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 600,
    currentZoning: 'SR1',
    currentValuationZar: 4_500_000,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [lngStart, -33.98],
            [lngStart + 0.00025, -33.98],
            [lngStart + 0.00025, -33.9802],
            [lngStart, -33.9802],
            [lngStart, -33.98],
          ],
        ],
      },
    },
    ...rest,
  };
}

const PARCEL_A = makeParcel({
  id: 'p-1',
  sg26: 'C01600070000100100000',
  erfNumber: '1001',
  lngStart: 18.465,
});

const PARCEL_B = makeParcel({
  id: 'p-2',
  sg26: 'C01600070000100200000',
  erfNumber: '1002',
  lngStart: 18.46525,
});

describe('assemblyClient', () => {
  test('extractAssemblySg26 extracts and normalizes valid SG26 keys and rejects invalid IDs', () => {
    assert.strictEqual(
      extractAssemblySg26({ sg26: 'c01600070000100100000' }),
      'C01600070000100100000',
    );
    assert.strictEqual(
      extractAssemblySg26({ properties: { SG26_CODE: 'C01600070000100200000' } }),
      'C01600070000100200000',
    );
    assert.strictEqual(extractAssemblySg26({ id: 'erf-101', properties: {} }), null);
  });

  test('validateAssemblyGeometryCoordinates preserves EPSG:4326 [lng, lat] and rejects [0, 0] and out-of-bounds', () => {
    assert.strictEqual(validateAssemblyGeometryCoordinates(PARCEL_A.geometry), true);

    const degenerateZero = makeParcel({
      id: 'bad-zero',
      erfNumber: '999',
      lngStart: 18.465,
      geometry: {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [0, 0],
              [18.466, -33.98],
              [18.466, -33.981],
              [0, 0],
            ],
          ],
        },
      },
    });
    assert.strictEqual(validateAssemblyGeometryCoordinates(degenerateZero.geometry), false);

    const outOfBounds = makeParcel({
      id: 'bad-oob',
      erfNumber: '998',
      lngStart: 18.465,
      geometry: {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [210, -33.98],
              [18.466, -33.98],
              [18.466, -33.981],
              [210, -33.98],
            ],
          ],
        },
      },
    });
    assert.strictEqual(validateAssemblyGeometryCoordinates(outOfBounds.geometry), false);
  });

  test('enforces 20-parcel cap and SG26 validation before calling fetch', async () => {
    let fetchCalled = false;
    const spyFetch = (async () => {
      fetchCalled = true;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const twentyOne = Array.from({ length: MAX_ASSEMBLY_PARCELS_CLIENT + 1 }, (_, i) =>
      makeParcel({
        id: `p-${i}`,
        sg26: `C01600070000${String(1000 + i)}00000`,
        erfNumber: String(1000 + i),
        lngStart: 18.465 + i * 0.00025,
      }),
    );

    const overCap = await evaluateSiteAssembly(
      twentyOne,
      {},
      { fetchImpl: spyFetch, getToken: async () => 'test-bearer-token', isOnline: () => true },
    );
    assert.strictEqual(overCap.kind, 'error');
    if (overCap.kind === 'error') {
      assert.strictEqual(overCap.code, 'EXCEEDS_ASSEMBLY_CAP');
    }
    assert.strictEqual(fetchCalled, false);

    const missingSg26 = await evaluateSiteAssembly(
      [PARCEL_A, makeParcel({ id: 'no-sg', erfNumber: '777', lngStart: 18.46525 })],
      {},
      { fetchImpl: spyFetch, getToken: async () => 'test-bearer-token', isOnline: () => true },
    );
    assert.strictEqual(missingSg26.kind, 'invalid_sg26');
    if (missingSg26.kind === 'invalid_sg26') {
      assert.deepStrictEqual(missingSg26.invalidParcelIds, ['777']);
    }
    assert.strictEqual(fetchCalled, false);
  });

  test('evaluateAssemblyAndYield calls /evaluate then /consolidation-yield forwarding assemblyEvaluation and customBuiltFloorSpaceSqm', async () => {
    const conversion = toCadastralParcelInputs([PARCEL_A, PARCEL_B]);
    assert.strictEqual(conversion.ok, true);
    if (!conversion.ok) return;

    const expectedEval = evaluateAssembly({ parcels: conversion.inputs });
    const expectedYield = ConsolidationYieldService.evaluateYield({
      assemblyEvaluation: expectedEval,
      parcels: conversion.inputs,
      options: { customBuiltFloorSpaceSqm: 450 },
    });

    const calls: Array<{ url: string; auth: string; body: Record<string, unknown> }> = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      const auth = (init?.headers as Record<string, string>)?.Authorization || '';
      calls.push({ url, auth, body });

      if (url.endsWith('/api/permitwise/assembly/evaluate')) {
        return {
          status: 200,
          json: async () => ({ success: true, data: expectedEval }),
        } as unknown as Response;
      }
      if (url.endsWith('/api/permitwise/assembly/consolidation-yield')) {
        return {
          status: 200,
          json: async () => ({ success: true, data: expectedYield }),
        } as unknown as Response;
      }
      return { status: 404, json: async () => ({ error: 'Not found' }) } as unknown as Response;
    }) as unknown as typeof fetch;

    const outcome = await evaluateAssemblyAndYield(
      [PARCEL_A, PARCEL_B],
      { yieldOptions: { customBuiltFloorSpaceSqm: 450 } },
      { fetchImpl: mockFetch, getToken: async () => 'test-bearer-token', isOnline: () => true },
    );

    assert.strictEqual(outcome.kind, 'ok');
    assert.strictEqual(calls.length, 2);
    assert.ok(calls[0].url.endsWith('/api/permitwise/assembly/evaluate'));
    assert.strictEqual(calls[0].auth, 'Bearer test-bearer-token');
    assert.ok(calls[1].url.endsWith('/api/permitwise/assembly/consolidation-yield'));
    assert.strictEqual(calls[1].auth, 'Bearer test-bearer-token');
    assert.ok(
      calls[1].body.assemblyEvaluation,
      'consolidation-yield request must forward assemblyEvaluation to avoid recomputation',
    );
    assert.deepStrictEqual(calls[1].body.options, { customBuiltFloorSpaceSqm: 450 });

    if (outcome.kind === 'ok') {
      assert.strictEqual(outcome.evaluation.isContiguous, true);
      assert.strictEqual(outcome.yieldResult.lift.provenance, 'PROVENANCE_USER_OVERRIDE');
    }
  });

  test('maps unauthorized, offline, rate_limited, server error, and timeout outcomes', async () => {
    const noToken = await evaluateAssemblyAndYield(
      [PARCEL_A, PARCEL_B],
      {},
      { fetchImpl: fetch, getToken: async () => null, isOnline: () => true },
    );
    assert.strictEqual(noToken.kind, 'unauthorized');

    const offline = await evaluateAssemblyAndYield(
      [PARCEL_A, PARCEL_B],
      {},
      { fetchImpl: fetch, getToken: async () => 'test-bearer-token', isOnline: () => false },
    );
    assert.strictEqual(offline.kind, 'offline');

    const http401 = await evaluateAssemblyAndYield(
      [PARCEL_A, PARCEL_B],
      {},
      {
        fetchImpl: (async () => ({ status: 401, json: async () => ({ error: 'Expired' }) })) as unknown as typeof fetch,
        getToken: async () => 'test-bearer-token',
        isOnline: () => true,
      },
    );
    assert.strictEqual(http401.kind, 'unauthorized');

    const http429 = await evaluateAssemblyAndYield(
      [PARCEL_A, PARCEL_B],
      {},
      {
        fetchImpl: (async () => ({ status: 429, json: async () => ({ error: 'Too many requests' }) })) as unknown as typeof fetch,
        getToken: async () => 'test-bearer-token',
        isOnline: () => true,
      },
    );
    assert.strictEqual(http429.kind, 'rate_limited');

    const http500 = await evaluateAssemblyAndYield(
      [PARCEL_A, PARCEL_B],
      {},
      {
        fetchImpl: (async () => ({ status: 500, json: async () => ({ error: 'Server failure' }) })) as unknown as typeof fetch,
        getToken: async () => 'test-bearer-token',
        isOnline: () => true,
      },
    );
    assert.strictEqual(http500.kind, 'error');
    if (http500.kind === 'error') {
      assert.strictEqual(http500.status, 500);
    }

    const timedOut = await evaluateAssemblyAndYield(
      [PARCEL_A, PARCEL_B],
      {},
      {
        fetchImpl: (async () => {
          throw new DOMException('Request timed out', 'TimeoutError');
        }) as unknown as typeof fetch,
        getToken: async () => 'test-bearer-token',
        isOnline: () => true,
      },
    );
    assert.strictEqual(timedOut.kind, 'error');
    if (timedOut.kind === 'error') {
      assert.strictEqual(timedOut.status, null);
      assert.match(timedOut.message, /timed out/i);
    }
  });
});
