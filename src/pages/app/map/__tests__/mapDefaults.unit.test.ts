/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/mapDefaults.unit.test.ts
 * PURPOSE:
 *   Unit tests for shared map initialization defaults (`mapDefaults.ts`):
 *   - Honoring saved `defaultZoom` from 1 to 20 without `< 13` to `14` clamping
 *   - Applying profile defaults when `layerPrefs.viewState` is `null` or absent
 *   - Honoring saved `layerPrefs.viewState` when present
 *   - Enforcing the 5-layer cold-start cap (`MAX_STARTUP_LAYERS = 5`)
 *
 * RESPONSIBILITIES:
 *   - Guard against regression of `< 13` zoom clamping in MapPage
 *   - Verify `viewState: null` allows profile center and zoom to apply
 *   - Verify startup layer deduplication and 5-layer cap
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting MapPage / ProfilePage map default contract.
 *
 * KEY ELEMENTS:
 *   - resolveProfileDefaultZoom, resolveInitialMapCamera, resolveStartupLayers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/pages/app/map/mapDefaults
 *
 * DATA FLOW:
 *   Input: Mock LayerPreferenceDefaults and ProfileMapDefaults
 *   Output: Verified camera and startup layer arrays
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial unit test suite for mapDefaults helpers.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FALLBACK_MAP_ZOOM,
  MAX_STARTUP_LAYERS,
  resolveInitialMapCamera,
  resolveProfileDefaultZoom,
  resolveStartupLayers,
} from '@/pages/app/map/mapDefaults';

describe('mapDefaults', () => {
  it('honors saved defaultZoom values from 1 to 20 without clamping < 13 to 14', () => {
    assert.equal(resolveProfileDefaultZoom(1), 1);
    assert.equal(resolveProfileDefaultZoom(8), 8);
    assert.equal(resolveProfileDefaultZoom(12), 12);
    assert.equal(resolveProfileDefaultZoom(13), 13);
    assert.equal(resolveProfileDefaultZoom(20), 20);
  });

  it('clamps out-of-range zooms to [1, 20] and falls back to 14 when unset or invalid', () => {
    assert.equal(resolveProfileDefaultZoom(0), 1);
    assert.equal(resolveProfileDefaultZoom(-5), 1);
    assert.equal(resolveProfileDefaultZoom(25), 20);
    assert.equal(resolveProfileDefaultZoom(undefined), FALLBACK_MAP_ZOOM);
    assert.equal(resolveProfileDefaultZoom(Number.NaN), FALLBACK_MAP_ZOOM);
  });

  it('applies profile center and zoom 12 when layerPrefs.viewState is null or absent', () => {
    const profile = {
      defaultMapCenter: { lat: -33.91, lng: 18.42 },
      defaultZoom: 12,
    };

    assert.deepEqual(resolveInitialMapCamera({ viewState: null }, profile), {
      latitude: -33.91,
      longitude: 18.42,
      zoom: 12,
    });

    assert.deepEqual(resolveInitialMapCamera(null, profile), {
      latitude: -33.91,
      longitude: 18.42,
      zoom: 12,
    });
  });

  it('honors layerPrefs.viewState when present', () => {
    const savedView = {
      latitude: -34.01,
      longitude: 18.46,
      zoom: 15.5,
      pitch: 20,
      bearing: 10,
    };
    const profile = {
      defaultMapCenter: { lat: -33.91, lng: 18.42 },
      defaultZoom: 12,
    };

    assert.deepEqual(resolveInitialMapCamera({ viewState: savedView }, profile), savedView);
  });

  it('deduplicates and caps startup layers at MAX_STARTUP_LAYERS (5)', () => {
    assert.equal(MAX_STARTUP_LAYERS, 5);
    const layers = resolveStartupLayers(
      {
        defaultViews: ['l1', 'l2', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7'],
      },
      { preferredLayers: ['fallback-1'] },
    );
    assert.deepEqual(layers, ['l1', 'l2', 'l3', 'l4', 'l5']);
  });
});
