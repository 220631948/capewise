/**
 * ============================================================
 * FILE: src/components/planning/permitwise/__tests__/DepartureDeltaSimulator.sync.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying reactive in-place parcel zoning and heritage
 *   synchronization in DepartureDeltaSimulator, dirty-edit preservation
 *   with one-click reset prompt, and deterministic parcel identity keying
 *   via getParcelSimulatorIdentityKey.
 *
 * HARNESS: node:test + jsdom + react-dom/client createRoot + act.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM, type DOMWindow } from 'jsdom';
import type { ErfRecord } from '@/types/spatial';
import { getDmsZoningRules } from '@/services/permitwise/dms2015RulesMatrix';
import { DepartureDeltaSimulator } from '../DepartureDeltaSimulator';
import { getParcelSimulatorIdentityKey } from '../parcelSimulatorKey';

function setNativeRangeValue(win: DOMWindow, input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
  input.dispatchEvent(new win.Event('change', { bubbles: true }));
}

async function withDom(
  fn: (ctx: {
    win: DOMWindow;
    container: HTMLElement;
    render: (el: React.ReactElement) => Promise<void>;
    flush: () => Promise<void>;
  }) => Promise<void>,
) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevMutationObserver = (globalThis as Record<string, unknown>).MutationObserver;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  };

  const render = async (el: React.ReactElement) => {
    await act(async () => {
      root.render(el);
    });
    await flush();
  };

  try {
    await fn({ win: dom.window, container, render, flush });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('DepartureDeltaSimulator — In-Place Parcel Sync & Deterministic Keying', () => {
  test('getParcelSimulatorIdentityKey avoids empty fallback collisions across unrelated parcels', () => {
    const parcelWithId: ErfRecord = {
      id: 'C01600070000102900000',
      erfNumber: '1029',
      suburb: 'Claremont',
      zoning: 'SR1',
      areaSqm: 600,
    };
    assert.equal(getParcelSimulatorIdentityKey(parcelWithId), 'C01600070000102900000');

    const parcelNoIdA: ErfRecord = {
      id: '',
      erfNumber: '',
      suburb: 'Sea Point',
      address: '10 Main Rd',
      center: { lng: 18.39, lat: -33.92 },
    };
    const parcelNoIdB: ErfRecord = {
      id: '',
      erfNumber: '',
      suburb: 'Claremont',
      address: '22 Main Rd',
      center: { lng: 18.46, lat: -33.98 },
    };

    const keyA = getParcelSimulatorIdentityKey(parcelNoIdA);
    const keyB = getParcelSimulatorIdentityKey(parcelNoIdB);
    assert.notEqual(keyA, '');
    assert.notEqual(keyB, '');
    assert.notEqual(keyA, keyB);
  });

  test('untouched simulator syncs sliders and heritage toggle automatically when parcel.zoning and parcel.isHeritage update in place', async () => {
    const sr1Rules = getDmsZoningRules('SR1');
    const gr4Rules = getDmsZoningRules('GR4');

    const initialParcel: ErfRecord = {
      id: 'C01600070000050100000',
      erfNumber: '501',
      suburb: 'Sea Point',
      areaSqm: 800,
    };

    await withDom(async ({ container, render }) => {
      await render(React.createElement(DepartureDeltaSimulator, { parcel: initialParcel }));

      const heightInput = container.querySelector('#input-height') as HTMLInputElement;
      const farInput = container.querySelector('#input-far') as HTMLInputElement;
      const coverageInput = container.querySelector('#input-coverage') as HTMLInputElement;
      const heritageCheckbox = container.querySelector('#departure-sim-heritage') as HTMLButtonElement;

      assert.equal(Number(heightInput.value), sr1Rules.maxHeightM);
      assert.equal(Number(farInput.value), sr1Rules.maxFloorFactor);
      assert.equal(sr1Rules.maxCoveragePct, null);
      assert.equal(Number(coverageInput.value), sr1Rules.maxCoveragePct ?? 50);
      assert.equal(heritageCheckbox.getAttribute('aria-checked'), 'false');

      // Hydrate zoning to GR4 and isHeritage to true in place on the same parcel
      const hydratedParcel: ErfRecord = {
        ...initialParcel,
        zoning: 'GR4',
        isHeritage: true,
      } as ErfRecord;

      await render(React.createElement(DepartureDeltaSimulator, { parcel: hydratedParcel }));

      assert.equal(Number(heightInput.value), gr4Rules.maxHeightM);
      assert.equal(Number(farInput.value), gr4Rules.maxFloorFactor);
      assert.equal(Number(coverageInput.value), gr4Rules.maxCoveragePct);
      assert.equal(heritageCheckbox.getAttribute('aria-checked'), 'true');
      // No stale-edits prompt because user had not modified any fields
      assert.ok(!container.textContent?.includes('Apply Updated Limits'));
    });
  });

  test('edited simulator preserves user slider values on in-place zoning update and shows one-click Apply Updated Limits notice', async () => {
    const gr4Rules = getDmsZoningRules('GR4');

    const initialParcel: ErfRecord = {
      id: 'C01600070000050200000',
      erfNumber: '502',
      suburb: 'Sea Point',
      zoning: 'SR1',
      areaSqm: 750,
    };

    await withDom(async ({ win, container, render, flush }) => {
      await render(React.createElement(DepartureDeltaSimulator, { parcel: initialParcel }));

      const heightInput = container.querySelector('#input-height') as HTMLInputElement;
      const farInput = container.querySelector('#input-far') as HTMLInputElement;

      // User customizes height slider to 14.0m (leaves FAR untouched)
      await act(async () => {
        setNativeRangeValue(win, heightInput, '14');
      });
      await flush();
      assert.equal(Number(heightInput.value), 14);

      // Parcel zoning hydrates in place from SR1 -> GR4
      const hydratedParcel: ErfRecord = {
        ...initialParcel,
        zoning: 'GR4',
      };
      await render(React.createElement(DepartureDeltaSimulator, { parcel: hydratedParcel }));

      // Edited height is preserved; untouched FAR synced to GR4 automatically
      assert.equal(Number(heightInput.value), 14);
      assert.equal(Number(farInput.value), gr4Rules.maxFloorFactor);

      // Inline notice is shown with Apply Updated Limits button
      assert.ok(container.textContent?.includes('Parcel zoning updated to GR4'));
      const applyBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Apply Updated Limits'),
      );
      assert.ok(applyBtn, 'Expected Apply Updated Limits button to be rendered');

      // Clicking Apply Updated Limits resets all sliders to GR4 statutory limits and clears notice
      await act(async () => {
        applyBtn.click();
      });
      await flush();

      assert.equal(Number(heightInput.value), gr4Rules.maxHeightM);
      assert.equal(Number(farInput.value), gr4Rules.maxFloorFactor);
      assert.ok(!container.textContent?.includes('Apply Updated Limits'));
    });
  });
});
