/**
 * ============================================================
 * FILE: src/store/map/__tests__/mapWorkspaceStore.test.ts
 * PURPOSE:
 *   Behaviour proof for the intent-only map workspace store: selection math,
 *   dock/tool/layer actions, width clamps, and the boundary that keeps
 *   geometry, React and MapLibre out of the store.
 * RESPONSIBILITIES:
 *   - Pin every action's invariants (additive selection, exclusive tool mode,
 *     clamped opacity and dock width)
 *   - Prove MAP_INTENT_KEYS is the whole owned surface and matches defaults
 *   - Guard the file against maplibre-gl / React / fetch / geometry imports
 * ARCHITECTURE ROLE:
 *   Phase 0 contract gate (docs/planning/2026-11-08-map-workspace-v2-contract.md).
 *   Runs in the `test:unit` suite with node:test via tsx.
 * KEY ELEMENTS:
 *   - intent defaults, selection, dock, tools, layers, persistence surface
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 * DATA FLOW:
 *   Input:  direct calls to the store actions
 *   Output: assertion failures, or a passed count on stdout
 * AI AGENT NOTES:
 *   - These are contract tests: change the contract first, then this file.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DOCK_DEFAULT_WIDTH,
  DOCK_MAX_WIDTH,
  DOCK_MIN_WIDTH,
  MAP_INTENT_KEYS,
  createInitialIntent,
  resetMapWorkspaceStore,
  useMapWorkspaceStore,
} from '../mapWorkspaceStore';

const actions = () => useMapWorkspaceStore.getState();

test('initial intent is the documented calm default', () => {
  resetMapWorkspaceStore();
  const state = actions();
  assert.equal(state.dockOpen, false, 'dock must start closed');
  assert.equal(state.dockObject, 'parcel');
  assert.equal(state.parcelSection, 'overview');
  assert.equal(state.dockWidth, DOCK_DEFAULT_WIDTH);
  assert.equal(state.leftRailExpanded, false, 'left rail starts collapsed');
  assert.equal(state.selectedParcelId, null);
  assert.deepEqual(state.selectedParcelIds, []);
  assert.equal(state.tool, 'none');
  assert.equal(state.drawMode, null);
  assert.equal(state.baseMap, 'hybrid');
  assert.deepEqual(state.activeLayers, []);
  assert.deepEqual(state.layerOpacities, {});
  assert.equal(state.searchQuery, '');
  assert.equal(state.filtersOpen, false);
});

test('MAP_INTENT_KEYS matches the intent object exactly, actions excluded', () => {
  resetMapWorkspaceStore();
  const intent = createInitialIntent();
  assert.deepEqual([...MAP_INTENT_KEYS].sort(), Object.keys(intent).sort());
  for (const key of MAP_INTENT_KEYS) {
    assert.equal(
      typeof (actions() as unknown as Record<string, unknown>)[key] === 'function',
      false,
      `${key} must be intent, not an action`,
    );
  }
});

test('selectParcel replaces selection unless additive', () => {
  resetMapWorkspaceStore();
  actions().selectParcel('erf-1');
  assert.equal(actions().selectedParcelId, 'erf-1');
  assert.deepEqual(actions().selectedParcelIds, ['erf-1']);

  actions().selectParcel('erf-2');
  assert.equal(actions().selectedParcelId, 'erf-2');
  assert.deepEqual(actions().selectedParcelIds, ['erf-2'], 'non-additive replaces');

  actions().selectParcel('erf-3', true);
  assert.equal(actions().selectedParcelId, 'erf-3');
  assert.deepEqual(actions().selectedParcelIds, ['erf-2', 'erf-3']);
});

test('toggleParcelSelection adds, then removes and falls back to the last remaining id', () => {
  resetMapWorkspaceStore();
  actions().selectParcel('erf-1');
  actions().toggleParcelSelection('erf-2');
  assert.deepEqual(actions().selectedParcelIds, ['erf-1', 'erf-2']);

  actions().toggleParcelSelection('erf-2');
  assert.deepEqual(actions().selectedParcelIds, ['erf-1']);
  assert.equal(actions().selectedParcelId, 'erf-1');

  actions().toggleParcelSelection('erf-1');
  assert.deepEqual(actions().selectedParcelIds, []);
  assert.equal(actions().selectedParcelId, null, 'emptying selection clears the primary id');
});

test('clearSelection drops ids and hover together', () => {
  resetMapWorkspaceStore();
  actions().selectParcel('erf-1');
  actions().setHoveredParcel('erf-9');
  actions().clearSelection();
  assert.equal(actions().selectedParcelId, null);
  assert.deepEqual(actions().selectedParcelIds, []);
  assert.equal(actions().hoveredParcelId, null);
});

test('openDock opens and switches object; closeDock keeps the remembered object', () => {
  resetMapWorkspaceStore();
  actions().openDock('layers');
  assert.equal(actions().dockOpen, true);
  assert.equal(actions().dockObject, 'layers');

  actions().openDock('analysis');
  assert.equal(actions().dockObject, 'analysis');

  actions().closeDock();
  assert.equal(actions().dockOpen, false);
  assert.equal(actions().dockObject, 'analysis', 'reopening must return to the last object');
});

test('setDockWidth clamps to the contract band', () => {
  resetMapWorkspaceStore();
  actions().setDockWidth(200);
  assert.equal(actions().dockWidth, DOCK_MIN_WIDTH);
  actions().setDockWidth(900);
  assert.equal(actions().dockWidth, DOCK_MAX_WIDTH);
  actions().setDockWidth(400);
  assert.equal(actions().dockWidth, 400);
  assert.equal(DOCK_MIN_WIDTH, 320);
  assert.equal(DOCK_MAX_WIDTH, 480);
});

test('setTool is exclusive and seeds polygon draw mode only for draw', () => {
  resetMapWorkspaceStore();
  actions().setTool('measure');
  assert.equal(actions().tool, 'measure');
  assert.equal(actions().drawMode, null);

  actions().setTool('draw');
  assert.equal(actions().tool, 'draw');
  assert.equal(actions().drawMode, 'polygon');

  actions().setDrawMode('rectangle');
  assert.equal(actions().drawMode, 'rectangle');

  actions().setTool('select');
  assert.equal(actions().tool, 'select');
  assert.equal(actions().drawMode, null, 'leaving draw must not leave a stale draw mode');
});

test('toggleLayer adds and removes without reordering survivors', () => {
  resetMapWorkspaceStore();
  actions().toggleLayer('zoning');
  actions().toggleLayer('heritage');
  actions().toggleLayer('transit');
  assert.deepEqual(actions().activeLayers, ['zoning', 'heritage', 'transit']);

  actions().toggleLayer('heritage');
  assert.deepEqual(actions().activeLayers, ['zoning', 'transit']);

  actions().toggleLayer('zoning');
  assert.deepEqual(actions().activeLayers, ['transit']);
});

test('setLayerOpacity clamps to 0..1 and keeps other layers', () => {
  resetMapWorkspaceStore();
  actions().setLayerOpacity('zoning', 0.4);
  actions().setLayerOpacity('zoning', 2);
  assert.equal(actions().layerOpacities.zoning, 1);
  actions().setLayerOpacity('zoning', -1);
  assert.equal(actions().layerOpacities.zoning, 0);
  actions().setLayerOpacity('flood', 0.25);
  assert.deepEqual(actions().layerOpacities, { zoning: 0, flood: 0.25 });
});

test('resetMapWorkspaceStore restores defaults and keeps actions callable', () => {
  actions().selectParcel('erf-1');
  actions().openDock('ai');
  actions().setDockWidth(470);
  resetMapWorkspaceStore();
  assert.equal(actions().dockOpen, false);
  assert.equal(actions().dockWidth, DOCK_DEFAULT_WIDTH);
  assert.equal(actions().selectedParcelId, null);
  assert.equal(typeof actions().openDock, 'function');
});

test('store source stays free of React, MapLibre, fetch and geometry types', () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), 'src/store/map/mapWorkspaceStore.ts'),
    'utf8',
  );
  const importLines = source
    .split('\n')
    .filter((line) => /^\s*(import|export)[^;\n]*from\s*['"]/.test(line));
  for (const line of importLines) {
    assert.doesNotMatch(line, /maplibre-gl|react|firebase|@turf\//, `forbidden import: ${line.trim()}`);
  }
  // Prose in the FILE: header may name what the store must not own; only code counts.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\bfetch\s*\(/, 'store must not fetch');
  assert.doesNotMatch(code, /\b(GeoJSON|FeatureCollection|ErfRecord)\b/, 'store must not own geometry or records');
});

test('persistence stays limited to layout intent', () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), 'src/store/map/mapWorkspaceStore.ts'),
    'utf8',
  );
  const partialize = source.match(/partialize:\s*\(state\)\s*=>\s*\(\{([\s\S]*?)\}\)/);
  assert.ok(partialize, 'store must declare a partialize block');
  const persistedKeys = [...partialize[1].matchAll(/(\w+):\s*state\./g)].map((m) => m[1]).sort();
  assert.deepEqual(persistedKeys, ['dockObject', 'dockWidth', 'leftRailExpanded']);
});
