/**
 * ============================================================
 * FILE: src/components/planning/__tests__/CadDxfExportCard.unit.test.tsx
 * PURPOSE:
 *   Behavioral JSDOM unit tests for CadDxfExportCard verifying AutoCAD R12 /
 *   Metric (m) copy, preview-without-download separation, stale preview
 *   clearing on coordinate mode and feature changes, export blocking when
 *   feature.zoning is missing, actionable Sign In / Pro / Site Pack CTAs on
 *   unauthenticated 3D Massing DXF clicks, and PPA Section 41 disclaimer.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite run by `npm run test:unit` and `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import type { ErfRecord } from '@/types/spatial';
import { CadDxfExportCard } from '../CadDxfExportCard';

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prevNavigator = globalThis.navigator;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    SVGElement: g.SVGElement,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: g.fetch,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const savedCreateObjectUrl = URL.createObjectURL;
  const savedRevokeObjectUrl = URL.revokeObjectURL;

  return {
    dom,
    container: dom.window.document.getElementById('app')!,
    cleanup: () => {
      URL.createObjectURL = savedCreateObjectUrl;
      URL.revokeObjectURL = savedRevokeObjectUrl;
      Object.defineProperty(globalThis, 'navigator', {
        value: prevNavigator,
        configurable: true,
      });
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

function makeErfFeature(overrides: Partial<ErfRecord> = {}): ErfRecord {
  return {
    id: 'erf-1029',
    erfNumber: '1029',
    suburb: 'Cafda Village',
    zoning: 'SR1',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.4718, -34.0578],
          [18.4721, -34.0578],
          [18.4721, -34.0581],
          [18.4718, -34.0581],
          [18.4718, -34.0578],
        ],
      ],
    },
    properties: {
      SG26_CODE: 'C01600070000102900000',
    },
    ...overrides,
  } as unknown as ErfRecord;
}

const MOCK_PREVIEW_RESPONSE = {
  data: {
    dxf: '0\r\nSECTION\r\n2\r\nHEADER\r\n9\r\n$ACADVER\r\n1\r\nAC1009\r\n0\r\nEOF\r\n',
    summary: {
      parcelAreaM2: 920,
      buildableAreaM2: 640,
      maxHeightM: 11.0,
      streetSetbackM: 3.5,
      commonBoundarySetbackM: 3.0,
      setbackDegenerate: false,
      disclaimer: 'Planning Profession Act Section 41 advisory.',
      layers: ['01_ERF_BOUNDARY', '02_DMS_SETBACKS', '04_CONSTRAINTS_DISCLAIMER'],
    },
    previewSvgPaths: {
      boundary: 'M16.0,16.0 L224.0,16.0 L224.0,144.0 L16.0,144.0 Z',
      setback: 'M40.0,40.0 L200.0,40.0 L200.0,120.0 L40.0,120.0 Z',
      viewBox: '0 0 240 160',
    },
  },
};

describe('CadDxfExportCard', () => {
  it('renders actionable Sign In, Pricing, and Site Pack CTAs when unauthenticated user clicks 3D Massing DXF', async () => {
    const env = setupJsdom();
    const root = createRoot(env.container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(CadDxfExportCard, { feature: makeErfFeature() }),
          ),
        );
      });

      assert.ok(
        env.container.textContent?.includes('Planning Profession Act Section 41'),
        'Must render Planning Profession Act Section 41 disclaimer',
      );

      const buttons = Array.from(env.container.querySelectorAll('button')) as HTMLButtonElement[];
      const export3DButton = buttons.find((b) => b.textContent?.includes('3D Massing DXF'));
      assert.ok(export3DButton, 'Must render 3D Massing DXF button');

      await act(async () => {
        export3DButton.click();
      });

      const gatePanel = env.container.querySelector('[data-testid="cad-dxf-gate-panel"]');
      assert.ok(gatePanel, 'Must render actionable gate panel instead of static warning');

      const signInLink = gatePanel.querySelector('a[href="/sign-in"]');
      const pricingLink = gatePanel.querySelector('a[href="/pricing"]');
      assert.ok(signInLink, 'Must render Sign In link to /sign-in');
      assert.ok(pricingLink, 'Must render pricing link to /pricing');
      assert.ok(gatePanel.textContent?.includes('Site Pack R199'), 'Must offer R199 Site Pack CTA');
      assert.ok(
        gatePanel.textContent?.includes('Full Feasibility R450'),
        'Must offer R450 Full Feasibility CTA',
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('displays AutoCAD R12 and Metric (m) copy, previews without downloading, and downloads only on explicit click', async () => {
    const env = setupJsdom();
    let downloadBlobCount = 0;
    URL.createObjectURL = () => {
      downloadBlobCount += 1;
      return 'blob:mock-dxf';
    };
    URL.revokeObjectURL = () => {};

    let fetchCalls = 0;
    (globalThis as Record<string, unknown>).fetch = async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => MOCK_PREVIEW_RESPONSE,
      } as unknown as globalThis.Response;
    };

    const root = createRoot(env.container);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(CadDxfExportCard, { feature: makeErfFeature() }),
          ),
        );
      });

      const text = env.container.textContent ?? '';
      assert.ok(text.includes('AutoCAD R12'), 'Header must display AutoCAD R12');
      assert.ok(text.includes('Metric (m)'), 'Badge must display Metric (m)');
      assert.ok(!text.includes('AutoCAD R2000'), 'Header must not display AutoCAD R2000');
      assert.ok(!text.includes('$INSUNITS=6'), 'Badge must not display $INSUNITS=6');

      const buttons = Array.from(env.container.querySelectorAll('button')) as HTMLButtonElement[];
      const previewBtn = buttons.find((b) =>
        b.textContent?.includes('2D DXF Preview'),
      );
      assert.ok(previewBtn, 'Expected 2D DXF Preview button');

      await act(async () => {
        previewBtn.click();
      });

      assert.equal(fetchCalls, 1, 'Preview click should fetch /api/cad/dxf/preview');
      assert.equal(downloadBlobCount, 0, 'Preview click must NOT trigger a file download');
      const svg = env.container.querySelector('svg[role="img"]');
      assert.ok(svg, 'Preview click must render the inline SVG schematic');

      const updatedButtons = Array.from(env.container.querySelectorAll('button')) as HTMLButtonElement[];
      const downloadBtn = updatedButtons.find((b) =>
        b.textContent?.includes('Download 2D DXF'),
      );
      assert.ok(downloadBtn, 'Expected explicit Download 2D DXF button after preview');

      await act(async () => {
        downloadBtn.click();
      });
      assert.equal(downloadBlobCount, 1, 'Explicit Download 2D DXF click must trigger download');
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('clears stale preview state when switching coordinate mode or feature', async () => {
    const env = setupJsdom();
    URL.createObjectURL = () => 'blob:mock-dxf';
    URL.revokeObjectURL = () => {};
    (globalThis as Record<string, unknown>).fetch = async () =>
      ({
        ok: true,
        status: 200,
        json: async () => MOCK_PREVIEW_RESPONSE,
      }) as unknown as globalThis.Response;

    const root = createRoot(env.container);
    try {
      const featureA = makeErfFeature({ id: 'erf-1029', erfNumber: '1029' });
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(CadDxfExportCard, { feature: featureA }),
          ),
        );
      });

      const buttons = Array.from(env.container.querySelectorAll('button')) as HTMLButtonElement[];
      const previewBtn = buttons.find((b) =>
        b.textContent?.includes('2D DXF Preview'),
      );
      assert.ok(previewBtn);

      await act(async () => {
        previewBtn.click();
      });
      assert.ok(env.container.querySelector('svg[role="img"]'), 'Preview SVG should be visible');

      // Switch coordinate mode from Local (m) to Lo19 -> preview must clear
      const lo19Btn = buttons.find(
        (b) => b.textContent?.trim() === 'Lo19',
      );
      assert.ok(lo19Btn, 'Expected Lo19 mode button');
      await act(async () => {
        lo19Btn.click();
      });
      assert.equal(
        env.container.querySelector('svg[role="img"]'),
        null,
        'Switching coordinate mode must clear stale preview',
      );

      // Preview again, then switch feature -> preview must clear
      await act(async () => {
        previewBtn.click();
      });
      assert.ok(env.container.querySelector('svg[role="img"]'), 'Preview SVG should be visible again');

      const featureB = makeErfFeature({ id: 'erf-2048', erfNumber: '2048', zoning: 'GR2' });
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(CadDxfExportCard, { feature: featureB }),
          ),
        );
      });
      assert.equal(
        env.container.querySelector('svg[role="img"]'),
        null,
        'Switching feature must clear stale preview',
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('blocks export and displays notice when feature.zoning is missing (no SR1 coercion)', async () => {
    const env = setupJsdom();
    let fetchCalls = 0;
    (globalThis as Record<string, unknown>).fetch = async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => MOCK_PREVIEW_RESPONSE,
      } as unknown as globalThis.Response;
    };

    const root = createRoot(env.container);
    try {
      const noZoningFeature = makeErfFeature({ zoning: '' });
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(CadDxfExportCard, { feature: noZoningFeature }),
          ),
        );
      });

      const text = env.container.textContent ?? '';
      assert.ok(!text.includes('(SR1)'), 'Must not substitute SR1 when feature.zoning is missing');
      assert.ok(
        text.includes('zoning classification is required'),
        'Must display clear message when zoning is missing',
      );

      const buttons = Array.from(env.container.querySelectorAll('button')) as HTMLButtonElement[];
      const previewBtn = buttons.find((b) =>
        b.textContent?.includes('2D DXF Preview'),
      );
      const massingBtn = buttons.find((b) =>
        b.textContent?.includes('3D Massing DXF'),
      );
      assert.ok(previewBtn && massingBtn);
      assert.equal(previewBtn.disabled, true, '2D preview button must be disabled without zoning');
      assert.equal(massingBtn.disabled, true, '3D massing button must be disabled without zoning');
      assert.equal(fetchCalls, 0);
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});
