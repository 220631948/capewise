/**
 * ============================================================
 * FILE: src/utils/__tests__/turfImportDiscipline.test.ts
 * PURPOSE:
 *   Behaviour proof for the PERF-005 conversion of `@turf/turf` barrel imports
 *   to per-module `@turf/*` subpackages. It pins the geometry each converted
 *   function must return on real Cape Town inputs, and it cross-checks every
 *   subpackage result against the barrel result for the same input, so a
 *   mis-mapped import (`area` wired to `@turf/length`, `centroid` wired to
 *   `center`, a missing `units`, a swapped km/m radius) fails loudly instead of
 *   silently changing a reported area or distance.
 *
 * RESPONSIBILITIES:
 *   - Assert hand-verifiable geometry ground truth for every converted function
 *   - Assert each subpackage output deep-equals the @turf/turf barrel output
 *   - Guard that no shipped source file re-introduces the barrel import
 *
 * ARCHITECTURE ROLE:
 *   Quality-regression suite member, executed by the `test:quality` npm script
 *   alongside src/utils/__tests__/memoSpatial.test.ts.
 *
 * KEY ELEMENTS:
 *   - ground-truth geometry cases (bbox, centroid, area, length, distance)
 *   - predicate and overlay cases (booleanPointInPolygon, booleanIntersects,
 *     intersect, kinks, buffer, circle, polygonToLine, pointOnFeature)
 *   - barrel-oracle equivalence sweep
 *   - barrel-import source scan guard
 *
 * DEPENDENCIES:
 *   - node:assert/strict, node:fs, node:path
 *   - the @turf/* subpackages the app now imports, plus @turf/turf as the
 *     reference oracle only (it stays declared; it is no longer imported by
 *     any shipped source file)
 *
 * DATA FLOW:
 *   Input:  Fixed EPSG:4326 [lng, lat] Cape Town erf rings.
 *   Output: Assertion failures, or a passed count on stdout.
 *
 * CHANGE NOTES:
 *   - Coordinates are WGS84 [lng, lat]; nothing near Null-Island is used, so a
 *     module that silently expected a projected CRS cannot pass by accident.
 *   - The barrel oracle is deliberate: it is the only way to prove the
 *     subpackage IS the function the barrel used to provide, rather than a
 *     same-named lookalike.
 *   - The source scan allowlists exactly two files, each with a recorded reason:
 *     the quality regression suite (owned elsewhere, still barrel-based) and this
 *     file (the oracle). Any other file re-introducing the barrel fails.
 *
 * AI AGENT NOTES:
 *   - Do not weaken a tolerance to make a case pass; the tolerances are the
 *     test. Re-derive the expected figure from the geometry instead.
 *   - Do not add `@turf/turf` to application source to satisfy this file.
 * ============================================================
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The subpackages application source now imports directly.
import turfArea from '@turf/area';
import turfBbox from '@turf/bbox';
import turfCentroid from '@turf/centroid';
import turfCircle from '@turf/circle';
import turfDistance from '@turf/distance';
import turfLength from '@turf/length';
import turfBuffer from '@turf/buffer';
import turfIntersect from '@turf/intersect';
import turfKinks from '@turf/kinks';
import turfPolygonToLine from '@turf/polygon-to-line';
import turfPointOnFeature from '@turf/point-on-feature';
import turfBooleanPointInPolygon from '@turf/boolean-point-in-polygon';
import turfBooleanIntersects from '@turf/boolean-intersects';
import {
  point as turfHelpersPoint,
  feature as turfHelpersFeature,
  polygon as turfHelpersPolygon,
  featureCollection as turfHelpersFeatureCollection,
} from '@turf/helpers';

// Reference oracle only: the barrel the app used to import wholesale.
import * as barrel from '@turf/turf';

console.log('Running src/utils turf import-discipline tests...');

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`  ok - ${name}`);
}

// A 0.001 deg x 0.001 deg erf ring just south of Cape Town City Bowl, in the
// repo's canonical [lng, lat] order. Deliberately NOT near [0, 0].
const LNG_MIN = 18.424;
const LNG_MAX = 18.425;
const LAT_MIN = -33.925;
const LAT_MAX = -33.924;

const erfRing: [number, number][] = [
  [LNG_MIN, LAT_MIN],
  [LNG_MAX, LAT_MIN],
  [LNG_MAX, LAT_MAX],
  [LNG_MIN, LAT_MAX],
  [LNG_MIN, LAT_MIN],
];

const erfPolygon: GeoJSON.Polygon = { type: 'Polygon', coordinates: [erfRing] };
const erfFeature = turfHelpersFeature(erfPolygon);

// A second ring overlapping the first by exactly half in the longitude axis.
const overlapRing: [number, number][] = [
  [18.4245, LAT_MIN],
  [18.4255, LAT_MIN],
  [18.4255, LAT_MAX],
  [18.4245, LAT_MAX],
  [18.4245, LAT_MIN],
];
const overlapFeature = turfHelpersPolygon([overlapRing]);

// A ring far away in longitude: disjoint from the erf, and 0.001 deg wide.
const farRing: [number, number][] = [
  [18.43, LAT_MIN],
  [18.431, LAT_MIN],
  [18.431, LAT_MAX],
  [18.43, LAT_MAX],
  [18.43, LAT_MIN],
];
const farFeature = turfHelpersPolygon([farRing]);

// ---------------------------------------------------------------------------
// 1. bbox: pure min/max arithmetic, so the expected tuple is exact.
// ---------------------------------------------------------------------------
check('bbox returns the exact [minX,minY,maxX,maxY] of the erf ring', () => {
  assert.deepStrictEqual(turfBbox(erfFeature), [LNG_MIN, LAT_MIN, LNG_MAX, LAT_MAX]);
  assert.deepStrictEqual(turfBbox(erfPolygon), [LNG_MIN, LAT_MIN, LNG_MAX, LAT_MAX]);
});

// ---------------------------------------------------------------------------
// 2. area: ~111.19 m x ~92.26 m at this latitude is about 10,258 m^2.
//    A 2% band still catches an area/length swap (407) and a m2/km2 error (1e6).
// ---------------------------------------------------------------------------
const EXPECTED_AREA_SQM = 10258;
check('area reports square metres for the erf ring, not metres or km^2', () => {
  const a = turfArea(erfFeature);
  assert.ok(
    a > EXPECTED_AREA_SQM * 0.98 && a < EXPECTED_AREA_SQM * 1.02,
    `expected ~${EXPECTED_AREA_SQM} m^2, got ${a}`,
  );
});

// ---------------------------------------------------------------------------
// 3. centroid: for an axis-aligned ring this is the corner mean.
// ---------------------------------------------------------------------------
check('centroid lands on the erf centre point', () => {
  const c = turfCentroid(erfFeature);
  assert.equal(c.geometry.type, 'Point');
  const [lng, lat] = c.geometry.coordinates as [number, number];
  assert.ok(Math.abs(lng - (LNG_MIN + LNG_MAX) / 2) < 1e-6, `centroid lng ${lng}`);
  assert.ok(Math.abs(lat - (LAT_MIN + LAT_MAX) / 2) < 1e-6, `centroid lat ${lat}`);
});

// ---------------------------------------------------------------------------
// 4. distance: a meridian arc is unambiguous, R * dphi with turf's mean radius
//    6371008.8 m -> 0.001 deg = 111.1949 m. Asserted to 0.2 m.
// ---------------------------------------------------------------------------
check('distance over 0.001 deg of latitude is 111.195 m', () => {
  const d = turfDistance(
    [LNG_MIN, LAT_MIN],
    [LNG_MIN, LAT_MIN + 0.001],
    { units: 'meters' },
  );
  assert.ok(Math.abs(d - 111.19492664455873) < 0.2, `expected 111.195 m, got ${d}`);
});

check('distance honours the kilometers unit option', () => {
  const km = turfDistance([LNG_MIN, LAT_MIN], [LNG_MIN, LAT_MIN + 0.001], { units: 'kilometers' });
  assert.ok(Math.abs(km - 0.11119492664455873) < 0.0002, `expected ~0.1112 km, got ${km}`);
});

// ---------------------------------------------------------------------------
// 5. length: perimeter of the same ring is 2 * (111.19 + 92.26) = ~406.9 m.
// ---------------------------------------------------------------------------
check('length measures a line ring in metres', () => {
  // @turf/length accepts a bare geometry at runtime, but its .d.ts narrows the parameter
  // to Feature | GeometryCollection | FeatureCollection, so wrap it rather than cast.
  const line = turfHelpersFeature<GeoJSON.LineString>({ type: 'LineString', coordinates: erfRing });
  const l = turfLength(line, { units: 'meters' });
  assert.ok(l > 399 && l < 415, `expected ~406.9 m perimeter, got ${l}`);
});

// ---------------------------------------------------------------------------
// 6. predicates: inside/outside and overlap/disjoint must not invert.
// ---------------------------------------------------------------------------
check('booleanPointInPolygon separates inside from outside the erf', () => {
  assert.equal(turfBooleanPointInPolygon(turfHelpersPoint([18.4245, -33.9245]), erfFeature), true);
  assert.equal(turfBooleanPointInPolygon(turfHelpersPoint([18.426, -33.9245]), erfFeature), false);
});

check('booleanIntersects is true for the half overlap and false for the far ring', () => {
  assert.equal(turfBooleanIntersects(erfFeature, overlapFeature), true);
  assert.equal(turfBooleanIntersects(erfFeature, farFeature), false);
});

// ---------------------------------------------------------------------------
// 7. intersect: the overlap is exactly half the erf in longitude, so its area
//    must be half the erf area. Catches a FeatureCollection-vs-two-features
//    signature mix-up, which would return null or throw.
// ---------------------------------------------------------------------------
check('intersect returns the half-width overlap of two rings', () => {
  const clipped = turfIntersect(
    turfHelpersFeatureCollection([erfFeature, overlapFeature]),
  ) as GeoJSON.Feature | null;
  assert.ok(clipped !== null, 'intersect returned null for two overlapping polygons');
  const overlapArea = turfArea(clipped as never);
  const erfArea = turfArea(erfFeature);
  assert.ok(
    Math.abs(overlapArea - erfArea / 2) / erfArea < 0.01,
    `expected half of ${erfArea}, got ${overlapArea}`,
  );
});

check('intersect returns null for disjoint rings', () => {
  assert.equal(
    turfIntersect(turfHelpersFeatureCollection([erfFeature, farFeature]) as never),
    null,
  );
});

// ---------------------------------------------------------------------------
// 8. kinks: a clean ring has none, a bowtie ring self-intersects.
// ---------------------------------------------------------------------------
check('kinks finds no self-intersection in a clean ring', () => {
  assert.equal(turfKinks(erfPolygon).features.length, 0);
});

check('kinks finds the self-intersection in a bowtie ring', () => {
  const bowtie: GeoJSON.Polygon = {
    type: 'Polygon',
    coordinates: [[
      [LNG_MIN, LAT_MIN],
      [LNG_MAX, LAT_MAX],
      [LNG_MAX, LAT_MIN],
      [LNG_MIN, LAT_MAX],
      [LNG_MIN, LAT_MIN],
    ]],
  };
  assert.ok(turfKinks(bowtie).features.length >= 1, 'bowtie ring reported zero kinks');
});

// ---------------------------------------------------------------------------
// 9. polygonToLine then length: the derived line must measure the same
//    perimeter, which fails if polygonToLine is wired to a different module.
// ---------------------------------------------------------------------------
check('polygonToLine yields a line whose length is the erf perimeter', () => {
  const asLine = turfPolygonToLine(erfFeature);
  const converted = asLine as never;
  const lineLen = turfLength(converted, { units: 'meters' });
  const directLen = turfLength(
    turfHelpersFeature<GeoJSON.LineString>({ type: 'LineString', coordinates: erfRing }),
    { units: 'meters' },
  );
  assert.ok(
    Math.abs(lineLen - directLen) < 0.5,
    `polygonToLine length ${lineLen} != ring length ${directLen}`,
  );
});

// ---------------------------------------------------------------------------
// 10. pointOnFeature: must land on or inside the erf, never outside it.
// ---------------------------------------------------------------------------
check('pointOnFeature returns a point that is still inside the erf', () => {
  const on = turfPointOnFeature(erfFeature);
  assert.equal(on.geometry.type, 'Point');
  assert.equal(turfBooleanPointInPolygon(on, erfFeature), true);
});

// ---------------------------------------------------------------------------
// 11. circle and buffer: radius units are the classic failure mode.
// ---------------------------------------------------------------------------
check('circle of 100 m has vertices exactly 100 m from the centre', () => {
  const centre: [number, number] = [18.4245, -33.9245];
  const disc = turfCircle(centre, 100, { units: 'meters', steps: 64 });
  const ringCoords = disc.geometry.coordinates[0];
  for (const vertex of ringCoords) {
    const d = turfDistance(centre, vertex as [number, number], { units: 'meters' });
    assert.ok(Math.abs(d - 100) < 1, `vertex at ${d} m, expected 100 m`);
  }
});

check('buffer grows the erf by roughly perimeter*r + pi*r^2', () => {
  const grown = turfBuffer(erfFeature, 100, { units: 'meters' }) as never;
  const grownArea = turfArea(grown);
  const baseArea = turfArea(erfFeature);
  // Round join, 8 steps: expected addition ~ 407*100 + pi*100^2 ~= 72,100 m^2.
  const expected = baseArea + 72100;
  assert.ok(
    Math.abs(grownArea - expected) / expected < 0.15,
    `buffered area ${grownArea} far from expected ${expected}`,
  );
});

// ---------------------------------------------------------------------------
// 12. helpers constructors: shape invariants the barrel guaranteed.
// ---------------------------------------------------------------------------
check('helpers build Point, Feature and FeatureCollection shells', () => {
  const p = turfHelpersPoint([18.4245, -33.9245]);
  assert.equal(p.type, 'Feature');
  assert.equal(p.geometry.type, 'Point');
  assert.deepStrictEqual(p.geometry.coordinates, [18.4245, -33.9245]);

  const poly = turfHelpersPolygon([erfRing]);
  assert.equal(poly.geometry.type, 'Polygon');

  // Mixed-geometry collection: widen the element type explicitly, otherwise TS infers
  // Feature<Point> from the first entry and then rejects the polygon.
  const fc = turfHelpersFeatureCollection<GeoJSON.Geometry>([p, poly]);
  assert.equal(fc.type, 'FeatureCollection');
  assert.equal(fc.features.length, 2);

  assert.equal(turfHelpersFeature(erfPolygon).type, 'Feature');
});

// ---------------------------------------------------------------------------
// 13. Barrel oracle: every subpackage must produce byte-identical output to the
//     function the @turf/turf barrel exported under the same name. This is the
//     direct proof that the conversion did not change which function runs.
// ---------------------------------------------------------------------------
check('every converted subpackage deep-equals the @turf/turf barrel result', () => {
  const lineInput = turfHelpersFeature<GeoJSON.LineString>({ type: 'LineString', coordinates: erfRing });
  const insidePoint = turfHelpersPoint([18.4245, -33.9245]);
  const cornerPoint = turfHelpersPoint([LNG_MIN, LAT_MIN]);
  const overlapFc = turfHelpersFeatureCollection([erfFeature, overlapFeature]);

  const pairs: Array<[string, unknown, unknown]> = [
    ['area', turfArea(erfFeature), barrel.area(erfFeature)],
    ['bbox', turfBbox(erfFeature), barrel.bbox(erfFeature)],
    ['centroid', turfCentroid(erfFeature), barrel.centroid(erfFeature)],
    ['distance', turfDistance(insidePoint, cornerPoint, { units: 'meters' }),
      barrel.distance(insidePoint, cornerPoint, { units: 'meters' })],
    ['length', turfLength(lineInput, { units: 'meters' }),
      barrel.length(lineInput, { units: 'meters' })],
    ['circle', turfCircle([18.4245, -33.9245], 100, { units: 'meters', steps: 64 }),
      barrel.circle([18.4245, -33.9245], 100, { units: 'meters', steps: 64 })],
    ['buffer', turfBuffer(erfFeature, 100, { units: 'meters' }),
      barrel.buffer(erfFeature, 100, { units: 'meters' })],
    ['intersect', turfIntersect(overlapFc as never), barrel.intersect(overlapFc)],
    ['kinks', turfKinks(erfPolygon), barrel.kinks(erfPolygon)],
    ['polygonToLine', turfPolygonToLine(erfFeature), barrel.polygonToLine(erfFeature)],
    ['pointOnFeature', turfPointOnFeature(erfFeature), barrel.pointOnFeature(erfFeature)],
    ['booleanPointInPolygon', turfBooleanPointInPolygon(insidePoint, erfFeature),
      barrel.booleanPointInPolygon(insidePoint, erfFeature)],
    ['booleanIntersects', turfBooleanIntersects(erfFeature, overlapFeature),
      barrel.booleanIntersects(erfFeature, overlapFeature)],
    ['helpers.point', turfHelpersPoint([18.4245, -33.9245]), barrel.point([18.4245, -33.9245])],
    ['helpers.feature', turfHelpersFeature(erfPolygon), barrel.feature(erfPolygon)],
    ['helpers.polygon', turfHelpersPolygon([erfRing]), barrel.polygon([erfRing])],
    ['helpers.featureCollection', overlapFc, barrel.featureCollection([erfFeature, overlapFeature])],
  ];

  for (const [name, modular, fromBarrel] of pairs) {
    assert.deepStrictEqual(modular, fromBarrel, `${name} differs from the barrel result`);
  }
});

// ---------------------------------------------------------------------------
// 14. Guard: no shipped source file may import the barrel again.
// ---------------------------------------------------------------------------
// The only files permitted to import the barrel, each with its reason. Any
// other file re-introducing it fails the guard above.
const BARREL_ALLOWED: ReadonlyMap<string, string> = new Map([
  [
    path.join('src', 'services', 'planning', 'capewise-quality.regression.test.ts')
      .split(path.sep).join('/'),
    'owned by another work package and still asserts against the barrel',
  ],
  [
    path.join('src', 'utils', '__tests__', 'turfImportDiscipline.test.ts')
      .split(path.sep).join('/'),
    'this file: imports the barrel deliberately as the equivalence oracle',
  ],
]);

check('no shipped source file imports the @turf/turf barrel', () => {
  const root = path.resolve(process.cwd(), 'src');
  const offenders: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue;
      const rel = full.slice(path.resolve(process.cwd()).length + 1).split(path.sep).join('/');
      if (BARREL_ALLOWED.has(rel)) continue;
      const text = fs.readFileSync(full, 'utf8');
      // Import statements only: prose in a FILE: header may legitimately name
      // the barrel when it records that it was removed.
      if (/^\s*(import[^;\n]*?from\s*|export[^;\n]*?from\s*)['"]@turf\/turf['"]/m.test(text)) {
        offenders.push(rel);
      }
    }
  };
  walk(root);
  assert.deepStrictEqual(
    offenders,
    [],
    `files still importing the @turf/turf barrel: ${offenders.join(', ')}`,
  );
});

check('the barrel allowlist is exactly the two documented exceptions', () => {
  assert.equal(BARREL_ALLOWED.size, 2);
  for (const [file, reason] of BARREL_ALLOWED) {
    const text = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
    assert.match(
      text,
      /from ['"]@turf\/turf['"]/,
      `${file} is allowlisted but no longer imports the barrel (${reason})`,
    );
    assert.ok(reason.length > 0, `${file} needs a recorded reason`);
  }
});

console.log(`\nSUMMARY turfImportDiscipline passed=${passed} failed=0`);
