/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ComparePage.url.unit.test.ts
 * PURPOSE:
 *   Unit tests for `/app/compare` `?erfs` query parameter parsing and
 *   canonical share URL serialization.
 *
 * HARNESS: node:test + assert/strict.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_COMPARE_ITEMS } from '@/contexts/CompareContext';
import { parseCompareErfsParam, buildCompareShareUrl } from '../ComparePage';

describe('ComparePage ?erfs URL helpers', () => {
  it('parses comma-separated parcel IDs, trims whitespace, deduplicates, and enforces MAX_COMPARE_ITEMS', () => {
    assert.deepStrictEqual(parseCompareErfsParam(null), []);
    assert.deepStrictEqual(parseCompareErfsParam(''), []);
    assert.deepStrictEqual(parseCompareErfsParam(' , , '), []);
    assert.deepStrictEqual(
      parseCompareErfsParam(' 101 , 102, 101 , cct-103, 104, 105 '),
      ['101', '102', 'cct-103', '104'].slice(0, MAX_COMPARE_ITEMS)
    );
  });

  it('builds a canonical share URL preserving unrelated query params and removing erfs when empty', () => {
    const existing = new URLSearchParams('ref=email&erfs=old');
    const populated = buildCompareShareUrl(
      'https://capewise.app',
      '/app/compare',
      existing,
      ['101', '202', '101']
    );
    assert.strictEqual(populated, 'https://capewise.app/app/compare?ref=email&erfs=101%2C202');

    const cleared = buildCompareShareUrl('https://capewise.app', '/app/compare', existing, []);
    assert.strictEqual(cleared, 'https://capewise.app/app/compare?ref=email');
  });
});
