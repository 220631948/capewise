/**
 * ============================================================
 * FILE: src/utils/__tests__/solarPosition.unit.test.ts
 * PURPOSE:
 *   Unit tests for pure-TypeScript astronomical solar calculator
 *   src/utils/solarPosition.ts. Verifies Cape Town sunrise/sunset,
 *   golden-hour/blue-hour ordering, solar azimuth/elevation accuracy,
 *   and strict EPSG:4326 / Null-Island coordinate guardrails.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  azimuthToCompassDirection,
  calculateDailySolarWindows,
  calculateSolarPosition,
} from '../solarPosition';

const CAPE_TOWN_BOWL: [number, number] = [18.4241, -33.9249];

describe('solarPosition', () => {
  it('computes accurate summer solstice solar windows for Cape Town (SAST)', () => {
    const schedule = calculateDailySolarWindows(CAPE_TOWN_BOWL, '2026-12-21');

    assert.equal(schedule.dateIso, '2026-12-21');
    assert.equal(schedule.timezoneLabel, 'SAST (UTC+2)');
    assert.ok(schedule.sunriseLocalSast, 'sunrise must be computed');
    assert.ok(schedule.sunsetLocalSast, 'sunset must be computed');
    assert.ok(schedule.morningBlueHour.startLocalSast);
    assert.ok(schedule.morningGoldenHour.endLocalSast);
    assert.ok(schedule.eveningGoldenHour.startLocalSast);
    assert.ok(schedule.eveningBlueHour.endLocalSast);

    // Cape Town summer solstice: sunrise ~05:30, sunset ~19:55, daylight ~14.4h
    assert.ok(
      schedule.sunriseLocalSast >= '05:15' && schedule.sunriseLocalSast <= '05:45',
      `expected summer sunrise around 05:30 SAST, got ${schedule.sunriseLocalSast}`,
    );
    assert.ok(
      schedule.sunsetLocalSast >= '19:40' && schedule.sunsetLocalSast <= '20:10',
      `expected summer sunset around 19:55 SAST, got ${schedule.sunsetLocalSast}`,
    );
    assert.ok(
      (schedule.daylightDurationMinutes ?? 0) > 840,
      'summer solstice daylight in Cape Town exceeds 14 hours',
    );
    // Solar noon elevation in Cape Town on Dec 21 is ~79.5° (high northern sun)
    assert.ok(
      schedule.solarNoonPosition.elevationDegrees > 75 &&
        schedule.solarNoonPosition.elevationDegrees < 84,
      `expected summer noon elevation ~79.5°, got ${schedule.solarNoonPosition.elevationDegrees}`,
    );
    assert.equal(schedule.hourlyTrack.length, 14);
  });

  it('computes accurate winter solstice solar windows for Cape Town (SAST)', () => {
    const schedule = calculateDailySolarWindows(CAPE_TOWN_BOWL, '2026-06-21');

    assert.ok(schedule.sunriseLocalSast);
    assert.ok(schedule.sunsetLocalSast);
    // Cape Town winter solstice: sunrise ~07:50, sunset ~17:45, daylight ~9.9h
    assert.ok(
      schedule.sunriseLocalSast >= '07:35' && schedule.sunriseLocalSast <= '08:05',
      `expected winter sunrise around 07:51 SAST, got ${schedule.sunriseLocalSast}`,
    );
    assert.ok(
      schedule.sunsetLocalSast >= '17:30' && schedule.sunsetLocalSast <= '18:00',
      `expected winter sunset around 17:45 SAST, got ${schedule.sunsetLocalSast}`,
    );
    assert.ok(
      (schedule.daylightDurationMinutes ?? 0) > 570 &&
        (schedule.daylightDurationMinutes ?? 0) < 620,
      'winter solstice daylight in Cape Town is ~9.9 hours',
    );
    // Winter solar noon elevation in Cape Town is ~32.6° due North
    assert.ok(
      schedule.solarNoonPosition.elevationDegrees > 30 &&
        schedule.solarNoonPosition.elevationDegrees < 36,
      `expected winter noon elevation ~32.6°, got ${schedule.solarNoonPosition.elevationDegrees}`,
    );
    assert.equal(schedule.solarNoonPosition.compassDirection, 'N');
  });

  it('enforces chronological ordering of blue hour, golden hour, sunrise, and sunset', () => {
    const schedule = calculateDailySolarWindows(CAPE_TOWN_BOWL, '2026-03-21');

    assert.ok(schedule.morningBlueHour.startIso! < schedule.morningGoldenHour.startIso!);
    assert.ok(schedule.morningGoldenHour.startIso! < schedule.sunriseIso!);
    assert.ok(schedule.sunriseIso! < schedule.morningGoldenHour.endIso!);
    assert.ok(schedule.morningGoldenHour.endIso! < schedule.solarNoonIso);
    assert.ok(schedule.solarNoonIso < schedule.eveningGoldenHour.startIso!);
    assert.ok(schedule.eveningGoldenHour.startIso! < schedule.sunsetIso!);
    assert.ok(schedule.sunsetIso! < schedule.eveningGoldenHour.endIso!);
    assert.ok(schedule.eveningGoldenHour.endIso! < schedule.eveningBlueHour.endIso!);
  });

  it('rejects Null Island [0, 0], non-finite coordinates, out-of-range coordinates, and bad dates', () => {
    assert.throws(() => calculateDailySolarWindows([0, 0], '2026-03-21'));
    assert.throws(() => calculateDailySolarWindows([0.00001, -0.00001], '2026-03-21'));
    assert.throws(() => calculateDailySolarWindows([Number.NaN, -33.92], '2026-03-21'));
    assert.throws(() => calculateDailySolarWindows([190, -33.92], '2026-03-21'));
    assert.throws(() => calculateDailySolarWindows(CAPE_TOWN_BOWL, '2026-02-30'));
    assert.throws(() => calculateSolarPosition([0, 0], new Date('2026-03-21T10:00:00Z')));
  });

  it('maps solar azimuth degrees to compass cardinal directions', () => {
    assert.equal(azimuthToCompassDirection(0), 'N');
    assert.equal(azimuthToCompassDirection(90), 'E');
    assert.equal(azimuthToCompassDirection(180), 'S');
    assert.equal(azimuthToCompassDirection(270), 'W');
  });
});
