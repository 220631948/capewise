/**
 * ============================================================
 * FILE: src/components/map/__tests__/drawAndMeasurementWiring.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying MapboxDraw mode synchronization in DrawControl,
 *   MapPage's handleModeChange wiring to MapToolsZone (preserving lazy
 *   DrawControl mounting), and SiteMeasurementHUD onClear/onClose behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify toMapboxDrawMode and applyDrawModeToControl map all DrawMode values accurately
 *   - Verify DrawControl.tsx includes a useEffect syncing props.mode via changeMode
 *   - Verify MapPage.tsx passes handleModeChange and onClearMeasurement to MapToolsZone
 *     while keeping DrawControl lazily mounted behind drawToolsActivated
 *   - Verify SiteMeasurementHUD onClear deletes drawn features and resets liveMeasurement,
 *     and onClose clears isMeasuringMode + liveMeasurement while returning to select mode
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for DrawControl.tsx, mapDrawModeControl.ts,
 *   MapToolsZone.tsx, and MapPage.tsx draw/measurement wiring.
 *
 * KEY ELEMENTS:
 *   - toMapboxDrawMode, applyDrawModeToControl, SiteMeasurementHUD
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client
 *   - @/pages/app/map/mapDrawModeControl
 *   - @/components/map/SiteMeasurementHUD
 *
 * DATA FLOW:
 *   Input: DrawMode values, mock MapboxDraw control, SiteMeasurementHUD interactions
 *   Output: assertions on changeMode calls, clear/close state transitions, and wiring contracts
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created unit tests for draw mode wiring and SiteMeasurementHUD clear/close.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or WebGL runtime.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { createRoot } from 'react-dom/client';
import { applyDrawModeToControl, toMapboxDrawMode } from '@/pages/app/map/mapDrawModeControl';
import { SiteMeasurementHUD } from '../SiteMeasurementHUD';
import type { DrawMode } from '../DrawToolbar';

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
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

describe('DrawControl and measurement wiring', () => {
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

  it('maps DrawMode values cleanly in toMapboxDrawMode and applyDrawModeToControl', () => {
    assert.equal(toMapboxDrawMode('select'), 'simple_select');
    assert.equal(toMapboxDrawMode('point'), 'draw_point');
    assert.equal(toMapboxDrawMode('line'), 'draw_line_string');
    assert.equal(toMapboxDrawMode('polygon'), 'draw_polygon');
    assert.equal(toMapboxDrawMode('square'), 'draw_rectangle');
    assert.equal(toMapboxDrawMode('radius'), 'simple_select');
    assert.equal(toMapboxDrawMode('edit'), undefined);

    const calls: string[] = [];
    let bufferOpened = false;
    const fakeDraw = {
      changeMode: (m: string) => calls.push(m),
    } as any;

    applyDrawModeToControl(fakeDraw, 'line', () => { bufferOpened = true; });
    applyDrawModeToControl(fakeDraw, 'polygon', () => { bufferOpened = true; });
    applyDrawModeToControl(fakeDraw, 'square', () => { bufferOpened = true; });
    applyDrawModeToControl(fakeDraw, 'edit', () => { bufferOpened = true; });
    applyDrawModeToControl(fakeDraw, 'radius', () => { bufferOpened = true; });

    assert.deepEqual(calls, ['draw_line_string', 'draw_polygon', 'draw_rectangle', 'simple_select']);
    assert.equal(bufferOpened, true);
  });

  it('verifies MapPage passes handleModeChange and onClearMeasurement to MapToolsZone while preserving lazy DrawControl mount', () => {
    const repoRoot = process.cwd();
    const mapPageSrc = fs.readFileSync(path.join(repoRoot, 'src/pages/app/MapPage.tsx'), 'utf8');
    const drawControlSrc = fs.readFileSync(path.join(repoRoot, 'src/components/map/DrawControl.tsx'), 'utf8');
    const mapToolsZoneSrc = fs.readFileSync(path.join(repoRoot, 'src/pages/app/map/MapToolsZone.tsx'), 'utf8');

    // MapPage passes handleModeChange instead of raw setDrawMode to MapToolsZone
    assert.match(mapPageSrc, /<MapToolsZone[\s\S]*?setDrawMode=\{handleModeChange\}/);
    assert.doesNotMatch(mapPageSrc, /<MapToolsZone[\s\S]*?setDrawMode=\{setDrawMode\}/);
    assert.match(mapPageSrc, /<MapToolsZone[\s\S]*?onClearMeasurement=\{handleClearMeasurementDrawings\}/);

    // Lazy DrawControl mount preserved and receives controlled mode prop
    assert.match(mapPageSrc, /drawToolsActivated \|\| activeLayers\.includes\("user_drawings"\)/);
    assert.match(mapPageSrc, /<DrawControl[\s\S]*?mode=\{toMapboxDrawMode\(drawMode\)\}/);

    // DrawControl syncs props.mode via changeMode in a React useEffect
    assert.match(drawControlSrc, /useEffect\(\(\) => \{[\s\S]*?draw\.changeMode\(props\.mode/);

    // MapToolsZone wires SiteMeasurementHUD onClear and onClose properly
    assert.match(mapToolsZoneSrc, /onClear=\{\(\) => \{\s*onClearMeasurement\?\.\(\);\s*setLiveMeasurement\(null\);\s*\}\}/);
    assert.match(mapToolsZoneSrc, /onClose=\{\(\) => \{\s*setIsMeasuringMode\(false\);\s*setLiveMeasurement\(null\);\s*setDrawMode\('select'\);\s*\}\}/);
  });

  it('clears drawn features + liveMeasurement on Clear and dismisses HUD + returns to select on Close', async () => {
    env = setupDom();
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let deleteAllCalled = 0;
    let isMeasuringMode = true;
    let liveMeasurement: { length: number; area: number } | null = { length: 120.5, area: 450.25 };
    let activeDrawMode: DrawMode = 'polygon';

    function Harness() {
      const [measuring, setMeasuring] = React.useState(isMeasuringMode);
      const [measurement, setMeasurement] = React.useState(liveMeasurement);
      const [mode, setMode] = React.useState<DrawMode>(activeDrawMode);

      isMeasuringMode = measuring;
      liveMeasurement = measurement;
      activeDrawMode = mode;

      if (!measuring && !measurement) {
        return <div data-testid="hud-dismissed">dismissed</div>;
      }

      return (
        <SiteMeasurementHUD
          activeMode={mode}
          onModeChange={(m) => setMode(m)}
          measurement={measurement}
          onClear={() => {
            deleteAllCalled += 1;
            setMeasurement(null);
          }}
          onClose={() => {
            setMeasuring(false);
            setMeasurement(null);
            setMode('select');
          }}
        />
      );
    }

    await act(async () => {
      root.render(<Harness />);
    });

    assert.match(env.container.textContent ?? '', /120\.50 m/);

    // Click Clear button
    const clearBtn = Array.from(env.container.querySelectorAll('button')).find(
      b => (b.textContent ?? '').includes('Clear') || (b.getAttribute('aria-label') ?? '').toLowerCase().includes('clear'),
    );
    assert.ok(clearBtn, 'Expected Clear button in SiteMeasurementHUD');
    await act(async () => {
      clearBtn.click();
    });

    assert.equal(deleteAllCalled, 1, 'onClear must invoke DrawControl deleteAll callback');
    assert.equal(liveMeasurement, null, 'onClear must reset liveMeasurement to null');

    // Click Close button
    const closeBtn = env.container.querySelector('button[aria-label="Close Site Dimension Calculator"]') as HTMLButtonElement | null;
    assert.ok(closeBtn, 'Expected Close button in SiteMeasurementHUD');
    await act(async () => {
      closeBtn.click();
    });

    assert.equal(isMeasuringMode, false, 'onClose must clear isMeasuringMode');
    assert.equal(liveMeasurement, null, 'onClose must clear liveMeasurement');
    assert.equal(activeDrawMode, 'select', 'onClose must switch drawMode back to select');
    assert.ok(env.container.querySelector('[data-testid="hud-dismissed"]'), 'SiteMeasurementHUD must dismiss cleanly');
  });
});
