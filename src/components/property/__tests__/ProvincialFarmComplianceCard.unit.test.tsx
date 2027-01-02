/**
 * ============================================================
 * FILE: src/components/property/__tests__/ProvincialFarmComplianceCard.unit.test.tsx
 * PURPOSE:
 *   JSDOM unit tests verifying:
 *   - ProvincialFarmComplianceCard renders an inline error alert (role="alert")
 *     with a working Retry Search button when farm search rejects (both via
 *     searchFarms prop and via setProvincialFarmSeedLoaderForTest)
 *   - ProvincialFarmComplianceCard renders an empty-results status notice when
 *     a search returns zero matches
 *   - ParcelDetailPage routes provincial farm dossier exports to
 *     POST /api/planning/dossier/generate, decodes pdfBase64 on 200, and
 *     surfaces actionable sign-in (401) or billing (402) guidance without
 *     downloading an unregistered PDF
 *
 * HARNESS: jsdom + React createRoot + MemoryRouter (node:test).
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Dynamically import ToastProvider and ParcelDetailPage inside
 *     withDom() after JSDOM globals are installed so @radix-ui/utils canUseDOM
 *     evaluates true for Radix Tabs/Toast primitives.
 * ============================================================
 */

import { describe, it, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { FeatureCollection, Geometry } from 'geojson';
import { terminate } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { AuthContext } from '@/contexts/AuthContext';
import { CompareProvider } from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import {
  setProvincialFarmSeedLoaderForTest,
  type ProvincialFarmFeatureProperties,
  type ProvincialFarmRecord,
} from '@/services/provincialFarmService';
import type { ParcelDetailRecord } from '@/contexts/ParcelDetailContext';

async function withDom(
  url: string,
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });

  const domGlobalKeys = [
    'window',
    'document',
    'localStorage',
    'Event',
    'EventTarget',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'Node',
    'NodeFilter',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLFormElement',
    'DocumentFragment',
    'SVGElement',
    'Document',
    'MutationObserver',
    'getComputedStyle',
  ] as const;

  const prevGlobals = new Map<string, unknown>();
  for (const key of domGlobalKeys) {
    prevGlobals.set(key, (globalThis as Record<string, unknown>)[key]);
    if (key === 'window') {
      (globalThis as Record<string, unknown>)[key] = dom.window;
    } else {
      (globalThis as Record<string, unknown>)[key] = (dom.window as unknown as Record<string, unknown>)[key];
    }
  }
  const prevResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;
  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  const prevRAF = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCAF = (globalThis as Record<string, unknown>).cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0);
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const render = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, render });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of domGlobalKeys) {
      (globalThis as Record<string, unknown>)[key] = prevGlobals.get(key);
    }
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

const SAMPLE_FARM_PARCEL: ParcelDetailRecord = {
  id: 'wcgp-W053C009000000000162000440',
  erfNumber: '44/162',
  allotmentArea: 'BEAUFORT WEST',
  municipality: 'Beaufort West',
  district: 'Central Karoo',
  zoning: 'Agricultural',
  isProvincialFarm: true,
  prclKey: 'W053C009000000000162000440',
  farmName: 'BEAUFORT WEST Farm',
  portionNo: '44/162',
  rdName: 'BEAUFORT WEST',
  areaSqm: 450_000,
  center: { lat: -32.3567, lng: 22.5829 },
  properties: {
    PRCL_KEY: 'W053C009000000000162000440',
    FARM_NAME: 'BEAUFORT WEST Farm',
    PORTION_NO: '44/162',
    RD_name: 'BEAUFORT WEST',
    DISTRICT: 'Central Karoo',
    MUNICNAME: 'Beaufort West',
    AREA_M2: 450_000,
    ZONING: 'Agricultural',
    isProvincialFarm: true,
    jurisdictionMode: 'provincial_farm',
  },
};

