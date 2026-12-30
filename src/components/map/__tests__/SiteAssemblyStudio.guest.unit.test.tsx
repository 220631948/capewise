/**
 * ============================================================
 * FILE: src/components/map/__tests__/SiteAssemblyStudio.guest.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying SiteAssemblyStudio guest consolidation yield preview
 *   on public /app/map:
 *   - 2-parcel guest assembly requests POST /api/permitwise/assembly/consolidation-yield
 *     without a Bearer token and renders headline GFA uplift, indicative disclaimer,
 *     locked callout, and working R450 TIER_2_FEASIBILITY checkout CTA.
 *   - 3-parcel guest assembly handles HTTP 403 GUEST_PARCEL_LIMIT_EXCEEDED and
 *     renders the sign-in / Pro, Team, Enterprise upgrade prompt.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { AssembledParcel } from '@/types/siteAssembly';

const TWO_PARCELS: AssembledParcel[] = [
  {
    id: 'C01600010000100100000',
    erfNumber: '1001',
    suburb: 'Sea Point',
    municipality: 'City of Cape Town',
    areaSqm: 600,
    currentZoning: 'SR1',
    currentValuationZar: 6_500_000,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.385, -33.917],
            [18.386, -33.917],
            [18.386, -33.918],
            [18.385, -33.918],
            [18.385, -33.917],
          ],
        ],
      },
    },
  },
  {
    id: 'C01600010000100200000',
    erfNumber: '1002',
    suburb: 'Sea Point',
    municipality: 'City of Cape Town',
    areaSqm: 600,
    currentZoning: 'SR1',
    currentValuationZar: 6_800_000,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.386, -33.917],
            [18.387, -33.917],
            [18.387, -33.918],
            [18.386, -33.918],
            [18.386, -33.917],
          ],
        ],
      },
    },
  },
];

const THREE_PARCELS: AssembledParcel[] = [
  ...TWO_PARCELS,
  {
    id: 'C01600010000100300000',
    erfNumber: '1003',
    suburb: 'Sea Point',
    municipality: 'City of Cape Town',
    areaSqm: 600,
    currentZoning: 'SR1',
    currentValuationZar: 7_100_000,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.387, -33.917],
            [18.388, -33.917],
            [18.388, -33.918],
            [18.387, -33.918],
            [18.387, -33.917],
          ],
        ],
      },
    },
  },
];

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const savedGlobals: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    Node: g.Node,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    DocumentFragment: g.DocumentFragment,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: g.fetch,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore: () => {
      for (const [key, val] of Object.entries(savedGlobals)) {
        g[key] = val;
      }
      dom.window.close();
    },
  };
}

describe('SiteAssemblyStudio Guest Consolidation Yield Preview', () => {
  it('renders 2-parcel guest headline GFA uplift teaser, indicative disclaimer, and working R450 checkout CTA', async () => {
    const env = setupJsdom();
    const fetchCalls: Array<{ url: string; headers: Record<string, string> }> = [];

    (globalThis as Record<string, unknown>).fetch = async (
      input: RequestInfo | URL,
      init?: RequestInit
    ) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = (init?.headers as Record<string, string>) || {};
      fetchCalls.push({ url, headers });

      return new globalThis.Response(
        JSON.stringify({
          success: true,
          data: {
            ok: true,
            accessTier: 'GUEST_PREVIEW',
            dmsScheduleVersion: 'dms-2015-v1',
            evaluatedAt: '2026-12-29T12:00:00.000Z',
            totalParcels: 2,
            baseline: {
              totalAreaSqm: 1200,
              totalPermissibleGfaSqm: 1200,
              parcels: [],
            },
            consolidated: {
              consolidatedAreaSqm: 1200,
              primaryZoningCode: 'SR1',
              isSplitZoned: false,
              permissibleGfaSqm: 1500,
            },
            lift: {
              gfaLiftSqm: 300,
              gfaLiftPercent: 25,
            },
            rezoningLadder: [],
            lockedFeatures: {
              item22SetbackExpansion: true,
              rezoningLadderCount: 4,
              developmentChargesAdvisory: true,
              perParcelBreakdownCount: 2,
              contiguityAdvisoriesCount: 1,
            },
            indicativeDisclaimer:
              'Indicative statutory consolidation estimate based on CoCT DMS 2015 development rules. Does not include municipal utility tariffs, Development Charge monetary estimates, or formal zoning certificate warranties.',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const { createRoot } = await import('react-dom/client');
    const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
    const container = env.dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(SiteAssemblyStudio, {
            parcels: TWO_PARCELS,
            onRemoveParcel: () => {},
            onClearAssembly: () => {},
          })
        );
        await new Promise((resolve) => setTimeout(resolve, 40));
      });

      assert.equal(fetchCalls.length, 1, 'Expected 1 guest consolidation-yield request');
      assert.equal(fetchCalls[0].url, '/api/permitwise/assembly/consolidation-yield');
      assert.equal(fetchCalls[0].headers.Authorization, undefined, 'Guest request must omit Authorization header');

      const previewCard = container.querySelector('[data-testid="guest-consolidation-preview-card"]');
      assert.ok(previewCard, 'Guest consolidation preview card must render');

      const text = previewCard.textContent || '';
      assert.ok(text.includes('Guest Preview'), 'Must display Guest Preview badge');
      assert.ok(text.includes('+300 m²'), 'Must display headline GFA lift in m²');
      assert.ok(text.includes('+25%'), 'Must display headline GFA lift percentage');
      assert.ok(text.includes('1,500 m²') || text.includes('1500 m²'), 'Must display consolidated GFA');
      assert.ok(text.includes('Indicative Statutory Preview'), 'Must display indicative statutory disclaimer');
      assert.ok(text.includes('Item 22'), 'Must mention locked Item 22 setback expansion');
      assert.ok(text.includes('1,000 m² rezoning ladder'), 'Must mention locked 1,000 m² rezoning ladder');
      assert.ok(text.includes('Pro (R299/mo)'), 'Must link to Pro plan');
      assert.ok(text.includes('Team (R660/mo)'), 'Must link to Team plan');
      assert.ok(text.includes('Enterprise (R1,990/mo)'), 'Must link to Enterprise plan');
      assert.ok(!text.includes('POPIA Certified'), 'Must not include unqualified POPIA warranty badges');

      const checkoutBtn = (Array.from(previewCard.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').includes('Get R450 Feasibility Dossier')
      );
      assert.ok(checkoutBtn, 'Must render Get R450 Feasibility Dossier CTA button');

      await act(async () => {
        checkoutBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      const bodyText = env.dom.window.document.body.textContent || '';
      assert.ok(
        bodyText.includes('R450') && (bodyText.includes('Feasibility') || bodyText.includes('Dossier')),
        'Clicking Get R450 Feasibility Dossier must open the Tier 2 checkout modal'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });

  it('renders 2-parcel guest limit upgrade prompt when API returns 403 GUEST_PARCEL_LIMIT_EXCEEDED for 3+ parcels', async () => {
    const env = setupJsdom();

    (globalThis as Record<string, unknown>).fetch = async () =>
      new globalThis.Response(
        JSON.stringify({
          success: false,
          code: 'GUEST_PARCEL_LIMIT_EXCEEDED',
          error:
            'Guest consolidation preview supports up to 2 parcels. Sign in or upgrade to Pro (R299/mo), Team (R660/mo), or Enterprise (R1,990/mo) to evaluate up to 20 parcels.',
          maxGuestParcels: 2,
          maxAuthenticatedParcels: 20,
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );

    const { createRoot } = await import('react-dom/client');
    const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
    const container = env.dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(SiteAssemblyStudio, {
            parcels: THREE_PARCELS,
            onRemoveParcel: () => {},
            onClearAssembly: () => {},
          })
        );
        await new Promise((resolve) => setTimeout(resolve, 40));
      });

      const limitCard = container.querySelector('[data-testid="guest-parcel-limit-card"]');
      assert.ok(limitCard, 'Guest parcel limit card must render for 3+ parcels');
      const text = limitCard.textContent || '';
      assert.ok(text.includes('2-Parcel Guest Preview Limit'), 'Must display 2-parcel limit headline');
      assert.ok(text.includes('Pro (R299/mo)'), 'Must mention Pro tier');
      assert.ok(text.includes('Team (R660/mo)'), 'Must mention Team tier');
      assert.ok(text.includes('Enterprise (R1,990/mo)'), 'Must mention Enterprise tier');
      assert.ok(text.includes('20 parcels'), 'Must mention 20-parcel authenticated cap');
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });
});
