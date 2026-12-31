/**
 * ============================================================
 * FILE: src/components/planning/__tests__/CadDxfExportCard.unit.test.tsx
 * PURPOSE:
 *   Unit and jsdom interactive tests for CadDxfExportCard verifying
 *   actionable Sign In, Pro/Team upgrade, and R199/R450 Site Pack CTAs
 *   on HTTP 401 and 402 responses, plus PPA Section 41 disclaimer rendering.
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
import { CadDxfExportCard } from '@/components/planning/CadDxfExportCard';
import type { ErfRecord } from '@/types/spatial';

const SAMPLE_FEATURE = {
  id: 'erf-1029',
  erfNumber: '1029',
  suburb: 'Retreat',
  zoning: 'SR1',
  properties: {
    SG26_CODE: 'C01600070000102900000',
  },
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
} as unknown as ErfRecord;

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevSVGElement = globalThis.SVGElement;
  const prevIS_REACT_ACT_ENVIRONMENT = (globalThis as any).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).SVGElement = dom.window.SVGElement;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore() {
      (globalThis as any).window = prevWindow;
      (globalThis as any).document = prevDocument;
      Object.defineProperty(globalThis, 'navigator', {
        value: prevNavigator,
        configurable: true,
      });
      (globalThis as any).HTMLElement = prevHTMLElement;
      (globalThis as any).SVGElement = prevSVGElement;
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevIS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

describe('CadDxfExportCard interactive gating CTAs', () => {
  it('renders actionable Sign In, Pricing, and Site Pack CTAs when unauthenticated user clicks 3D Massing DXF', async () => {
    const { dom, restore } = setupDom();
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(CadDxfExportCard, { feature: SAMPLE_FEATURE }),
          ),
        );
      });

      assert.ok(
        container.textContent?.includes('Planning Profession Act Section 41'),
        'Must render Planning Profession Act Section 41 disclaimer',
      );

      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const export3DButton = buttons.find((b) => b.textContent?.includes('3D Massing DXF'));
      assert.ok(export3DButton, 'Must render 3D Massing DXF button');

      await act(async () => {
        export3DButton.click();
      });

      const gatePanel = container.querySelector('[data-testid="cad-dxf-gate-panel"]');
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
      restore();
    }
  });
});