const SAMPLE_MATCH: ProvincialFarmRecord = {
  id: 'wcgp-W053C009000000000162000441',
  objectId: null,
  prclKey: 'W053C009000000000162000441',
  farmName: 'KAROO SPRINGS',
  portionNo: '2/162',
  rdName: 'BEAUFORT WEST',
  district: 'Central Karoo',
  municipality: 'Beaufort West',
  areaM2: 320_000,
  csgLink: null,
  coordinates: [22.59, -32.36],
  bbox: [22.58, -32.37, 22.6, -32.35],
  provenance: 'Western Cape Provincial Cadastre Seed',
  geometry: null,
  rawProperties: {},
};

const SAMPLE_COLLECTION: FeatureCollection<Geometry, ProvincialFarmFeatureProperties> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 1,
      geometry: { type: 'Point', coordinates: [19.44, -33.65] },
      properties: {
        PRCL_KEY: 'C08500000000012300001',
        FARM_NAME: 'HEX VALLEY ESTATE',
        PORTION_NO: '1/123',
        RD_name: 'WORCESTER',
        DISTRICT: 'Cape Winelands',
        MUNICNAME: 'Breede Valley',
        AREA_M2: 320_000,
      },
    },
  ],
};

const AUTHENTICATED_USER_CONTEXT = {
  user: { uid: 'farm-user-1', email: 'analyst@capewise.io' } as any,
  claims: { tenantId: 'tenant-farm', role: 'standard_user' } as any,
  loading: false,
  isAuthReady: true,
  googleAccessToken: null,
  signInWithGoogle: async () => {
    throw new Error('not implemented');
  },
  signUpWithEmail: async () => {},
  signInWithEmail: async () => {},
  logout: async () => {},
  isSuperAdmin: () => false,
  hasPermission: () => true,
  role: 'standard_user' as const,
  refreshCustomClaims: async () => {},
  logPermissionDeniedError: () => {},
};

afterEach(() => {
  setProvincialFarmSeedLoaderForTest(null);
});

