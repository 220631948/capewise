/**
 * ============================================================
 * FILE: src/registry/__tests__/vectorLayerConfigs.unit.test.ts
 * PURPOSE:
 *   Pins which registry layers the generic ActiveVectorLayer renderer may
 *   fetch. A layer with a dedicated component must not also be paginated by
 *   the generic path: suburb_boundaries was fetched twice per moveend and
 *   drawn twice.
 *
 * RESPONSIBILITIES:
 *   - suburb_boundaries stays out of getAllVectorLayerConfigs()
 *   - ordinary vector layers stay in
 *
 * ARCHITECTURE ROLE:
 *   Regression guard for the duplicate-fetch reduction in MapPage.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getAllVectorLayerConfigs } from '../mapLayerRegistry';

describe('getAllVectorLayerConfigs', () => {
  it('excludes layers owned by a dedicated renderer', () => {
    const ids = getAllVectorLayerConfigs().map((config) => config.id);

    assert.ok(
      !ids.includes('suburb_boundaries'),
      'suburb_boundaries is drawn by SuburbBoundaryLayer and must not be fetched again',
    );
    assert.ok(ids.includes('zoning_dms'), 'generic vector layers must stay renderable');
  });
});
