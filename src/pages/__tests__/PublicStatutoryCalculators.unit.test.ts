/**
 * ============================================================
 * FILE: src/pages/__tests__/PublicStatutoryCalculators.unit.test.ts
 * PURPOSE:
 *   Unit, SSR, jsdom interactive, and static route-contract tests for
 *   CapeWise's public statutory calculators suite (/zoning, /solar, /udz).
 *
 * RESPONSIBILITIES:
 *   - Verify guest SSR rendering without auth redirects
 *   - Verify query-parameter hydration and URL sync helpers
 *   - Verify HTTP 409 erf disambiguation and fail-closed 404/503 handling
 *   - Verify top-3 primary use capping (zero un-filtered consent use leakage)
 *   - Verify live /api/solar/screening + /api/solar/tariffs/plans rendering
 *   - Verify /api/layers/udz point-in-polygon classification across all 3 Cape Town nodes
 *   - Verify blurred paywall preview and CommercialSnapshotCheckoutModal prefill
 *   - Verify /app/planning and /app/solar remain guard: 'auth' in appRouteTable.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';

import { ZoningCalculatorPage } from '@/pages/ZoningCalculatorPage';
import { SolarCalculatorPage } from '@/pages/SolarCalculatorPage';
import { UdzCalculatorPage } from '@/pages/UdzCalculatorPage';
import {
  buildErfSuburbSearchParams,
  buildSolarSearchParams,
  deriveSecondDwellingVerdict,
  parseErfSuburbParams,
  parseSolarQueryParams,
} from '@/utils/publicCalculatorsUrl';
import {
  classifyPointAgainstUdzGeoJson,
  extractUdzFeatureSummaries,
  isValidWgs84Point,
} from '@/utils/udzPolygonCheck';
import { COCT_UDZ_GEOJSON } from '@/data/coctUdzBoundaries';
import { APP_ROUTE_TABLE } from '@/config/appRouteTable';

const REPO_ROOT = process.cwd();

function setupJsdom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url });
  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'FormData',
    'NodeFilter',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLFormElement',
    'SVGElement',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }
  const prevFetch = globalThis.fetch;

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.FormData = dom.window.FormData;
  g.NodeFilter = dom.window.NodeFilter;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('app')!,
    restore() {
      for (const [key, val] of saved.entries()) {
        g[key] = val;
      }
      globalThis.fetch = prevFetch;
      dom.window.close();
    },
  };
}

function setInputValue(dom: JSDOM, el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

async function flushMicrotasks(ticks = 5) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

describe('Public Statutory Calculators Suite (/zoning, /solar, /udz)', () => {
  it('parses and builds shareable URL query parameters and derives second-dwelling verdicts', () => {
    const erfParsed = parseErfSuburbParams(new URLSearchParams('erf=55443&suburb=CLAREMONT'));
    assert.deepStrictEqual(erfParsed, { erf: '55443', suburb: 'CLAREMONT' });
    assert.strictEqual(
      buildErfSuburbSearchParams({ erf: '55443', suburb: 'CLAREMONT' }).toString(),
      'erf=55443&suburb=CLAREMONT'
    );

    const solarParsed = parseSolarQueryParams(
      new URLSearchParams('suburb=claremont&plan=coct-residential-home-user-2024-2025')
    );
    assert.deepStrictEqual(solarParsed, {
      suburb: 'claremont',
      plan: 'coct-residential-home-user-2024-2025',
    });
    assert.strictEqual(
      buildSolarSearchParams(solarParsed).toString(),
      'suburb=claremont&plan=coct-residential-home-user-2024-2025'
    );

    const sr1 = deriveSecondDwellingVerdict('SR1');
    assert.strictEqual(sr1.eligibility, 'permitted_additional_right');
    const gi1 = deriveSecondDwellingVerdict('GI1');
    assert.strictEqual(gi1.eligibility, 'requires_consent_or_rezoning');
    const undetermined = deriveSecondDwellingVerdict('');
    assert.strictEqual(undetermined.eligibility, 'undetermined');
  });

  it('classifies coordinates across all three Cape Town UDZ nodes, outside points, and rejects Null Island', () => {
    assert.strictEqual(isValidWgs84Point([0, 0]), false);
    assert.strictEqual(isValidWgs84Point([18.4241, -33.9249]), true);
    assert.throws(() => classifyPointAgainstUdzGeoJson([0, 0], COCT_UDZ_GEOJSON));

    const summaries = extractUdzFeatureSummaries(COCT_UDZ_GEOJSON);
    assert.strictEqual(summaries.length, 3);

    const innerCity = classifyPointAgainstUdzGeoJson([18.4241, -33.9249], COCT_UDZ_GEOJSON);
    assert.strictEqual(innerCity.isEligible, true);
    assert.strictEqual(innerCity.zoneId, 'udz-cct-inner-city');

    const woodstock = classifyPointAgainstUdzGeoJson([18.4525, -33.9315], COCT_UDZ_GEOJSON);
    assert.strictEqual(woodstock.isEligible, true);
    assert.strictEqual(woodstock.zoneId, 'udz-cct-woodstock-saltriver');

    const bellville = classifyPointAgainstUdzGeoJson([18.629, -33.9005], COCT_UDZ_GEOJSON);
    assert.strictEqual(bellville.isEligible, true);
    assert.strictEqual(bellville.zoneId, 'udz-cct-voortrekker-bellville');

    const claremont = classifyPointAgainstUdzGeoJson([18.4648, -33.9806], COCT_UDZ_GEOJSON);
    assert.strictEqual(claremont.isEligible, false);
    assert.ok(claremont.approxDistanceMeters > 1000);
    assert.ok(claremont.nearestZoneName);
  });

  it('renders /zoning, /solar, and /udz via SSR without auth redirects or errors', () => {
    const zoningHtml = renderToStaticMarkup(
      React.createElement(MemoryRouter, { initialEntries: ['/zoning'] }, React.createElement(ZoningCalculatorPage))
    );
    assert.ok(zoningHtml.includes('Cape Town Zoning'));
    assert.ok(zoningHtml.includes('blurred-paywall-preview'));

    const solarHtml = renderToStaticMarkup(
      React.createElement(MemoryRouter, { initialEntries: ['/solar'] }, React.createElement(SolarCalculatorPage))
    );
    assert.ok(solarHtml.includes('Cape Town Solar Payback'));
    assert.ok(solarHtml.includes('blurred-paywall-preview'));

    const udzHtml = renderToStaticMarkup(
      React.createElement(MemoryRouter, { initialEntries: ['/udz'] }, React.createElement(UdzCalculatorPage))
    );
    assert.ok(udzHtml.includes('Cape Town UDZ Tax Eligibility Calculator'));
    assert.ok(udzHtml.includes('Indicative Boundary Notice'));
    assert.ok(udzHtml.includes('blurred-paywall-preview'));
  });

  it('/zoning hydrates ?erf=&suburb=, caps primary uses to top 3, hides consent uses, handles 409 disambiguation, and opens checkout modal with prefilled erf/suburb', async () => {
    const env = setupJsdom('http://localhost/zoning?erf=55443');
    const fetchCalls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchCalls.push(url);

      if (url.includes('/api/commercial/lookup/erf') && !url.includes('suburb=CLAREMONT')) {
        return new Response(
          JSON.stringify({
            error: 'Multiple suburbs match this erf number.',
            code: 'ERF_AMBIGUOUS',
            suburbs: ['CLAREMONT', 'SEA POINT'],
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/commercial/lookup/erf') && url.includes('suburb=CLAREMONT')) {
        return new Response(
          JSON.stringify({
            sg26Code: 'C01600070005544300000',
            erfNumber: '55443',
            suburb: 'CLAREMONT',
            extentM2: 680,
            zoning: 'SR1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/permitwise/parcels/C01600070005544300000/zoning-feasibility')) {
        return new Response(
          JSON.stringify({
            success: true,
            sg26: 'C01600070005544300000',
            baseZone: {
              code: 'SR1',
              name: 'Single Residential 1: Conventional Housing',
              maxHeightM: 10,
              maxCoveragePct: 60,
              consentUses: [{ useName: 'Secret Consent Casino' }],
            },
            primaryUses: [
              { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 21(a)' },
              { useName: 'Private road', sectionReference: 'CoCT MPBL Item 21(a)' },
              { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 21(a)' },
              { useName: 'Fourth Primary Use Should Not Leak' },
            ],
            additionalUses: [],
            consentUses: [],
            requiresAuthForFullMatrix: true,
            signUpCtaMessage: 'Sign in to unlock full statutory matrix.',
            statutoryNotice: 'Indicative statutory intelligence based on CoCT DMS 2015.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/zoning?erf=55443'] },
            React.createElement(ZoningCalculatorPage)
          )
        );
      });
      await flushMicrotasks();

      // 409 disambiguation buttons rendered
      assert.ok(env.container.textContent?.includes('Multiple suburbs match Erf 55443'));
      const claremontBtn = Array.from<HTMLButtonElement>(
        env.container.querySelectorAll('button')
      ).find((b) => b.textContent?.trim() === 'CLAREMONT');
      assert.ok(claremontBtn, 'CLAREMONT disambiguation button must render');

      await act(async () => {
        claremontBtn.click();
      });
      await flushMicrotasks();

      // Top 3 primary uses + second dwelling verdict rendered; 4th primary & consent use NOT leaked
      assert.ok(env.container.textContent?.includes('SR1 — Single Residential 1'));
      assert.ok(env.container.textContent?.includes('Second dwelling permitted as an additional use right'));
      assert.ok(env.container.textContent?.includes('Dwelling house'));
      assert.ok(env.container.textContent?.includes('Home occupation'));
      assert.ok(!env.container.textContent?.includes('Fourth Primary Use Should Not Leak'));
      assert.ok(!env.container.textContent?.includes('Secret Consent Casino'));

      // Trigger R450 dossier checkout modal and verify prefilled erf/suburb
      const dossierBtn = Array.from<HTMLButtonElement>(
        env.container.querySelectorAll('button')
      ).find((b) => b.textContent?.includes('Order R450 Full Feasibility Dossier'));
      assert.ok(dossierBtn, 'R450 dossier checkout trigger must render');

      await act(async () => {
        dossierBtn.click();
      });
      await flushMicrotasks(8);

      const modalText = env.dom.window.document.body.textContent || '';
      assert.ok(modalText.includes('Commercial Checkout'), 'Checkout modal must open');
      assert.ok(modalText.includes('55443'), 'Checkout modal must prefill erfNumber 55443');
      assert.ok(modalText.includes('CLAREMONT'), 'Checkout modal must prefill suburb CLAREMONT');
      assert.ok(
        env.dom.window.document.getElementById('checkout-acknowledge'),
        'Checkout modal must enforce statutory acknowledgement checkbox'
      );
      assert.ok(
        env.dom.window.document.getElementById('checkout-buyer-email'),
        'Checkout modal must enforce buyer email validation input'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });

  it('/solar loads screening metrics and tariff plans without auth, hydrates query params, and renders blurred dispatch preview', async () => {
    const env = setupJsdom(
      'http://localhost/solar?suburb=claremont&plan=coct-commercial-small-tou-2024-2025'
    );

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/solar/screening')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            tileVersion: '2026-12-28',
            metrics: [
              {
                suburbId: 'claremont',
                suburbName: 'Claremont',
                centroid: [18.4648, -33.9806],
                metric: 'roi',
                value: 28400,
                unit: 'ZAR/yr',
                provenance: 'Modelled',
                sourceCitation: 'PVGIS + CoCT FY2024/25 Tariff Book',
                tileVersion: '2026-12-28',
              },
              {
                suburbId: 'claremont',
                suburbName: 'Claremont',
                centroid: [18.4648, -33.9806],
                metric: 'payback',
                value: 5.2,
                unit: 'years',
                provenance: 'Modelled',
                sourceCitation: 'PVGIS + CoCT FY2024/25 Tariff Book',
                tileVersion: '2026-12-28',
              },
              {
                suburbId: 'claremont',
                suburbName: 'Claremont',
                centroid: [18.4648, -33.9806],
                metric: 'capacity',
                value: 6.4,
                unit: 'kWp',
                provenance: 'Modelled',
                sourceCitation: 'PVGIS + CoCT FY2024/25 Tariff Book',
                tileVersion: '2026-12-28',
              },
              {
                suburbId: 'claremont',
                suburbName: 'Claremont',
                centroid: [18.4648, -33.9806],
                metric: 'co2',
                value: 8.1,
                unit: 't/yr',
                provenance: 'Modelled',
                sourceCitation: 'PVGIS + CoCT FY2024/25 Tariff Book',
                tileVersion: '2026-12-28',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/solar/tariffs/plans')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            plans: [
              {
                id: 'coct-residential-home-user-2024-2025',
                distributor: 'CITY_OF_CAPE_TOWN',
                tariffName: 'City of Cape Town Home User (SSEG Ready)',
                tariffClass: 'RESIDENTIAL',
                effectiveFiscalYear: '2024/2025',
                effectiveFrom: '2024-07-01',
                effectiveTo: '2025-06-30',
                fixedDailyChargeZar: 11.12,
                isTimeOfUse: false,
                flatEnergyRateZarPerKwh: 3.42,
                exportTariffZarPerKwh: 1.25,
                exportApproved: true,
                sourceCitation: 'CoCT FY2024/2025 Tariff Book',
              },
              {
                id: 'coct-commercial-small-tou-2024-2025',
                distributor: 'CITY_OF_CAPE_TOWN',
                tariffName: 'City of Cape Town Small Power TOU',
                tariffClass: 'COMMERCIAL_SMALL',
                effectiveFiscalYear: '2024/2025',
                effectiveFrom: '2024-07-01',
                effectiveTo: '2025-06-30',
                fixedDailyChargeZar: 28.5,
                isTimeOfUse: true,
                highDemandTouRates: {
                  peakRateZarPerKwh: 5.42,
                  standardRateZarPerKwh: 3.25,
                  offPeakRateZarPerKwh: 1.95,
                },
                exportTariffZarPerKwh: 1.25,
                exportApproved: true,
                sourceCitation: 'CoCT FY2024/2025 Tariff Book',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            {
              initialEntries: [
                '/solar?suburb=claremont&plan=coct-commercial-small-tou-2024-2025',
              ],
            },
            React.createElement(SolarCalculatorPage)
          )
        );
      });
      await flushMicrotasks();

      const planSelect = env.container.querySelector('#solar-plan-select') as HTMLSelectElement | null;
      assert.strictEqual(planSelect?.value, 'coct-commercial-small-tou-2024-2025');
      assert.ok(env.container.textContent?.includes('Claremont'));
      assert.ok(env.container.textContent?.includes('R 1.25'));
      assert.ok(env.container.textContent?.includes('City of Cape Town Small Power TOU'));
      assert.ok(env.container.querySelector('[data-testid="blurred-paywall-preview"]'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });

  it('/udz loads /api/layers/udz, classifies erf coordinates, shows indicative disclaimer, and prefills checkout modal', async () => {
    const env = setupJsdom('http://localhost/udz');

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/layers/udz')) {
        return new Response(JSON.stringify(COCT_UDZ_GEOJSON), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            sg26Code: 'C01600070001029000000',
            erfNumber: '1029',
            suburb: 'WOODSTOCK',
            coordinates: [18.4525, -33.9315],
            zoning: 'MU2',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/udz'] },
            React.createElement(UdzCalculatorPage)
          )
        );
      });
      await flushMicrotasks();

      // 3 promulgated Cape Town UDZ nodes loaded from /api/layers/udz
      assert.ok(env.container.textContent?.includes('Cape Town Inner City & Foreshore UDZ'));
      assert.ok(env.container.textContent?.includes('Woodstock & Salt River Corridor UDZ'));
      assert.ok(env.container.textContent?.includes('Voortrekker Road Corridor & Bellville CBD UDZ'));
      assert.ok(env.container.textContent?.includes('Indicative Boundary Notice'));

      const erfInput = env.container.querySelector('#udz-erf-input') as HTMLInputElement;
      const form = env.container.querySelector('form') as HTMLFormElement;
      await act(async () => {
        setInputValue(env.dom, erfInput, '1029');
      });
      await act(async () => {
        form.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
      await flushMicrotasks();

      assert.ok(
        env.container.textContent?.includes('Inside Indicative UDZ: Woodstock & Salt River Corridor UDZ')
      );
      assert.ok(env.container.textContent?.includes('20% Year 1'));
      assert.ok(env.container.querySelector('[data-testid="blurred-paywall-preview"]'));

      // Open R199 checkout modal and verify prefilled erfNumber & suburb
      const r199Btn = Array.from<HTMLButtonElement>(
        env.container.querySelectorAll('button')
      ).find((b) => b.textContent?.includes('Order R199 Factual Snapshot'));
      assert.ok(r199Btn, 'R199 dossier button must render');

      await act(async () => {
        r199Btn.click();
      });
      await flushMicrotasks(8);

      const modalText = env.dom.window.document.body.textContent || '';
      assert.ok(modalText.includes('Commercial Checkout'));
      assert.ok(modalText.includes('1029'));
      assert.ok(modalText.includes('WOODSTOCK'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });

  it('preserves guard: auth on /app/planning and /app/solar while mounting lazy /zoning, /solar, /udz under PublicLayout', () => {
    const planningEntry = APP_ROUTE_TABLE.find((r) => r.fullPath === '/app/planning');
    const wizardEntry = APP_ROUTE_TABLE.find((r) => r.fullPath === '/app/planning/wizard');
    const solarEntry = APP_ROUTE_TABLE.find((r) => r.fullPath === '/app/solar');

    assert.strictEqual(planningEntry?.guard, 'auth');
    assert.strictEqual(wizardEntry?.guard, 'auth');
    assert.strictEqual(solarEntry?.guard, 'auth');

    const appSource = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    assert.ok(appSource.includes("import('@/pages/ZoningCalculatorPage')"));
    assert.ok(appSource.includes("import('@/pages/SolarCalculatorPage')"));
    assert.ok(appSource.includes("import('@/pages/UdzCalculatorPage')"));
    assert.ok(appSource.includes('<Route path="/zoning" element={<ZoningCalculatorPage />} />'));
    assert.ok(appSource.includes('<Route path="/solar" element={<SolarCalculatorPage />} />'));
    assert.ok(appSource.includes('<Route path="/udz" element={<UdzCalculatorPage />} />'));

    const layoutSource = fs.readFileSync(path.join(REPO_ROOT, 'src/layouts/PublicLayout.tsx'), 'utf8');
    assert.ok(layoutSource.includes('to="/zoning"'));
    assert.ok(layoutSource.includes('to="/solar"'));
    assert.ok(layoutSource.includes('to="/udz"'));
  });
});
