/**
 * ============================================================
 * FILE: src/pages/__tests__/CadPreviewPage.unit.test.ts
 * PURPOSE:
 *   Unit and SSR tests for CadPreviewPage (/cad-preview) and
 *   src/utils/cadPreviewUrl.ts query-parameter helpers.
 *
 * RESPONSIBILITIES:
 *   - Verify URL query parameter parsing, validation, rejection of invalid inputs,
 *     and canonical path serialization.
 *   - Verify SSR rendering of /cad-preview with parcel search, coordinate mode
 *     selector, free 2D DXF preview, 3D Massing DXF upsell panel (R199 / R450
 *     Site Pack + Pro / Team), and canonical statutory disclaimer.
 *   - Verify compliance flags remain false.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite run by `npm run test:unit` and `npm run test:discover`.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added JSDOM test for 409 disambiguation, 503 server error
 *     message preference, and stale-request cancellation via useCommercialErfLookup.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { CadPreviewPage } from '@/pages/CadPreviewPage';
import {
  buildCadPreviewPath,
  buildCadPreviewSearchParams,
  parseCadPreviewCoordinateMode,
  parseCadPreviewErf,
  parseCadPreviewSg26,
  parseCadPreviewSuburb,
  parseCadPreviewZone,
} from '@/utils/cadPreviewUrl';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';

describe('cadPreviewUrl pure helpers', () => {
  it('parses valid query params and safely rejects invalid values', () => {
    assert.strictEqual(parseCadPreviewCoordinateMode('local_metric'), 'local_metric');
    assert.strictEqual(parseCadPreviewCoordinateMode('GEOREFERENCED_LO19'), 'georeferenced_lo19');
    assert.strictEqual(parseCadPreviewCoordinateMode('utm_34s'), 'utm_34s');
    assert.strictEqual(parseCadPreviewCoordinateMode('invalid_proj'), undefined);
    assert.strictEqual(parseCadPreviewCoordinateMode(''), undefined);

    assert.strictEqual(parseCadPreviewZone('sr1'), 'SR1');
    assert.strictEqual(parseCadPreviewZone('  gr4 '), 'GR4');
    assert.strictEqual(parseCadPreviewZone('DROP TABLE;'), undefined);

    assert.strictEqual(parseCadPreviewErf('1029'), '1029');
    assert.strictEqual(parseCadPreviewErf('2048/RE'), '2048/RE');
    assert.strictEqual(parseCadPreviewErf('<script>'), undefined);

    assert.strictEqual(parseCadPreviewSuburb('Sea Point'), 'Sea Point');
    assert.strictEqual(parseCadPreviewSuburb('<img src=x>'), undefined);

    assert.strictEqual(parseCadPreviewSg26('c01600070000102900000'), 'C01600070000102900000');
    assert.strictEqual(parseCadPreviewSg26('short'), undefined);
  });

  it('builds canonical /cad-preview paths and omits invalid params', () => {
    const path = buildCadPreviewPath({
      erf: '1029',
      suburb: 'Retreat',
      zone: 'gr4',
      mode: 'georeferenced_lo19',
      sg26: 'c01600070000102900000',
    });
    assert.strictEqual(
      path,
      '/cad-preview?erf=1029&suburb=Retreat&zone=GR4&mode=georeferenced_lo19&sg26=C01600070000102900000',
    );

    const empty = buildCadPreviewSearchParams({
      erf: '<bad>',
      zone: 'NOT A ZONE!',
      mode: 'bad_mode',
    });
    assert.strictEqual(empty.toString(), '');
    assert.strictEqual(buildCadPreviewPath({}), '/cad-preview');
  });
});

describe('CadPreviewPage SSR rendering', () => {
  it('renders public /cad-preview with parcel search, projection modes, 3D upsell, and canonical statutory disclaimer', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/cad-preview?erf=1029&suburb=Retreat&zone=GR4&mode=georeferenced_lo19'] },
        React.createElement(CadPreviewPage),
      ),
    );

    assert.ok(html.includes('Cape Town CAD &amp; DXF Setback Preview'));
    assert.ok(html.includes('EPSG:2048'));
    assert.ok(html.includes('Download Free 2D DXF Preview'));
    assert.ok(html.includes('3D Massing Envelope DXF'));
    assert.ok(html.includes(`R${DOSSIER_TIERS.TIER_1_FACTUAL.priceZar}`));
    assert.ok(html.includes(`R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}`));
    assert.ok(html.includes(`R${PLAN_CATALOG.pro.monthlyPriceZar}/mo`));
    assert.ok(html.includes(`R${PLAN_CATALOG.team.monthlyPriceZar}/mo`));
    assert.ok(html.includes('Planning Profession Act 36 of 2002 Section 16'));
    assert.ok(html.includes('Consumer Protection Act 68 of 2008 Section 41'));
    assert.ok(!html.includes('Planning Profession Act Section 41'));
    assert.ok(html.includes('/pricing'));
    assert.ok(html.includes('/sign-in'));
  });
});

function setupCadJsdom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLButtonElement: g.HTMLButtonElement,
    HTMLFormElement: g.HTMLFormElement,
    SVGElement: g.SVGElement,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    Element: g.Element,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.Element = dom.window.Element;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) {
        delete g[k];
      } else {
        g[k] = v;
      }
    }
    dom.window.close();
  };

  return { dom, restore };
}

function setNativeInputValue(dom: JSDOM, el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('CadPreviewPage interactive Erf lookup behavior', () => {
  it('handles 409 disambiguation, 503 server error message preference, and discards stale out-of-order responses', async () => {
    const { dom, restore } = setupCadJsdom('http://localhost/cad-preview');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const originalFetch = globalThis.fetch;
    const deferredErfLookups: Array<{ url: string; resolve: (res: Response) => void }> = [];
    let lookupMode: '409' | '503' | 'deferred' = '409';

    globalThis.fetch = ((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes('/api/cad/dxf/preview')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                dxf: '0\nEOF\n',
                summary: {
                  erfNumber: '1029',
                  sg26Code: null,
                  suburb: 'Retreat',
                  zoningCode: 'SR1',
                  coordinateMode: 'local_metric',
                  epsg: null,
                  parcelAreaM2: 500,
                  buildableAreaM2: 300,
                  maxHeightM: 10,
                  streetSetbackM: 3.5,
                  commonBoundarySetbackM: 3,
                  rearSetbackM: 3,
                  setbackDegenerate: false,
                  layers: ['BOUNDARY', 'SETBACK'],
                  disclaimer: 'Indicative only',
                },
                previewSvgPaths: {
                  boundary: 'M0,0 L10,0 L10,10 L0,10 Z',
                  setback: 'M2,2 L8,2 L8,8 L2,8 Z',
                  viewBox: '0 0 10 10',
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }

      if (url.includes('/api/commercial/lookup/erf')) {
        if (lookupMode === '409') {
          return Promise.resolve(
            new Response(JSON.stringify({ suburbs: ['SEA POINT', 'CAMPS BAY'] }), {
              status: 409,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        if (lookupMode === '503') {
          return Promise.resolve(
            new Response(JSON.stringify({ error: 'Cadastre upstream rate-limited' }), {
              status: 503,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        return new Promise<Response>((resolve) => {
          deferredErfLookups.push({ url, resolve });
        });
      }

      return Promise.resolve(new Response('{}', { status: 404 }));
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/cad-preview'] },
            React.createElement(CadPreviewPage),
          ),
        );
      });

      const erfInput = container.querySelector('#cad-erf-input') as HTMLInputElement;
      const form = erfInput.closest('form') as HTMLFormElement;
      assert.ok(erfInput && form, 'Erf input and form must render');

      // 1. 409 ambiguous suburbs sets both error copy and suburb buttons
      await act(async () => {
        setNativeInputValue(dom, erfInput, '5555');
      });
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
      assert.ok(
        container.textContent?.includes(
          'Erf 5555 appears in multiple suburbs. Select the matching suburb below.',
        ),
        '409 error copy must render',
      );
      assert.ok(container.textContent?.includes('SEA POINT'), 'SEA POINT button must render');

      // 2. 503 prefers server payload.error message
      lookupMode = '503';
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
      assert.ok(
        container.textContent?.includes('Cadastre upstream rate-limited'),
        '503 server error message must be preferred',
      );

      // 3. Stale out-of-order response is discarded when a newer lookup starts
      lookupMode = 'deferred';
      await act(async () => {
        setNativeInputValue(dom, erfInput, '1111');
      });
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });

      await act(async () => {
        setNativeInputValue(dom, erfInput, '2222');
      });
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });

      assert.strictEqual(deferredErfLookups.length, 2, 'Two overlapping Erf lookups should be in flight');

      // Resolve the newer request (#2) first
      await act(async () => {
        deferredErfLookups[1].resolve(
          new Response(
            JSON.stringify({
              erfNumber: '2222',
              suburb: 'CLAREMONT',
              zoning: 'GR4',
              address: '22 Main Rd, Claremont',
              coordinates: [18.465, -33.98],
              extentM2: 600,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      });
      assert.strictEqual(erfInput.value, '2222');
      assert.ok(container.textContent?.includes('22 Main Rd, Claremont'));

      // Now resolve the stale earlier request (#1) — must be ignored
      await act(async () => {
        deferredErfLookups[0].resolve(
          new Response(
            JSON.stringify({
              erfNumber: '1111',
              suburb: 'WOODSTOCK',
              zoning: 'MU2',
              address: '11 Victoria Rd, Woodstock',
              coordinates: [18.445, -33.927],
              extentM2: 400,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      });
      assert.strictEqual(erfInput.value, '2222', 'Stale response must not overwrite latest erfInput');
      assert.ok(
        container.textContent?.includes('22 Main Rd, Claremont'),
        'Latest parcel must remain active',
      );
      assert.ok(
        !container.textContent?.includes('11 Victoria Rd, Woodstock'),
        'Stale parcel must not render',
      );
    } finally {
      globalThis.fetch = originalFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });
});
