/**
 * ============================================================
 * FILE: src/components/landing/__tests__/HeroCopy.search.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the inline search bar in HeroCopy.tsx verifying
 *   suburb autocomplete routing to /suburbs/:suburbSlug, erf number routing
 *   to /app/map?erf=..., and street address routing to /app/map?location=....
 *
 * RESPONSIBILITIES:
 *   - Verify resolveHeroSearchTarget routes suburbs, erf numbers, and addresses accurately
 *   - Verify HeroCopy renders an accessible inline search form
 *   - Verify debounced GET /api/suburbs autocomplete navigates to /suburbs/:slug on selection
 *   - Verify erf and address form submissions navigate to /app/map with expected query params
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite under node:test + jsdom.
 *
 * KEY ELEMENTS:
 *   - resolveHeroSearchTarget assertions
 *   - JSDOM + MemoryRouter + React 19 createRoot + act harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:module, jsdom
 *   - react, react-dom/client, react-router
 *   - @/components/landing/HeroCopy
 *
 * DATA FLOW:
 *   Input: User search queries and mocked GET /api/suburbs responses
 *   Output: Navigation route assertions via MemoryRouter location observer
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for HeroCopy inline search bar.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

async function withDom(
  fn: (ctx: { dom: JSDOM; container: HTMLDivElement }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  const globalsToMirror = [
    'window',
    'document',
    'HTMLElement',
    'HTMLInputElement',
    'SVGElement',
    'Element',
    'Node',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'getComputedStyle',
  ] as const;

  const savedGlobals = new Map<string, unknown>();
  for (const key of globalsToMirror) {
    savedGlobals.set(key, (globalThis as Record<string, unknown>)[key]);
    (globalThis as Record<string, unknown>)[key] =
      key === 'window'
        ? dom.window
        : key === 'document'
          ? dom.window.document
          : (dom.window as unknown as Record<string, unknown>)[key];
  }

  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;

  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0);
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: ReturnType<typeof setTimeout>) =>
    clearTimeout(id);

  // Motion's useReducedMotion checks window.matchMedia
  dom.window.matchMedia = (() => ({
    matches: true,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof dom.window.matchMedia;

  const container = dom.window.document.getElementById('root') as HTMLDivElement;

  try {
    await fn({ dom, container });
  } finally {
    dom.window.close();
    for (const [key, prev] of savedGlobals.entries()) {
      if (prev === undefined) delete (globalThis as Record<string, unknown>)[key];
      else (globalThis as Record<string, unknown>)[key] = prev;
    }
    if (prevActEnv === undefined) delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    if (prevRaf === undefined) delete (globalThis as Record<string, unknown>).requestAnimationFrame;
    else (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
    if (prevCaf === undefined) delete (globalThis as Record<string, unknown>).cancelAnimationFrame;
    else (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCaf;
  }
}

describe('HeroCopy inline search bar', () => {
  it('resolveHeroSearchTarget routes suburb matches, erf queries, and addresses accurately', async () => {
    const { resolveHeroSearchTarget } = await import('@/components/landing/HeroCopy');

    assert.strictEqual(
      resolveHeroSearchTarget('Claremont', [{ suburb: 'Claremont' }]),
      '/suburbs/claremont',
    );
    assert.strictEqual(
      resolveHeroSearchTarget('sea point', [{ suburb: 'Sea Point' }]),
      '/suburbs/sea-point',
    );
    assert.strictEqual(resolveHeroSearchTarget('12345'), '/app/map?erf=12345');
    assert.strictEqual(resolveHeroSearchTarget('ERF 9876'), '/app/map?erf=9876');
    assert.strictEqual(
      resolveHeroSearchTarget('12 Kloof Street, Gardens'),
      '/app/map?location=12%20Kloof%20Street%2C%20Gardens',
    );
  });

  it('fetches debounced suburb suggestions and navigates to /suburbs/:slug, /app/map?erf=, and /app/map?location=', async () => {
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          suburbs: [
            {
              suburb: 'Claremont',
              medianValueZar: 4_850_000,
              zarPerSqm: 12_400,
              propertyCount: 3_420,
              valueChangePct: 14.2,
              provenanceBadge: 'CCT Open Data Portal — GV2025',
            },
          ],
          total: 1,
          totalPages: 1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    try {
      await withDom(async ({ dom, container }) => {
        const React = await import('react');
        const { act } = React;
        const { createRoot } = await import('react-dom/client');
        const { MemoryRouter, useLocation } = await import('react-router');
        const { HeroCopy } = await import('@/components/landing/HeroCopy');

        let latestLocation = '/';
        const LocationProbe = () => {
          const loc = useLocation();
          latestLocation = `${loc.pathname}${loc.search}`;
          return null;
        };

        const root = createRoot(container);
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/'] },
              React.createElement(LocationProbe),
              React.createElement(HeroCopy),
            ),
          );
        });

        const input = dom.window.document.querySelector<HTMLInputElement>('input[role="combobox"]');
        const form = dom.window.document.querySelector<HTMLFormElement>('form[role="search"]');
        assert.ok(input, 'HeroCopy must render an accessible combobox search input');
        assert.ok(form, 'HeroCopy must render a search form');

        const setInputValue = (value: string) => {
          const setter = Object.getOwnPropertyDescriptor(
            dom.window.HTMLInputElement.prototype,
            'value',
          )?.set;
          setter?.call(input, value);
          input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        };

        // 1. Suburb autocomplete -> /suburbs/claremont
        await act(async () => {
          input.focus();
          setInputValue('Claremont');
          await new Promise((r) => setTimeout(r, 360));
        });

        const optionButton = dom.window.document.querySelector<HTMLButtonElement>(
          'ul[role="listbox"] button',
        );
        assert.ok(optionButton, 'Debounced suburb autocomplete must render suggestion option');
        assert.ok(optionButton.textContent?.includes('Claremont'));

        await act(async () => {
          optionButton.click();
        });
        assert.strictEqual(latestLocation, '/suburbs/claremont');

        // 2. Erf number submit -> /app/map?erf=4567
        await act(async () => {
          setInputValue('ERF 4567');
        });
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });
        assert.strictEqual(latestLocation, '/app/map?erf=4567');

        // 3. Street address submit -> /app/map?location=...
        await act(async () => {
          setInputValue('12 Kloof Street');
        });
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });
        assert.strictEqual(latestLocation, '/app/map?location=12%20Kloof%20Street');

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
