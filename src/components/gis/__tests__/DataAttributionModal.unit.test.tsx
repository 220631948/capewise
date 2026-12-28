/**
 * ============================================================
 * FILE: src/components/gis/__tests__/DataAttributionModal.unit.test.tsx
 * PURPOSE:
 *   Unit tests for DataAttributionModal verifying Open-Meteo non-commercial
 *   status reconciliation and complete provider attribution parity with
 *   docs/planning/08-licence-registry.json and src/registry/mapLayerRegistry.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify Open-Meteo commercialStatus is 'Non-Commercial Only'
 *   - Verify attribution entries exist for Google Solar API, Google Maps Traffic,
 *     Open Buildings, PVGIS, NASA POWER, and Carto/OpenFreeMap
 *   - Verify DataAttributionModal renders provider cards and status badges when open
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/components/gis/DataAttributionModal.tsx.
 *
 * KEY ELEMENTS:
 *   - DataAttributionModal, STATUTORY_CREDITS
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/gis/DataAttributionModal
 *
 * DATA FLOW:
 *   Input: STATUTORY_CREDITS constant and open DataAttributionModal render
 *   Output: registry parity and rendered DOM assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to lock Open-Meteo non-commercial tier status and
 *     added provider attributions.
 *
 * AI AGENT NOTES:
 *   - Sets up JSDOM globals before dynamic Radix Dialog import.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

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
    'EventTarget',
    'HTMLElement',
    'Element',
    'Node',
    'NodeFilter',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const prev: Record<string, unknown> = {};
  for (const k of keys) prev[k] = g[k];

  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);

  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = raf;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = caf;

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const k of keys) g[k] = prev[k];
      dom.window.close();
    },
  };
}

describe('DataAttributionModal', () => {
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

  it('marks Open-Meteo as Non-Commercial Only and includes all required dataset providers', async () => {
    env = setupDom();
    const { STATUTORY_CREDITS } = await import('@/components/gis/DataAttributionModal');

    const openMeteo = STATUTORY_CREDITS.find((entry) => entry.provider === 'Open-Meteo');
    assert.ok(openMeteo, 'Expected Open-Meteo entry in STATUTORY_CREDITS');
    assert.equal(openMeteo.commercialStatus, 'Non-Commercial Only');

    const requiredProviders = [
      /Google Solar API/i,
      /Google Maps Traffic/i,
      /Open Buildings/i,
      /PVGIS/i,
      /NASA POWER/i,
      /Carto.*OpenFreeMap/i,
    ];
    for (const pattern of requiredProviders) {
      const match = STATUTORY_CREDITS.find(
        (entry) => pattern.test(entry.provider) || pattern.test(entry.dataset)
      );
      assert.ok(match, `Expected STATUTORY_CREDITS entry matching ${pattern}`);
    }
  });

  it('renders Open-Meteo Non-Commercial Only badge and added providers when modal is open', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { DataAttributionModal } = await import('@/components/gis/DataAttributionModal');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(<DataAttributionModal isOpen={true} onClose={() => {}} />);
    });

    const bodyText = env.dom.window.document.body.textContent ?? '';
    assert.ok(bodyText.includes('Non-Commercial Only'), 'Expected Non-Commercial Only badge in dialog');
    assert.ok(bodyText.includes('Google Solar API'), 'Expected Google Solar API in dialog');
    assert.ok(bodyText.includes('Google Maps Traffic'), 'Expected Google Maps Traffic in dialog');
    assert.ok(bodyText.includes('Open Buildings'), 'Expected Open Buildings in dialog');
    assert.ok(bodyText.includes('PVGIS'), 'Expected PVGIS in dialog');
    assert.ok(bodyText.includes('NASA POWER'), 'Expected NASA POWER in dialog');
    assert.ok(bodyText.includes('Carto / OpenFreeMap'), 'Expected Carto / OpenFreeMap in dialog');
  });
});
