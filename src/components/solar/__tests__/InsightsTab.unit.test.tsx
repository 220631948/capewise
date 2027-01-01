/**
 * ============================================================
 * FILE: src/components/solar/__tests__/InsightsTab.unit.test.tsx
 * PURPOSE:
 *   Unit tests for InsightsTab verifying live dispatch + financing API calls,
 *   plain PDF report decoding/download via /api/solar/reports/dossier,
 *   removal of Trends/OQ4/D-22/D-23/D-24 and internal ticket IDs, and
 *   dispatching COMMERCIAL_CHECKOUT_EVENT for non-entitled sealed reports.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { COMMERCIAL_CHECKOUT_EVENT } from '@/layouts/useCommercialCheckoutRouting';
import { TwoBranchComparisonService } from '@/services/solar/twoBranchComparisonService';
import { SolarFinancingEngine } from '@/services/solar/solarFinancingEngine';
import { createSolarDossierHandler } from '@/services/solar/solarReportHandlers';
import {
  SolarSiteService,
  handleListSolarSitesRequest,
  handleUpdateSolarSiteRequest,
} from '@/services/solar/SolarSiteService';
import type { SubscriptionRecord } from '@/services/billing/types';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';

function createInProcessSealStore(subscriptions: Record<string, SubscriptionRecord>) {
  const saved: any[] = [];
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        set: async (data: any, opts?: { merge?: boolean }) => {
          if (name === 'subscriptions') {
            subscriptions[id] = opts?.merge && subscriptions[id] ? { ...subscriptions[id], ...data } : { ...data };
            return;
          }
          saved.push(data);
        },
        get: async () => {
          if (name === 'subscriptions' && subscriptions[id]) {
            return { exists: true, data: () => ({ ...subscriptions[id] }) };
          }
          return { exists: false, data: () => undefined };
        },
        _collection: name,
        _id: id,
      }),
      where: () => ({}),
    }),
    runTransaction: async <T,>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (docRef: any) => docRef.get(),
        set: (docRef: any, data: any, opts?: any) => docRef.set(data, opts),
        update: (docRef: any, patch: any) => docRef.set(patch, { merge: true }),
      };
      return fn(tx);
    },
  };
  return { saved, subscriptions, db };
}

function invokeExpressHandler(
  handler: (req: any, res: any) => Promise<void>,
  req: any
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    let statusCode = 200;
    const res = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(payload: any) {
        resolve({ status: statusCode, body: payload });
        return res;
      },
    };
    handler(req, res).catch(reject);
  });
}

async function withInsightsDom(
  fetchImpl: typeof fetch,
  fn: (ctx: { dom: JSDOM; container: HTMLElement; downloads: Array<{ filename: string; size: number }> }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/solar',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevFetch = globalThis.fetch;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  const downloads: Array<{ filename: string; size: number }> = [];
  const blobSizes = new Map<string, number>();

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = fetchImpl;

  URL.createObjectURL = (blob: Blob) => {
    const url = `blob:test-${blobSizes.size + 1}`;
    blobSizes.set(url, blob.size);
    return url;
  };
  URL.revokeObjectURL = () => {};

  const origAnchorClick = dom.window.HTMLAnchorElement.prototype.click;
  dom.window.HTMLAnchorElement.prototype.click = function clickSpy(this: HTMLAnchorElement) {
    downloads.push({
      filename: this.download,
      size: blobSizes.get(this.href) ?? 0,
    });
  };

  const { createRoot } = await import('react-dom/client');
  const { InsightsTab } = await import('@/components/solar/InsightsTab');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/solar'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/app/solar',
              element: React.createElement(InsightsTab),
            })
          )
        )
      );
    });

    await fn({ dom, container, downloads });
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.window.HTMLAnchorElement.prototype.click = origAnchorClick;
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('InsightsTab', () => {
  it('runs live dispatch + financing APIs, downloads plain PDF, omits internal tags/Trends, and dispatches COMMERCIAL_CHECKOUT_EVENT for sealed report', async () => {
    const calledUrls: string[] = [];
    const sampleIntervals = TwoBranchComparisonService.generateSyntheticAnnualSeries().slice(0, 48);

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      calledUrls.push(url);
      const body = init?.body ? JSON.parse(String(init.body)) : {};

      if (url.includes('/api/solar/dispatch/compare')) {
        const result = TwoBranchComparisonService.compareBranches({
          siteId: body.siteId,
          intervals: sampleIntervals,
          pv: body.pv,
          battery: body.battery,
        });
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/solar/financing/calculate')) {
        const result = SolarFinancingEngine.runSensitivityAnalysis(body);
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/solar/reports/dossier')) {
        assert.equal(body.tier, 'PLAIN', 'Plain report download must request tier PLAIN');
        const fakePdfBase64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n').toString('base64');
        return new Response(
          JSON.stringify({
            status: 'ok',
            tier: 'PLAIN',
            dossierId: `dossier-${body.siteId}`,
            pdfBase64: fakePdfBase64,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    await withInsightsDom(mockFetch, async ({ dom, container, downloads }) => {
      const initialText = container.textContent ?? '';
      assert.ok(!initialText.includes('FEAT-COMM-001'), 'initial notice must not expose FEAT-COMM-001');
      assert.ok(!initialText.includes('P0-B'), 'initial notice must not expose P0-B');
      assert.ok(initialText.includes('Sealed reports require a paid plan'), 'must show self-serve upgrade notice');

      // Run assessment -> invokes live dispatch + financing endpoints
      const runButton = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Run Assessment')
      );
      assert.ok(runButton, 'Run Assessment button must render');

      await act(async () => {
        runButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      assert.ok(
        calledUrls.some((u) => u.includes('/api/solar/dispatch/compare')),
        'Must call POST /api/solar/dispatch/compare'
      );
      assert.equal(
        calledUrls.filter((u) => u.includes('/api/solar/financing/calculate')).length,
        2,
        'Must call POST /api/solar/financing/calculate for CoCT and Eskom branches'
      );

      const resultsText = container.textContent ?? '';
      assert.ok(!resultsText.includes('D-22/D-23'), 'must not expose D-22/D-23');
      assert.ok(!resultsText.includes('D-24'), 'must not expose D-24');
      assert.ok(!resultsText.includes('OQ4'), 'must not expose OQ4');
      assert.ok(!resultsText.includes('Trends'), 'placeholder Trends tab must be removed');
      assert.ok(!resultsText.includes('LIVE'), 'modelled results must not be badged LIVE');

      // Switch to Reports tab
      const reportsTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
        b.textContent?.includes('Reports')
      ) as HTMLButtonElement | undefined;
      assert.ok(reportsTab, 'Reports tab trigger must render after assessment completes');

      await act(async () => {
        reportsTab.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      const plainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Download Plain Report')
      );
      const sealedBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Upgrade for Sealed Report')
      );

      assert.ok(plainBtn && !plainBtn.disabled, 'Plain Report button must remain enabled');
      assert.ok(sealedBtn, 'Upgrade for Sealed Report button must render when non-entitled');
      assert.strictEqual(sealedBtn.disabled, false, 'Upgrade for Sealed Report button must NOT be disabled');

      // Trigger Plain Report download
      await act(async () => {
        plainBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      assert.ok(
        calledUrls.some((u) => u.includes('/api/solar/reports/dossier')),
        'Clicking Download Plain Report must call POST /api/solar/reports/dossier'
      );
      assert.equal(downloads.length, 1, 'Plain Report download must trigger a PDF download');
      assert.ok(downloads[0].filename.endsWith('.pdf'), 'Downloaded file must have .pdf extension');
      assert.ok(downloads[0].size > 0, 'Downloaded PDF blob must be non-empty');

      // Trigger Sealed Report checkout event when non-entitled
      const dispatchedEvents: unknown[] = [];
      const listener = (event: Event) => {
        dispatchedEvents.push((event as CustomEvent<unknown>).detail);
      };
      dom.window.addEventListener(COMMERCIAL_CHECKOUT_EVENT, listener);

      try {
        await act(async () => {
          sealedBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
      } finally {
        dom.window.removeEventListener(COMMERCIAL_CHECKOUT_EVENT, listener);
      }

      assert.deepStrictEqual(
        dispatchedEvents,
        [{ feature: 'solar_sealed_report' }],
        'Clicking Upgrade for Sealed Report must dispatch COMMERCIAL_CHECKOUT_EVENT with solar_sealed_report'
      );
    });
  });

  it('contract: invokes createSolarDossierHandler directly with PVGIS derivation for saved site and handles real HTTP 402 quota exhaustion', async () => {
    const sampleIntervals = TwoBranchComparisonService.generateSyntheticAnnualSeries().slice(0, 48);
    const dossierPayloads: Array<Record<string, unknown>> = [];
    const tenantId = 'tenant-pro-1';
    const reqAuth = {
      decodedToken: { uid: 'user-pro-1' },
      identity: { uid: 'user-pro-1', tenantId, role: 'standard_user' },
    };

    const siteService = new SolarSiteService();
    const seededSite = await siteService.createSite(tenantId, {
      name: 'Claremont House',
      primaryCrs: 'EPSG:32734',
      centerCoordinate: [18.4651, -33.9806],
      mainCircuitBreakerRatingKva: 13.8,
      // solarRadiationKwhM2Year intentionally omitted to verify PVGIS derivation
    });

    const sealStore = createInProcessSealStore({
      [tenantId]: {
        tenantId,
        planId: 'pro',
        status: 'active',
        exportQuota: 2,
        exportsUsed: 1,
        maxUsers: 5,
        monthlyPriceZar: 1499,
        currentPeriodStart: '2026-12-01T00:00:00.000Z',
        currentPeriodEnd: '2099-01-01T00:00:00.000Z',
        cancelAtPeriodEnd: false,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    });

    const pvgisCalls: Array<{ lat: number; lon: number }> = [];
    const dossierHandler = createSolarDossierHandler({
      getSealStoreDb: () => sealStore.db as any,
      getSite: (tId, sId) => siteService.getSite(tId, sId),
      fetchPvgisTmy: async (coords) => {
        pvgisCalls.push(coords);
        return { annualGhKwhM2: 1895 };
      },
      errorHandler: (res, err) => {
        res.status(err?.status || 500).json({ error: err?.message || 'Error', code: err?.code || 'ERROR' });
      },
    });

    const { auth } = await import('@/lib/firebase');
    const origCurrentUserDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      value: {
        getIdToken: async () => 'mock-session-credential',
      },
    });

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : {};

      if (url.includes('/api/billing/subscription')) {
        return new Response(
          JSON.stringify({ subscription: sealStore.subscriptions[tenantId] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/solar/sites') && method === 'GET') {
        const result = await invokeExpressHandler(
          (req, res) => handleListSolarSitesRequest(req as ExpressRequest, res as ExpressResponse, siteService),
          { auth: reqAuth }
        );
        return new Response(JSON.stringify(result.body), {
          status: result.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/solar/dispatch/compare')) {
        const result = TwoBranchComparisonService.compareBranches({
          siteId: body.siteId,
          intervals: sampleIntervals,
          pv: body.pv,
          battery: body.battery,
        });
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/solar/financing/calculate')) {
        const result = SolarFinancingEngine.runSensitivityAnalysis(body);
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/solar/reports/dossier')) {
        dossierPayloads.push(body);
        const result = await invokeExpressHandler(dossierHandler, {
          body: { ...body, intervals: sampleIntervals },
          query: {},
          auth: reqAuth,
        });
        return new Response(JSON.stringify(result.body), {
          status: result.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    try {
      await withInsightsDom(mockFetch, async ({ dom, container, downloads }) => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 30));
        });

        const siteSelect = container.querySelector('#insights-site-select') as HTMLSelectElement | null;
        assert.ok(siteSelect, 'Captured site selector must render when sites are returned');
        assert.equal(siteSelect.value, seededSite.id);

        const breakerInput = container.querySelector('#insights-breaker-kva') as HTMLInputElement | null;
        assert.ok(breakerInput, 'Main circuit breaker input must render');
        assert.equal(breakerInput.value, '13.8', 'Breaker rating must be prefilled from selectedSite');

        const runButton = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Run Assessment')
        );
        assert.ok(runButton);

        await act(async () => {
          runButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 30));
        });

        const reportsTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
          b.textContent?.includes('Reports')
        ) as HTMLButtonElement | undefined;
        assert.ok(reportsTab);

        await act(async () => {
          reportsTab.click();
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });

        const sealedBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Download Sealed Report')
        );
        assert.ok(sealedBtn, 'Entitled user must see Download Sealed Report button');

        // 1st click: invokes real createSolarDossierHandler -> derives irradiance via PVGIS -> HTTP 200 sealed PDF
        await act(async () => {
          sealedBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 80));
        });

        assert.equal(dossierPayloads.length, 1);
        assert.equal(dossierPayloads[0].tier, 'SEALED');
        assert.equal(dossierPayloads[0].siteId, seededSite.id);
        assert.deepEqual(dossierPayloads[0].coordinates, [18.4651, -33.9806]);
        assert.equal(dossierPayloads[0].systemCapexZar, 140_000);
        assert.equal(dossierPayloads[0].mainCircuitBreakerRatingKva, 13.8);
        assert.deepEqual(pvgisCalls, [{ lat: -33.9806, lon: 18.4651 }]);
        assert.equal(sealStore.saved.length, 1, 'Real handler must persist one seal record');
        assert.equal(downloads.length, 1);
        assert.ok(downloads[0].size > 1000, 'Real sealed PDF must be non-empty');

        // 2nd click: real handler returns HTTP 402 QUOTA_EXHAUSTED -> dispatches COMMERCIAL_CHECKOUT_EVENT
        const dispatchedEvents: unknown[] = [];
        const listener = (event: Event) => {
          dispatchedEvents.push((event as CustomEvent<unknown>).detail);
        };
        dom.window.addEventListener(COMMERCIAL_CHECKOUT_EVENT, listener);

        try {
          await act(async () => {
            sealedBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          });
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 50));
          });
        } finally {
          dom.window.removeEventListener(COMMERCIAL_CHECKOUT_EVENT, listener);
        }

        assert.deepStrictEqual(
          dispatchedEvents,
          [{ feature: 'solar_sealed_report' }],
          'HTTP 402 on sealed download must trigger COMMERCIAL_CHECKOUT_EVENT'
        );
        assert.ok(
          (container.textContent ?? '').includes('exhausted'),
          'HTTP 402 error message must be surfaced in the Reports tab'
        );
      });
    } finally {
      if (origCurrentUserDescriptor) {
        Object.defineProperty(auth, 'currentUser', origCurrentUserDescriptor);
      }
    }
  });

  it('contract: prompts for missing breaker rating on legacy site, PATCHes site, handles PVGIS unavailable 400, and succeeds after manual radiation entry', async () => {
    const sampleIntervals = TwoBranchComparisonService.generateSyntheticAnnualSeries().slice(0, 48);
    const tenantId = 'tenant-legacy-1';
    const reqAuth = {
      decodedToken: { uid: 'user-legacy-1' },
      identity: { uid: 'user-legacy-1', tenantId, role: 'standard_user' },
    };

    const siteService = new SolarSiteService();
    const legacySite = await siteService.createSite(tenantId, {
      name: 'Legacy Newlands Roof',
      primaryCrs: 'EPSG:32734',
      centerCoordinate: [18.4612, -33.9774],
      // Neither breaker rating nor solar radiation saved
    });

    const sealStore = createInProcessSealStore({
      [tenantId]: {
        tenantId,
        planId: 'pro',
        status: 'active',
        exportQuota: 10,
        exportsUsed: 0,
        maxUsers: 5,
        monthlyPriceZar: 1499,
        currentPeriodStart: '2026-12-01T00:00:00.000Z',
        currentPeriodEnd: '2099-01-01T00:00:00.000Z',
        cancelAtPeriodEnd: false,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    });

    const patchBodies: Array<Record<string, unknown>> = [];
    const dossierHandler = createSolarDossierHandler({
      getSealStoreDb: () => sealStore.db as any,
      getSite: (tId, sId) => siteService.getSite(tId, sId),
      fetchPvgisTmy: async () => {
        throw new Error('NO_METEOROLOGICAL_DATA: PVGIS unreachable');
      },
      errorHandler: (res, err) => {
        res.status(err?.status || 500).json({ error: err?.message || 'Error', code: err?.code || 'ERROR' });
      },
    });

    const { auth } = await import('@/lib/firebase');
    const origCurrentUserDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      value: {
        getIdToken: async () => 'mock-session-credential',
      },
    });

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : {};

      if (url.includes('/api/billing/subscription')) {
        return new Response(
          JSON.stringify({ subscription: sealStore.subscriptions[tenantId] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/solar/sites') && method === 'GET') {
        const result = await invokeExpressHandler(
          (req, res) => handleListSolarSitesRequest(req as ExpressRequest, res as ExpressResponse, siteService),
          { auth: reqAuth }
        );
        return new Response(JSON.stringify(result.body), {
          status: result.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/solar/sites/') && method === 'PATCH') {
        patchBodies.push(body);
        const siteIdParam = decodeURIComponent(url.split('/api/solar/sites/')[1]);
        const result = await invokeExpressHandler(
          (req, res) => handleUpdateSolarSiteRequest(req as ExpressRequest, res as ExpressResponse, siteService),
          { auth: reqAuth, params: { siteId: siteIdParam }, body }
        );
        return new Response(JSON.stringify(result.body), {
          status: result.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/solar/dispatch/compare')) {
        const result = TwoBranchComparisonService.compareBranches({
          siteId: body.siteId,
          intervals: sampleIntervals,
          pv: body.pv,
          battery: body.battery,
        });
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/solar/financing/calculate')) {
        const result = SolarFinancingEngine.runSensitivityAnalysis(body);
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/solar/reports/dossier')) {
        const result = await invokeExpressHandler(dossierHandler, {
          body: { ...body, intervals: sampleIntervals },
          query: {},
          auth: reqAuth,
        });
        return new Response(JSON.stringify(result.body), {
          status: result.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    try {
      await withInsightsDom(mockFetch, async ({ dom, container, downloads }) => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 30));
        });

        const runButton = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Run Assessment')
        );
        assert.ok(runButton);

        await act(async () => {
          runButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 30));
        });

        const reportsTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
          b.textContent?.includes('Reports')
        ) as HTMLButtonElement | undefined;
        assert.ok(reportsTab);

        await act(async () => {
          reportsTab.click();
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });

        const sealedBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Download Sealed Report')
        );
        assert.ok(sealedBtn);

        // Attempt 1: missing breaker rating -> preflight blocks before calling backend
        await act(async () => {
          sealedBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        assert.ok(
          (container.textContent ?? '').includes('Main circuit breaker rating is required'),
          'Must prompt for missing breaker rating'
        );
        assert.equal(downloads.length, 0);

        // Enter breaker rating in preflight input
        const preflightBreaker = container.querySelector('#sealed-preflight-breaker') as HTMLInputElement | null;
        assert.ok(preflightBreaker, 'Preflight breaker input must render for legacy site');
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
        await act(async () => {
          setter?.call(preflightBreaker, '15');
          preflightBreaker.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        });

        // Attempt 2: PATCH persists breaker rating, then PVGIS unavailable -> 400 MISSING_SOLAR_RADIATION
        await act(async () => {
          sealedBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
        });

        assert.equal(patchBodies.length, 1);
        assert.deepEqual(patchBodies[0], { mainCircuitBreakerRatingKva: 15 });
        const persistedAfterFirst = await siteService.getSite(tenantId, legacySite.id);
        assert.equal(persistedAfterFirst?.mainCircuitBreakerRatingKva, 15);
        assert.equal(sealStore.saved.length, 0, 'Must fail closed without sealing demo defaults');
        assert.equal(downloads.length, 0);

        const preflightRadiation = container.querySelector('#sealed-preflight-radiation') as HTMLInputElement | null;
        assert.ok(preflightRadiation, 'Must render actionable manual radiation input after MISSING_SOLAR_RADIATION');

        // Enter manual radiation and retry
        await act(async () => {
          setter?.call(preflightRadiation, '1910');
          preflightRadiation.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        });

        await act(async () => {
          sealedBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 80));
        });

        assert.equal(patchBodies.length, 2);
        assert.deepEqual(patchBodies[1], { solarRadiationKwhM2Year: 1910 });
        const persistedAfterSecond = await siteService.getSite(tenantId, legacySite.id);
        assert.equal(persistedAfterSecond?.solarRadiationKwhM2Year, 1910);
        assert.equal(sealStore.saved.length, 1);
        assert.equal(downloads.length, 1);
      });
    } finally {
      if (origCurrentUserDescriptor) {
        Object.defineProperty(auth, 'currentUser', origCurrentUserDescriptor);
      }
    }
  });
});
