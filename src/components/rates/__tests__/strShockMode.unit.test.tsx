/**
 * ============================================================
 * FILE: src/components/rates/__tests__/strShockMode.unit.test.tsx
 * PURPOSE:
 *   Unit and interactive JSDOM tests covering:
 *   - DMS 2015 INTENT_MAPPINGS Airbnb / STR aliases without false-positive
 *     matches on industry/industrial queries
 *   - computeStrShockComparison() FY2026/27 Residential vs Commercial deltas
 *     and R620,000 residential exemption loss
 *   - evaluateSr1StrComplianceBand() room-threshold and resident-operator rules
 *   - URL parameter parsing/serialization for str=1, rooms, resident
 *   - Interactive RatesCalculatorPage / RatesCalculatorPanel STR shock toggle,
 *     live SR1 compliance updates, and lazy-loaded CommercialSnapshotCheckoutModal
 *     handoff with TIER_2_FEASIBILITY and erf/suburb prefill.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  STATUTORY_DISCLAIMER,
  matchLandUseIntent,
  resolveStatutoryUseName,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  computeStrShockComparison,
  evaluateSr1StrComplianceBand,
} from '@/components/rates/strShockModel';
import {
  buildRatesCalculatorPath,
  parseStrGuestRooms,
  parseStrResidentOperator,
  parseStrShockMode,
} from '@/utils/ratesCalculatorUrl';
import { RatesCalculatorPage } from '@/pages/RatesCalculatorPage';

async function withRatesDom(
  initialEntry: string,
  fn: (ctx: { dom: JSDOM; body: HTMLElement; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLSelectElement',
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

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(RatesCalculatorPage)
        )
      );
    });
    await fn({ dom, body: dom.window.document.body, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) {
      g[key] = saved.get(key);
    }
    dom.window.close();
  }
}

describe('STR Rates-Shock Mode & DMS 2015 Airbnb Aliases', () => {
  it('resolves Airbnb and short-term rental aliases in INTENT_MAPPINGS without breaking industry queries', () => {
    const aliases = ['airbnb', 'short-term rental', 'short term rental', 'holiday letting', 'str'];
    for (const alias of aliases) {
      assert.strictEqual(
        resolveStatutoryUseName(alias),
        'Guest house',
        `Expected "${alias}" to resolve to Guest house`
      );
      const match = matchLandUseIntent(alias, 'SR1');
      assert.ok(match, `Expected SR1 match for "${alias}"`);
      assert.strictEqual(match.statutoryUseName, 'Guest house');
      assert.strictEqual(match.regulatoryStatus, 'CONSENT_REQUIRED');
      assert.strictEqual(match.applicationType, 'Section 42(i) Consent Use');
    }

    // Whole-word guard on "str" must not hijack "industry" or "industrial"
    assert.strictEqual(resolveStatutoryUseName('industry'), 'Industry');
    assert.strictEqual(resolveStatutoryUseName('industrial'), 'Industry');
    assert.strictEqual(resolveStatutoryUseName('Cape Town STR'), 'Guest house');
  });

  it('computes Residential vs Commercial FY2026/27 deltas and R620,000 exemption loss via computeCoctRates()', () => {
    const shock = computeStrShockComparison({ marketValueZar: 5_000_000 });
    assert.strictEqual(shock.residential.annualRatesZar, 30_704);
    assert.strictEqual(shock.commercial.annualRatesZar, 84_550);
    assert.strictEqual(shock.annualDeltaZar, 53_846);
    assert.strictEqual(shock.monthlyDeltaZar, shock.commercial.monthlyRatesZar - shock.residential.monthlyRatesZar);
    assert.strictEqual(shock.exemptionLossZar, 620_000);
    assert.ok(shock.baseFactorMultiplier > 2.4 && shock.baseFactorMultiplier < 2.42);
    assert.ok(shock.effectiveBillMultiplier !== null && shock.effectiveBillMultiplier > 2.74);
    assert.ok(
      shock.disclaimers.some((d) => d.includes('0% VAT')),
      'Disclaimers must include 0% VAT disclosure'
    );

    // Above R8,000,000 cap: residential exemption is already R0
    const aboveCap = computeStrShockComparison({ marketValueZar: 9_000_000 });
    assert.strictEqual(aboveCap.residential.rebateCapExceeded, true);
    assert.strictEqual(aboveCap.exemptionLossZar, 0);
    assert.ok(aboveCap.annualDeltaZar > 0);
  });

  it('evaluates SR1 indicative compliance bands from DMS_2015_RULES_MATRIX.SR1 with plain-English citations', () => {
    const bnbResident = evaluateSr1StrComplianceBand(3, true);
    assert.strictEqual(bnbResident.tier, 'ADDITIONAL_USE');
    assert.strictEqual(bnbResident.policyReference, 'CoCT MPBL Item 21(b)');
    assert.strictEqual(bnbResident.disclaimer, STATUTORY_DISCLAIMER);
    assert.ok(!bnbResident.headline.includes('§') && !bnbResident.summary.includes('§'));

    const nonResidentSmall = evaluateSr1StrComplianceBand(2, false);
    assert.strictEqual(nonResidentSmall.tier, 'CONSENT_REQUIRED');
    assert.ok(nonResidentSmall.headline.includes('Section 42(i) Consent Use'));

    const guestHouse = evaluateSr1StrComplianceBand(4, true);
    assert.strictEqual(guestHouse.tier, 'CONSENT_REQUIRED');
    assert.strictEqual(guestHouse.policyReference, 'CoCT MPBL Item 21(c)');
    assert.ok(guestHouse.headline.includes('Section 42(i) Consent Use'));

    const largeOperation = evaluateSr1StrComplianceBand(7, true);
    assert.strictEqual(largeOperation.tier, 'REZONING_OR_DEPARTURE');
    assert.ok(largeOperation.headline.includes('Section 42(a) Rezoning or Departure'));
    assert.ok(!largeOperation.summary.includes('§'));
  });

  it('parses and builds str, rooms, and resident URL params without changing default /rates URLs', () => {
    assert.strictEqual(parseStrShockMode(null), false);
    assert.strictEqual(parseStrShockMode('0'), false);
    assert.strictEqual(parseStrShockMode('1'), true);
    assert.strictEqual(parseStrShockMode('true'), true);

    assert.strictEqual(parseStrGuestRooms('4'), 4);
    assert.strictEqual(parseStrGuestRooms('0'), undefined);
    assert.strictEqual(parseStrGuestRooms('99'), undefined);
    assert.strictEqual(parseStrGuestRooms('abc'), undefined);

    assert.strictEqual(parseStrResidentOperator('1'), true);
    assert.strictEqual(parseStrResidentOperator('0'), false);
    assert.strictEqual(parseStrResidentOperator('invalid'), undefined);

    assert.strictEqual(
      buildRatesCalculatorPath({ val: 5_000_000, cat: 'residential', meter: 15, str: false }),
      '/rates?val=5000000&cat=residential&meter=15'
    );
    assert.strictEqual(
      buildRatesCalculatorPath({
        val: 5_000_000,
        cat: 'residential',
        meter: 15,
        str: true,
        rooms: 4,
        resident: false,
      }),
      '/rates?val=5000000&cat=residential&meter=15&str=1&rooms=4&resident=0'
    );
  });

  it('keeps STR shock mode off by default on /rates, updates SR1 pathway live, and opens lazy Tier 2 checkout modal with erf & suburb', async () => {
    // 1. Default /rates has STR shock mode off
    await withRatesDom('/rates', async ({ container }) => {
      const toggle = container.querySelector('#rates-str-shock-toggle') as HTMLButtonElement | null;
      assert.ok(toggle, 'STR shock toggle must render');
      assert.strictEqual(toggle.getAttribute('aria-pressed'), 'false');
      assert.strictEqual(
        container.querySelector('[aria-label="Short-term rental reclassification shock comparison"]'),
        null,
        'STR shock panel must stay hidden by default'
      );
    });

    // 2. Enabling STR shock mode on /rates?val=5000000&erf=2468&suburb=CAMPS+BAY shows R53,846/yr delta, SR1 band, and opens Tier 2 checkout modal
    await withRatesDom('/rates?val=5000000&erf=2468&suburb=CAMPS+BAY', async ({ dom, body, container }) => {
      const toggle = container.querySelector('#rates-str-shock-toggle') as HTMLButtonElement | null;
      assert.ok(toggle);

      await act(async () => {
        toggle.click();
      });

      assert.strictEqual(toggle.getAttribute('aria-pressed'), 'true');
      const shockSection = container.querySelector(
        '[aria-label="Short-term rental reclassification shock comparison"]'
      );
      assert.ok(shockSection, 'STR shock comparison section must appear when toggled on');

      const roomsSelect = container.querySelector('#rates-str-rooms-select') as HTMLSelectElement | null;
      const residentCheckbox = container.querySelector(
        '#rates-str-resident-checkbox'
      ) as HTMLInputElement | null;
      assert.ok(roomsSelect && residentCheckbox);

      // Select 4 guest rooms -> Section 42(i) Consent Use
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLSelectElement.prototype,
          'value'
        )?.set;
        setter?.call(roomsSelect, '4');
        roomsSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });

      const shockText = (shockSection.textContent || '').replace(/\s+/g, ' ');
      assert.ok(
        shockText.includes('53,846') || shockText.includes('53 846'),
        `Expected +R 53,846/yr delta in shock card, got: ${shockText}`
      );
      assert.ok(
        shockText.includes('620,000') || shockText.includes('620 000'),
        'Expected R 620,000 residential exemption loss callout'
      );
      assert.ok(shockText.includes('0% VAT'), 'Expected 0% VAT disclaimer');
      assert.ok(
        shockText.includes('Section 42(i) Consent Use'),
        'Expected Section 42(i) Consent Use for 4 guest rooms'
      );
      assert.ok(
        shockText.includes(STATUTORY_DISCLAIMER),
        'Expected canonical STATUTORY_DISCLAIMER inside SR1 compliance band'
      );

      // Select 7 guest rooms -> Section 42(a) Rezoning or Departure
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLSelectElement.prototype,
          'value'
        )?.set;
        setter?.call(roomsSelect, '7');
        roomsSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });
      assert.ok(
        (shockSection.textContent || '').includes('Section 42(a) Rezoning or Departure'),
        'Expected Section 42(a) Rezoning or Departure for 7 guest rooms'
      );

      // Select 2 guest rooms + uncheck resident operator -> Section 42(i) Consent Use
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLSelectElement.prototype,
          'value'
        )?.set;
        setter?.call(roomsSelect, '2');
        roomsSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });
      assert.ok(
        (shockSection.textContent || '').includes('Bed and breakfast establishment'),
        'Expected Bed and breakfast Additional Use for 2 rooms with resident operator'
      );

      await act(async () => {
        residentCheckbox.click();
      });
      assert.ok(
        (shockSection.textContent || '').includes('Section 42(i) Consent Use'),
        'Unchecking resident operator for 2 rooms must switch to Section 42(i) Consent Use'
      );

      // Click Tier 2 Dossier CTA -> lazy-loads CommercialSnapshotCheckoutModal with TIER_2_FEASIBILITY + erf/suburb
      const ctaBtn = Array.from(shockSection.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Tier 2')
      ) as HTMLButtonElement | undefined;
      assert.ok(ctaBtn, 'Tier 2 dossier CTA button must render');

      await act(async () => {
        ctaBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 150));
      });

      const modalText = body.textContent || '';
      assert.ok(
        modalText.includes('Tier 2') && modalText.includes('R450'),
        'Lazy-loaded checkout modal must pre-select Tier 2 (R450)'
      );
      const modalInputs = Array.from(body.querySelectorAll('input')) as HTMLInputElement[];
      assert.ok(
        modalInputs.some((inp) => inp.value === '2468'),
        'Checkout modal must receive active erfNumber (2468)'
      );
      assert.ok(
        modalText.includes('CAMPS BAY') || modalInputs.some((inp) => inp.value === 'CAMPS BAY'),
        'Checkout modal must receive active suburb (CAMPS BAY)'
      );
    });
  });
});
