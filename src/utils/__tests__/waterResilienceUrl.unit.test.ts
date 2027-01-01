/**
 * ============================================================
 * FILE: src/utils/__tests__/waterResilienceUrl.unit.test.ts
 * PURPOSE:
 *   Unit tests for pure URL query-parameter parsing and canonical link
 *   building in src/utils/waterResilienceUrl.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWaterResiliencePath,
  buildWaterResilienceSearchParams,
  parseWaterResilienceCapex,
  parseWaterResilienceKl,
  parseWaterResilienceMeterSize,
  parseWaterResilienceScope,
  parseWaterResilienceWaterSource,
} from '@/utils/waterResilienceUrl';

describe('waterResilienceUrl', () => {
  it('parses valid kl, capex, meter, water source, and scope query values', () => {
    assert.strictEqual(parseWaterResilienceKl('18.5'), 18.5);
    assert.strictEqual(parseWaterResilienceKl('0'), 0);
    assert.strictEqual(parseWaterResilienceCapex('85000'), 85000);
    assert.strictEqual(parseWaterResilienceMeterSize('25'), 25);
    assert.strictEqual(parseWaterResilienceWaterSource('BOTH'), 'both');
    assert.strictEqual(parseWaterResilienceWaterSource('borehole'), 'borehole');
    assert.strictEqual(parseWaterResilienceScope('provincial'), 'provincial');
  });

  it('rejects out-of-range or malformed query values cleanly', () => {
    assert.strictEqual(parseWaterResilienceKl('-2'), undefined);
    assert.strictEqual(parseWaterResilienceKl('9999'), undefined);
    assert.strictEqual(parseWaterResilienceKl('abc'), undefined);
    assert.strictEqual(parseWaterResilienceCapex('-100'), undefined);
    assert.strictEqual(parseWaterResilienceMeterSize('18'), undefined);
    assert.strictEqual(parseWaterResilienceWaterSource('wellpoint'), undefined);
    assert.strictEqual(parseWaterResilienceScope('national'), undefined);
  });

  it('builds canonical URLSearchParams and shareable /water-resilience paths', () => {
    const params = buildWaterResilienceSearchParams({
      suburb: 'Philippi',
      kl: 22.5,
      water: 'both',
      capex: 95000,
      meter: 20,
      erf: '4512',
      scope: 'coct',
    });

    assert.strictEqual(params.get('suburb'), 'Philippi');
    assert.strictEqual(params.get('kl'), '22.5');
    assert.strictEqual(params.get('water'), 'both');
    assert.strictEqual(params.get('capex'), '95000');
    assert.strictEqual(params.get('meter'), '20');
    assert.strictEqual(params.get('erf'), '4512');
    assert.strictEqual(params.get('scope'), 'coct');

    const path = buildWaterResiliencePath({
      suburb: 'Stellenbosch',
      kl: 30,
      water: 'borehole',
      scope: 'provincial',
    });
    assert.strictEqual(
      path,
      '/water-resilience?suburb=Stellenbosch&kl=30&water=borehole&scope=provincial'
    );

    assert.strictEqual(buildWaterResiliencePath({}), '/water-resilience');
  });
});
