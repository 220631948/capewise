/**
 * ============================================================
 * FILE: src/pages/__tests__/SecondDwellingScreenerPage.unit.test.ts
 * PURPOSE:
 *   Unit and interactive jsdom tests for SecondDwellingScreenerPage,
 *   SecondDwellingScreenerPanel, and secondDwellingScreenerUrl helpers.
 *
 * RESPONSIBILITIES:
 *   - Verify SSR rendering of /second-dwelling with DMS Item 21(b)/22/53/137 metrics,
 *     5 municipal DC engineering sectors, R450 Tier 2 CTA, POPIA notice, and absence of
 *     MPBL §35 / 120m² / 8.0m roof / MPBL Item 139 copy
 *   - Verify URL query parameter parsing, validation, and round-trip serialization
 *   - Verify interactive SR1/SR2 screening (main-dwelling GFA ceiling, SR1 no coverage cap,
 *     6.0m roof height, DMS Item 137 Standard/PT1/PT2 parking) and URL sync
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
import { MemoryRouter, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { SecondDwellingScreenerPage } from '@/pages/SecondDwellingScreenerPage';
import { DC_ENGINEERING_SECTORS } from '@/components/planning/SecondDwellingScreenerPanel';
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
  it('renders SSR markup with DMS Item 21(b)/22/53/137 limits, 5 DC engineering sectors, R450 Tier 2 CTA, and no MPBL §35 / 120m² / 8.0m / MPBL Item 139', () => {
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
    assert.strictEqual(DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar, 450);

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/second-dwelling?zone=SR1&area=800&gfa=320&parking=Standard'] },
        React.createElement(SecondDwellingScreenerPage)
      )
    );

    assert.ok(html.includes('Cape Town Second-Dwelling Screener'));
    assert.ok(html.includes('CoCT DMS Item 21(b) &amp; Item 53'), 'Must cite DMS Item 21(b) & Item 53');
    assert.ok(html.includes('320m²'), '320m² main dwelling must allow up to 320m² under DMS Item 53(a)');
    assert.ok(html.includes('6.0m'), 'Max roof height must be 6.0m under DMS Item 53(b)');
    assert.ok(html.includes('No cap'), 'SR1 must indicate no statutory coverage cap under DMS Item 22');
    assert.ok(html.includes('3 total bays (2 main + 1 second dwelling)'), 'Standard >350m² must show 3 total bays');
    assert.ok(html.includes('GR2, GR3, LB2, and GB1'), 'Must note other zones require zone-specific verification');
    assert.ok(html.includes('SSRU'), 'Must note SSRU pathways require zone-specific verification');

    assert.ok(!html.includes('MPBL §35'), 'Must not display MPBL §35');
    assert.ok(!html.includes('120m²'), 'Must not display fabricated 120m² cap');
    assert.ok(!html.includes('8.0m top of roof'), 'Must not display 8.0m top of roof');
    assert.ok(!html.includes('MPBL Item 139'), 'Must not display MPBL Item 139 for Development Charges');

    assert.strictEqual(DC_ENGINEERING_SECTORS.length, 5);
    for (const sector of DC_ENGINEERING_SECTORS) {
      assert.ok(
        html.includes(sector.label.replace(/&/g, '&amp;')),
        `Must render DC engineering sector: ${sector.label}`
      );
    }
    assert.ok(html.includes('R450'), 'Must display R450 Tier 2 price');
    assert.ok(html.includes(getPopiaWarrantyNotice()), 'Must render WD_STAT_01_NO_PI_CLEARED POPIA notice');
  });

  it('renders SSR markup cleanly when main dwelling GFA is omitted and in PT1/PT2 zones', () => {
    const htmlOmitted = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/second-dwelling?zone=SR1&area=500&parking=PT1'] },
        React.createElement(SecondDwellingScreenerPage)
      )
    );
    assert.ok(htmlOmitted.includes('≤ Main dwelling'), 'Omitted GFA must display main dwelling ceiling sentinel');
    assert.ok(htmlOmitted.includes('2 total bays (1 main + 1 second dwelling)'), 'PT1 must show 2 total bays');

    const htmlPt2 = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/second-dwelling?zone=SR1&area=500&gfa=200&parking=PT2'] },
        React.createElement(SecondDwellingScreenerPage)
      )
    );
    assert.ok(htmlPt2.includes('200m²'), '200m² main dwelling must allow up to 200m²');
    assert.ok(htmlPt2.includes('0 bays'), 'PT2 parking zone must show 0 bays required');
  });

  it('jsdom: hydrates URL params, updates SR2 coverage/setbacks and PT2 parking, and syncs edits back to URL', async () => {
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

      // SR2 180m² erf: 80% coverage, 1.0m street setback, 160m² main dwelling -> 160m² cap, Standard <=350m² = 1 bay (2 total)
      assert.ok(container.textContent?.includes('CoCT DMS Item 26(a) & Item 53'));
      assert.ok(container.textContent?.includes('160m²'));
      assert.ok(container.textContent?.includes('80%'));
      assert.ok(container.textContent?.includes('1.0m'));
      assert.ok(container.textContent?.includes('1 bay'));
      assert.ok(container.textContent?.includes('2 total bays (1 main + 1 second dwelling)'));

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

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/second-dwelling?zone=GB1&area=800'] },
            React.createElement(SecondDwellingScreenerPage)
          )
        );
      });

      assert.ok(
        container.textContent?.includes('This Screener Covers SR1 and SR2 Zones (DMS Items 21(b), 26(a) & 53)')
      );
      assert.ok(
        container.textContent?.includes('GR2, GR3, LB2, and GB1'),
        'Must note other zones require zone-specific verification'
      );
      assert.ok(container.querySelector('a[href="/app/map"]'), 'Must link to /app/map');
      assert.ok(container.querySelector('a[href="/sign-in"]'), 'Must link to /sign-in');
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

      // 2. Missing zoning code (400 MISSING_PARCEL_FACTS) must NOT fabricate SR1
      await act(async () => {
        setNativeValue(sg26Input, 'C01600070000999900000');
      });
      await act(async () => {
        lookupBtn.click();
      });

      assert.ok(container.textContent?.includes('Parcel zoning code not available'));
      assert.ok(
        container.textContent?.includes('This Screener Covers SR1 and SR2 Zones (DMS Items 21(b), 26(a) & 53)')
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
});
