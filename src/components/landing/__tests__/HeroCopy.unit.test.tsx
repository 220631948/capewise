/**
 * ============================================================
 * FILE: src/components/landing/__tests__/HeroCopy.unit.test.tsx
 * PURPOSE:
 *   Unit tests for HeroCopy inline search classification, debounced and
 *   submit-time GET /api/suburbs?search=... lookups, updated ERF/suburb copy,
 *   and unfiltered /app/map OmniSearchPalette router-state handoff.
 *
 * RESPONSIBILITIES:
 *   - Verify classifyHeroSearchQuery routes ERF numbers to /app/map?erf=...
 *   - Verify classifyHeroSearchQuery routes suburbs to /app/areas/:areaId
 *   - Verify classifyHeroSearchQuery routes unmatched text to unfiltered /app/map
 *     with { initialSearchQuery } router state (never /app/map?location=...)
 *   - Verify HeroCopy placeholder and ARIA labels reflect ERF and suburb search
 *   - Verify HeroCopy debounces suburb autocomplete (>=300ms), resolves fast-typed
 *     suburbs on submit, and hands unmatched queries to /app/map router state
 *
 * HARNESS: jsdom + React createRoot + MemoryRouter (node:test).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { HeroCopy, classifyHeroSearchQuery } from '../HeroCopy';

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const domGlobalKeys = [
    'window',
    'document',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'SVGElement',
    'Document',
    'getComputedStyle',
  ] as const;

  const prevGlobals = new Map<string, unknown>();
  for (const key of domGlobalKeys) {
    prevGlobals.set(key, (globalThis as Record<string, unknown>)[key]);
    if (key === 'window') {
      (globalThis as Record<string, unknown>)[key] = dom.window;
    } else {
      (globalThis as Record<string, unknown>)[key] = (dom.window as unknown as Record<string, unknown>)[key];
    }
  }
  const prevRAF = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCAF = (globalThis as Record<string, unknown>).cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0);
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const render = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, render });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of domGlobalKeys) {
      (globalThis as Record<string, unknown>)[key] = prevGlobals.get(key);
    }
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function setNativeInputValue(input: HTMLInputElement, value: string, dom: JSDOM) {
  const descriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('classifyHeroSearchQuery', () => {
  it('routes ERF numbers to /app/map?erf=...', () => {
    assert.deepStrictEqual(classifyHeroSearchQuery('104958'), { to: '/app/map?erf=104958' });
    assert.deepStrictEqual(classifyHeroSearchQuery('ERF 104958'), { to: '/app/map?erf=104958' });
    assert.deepStrictEqual(classifyHeroSearchQuery('erf #4521-1'), { to: '/app/map?erf=4521-1' });
  });

  it('routes matched suburbs to /app/areas/:areaId', () => {
    assert.deepStrictEqual(classifyHeroSearchQuery('Claremont', 'CLAREMONT'), { to: '/app/areas/claremont' });
    assert.deepStrictEqual(classifyHeroSearchQuery('Sea Point', 'SEA POINT'), { to: '/app/areas/sea-point' });
    assert.deepStrictEqual(classifyHeroSearchQuery('Bo-Kaap', 'BO-KAAP'), { to: '/app/areas/bo-kaap' });
  });

  it('routes unmatched street/text queries to unfiltered /app/map with initialSearchQuery state (never ?location=...)', () => {
    assert.deepStrictEqual(classifyHeroSearchQuery('12 Kloof Street, Gardens'), {
      to: '/app/map',
      state: { initialSearchQuery: '12 Kloof Street, Gardens' },
    });
    assert.deepStrictEqual(classifyHeroSearchQuery(''), { to: '/app/map' });
  });
});

describe('HeroCopy inline search form', () => {
  it('renders ERF and suburb search copy and ARIA labels without promising street geocoding', async () => {
    await withDom(async ({ container, render }) => {
      await render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          React.createElement(HeroCopy),
        ),
      );

      const form = container.querySelector('form[role="search"]');
      const label = container.querySelector('label');
      const input = container.querySelector('input[type="search"]') as HTMLInputElement | null;

      assert.ok(form, 'must render search form');
      assert.ok(label, 'must render accessible label');
      assert.ok(input, 'must render search input');

      assert.match(form!.getAttribute('aria-label') ?? '', /erf/i);
      assert.match(form!.getAttribute('aria-label') ?? '', /suburb/i);
      assert.doesNotMatch(form!.getAttribute('aria-label') ?? '', /street/i);

      assert.match(label!.textContent ?? '', /erf/i);
      assert.match(label!.textContent ?? '', /suburb/i);
      assert.doesNotMatch(label!.textContent ?? '', /street/i);

      assert.match(input!.placeholder, /erf/i);
      assert.match(input!.placeholder, /suburb/i);
      assert.doesNotMatch(input!.placeholder, /street/i);
    });
  });

  it('debounces suburb suggestions via GET /api/suburbs and navigates on suggestion click', async () => {
    const originalFetch = globalThis.fetch;
    const fetchedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchedUrls.push(url);
      return new Response(
        JSON.stringify({
          suburbs: [
            { suburb: 'CLAREMONT', propertyCount: 2100 },
            { suburb: 'CLAREMONT UPPER', propertyCount: 410 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        const LocationSpy = () => {
          const loc = useLocation();
          currentRoute = `${loc.pathname}${loc.search}`;
          return null;
        };

        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(LocationSpy),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: '/', element: React.createElement(HeroCopy) }),
              React.createElement(Route, { path: '*', element: React.createElement('div', null, 'Navigated') }),
            ),
          ),
        );

        const input = container.querySelector('input[type="search"]') as HTMLInputElement | null;
        assert.ok(input, 'must render inline search input');

        await act(async () => {
          input!.focus();
          setNativeInputValue(input!, 'Clar', dom);
        });

        // Must NOT fire immediately before 300ms debounce
        assert.strictEqual(fetchedUrls.length, 0, 'suburb autocomplete must debounce at least 300ms');

        await act(async () => {
          await new Promise((r) => setTimeout(r, 350));
        });

        assert.strictEqual(fetchedUrls.length, 1, 'should call GET /api/suburbs once after debounce');
        assert.ok(
          fetchedUrls[0].includes('/api/suburbs?search=Clar'),
          `expected /api/suburbs?search=Clar, got ${fetchedUrls[0]}`,
        );

        const claremontBtn = Array.from(container.querySelectorAll('[role="option"] button')).find((b) =>
          b.textContent?.includes('CLAREMONT'),
        ) as HTMLButtonElement | undefined;
        assert.ok(claremontBtn, 'must render CLAREMONT suburb suggestion');

        await act(async () => {
          claremontBtn!.click();
        });

        assert.strictEqual(currentRoute, '/app/areas/claremont');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('resolves fast-typed suburb on immediate submit before 300ms debounce fires', async () => {
    const originalFetch = globalThis.fetch;
    const fetchedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchedUrls.push(url);
      return new Response(
        JSON.stringify({
          suburbs: [{ suburb: 'CLAREMONT', propertyCount: 2100 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        let currentState: unknown = null;
        const LocationSpy = () => {
          const loc = useLocation();
          currentRoute = `${loc.pathname}${loc.search}`;
          currentState = loc.state;
          return null;
        };

        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(LocationSpy),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: '/', element: React.createElement(HeroCopy) }),
              React.createElement(Route, { path: '*', element: React.createElement('div', null, 'Navigated') }),
            ),
          ),
        );

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement;

        await act(async () => {
          setNativeInputValue(input, 'Claremont', dom);
        });

        // Submit immediately before 300ms debounce resolves
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.strictEqual(fetchedUrls.length, 1);
        assert.ok(
          fetchedUrls[0].includes('/api/suburbs?search=Claremont&pageSize=6'),
          `expected submit-time /api/suburbs lookup, got ${fetchedUrls[0]}`,
        );
        assert.strictEqual(currentRoute, '/app/areas/claremont');
        assert.strictEqual(currentState, null);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('hands unmatched street queries to unfiltered /app/map with initialSearchQuery router state', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ suburbs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        let currentState: unknown = null;
        const LocationSpy = () => {
          const loc = useLocation();
          currentRoute = `${loc.pathname}${loc.search}`;
          currentState = loc.state;
          return null;
        };

        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(LocationSpy),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: '/', element: React.createElement(HeroCopy) }),
              React.createElement(Route, { path: '*', element: React.createElement('div', null, 'Navigated') }),
            ),
          ),
        );

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement;

        await act(async () => {
          setNativeInputValue(input, '12 Kloof Street, Gardens', dom);
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.strictEqual(currentRoute, '/app/map');
        assert.deepStrictEqual(currentState, { initialSearchQuery: '12 Kloof Street, Gardens' });
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('routes ERF queries directly to /app/map?erf=... without calling /api/suburbs', async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ suburbs: [] }), { status: 200 });
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        const LocationSpy = () => {
          const loc = useLocation();
          currentRoute = `${loc.pathname}${loc.search}`;
          return null;
        };

        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(LocationSpy),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: '/', element: React.createElement(HeroCopy) }),
              React.createElement(Route, { path: '*', element: React.createElement('div', null, 'Navigated') }),
            ),
          ),
        );

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement;

        await act(async () => {
          setNativeInputValue(input, 'ERF 104958', dom);
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.strictEqual(fetchCalls, 0);
        assert.strictEqual(currentRoute, '/app/map?erf=104958');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
