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
import {
  parseCompareErfsParam,
  parseCompareWeightsParam,
  buildCompareShareUrl,
} from '../ComparePage';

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

  it('encodes and restores scenario weights alongside ?erfs= with clamping and defaults', () => {
    const baseParams = new URLSearchParams('ref=committee');
    const shareUrl = buildCompareShareUrl(
      'https://capewise.app',
      '/app/compare',
      baseParams,
      ['101', '202', '303'],
      { extent: 5, affordability: 1, evidence: 4 }
    );

    const parsedUrl = new URL(shareUrl);
    assert.deepStrictEqual(parseCompareErfsParam(parsedUrl.searchParams.get('erfs')), [
      '101',
      '202',
      '303',
    ]);
    assert.deepStrictEqual(parseCompareWeightsParam(parsedUrl.searchParams), {
      extent: 5,
      affordability: 1,
      evidence: 4,
    });

    // Clamps out-of-range and falls back on invalid/missing weight values
    const noisy = new URLSearchParams('w_extent=99&w_affordability=-3&w_evidence=abc');
    assert.deepStrictEqual(parseCompareWeightsParam(noisy), {
      extent: 5,
      affordability: 0,
      evidence: 3,
    });

    // Removes weight params when parcel list is cleared with weights passed
    const cleared = buildCompareShareUrl(
      'https://capewise.app',
      '/app/compare',
      parsedUrl.searchParams,
      [],
      { extent: 5, affordability: 1, evidence: 4 }
    );
    assert.strictEqual(cleared, 'https://capewise.app/app/compare?ref=committee');
  });
});
