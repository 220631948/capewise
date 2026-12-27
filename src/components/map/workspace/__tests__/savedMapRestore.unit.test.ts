/**
 * ============================================================
 * FILE: src/components/map/workspace/__tests__/savedMapRestore.unit.test.ts
 * PURPOSE:
 *   Unit tests for unified saved-map restoration (`savedMapRestore.ts`) and
 *   static wiring verification for MapPage and AddBookmarkDialog.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveSavedMapParcel checks Firestore doc ID first, then
 *     erfNumber query, then local cadastre store (id or erfNumber)
 *   - Verify applySavedMapRestore restores viewport, layers, style extras,
 *     parcel filters, compare tray items, selected parcel, and drawer state
 *   - Verify cancellation guard suppresses stale async parcel selection and
 *     drawer opening
 *   - Verify backwards compatibility with legacy saved views without filters
 *     or visibleLayers
 *   - Verify MapPage routes location.state.savedMapId through restoreSavedMap
 *     and restores bookmark activeLayers in handleFocusBookmark
 *
 * ARCHITECTURE ROLE:
 *   Standalone Node/tsx unit test suite with zero browser or live Firestore
 *   dependencies.
 *
 * KEY ELEMENTS:
 *   - resolveSavedMapParcel tests
 *   - applySavedMapRestore tests
 *   - MapPage & AddBookmarkDialog wiring assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/components/map/workspace/savedMapRestore
 *   - @/components/map/workspace/saveViewPayload
 *
 * DATA FLOW:
 *   Input: Synthetic SavedMap fixtures and stubbed state/lookup callbacks
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for unified saved-map restore and bookmark layers.
 *
 * AI AGENT NOTES:
 *   - Keep tests pure and free of live Firestore/browser dependencies.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applySavedMapRestore,
  resolveSavedMapParcel,
} from '@/components/map/workspace/savedMapRestore';
import {
  buildSaveViewActiveFilters,
  type SavedParcelFilters,
} from '@/components/map/workspace/saveViewPayload';
import type { SavedMap } from '@/hooks/useSavedMaps';

interface TestParcel {
  id: string;
  erfNumber: string;
  suburb: string;
}

const SAMPLE_SAVED_MAP: SavedMap = {
  id: 'sm-zoning-1',
  ownerUid: 'analyst-1',
  tenantId: 'tenant-1',
  projectId: 'proj-cbd',
  title: 'CBD Zoning Review',
  description: 'Filtered SR1/GB7 parcels with heritage overlay',
  viewport: {
    longitude: 18.4241,
    latitude: -33.9249,
    zoom: 15.5,
    pitch: 20,
    bearing: 15,
  },
  visibleLayers: ['cadastre', 'zoning', 'heritage'],
  activeFilters: buildSaveViewActiveFilters({
    baseMap: 'satellite',
    mapTheme: 'dark',
    layerOpacities: { zoning: 0.65 },
    parcelFilters: {
      locations: ['Cape Town CBD'],
      zoning: ['GB7'],
      propertyTypes: ['Commercial'],
      areaMin: 500,
      areaMax: 5000,
      priceMin: null,
      priceMax: null,
    },
  }),
  selectedParcelId: 'erf-doc-9001',
  compareTrayIds: ['erf-doc-9001', 'erf-doc-9002'],
  createdAt: null,
  updatedAt: null,
};

test('resolveSavedMapParcel: resolves live Firestore parcel by document ID first', async () => {
  const calls: string[] = [];
  const expected: TestParcel = { id: 'erf-doc-9001', erfNumber: '9001', suburb: 'Gardens' };

  const result = await resolveSavedMapParcel<TestParcel>('erf-doc-9001', {
    getDocById: async (id) => {
      calls.push(`doc:${id}`);
      return expected;
    },
    queryByErfNumber: async (erfNumber) => {
      calls.push(`erfNumber:${erfNumber}`);
      return null;
    },
    findLocalParcel: (id) => {
      calls.push(`local:${id}`);
      return null;
    },
  });

  assert.deepEqual(result, expected);
  assert.deepEqual(calls, ['doc:erf-doc-9001']);
});

test('resolveSavedMapParcel: falls back to erfNumber query when doc ID misses', async () => {
  const calls: string[] = [];
  const legacyParcel: TestParcel = { id: 'doc-1234', erfNumber: '1234', suburb: 'Sea Point' };

  const result = await resolveSavedMapParcel<TestParcel>('1234', {
    getDocById: async (id) => {
      calls.push(`doc:${id}`);
      return null;
    },
    queryByErfNumber: async (erfNumber) => {
      calls.push(`erfNumber:${erfNumber}`);
      return legacyParcel;
    },
    findLocalParcel: (id) => {
      calls.push(`local:${id}`);
      return null;
    },
  });

  assert.deepEqual(result, legacyParcel);
  assert.deepEqual(calls, ['doc:1234', 'erfNumber:1234']);
});

test('resolveSavedMapParcel: falls back to local cadastre store when Firestore misses or throws', async () => {
  const calls: string[] = [];
  const demoParcel: TestParcel = { id: 'wcgp-demo-42', erfNumber: '42', suburb: 'Camps Bay' };

  const result = await resolveSavedMapParcel<TestParcel>('wcgp-demo-42', {
    getDocById: async (id) => {
      calls.push(`doc:${id}`);
      throw new Error('offline');
    },
    queryByErfNumber: async (erfNumber) => {
      calls.push(`erfNumber:${erfNumber}`);
      return null;
    },
    findLocalParcel: (id) => {
      calls.push(`local:${id}`);
      return id === demoParcel.id || id === demoParcel.erfNumber ? demoParcel : null;
    },
  });

  assert.deepEqual(result, demoParcel);
  assert.deepEqual(calls, ['doc:wcgp-demo-42', 'erfNumber:wcgp-demo-42', 'local:wcgp-demo-42']);
});

test('applySavedMapRestore: restores camera, layers, extras, filters, compare tray, parcel, and opens drawer', async () => {
  let viewState: unknown = null;
  let flyToArgs: unknown = null;
  let activeLayers: string[] = [];
  let baseMap = '';
  let mapTheme = '';
  let layerOpacities: Record<string, number> = { cadastre: 1 };
  let restoredFilters: SavedParcelFilters | null = null;
  let selectedParcel: TestParcel | null = null;
  let drawerOpen = false;
  const compareAdded: string[] = [];
  let announcedTitle = '';

  const liveParcel: TestParcel = { id: 'erf-doc-9001', erfNumber: '9001', suburb: 'Cape Town CBD' };

  await applySavedMapRestore<TestParcel>(
    SAMPLE_SAVED_MAP,
    {
      setViewState: (next) => {
        viewState = next;
      },
      flyTo: (opts) => {
        flyToArgs = opts;
      },
      setActiveLayers: (layers) => {
        activeLayers = layers;
      },
      setBaseMap: (next) => {
        baseMap = next;
      },
      setMapTheme: (next) => {
        mapTheme = next;
      },
      setLayerOpacities: (updater) => {
        layerOpacities = updater(layerOpacities);
      },
      replaceMapFilters: (filters) => {
        restoredFilters = filters;
      },
      resolveParcel: async () => liveParcel,
      setSelectedErf: (parcel) => {
        selectedParcel = parcel;
      },
      setDrawerOpen: (open) => {
        drawerOpen = open;
      },
      hasCompareItem: (id) => compareAdded.includes(id),
      addToCompare: (item) => {
        compareAdded.push(item.id);
      },
      maxCompareItems: 4,
      announceRestore: (title) => {
        announcedTitle = title;
      },
      logLegacy: () => {},
    },
    { announce: true },
  );

  assert.deepEqual(viewState, {
    longitude: 18.4241,
    latitude: -33.9249,
    zoom: 15.5,
    pitch: 20,
    bearing: 15,
  });
  assert.ok(flyToArgs);
  assert.deepEqual(activeLayers, ['cadastre', 'zoning', 'heritage']);
  assert.equal(baseMap, 'satellite');
  assert.equal(mapTheme, 'dark');
  assert.deepEqual(layerOpacities, { cadastre: 1, zoning: 0.65 });
  assert.deepEqual(restoredFilters, {
    locations: ['Cape Town CBD'],
    zoning: ['GB7'],
    propertyTypes: ['Commercial'],
    areaMin: 500,
    areaMax: 5000,
    priceMin: null,
    priceMax: null,
  });
  assert.deepEqual(compareAdded, ['erf-doc-9001', 'erf-doc-9002']);
  assert.deepEqual(selectedParcel, liveParcel);
  assert.equal(drawerOpen, true);
  assert.equal(announcedTitle, 'CBD Zoning Review');
});

test('applySavedMapRestore: cancellation guard prevents stale parcel selection and drawer open', async () => {
  let cancelled = false;
  let selectedParcel: TestParcel | null = null;
  let drawerOpen = false;

  const restorePromise = applySavedMapRestore<TestParcel>(
    SAMPLE_SAVED_MAP,
    {
      setViewState: () => {},
      setActiveLayers: () => {},
      setBaseMap: () => {},
      setMapTheme: () => {},
      setLayerOpacities: () => {},
      replaceMapFilters: () => {},
      resolveParcel: async () => {
        cancelled = true;
        return { id: 'erf-doc-9001', erfNumber: '9001', suburb: 'Cape Town CBD' };
      },
      setSelectedErf: (parcel) => {
        selectedParcel = parcel;
      },
      setDrawerOpen: (open) => {
        drawerOpen = open;
      },
      hasCompareItem: () => false,
      addToCompare: () => {},
      maxCompareItems: 4,
      logLegacy: () => {},
    },
    { isCancelled: () => cancelled },
  );

  await restorePromise;

  assert.equal(selectedParcel, null);
  assert.equal(drawerOpen, false);
});

test('applySavedMapRestore: legacy camera-only saved map without filters or layers restores safely', async () => {
  let activeLayersCalled = false;
  let replaceFiltersCalled = false;
  let drawerOpenCalled = false;
  const legacyLogs: string[] = [];

  const legacySavedMap: SavedMap = {
    id: 'sm-legacy',
    ownerUid: 'analyst-1',
    tenantId: 'tenant-1',
    projectId: null,
    title: 'Legacy View',
    description: '',
    viewport: {
      longitude: 18.4241,
      latitude: -33.9249,
      zoom: 13,
      pitch: 0,
      bearing: 0,
    },
    visibleLayers: [],
    activeFilters: null,
    selectedParcelId: null,
    compareTrayIds: [],
    createdAt: null,
    updatedAt: null,
  };

  await applySavedMapRestore<TestParcel>(legacySavedMap, {
    setViewState: () => {},
    setActiveLayers: () => {
      activeLayersCalled = true;
    },
    setBaseMap: () => {},
    setMapTheme: () => {},
    setLayerOpacities: () => {},
    replaceMapFilters: () => {
      replaceFiltersCalled = true;
    },
    resolveParcel: async () => null,
    setSelectedErf: () => {},
    setDrawerOpen: () => {
      drawerOpenCalled = true;
    },
    hasCompareItem: () => false,
    addToCompare: () => {},
    maxCompareItems: 4,
    logLegacy: (msg) => {
      legacyLogs.push(msg);
    },
  });

  assert.equal(activeLayersCalled, false);
  assert.equal(replaceFiltersCalled, false);
  assert.equal(drawerOpenCalled, false);
  assert.ok(legacyLogs.length > 0);
});

test('MapPage and AddBookmarkDialog static wiring: unified restore and bookmark activeLayers', () => {
  const mapPageSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'),
    'utf8',
  );
  const addBookmarkSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/AddBookmarkDialog.tsx'),
    'utf8',
  );

  assert.ok(
    mapPageSrc.includes('restoreSavedMap(sm, { isCancelled: () => cancelled })'),
    'location.state.savedMapId must delegate to restoreSavedMap',
  );
  assert.ok(
    mapPageSrc.includes("doc(db, 'erfs', id)"),
    'restoreSavedMap must query Firestore erfs by document ID first',
  );
  assert.ok(
    mapPageSrc.includes('if (target.activeLayers !== undefined)'),
    'handleFocusBookmark must restore activeLayers when present on target',
  );
  assert.ok(
    addBookmarkSrc.includes('activeLayers: mergedActiveLayers'),
    'AddBookmarkDialog must persist activeLayers into createBookmark mapState',
  );
});
