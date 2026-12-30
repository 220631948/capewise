/**
 * ============================================================
 * FILE: src/pages/__tests__/HazardScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR, domain, JSDOM interactive, and static guardrail unit tests for
 *   HazardScreenerPage (/hazard-screener) and publicHazardScreener.ts:
 *   client-side floodline, Cape Flats water-table, coastal distance, and
 *   statutory blocker rendering; locked guest wildfire state (zero
 *   unauthenticated /api/environmental/risk calls, zero fabricated scores);
 *   signed-in live NASA FIRMS fetch and fail-closed UNAVAILABLE handling;
 *   and lazy Tier 2 CommercialSnapshotCheckoutModal prefill.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { HazardScreenerPage } from '@/pages/HazardScreenerPage';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import {
  evaluatePublicParcelHazards,
  parseWildfireRiskResponse,
} from '@/services/environmental/publicHazardScreener';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..', '..', '..');

function setupJsdom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      g[k] = v;
    }
    dom.window.close();
  };

  return { dom, restore };
}

function setNativeInputValue(dom: JSDOM, el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('HazardScreenerPage & publicHazardScreener Unit Suite', () => {
  it('renders public SSR shell with address autocomplete, DossierTierComparisonTable, POPIA notice, and locked wildfire preview', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(HazardScreenerPage))
    );

    assert.ok(html.includes('Cape Town Flood, Coastal &amp; Wildfire Hazard Screener'));
    assert.ok(html.includes('hazard-street-address-input'));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_1_FACTUAL.shortLabel));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
    assert.ok(html.includes(getPopiaWarrantyNotice()));
    assert.ok(html.includes('/sign-in'));
    assert.ok(!html.includes('§'), 'User-facing SSR markup must not contain raw section symbols');
  });

  it('evaluates 1:100 floodline, Cape Flats shallow water-table, coastal distance, and statutory blockers client-side while rejecting Null Island', () => {
    // Diep River 1:100 floodline corridor in Milnerton
    const floodParcel = evaluatePublicParcelHazards({
      sg26Code: 'C0160007000012340000000000',
      erfNumber: '1234',
      suburb: 'Milnerton',
      address: '10 Lagoon Road, Milnerton',
      coordinates: [18.492, -33.925],
    });

    assert.strictEqual(floodParcel.hasValidCoordinates, true);
    assert.strictEqual(floodParcel.environmentalHazard.verdict, 'HAZARD_INTERSECTS');
    assert.strictEqual(floodParcel.floodAndWaterTable.floodRiskTier, 'Critical');
    assert.ok(
      floodParcel.distanceToCoastMeters !== null && floodParcel.distanceToCoastMeters >= 0,
      'Must compute numeric coastal distance in meters'
    );
    assert.ok(
      floodParcel.statutoryBlockers.fatalBlockersCount >= 1,
      '1:100 floodline intersection must trigger a fatal statutory blocker'
    );
    assert.ok(
      floodParcel.activeBlockers.some((b) => b.key === 'STORMWATER_100YR_FLOODLINE'),
      'Must surface STORMWATER_100YR_FLOODLINE finding'
    );
    assert.ok(
      !floodParcel.sanitizedHazardNotice.includes('§'),
      'Sanitized hazard notice must not include raw section symbols'
    );

    // Cape Flats shallow water-table catchment (Retreat)
    const retreatParcel = evaluatePublicParcelHazards({
      sg26Code: 'C0160007000055550000000000',
      erfNumber: '5555',
      suburb: 'Retreat',
      coordinates: [18.475, -34.058],
    });
    assert.strictEqual(retreatParcel.floodAndWaterTable.isLowLyingCatchment, true);
    assert.strictEqual(retreatParcel.floodAndWaterTable.waterTableDepthEstimate, '< 1.5m (Shallow)');
    assert.strictEqual(retreatParcel.floodAndWaterTable.hasWaterTableAlert, true);

    // Null Island [0, 0] rejection
    const nullIsland = evaluatePublicParcelHazards({
      erfNumber: '9999',
      suburb: 'Sea Point',
      coordinates: [0, 0],
    });
    assert.strictEqual(nullIsland.hasValidCoordinates, false);
    assert.strictEqual(nullIsland.distanceToCoastMeters, null);
    assert.strictEqual(nullIsland.environmentalHazard.verdict, 'UNKNOWN');
  });

  it('screens a parcel for signed-out guests without calling /api/environmental/risk, renders locked wildfire card, and opens lazy Tier 2 checkout prefilled with erf and suburb', async () => {
    const { dom, restore } = setupJsdom('http://localhost/hazard-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const prevFetch = globalThis.fetch;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            sg26Code: 'C0160007000012340000000000',
            erfNumber: '1234',
            suburb: 'RETREAT',
            zoning: 'SR1',
            extentM2: 495,
            address: '45 Main Road, Retreat',
            coordinates: [18.492, -33.925],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch while signed out: ${url}`);
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(HazardScreenerPage, { authUserOverride: null })
          )
        );
      });

      const erfInput = container.querySelector('#hazard-erf-input') as HTMLInputElement;
      const suburbInput = container.querySelector('#hazard-suburb-input') as HTMLInputElement;
      const screenBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').includes('Screen Parcel')
      );
      assert.ok(erfInput && suburbInput && screenBtn, 'Manual Erf lookup form must render');

      await act(async () => {
        setNativeInputValue(dom, erfInput, '1234');
        setNativeInputValue(dom, suburbInput, 'Retreat');
      });
      await act(async () => {
        screenBtn.click();
      });

      const resultsEl = container.querySelector('[data-testid="hazard-screening-results"]');
      assert.ok(resultsEl, 'Client-side hazard results must render after parcel lookup');
      const text = resultsEl.textContent || '';
      assert.ok(text.includes('Mapped Hazard Intersects'), 'Must display floodline verdict');
      assert.ok(text.includes('< 1.5m (Shallow)'), 'Must display Cape Flats water-table estimate');
      assert.ok(text.includes('1 active blocker'), 'Must display statutory blocker count');
      assert.ok(text.includes(getPopiaWarrantyNotice()), 'Must render POPIA warranty notice');

      // Assert zero calls to /api/environmental/risk while signed out
      assert.strictEqual(
        requestedUrls.some((u) => u.includes('/api/environmental/risk')),
        false,
        'Signed-out guest flow must never call POST /api/environmental/risk'
      );

      // Assert locked wildfire preview card with zero fabricated scores and CTAs
      const lockedCard = container.querySelector('[data-testid="wildfire-locked-preview"]');
      assert.ok(lockedCard, 'Locked wildfire preview card must render for signed-out guests');
      const lockedText = lockedCard.textContent || '';
      assert.ok(lockedText.includes('Locked'), 'Locked card must show Locked placeholders');
      assert.ok(
        lockedText.includes('No wildfire score is estimated or inferred while signed out'),
        'Must explicitly state zero wildfire score is inferred'
      );
      assert.ok(
        lockedCard.querySelector('a[href="/sign-in"]'),
        'Locked wildfire card must link to /sign-in'
      );

      // Click unlock button to open lazy CommercialSnapshotCheckoutModal prefilled to TIER_2_FEASIBILITY
      const unlockBtn = (Array.from(lockedCard.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel)
      );
      assert.ok(unlockBtn, 'Unlock Tier 2 checkout button must render inside locked wildfire card');

      await act(async () => {
        unlockBtn.click();
      });

      // Allow lazy import to resolve
      await act(async () => {
        await new Promise((r) => setTimeout(r, 80));
      });

      const dialogText = dom.window.document.body.textContent || '';
      assert.ok(dialogText.includes('1234'), 'Checkout modal must be prefilled with resolved erfNumber');
      assert.ok(dialogText.includes('RETREAT'), 'Checkout modal must be prefilled with resolved suburb');
      assert.ok(
        dialogText.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel),
        'Checkout modal must be preselected to TIER_2_FEASIBILITY'
      );
    } finally {
      globalThis.fetch = prevFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('fetches live NASA FIRMS wildfire telemetry via POST /api/environmental/risk when signed in and fails closed to UNAVAILABLE on upstream failure', async () => {
    const { dom, restore } = setupJsdom('http://localhost/hazard-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const prevFetch = globalThis.fetch;
    let wildfireMode: '200' | '502' = '200';
    let wildfireCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            sg26Code: 'C0160007000012340000000000',
            erfNumber: '1234',
            suburb: 'CONSTANTIA',
            coordinates: [18.42, -34.02],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/environmental/risk')) {
        wildfireCalls += 1;
        assert.strictEqual(init?.method, 'POST');
        if (wildfireMode === '502') {
          return new Response(
            JSON.stringify({
              code: 'UPSTREAM_UNAVAILABLE',
              message: 'NASA FIRMS evidence is currently unavailable; no fire data was inferred.',
              data: {
                parcelSg26: 'C0160007000012340000000000',
                wildfireRiskScore: null,
                riskTier: 'UNAVAILABLE',
                nearestFireDistanceMeters: null,
                activeFiresWithin10km: null,
                historicalFiresWithin5km: null,
                activeHotspots: [],
                wuiDistanceMeters: null,
                dataAvailability: 'unavailable',
                unavailableReason: 'upstream_error',
                provenance: {
                  source: 'NASA FIRMS',
                  evidenceTier: 'Tier 1',
                  attribution: 'NASA FIRMS',
                  queriedAt: '2026-12-29T10:00:00.000Z',
                  queryWindowHours: 72,
                  endpoint: '/api/context/fires',
                },
              },
            }),
            { status: 502, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            data: {
              parcelSg26: 'C0160007000012340000000000',
              wildfireRiskScore: 42,
              riskTier: 'MODERATE',
              nearestFireDistanceMeters: 3200,
              activeFiresWithin10km: 2,
              historicalFiresWithin5km: 4,
              activeHotspots: [],
              wuiDistanceMeters: null,
              dataAvailability: 'available',
              provenance: {
                source: 'NASA FIRMS',
                evidenceTier: 'Tier 1',
                attribution: 'NASA FIRMS',
                queriedAt: '2026-12-29T10:00:00.000Z',
                queryWindowHours: 72,
                endpoint: '/api/context/fires',
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(HazardScreenerPage, {
              authUserOverride: { uid: 'auth-user-1', email: 'buyer@capewise.test' },
            })
          )
        );
      });

      const erfInput = container.querySelector('#hazard-erf-input') as HTMLInputElement;
      const screenBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').includes('Screen Parcel')
      );
      assert.ok(erfInput && screenBtn);

      await act(async () => {
        setNativeInputValue(dom, erfInput, '1234');
      });
      await act(async () => {
        screenBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.strictEqual(wildfireCalls, 1, 'Signed-in session must invoke POST /api/environmental/risk');
      const liveCard = container.querySelector('[data-testid="wildfire-live-results"]');
      assert.ok(liveCard, 'Live wildfire card must render for signed-in users');
      const liveText = liveCard.textContent || '';
      assert.ok(liveText.includes('MODERATE'), 'Must render live NASA FIRMS risk tier');
      assert.ok(liveText.includes('3.2 km'), 'Must render formatted nearest fire distance');
      assert.ok(liveText.includes('4 fires'), 'Must render 5-year historical fire count');

      // Now test fail-closed UNAVAILABLE on 502 upstream error
      wildfireMode = '502';
      await act(async () => {
        setNativeInputValue(dom, erfInput, '1235');
      });
      await act(async () => {
        screenBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });

      const unavailableText = container.querySelector('[data-testid="hazard-wildfire-section"]')?.textContent || '';
      assert.ok(
        unavailableText.includes('UNAVAILABLE'),
        'Upstream failure must fail closed to UNAVAILABLE'
      );
      assert.ok(
        unavailableText.includes('Retry NASA FIRMS Query'),
        'UNAVAILABLE state must expose a retry button'
      );
    } finally {
      globalThis.fetch = prevFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('unwraps both wrapped and direct EnvironmentalRiskResult payloads safely', () => {
    const sample = {
      parcelSg26: 'C0160007000012340000000000',
      wildfireRiskScore: 15,
      riskTier: 'LOW',
      nearestFireDistanceMeters: null,
      activeFiresWithin10km: 0,
      historicalFiresWithin5km: 1,
      activeHotspots: [],
      wuiDistanceMeters: null,
      dataAvailability: 'available',
      provenance: {
        source: 'NASA FIRMS',
        evidenceTier: 'Tier 1',
        attribution: 'NASA FIRMS',
        queriedAt: '2026-12-29T10:00:00.000Z',
        queryWindowHours: 72,
        endpoint: '/api/context/fires',
      },
    };
    assert.strictEqual(parseWildfireRiskResponse({ data: sample })?.riskTier, 'LOW');
    assert.strictEqual(parseWildfireRiskResponse(sample)?.riskTier, 'LOW');
    assert.strictEqual(parseWildfireRiskResponse({ invalid: true }), null);
  });

  it('enforces static guardrails: excludes ClimateResilienceService, lazy-loads checkout modal, and mounts /hazard-screener under PublicLayout', () => {
    const pageSrc = readFileSync(join(REPO_ROOT, 'src/pages/HazardScreenerPage.tsx'), 'utf8');
    const helperSrc = readFileSync(
      join(REPO_ROOT, 'src/services/environmental/publicHazardScreener.ts'),
      'utf8'
    );
    const appSrc = readFileSync(join(REPO_ROOT, 'src/App.tsx'), 'utf8');

    const climateImportRe =
      /(?:from\s+['"][^'"]*ClimateResilienceService|import\s*\(\s*['"][^'"]*ClimateResilienceService|require\s*\(\s*['"][^'"]*ClimateResilienceService)/;

    assert.ok(
      !climateImportRe.test(pageSrc),
      'HazardScreenerPage must never import ClimateResilienceService'
    );
    assert.ok(
      !climateImportRe.test(helperSrc),
      'publicHazardScreener must never import ClimateResilienceService'
    );
    assert.ok(
      pageSrc.includes("import('@/components/commercial/CommercialSnapshotCheckoutModal')"),
      'CommercialSnapshotCheckoutModal must remain lazy-loaded'
    );
    assert.ok(
      pageSrc.includes('DOSSIER_TIERS') && pageSrc.includes('getPopiaWarrantyNotice'),
      'Must consume DOSSIER_TIERS and getPopiaWarrantyNotice'
    );
    assert.ok(
      appSrc.includes('path="/hazard-screener"'),
      'src/App.tsx must mount /hazard-screener under PublicLayout'
    );
  });
});
