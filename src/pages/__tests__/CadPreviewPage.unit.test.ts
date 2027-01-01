/**
 * ============================================================
 * FILE: src/pages/__tests__/CadPreviewPage.unit.test.ts
 * PURPOSE:
 *   Unit and SSR tests for CadPreviewPage (/cad-preview) and
 *   src/utils/cadPreviewUrl.ts query-parameter helpers.
 *
 * RESPONSIBILITIES:
 *   - Verify URL query parameter parsing, strict DMS 2015 zoning resolution,
 *     Lo19 orientation parsing, rejection of invalid inputs, and canonical path serialization.
 *   - Verify SSR rendering of /cad-preview including deep-link rendering without sample
 *     geometry, parcel search, coordinate mode selector, Lo19 orientation toggle,
 *     free 2D DXF preview, 3D Massing DXF upsell panel, and canonical statutory disclaimer.
 *   - Verify interactive JSDOM fail-closed guards for deep-link lookup timing, missing-ring
 *     responses, empty/unmapped zoning responses + manual override recovery, and Lo19
 *     axis orientation payload forwarding to /api/cad/dxf/preview and /api/cad/dxf/massing.
 *   - Verify compliance flags remain false.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite run by `npm run test:unit` and `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { CadPreviewPage } from '@/pages/CadPreviewPage';
import {
  buildCadPreviewPath,
  buildCadPreviewSearchParams,
  parseCadPreviewCoordinateMode,
  parseCadPreviewErf,
  parseCadPreviewLo19Orientation,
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
import { auth as firebaseAuth } from '@/lib/firebase';

const SAMPLE_LOOKUP_RING: [number, number][] = [
  [18.4114, -33.9325],
  [18.4118, -33.9325],
  [18.4118, -33.9329],
  [18.4114, -33.9329],
  [18.4114, -33.9325],
];

const MOCK_PREVIEW_RESPONSE = {
  data: {
    dxf: '0\r\nSECTION\r\n2\r\nHEADER\r\n0\r\nEOF\r\n',
    summary: {
      erfNumber: '5555',
      sg26Code: 'C01600070000555500000',
      suburb: 'Gardens',
      zoningCode: 'GR4',
      coordinateMode: 'local_metric',
      lo19AxisOrientation: 'south_oriented',
      epsg: null,
      parcelAreaM2: 880,
      buildableAreaM2: 590,
      maxHeightM: 24,
      streetSetbackM: 4.5,
      commonBoundarySetbackM: 3,
      rearSetbackM: 3,
      setbackDegenerate: false,
      layers: ['01_ERF_BOUNDARY', '02_DMS_SETBACKS', '04_CONSTRAINTS_DISCLAIMER'],
      disclaimer: 'ADVISORY ONLY',
    },
    previewSvgPaths: {
      boundary: 'M16,16 L224,16 L224,144 L16,144 Z',
      setback: 'M32,32 L208,32 L208,128 L32,128 Z',
      viewBox: '0 0 240 160',
    },
  },
};

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/cad-preview',
  });
  const g = globalThis as Record<string, unknown>;
  const prevNavigator = globalThis.navigator;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLSelectElement: g.HTMLSelectElement,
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
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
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

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll('button'));
  const match = buttons.find((b) => b.textContent?.includes(text));
  assert.ok(match, `Expected button containing "${text}"`);
  return match;
}

describe('cadPreviewUrl pure helpers', () => {
  it('parses valid query params and safely rejects invalid values', () => {
    assert.strictEqual(parseCadPreviewCoordinateMode('local_metric'), 'local_metric');
    assert.strictEqual(parseCadPreviewCoordinateMode('GEOREFERENCED_LO19'), 'georeferenced_lo19');
    assert.strictEqual(parseCadPreviewCoordinateMode('utm_34s'), 'utm_34s');
    assert.strictEqual(parseCadPreviewCoordinateMode('invalid_proj'), undefined);
    assert.strictEqual(parseCadPreviewCoordinateMode(''), undefined);

    assert.strictEqual(parseCadPreviewLo19Orientation('south_oriented'), 'south_oriented');
    assert.strictEqual(parseCadPreviewLo19Orientation('CAD_RIGHT_HANDED'), 'cad_right_handed');
    assert.strictEqual(parseCadPreviewLo19Orientation('north_up'), undefined);
    assert.strictEqual(parseCadPreviewLo19Orientation(''), undefined);

    assert.strictEqual(parseCadPreviewZone('sr1'), 'SR1');
    assert.strictEqual(parseCadPreviewZone('  gr4 '), 'GR4');
    assert.strictEqual(parseCadPreviewZone('Single Residential 1'), 'SR1');
    assert.strictEqual(parseCadPreviewZone('General Residential 4 (GR4)'), 'GR4');
    assert.strictEqual(parseCadPreviewZone('Mixed Use 2'), 'MU2');
    assert.strictEqual(parseCadPreviewZone('SR-1'), 'SR1');
    assert.strictEqual(parseCadPreviewZone('DROP TABLE;'), undefined);
    assert.strictEqual(parseCadPreviewZone('Agricultural'), undefined);
    assert.strictEqual(parseCadPreviewZone('UNKNOWN'), undefined);
    assert.strictEqual(parseCadPreviewZone(''), undefined);

    assert.strictEqual(parseCadPreviewErf('1029'), '1029');
    assert.strictEqual(parseCadPreviewErf('2048/RE'), '2048/RE');
    assert.strictEqual(parseCadPreviewErf('<script>'), undefined);

    assert.strictEqual(parseCadPreviewSuburb('Sea Point'), 'Sea Point');
    assert.strictEqual(parseCadPreviewSuburb('<img src=x>'), undefined);

    assert.strictEqual(parseCadPreviewSg26('c01600070000102900000'), 'C01600070000102900000');
    assert.strictEqual(parseCadPreviewSg26('short'), undefined);
  });

  it('builds canonical /cad-preview paths and omits invalid or non-Lo19 params', () => {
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

    const lo19NorthUpPath = buildCadPreviewPath({
      erf: '1029',
      suburb: 'Retreat',
      zone: 'Single Residential 1',
      mode: 'georeferenced_lo19',
      lo19: 'cad_right_handed',
    });
    assert.strictEqual(
      lo19NorthUpPath,
      '/cad-preview?erf=1029&suburb=Retreat&zone=SR1&mode=georeferenced_lo19&lo19=cad_right_handed',
    );

    const localMetricPath = buildCadPreviewPath({
      erf: '1029',
      zone: null,
      mode: 'local_metric',
      lo19: 'cad_right_handed',
    });
    assert.strictEqual(localMetricPath, '/cad-preview?erf=1029&mode=local_metric');

    const empty = buildCadPreviewSearchParams({
      erf: '<bad>',
      zone: 'NOT A ZONE!',
      mode: 'bad_mode',
      lo19: 'bad_lo19',
    });
    assert.strictEqual(empty.toString(), '');
    assert.strictEqual(buildCadPreviewPath({}), '/cad-preview');
  });
});

describe('CadPreviewPage SSR rendering', () => {
  it('renders public /cad-preview with parcel search, projection modes, Lo19 toggle, 3D upsell, and canonical statutory disclaimer', () => {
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
    assert.ok(html.includes('EPSG:2048 (+Y/+X)'));
    assert.ok(html.includes('CAD North-Up (-Y/-X)'));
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

  it('renders deep-linked ?erf= visits fail-closed without sample parcel geometry', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/cad-preview?erf=5555&suburb=Gardens'] },
        React.createElement(CadPreviewPage),
      ),
    );

    assert.ok(html.includes('Erf 5555, Gardens'));
    assert.ok(!html.includes('Indicative sample parcel — Erf 1029, Retreat'));
    assert.ok(html.includes('data-testid="cad-preview-missing-boundary"'));
    assert.ok(html.includes('data-testid="cad-preview-zoning-warning"'));
    assert.ok(!html.includes('data-testid="cad-preview-lo19-orientation"'));
  });
});

describe('CadPreviewPage interactive fail-closed guards and Lo19 controls', () => {
  it('waits for deep-link lookup before calling /api/cad/dxf/preview and resolves descriptive CoCT zoning', async () => {
    const env = setupJsdom();
    const previewRequests: Array<Record<string, unknown>> = [];
    let resolveLookup: ((res: Response) => void) | null = null;

    (globalThis as Record<string, unknown>).fetch = async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/erf')) {
        return await new Promise<Response>((resolve) => {
          resolveLookup = resolve;
        });
      }
      if (url.includes('/api/cad/dxf/preview')) {
        previewRequests.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return {
          ok: true,
          status: 200,
          json: async () => MOCK_PREVIEW_RESPONSE,
        } as unknown as Response;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    try {
      const root = createRoot(env.container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/cad-preview?erf=5555&suburb=Gardens'] },
            React.createElement(CadPreviewPage),
          ),
        );
      });

      assert.strictEqual(
        previewRequests.length,
        0,
        'Must not call /api/cad/dxf/preview before deep-link lookup resolves',
      );
      assert.ok(resolveLookup, 'Expected deep-link lookup request to be in flight');

      await act(async () => {
        resolveLookup!({
          ok: true,
          status: 200,
          json: async () => ({
            erfNumber: '5555',
            suburb: 'Gardens',
            sg26Code: 'C01600070000555500000',
            zoning: 'General Residential 4 (GR4)',
            address: '10 Kloof Street, Gardens',
            ring: SAMPLE_LOOKUP_RING,
          }),
        } as unknown as Response);
      });

      assert.strictEqual(previewRequests.length, 1, 'Should request preview once lookup resolves');
      assert.strictEqual(previewRequests[0].zoningCode, 'GR4');
      assert.deepStrictEqual(previewRequests[0].ring, SAMPLE_LOOKUP_RING);
      assert.strictEqual(previewRequests[0].lo19AxisOrientation, 'south_oriented');

      await act(async () => {
        root.unmount();
      });
    } finally {
      env.cleanup();
    }
  });

  it('fails closed when lookup returns ring: null without centroid or sample ring fallback', async () => {
    const env = setupJsdom();
    let previewCalls = 0;

    (globalThis as Record<string, unknown>).fetch = async (input: unknown) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/erf')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            erfNumber: '7777',
            suburb: 'Gardens',
            sg26Code: 'C01600070000777700000',
            zoning: 'SR1',
            address: 'Erf 7777, Gardens',
            coordinates: [18.4116, -33.9327],
            extentM2: 640,
            ring: null,
          }),
        } as unknown as Response;
      }
      if (url.includes('/api/cad/dxf/preview')) {
        previewCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => MOCK_PREVIEW_RESPONSE,
        } as unknown as Response;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    try {
      const root = createRoot(env.container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/cad-preview?erf=7777&suburb=Gardens'] },
            React.createElement(CadPreviewPage),
          ),
        );
      });

      assert.strictEqual(previewCalls, 0, 'Must not preview when lookup returns ring: null');
      assert.ok(
        env.container.querySelector('[data-testid="cad-preview-missing-boundary"]'),
        'Must display missing-boundary notice',
      );
      assert.strictEqual(
        findButtonByText(env.container, 'Download Free 2D DXF Preview').disabled,
        true,
      );
      assert.strictEqual(findButtonByText(env.container, 'Download 3D Massing DXF').disabled, true);
      assert.strictEqual(
        findButtonByText(env.container, `Site Pack · R${DOSSIER_TIERS.TIER_1_FACTUAL.priceZar}`)
          .disabled,
        true,
      );
      assert.strictEqual(
        findButtonByText(
          env.container,
          `Feasibility Pack · R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}`,
        ).disabled,
        true,
      );

      await act(async () => {
        root.unmount();
      });
    } finally {
      env.cleanup();
    }
  });

  it('blocks preview and exports on unmapped zoning and recovers on manual DMS 2015 selection', async () => {
    const env = setupJsdom();
    const previewRequests: Array<Record<string, unknown>> = [];

    (globalThis as Record<string, unknown>).fetch = async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/erf')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            erfNumber: '8888',
            suburb: 'Constantia',
            sg26Code: 'C01600070000888800000',
            zoning: 'Agricultural',
            address: 'Erf 8888, Constantia',
            ring: SAMPLE_LOOKUP_RING,
          }),
        } as unknown as Response;
      }
      if (url.includes('/api/cad/dxf/preview')) {
        previewRequests.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return {
          ok: true,
          status: 200,
          json: async () => MOCK_PREVIEW_RESPONSE,
        } as unknown as Response;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    try {
      const root = createRoot(env.container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/cad-preview?erf=8888&suburb=Constantia&zone=SR1'] },
            React.createElement(CadPreviewPage),
          ),
        );
      });

      assert.strictEqual(previewRequests.length, 0, 'Must not preview when zoning is unmapped');
      const warning = env.container.querySelector('[data-testid="cad-preview-zoning-warning"]');
      assert.ok(warning, 'Must display unverified zoning warning alert');
      assert.ok(
        warning.textContent?.includes('Agricultural'),
        'Warning must include the raw unrecognized zoning label',
      );
      assert.strictEqual(findButtonByText(env.container, 'Download 3D Massing DXF').disabled, true);
      assert.strictEqual(
        findButtonByText(env.container, `Site Pack · R${DOSSIER_TIERS.TIER_1_FACTUAL.priceZar}`)
          .disabled,
        true,
      );

      // Manually pick a valid DMS 2015 zone from dropdown
      const select = env.container.querySelector('#cad-zoning-select') as HTMLSelectElement;
      assert.ok(select, 'Expected zoning select element');
      const nativeValueSetter = Object.getOwnPropertyDescriptor(
        env.dom.window.HTMLSelectElement.prototype,
        'value',
      )?.set;
      await act(async () => {
        nativeValueSetter?.call(select, 'GR4');
        select.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      });

      assert.strictEqual(
        env.container.querySelector('[data-testid="cad-preview-zoning-warning"]'),
        null,
        'Warning should clear after selecting a verified DMS 2015 zone',
      );
      assert.strictEqual(previewRequests.length, 1, 'Preview should run after manual zoning override');
      assert.strictEqual(previewRequests[0].zoningCode, 'GR4');
      assert.strictEqual(findButtonByText(env.container, 'Download 3D Massing DXF').disabled, false);

      await act(async () => {
        root.unmount();
      });
    } finally {
      env.cleanup();
    }
  });

  it('toggles Lo19 axis orientation only in Lo19 mode and forwards it to preview and massing payloads', async () => {
    const env = setupJsdom();
    const previewRequests: Array<Record<string, unknown>> = [];
    const massingRequests: Array<Record<string, unknown>> = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:mock-dxf';
    URL.revokeObjectURL = () => {};

    const origCurrentUserDescriptor = firebaseAuth
      ? Object.getOwnPropertyDescriptor(firebaseAuth, 'currentUser')
      : undefined;
    if (firebaseAuth) {
      Object.defineProperty(firebaseAuth, 'currentUser', {
        value: { email: 'architect@example.com', getIdToken: async () => 'mock-id-token' },
        configurable: true,
      });
    }

    (globalThis as Record<string, unknown>).fetch = async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/cad/dxf/preview')) {
        previewRequests.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return {
          ok: true,
          status: 200,
          json: async () => MOCK_PREVIEW_RESPONSE,
        } as unknown as Response;
      }
      if (url.includes('/api/cad/dxf/massing')) {
        massingRequests.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return {
          ok: true,
          status: 200,
          text: async () => '0\r\nSECTION\r\n2\r\nHEADER\r\n0\r\nEOF\r\n',
        } as unknown as Response;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    try {
      const root = createRoot(env.container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/cad-preview'] },
            React.createElement(CadPreviewPage),
          ),
        );
      });

      assert.strictEqual(
        env.container.querySelector('[data-testid="cad-preview-lo19-orientation"]'),
        null,
        'Lo19 orientation toggle must be hidden in local_metric mode',
      );
      assert.strictEqual(previewRequests.at(-1)?.lo19AxisOrientation, 'south_oriented');

      // Switch to Lo19 mode
      await act(async () => {
        findButtonByText(env.container, 'Lo19').click();
      });

      const toggleGroup = env.container.querySelector(
        '[data-testid="cad-preview-lo19-orientation"]',
      );
      assert.ok(toggleGroup, 'Lo19 orientation toggle must appear in georeferenced_lo19 mode');

      // Switch to CAD North-Up (-Y/-X)
      await act(async () => {
        findButtonByText(env.container, 'CAD North-Up (-Y/-X)').click();
      });

      assert.strictEqual(previewRequests.at(-1)?.coordinateMode, 'georeferenced_lo19');
      assert.strictEqual(previewRequests.at(-1)?.lo19AxisOrientation, 'cad_right_handed');

      // Trigger 3D Massing DXF export
      if (firebaseAuth) {
        await act(async () => {
          findButtonByText(env.container, 'Download 3D Massing DXF').click();
        });
        assert.strictEqual(massingRequests.length, 1);
        assert.strictEqual(massingRequests[0].coordinateMode, 'georeferenced_lo19');
        assert.strictEqual(massingRequests[0].lo19AxisOrientation, 'cad_right_handed');
      }

      await act(async () => {
        root.unmount();
      });
    } finally {
      if (firebaseAuth) {
        if (origCurrentUserDescriptor) {
          Object.defineProperty(firebaseAuth, 'currentUser', origCurrentUserDescriptor);
        } else {
          delete (firebaseAuth as unknown as Record<string, unknown>).currentUser;
        }
      }
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      env.cleanup();
    }
  });
});
