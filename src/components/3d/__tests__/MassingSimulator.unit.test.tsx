/**
 * ============================================================
 * FILE: src/components/3d/__tests__/MassingSimulator.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying:
 *   - createZoningEnvelopeFeature height switching ('wallPlate' vs 'roof')
 *   - Southern Hemisphere solar shadow & isometric projection math for Cape Town
 *   - MassingSimulator embedded SVG preview, setback sliders, live updates, and parcel-change reset
 *   - Parcel3DMassingCard heightMode callback/event dispatch and parcel-change reset
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { createZoningEnvelopeFeature } from '@/services/ZoningEnvelopeMassingService';
import {
  calculateCapeTownSolarPosition,
  computeIsometricMassingScene,
} from '../isometricMassingMath';
import { MassingSimulator } from '../MassingSimulator';
import { Parcel3DMassingCard } from '@/components/map/Parcel3DMassingCard';
import type { ErfRecord } from '@/types/spatial';

const SAMPLE_PARCEL_POLYGON: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.4200, -33.9250],
      [18.4203, -33.9250],
      [18.4203, -33.9253],
      [18.4200, -33.9253],
      [18.4200, -33.9250],
    ],
  ],
};

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    Element: g.Element,
    Node: g.Node,
    SVGElement: g.SVGElement,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('app')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

function setRangeValue(
  input: HTMLInputElement,
  value: string,
  win: JSDOM['window']
) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    win.HTMLInputElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
  input.dispatchEvent(new win.Event('change', { bubbles: true }));
}

describe('createZoningEnvelopeFeature heightOption switching', () => {
  it('uses wallPlate height by default and roof height when heightOption is roof', () => {
    const wallPlateFeature = createZoningEnvelopeFeature({
      id: 'erf-1029',
      erfNumber: '1029',
      areaSqm: 540,
      zoning: 'SR1',
      geometry: SAMPLE_PARCEL_POLYGON,
      heightOption: 'wallPlate',
    });

    const roofFeature = createZoningEnvelopeFeature({
      id: 'erf-1029',
      erfNumber: '1029',
      areaSqm: 540,
      zoning: 'SR1',
      geometry: SAMPLE_PARCEL_POLYGON,
      heightOption: 'roof',
    });

    const defaultFeature = createZoningEnvelopeFeature({
      id: 'erf-1029',
      erfNumber: '1029',
      areaSqm: 540,
      zoning: 'SR1',
      geometry: SAMPLE_PARCEL_POLYGON,
    });

    assert.strictEqual(wallPlateFeature.properties.height, 10.0);
    assert.strictEqual(defaultFeature.properties.height, 10.0);
    assert.strictEqual(roofFeature.properties.height, 11.0);
  });

  it('switches height for SR2 (8m wallPlate vs 9m roof)', () => {
    const wp = createZoningEnvelopeFeature({
      id: 'erf-2048',
      erfNumber: '2048',
      areaSqm: 250,
      zoning: 'SR2',
      geometry: SAMPLE_PARCEL_POLYGON,
      heightOption: 'wallPlate',
    });
    const roof = createZoningEnvelopeFeature({
      id: 'erf-2048',
      erfNumber: '2048',
      areaSqm: 250,
      zoning: 'SR2',
      geometry: SAMPLE_PARCEL_POLYGON,
      heightOption: 'roof',
    });
    assert.strictEqual(wp.properties.height, 8.0);
    assert.strictEqual(roof.properties.height, 9.0);
  });
});

describe('isometricMassingMath Southern Hemisphere shadow & geometry', () => {
  it('casts shadows South at solar noon, South-West in morning, and South-East in afternoon', () => {
    const morning = calculateCapeTownSolarPosition(9, 6);
    const noon = calculateCapeTownSolarPosition(12, 6);
    const afternoon = calculateCapeTownSolarPosition(15, 6);

    assert.strictEqual(morning.shadowDirection, 'South-West');
    assert.ok(morning.shadowUnitVector.x < 0, 'morning shadow must cast West (-x)');
    assert.ok(morning.shadowUnitVector.y < 0, 'morning shadow must cast South (-y)');

    assert.strictEqual(noon.shadowDirection, 'South');
    assert.ok(Math.abs(noon.shadowUnitVector.x) < 0.01, 'solar noon shadow x should be near 0');
    assert.ok(noon.shadowUnitVector.y < 0, 'solar noon shadow must cast due South (-y)');

    assert.strictEqual(afternoon.shadowDirection, 'South-East');
    assert.ok(afternoon.shadowUnitVector.x > 0, 'afternoon shadow must cast East (+x)');
    assert.ok(afternoon.shadowUnitVector.y < 0, 'afternoon shadow must cast South (-y)');
  });

  it('produces a longer Cape Town shadow in June (Winter Solstice) than December (Summer Solstice)', () => {
    const winterNoon = calculateCapeTownSolarPosition(12, 6);
    const summerNoon = calculateCapeTownSolarPosition(12, 12);

    assert.ok(
      winterNoon.shadowLengthMultiplier > summerNoon.shadowLengthMultiplier * 4,
      `expected June winter shadow (${winterNoon.shadowLengthMultiplier}) to far exceed December summer shadow (${summerNoon.shadowLengthMultiplier})`
    );
  });

  it('shrinks buildable area and effective footprint when setbacks increase', () => {
    const baseScene = computeIsometricMassingScene({
      parcelAreaM2: 540,
      simHeightM: 10,
      statutoryHeightCapM: 10,
      simCoveragePct: 80,
      streetSetbackM: 0,
      commonSetbackM: 0,
      solarHour: 12,
      solarMonth: 6,
    });

    const tightSetbackScene = computeIsometricMassingScene({
      parcelAreaM2: 540,
      simHeightM: 10,
      statutoryHeightCapM: 10,
      simCoveragePct: 80,
      streetSetbackM: 6,
      commonSetbackM: 4,
      solarHour: 12,
      solarMonth: 6,
    });

    assert.ok(
      tightSetbackScene.buildableAreaM2 < baseScene.buildableAreaM2,
      'larger setbacks must reduce buildableAreaM2'
    );
    assert.ok(
      tightSetbackScene.effectiveFootprintM2 < baseScene.effectiveFootprintM2,
      'setbacks must constrain effectiveFootprintM2 when coverage exceeds buildable extent'
    );
    assert.strictEqual(tightSetbackScene.isSetbackConstrained, true);
    assert.strictEqual(tightSetbackScene.storeyBands.length, 3);
  });
});

describe('MassingSimulator interactive SVG preview and parcel reset', () => {
  it('renders accessible SVG preview, updates on slider changes, and resets on erfNumber change', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    try {
      await act(async () => {
        root.render(
          React.createElement(MassingSimulator, {
            parcelAreaM2: 540,
            zoningCode: 'SR1',
            erfNumber: '1029',
          })
        );
      });

      const svg = env.container.querySelector('svg[role="img"]');
      assert.ok(svg, 'must render an accessible SVG with role="img"');
      const initialAria = svg.getAttribute('aria-label') || '';
      assert.ok(initialAria.includes('ERF 1029'));
      assert.ok(initialAria.includes('10 metres'));
      assert.ok(initialAria.includes('South'));
      assert.ok(
        env.container.textContent?.includes('Indicative Schematic Envelope'),
        'must label the preview clearly as an indicative schematic envelope'
      );

      const initialShadowPoints = env.container
        .querySelector('[data-testid="iso-shadow-polygon"]')
        ?.getAttribute('points');
      const initialSetbackPoints = env.container
        .querySelector('[data-testid="iso-setback-boundary"]')
        ?.getAttribute('points');

      const heightSlider = env.container.querySelector(
        'input[aria-label="Simulate building height in metres"]'
      ) as HTMLInputElement;
      const streetSlider = env.container.querySelector(
        'input[aria-label="Simulate street boundary setback in metres"]'
      ) as HTMLInputElement;
      const commonSlider = env.container.querySelector(
        'input[aria-label="Simulate common boundary setback in metres"]'
      ) as HTMLInputElement;
      const hourSlider = env.container.querySelector(
        'input[aria-label="Simulate solar time of day"]'
      ) as HTMLInputElement;

      assert.ok(heightSlider && streetSlider && commonSlider && hourSlider, 'all sliders must be rendered');

      await act(async () => {
        setRangeValue(heightSlider, '18', env.dom.window);
        setRangeValue(streetSlider, '6', env.dom.window);
        setRangeValue(commonSlider, '4', env.dom.window);
        setRangeValue(hourSlider, '15', env.dom.window);
      });

      const updatedAria = svg.getAttribute('aria-label') || '';
      assert.ok(updatedAria.includes('18 metres'), 'aria-label must reflect updated height');
      assert.ok(updatedAria.includes('South-East'), 'aria-label must reflect afternoon shadow direction');

      const updatedShadowPoints = env.container
        .querySelector('[data-testid="iso-shadow-polygon"]')
        ?.getAttribute('points');
      const updatedSetbackPoints = env.container
        .querySelector('[data-testid="iso-setback-boundary"]')
        ?.getAttribute('points');

      assert.notStrictEqual(updatedShadowPoints, initialShadowPoints, 'shadow polygon must update on slider change');
      assert.notStrictEqual(updatedSetbackPoints, initialSetbackPoints, 'setback polygon must update on slider change');

      // Switch to a different parcel -> state must reset to new parcel's statutory defaults (GR2: 15m height, 4.5m setbacks)
      await act(async () => {
        root.render(
          React.createElement(MassingSimulator, {
            parcelAreaM2: 800,
            zoningCode: 'GR2',
            erfNumber: '4096',
          })
        );
      });

      assert.strictEqual(heightSlider.value, '15', 'height slider must reset to GR2 statutory default (15m)');
      assert.strictEqual(streetSlider.value, '4.5', 'street setback slider must reset to GR2 default (4.5m)');
      assert.strictEqual(commonSlider.value, '4.5', 'common setback slider must reset to GR2 default (4.5m)');
      assert.strictEqual(hourSlider.value, '12', 'solar hour slider must reset to 12:00');
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});

describe('Parcel3DMassingCard heightMode propagation and parcel reset', () => {
  it('dispatches capewise:3d-envelope-height-mode-change and resets to wallPlate on parcel change', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    const dispatchedModes: Array<'wallPlate' | 'roof'> = [];
    const callbackModes: Array<'wallPlate' | 'roof'> = [];
    const listener = (e: Event) => {
      const ce = e as CustomEvent<{ heightMode: 'wallPlate' | 'roof' }>;
      dispatchedModes.push(ce.detail.heightMode);
    };
    env.dom.window.addEventListener('capewise:3d-envelope-height-mode-change', listener);

    const parcelA = {
      id: 'erf-A',
      erfNumber: '1029',
      areaSqm: 540,
      zoning: 'SR1',
      geometry: SAMPLE_PARCEL_POLYGON,
    } as unknown as ErfRecord;

    const parcelB = {
      id: 'erf-B',
      erfNumber: '2048',
      areaSqm: 250,
      zoning: 'SR2',
      geometry: SAMPLE_PARCEL_POLYGON,
    } as unknown as ErfRecord;

    try {
      await act(async () => {
        root.render(
          React.createElement(Parcel3DMassingCard, {
            feature: parcelA,
            onChangeHeightMode: (mode) => callbackModes.push(mode),
          })
        );
      });

      const buttons = Array.from(env.container.querySelectorAll('button')) as HTMLButtonElement[];
      const roofBtn = buttons.find((b) => b.textContent?.includes('Top of Roof'));
      assert.ok(roofBtn, 'Top of Roof button must render');

      await act(async () => {
        roofBtn.click();
      });

      assert.deepStrictEqual(callbackModes, ['roof']);
      assert.deepStrictEqual(dispatchedModes, ['roof']);
      assert.strictEqual(roofBtn.getAttribute('aria-pressed'), 'true');
      assert.ok(env.container.textContent?.includes('11.0m'), 'must display SR1 roof height (11.0m)');

      // Switch to parcelB -> must reset back to wallPlate
      await act(async () => {
        root.render(
          React.createElement(Parcel3DMassingCard, {
            feature: parcelB,
            onChangeHeightMode: (mode) => callbackModes.push(mode),
          })
        );
      });

      assert.deepStrictEqual(callbackModes, ['roof', 'wallPlate']);
      assert.deepStrictEqual(dispatchedModes, ['roof', 'wallPlate']);
      const wallPlateBtn = (
        Array.from(env.container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => b.textContent?.includes('Wall Plate'));
      assert.strictEqual(wallPlateBtn?.getAttribute('aria-pressed'), 'true');
      assert.ok(env.container.textContent?.includes('8.0m'), 'must display SR2 wallPlate height (8.0m)');
    } finally {
      env.dom.window.removeEventListener('capewise:3d-envelope-height-mode-change', listener);
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});
