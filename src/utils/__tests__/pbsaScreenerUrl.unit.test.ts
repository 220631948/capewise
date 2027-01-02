/**
 * ============================================================
 * FILE: src/utils/__tests__/pbsaScreenerUrl.unit.test.ts
 * PURPOSE:
 *   Unit tests for pure PBSA screener URL query-parameter parsing and
 *   serialization (src/utils/pbsaScreenerUrl.ts).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPbsaScreenerPath,
  buildPbsaScreenerSearchParams,
  parsePbsaAcademicMonths,
  parsePbsaBeds,
  parsePbsaMonthlyRent,
  parsePbsaNsfasCap,
  parsePbsaOpexRatio,
  parsePbsaParkingZone,
  parsePbsaRequestedUse,
  parsePbsaValuation,
  parsePbsaZone,
} from '../pbsaScreenerUrl';

describe('pbsaScreenerUrl — fail-closed parsing and shareable URL serialization', () => {
  it('returns undefined for blank or invalid inputs without fabricating defaults', () => {
    assert.strictEqual(parsePbsaZone(null), undefined);
    assert.strictEqual(parsePbsaZone(''), undefined);
    assert.strictEqual(parsePbsaZone('invalid zone 12345'), undefined);
    assert.strictEqual(parsePbsaValuation('-500'), undefined);
    assert.strictEqual(parsePbsaBeds('0'), undefined);
    assert.strictEqual(parsePbsaBeds('1001'), undefined);
    assert.strictEqual(parsePbsaBeds('12.5'), undefined);
    assert.strictEqual(parsePbsaMonthlyRent('0'), undefined);
    assert.strictEqual(parsePbsaAcademicMonths('13'), undefined);
    assert.strictEqual(parsePbsaOpexRatio('101'), undefined);
    assert.strictEqual(parsePbsaParkingZone('PT3'), undefined);
    assert.strictEqual(parsePbsaRequestedUse('Hotel'), undefined);
    assert.strictEqual(parsePbsaNsfasCap(''), undefined);
    assert.strictEqual(parsePbsaNsfasCap('0'), undefined);
  });

  it('round-trips valid PBSA scenario parameters cleanly', () => {
    const path = buildPbsaScreenerPath({
      erf: '456',
      suburb: 'Rondebosch',
      sg26: 'c01600000000045600000',
      zone: 'GR5 - General Residential 5',
      val: 12_000_000,
      beds: 40,
      rent: 5200,
      months: 10,
      opex: 30,
      parking: 'PT1',
      use: 'Boarding house',
      nsfas: 50_000,
    });

    assert.ok(path.startsWith('/pbsa-screener?'));
    const params = new URLSearchParams(path.split('?')[1]);
    assert.strictEqual(params.get('erf'), '456');
    assert.strictEqual(params.get('suburb'), 'Rondebosch');
    assert.strictEqual(params.get('sg26'), 'C01600000000045600000');
    assert.strictEqual(parsePbsaZone(params.get('zone')), 'GR5');
    assert.strictEqual(parsePbsaValuation(params.get('val')), 12_000_000);
    assert.strictEqual(parsePbsaBeds(params.get('beds')), 40);
    assert.strictEqual(parsePbsaMonthlyRent(params.get('rent')), 5200);
    assert.strictEqual(parsePbsaAcademicMonths(params.get('months')), 10);
    assert.strictEqual(parsePbsaOpexRatio(params.get('opex')), 30);
    assert.strictEqual(parsePbsaParkingZone(params.get('parking')), 'PT1');
    assert.strictEqual(parsePbsaRequestedUse(params.get('use')), 'Boarding house');
    assert.strictEqual(parsePbsaNsfasCap(params.get('nsfas')), 50_000);
  });

  it('omits optional NSFAS cap and empty fields from serialized query params', () => {
    const params = buildPbsaScreenerSearchParams({
      zone: null,
      nsfas: null,
      beds: null,
    });
    assert.strictEqual(params.toString(), '');
    assert.strictEqual(buildPbsaScreenerPath({}), '/pbsa-screener');
  });
});
