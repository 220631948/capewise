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
        assert.deepEqual(
          body.coordinates,
          [18.4241, -33.9249],
          'Dossier request must forward site coordinates [lng, lat]'
        );
        assert.equal(
          body.systemCapexZar,
          140_000,
          'Dossier request must forward systemCapexZar computed by estimateSystemCapexZar (5 kWp + 10 kWh = R140,000)'
        );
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

  it('sends active site coordinates and estimatedCapexZar on sealed download and dispatches COMMERCIAL_CHECKOUT_EVENT on HTTP 402', async () => {
    const sampleIntervals = TwoBranchComparisonService.generateSyntheticAnnualSeries().slice(0, 48);
    const dossierPayloads: Array<Record<string, unknown>> = [];
    let dossierAttempt = 0;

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
      const body = init?.body ? JSON.parse(String(init.body)) : {};

      if (url.includes('/api/billing/subscription')) {
        return new Response(
          JSON.stringify({
            subscription: {
              planId: 'pro',
              status: 'active',
              exportsUsed: 1,
              exportQuota: 25,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/solar/sites')) {
        return new Response(
          JSON.stringify({
            sites: [
              {
                id: 'solar_site_claremont',
                tenantId: 'tenant-pro-1',
                name: 'Claremont House',
                primaryCrs: 'EPSG:32734',
                centerCoordinate: [18.4651, -33.9806],
                roofCaptures: [],
                totalRoofAreaM2: 72,
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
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
        dossierAttempt += 1;
        if (dossierAttempt === 1) {
          const fakePdfBase64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n').toString('base64');
          return new Response(
            JSON.stringify({
              status: 'ok',
              tier: 'SEALED',
              dossierId: `dossier-${body.siteId}`,
              pdfBase64: fakePdfBase64,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            error: "Monthly quota of 25 for 'solar-sealed-dossier' has been exhausted",
            code: 'QUOTA_EXHAUSTED',
          }),
          { status: 402, headers: { 'Content-Type': 'application/json' } }
        );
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
        assert.equal(siteSelect.value, 'solar_site_claremont');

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

        // 1st click: succeeds and propagates real coordinates + estimatedCapexZar (5*15000 + 10*6500 = 140000)
        await act(async () => {
          sealedBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 30));
        });

        assert.equal(dossierPayloads.length, 1);
        assert.equal(dossierPayloads[0].tier, 'SEALED');
        assert.equal(dossierPayloads[0].siteId, 'solar_site_claremont');
        assert.deepEqual(dossierPayloads[0].coordinates, [18.4651, -33.9806]);
        assert.equal(dossierPayloads[0].systemCapexZar, 140_000);
        assert.equal(downloads.length, 1);

        // 2nd click: server returns HTTP 402 -> dispatches COMMERCIAL_CHECKOUT_EVENT and surfaces alert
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
            await new Promise((resolve) => setTimeout(resolve, 30));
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
});
