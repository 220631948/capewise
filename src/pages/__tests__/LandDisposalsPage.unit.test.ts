/**
 * ============================================================
 * FILE: src/pages/__tests__/LandDisposalsPage.unit.test.ts
 * PURPOSE:
 *   Unit and interactive JSDOM tests for LandDisposalsPage,
 *   PublicLandDisposalsPanel, deriveLandDisposalsUiState, and
 *   landDisposalsUrl pure helpers.
 *
 * RESPONSIBILITIES:
 *   - Verify URL query parameter parsing, serialization, and /sign-up lot handoff
 *   - Verify deriveLandDisposalsUiState covers all 10 mandatory UI states
 *   - Verify SSR rendering of /land-disposals with CoCT Open Data Policy
 *     attribution and MATR / GV2025 disclaimers
 *   - Verify interactive filtering by suburb, disposal method, and reserve price
 *     band with URL search param sync
 *   - Verify matched lot screening shows free MyCiTi PT2 and Section 13quat UDZ
 *     teaser badges, locks proprietary underwriting behind the R450 conversion
 *     card (from DOSSIER_TIERS), displays Pro/Team pricing (from PLAN_CATALOG),
 *     routes guests to /sign-up with erf/suburb, and opens lazy
 *     CommercialSnapshotCheckoutModal pre-selected to TIER_2_FEASIBILITY
 *   - Verify UNMATCHED_CADASTRE lots render Unavailable without errors or fabrication
 *   - Verify unauthorized (401), forbidden (403), error, and partial failure states
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { LandDisposalsPage } from '@/pages/LandDisposalsPage';
import { deriveLandDisposalsUiState } from '@/components/planning/PublicLandDisposalsPanel';
import {
  buildLandDisposalsPath,
  buildLandDisposalsSearchParams,
  buildSignUpWithLotPath,
  parseDisposalPriceBand,
  parseDisposalQueryParam,
} from '@/utils/landDisposalsUrl';
import {
  ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import { DOSSIER_TIERS, getPopiaWarrantyNotice } from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import { OpenDataQueryError } from '@/services/openDataCatalogService';
import type {
  MunicipalDisposalRecord,
  MunicipalDisposalScreeningResult,
} from '@/services/planning/municipalDisposalService';

const SAMPLE_RECORDS: MunicipalDisposalRecord[] = [
  {
    id: 'disposal-101',
    erfNumber: '1029',
    suburb: 'Woodstock',
    disposalMethod: 'Public Auction',
    reservePriceZar: 3_500_000,
    extentM2: 640,
    zoningCode: 'MU2',
    address: '14 Albert Road, Woodstock',
    status: 'Upcoming',
    auctionDate: '2026-08-15',
    rawAttributes: { OBJECTID: 101, ERF_NO: '1029', SUBURB: 'Woodstock' },
  },
  {
    id: 'disposal-102',
    erfNumber: '8844',
    suburb: 'Bellville',
    disposalMethod: 'Public Tender',
    reservePriceZar: 12_000_000,
    extentM2: 2400,
    zoningCode: 'GB1',
    address: '22 Voortrekker Road, Bellville',
    status: 'Open',
    auctionDate: '2026-09-01',
    rawAttributes: { OBJECTID: 102, ERF_NO: '8844', SUBURB: 'Bellville' },
  },
  {
    id: 'disposal-103',
    erfNumber: null,
    suburb: 'Retreat',
    disposalMethod: 'Leasehold',
    reservePriceZar: null,
    extentM2: null,
    zoningCode: null,
    address: null,
    status: 'Pending',
    auctionDate: null,
    rawAttributes: { OBJECTID: 103, SUBURB: 'Retreat' },
  },
];

function buildMatchedScreeningResult(
  disposal: MunicipalDisposalRecord,
  partialFailures: string[] = []
): MunicipalDisposalScreeningResult {
  return {
    disposal,
    matchStatus: 'MATCHED',
    unmatchedReason: null,
    parcel: {
      parcelId: 'parcel-woodstock-1029',
      sg26Code: 'C01600070000102900000',
      erfNumber: disposal.erfNumber ?? '1029',
      suburb: disposal.suburb,
      municipality: 'City of Cape Town',
      address: disposal.address ?? '14 Albert Road, Woodstock',
      zoningCode: 'MU2',
      zoningDescription: 'Mixed Use 2',
      extentM2: 640,
      municipalValuationZar: 3_500_000,
      coordinates: [18.445, -33.927],
      center: { lng: 18.445, lat: -33.927 },
      isDemoFixture: false,
      provenance: 'live',
      sourceLabel: 'City of Cape Town Corporate GIS',
    } as unknown as MunicipalDisposalScreeningResult['parcel'],
    coordinates: [18.445, -33.927],
    zoningCode: 'MU2',
    extentM2: 640,
    transit: {
      status: 'available',
      nearestStationName: 'Woodstock MyCiTi Station',
      nearestDistanceMeters: 310,
      stopsWithin800m: 3,
      stopsWithin1500m: 6,
    },
    parking: {
      status: 'available',
      zone: 'PT2',
      matchedZoneName: 'Woodstock PT2 Corridor',
      tariffTier: 'PT2',
    },
    developmentRights: {
      zoningCode: 'MU2',
      maxGfaSqm: 2560,
      maxCoverageSqm: 640,
      maxHeightMeters: 25,
      parkingStandard: {
        zone: 'PT2',
        totalBaysRequired: 0,
      },
    } as unknown as MunicipalDisposalScreeningResult['developmentRights'],
    udzEligibility: {
      isEligible: true,
      zoneName: 'Woodstock / Salt River UDZ',
      distanceMeters: 0,
      nearestZoneName: 'Woodstock / Salt River UDZ',
    } as unknown as MunicipalDisposalScreeningResult['udzEligibility'],
    municipalRates: {
      monthlyPropertyRatesZar: 4120,
      annualPropertyRatesZar: 49440,
      band: { tier: 'Commercial / Mixed Use' },
    } as unknown as MunicipalDisposalScreeningResult['municipalRates'],
    reservePricePerBulkSqmZar: 1367,
    suitabilityScore: {
      compositeScore: 84,
      tier: 'High Priority',
      breakdown: [],
    } as unknown as MunicipalDisposalScreeningResult['suitabilityScore'],
    partialFailures,
    screenedAt: '2026-12-29T10:00:00.000Z',
  };
}

function buildUnmatchedScreeningResult(
  disposal: MunicipalDisposalRecord
): MunicipalDisposalScreeningResult {
  return {
    disposal,
    matchStatus: 'UNMATCHED_CADASTRE',
    unmatchedReason: 'Disposal record does not contain a valid Erf identifier.',
    parcel: null,
    coordinates: null,
    zoningCode: null,
    extentM2: null,
    transit: {
      status: 'unavailable',
      nearestStationName: null,
      nearestDistanceMeters: null,
      stopsWithin800m: 0,
      stopsWithin1500m: 0,
    },
    parking: {
      status: 'unavailable',
      zone: 'Standard',
      matchedZoneName: null,
      tariffTier: null,
    },
    developmentRights: null,
    udzEligibility: null,
    municipalRates: null,
    reservePricePerBulkSqmZar: null,
    suitabilityScore: null,
    partialFailures: [],
    screenedAt: '2026-12-29T10:00:00.000Z',
  };
}

function setupJsdom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Element: globalThis.Element,
    EventTarget: globalThis.EventTarget,
    CustomEvent: globalThis.CustomEvent,
    NodeFilter: globalThis.NodeFilter,
    DocumentFragment: globalThis.DocumentFragment,
    SVGElement: globalThis.SVGElement,
    getComputedStyle: globalThis.getComputedStyle,
    MutationObserver: globalThis.MutationObserver,
    ResizeObserver: globalThis.ResizeObserver,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
  };

  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    Element: dom.window.Element,
    EventTarget: dom.window.EventTarget,
    CustomEvent: dom.window.CustomEvent,
    NodeFilter: dom.window.NodeFilter,
    DocumentFragment: dom.window.DocumentFragment,
    SVGElement: dom.window.SVGElement,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    MutationObserver: dom.window.MutationObserver,
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
  });

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: dom.window.navigator,
  });

  return {
    dom,
    cleanup() {
      Object.assign(globalThis, {
        window: prev.window,
        document: prev.document,
        HTMLElement: prev.HTMLElement,
        Node: prev.Node,
        Element: prev.Element,
        EventTarget: prev.EventTarget,
        CustomEvent: prev.CustomEvent,
        NodeFilter: prev.NodeFilter,
        DocumentFragment: prev.DocumentFragment,
        SVGElement: prev.SVGElement,
        getComputedStyle: prev.getComputedStyle,
        MutationObserver: prev.MutationObserver,
        ResizeObserver: prev.ResizeObserver,
        requestAnimationFrame: prev.requestAnimationFrame,
        cancelAnimationFrame: prev.cancelAnimationFrame,
        IS_REACT_ACT_ENVIRONMENT: prev.IS_REACT_ACT_ENVIRONMENT,
      });
      if (prev.navigator) {
        Object.defineProperty(globalThis, 'navigator', prev.navigator);
      }
    },
  };
}

describe('landDisposalsUrl pure helpers', () => {
  it('parses reserve price bands and query params safely', () => {
    assert.strictEqual(parseDisposalPriceBand('under_1m'), 'under_1m');
    assert.strictEqual(parseDisposalPriceBand(' 1M_TO_5M '), '1m_to_5m');
    assert.strictEqual(parseDisposalPriceBand('unavailable'), 'unavailable');
    assert.strictEqual(parseDisposalPriceBand('invalid-band'), 'all');
    assert.strictEqual(parseDisposalPriceBand(null), 'all');

    assert.strictEqual(parseDisposalQueryParam('  Woodstock '), 'Woodstock');
    assert.strictEqual(parseDisposalQueryParam(null), '');
  });

  it('builds canonical /land-disposals and /sign-up URLs', () => {
    const params = buildLandDisposalsSearchParams({
      q: 'Albert',
      suburb: 'Woodstock',
      method: 'Public Auction',
      price: '1m_to_5m',
      erf: '1029',
    });
    assert.strictEqual(
      params.toString(),
      'q=Albert&suburb=Woodstock&method=Public+Auction&price=1m_to_5m&erf=1029'
    );

    assert.strictEqual(
      buildLandDisposalsPath({ suburb: 'all', method: 'all', price: 'all' }),
      '/land-disposals'
    );

    assert.strictEqual(
      buildSignUpWithLotPath({ erfNumber: '1029', suburb: 'Woodstock' }),
      '/sign-up?source=land-disposals&erf=1029&suburb=Woodstock'
    );
  });
});

describe('deriveLandDisposalsUiState 10-state coverage', () => {
  it('yields all 10 mandatory UI states cleanly', () => {
    const requiredStates = [
      'loading',
      'success',
      'empty',
      'error',
      'unauthorized',
      'forbidden',
      'offline',
      'slow',
      'retry',
      'partial',
    ] as const;

    const observed = new Set<string>([
      deriveLandDisposalsUiState({ isLoading: true, isOffline: false, isSlow: false, isRetrying: false, errorKind: null, isEmpty: false, hasPartialFailure: false }),
      deriveLandDisposalsUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, errorKind: null, isEmpty: false, hasPartialFailure: false }),
      deriveLandDisposalsUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, errorKind: null, isEmpty: true, hasPartialFailure: false }),
      deriveLandDisposalsUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, errorKind: 'error', isEmpty: false, hasPartialFailure: false }),
      deriveLandDisposalsUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, errorKind: 'unauthorized', isEmpty: false, hasPartialFailure: false }),
      deriveLandDisposalsUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, errorKind: 'forbidden', isEmpty: false, hasPartialFailure: false }),
      deriveLandDisposalsUiState({ isLoading: false, isOffline: true, isSlow: false, isRetrying: false, errorKind: null, isEmpty: false, hasPartialFailure: false }),
      deriveLandDisposalsUiState({ isLoading: true, isOffline: false, isSlow: true, isRetrying: false, errorKind: null, isEmpty: false, hasPartialFailure: false }),
      deriveLandDisposalsUiState({ isLoading: true, isOffline: false, isSlow: false, isRetrying: true, errorKind: null, isEmpty: false, hasPartialFailure: false }),
      deriveLandDisposalsUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, errorKind: null, isEmpty: false, hasPartialFailure: true }),
    ]);

    for (const req of requiredStates) {
      assert.ok(observed.has(req), `deriveLandDisposalsUiState missed state: ${req}`);
    }
  });
});

describe('LandDisposalsPage SSR & interactive JSDOM behavior', () => {
  it('renders SSR markup with compliance guardrails, attribution, and single H1', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/land-disposals'] },
        React.createElement(LandDisposalsPage)
      )
    );

    assert.ok(html.includes('<h1'), 'Page must render an H1 heading');
    assert.ok(html.includes('Cape Town Municipal Land Auctions Screener'));
    assert.ok(html.includes('City of Cape Town Open Data Policy'));
    assert.ok(html.includes('Municipal Asset Transfer Regulations (MATR)'));
    assert.ok(html.includes('GV2025'));
  });

  it('filters lots, syncs URL params, shows free PT2/UDZ teasers, locks bulk underwriting, and launches R450 checkout', async () => {
    const env = setupJsdom('http://localhost/land-disposals');
    const { createRoot } = await import('react-dom/client');
    const container = env.dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    let latestSearch = '';
    const LocationProbe: React.FC = () => {
      const loc = useLocation();
      latestSearch = loc.search;
      return null;
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/land-disposals'] },
            React.createElement(LocationProbe),
            React.createElement(LandDisposalsPage, {
              loadDisposalsFn: async () => ({
                records: SAMPLE_RECORDS,
                fetchedAt: '2026-12-29T10:00:00.000Z',
              }),
              screenParcelFn: async (rec) =>
                rec.erfNumber
                  ? buildMatchedScreeningResult(rec)
                  : buildUnmatchedScreeningResult(rec),
            })
          )
        );
      });

      // All 3 lots render initially
      assert.ok(container.textContent?.includes('Erf 1029'));
      assert.ok(container.textContent?.includes('Erf 8844'));
      assert.ok(container.textContent?.includes('Retreat'));

      // Filter by suburb = Woodstock
      const suburbSelect = container.querySelector('#public-disposal-suburb') as HTMLSelectElement;
      assert.ok(suburbSelect, 'Suburb filter select must render');
      await act(async () => {
        suburbSelect.value = 'Woodstock';
        suburbSelect.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      });

      assert.ok(container.textContent?.includes('Erf 1029'));
      assert.ok(!container.textContent?.includes('Erf 8844'));
      assert.ok(latestSearch.includes('suburb=Woodstock'), `Expected suburb in URL, got: ${latestSearch}`);

      // Select Erf 1029 to trigger on-demand screening
      const screenBtn = Array.from(container.querySelectorAll('button')).find((b: Element) =>
        b.textContent?.includes('Screen Lot')
      ) as HTMLButtonElement;
      assert.ok(screenBtn, 'Screen Lot button must render');

      await act(async () => {
        screenBtn.click();
      });

      // Free PT2 & Section 13quat UDZ teaser badges must render
      assert.ok(container.textContent?.includes('PT2 Zero-Bay Relief Signal'));
      assert.ok(container.textContent?.includes('Woodstock MyCiTi Station'));
      assert.ok(container.textContent?.includes('UDZ Eligible — Woodstock / Salt River UDZ'));

      // Proprietary bulk GFA / rates / MCDA values must remain locked behind conversion card
      assert.ok(!container.textContent?.includes('2,560 m²'), 'Permissible bulk GFA must stay gated');
      assert.ok(!container.textContent?.includes('R 1,367'), 'Reserve per bulk m² must stay gated');
      assert.ok(!container.textContent?.includes('84/100'), 'MCDA score must stay gated');

      // Conversion card must read prices from DOSSIER_TIERS and PLAN_CATALOG
      assert.ok(
        container.textContent?.includes(`R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}`),
        'Must render Tier 2 dossier price from DOSSIER_TIERS'
      );
      assert.ok(
        container.textContent?.includes(`R${PLAN_CATALOG.pro.monthlyPriceZar}/mo`),
        'Must render Pro price from PLAN_CATALOG'
      );
      assert.ok(
        container.textContent?.includes(`R${PLAN_CATALOG.team.monthlyPriceZar}/mo`),
        'Must render Team price from PLAN_CATALOG'
      );
      assert.ok(container.textContent?.includes(getPopiaWarrantyNotice()));

      // Signed-out Push to Deals link must preserve erf & suburb to /sign-up
      const pushLink = Array.from(container.querySelectorAll('a')).find((a: Element) =>
        a.textContent?.includes('Push to Deals')
      ) as HTMLAnchorElement | undefined;
      assert.ok(pushLink, 'Signed-out Push to Deals link must render');
      assert.strictEqual(
        pushLink.getAttribute('href'),
        '/sign-up?source=land-disposals&erf=1029&suburb=Woodstock'
      );

      // URL must include selected erf
      assert.ok(latestSearch.includes('erf=1029'), `Expected erf=1029 in URL, got: ${latestSearch}`);

      // Clicking primary CTA opens lazy-loaded CommercialSnapshotCheckoutModal pre-filled
      const orderBtn = Array.from(container.querySelectorAll('button')).find((b: Element) =>
        b.textContent?.includes('Order Sealed Feasibility Dossier')
      ) as HTMLButtonElement;
      assert.ok(orderBtn, 'Order Sealed Feasibility Dossier CTA must render');

      await act(async () => {
        orderBtn.click();
        await new Promise((r) => setTimeout(r, 50));
      });

      const dialog = env.dom.window.document.querySelector('[role="dialog"]');
      assert.ok(dialog, 'Lazy CommercialSnapshotCheckoutModal dialog must open');
      assert.ok(dialog.textContent?.includes('1029'), 'Modal must pre-fill erfNumber 1029');
      assert.ok(dialog.textContent?.includes('Woodstock'), 'Modal must pre-fill suburb Woodstock');
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('handles UNMATCHED_CADASTRE lots with Unavailable spatial metrics without throwing', async () => {
    const env = setupJsdom('http://localhost/land-disposals');
    const { createRoot } = await import('react-dom/client');
    const container = env.dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/land-disposals'] },
            React.createElement(LandDisposalsPage, {
              loadDisposalsFn: async () => ({
                records: [SAMPLE_RECORDS[2]],
                fetchedAt: '2026-12-29T10:00:00.000Z',
              }),
              screenParcelFn: async (rec) => buildUnmatchedScreeningResult(rec),
            })
          )
        );
      });

      const unmatchedScreenBtn = Array.from(container.querySelectorAll('button')).find((b: Element) =>
        b.textContent?.includes('Screen Lot')
      ) as HTMLButtonElement;
      assert.ok(unmatchedScreenBtn);

      await act(async () => {
        unmatchedScreenBtn.click();
      });

      assert.ok(container.textContent?.includes('UNMATCHED_CADASTRE'));
      assert.ok(container.textContent?.includes('Unavailable'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('renders unauthorized (401) and forbidden (403) error states cleanly', async () => {
    for (const [status, expectedTitle] of [
      [401, 'Authorization Required'],
      [403, 'Dataset Access Restricted'],
    ] as const) {
      const env = setupJsdom('http://localhost/land-disposals');
      const { createRoot } = await import('react-dom/client');
      const container = env.dom.window.document.getElementById('app')!;
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/land-disposals'] },
              React.createElement(LandDisposalsPage, {
                loadDisposalsFn: async () => {
                  throw new OpenDataQueryError('Upstream error', {
                    code: 'HTTP_ERROR',
                    datasetId: 'cct-property-disposals',
                    status,
                  });
                },
              })
            )
          );
        });

        assert.ok(
          container.textContent?.includes(expectedTitle),
          `Status ${status} must render "${expectedTitle}"`
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
        env.cleanup();
      }
    }
  });
});
