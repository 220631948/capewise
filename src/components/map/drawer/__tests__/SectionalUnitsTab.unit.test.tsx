/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/SectionalUnitsTab.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SectionalUnitsTab covering:
 *     - Free vs Pro/Team entitlement split
 *     - Per-unit municipal roll valuation gating (MPRA s10(1): rates render
 *       when unit.valuationZar is present even if parent erf valuation is 0;
 *       advisory badge renders when units have no municipal roll valuation)
 *     - Computed pqSum and pqIntegrityStatus display (never hardcoded 100.00%)
 *     - Per-EUA statutory origin badges (Notarial Deed vs BC Rule (Unrecorded))
 *     - Updated STSMA Act 8 of 2011 s10(7)(a) & s10(7)(b) EUA disclaimer
 *     - No-scheme edge case, checkout CTA event, and per-parcel state resets
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { SectionalUnitsTab } from '../SectionalUnitsTab';
import type { DrawerTabComponentProps } from '../types';
import {
  clearPendingSectionalUnitSelection,
  setPendingSectionalUnitSelection,
} from '../../sectionalUnitSelection';
import type { ParcelRecord } from '@/types/domain';

type AuthContextValue = React.ContextType<typeof AuthContext>;

const scheme = {
  id: 'scheme-1',
  schemeNumber: 'SS 123/2020',
  name: 'Sea Point Gardens Sectional Scheme',
  parentErfId: '1029',
  totalSections: 24,
  totalFloorAreaSqm: 4800,
  registrationDate: '2020-03-15',
  status: 'REGISTERED',
  pqSum: 0.9999,
  pqIntegrityStatus: 'PQ_ROUNDING_DISCREPANCY' as const,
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
      municipalRollYear: 2025,
      valuationSource: 'COCT_GV2025_ROLL' as const,
      ratesProvenance: 'PROVENANCE_MUNICIPAL_ROLL' as const,
      exclusiveUseAreas: [
        {
          id: 'eua-1',
          euaType: 'parking',
          euaIdentifier: 'P12',
          floorAreaM2: 15,
          statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION' as const,
        },
        {
          id: 'eua-2',
          euaType: 'storeroom',
          euaIdentifier: 'S4',
          floorAreaM2: 6,
          statutoryOrigin: 'BODY_CORPORATE_RULE_UNRECORDED' as const,
        },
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
      ratesProvenance: 'PENDING' as const,
      exclusiveUseAreas: [],
    },
  ],
};

const featureWithScheme = ({
  lastValuation = 3_500_000,
  schemeOverride = scheme,
}: { lastValuation?: number; schemeOverride?: typeof scheme } = {}) =>
  ({
    id: 'erf-1029',
    erfNumber: '1029',
    allotmentArea: 'Cape Town CBD',
    zoning: 'SR1',
    lastValuation,
    sectionalScheme: schemeOverride,
  } as unknown as ParcelRecord);

const norm = (s: string): string => s.replace(/[\s\u00A0\u202F]+/g, ' ');

