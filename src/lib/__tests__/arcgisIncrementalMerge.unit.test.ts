/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * ============================================================
 * FILE: src/lib/__tests__/arcgisIncrementalMerge.unit.test.ts
 * PURPOSE:
 *   Unit and performance regression tests for incremental ArcGIS batching,
 *   cross-chunk deduplication and coordinate sanitization, Map-indexed
 *   verified override merging, and immutable GeoJSON layer export.
 *
 * RESPONSIBILITIES:
 *   - Verify fetchArcGISLayerAsGeoJSON streams only delta features to onBatch
 *     in both objectId and resultOffset pagination loops
 *   - Verify cross-chunk deduplication by OBJECTID/id and SA point sanitization
 *   - Verify O(1) Map override indexing, single hoisted timestamp, _osint metadata,
 *     and line-<id> / ghost-<id> helper feature generation
 *   - Verify verifiedLocations updates re-merge cleanly from cached raw features
 *   - Verify prepareLayerExportGeoJSON filters helper features before cloning,
 *     flattens osint_* attributes, applies overrides, and never mutates layerData
 *   - Guard against quadratic merge regressions on 2,500 and 20,000 feature workloads
 *
 * ARCHITECTURE ROLE:
 *   Unit test guard for linear-time vector layer streaming and export.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { fetchArcGISLayerAsGeoJSON } from '../arcgis';
import {
  applyVerifiedOverridesWithIndex,
  indexVerifiedOverrides,
  mergeVerifiedOverridesBatch,
  prepareLayerExportGeoJSON,
  type OverrideLayerMetadata,
} from '../verifiedOverrides';
import type { VerifiedLocation } from '../../hooks/useVerifiedLocations';

const SAMPLE_LAYER: OverrideLayerMetadata = {
  id: 'schools',
  name: 'Schools',
  url: 'https://example.com/arcgis/rest/services/Schools/FeatureServer/0',
};

function makePointFeature(id: number, coords: [number, number] = [18.4241, -33.9249]) {
  return {
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: [...coords],
    },
    properties: {
      OBJECTID: id,
      NAME: `Feature ${id}`,
    },
  };
}

function makeOverride(layerId: string, featureId: number, idx: number): VerifiedLocation {
  return {
    id: `${layerId}_${featureId}`,
    erfNumber: `ERF-${featureId}`,
    layerId,
    originalCoords: [18.42, -33.92],
    newCoords: [18.425 + idx * 0.0001, -33.925],
    reason: `Survey correction #${idx}`,
    verifiedBy: 'analyst@capewise.test',
    verifiedAt: { seconds: 1735000000 + idx },
  };
}

