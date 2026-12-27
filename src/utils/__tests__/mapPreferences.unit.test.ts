/**
 * ============================================================
 * FILE: src/utils/__tests__/mapPreferences.unit.test.ts
 * PURPOSE:
 *   Unit tests for shared map preference constants and helpers
 *   (zoom validation without < 13 clamping, startup layer capping,
 *   defaultViews fallback order, and friendly source name lookup).
 *
 * RESPONSIBILITIES:
 *   - Verify resolveDefaultMapZoom honors finite integers across 1–20
 *   - Verify parseDefaultZoomInput rejects out-of-range and non-integer inputs
 *   - Verify resolvePreferredLayers aligns with MapPage defaultViews fallback
 *   - Verify getStartupLayers enforces CRITICAL_LAYER_COUNT (5)
 *   - Verify formatLayerDisplayName maps VERIFIED_SOURCES IDs to friendly names
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for src/utils/mapPreferences.ts.
 *
 * KEY ELEMENTS:
 *   - node:test + node:assert/strict
 *   - Imports from @/utils/mapPreferences and @/hooks/useSourceCatalog
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/utils/mapPreferences
 *
 * DATA FLOW:
 *   Input: Synthetic zoom values, layer ID arrays, and source catalog fixtures
 *   Output: Assertions on resolved zoom, capped layer arrays, and labels
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added initial unit test suite for shared mapPreferences helpers.
 *
 * AI AGENT NOTES:
 *   - Pure Node test; no DOM or Firebase emulator required.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CRITICAL_LAYER_COUNT,
  MIN_DEFAULT_ZOOM,
  MAX_DEFAULT_ZOOM,
  FALLBACK_DEFAULT_ZOOM,
  resolveDefaultMapZoom,
  parseDefaultZoomInput,
  resolvePreferredLayers,
  getStartupLayers,
  formatLayerDisplayName,
} from '@/utils/mapPreferences';

describe('mapPreferences constants', () => {
  it('defines CRITICAL_LAYER_COUNT as 5 and zoom bounds as 1–20', () => {
    assert.equal(CRITICAL_LAYER_COUNT, 5);
    assert.equal(MIN_DEFAULT_ZOOM, 1);
    assert.equal(MAX_DEFAULT_ZOOM, 20);
    assert.equal(FALLBACK_DEFAULT_ZOOM, 14);
  });
});

describe('resolveDefaultMapZoom', () => {
  it('honors every integer zoom from 1 to 20 without clamping values below 13', () => {
    for (let z = 1; z <= 20; z += 1) {
      assert.equal(resolveDefaultMapZoom(z), z, `expected zoom ${z} to be preserved`);
    }
  });

  it('falls back to 14 for missing, out-of-range, non-finite, or non-integer values', () => {
    assert.equal(resolveDefaultMapZoom(undefined), 14);
    assert.equal(resolveDefaultMapZoom(null), 14);
    assert.equal(resolveDefaultMapZoom(0), 14);
    assert.equal(resolveDefaultMapZoom(-5), 14);
    assert.equal(resolveDefaultMapZoom(21), 14);
    assert.equal(resolveDefaultMapZoom(12.5), 14);
    assert.equal(resolveDefaultMapZoom(Number.NaN), 14);
    assert.equal(resolveDefaultMapZoom(Number.POSITIVE_INFINITY), 14);
    assert.equal(resolveDefaultMapZoom('12'), 14);
  });
});

describe('parseDefaultZoomInput', () => {
  it('parses valid integer strings from 1 to 20', () => {
    assert.equal(parseDefaultZoomInput('1'), 1);
    assert.equal(parseDefaultZoomInput('10'), 10);
    assert.equal(parseDefaultZoomInput('12'), 12);
    assert.equal(parseDefaultZoomInput(' 15 '), 15);
    assert.equal(parseDefaultZoomInput('20'), 20);
  });

  it('rejects out-of-range, decimal, empty, and non-numeric strings', () => {
    assert.equal(parseDefaultZoomInput('0'), null);
    assert.equal(parseDefaultZoomInput('-1'), null);
    assert.equal(parseDefaultZoomInput('21'), null);
    assert.equal(parseDefaultZoomInput('12.5'), null);
    assert.equal(parseDefaultZoomInput(''), null);
    assert.equal(parseDefaultZoomInput('abc'), null);
    assert.equal(parseDefaultZoomInput('12px'), null);
  });
});

describe('resolvePreferredLayers & getStartupLayers', () => {
  it('prefers non-empty defaultViews over profile.preferredLayers and deduplicates', () => {
    assert.deepEqual(
      resolvePreferredLayers(['layer_a', 'layer_b', 'layer_a'], ['legacy_1']),
      ['layer_a', 'layer_b'],
    );
  });

  it('falls back to profile.preferredLayers when defaultViews is empty or absent', () => {
    assert.deepEqual(
      resolvePreferredLayers([], ['legacy_1', 'legacy_2', 'legacy_1']),
      ['legacy_1', 'legacy_2'],
    );
    assert.deepEqual(
      resolvePreferredLayers(undefined, ['legacy_1']),
      ['legacy_1'],
    );
  });

  it('caps startup layers at CRITICAL_LAYER_COUNT (5)', () => {
    const sevenLayers = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7'];
    assert.deepEqual(getStartupLayers(sevenLayers, undefined), ['l1', 'l2', 'l3', 'l4', 'l5']);
  });
});

describe('formatLayerDisplayName', () => {
  const sampleSources = [
    { sourceId: 'cct_open_data_portal', name: 'City of Cape Town Open Data Portal' },
    { sourceId: 'google_maps_platform', name: 'Google Maps Platform' },
  ];

  it('returns the friendly catalog name when sourceId matches', () => {
    assert.equal(
      formatLayerDisplayName('cct_open_data_portal', sampleSources),
      'City of Cape Town Open Data Portal',
    );
  });

  it('falls back to the raw layer ID when not present in the catalog', () => {
    assert.equal(
      formatLayerDisplayName('custom_legacy_layer', sampleSources),
      'custom_legacy_layer',
    );
  });
});
