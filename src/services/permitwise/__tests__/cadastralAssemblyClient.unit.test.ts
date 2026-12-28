/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/cadastralAssemblyClient.unit.test.ts
 * PURPOSE:
 *   Unit tests for cadastralAssemblyClient verifying AssembledParcel ->
 *   CadastralParcelInput mapping, missing/malformed SG26 & 20-parcel cap
 *   handling, 30mm sliver-gap healing, diagonal corner-touch rejection,
 *   split-zoning advisories, and auth/network fallback behavior.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Feature, Polygon } from 'geojson';
import type { AssembledParcel, AssemblyEvaluationRequest } from '@/types/siteAssembly';
import {
  extractParcelSg26,
  mapAssembledParcelsToCadastralInputs,
  evaluateSiteAssemblyRemote,
  MAX_REMOTE_ASSEMBLY_PARCELS,
} from '@/services/permitwise/cadastralAssemblyClient';
import { evaluateAssembly } from '@/services/permitwise/CadastralAssemblyService';

function rect(minLng: number, minLat: number, maxLng: number, maxLat: number): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLng, minLat],
          [maxLng, minLat],
          [maxLng, maxLat],
          [minLng, maxLat],
          [minLng, minLat],
        ],
      ],
    },
  };
}

function makeParcel(
  overrides: Partial<AssembledParcel> & { id: string; erfNumber: string; geometry: Feature<Polygon> },
): AssembledParcel {
  return {
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'SR1',
    currentValuationZar: 3_000_000,
    ...overrides,
  };
}

const SG26_A = 'C016000700001001000000';
const SG26_B = 'C016000700001002000000';

