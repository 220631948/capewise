/**
 * ============================================================
 * FILE: src/pages/__tests__/CommercialCancelPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for CommercialCancelPage verifying that the `profile`
 *   query parameter is parsed, validated, displayed in the parcel summary
 *   card, and passed as `initialProfile` to the retry checkout modal.
 *
 * RESPONSIBILITIES:
 *   - Verify ?profile=TIER_2_FEASIBILITY displays Tier 2 (R450) and opens the retry modal with Tier 2 selected
 *   - Verify missing or invalid profile query values default safely to TIER_1_FACTUAL
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/pages/CommercialCancelPage.tsx.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + AuthContext test harness
 *   - Lazy-loaded CommercialSnapshotCheckoutModal verification
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/CommercialCancelPage, @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: /commercial/cancel URL query strings
 *   Output: assertions on summary card text and retry modal tier selection
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unit test suite for CommercialCancelPage profile preservation.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { CommercialCancelPage } from '@/pages/CommercialCancelPage';
import { AuthContext } from '@/contexts/AuthContext';

async function withCancelPageDom(
  initialEntry: string,
  fn: (ctx: { dom: JSDOM; body: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLFormElement',
    'SVGElement',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { user: null } as never },
          React.createElement(
            MemoryRouter,
            { initialEntries: [initialEntry] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/commercial/cancel',
                element: React.createElement(CommercialCancelPage),
              })
            )
          )
        )
      );
    });

    await fn({ dom, body: dom.window.document.body });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) {
      g[key] = saved.get(key);
    }
    dom.window.close();
  }
}

describe('CommercialCancelPage', () => {
  it('preserves TIER_2_FEASIBILITY from query params into the summary card and retry modal', async () => {
    await withCancelPageDom(
      '/commercial/cancel?erfNumber=1029&suburb=Sea+Point&profile=TIER_2_FEASIBILITY',
      async ({ body }) => {
        assert.match(body.textContent || '', /Erf 1029/);
        assert.match(body.textContent || '', /Sea Point/);
        assert.match(body.textContent || '', /Tier 2 \(R450\)/);

        const retryBtn = Array.from(body.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry checkout')
        );
        assert.ok(retryBtn, 'Retry checkout button must render');

        await act(async () => {
          retryBtn.click();
          // Allow React.lazy import of CommercialSnapshotCheckoutModal to resolve
          await new Promise((resolve) => setTimeout(resolve, 50));
        });

        const tier2Button = Array.from(body.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Tier 2')
        );
        assert.ok(tier2Button, 'Tier 2 selector button must render inside retry modal');
        assert.strictEqual(
          tier2Button.getAttribute('aria-pressed'),
          'true',
          'Tier 2 must be preselected in the retry modal'
        );
      }
    );
  });

  it('defaults to TIER_1_FACTUAL when profile query param is invalid or absent', async () => {
    await withCancelPageDom(
      '/commercial/cancel?erfNumber=1029&profile=UNKNOWN_PROFILE',
      async ({ body }) => {
        assert.match(body.textContent || '', /Tier 1 \(R199\)/);

        const retryBtn = Array.from(body.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry checkout')
        );
        assert.ok(retryBtn);

        await act(async () => {
          retryBtn.click();
          await new Promise((resolve) => setTimeout(resolve, 50));
        });

        const tier1Button = Array.from(body.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Tier 1')
        );
        assert.ok(tier1Button, 'Tier 1 selector button must render inside retry modal');
        assert.strictEqual(
          tier1Button.getAttribute('aria-pressed'),
          'true',
          'invalid profile must default to TIER_1_FACTUAL'
        );
      }
    );
  });

  it('preserves erfNumber and suburb on the Return to Map link when present', async () => {
    await withCancelPageDom(
      '/commercial/cancel?erfNumber=1029&suburb=Sea+Point&profile=TIER_2_FEASIBILITY',
      async ({ body }) => {
        const returnLink = Array.from(body.querySelectorAll('a[href]')).find((a) =>
          a.textContent?.includes('Return to Map')
        ) as HTMLAnchorElement | undefined;
        assert.ok(returnLink, 'Return to Map link must render');
        const parsed = new URL(returnLink.getAttribute('href') ?? '', 'http://localhost');
        assert.strictEqual(parsed.pathname, '/app/map');
        assert.strictEqual(parsed.searchParams.get('erfNumber'), '1029');
        assert.strictEqual(parsed.searchParams.get('suburb'), 'Sea Point');
      }
    );
  });

  it('links Return to Map to bare /app/map when erfNumber and suburb are absent', async () => {
    await withCancelPageDom('/commercial/cancel', async ({ body }) => {
      const returnLink = Array.from(body.querySelectorAll('a[href]')).find((a) =>
        a.textContent?.includes('Return to Map')
      ) as HTMLAnchorElement | undefined;
      assert.ok(returnLink, 'Return to Map link must render');
      assert.strictEqual(returnLink.getAttribute('href'), '/app/map');
    });
  });
});
