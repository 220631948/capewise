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
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { SupportPage } from '@/pages/SupportPage';

async function setupDom(url = 'http://localhost:5173/support') {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevNode = globalThis.Node;
  const prevFetch = globalThis.fetch;

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  return {
    dom,
    container,
    root,
    cleanup: () => {
      g.window = prevWindow;
      g.document = prevDocument;
      g.HTMLElement = prevHTMLElement;
      g.Node = prevNode;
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
    let capturedBody: { email?: string; category?: string; message?: string } | null = null;

    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || '{}')) as { email?: string; category?: string; message?: string };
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

      const receiptEl = container.querySelector('[data-testid="support-receipt-status"]');
      assert.ok(receiptEl, 'confirmation card must render receipt status');
      assert.ok(
        receiptEl.textContent?.includes('saved in our queue'),
        'must show queue fallback copy when receiptSent is false',
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  it('displays email receipt confirmation when POST /api/support/tickets returns receiptSent=true', async () => {
    const { container, root, cleanup } = await setupDom();

    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || '{}')) as { category?: string };
      return new Response(
        JSON.stringify({
          success: true,
          id: 'TKT-2026-EMAIL1',
          referenceId: 'TKT-2026-EMAIL1',
          category: parsed.category,
          receiptSent: true,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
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
      const messageInput = container.querySelector('#support-message') as HTMLTextAreaElement;
      const form = container.querySelector('#support-form') as HTMLFormElement;

      await act(async () => {
        setNativeValue(emailInput, 'analyst@example.com');
        setNativeValue(messageInput, 'Please confirm my request by email.');
      });

      await act(async () => {
        form.dispatchEvent(new container.ownerDocument.defaultView!.Event('submit', { bubbles: true, cancelable: true }));
      });

      const receiptEl = container.querySelector('[data-testid="support-receipt-status"]');
      assert.ok(receiptEl, 'confirmation card must render receipt status');
      assert.ok(
        receiptEl.textContent?.includes('confirmation email') &&
          receiptEl.textContent?.includes('analyst@example.com'),
        'must confirm email receipt delivery when receiptSent is true',
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });
});
