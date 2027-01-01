/**
 * ============================================================
 * FILE: src/pages/app/__tests__/MapPageDrawingHistory.unit.test.ts
 * PURPOSE:
 *   Unit tests for the bounded drawing undo/redo history stack in
 *   src/pages/app/map/useDrawingHistory.ts and WCAG 2.2 SC 2.1.4 compliant
 *   drawing keyboard shortcuts exported from src/pages/app/MapPage.tsx.
 *
 * RESPONSIBILITIES:
 *   - Verify history push, undo, redo, redo-branch invalidation, 50-step cap, and clear
 *   - Verify defensive snapshot cloning and EPSG:4326 geometry offset for duplication
 *   - Verify resolveMapDrawingShortcut handles Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y,
 *     Ctrl/Cmd+D, and Alt+Shift+P/L/G/R while rejecting bare keys and editable targets
 *   - Verify static wiring across MapPage.tsx, useDrawings.ts, MapToolsZone.tsx,
 *     SpatialActionPill.tsx, and DrawToolbar.tsx
 *
 * ARCHITECTURE ROLE:
 *   Focused regression suite for /app/map drawing history and shortcut contracts.
 *   Runs via: npx tsx --test src/pages/app/__tests__/MapPageDrawingHistory.unit.test.ts
 *
 * KEY ELEMENTS:
 *   - Pure history stack transition assertions
 *   - resolveMapDrawingShortcut assertions
 *   - Static source contract assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/pages/app/map/useDrawingHistory
 *   - @/pages/app/MapPage (resolveMapDrawingShortcut, MapSelectionShortcutEvent)
 *
 * DATA FLOW:
 *   Input: synthetic drawing command entries, synthetic keyboard events, and source files
 *   Output: pass/fail assertions on stack invariants, shortcut resolution, and wiring
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created alongside drawing undo stack, toolbar controls, and shortcuts.
 *
 * AI AGENT NOTES:
 *   - Keep bare single-character drawing shortcuts blocked (WCAG 2.2 SC 2.1.4).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_DRAWING_HISTORY_ENTRIES,
  createEmptyDrawingHistoryState,
  pushDrawingHistoryEntry,
  undoDrawingHistory,
  redoDrawingHistory,
  clearDrawingHistory,
  offsetDrawingGeometry,
  type DrawingHistoryEntry,
} from '@/pages/app/map/useDrawingHistory';
import {
  resolveMapDrawingShortcut,
  type MapSelectionShortcutEvent,
} from '@/pages/app/MapPage';

const SAMPLE_STYLE = {
  strokeColor: '#3b82f6',
  strokeWidth: 2,
  fillColor: '#3b82f6',
  fillOpacity: 0.25,
};

function makeCreateEntry(id: string): DrawingHistoryEntry {
  return {
    type: 'create',
    drawing: {
      id,
      title: `Drawing ${id}`,
      geometryType: 'Point',
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
      style: { ...SAMPLE_STYLE },
      privacy: 'private',
      sourceRefs: [],
      projectId: 'proj-1',
      parcelId: null,
      imageUrl: null,
    },
  };
}

function makeKeyEvent(
  overrides: Partial<MapSelectionShortcutEvent> = {},
): MapSelectionShortcutEvent {
  return {
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    code: 'KeyZ',
    key: 'z',
    target: { tagName: 'DIV' } as unknown as EventTarget,
    ...overrides,
  };
}

test('drawing history stack supports push, undo, redo, and clears future on new push', () => {
  let state = createEmptyDrawingHistoryState();
  assert.equal(state.past.length, 0);
  assert.equal(state.future.length, 0);

  const createEntry = makeCreateEntry('d-1');
  const geomEntry: DrawingHistoryEntry = {
    type: 'geometry',
    drawingId: 'd-1',
    before: {
      geometryType: 'Point',
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
    },
    after: {
      geometryType: 'Point',
      geometry: { type: 'Point', coordinates: [18.43, -33.93] },
    },
  };
  const propsEntry: DrawingHistoryEntry = {
    type: 'props',
    drawingId: 'd-1',
    before: {
      title: 'Drawing d-1',
      style: { ...SAMPLE_STYLE },
      projectId: 'proj-1',
      imageUrl: null,
    },
    after: {
      title: 'Renamed Parcel',
      style: { ...SAMPLE_STYLE, strokeColor: '#ef4444' },
      projectId: 'proj-1',
      imageUrl: null,
    },
  };

  state = pushDrawingHistoryEntry(state, createEntry);
  state = pushDrawingHistoryEntry(state, geomEntry);
  state = pushDrawingHistoryEntry(state, propsEntry);
  assert.equal(state.past.length, 3);
  assert.equal(state.future.length, 0);

  // Undo props
  const undo1 = undoDrawingHistory(state);
  assert.equal(undo1.entry?.type, 'props');
  state = undo1.state;
  assert.equal(state.past.length, 2);
  assert.equal(state.future.length, 1);

  // Undo geometry
  const undo2 = undoDrawingHistory(state);
  assert.equal(undo2.entry?.type, 'geometry');
  state = undo2.state;
  assert.equal(state.past.length, 1);
  assert.equal(state.future.length, 2);

  // Redo geometry
  const redo1 = redoDrawingHistory(state);
  assert.equal(redo1.entry?.type, 'geometry');
  state = redo1.state;
  assert.equal(state.past.length, 2);
  assert.equal(state.future.length, 1);

  // Pushing a new entry clears the remaining redo branch
  state = pushDrawingHistoryEntry(state, makeCreateEntry('d-2'));
  assert.equal(state.past.length, 3);
  assert.equal(state.future.length, 0);

  // Clear resets both stacks
  state = clearDrawingHistory();
  assert.equal(state.past.length, 0);
  assert.equal(state.future.length, 0);
  assert.equal(undoDrawingHistory(state).entry, null);
  assert.equal(redoDrawingHistory(state).entry, null);
});

test('drawing history stack enforces the 50-entry cap and clones snapshots defensively', () => {
  assert.equal(MAX_DRAWING_HISTORY_ENTRIES, 50);

  let state = createEmptyDrawingHistoryState();
  const mutableEntry = makeCreateEntry('d-0');
  state = pushDrawingHistoryEntry(state, mutableEntry);

  // Mutating the original entry after pushing must not mutate the stored snapshot
  if (mutableEntry.type === 'create' && mutableEntry.drawing.geometry.type === 'Point') {
    mutableEntry.drawing.geometry.coordinates[0] = 0;
  }
  const storedFirst = state.past[0];
  assert.equal(storedFirst.type, 'create');
  if (storedFirst.type === 'create' && storedFirst.drawing.geometry.type === 'Point') {
    assert.equal(storedFirst.drawing.geometry.coordinates[0], 18.4241);
  }

  for (let i = 1; i <= 55; i += 1) {
    state = pushDrawingHistoryEntry(state, makeCreateEntry(`d-${i}`));
  }

  assert.equal(state.past.length, 50);
  const oldest = state.past[0];
  const newest = state.past[state.past.length - 1];
  assert.equal(oldest.type, 'create');
  assert.equal(newest.type, 'create');
  if (oldest.type === 'create' && newest.type === 'create') {
    assert.equal(oldest.drawing.id, 'd-6');
    assert.equal(newest.drawing.id, 'd-55');
  }
});

test('offsetDrawingGeometry offsets coordinates without mutating input geometry', () => {
  const original: GeoJSON.Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [18.42, -33.92],
        [18.43, -33.92],
        [18.43, -33.93],
        [18.42, -33.92],
      ],
    ],
  };

  const shifted = offsetDrawingGeometry(original, 0.001, -0.002);
  assert.deepEqual(original.coordinates[0][0], [18.42, -33.92]);
  assert.ok(Math.abs(shifted.coordinates[0][0][0] - 18.421) < 1e-9);
  assert.ok(Math.abs(shifted.coordinates[0][0][1] - -33.922) < 1e-9);
});

test('resolveMapDrawingShortcut resolves undo, redo, duplicate, and Alt+Shift drawing modes', () => {
  // Undo
  assert.deepEqual(
    resolveMapDrawingShortcut(makeKeyEvent({ ctrlKey: true, code: 'KeyZ', key: 'z' })),
    { type: 'undo' },
  );
  assert.deepEqual(
    resolveMapDrawingShortcut(makeKeyEvent({ metaKey: true, code: 'KeyZ', key: 'z' })),
    { type: 'undo' },
  );

  // Redo
  assert.deepEqual(
    resolveMapDrawingShortcut(makeKeyEvent({ ctrlKey: true, shiftKey: true, code: 'KeyZ', key: 'Z' })),
    { type: 'redo' },
  );
  assert.deepEqual(
    resolveMapDrawingShortcut(makeKeyEvent({ metaKey: true, shiftKey: true, code: 'KeyZ', key: 'Z' })),
    { type: 'redo' },
  );
  assert.deepEqual(
    resolveMapDrawingShortcut(makeKeyEvent({ ctrlKey: true, code: 'KeyY', key: 'y' })),
    { type: 'redo' },
  );

  // Duplicate
  assert.deepEqual(
    resolveMapDrawingShortcut(makeKeyEvent({ ctrlKey: true, code: 'KeyD', key: 'd' })),
    { type: 'duplicate' },
  );
  assert.deepEqual(
    resolveMapDrawingShortcut(makeKeyEvent({ metaKey: true, code: 'KeyD', key: 'd' })),
    { type: 'duplicate' },
  );

  // Drawing mode shortcuts (WCAG 2.2 SC 2.1.4 Alt+Shift modifier pattern)
  const modeCases: Array<{ code: string; key: string; mode: 'point' | 'line' | 'polygon' | 'square' }> = [
    { code: 'KeyP', key: '∏', mode: 'point' },
    { code: 'KeyL', key: 'Ò', mode: 'line' },
    { code: 'KeyG', key: '˝', mode: 'polygon' },
    { code: 'KeyR', key: '‰', mode: 'square' },
  ];
  for (const { code, key, mode } of modeCases) {
    assert.deepEqual(
      resolveMapDrawingShortcut(makeKeyEvent({ altKey: true, shiftKey: true, code, key })),
      { type: 'mode', mode },
      `Expected Alt+Shift+${code} to resolve to ${mode}`,
    );
  }
});

test('resolveMapDrawingShortcut rejects bare keys, invalid modifiers, and editable targets', () => {
  // Bare keys must never trigger drawing actions or modes (WCAG 2.2 SC 2.1.4)
  for (const code of ['KeyP', 'KeyL', 'KeyG', 'KeyR', 'KeyZ', 'KeyY', 'KeyD']) {
    assert.equal(resolveMapDrawingShortcut(makeKeyEvent({ code })), null);
    assert.equal(resolveMapDrawingShortcut(makeKeyEvent({ shiftKey: true, code })), null);
    assert.equal(resolveMapDrawingShortcut(makeKeyEvent({ altKey: true, code })), null);
  }

  // Invalid modifier combinations
  assert.equal(
    resolveMapDrawingShortcut(makeKeyEvent({ ctrlKey: true, altKey: true, code: 'KeyZ' })),
    null,
  );
  assert.equal(
    resolveMapDrawingShortcut(makeKeyEvent({ metaKey: true, code: 'KeyY' })),
    null,
  );
  assert.equal(
    resolveMapDrawingShortcut(makeKeyEvent({ ctrlKey: true, shiftKey: true, code: 'KeyD' })),
    null,
  );
  assert.equal(
    resolveMapDrawingShortcut(makeKeyEvent({ altKey: true, shiftKey: true, ctrlKey: true, code: 'KeyP' })),
    null,
  );

  // Editable targets must suppress all shortcuts
  const editableTargets: EventTarget[] = [
    { tagName: 'INPUT' } as unknown as EventTarget,
    { tagName: 'TEXTAREA' } as unknown as EventTarget,
    { tagName: 'SELECT' } as unknown as EventTarget,
    { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget,
    {
      tagName: 'DIV',
      getAttribute: (attr: string) => (attr === 'role' ? 'textbox' : null),
    } as unknown as EventTarget,
  ];
  for (const target of editableTargets) {
    assert.equal(
      resolveMapDrawingShortcut(makeKeyEvent({ ctrlKey: true, code: 'KeyZ', target })),
      null,
    );
    assert.equal(
      resolveMapDrawingShortcut(makeKeyEvent({ altKey: true, shiftKey: true, code: 'KeyP', target })),
      null,
    );
  }
});

test('MapPage, useDrawings, and map toolbars wire drawing history and controls cleanly', () => {
  const root = process.cwd();
  const mapPageSrc = fs.readFileSync(path.join(root, 'src/pages/app/MapPage.tsx'), 'utf8');
  const useDrawingsSrc = fs.readFileSync(path.join(root, 'src/hooks/useDrawings.ts'), 'utf8');
  const mapToolsZoneSrc = fs.readFileSync(path.join(root, 'src/pages/app/map/MapToolsZone.tsx'), 'utf8');
  const pillSrc = fs.readFileSync(path.join(root, 'src/components/map/toolbars/SpatialActionPill.tsx'), 'utf8');
  const drawToolbarSrc = fs.readFileSync(path.join(root, 'src/components/map/DrawToolbar.tsx'), 'utf8');

  assert.match(useDrawingsSrc, /id\?:\s*string/);
  assert.match(mapPageSrc, /useDrawingHistory\(\)/);
  assert.match(mapPageSrc, /isReplayingHistoryRef/);
  assert.match(mapPageSrc, /resolveMapDrawingShortcut\(e\)/);
  assert.match(mapPageSrc, /clearDrawingHistoryStack\(\)/);
  assert.match(mapPageSrc, /if \(selectedDrawingIdRef\.current\)/);

  assert.match(mapToolsZoneSrc, /canUndoDrawing/);
  assert.match(mapToolsZoneSrc, /onDuplicateDrawing/);
  assert.match(pillSrc, /Alt\+Shift\+P/);
  assert.match(pillSrc, /Ctrl\/Cmd\+Z/);
  assert.match(pillSrc, /Ctrl\/Cmd\+D/);
  assert.match(drawToolbarSrc, /Alt\+Shift\+G/);
  assert.match(drawToolbarSrc, /Ctrl\/Cmd\+Shift\+Z/);
});