describe('ProvincialFarmComplianceCard search error, retry & empty states', () => {
  it('renders an inline error alert with a working Retry button when searchFarms rejects', async () => {
    let attempts = 0;
    const mockSearch = async (query: string): Promise<ProvincialFarmRecord[]> => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('Chunk load failed');
      }
      assert.equal(query, 'KAROO');
      return [SAMPLE_MATCH];
    };

    await withDom('http://localhost:3000/app/parcel/wcgp-test', async ({ dom, container, render }) => {
      const { ProvincialFarmComplianceCard } = await import('@/components/property/ProvincialFarmComplianceCard');
      await render(
        React.createElement(ProvincialFarmComplianceCard, {
          parcel: SAMPLE_FARM_PARCEL,
          onSelectFarm: () => {},
          searchFarms: mockSearch,
        }),
      );

      const input = container.querySelector('#provincial-farm-search') as HTMLInputElement;
      assert.ok(input, 'Expected search input');

      const valueSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value',
      )?.set;
      await act(async () => {
        valueSetter?.call(input, 'KAROO');
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });

      const form = container.querySelector('form')!;
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });

      const errorBanner = container.querySelector('[data-testid="provincial-farm-search-error"]');
      assert.ok(errorBanner, 'Expected inline error banner when search rejects');
      assert.equal(errorBanner.getAttribute('role'), 'alert');
      assert.ok(errorBanner.textContent?.includes('Unable to load the Western Cape farm directory'));

      const retryButton = Array.from(errorBanner.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Retry Search'),
      );
      assert.ok(retryButton, 'Expected Retry Search button in error banner');

      await act(async () => {
        retryButton.click();
      });

      assert.equal(attempts, 2, 'Clicking Retry Search must re-invoke searchFarms');
      assert.equal(
        container.querySelector('[data-testid="provincial-farm-search-error"]'),
        null,
        'Error banner must clear after successful retry',
      );
      assert.ok(
        container.textContent?.includes('KAROO SPRINGS'),
        'Recovered search result must render after retry',
      );
    });
  });

  it('shows inline error alert on loadSeedCollection rejection and recovers when clicking Retry Search', async () => {
    let shouldFail = true;
    setProvincialFarmSeedLoaderForTest(async () => {
      if (shouldFail) {
        throw new Error('Failed to fetch dynamically imported module');
      }
      return SAMPLE_COLLECTION;
    });

    await withDom('http://localhost:3000/app/parcel/wcgp-test', async ({ dom, container, render }) => {
      const { ProvincialFarmComplianceCard } = await import('@/components/property/ProvincialFarmComplianceCard');
      await render(
        React.createElement(ProvincialFarmComplianceCard, {
          parcel: SAMPLE_FARM_PARCEL,
          onSelectFarm: () => {},
        }),
      );

      const input = container.querySelector('#provincial-farm-search') as HTMLInputElement;
      const form = input.closest('form') as HTMLFormElement;
      assert.ok(input && form, 'Search input and form must render');

      const valueSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value',
      )?.set;
      await act(async () => {
        valueSetter?.call(input, 'HEX VALLEY');
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });

      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });

      const errorBanner = container.querySelector('[data-testid="provincial-farm-search-error"]');
      assert.ok(errorBanner, 'Inline error alert must appear when loadSeedCollection rejects');
      assert.equal(errorBanner.getAttribute('role'), 'alert');
      assert.ok(
        errorBanner.textContent?.includes('Unable to load the Western Cape farm directory'),
        'Error alert must show plain user-facing error copy',
      );

      const retryButton = Array.from(errorBanner.querySelectorAll('button')).find((btn) =>
        btn.textContent?.includes('Retry Search'),
      );
      assert.ok(retryButton, 'Retry Search button must be rendered inside error alert');

      shouldFail = false;
      await act(async () => {
        retryButton.click();
      });

      assert.equal(
        container.querySelector('[data-testid="provincial-farm-search-error"]'),
        null,
        'Error alert must clear after successful retry',
      );
      assert.ok(
        container.textContent?.includes('HEX VALLEY ESTATE'),
        'Matching farm result must render after retry succeeds',
      );
    });
  });

  it('renders an empty-results message when search returns zero matches', async () => {
    setProvincialFarmSeedLoaderForTest(async () => SAMPLE_COLLECTION);

    await withDom('http://localhost:3000/app/parcel/wcgp-test', async ({ dom, container, render }) => {
      const { ProvincialFarmComplianceCard } = await import('@/components/property/ProvincialFarmComplianceCard');
      await render(
        React.createElement(ProvincialFarmComplianceCard, {
          parcel: SAMPLE_FARM_PARCEL,
          onSelectFarm: () => {},
        }),
      );

      // Empty state should not appear before the first search
      assert.equal(container.querySelector('[data-testid="provincial-farm-search-empty"]'), null);

      const input = container.querySelector('#provincial-farm-search') as HTMLInputElement;
      const valueSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value',
      )?.set;
      await act(async () => {
        valueSetter?.call(input, 'NONEXISTENT-FARM-999');
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });

      const form = container.querySelector('form')!;
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });

      const emptyBanner = container.querySelector('[data-testid="provincial-farm-search-empty"]');
      assert.ok(emptyBanner, 'Expected empty-results banner after zero-match search');
      assert.equal(emptyBanner.getAttribute('role'), 'status');
      assert.ok(emptyBanner.textContent?.includes('No Western Cape farms matched'));
      assert.ok(emptyBanner.textContent?.includes('NONEXISTENT-FARM-999'));
    });
  });
});

