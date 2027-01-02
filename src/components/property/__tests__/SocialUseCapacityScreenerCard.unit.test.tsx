/**
 * ============================================================
 * FILE: src/components/property/__tests__/SocialUseCapacityScreenerCard.unit.test.tsx
 * PURPOSE:
 *   JSDOM unit tests for SocialUseCapacityScreenerCard and PermitRightsMatrixView
 *   social-use queries (ECD / Crèche and Primary Clinic / Medical Consulting Rooms).
 *
 * RESPONSIBILITIES:
 *   - Verify entering 6, 15, and 40 children updates consent trigger badges and
 *     capacity readouts deterministically with zero network calls
 *   - Verify small parcels trigger the capacity warning badge at 1.5 m² indoor
 *     or 2.0 m² outdoor per child
 *   - Verify Primary Clinic / Medical Consulting Rooms mode displays statutory
 *     verdicts and DMS Item 137 parking bay requirements
 *   - Verify PermitRightsMatrixView resolves "clinic 4 practitioners" and
 *     "medical consulting rooms" to Clinic / Medical consulting rooms (not
 *     Business premises) and displays Item 137 parking bay counts
 *
 * ARCHITECTURE ROLE:
 *   UI regression suite for ParcelDetailPage zoning drawer social-use screening.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/property/SocialUseCapacityScreenerCard
 *   - @/components/planning/permitwise/PermitRightsMatrixView
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter } from 'react-router';
import { AuthContext } from '@/contexts/AuthContext';
import { SocialUseCapacityScreenerCard } from '../SocialUseCapacityScreenerCard';
import { SocialFacilityWorkbenchTab } from '../SocialFacilityWorkbenchTab';
import { PermitRightsMatrixView } from '@/components/planning/permitwise/PermitRightsMatrixView';
import type { ErfRecord } from '@/types/spatial';

function setupDom(): {
  dom: JSDOM;
  container: HTMLDivElement;
  cleanup: () => void;
} {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/app/parcel/C01600070000102900000',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevHTMLInputElement = globalThis.HTMLInputElement;
  const prevHTMLSelectElement = globalThis.HTMLSelectElement;
  const prevEvent = globalThis.Event;

  (globalThis as unknown as { window: Window }).window = dom.window as unknown as Window;
  (globalThis as unknown as { document: Document }).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as unknown as { HTMLElement: typeof HTMLElement }).HTMLElement =
    dom.window.HTMLElement;
  (globalThis as unknown as { HTMLInputElement: typeof HTMLInputElement }).HTMLInputElement =
    dom.window.HTMLInputElement;
  (globalThis as unknown as { HTMLSelectElement: typeof HTMLSelectElement }).HTMLSelectElement =
    dom.window.HTMLSelectElement;
  (globalThis as unknown as { Event: typeof Event }).Event = dom.window.Event;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root') as HTMLDivElement;

  return {
    dom,
    container,
    cleanup: () => {
      dom.window.close();
      (globalThis as unknown as { window: unknown }).window = prevWindow;
      (globalThis as unknown as { document: unknown }).document = prevDocument;
      Object.defineProperty(globalThis, 'navigator', {
        value: prevNavigator,
        configurable: true,
        writable: true,
      });
      (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = prevHTMLElement;
      (globalThis as unknown as { HTMLInputElement: unknown }).HTMLInputElement =
        prevHTMLInputElement;
      (globalThis as unknown as { HTMLSelectElement: unknown }).HTMLSelectElement =
        prevHTMLSelectElement;
      (globalThis as unknown as { Event: unknown }).Event = prevEvent;
    },
  };
}

function setReactInputValue(input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    input.ownerDocument.defaultView!.HTMLInputElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input', { bubbles: true }));
}

function setReactSelectValue(select: HTMLSelectElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    select.ownerDocument.defaultView!.HTMLSelectElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(select, value);
  select.dispatchEvent(new select.ownerDocument.defaultView!.Event('change', { bubbles: true }));
}

describe('SocialUseCapacityScreenerCard deterministic UI behavior', () => {
  test('entering 6, 15, and 40 children updates consent badge and capacity readout with zero network calls', async () => {
    const { container, cleanup } = setupDom();
    const { createRoot } = await import('react-dom/client');

    let fetchCallCount = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetchCallCount += 1;
      throw new Error('Unexpected network call');
    }) as unknown as typeof fetch;

    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(SocialUseCapacityScreenerCard, {
            parcelId: 'C01600070000102900000',
            zoningCode: 'SR1',
            parcelAreaM2: 400,
            erfNumber: '1029',
            suburb: 'Claremont',
          })
        );
      });

      const input = container.querySelector('#social-screener-children-input') as HTMLInputElement;
      assert.ok(input, 'Child count input must render');

      // Default 15 children on SR1 -> Section 42(i) Consent Use
      const badge15 = container.querySelector('[data-testid="social-use-consent-badge"]');
      assert.ok(badge15?.textContent?.includes('Section 42(i) Consent Use'));
      assert.ok(
        container.querySelector('[data-testid="social-use-stop-drop-bays"]')?.textContent?.trim() ===
          '1'
      );

      // Change to 6 children -> Additional Use (Home child care)
      await act(async () => {
        setReactInputValue(input, '6');
      });
      const badge6 = container.querySelector('[data-testid="social-use-consent-badge"]');
      assert.ok(
        badge6?.textContent?.includes('Additional Use') &&
          badge6?.textContent?.includes('Home child care'),
        `Expected Additional Use (Home child care), got: ${badge6?.textContent}`
      );

      // Change to 40 children -> Section 42(i) Consent Use + Scale Departure, 2 stop-and-drop bays
      await act(async () => {
        setReactInputValue(input, '40');
      });
      const badge40 = container.querySelector('[data-testid="social-use-consent-badge"]');
      assert.ok(
        badge40?.textContent?.includes('Scale Departure'),
        `Expected Scale Departure badge for 40 children on SR1, got: ${badge40?.textContent}`
      );
      assert.strictEqual(
        container.querySelector('[data-testid="social-use-stop-drop-bays"]')?.textContent?.trim(),
        '2'
      );

      // Statutory disclaimer must always render
      const disclaimer = container.querySelector('[data-testid="social-use-statutory-disclaimer"]');
      assert.ok(disclaimer && disclaimer.textContent && disclaimer.textContent.length > 40);

      assert.strictEqual(
        fetchCallCount,
        0,
        'Child count changes must not trigger any network calls'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = origFetch;
      cleanup();
    }
  });

  test('displays capacity warning badge when parcel floor or yard area cannot fit requested children', async () => {
    const { container, cleanup } = setupDom();
    const { createRoot } = await import('react-dom/client');

    const root = createRoot(container);
    try {
      // 100 m² SR1 parcel (Item 22 <=200 m² band: 80% coverage -> 80 m² footprint / 53 indoor, 20 m² yard / 10 outdoor)
      await act(async () => {
        root.render(
          React.createElement(SocialUseCapacityScreenerCard, {
            parcelId: 'C01600070000102900000',
            zoningCode: 'SR1',
            parcelAreaM2: 100,
          })
        );
      });

      const input = container.querySelector('#social-screener-children-input') as HTMLInputElement;

      // Default 15 children exceeds the 10-child outdoor cap -> warning badge shown
      const warningBadge15 = container.querySelector(
        '[data-testid="social-use-capacity-warning-badge"]'
      );
      assert.ok(
        warningBadge15,
        'Capacity warning badge must render when 15 children exceeds 10-child outdoor cap'
      );
      assert.ok(warningBadge15.textContent?.includes('Capacity Warning'));

      // Lowering to 6 children in PT2 (0 off-street parking deduction) fits within 10 max recommended -> ok badge shown
      const parkingSelect = container.querySelector(
        '#social-screener-parking-zone'
      ) as HTMLSelectElement;
      await act(async () => {
        setReactSelectValue(parkingSelect, 'PT2');
        setReactInputValue(input, '6');
      });
      assert.ok(
        container.querySelector('[data-testid="social-use-capacity-ok-badge"]'),
        '6 children in PT2 should fit on 100 m² SR1 parcel'
      );

      // Raising to 40 children re-triggers warning badge
      await act(async () => {
        setReactInputValue(input, '40');
      });
      const warningBadge40 = container.querySelector(
        '[data-testid="social-use-capacity-warning-badge"]'
      );
      assert.ok(warningBadge40, 'Capacity warning badge must render when child count exceeds parcel');
      assert.ok(warningBadge40.textContent?.includes('Capacity Warning'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  test('switches to Primary Clinic / Consulting Rooms and displays Item 137 practitioner bays', async () => {
    const { container, cleanup } = setupDom();
    const { createRoot } = await import('react-dom/client');

    let fetchCallCount = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetchCallCount += 1;
      throw new Error('Unexpected network call');
    }) as unknown as typeof fetch;

    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(SocialUseCapacityScreenerCard, {
            parcelId: 'C01600070000102900000',
            zoningCode: 'LB1',
            parcelAreaM2: 650,
          })
        );
      });

      const buttons = Array.from(container.querySelectorAll('button'));
      const clinicTab = buttons.find((b) =>
        b.textContent?.includes('Primary Clinic / Consulting Rooms')
      );
      assert.ok(clinicTab, 'Primary Clinic mode button must exist');

      await act(async () => {
        clinicTab.click();
      });

      // Default 4 practitioners for Clinic on LB1 -> 16 bays (4 bays/room)
      const parkingTotal = container.querySelector('[data-testid="social-use-parking-total"]');
      assert.ok(
        parkingTotal?.textContent?.includes('16 bays'),
        `Expected 16 bays for 4-room Clinic, got: ${parkingTotal?.textContent}`
      );
      assert.strictEqual(fetchCallCount, 0);
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = origFetch;
      cleanup();
    }
  });
});

describe('PermitRightsMatrixView Clinic & Medical Consulting Rooms Search', () => {
  test('querying clinic or medical consulting rooms resolves to statutory medical use and shows Item 137 parking', async () => {
    const { container, cleanup } = setupDom();
    const { createRoot } = await import('react-dom/client');

    const origFetch = globalThis.fetch;
    // Simulate offline/local fallback so intentMatch renders immediately after debounce without backend
    globalThis.fetch = (async () => {
      throw new Error('Offline test');
    }) as unknown as typeof fetch;

    const feature: ErfRecord = {
      id: 'C01600070000102900000',
      erfNumber: '1029',
      suburb: 'Claremont',
      allotmentArea: 'Claremont',
      zoning: 'LB1',
      areaSqm: 650,
      center: { lng: 18.465, lat: -33.985 },
      properties: { ERF_NO: '1029', SUBURB: 'Claremont', ZONING: 'LB1' },
    };

    const mockAuth = {
      user: null,
      loading: false,
      isAuthenticated: false,
      signIn: async () => {},
      signOut: async () => {},
      register: async () => {},
      resetPassword: async () => {},
    };

    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: mockAuth as never },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/parcel/C01600070000102900000'] },
              React.createElement(PermitRightsMatrixView, { feature })
            )
          )
        );
      });

      const searchInput = container.querySelector('input[type="text"]') as HTMLInputElement;
      assert.ok(searchInput, 'PermitWise search input must render');

      await act(async () => {
        setReactInputValue(searchInput, 'medical consulting rooms 4 practitioners');
      });

      const bodyText = container.textContent || '';
      assert.ok(
        bodyText.includes('Statutory Match: "Medical consulting rooms"'),
        `Expected Medical consulting rooms match, got: ${bodyText.slice(0, 400)}`
      );
      assert.ok(
        !bodyText.includes('Statutory Match: "Business premises"'),
        'Must not resolve medical consulting rooms to Business premises'
      );

      const parkingReadout = container.querySelector(
        '[data-testid="permitwise-social-parking-readout"]'
      );
      assert.ok(parkingReadout, 'DMS Item 137 parking readout must render in PermitRightsMatrixView');
      assert.ok(
        parkingReadout.textContent?.includes('20 bays'),
        `Expected 20 bays for 4 medical consulting rooms, got: ${parkingReadout.textContent}`
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = origFetch;
      cleanup();
    }
  });
});

describe('Cross-Tab UI Parity: SocialUseCapacityScreenerCard vs SocialFacilityWorkbenchTab', () => {
  test('renders identical primary-right verdict, advisory notices, and parking totals for 40-child ECD on CO1 and 500 m² GR4 capacity', async () => {
    const { container, cleanup } = setupDom();
    const { createRoot } = await import('react-dom/client');

    let fetchCallCount = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetchCallCount += 1;
      throw new Error('Unexpected network call');
    }) as unknown as typeof fetch;

    const root = createRoot(container);
    try {
      // 1. 40-child ECD on CO1 (600 m²) — both tabs must agree on Primary Right + advisory notice + 4 bays
      await act(async () => {
        root.render(
          React.createElement(
            'div',
            null,
            React.createElement(SocialUseCapacityScreenerCard, {
              parcelId: 'C01600070000102900000',
              zoningCode: 'CO1',
              parcelAreaM2: 600,
              erfNumber: '1029',
              suburb: 'Claremont',
            }),
            React.createElement(SocialFacilityWorkbenchTab, {
              zoningCode: 'CO1',
              parcelAreaM2: 600,
              erfNumber: '1029',
              suburb: 'Claremont',
              initialFacilityType: 'ecd',
            })
          )
        );
      });

      const screenerChildren = container.querySelector('#social-screener-children-input') as HTMLInputElement;
      const workbenchChildren = container.querySelector('#sf-child-count') as HTMLInputElement;

      await act(async () => {
        setReactInputValue(screenerChildren, '40');
        setReactInputValue(workbenchChildren, '40');
      });

      const screenerBadge = container.querySelector('[data-testid="social-use-consent-badge"]')?.textContent || '';
      const workbenchBadge = container.querySelector('[data-testid="sf-status-badge"]')?.textContent || '';
      assert.ok(screenerBadge.includes('Primary Right'), `Screener must show Primary Right, got: ${screenerBadge}`);
      assert.ok(workbenchBadge.includes('Primary Right'), `Workbench must show Primary Right, got: ${workbenchBadge}`);

      const screenerAdvisory = container.querySelector('[data-testid="social-use-advisory-notices"]')?.textContent || '';
      const workbenchAdvisory = container.querySelector('[data-testid="sf-advisory-notices"]')?.textContent || '';
      assert.ok(screenerAdvisory.includes('Advisory Review'), 'Screener must display advisory notice for 40-child CO1 ECD');
      assert.ok(workbenchAdvisory.includes('Advisory Review'), 'Workbench must display advisory notice for 40-child CO1 ECD');

      assert.strictEqual(
        container.querySelector('[data-testid="social-use-stop-drop-bays"]')?.textContent?.trim(),
        container.querySelector('[data-testid="sf-stop-drop-bays"]')?.textContent?.trim(),
        'Stop-and-drop bays must match across both tabs'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="social-use-staff-bays"]')?.textContent?.trim(),
        container.querySelector('[data-testid="sf-staff-bays"]')?.textContent?.trim(),
        'Staff/classroom bays must match across both tabs'
      );
      assert.ok(
        container.querySelector('[data-testid="social-use-parking-total"]')?.textContent?.includes('4 bays') &&
          container.querySelector('[data-testid="sf-parking-total"]')?.textContent?.includes('4 bays'),
        'Total Item 137 parking bays must match (4 bays) across both tabs'
      );

      // 2. 500 m² GR4 erf — identical indoor & outdoor child limits with visible floor-basis & deduction labels
      await act(async () => {
        root.render(
          React.createElement(
            'div',
            null,
            React.createElement(SocialUseCapacityScreenerCard, {
              parcelId: 'C01600070000102900000',
              zoningCode: 'GR4',
              parcelAreaM2: 500,
              erfNumber: '1029',
              suburb: 'Claremont',
            }),
            React.createElement(SocialFacilityWorkbenchTab, {
              zoningCode: 'GR4',
              parcelAreaM2: 500,
              erfNumber: '1029',
              suburb: 'Claremont',
              initialFacilityType: 'ecd',
            })
          )
        );
      });

      await act(async () => {
        setReactInputValue(
          container.querySelector('#social-screener-children-input') as HTMLInputElement,
          '15'
        );
        setReactInputValue(
          container.querySelector('#sf-child-count') as HTMLInputElement,
          '15'
        );
      });

      // Single-storey default: 150 indoor, 75 outdoor
      assert.ok(
        container.querySelector('[data-testid="social-use-indoor-cap"]')?.textContent?.includes('150 children') &&
          container.querySelector('[data-testid="sf-indoor-cap"]')?.textContent?.includes('Max 150 children'),
        'Single-storey GR4 500m² indoor cap must match (150 children) across both tabs'
      );
      assert.ok(
        container.querySelector('[data-testid="social-use-outdoor-cap"]')?.textContent?.includes('75 children') &&
          container.querySelector('[data-testid="sf-outdoor-cap"]')?.textContent?.includes('Max 75 children'),
        'GR4 500m² outdoor cap with parking deduction must match (75 children) across both tabs'
      );

      const screenerAssumptions =
        container.querySelector('[data-testid="social-use-assumptions-summary"]')?.textContent || '';
      const workbenchAssumptions =
        container.querySelector('[data-testid="sf-assumptions-summary"]')?.textContent || '';
      assert.ok(screenerAssumptions.includes('Single-storey') && screenerAssumptions.includes('75%'));
      assert.ok(workbenchAssumptions.includes('Single-storey') && workbenchAssumptions.includes('75%'));

      // Multi-storey toggle: 375 indoor, 75 outdoor across both tabs
      await act(async () => {
        setReactSelectValue(
          container.querySelector('[data-testid="social-use-floor-basis-select"]') as HTMLSelectElement,
          'multi_storey'
        );
        setReactSelectValue(
          container.querySelector('[data-testid="sf-floor-basis-select"]') as HTMLSelectElement,
          'multi_storey'
        );
      });

      assert.ok(
        container.querySelector('[data-testid="social-use-indoor-cap"]')?.textContent?.includes('375 children') &&
          container.querySelector('[data-testid="sf-indoor-cap"]')?.textContent?.includes('Max 375 children'),
        'Multi-storey GR4 500m² indoor cap must match (375 children) across both tabs'
      );

      assert.strictEqual(fetchCallCount, 0, 'Cross-tab recalculations must make zero network calls');
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = origFetch;
      cleanup();
    }
  });
});
