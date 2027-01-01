/**
 * ============================================================
 * FILE: src/components/map/__tests__/SpatialSuitabilityStudioDrawer.provenance.unit.test.tsx
 * PURPOSE:
 *   Unit and DOM tests for SpatialSuitabilityStudioDrawer enforcing real parcel
 *   selection, empty-state prompting when no parcel is selected, inline editable
 *   override inputs for missing municipal attributes, and absence of synthetic
 *   Erf 1042 / GB1 / 1250 / R4.2M / capewise-demo-tenant fallbacks.
 *
 * RESPONSIBILITIES:
 *   - Render SpatialSuitabilityStudioDrawer with selectedParcel=null and verify
 *     empty-state prompt and disabled scoring/dossier controls
 *   - Render SpatialSuitabilityStudioDrawer with an incomplete parcel and verify
 *     missing-field badges and editable override inputs without synthetic defaults
 *   - Assert static hygiene across Suitability Studio entry points and services
 *
 * ARCHITECTURE ROLE:
 *   Component regression suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot render checks
 *   - Static source hygiene checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client
 *   - ../SpatialSuitabilityStudioDrawer.tsx
 *
 * DATA FLOW:
 *   Input: Drawer props (null parcel vs incomplete parcel)
 *   Output: DOM assertions on empty state, badges, inputs, and disabled controls
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to cover parcel-selection enforcement and override UI.
 *
 * AI AGENT NOTES:
 *   - Keep JSDOM global setup clean and restore globals after tests.
 * ============================================================
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

let dom: JSDOM;
let SpatialSuitabilityStudioDrawer: typeof import('../SpatialSuitabilityStudioDrawer.tsx').SpatialSuitabilityStudioDrawer;

before(async () => {
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.NodeFilter = dom.window.NodeFilter;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.MutationObserver = dom.window.MutationObserver;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });

  const mod = await import('../SpatialSuitabilityStudioDrawer.tsx');
  SpatialSuitabilityStudioDrawer = mod.SpatialSuitabilityStudioDrawer;
});

after(() => {
  dom?.window.close();
});

async function renderDrawer(props: React.ComponentProps<typeof SpatialSuitabilityStudioDrawer>) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(SpatialSuitabilityStudioDrawer, props));
  });
  return {
    container,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe('SpatialSuitabilityStudioDrawer parcel selection & provenance overrides', () => {
  it('shows parcel-selection empty state and disables scoring/export when selectedParcel is null', async () => {
    const view = await renderDrawer({
      isOpen: true,
      onClose: () => {},
      selectedParcel: null,
      coordinates: null,
    });

    try {
      const text = view.container.textContent || '';
      assert.ok(text.includes('Select a Parcel on the Map'), 'must prompt user to select a parcel');
      assert.ok(!text.includes('Erf 1042'), 'must never display fabricated Erf 1042');
      assert.ok(!text.includes('4.20M'), 'must never display fabricated R4.20M valuation');
      assert.ok(!text.includes('1,250'), 'must never display fabricated 1,250 m2 extent');

      const recalcBtn = view.container.querySelector('button[aria-label="Recalculate suitability"]') as HTMLButtonElement | null;
      assert.ok(recalcBtn, 'recalculate button must exist');
      assert.equal(recalcBtn.disabled, true, 'recalculate must be disabled with no parcel');

      const buttons = Array.from(view.container.querySelectorAll('button'));
      const generateBtn = buttons.find((b) => (b.textContent || '').includes('Generate Certified Dossier'));
      assert.ok(generateBtn, 'generate dossier button must exist');
      assert.equal(generateBtn.disabled, true, 'dossier export must be disabled with no parcel');
    } finally {
      await view.unmount();
    }
  });

  it('shows missing-field badges and editable override inputs when municipal attributes are absent', async () => {
    const view = await renderDrawer({
      isOpen: true,
      onClose: () => {},
      selectedParcel: {
        erfNumber: '4821',
        suburb: 'Kenilworth',
      },
      coordinates: [18.4742, -33.9912],
    });

    try {
      const text = view.container.textContent || '';
      assert.ok(text.includes('Erf 4821'), 'must display verified erf number');
      assert.ok(text.includes('Kenilworth'), 'must display verified suburb');
      assert.ok(text.includes('Missing: Zoning Code'), 'must badge missing zoningCode');
      assert.ok(text.includes('Missing: Parcel Extent'), 'must badge missing extentM2');
      assert.ok(text.includes('Missing: Municipal Valuation'), 'must badge missing valuationZar');
      assert.ok(!text.includes('4.20M'), 'must not substitute R4.20M default');
      assert.ok(!text.includes('1,250'), 'must not substitute 1,250 m2 default');

      const zoningInput = view.container.querySelector('#suitability-override-zoning') as HTMLInputElement | null;
      const extentInput = view.container.querySelector('#suitability-override-extent') as HTMLInputElement | null;
      const valuationInput = view.container.querySelector('#suitability-override-valuation') as HTMLInputElement | null;
      assert.ok(zoningInput, 'zoning override input must render');
      assert.ok(extentInput, 'extent override input must render');
      assert.ok(valuationInput, 'valuation override input must render');

      const buttons = Array.from(view.container.querySelectorAll('button'));
      const generateBtn = buttons.find((b) => (b.textContent || '').includes('Generate Certified Dossier'));
      assert.ok(generateBtn, 'generate dossier button must exist');
      assert.equal(generateBtn.disabled, true, 'dossier export must stay disabled until missing fields are provided');
    } finally {
      await view.unmount();
    }
  });

  it('contains zero capewise-demo-tenant or synthetic Erf 1042 fallbacks across Suitability Studio pipeline', () => {
    const root = process.cwd();
    const stripBlockComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '');
    const drawerCode = stripBlockComments(
      fs.readFileSync(path.join(root, 'src/components/map/SpatialSuitabilityStudioDrawer.tsx'), 'utf8')
    );
    const serviceCode = stripBlockComments(
      fs.readFileSync(path.join(root, 'src/services/suitabilityDossierService.ts'), 'utf8')
    );
    const routesCode = stripBlockComments(
      fs.readFileSync(path.join(root, 'src/server/routes/planningDossierRoutes.ts'), 'utf8')
    );

    assert.equal(drawerCode.includes('capewise-demo-tenant'), false);
    assert.equal(drawerCode.includes("erfNumber: '1042'"), false);
    assert.equal(drawerCode.includes('4200000'), false);
    assert.equal(serviceCode.includes("payload.erfNumber || '1042'"), false);
    assert.equal(serviceCode.includes('3500000'), false);
    assert.equal(routesCode.includes("raw.parcelId || '1042'"), false);
    assert.equal(routesCode.includes("raw.zoningCode || 'GB1'"), false);
  });
});
