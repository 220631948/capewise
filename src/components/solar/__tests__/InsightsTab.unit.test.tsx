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

  it('loads saved sites via GET /api/solar/sites, pre-fills azimuth/tilt/suggested kWp, and sends real site.id to dispatch and dossier endpoints', async () => {
    const sampleIntervals = TwoBranchComparisonService.generateSyntheticAnnualSeries().slice(0, 48);
    let capturedDispatchBody: { siteId: string; pv: { systemCapacityKwp: number; tiltDegrees: number; azimuthDegrees: number } } | null = null;
    let capturedDossierBody: { siteId: string; tier: string } | null = null;

    const savedSite = {
      id: 'solar_site_claremont_99',
      tenantId: 'tenant_solar',
      name: 'Claremont Commercial Hub',
      erfNumber: 'ERF 4421',
      address: '22 Main Road, Claremont, Cape Town',
      primaryCrs: 'EPSG:32734' as const,
      centerCoordinate: [18.4648, -33.9806] as [number, number],
      totalRoofAreaM2: 200,
      createdAt: '2026-12-25T10:00:00Z',
      updatedAt: '2026-12-25T10:00:00Z',
      roofCaptures: [
        {
          id: 'roof_north_1',
          name: 'North Main Plane',
          coordinates: [
            [
              [18.4647, -33.9805],
              [18.4649, -33.9805],
              [18.4649, -33.9807],
              [18.4647, -33.9807],
              [18.4647, -33.9805],
            ] as [number, number][],
          ],
          estimatedAreaM2: 200,
          pitchDegrees: 24,
          azimuthDegrees: 18,
          crs: 'EPSG:32734' as const,
          provenance: 'USER_AUTHORED' as const,
          createdAt: '2026-12-25T10:00:00Z',
        },
      ],
    };

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = init?.body ? JSON.parse(String(init.body)) : {};

      if (url.includes('/api/solar/sites')) {
        return new Response(JSON.stringify({ sites: [savedSite] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/solar/dispatch/compare')) {
        capturedDispatchBody = body;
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
        capturedDossierBody = body;
        const fakePdfBase64 = Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64');
        return new Response(
          JSON.stringify({ status: 'ok', tier: body.tier, dossierId: `dossier-${body.siteId}`, pdfBase64: fakePdfBase64 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    await withInsightsDom(mockFetch, async ({ dom, container }) => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      const selector = container.querySelector('#insights-site-selector') as HTMLSelectElement | null;
      assert.ok(selector, 'Saved Site selector must render');
      assert.equal(selector.value, 'solar_site_claremont_99', 'Must auto-select saved site');

      const kwpInput = container.querySelector('#insights-system-kwp') as HTMLInputElement;
      const tiltInput = container.querySelector('#insights-tilt') as HTMLInputElement;
      const azimuthInput = container.querySelector('#insights-azimuth') as HTMLInputElement;

      assert.equal(Number(kwpInput.value), 28, '200 m² roof must suggest 28 kWp');
      assert.equal(Number(tiltInput.value), 24, 'Tilt must pre-fill from roof pitch (24°)');
      assert.equal(Number(azimuthInput.value), 18, 'Azimuth must pre-fill from roof azimuth (18°)');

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

      assert.ok(capturedDispatchBody, 'Dispatch compare must be called');
      assert.equal(capturedDispatchBody.siteId, 'solar_site_claremont_99', 'Dispatch must send real saved site.id');
      assert.equal(capturedDispatchBody.pv.systemCapacityKwp, 28);
      assert.equal(capturedDispatchBody.pv.tiltDegrees, 24);
      assert.equal(capturedDispatchBody.pv.azimuthDegrees, 18);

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

      const plainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Download Plain Report')
      );
      assert.ok(plainBtn);

      await act(async () => {
        plainBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      assert.ok(capturedDossierBody, 'Dossier endpoint must be called');
      assert.equal(capturedDossierBody.siteId, 'solar_site_claremont_99', 'PDF dossier must send real saved site.id');
    });
  });

  it('displays Unlinked Quick Estimate prompt when workspace has no saved sites', async () => {
    const mockFetch: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/solar/sites')) {
        return new Response(JSON.stringify({ sites: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    await withInsightsDom(mockFetch, async ({ container }) => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      const text = container.textContent ?? '';
      assert.ok(text.includes('Unlinked Quick Estimate'), 'Must display Unlinked Quick Estimate fallback');
      assert.ok(
        text.includes('Save a rooftop site in the Sites tab before generating formal'),
        'Must prompt analyst to save a site before generating formal dossiers'
      );
    });
  });
});