describe('fetchArcGISLayerAsGeoJSON incremental batching', () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = (globalThis as unknown as { window?: unknown }).window;

  beforeEach(() => {
    (globalThis as unknown as { window: unknown }).window = {
      location: { origin: 'http://localhost:3000' },
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    (globalThis as unknown as { window: unknown }).window = originalWindow;
  });

  it('streams only sanitized delta chunks and deduplicates across objectId batches', async () => {
    // 600 objectIds with bbox -> 2 chunks (500 + 100)
    const ids = Array.from({ length: 600 }, (_, i) => i + 1);
    let chunkCall = 0;

    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      if (body.includes('returnIdsOnly')) {
        return new Response(JSON.stringify({ objectIds: ids }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      chunkCall++;
      if (chunkCall === 1) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              makePointFeature(1, [18.42, -33.92]),
              // Both signs flipped -> should sanitize to [18.5, -33.95]
              makePointFeature(2, [-18.5, 33.95]),
              // Null Island -> should be filtered out
              makePointFeature(3, [0, 0]),
              // Duplicate within same chunk -> should be deduplicated
              makePointFeature(1, [18.43, -33.93]),
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            // Cross-chunk duplicate of OBJECTID 2 -> should be skipped
            makePointFeature(2, [18.6, -33.96]),
            // Missing negative sign on lat -> should sanitize to [18.45, -33.91]
            makePointFeature(4, [18.45, 33.91]),
            // Polygon feature -> should pass through
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.4, -33.9],
                    [18.41, -33.9],
                    [18.41, -33.91],
                    [18.4, -33.9],
                  ],
                ],
              },
              properties: { id: 'poly-5' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const batches: any[][] = [];
    const result = await fetchArcGISLayerAsGeoJSON(
      SAMPLE_LAYER.url,
      '*',
      undefined,
      [18.3, -34.1, 18.7, -33.8],
      undefined,
      (delta) => batches.push(delta)
    );

    assert.equal(batches.length, 2, 'should emit two delta batches');
    assert.deepEqual(
      batches[0].map((f) => f.properties.OBJECTID),
      [1, 2],
      'first batch should contain only valid, deduplicated features'
    );
    assert.deepEqual(
      batches[0][1].geometry.coordinates,
      [18.5, -33.95],
      'swapped point coordinates should be sanitized in streamed batch'
    );
    assert.deepEqual(
      batches[1].map((f) => f.properties.OBJECTID ?? f.properties.id),
      [4, 'poly-5'],
      'second batch should contain only new delta features without prior batch copies'
    );
    assert.deepEqual(
      batches[1][0].geometry.coordinates,
      [18.45, -33.91],
      'positive latitude should be negated in streamed batch'
    );

    const flattenedStreamed = [...batches[0], ...batches[1]];
    assert.deepEqual(result.features, flattenedStreamed, 'final collection must match streamed chunks');
  });

  it('streams only delta chunks and deduplicates across resultOffset pages', async () => {
    let pageCall = 0;

    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      if (body.includes('returnIdsOnly') || body.includes('returnCountOnly')) {
        return new Response(JSON.stringify({ count: 3 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      pageCall++;
      if (pageCall === 1) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            exceededTransferLimit: true,
            features: [makePointFeature(10, [18.41, -33.91]), makePointFeature(11, [18.42, -33.92])],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          exceededTransferLimit: false,
          features: [
            // Duplicate from page 1
            makePointFeature(11, [18.42, -33.92]),
            makePointFeature(12, [18.43, -33.93]),
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const batches: any[][] = [];
    const result = await fetchArcGISLayerAsGeoJSON(
      SAMPLE_LAYER.url,
      '*',
      undefined,
      null,
      undefined,
      (delta) => batches.push(delta)
    );

    assert.equal(batches.length, 2);
    assert.deepEqual(batches[0].map((f) => f.properties.OBJECTID), [10, 11]);
    assert.deepEqual(batches[1].map((f) => f.properties.OBJECTID), [12]);
    assert.deepEqual(result.features.map((f: any) => f.properties.OBJECTID), [10, 11, 12]);
  });
});

describe('verifiedOverrides indexing and incremental merge', () => {
  it('indexes overrides by id per layer and preserves first-match semantics', () => {
    const first = makeOverride('schools', 1, 1);
    const duplicate = { ...makeOverride('schools', 1, 2), reason: 'Second entry' };
    const otherLayer = makeOverride('parks', 1, 3);

    const map = indexVerifiedOverrides([first, duplicate, otherLayer], 'schools');
    assert.equal(map.size, 1);
    assert.equal(map.get('schools_1')?.reason, first.reason);
    assert.equal(map.get('parks_1'), undefined);
  });

  it('produces identical output for incremental batch merges vs full-collection merge and hoists timestamp', () => {
    const batch1 = [
      makePointFeature(1),
      {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [[[18.4, -33.9], [18.41, -33.9], [18.41, -33.91], [18.4, -33.9]]] },
        properties: { OBJECTID: 2 },
      },
    ];
    const batch2 = [makePointFeature(3), makePointFeature(4)];
    const overrides = [makeOverride('schools', 1, 1), makeOverride('schools', 4, 2)];
    const fixedTs = '2026-12-24T12:00:00.000Z';

    const fullMerged = applyVerifiedOverridesWithIndex(
      { type: 'FeatureCollection', features: [...batch1, ...batch2] },
      overrides,
      SAMPLE_LAYER,
      fixedTs
    );

    const overrideMap = indexVerifiedOverrides(overrides, SAMPLE_LAYER.id);
    const inc1 = mergeVerifiedOverridesBatch(batch1, overrideMap, SAMPLE_LAYER, fixedTs);
    const inc2 = mergeVerifiedOverridesBatch(batch2, overrideMap, SAMPLE_LAYER, fixedTs);
    const incrementalCombined = {
      type: 'FeatureCollection',
      features: [
        ...inc1.mergedFeatures,
        ...inc2.mergedFeatures,
        ...inc1.extraFeatures,
        ...inc2.extraFeatures,
      ],
    };

    assert.deepEqual(incrementalCombined, fullMerged);

    // Check helper features
    const helperIds = fullMerged.features
      .filter((f: any) => f.properties?.isOverrideLine || f.properties?.isGhostPoint)
      .map((f: any) => f.id);
    assert.deepEqual(helperIds, ['line-1', 'ghost-1', 'line-4', 'ghost-4']);

    // Check single hoisted timestamp across all features
    const unfixed = applyVerifiedOverridesWithIndex(
      { type: 'FeatureCollection', features: [...batch1, ...batch2] },
      overrides,
      SAMPLE_LAYER
    );
    const fetchedAts = new Set(
      unfixed.features
        .filter((f: any) => f.properties?._osint)
        .map((f: any) => JSON.parse(f.properties._osint).fetchedAt)
    );
    assert.equal(fetchedAts.size, 1, 'fetchedAt should be hoisted once per merge pass');

    // Check polygon derived-display-point metadata
    const polyOsint = JSON.parse(fullMerged.features[1].properties._osint);
    assert.equal(polyOsint.displayMode, 'derived-display-point');
    assert.equal(polyOsint.verificationStatus, 'derived-from-verified-geometry');
  });

  it('re-merges cached raw features cleanly when verifiedLocations updates', () => {
    const rawCollection = {
      type: 'FeatureCollection',
      features: [makePointFeature(1, [18.42, -33.92]), makePointFeature(2, [18.43, -33.93])],
    };

    const initial = applyVerifiedOverridesWithIndex(rawCollection, [], SAMPLE_LAYER);
    assert.equal(initial.features.length, 2);
    assert.equal(initial.features[0].properties.isVerified, undefined);

    const updatedOverrides = [makeOverride('schools', 2, 1)];
    const remerged = applyVerifiedOverridesWithIndex(rawCollection, updatedOverrides, SAMPLE_LAYER);
    assert.equal(remerged.features.length, 4, 'should include line-2 and ghost-2 helper features');
    assert.equal(remerged.features[1].properties.isVerified, true);
    assert.deepEqual(remerged.features[1].geometry.coordinates, updatedOverrides[0].newCoords);
    // Raw cache remains untouched
    assert.deepEqual(rawCollection.features[1].geometry.coordinates, [18.43, -33.93]);
  });

  it('matches tenant-scoped overrides by featureId and retains legacy ${layerId}_${featureId} fallback', () => {
    const tenantScopedOverride = {
      ...makeOverride('schools', 1, 1),
      id: 'tenant-alpha_schools_1',
      tenantId: 'tenant-alpha',
      featureId: '1',
      newCoords: [18.501, -33.901] as [number, number],
      reason: 'Tenant-scoped override',
    };
    const legacyOverride = {
      ...makeOverride('schools', 2, 2),
      id: 'schools_2',
      newCoords: [18.502, -33.902] as [number, number],
      reason: 'Legacy override',
    };

    const rawCollection = {
      type: 'FeatureCollection',
      features: [makePointFeature(1, [18.42, -33.92]), makePointFeature(2, [18.43, -33.93])],
    };

    const merged = applyVerifiedOverridesWithIndex(
      rawCollection,
      [tenantScopedOverride, legacyOverride],
      SAMPLE_LAYER,
    );
    assert.equal(merged.features[0].properties.isVerified, true);
    assert.equal(merged.features[0].properties.verifiedReason, 'Tenant-scoped override');
    assert.deepEqual(merged.features[0].geometry.coordinates, [18.501, -33.901]);
    assert.equal(merged.features[1].properties.isVerified, true);
    assert.equal(merged.features[1].properties.verifiedReason, 'Legacy override');
    assert.deepEqual(merged.features[1].geometry.coordinates, [18.502, -33.902]);

    const exported = prepareLayerExportGeoJSON(
      rawCollection,
      'schools',
      [tenantScopedOverride, legacyOverride],
    );
    assert.equal(exported.features[0].properties.verifiedReason, 'Tenant-scoped override');
    assert.deepEqual(exported.features[0].geometry.coordinates, [18.501, -33.901]);
    assert.equal(exported.features[1].properties.verifiedReason, 'Legacy override');
    assert.deepEqual(exported.features[1].geometry.coordinates, [18.502, -33.902]);
  });
});

describe('prepareLayerExportGeoJSON immutability and output parity', () => {
  it('filters helper features before cloning, flattens osint_*, applies overrides, and never mutates input', () => {
    const override = makeOverride('schools', 1, 1);
    const layerData = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.42, -33.92] },
          properties: {
            OBJECTID: 1,
            NAME: 'Cape Town High',
            _osint: JSON.stringify({
              sourceId: 'schools',
              verificationStatus: 'verified-source-record',
              nested: { ok: true },
            }),
          },
        },
        {
          type: 'Feature',
          id: 'line-1',
          geometry: { type: 'LineString', coordinates: [[18.42, -33.92], [18.425, -33.925]] },
          properties: { isOverrideLine: true },
        },
        {
          type: 'Feature',
          id: 'ghost-1',
          geometry: { type: 'Point', coordinates: [18.42, -33.92] },
          properties: { isGhostPoint: true },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.44, -33.94] },
          properties: { OBJECTID: 2, NAME: 'Unverified School' },
        },
      ],
    };

    const beforeSnapshot = JSON.stringify(layerData);
    const exported = prepareLayerExportGeoJSON(layerData, 'schools', [override]);

    // Original cached layerData must be completely untouched
    assert.equal(JSON.stringify(layerData), beforeSnapshot, 'layerData must not be mutated during export');
    assert.equal(layerData.features.length, 4);

    // Helper features removed
    assert.equal(exported.features.length, 2);
    assert.deepEqual(
      exported.features.map((f: any) => f.properties.OBJECTID),
      [1, 2]
    );

    // Flattened osint_* attributes & override applied
    const exportedFirst = exported.features[0];
    assert.equal(exportedFirst.properties.osint_sourceId, 'schools');
    assert.equal(exportedFirst.properties.osint_nested, JSON.stringify({ ok: true }));
    assert.equal(exportedFirst.properties.isVerified, true);
    assert.equal(exportedFirst.properties.verifiedReason, override.reason);
    assert.equal(exportedFirst.properties.verifiedBy, override.verifiedBy);
    assert.equal(exportedFirst.properties.coordinate_correction_applied, 'verified_analyst_override');
    assert.equal(
      exportedFirst.properties.verifiedAt,
      new Date(override.verifiedAt.seconds * 1000).toISOString()
    );
    assert.deepEqual(exportedFirst.geometry.coordinates, override.newCoords);
    assert.notEqual(exportedFirst.geometry, layerData.features[0].geometry);
    assert.notEqual(exportedFirst.properties, layerData.features[0].properties);
  });
});

