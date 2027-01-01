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

  test('omits unedited default values from export payload so server preserves proxy provenance, and forwards explicit overrides', async () => {
    const env = installDomGlobals();
    const prevFetch = globalThis.fetch;
    const sentBodies: Array<Record<string, unknown>> = [];

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      if (init?.body && typeof init.body === 'string') {
        sentBodies.push(JSON.parse(init.body));
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'ok',
          tier: 'PLAIN',
          isSealed: false,
          shortCode: null,
          sha256Digest: null,
          generatedAt: '2026-12-31T10:00:00.000Z',
        }),
      } as unknown as Response;
    }) as typeof fetch;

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

      const plainButton = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (btn) => (btn.textContent || '').includes('Export Plain Advisory PDF')
      );
      assert.ok(plainButton);

      // Export without editing any override inputs
      await act(async () => {
        plainButton.click();
        await Promise.resolve();
      });

      assert.strictEqual(sentBodies.length, 1);
      assert.strictEqual('netFloorAreaM2' in sentBodies[0], false, 'Unedited netFloorAreaM2 must not be sent as override');
      assert.strictEqual('annualElectricityKwh' in sentBodies[0], false, 'Unedited annualElectricityKwh must not be sent as override');
      assert.strictEqual('roofAreaM2' in sentBodies[0], false, 'Unedited roofAreaM2 must not be sent as override');
      assert.strictEqual('annualGhKwhM2' in sentBodies[0], false, 'Unedited annualGhKwhM2 must not be sent as override');
      assert.strictEqual(sentBodies[0].parcelAreaM2, 1200);

      // Now enter explicit overrides and export again
      const floorInput = container.querySelector('#epc-net-floor-area') as HTMLInputElement;
      const kwhInput = container.querySelector('#epc-annual-kwh') as HTMLInputElement;
      const roofInput = container.querySelector('#epc-roof-area') as HTMLInputElement;
      const ghiInput = container.querySelector('#epc-annual-ghi') as HTMLInputElement;
      await act(async () => {
        setInputValue(env.dom, floorInput, '3100');
        setInputValue(env.dom, kwhInput, '450000');
        setInputValue(env.dom, roofInput, '900');
        setInputValue(env.dom, ghiInput, '2025');
      });

      await act(async () => {
        plainButton.click();
        await Promise.resolve();
      });

      assert.strictEqual(sentBodies.length, 2);
      assert.strictEqual(sentBodies[1].netFloorAreaM2, 3100);
      assert.strictEqual(sentBodies[1].annualElectricityKwh, 450000);
      assert.strictEqual(sentBodies[1].roofAreaM2, 900);
      assert.strictEqual(sentBodies[1].annualGhKwhM2, 2025);
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      env.restore();
    }
  });

  test('disables export and shows inline validation alert when coordinates are missing or [0, 0] without calling API', async () => {
    for (const badCoords of [null, [0, 0] as [number, number]]) {
      const env = installDomGlobals();
      const prevFetch = globalThis.fetch;
      let fetchCalls = 0;

      globalThis.fetch = (async () => {
        fetchCalls += 1;
        throw new Error('fetch should not be called when coordinates are invalid');
      }) as typeof fetch;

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
                coordinates={badCoords}
                isAuthenticated={true}
              />
            </MemoryRouter>
          );
        });

        const alerts = Array.from(container.querySelectorAll('[role="alert"]')) as HTMLElement[];
        assert.ok(
          alerts.some((el) => /coordinates/i.test(el.textContent || '')),
          'Missing or [0, 0] coordinates must display an inline role="alert" validation notice'
        );

        const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
        const plainButton = buttons.find((btn) =>
          (btn.textContent || '').includes('Export Plain Advisory PDF')
        );
        const sealedButton = buttons.find((btn) =>
          (btn.textContent || '').includes('Export Sealed Energy Pack')
        );
        assert.ok(plainButton && sealedButton);
        assert.strictEqual(plainButton.disabled, true);
        assert.strictEqual(sealedButton.disabled, true);

        await act(async () => {
          plainButton.click();
          sealedButton.click();
          await Promise.resolve();
        });
        assert.strictEqual(fetchCalls, 0, 'Export must never send fallback CBD coordinates to the API');
      } finally {
        await act(async () => {
          root.unmount();
        });
        globalThis.fetch = prevFetch;
        env.restore();
      }
    }
  });
});
