/**
 * ============================================================
 * FILE: src/utils/__tests__/inclusionaryScreenerUrl.unit.test.ts
 * PURPOSE:
 *   Unit tests for /inclusionary-housing URL query-parameter parsing,
 *   non-PII path serialization, and indicative SHRZ corridor reference
 *   coordinate resolution.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInclusionaryScreenerPath,
  buildInclusionaryScreenerSearchParams,
  getShrzCorridorReferenceCoord,
  parseInclusionaryArea,
  parseInclusionaryBonus,
  parseInclusionaryCorridor,
  parseInclusionaryParkingZone,
  parseInclusionarySetAside,
  parseInclusionaryZone,
} from '@/utils/inclusionaryScreenerUrl';
import { COCT_SHRZ_BOUNDARIES } from '@/data/coctShrzBoundaries';
import { InclusionaryIncentiveService } from '@/services/planning/InclusionaryIncentiveService';

describe('inclusionaryScreenerUrl pure helpers', () => {
  it('parses valid DMS 2015 zones, areas, set-aside %, bonus %, parking zones, and corridors', () => {
    assert.strictEqual(parseInclusionaryZone('gr4'), 'GR4');
    assert.strictEqual(parseInclusionaryZone('MU2: Mixed Use 2'), 'MU2');
    assert.strictEqual(parseInclusionaryZone('invalid zone!'), undefined);

    assert.strictEqual(parseInclusionaryArea('1250.4'), 1250);
    assert.strictEqual(parseInclusionaryArea('0'), undefined);
    assert.strictEqual(parseInclusionaryArea('-100'), undefined);

    assert.strictEqual(parseInclusionarySetAside('25'), 25);
    assert.strictEqual(parseInclusionarySetAside('150'), undefined);

    assert.strictEqual(parseInclusionaryBonus('30'), 30);
    assert.strictEqual(parseInclusionaryBonus('-5'), undefined);

    assert.strictEqual(parseInclusionaryParkingZone('pt1'), 'PT1');
    assert.strictEqual(parseInclusionaryParkingZone('PT2'), 'PT2');
    assert.strictEqual(parseInclusionaryParkingZone('standard'), 'Standard');
    assert.strictEqual(parseInclusionaryParkingZone('unknown'), undefined);

    assert.strictEqual(
      parseInclusionaryCorridor('shrz-cct-inner-city-woodstock'),
      'shrz-cct-inner-city-woodstock'
    );
    assert.strictEqual(parseInclusionaryCorridor('none'), 'none');
    assert.strictEqual(parseInclusionaryCorridor('bogus-corridor'), undefined);
  });

  it('builds canonical non-PII /inclusionary-housing query paths without email or personal data', () => {
    const path = buildInclusionaryScreenerPath({
      erf: '1234',
      suburb: 'Woodstock',
      zone: 'MU2',
      area: 1800,
      setAside: 20,
      bonus: 30,
      parking: 'PT1',
      corridor: 'shrz-cct-inner-city-woodstock',
    });

    assert.strictEqual(
      path,
      '/inclusionary-housing?erf=1234&suburb=Woodstock&zone=MU2&area=1800&setAside=20&bonus=30&parking=PT1&corridor=shrz-cct-inner-city-woodstock'
    );

    const params = buildInclusionaryScreenerSearchParams({
      erf: '1234',
      suburb: 'Woodstock',
      corridor: 'none',
    });
    assert.strictEqual(params.get('corridor'), null);
    assert.strictEqual(params.get('email'), null);
    assert.strictEqual(params.get('buyerEmail'), null);
  });

  it('resolves every COCT_SHRZ_BOUNDARIES corridor to a valid WGS84 point inside that exact corridor and returns null for none/unknown', () => {
    for (const corridor of COCT_SHRZ_BOUNDARIES) {
      const coord = getShrzCorridorReferenceCoord(corridor.id);
      assert.ok(coord, `Expected valid reference coordinate for ${corridor.id}`);
      const eligibility = InclusionaryIncentiveService.checkShrzEligibility(coord);
      assert.strictEqual(eligibility.isEligible, true);
      assert.strictEqual(eligibility.zoneId, corridor.id);
    }

    assert.strictEqual(getShrzCorridorReferenceCoord('none'), null);
    assert.strictEqual(getShrzCorridorReferenceCoord(''), null);
    assert.strictEqual(getShrzCorridorReferenceCoord('does-not-exist'), null);
  });
});