describe('ParcelDetailPage provincial farm seal API routing & 401/402 handling', () => {
  it('routes provincial farm export to POST /api/planning/dossier/generate and handles 200, 401, and 402', async () => {
    const originalFetch = globalThis.fetch;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;

    let downloadCount = 0;
    let mockStatus = 200;
    const dossierRequests: Array<{ url: string; body: any }> = [];

    URL.createObjectURL = () => {
      downloadCount += 1;
      return `blob:test-${downloadCount}`;
    };
    URL.revokeObjectURL = () => {};

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/planning/dossier/generate')) {
        dossierRequests.push({
          url,
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        if (mockStatus === 401) {
          return new Response(JSON.stringify({ error: 'Unauthorized' }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (mockStatus === 402) {
          return new Response(
            JSON.stringify({
              error: 'Active workspace subscription or parcel unlock required.',
              code: 'SUBSCRIPTION_REQUIRED',
              upgradeUrl: '/app/settings?tab=billing',
            }),
            { status: 402, headers: { 'content-type': 'application/json' } },
          );
        }
        const pdfBase64 = Buffer.from('%PDF-1.7\n%%EOF').toString('base64');
        return new Response(
          JSON.stringify({
            success: true,
            jurisdictionMode: 'provincial_farm',
            dossierId: 'CW-FARM-CW-ABCD1234',
            shortCode: 'CW-ABCD1234',
            sha256Digest: 'A'.repeat(64),
            filename: 'karoo-land-advisory-provincial-farm-dossier-W053C009000000000162000440.pdf',
            pdfBase64,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ places: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withDom(
        'http://localhost:3000/app/parcel/wcgp-W053C009000000000162000440',
        async ({ container, render }) => {
          const [{ ParcelDetailPage }, { ToastProvider }] = await Promise.all([
            import('@/pages/app/ParcelDetailPage'),
            import('@/components/ui/Toast'),
          ]);
          await render(
            React.createElement(
              AuthContext.Provider,
              { value: AUTHENTICATED_USER_CONTEXT },
              React.createElement(
                ConnectionHealthProvider,
                null,
                React.createElement(
                  CompareProvider,
                  null,
                  React.createElement(
                    ToastProvider,
                    null,
                    React.createElement(
                      MemoryRouter,
                      { initialEntries: ['/app/parcel/wcgp-W053C009000000000162000440'] },
                      React.createElement(
                        Routes,
                        null,
                        React.createElement(Route, {
                          path: '/app/parcel/:parcelId',
                          element: React.createElement(ParcelDetailPage, {
                            fetchParcelById: async () => SAMPLE_FARM_PARCEL as any,
                          }),
                        }),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          );

          // Wait for parcel lookup effect to settle
          await act(async () => {
            await new Promise((r) => setTimeout(r, 30));
          });

          const findDownloadBtn = () =>
            Array.from(container.querySelectorAll('button')).find((b) =>
              b.textContent?.includes('Download Feasibility Dossier'),
            );

          const downloadBtn = findDownloadBtn();
          assert.ok(downloadBtn, 'Expected Download Feasibility Dossier button');

          // 1. 200 OK -> calls server sealing endpoint and triggers PDF download
          mockStatus = 200;
          await act(async () => {
            downloadBtn.click();
            await new Promise((r) => setTimeout(r, 30));
          });
          assert.equal(dossierRequests.length, 1);
          assert.equal(dossierRequests[0].body.jurisdictionMode, 'provincial_farm');
          assert.equal(dossierRequests[0].body.PRCL_KEY, 'W053C009000000000162000440');
          assert.equal(downloadCount, 1, 'Expected certified PDF download on 200');
          assert.equal(container.querySelector('[data-testid="dossier-export-access-notice"]'), null);

          // 2. 401 Unauthorized -> shows sign-in guidance and does NOT download
          mockStatus = 401;
          await act(async () => {
            downloadBtn.click();
            await new Promise((r) => setTimeout(r, 30));
          });
          assert.equal(downloadCount, 1, 'Must not download a PDF on 401');
          const authNotice = container.querySelector('[data-testid="dossier-export-access-notice"]');
          assert.ok(authNotice, 'Expected actionable sign-in notice on 401');
          assert.ok(authNotice.textContent?.includes('Sign in'));

          // 3. 402 Payment Required -> shows billing guidance and does NOT download
          mockStatus = 402;
          await act(async () => {
            downloadBtn.click();
            await new Promise((r) => setTimeout(r, 30));
          });
          assert.equal(downloadCount, 1, 'Must not download a PDF on 402');
          const billingNotice = container.querySelector('[data-testid="dossier-export-access-notice"]');
          assert.ok(billingNotice, 'Expected actionable billing notice on 402');
          assert.ok(billingNotice.textContent?.includes('Review Billing & Plans'));
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });
});

after(async () => {
  try {
    await terminate(db);
  } catch {
    // Ignore teardown errors when Firestore was not initialized
  }
});
