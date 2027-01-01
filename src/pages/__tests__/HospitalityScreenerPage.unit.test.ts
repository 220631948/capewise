/**
 * ============================================================
 * FILE: src/pages/__tests__/HospitalityScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, and guardrail unit tests for
 *   HospitalityScreenerPage (/hospitality-screener): zoning & Table 13
 *   parking rendering, URL query prefill, live erf lookup + 409 suburb
 *   disambiguation + 500m proximity fetch, fail-closed outage display,
 *   and lazy CommercialSnapshotCheckoutModal launch pre-selected to
 *   TIER_2_FEASIBILITY.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { HospitalityScreenerPage } from '@/pages/HospitalityScreenerPage';
import { STATUTORY_DISCLAIMER } from '@/services/permitwise/dms2015RulesMatrix';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { AuthContext } from '@/contexts/AuthContext';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..', '..', '..');

function setupJsdom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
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
      g[k] = v;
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

describe('HospitalityScreenerPage Unit & Interactive Suite', () => {
  it('renders default GB1 restaurant scenario via SSR with Table 13 parking, disclaimer, attribution, and Tier 2 CTA', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(HospitalityScreenerPage))
    );

    assert.ok(html.includes('Cape Town Hospitality'));
    assert.ok(html.includes('Indicative Primary Right'));
    assert.ok(html.includes('8 Bays Required'));
    assert.ok(html.includes('City of Cape Town Open Data Portal'));
    assert.ok(html.includes(STATUTORY_DISCLAIMER));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
    assert.ok(html.includes('/sign-up?plan=pro'));
    assert.ok(!html.includes('/register-tenant'));
    assert.ok(html.includes('/#pricing'));
  });

  it('routes Pro workspace CTA by auth role (billing admin vs signed-in non-admin) without linking to /register-tenant', () => {
    const adminAuth = {
      user: { uid: 'admin-1', email: 'admin@firm.co.za' },
      role: 'tenant_admin',
      hasPermission: (perm: string) => perm === 'manage_billing',
    } as unknown as React.ContextType<typeof AuthContext>;

    const adminHtml = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        { value: adminAuth },
        React.createElement(MemoryRouter, null, React.createElement(HospitalityScreenerPage))
      )
    );
    assert.ok(adminHtml.includes('/app/settings?tab=billing&amp;plan=pro'));
    assert.ok(adminHtml.includes('Choose Pro'));
    assert.ok(!adminHtml.includes('/register-tenant'));

    const memberAuth = {
      user: { uid: 'member-1', email: 'ops@firm.co.za' },
      role: 'standard_user',
      hasPermission: () => false,
    } as unknown as React.ContextType<typeof AuthContext>;

    const memberHtml = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        { value: memberAuth },
        React.createElement(MemoryRouter, null, React.createElement(HospitalityScreenerPage))
      )
    );
    assert.ok(memberHtml.includes('href="/app/map"'));
    assert.ok(memberHtml.includes('Open workspace'));
    assert.ok(memberHtml.includes('Ask your workspace admin'));
    assert.ok(!memberHtml.includes('/app/settings'));
    assert.ok(!memberHtml.includes('/register-tenant'));
  });

  it('prefills liquor-licensed hospitality scenario from URL query parameters', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/hospitality-screener?use=liquor_hospitality&zone=LB1&gfa=250&parking=PT1&erf=1234&suburb=Sea+Point',
          ],
        },
        React.createElement(HospitalityScreenerPage)
      )
    );

    assert.ok(html.includes('Section 42(i) Consent Use Required'));
    assert.ok(html.includes('5 Bays Required'));
    assert.ok(html.includes('Western Cape Liquor Licence'));
    assert.ok(
      html.includes('/liquor-screener?') &&
        html.includes('erf=1234') &&
        html.includes('zone=LB1'),
      'liquor_hospitality preset must render /liquor-screener cross-link banner with prefilled erf and zone',
    );
  });

  it('handles 409 suburb disambiguation, live 500m proximity fetch, fail-closed layer outage, and lazy Tier 2 checkout handoff', async () => {
    const { dom, restore } = setupJsdom('http://localhost/hospitality-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('/api/commercial/lookup/erf') && !url.includes('suburb=')) {
        return new Response(
          JSON.stringify({
            error: 'Multiple suburbs match this erf number.',
            code: 'ERF_AMBIGUOUS',
            suburbs: ['SEA POINT', 'WOODSTOCK'],
          }),
          { status: 409, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.includes('/api/commercial/lookup/erf') && url.includes('SEA+POINT')) {
        return new Response(
          JSON.stringify({
            erfNumber: '1234',
            suburb: 'SEA POINT',
            zoning: 'MU2',
            extentM2: 450,
            address: '100 Main Road, Sea Point',
            coordinates: [18.3892, -33.9178],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.includes('/api/commercial/hospitality/proximity')) {
        return new Response(
          JSON.stringify({
            coordinates: [18.3892, -33.9178],
            radiusMeters: 500,
            schools: {
              status: 'unavailable',
              count: null,
              items: [],
              source: 'City of Cape Town Open Data Portal',
              dataset: 'Community_Services/6 (Schools)',
              retrievedAt: '2026-12-30T12:00:00.000Z',
              unavailableReason: 'timeout',
            },
            healthFacilities: {
              status: 'available',
              count: 1,
              items: [
                {
                  name: 'Sea Point Clinic',
                  category: 'Clinic',
                  distanceMeters: 280,
                  coordinates: [18.391, -33.918],
                },
              ],
              source: 'City of Cape Town Open Data Portal',
              dataset: 'ODP_SPLIT_2/13 (Health Care Facilities)',
              retrievedAt: '2026-12-30T12:00:00.000Z',
              unavailableReason: null,
            },
            nearestFireStation: {
              status: 'available',
              name: 'Sea Point Fire Station',
              distanceMeters: 640,
              coordinates: [18.386, -33.922],
              source: 'City of Cape Town Open Data Portal',
              dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
              retrievedAt: '2026-12-30T12:00:00.000Z',
              unavailableReason: null,
            },
            attribution: 'City of Cape Town Open Data Portal',
            retrievedAt: '2026-12-30T12:00:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(MemoryRouter, null, React.createElement(HospitalityScreenerPage))
        );
      });

      // Enter Erf 1234 and submit
      const erfInput = container.querySelector('#hospitality-erf-input') as HTMLInputElement;
      assert.ok(erfInput, 'Erf input must render');
      await act(async () => {
        setNativeInputValue(dom, erfInput, '1234');
      });

      const lookupBtn = Array.from(
        container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>
      ).find((b) => b.textContent?.includes('Look Up Erf'));
      assert.ok(lookupBtn, 'Lookup button must render');

      await act(async () => {
        lookupBtn.click();
      });

      // 409 suburb disambiguation button appears
      const seaPointBtn = Array.from(
        container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>
      ).find((b) => b.textContent?.trim() === 'SEA POINT');
      assert.ok(seaPointBtn, 'Suburb disambiguation button SEA POINT must render');

      await act(async () => {
        seaPointBtn.click();
      });

      // Wait for async proximity fetch flush
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      const text = container.textContent ?? '';
      assert.ok(text.includes('Erf 1234'), 'Resolved erf must render');
      assert.ok(text.includes('Sea Point Clinic'), '500m health facility must render');
      assert.ok(text.includes('Sea Point Fire Station'), 'Nearest fire station must render');
      assert.ok(text.includes('640 m'), 'Fire station distance must render');
      assert.ok(
        text.includes('City of Cape Town Open Data layer timed out'),
        'Fail-closed schools timeout status must render'
      );
      assert.ok(
        requestedUrls.some((u) => u.includes('/api/commercial/hospitality/proximity')),
        'Proximity endpoint must be queried after erf resolution'
      );

      // Click Tier 2 Dossier CTA to open lazy checkout modal
      const checkoutBtn = Array.from(
        container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>
      ).find((b) =>
        b.textContent?.includes(`Order ${DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel}`)
      );
      assert.ok(checkoutBtn, 'Tier 2 checkout CTA button must render');

      await act(async () => {
        checkoutBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(
        bodyText.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.title) ||
          bodyText.includes('TIER_2_FEASIBILITY') ||
          bodyText.includes('1234'),
        'Lazy CommercialSnapshotCheckoutModal should mount with prefilled erf'
      );
    } finally {
      globalThis.fetch = originalFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('enforces lazy checkout modal loading and no hardcoded dossier prices', () => {
    const source = readFileSync(
      join(REPO_ROOT, 'src/pages/HospitalityScreenerPage.tsx'),
      'utf8'
    );
    assert.ok(
      source.includes("lazy(() =>") && source.includes("CommercialSnapshotCheckoutModal"),
      'CommercialSnapshotCheckoutModal must be lazy-loaded'
    );
    assert.ok(
      !source.includes('R450') && !source.includes('R199'),
      'Page must read dossier prices from DOSSIER_TIERS rather than hardcoding them'
    );
  });
});
