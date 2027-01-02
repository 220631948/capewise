/**
 * ============================================================
 * FILE: src/pages/__tests__/GridCapacityScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR and JSDOM unit tests for GridCapacityScreenerPage (/grid-capacity),
 *   GridCapacityPublicPreviewCard, GridCapacitySection guest fallback, and
 *   gridCapacityScreenerUrl query-param sync utilities.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { GridCapacityScreenerPage } from '@/pages/GridCapacityScreenerPage';
import {
  PUBLIC_PARCEL_STORAGE_KEY,
  PublicParcelProvider,
  usePublicParcel,
  type PublicParcelState,
} from '@/contexts/PublicParcelContext';
import { GridCapacityPublicPreviewCard } from '@/components/infrastructure/GridCapacityPublicPreviewCard';
import { GridCapacitySection } from '@/components/infrastructure/GridCapacitySection';
import {
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_MAPPED_SUPPLY_NOTE,
  GRID_UNMAPPED_SUPPLY_NOTE,
} from '@/services/infrastructure/gridCapacityService';
import type { PublicGridCapacityPreview } from '@/types/gridCapacity';
import type { ErfRecord } from '@/types/spatial';
import {
  buildGridCapacityScreenerPath,
  parseGridScreenerCoords,
} from '@/utils/gridCapacityScreenerUrl';

const SAMPLE_PREVIEW: PublicGridCapacityPreview = {
  energizabilityTier: 'ENERGIZABLE',
  evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY',
  coordinates: [18.4241, -33.9249],
  parcelSg26: 'C0160007000204880000000000',
  primaryMainSubstation: 'Roggebaai Main',
  voltageBandLabel: '132/11 kV',
  supplyAreaNote: GRID_MAPPED_SUPPLY_NOTE,
  statutoryNotice: GRID_CAPACITY_STATUTORY_NOTICE,
  provenance: {
    dataset: 'Electricity Transmission & Distribution Capacity',
    datasetId: 'DATA-032',
    attribution: 'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
    licence: 'City of Cape Town Open Data Terms of Use',
    retrievedAt: '2026-12-30T10:00:00.000Z',
    sourcesQueried: ['ODP_SPLIT_12/FeatureServer/36', 'ODP_SPLIT_12/FeatureServer/37'],
  },
  telemetryLocked: true,
};

function assertNoClearanceBadge(html: string): void {
  assert.doesNotMatch(html, />\s*(?:clear|cleared|guaranteed|approved\s+connection)\s*</i);
}

describe('gridCapacityScreenerUrl utilities', () => {
  it('parses valid coordinates, rejects [0, 0] and out-of-range values, and builds canonical paths', () => {
    assert.deepEqual(parseGridScreenerCoords('18.4241', '-33.9249'), [18.4241, -33.9249]);
    assert.equal(parseGridScreenerCoords('0', '0'), null);
    assert.equal(parseGridScreenerCoords('200', '-33.9'), null);
    assert.equal(parseGridScreenerCoords(null, '-33.9'), null);

    const path = buildGridCapacityScreenerPath({
      lng: 18.4241,
      lat: -33.9249,
      erf: '20488',
      suburb: 'MAITLAND',
    });
    assert.equal(path, '/grid-capacity?lng=18.42410&lat=-33.92490&erf=20488&suburb=MAITLAND');
    assert.equal(buildGridCapacityScreenerPath({}), '/grid-capacity');
  });
});

describe('GridCapacityPublicPreviewCard SSR', () => {
  it('renders ENERGIZABLE badge, substation name, locked telemetry cards, DATA-032 attribution, and statutory notice', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(GridCapacityPublicPreviewCard, {
          preview: SAMPLE_PREVIEW,
          erfNumber: '20488',
          suburb: 'MAITLAND',
        }),
      ),
    );

    assert.ok(html.includes('ENERGIZABLE'));
    assert.ok(html.includes('Roggebaai Main'));
    assert.ok(html.includes('132/11 kV'));
    assert.ok(html.includes('Installed &amp; Firm MVA'));
    assert.ok(html.includes('3-Phase Fault Currents'));
    assert.ok(html.includes('Competing Development Pipeline'));
    assert.ok(html.includes('DATA-032'));
    assert.ok(html.includes('City of Cape Town Open Data Portal (Energy &amp; Climate Change Directorate)'));
    assert.ok(html.includes('indicative municipal planning snapshot only'));
    assertNoClearanceBadge(html);
  });

  it('renders ESKOM_OR_UNMAPPED with GRID_UNMAPPED_SUPPLY_NOTE', () => {
    const unmapped: PublicGridCapacityPreview = {
      ...SAMPLE_PREVIEW,
      energizabilityTier: 'ESKOM_OR_UNMAPPED',
      evidenceTier: 'NO_MAPPED_CAPACITY_ZONE',
      primaryMainSubstation: null,
      voltageBandLabel: null,
      supplyAreaNote: GRID_UNMAPPED_SUPPLY_NOTE,
    };
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(GridCapacityPublicPreviewCard, { preview: unmapped }),
      ),
    );

    assert.ok(html.includes('ESKOM_OR_UNMAPPED'));
    assert.ok(html.includes('Eskom direct-supply area'));
    assertNoClearanceBadge(html);
  });
});

describe('GridCapacityScreenerPage SSR & JSDOM guest flow', () => {
  it('renders /grid-capacity cleanly via SSR while signed out', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/grid-capacity'] },
        React.createElement(GridCapacityScreenerPage),
      ),
    );

    assert.ok(html.includes('Cape Town Electrical Grid Capacity Screener'));
    assert.ok(html.includes('DATA-032'));
    assert.ok(html.includes('City of Cape Town Open Data Portal'));
    assert.ok(html.includes('Eskom direct-supply area'));
    assert.ok(html.includes('Order R450 Feasibility Dossier'));
  });

  it('jsdom: fetches public preview, syncs query params, displays locked telemetry, and opens R450 checkout when erf is entered', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/grid-capacity',
    });

    const prevGlobals = {
      window: globalThis.window,
      document: globalThis.document,
      EventTarget: globalThis.EventTarget,
      CustomEvent: globalThis.CustomEvent,
      NodeFilter: globalThis.NodeFilter,
      DocumentFragment: globalThis.DocumentFragment,
      SVGElement: globalThis.SVGElement,
      getComputedStyle: globalThis.getComputedStyle,
      MutationObserver: globalThis.MutationObserver,
      ResizeObserver: globalThis.ResizeObserver,
      FormData: globalThis.FormData,
      requestAnimationFrame: globalThis.requestAnimationFrame,
      cancelAnimationFrame: globalThis.cancelAnimationFrame,
      IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
    };

    Object.assign(globalThis, {
      window: dom.window,
      document: dom.window.document,
      EventTarget: dom.window.EventTarget,
      CustomEvent: dom.window.CustomEvent,
      NodeFilter: dom.window.NodeFilter,
      DocumentFragment: dom.window.DocumentFragment,
      SVGElement: dom.window.SVGElement,
      getComputedStyle: dom.window.getComputedStyle,
      MutationObserver: dom.window.MutationObserver,
      FormData: dom.window.FormData,
      ResizeObserver: class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0),
      cancelAnimationFrame: (id: number) => clearTimeout(id),
      IS_REACT_ACT_ENVIRONMENT: true,
    });

    let lastSearch = '';
    const LocationProbe: React.FC = () => {
      const loc = useLocation();
      lastSearch = loc.search;
      return null;
    };

    const mockFetch = (async () =>
      new Response(JSON.stringify({ data: SAMPLE_PREVIEW }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/grid-capacity'] },
            React.createElement(LocationProbe),
            React.createElement(GridCapacityScreenerPage, {
              clientDeps: { fetchImpl: mockFetch },
            }),
          ),
        );
      });

      const erfEl = container.querySelector('#grid-erf-input') as HTMLInputElement;
      const suburbEl = container.querySelector('#grid-suburb-input') as HTMLInputElement;
      assert.ok(erfEl, 'Erf input must render');
      assert.ok(suburbEl, 'Suburb input must render');

      const setNativeValue = (el: HTMLInputElement, value: string) => {
        const setter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value',
        )?.set;
        setter?.call(el, value);
        el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      };

      await act(async () => {
        setNativeValue(erfEl, '20488');
        setNativeValue(suburbEl, 'MAITLAND');
      });

      const form = container.querySelector('form') as HTMLFormElement;
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
      // Wait for async fetch resolution
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.ok(lastSearch.includes('lng=18.42410'), `URL should sync lng, got: ${lastSearch}`);
      assert.ok(lastSearch.includes('lat=-33.92490'), `URL should sync lat, got: ${lastSearch}`);
      assert.ok(lastSearch.includes('erf=20488'), `URL should sync erf, got: ${lastSearch}`);
      assert.ok(container.textContent?.includes('Roggebaai Main'));
      assert.ok(container.textContent?.includes('Full Engineering Telemetry Locked'));

      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const dossierBtn = buttons.find((b) =>
        (b.textContent || '').includes('Order R450 Feasibility Dossier'),
      );
      assert.ok(dossierBtn, 'R450 Feasibility Dossier CTA button must render');
      assert.equal(dossierBtn.disabled, false, 'CTA button must be enabled once Erf is entered');
    } finally {
      await act(async () => {
        root.unmount();
      });
      Object.assign(globalThis, prevGlobals);
      dom.window.close();
    }
  });

  it('jsdom: hydrates from PublicParcelContext, syncs submit to context, and clears via Clear parcel', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/grid-capacity',
    });

    const prevGlobals = {
      window: globalThis.window,
      document: globalThis.document,
      EventTarget: globalThis.EventTarget,
      CustomEvent: globalThis.CustomEvent,
      NodeFilter: globalThis.NodeFilter,
      DocumentFragment: globalThis.DocumentFragment,
      SVGElement: globalThis.SVGElement,
      getComputedStyle: globalThis.getComputedStyle,
      MutationObserver: globalThis.MutationObserver,
      ResizeObserver: globalThis.ResizeObserver,
      FormData: globalThis.FormData,
      requestAnimationFrame: globalThis.requestAnimationFrame,
      cancelAnimationFrame: globalThis.cancelAnimationFrame,
      IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
    };

    Object.assign(globalThis, {
      window: dom.window,
      document: dom.window.document,
      EventTarget: dom.window.EventTarget,
      CustomEvent: dom.window.CustomEvent,
      NodeFilter: dom.window.NodeFilter,
      DocumentFragment: dom.window.DocumentFragment,
      SVGElement: dom.window.SVGElement,
      getComputedStyle: dom.window.getComputedStyle,
      MutationObserver: dom.window.MutationObserver,
      FormData: dom.window.FormData,
      ResizeObserver: class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0),
      cancelAnimationFrame: (id: number) => clearTimeout(id),
      IS_REACT_ACT_ENVIRONMENT: true,
    });

    const mockFetch = (async () =>
      new Response(JSON.stringify({ data: SAMPLE_PREVIEW }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;

    dom.window.sessionStorage.setItem(
      PUBLIC_PARCEL_STORAGE_KEY,
      JSON.stringify({ erf: '20488', suburb: 'MAITLAND' }),
    );

    let latestParcel: Partial<PublicParcelState> = {};
    const ParcelProbe: React.FC = () => {
      const ctx = usePublicParcel();
      latestParcel = ctx.parcel;
      return null;
    };

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/grid-capacity'] },
            React.createElement(
              PublicParcelProvider,
              null,
              React.createElement(ParcelProbe),
              React.createElement(GridCapacityScreenerPage, {
                clientDeps: { fetchImpl: mockFetch },
              }),
            ),
          ),
        );
      });

      const erfEl = container.querySelector('#grid-erf-input') as HTMLInputElement;
      assert.equal(erfEl.value, '20488', 'Expected initial erf hydrated from PublicParcelContext');

      const form = container.querySelector('form') as HTMLFormElement;
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.equal(latestParcel.erf, '20488');
      assert.equal(latestParcel.suburb, 'MAITLAND');
      assert.equal(latestParcel.sg26, SAMPLE_PREVIEW.parcelSg26);

      const clearBtn = Array.from(
        container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.trim() === 'Clear parcel');
      assert.ok(clearBtn, 'Expected Clear parcel button');

      await act(async () => {
        clearBtn.click();
      });

      assert.equal(latestParcel.erf, null, 'Expected Clear parcel to clear PublicParcelContext');
      assert.equal(erfEl.value, '');
    } finally {
      await act(async () => {
        root.unmount();
      });
      Object.assign(globalThis, prevGlobals);
      dom.window.close();
    }
  });
});

describe('GridCapacitySection guest fallback', () => {
  it('falls back from 401 on private route to bounded public preview card with /grid-capacity & sign-in CTAs', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    const seenUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.startsWith('/api/infrastructure/grid-capacity')) {
        return new Response(JSON.stringify({ code: 'UNAUTHENTICATED' }), { status: 401 });
      }
      return new Response(JSON.stringify({ data: SAMPLE_PREVIEW }), { status: 200 });
    }) as unknown as typeof fetch;

    const fakeFeature = {
      id: 'C0160007000204880000000000',
      erfNumber: '20488',
      suburb: 'MAITLAND',
      center: [18.4241, -33.9249],
      properties: { erfNumber: '20488', suburb: 'MAITLAND' },
    } as unknown as ErfRecord;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(GridCapacitySection, {
              feature: fakeFeature,
              clientDeps: {
                fetchImpl: mockFetch,
                getToken: async () => null,
              },
            }),
          ),
        );
      });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.ok(
        seenUrls.some((u) => u.startsWith('/api/infrastructure/grid-capacity')),
        'Must attempt authenticated grid capacity endpoint first',
      );
      assert.ok(
        seenUrls.some((u) => u.startsWith('/api/public/infrastructure/grid-capacity')),
        'Must fall back to public bounded preview endpoint on 401',
      );
      assert.ok(container.textContent?.includes('Roggebaai Main'));
      assert.ok(container.textContent?.includes('Sign In'));
      assert.ok(container.textContent?.includes('Open Grid Screener'));
      assert.ok(container.textContent?.includes('Order R450 Feasibility Dossier'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
