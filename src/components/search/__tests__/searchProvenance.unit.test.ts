/**
 * ============================================================
 * FILE: src/components/search/__tests__/searchProvenance.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying searchProvenance.ts never labels synthetic seeds,
 *   offline cached suburb shards, stale records, or geocoded places as
 *   DataConfidenceTier.VERIFIED, and formats cached sync dates truthfully.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../searchProvenance.ts
 *   - ../../../types/confidence.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatOfflineSyncBadgeLabel,
  resolveSearchHitConfidenceTier,
  resolveSearchHitSourceLabel,
} from '../searchProvenance.ts';
import { DataConfidenceTier } from '../../../types/confidence.ts';

describe('searchProvenance confidence & cached badge classification', () => {
  it('never classifies offline, cached, stale, or synthetic hits as VERIFIED', () => {
    assert.equal(
      resolveSearchHitConfidenceTier({
        id: 'cct-2045',
        isOffline: true,
        _isInstantCadastre: true,
        provenance: 'offline_cadastre',
        sg26Code: 'C01600070000204500000',
      }),
      DataConfidenceTier.ESTIMATED
    );

    assert.equal(
      resolveSearchHitConfidenceTier({
        id: 'wcgp-1029',
        status: 'demo',
        isSynthetic: true,
        provenance: 'synthetic_seed_fixture',
      }),
      DataConfidenceTier.ESTIMATED
    );

    assert.equal(
      resolveSearchHitConfidenceTier({
        id: 'cct-2045',
        status: 'statutory_verified',
        isStale: true,
      }),
      DataConfidenceTier.ESTIMATED
    );

    assert.equal(
      resolveSearchHitConfidenceTier({
        id: 'erf-direct-1029',
        status: 'synthetic_erf',
      }),
      DataConfidenceTier.ESTIMATED
    );

    assert.equal(
      resolveSearchHitConfidenceTier({
        id: 'place-1',
        _isGooglePlace: true,
      }),
      DataConfidenceTier.ESTIMATED
    );
  });

  it('classifies live non-offline, non-stale statutory_verified hits as VERIFIED', () => {
    assert.equal(
      resolveSearchHitConfidenceTier({
        id: 'cct-2045',
        status: 'statutory_verified',
        isOffline: false,
        isStale: false,
      }),
      DataConfidenceTier.VERIFIED
    );
  });

  it('formats honest cached-provenance badge labels with sync date and staleness', () => {
    const freshHit = {
      isOffline: true,
      syncedAt: Date.parse('2026-12-15T10:00:00Z'),
      isStale: false,
    };
    assert.equal(formatOfflineSyncBadgeLabel(freshHit), 'Cached · 2026-12-15');
    assert.equal(resolveSearchHitSourceLabel(freshHit), 'Offline Suburb Shard (Cached)');

    const staleHit = {
      isOffline: true,
      updatedAt: '2026-10-01T00:00:00Z',
      isStale: true,
    };
    assert.equal(formatOfflineSyncBadgeLabel(staleHit), 'Cached (Stale · 2026-10-01)');
    assert.equal(resolveSearchHitSourceLabel(staleHit), 'Offline Suburb Shard (Stale)');
  });
});
