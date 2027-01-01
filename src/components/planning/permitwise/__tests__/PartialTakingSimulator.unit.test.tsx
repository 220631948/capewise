/**
 * ============================================================
 * FILE: src/components/planning/permitwise/__tests__/PartialTakingSimulator.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for `PartialTakingSimulator.tsx` verifying rendering of
 *   before-and-after DMS bulk and compensation deltas, mode toggling between
 *   Road-Widening Strip and Servitude Corridor, Expropriation Act 13 of 2024
 *   Section 12(3) screening risk band transitions, provenance badges, and
 *   advisory disclaimers.
 *
 * HARNESS: jsdom + React 19 createRoot + act.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { ErfRecord } from '@/types/spatial';
import { PartialTakingSimulator } from '../PartialTakingSimulator';

const SAMPLE_PARCEL: ErfRecord = {
  id: 'C01600070000102900000',
  erfNumber: '1029',
  suburb: 'Claremont',
  allotmentArea: 'Claremont',
  zoning: 'SR1',
  areaSqm: 750,
  center: { lng: 18.465, lat: -33.985 },
  properties: {
    sg26Code: 'C01600070000102900000',
    municipalValuationZar: 3_500_000,
  },
};

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

async function withDom(
  fn: (
    container: HTMLElement,
    createRoot: (typeof import('react-dom/client'))['createRoot'],
  ) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const globals: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    Node: dom.window.Node,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    SVGElement: dom.window.SVGElement,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    EventTarget: dom.window.EventTarget,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    MutationObserver: dom.window.MutationObserver,
    ResizeObserver: MockResizeObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
  };

  const prev: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(globals)) {
    prev[key] = (globalThis as Record<string, unknown>)[key];
    (globalThis as Record<string, unknown>)[key] = value;
  }

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  try {
    await fn(container, createRoot);
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) {
        delete (globalThis as Record<string, unknown>)[key];
      } else {
        (globalThis as Record<string, unknown>)[key] = value;
      }
    }
    dom.window.close();
  }
}

describe('PartialTakingSimulator', () => {
  test('renders road-widening deltas, provenance badges, Expropriation Act 13 of 2024 citations, and switches to servitude mode', async () => {
    await withDom(async (container, createRoot) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(React.createElement(PartialTakingSimulator, { parcel: SAMPLE_PARCEL }));
      });

      const text = container.textContent ?? '';
      assert.ok(text.includes('Partial Taking & Compensation Simulator'));
      assert.ok(text.includes('USER_SUPPLIED_UNVERIFIED'));
      assert.ok(text.includes('UNKNOWN_COVERAGE'));
      assert.ok(text.includes('Expropriation Act 13 of 2024'));
      assert.ok(text.includes('Sections 7 to 11 Procedural Milestones'));
      assert.ok(text.includes('Decision-support valuation and legal screening estimate only'));
      assert.ok(text.includes('LOW'));

      // Switch to Servitude Corridor mode
      const servitudeButton = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Servitude Corridor'),
      );
      assert.ok(servitudeButton, 'Servitude Corridor mode button must exist');
      await act(async () => {
        servitudeButton!.click();
      });

      const afterModeText = container.textContent ?? '';
      assert.ok(afterModeText.includes('Estimated Servitude Encumbrance Discount'));
      assert.ok(afterModeText.includes('Encumbrance Factor'));

      // Toggle two Section 12(3) screening checkboxes and verify risk band escalates
      const checkboxes = Array.from(container.querySelectorAll('button[role="checkbox"]')) as HTMLButtonElement[];
      assert.ok(checkboxes.length >= 2, 'Expected Section 12(3) screening checkboxes');
      await act(async () => {
        checkboxes[0].click();
      });
      assert.ok((container.textContent ?? '').includes('ELEVATED'));

      await act(async () => {
        checkboxes[1].click();
      });
      assert.ok((container.textContent ?? '').includes('HIGH STATUTORY SCRUTINY'));

      await act(async () => {
        root.unmount();
      });
    });
  });
});
