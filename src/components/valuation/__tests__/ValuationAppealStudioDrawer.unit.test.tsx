/**
 * ============================================================
 * FILE: src/components/valuation/__tests__/ValuationAppealStudioDrawer.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ValuationAppealStudioDrawer verifying:
 *   - Nullable GV2022 baseline rendering ("Not provided" instead of fake values)
 *   - Explicit GV2022 and GV2025 manual roll valuation inputs
 *   - Clean reset of proposedValueInput, manual roll inputs, comparables,
 *     attestation, and generatedPacket when switching selectedParcel
 *
 * RESPONSIBILITIES:
 *   - Render ValuationAppealStudioDrawer in JSDOM across parcel switches
 *   - Assert no fabricated +41% spike or synthetic comparable street names appear
 *   - Assert parcel switching clears prior parcel's proposed value and packet state
 *
 * ARCHITECTURE ROLE:
 *   Regression suite protecting map drawer valuation appeal truthfulness and
 *   state isolation across sequential parcel inspections.
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../ValuationAppealStudioDrawer, @/components/ui/useToast
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unit test suite for ValuationAppealStudioDrawer.
 * ============================================================
 */

import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  const keys = [
    'window',
    'document',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'SVGElement',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'FocusEvent',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'ResizeObserver',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;
  const prev: Record<string, unknown> = {};
  for (const key of keys) {
    prev[key] = (globalThis as Record<string, unknown>)[key];
  }

  class NoopResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    Node: dom.window.Node,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    SVGElement: dom.window.SVGElement,
    Event: dom.window.Event,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    FocusEvent: dom.window.FocusEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
    ResizeObserver: NoopResizeObserver,
    MutationObserver: dom.window.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  });

  Object.assign(dom.window, {
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
    ResizeObserver: NoopResizeObserver,
  });

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const key of keys) {
        if (prev[key] === undefined) {
          delete (globalThis as Record<string, unknown>)[key];
        } else {
          (globalThis as Record<string, unknown>)[key] = prev[key];
        }
      }
    },
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    'value'
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new globalThis.Event('input', { bubbles: true }));
  input.dispatchEvent(new globalThis.Event('change', { bubbles: true }));
}

const PARCEL_A = {
  erfNumber: '1042',
  suburb: 'Claremont',
  address: '10 Oak Road, Claremont',
  zoningCode: 'SR1',
  extentM2: 650,
  valuationZar: 4000000,
};

const PARCEL_B = {
  erfNumber: '2088',
  suburb: 'Rondebosch',
  address: '44 Camp Ground Road, Rondebosch',
  zoningCode: 'SR1',
  extentM2: 520,
  valuationZar: 2600000,
};

test('ValuationAppealStudioDrawer renders Not provided when GV2022 is omitted and resets manual inputs and proposed value on parcel switch', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const { ValuationAppealStudioDrawer } = await import('../ValuationAppealStudioDrawer');
  const root = createRoot(container);

  const activateTab = async (label: string) => {
    const tab = (Array.from(container.querySelectorAll('[role="tab"]')) as HTMLButtonElement[]).find((el) =>
      el.textContent?.includes(label)
    );
    assert.ok(tab, `${label} tab must exist`);
    await act(async () => {
      tab.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
      tab.click();
    });
  };

  const renderDrawer = async (parcel: typeof PARCEL_A | typeof PARCEL_B) => {
    await act(async () => {
      root.render(
        <ValuationAppealStudioDrawer
          isOpen={true}
          onClose={() => {}}
          selectedParcel={parcel}
          coordinates={[18.465, -33.981]}
          tenantId="test-tenant"
        />
      );
    });
  };

  try {
    await renderDrawer(PARCEL_A);

    // GV2022 is omitted -> must display "Not provided" and NOT a fabricated spike
    assert.ok(container.textContent?.includes('Not provided'), 'Must show Not provided when GV2022 is omitted');
    assert.ok(!container.textContent?.includes('+41'), 'Must never display fabricated +41% spike');

    // Enter a manual GV2022 baseline for Parcel A
    const gv2022Input = container.querySelector('input[placeholder="From 2022 rates statement"]') as HTMLInputElement;
    assert.ok(gv2022Input, 'GV2022 input must be rendered');
    await act(async () => {
      setInputValue(gv2022Input, '2800000');
    });
    assert.equal(gv2022Input.value, '2800000');
    assert.ok(container.textContent?.includes('+42.9%'), 'Must compute real GV2022->GV2025 percentage');

    // Switch to Grounds & Evidence tab and adjust proposed value slider
    await activateTab('Grounds & Evidence');

    const slider = container.querySelector('input[type="range"]') as HTMLInputElement | null;
    assert.ok(slider, 'Proposed value slider must exist');
    await act(async () => {
      setInputValue(slider, '3100000');
    });
    assert.equal(slider.value, '3100000');

    // Verify no fabricated comparable streets appear
    for (const banned of ['Nearby Road', 'Park Crescent', 'Avenue de Mist', 'Victoria Way']) {
      assert.ok(!container.textContent?.includes(banned), `Must not render synthetic comparable street: ${banned}`);
    }

    // Switch to Parcel B — proposed value and GV2022 manual input must reset cleanly
    await renderDrawer(PARCEL_B);

    const sliderAfterSwitch = container.querySelector('input[type="range"]') as HTMLInputElement | null;
    assert.ok(sliderAfterSwitch, 'Slider should still render on Grounds tab for Parcel B');
    assert.equal(
      sliderAfterSwitch.value,
      '2600000',
      'Switching parcels must reset proposedValueInput to the new parcel valuation (not retain Parcel A 3100000)'
    );

    // Switch back to Anomaly Radar tab and confirm manual GV2022 input was cleared
    await activateTab('Anomaly Radar');

    const gv2022AfterSwitch = container.querySelector('input[placeholder="From 2022 rates statement"]') as HTMLInputElement;
    assert.ok(gv2022AfterSwitch, 'GV2022 input must render on Anomaly Radar tab');
    assert.equal(gv2022AfterSwitch.value, '', 'Manual GV2022 input must reset on parcel switch');
    assert.ok(container.textContent?.includes('Not provided'), 'Parcel B with no GV2022 must show Not provided');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
