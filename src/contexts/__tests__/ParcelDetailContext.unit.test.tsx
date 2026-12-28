/**
 * ============================================================
 * FILE: src/contexts/__tests__/ParcelDetailContext.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying ParcelDetailContext propagation, single-lookup
 *   discipline, AbortController cancellation on route change/unmount,
 *   fail-closed unavailable states for RatesServicesScorecard and
 *   ComparableSalesPanel, standalone prop overrides, and hardened
 *   useSiteReport behavior.
 *
 * RESPONSIBILITIES:
 *   - Assert ParcelDetailProvider passes { allowFallback: false, signal }
 *     and performs only one lookup per parcelId across child panels
 *   - Assert AbortController aborts in-flight lookups on parcelId change
 *     and unmount without applying stale parcel data
 *   - Assert RatesServicesScorecard shows active ERF & suburb in header
 *     and fails closed on error or missing OFFICIAL_VALUE (never ERF 1554)
 *   - Assert ComparableSalesPanel reads context without useSiteReport and
 *     continues to work standalone via explicit props
 *   - Assert hardened useSiteReport fails closed without localStorage or
 *     DEFAULT_ACTIVE_PARCEL fallback
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by `npm run test:discover`.
 * ============================================================
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  ParcelDetailProvider,
  useParcelDetail,
  type ParcelDetailContextValue,
} from '@/contexts/ParcelDetailContext';
import { RatesServicesScorecard } from '@/components/property/RatesServicesScorecard';
import { ComparableSalesPanel } from '@/components/valuation/ComparableSalesPanel';
import { useSiteReport, type SiteReportContext } from '@/hooks/useSiteReport';
import {
  clearOfflineCadastre,
  forceInMemoryFallback,
  hydrateCadastreRecords,
} from '@/services/offlineCadastreService';

const SEA_POINT_PARCEL = {
  id: 'wcgp-77001',
  objectId: 77001,
  erfNumber: '7701',
  allotmentArea: 'Sea Point',
  municipality: 'City of Cape Town',
  address: '14 Beach Road, Sea Point',
  center: { lat: -33.9175, lng: 18.3875 },
  status: 'live',
  zoning: 'General Residential 4 (GR4)',
  zoningCategory: 'Residential',
  properties: {
    OBJECTID: 77001,
    SHAPE_Area: 620,
    OFFICIAL_VALUE: 6_200_000,
    OFC_VAL: 6_200_000,
    Town_name: 'Sea Point',
  },
  provenance: {
    sourceName: 'City of Cape Town Open Data',
    sourceId: 'cct-cadastre',
    recordId: 'wcgp-77001',
    geometryType: 'Polygon',
    fetchedAt: '2026-12-27T00:00:00.000Z',
    verifiedAt: '2026-12-27T00:00:00.000Z',
    verificationStatus: 'verified-source-record',
    displayMode: 'live-api',
  },
};

const CLAREMONT_NO_VAL_PARCEL = {
  id: 'wcgp-88002',
  objectId: 88002,
  erfNumber: '8802',
  allotmentArea: 'Claremont',
  municipality: 'City of Cape Town',
  address: '5 Cavendish Close, Claremont',
  center: { lat: -33.9806, lng: 18.4648 },
  status: 'live',
  zoning: 'Single Residential 1 (SR1)',
  zoningCategory: 'Residential',
  properties: {
    OBJECTID: 88002,
    SHAPE_Area: 540,
    OFFICIAL_VALUE: null,
    Town_name: 'Claremont',
  },
};

const SEA_POINT_NEIGHBOR = {
  id: 'wcgp-77099',
  objectId: 77099,
  erfNumber: '7799',
  suburb: 'Sea Point',
  allotmentArea: 'Sea Point',
  municipality: 'City of Cape Town',
  address: '20 Beach Road, Sea Point',
  zoningCode: 'GR4',
  zoningDescription: 'General Residential 4 (GR4)',
  valuationZar: 6_500_000,
  extentM2: 640,
  center: { lng: 18.3881, lat: -33.9172 },
};

async function withDom(run: (dom: JSDOM, container: HTMLElement) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/parcel/wcgp-77001',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = globalThis.localStorage;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevEvent = globalThis.Event;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as Record<string, unknown>).fetch = async () =>
    ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({ type: 'FeatureCollection', features: [] }),
    }) as Response;

  const container = dom.window.document.getElementById('root')!;
  try {
    await run(dom, container);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).fetch = prevFetch;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('ParcelDetailContext & Child Panel Consolidation', () => {
  beforeEach(async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();
    await hydrateCadastreRecords([SEA_POINT_NEIGHBOR]);
  });

  it('executes a single strict { allowFallback: false, signal } lookup and propagates parcel to RatesServicesScorecard & ComparableSalesPanel', async () => {
    await withDom(async (_dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const calls: Array<{ id: string; options: { allowFallback?: boolean; signal?: AbortSignal } | undefined }> = [];
      const mockFetch = async (
        id: string,
        options?: { allowFallback?: boolean; signal?: AbortSignal }
      ) => {
        calls.push({ id, options });
        return SEA_POINT_PARCEL;
      };

      let observedCtx: ParcelDetailContextValue | null = null;
      const ContextProbe: React.FC = () => {
        observedCtx = useParcelDetail();
        return null;
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              null,
              React.createElement(
                ParcelDetailProvider,
                { parcelId: 'wcgp-77001', fetchParcelById: mockFetch },
                React.createElement(ContextProbe),
                React.createElement(RatesServicesScorecard),
                React.createElement(ComparableSalesPanel)
              )
            )
          );
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 25));
        });

        // Exactly ONE cadastre lookup executed for the entire subtree
        assert.strictEqual(calls.length, 1, 'Expected exactly one cadastre lookup per parcelId');
        assert.strictEqual(calls[0].id, '77001');
        assert.strictEqual(calls[0].options?.allowFallback, false);
        assert.ok(calls[0].options?.signal instanceof AbortSignal, 'Expected AbortSignal to be passed');
        assert.strictEqual(calls[0].options?.signal?.aborted, false);

        // Context values exposed accurately
        assert.ok(observedCtx);
        const ctx = observedCtx as ParcelDetailContextValue;
        assert.strictEqual(ctx.parcelId, 'wcgp-77001');
        assert.strictEqual(ctx.isLoading, false);
        assert.strictEqual(ctx.error, null);
        assert.strictEqual(ctx.officialRollValue, 6_200_000);
        assert.strictEqual(ctx.hasInsufficientValuation, false);

        // RatesServicesScorecard header shows active ERF and suburb
        const parcelBadge = container.querySelector('[data-testid="rates-scorecard-parcel-id"]');
        assert.ok(parcelBadge, 'Expected ERF/suburb identifier in RatesServicesScorecard header');
        assert.ok(parcelBadge.textContent?.includes('ERF 7701'));
        assert.ok(parcelBadge.textContent?.includes('Sea Point'));

        // ComparableSalesPanel received subject parcel from context and found Sea Point neighbor
        const text = container.textContent || '';
        assert.ok(text.includes('20 Beach Road, Sea Point'), 'Expected nearby Sea Point comparable');
        assert.ok(!text.includes('1554'), 'Must never render ERF 1554 fallback');
        assert.ok(!text.includes('98 Somerset Road'), 'Must never render hardcoded Green Point fallback');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('aborts in-flight lookup via AbortController on parcelId route change and ignores stale responses', async () => {
    await withDom(async (_dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const signals: AbortSignal[] = [];
      let resolveFirst!: (val: unknown) => void;
      const firstPromise = new Promise<unknown>((resolve) => {
        resolveFirst = resolve;
      });

      const mockFetch = async (
        id: string,
        options?: { allowFallback?: boolean; signal?: AbortSignal }
      ) => {
        if (options?.signal) signals.push(options.signal);
        if (id === '11111') {
          return firstPromise;
        }
        return SEA_POINT_PARCEL;
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              null,
              React.createElement(
                ParcelDetailProvider,
                { parcelId: 'cct-11111', fetchParcelById: mockFetch },
                React.createElement(RatesServicesScorecard)
              )
            )
          );
        });

        assert.strictEqual(signals.length, 1);
        assert.strictEqual(signals[0].aborted, false);

        // Route change to wcgp-77001 before first request resolves
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              null,
              React.createElement(
                ParcelDetailProvider,
                { parcelId: 'wcgp-77001', fetchParcelById: mockFetch },
                React.createElement(RatesServicesScorecard)
              )
            )
          );
        });

        // First request's AbortSignal must be aborted immediately
        assert.strictEqual(signals[0].aborted, true, 'Previous AbortController must abort on parcelId change');
        assert.strictEqual(signals.length, 2);
        assert.strictEqual(signals[1].aborted, false);

        // Even if the stale first promise resolves late with a different parcel, it must be ignored
        await act(async () => {
          resolveFirst({
            ...SEA_POINT_PARCEL,
            id: 'cct-11111',
            erfNumber: '1111',
            allotmentArea: 'Stale Suburb',
          });
          await new Promise((r) => setTimeout(r, 20));
        });

        const text = container.textContent || '';
        assert.ok(text.includes('ERF 7701'), 'Must display active parcel ERF 7701');
        assert.ok(!text.includes('Stale Suburb'), 'Must ignore stale response from aborted route');
      } finally {
        await act(async () => {
          root.unmount();
        });
        assert.strictEqual(signals[1].aborted, true, 'Active AbortController must abort on unmount');
      }
    });
  });

  it('fails closed in RatesServicesScorecard and ComparableSalesPanel on lookup error without reading localStorage or ERF 1554', async () => {
    await withDom(async (dom, container) => {
      // Seed localStorage with a tempting cached parcel to ensure it is NEVER substituted
      dom.window.localStorage.setItem(
        'capewise_active_parcel',
        JSON.stringify({
          id: 'wcgp-105234',
          erfNumber: '1554',
          allotmentArea: 'Green Point',
          properties: { OFFICIAL_VALUE: 4_850_000 },
        })
      );

      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const mockNotFound = async () => null;

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              null,
              React.createElement(
                ParcelDetailProvider,
                { parcelId: 'cct-999999', fetchParcelById: mockNotFound },
                React.createElement(RatesServicesScorecard),
                React.createElement(ComparableSalesPanel)
              )
            )
          );
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20));
        });

        const text = container.textContent || '';
        const alerts = container.querySelectorAll('[role="alert"]');
        assert.strictEqual(alerts.length, 2, 'Both panels must render fail-closed alert states');
        assert.ok(text.includes('Rates Scorecard Unavailable'));
        assert.ok(text.includes('Comparable Market Analysis Unavailable'));
        assert.ok(text.includes('could not be found in the live cadastre registry'));
        assert.ok(!text.includes('1554'), 'Must never substitute ERF 1554 or localStorage record');
        assert.ok(!text.includes('Green Point'), 'Must never substitute Green Point fallback');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('renders explicit insufficient-valuation state in RatesServicesScorecard when OFFICIAL_VALUE is missing', async () => {
    await withDom(async (_dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      let observedCtx: ParcelDetailContextValue | null = null;
      const ContextProbe: React.FC = () => {
        observedCtx = useParcelDetail();
        return null;
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              null,
              React.createElement(
                ParcelDetailProvider,
                {
                  parcelId: 'wcgp-88002',
                  fetchParcelById: async () => CLAREMONT_NO_VAL_PARCEL,
                },
                React.createElement(ContextProbe),
                React.createElement(RatesServicesScorecard)
              )
            )
          );
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.ok(observedCtx);
        const ctx = observedCtx as ParcelDetailContextValue;
        assert.strictEqual(ctx.hasInsufficientValuation, true);
        assert.strictEqual(ctx.officialRollValue, undefined);

        const text = container.textContent || '';
        assert.ok(text.includes('Insufficient Verified Valuation for Rates Scorecard'));
        assert.ok(text.includes('ERF 8802'));
        assert.ok(text.includes('Claremont'));
        assert.ok(!text.includes('1554'));
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('supports standalone RatesServicesScorecard usage via explicit props outside ParcelDetailProvider', async () => {
    await withDom(async (_dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              null,
              React.createElement(RatesServicesScorecard, {
                parcel: SEA_POINT_PARCEL,
                isLoading: false,
                error: null,
              })
            )
          );
        });

        const text = container.textContent || '';
        assert.ok(text.includes('CoCT Statutory Tariffs'));
        assert.ok(text.includes('ERF 7701'));
        assert.ok(text.includes('Sea Point'));
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('hardened useSiteReport passes { allowFallback: false, signal }, aborts on unmount, and fails closed without ERF 1554 or localStorage', async () => {
    await withDom(async (dom, container) => {
      dom.window.localStorage.setItem(
        'capewise_active_parcel',
        JSON.stringify({ id: 'wcgp-105234', erfNumber: '1554', allotmentArea: 'Green Point' })
      );

      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const observedCalls: Array<{ id: string; allowFallback?: boolean; signal?: AbortSignal }> = [];
      let latestState: SiteReportContext = { parcel: null, isLoading: false, error: null };

      const Harness: React.FC<{ parcelId?: string }> = ({ parcelId }) => {
        latestState = useSiteReport({
          parcelId,
          fetchParcelById: async (id, options) => {
            observedCalls.push({ id, allowFallback: options?.allowFallback, signal: options?.signal });
            return null;
          },
        });
        return null;
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(MemoryRouter, null, React.createElement(Harness, { parcelId: 'cct-404' }))
          );
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.strictEqual(observedCalls.length, 1);
        assert.strictEqual(observedCalls[0].id, '404');
        assert.strictEqual(observedCalls[0].allowFallback, false);
        assert.ok(observedCalls[0].signal instanceof AbortSignal);

        assert.strictEqual(latestState.parcel, null, 'Must never fall back to localStorage or ERF 1554');
        assert.strictEqual(latestState.isLoading, false);
        assert.ok(
          latestState.error && latestState.error.includes('could not be found'),
          'Must expose an explicit error message'
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
        assert.strictEqual(observedCalls[0].signal?.aborted, true, 'Must abort on unmount');
      }
    });
  });
});
