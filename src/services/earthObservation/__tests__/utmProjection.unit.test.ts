/**
 * ============================================================
 * FILE: src/services/earthObservation/__tests__/utmProjection.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared WGS84 forward Transverse Mercator helper
 *   (projectWgs84TransverseMercator) and its consumers (wgs84ToUtm and
 *   wgs84ToLo19).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  projectWgs84TransverseMercator,
  wgs84ToUtm,
} from '../utmProjection.ts';
import { wgs84ToLo19 } from '../../coordinateTransformService.ts';

describe('projectWgs84TransverseMercator', () => {
  it('projects Cape Town City Hall [18.4241, -33.9249] accurately into Lo19 metric coordinates', () => {
    const [easting, northing] = projectWgs84TransverseMercator(18.4241, -33.9249, {
      centralMeridianDeg: 19.0,
      scaleFactor: 1.0,
      falseEasting: 0,
      falseNorthing: 0,
    });

    assert.ok(Math.abs(easting - -53251.5149) < 0.01, `unexpected easting: ${easting}`);
    assert.ok(Math.abs(northing - -3755480.5879) < 0.01, `unexpected northing: ${northing}`);
  });

  it('matches wgs84ToLo19 South-Oriented EPSG:2048 coordinates (Y = -easting, X = -northing)', () => {
    const [easting, northing] = projectWgs84TransverseMercator(18.4241, -33.9249, {
      centralMeridianDeg: 19.0,
      scaleFactor: 1.0,
      falseEasting: 0,
      falseNorthing: 0,
    });
    const lo19 = wgs84ToLo19(18.4241, -33.9249);

    assert.equal(lo19.crs, 'EPSG:2048');
    assert.equal(lo19.centralMeridian, 19);
    assert.ok(Math.abs(lo19.y - -easting) < 0.01, `unexpected Lo19 Y: ${lo19.y}`);
    assert.ok(Math.abs(lo19.x - -northing) < 0.01, `unexpected Lo19 X: ${lo19.x}`);
  });

  it('matches wgs84ToUtm for UTM zone 34S (EPSG:32734)', () => {
    const direct = projectWgs84TransverseMercator(18.4241, -33.9249, {
      centralMeridianDeg: 21.0,
      scaleFactor: 0.9996,
      falseEasting: 500_000.0,
      falseNorthing: 10_000_000.0,
    });
    const utm = wgs84ToUtm(18.4241, -33.9249, 32734);

    assert.deepEqual(direct, utm);
  });

  it('preserves Null Island and invalid coordinate rejection in wgs84ToLo19', () => {
    assert.throws(
      () => wgs84ToLo19(0, 0),
      /Null Island \[0,0\] rejected/,
    );
    assert.throws(
      () => wgs84ToLo19(Number.NaN, -33.9249),
      /exceed valid WGS84 bounds/,
    );
  });
});
