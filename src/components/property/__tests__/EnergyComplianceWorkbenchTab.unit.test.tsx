/**
 * ============================================================
 * FILE: src/components/property/__tests__/EnergyComplianceWorkbenchTab.unit.test.tsx
 * PURPOSE:
 *   JSDOM unit test suite for EnergyComplianceWorkbenchTab verifying:
 *   - Missing zoning or omitted net floor area fails closed without
 *     fabricating GB1 bulk, keeps status indeterminate, and disables
 *     sealed PDF export
 *   - Non-positive net floor area input (0 or negative) displays an inline
 *     role="alert" validation error instead of silently falling back
 *   - Rooftop PV fails closed when roof polygon/area is omitted and
 *     displays the SANS 10400-XA Regulation XA2 hot-water & thermal
 *     envelope checklist instead of an invented 15% PV alignment claim
 *   - Confirming measured net floor area and operational eligibility
 *     enables sealed export and generates canonical /verify/:sealId link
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

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
  return buttons.find((btn) => (btn.textContent || '').includes(text));
}

describe('EnergyComplianceWorkbenchTab', () => {
  test('fails closed on unzoned parcel without net floor area, renders Regulation XA2 checklist, and validates non-positive floor area', async () => {
    const env = installDomGlobals();
    const { createRoot } = await import('react-dom/client');
    const container = env.dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <EnergyComplianceWorkbenchTab
              parcelId="cct-unzoned"
              erfNumber="99999"
              zoningCode={null}
              parcelAreaM2={2000}
              coordinates={[18.4241, -33.9249]}
              isAuthenticated={true}
            />
          </MemoryRouter>
        );
      });

      const bodyText = container.textContent || '';
      assert.match(bodyText, /Indeterminate — Measured Net Floor Area Required/i);
      assert.match(bodyText, /Zoning: Unverified/i);
      assert.doesNotMatch(bodyText, /GB1/i, 'Must not fabricate GB1 zoning');
      assert.match(bodyText, /Measured net floor area is required before estimating rooftop PV offset/i);
      assert.match(bodyText, /Regulation XA2/i);
      assert.match(bodyText, /50%.*non-electrical-resistance/i);
      assert.match(bodyText, /Thermal Envelope/i);
      assert.doesNotMatch(bodyText, /SANS 10400-XA Solar Offset Score/i);

      const sealedButton = findButtonByText(container, 'Export Sealed Energy Pack');
      assert.ok(sealedButton, 'Export Sealed Energy Pack button must exist');
      assert.strictEqual(sealedButton.disabled, true, 'Sealed export must be disabled without required inputs');

      const floorInput = container.querySelector('#epc-net-floor-area') as HTMLInputElement;
      assert.ok(floorInput, 'Net floor area input must exist');

      // Enter 0 -> inline validation error alert
      await act(async () => {
        setInputValue(env.dom, floorInput, '0');
      });

      const zeroAlert = container.querySelector('[role="alert"]');
      assert.ok(zeroAlert, 'Entering 0 must render an inline role="alert" validation error');
      assert.match(zeroAlert.textContent || '', /positive number greater than 0/i);
      assert.strictEqual(floorInput.getAttribute('aria-invalid'), 'true');
      assert.strictEqual(container.querySelector('#epc-results-heading'), null);

      // Enter negative value -> inline validation error alert
      await act(async () => {
        setInputValue(env.dom, floorInput, '-250');
      });

      const negAlert = container.querySelector('[role="alert"]');
      assert.ok(negAlert, 'Entering a negative value must render an inline role="alert" validation error');
      assert.match(negAlert.textContent || '', /positive number greater than 0/i);
      assert.strictEqual(container.querySelector('#epc-results-heading'), null);

      // Clear input -> returns to indeterminate fail-closed state (still no fabricated bulk)
      await act(async () => {
        setInputValue(env.dom, floorInput, '');
      });

      assert.strictEqual(container.querySelector('[role="alert"]'), null);
      assert.ok(container.querySelector('#epc-results-heading'));
      assert.match(container.textContent || '', /Indeterminate — Measured Net Floor Area Required/i);
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });

  test('enables Export Sealed Energy Pack once measured net floor area and operational eligibility are confirmed and generates /verify/:sealId link', async () => {
    const env = installDomGlobals();
    const prevFetch = globalThis.fetch;
    let capturedPayload: Record<string, unknown> | null = null;

    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.body && typeof init.body === 'string') {
        capturedPayload = JSON.parse(init.body) as Record<string, unknown>;
      }
      return {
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

      // Permissible bulk shown as non-binding reference hint, sealed export initially disabled
      assert.match(container.textContent || '', /Reference hint only/i);
      const sealedButton = findButtonByText(container, 'Export Sealed Energy Pack')!;
      assert.ok(sealedButton);
      assert.strictEqual(sealedButton.disabled, true);

      // Enter exact 2,000 m² measured net floor area and confirm operational eligibility
      const floorInput = container.querySelector('#epc-net-floor-area') as HTMLInputElement;
      const inOpYesBtn = findButtonByText(container, 'Yes (≥2 years)')!;
      const noRenoBtn = findButtonByText(container, 'No Major Renovation')!;
      assert.ok(inOpYesBtn && noRenoBtn);

      await act(async () => {
        setInputValue(env.dom, floorInput, '2000');
        inOpYesBtn.click();
        noRenoBtn.click();
      });

      assert.match(container.textContent || '', /Mandatory DMRE EPC Triggered/i);
      assert.match(container.textContent || '', /Rooftop PV estimate unavailable/i);
      assert.strictEqual(sealedButton.disabled, false, 'Sealed export should enable after required inputs are confirmed');

      await act(async () => {
        sealedButton.click();
        await Promise.resolve();
      });

      assert.ok(capturedPayload !== null, 'Export request payload must be sent');
      assert.strictEqual(capturedPayload.zoningCode, 'GB5');
      assert.strictEqual(capturedPayload.netFloorAreaM2, 2000);
      assert.strictEqual(capturedPayload.inOperationAtLeast2Years, true);
      assert.strictEqual(capturedPayload.majorRenovationWithin2Years, false);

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
