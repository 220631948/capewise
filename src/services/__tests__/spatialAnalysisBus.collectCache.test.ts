/**
 * ============================================================
 * FILE: src/services/__tests__/spatialAnalysisBus.collectCache.test.ts
 * PURPOSE:
 *   Unit and regression tests for deterministic vector ingestion IDs,
 *   live-layer version counter invalidation, `collectAllVectorFeatures`
 *   snapshot caching, non-stringifying bucketed geometry hashing fallback
 *   for direct untagged callers, and end-to-end ID consistency with
 *   `deriveFeatureId` and `resolveTableIdsToFeatures`.
 *
 * RESPONSIBILITIES:
 *   - Verify `assignLayerIngestionIds` assigns deterministic layer-scoped IDs
 *     (`ingest:<layerId>:<index>`) without mutating raw source payloads
 *   - Verify explicit `feature.id`, `properties.OBJECTID`, and `properties.ERF_NO`
 *     (including numeric 0) are preserved untouched
 *   - Verify layer-scoped ingestion IDs do not deduplicate identical untagged
 *     geometries across two different layers
 *   - Verify `collectAllVectorFeatures` returns the cached array reference on
 *     repeated calls with unchanged inputs and live-layer version
 *   - Verify immediate cache invalidation when active vector layers load,
 *     update, or unmount, or when `importedLayers`, `drawings`, or
 *     `includeMockFixtures` change
 *   - Verify direct untagged callers never stringify `geometry.coordinates`,
 *     deduplicate identical geometries, and hit the snapshot cache
 *   - Verify `deriveFeatureId` and `resolveTableIdsToFeatures` resolve the
 *     exact same deterministic IDs for untagged ingested features
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for vector ingestion identity and snapshot caching.
 *
 * KEY ELEMENTS:
 *   - Frozen raw feature immutability assertions
 *   - Coordinate getter trap proving zero coordinate reads on untagged fallback
 *   - Cache hit/invalidation matrix across all cache key dimensions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../spatialAnalysisBus (collectAllVectorFeatures)
 *   - ../../utils/featureId (assignLayerIngestionIds, buildDeterministicIngestionFeatureId,
 *     deriveFeatureId, getExplicitFeatureId, getVectorActiveLayersVersion,
 *     setActiveVectorLayerData, deleteActiveVectorLayerData)
 *   - ../../components/map/workspace/tableMapSync (resolveTableIdsToFeatures)
 *
 * DATA FLOW:
 *   Input: Synthetic Cape Town EPSG:4326 GeoJSON features and mock window globals.
 *   Output: Node test runner pass/fail assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for ingestion IDs and deduplicated vector snapshot cache.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/services/__tests__/spatialAnalysisBus.collectCache.test.ts`.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { collectAllVectorFeatures } from '../spatialAnalysisBus';
import {
  assignLayerIngestionIds,
  buildDeterministicIngestionFeatureId,
  deriveFeatureId,
  getExplicitFeatureId,
  getVectorActiveLayersVersion,
  setActiveVectorLayerData,
  deleteActiveVectorLayerData,
} from '../../utils/featureId';
import { resolveTableIdsToFeatures } from '../../components/map/workspace/tableMapSync';

function makePolygon(lng = 18.4241, lat = -33.9249): GeoJSON.Polygon {
  return {
    type: 'Polygon',
    coordinates: [[
      [lng - 0.001, lat - 0.001],
      [lng + 0.001, lat - 0.001],
      [lng + 0.001, lat + 0.001],
      [lng - 0.001, lat + 0.001],
      [lng - 0.001, lat - 0.001],
    ]],
  };
}

let previousWindow: unknown;

beforeEach(() => {
  previousWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    vectorActiveLayersData: {},
  };
});

afterEach(() => {
  if (previousWindow === undefined) {
    delete (globalThis as Record<string, unknown>).window;
  } else {
    (globalThis as Record<string, unknown>).window = previousWindow;
  }
});

describe('deterministic ingestion IDs (featureId.ts)', () => {
  it('assigns deterministic layer-scoped IDs to untagged features without mutating frozen raw inputs', () => {
    const raw1: Readonly<GeoJSON.Feature> = Object.freeze({
      type: 'Feature' as const,
      geometry: makePolygon(18.42, -33.92),
      properties: Object.freeze({ name: 'Parcel A' }),
    });
    const raw2: Readonly<GeoJSON.Feature> = Object.freeze({
      type: 'Feature' as const,
      id: '',
      geometry: makePolygon(18.43, -33.93),
      properties: Object.freeze({ OBJECTID: '', ERF_NO: null }),
    });

    const normalized = assignLayerIngestionIds('zoning_dms', [raw1, raw2]);

    assert.equal(normalized.length, 2);
    assert.equal(normalized[0].id, buildDeterministicIngestionFeatureId('zoning_dms', 0));
    assert.equal(normalized[0].id, 'ingest:zoning_dms:0');
    assert.equal(normalized[1].id, 'ingest:zoning_dms:1');

    // Raw payloads must remain completely untouched
    assert.equal('id' in raw1, false);
    assert.equal(raw2.id, '');
    assert.notEqual(normalized[0], raw1);
    assert.notEqual(normalized[1], raw2);
  });

  it('preserves explicit feature.id, properties.OBJECTID, and properties.ERF_NO (including numeric 0)', () => {
    const withId = {
      type: 'Feature' as const,
      id: 'explicit-1',
      geometry: makePolygon(),
      properties: {},
    };
    const withZeroId = {
      type: 'Feature' as const,
      id: 0,
      geometry: makePolygon(),
      properties: {},
    };
    const withObjectId = {
      type: 'Feature' as const,
      geometry: makePolygon(),
      properties: { OBJECTID: 42 },
    };
    const withZeroObjectId = {
      type: 'Feature' as const,
      geometry: makePolygon(),
      properties: { OBJECTID: 0 },
    };
    const withErfNo = {
      type: 'Feature' as const,
      geometry: makePolygon(),
      properties: { ERF_NO: 'ERF-999' },
    };

    const normalized = assignLayerIngestionIds('cadastre', [
      withId,
      withZeroId,
      withObjectId,
      withZeroObjectId,
      withErfNo,
    ]);

    assert.equal(normalized[0], withId);
    assert.equal(normalized[1], withZeroId);
    assert.equal(normalized[2], withObjectId);
    assert.equal(normalized[3], withZeroObjectId);
    assert.equal(normalized[4], withErfNo);

    assert.equal(getExplicitFeatureId(normalized[0]), 'explicit-1');
    assert.equal(getExplicitFeatureId(normalized[1]), '0');
    assert.equal(getExplicitFeatureId(normalized[2]), '42');
    assert.equal(getExplicitFeatureId(normalized[3]), '0');
    assert.equal(getExplicitFeatureId(normalized[4]), 'ERF-999');
  });

  it('assigns distinct layer-scoped IDs for identical untagged geometries across two different layers', () => {
    const sharedGeom = makePolygon(18.4241, -33.9249);
    const layerA = assignLayerIngestionIds('layer-a', [
      { type: 'Feature' as const, geometry: sharedGeom, properties: { src: 'a' } },
    ]);
    const layerB = assignLayerIngestionIds('layer-b', [
      { type: 'Feature' as const, geometry: sharedGeom, properties: { src: 'b' } },
    ]);

    setActiveVectorLayerData('layer-a', { type: 'FeatureCollection', features: layerA });
    setActiveVectorLayerData('layer-b', { type: 'FeatureCollection', features: layerB });

    const collected = collectAllVectorFeatures();
    const collectedIds = new Set(collected.map((f) => String(f.id ?? '')));

    assert.ok(collectedIds.has('ingest:layer-a:0'));
    assert.ok(collectedIds.has('ingest:layer-b:0'));
  });
});

describe('collectAllVectorFeatures snapshot cache & invalidation', () => {
  it('returns the exact cached array reference on repeated calls with unchanged inputs', () => {
    const features = assignLayerIngestionIds('zoning_dms', [
      { type: 'Feature' as const, geometry: makePolygon(18.42, -33.92), properties: { name: 'A' } },
      { type: 'Feature' as const, geometry: makePolygon(18.43, -33.93), properties: { name: 'B' } },
    ]);
    setActiveVectorLayerData('zoning_dms', { type: 'FeatureCollection', features });

    const importedLayers = [
      {
        id: 'imp-1',
        geojson: {
          type: 'FeatureCollection' as const,
          features: assignLayerIngestionIds('imp-1', [
            { type: 'Feature' as const, geometry: makePolygon(18.44, -33.94), properties: {} },
          ]),
        },
      },
    ];
    const drawings = [
      { id: 'draw-1', geometry: makePolygon(18.45, -33.95) as GeoJSON.Geometry, title: 'Site' },
    ];

    const first = collectAllVectorFeatures({ importedLayers, drawings, includeMockFixtures: false });
    const second = collectAllVectorFeatures({ importedLayers, drawings, includeMockFixtures: false });

    assert.strictEqual(first, second, 'expected identical cached array reference on repeat call');
  });

  it('invalidates immediately when active vector layers load, update, or unmount', () => {
    const v0 = getVectorActiveLayersVersion();
    const initial = collectAllVectorFeatures();

    // 1. Mount / load active layer
    const v1 = setActiveVectorLayerData('layer-live', {
      type: 'FeatureCollection',
      features: assignLayerIngestionIds('layer-live', [
        { type: 'Feature', geometry: makePolygon(18.42, -33.92), properties: { rev: 1 } },
      ]),
    });
    assert.ok(v1 > v0, 'version counter must increment on layer mount');
    assert.equal((window as unknown as { vectorActiveLayersVersion?: number }).vectorActiveLayersVersion, v1);

    const afterMount = collectAllVectorFeatures();
    assert.notStrictEqual(afterMount, initial);
    assert.ok(afterMount.some((f) => f.id === 'ingest:layer-live:0' && f.properties?.rev === 1));

    // Repeat call hits cache
    assert.strictEqual(collectAllVectorFeatures(), afterMount);

    // 2. Update active layer in place
    const v2 = setActiveVectorLayerData('layer-live', {
      type: 'FeatureCollection',
      features: assignLayerIngestionIds('layer-live', [
        { type: 'Feature', geometry: makePolygon(18.42, -33.92), properties: { rev: 2 } },
        { type: 'Feature', geometry: makePolygon(18.43, -33.93), properties: { rev: 2 } },
      ]),
    });
    assert.ok(v2 > v1, 'version counter must increment on layer update');

    const afterUpdate = collectAllVectorFeatures();
    assert.notStrictEqual(afterUpdate, afterMount);
    assert.ok(afterUpdate.some((f) => f.id === 'ingest:layer-live:0' && f.properties?.rev === 2));
    assert.ok(afterUpdate.some((f) => f.id === 'ingest:layer-live:1' && f.properties?.rev === 2));

    // 3. Unmount / delete active layer
    const v3 = deleteActiveVectorLayerData('layer-live');
    assert.ok(v3 > v2, 'version counter must increment on layer unmount');

    const afterUnmount = collectAllVectorFeatures();
    assert.notStrictEqual(afterUnmount, afterUpdate);
    assert.equal(afterUnmount.some((f) => String(f.id ?? '').startsWith('ingest:layer-live:')), false);
  });

  it('invalidates when importedLayers ref, drawings ref, or includeMockFixtures changes', () => {
    const imp1 = [
      {
        id: 'imp-1',
        geojson: {
          type: 'FeatureCollection' as const,
          features: [{ type: 'Feature' as const, id: 'imp-f1', geometry: makePolygon(), properties: {} }],
        },
      },
    ];
    const imp2 = [
      {
        id: 'imp-1',
        geojson: {
          type: 'FeatureCollection' as const,
          features: [{ type: 'Feature' as const, id: 'imp-f2', geometry: makePolygon(), properties: {} }],
        },
      },
    ];
    const draw1 = [{ id: 'd-1', geometry: makePolygon() as GeoJSON.Geometry }];
    const draw2 = [{ id: 'd-2', geometry: makePolygon() as GeoJSON.Geometry }];

    const r1 = collectAllVectorFeatures({ importedLayers: imp1, drawings: draw1, includeMockFixtures: false });
    const r1Repeat = collectAllVectorFeatures({ importedLayers: imp1, drawings: draw1, includeMockFixtures: false });
    assert.strictEqual(r1, r1Repeat);

    const rImpChanged = collectAllVectorFeatures({ importedLayers: imp2, drawings: draw1, includeMockFixtures: false });
    assert.notStrictEqual(rImpChanged, r1);
    assert.ok(rImpChanged.some((f) => f.id === 'imp-f2'));

    const rDrawChanged = collectAllVectorFeatures({ importedLayers: imp2, drawings: draw2, includeMockFixtures: false });
    assert.notStrictEqual(rDrawChanged, rImpChanged);
    assert.ok(rDrawChanged.some((f) => f.id === 'd-2'));

    const rMockChanged = collectAllVectorFeatures({ importedLayers: imp2, drawings: draw2, includeMockFixtures: true });
    assert.notStrictEqual(rMockChanged, rDrawChanged);
  });
});

describe('direct untagged caller bucketed geometry fallback (no coordinate stringification)', () => {
  it('never stringifies geometry.coordinates for untagged features, deduplicates identical geometries, and caches snapshot', () => {
    const geom1 = makePolygon(18.4241, -33.9249);
    const geom2 = makePolygon(18.4241, -33.9249);
    const geom3 = makePolygon(18.4341, -33.9349);

    for (const geom of [geom1, geom2, geom3]) {
      Object.defineProperty(geom.coordinates, 'toString', {
        value() {
          throw new Error('geometry.coordinates.toString() must not be called during deduplication');
        },
        enumerable: false,
        configurable: true,
      });
    }

    const f1: GeoJSON.Feature = { type: 'Feature', geometry: geom1, properties: { label: 'first' } };
    const f2: GeoJSON.Feature = { type: 'Feature', geometry: geom2, properties: { label: 'second-same-coords' } };
    const f3: GeoJSON.Feature = { type: 'Feature', geometry: geom3, properties: { label: 'third-distinct' } };

    // Pass f1 twice, f2 (identical geometry), and f3 (distinct geometry) bypassing ingestion
    const directImported = [
      {
        id: 'direct-bypass',
        features: [f1, f1, f2, f3],
      },
    ];

    const result = collectAllVectorFeatures({ importedLayers: directImported });
    const cachedResult = collectAllVectorFeatures({ importedLayers: directImported });

    assert.strictEqual(result, cachedResult, 'repeat call with unchanged direct untagged inputs must hit snapshot cache');
    assert.equal(result.length, 2, 'identical untagged geometries must be deduplicated keeping first occurrence');
    assert.strictEqual(result[0], f1);
    assert.strictEqual(result[1], f3);
  });
});

describe('selection / table-sync ID consistency for untagged ingested features', () => {
  it('resolves identical feature IDs across collectAllVectorFeatures, deriveFeatureId, and resolveTableIdsToFeatures without coordinate stringification', async () => {
    let coordReads = 0;
    const ring = makePolygon(18.4241, -33.9249).coordinates;
    const geom: Record<string, unknown> = { type: 'Polygon' };
    Object.defineProperty(geom, 'coordinates', {
      enumerable: true,
      get() {
        coordReads += 1;
        return ring;
      },
    });

    const rawUntagged = Object.freeze({
      type: 'Feature' as const,
      geometry: geom as unknown as GeoJSON.Polygon,
      properties: { suburb: 'Gardens' },
    });

    const ingested = assignLayerIngestionIds('uploaded_parcels', [rawUntagged]);
    setActiveVectorLayerData('uploaded_parcels', {
      type: 'FeatureCollection',
      features: ingested,
    });

    const collected = collectAllVectorFeatures();
    const feat = collected.find((f) => f.id === 'ingest:uploaded_parcels:0');
    assert.ok(feat, 'ingested feature should be present in collected pool');

    const derivedId = deriveFeatureId(feat);
    assert.equal(derivedId, 'ingest:uploaded_parcels:0');

    const synced = await resolveTableIdsToFeatures([derivedId]);
    assert.equal(synced.length, 1);
    assert.strictEqual(synced[0], feat);

    assert.equal(
      coordReads,
      0,
      `Expected 0 coordinate reads across ingestion, deriveFeatureId, and resolveTableIdsToFeatures, got ${coordReads}`,
    );
  });
});
