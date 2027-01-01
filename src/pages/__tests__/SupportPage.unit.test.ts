/**
 * ============================================================
 * FILE: src/pages/__tests__/SupportPage.unit.test.ts
 * PURPOSE:
 *   Unit and jsdom interactive tests for SupportPage: URL query prefill,
 *   FAQ disclosure toggling with aria-expanded, in-page #support-form anchor,
 *   inline validation, and ticket submission confirmation card.
 *
 * RESPONSIBILITIES:
 *   - Verify SSR render does not throw and omits self-referential /support link
 *   - Verify query parameters prefill category, erfNumber, and suburb
 *   - Verify clicking FAQ headers toggles aria-expanded and visibility
 *   - Verify invalid email/empty message show inline errors and prevent fetch
 *   - Verify valid submit calls POST /api/support/tickets and displays reference ID
 *
 * ARCHITECTURE ROLE:
 *   Node test runner interactive DOM suite for src/pages/SupportPage.tsx.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useNavigate } from 'react-router';
import { JSDOM } from 'jsdom';
import { SupportPage } from '@/pages/SupportPage';

async function setupDom(url = 'http://localhost:5173/support') {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevNode = globalThis.Node;
  const prevFetch = globalThis.fetch;

  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  return {
    dom,
    container,
    root,
    cleanup: () => {
      (globalThis as any).window = prevWindow;
      (globalThis as any).document = prevDocument;
      (globalThis as any).HTMLElement = prevHTMLElement;
      (globalThis as any).Node = prevNode;
      globalThis.fetch = prevFetch;
      dom.window.close();
    },
  };
}

function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = Object.getPrototypeOf(element);
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new element.ownerDocument.defaultView!.Event('input', { bubbles: true }));
  element.dispatchEvent(new element.ownerDocument.defaultView!.Event('change', { bubbles: true }));
}

describe('SupportPage interactive & accessibility suite', () => {
  it('renders via SSR with support form and no self-referential /support FAQ link', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/support'] },
        React.createElement(SupportPage),
      ),
    );
    assert.ok(html.includes('id="support-form"'), 'support form must be rendered');
    assert.ok(html.includes('href="#support-form"'), 'reminders FAQ must link to #support-form');
    assert.ok(!html.includes('href="/support"'), 'must not contain self-referential /support link');
    assert.match(
      html,
      /<select[^>]*id="support-category"[^>]*required=""[^>]*aria-required="true"[^>]*aria-describedby="support-category-hint"/,
      'Enquiry category select must expose required, aria-required="true", and aria-describedby="support-category-hint"',
    );
    const legendIdx = html.indexOf('Required fields are marked with');
    const emailIdx = html.indexOf('id="support-email"');
    assert.ok(legendIdx > -1 && emailIdx > -1 && legendIdx < emailIdx, 'Required-fields legend must appear before the first input');
    assert.ok(html.includes('href="/app/watchlists"'), 'reminders FAQ must link to /app/watchlists');
    assert.ok(html.includes('Watchlist Alerts'), 'reminders FAQ must describe shipped Watchlist Alerts');
    assert.ok(
      !html.includes('does not yet ship a notification/reminder service'),
      'FAQ must not deny shipped Watchlist Alerts',
    );
    const recoveryLinks = html.match(/href="\/support\/report-recovery"/g) ?? [];
    assert.ok(
      recoveryLinks.length >= 2,
      'SupportPage must link to /support/report-recovery in header and related resources',
    );
  });

  it('prefills message with incident ref and route without overwriting user-typed text', async () => {
    const { container, root, cleanup } = await setupDom();
    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/support?ref=evt-12345&route=%2Fapp%2Fanalytics'] },
            React.createElement(SupportPage),
          ),
        );
      });

      const messageInput = container.querySelector('#support-message') as HTMLTextAreaElement;
      assert.ok(messageInput.value.includes('evt-12345'), 'message must include incident ref');
      assert.ok(messageInput.value.includes('/app/analytics'), 'message must include route');

      await act(async () => {
        root.unmount();
      });

      // Verify searchParams update never overwrites a message the user already typed
      const { createRoot } = await import('react-dom/client');
      const root2 = createRoot(container);
      function SupportHarness() {
        const navigate = useNavigate();
        return React.createElement(
          React.Fragment,
          null,
          React.createElement(
            'button',
            {
              type: 'button',
              'data-testid': 'apply-incident-query',
              onClick: () => navigate('/support?ref=evt-99999&route=%2Fapp%2Fmap'),
            },
            'Apply query',
          ),
          React.createElement(SupportPage),
        );
      }

      await act(async () => {
        root2.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/support'] },
            React.createElement(SupportHarness),
          ),
        );
      });

      const msg2 = container.querySelector('#support-message') as HTMLTextAreaElement;
      assert.strictEqual(msg2.value, '');

      await act(async () => {
        setNativeValue(msg2, 'Custom user typed message');
      });
      assert.strictEqual(msg2.value, 'Custom user typed message');

      const applyBtn = container.querySelector('[data-testid="apply-incident-query"]') as HTMLButtonElement;
      await act(async () => {
        applyBtn.click();
      });
      assert.strictEqual(
        msg2.value,
        'Custom user typed message',
        'query param updates must never overwrite user-typed message',
      );

      await act(async () => {
        root2.unmount();
      });
    } finally {
      cleanup();
    }
  });

  it('prefills category, erf number, and suburb from URL query parameters', async () => {
    const { container, root, cleanup } = await setupDom();
    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/support?category=parcel_data_issue&erf=44210&suburb=Sea+Point'] },
            React.createElement(SupportPage),
          ),
        );
      });

      const categorySelect = container.querySelector('#support-category') as HTMLSelectElement;
      const erfInput = container.querySelector('#support-erf') as HTMLInputElement;
      const suburbInput = container.querySelector('#support-suburb') as HTMLInputElement;

      assert.strictEqual(categorySelect.value, 'parcel_data_issue');
      assert.strictEqual(erfInput.value, '44210');
      assert.strictEqual(suburbInput.value, 'Sea Point');
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  it('toggles FAQ answer visibility and updates aria-expanded on click', async () => {
    const { container, root, cleanup } = await setupDom();
    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/support'] },
            React.createElement(SupportPage),
          ),
        );
      });

      const faqButtons = Array.from(container.querySelectorAll('button[aria-controls^="faq-"]')) as HTMLButtonElement[];
      assert.ok(faqButtons.length >= 7, 'all FAQ disclosure buttons must render');

      const firstButton = faqButtons[0];
      const firstPanel = container.querySelector(`#${firstButton.getAttribute('aria-controls')}`) as HTMLElement;

      assert.strictEqual(firstButton.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(firstPanel.hidden, true);

      await act(async () => {
        firstButton.click();
      });
      assert.strictEqual(firstButton.getAttribute('aria-expanded'), 'true');
      assert.strictEqual(firstPanel.hidden, false);

      await act(async () => {
        firstButton.click();
      });
      assert.strictEqual(firstButton.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(firstPanel.hidden, true);
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  it('shows inline validation errors for invalid email and empty message without submitting', async () => {
    const { container, root, cleanup } = await setupDom();
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      return new Response(JSON.stringify({ success: true, id: 'should-not-happen' }), { status: 201 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/support'] },
            React.createElement(SupportPage),
          ),
        );
      });

      const emailInput = container.querySelector('#support-email') as HTMLInputElement;
      const form = container.querySelector('#support-form') as HTMLFormElement;

      await act(async () => {
        setNativeValue(emailInput, 'not-an-email');
        form.dispatchEvent(new container.ownerDocument.defaultView!.Event('submit', { bubbles: true, cancelable: true }));
      });

      assert.strictEqual(fetchCalled, false, 'fetch must not be called when form is invalid');
      assert.ok(container.querySelector('#support-email-error'), 'email inline error must be displayed');
      assert.ok(container.querySelector('#support-message-error'), 'message inline error must be displayed');
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  it('submits valid support form to POST /api/support/tickets and displays ticket reference ID', async () => {
    const { container, root, cleanup } = await setupDom();
    let capturedBody: any = null;

    globalThis.fetch = (async (_input: any, init?: any) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          success: true,
          id: 'TKT-2026-ABC123',
          referenceId: 'TKT-2026-ABC123',
          category: capturedBody.category,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/support?category=popia_paia_request'] },
            React.createElement(SupportPage),
          ),
        );
      });

      const emailInput = container.querySelector('#support-email') as HTMLInputElement;
      const messageInput = container.querySelector('#support-message') as HTMLTextAreaElement;
      const form = container.querySelector('#support-form') as HTMLFormElement;

      await act(async () => {
        setNativeValue(emailInput, 'visitor@example.com');
        setNativeValue(messageInput, 'Please provide a copy of my stored account records.');
      });

      await act(async () => {
        form.dispatchEvent(new container.ownerDocument.defaultView!.Event('submit', { bubbles: true, cancelable: true }));
      });

      assert.strictEqual(capturedBody?.email, 'visitor@example.com');
      assert.strictEqual(capturedBody?.category, 'popia_paia_request');
      assert.strictEqual(capturedBody?.message, 'Please provide a copy of my stored account records.');

      const refEl = container.querySelector('[data-testid="support-ticket-reference"]');
      assert.ok(refEl, 'confirmation card must render ticket reference element');
      assert.strictEqual(refEl.textContent?.trim(), 'TKT-2026-ABC123');
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });
});
