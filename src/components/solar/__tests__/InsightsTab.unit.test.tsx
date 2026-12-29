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
import { LoadImportService } from '@/services/solar/loadImportService';
import { TARIFF_PLANS_REGISTRY } from '@/services/solar/tariffPlanStore';
import { assessPermissions } from '@/services/solar/solarPermissionsService';
import { checkTariffStaleness } from '@/services/solar/tariffStalenessMonitor';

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

  it('wires saved sites, CSV load upload, COMMERCIAL_SMALL TOU tariffs + staleness, and SSEG card into dispatch and dossier', async () => {
    let capturedDispatchBody: any = null;
    let capturedDossierBody: any = null;
    let capturedPermissionsBody: any = null;
    const parseCalls: any[] = [];

    const savedSites = [
      {
        id: 'site_kloof_commercial_1',
        tenantId: 'tenant_1',
        name: 'Kloof Street Commercial Hub',
        address: '142 Kloof Street, Gardens',
        erfNumber: 'ERF 8921',
        primaryCrs: 'EPSG:32734',
        centerCoordinate: [18.41, -33.93],
        totalRoofAreaM2: 420,
        createdAt: '2026-11-01T00:00:00Z',
        updatedAt: '2026-11-01T00:00:00Z',
        roofCaptures: [
          {
            id: 'roof_1',
            name: 'North Warehouse Pitch',
            coordinates: [[[18.41, -33.93], [18.411, -33.93], [18.411, -33.931], [18.41, -33.93]]],
            estimatedAreaM2: 420,
            pitchDegrees: 24,
            azimuthDegrees: 12,
            crs: 'EPSG:32734',
            provenance: 'USER_AUTHORED',
            createdAt: '2026-11-01T00:00:00Z',
          },
        ],
      },
    ];

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = init?.body ? JSON.parse(String(init.body)) : {};

      if (url.includes('/api/solar/sites')) {
        return new Response(JSON.stringify({ sites: savedSites }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/solar/tariffs/plans')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            plans: Object.values(TARIFF_PLANS_REGISTRY),
            retrievedAt: '2026-12-28T00:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/solar/tariffs/staleness')) {
        const warnings = checkTariffStaleness(new Date('2026-12-28T00:00:00Z').getTime());
        return new Response(
          JSON.stringify({
            status: 'ok',
            checkedAt: '2026-12-28T00:00:00.000Z',
            warnings,
            warningCount: warnings.length,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/solar/load/parse')) {
        parseCalls.push(body);
        const parsed = LoadImportService.parseLoadCsv(body.csvContent, {
          intervalUnit: body.intervalUnit,
        });
        return new Response(JSON.stringify(parsed), {
          status: parsed.valid ? 200 : 422,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/solar/permissions/assess')) {
        capturedPermissionsBody = body;
        const checklist = assessPermissions({
          siteId: body.siteId,
          suburb: body.suburb || 'unspecified',
          inverterCapacityKva: body.inverterCapacityKva,
          mainCircuitBreakerRatingKva: body.mainCircuitBreakerRatingKva,
          exportIntended: Boolean(body.exportIntended),
          offGrid: Boolean(body.offGrid),
          heritageProtectionZone: Boolean(body.heritageProtectionZone),
          ...(body.structureAgeYears !== undefined ? { structureAgeYears: body.structureAgeYears } : {}),
          distributor: body.distributor,
        });
        return new Response(
          JSON.stringify({
            status: 'ok',
            siteId: body.siteId,
            checklist,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/solar/dispatch/compare')) {
        capturedDispatchBody = body;
        const result = TwoBranchComparisonService.compareBranches({
          siteId: body.siteId,
          intervals: body.intervals,
          pv: body.pv,
          battery: body.battery,
          tariffClass: body.tariffClass,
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

    await withInsightsDom(mockFetch, async ({ dom, container }) => {
      // Wait for mount fetches (sites, tariff plans, staleness)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
      });

      // 1. Saved site prefilled tilt (24) & azimuth (12)
      const tiltInput = container.querySelector('#insights-tilt') as HTMLInputElement;
      const azimuthInput = container.querySelector('#insights-azimuth') as HTMLInputElement;
      assert.equal(tiltInput.value, '24', 'Saved site must prefill roof tilt');
      assert.equal(azimuthInput.value, '12', 'Saved site must prefill roof azimuth');

      // 2. Tariff staleness status displayed & select COMMERCIAL_SMALL
      assert.ok(
        container.textContent?.includes('Tariff schedule freshness notice'),
        'Must display tariff staleness status from GET /api/solar/tariffs/staleness'
      );

      const tariffSelect = container.querySelector('#insights-tariff-class') as HTMLSelectElement;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')?.set;
        setter?.call(tariffSelect, 'COMMERCIAL_SMALL');
        tariffSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });

      assert.ok(
        container.textContent?.includes('City of Cape Town Small Power TOU'),
        'Selecting COMMERCIAL_SMALL must display CoCT Small Power TOU schedule'
      );
      assert.ok(
        container.textContent?.includes('Eskom Miniflex Low Voltage TOU'),
        'Selecting COMMERCIAL_SMALL must display Eskom Miniflex TOU schedule'
      );

      // 3. Upload invalid CSV first to verify row-level error feedback
      const fileInput = container.querySelector('#insights-load-csv') as HTMLInputElement;
      const badCsv = 'timestamp,kwh\n2026-01-01T00:00:00Z,-5.0\n';
      const badFile = { name: 'bad-load.csv', text: async () => badCsv };
      Object.defineProperty(fileInput, 'files', { value: [badFile], configurable: true });
      await act(async () => {
        fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      assert.ok(
        container.textContent?.includes('Row 2 (consumption)'),
        'Invalid CSV must render row-level error feedback'
      );

      // 4. Upload valid CSV and verify parsed summary metrics
      const validCsv = [
        'timestamp,kwh',
        '2026-01-01T08:00:00Z,12.5',
        '2026-01-01T09:00:00Z,18.0',
        '2026-01-01T10:00:00Z,15.5',
      ].join('\n');
      const goodFile = { name: 'meter-jan.csv', text: async () => validCsv };
      Object.defineProperty(fileInput, 'files', { value: [goodFile], configurable: true });
      await act(async () => {
        fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      assert.equal(parseCalls.length, 2, 'Must call POST /api/solar/load/parse for both uploads');
      assert.ok(
        container.textContent?.includes('Loaded meter-jan.csv'),
        'Must show parsed CSV filename and summary metrics'
      );

      // 5. Fill SSEG card (HPOZ + breaker + age) and submit
      const breakerInput = container.querySelector('#sseg-breaker-kva') as HTMLInputElement;
      const ageInput = container.querySelector('#sseg-structure-age') as HTMLInputElement;
      const hpozCheckbox = container.querySelector('#sseg-hpoz') as HTMLInputElement;

      await act(async () => {
        const inputSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
        inputSetter?.call(breakerInput, '25');
        breakerInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        inputSetter?.call(ageInput, '72');
        ageInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        hpozCheckbox.click();
      });

      const ssegForm = breakerInput.closest('form')!;
      await act(async () => {
        ssegForm.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      assert.ok(capturedPermissionsBody, 'Submitting SSEG card must call POST /api/solar/permissions/assess');
      assert.equal(capturedPermissionsBody.siteId, 'site_kloof_commercial_1');
      assert.equal(capturedPermissionsBody.mainCircuitBreakerRatingKva, 25);
      assert.equal(capturedPermissionsBody.heritageProtectionZone, true);
      assert.equal(capturedPermissionsBody.structureAgeYears, 72);
      assert.ok(
        container.textContent?.includes('PROPOSED_REFERENCE'),
        'SSEG checklist must display PROPOSED_REFERENCE advisory tags'
      );
      assert.ok(
        container.textContent?.includes('Heritage Western Cape'),
        'HPOZ / >60yr trigger must display Heritage Western Cape reference'
      );

      // 6. Run assessment -> verify real siteId, COMMERCIAL_SMALL, and mapped CSV intervals
      const runButton = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Run Assessment')
      )!;
      await act(async () => {
        runButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
      });

      assert.ok(capturedDispatchBody, 'Must call POST /api/solar/dispatch/compare');
      assert.equal(capturedDispatchBody.siteId, 'site_kloof_commercial_1', 'Must pass real saved siteId');
      assert.equal(capturedDispatchBody.tariffClass, 'COMMERCIAL_SMALL', 'Must pass selected COMMERCIAL_SMALL tariffClass');
      assert.equal(capturedDispatchBody.intervals.length, 3, 'Must pass parsed CSV intervals');
      assert.equal(capturedDispatchBody.intervals[0].loadKwh, 12.5, 'Must map consumptionKwh to loadKwh');
      assert.equal(capturedDispatchBody.intervals[1].loadKwh, 18.0);

      // 7. Download Plain Report -> verify permissionsInput & tariffClass & siteId propagate to dossier
      const reportsTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
        b.textContent?.includes('Reports')
      ) as HTMLButtonElement;
      await act(async () => {
        reportsTab.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      const plainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Download Plain Report')
      )!;
      await act(async () => {
        plainBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      assert.ok(capturedDossierBody, 'Must call POST /api/solar/reports/dossier');
      assert.equal(capturedDossierBody.siteId, 'site_kloof_commercial_1');
      assert.equal(capturedDossierBody.tariffClass, 'COMMERCIAL_SMALL');
      assert.equal(capturedDossierBody.permissionsInput.mainCircuitBreakerRatingKva, 25);
      assert.equal(capturedDossierBody.permissionsInput.heritageProtectionZone, true);
      assert.equal(capturedDossierBody.permissionsInput.structureAgeYears, 72);
    });
  });

  it('hands off a selected saved site from SitesTab to InsightsTab via SolarPage', async () => {
    const savedSite = {
      id: 'site_shared_handoff_1',
      tenantId: 'tenant_1',
      name: 'Woodstock Industrial Roof',
      address: '88 Albert Road, Woodstock',
      erfNumber: 'ERF 4410',
      primaryCrs: 'EPSG:32734',
      centerCoordinate: [18.445, -33.927],
      totalRoofAreaM2: 750,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      roofCaptures: [
        {
          id: 'roof_woodstock_1',
          name: 'Main North Span',
          coordinates: [[[18.445, -33.927], [18.446, -33.927], [18.446, -33.928], [18.445, -33.927]]],
          estimatedAreaM2: 750,
          pitchDegrees: 18,
          azimuthDegrees: 5,
          crs: 'EPSG:32734',
          provenance: 'USER_AUTHORED',
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
    };

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/solar/screening')) {
        return new Response(JSON.stringify({ status: 'ok', metrics: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/solar/sites')) {
        return new Response(JSON.stringify({ sites: [savedSite] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/solar/tariffs/plans')) {
        return new Response(JSON.stringify({ status: 'ok', plans: Object.values(TARIFF_PLANS_REGISTRY) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/solar',
    });
    const prevGlobals: Record<string, unknown> = {
      window: globalThis.window,
      document: globalThis.document,
      EventTarget: globalThis.EventTarget,
      Event: globalThis.Event,
      CustomEvent: globalThis.CustomEvent,
      HTMLElement: globalThis.HTMLElement,
      Element: globalThis.Element,
      Node: globalThis.Node,
      getComputedStyle: globalThis.getComputedStyle,
      requestAnimationFrame: globalThis.requestAnimationFrame,
      cancelAnimationFrame: globalThis.cancelAnimationFrame,
      fetch: globalThis.fetch,
      IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
    };

    Object.assign(globalThis, {
      window: dom.window,
      document: dom.window.document,
      EventTarget: dom.window.EventTarget,
      Event: dom.window.Event,
      CustomEvent: dom.window.CustomEvent,
      HTMLElement: dom.window.HTMLElement,
      Element: dom.window.Element,
      Node: dom.window.Node,
      getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
      requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number,
      cancelAnimationFrame: (id: number) => clearTimeout(id),
      fetch: mockFetch,
      IS_REACT_ACT_ENVIRONMENT: true,
    });

    const { createRoot } = await import('react-dom/client');
    const { SolarPage } = await import('@/pages/app/SolarPage');
    const container = dom.window.document.getElementById('app') as HTMLElement;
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
                element: React.createElement(SolarPage),
              })
            )
          )
        );
      });

      const sitesTab = (Array.from(container.querySelectorAll('button[role="tab"]')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Sites')
      );
      assert.ok(sitesTab, 'Sites tab trigger must render');

      await act(async () => {
        sitesTab.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      assert.ok(container.textContent?.includes('Woodstock Industrial Roof'), 'SitesTab must render saved site');

      const analyzeBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Analyze in Insights')
      );
      assert.ok(analyzeBtn, 'Analyze in Insights handoff button must render');

      await act(async () => {
        analyzeBtn.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

      const tiltInput = container.querySelector('#insights-tilt') as HTMLInputElement | null;
      const azimuthInput = container.querySelector('#insights-azimuth') as HTMLInputElement | null;
      assert.ok(tiltInput && azimuthInput, 'InsightsTab must mount after Analyze in Insights click');
      assert.equal(tiltInput.value, '18', 'InsightsTab must inherit site roof tilt');
      assert.equal(azimuthInput.value, '5', 'InsightsTab must inherit site roof azimuth');
      assert.ok(
        container.textContent?.includes('site_shared_handoff_1'),
        'InsightsTab must show handed-off saved siteId'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      Object.assign(globalThis, prevGlobals);
      dom.window.close();
    }
  });
});
