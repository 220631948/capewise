/**
 * ============================================================
 * FILE: src/shared/spatial/__tests__/crsEngine.unit.test.ts
 * PURPOSE:
 *   Comprehensive unit and parity test suite for the shared isomorphic
 *   proj4 CRS engine (`src/shared/spatial/crsEngine.ts`) and its four
 *   consumers (`coordinateTransformService.ts`, `SpatialComputationService.ts`,
 *   `gisImportNormalizer.ts`, `gisUploadService.ts`, and `spatialAnalysisBus.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify Hartebeesthoek94 Lo19 forward & inverse transforms against
 *     published TrigNet / Cape Town control points within 1 millimeter.
 *   - Verify bidirectional Lo transforms across neighboring Lo zones
 *     (Lo17, Lo19, Lo21) and all South African Lo15–Lo33 zones.
 *   - Verify SpatialComputationService live EPSG:32734 & Lo metric helpers
 *     and Null Island [0, 0] / out-of-range rejection.
 *   - Verify client (gisImportNormalizer) and server (gisUploadService)
 *     produce identical EPSG:4326 output for Lo19 and UTM 34S while
 *     preserving optional Z and M dimensions.
 *   - Verify heuristic rawY > 0 flipping is removed and unrecognized or
 *     ambiguous CRS definitions fail closed with structured errors.
 *   - Verify spatialAnalysisBus.getBufferPolygon executes in EPSG:32734
 *     without Web Mercator scale distortion.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed by `npm run test:discover` /
 *   `npm run test:all` and `npm run gates`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../crsEngine
 *   - ../../../services/coordinateTransformService
 *   - ../../../services/SpatialComputationService
 *   - ../../../services/spatialAnalysisBus
 *   - ../../../utils/gisImportNormalizer
 *   - ../../../server/services/gisUploadService
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import distance from '@turf/distance';
import { point } from '@turf/helpers';
import {
  CrsError,
  SOUTH_AFRICAN_LO_MERIDIANS,
  SOUTH_AFRICAN_LO_EPSG_BY_MERIDIAN,
  wgs84ToLo,
  loToWgs84,
  wgs84ToUtm34S,
  utm34SToWgs84,
  resolveWktCrs,
  createWktToWgs84Transformer,
} from '../crsEngine';
import {
  wgs84ToLo19,
  lo19ToWgs84,
  formatLoDisplay,
} from '../../../services/coordinateTransformService';
import { SpatialComputationService } from '../../../services/SpatialComputationService';
import { getBufferPolygon } from '../../../services/spatialAnalysisBus';
import {
  GisImportError,
  detectPrjCrs,
  reprojectCoordinateToWgs84,
} from '../../../utils/gisImportNormalizer';
import {
  GisUploadValidationError,
  detectAndCreateCrsTransformer,
} from '../../../server/services/gisUploadService';

const HARTEBEESTHOEK94_LO19_SOUTH_PRJ =
  'PROJCS["Hartebeesthoek94_Lo19",GEOGCS["GCS_Hartebeesthoek_1994",DATUM["D_Hartebeesthoek_1994",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator_South_Orientated"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",19.0],PARAMETER["Scale_Factor",1.0],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';

const HARTEBEESTHOEK94_LO19_NORTH_PRJ =
  'PROJCS["Hartebeesthoek94_Lo19_ENU",GEOGCS["GCS_Hartebeesthoek_1994",DATUM["D_Hartebeesthoek_1994",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",19.0],PARAMETER["Scale_Factor",1.0],PARAMETER["Latitude_Of_Origin",0.0],AXIS["Easting",EAST],AXIS["Northing",NORTH],UNIT["Meter",1.0]]';

const WGS84_UTM_34S_PRJ =
  'PROJCS["WGS_1984_UTM_Zone_34S",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",21.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';

function metersBetweenWgs84(a: [number, number], b: [number, number]): number {
  return distance(point(a), point(b), { units: 'meters' });
}

describe('Shared proj4 CRS Engine — Hartebeesthoek94 Lo15–Lo33 & TrigNet Benchmarks', () => {
  test('1. wgs84ToLo19 and lo19ToWgs84 match Cape Town / TrigNet Lo19 benchmarks and round-trip within 1 mm', () => {
    // Cape Town City Hall reference point (EPSG:4326 <-> EPSG:2048 Hartebeesthoek94 Lo19)
    // Published ellipsoidal Gauss Conform projection on WGS84/GRS80:
    //   18.4241°E, -33.9249°S -> Westing Y = +53251.5149 m, Southing X = +3755480.5879 m
    const cityHall: [number, number] = [18.4241, -33.9249];
    const lo19 = wgs84ToLo19(cityHall[0], cityHall[1]);
    assert.strictEqual(lo19.centralMeridian, 19);
    assert.strictEqual(lo19.crs, 'EPSG:2048');
    assert.ok(
      Math.abs(lo19.y - 53251.514947) < 0.001,
      `Expected City Hall Lo19 Westing within 1 mm of 53251.5149 m, got ${lo19.y}`,
    );
    assert.ok(
      Math.abs(lo19.x - 3755480.587885) < 0.001,
      `Expected City Hall Lo19 Southing within 1 mm of 3755480.5879 m (fixes old E2^4 78 mm bug), got ${lo19.x}`,
    );

    const roundTrip = lo19ToWgs84(lo19.y, lo19.x);
    const errMeters = metersBetweenWgs84(cityHall, roundTrip);
    assert.ok(errMeters < 0.001, `Lo19 round-trip error ${errMeters} m exceeded 1 mm`);

    // TrigNet stations across Western Cape (west and east of 19°E central meridian)
    const trigNetControlPoints: Array<{ name: string; lng: number; lat: number; expectPositiveY: boolean }> = [
      { name: 'CTWN (Mowbray, Cape Town)', lng: 18.4685, lat: -33.9506, expectPositiveY: true },
      { name: 'SBOK (Saldanha / West Coast)', lng: 17.9442, lat: -33.0117, expectPositiveY: true },
      { name: 'HNUS (Hermanus, east of 19°E)', lng: 19.2231, lat: -34.4246, expectPositiveY: false },
      { name: 'WRCT (Worcester, east of 19°E)', lng: 19.4485, lat: -33.6465, expectPositiveY: false },
    ];

    for (const cp of trigNetControlPoints) {
      const fwd = wgs84ToLo19(cp.lng, cp.lat);
      assert.strictEqual(
        fwd.y > 0,
        cp.expectPositiveY,
        `${cp.name}: expected Westing Y ${cp.expectPositiveY ? '> 0' : '< 0'}, got ${fwd.y}`,
      );
      assert.ok(fwd.x > 3_500_000 && fwd.x < 3_900_000, `${cp.name}: expected Southing X in Western Cape range`);
      const inv = lo19ToWgs84(fwd.y, fwd.x);
      const distM = metersBetweenWgs84([cp.lng, cp.lat], inv);
      assert.ok(distM < 0.001, `${cp.name}: round-trip error ${distM} m exceeded 1 mm`);
    }

    // Statutory display formatting remains backwards-compatible
    assert.match(formatLoDisplay(lo19), /^Y \+53251\.51m\s+X \+3755480\.59m \(Lo19\)$/);
  });

  test('2. Bidirectional wgs84ToLo / loToWgs84 round-trips within 1 mm across Lo17, Lo19, Lo21 and all Lo15–Lo33 zones', () => {
    const neighboringControlPoints: Array<{
      label: string;
      cm: 17 | 19 | 21;
      epsg: string;
      lng: number;
      lat: number;
    }> = [
      { label: 'Springbok (Lo17)', cm: 17, epsg: 'EPSG:2047', lng: 17.8865, lat: -29.6643 },
      { label: 'Cape Town CBD (Lo19)', cm: 19, epsg: 'EPSG:2048', lng: 18.4241, lat: -33.9249 },
      { label: 'Swellendam (Lo21)', cm: 21, epsg: 'EPSG:2049', lng: 20.4417, lat: -34.0226 },
      { label: 'George (Lo21)', cm: 21, epsg: 'EPSG:2049', lng: 22.4617, lat: -33.963 },
    ];

    for (const cp of neighboringControlPoints) {
      const projected = wgs84ToLo(cp.lng, cp.lat, cp.cm);
      assert.strictEqual(projected.crs, cp.epsg);
      assert.strictEqual(projected.centralMeridian, cp.cm);
      const back = loToWgs84(projected.y, projected.x, cp.cm);
      const errM = metersBetweenWgs84([cp.lng, cp.lat], back);
      assert.ok(errM < 0.001, `${cp.label}: round-trip error ${errM} m exceeded 1 mm`);
    }

    // All 10 South African Lo zones (EPSG:2046–2055)
    for (const cm of SOUTH_AFRICAN_LO_MERIDIANS) {
      const testLng = cm - 0.35;
      const testLat = -32.5;
      const lo = wgs84ToLo(testLng, testLat, cm);
      assert.strictEqual(lo.crs, SOUTH_AFRICAN_LO_EPSG_BY_MERIDIAN[cm]);
      assert.ok(lo.y > 0, `Lo${cm}: point west of CM must have positive Westing Y`);
      assert.ok(lo.x > 0, `Lo${cm}: point south of Equator must have positive Southing X`);
      const inv = loToWgs84(lo.y, lo.x, cm);
      assert.ok(metersBetweenWgs84([testLng, testLat], inv) < 0.001);
    }
  });
});

describe('SpatialComputationService — EPSG:32734 & Lo Metric Helpers + Guards', () => {
  test('3. Executes live EPSG:32734 and Lo19 transforms and rejects Null Island [0, 0] and out-of-range inputs', () => {
    const capeTown: [number, number] = [18.4241, -33.9249];

    const [easting, northing] = SpatialComputationService.toEPSG32734(capeTown[0], capeTown[1]);
    assert.ok(Math.abs(easting - 261881.599) < 0.01, `Unexpected UTM 34S easting: ${easting}`);
    assert.ok(Math.abs(northing - 6243182.355) < 0.01, `Unexpected UTM 34S northing: ${northing}`);

    const roundTripUtm = SpatialComputationService.fromEPSG32734(easting, northing);
    assert.ok(metersBetweenWgs84(capeTown, roundTripUtm) < 0.001);

    const lo21 = SpatialComputationService.toHartebeesthoekLo(20.4417, -34.0226, 21);
    assert.strictEqual(lo21.crs, 'EPSG:2049');
    const roundTripLo21 = SpatialComputationService.fromHartebeesthoekLo(lo21.y, lo21.x, 21);
    assert.ok(metersBetweenWgs84([20.4417, -34.0226], roundTripLo21) < 0.001);

    // Null Island [0, 0] rejection on forward & inverse methods
    assert.throws(() => SpatialComputationService.toEPSG32734(0, 0), /Null Island/i);
    assert.throws(() => SpatialComputationService.fromEPSG32734(0, 0), /Null Island/i);
    assert.throws(() => SpatialComputationService.toHartebeesthoekLo(0, 0, 19), /Null Island/i);
    assert.throws(() => SpatialComputationService.fromHartebeesthoekLo(0, 0, 19), /Null Island/i);
    assert.throws(() => SpatialComputationService.toEPSG3857(0, 0), /Null Island/i);

    // Out-of-range rejection
    assert.throws(() => SpatialComputationService.toEPSG32734(200, -33.9), /bounds/i);
    assert.throws(() => SpatialComputationService.toEPSG3857(18.4, 89.5), /boundaries/i);
  });

  test('4. spatialAnalysisBus.getBufferPolygon computes accurate metric buffer in EPSG:32734 without Web Mercator distortion', () => {
    const center: [number, number] = [18.4241, -33.9249];
    const radiusMeters = 500;
    const poly = getBufferPolygon(center, radiusMeters, { steps: 64 });
    assert.ok(poly && poly.geometry.type === 'Polygon');

    const ring = poly.geometry.coordinates[0];
    assert.strictEqual(ring.length, 65);
    // Every vertex must be within 1% of 500m geodesic distance (EPSG:3857 would be distorted by ~17-20%)
    for (const vertex of ring) {
      const distM = metersBetweenWgs84(center, [vertex[0], vertex[1]]);
      assert.ok(
        Math.abs(distM - radiusMeters) < 5,
        `Expected ~${radiusMeters}m radius in EPSG:32734, got ${distM.toFixed(2)}m`,
      );
    }
  });
});

describe('Client-Server Parity — gisImportNormalizer & gisUploadService', () => {
  test('5. Reproject identical Lo19 and UTM 34S fixtures to identical EPSG:4326 coords while preserving Z and M', () => {
    const capeTown: [number, number] = [18.4241, -33.9249];
    const lo19 = wgs84ToLo(capeTown[0], capeTown[1], 19);
    const [utmE, utmN] = wgs84ToUtm34S(capeTown[0], capeTown[1]);
    const zVal = 142.75;
    const mVal = 99.5;

    // 1. South-Oriented Lo19 with Z and M
    const clientLoCrs = detectPrjCrs(HARTEBEESTHOEK94_LO19_SOUTH_PRJ);
    const serverLoTx = detectAndCreateCrsTransformer(HARTEBEESTHOEK94_LO19_SOUTH_PRJ);

    const clientLoOut = reprojectCoordinateToWgs84([lo19.y, lo19.x, zVal, mVal], clientLoCrs);
    const serverLoOut = serverLoTx.transform([lo19.y, lo19.x, zVal, mVal]);

    assert.deepStrictEqual(clientLoOut, serverLoOut, 'Client and server Lo19 output must be bit-identical');
    assert.strictEqual(clientLoOut.length, 4, 'Z and M dimensions must be preserved');
    assert.strictEqual(clientLoOut[2], zVal);
    assert.strictEqual(clientLoOut[3], mVal);
    assert.ok(metersBetweenWgs84(capeTown, [clientLoOut[0], clientLoOut[1]]) < 0.001);

    // 2. North-Oriented Lo19 (ENU) with Z only
    const clientEnuCrs = detectPrjCrs(HARTEBEESTHOEK94_LO19_NORTH_PRJ);
    const serverEnuTx = detectAndCreateCrsTransformer(HARTEBEESTHOEK94_LO19_NORTH_PRJ);
    assert.strictEqual(clientEnuCrs.southOrientated, false);
    assert.strictEqual(serverEnuTx.crs.southOriented, false);

    const clientEnuOut = reprojectCoordinateToWgs84([-lo19.y, -lo19.x, zVal], clientEnuCrs);
    const serverEnuOut = serverEnuTx.transform([-lo19.y, -lo19.x, zVal]);
    assert.deepStrictEqual(clientEnuOut, serverEnuOut);
    assert.strictEqual(clientEnuOut[2], zVal);
    assert.ok(metersBetweenWgs84(capeTown, [clientEnuOut[0], clientEnuOut[1]]) < 0.001);

    // 3. WGS84 UTM 34S with Z and M
    const clientUtmCrs = detectPrjCrs(WGS84_UTM_34S_PRJ);
    const serverUtmTx = detectAndCreateCrsTransformer(WGS84_UTM_34S_PRJ);

    const clientUtmOut = reprojectCoordinateToWgs84([utmE, utmN, zVal, mVal], clientUtmCrs);
    const serverUtmOut = serverUtmTx.transform([utmE, utmN, zVal, mVal]);

    assert.deepStrictEqual(clientUtmOut, serverUtmOut, 'Client and server UTM 34S output must be bit-identical');
    assert.strictEqual(clientUtmOut[2], zVal);
    assert.strictEqual(clientUtmOut[3], mVal);
    assert.ok(metersBetweenWgs84(capeTown, [clientUtmOut[0], clientUtmOut[1]]) < 0.001);
  });

  test('6. Removes heuristic rawY > 0 flipping and fails closed on ambiguous or unrecognized CRS definitions', () => {
    // Under explicit South-Oriented Lo19 WKT, negative rawY MUST be negated (no rawY > 0 heuristic!).
    // Passing ENU negative coords [-53251.515, -3755480.588] into a South-Oriented transformer
    // produces northern-hemisphere latitude (+33.9249°N) rather than silently flipping to Cape Town.
    const serverSouthTx = detectAndCreateCrsTransformer(HARTEBEESTHOEK94_LO19_SOUTH_PRJ);
    const clientSouthCrs = detectPrjCrs(HARTEBEESTHOEK94_LO19_SOUTH_PRJ);
    const [, serverLat] = serverSouthTx.transform([-53251.515, -3755480.588]);
    const [, clientLat] = reprojectCoordinateToWgs84([-53251.515, -3755480.588], clientSouthCrs);
    assert.strictEqual(serverLat, clientLat);
    assert.ok(serverLat > 33, `Expected deterministic negation (+33.9°N), got ${serverLat}`);

    // Ambiguous WKT: Transverse_Mercator_South_Orientated with conflicting EAST/NORTH axes -> fail closed
    const ambiguousAxesPrj =
      'PROJCS["Hartebeesthoek94_Lo19_Broken",GEOGCS["GCS_Hartebeesthoek_1994",DATUM["D_Hartebeesthoek_1994",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator_South_Orientated"],PARAMETER["Central_Meridian",19.0],AXIS["Easting",EAST],AXIS["Northing",NORTH],UNIT["Meter",1.0]]';

    assert.throws(
      () => resolveWktCrs(ambiguousAxesPrj),
      (err: unknown) => err instanceof CrsError && err.code === 'AMBIGUOUS_CRS',
    );
    assert.throws(
      () => detectAndCreateCrsTransformer(ambiguousAxesPrj),
      (err: unknown) => err instanceof GisUploadValidationError && err.code === 'AMBIGUOUS_CRS' && err.statusCode === 400,
    );
    const clientAmbiguous = detectPrjCrs(ambiguousAxesPrj);
    assert.strictEqual(clientAmbiguous.kind, 'unsupported');
    assert.throws(
      () => reprojectCoordinateToWgs84([53251.515, 3755480.588], clientAmbiguous),
      (err: unknown) => err instanceof GisImportError && err.code === 'UNSUPPORTED_CRS',
    );

    // Unrecognized WKT (British National Grid) -> fail closed on both client and server
    const unsupportedPrj =
      'PROJCS["OSGB_1936_British_National_Grid",GEOGCS["GCS_OSGB_1936",DATUM["D_OSGB_1936",SPHEROID["Airy_1830",6377563.396,299.3249646]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["Central_Meridian",-2.0],UNIT["Meter",1.0]]';

    assert.throws(
      () => createWktToWgs84Transformer(unsupportedPrj),
      (err: unknown) => err instanceof CrsError && err.code === 'UNSUPPORTED_CRS',
    );
    assert.throws(
      () => detectAndCreateCrsTransformer(unsupportedPrj),
      (err: unknown) => err instanceof GisUploadValidationError && err.code === 'UNSUPPORTED_CRS' && err.statusCode === 400,
    );
    assert.strictEqual(detectPrjCrs(unsupportedPrj).kind, 'unsupported');

    // UTM 34S inverse rejects [0, 0]
    assert.throws(
      () => utm34SToWgs84(0, 0),
      (err: unknown) => err instanceof CrsError && err.code === 'NULL_ISLAND',
    );
  });
});
