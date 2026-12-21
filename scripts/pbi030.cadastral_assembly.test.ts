/**
 * ============================================================
 * FILE: scripts/pbi030.cadastral_assembly.test.ts
 * PURPOSE:
 *   Contract and topology tests for PBI-030 (Multi-Parcel Cadastral Union &
 *   Contiguity Evaluation / FEAT-PERM-003 / QDR-111..119).
 *
 * COVERAGE:
 *   1. Rook contiguity: shared edge accepted, corner touch rejected
 *   2. Digitised sliver gaps: <=50 mm healed, >=60 mm rejected
 *   3. Connected-component partitioning (linear chain vs isolated erf)
 *   4. Split-zoning breakdown + SPLIT_ZONING_APPLICATION_REQUIRED
 *   5. Internal common boundary metric + servitude advisory
 *   6. Payload validation, 20-parcel cap, 401 fail-closed route guard
 *
 * NOTES:
 *   Fixtures are 0.0001 degree squares (~11 m) anchored at Cape Town
 *   (18.4 E, -33.9 S), so every metre-based expectation is realistic.
 *   Run with: npx tsx --test scripts/pbi030.cadastral_assembly.test.ts
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { polygon } from '@turf/helpers';
import type { Feature, Polygon } from 'geojson';
import {
  checkRookContiguity,
  evaluateAssembly,
  handleAssemblyEvaluationRequest,
  validateParcelInputs,
  DEFAULT_SNAP_TOLERANCE_MM,
  MAX_ASSEMBLY_PARCELS,
} from '../src/services/permitwise/CadastralAssemblyService.ts';
import type { CadastralParcelInput } from '../src/types/siteAssembly.ts';

const SIDE = 0.0001; // ~11.1 m at this latitude

const square = (x: number, y: number): Feature<Polygon> =>
  polygon([
    [
      [x, y],
      [x + SIDE, y],
      [x + SIDE, y + SIDE],
      [x, y + SIDE],
      [x, y],
    ],
  ]);

let counter = 0;
const parcel = (
  x: number,
  y: number,
  zoningCode = 'SR1',
  sg26 = `C0160007000010${String(2900000 + counter++).padStart(6, '0')}`
): CadastralParcelInput => ({
  sg26,
  erfNumber: sg26.slice(-4),
  allotmentArea: 'CAPE DIVISION',
  zoningCode,
  areaSqm: 0,
  geometry: square(x, y),
});

const resMock = () => {
  const captured: { status: number; body: any } = { status: 0, body: undefined };
  return {
    captured,
    res: {
      status(code: number) {
        captured.status = code;
        return {
          json: (body: unknown) => {
            captured.body = body;
            return body;
          },
        };
      },
      json(body: unknown) {
        captured.status = 200;
        captured.body = body;
        return body;
      },
    },
  };
};

test('1. shared edge is Rook-contiguous and corner touch is not', () => {
  const a = square(18.4, -33.9);
  const b = square(18.4 + SIDE, -33.9); // shares the full eastern edge
  const c = square(18.4 + SIDE, -33.9 + SIDE); // touches A at one vertex only

  const edge = checkRookContiguity(a, b);
  assert.equal(edge.adjacent, true, 'a shared edge must be contiguous');
  assert.ok(
    edge.sharedLengthMeters > 10,
    `expected ~11 m of shared boundary, got ${edge.sharedLengthMeters}`
  );
  assert.equal(
    edge.sliverHealed,
    false,
    'a true shared edge must not be reported as a healed sliver'
  );

  const corner = checkRookContiguity(a, c);
  assert.equal(corner.adjacent, false, 'a single-vertex contact must not be contiguous');
  assert.equal(
    corner.cornerTouch,
    true,
    'the corner touch must be identified, not silently ignored'
  );
  assert.equal(corner.sharedLengthMeters, 0);
});

test('2. sliver tolerance heals 27 mm but not 60 mm', () => {
  const a = square(18.4, -33.9);
  const sliver = square(18.4 + SIDE + 0.0000003, -33.9); // ~27 mm gap
  const gap = square(18.4 + SIDE + 0.00000065, -33.9); // ~60 mm gap

  const healed = checkRookContiguity(a, sliver);
  assert.equal(healed.adjacent, true, 'a sub-tolerance gap must be healed');
  assert.equal(healed.sliverHealed, true);
  assert.ok(healed.sharedLengthMeters > 10);

  const rejected = checkRookContiguity(a, gap);
  assert.equal(rejected.adjacent, false, 'a gap beyond tolerance must not be healed');
  assert.equal(rejected.sliverHealed, false);
});

test('3. linear chain of three parcels forms one cluster', () => {
  const result = evaluateAssembly({
    parcels: [parcel(18.4, -33.9), parcel(18.4 + SIDE, -33.9), parcel(18.4 + SIDE * 2, -33.9)],
  });

  assert.equal(result.isContiguous, true);
  assert.equal(result.clusterCount, 1);
  assert.equal(result.primaryCluster?.parcelSg26s.length, 3);
  assert.equal(result.disconnectedParcels.length, 0);
  assert.equal(result.primaryCluster?.geometry.geometry.type, 'Polygon');
  assert.ok(result.internalCommonBoundaryLengthMeters > 20, 'two shared edges of ~11 m each');
  assert.ok(result.advisories.some((a) => a.code === 'SERVITUDE_INVESTIGATION_ADVISORY'));
});

test('4. partial contiguity partitions into clusters and measures the corridor', () => {
  const a = parcel(18.4, -33.9);
  const b = parcel(18.4 + SIDE, -33.9);
  const c = parcel(18.47, -33.9); // ~6 km away, across the city

  const result = evaluateAssembly({ parcels: [a, b, c] });

  assert.equal(result.isContiguous, false);
  assert.equal(result.clusterCount, 2);
  assert.deepEqual(result.primaryCluster?.parcelSg26s, [a.sg26, b.sg26]);
  assert.deepEqual(result.disconnectedParcels, [c.sg26]);
  assert.ok(
    (result.minimumClusterDistanceMeters ?? 0) > 1000,
    `expected a kilometre-scale corridor, got ${result.minimumClusterDistanceMeters}`
  );
  assert.ok(result.advisories.some((a) => a.code === 'NON_CONTIGUOUS_ASSEMBLY'));
});

test('5. corner touch yields two clusters plus the rejection advisory', () => {
  const a = parcel(18.4, -33.9);
  const c = parcel(18.4 + SIDE, -33.9 + SIDE);

  const result = evaluateAssembly({ parcels: [a, c] });

  assert.equal(result.isContiguous, false);
  assert.equal(result.clusterCount, 2);
  const advisory = result.advisories.find((x) => x.code === 'DIAGONAL_CORNER_TOUCH_REJECTED');
  assert.ok(advisory, 'corner contact must be explained to the user');
  assert.deepEqual(advisory?.affectedSg26s, [a.sg26, c.sg26]);
});

test('6. split zoning unions geometry but keeps the zoning breakdown', () => {
  const a = parcel(18.4, -33.9, 'SR1');
  const b = parcel(18.4 + SIDE, -33.9, 'GB1');

  const result = evaluateAssembly({ parcels: [a, b] });

  assert.equal(result.isContiguous, true);
  const cluster = result.primaryCluster!;
  assert.equal(cluster.geometry.geometry.type, 'Polygon', 'physical union must succeed');
  assert.equal(cluster.hasSplitZoning, true);
  assert.equal(cluster.zoningBreakdown.length, 2);
  const total = cluster.zoningBreakdown.reduce((sum, slice) => sum + slice.percentage, 0);
  assert.ok(Math.abs(total - 100) < 0.05, `zoning percentages must total 100, got ${total}`);
  assert.deepEqual(cluster.zoningBreakdown.map((slice) => slice.zoningCode).sort(), ['GB1', 'SR1']);
  assert.ok(
    result.advisories.some(
      (a) => a.code === 'SPLIT_ZONING_APPLICATION_REQUIRED' && a.severity === 'WARNING'
    )
  );
});

test('7. split zoning escalates to BLOCKER when the caller forbids it', () => {
  const result = evaluateAssembly({
    parcels: [parcel(18.4, -33.9, 'SR1'), parcel(18.4 + SIDE, -33.9, 'GB1')],
    options: { allowSplitZoning: false },
  });

  const advisory = result.advisories.find((a) => a.code === 'SPLIT_ZONING_APPLICATION_REQUIRED');
  assert.equal(advisory?.severity, 'BLOCKER');
});

test('8. single parcel is trivially contiguous with no dissolved boundary', () => {
  const result = evaluateAssembly({ parcels: [parcel(18.4, -33.9)] });

  assert.equal(result.isContiguous, true);
  assert.equal(result.clusterCount, 1);
  assert.equal(result.internalCommonBoundaryLengthMeters, 0);
  assert.equal(result.advisories.length, 0);
  assert.equal(result.versionPinned.engineVersion.length > 0, true);
  assert.equal(result.versionPinned.dmsVersion, 'DMS 2015');
});

test('9. payload validation rejects bad SG26, bad geometry and oversized assemblies', () => {
  assert.equal(validateParcelInputs([]).ok, false);
  assert.equal(validateParcelInputs('nope').ok, false);

  const badSg26 = validateParcelInputs([{ ...parcel(18.4, -33.9), sg26: 'SHORT' }]);
  assert.equal(badSg26.ok, false);
  assert.equal(badSg26.ok === false && badSg26.code, 'INVALID_PARCEL_PAYLOAD');

  const badGeometry = validateParcelInputs([
    { ...parcel(18.4, -33.9), geometry: { type: 'Point', coordinates: [18.4, -33.9] } },
  ]);
  assert.equal(badGeometry.ok, false);
  assert.equal(badGeometry.ok === false && badGeometry.code, 'INVALID_PARCEL_PAYLOAD');

  const oversized = Array.from({ length: MAX_ASSEMBLY_PARCELS + 1 }, (_, i) =>
    parcel(18.4 + i * 0.001, -33.9)
  );
  const capResult = validateParcelInputs(oversized);
  assert.equal(capResult.ok, false);
  assert.equal(capResult.ok === false && capResult.code, 'EXCEEDS_ASSEMBLY_CAP');
});

test('10. route rejects unauthenticated callers before touching geometry', async () => {
  const { captured, res } = resMock();
  await handleAssemblyEvaluationRequest({ body: { parcels: [parcel(18.4, -33.9)] } }, res);

  assert.equal(captured.status, 401);
  assert.equal(captured.body.code, 'UNAUTHENTICATED');
});

test('11. route returns 400 with a structured code for an oversized assembly', async () => {
  const { captured, res } = resMock();
  const oversized = Array.from({ length: MAX_ASSEMBLY_PARCELS + 1 }, (_, i) =>
    parcel(18.4 + i * 0.001, -33.9)
  );
  await handleAssemblyEvaluationRequest(
    { body: { parcels: oversized }, auth: { decodedToken: { uid: 'test-uid' } } },
    res
  );

  assert.equal(captured.status, 400);
  assert.equal(captured.body.code, 'EXCEEDS_ASSEMBLY_CAP');
});

test('12. route returns 200 with the evaluation envelope for a valid assembly', async () => {
  const { captured, res } = resMock();
  await handleAssemblyEvaluationRequest(
    {
      body: { parcels: [parcel(18.4, -33.9), parcel(18.4 + SIDE, -33.9)] },
      auth: { decodedToken: { uid: 'test-uid' } },
    },
    res
  );

  assert.equal(captured.status, 200);
  assert.equal(captured.body.success, true);
  assert.equal(captured.body.data.isContiguous, true);
  assert.equal(captured.body.data.clusterCount, 1);
});

test('13. default tolerance is 50 mm and is applied when options are omitted', () => {
  assert.equal(DEFAULT_SNAP_TOLERANCE_MM, 50);
  const a = square(18.4, -33.9);
  const sliver = square(18.4 + SIDE + 0.0000003, -33.9);
  assert.equal(checkRookContiguity(a, sliver).adjacent, true);
});
