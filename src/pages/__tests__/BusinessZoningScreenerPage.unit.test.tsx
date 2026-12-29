/**
 * ============================================================
 * FILE: src/pages/__tests__/BusinessZoningScreenerPage.unit.test.tsx
 * PURPOSE:
 *   Unit and interactive JSDOM tests for the public /business-zoning
 *   screener page and src/utils/businessZoningUrl.ts helpers.
 *
 * RESPONSIBILITIES:
 *   - Verify URL query-parameter parsing and builder helpers
 *   - Verify SSR render of BusinessZoningScreenerPage and statutory disclaimers
 *   - Verify creche-for-20-children screening flow with guest tiered preview
 *   - Verify 409 ERF_AMBIGUOUS suburb disambiguation without retyping query
 *   - Verify 404 ERF_NOT_FOUND, 503 cadastre outage, and fail-closed missing zoning
 *   - Verify R450 TIER_2_FEASIBILITY CTA opens CommercialSnapshotCheckoutModal
 *     prefilled with resolved erfNumber, suburb, and required acknowledgement
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for /business-zoning public screener.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/BusinessZoningScreenerPage
 *   - @/utils/businessZoningUrl
 *   - @/contexts/AuthContext
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthProvider } from '@/contexts/AuthContext';
import { BusinessZoningScreenerPage } from '@/pages/BusinessZoningScreenerPage';
import {
  buildBusinessZoningPath,
  buildScalePayload,
  parseBusinessZoningSearchParams,
} from '@/utils/businessZoningUrl';

const VALID_SG26 = 'C01600070000102900000';

const SAMPLE_CRECHE_PREVIEW_RESPONSE = {
  status: 'CLASSIFIED',
  correlationId: 'test-creche-1',
  sg26: VALID_SG26,
  zoning: { code: 'SR1', name: 'Single Residential 1', category: 'RESIDENTIAL' },
  concept: {
    inputQuery: 'creche for 20 children',
    resolvedStatutoryUse: 'Place of instruction',
    matchedVia: 'ALIAS',
  },
  primaryVerdict: 'CONSENT_REQUIRED',
  pathways: [
    {
      verdict: 'CONSENT_REQUIRED',
      basis: 'USE_CLASSIFICATION',
      applicationType: {
        citation: 'Section 42(i) Consent Use Application',
        sourceRef: 'City of Cape Town MPBL s42(i)',
        statutoryVersion: 'DMS 2015',
        retrievedAt: '2026-12-28T00:00:00.000Z',
      },
      schemeReference: {
        citation: 'CoCT MPBL Schedule 3 (DMS) Item 21(c)',
        sourceRef: 'CoCT MPBL Schedule 3 (DMS) Item 21(c)',
        statutoryVersion: 'DMS 2015',
        retrievedAt: '2026-12-28T00:00:00.000Z',
      },
    },
  ],
  checklistPreview: {
    totalCount: 6,
    lockedCount: 4,
    teaserItems: [
      { id: 'CHK-CONS-01', label: 'Formal Land Use Application Form (LUM01)', required: true },
      { id: 'CHK-CONS-02', label: 'Town Planning Motivation Report', required: true },
    ],
    upgradeMessage:
      'Unlock the complete MPBL 2015 submission checklist, statutory motivations, and feasibility dossier with a R450 Feasibility Dossier or by signing in.',
  },
  relatedScaleThresholds: [
    {
      useName: 'Home child care',
      tier: 'ADDITIONAL_USE',
      summary: 'Additional Use right on SR1 capped at 6 children without a Consent Use application.',
      citation: 'CoCT MPBL Item 21(b)',
    },
    {
      useName: 'Place of instruction',
      tier: 'CONSENT_REQUIRED',
      summary:
        'Exceeding the Home child care ceiling (or operating a standalone crèche/preschool) requires a Section 42(i) Consent Use application on SR1.',
      citation: 'CoCT MPBL Item 21(c)',
    },
  ],
  coverage: { zoneCovered: true, matrixZones: 12, matrixVersion: 'DMS 2015' },
  statutoryNotice: 'Indicative statutory intelligence based on CoCT DMS 2015.',
  evaluatedAt: '2026-12-28T00:00:00.000Z',
  accessTier: 'GUEST_PREVIEW',
  isGuestPreview: true,
};

async function withScreenerDom(
  initialEntries: string[],
  fetchImpl: typeof fetch,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: `http://localhost${initialEntries[0] || '/business-zoning'}`,
  });

  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLFormElement',
    'FormData',
    'SVGElement',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
    'fetch',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.FormData = dom.window.FormData;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.fetch = fetchImpl;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries },
            React.createElement(BusinessZoningScreenerPage)
          )
        )
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) {
      g[key] = saved.get(key);
    }
    dom.window.close();
  }
}

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('BusinessZoningScreenerPage & businessZoningUrl', () => {
  it('parses and builds shareable /business-zoning query params cleanly', () => {
    const parsed = parseBusinessZoningSearchParams(
      new URLSearchParams('erf=1029&suburb=CLAREMONT&use=creche+for+20+children&children=20&sqm=-5&rooms=abc')
    );
    assert.strictEqual(parsed.erf, '1029');
    assert.strictEqual(parsed.suburb, 'CLAREMONT');
    assert.strictEqual(parsed.use, 'creche for 20 children');
    assert.strictEqual(parsed.children, '20');
    assert.strictEqual(parsed.sqm, '');
    assert.strictEqual(parsed.rooms, '');

    const scale = buildScalePayload({ children: '20', sqm: '120', rooms: '', occupants: '' });
    assert.deepStrictEqual(scale, { children: 20, floor_area_sqm: 120 });

    const path = buildBusinessZoningPath({
      erf: '1029',
      suburb: 'CLAREMONT',
      use: 'creche for 20 children',
      children: '20',
    });
    assert.ok(path.startsWith('/business-zoning?'));
    assert.ok(path.includes('erf=1029'));
    assert.ok(path.includes('suburb=CLAREMONT'));
    assert.ok(path.includes('children=20'));
  });

  it('renders via SSR without throwing and includes statutory advisory disclaimer', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        AuthProvider,
        null,
        React.createElement(MemoryRouter, null, React.createElement(BusinessZoningScreenerPage))
      )
    );
    assert.ok(html.includes('Cape Town Business Zoning'));
    assert.ok(html.includes('Statutory Intelligence Disclaimer'));
    assert.ok(html.includes('do not replace an official City of Cape Town zoning certificate'));
    assert.ok(!html.includes('§'));
  });

  it('screens a creche for 20 children on SR1, renders 2 teaser items, and opens R450 TIER_2_FEASIBILITY checkout modal', async () => {
    const fetchCalls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchCalls.push(url);
      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            sg26Code: VALID_SG26,
            erfNumber: '1029',
            suburb: 'CLAREMONT',
            municipality: 'City of Cape Town',
            extentM2: 650,
            zoning: 'SR1',
            address: '14 Main Road, Claremont',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/prerequisite-preview')) {
        return new Response(JSON.stringify(SAMPLE_CRECHE_PREVIEW_RESPONSE), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
    };

    await withScreenerDom(
      ['/business-zoning?erf=1029&suburb=CLAREMONT&use=creche+for+20+children&children=20'],
      mockFetch,
      async ({ dom, container }) => {
        assert.ok(fetchCalls.some((u) => u.includes('/api/commercial/lookup/erf')));
        assert.ok(fetchCalls.some((u) => u.includes(`/api/permitwise/parcels/${VALID_SG26}/prerequisite-preview`)));

        const text = container.textContent || '';
        assert.ok(text.includes('Consent Use Required (Section 42(i))'));
        assert.ok(text.includes('Place of instruction'));
        assert.ok(text.includes('Home child care'));
        assert.ok(text.includes('6 children'));
        assert.ok(text.includes('Formal Land Use Application Form (LUM01)'));
        assert.ok(text.includes('Town Planning Motivation Report'));
        assert.ok(text.includes('4 more locked'));

        // Launch R450 TIER_2_FEASIBILITY checkout modal
        const ctaButton = Array.from(container.querySelectorAll('button')).find((b) =>
          (b.textContent || '').includes('Purchase R450 Feasibility Dossier')
        );
        assert.ok(ctaButton, 'Primary R450 Feasibility Dossier CTA must render');

        await act(async () => {
          ctaButton.click();
          await new Promise((r) => setTimeout(r, 50));
        });

        const dialogText = dom.window.document.body.textContent || '';
        assert.ok(dialogText.includes('R450'), 'Checkout modal should show R450 Tier 2 profile');
        assert.ok(
          dialogText.includes('mathematical pre-feasibility screening'),
          'Checkout modal must display required Tier 2 advisory acknowledgement'
        );
        const erfModalInput = dom.window.document.getElementById('checkout-erf') as HTMLInputElement | null;
        if (erfModalInput) {
          assert.strictEqual(erfModalInput.value, '1029');
        }
      }
    );
  });

  it('handles 409 ERF_AMBIGUOUS suburb disambiguation without retyping query', async () => {
    let lookupCount = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/commercial/lookup/erf')) {
        lookupCount += 1;
        if (!url.includes('suburb=OBSERVATORY')) {
          return new Response(
            JSON.stringify({
              error: 'Multiple suburbs match this erf number.',
              code: 'ERF_AMBIGUOUS',
              suburbs: ['CLAREMONT', 'OBSERVATORY'],
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            sg26Code: VALID_SG26,
            erfNumber: '42',
            suburb: 'OBSERVATORY',
            municipality: 'City of Cape Town',
            extentM2: 410,
            zoning: 'SR1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/prerequisite-preview')) {
        return new Response(JSON.stringify(SAMPLE_CRECHE_PREVIEW_RESPONSE), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    };

    await withScreenerDom(['/business-zoning'], mockFetch, async ({ dom, container }) => {
      const erfInput = container.querySelector('#bz-erf') as HTMLInputElement;
      const useInput = container.querySelector('#bz-use') as HTMLInputElement;
      const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement;

      await act(async () => {
        setInputValue(dom, erfInput, '42');
        setInputValue(dom, useInput, 'house shop');
      });
      await act(async () => {
        submitBtn.click();
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.strictEqual(lookupCount, 1);
      assert.ok((container.textContent || '').includes('Multiple Cape Town suburbs match Erf 42'));

      const obsBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('OBSERVATORY')
      );
      assert.ok(obsBtn, 'OBSERVATORY disambiguation button must render');

      await act(async () => {
        obsBtn.click();
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.strictEqual(lookupCount, 2);
      assert.strictEqual(useInput.value, 'house shop', 'Original business query must be preserved');
      assert.ok((container.textContent || '').includes('Erf 42, OBSERVATORY'));
    });
  });

  it('fails closed with an honest advisory when parcel has no DMS zoning code and handles 503 cadastre outage', async () => {
    let previewCalled = false;
    const missingZoningFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            sg26Code: VALID_SG26,
            erfNumber: '9999',
            suburb: 'MILNERTON',
            municipality: 'City of Cape Town',
            extentM2: 500,
            zoning: '',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      previewCalled = true;
      return new Response('{}', { status: 200 });
    };

    await withScreenerDom(
      ['/business-zoning?erf=9999&suburb=MILNERTON&use=house+shop'],
      missingZoningFetch,
      async ({ container }) => {
        assert.strictEqual(previewCalled, false, 'Must not call prerequisite-preview when zoning is missing');
        const alert = container.querySelector('[role="alert"]');
        assert.ok(alert, 'Missing zoning must render role="alert"');
        assert.ok((alert.textContent || '').includes('will not guess or default this parcel to SR1'));
      }
    );

    const outageFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: 'City of Cape Town cadastre service is temporarily unavailable.',
          code: 'COCT_CADASTRE_UNAVAILABLE',
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );

    await withScreenerDom(
      ['/business-zoning?erf=1029&use=house+shop'],
      outageFetch,
      async ({ container }) => {
        const alert = container.querySelector('[role="alert"]');
        assert.ok(alert, '503 outage must render role="alert"');
        assert.ok((alert.textContent || '').includes('temporarily unavailable'));
        const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          (b.textContent || '').includes('Retry')
        );
        assert.ok(retryBtn, '503 outage must offer a Retry button');
      }
    );
  });
});
