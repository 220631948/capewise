/**
 * ============================================================
 * FILE: src/hooks/__tests__/useImportedGeoJsonLayers.test.tsx
 * PURPOSE:
 *   Unit and React integration tests for `useImportedGeoJsonLayers` verifying
 *   lazy activation, session caching across visibility toggles, incremental
 *   `docChanges()` reconciliation, metadata-only update zero-read behavior,
 *   bounded concurrency, explicit query limit, readiness gating, tenant-switch
 *   and unmount cancellation, and downstream spatial selection compatibility.
 *
 * RESPONSIBILITIES:
 *   - Assert zero Firestore queries when `enabled` is false (hidden toggle)
 *   - Assert single-pass initial load with explicit `maxLayers` query limit
 *   - Assert before-and-after query counts on single-layer add/modify/remove
 *     (fails if full-snapshot refetching returns)
 *   - Assert zero `features` reads on metadata-only updates (name/styleRules/updatedAt)
 *   - Assert session cache reuse across toggle off -> on and pruning of layers
 *     deleted while toggled off
 *   - Assert readiness gate skips `status: 'importing'` / `featuresReady: false`
 *   - Assert bounded concurrency cap on per-layer feature fetches
 *   - Assert stale async responses are ignored on tenant switch or unmount
 *   - Assert returned layer shape integrates with `collectAllVectorFeatures`
 *
 * ARCHITECTURE ROLE:
 *   Regression and performance-contract suite for imported GeoJSON loading.
 *
 * KEY ELEMENTS:
 *   - MockFirestoreAdapter recording every subscribeLayers & fetchLayerFeatures call
 *   - React 19 + jsdom test harness mounting `useImportedGeoJsonLayers`
 *   - Pure helper tests (version keys, readiness, feature reconstruction, concurrency)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - jsdom, react, react-dom/client
 *   - ../useImportedGeoJsonLayers
 *   - ../../services/spatialAnalysisBus (collectAllVectorFeatures)
 *
 * DATA FLOW:
 *   Input: Simulated Firestore snapshots, docChanges, and React prop transitions
 *   Output: Assertions on query counts, concurrency, loading state, and layers
 *
 * CHANGE NOTES:
 *   - Created as part of lazy incremental loading and caching for imported GeoJSON layers.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useImportedGeoJsonLayers.test.tsx`.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import {
  useImportedGeoJsonLayers,
  isLayerReadyForFeatureFetch,
  getLayerFeatureVersionKey,
  getPositiveFeaturesVersion,
  buildLayerFeaturesQuery,
  reconstructGeoJsonFeature,
  mapWithConcurrency,
  MAX_IMPORTED_LAYERS,
  type ImportedGeoJsonFirestoreAdapter,
  type ImportedLayerDocChange,
  type ImportedLayerDocSnapshot,
  type ImportedLayerQuerySnapshot,
} from '../useImportedGeoJsonLayers';
import { collectAllVectorFeatures } from '../../services/spatialAnalysisBus';
import { deriveFeatureId } from '../../utils/featureId';
import { resolveTableIdsToFeatures } from '../../components/map/workspace/tableMapSync';

// Configure minimal jsdom globals for React 19 client rendering in Node.
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
(globalThis as any).window = dom.window;
(globalThis as any).document = dom.window.document;
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeDoc(id: string, data: Record<string, any>): ImportedLayerDocSnapshot {
  return {
    id,
    data: () => ({ ...data }),
  };
}

function makePointFeature(id: string, lng = 18.4241, lat = -33.9249, extraProps: Record<string, any> = {}) {
  return {
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: [lng, lat] },
    properties: { erfNumber: id, ...extraProps },
  };
}

class MockImportedGeoJsonAdapter implements ImportedGeoJsonFirestoreAdapter {
  public subscribeCalls: Array<{ tenantId: string; maxLayers: number }> = [];
  public unsubscribeCount = 0;
  public fetchCalls: string[] = [];
  public fetchCallDetails: Array<{ layerId: string; featuresVersion?: number }> = [];
  public activeFetches = 0;
  public maxConcurrentObserved = 0;

  private featuresByLayer = new Map<string, any[]>();
  private deferredFetches = new Map<string, Deferred<any[]>>();
  private activeListener: {
    onNext: (snapshot: ImportedLayerQuerySnapshot) => void;
    onError: (error: unknown) => void;
  } | null = null;

  public setLayerFeatures(layerId: string, features: any[]) {
    this.featuresByLayer.set(layerId, features);
  }

  public deferLayerFetch(layerId: string): Deferred<any[]> {
    const deferred = createDeferred<any[]>();
    this.deferredFetches.set(layerId, deferred);
    return deferred;
  }

  public subscribeLayers = (
    tenantId: string,
    maxLayers: number,
    onNext: (snapshot: ImportedLayerQuerySnapshot) => void,
    onError: (error: unknown) => void,
  ): (() => void) => {
    this.subscribeCalls.push({ tenantId, maxLayers });
    const listener = { onNext, onError };
    this.activeListener = listener;
    return () => {
      this.unsubscribeCount += 1;
      if (this.activeListener === listener) {
        this.activeListener = null;
      }
    };
  };

  public fetchLayerFeatures = async (
    layerId: string,
    featuresVersion?: number,
  ): Promise<any[]> => {
    this.fetchCalls.push(layerId);
    this.fetchCallDetails.push({ layerId, featuresVersion });
    this.activeFetches += 1;
    if (this.activeFetches > this.maxConcurrentObserved) {
      this.maxConcurrentObserved = this.activeFetches;
    }
    try {
      const deferred = this.deferredFetches.get(layerId);
      if (deferred) {
        this.deferredFetches.delete(layerId);
        return await deferred.promise;
      }
      return this.featuresByLayer.get(layerId) ?? [];
    } finally {
      this.activeFetches -= 1;
    }
  };

  public emitSnapshot(docs: ImportedLayerDocSnapshot[], changes?: ImportedLayerDocChange[]) {
    assert.ok(this.activeListener, 'Expected an active snapshot listener');
    const resolvedChanges: ImportedLayerDocChange[] =
      changes ?? docs.map((doc) => ({ type: 'added', doc }));
    this.activeListener.onNext({
      docs,
      docChanges: () => resolvedChanges,
    });
  }

  public isSubscribed(): boolean {
    return this.activeListener !== null;
  }
}

interface HookHarnessProps {
  tenantId?: string;
  enabled?: boolean;
  maxLayers?: number;
  maxConcurrentFetches?: number;
  adapter: ImportedGeoJsonFirestoreAdapter;
  onRender: (state: { importedLayers: any[]; layersLoading: boolean }) => void;
}

function HookHarness({
  tenantId,
  enabled,
  maxLayers,
  maxConcurrentFetches,
  adapter,
  onRender,
}: HookHarnessProps) {
  const result = useImportedGeoJsonLayers(tenantId, {
    enabled,
    maxLayers,
    maxConcurrentFetches,
    firestoreAdapter: adapter,
  });
  onRender(result);
  return null;
}

async function mountHarness(initialProps: Omit<HookHarnessProps, 'onRender'>) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  let latest: { importedLayers: any[]; layersLoading: boolean } = {
    importedLayers: [],
    layersLoading: false,
  };
  let currentProps = initialProps;

  const render = async (nextProps?: Partial<Omit<HookHarnessProps, 'onRender'>>) => {
    if (nextProps) {
      currentProps = { ...currentProps, ...nextProps };
    }
    await act(async () => {
      root.render(
        React.createElement(HookHarness, {
          ...currentProps,
          onRender: (state) => {
            latest = state;
          },
        }),
      );
    });
  };

  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  };

  await render();

  return {
    get state() {
      return latest;
    },
    render,
    unmount,
  };
}

// =========================================================================
// 1. Pure helper unit tests
// =========================================================================

test('isLayerReadyForFeatureFetch treats legacy/active/processed as ready and importing/pending/failed/featuresReady:false as unready', () => {
  assert.equal(isLayerReadyForFeatureFetch({ name: 'Legacy Layer' }), true);
  assert.equal(isLayerReadyForFeatureFetch({ status: 'active' }), true);
  assert.equal(isLayerReadyForFeatureFetch({ status: 'processed', featuresReady: true }), true);
  assert.equal(isLayerReadyForFeatureFetch({ status: 'importing' }), false);
  assert.equal(isLayerReadyForFeatureFetch({ status: 'pending' }), false);
  assert.equal(isLayerReadyForFeatureFetch({ status: 'failed' }), false);
  assert.equal(isLayerReadyForFeatureFetch({ status: 'active', featuresReady: false }), false);
  assert.equal(isLayerReadyForFeatureFetch(null), false);
});

test('getLayerFeatureVersionKey ignores metadata fields (name, styleRules, updatedAt) and tracks feature markers', () => {
  const base = {
    name: 'Parcels A',
    styleRules: [{ property: 'zoning', operator: '==', value: 'SR1', color: '#0e98d9' }],
    updatedAt: { seconds: 1700000000 },
    featuresVersion: 1,
    featuresUpdatedAt: { toMillis: () => 1700000000000 },
    featureCount: 25,
  };
  const metadataEdit = {
    ...base,
    name: 'Parcels A (Renamed)',
    styleRules: [{ property: 'zoning', operator: '==', value: 'GB7', color: '#10b981' }],
    updatedAt: { seconds: 1700009999 },
  };
  const versionBump = {
    ...base,
    featuresVersion: 2,
  };

  assert.equal(getLayerFeatureVersionKey(base), getLayerFeatureVersionKey(metadataEdit));
  assert.notEqual(getLayerFeatureVersionKey(base), getLayerFeatureVersionKey(versionBump));
});

test('reconstructGeoJsonFeature supports both direct GeoJSON docs and wrapped CSV import docs', () => {
  const direct = reconstructGeoJsonFeature('f-1', {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [18.42, -33.92] },
    properties: { erfNumber: '101' },
  });
  assert.deepEqual(direct, {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [18.42, -33.92] },
    properties: { erfNumber: '101' },
    id: 'f-1',
  });

  const wrapped = reconstructGeoJsonFeature('f-2', {
    id: 'f-2',
    feature: {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.43, -33.93] },
      properties: { erfNumber: '202' },
    },
  });
  assert.deepEqual(wrapped, {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [18.43, -33.93] },
    properties: { erfNumber: '202' },
    id: 'f-2',
  });
});

test('mapWithConcurrency enforces concurrency cap and stops early when cancelled', async () => {
  let inFlight = 0;
  let peak = 0;
  let started = 0;
  const items = [1, 2, 3, 4, 5, 6, 7, 8];

  const results = await mapWithConcurrency(items, 3, async (n) => {
    started += 1;
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight -= 1;
    return n * 10;
  });

  assert.equal(peak, 3);
  assert.equal(started, 8);
  assert.deepEqual(results, [10, 20, 30, 40, 50, 60, 70, 80]);

  let cancelStarted = 0;
  await mapWithConcurrency(
    items,
    2,
    async () => {
      cancelStarted += 1;
      await new Promise((r) => setTimeout(r, 5));
    },
    () => cancelStarted >= 2,
  );
  assert.equal(cancelStarted, 2, 'must not start additional work once cancelled');
});

// =========================================================================
// 2. React hook integration tests (query counts, caching, incremental, cancel)
// =========================================================================

test('opening map with imported layer inactive executes ZERO Firestore queries and excludes layers from spatial selection', async () => {
  const adapter = new MockImportedGeoJsonAdapter();
  adapter.setLayerFeatures('layer-1', [makePointFeature('erf-1')]);

  const harness = await mountHarness({
    tenantId: 'tenant-alpha',
    enabled: false,
    adapter,
  });

  assert.equal(adapter.subscribeCalls.length, 0, 'must not subscribe while inactive');
  assert.equal(adapter.fetchCalls.length, 0, 'must not fetch features while inactive');
  assert.equal(harness.state.layersLoading, false);
  assert.deepEqual(harness.state.importedLayers, []);

  // Downstream spatial selection receives 0 imported features while hidden.
  const selectedPool = collectAllVectorFeatures({ importedLayers: harness.state.importedLayers });
  assert.equal(selectedPool.length, 0);

  await harness.unmount();
});

test('enabling imported layer loads tenant layers once with explicit limit, preserves object shape, and reuses cache on toggle off/on', async () => {
  const adapter = new MockImportedGeoJsonAdapter();
  const f1 = makePointFeature('erf-1', 18.42, -33.92, { zoning: 'SR1' });
  const f2 = makePointFeature('erf-2', 18.43, -33.93, { zoning: 'GB7' });
  adapter.setLayerFeatures('layer-1', [f1]);
  adapter.setLayerFeatures('layer-2', [f2]);

  const harness = await mountHarness({
    tenantId: 'tenant-alpha',
    enabled: false,
    adapter,
  });

  // Activate imported_geojson toggle
  await harness.render({ enabled: true });
  assert.equal(adapter.subscribeCalls.length, 1);
  assert.deepEqual(adapter.subscribeCalls[0], {
    tenantId: 'tenant-alpha',
    maxLayers: MAX_IMPORTED_LAYERS,
  });
  assert.equal(harness.state.layersLoading, true);

  const doc1 = makeDoc('layer-1', {
    name: 'Suburb A',
    tenantId: 'tenant-alpha',
    status: 'active',
    featuresReady: true,
    featuresVersion: 1,
    featureCount: 1,
    styleRules: [{ property: 'zoning', operator: '==', value: 'SR1', color: '#0e98d9' }],
  });
  const doc2 = makeDoc('layer-2', {
    name: 'Suburb B',
    tenantId: 'tenant-alpha',
    status: 'active',
    featuresReady: true,
    featuresVersion: 1,
    featureCount: 1,
  });

  await act(async () => {
    adapter.emitSnapshot([doc1, doc2]);
  });

  assert.equal(harness.state.layersLoading, false);
  assert.deepEqual(adapter.fetchCalls, ['layer-1', 'layer-2']);
  assert.equal(harness.state.importedLayers.length, 2);
  assert.equal(harness.state.importedLayers[0].id, 'layer-1');
  assert.equal(harness.state.importedLayers[0].name, 'Suburb A');
  assert.equal(harness.state.importedLayers[0].styleRules.length, 1);
  assert.equal(harness.state.importedLayers[0].geojson.type, 'FeatureCollection');
  assert.deepEqual(harness.state.importedLayers[0].geojson.features, [f1]);

  // Downstream spatial selection includes imported features while active.
  const activePool = collectAllVectorFeatures({ importedLayers: harness.state.importedLayers });
  assert.equal(activePool.length, 2);

  // Toggle OFF: unsubscribes and excludes from selection, but retains session cache.
  await harness.render({ enabled: false });
  assert.equal(adapter.isSubscribed(), false);
  assert.equal(adapter.unsubscribeCount, 1);
  assert.deepEqual(harness.state.importedLayers, []);
  assert.equal(harness.state.layersLoading, false);

  // Toggle ON again: re-subscribes and reuses cached features with ZERO feature subcollection reads.
  await harness.render({ enabled: true });
  assert.equal(adapter.subscribeCalls.length, 2);
  assert.equal(harness.state.importedLayers.length, 2, 'cached layers restored immediately');

  await act(async () => {
    adapter.emitSnapshot([doc1, doc2]);
  });

  assert.equal(
    adapter.fetchCalls.length,
    2,
    're-enabling with unchanged feature versions must execute ZERO additional features reads',
  );
  assert.equal(harness.state.importedLayers.length, 2);

  await harness.unmount();
});

test('incremental updates: single add, feature-version modify, metadata-only modify, and remove', async () => {
  const adapter = new MockImportedGeoJsonAdapter();
  const f1 = makePointFeature('erf-1');
  const f2 = makePointFeature('erf-2');
  const f3 = makePointFeature('erf-3');
  const f2Updated = makePointFeature('erf-2b', 18.45, -33.95);
  adapter.setLayerFeatures('layer-1', [f1]);
  adapter.setLayerFeatures('layer-2', [f2]);
  adapter.setLayerFeatures('layer-3', [f3]);

  const harness = await mountHarness({
    tenantId: 'tenant-alpha',
    enabled: true,
    adapter,
  });

  const doc1 = makeDoc('layer-1', { name: 'Layer 1', status: 'active', featuresVersion: 1, featureCount: 1 });
  const doc2 = makeDoc('layer-2', { name: 'Layer 2', status: 'active', featuresVersion: 1, featureCount: 1 });

  // Initial load: 2 feature reads (1 per layer).
  await act(async () => {
    adapter.emitSnapshot([doc1, doc2]);
  });
  assert.equal(adapter.fetchCalls.length, 2);

  // 1) Add a 3rd layer: ONLY layer-3 is fetched (total 3, NOT 2 + 3 = 5).
  const doc3 = makeDoc('layer-3', { name: 'Layer 3', status: 'active', featuresVersion: 1, featureCount: 1 });
  await act(async () => {
    adapter.emitSnapshot([doc1, doc2, doc3], [{ type: 'added', doc: doc3 }]);
  });
  assert.deepEqual(
    adapter.fetchCalls,
    ['layer-1', 'layer-2', 'layer-3'],
    'adding 1 layer must read features only for that layer (no full-snapshot refetch)',
  );
  assert.equal(harness.state.importedLayers.length, 3);

  // 2) Metadata-only update on layer-1 (name + styleRules + updatedAt changed, featuresVersion unchanged):
  //    ZERO feature reads!
  const doc1Renamed = makeDoc('layer-1', {
    name: 'Layer 1 Renamed',
    styleRules: [{ property: 'erfNumber', operator: '==', value: 'erf-1', color: '#10b981' }],
    updatedAt: { seconds: 1700099999 },
    status: 'active',
    featuresVersion: 1,
    featureCount: 1,
  });
  await act(async () => {
    adapter.emitSnapshot([doc1Renamed, doc2, doc3], [{ type: 'modified', doc: doc1Renamed }]);
  });
  assert.equal(
    adapter.fetchCalls.length,
    3,
    'metadata-only edit must trigger ZERO features subcollection reads',
  );
  assert.equal(harness.state.importedLayers[0].name, 'Layer 1 Renamed');
  assert.equal(harness.state.importedLayers[0].styleRules[0].color, '#10b981');
  assert.deepEqual(harness.state.importedLayers[0].geojson.features, [f1]);

  // 3) Feature version update on layer-2: ONLY layer-2 is refetched (total 4).
  adapter.setLayerFeatures('layer-2', [f2Updated]);
  const doc2V2 = makeDoc('layer-2', {
    name: 'Layer 2',
    status: 'active',
    featuresVersion: 2,
    featureCount: 1,
  });
  await act(async () => {
    adapter.emitSnapshot([doc1Renamed, doc2V2, doc3], [{ type: 'modified', doc: doc2V2 }]);
  });
  assert.deepEqual(adapter.fetchCalls, ['layer-1', 'layer-2', 'layer-3', 'layer-2']);
  assert.deepEqual(harness.state.importedLayers[1].geojson.features, [f2Updated]);

  // 4) Remove layer-3: ZERO feature reads, removed immediately.
  await act(async () => {
    adapter.emitSnapshot([doc1Renamed, doc2V2], [{ type: 'removed', doc: doc3 }]);
  });
  assert.equal(adapter.fetchCalls.length, 4, 'removal must trigger ZERO features reads');
  assert.deepEqual(
    harness.state.importedLayers.map((l) => l.id),
    ['layer-1', 'layer-2'],
  );

  await harness.unmount();
});

test('readiness gate skips importing layers until parent doc is marked ready', async () => {
  const adapter = new MockImportedGeoJsonAdapter();
  const f1 = makePointFeature('erf-1');
  adapter.setLayerFeatures('layer-new', [f1]);

  const harness = await mountHarness({
    tenantId: 'tenant-alpha',
    enabled: true,
    adapter,
  });

  // Parent created with status: 'importing' and featuresReady: false
  const importingDoc = makeDoc('layer-new', {
    name: 'Uploading...',
    status: 'importing',
    featuresReady: false,
    featuresVersion: 0,
    featureCount: 1,
  });
  await act(async () => {
    adapter.emitSnapshot([importingDoc], [{ type: 'added', doc: importingDoc }]);
  });
  assert.equal(adapter.fetchCalls.length, 0, 'must not read partial features while importing');
  assert.equal(harness.state.importedLayers.length, 0);

  // Parent updated to status: 'active' and featuresReady: true after feature writes finish
  const readyDoc = makeDoc('layer-new', {
    name: 'Uploading...',
    status: 'active',
    featuresReady: true,
    featuresVersion: 1,
    featureCount: 1,
  });
  await act(async () => {
    adapter.emitSnapshot([readyDoc], [{ type: 'modified', doc: readyDoc }]);
  });
  assert.deepEqual(adapter.fetchCalls, ['layer-new']);
  assert.equal(harness.state.importedLayers.length, 1);
  assert.deepEqual(harness.state.importedLayers[0].geojson.features, [f1]);

  await harness.unmount();
});

test('caps concurrent per-layer feature fetches to maxConcurrentFetches', async () => {
  const adapter = new MockImportedGeoJsonAdapter();
  const docs: ImportedLayerDocSnapshot[] = [];
  const deferreds: Deferred<any[]>[] = [];

  for (let i = 1; i <= 8; i++) {
    const id = `layer-${i}`;
    docs.push(makeDoc(id, { name: id, status: 'active', featuresVersion: 1, featureCount: 1 }));
    deferreds.push(adapter.deferLayerFetch(id));
  }

  const harness = await mountHarness({
    tenantId: 'tenant-large',
    enabled: true,
    maxConcurrentFetches: 3,
    adapter,
  });

  // Trigger snapshot without awaiting resolution yet.
  act(() => {
    adapter.emitSnapshot(docs);
  });

  // Resolve deferred fetches in waves.
  await act(async () => {
    for (let i = 0; i < deferreds.length; i++) {
      assert.ok(
        adapter.maxConcurrentObserved <= 3,
        `expected max concurrency <= 3, observed ${adapter.maxConcurrentObserved}`,
      );
      deferreds[i].resolve([makePointFeature(`erf-${i + 1}`)]);
      await Promise.resolve();
    }
  });

  assert.equal(adapter.maxConcurrentObserved, 3);
  assert.equal(harness.state.importedLayers.length, 8);
  assert.equal(harness.state.layersLoading, false);

  await harness.unmount();
});

test('switching tenantId or unmounting cancels pending state updates and clears stale layers', async () => {
  const adapter = new MockImportedGeoJsonAdapter();
  const tenantADeferred = adapter.deferLayerFetch('tenant-a-layer');
  adapter.setLayerFeatures('tenant-b-layer', [makePointFeature('erf-b')]);

  const harness = await mountHarness({
    tenantId: 'tenant-A',
    enabled: true,
    adapter,
  });

  // Start fetch for tenant-A
  act(() => {
    adapter.emitSnapshot([
      makeDoc('tenant-a-layer', { name: 'A Layer', status: 'active', featuresVersion: 1 }),
    ]);
  });
  assert.deepEqual(adapter.fetchCalls, ['tenant-a-layer']);

  // Switch tenant BEFORE tenant-A's fetch resolves
  await harness.render({ tenantId: 'tenant-B' });
  assert.deepEqual(harness.state.importedLayers, [], 'stale tenant layers cleared immediately');

  // Resolve tenant-A's stale promise — must be ignored!
  await act(async () => {
    tenantADeferred.resolve([makePointFeature('erf-a-stale')]);
    await Promise.resolve();
  });
  assert.deepEqual(
    harness.state.importedLayers,
    [],
    'stale async response from previous tenant must not overwrite state',
  );

  // Now tenant-B's snapshot arrives
  await act(async () => {
    adapter.emitSnapshot([
      makeDoc('tenant-b-layer', { name: 'B Layer', status: 'active', featuresVersion: 1 }),
    ]);
  });
  assert.deepEqual(
    harness.state.importedLayers.map((l) => l.id),
    ['tenant-b-layer'],
  );

  // Unmount while another fetch is pending: must not throw or leak
  const pendingOnUnmount = adapter.deferLayerFetch('tenant-b-layer-2');
  act(() => {
    adapter.emitSnapshot(
      [
        makeDoc('tenant-b-layer', { name: 'B Layer', status: 'active', featuresVersion: 1 }),
        makeDoc('tenant-b-layer-2', { name: 'B Layer 2', status: 'active', featuresVersion: 1 }),
      ],
      [
        {
          type: 'added',
          doc: makeDoc('tenant-b-layer-2', { name: 'B Layer 2', status: 'active', featuresVersion: 1 }),
        },
      ],
    );
  });

  await harness.unmount();
  assert.equal(adapter.isSubscribed(), false);

  // Resolving after unmount should be a safe no-op
  pendingOnUnmount.resolve([makePointFeature('erf-b2')]);
  await Promise.resolve();
});

test('assigns deterministic layer-scoped IDs to untagged imported features without mutating raw payloads and preserves explicit IDs', async () => {
  const adapter = new MockImportedGeoJsonAdapter();
  const rawUntagged = Object.freeze({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
    properties: Object.freeze({ name: 'Untagged parcel' }),
  });
  const rawWithObjectId = Object.freeze({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [18.43, -33.93] },
    properties: Object.freeze({ OBJECTID: 777 }),
  });
  const rawWithErfNo = Object.freeze({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [18.44, -33.94] },
    properties: Object.freeze({ ERF_NO: 'ERF-888' }),
  });

  adapter.setLayerFeatures('upload-untagged', [rawUntagged, rawWithObjectId, rawWithErfNo]);

  const harness = await mountHarness({
    tenantId: 'tenant-alpha',
    enabled: true,
    adapter,
  });

  await act(async () => {
    adapter.emitSnapshot([
      makeDoc('upload-untagged', {
        name: 'Uploaded Untagged Layer',
        status: 'active',
        featuresReady: true,
        featuresVersion: 1,
        featureCount: 3,
      }),
    ]);
  });

  assert.equal(harness.state.importedLayers.length, 1);
  const features = harness.state.importedLayers[0].geojson.features;
  assert.equal(features.length, 3);

  // Untagged feature received deterministic layer-scoped ID without mutating raw input
  assert.equal(features[0].id, 'ingest:upload-untagged:0');
  assert.equal('id' in rawUntagged, false);
  assert.notEqual(features[0], rawUntagged);

  // Explicit OBJECTID and ERF_NO features are preserved untouched
  assert.equal(features[1], rawWithObjectId);
  assert.equal(features[2], rawWithErfNo);

  // Downstream collectAllVectorFeatures, deriveFeatureId, and resolveTableIdsToFeatures agree
  const pool = collectAllVectorFeatures({ importedLayers: harness.state.importedLayers });
  const collectedUntagged = pool.find((f) => f.id === 'ingest:upload-untagged:0');
  assert.ok(collectedUntagged);
  assert.equal(deriveFeatureId(collectedUntagged), 'ingest:upload-untagged:0');

  const synced = await resolveTableIdsToFeatures(['ingest:upload-untagged:0'], {
    importedLayers: harness.state.importedLayers,
  });
  assert.equal(synced.length, 1);
  assert.strictEqual(synced[0], collectedUntagged);

  // Direct reconstructGeoJsonFeature fallback when docId is empty
  const reconstructed = reconstructGeoJsonFeature(
    '',
    { type: 'Feature', geometry: { type: 'Point', coordinates: [18.42, -33.92] }, properties: {} },
    'upload-untagged',
    5,
  );
  assert.equal(reconstructed.id, 'ingest:upload-untagged:5');

  await harness.unmount();
});

test('passes featuresVersion to fetchLayerFeatures and filters Firestore query when featuresVersion > 0', async () => {
  assert.equal(getPositiveFeaturesVersion({ featuresVersion: 3 }), 3);
  assert.equal(getPositiveFeaturesVersion({ featureVersion: 2 }), 2);
  assert.equal(getPositiveFeaturesVersion({ featuresVersion: 0 }), undefined);
  assert.equal(getPositiveFeaturesVersion({}), undefined);

  // Versioned query attaches a where('featuresVersion', '==', 2) filter; legacy (0/undefined) stays unfiltered.
  const versionedQuery = buildLayerFeaturesQuery('layer-v2', 2) as unknown as {
    type?: string;
    _query?: { filters?: Array<{ field?: { segments?: string[] }; op?: string; value?: { integerValue?: string } }> };
  };
  assert.equal(versionedQuery.type, 'query');
  const filters = versionedQuery._query?.filters ?? [];
  assert.equal(filters.length, 1);
  assert.deepEqual(filters[0]?.field?.segments, ['featuresVersion']);
  assert.equal(filters[0]?.op, '==');
  assert.equal(filters[0]?.value?.integerValue, '2');

  const legacyZeroQuery = buildLayerFeaturesQuery('layer-legacy', 0) as unknown as { type?: string };
  assert.equal(legacyZeroQuery.type, 'collection');

  const legacyUnsetQuery = buildLayerFeaturesQuery('layer-legacy') as unknown as { type?: string };
  assert.equal(legacyUnsetQuery.type, 'collection');

  const adapter = new MockImportedGeoJsonAdapter();
  adapter.setLayerFeatures('layer-v2', [makePointFeature('f-0')]);
  adapter.setLayerFeatures('layer-legacy', [makePointFeature('legacy-0')]);

  const harness = await mountHarness({
    tenantId: 'tenant-alpha',
    enabled: true,
    adapter,
  });

  await act(async () => {
    adapter.emitSnapshot([
      makeDoc('layer-v2', {
        name: 'Versioned Layer',
        status: 'processed',
        featuresReady: true,
        featuresVersion: 2,
        featureCount: 1,
      }),
      makeDoc('layer-legacy', {
        name: 'Legacy Layer',
        status: 'processed',
        featuresReady: true,
      }),
    ]);
  });

  assert.equal(adapter.fetchCallDetails.length, 2);
  assert.deepEqual(adapter.fetchCallDetails[0], { layerId: 'layer-v2', featuresVersion: 2 });
  assert.equal(adapter.fetchCallDetails[1].layerId, 'layer-legacy');
  assert.equal(adapter.fetchCallDetails[1].featuresVersion, undefined);

  await harness.unmount();
});

