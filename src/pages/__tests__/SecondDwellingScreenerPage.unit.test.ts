/**
 * ============================================================
 * FILE: src/pages/__tests__/SecondDwellingScreenerPage.unit.test.ts
 * PURPOSE:
 *   Unit and interactive jsdom tests for SecondDwellingScreenerPage,
 *   SecondDwellingScreenerPanel, and secondDwellingScreenerUrl helpers.
 *
 * RESPONSIBILITIES:
 *   - Verify SSR rendering of /second-dwelling with MPBL §35 metrics,
 *     MPBL Item 139 5 engineering sectors, R450 Tier 2 CTA, and POPIA notice
 *   - Verify URL query parameter parsing, validation, and round-trip serialization
 *   - Verify interactive SR1/SR2 screening (120m² vs 50% GFA cap, 5-tier coverage/setbacks,
 *     PT2 zero-bay parking relief) and URL sync
 *   - Verify non-SR1/SR2 (GB1/unzoned) handling without fabricating SR1
 *   - Verify guest SG26 parcel lookup hydration (SR1 preview + 400 MISSING_PARCEL_FACTS)
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { SecondDwellingScreenerPage } from '@/pages/SecondDwellingScreenerPage';
import { PublicParcelProvider, writeStoredPublicParcel } from '@/contexts/PublicParcelContext';
import { MPBL_ITEM_139_ENGINEERING_SECTORS } from '@/components/planning/SecondDwellingScreenerPanel';
import {
  buildSecondDwellingPath,
  buildSecondDwellingSearchParams,
  isSingleResidentialZone,
  parseScreenerErfArea,
  parseScreenerExistingGfa,
  parseScreenerParkingZone,
  parseScreenerZoning,
} from '@/utils/secondDwellingScreenerUrl';
import { WD_STAT_01_NO_PI_CLEARED } from '@/config/complianceFlags';
import { DOSSIER_TIERS, getPopiaWarrantyNotice } from '@/components/commercial/DossierTierComparisonTable';

describe('secondDwellingScreenerUrl pure helpers', () => {
  it('parses valid query parameters and rejects invalid ones without fabricating SR1', () => {
    assert.strictEqual(parseScreenerZoning('sr1'), 'SR1');
    assert.strictEqual(parseScreenerZoning('  SR2 '), 'SR2');
    assert.strictEqual(parseScreenerZoning('gb1'), 'GB1');
    assert.strictEqual(parseScreenerZoning(''), undefined);
    assert.strictEqual(parseScreenerZoning('   '), undefined);
    assert.strictEqual(parseScreenerZoning(null), undefined);
    assert.strictEqual(parseScreenerZoning('INVALID ZONE!'), undefined);

    assert.strictEqual(parseScreenerErfArea('650'), 650);
    assert.strictEqual(parseScreenerErfArea('0'), undefined);
    assert.strictEqual(parseScreenerErfArea('-100'), undefined);
    assert.strictEqual(parseScreenerErfArea('abc'), undefined);

    assert.strictEqual(parseScreenerExistingGfa('180'), 180);
    assert.strictEqual(parseScreenerExistingGfa(''), undefined);
    assert.strictEqual(parseScreenerExistingGfa('-20'), undefined);

    assert.strictEqual(parseScreenerParkingZone('standard'), 'Standard');
    assert.strictEqual(parseScreenerParkingZone('PT1'), 'PT1');
    assert.strictEqual(parseScreenerParkingZone('pt2'), 'PT2');
    assert.strictEqual(parseScreenerParkingZone('PT9'), undefined);

    assert.strictEqual(isSingleResidentialZone('SR1'), true);
    assert.strictEqual(isSingleResidentialZone('sr2'), true);
    assert.strictEqual(isSingleResidentialZone('GB1'), false);
    assert.strictEqual(isSingleResidentialZone(''), false);
  });

  it('builds canonical shareable paths and search params', () => {
    const path = buildSecondDwellingPath({
      zone: 'SR1',
      area: 620,
      gfa: 180,
      parking: 'PT2',
      sg26: 'c01600070000102900000',
      erf: '1029',
      suburb: 'Retreat',
    });
    assert.strictEqual(
      path,
      '/second-dwelling?zone=SR1&area=620&gfa=180&parking=PT2&sg26=C01600070000102900000&erf=1029&suburb=Retreat'
    );

    const emptyParams = buildSecondDwellingSearchParams({});
    assert.strictEqual(emptyParams.toString(), '');
    assert.strictEqual(buildSecondDwellingPath({}), '/second-dwelling');
  });
});

describe('SecondDwellingScreenerPage SSR & interactive behavior', () => {
  it('renders SSR markup with MPBL §35 limits, 5 engineering sectors, R450 Tier 2 CTA, and POPIA notice', () => {
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
    assert.strictEqual(DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar, 450);

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/second-dwelling?zone=SR1&area=500&gfa=200&parking=PT2'] },
        React.createElement(SecondDwellingScreenerPage)
      )
    );

    assert.ok(html.includes('Cape Town Second-Dwelling Screener'));
    assert.ok(html.includes('100m²'), '50% of 200m² existing GFA must cap second dwelling at 100m²');
    assert.ok(html.includes('6.0m / 8.0m'), 'Height ceilings 6.0m wall plate / 8.0m roof must render');
    assert.ok(html.includes('65%'), '500m² erf must use 65% coverage band under DMS 2015 Item 22 (350–500m² tier)');
    assert.ok(html.includes('0 bays'), 'PT2 parking zone must show 0 bays required');
    assert.ok(html.includes('MPBL Item 139'));
    assert.strictEqual(MPBL_ITEM_139_ENGINEERING_SECTORS.length, 5);
    for (const sector of MPBL_ITEM_139_ENGINEERING_SECTORS) {
      assert.ok(
        html.includes(sector.label.replace(/&/g, '&amp;')),
        `Must render MPBL Item 139 engineering sector: ${sector.label}`
      );
    }
    assert.ok(html.includes('R450'), 'Must display R450 Tier 2 price');
    assert.ok(html.includes(getPopiaWarrantyNotice()), 'Must render WD_STAT_01_NO_PI_CLEARED POPIA notice');
  });

  it('jsdom: hydrates URL params, updates 5-tier coverage/setbacks and PT2 parking, and syncs edits back to URL', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/second-dwelling',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    let latestSearch = '';
    const LocationObserver: React.FC = () => {
      const loc = useLocation();
      latestSearch = loc.search;
      return null;
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/second-dwelling?zone=SR2&area=180&gfa=160&parking=Standard'] },
            React.createElement(SecondDwellingScreenerPage),
            React.createElement(LocationObserver)
          )
        );
      });

      // <200m² erf band: 80% coverage, 1.0m street setback, 50% of 160m² = 80m² cap, Standard = 1 bay
      assert.ok(container.textContent?.includes('80m²'));
      assert.ok(container.textContent?.includes('80%'));
      assert.ok(container.textContent?.includes('1.0m'));
      assert.ok(container.textContent?.includes('1 bay'));

      // Switch to PT2 parking zone
      const pt2Radio = Array.from<Element>(container.querySelectorAll('[role="radio"]')).find((el) =>
        (el.textContent || '').includes('PT2')
      ) as HTMLButtonElement | undefined;
      assert.ok(pt2Radio, 'PT2 parking radio button must render');

      await act(async () => {
        pt2Radio.click();
      });

      assert.ok(container.textContent?.includes('0 bays'), 'Switching to PT2 must update to 0 bays');

      // Wait for debounced URL sync (250ms)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 350));
      });

      const synced = new URLSearchParams(latestSearch);
      assert.strictEqual(synced.get('zone'), 'SR2');
      assert.strictEqual(synced.get('area'), '180');
      assert.strictEqual(synced.get('gfa'), '160');
      assert.strictEqual(synced.get('parking'), 'PT2');
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('jsdom: explains SR1/SR2-only eligibility for non-residential zones and invites /app/map or /sign-in', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/second-dwelling',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    let signInFromState: string | null = null;
    const SignInCapture: React.FC = () => {
      const loc = useLocation();
      const state = loc.state as { from?: string } | null;
      signInFromState = state?.from ?? null;
      return React.createElement('div', { id: 'sign-in-capture' }, 'Sign In');
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/second-dwelling?zone=GB1&area=800'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/second-dwelling',
                element: React.createElement(SecondDwellingScreenerPage),
              }),
              React.createElement(Route, {
                path: '/sign-in',
                element: React.createElement(SignInCapture),
              })
            )
          )
        );
      });

      assert.ok(
        container.textContent?.includes('MPBL §35 Second-Dwelling Rights Apply to SR1 and SR2 Zones Only')
      );
      assert.ok(
        container.querySelector('a[href="/app/map?tab=planning"]'),
        'Must link to /app/map?tab=planning'
      );
      const signInLink = container.querySelector('a[href^="/sign-in"]') as HTMLAnchorElement | null;
      assert.ok(signInLink, 'Must link to /sign-in with returnTo');
      assert.strictEqual(
        signInLink.getAttribute('href'),
        '/sign-in?returnTo=%2Fsecond-dwelling%3Fzone%3DGB1%26area%3D800%26parking%3DStandard',
      );

      // Edit erf area and immediately verify the sign-in link updates before the 250ms URL debounce
      const areaInput = container.querySelector('#screener-area-input') as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
      await act(async () => {
        setter?.call(areaInput, '950');
        areaInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
      assert.strictEqual(
        signInLink.getAttribute('href'),
        '/sign-in?returnTo=%2Fsecond-dwelling%3Fzone%3DGB1%26area%3D950%26parking%3DStandard',
      );

      await act(async () => {
        signInLink.click();
      });
      assert.strictEqual(signInFromState, '/second-dwelling?zone=GB1&area=950&parking=Standard');
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('jsdom: guest SG26 parcel lookup hydrates SR1 preview and fails closed on 400 MISSING_PARCEL_FACTS without fabricating SR1', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/second-dwelling',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
    const prevFetch = globalThis.fetch;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    let callCount = 0;
    globalThis.fetch = (async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            success: true,
            sg26: 'C01600070000102900000',
            erfNumber: 1029,
            allotmentArea: 'Retreat',
            erfAreaSqm: 720,
            baseZone: {
              code: 'SR1',
              name: 'Single Residential 1: Conventional Housing',
              category: 'RESIDENTIAL',
            },
            primaryUses: [{ useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 21(a)' }],
            additionalUses: [
              {
                useName: 'Second dwelling',
                sectionReference: 'CoCT MPBL Item 21(b) / MPBL §35',
                description: 'Secondary self-contained residential unit ("granny flat").',
              },
            ],
            consentUses: [],
            requiresAuthForFullMatrix: true,
            signUpCtaMessage:
              'Sign in to unlock full statutory additional and consent use matrix with departure delta evaluation.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          success: false,
          code: 'MISSING_PARCEL_FACTS',
          error: 'Zoning code for parcel "C01600070000999900000" is not available.',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/second-dwelling'] },
            React.createElement(SecondDwellingScreenerPage)
          )
        );
      });

      const sg26Input = container.querySelector('#screener-sg26-input') as HTMLInputElement;
      const lookupBtn = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Look up parcel')
      ) as HTMLButtonElement;

      // 1. Valid SR1 guest lookup
      await act(async () => {
        setNativeValue(sg26Input, 'C01600070000102900000');
      });
      await act(async () => {
        lookupBtn.click();
      });

      assert.ok(container.textContent?.includes('Guest Preview: Second dwelling'));
      assert.ok(container.textContent?.includes('Erf 1029'));
      assert.ok(container.textContent?.includes('Retreat'));
      const areaInput = container.querySelector('#screener-area-input') as HTMLInputElement;
      assert.strictEqual(areaInput.value, '720');

      const previewSignInLink = Array.from<Element>(container.querySelectorAll('a')).find(
        (a) => a.textContent?.trim() === 'Sign in for full matrix',
      ) as HTMLAnchorElement | undefined;
      assert.ok(previewSignInLink, 'Guest preview must include Sign in for full matrix link');
      const previewHref = previewSignInLink.getAttribute('href') ?? '';
      assert.ok(previewHref.startsWith('/sign-in?returnTo='), 'Guest preview sign-in link must include returnTo');
      const previewReturnTo = new URLSearchParams(previewHref.split('?')[1] ?? '').get('returnTo');
      assert.strictEqual(
        previewReturnTo,
        '/second-dwelling?zone=SR1&area=720&parking=Standard&sg26=C01600070000102900000&erf=1029&suburb=Retreat',
      );

      // 2. Missing zoning code (400 MISSING_PARCEL_FACTS) must NOT fabricate SR1
      await act(async () => {
        setNativeValue(sg26Input, 'C01600070000999900000');
      });
      await act(async () => {
        lookupBtn.click();
      });

      assert.ok(container.textContent?.includes('Parcel zoning code not available'));
      assert.ok(
        container.textContent?.includes('MPBL §35 Second-Dwelling Rights Apply to SR1 and SR2 Zones Only')
      );
      const zoneSelect = container.querySelector('#screener-zone-select') as HTMLSelectElement;
      assert.strictEqual(zoneSelect.value, '');
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('jsdom: supports Erf lookup, preserves parcel on /app/map and /rates links, passes state.from to /sign-in, and honors URL-over-storage precedence', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/second-dwelling',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevSessionStorage = g.sessionStorage;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
    const prevFetch = globalThis.fetch;

    g.window = dom.window;
    g.document = dom.window.document;
    g.sessionStorage = dom.window.sessionStorage;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            erfNumber: '2048',
            suburb: 'CLAREMONT',
            sg26Code: 'C01600070000204800000',
            zoning: 'SR1',
            extentM2: 680,
            address: '5 Main Rd, Claremont',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      // Seed sessionStorage with stale parcel; explicit URL params must override it
      writeStoredPublicParcel({
        erf: '9999',
        suburb: 'STALE SUBURB',
        sg26: 'C01600070000999900000',
        zoning: 'SR1',
        extentM2: 999,
        valuationZar: null,
      });

      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/second-dwelling?zone=GB1&area=500'] },
            React.createElement(
              PublicParcelProvider,
              null,
              React.createElement(SecondDwellingScreenerPage)
            )
          )
        );
      });

      // URL zone=GB1 overrode stored SR1
      const zoneSelect = container.querySelector('#screener-zone-select') as HTMLSelectElement;
      assert.strictEqual(zoneSelect.value, 'GB1');

      // Street address input renders via PublicParcelLookupCard
      assert.ok(
        container.querySelector('#screener-street-address-input'),
        'Street address autocomplete input must render on /second-dwelling'
      );

      // Perform Erf lookup
      const erfInput = container.querySelector('#screener-erf-input') as HTMLInputElement;
      const erfBtn = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Look up Erf')
      ) as HTMLButtonElement;
      assert.ok(erfInput && erfBtn);

      await act(async () => {
        setNativeValue(erfInput, '2048');
      });
      await act(async () => {
        erfBtn.click();
      });

      // Verify /app/map and /rates links preserve resolved parcel
      const mapLink = Array.from<Element>(container.querySelectorAll('a')).find((a) =>
        (a.getAttribute('href') || '').startsWith('/app/map')
      ) as HTMLAnchorElement | undefined;
      assert.ok(mapLink, 'Must render /app/map link');
      const mapHref = mapLink.getAttribute('href') || '';
      assert.ok(mapHref.includes('erf=2048'));
      assert.ok(mapHref.includes('suburb=CLAREMONT'));
      assert.ok(mapHref.includes('sg26=C01600070000204800000'));
      assert.ok(mapHref.includes('tab=planning'));

      const ratesLink = Array.from<Element>(container.querySelectorAll('a')).find((a) =>
        (a.getAttribute('href') || '').startsWith('/rates')
      ) as HTMLAnchorElement | undefined;
      assert.ok(ratesLink, 'Must render footer /rates link');
      const ratesHref = ratesLink.getAttribute('href') || '';
      assert.ok(ratesHref.includes('erf=2048'));
      assert.ok(ratesHref.includes('suburb=CLAREMONT'));
      assert.ok(ratesHref.includes('sg26=C01600070000204800000'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      g.window = prevWindow;
      g.document = prevDocument;
      g.sessionStorage = prevSessionStorage;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