const render = (role: string, feature: ParcelRecord): string =>
  renderToStaticMarkup(
    React.createElement(
      AuthContext.Provider,
      { value: { role } as unknown as React.ContextType<typeof AuthContext> },
      React.createElement(SectionalUnitsTab, { feature } as unknown as React.ComponentProps<typeof SectionalUnitsTab>),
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

  it('Pro/Team tier: shows computed pqSum, pqIntegrityStatus, GV2025 roll values, per-EUA origin badges, and STSMA s10(7)(a)/(b) disclaimer', () => {
    const html = norm(render('tenant_admin', featureWithScheme({ lastValuation: 0 })));

    assert.ok(html.includes('Sea Point Gardens Sectional Scheme'), 'must show scheme name');
    assert.ok(html.includes('101'), 'door number must be shown in Pro tier');
    assert.ok(html.includes('2.38%'), 'participation quota percentage must be shown');
    assert.ok(html.includes('1 200 000'), 'unit valuation must be shown even when parent valuation is 0');
    assert.ok(html.includes('GV2025'), 'GV2025 roll year provenance badge must be shown');
    assert.ok(html.includes('Pending roll'), 'unmatched unit must display Pending roll');
    assert.ok(html.includes('99.99%'), 'must display computed pqSum instead of hardcoded 100.00%');
    assert.ok(html.includes('Rounding discrepancy'), 'must display pqIntegrityStatus badge');
    assert.ok(html.includes('P12'), 'EUA identifier P12 must be shown');
    assert.ok(html.includes('Notarial Deed'), 'registered EUA must show Notarial Deed badge');
    assert.ok(html.includes('BC Rule (Unrecorded)'), 'unregistered EUA must show BC Rule badge');
    assert.ok(html.includes('10(7)(a)'), 'STSMA s10(7)(a) Management Rules must appear in disclaimer');
    assert.ok(html.includes('10(7)(b)'), 'STSMA s10(7)(b) Conduct Rules must appear in disclaimer');
    assert.ok(!html.includes('Upgrade to Pro to view roster'), 'no upgrade CTA in Pro tier');
    // Must NOT show all-units-unavailable banner just because parent lastValuation === 0
    assert.ok(
      !html.includes('Rates unavailable (no per-unit municipal roll valuation'),
      'must not block unit rates when parent valuation is 0 but unit valuation exists',
    );
  });

  it('shows rates-unavailable advisory badge when no units have per-unit municipal roll valuations (Pro tier)', () => {
    const allPendingScheme = {
      ...scheme,
      sections: scheme.sections.map((s) => ({
        ...s,
        valuationZar: null,
        municipalRollYear: null,
        valuationSource: null,
        ratesProvenance: 'PENDING' as const,
      })),
    };
    const html = render('tenant_admin', featureWithScheme({ schemeOverride: allPendingScheme }));

    assert.ok(
      html.includes('Rates unavailable (no per-unit municipal roll valuation under MPRA s10(1))'),
      'must show rates-unavailable advisory badge when all units lack municipal roll valuations',
    );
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
            { value: { role: 'standard_user' } as unknown as React.ContextType<typeof AuthContext> },
            React.createElement(SectionalUnitsTab, { feature: featureWithScheme() } as unknown as React.ComponentProps<typeof SectionalUnitsTab>),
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
            { value: { role: 'tenant_admin' } as unknown as React.ContextType<typeof AuthContext> },
            React.createElement(SectionalUnitsTab, { feature: featureA } as unknown as React.ComponentProps<typeof SectionalUnitsTab>),
          ),
        );
      });

      const searchInput = container.querySelector('#sectional-units-search') as HTMLInputElement;
      assert.ok(searchInput, 'search input must render in Pro tier');

      await act(async () => {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value',
        )?.set;
        nativeSetter?.call(searchInput, '101');
        searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
      assert.strictEqual(searchInput.value, '101');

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
      assert.ok(
        container.textContent?.includes('Notarial Deed'),
        'unit detail view must show per-EUA statutory origin badge',
      );

      // Switch to a different sectional-scheme parcel
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'tenant_admin' } as unknown as React.ContextType<typeof AuthContext> },
            React.createElement(SectionalUnitsTab, { feature: featureB } as unknown as React.ComponentProps<typeof SectionalUnitsTab>),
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

  it('Pro tier: receives bubbling capewise:unit-selected dispatched from map container', async () => {
    const dom = new JSDOM(
      '<!doctype html><html><body><div id="map-container"></div><div id="app"></div></body></html>',
      { url: 'http://localhost/app/map' },
    );

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevCustomEvent = globalThis.CustomEvent;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    clearPendingSectionalUnitSelection();

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const mapContainer = dom.window.document.getElementById('map-container')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'tenant_admin' } as unknown as AuthContextValue },
            React.createElement(SectionalUnitsTab, {
              feature: featureWithScheme(),
            } as unknown as DrawerTabComponentProps),
          ),
        );
      });

      assert.ok(
        !container.textContent?.includes('Back to roster'),
        'must start on the roster view',
      );

      // Simulate SectionalUnitsLayer dispatching a bubbling CustomEvent on mapInstance.getContainer()
      await act(async () => {
        mapContainer.dispatchEvent(
          new dom.window.CustomEvent('capewise:unit-selected', {
            bubbles: true,
            detail: { unit: { id: 'sec-1' }, parentErfId: 'erf-1029' },
          }),
        );
      });

      assert.ok(
        container.textContent?.includes('Back to roster'),
        'bubbling capewise:unit-selected from map container must open unit detail view',
      );
      assert.ok(
        container.textContent?.includes('Section 1'),
        'must display the clicked section detail card',
      );
    } finally {
      clearPendingSectionalUnitSelection();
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

  it('Pro tier: consumes pending selection on lazy mount and ignores stale selection from another erf', async () => {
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

    const featureB = {
      ...featureWithScheme(),
      id: 'erf-2048',
      erfNumber: '2048',
      sectionalScheme: schemeB,
    } as unknown as ParcelRecord;

    try {
      // Simulate first-click before SectionalUnitsTab mounts lazily
      setPendingSectionalUnitSelection({ parentErfId: 'erf-1029', unitId: 'sec-2' });

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'tenant_admin' } as unknown as AuthContextValue },
            React.createElement(SectionalUnitsTab, {
              feature: featureWithScheme(),
            } as unknown as DrawerTabComponentProps),
          ),
        );
      });

      assert.ok(
        container.textContent?.includes('Back to roster') &&
          container.textContent?.includes('Section 2'),
        'must open Section 2 detail card immediately on lazy mount from pending selection',
      );

      // Record a pending selection for erf-1029, then switch to erf-2048
      setPendingSectionalUnitSelection({ parentErfId: 'erf-1029', unitId: 'sec-1' });

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'tenant_admin' } as unknown as AuthContextValue },
            React.createElement(SectionalUnitsTab, {
              feature: featureB,
            } as unknown as DrawerTabComponentProps),
          ),
        );
      });

      assert.ok(
        !container.textContent?.includes('Back to roster'),
        'must not apply stale pending selection from previous erf after switching parcels',
      );
      assert.ok(
        container.textContent?.includes('Camps Bay Terraces'),
        'must render roster for the new parcel',
      );

      // Live event targeting the previous erf must also be ignored
      await act(async () => {
        dom.window.dispatchEvent(
          new dom.window.CustomEvent('capewise:unit-selected', {
            bubbles: true,
            detail: { unit: { id: 'sec-b1' }, parentErfId: 'erf-1029' },
          }),
        );
      });

      assert.ok(
        !container.textContent?.includes('Back to roster'),
        'must ignore capewise:unit-selected events targeting a different parentErfId',
      );
    } finally {
      clearPendingSectionalUnitSelection();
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

  it('Pro tier: opens unit detail directly on first mount from selectedSectionalUnitId, updates on prop change, and clears on back/parcel switch', async () => {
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
    clearPendingSectionalUnitSelection();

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

    let clearCount = 0;
    const onClearSelectedSectionalUnit = () => {
      clearCount += 1;
    };

    try {
      // First click when drawer was closed: tab mounts with selectedSectionalUnitId='sec-1'
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'tenant_admin' } as unknown as AuthContextValue },
            React.createElement(SectionalUnitsTab, {
              feature: featureA,
              selectedSectionalUnitId: 'sec-1',
              onClearSelectedSectionalUnit,
            } as unknown as DrawerTabComponentProps),
          ),
        );
      });

      assert.ok(
        container.textContent?.includes('Section 1'),
        'must open Section 1 detail card on initial mount',
      );
      assert.ok(
        container.textContent?.includes('Back to roster'),
        'must render detail view instead of roster on initial mount',
      );
      assert.strictEqual(clearCount, 0, 'must not clear selection on initial mount');

      // Repeat click on a different marker updates selectedSectionalUnitId -> 'sec-2'
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'tenant_admin' } as unknown as AuthContextValue },
            React.createElement(SectionalUnitsTab, {
              feature: featureA,
              selectedSectionalUnitId: 'sec-2',
              onClearSelectedSectionalUnit,
            } as unknown as DrawerTabComponentProps),
          ),
        );
      });

      assert.ok(
        container.textContent?.includes('Section 2'),
        'must update detail card when selectedSectionalUnitId prop changes',
      );

      // Clicking "Back to roster" clears local state and notifies parent
      const backBtn = container.querySelector(
        'button[aria-label="Back to roster — sectional units"]',
      ) as HTMLButtonElement;
      assert.ok(backBtn, 'Back to roster button must render');
      await act(async () => {
        backBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      assert.strictEqual(clearCount, 1, 'clicking Back to roster must call onClearSelectedSectionalUnit');
      assert.ok(
        !container.textContent?.includes('Back to roster'),
        'clicking Back to roster must return to roster view',
      );

      // Re-select sec-1 via prop, then switch to another parent erf -> must reset cleanly
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'tenant_admin' } as unknown as AuthContextValue },
            React.createElement(SectionalUnitsTab, {
              feature: featureA,
              selectedSectionalUnitId: 'sec-1',
              onClearSelectedSectionalUnit,
            } as unknown as DrawerTabComponentProps),
          ),
        );
      });
      assert.ok(container.textContent?.includes('Section 1'));

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'tenant_admin' } as unknown as AuthContextValue },
            React.createElement(SectionalUnitsTab, {
              feature: featureB,
              selectedSectionalUnitId: 'sec-1',
              onClearSelectedSectionalUnit,
            } as unknown as DrawerTabComponentProps),
          ),
        );
      });

      assert.strictEqual(clearCount, 2, 'switching feature.id must call onClearSelectedSectionalUnit');
      assert.ok(
        !container.textContent?.includes('Back to roster'),
        'switching parent erf must exit unit detail view',
      );
      assert.ok(
        container.textContent?.includes('Camps Bay Terraces'),
        'switching parent erf must show new scheme roster',
      );
    } finally {
      clearPendingSectionalUnitSelection();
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

  it('standard_user with credit_pack entitlement unlocks Pro roster and displays prepaid credit status badge', async () => {
    const { auth } = await import('@/lib/firebase');
    await auth.authStateReady();

    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevCustomEvent = globalThis.CustomEvent;
    const prevFetch = globalThis.fetch;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    const mutableAuth = auth as unknown as { currentUser: unknown };
    const savedUser = auth.currentUser;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    mutableAuth.currentUser = {
      uid: 'credit-std-user',
      getIdToken: async () => 'credit-id-token',
    };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/billing/entitlements/status')) {
        return new Response(
          JSON.stringify({
            entitled: true,
            entitlementSource: 'credit_pack',
            creditBalance: 3,
            planId: 'free',
            exportsUsed: 5,
            exportQuota: 5,
            quotaExhausted: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'standard_user', user: auth.currentUser } as unknown as AuthContextValue },
            React.createElement(SectionalUnitsTab, { feature: featureWithScheme() } as unknown as DrawerTabComponentProps),
          ),
        );
      });
      for (let i = 0; i < 6; i++) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }

      const text = norm(container.textContent || '');
      assert.ok(text.includes('101'), 'Pro roster door number must be unlocked for credit_pack user');
      assert.ok(text.includes('2.38%'), 'Pro roster participation quota must be unlocked for credit_pack user');
      assert.ok(!text.includes('Upgrade to Pro to view roster'), 'Upgrade CTA must not render when credit_pack unlocks roster');

      const badge = container.querySelector('[data-testid="sectional-credit-pack-badge"]');
      assert.ok(badge, 'Credit-backed status badge must render in scheme header');
      assert.ok(
        norm(badge.textContent || '').includes('3 credits remaining'),
        `Expected remaining credit count in badge, got: ${badge.textContent}`,
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      mutableAuth.currentUser = savedUser;
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
