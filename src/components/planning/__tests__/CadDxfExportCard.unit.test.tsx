/**
 * ============================================================
 * FILE: src/components/planning/__tests__/CadDxfExportCard.unit.test.tsx
 * PURPOSE:
 *   Interactive JSDOM unit tests for CadDxfExportCard verifying pure 2D SVG
 *   preview without triggering file downloads, separate 2D DXF download,
 *   stale preview reset on mode or parcel change, strict zoning blocking,
 *   actionable Sign In / Pro / Site Pack CTAs on unauthenticated 3D Massing
 *   DXF clicks, and canonical statutory disclaimer.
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

  return {
    dom,
    container: dom.window.document.getElementById('app')!,
    cleanup: () => {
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

function makeParcel(overrides: Partial<ErfRecord> = {}): ErfRecord {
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
    properties: { SG26_CODE: 'C01600070000102900000' },
    ...overrides,
  } as unknown as ErfRecord;
}

const MOCK_PREVIEW_RESPONSE = {
  data: {
    dxf: '0\r\nSECTION\r\n2\r\nHEADER\r\n0\r\nEOF\r\n',
    summary: {
      parcelAreaM2: 924,
      buildableAreaM2: 612,
      maxHeightM: 10,
      streetSetbackM: 3.5,
      commonBoundarySetbackM: 3,
      setbackDegenerate: false,
      disclaimer: 'ADVISORY ONLY: Derived from open cadastral boundaries and DMS 2015 schedule parameters.',
      layers: ['01_ERF_BOUNDARY', '02_DMS_SETBACKS', '04_CONSTRAINTS_DISCLAIMER'],
    },
    previewSvgPaths: {
      boundary: 'M16.0,16.0 L224.0,16.0 L224.0,144.0 L16.0,144.0 Z',
      setback: 'M32.0,32.0 L208.0,32.0 L208.0,128.0 L32.0,128.0 Z',
      viewBox: '0 0 240 160',
    },
  },
};

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll('button'));
  const match = buttons.find((b) => b.textContent?.includes(text));
  assert.ok(match, `Expected button containing "${text}"`);
  return match;
}

describe('CadDxfExportCard', () => {
  it('renders actionable Sign In, Pricing, and Site Pack CTAs when unauthenticated user clicks 3D Massing DXF', async () => {
    const env = setupJsdom();

    try {
      const { CadDxfExportCard } = await import('../CadDxfExportCard');
      const root = createRoot(env.container);

      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(CadDxfExportCard, { feature: makeParcel() }),
          ),
        );
      });

      assert.ok(
        env.container.textContent?.includes('Planning Profession Act 36 of 2002 Section 16') &&
          env.container.textContent?.includes('Consumer Protection Act 68 of 2008 Section 41') &&
          !env.container.textContent?.includes('Planning Profession Act Section 41'),
        'Must render canonical statutory disclaimer without nonexistent Planning Profession Act Section 41',
      );

      const export3DButton = findButtonByText(env.container, '3D Massing DXF');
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

      await act(async () => {
        root.unmount();
      });
    } finally {
      env.cleanup();
    }
  });

  it('updates inline SVG preview on Preview 2D without triggering file download, and downloads only on Download 2D DXF', async () => {
    const env = setupJsdom();
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    let createObjectUrlCalls = 0;

    URL.createObjectURL = () => {
      createObjectUrlCalls += 1;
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
      } as unknown as Response;
    };

    try {
      const { CadDxfExportCard } = await import('../CadDxfExportCard');
      const root = createRoot(env.container);

      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(CadDxfExportCard, { feature: makeParcel() }),
          ),
        );
      });

      assert.equal(env.container.querySelector('svg[role="img"]'), null);

      const previewBtn = findButtonByText(env.container, 'Preview 2D');
      await act(async () => {
        previewBtn.click();
      });

      assert.equal(fetchCalls, 1, 'Preview 2D should fetch /api/cad/dxf/preview');
      assert.equal(createObjectUrlCalls, 0, 'Preview 2D must NOT trigger a file download');
      assert.ok(
        env.container.querySelector('svg[role="img"]'),
        'Preview 2D should render the inline SVG schematic',
      );

      const downloadBtn = findButtonByText(env.container, 'Download 2D DXF');
      await act(async () => {
        downloadBtn.click();
      });

      assert.equal(createObjectUrlCalls, 1, 'Download 2D DXF should trigger a file download');
      assert.equal(fetchCalls, 1, 'Download 2D DXF should reuse already-loaded preview payload');

      await act(async () => {
        root.unmount();
      });
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      env.cleanup();
    }
  });

  it('clears stale SVG preview when coordinate mode or parcel changes', async () => {
    const env = setupJsdom();
    (globalThis as Record<string, unknown>).fetch = async () =>
      ({
        ok: true,
        status: 200,
        json: async () => MOCK_PREVIEW_RESPONSE,
      }) as unknown as Response;

    try {
      const { CadDxfExportCard } = await import('../CadDxfExportCard');
      const root = createRoot(env.container);

      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(CadDxfExportCard, { feature: makeParcel() }),
          ),
        );
      });

      // Load preview in Local (m) mode
      await act(async () => {
        findButtonByText(env.container, 'Preview 2D').click();
      });
      assert.ok(env.container.querySelector('svg[role="img"]'), 'Preview SVG should be visible');

      // Switch coordinate mode to Lo19 -> preview should clear
      await act(async () => {
        findButtonByText(env.container, 'Lo19').click();
      });
      assert.equal(
        env.container.querySelector('svg[role="img"]'),
        null,
        'Switching coordinate mode must clear stale preview',
      );

      // Re-load preview in Lo19 mode
      await act(async () => {
        findButtonByText(env.container, 'Preview 2D').click();
      });
      assert.ok(env.container.querySelector('svg[role="img"]'), 'Preview SVG should reappear');

      // Switch parcel -> preview should clear
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(CadDxfExportCard, {
              feature: makeParcel({ id: 'erf-2048', erfNumber: '2048', zoning: 'GR2' }),
            }),
          ),
        );
      });
      assert.equal(
        env.container.querySelector('svg[role="img"]'),
        null,
        'Switching parcel feature must clear stale preview',
      );

      await act(async () => {
        root.unmount();
      });
    } finally {
      env.cleanup();
    }
  });

  it('shows inline warning and blocks export when feature.zoning is missing or unrecognized', async () => {
    const env = setupJsdom();
    let fetchCalls = 0;
    (globalThis as Record<string, unknown>).fetch = async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => MOCK_PREVIEW_RESPONSE,
      } as unknown as Response;
    };

    try {
      const { CadDxfExportCard } = await import('../CadDxfExportCard');
      const root = createRoot(env.container);

      for (const zoning of ['', 'UNKNOWN_ZONE']) {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/map'] },
              React.createElement(CadDxfExportCard, {
                feature: makeParcel({ zoning }),
              }),
            ),
          );
        });

        const warning = env.container.querySelector('[data-testid="cad-dxf-zoning-warning"]');
        assert.ok(warning, `Expected inline zoning warning for zoning="${zoning}"`);
        assert.ok(
          !env.container.textContent?.includes('(SR1)'),
          'Card must never silently substitute SR1 when zoning is missing or invalid',
        );

        const previewBtn = findButtonByText(env.container, 'Preview 2D');
        const downloadBtn = findButtonByText(env.container, 'Download 2D DXF');
        const massingBtn = findButtonByText(env.container, '3D Massing DXF');

        assert.equal(previewBtn.disabled, true, 'Preview 2D must be disabled without valid zoning');
        assert.equal(downloadBtn.disabled, true, 'Download 2D DXF must be disabled without valid zoning');
        assert.equal(massingBtn.disabled, true, '3D Massing DXF must be disabled without valid zoning');
      }

      assert.equal(fetchCalls, 0, 'No API request should be issued when zoning is invalid');

      await act(async () => {
        root.unmount();
      });
    } finally {
      env.cleanup();
    }
  });
});
