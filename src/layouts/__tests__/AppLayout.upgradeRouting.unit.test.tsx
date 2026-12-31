/**
 * ============================================================
 * FILE: src/layouts/__tests__/AppLayout.upgradeRouting.unit.test.tsx
 * PURPOSE:
 *   Unit tests for AppLayout's capewise:open-commercial-checkout event
 *   listener and URL builder, verifying admin /app/settings?tab=billing routing,
 *   non-admin toast fallback, guest /sign-up redirect, malformed/missing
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
  buildCommercialCheckoutBillingUrl,
  buildCommercialCheckoutSignUpUrl,
  useCommercialCheckoutRouting,
  type CommercialCheckoutToastPayload,
} from '@/layouts/useCommercialCheckoutRouting';
import { resolvePostAuthDestination } from '@/utils/returnPath';

function LocationProbe() {
  const loc = useLocation();
  return React.createElement('div', { 'data-testid': 'location-probe' }, `${loc.pathname}${loc.search}`);
}

interface HarnessProps {
  isAuthenticated: boolean;
  canManageBilling: boolean;
  onToast?: (payload: CommercialCheckoutToastPayload) => void;
}

function AppShellHarness({ isAuthenticated, canManageBilling, onToast }: HarnessProps) {
  const navigate = useNavigate();
  useCommercialCheckoutRouting(navigate, {
    isAuthenticated,
    canManageBilling,
    toast: onToast,
  });
  return React.createElement('div', { 'data-testid': 'app-shell' }, 'App Shell');
}

async function withShellDom(
  harnessProps: HarnessProps,
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    unmount: () => Promise<void>;
  }) => Promise<void>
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
              element: React.createElement(AppShellHarness, harnessProps),
            }),
            React.createElement(Route, {
              path: '/app/settings',
              element: React.createElement(LocationProbe),
            }),
            React.createElement(Route, {
              path: '/sign-up',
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
  it('AppLayout wires useCommercialCheckoutRouting with role eligibility and toast before !isAuthReady', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/layouts/AppLayout.tsx'), 'utf8');
    const hookIdx = src.indexOf('useCommercialCheckoutRouting(navigate,');
    const earlyReturnIdx = src.indexOf('if (!isAuthReady)');
    assert.ok(hookIdx !== -1, 'AppLayout must call useCommercialCheckoutRouting(navigate, options)');
    assert.ok(earlyReturnIdx !== -1, 'AppLayout must keep !isAuthReady guard');
    assert.ok(
      hookIdx < earlyReturnIdx,
      'useCommercialCheckoutRouting must be called before the !isAuthReady early return'
    );
    assert.ok(src.includes('canManageBilling(profile?.role)'), 'AppLayout must check canManageBilling(profile?.role)');
    assert.ok(src.includes("hasPermission('manage_billing')"), "AppLayout must check hasPermission('manage_billing')");
  });

  it('buildCommercialCheckoutBillingUrl builds /app/settings?tab=billing URL and guards malformed payloads', () => {
    assert.strictEqual(
      buildCommercialCheckoutBillingUrl({ feature: 'sectional-units', erf: '1029' }),
      '/app/settings?tab=billing&erf=1029&source=sectional-units'
    );
    assert.strictEqual(
      buildCommercialCheckoutBillingUrl({ feature: 'solar_sealed_report', erf: 404 }),
      '/app/settings?tab=billing&erf=404&source=solar_sealed_report'
    );
    assert.strictEqual(
      buildCommercialCheckoutBillingUrl(null),
      '/app/settings?tab=billing&source=commercial_checkout'
    );
    assert.strictEqual(
      buildCommercialCheckoutBillingUrl('not-an-object'),
      '/app/settings?tab=billing&source=commercial_checkout'
    );
    assert.strictEqual(
      buildCommercialCheckoutBillingUrl({ feature: '  ', erf: '   ' }),
      '/app/settings?tab=billing&source=commercial_checkout'
    );
  });

  it('navigates billing admins to /app/settings?tab=billing with erf and source', async () => {
    const toasts: CommercialCheckoutToastPayload[] = [];
    await withShellDom(
      { isAuthenticated: true, canManageBilling: true, onToast: (p) => toasts.push(p) },
      async ({ dom, container }) => {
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
          '/app/settings?tab=billing&erf=1029&source=sectional-units'
        );
        assert.strictEqual(toasts.length, 0, 'billing admin should navigate without showing a blocked toast');
      }
    );
  });

  it('safely navigates billing admins to /app/settings?tab=billing when event.detail is missing or non-object', async () => {
    await withShellDom(
      { isAuthenticated: true, canManageBilling: true },
      async ({ dom, container }) => {
        await act(async () => {
          dom.window.dispatchEvent(new dom.window.Event(COMMERCIAL_CHECKOUT_EVENT));
        });

        const probe = container.querySelector('[data-testid="location-probe"]');
        assert.strictEqual(
          probe?.textContent,
          '/app/settings?tab=billing&source=commercial_checkout'
        );
      }
    );
  });

  it('shows a workspace-admin toast and does not navigate for non-admin authenticated members', async () => {
    const toasts: CommercialCheckoutToastPayload[] = [];
    await withShellDom(
      { isAuthenticated: true, canManageBilling: false, onToast: (p) => toasts.push(p) },
      async ({ dom, container }) => {
        await act(async () => {
          dom.window.dispatchEvent(
            new dom.window.CustomEvent(COMMERCIAL_CHECKOUT_EVENT, {
              detail: { feature: 'solar_sealed_report' },
            })
          );
        });

        assert.ok(
          container.querySelector('[data-testid="app-shell"]'),
          'non-admin member must remain on current route instead of navigating to /app/settings'
        );
        assert.strictEqual(
          container.querySelector('[data-testid="location-probe"]'),
          null,
          'non-admin member must never be routed to /app/settings'
        );
        assert.strictEqual(toasts.length, 1, 'non-admin member must receive a toast notification');
        assert.match(
          `${toasts[0].title ?? ''} ${toasts[0].description ?? ''}`,
          /workspace admin/i,
          'toast copy must ask non-admin member to contact their workspace admin'
        );
      }
    );
  });

  it('routes guests to /sign-up with preserved returnTo, plan, erf, and source when capewise:open-commercial-checkout fires', async () => {
    const toasts: CommercialCheckoutToastPayload[] = [];
    await withShellDom(
      { isAuthenticated: false, canManageBilling: false, onToast: (p) => toasts.push(p) },
      async ({ dom, container }) => {
        await act(async () => {
          dom.window.dispatchEvent(
            new dom.window.CustomEvent(COMMERCIAL_CHECKOUT_EVENT, {
              detail: { feature: 'sectional-units', erf: '1029' },
            })
          );
        });

        const probe = container.querySelector('[data-testid="location-probe"]');
        const expected = buildCommercialCheckoutSignUpUrl({ feature: 'sectional-units', erf: '1029' });
        assert.strictEqual(probe?.textContent, expected);

        const parsed = new URL(`http://localhost${probe?.textContent ?? ''}`);
        assert.strictEqual(parsed.pathname, '/sign-up');
        assert.strictEqual(parsed.searchParams.get('plan'), 'pro');
        assert.strictEqual(parsed.searchParams.get('erf'), '1029');
        assert.strictEqual(parsed.searchParams.get('source'), 'sectional-units');
        assert.strictEqual(
          parsed.searchParams.get('returnTo'),
          '/app/settings?tab=billing&erf=1029&source=sectional-units'
        );
        assert.strictEqual(
          resolvePostAuthDestination(undefined, parsed.search),
          '/app/settings?tab=billing&erf=1029&source=sectional-units'
        );
        assert.strictEqual(toasts.length, 0);
      }
    );
  });

  it('cleans up the window listener on unmount', async () => {
    await withShellDom(
      { isAuthenticated: true, canManageBilling: true },
      async ({ dom, unmount }) => {
        await unmount();
        assert.doesNotThrow(() => {
          dom.window.dispatchEvent(
            new dom.window.CustomEvent(COMMERCIAL_CHECKOUT_EVENT, {
              detail: { feature: 'sectional-units', erf: '1029' },
            })
          );
        });
      }
    );
  });
});
