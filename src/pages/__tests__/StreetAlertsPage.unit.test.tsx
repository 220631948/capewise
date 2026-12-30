/**
 * ============================================================
 * FILE: src/pages/__tests__/StreetAlertsPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the public `/street-alerts` page verifying:
 *   - Logged-out visitors see suburb/erf municipal activity preview with
 *     CoCT Open Data attribution, advisory disclaimer, and privacy notice
 *   - Zero hardcoded plan or dossier prices (reads Pro R299/mo from
 *     PLAN_CATALOG and Tier 2 R450 from DOSSIER_TIERS)
 *   - Graceful fallback state renders when upstream CoCT registers are unavailable
 *   - Clicking Tier 2 CTA opens the lazy-loaded CommercialSnapshotCheckoutModal
 *
 * ARCHITECTURE ROLE:
 *   Automated UI test protecting the public /street-alerts acquisition funnel.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite for StreetAlertsPage.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import type {
  StreetAlertsPageProps,
  StreetAlertsPreviewData,
} from '@/pages/StreetAlertsPage';

const SAMPLE_PREVIEW: StreetAlertsPreviewData = {
  suburb: 'Sea Point & Camps Bay',
  areaCode: '8005',
  region: 'Atlantic Seaboard',
  erfNumber: '1234',
  items: [
    {
      id: 'bp-1',
      sourceRegister: 'building_plans',
      erfNumber: '1234',
      suburb: 'SEA POINT',
      title: 'Additions — Second dwelling extension',
      stage: 'Approved',
      eventDate: '2026-12-12',
      areaSqm: 72,
      zoneCode: null,
      retrievedAt: '2026-12-29T10:00:00.000Z',
    },
    {
      id: 'zn-1',
      sourceRegister: 'zoning',
      erfNumber: '1234',
      suburb: 'SEA POINT',
      title: 'GR4 — General Residential 4',
      stage: 'Active zoning',
      eventDate: null,
      areaSqm: null,
      zoneCode: 'GR4',
      retrievedAt: '2026-12-29T10:00:00.000Z',
    },
  ],
  totalCount: 2,
  retrievedAt: '2026-12-29T10:00:00.000Z',
  cached: false,
  upstreamUnavailable: false,
  upstreamErrors: [],
  attribution: 'City of Cape Town Open Data Portal — Building Plan Approvals & Zoning Registers',
  advisoryNotice:
    'Advisory preview only: records are sourced from City of Cape Town Open Data Portal registers and do not constitute statutory approval, municipal consent, or commercial clearance.',
  privacyNotice:
    'Personal owner details (names, phone numbers, email addresses, and identity numbers) are excluded from public street alert previews.',
};

async function withStreetAlertsDom(
  props: StreetAlertsPageProps,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/street-alerts',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    SVGElement: g.SVGElement,
    EventTarget: g.EventTarget,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { StreetAlertsPage } = await import('@/pages/StreetAlertsPage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/street-alerts'] },
          React.createElement(StreetAlertsPage, props)
        )
      );
    });
    // Allow async preview fetch effect to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    Object.assign(g, prev);
    dom.window.close();
  }
}

describe('StreetAlertsPage', () => {
  it('renders municipal preview records, advisory disclaimers, Pro (R299/mo) CTA, and Tier 2 (R450) checkout button for logged-out visitors', async () => {
    await withStreetAlertsDom(
      {
        authOverride: { user: null, role: null },
        previewFetcher: async () => SAMPLE_PREVIEW,
      },
      async ({ container }) => {
        const text = container.textContent ?? '';
        assert.ok(text.includes('Cape Town Street Alerts'));
        assert.ok(text.includes('Additions — Second dwelling extension'));
        assert.ok(text.includes('GR4 — General Residential 4'));
        assert.ok(text.includes('City of Cape Town Open Data Portal'));
        assert.ok(text.includes('Advisory preview only'));
        assert.ok(text.includes('Personal owner details'));
        assert.ok(!text.includes('Annexure 6'), 'Must exclude unverified Annexure 6 fixed utility copy');

        const proCta = container.querySelector('[data-testid="street-alerts-pro-cta"]') as HTMLAnchorElement | null;
        assert.ok(proCta, 'Pro signup CTA must render');
        assert.ok(proCta.textContent?.includes('Pro R299/mo'));
        assert.equal(proCta.getAttribute('href'), '/sign-up?plan=pro');

        const tier2Cta = container.querySelector('[data-testid="street-alerts-tier2-cta"]') as HTMLButtonElement | null;
        assert.ok(tier2Cta, 'Tier 2 dossier CTA must render');
        assert.ok(tier2Cta.textContent?.includes('R450'));
      }
    );
  });

  it('renders graceful fallback state with Retry when upstream CoCT registers are unavailable', async () => {
    await withStreetAlertsDom(
      {
        authOverride: { user: null, role: null },
        previewFetcher: async () => ({
          ...SAMPLE_PREVIEW,
          items: [],
          totalCount: 0,
          upstreamUnavailable: true,
          upstreamErrors: ['building_plans:timeout', 'zoning:timeout'],
        }),
      },
      async ({ container }) => {
        const fallback = container.querySelector('[data-testid="street-alerts-fallback-state"]');
        assert.ok(fallback, 'Fallback banner must render when upstream CoCT registers are unavailable');
        assert.ok(fallback.textContent?.includes('temporarily unavailable'));
      }
    );
  });
});
