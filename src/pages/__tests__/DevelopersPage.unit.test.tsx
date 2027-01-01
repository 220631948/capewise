/**
 * ============================================================
 * FILE: src/pages/__tests__/DevelopersPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the public /developers MCP portal verifying the
 *   11-tool catalog, Claude Desktop & Cursor config snippets, ZAR plan
 *   quotas, and live sandbox query execution.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { createRoot } from 'react-dom/client';
import { DevelopersPage, MCP_TOOL_CATALOG } from '../DevelopersPage.tsx';
import { AuthContext } from '@/contexts/AuthContext';

type MockAuthValue = React.ContextType<typeof AuthContext>;

function makeMockAuth(overrides: {
  role: 'tenant_admin' | 'super_admin' | 'standard_user';
  hasBillingPermission: boolean;
}): MockAuthValue {
  return {
    user: { uid: 'dev-user-1', email: 'dev@firm.co.za' },
    role: overrides.role,
    claims: { role: overrides.role },
    hasPermission: (perm: string) => perm === 'manage_billing' && overrides.hasBillingPermission,
  } as unknown as MockAuthValue;
}

async function withDom(fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/developers',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root') as HTMLElement;
  try {
    await fn({ dom, container });
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('DevelopersPage (/developers)', () => {
  it('renders all 11 MCP tools, Claude Desktop and Cursor configs, and ZAR plan quotas', async () => {
    await withDom(async ({ container }) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(MemoryRouter, { initialEntries: ['/developers'] }, React.createElement(DevelopersPage)),
        );
      });

      const text = container.textContent || '';
      assert.equal(MCP_TOOL_CATALOG.length, 11);
      for (const tool of MCP_TOOL_CATALOG) {
        assert.ok(text.includes(tool.name), `Expected tool ${tool.name} to be listed on /developers`);
      }

      // Claude Desktop snippet visible by default
      assert.ok(text.includes('claude_desktop_config.json'));
      assert.ok(text.includes('mcp-remote'));

      // Switch to Cursor tab
      const cursorTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
        b.textContent?.includes('Cursor'),
      ) as HTMLButtonElement | undefined;
      assert.ok(cursorTab, 'Cursor config tab must exist');
      await act(async () => {
        cursorTab.click();
      });
      const afterTabText = container.textContent || '';
      assert.ok(afterTabText.includes('.cursor/mcp.json'));

      // Verify ZAR plan prices and MCP monthly quotas
      assert.ok(afterTabText.includes('R0'));
      assert.ok(afterTabText.includes('R299'));
      assert.ok(afterTabText.includes('R660'));
      assert.match(afterTabText, /R1[\s,\u00a0]?990/);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('submits a live sandbox query to POST /api/mcp/sandbox and displays the JSON response', async () => {
    const prevFetch = globalThis.fetch;
    let capturedBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          ok: true,
          tool: 'compute_zoning_envelope',
          sandbox: true,
          responseBytes: 312,
          budgetLimitBytes: 32000,
          truncated: false,
          result: { envelope: { maxBulkAreaM2: 650 } },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ container }) => {
        const root = createRoot(container);
        await act(async () => {
          root.render(
            React.createElement(MemoryRouter, { initialEntries: ['/developers'] }, React.createElement(DevelopersPage)),
          );
        });

        const form = container.querySelector('form') as HTMLFormElement | null;
        assert.ok(form, 'Sandbox form must exist');

        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.equal(capturedBody?.tool, 'compute_zoning_envelope');
        const text = container.textContent || '';
        assert.ok(text.includes('200 OK'), 'Expected 200 OK status badge after sandbox query');
        assert.ok(text.includes('maxBulkAreaM2'), 'Expected sandbox JSON output to render');

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('routes guest, billing-admin, and signed-in non-admin CTAs with preserved returnTo and plan params', async () => {
    // 1. Guest
    await withDom(async ({ container }) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(MemoryRouter, { initialEntries: ['/developers'] }, React.createElement(DevelopersPage)),
        );
      });

      const heroCta = container.querySelector('[data-testid="developers-hero-api-key-cta"]') as HTMLAnchorElement | null;
      const freeCta = container.querySelector('[data-testid="developer-plan-cta-free"]') as HTMLAnchorElement | null;
      const proCta = container.querySelector('[data-testid="developer-plan-cta-pro"]') as HTMLAnchorElement | null;
      const teamCta = container.querySelector('[data-testid="developer-plan-cta-team"]') as HTMLAnchorElement | null;
      const enterpriseCta = container.querySelector('[data-testid="developer-plan-cta-enterprise"]') as HTMLAnchorElement | null;

      assert.strictEqual(heroCta?.getAttribute('href'), '/sign-up?returnTo=%2Fapp%2Fsettings%3Ftab%3Dapi');
      assert.ok(heroCta?.textContent?.includes('Create Free Sandbox Key'));
      assert.strictEqual(freeCta?.getAttribute('href'), '/sign-up?returnTo=%2Fapp%2Fsettings%3Ftab%3Dapi');
      assert.ok(freeCta?.textContent?.includes('Start Free Sandbox'));
      assert.strictEqual(proCta?.getAttribute('href'), '/sign-up?plan=pro');
      assert.strictEqual(teamCta?.getAttribute('href'), '/sign-up?plan=team');
      assert.strictEqual(enterpriseCta?.getAttribute('href'), '/sign-up?plan=enterprise');

      await act(async () => {
        root.unmount();
      });
    });

    // 2. Billing & workspace admin
    await withDom(async ({ container }) => {
      const root = createRoot(container);
      const adminAuth = makeMockAuth({ role: 'tenant_admin', hasBillingPermission: true });
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: adminAuth },
            React.createElement(MemoryRouter, { initialEntries: ['/developers'] }, React.createElement(DevelopersPage)),
          ),
        );
      });

      assert.strictEqual(
        container.querySelector('[data-testid="developers-hero-api-key-cta"]')?.getAttribute('href'),
        '/app/settings?tab=api',
      );
      assert.strictEqual(
        container.querySelector('[data-testid="developer-plan-cta-free"]')?.getAttribute('href'),
        '/app/settings?tab=api',
      );
      assert.strictEqual(
        container.querySelector('[data-testid="developer-plan-cta-pro"]')?.getAttribute('href'),
        '/app/settings?tab=billing&plan=pro',
      );
      assert.strictEqual(
        container.querySelector('[data-testid="developer-plan-cta-team"]')?.getAttribute('href'),
        '/app/settings?tab=billing&plan=team',
      );
      assert.strictEqual(
        container.querySelector('[data-testid="developer-plan-cta-enterprise"]')?.getAttribute('href'),
        '/app/settings?tab=billing&plan=enterprise',
      );

      await act(async () => {
        root.unmount();
      });
    });

    // 3. Signed-in non-admin (standard_user) never routes to /app/settings
    await withDom(async ({ container }) => {
      const root = createRoot(container);
      const memberAuth = makeMockAuth({ role: 'standard_user', hasBillingPermission: false });
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: memberAuth },
            React.createElement(MemoryRouter, { initialEntries: ['/developers'] }, React.createElement(DevelopersPage)),
          ),
        );
      });

      const ctaTestIds = [
        'developers-hero-api-key-cta',
        'developer-plan-cta-free',
        'developer-plan-cta-pro',
        'developer-plan-cta-team',
        'developer-plan-cta-enterprise',
      ];
      for (const testId of ctaTestIds) {
        const el = container.querySelector(`[data-testid="${testId}"]`) as HTMLAnchorElement | null;
        assert.strictEqual(el?.getAttribute('href'), '/app/map', `${testId} must route non-admin to /app/map`);
        assert.ok(el?.textContent?.includes('Open workspace'), `${testId} must label Open workspace for non-admin`);
      }
      assert.ok(!(container.innerHTML).includes('/app/settings'), 'Non-admin render must not link to /app/settings');
      assert.ok((container.textContent ?? '').includes('Ask your workspace admin'));

      await act(async () => {
        root.unmount();
      });
    });
  });
});
