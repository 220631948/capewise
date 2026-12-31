/**
 * ============================================================
 * FILE: src/registry/__tests__/vectorLayerRegistry.unit.test.ts
 * PURPOSE:
 *   Unit and contract tests for the shared canonical vector-layer
 *   registry (`src/registry/vectorLayerRegistry.ts`) ensuring zero
 *   frontend-to-backend MVT `source-layer` naming or casing drift.
 *
 * RESPONSIBILITIES:
 *   - Verify canonical lookup and alias resolution for properties,
 *     provincial cadastre, UDZ, and contours
 *   - Verify `contours` / `Contours` resolve to identical canonical
 *     `sourceLayer` and explicit availability status
 *   - Verify dynamic `imported_geojson` fallback preserves layerId as
 *     `sourceLayer`
 *   - Verify `mapLayerRegistry.ts` and `MapPage.tsx` stay aligned with
 *     the canonical registry
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CANONICAL_VECTOR_LAYERS,
  getCanonicalLayerInvalidationIds,
  getCanonicalVectorLayer,
  getTileCapableLayerIds,
  resolveVectorLayerOrImported,
} from '../vectorLayerRegistry.ts';
import { getLayer } from '../mapLayerRegistry.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('canonical vector-layer registry', () => {
  it('resolves all canonical vector layers and aliases deterministically', () => {
    const props = getCanonicalVectorLayer('erf_boundaries');
    assert.ok(props);
    assert.equal(props.layerId, 'properties');
    assert.equal(props.sourceLayer, 'properties');
    assert.equal(props.provider, 'properties_tile_service');
    assert.equal(props.available, true);

    for (const alias of ['wcg-provincial-cadastre', 'provincial_cadastre', 'wcg_cadastre']) {
      const def = getCanonicalVectorLayer(alias);
      assert.ok(def, `expected canonical definition for ${alias}`);
      assert.equal(def.layerId, 'wcg-provincial-cadastre');
      assert.equal(def.sourceLayer, 'wcg-provincial-cadastre');
      assert.equal(def.provider, 'provincial_cadastre');
      assert.equal(def.available, true);
    }

    for (const alias of ['cct-udz-boundary', 'udz']) {
      const def = getCanonicalVectorLayer(alias);
      assert.ok(def, `expected canonical definition for ${alias}`);
      assert.equal(def.layerId, 'cct-udz-boundary');
      assert.equal(def.sourceLayer, 'cct-udz-boundary');
      assert.equal(def.provider, 'coct_udz');
      assert.equal(def.available, true);
    }
  });

  it('registers contours with consistent lowercase sourceLayer and explicit unavailable status', () => {
    const lower = getCanonicalVectorLayer('contours');
    const upper = getCanonicalVectorLayer('Contours');
    assert.ok(lower);
    assert.strictEqual(lower, upper);
    assert.equal(lower.layerId, 'contours');
    assert.equal(lower.sourceLayer, 'contours');
    assert.equal(lower.provider, 'contours');
    assert.equal(lower.available, false);
    assert.ok(lower.unavailableReason && lower.unavailableReason.length > 0);
    assert.equal(lower.tileUrlTemplate, '/api/tiles/contours/{z}/{x}/{y}.pbf');

    // Unavailable layers must not be advertised as active tile-capable streams
    assert.equal(getTileCapableLayerIds().has('contours'), false);
  });

  it('resolves unknown layer IDs to dynamic imported_geojson definitions', () => {
    const imported = resolveVectorLayerOrImported('import-layer-job-42');
    assert.equal(imported.layerId, 'import-layer-job-42');
    assert.equal(imported.sourceLayer, 'import-layer-job-42');
    assert.equal(imported.provider, 'imported_geojson');
    assert.equal(imported.available, true);
    assert.equal(imported.tileUrlTemplate, '/api/tiles/import-layer-job-42/{z}/{x}/{y}.pbf');
  });

  it('expands canonical invalidation IDs across all registered aliases', () => {
    const ids = getCanonicalLayerInvalidationIds('provincial_cadastre');
    assert.deepEqual(ids, ['wcg-provincial-cadastre', 'provincial_cadastre', 'wcg_cadastre']);
    assert.deepEqual(getCanonicalLayerInvalidationIds('import-layer-abc'), ['import-layer-abc']);
  });

  it('keeps mapLayerRegistry.ts and MapPage.tsx aligned with canonical contours metadata', () => {
    const contoursDef = getCanonicalVectorLayer('contours');
    const mapLayer = getLayer('contours');
    assert.ok(contoursDef && mapLayer);
    assert.equal(mapLayer.metadata?.sourceLayer, contoursDef.sourceLayer);
    assert.equal(mapLayer.metadata?.available, contoursDef.available);

    const mapPageSource = fs.readFileSync(
      path.join(repoRoot, 'src/pages/app/MapPage.tsx'),
      'utf8',
    );
    assert.ok(
      mapPageSource.includes("getCanonicalVectorLayer('contours')"),
      'MapPage.tsx must resolve contours through getCanonicalVectorLayer',
    );
    assert.ok(
      !mapPageSource.includes('source-layer="Contours"'),
      'MapPage.tsx must not hardcode mismatched source-layer="Contours"',
    );
    assert.ok(CANONICAL_VECTOR_LAYERS.length >= 4);
  });
});