describe('cadastralAssemblyClient unit suite', () => {
  it('maps valid AssembledParcel records to CadastralParcelInput with normalized SG26', () => {
    const p1 = makeParcel({
      id: 'p1',
      sg26: `  ${SG26_A.toLowerCase()}  `,
      erfNumber: '1001',
      suburb: 'Sea Point',
      currentZoning: 'GR2',
      areaSqm: 640,
      geometry: rect(18.4, -33.92, 18.4002, -33.9198),
    });
    const p2 = makeParcel({
      id: SG26_B,
      erfNumber: '1002',
      suburb: 'Sea Point',
      currentZoning: 'MU2',
      areaSqm: 560,
      geometry: rect(18.4002, -33.92, 18.4004, -33.9198),
    });

    assert.equal(extractParcelSg26(p1), SG26_A);
    assert.equal(extractParcelSg26(p2), SG26_B);

    const mapped = mapAssembledParcelsToCadastralInputs([p1, p2]);
    assert.equal(mapped.ok, true);
    if (mapped.ok) {
      assert.equal(mapped.inputs.length, 2);
      assert.equal(mapped.inputs[0].sg26, SG26_A);
      assert.equal(mapped.inputs[0].allotmentArea, 'Sea Point');
      assert.equal(mapped.inputs[0].zoningCode, 'GR2');
      assert.equal(mapped.inputs[1].sg26, SG26_B);
      assert.equal(mapped.inputs[1].zoningCode, 'MU2');
    }
  });

  it('handles missing/malformed SG26 and oversized assemblies (>20 parcels) gracefully', () => {
    const badParcel = makeParcel({
      id: 'erf-short',
      sg26: 'INVALID-SG',
      erfNumber: '1001',
      geometry: rect(18.4, -33.92, 18.4002, -33.9198),
    });
    const goodParcel = makeParcel({
      id: 'p2',
      sg26: SG26_B,
      erfNumber: '1002',
      geometry: rect(18.4002, -33.92, 18.4004, -33.9198),
    });

    const mappedBad = mapAssembledParcelsToCadastralInputs([badParcel, goodParcel]);
    assert.equal(mappedBad.ok, false);
    if (!mappedBad.ok) {
      assert.equal(mappedBad.reason, 'missing_or_invalid_sg26');
      assert.deepEqual(mappedBad.invalidParcelIds, ['erf-short']);
    }

    const oversized = Array.from({ length: MAX_REMOTE_ASSEMBLY_PARCELS + 1 }, (_, i) =>
      makeParcel({
        id: `p-${i}`,
        sg26: `C01600070000${String(1000 + i).padStart(4, '0')}000000`,
        erfNumber: String(1000 + i),
        geometry: rect(18.4 + i * 0.0002, -33.92, 18.4 + (i + 1) * 0.0002, -33.9198),
      }),
    );
    const mappedTooMany = mapAssembledParcelsToCadastralInputs(oversized);
    assert.equal(mappedTooMany.ok, false);
    if (!mappedTooMany.ok) {
      assert.equal(mappedTooMany.reason, 'exceeds_max_parcels');
    }
  });

  it('heals a 30 mm digitised gap with CADASTRAL_SLIVER_GAP_HEALED via POST /api/permitwise/assembly/evaluate', async () => {
    // At lat -33.92, 1 deg lng ~= 92,370 m => 30 mm (0.03 m) ~= 3.25e-7 deg
    const gap30mmDeg = 0.03 / 92370;
    const p1 = makeParcel({
      id: 'p1',
      sg26: SG26_A,
      erfNumber: '1001',
      currentZoning: 'SR1',
      geometry: rect(18.4, -33.9202, 18.4002, -33.92),
    });
    const p2 = makeParcel({
      id: 'p2',
      sg26: SG26_B,
      erfNumber: '1002',
      currentZoning: 'GR4',
      geometry: rect(18.4002 + gap30mmDeg, -33.9202, 18.4004 + gap30mmDeg, -33.92),
    });

    const outcome = await evaluateSiteAssemblyRemote([p1, p2], undefined, {
      isOnline: () => true,
      getToken: async () => 'test-auth-bearer',
      fetchImpl: (async (_url, init) => {
        const reqBody = JSON.parse(String(init?.body)) as AssemblyEvaluationRequest;
        const result = evaluateAssembly(reqBody);
        return new Response(JSON.stringify({ success: true, data: result }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });

    assert.equal(outcome.kind, 'ok');
    if (outcome.kind === 'ok') {
      assert.equal(outcome.result.isContiguous, true);
      assert.equal(outcome.result.clusterCount, 1);
      assert.ok(
        outcome.result.advisories.some((a) => a.code === 'CADASTRAL_SLIVER_GAP_HEALED'),
        '30 mm sliver gap must emit CADASTRAL_SLIVER_GAP_HEALED',
      );
      assert.ok(
        outcome.result.advisories.some((a) => a.code === 'SPLIT_ZONING_APPLICATION_REQUIRED'),
        'SR1 + GR4 assemblage must emit SPLIT_ZONING_APPLICATION_REQUIRED',
      );
    }
  });

  it('rejects diagonal corner-only touches with DIAGONAL_CORNER_TOUCH_REJECTED', async () => {
    const p1 = makeParcel({
      id: 'p1',
      sg26: SG26_A,
      erfNumber: '1001',
      geometry: rect(18.4, -33.9202, 18.4002, -33.92),
    });
    const p2 = makeParcel({
      id: 'p2',
      sg26: SG26_B,
      erfNumber: '1002',
      geometry: rect(18.4002, -33.92, 18.4004, -33.9198),
    });

    const outcome = await evaluateSiteAssemblyRemote([p1, p2], undefined, {
      isOnline: () => true,
      getToken: async () => 'test-auth-bearer',
      fetchImpl: (async (_url, init) => {
        const reqBody = JSON.parse(String(init?.body)) as AssemblyEvaluationRequest;
        const result = evaluateAssembly(reqBody);
        return new Response(JSON.stringify({ success: true, data: result }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });

    assert.equal(outcome.kind, 'ok');
    if (outcome.kind === 'ok') {
      assert.equal(outcome.result.isContiguous, false);
      assert.equal(outcome.result.clusterCount, 2);
      assert.ok(
        outcome.result.advisories.some((a) => a.code === 'DIAGONAL_CORNER_TOUCH_REJECTED'),
        'Diagonal corner touch must emit DIAGONAL_CORNER_TOUCH_REJECTED',
      );
    }
  });

  it('returns structured fallback outcomes on unauthenticated, HTTP 401, offline, and network errors', async () => {
    const parcels = [
      makeParcel({ id: 'p1', sg26: SG26_A, erfNumber: '1001', geometry: rect(18.4, -33.9202, 18.4002, -33.92) }),
      makeParcel({ id: 'p2', sg26: SG26_B, erfNumber: '1002', geometry: rect(18.4002, -33.9202, 18.4004, -33.92) }),
    ];

    const noToken = await evaluateSiteAssemblyRemote(parcels, undefined, {
      isOnline: () => true,
      getToken: async () => null,
    });
    assert.equal(noToken.kind, 'unauthorized');

    const offline = await evaluateSiteAssemblyRemote(parcels, undefined, {
      isOnline: () => false,
      getToken: async () => 'test-auth-bearer',
    });
    assert.equal(offline.kind, 'offline');

    const http401 = await evaluateSiteAssemblyRemote(parcels, undefined, {
      isOnline: () => true,
      getToken: async () => 'test-auth-bearer',
      fetchImpl: (async () =>
        new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
          status: 401,
        })) as typeof fetch,
    });
    assert.equal(http401.kind, 'unauthorized');

    const networkErr = await evaluateSiteAssemblyRemote(parcels, undefined, {
      isOnline: () => true,
      getToken: async () => 'test-auth-bearer',
      fetchImpl: (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch,
    });
    assert.equal(networkErr.kind, 'error');
  });
});