describe('performance regression checks (linear vs quadratic)', () => {
  it('merges 2,500 features (5 batches of 500 with 200 overrides) and 20,000 features (20 batches of 1,000 with 500 overrides) in linear time', () => {
    const runIncrementalMerge = (totalFeatures: number, batchSize: number, overrideCount: number) => {
      const batches: any[][] = [];
      for (let offset = 0; offset < totalFeatures; offset += batchSize) {
        const chunk: any[] = [];
        for (let i = 0; i < batchSize && offset + i < totalFeatures; i++) {
          chunk.push(makePointFeature(offset + i + 1));
        }
        batches.push(chunk);
      }
      const overrides: VerifiedLocation[] = Array.from({ length: overrideCount }, (_, i) =>
        makeOverride('schools', (i + 1) * 2, i)
      );

      // Warmup + timed runs
      const iterations = 3;
      let totalMs = 0;
      let finalFeatureCount = 0;

      for (let iter = 0; iter < iterations; iter++) {
        const start = performance.now();
        const overrideMap = indexVerifiedOverrides(overrides, SAMPLE_LAYER.id);
        const mergedAcc: any[] = [];
        const extraAcc: any[] = [];
        for (let b = 0; b < batches.length; b++) {
          const { mergedFeatures, extraFeatures } = mergeVerifiedOverridesBatch(
            batches[b],
            overrideMap,
            SAMPLE_LAYER
          );
          for (let j = 0; j < mergedFeatures.length; j++) mergedAcc.push(mergedFeatures[j]);
          for (let j = 0; j < extraFeatures.length; j++) extraAcc.push(extraFeatures[j]);
        }
        const elapsed = performance.now() - start;
        if (iter > 0) totalMs += elapsed;
        finalFeatureCount = mergedAcc.length + extraAcc.length;
      }

      return { meanMs: totalMs / (iterations - 1), finalFeatureCount };
    };

    const small = runIncrementalMerge(2500, 500, 200);
    assert.equal(small.finalFeatureCount, 2500 + 200 * 2);
    assert.ok(
      small.meanMs < 40,
      `2,500-feature incremental merge took ${small.meanMs.toFixed(2)}ms (expected < 40ms; quadratic baseline was ~58ms)`
    );

    const large = runIncrementalMerge(20000, 1000, 500);
    assert.equal(large.finalFeatureCount, 20000 + 500 * 2);
    assert.ok(
      large.meanMs < 250,
      `20,000-feature incremental merge took ${large.meanMs.toFixed(2)}ms (expected < 250ms; quadratic baseline was ~2,141ms)`
    );
  });
});
