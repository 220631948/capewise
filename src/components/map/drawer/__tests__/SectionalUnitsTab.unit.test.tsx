/** * ============================================================
 * FILE: src/components/map/drawer/__tests__/SectionalUnitsTab.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SectionalUnitsTab covering the free vs Pro/Team
 *   entitlement split and the no-scheme edge case.
 *
 * RESPONSIBILITIES:
 *   - FREE (standard_user without Pro entitlement): exact unit count +
 *     blurred teaser + 'Upgrade to Pro to view roster' CTA; no PQ,
 *     valuation or door numbers exposed.
 *   - Pro/Team (privileged role): full roster with door numbers, PQ %,
 *     derived valuation and EUAs.
 *   - No sectional scheme: renders nothing.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { SectionalUnitsTab } from '../SectionalUnitsTab';
import type { ParcelRecord } from '@/types/domain';

const scheme = {
  id: 'scheme-1',
  schemeNumber: 'SS 123/2020',
  name: 'Sea Point Gardens Sectional Scheme',
  parentErfId: '1029',
  totalSections: 24,
  totalFloorAreaSqm: 4800,
  registrationDate: '2020-03-15',
  status: 'REGISTERED',
  sections: [
    {
      id: 'sec-1',
      schemeId: 'scheme-1',
      sectionNumber: 1,
      doorNumber: '101',
      floorAreaM2: 85,
      participationQuota: 0.0238,
      floorLevel: '1',
      useType: 'residential',
      valuationZar: 1_200_000,
      exclusiveUseAreas: [
        { id: 'eua-1', euaType: 'parking', euaIdentifier: 'P12', floorAreaM2: 15 },
      ],
    },
    {
      id: 'sec-2',
      schemeId: 'scheme-1',
      sectionNumber: 2,
      doorNumber: null,
      floorAreaM2: 60,
      participationQuota: 0.015,
      floorLevel: null,
      useType: 'residential',
      valuationZar: null,
      exclusiveUseAreas: [],
    },
  ],
};

const featureWithScheme = ({
  lastValuation = 3_500_000,
}: { lastValuation?: number } = {}) =>
  ({
    id: 'erf-1029',
    erfNumber: '1029',
    allotmentArea: 'Cape Town CBD',
    zoning: 'SR1',
    lastValuation,
    sectionalScheme: scheme,
  } as unknown as ParcelRecord);

const norm = (s: string): string => s.replace(/[\s\u00A0\u202F]+/g, ' ');

const render = (role: string, feature: ParcelRecord): string =>
  renderToStaticMarkup(
    React.createElement(
      AuthContext.Provider,
      { value: { role } as any },
      React.createElement(SectionalUnitsTab, { feature } as any),
    ),
  );

describe('SectionalUnitsTab', () => {
  it('FREE tier: shows unit count + blurred teaser + upgrade CTA, hides PQ/valuation/door numbers', () => {
    const html = norm(render('standard_user', featureWithScheme()));

    assert.ok(html.includes('Upgrade to Pro to view roster'), 'must show upgrade CTA');
    assert.ok(html.includes('24 units'), 'must show exact unit count');
    assert.ok(html.includes('Sea Point Gardens Sectional Scheme'), 'must show scheme name');

    // Sensitive roster data must NOT be exposed in the free tier
    assert.ok(!html.includes('101'), 'door number must be hidden in free tier');
    assert.ok(!html.includes('2.38%'), 'participation quota must be hidden in free tier');
    assert.ok(!norm(html).includes('1 200 000'), 'unit valuation must be hidden in free tier');
    assert.ok(!html.includes('P12'), 'EUA must be hidden in free tier');
  });

  it('Pro/Team tier: shows full roster with door numbers, PQ %, valuation and EUAs', () => {
    const html = norm(render('tenant_admin', featureWithScheme()));

    assert.ok(html.includes('Sea Point Gardens Sectional Scheme'), 'must show scheme name');
    assert.ok(html.includes('101'), 'door number must be shown in Pro tier');
    assert.ok(html.includes('2.38%'), 'participation quota percentage must be shown');
    assert.ok(html.includes('1 200 000'), 'unit valuation must be shown');
    assert.ok(html.includes('P12'), 'EUA identifier must be shown');
    assert.ok(!html.includes('Upgrade to Pro to view roster'), 'no upgrade CTA in Pro tier');
  });

  it('computes FY2025 monthly rates per unit from unit.valuationZar even when parent valuation is 0, and shows pending advisory for unvalued units', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevCustomEvent = globalThis.CustomEvent;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'tenant_admin' } as any },
            React.createElement(SectionalUnitsTab, { feature: featureWithScheme({ lastValuation: 0 }) } as any),
          ),
        );
      });

      // Roster shows pending valuation advisory because sec-2 has valuationZar: null
      assert.ok(
        container.textContent?.includes('Pending municipal roll valuation for unvalued units'),
        'must show pending advisory when some units lack valuation',
      );

      // Click Section 1 (valuationZar = 1_200_000, parent lastValuation = 0)
      const sec1Btn = container.querySelector('button[aria-label="Select section 1"]') as HTMLButtonElement;
      assert.ok(sec1Btn, 'select section 1 button must render');
      await act(async () => {
        sec1Btn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      const sec1Text = norm(container.textContent ?? '');
      assert.ok(
        !sec1Text.includes('Rates unavailable (no municipal roll value)'),
        'valued unit must compute FY2025 rates even when parentVal is 0',
      );
      assert.ok(
        sec1Text.includes('R '),
        'valued unit must display formatted ZAR monthly rates',
      );

      // Go back to roster and click Section 2 (valuationZar = null)
      const backBtn = container.querySelector('button[aria-label="Back to roster — sectional units"]') as HTMLButtonElement;
      assert.ok(backBtn, 'back button must render');
      await act(async () => {
        backBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      const sec2Btn = container.querySelector('button[aria-label="Select section 2"]') as HTMLButtonElement;
      assert.ok(sec2Btn, 'select section 2 button must render');
      await act(async () => {
        sec2Btn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      assert.ok(
        container.textContent?.includes('Rates unavailable (no municipal roll value)'),
        'unvalued unit must display rates-unavailable advisory in detail view',
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('displays computed pqSum percentage and pqIntegrityStatus badge instead of hardcoded 100.00%', () => {
    const html = norm(render('tenant_admin', featureWithScheme()));
    // scheme sections have PQs 0.0238 + 0.015 = 0.0388 => 3.88%
    assert.ok(html.includes('3.88%'), 'must display computed pqSum percentage');
    assert.ok(!html.includes('100.00%'), 'must not hardcode 100.00% when pqSum is 0.0388');
    assert.ok(
      html.includes('data-pq-integrity-status="PQ_SUM_INTEGRITY_VIOLATION"'),
      'must render pqIntegrityStatus badge attribute',
    );
    assert.ok(html.includes('PQ mismatch'), 'must display user-facing badge label for PQ mismatch');

    const balancedFeature = {
      ...featureWithScheme(),
      sectionalScheme: {
        ...scheme,
        sections: [
          { ...scheme.sections[0], participationQuota: 0.6 },
          { ...scheme.sections[1], participationQuota: 0.4 },
        ],
      },
    } as unknown as ParcelRecord;
    const balancedHtml = norm(render('tenant_admin', balancedFeature));
    assert.ok(balancedHtml.includes('100.00%'), 'balanced scheme displays 100.00%');
    assert.ok(
      balancedHtml.includes('data-pq-integrity-status="BALANCED"'),
      'balanced scheme renders BALANCED status',
    );
    assert.ok(balancedHtml.includes('Balanced'), 'balanced scheme displays Balanced badge');
  });

  it('renders nothing when the feature has no sectional scheme', () => {
    const html = render(
      'tenant_admin',
      ({ id: 'erf-999', erfNumber: '999', zoning: 'SR1' } as unknown as ParcelRecord),
    );

    assert.strictEqual(html, '', 'must render no content without a scheme');
  });

  it('FREE tier: clicking Upgrade CTA dispatches capewise:open-commercial-checkout with feature and erf', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevCustomEvent = globalThis.CustomEvent;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const received: unknown[] = [];
    const listener = (event: Event) => {
      received.push((event as CustomEvent).detail);
    };
    dom.window.addEventListener('capewise:open-commercial-checkout', listener);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'standard_user' } as any },
            React.createElement(SectionalUnitsTab, { feature: featureWithScheme() } as any),
          ),
        );
      });

      const upgradeBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Upgrade to Pro to view roster'),
      );
      assert.ok(upgradeBtn, 'Upgrade to Pro to view roster button must render');

      await act(async () => {
        upgradeBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      assert.deepStrictEqual(received, [{ feature: 'sectional-units', erf: '1029' }]);
    } finally {
      dom.window.removeEventListener('capewise:open-commercial-checkout', listener);
      await act(async () => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('Pro tier: resets selectedUnitId and searchQuery when feature.id changes', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevCustomEvent = globalThis.CustomEvent;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const schemeB = {
      ...scheme,
      id: 'scheme-2',
      schemeNumber: 'SS 456/2021',
      name: 'Camps Bay Terraces',
      parentErfId: '2048',
      sections: [
        {
          ...scheme.sections[0],
          id: 'sec-b1',
          schemeId: 'scheme-2',
          sectionNumber: 9,
          doorNumber: '901',
        },
      ],
    };

    const featureA = featureWithScheme();
    const featureB = {
      ...featureWithScheme(),
      id: 'erf-2048',
      erfNumber: '2048',
      sectionalScheme: schemeB,
    } as unknown as ParcelRecord;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'tenant_admin' } as any },
            React.createElement(SectionalUnitsTab, { feature: featureA } as any),
          ),
        );
      });

      const searchInput = container.querySelector('#sectional-units-search') as HTMLInputElement;
      assert.ok(searchInput, 'search input must render in Pro tier');

      // Enter search query
      await act(async () => {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value',
        )?.set;
        nativeSetter?.call(searchInput, '101');
        searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
      assert.strictEqual(searchInput.value, '101');

      // Select section 1 to enter unit detail view
      const selectBtn = container.querySelector(
        'button[aria-label="Select section 1"]',
      ) as HTMLButtonElement;
      assert.ok(selectBtn, 'select section button must render');
      await act(async () => {
        selectBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      assert.ok(
        container.textContent?.includes('Back to roster'),
        'must show unit detail view after selecting a section',
      );

      // Switch to a different sectional-scheme parcel
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'tenant_admin' } as any },
            React.createElement(SectionalUnitsTab, { feature: featureB } as any),
          ),
        );
      });

      assert.ok(
        !container.textContent?.includes('Back to roster'),
        'must exit unit detail view when feature.id changes',
      );
      assert.ok(
        container.textContent?.includes('Camps Bay Terraces'),
        'must render the new scheme roster',
      );
      const resetInput = container.querySelector('#sectional-units-search') as HTMLInputElement;
      assert.ok(resetInput, 'search input must be visible on roster after parcel switch');
      assert.strictEqual(resetInput.value, '', 'searchQuery must reset on feature.id change');
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
