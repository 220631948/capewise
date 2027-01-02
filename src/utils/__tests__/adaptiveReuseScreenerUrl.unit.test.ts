/**
 * ============================================================
 * FILE: src/utils/__tests__/adaptiveReuseScreenerUrl.unit.test.ts
 * PURPOSE:
 *   Unit tests for pure /adaptive-reuse URL query-parameter parsing,
 *   fail-closed missing/invalid zoning handling, non-PII serialization,
 *   and canonical shareable link construction.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdaptiveReusePath,
  buildAdaptiveReuseSearchParams,
  parseAdaptiveReuseDcCredit,
  parseAdaptiveReuseDepth,
  parseAdaptiveReuseParkingZone,
  parseAdaptiveReuseSearchParams,
  parseAdaptiveReuseUdzMode,
  parseAdaptiveReuseZoning,
} from '@/utils/adaptiveReuseScreenerUrl';

describe('adaptiveReuseScreenerUrl', () => {
  it('never fabricates a default zoning code when missing or malformed', () => {
    assert.strictEqual(parseAdaptiveReuseZoning(null), undefined);
    assert.strictEqual(parseAdaptiveReuseZoning(''), undefined);
    assert.strictEqual(parseAdaptiveReuseZoning('   '), undefined);
    assert.strictEqual(parseAdaptiveReuseZoning('INVALID_ZONE_12345'), undefined);
    assert.strictEqual(parseAdaptiveReuseZoning('gb7'), 'GB7');
    assert.strictEqual(parseAdaptiveReuseZoning(' mu2 '), 'MU2');
  });

  it('parses all supported non-PII parameters accurately', () => {
    const params = new URLSearchParams(
      'zone=gb7&gla=6500&retGla=500&units=85&depth=13.5&parking=pt2&dcCredit=0&capex=75000000&udzMode=developer_purchase&erf=1234&suburb=Cape%20Town%20CBD&sg26=c01600070000123400000',
    );
    const parsed = parseAdaptiveReuseSearchParams(params);

    assert.deepStrictEqual(parsed, {
      zone: 'GB7',
      gla: 6500,
      retGla: 500,
      units: 85,
      depth: 13.5,
      parking: 'PT2',
      dcCredit: false,
      capex: 75_000_000,
      udzMode: 'developer_purchase',
      erf: '1234',
      suburb: 'Cape Town CBD',
      sg26: 'C01600070000123400000',
    });
  });

  it('rejects out-of-range numeric values and invalid enum values', () => {
    const params = new URLSearchParams(
      'gla=-50&retGla=9999999&units=-3&depth=0&parking=UNKNOWN&dcCredit=maybe&capex=-1&udzMode=invalid',
    );
    const parsed = parseAdaptiveReuseSearchParams(params);

    assert.strictEqual(parsed.gla, undefined);
    assert.strictEqual(parsed.retGla, undefined);
    assert.strictEqual(parsed.units, undefined);
    assert.strictEqual(parsed.depth, undefined);
    assert.strictEqual(parsed.parking, undefined);
    assert.strictEqual(parsed.dcCredit, undefined);
    assert.strictEqual(parsed.capex, undefined);
    assert.strictEqual(parsed.udzMode, undefined);
    assert.strictEqual(parseAdaptiveReuseDepth('65'), undefined);
    assert.strictEqual(parseAdaptiveReuseParkingZone('standard'), 'STANDARD');
    assert.strictEqual(parseAdaptiveReuseDcCredit('true'), true);
    assert.strictEqual(parseAdaptiveReuseUdzMode('direct_cost'), 'direct_cost');
  });

  it('builds canonical /adaptive-reuse paths and strips unknown/PII fields', () => {
    const input = {
      zone: 'mu2',
      gla: 5000,
      retGla: 250,
      units: 60,
      depth: 14,
      parking: 'PT1' as const,
      dcCredit: true,
      capex: 60_000_000,
      udzMode: 'direct_cost' as const,
      erf: '4021',
      suburb: 'Woodstock',
      sg26: 'c01600070000402100000',
      buyerEmail: 'owner@example.com',
      ownerName: 'Jane Doe',
    };

    const path = buildAdaptiveReusePath(input);
    assert.ok(path.startsWith('/adaptive-reuse?'));
    assert.ok(!path.includes('buyerEmail'), 'URL must never serialize buyerEmail');
    assert.ok(!path.includes('ownerName'), 'URL must never serialize ownerName');
    assert.ok(!path.includes('owner@example.com'), 'URL must never leak email PII');

    const roundTripped = parseAdaptiveReuseSearchParams(
      buildAdaptiveReuseSearchParams(input),
    );
    assert.strictEqual(roundTripped.zone, 'MU2');
    assert.strictEqual(roundTripped.gla, 5000);
    assert.strictEqual(roundTripped.retGla, 250);
    assert.strictEqual(roundTripped.units, 60);
    assert.strictEqual(roundTripped.depth, 14);
    assert.strictEqual(roundTripped.parking, 'PT1');
    assert.strictEqual(roundTripped.dcCredit, true);
    assert.strictEqual(roundTripped.capex, 60_000_000);
    assert.strictEqual(roundTripped.udzMode, 'direct_cost');
    assert.strictEqual(roundTripped.erf, '4021');
    assert.strictEqual(roundTripped.suburb, 'Woodstock');
    assert.strictEqual(roundTripped.sg26, 'C01600070000402100000');
  });

  it('returns bare /adaptive-reuse when no parameters are set', () => {
    assert.strictEqual(buildAdaptiveReusePath({}), '/adaptive-reuse');
  });
});
