/**
 * ============================================================
 * FILE: src/components/property/__tests__/EnergyComplianceWorkbenchTab.unit.test.tsx
 * PURPOSE:
 *   JSDOM unit test suite for EnergyComplianceWorkbenchTab verifying:
 *   - Non-positive net floor area input (0 or negative) displays an inline
 *     role="alert" validation error instead of silently falling back to
 *     the statutory bulk proxy
 *   - Clearing the floor area input restores the statutory bulk proxy
 *   - Exporting a sealed energy pack surfaces a verification link using
 *     the canonical /verify/:sealId route path
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { EnergyComplianceWorkbenchTab } from '../EnergyComplianceWorkbenchTab';

function installDomGlobals() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/parcel/cct-104958',
  });
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLFormElement: g.HTMLFormElement,
    HTMLButtonElement: g.HTMLButtonElement,
    SVGElement: g.SVGElement,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore() {
      g.window = saved.window;
      g.document = saved.document;
      g.HTMLElement = saved.HTMLElement;
      g.HTMLInputElement = saved.HTMLInputElement;
      g.HTMLFormElement = saved.HTMLFormElement;
      g.HTMLButtonElement = saved.HTMLButtonElement;
      g.SVGElement = saved.SVGElement;
      Object.defineProperty(globalThis, 'navigator', { value: saved.navigator, configurable: true });
      g.IS_REACT_ACT_ENVIRONMENT = saved.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('EnergyComplianceWorkbenchTab', () => {
  test('shows inline validation alert for 0 or negative net floor area instead of silently falling back', async () => {
    const env = installDomGlobals();
    const { createRoot } = await import('react-dom/client');
    const container = env.dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <EnergyComplianceWorkbenchTab
              parcelId="cct-104958"
              erfNumber="104958"
              zoningCode="GB5"
              parcelAreaM2={1200}
              coordinates={[18.4241, -33.9249]}
              isAuthenticated={true}
            />
          </MemoryRouter>
        );
      });

      // Baseline renders statutory bulk proxy screening with no error alert
      assert.ok(
        container.querySelector('#epc-results-heading'),
        'Baseline statutory bulk screening should render when floor area input is blank'
      );
      assert.strictEqual(container.querySelector('[role="alert"]'), null);

      const floorInput = container.querySelector('#epc-net-floor-area') as HTMLInputElement;
      assert.ok(floorInput, 'Net floor area input must exist');

      // Enter 0 -> inline validation error alert, no fallback screening output
      await act(async () => {
        setInputValue(env.dom, floorInput, '0');
      });

      const zeroAlert = container.querySelector('[role="alert"]');
      assert.ok(zeroAlert, 'Entering 0 must render an inline role="alert" validation error');
      assert.match(zeroAlert.textContent || '', /positive number greater than 0/i);
      assert.strictEqual(floorInput.getAttribute('aria-invalid'), 'true');
      assert.strictEqual(
        container.querySelector('#epc-results-heading'),
        null,
        'Entering 0 must not silently fall back to statutory bulk proxy results'
      );

      // Enter negative value -> inline validation error alert, no fallback screening output
      await act(async () => {
        setInputValue(env.dom, floorInput, '-250');
      });

      const negAlert = container.querySelector('[role="alert"]');
      assert.ok(negAlert, 'Entering a negative value must render an inline role="alert" validation error');
      assert.match(negAlert.textContent || '', /positive number greater than 0/i);
      assert.strictEqual(container.querySelector('#epc-results-heading'), null);

      // Clear input -> restores statutory bulk proxy screening
      await act(async () => {
        setInputValue(env.dom, floorInput, '');
      });

      assert.strictEqual(container.querySelector('[role="alert"]'), null);
      assert.ok(
        container.querySelector('#epc-results-heading'),
        'Clearing net floor area input should restore statutory bulk proxy screening'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });

  test('Export Sealed Energy Pack generates canonical /verify/:sealId link', async () => {
    const env = installDomGlobals();
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          status: 'ok',
          tier: 'SEALED',
          isSealed: true,
          shortCode: 'CW-EPC99887',
          sha256Digest: 'c'.repeat(64),
          generatedAt: '2026-12-31T10:00:00.000Z',
        }),
      }) as unknown as Response) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = env.dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <EnergyComplianceWorkbenchTab
              parcelId="cct-104958"
              erfNumber="104958"
              zoningCode="GB5"
              parcelAreaM2={1200}
              coordinates={[18.4241, -33.9249]}
              isAuthenticated={true}
            />
          </MemoryRouter>
        );
      });

      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const sealedButton = buttons.find((btn) =>
        (btn.textContent || '').includes('Export Sealed Energy Pack')
      );
      assert.ok(sealedButton, 'Export Sealed Energy Pack button must exist');

      await act(async () => {
        sealedButton.click();
        await Promise.resolve();
      });

      const verifyLink = (Array.from(container.querySelectorAll('a')) as HTMLAnchorElement[]).find((a) =>
        (a.textContent || '').includes('Verify Seal')
      );
      assert.ok(verifyLink, 'Verify Seal link must render after sealed export');
      assert.strictEqual(
        verifyLink.getAttribute('href'),
        '/verify/CW-EPC99887',
        'Verify Seal link must point to canonical /verify/:sealId route'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      env.restore();
    }
  });
});
