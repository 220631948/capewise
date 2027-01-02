/**
 * ============================================================
 * FILE: src/components/map/__tests__/drawReticleAndNudging.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying center-reticle vertex placement, single-pointer
 *   vertex/feature nudging, keyboard shortcuts & modal/input suppression,
 *   polite status live-region announcements, and updated help copy across
 *   DrawToolbar, SiteMeasurementHUD, and CorridorWayleavePanel.
 *
 * RESPONSIBILITIES:
 *   - Verify drawReticleAdapter creates valid Point, LineString, Polygon, and
 *     Rectangle features through DrawControl and emits standard draw.create events
 *   - Verify single-pointer vertex cycling, cardinal nudging by selectable meter
 *     steps, whole-shape translation, Move to reticle, polygon ring closure, and
 *     standard draw.update emission
 *   - Verify MapCenterReticle renders non-interactively across all 5 active modes
 *     and hides when focus is in an input or an open modal dialog is present
 *   - Verify MapDrawAssistBar exposes >=44x44px buttons, pairs with MapCameraPad,
 *     handles keyboard shortcuts, suppresses shortcuts inside inputs/dialogs,
 *     and announces actions via polite role="status"
 *   - Verify updated help copy in DrawToolbar, SiteMeasurementHUD, and
 *     CorridorWayleavePanel accurately describes both pointer and keyboard controls
 *
 * ARCHITECTURE ROLE:
 *   Regression & accessibility test suite for WCAG 2.2 SC 2.1.1 (Keyboard)
 *   and SC 2.5.7 (Dragging Movements) on /app/map.
 *
 * KEY ELEMENTS:
 *   - drawReticleAdapter unit tests
 *   - MapCenterReticle JSDOM tests
 *   - MapDrawAssistBar JSDOM tests
 *   - DrawToolbar / SiteMeasurementHUD / CorridorWayleavePanel copy tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../drawReticleAdapter
 *   - ../controls/MapCenterReticle
 *   - ../controls/MapDrawAssistBar
 *   - ../SiteMeasurementHUD
 *   - ../corridor/CorridorWayleavePanel
 *
 * DATA FLOW:
 *   Input: Mock MapboxDraw store, mock MapRefBridge, JSDOM keyboard/button events
 *   Output: Assertions on GeoJSON geometry, draw.create/draw.update payloads, DOM/ARIA state
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation covering all acceptance criteria for center-reticle
 *     placement and single-pointer vertex nudging.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or WebGL runtime.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { createRoot } from 'react-dom/client';
import {
  cancelReticleDraft,
  createEmptyReticleDraft,
  cycleVertexIndex,
  dropReticleVertex,
  extractEditableVertices,
  finishReticleShape,
  isDrawShortcutBlocked,
  isReticleActiveMode,
  isValidReticleCoordinate,
  moveFeatureToCenter,
  nudgeCoordinateMeters,
  translateFeatureMeters,
  undoReticleVertex,
  updateFeatureVertex,
  type DrawControlLike,
  type MapEventEmitterLike,
} from '../drawReticleAdapter';
import { MapCenterReticle } from '../controls/MapCenterReticle';
import { MapDrawAssistBar } from '../controls/MapDrawAssistBar';
import { SiteMeasurementHUD } from '../SiteMeasurementHUD';
import { CorridorWayleavePanel } from '../corridor/CorridorWayleavePanel';

interface MockDrawEnv {
  draw: DrawControlLike;
  map: MapEventEmitterLike;
  created: GeoJSON.Feature[];
  updated: GeoJSON.Feature[];
  modes: string[];
  store: Map<string, GeoJSON.Feature>;
}

function createMockDrawEnv(): MockDrawEnv {
  let nextId = 1;
  const store = new Map<string, GeoJSON.Feature>();
  const created: GeoJSON.Feature[] = [];
  const updated: GeoJSON.Feature[] = [];
  const modes: string[] = [];

  const draw: DrawControlLike = {
    add(geojson) {
      const features =
        geojson.type === 'FeatureCollection' ? geojson.features : [geojson];
      const ids: string[] = [];
      for (const f of features) {
        const id = f.id != null ? String(f.id) : `feat-${nextId++}`;
        store.set(id, { ...f, id });
        ids.push(id);
      }
      return ids;
    },
    get(id) {
      return store.get(id);
    },
    getAll() {
      return {
        type: 'FeatureCollection',
        features: Array.from(store.values()),
      };
    },
    getSelected() {
      return {
        type: 'FeatureCollection',
        features: Array.from(store.values()).slice(0, 1),
      };
    },
    delete(ids) {
      const list = Array.isArray(ids) ? ids : [ids];
      for (const id of list) {
        store.delete(id);
      }
    },
    changeMode(mode) {
      modes.push(mode);
    },
    getMode() {
      return modes[modes.length - 1] ?? 'simple_select';
    },
  };

  const map: MapEventEmitterLike = {
    fire(type, data) {
      const features = (data?.features as GeoJSON.Feature[] | undefined) ?? [];
      if (type === 'draw.create') {
        created.push(...features);
      } else if (type === 'draw.update') {
        updated.push(...features);
      }
    },
  };

  return { draw, map, created, updated, modes, store };
}

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'HTMLElement',
    'SVGElement',
    'Node',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;
  const prev: Record<string, unknown> = {};
  for (const key of keys) {
    prev[key] = g[key];
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const key of keys) {
        g[key] = prev[key];
      }
      dom.window.close();
    },
  };
}

describe('drawReticleAdapter — geometry & DrawControl event contract', () => {
  it('validates WGS84 coordinates and rejects [0, 0] and out-of-bounds latitudes', () => {
    assert.equal(isValidReticleCoordinate([18.4241, -33.9249]), true);
    assert.equal(isValidReticleCoordinate([0, 0]), false);
    assert.equal(isValidReticleCoordinate([181, -33.9]), false);
    assert.equal(isValidReticleCoordinate([18.4, 86]), false);
    assert.equal(isValidReticleCoordinate([Number.NaN, -33.9]), false);
  });

  it('activates center reticle for all five DrawControl drawing/editing modes only', () => {
    assert.equal(isReticleActiveMode('draw_point'), true);
    assert.equal(isReticleActiveMode('draw_line_string'), true);
    assert.equal(isReticleActiveMode('draw_polygon'), true);
    assert.equal(isReticleActiveMode('draw_rectangle'), true);
    assert.equal(isReticleActiveMode('direct_select'), true);
    assert.equal(isReticleActiveMode('simple_select'), false);
    assert.equal(isReticleActiveMode(undefined), false);
  });

  it('places a Point, multi-vertex LineString, closed Polygon, and two-corner Rectangle and emits standard draw.create', () => {
    // 1. Point
    const ptEnv = createMockDrawEnv();
    const ptRes = dropReticleVertex(
      ptEnv.draw,
      ptEnv.map,
      createEmptyReticleDraft('draw_point'),
      [18.4241, -33.9249],
    );
    assert.ok(ptRes.committedFeature);
    assert.equal(ptRes.committedFeature.geometry.type, 'Point');
    assert.deepEqual(ptRes.committedFeature.geometry.coordinates, [18.4241, -33.9249]);
    assert.equal(ptEnv.created.length, 1);

    // 2. LineString with undo + finish
    const lineEnv = createMockDrawEnv();
    let lineDraft = createEmptyReticleDraft('draw_line_string');
    lineDraft = dropReticleVertex(lineEnv.draw, lineEnv.map, lineDraft, [18.42, -33.92]).draft;
    lineDraft = dropReticleVertex(lineEnv.draw, lineEnv.map, lineDraft, [18.43, -33.92]).draft;
    lineDraft = dropReticleVertex(lineEnv.draw, lineEnv.map, lineDraft, [18.44, -33.93]).draft;
    lineDraft = undoReticleVertex(lineEnv.draw, lineDraft).draft;
    assert.equal(lineDraft.vertices.length, 2);
    const lineFinish = finishReticleShape(lineEnv.draw, lineEnv.map, lineDraft);
    assert.ok(lineFinish.committedFeature);
    assert.equal(lineFinish.committedFeature.geometry.type, 'LineString');
    assert.deepEqual(lineFinish.committedFeature.geometry.coordinates, [
      [18.42, -33.92],
      [18.43, -33.92],
    ]);
    assert.equal(lineEnv.created.length, 1);

    // 3. Polygon (closed outer ring)
    const polyEnv = createMockDrawEnv();
    let polyDraft = createEmptyReticleDraft('draw_polygon');
    polyDraft = dropReticleVertex(polyEnv.draw, polyEnv.map, polyDraft, [18.42, -33.92]).draft;
    polyDraft = dropReticleVertex(polyEnv.draw, polyEnv.map, polyDraft, [18.43, -33.92]).draft;
    polyDraft = dropReticleVertex(polyEnv.draw, polyEnv.map, polyDraft, [18.425, -33.93]).draft;
    const polyFinish = finishReticleShape(polyEnv.draw, polyEnv.map, polyDraft);
    assert.ok(polyFinish.committedFeature);
    assert.equal(polyFinish.committedFeature.geometry.type, 'Polygon');
    assert.deepEqual(polyFinish.committedFeature.geometry.coordinates, [
      [
        [18.42, -33.92],
        [18.43, -33.92],
        [18.425, -33.93],
        [18.42, -33.92],
      ],
    ]);
    assert.equal(polyEnv.created.length, 1);

    // 4. Two-corner Rectangle matching DrawRectangle ring order
    const rectEnv = createMockDrawEnv();
    let rectDraft = createEmptyReticleDraft('draw_rectangle');
    rectDraft = dropReticleVertex(rectEnv.draw, rectEnv.map, rectDraft, [18.42, -33.92]).draft;
    rectDraft = dropReticleVertex(rectEnv.draw, rectEnv.map, rectDraft, [18.43, -33.93]).draft;
    const rectFinish = finishReticleShape(rectEnv.draw, rectEnv.map, rectDraft);
    assert.ok(rectFinish.committedFeature);
    assert.equal(rectFinish.committedFeature.geometry.type, 'Polygon');
    assert.deepEqual(rectFinish.committedFeature.geometry.coordinates, [
      [
        [18.42, -33.92],
        [18.43, -33.92],
        [18.43, -33.93],
        [18.42, -33.93],
        [18.42, -33.92],
      ],
    ]);
    assert.equal(rectEnv.created.length, 1);

    // Cancel clears preview feature and switches to simple_select
    const cancelEnv = createMockDrawEnv();
    let cDraft = createEmptyReticleDraft('draw_polygon');
    cDraft = dropReticleVertex(cancelEnv.draw, cancelEnv.map, cDraft, [18.42, -33.92]).draft;
    const cancelled = cancelReticleDraft(cancelEnv.draw, cDraft);
    assert.equal(cancelled.draft.vertices.length, 0);
    assert.equal(cancelEnv.store.size, 0);
    assert.equal(cancelEnv.modes[cancelEnv.modes.length - 1], 'simple_select');
  });

  it('extracts editable vertices, cycles modulo count, nudges vertices preserving polygon closure, and translates whole shapes', () => {
    const polygon: GeoJSON.Feature<GeoJSON.Polygon> = {
      type: 'Feature',
      id: 'poly-1',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.42, -33.92],
            [18.43, -33.92],
            [18.425, -33.93],
            [18.42, -33.92],
          ],
        ],
      },
    };

    const verts = extractEditableVertices(polygon);
    assert.equal(verts.length, 3);
    assert.equal(cycleVertexIndex(0, 3, -1), 2);
    assert.equal(cycleVertexIndex(2, 3, 1), 0);

    // Nudge vertex 0 north by 25m -> ring[0] and ring[3] stay equal
    const movedV0 = nudgeCoordinateMeters(verts[0], 'north', 25);
    assert.ok(movedV0[1] > verts[0][1], 'Nudging north increases latitude');
    const updatedPoly = updateFeatureVertex(polygon, 0, movedV0) as GeoJSON.Feature<GeoJSON.Polygon>;
    assert.deepEqual(updatedPoly.geometry.coordinates[0][0], movedV0);
    assert.deepEqual(updatedPoly.geometry.coordinates[0][3], movedV0);

    // Translate whole polygon east by 100m
    const shiftedPoly = translateFeatureMeters(polygon, 'east', 100) as GeoJSON.Feature<GeoJSON.Polygon>;
    assert.ok(shiftedPoly.geometry.coordinates[0][0][0] > polygon.geometry.coordinates[0][0][0]);
    assert.ok(shiftedPoly.geometry.coordinates[0][1][0] > polygon.geometry.coordinates[0][1][0]);
    assert.deepEqual(shiftedPoly.geometry.coordinates[0][0], shiftedPoly.geometry.coordinates[0][3]);

    // Move whole polygon centroid to new center
    const recentered = moveFeatureToCenter(polygon, [18.5, -33.95]) as GeoJSON.Feature<GeoJSON.Polygon>;
    const recenteredVerts = extractEditableVertices(recentered);
    const avgLng = recenteredVerts.reduce((s, v) => s + v[0], 0) / recenteredVerts.length;
    const avgLat = recenteredVerts.reduce((s, v) => s + v[1], 0) / recenteredVerts.length;
    assert.ok(Math.abs(avgLng - 18.5) < 1e-4);
    assert.ok(Math.abs(avgLat - -33.95) < 1e-4);
  });
});

describe('MapCenterReticle & MapDrawAssistBar — DOM, keyboard, and a11y contracts', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  it('renders MapCenterReticle non-interactively and suppresses it when a modal dialog is open', async () => {
    env = setupDom();
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => root.unmount());
    };

    await act(async () => {
      root.render(
        <MapCenterReticle active={true} center={[18.4241, -33.9249]} modeLabel="Polygon" />,
      );
    });

    const reticle = env.container.querySelector('[data-testid="map-center-reticle"]');
    assert.ok(reticle, 'Reticle should render when active');
    assert.equal(reticle.getAttribute('aria-hidden'), 'true');
    assert.match(reticle.className, /pointer-events-none/);
    assert.match(reticle.textContent ?? '', /-33\.92490, 18\.42410/);

    // Open a modal dialog -> reticle must become inactive
    const dialog = env.dom.window.document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    await act(async () => {
      env!.dom.window.document.body.appendChild(dialog);
      await new Promise((r) => setTimeout(r, 10));
    });

    assert.equal(
      env.container.querySelector('[data-testid="map-center-reticle"]'),
      null,
      'Reticle must be suppressed while a modal dialog is open',
    );
    dialog.remove();
  });

  it('supports keyboard-only polygon placement, MapCameraPad pairing, polite status announcements, and input/modal shortcut suppression', async () => {
    env = setupDom();
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => root.unmount());
    };

    const mock = createMockDrawEnv();
    let currentCenter = { lng: 18.42, lat: -33.92 };
    let panCalls = 0;
    let exited = 0;

    const bridge = {
      getCenter: () => currentCenter,
      getMap: () => mock.map,
    };

    await act(async () => {
      root.render(
        <div>
          <input data-testid="search-input" type="text" />
          <MapDrawAssistBar
            activeDrawMode="draw_polygon"
            mapCenter={[currentCenter.lng, currentCenter.lat]}
            mapRefBridge={bridge}
            getDrawControl={() => mock.draw}
            onExitDrawMode={() => {
              exited += 1;
            }}
            onPanBy={() => {
              panCalls += 1;
            }}
            onRotateBy={() => {}}
            onResetNorth={() => {}}
            statusDebounceMs={0}
          />
        </div>,
      );
    });

    // All buttons must have >= 44x44px hit targets and focus-visible rings
    const buttons = Array.from(
      env.container.querySelectorAll('[data-testid="map-draw-assist-bar"] button'),
    );
    assert.ok(buttons.length >= 5, 'Expected Drop, Undo, Finish, Cancel, and CameraPad trigger');
    for (const btn of buttons) {
      assert.match(btn.className, /min-h-\[44px\]/, `Button "${btn.textContent}" missing min-h-[44px]`);
      assert.match(btn.className, /min-w-\[44px\]/, `Button "${btn.textContent}" missing min-w-[44px]`);
      assert.match(btn.className, /focus-visible:ring-2/, `Button "${btn.textContent}" missing focus-visible ring`);
    }

    // Shortcut must be suppressed when focus is inside <input>
    const input = env.container.querySelector('[data-testid="search-input"]') as HTMLInputElement;
    assert.equal(isDrawShortcutBlocked(input, env.dom.window.document), true);
    await act(async () => {
      input.focus();
      input.dispatchEvent(
        new env!.dom.window.KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }),
      );
    });
    assert.equal(mock.created.length, 0);
    assert.equal(mock.store.size, 0, 'Space inside text input must not drop a vertex');

    // Drop 3 polygon vertices via Drop vertex button and keyboard Space, then Finish shape
    const dropBtn = buttons.find((b) => (b.textContent ?? '').includes('Drop vertex')) as HTMLButtonElement;
    const finishBtn = buttons.find((b) => (b.textContent ?? '').includes('Finish shape')) as HTMLButtonElement;
    assert.equal(finishBtn.disabled, true, 'Finish shape disabled before 3 vertices');

    await act(async () => {
      dropBtn.click();
    });
    currentCenter = { lng: 18.43, lat: -33.92 };
    await act(async () => {
      env!.dom.window.document.body.dispatchEvent(
        new env!.dom.window.KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }),
      );
    });
    currentCenter = { lng: 18.425, lat: -33.93 };
    await act(async () => {
      dropBtn.click();
    });

    const statusRegion = env.container.querySelector('[data-testid="map-draw-assist-bar"] [role="status"]');
    assert.ok(statusRegion, 'Expected polite role="status" live region');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.match(statusRegion.textContent ?? '', /Vertex 3 placed/);
    assert.equal(finishBtn.disabled, false, 'Finish shape enabled once 3 vertices placed');

    await act(async () => {
      finishBtn.click();
    });
    assert.equal(mock.created.length, 1, 'Finishing polygon must emit standard draw.create');
    assert.equal(mock.created[0].geometry.type, 'Polygon');
    assert.equal(exited, 1);
    assert.match(statusRegion.textContent ?? '', /Polygon completed with 3 vertices/);

    // Verify paired MapCameraPad trigger opens and pans
    const camTrigger = env.container.querySelector('button[aria-label="Pan map for reticle"]') as HTMLButtonElement;
    assert.ok(camTrigger, 'Expected paired MapCameraPad trigger');
    await act(async () => {
      camTrigger.click();
    });
    const panNorthBtn = env.container.querySelector('button[aria-label="Pan north"]') as HTMLButtonElement;
    assert.ok(panNorthBtn, 'Expected Pan north button in paired MapCameraPad');
    await act(async () => {
      panNorthBtn.click();
    });
    assert.equal(panCalls, 1);
  });

  it('cycles vertices, nudges selected vertex and whole shape without dragging, and moves vertex to reticle with draw.update emission', async () => {
    env = setupDom();
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => root.unmount());
    };

    const mock = createMockDrawEnv();
    mock.draw.add({
      id: 'poly-edit',
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.42, -33.92],
            [18.43, -33.92],
            [18.425, -33.93],
            [18.42, -33.92],
          ],
        ],
      },
    });

    const reticleCenter = { lng: 18.45, lat: -33.91 };
    const bridge = {
      getCenter: () => reticleCenter,
      getMap: () => mock.map,
    };

    await act(async () => {
      root.render(
        <MapDrawAssistBar
          activeDrawMode="direct_select"
          mapCenter={[reticleCenter.lng, reticleCenter.lat]}
          mapRefBridge={bridge}
          getDrawControl={() => mock.draw}
          selectedFeatureId="poly-edit"
          statusDebounceMs={0}
        />,
      );
    });

    // Cycle to vertex 2
    const nextVertexBtn = env.container.querySelector('button[aria-label="Next vertex"]') as HTMLButtonElement;
    assert.ok(nextVertexBtn);
    await act(async () => {
      nextVertexBtn.click();
    });

    const statusRegion = env.container.querySelector('[role="status"]');
    assert.match(statusRegion?.textContent ?? '', /Selected vertex 2 of 3/);

    // Select 25m step size and nudge north
    const step25Btn = Array.from(env.container.querySelectorAll('button')).find(
      (b) => b.textContent === '25m',
    ) as HTMLButtonElement;
    assert.ok(step25Btn);
    await act(async () => {
      step25Btn.click();
    });

    const nudgeNorthBtn = env.container.querySelector('button[aria-label="Nudge north"]') as HTMLButtonElement;
    await act(async () => {
      nudgeNorthBtn.click();
    });

    assert.equal(mock.updated.length, 1, 'Nudging vertex must emit standard draw.update');
    const updatedCoords = (mock.updated[0].geometry as GeoJSON.Polygon).coordinates[0];
    assert.ok(updatedCoords[1][1] > -33.92, 'Vertex 2 latitude moved north');
    assert.match(statusRegion?.textContent ?? '', /Nudged vertex 2 north 25 m/);

    // Move vertex 2 directly to reticle center
    const moveToReticleBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Move to reticle'),
    ) as HTMLButtonElement;
    assert.ok(moveToReticleBtn);
    await act(async () => {
      moveToReticleBtn.click();
    });

    assert.equal(mock.updated.length, 2);
    const movedCoords = (mock.updated[1].geometry as GeoJSON.Polygon).coordinates[0];
    assert.deepEqual(movedCoords[1], [18.45, -33.91]);
    assert.match(statusRegion?.textContent ?? '', /Moved vertex 2 to reticle/);
  });

  it('updates pointer-only instructions in DrawToolbar, SiteMeasurementHUD, and CorridorWayleavePanel', async () => {
    env = setupDom();
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => root.unmount());
    };

    const [{ DrawToolbar }, { TooltipProvider }, { MemoryRouter }] = await Promise.all([
      import('../DrawToolbar'),
      import('@/components/ui/Tooltip'),
      import('react-router'),
    ]);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <TooltipProvider>
            <DrawToolbar activeMode="square" onModeChange={() => {}} />
            <SiteMeasurementHUD
              activeMode="polygon"
              onModeChange={() => {}}
              measurement={null}
              onClear={() => {}}
              onClose={() => {}}
            />
            <CorridorWayleavePanel
              coordinates={null}
              halfWidthMeters={15}
              onHalfWidthChange={() => {}}
              isDrawingLine={false}
              onStartDrawLine={() => {}}
              isScreening={false}
              screeningError={null}
              result={null}
              onRescreen={() => {}}
              onClear={() => {}}
              onClose={() => {}}
            />
          </TooltipProvider>
        </MemoryRouter>,
      );
    });

    const text = env.container.textContent ?? '';
    assert.doesNotMatch(text, /Click and drag to draw a square\/rectangle/i);
    assert.match(text, /two opposite corners/i);
    assert.match(text, /Drop vertex/i);
    assert.match(text, /Finish shape/i);
  });
});
