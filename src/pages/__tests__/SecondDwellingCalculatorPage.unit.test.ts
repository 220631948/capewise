/**
 * ============================================================
 * FILE: src/pages/__tests__/SecondDwellingCalculatorPage.unit.test.ts
 * PURPOSE:
 *   Unit and interactive JSDOM tests for SecondDwellingCalculatorPage,
 *   SecondDwellingCalculatorPanel, and secondDwellingCalculatorUrl.
 *
 * RESPONSIBILITIES:
 *   - Verify pure URL query-parameter parsing and safe rejection of invalid
 *     or negative values
 *   - Verify zero backend/API fetch calls during SSR and interactive browser use
 *   - Verify SR1/SR2 floor cap (120m² vs 50% existing GFA), 6.0m/8.0m height
 *     ceilings, 5-tier coverage & setback bands, and PT2 zero-bay parking relief
 *   - Verify MPBL Item 139 Development Charges advisory (all 5 sectors),
 *     R450 Tier 2 upgrade card (/app/map + getPopiaWarrantyNotice), statutory
 *     disclaimers, compliance flags, and public route/nav wiring
 *
 * ARCHITECTURE ROLE:
 *   Automated verification suite for the standalone client-only
 *   /second-dwelling calculator route.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { SecondDwellingCalculatorPage } from '@/pages/SecondDwellingCalculatorPage';
import {
  DEVELOPMENT_CHARGES_SECTORS,
  SecondDwellingCalculatorPanel,
} from '@/components/planning/SecondDwellingCalculatorPanel';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import {
  buildSecondDwellingPath,
  buildSecondDwellingSearchParams,
  parseSecondDwellingArea,
  parseSecondDwellingGfa,
  parseSecondDwellingParking,
  parseSecondDwellingZoning,
} from '@/utils/secondDwellingCalculatorUrl';

describe('SecondDwellingCalculator URL Parsing & Serialization', () => {
  it('parses valid zoning, area, gfa, and parking parameters case-insensitively', () => {
    assert.strictEqual(parseSecondDwellingZoning('sr1'), 'SR1');
    assert.strictEqual(parseSecondDwellingZoning(' SR2 '), 'SR2');
    assert.strictEqual(parseSecondDwellingArea('650'), 650);
    assert.strictEqual(parseSecondDwellingArea('499.6'), 500);
    assert.strictEqual(parseSecondDwellingGfa('180'), 180);
    assert.strictEqual(parseSecondDwellingParking('standard'), 'Standard');
    assert.strictEqual(parseSecondDwellingParking('pt1'), 'PT1');
    assert.strictEqual(parseSecondDwellingParking('PT2'), 'PT2');
  });

  it('safely rejects invalid, zero, negative, and non-finite URL parameters', () => {
    assert.strictEqual(parseSecondDwellingZoning(null), undefined);
    assert.strictEqual(parseSecondDwellingZoning('GB5'), undefined);
    assert.strictEqual(parseSecondDwellingZoning('GR2'), undefined);

    assert.strictEqual(parseSecondDwellingArea(null), undefined);
    assert.strictEqual(parseSecondDwellingArea(''), undefined);
    assert.strictEqual(parseSecondDwellingArea('0'), undefined);
    assert.strictEqual(parseSecondDwellingArea('-250'), undefined);
    assert.strictEqual(parseSecondDwellingArea('NaN'), undefined);
    assert.strictEqual(parseSecondDwellingArea('Infinity'), undefined);
    assert.strictEqual(parseSecondDwellingArea('abc'), undefined);
    assert.strictEqual(parseSecondDwellingArea('9999999'), undefined);

    assert.strictEqual(parseSecondDwellingGfa(null), undefined);
    assert.strictEqual(parseSecondDwellingGfa(''), undefined);
    assert.strictEqual(parseSecondDwellingGfa('0'), undefined);
    assert.strictEqual(parseSecondDwellingGfa('-120'), undefined);
    assert.strictEqual(parseSecondDwellingGfa('not-a-number'), undefined);

    assert.strictEqual(parseSecondDwellingParking(null), undefined);
    assert.strictEqual(parseSecondDwellingParking('PT3'), undefined);
    assert.strictEqual(parseSecondDwellingParking('free'), undefined);
  });

  it('builds canonical query params and shareable /second-dwelling paths', () => {
    const params = buildSecondDwellingSearchParams({
      zoning: 'SR2',
      area: 280,
      gfa: 180,
      parking: 'PT2',
    });
    assert.strictEqual(params.toString(), 'zoning=SR2&area=280&gfa=180&parking=PT2');

    const pathWithoutGfa = buildSecondDwellingPath({
      zoning: 'SR1',
      area: 500,
      gfa: null,
      parking: 'Standard',
    });
    assert.strictEqual(
      pathWithoutGfa,
      '/second-dwelling?zoning=SR1&area=500&parking=Standard'
    );
  });
});

describe('SecondDwellingCalculatorPage SSR, Compliance & Routing', () => {
  it('renders via SSR with zero API calls, MPBL Item 139 advisory, R450 Tier 2 hook, and statutory disclaimers', () => {
    const prevFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('Unexpected network call in client-only calculator');
    }) as typeof fetch;

    try {
      const html = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/second-dwelling'] },
          React.createElement(SecondDwellingCalculatorPage)
        )
      );

      assert.strictEqual(fetchCalls, 0, 'Calculator must make zero network calls');
      assert.ok(html.includes('Cape Town Second-Dwelling Eligibility Calculator'));
      assert.ok(html.includes('120 m²'));
      assert.ok(html.includes('6.0m / 8.0m'));
      assert.ok(html.includes('MPBL Item 139'));

      // All 5 municipal engineering sectors
      for (const sector of DEVELOPMENT_CHARGES_SECTORS) {
        assert.ok(
          html.includes(sector.label),
          `Missing DC engineering sector label: ${sector.label}`
        );
      }

      // R450 Tier 2 PermitWise pack + /app/map link + POPIA warranty notice
      assert.ok(html.includes(`R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}`));
      assert.ok(html.includes('href="/app/map"'));
      assert.ok(html.includes(getPopiaWarrantyNotice()));

      // Statutory disclaimer wording
      assert.ok(html.includes('municipal zoning certificate'));
      assert.ok(html.includes('town planning advice'));
      assert.ok(html.includes('Development Charges quote'));

      // No §N governance markers in user-facing output
      assert.ok(!html.includes('§35'), 'User-facing HTML must spell out Section 35');
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('preserves required compliance flags and mounts /second-dwelling in App.tsx and PublicLayout.tsx', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);

    const appSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/App.tsx'),
      'utf8'
    );
    assert.ok(appSrc.includes('path="/second-dwelling"'));
    assert.ok(appSrc.includes('SecondDwellingCalculatorPage'));

    const layoutSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/layouts/PublicLayout.tsx'),
      'utf8'
    );
    const linkMatches = layoutSrc.match(/to="\/second-dwelling"/g) ?? [];
    assert.ok(
      linkMatches.length >= 3,
      'PublicLayout must link to /second-dwelling in desktop nav, mobile nav, and footer'
    );
  });
});

describe('SecondDwellingCalculatorPage Interactive JSDOM Suite', () => {
  it('restores valid URL query params, rejects invalid/negative params safely, and syncs live edits with zero API calls', async () => {
    const dom = new JSDOM(
      '<!doctype html><html><body><div id="app"></div></body></html>',
      { url: 'http://localhost/second-dwelling' }
    );

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
    const prevFetch = globalThis.fetch;

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('Unexpected fetch call');
    }) as typeof fetch;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      // 1. Valid URL params restore exact SR2 + 280m² + 180m² GFA + PT2 state
      let latestSearch = '';
      const LocationSpy: React.FC = () => {
        const loc = useLocation();
        latestSearch = loc.search;
        return null;
      };

      const root1 = createRoot(container);
      await act(async () => {
        root1.render(
          React.createElement(
            MemoryRouter,
            {
              initialEntries: [
                '/second-dwelling?zoning=SR2&area=280&gfa=180&parking=PT2',
              ],
            },
            React.createElement(LocationSpy),
            React.createElement(SecondDwellingCalculatorPage)
          )
        );
      });

      const areaInput1 = container.querySelector(
        '#second-dwelling-area-input'
      ) as HTMLInputElement | null;
      const gfaInput1 = container.querySelector(
        '#second-dwelling-gfa-input'
      ) as HTMLInputElement | null;
      const sr2Radio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('SR2'));
      const pt2Radio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('PT2'));

      assert.strictEqual(areaInput1?.value, '280');
      assert.strictEqual(gfaInput1?.value, '180');
      assert.strictEqual(sr2Radio?.getAttribute('aria-checked'), 'true');
      assert.strictEqual(pt2Radio?.getAttribute('aria-checked'), 'true');

      // 50% of 180 = 90m² (< 120m²), 200-350 band = 65% coverage, 2.0/0.0/0.0 setbacks, PT2 = 0 bays
      assert.strictEqual(
        container.querySelector('[data-testid="result-max-footprint"]')?.textContent?.trim(),
        '90 m²'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-coverage"]')?.textContent?.trim(),
        '65%'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-height"]')?.textContent?.trim(),
        '6.0m / 8.0m'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-parking"]')?.textContent?.trim(),
        '0 bays'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-street-setback"]')?.textContent?.trim(),
        '2.0 m'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-common-setback"]')?.textContent?.trim(),
        '0.0 m'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-rear-setback"]')?.textContent?.trim(),
        '0.0 m'
      );

      // Update erf area to 1200 (>1000m² band: 40% coverage, 4.5m/3.0m/3.0m setbacks) and GFA to 300 (50% = 150 -> capped at 120m²)
      await act(async () => {
        setNativeValue(areaInput1!, '1200');
        setNativeValue(gfaInput1!, '300');
      });

      assert.strictEqual(
        container.querySelector('[data-testid="result-max-footprint"]')?.textContent?.trim(),
        '120 m²'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-coverage"]')?.textContent?.trim(),
        '40%'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-street-setback"]')?.textContent?.trim(),
        '4.5 m'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-common-setback"]')?.textContent?.trim(),
        '3.0 m'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-rear-setback"]')?.textContent?.trim(),
        '3.0 m'
      );
      assert.strictEqual(
        latestSearch,
        '?zoning=SR2&area=1200&gfa=300&parking=PT2'
      );

      await act(async () => {
        root1.unmount();
      });

      // 2. Invalid/negative URL params safely fall back to defaults
      const root2 = createRoot(container);
      await act(async () => {
        root2.render(
          React.createElement(
            MemoryRouter,
            {
              initialEntries: [
                '/second-dwelling?zoning=GB7&area=-400&gfa=-25&parking=INVALID',
              ],
            },
            React.createElement(SecondDwellingCalculatorPage)
          )
        );
      });

      const areaInput2 = container.querySelector(
        '#second-dwelling-area-input'
      ) as HTMLInputElement | null;
      const gfaInput2 = container.querySelector(
        '#second-dwelling-gfa-input'
      ) as HTMLInputElement | null;
      const sr1Radio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('SR1'));
      const standardRadio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Standard'));

      assert.strictEqual(areaInput2?.value, '500');
      assert.strictEqual(gfaInput2?.value, '');
      assert.strictEqual(sr1Radio?.getAttribute('aria-checked'), 'true');
      assert.strictEqual(standardRadio?.getAttribute('aria-checked'), 'true');
      assert.strictEqual(
        container.querySelector('[data-testid="result-max-footprint"]')?.textContent?.trim(),
        '120 m²'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-coverage"]')?.textContent?.trim(),
        '60%'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-parking"]')?.textContent?.trim(),
        '1 bay'
      );

      // 3. Negative erf area suppresses role="alert" mid-typing and shows it onBlur
      await act(async () => {
        setNativeValue(areaInput2!, '-100');
      });
      assert.strictEqual(container.querySelector('[role="alert"]'), null);

      await act(async () => {
        areaInput2!.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
        areaInput2!.dispatchEvent(new dom.window.FocusEvent('blur', { bubbles: false }));
      });
      assert.ok(
        container.querySelector('[role="alert"]'),
        'onBlur on negative erf area must render role="alert"'
      );

      await act(async () => {
        root2.unmount();
      });

      // 4. Direct panel render for <200m² erf band (80% coverage, 1.0/0.0/0.0 setbacks)
      const root3 = createRoot(container);
      await act(async () => {
        root3.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(SecondDwellingCalculatorPanel, {
              initialZoning: 'SR1',
              initialAreaSqm: 180,
              initialParkingZone: 'PT1',
            })
          )
        );
      });
      assert.strictEqual(
        container.querySelector('[data-testid="result-coverage"]')?.textContent?.trim(),
        '80%'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-street-setback"]')?.textContent?.trim(),
        '1.0 m'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="result-parking"]')?.textContent?.trim(),
        '1 bay'
      );
      await act(async () => {
        root3.unmount();
      });

      assert.strictEqual(fetchCalls, 0, 'Zero network calls allowed across all interactions');
    } finally {
      globalThis.fetch = prevFetch;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
