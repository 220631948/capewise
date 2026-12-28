/**
 * ============================================================
 * FILE: src/hooks/__tests__/useSiteReport.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying strict fail-closed lookup behavior, AbortController
 *   cancellation, and `enabled: false` short-circuiting in `useSiteReport`.
 *
 * RESPONSIBILITIES:
 *   - Verify `useSiteReport` passes `{ allowFallback: false, signal }` to the fetcher
 *   - Verify in-flight requests abort on unmount and on `parcelId` route changes
 *   - Verify rapid `parcelId` navigation ignores stale responses from prior parcels
 *   - Verify `null` responses, rejections, and missing parcel IDs set `parcel: null`
 *     and a non-null `error` without falling back to localStorage or ERF 1554
 *   - Verify `enabled: false` skips live cadastre lookups
 *
 * ARCHITECTURE ROLE:
 *   Automated regression guard protecting statutory parcel truth in site reports.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { JSDOM } from 'jsdom';
import { useSiteReport, type SiteReportContext, type UseSiteReportOptions } from '@/hooks/useSiteReport';

async function withDom(run: (dom: JSDOM, container: HTMLElement) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/parcel/cct-100',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = globalThis.localStorage;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevEvent = globalThis.Event;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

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
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('useSiteReport fail-closed behavior', () => {
  it('passes { allowFallback: false, signal } and hydrates verified parcel data', async () => {
    await withDom(async (_dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const calls: Array<{ id: string; options: { allowFallback?: boolean; signal?: AbortSignal } | undefined }> = [];
      let latest: SiteReportContext = { parcel: null, isLoading: false, error: null };

      const mockFetcher: NonNullable<UseSiteReportOptions['fetchParcelById']> = async (id, options) => {
        calls.push({ id, options });
        return {
          id: `cct-${id}`,
          erfNumber: '777',
          allotmentArea: 'Sea Point',
          properties: { OFFICIAL_VALUE: 6_200_000 },
        };
      };

      const Probe: React.FC = () => {
        latest = useSiteReport({ fetchParcelById: mockFetcher });
        return null;
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/parcel/cct-777'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/parcel/:parcelId',
                  element: React.createElement(Probe),
                })
              )
            )
          );
        });

        assert.strictEqual(calls.length, 1);
        assert.strictEqual(calls[0].id, '777');
        assert.strictEqual(calls[0].options?.allowFallback, false);
        assert.ok(calls[0].options?.signal instanceof AbortSignal, 'must pass an AbortSignal');
        assert.strictEqual(latest.isLoading, false);
        assert.strictEqual(latest.error, null);
        assert.strictEqual(latest.parcel?.erfNumber, '777');
        assert.strictEqual(latest.parcel?.allotmentArea, 'Sea Point');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('aborts in-flight request on unmount and on rapid parcelId change without painting stale data', async () => {
    await withDom(async (_dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const signals: Record<string, AbortSignal | undefined> = {};
      const resolvers: Record<string, (val: SiteReportContext['parcel']) => void> = {};
      let latest: SiteReportContext = { parcel: null, isLoading: false, error: null };
      let navigateTo: ((to: string) => void) | null = null;

      const mockFetcher: NonNullable<UseSiteReportOptions['fetchParcelById']> = (id, options) => {
        signals[id] = options?.signal;
        return new Promise((resolve) => {
          resolvers[id] = resolve;
        });
      };

      const Probe: React.FC = () => {
        const nav = useNavigate();
        navigateTo = (to: string) => nav(to);
        latest = useSiteReport({ fetchParcelById: mockFetcher });
        return null;
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/parcel/cct-101'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/parcel/:parcelId',
                  element: React.createElement(Probe),
                })
              )
            )
          );
        });

        assert.ok(signals['101'], 'first parcel lookup must register an AbortSignal');
        assert.strictEqual(signals['101']?.aborted, false);

        // Rapidly navigate to a second parcel before the first lookup settles
        await act(async () => {
          navigateTo?.('/app/parcel/cct-202');
        });

        assert.strictEqual(signals['101']?.aborted, true, 'prior parcel lookup must abort on parcelId change');
        assert.ok(signals['202'], 'second parcel lookup must register an AbortSignal');
        assert.strictEqual(signals['202']?.aborted, false);

        // Resolve the stale first parcel lookup late; it must be ignored
        await act(async () => {
          resolvers['101']({
            id: 'cct-101',
            erfNumber: '101',
            allotmentArea: 'Woodstock',
            center: { lat: -33.927, lng: 18.447 },
            properties: { OFFICIAL_VALUE: 1_500_000 },
          });
        });

        assert.strictEqual(latest.parcel, null, 'stale parcel 101 must not paint into parcel 202 state');

        // Resolve the active second parcel
        await act(async () => {
          resolvers['202']({
            id: 'cct-202',
            erfNumber: '202',
            allotmentArea: 'Claremont',
            center: { lat: -33.981, lng: 18.465 },
            properties: { OFFICIAL_VALUE: 3_200_000 },
          });
        });

        assert.strictEqual(latest.parcel?.erfNumber, '202');
        assert.strictEqual(latest.parcel?.allotmentArea, 'Claremont');
        assert.strictEqual(latest.error, null);

        // Navigate to a third parcel and unmount while in-flight
        await act(async () => {
          navigateTo?.('/app/parcel/cct-303');
        });
        assert.strictEqual(signals['303']?.aborted, false);

        await act(async () => {
          root.unmount();
        });
        assert.strictEqual(signals['303']?.aborted, true, 'in-flight lookup must abort on unmount');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('sets parcel to null with a non-null error on null or failed lookup and never falls back to localStorage or ERF 1554', async () => {
    await withDom(async (dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      // Seed stale localStorage record that must NEVER be substituted
      dom.window.localStorage.setItem(
        'capewise_active_parcel',
        JSON.stringify({
          id: 'wcgp-105234',
          erfNumber: '1554',
          allotmentArea: 'Green Point',
          properties: { OFFICIAL_VALUE: 4_850_000 },
        })
      );

      let latest: SiteReportContext = { parcel: null, isLoading: false, error: null };

      const NullProbe: React.FC = () => {
        latest = useSiteReport({
          fetchParcelById: async () => null,
        });
        return null;
      };

      const RejectProbe: React.FC = () => {
        latest = useSiteReport({
          fetchParcelById: async () => {
            throw new Error('Upstream 503');
          },
        });
        return null;
      };

      try {
        // Case 1: null response
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/parcel/cct-999999'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/parcel/:parcelId',
                  element: React.createElement(NullProbe),
                })
              )
            )
          );
        });

        assert.strictEqual(latest.parcel, null, 'null lookup must keep parcel null');
        assert.strictEqual(latest.isLoading, false);
        assert.ok(typeof latest.error === 'string' && latest.error.length > 0, 'null lookup must set non-null error');

        // Case 2: rejected promise
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/parcel/cct-888888'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/parcel/:parcelId',
                  element: React.createElement(RejectProbe),
                })
              )
            )
          );
        });

        assert.strictEqual(latest.parcel, null, 'failed lookup must keep parcel null');
        assert.strictEqual(latest.isLoading, false);
        assert.ok(typeof latest.error === 'string' && latest.error.length > 0, 'failed lookup must set non-null error');

        // Case 3: no parcelId and no capewise_active_parcel_id
        dom.window.localStorage.removeItem('capewise_active_parcel_id');
        const MissingIdProbe: React.FC = () => {
          latest = useSiteReport({
            fetchParcelById: async () => {
              throw new Error('should not be called');
            },
          });
          return null;
        };

        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/rates'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/rates',
                  element: React.createElement(MissingIdProbe),
                })
              )
            )
          );
        });

        assert.strictEqual(latest.parcel, null, 'missing parcelId must not substitute DEFAULT_ACTIVE_PARCEL');
        assert.ok(typeof latest.error === 'string' && latest.error.length > 0, 'missing parcelId must set error');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('skips all cadastre lookups when enabled is false', async () => {
    await withDom(async (_dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      let fetchCalls = 0;
      let latest: SiteReportContext = { parcel: null, isLoading: false, error: null };

      const DisabledProbe: React.FC = () => {
        latest = useSiteReport({
          enabled: false,
          fetchParcelById: async () => {
            fetchCalls += 1;
            return null;
          },
        });
        return null;
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/parcel/cct-123'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/parcel/:parcelId',
                  element: React.createElement(DisabledProbe),
                })
              )
            )
          );
        });

        assert.strictEqual(fetchCalls, 0, 'enabled: false must skip live cadastre lookup');
        assert.strictEqual(latest.parcel, null);
        assert.strictEqual(latest.isLoading, false);
        assert.strictEqual(latest.error, null);
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });
});
