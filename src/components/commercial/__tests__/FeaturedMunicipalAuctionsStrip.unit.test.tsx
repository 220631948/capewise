/**
 * ============================================================
 * FILE: src/components/commercial/__tests__/FeaturedMunicipalAuctionsStrip.unit.test.tsx
 * PURPOSE:
 *   Unit and interactive JSDOM tests for `selectFeaturedMunicipalAuctions` and
 *   `FeaturedMunicipalAuctionsStrip` (live lot rendering, guest R450
 *   `TIER_2_FEASIBILITY` checkout handoff, `/sign-up` link, CoCT ODP attribution,
 *   and empty/offline/error/retry fallback states).
 *
 * RESPONSIBILITIES:
 *   - Verify `selectFeaturedMunicipalAuctions` excludes inactive statuses, sorts
 *     upcoming auction dates ascending and reserve prices descending, and caps at 5
 *   - Verify `FeaturedMunicipalAuctionsStrip` renders live lots with CoCT Open Data
 *     Policy attribution and advisory-only MATR disclaimers
 *   - Verify primary CTA launches guest `CommercialSnapshotCheckoutModal` prefilled
 *     with erfNumber, suburb, and TIER_2_FEASIBILITY (or delegates to onOrderDossier)
 *   - Verify secondary CTA routes guests to `/sign-up`
 *   - Verify empty, offline, error, and retry states degrade gracefully
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  parseDisposalRow,
  selectFeaturedMunicipalAuctions,
} from '@/services/planning/municipalDisposalParser';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { AuthContext } from '@/contexts/AuthContext';
import type { OpenDatasetTablePayload } from '@/types/openData';

function makeTablePayload(rows: OpenDatasetTablePayload['rows']): OpenDatasetTablePayload {
  return {
    datasetId: 'cct-property-disposals',
    datasetTitle: 'Municipal Property Disposals (2025-2026)',
    rows,
    fetchedAt: '2026-12-29T10:00:00Z',
    recordCount: rows.length,
    geometryType: 'table',
    color: '#d946ef',
    attribution: 'City of Cape Town — Property Management Directorate',
    license: 'Municipal Asset Transfer Regulations',
    sourcePortal: 'City of Cape Town ODP',
    exceededTransferLimit: false,
  };
}

function setupDom(url = 'http://localhost/') {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });

  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'DocumentFragment',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLFormElement',
    'SVGElement',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = MockResizeObserver;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const teardown = () => {
    for (const [key, val] of saved.entries()) {
      g[key] = val;
    }
    dom.window.close();
  };

  return { dom, container: dom.window.document.getElementById('app')!, teardown };
}

describe('selectFeaturedMunicipalAuctions', () => {
  it('excludes closed/sold lots, prioritizes upcoming auction dates ascending, then reserve price descending, capped at 5', () => {
    const nowMs = Date.parse('2026-06-01T10:00:00Z');
    const rawRows = [
      {
        OBJECTID: 1,
        ERF_NO: '101',
        SUBURB: 'Woodstock',
        DISPOSAL_METHOD: 'Public Auction',
        RESERVE_PRICE_ZAR: 2_000_000,
        AUCTION_DATE: '2026-07-15',
        STATUS: 'Active',
      },
      {
        OBJECTID: 2,
        ERF_NO: '102',
        SUBURB: 'Salt River',
        DISPOSAL_METHOD: 'Public Auction',
        RESERVE_PRICE_ZAR: 9_000_000,
        AUCTION_DATE: '2026-06-20',
        STATUS: 'Sold',
      },
      {
        OBJECTID: 3,
        ERF_NO: '103',
        SUBURB: 'Bellville',
        DISPOSAL_METHOD: 'Public Tender',
        RESERVE_PRICE_ZAR: 1_500_000,
        AUCTION_DATE: '2026-06-10',
        STATUS: 'Open',
      },
      {
        OBJECTID: 4,
        ERF_NO: '104',
        SUBURB: 'Claremont',
        DISPOSAL_METHOD: 'Public Auction',
        RESERVE_PRICE_ZAR: 12_000_000,
        AUCTION_DATE: null,
        STATUS: 'Active',
      },
      {
        OBJECTID: 5,
        ERF_NO: '105',
        SUBURB: 'Observatory',
        DISPOSAL_METHOD: 'Public Auction',
        RESERVE_PRICE_ZAR: 4_500_000,
        AUCTION_DATE: null,
        STATUS: 'Active',
      },
      {
        OBJECTID: 6,
        ERF_NO: '106',
        SUBURB: 'Goodwood',
        DISPOSAL_METHOD: 'Public Auction',
        RESERVE_PRICE_ZAR: 3_000_000,
        AUCTION_DATE: '2026-08-01',
        STATUS: 'Active',
      },
      {
        OBJECTID: 7,
        ERF_NO: '107',
        SUBURB: 'Retreat',
        DISPOSAL_METHOD: 'Public Auction',
        RESERVE_PRICE_ZAR: 500_000,
        AUCTION_DATE: null,
        STATUS: 'Active',
      },
    ];

    const records = rawRows.map((row, idx) => parseDisposalRow(row, idx));
    const selected = selectFeaturedMunicipalAuctions(records, 5, nowMs);

    assert.equal(selected.length, 5);
    assert.deepEqual(
      selected.map((r) => r.erfNumber),
      ['103', '101', '106', '104', '105'],
      'Expected upcoming dates ascending (103, 101, 106), then reserve price descending (104, 105), excluding Sold (102)'
    );
  });
});

describe('FeaturedMunicipalAuctionsStrip', () => {
  it('renders live lots with CoCT attribution, /sign-up CTA, and launches guest R450 TIER_2_FEASIBILITY checkout', async () => {
    const { dom, container, teardown } = setupDom('http://localhost/');
    const { createRoot } = await import('react-dom/client');
    const { FeaturedMunicipalAuctionsStrip } = await import(
      '@/components/commercial/FeaturedMunicipalAuctionsStrip'
    );
    const root = createRoot(container);

    const mockFetchTable = async (): Promise<OpenDatasetTablePayload> =>
      makeTablePayload([
        {
          OBJECTID: 11,
          ERF_NO: '5510',
          SUBURB: 'WOODSTOCK',
          DISPOSAL_METHOD: 'Public Auction',
          RESERVE_PRICE_ZAR: 3_400_000,
          AUCTION_DATE: '2026-09-15',
          STATUS: 'Active',
        },
        {
          OBJECTID: 12,
          ERF_NO: '7721',
          SUBURB: 'BELLVILLE',
          DISPOSAL_METHOD: 'Public Tender',
          RESERVE_PRICE_ZAR: 5_200_000,
          AUCTION_DATE: '2026-09-30',
          STATUS: 'Active',
        },
      ]);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(FeaturedMunicipalAuctionsStrip, {
              variant: 'section',
              fetchTableFn: mockFetchTable,
            })
          )
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
      });

      const text = container.textContent ?? '';
      assert.ok(text.includes('WOODSTOCK'), 'Must display suburb WOODSTOCK');
      assert.ok(text.includes('Erf 5510'), 'Must display Erf 5510');
      assert.ok(text.includes('Public Auction'), 'Must display disposal method');
      assert.ok(text.includes('2026-09-15'), 'Must display auction date');
      assert.ok(
        text.includes('City of Cape Town Open Data Policy'),
        'Must include CoCT Open Data Policy attribution'
      );
      assert.ok(
        text.includes('MATR disposal indicators are advisory only'),
        'Must include advisory-only MATR disclaimer'
      );

      // Secondary CTA routes guests to /sign-up
      const signUpLinks = Array.from<Element>(container.querySelectorAll('a')).filter((a) =>
        (a.textContent ?? '').includes('Screen All Lots')
      );
      assert.ok(signUpLinks.length >= 1, 'Must render Screen All Lots links');
      assert.equal(signUpLinks[0].getAttribute('href'), '/sign-up');

      // Primary CTA reads price from DOSSIER_TIERS and opens guest TIER_2_FEASIBILITY checkout modal
      const expectedCtaLabel = `Order R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar} Feasibility Dossier`;
      const orderBtn = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes(expectedCtaLabel)
      ) as HTMLButtonElement | undefined;
      assert.ok(orderBtn, `Must render ${expectedCtaLabel} button`);
      assert.equal(orderBtn.disabled, false);

      await act(async () => {
        orderBtn.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 120));
      });

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(bodyText.includes('5510'), 'Guest checkout modal must pre-fill erfNumber 5510');
      assert.ok(bodyText.includes('WOODSTOCK'), 'Guest checkout modal must pre-fill suburb WOODSTOCK');
      assert.ok(
        bodyText.includes(`R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}`),
        'Guest checkout modal must pre-select TIER_2_FEASIBILITY'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      teardown();
    }
  });

  it('delegates checkout to host onOrderDossier callback when provided (RatesCalculatorPage reuse)', async () => {
    const { container, teardown } = setupDom('http://localhost/rates');
    const { createRoot } = await import('react-dom/client');
    const { FeaturedMunicipalAuctionsStrip } = await import(
      '@/components/commercial/FeaturedMunicipalAuctionsStrip'
    );
    const root = createRoot(container);

    const receivedTargets: Array<{ erfNumber: string; suburb: string }> = [];
    const mockFetchTable = async (): Promise<OpenDatasetTablePayload> =>
      makeTablePayload([
        {
          OBJECTID: 21,
          ERF_NO: '8804',
          SUBURB: 'CLAREMONT',
          DISPOSAL_METHOD: 'Public Auction',
          RESERVE_PRICE_ZAR: 6_100_000,
          AUCTION_DATE: '2026-10-01',
          STATUS: 'Active',
        },
      ]);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { user: { email: 'planner@capewise.co.za' } } as never },
            React.createElement(
              MemoryRouter,
              null,
              React.createElement(FeaturedMunicipalAuctionsStrip, {
                variant: 'aside',
                fetchTableFn: mockFetchTable,
                onOrderDossier: (target) => receivedTargets.push(target),
              })
            )
          )
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
      });

      const planningLink = Array.from<Element>(container.querySelectorAll('a')).find((a) =>
        (a.textContent ?? '').includes('Screen All Lots')
      );
      assert.equal(
        planningLink?.getAttribute('href'),
        '/app/planning',
        'Signed-in users must be routed to /app/planning'
      );

      const orderBtn = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes(
          `Order R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar} Feasibility Dossier`
        )
      ) as HTMLButtonElement | undefined;
      assert.ok(orderBtn, 'Order button must render in aside variant');

      await act(async () => {
        orderBtn.click();
      });

      assert.deepEqual(receivedTargets, [{ erfNumber: '8804', suburb: 'CLAREMONT' }]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      teardown();
    }
  });

  it('handles error, retry, empty, and offline states gracefully without crashing', async () => {
    const { container, teardown } = setupDom('http://localhost/');
    const { createRoot } = await import('react-dom/client');
    const { FeaturedMunicipalAuctionsStrip } = await import(
      '@/components/commercial/FeaturedMunicipalAuctionsStrip'
    );
    const root = createRoot(container);

    let callCount = 0;
    const flakyFetchTable = async (): Promise<OpenDatasetTablePayload> => {
      callCount += 1;
      if (callCount === 1) {
        throw new Error('ArcGIS upstream timeout');
      }
      return makeTablePayload([]);
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(FeaturedMunicipalAuctionsStrip, {
              variant: 'aside',
              fetchTableFn: flakyFetchTable,
            })
          )
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
      });

      assert.match(
        container.textContent ?? '',
        /Municipal Auction Feed Temporarily Unavailable/,
        'Must render clean fallback message on error'
      );

      const retryBtn = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes('Retry')
      ) as HTMLButtonElement | undefined;
      assert.ok(retryBtn, 'Must render Retry button on error');

      await act(async () => {
        retryBtn.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
      });

      assert.equal(callCount, 2, 'Clicking Retry must re-query the feed');
      assert.match(
        container.textContent ?? '',
        /No active City of Cape Town MATR disposal auction lots/,
        'Must render clean empty fallback when feed returns zero lots'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      teardown();
    }
  });
});
