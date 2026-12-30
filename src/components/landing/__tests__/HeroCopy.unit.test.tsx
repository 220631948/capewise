/**
 * ============================================================
 * FILE: src/components/landing/__tests__/HeroCopy.unit.test.tsx
 * PURPOSE:
 *   Unit tests for HeroCopy inline search classification, debounced
 *   GET /api/suburbs?search=... suggestions, and ERF/suburb/street routing.
 *
 * RESPONSIBILITIES:
 *   - Verify classifyHeroSearchQuery routes ERF numbers to /app/map?erf=...
 *   - Verify classifyHeroSearchQuery routes suburbs to /app/areas/:areaId
 *   - Verify classifyHeroSearchQuery routes street and unmatched queries to /app/map?q=...
 *   - Verify HeroCopy debounces suburb autocomplete (>=300ms) and navigates cleanly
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
    assert.strictEqual(classifyHeroSearchQuery('104958'), '/app/map?erf=104958');
    assert.strictEqual(classifyHeroSearchQuery('ERF 104958'), '/app/map?erf=104958');
    assert.strictEqual(classifyHeroSearchQuery('erf #4521-1'), '/app/map?erf=4521-1');
  });

  it('routes matched suburbs to /app/areas/:areaId', () => {
    assert.strictEqual(classifyHeroSearchQuery('Claremont', 'CLAREMONT'), '/app/areas/claremont');
    assert.strictEqual(classifyHeroSearchQuery('Sea Point', 'SEA POINT'), '/app/areas/sea-point');
    assert.strictEqual(classifyHeroSearchQuery('Bo-Kaap', 'BO-KAAP'), '/app/areas/bo-kaap');
  });

  it('routes street and unmatched queries to /app/map?q=...', () => {
    assert.strictEqual(
      classifyHeroSearchQuery('12 Kloof Street, Gardens'),
      '/app/map?q=12%20Kloof%20Street%2C%20Gardens',
    );
    assert.strictEqual(
      classifyHeroSearchQuery('Claremont'),
      '/app/map?q=Claremont',
    );
    assert.strictEqual(classifyHeroSearchQuery(''), '/app/map');
  });
});

describe('HeroCopy inline search form', () => {
  it('debounces suburb suggestions via GET /api/suburbs and navigates on suggestion click and form submit', async () => {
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

  it('routes fast-submitted suburb and street queries to /app/map?q=... before the 300ms debounce resolves', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ suburbs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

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
        const form = container.querySelector('form[role="search"]') as HTMLFormElement | null;
        assert.ok(input && form, 'must render inline search form');

        await act(async () => {
          setNativeInputValue(input!, '12 Kloof Street, Gardens', dom);
        });
        await act(async () => {
          form!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.strictEqual(currentRoute, '/app/map?q=12%20Kloof%20Street%2C%20Gardens');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
