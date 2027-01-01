/**
 * ============================================================
 * FILE: src/utils/__tests__/publicParcelHandoff.unit.test.ts
 * PURPOSE:
 *   Unit tests for pure, SSR-safe URL handoff builders in
 *   src/utils/publicParcelHandoff.ts.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMapPlanningHandoffPath,
  buildRatesHandoffPath,
  buildSecondDwellingHandoffPath,
  buildStrScreenerHandoffPath,
} from '@/utils/publicParcelHandoff';

describe('publicParcelHandoff pure URL builders', () => {
  it('buildMapPlanningHandoffPath falls back to /app/map when no parcel context is active', () => {
    assert.strictEqual(buildMapPlanningHandoffPath(), '/app/map');
    assert.strictEqual(buildMapPlanningHandoffPath({}), '/app/map');
    assert.strictEqual(
      buildMapPlanningHandoffPath({ erf: '   ', suburb: null, sg26: '' }),
      '/app/map'
    );
    assert.strictEqual(
      buildMapPlanningHandoffPath({}, { alwaysIncludePlanningTab: true }),
      '/app/map?tab=planning'
    );
  });

  it('buildMapPlanningHandoffPath preserves erf, allotmentArea, uppercased sg26, and tab=planning', () => {
    const fullHref = buildMapPlanningHandoffPath({
      erf: ' 1029 ',
      suburb: ' Retreat ',
      sg26: 'c01600070000102900000',
    });
    assert.strictEqual(
      fullHref,
      '/app/map?erf=1029&allotmentArea=Retreat&sg26=C01600070000102900000&tab=planning'
    );
    assert.ok(!fullHref.includes('suburb='), 'Must not emit legacy suburb param on /app/map handoffs');

    assert.strictEqual(
      buildMapPlanningHandoffPath({
        erf: '4567',
        suburb: 'PAARDEN EILAND',
      }),
      '/app/map?erf=4567&allotmentArea=PAARDEN+EILAND&tab=planning'
    );

    assert.strictEqual(
      buildMapPlanningHandoffPath({
        sg26: 'c01600070000102900000',
      }),
      '/app/map?sg26=C01600070000102900000&tab=planning'
    );
  });

  it('buildRatesHandoffPath composes canonical /rates URLs with live val, erf, and suburb', () => {
    assert.strictEqual(buildRatesHandoffPath(), '/rates');
    assert.strictEqual(
      buildRatesHandoffPath({
        val: 4_850_000,
        erf: '1234',
        suburb: 'SEA POINT',
      }),
      '/rates?val=4850000&erf=1234&suburb=SEA+POINT'
    );
    assert.strictEqual(
      buildRatesHandoffPath({
        erf: '1029',
        suburb: 'Retreat',
      }),
      '/rates?erf=1029&suburb=Retreat'
    );
  });

  it('buildStrScreenerHandoffPath composes canonical /str-screener URLs with live val, erf, and suburb', () => {
    assert.strictEqual(buildStrScreenerHandoffPath(), '/str-screener');
    assert.strictEqual(
      buildStrScreenerHandoffPath({
        val: 6_250_000,
        erf: '1234',
        suburb: 'SEA POINT',
      }),
      '/str-screener?val=6250000&erf=1234&suburb=SEA+POINT'
    );
  });

  it('buildSecondDwellingHandoffPath composes canonical /second-dwelling URLs with parcel context', () => {
    assert.strictEqual(buildSecondDwellingHandoffPath(), '/second-dwelling');
    assert.strictEqual(
      buildSecondDwellingHandoffPath({
        zone: 'SR1',
        area: 650,
        sg26: 'c01600070000102900000',
        erf: '1029',
        suburb: 'Retreat',
      }),
      '/second-dwelling?zone=SR1&area=650&sg26=C01600070000102900000&erf=1029&suburb=Retreat'
    );
  });
});
