/**
 * ============================================================
 * FILE: src/pages/__tests__/PilotInterestPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for PilotInterestPage covering query parameter hydration
 *   (intent, erf, source), fallback handling for unknown/empty params,
 *   sanitized source submission to POST /api/leads/interest, and default
 *   direct /pilot visits.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { PilotInterestPage } from '@/pages/PilotInterestPage';

async function withPilotDom(
  initialEntry: string,
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    fetchCalls: Array<{ url: string; body: Record<string, unknown> }>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  const fetchCalls: Array<{ url: string; body: Record<string, unknown> }> = [];

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as Record<string, unknown>).fetch = async (url: string | URL, init?: RequestInit) => {
    fetchCalls.push({
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : {},
    });
    return new Response(JSON.stringify({ success: true, id: 'lead-1' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/pilot',
              element: React.createElement(PilotInterestPage),
            })
          )
        )
      );
    });

    await fn({ dom, container, fetchCalls });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).fetch = prevFetch;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('PilotInterestPage', () => {
  it('hydrates intent, erf, suburb, and sanitized source from query parameters', async () => {
    await withPilotDom(
      '/pilot?intent=team_workspace&erf=1029&suburb=Sea%20Point&source=sectional-units',
      async ({ dom, container, fetchCalls }) => {
        const teamRadio = container.querySelector(
          'input[type="radio"][value="team_workspace"]'
        ) as HTMLInputElement | null;
        const erfInput = container.querySelector('#pilot-erf') as HTMLInputElement | null;
        const suburbInput = container.querySelector('#pilot-suburb') as HTMLInputElement | null;
        const emailInput = container.querySelector('#pilot-email') as HTMLInputElement | null;
        const form = container.querySelector('form') as HTMLFormElement | null;

        assert.ok(teamRadio?.checked, 'team_workspace radio must be selected from intent query param');
        assert.strictEqual(erfInput?.value, '1029', 'erfNumber must be pre-filled from erf query param');
        assert.strictEqual(suburbInput?.value, 'Sea Point', 'suburb must be pre-filled from suburb query param');
        assert.ok(emailInput && form, 'email input and form must render');

        await act(async () => {
          setInputValue(dom, emailInput, 'planner@example.com');
        });
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.strictEqual(fetchCalls.length, 1, 'submitting must POST once');
        assert.strictEqual(fetchCalls[0].url, '/api/leads/interest');
        assert.strictEqual(fetchCalls[0].body.intent, 'team_workspace');
        assert.strictEqual(fetchCalls[0].body.erfNumber, '1029');
        assert.strictEqual(fetchCalls[0].body.suburb, 'Sea Point');
        assert.strictEqual(fetchCalls[0].body.source, 'sectional-units');
      }
    );
  });

  it('falls back to single_dossier, blank erf, and pilot_page source for direct /pilot visits', async () => {
    await withPilotDom('/pilot', async ({ dom, container, fetchCalls }) => {
      const dossierRadio = container.querySelector(
        'input[type="radio"][value="single_dossier"]'
      ) as HTMLInputElement | null;
      const erfInput = container.querySelector('#pilot-erf') as HTMLInputElement | null;
      const emailInput = container.querySelector('#pilot-email') as HTMLInputElement | null;
      const form = container.querySelector('form') as HTMLFormElement | null;

      assert.ok(dossierRadio?.checked, 'single_dossier must be selected by default');
      assert.strictEqual(erfInput?.value, '', 'erfNumber must default to blank');
      assert.ok(emailInput && form);

      await act(async () => {
        setInputValue(dom, emailInput, 'guest@example.com');
      });
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });

      assert.strictEqual(fetchCalls.length, 1);
      assert.strictEqual(fetchCalls[0].body.intent, 'single_dossier');
      assert.strictEqual(fetchCalls[0].body.erfNumber, '');
      assert.strictEqual(fetchCalls[0].body.source, 'pilot_page');
    });
  });

  it('ignores unknown intent, trims empty erf, and sanitizes unsafe source values', async () => {
    await withPilotDom(
      '/pilot?intent=enterprise_magic&erf=%20%20&source=bad%20src!%3Cscript%3E',
      async ({ dom, container, fetchCalls }) => {
        const dossierRadio = container.querySelector(
          'input[type="radio"][value="single_dossier"]'
        ) as HTMLInputElement | null;
        const erfInput = container.querySelector('#pilot-erf') as HTMLInputElement | null;
        const emailInput = container.querySelector('#pilot-email') as HTMLInputElement | null;
        const form = container.querySelector('form') as HTMLFormElement | null;

        assert.ok(dossierRadio?.checked, 'unknown intent must fall back to single_dossier');
        assert.strictEqual(erfInput?.value, '', 'whitespace-only erf must stay blank');
        assert.ok(emailInput && form);

        await act(async () => {
          setInputValue(dom, emailInput, 'analyst@example.com');
        });
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.strictEqual(fetchCalls.length, 1);
        assert.strictEqual(fetchCalls[0].body.intent, 'single_dossier');
        assert.strictEqual(fetchCalls[0].body.source, 'badsrcscript');
      }
    );
  });

  it('displays honest confirmation copy for both confirmationEmailSent true and false states', async () => {
    for (const confirmationEmailSent of [true, false]) {
      await withPilotDom('/pilot', async ({ dom, container }) => {
        (globalThis as Record<string, unknown>).fetch = async () =>
          new Response(
            JSON.stringify({
              success: true,
              id: confirmationEmailSent ? 'lead-sent-1' : 'lead-queued-2',
              confirmationEmailSent,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );

        const emailInput = container.querySelector('#pilot-email') as HTMLInputElement;
        const form = container.querySelector('form') as HTMLFormElement;

        await act(async () => {
          setInputValue(dom, emailInput, 'buyer@example.com');
        });
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        const statusCard = container.querySelector('[role="status"]');
        assert.ok(statusCard, 'confirmation status card must render');
        const text = statusCard.textContent ?? '';
        const refEl = container.querySelector('[data-testid="pilot-request-reference"]');
        assert.ok(refEl, 'request reference ID must render');

        if (confirmationEmailSent) {
          assert.strictEqual(refEl.textContent?.trim(), 'lead-sent-1');
          assert.ok(text.includes('confirmation email has been sent'), 'must state email was sent');
        } else {
          assert.strictEqual(refEl.textContent?.trim(), 'lead-queued-2');
          assert.ok(text.includes('saved for manual review'), 'must state manual review when queued');
          assert.ok(text.includes('save your reference ID'), 'must advise saving reference ID');
        }
      });
    }
  });
});
