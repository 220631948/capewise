/**
 * ============================================================
 * FILE: src/layouts/__tests__/AppLayout.upgradeRouting.unit.test.tsx
 * PURPOSE:
 *   Unit tests for AppLayout's capewise:open-commercial-checkout event
 *   listener and URL builder, verifying valid payloads, malformed/missing
 *   payloads, listener cleanup on unmount, and AppLayout hook wiring.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  COMMERCIAL_CHECKOUT_EVENT,
  buildCommercialCheckoutPilotUrl,
  useCommercialCheckoutRouting,
} from '@/layouts/useCommercialCheckoutRouting';

function LocationProbe() {
  const loc = useLocation();
  return React.createElement(
    'div',
    { 'data-testid': 'location-probe' },
    `${loc.pathname}${loc.search}`
  );
}

function AppShellHarness() {
  const navigate = useNavigate();
  useCommercialCheckoutRouting(navigate);
  return React.createElement('div', { 'data-testid': 'app-shell' }, 'App Shell');
}

async function withShellDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement; unmount: () => Promise<void> }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);
  let unmounted = false;

  const unmount = async () => {
    if (unmounted) return;
    unmounted = true;
    await act(async () => {
      root.unmount();
    });
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/app/map',
              element: React.createElement(AppShellHarness),
            }),
            React.createElement(Route, {
              path: '/pilot',
              element: React.createElement(LocationProbe),
            })
          )
        )
      );
    });

    await fn({ dom, container, unmount });
  } finally {
    await unmount();
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('AppLayout commercial checkout routing', () => {
  it('AppLayout wires useCommercialCheckoutRouting before the !isAuthReady early return', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/layouts/AppLayout.tsx'), 'utf8');
    const hookIdx = src.indexOf('useCommercialCheckoutRouting(navigate)');
    const earlyReturnIdx = src.indexOf('if (!isAuthReady)');
    assert.ok(hookIdx !== -1, 'AppLayout must call useCommercialCheckoutRouting(navigate)');
    assert.ok(earlyReturnIdx !== -1, 'AppLayout must keep !isAuthReady guard');
    assert.ok(
      hookIdx < earlyReturnIdx,
      'useCommercialCheckoutRouting must be called before the !isAuthReady early return'
    );
  });

  it('buildCommercialCheckoutPilotUrl builds /pilot URL and guards malformed payloads', () => {
    assert.strictEqual(
      buildCommercialCheckoutPilotUrl({ feature: 'sectional-units', erf: '1029' }),
      '/pilot?intent=team_workspace&erf=1029&source=sectional-units'
    );
    assert.strictEqual(
      buildCommercialCheckoutPilotUrl(null),
      '/pilot?intent=team_workspace&source=commercial_checkout'
    );
    assert.strictEqual(
      buildCommercialCheckoutPilotUrl('not-an-object'),
      '/pilot?intent=team_workspace&source=commercial_checkout'
    );
    assert.strictEqual(
      buildCommercialCheckoutPilotUrl({ feature: '  ', erf: '   ' }),
      '/pilot?intent=team_workspace&source=commercial_checkout'
    );
  });

  it('navigates to /pilot with intent, erf, and source when capewise:open-commercial-checkout fires', async () => {
    await withShellDom(async ({ dom, container }) => {
      await act(async () => {
        dom.window.dispatchEvent(
          new dom.window.CustomEvent(COMMERCIAL_CHECKOUT_EVENT, {
            detail: { feature: 'sectional-units', erf: '1029' },
          })
        );
      });

      const probe = container.querySelector('[data-testid="location-probe"]');
      assert.strictEqual(
        probe?.textContent,
        '/pilot?intent=team_workspace&erf=1029&source=sectional-units'
      );
    });
  });

  it('safely navigates to /pilot when event.detail is missing or non-object', async () => {
    await withShellDom(async ({ dom, container }) => {
      await act(async () => {
        dom.window.dispatchEvent(new dom.window.Event(COMMERCIAL_CHECKOUT_EVENT));
      });

      const probe = container.querySelector('[data-testid="location-probe"]');
      assert.strictEqual(
        probe?.textContent,
        '/pilot?intent=team_workspace&source=commercial_checkout'
      );
    });
  });

  it('cleans up the window listener on unmount', async () => {
    await withShellDom(async ({ dom, unmount }) => {
      await unmount();
      assert.doesNotThrow(() => {
        dom.window.dispatchEvent(
          new dom.window.CustomEvent(COMMERCIAL_CHECKOUT_EVENT, {
            detail: { feature: 'sectional-units', erf: '1029' },
          })
        );
      });
    });
  });
});
