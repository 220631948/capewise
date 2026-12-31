/**
 * ============================================================
 * FILE: src/components/landing/__tests__/HeroCopy.unit.test.tsx
 * PURPOSE:
 *   Unit tests for HeroCopy inline search classification, parallel debounced
 *   GET /api/suburbs?search=... and GET /api/commercial/lookup/address?q=...
 *   suggestions, submit-time suburb fallback, and ERF/suburb/street routing.
 *
 * RESPONSIBILITIES:
 *   - Verify classifyHeroSearchQuery routes ERF numbers to /app/map?erf=...
 *   - Verify classifyHeroSearchQuery routes suburbs to /app/areas/:areaId
 *   - Verify classifyHeroSearchQuery routes street queries to /app/map?address=...
 *   - Verify HeroCopy debounces parallel suburb + street autocomplete (>=300ms),
 *     skips street lookup for <3 chars, passes addressMatch navigation state,
 *     handles HTTP 503 gracefully without blocking suburb results, resolves
 *     fast-typed suburbs on submit, and routes ERF queries directly without fetch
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

  it('routes street and address queries to /app/map?address=...', () => {
    assert.strictEqual(
      classifyHeroSearchQuery('12 Kloof Street, Gardens'),
      '/app/map?address=12%20Kloof%20Street%2C%20Gardens',
    );
    assert.strictEqual(classifyHeroSearchQuery(''), '/app/map');
  });
});

describe('HeroCopy inline search form', () => {
  it('debounces parallel suburb + street autocomplete and navigates on suburb click', async () => {
    const originalFetch = globalThis.fetch;
    const fetchedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchedUrls.push(url);
      if (url.includes('/api/commercial/lookup/address')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                sg26Code: 'C016000700010495800000',
                erfNumber: '104958',
                suburb: 'CLAREMONT',
                address: '12 CLAREMONT MAIN RD, CLAREMONT',
                coordinates: [18.4651, -33.9806],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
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
        assert.strictEqual(fetchedUrls.length, 0, 'autocomplete must debounce at least 300ms');

        await act(async () => {
          await new Promise((r) => setTimeout(r, 350));
        });

        assert.strictEqual(fetchedUrls.length, 2, 'should call /api/suburbs and /api/commercial/lookup/address in parallel');
        assert.ok(
          fetchedUrls.some((u) => u.includes('/api/suburbs?search=Clar')),
          `expected /api/suburbs?search=Clar, got ${fetchedUrls.join(', ')}`,
        );
        assert.ok(
          fetchedUrls.some((u) => u.includes('/api/commercial/lookup/address?q=Clar')),
          `expected /api/commercial/lookup/address?q=Clar, got ${fetchedUrls.join(', ')}`,
        );

        const options = Array.from(container.querySelectorAll('[role="option"] button')) as HTMLButtonElement[];
        const claremontBtn = options.find((b) => b.textContent?.includes('CLAREMONT') && b.textContent?.includes('Suburb profile'));
        const streetBtn = options.find((b) => b.textContent?.includes('12 CLAREMONT MAIN RD, CLAREMONT'));
        assert.ok(claremontBtn, 'must render CLAREMONT suburb suggestion');
        assert.ok(streetBtn, 'must render street address suggestion');
        assert.ok(streetBtn!.textContent?.includes('Erf 104958'), 'street suggestion must display erfNumber');

        await act(async () => {
          claremontBtn!.click();
        });

        assert.strictEqual(currentRoute, '/app/areas/claremont');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('does not call /api/commercial/lookup/address for queries shorter than 3 characters', async () => {
    const originalFetch = globalThis.fetch;
    const fetchedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchedUrls.push(url);
      return new Response(
        JSON.stringify({ suburbs: [{ suburb: 'CLAREMONT', propertyCount: 2100 }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(HeroCopy),
          ),
        );

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        await act(async () => {
          input.focus();
          setNativeInputValue(input, 'Cl', dom);
        });

        await act(async () => {
          await new Promise((r) => setTimeout(r, 350));
        });

        assert.strictEqual(fetchedUrls.length, 1);
        assert.ok(fetchedUrls[0].includes('/api/suburbs?search=Cl'));
        assert.ok(!fetchedUrls.some((u) => u.includes('/api/commercial/lookup/address')));
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('navigates to /app/map?address=... with addressMatch router state when a street suggestion is clicked', async () => {
    const originalFetch = globalThis.fetch;
    const streetMatch = {
      sg26Code: 'C016000700010495800000',
      erfNumber: '104958',
      suburb: 'GARDENS',
      address: '12 KLOOF STREET, GARDENS',
      zoning: 'GR4',
      extentM2: 485,
      coordinates: [18.4123, -33.9301] as [number, number],
      source: 'coct-property-featureserver',
    };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/address')) {
        return new Response(JSON.stringify({ results: [streetMatch] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ suburbs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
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
        await act(async () => {
          input.focus();
          setNativeInputValue(input, '12 Kloof', dom);
        });

        await act(async () => {
          await new Promise((r) => setTimeout(r, 350));
        });

        const streetBtn = Array.from(container.querySelectorAll('[role="option"] button')).find((b) =>
          b.textContent?.includes('12 KLOOF STREET, GARDENS'),
        ) as HTMLButtonElement | undefined;
        assert.ok(streetBtn, 'must render street address option');
        assert.ok(streetBtn!.textContent?.includes('Erf 104958'));
        assert.ok(streetBtn!.textContent?.includes('GARDENS'));

        await act(async () => {
          streetBtn!.click();
        });

        assert.strictEqual(
          currentRoute,
          '/app/map?address=12%20KLOOF%20STREET%2C%20GARDENS',
        );
        assert.deepStrictEqual(currentState, { addressMatch: streetMatch });
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('gracefully handles HTTP 503 on address lookup without blocking suburb suggestions', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/address')) {
        return new Response(
          JSON.stringify({
            error: 'City of Cape Town cadastre service is temporarily unavailable.',
            code: 'COCT_CADASTRE_UNAVAILABLE',
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          suburbs: [{ suburb: 'GARDENS', propertyCount: 950 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(HeroCopy),
          ),
        );

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        await act(async () => {
          input.focus();
          setNativeInputValue(input, 'Gardens', dom);
        });

        await act(async () => {
          await new Promise((r) => setTimeout(r, 350));
        });

        const options = Array.from(container.querySelectorAll('[role="option"] button'));
        assert.strictEqual(options.length, 1);
        assert.ok(options[0].textContent?.includes('GARDENS'));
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

  it('routes submitted street queries to /app/map?address=... when no suburb matches', async () => {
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

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement;

        await act(async () => {
          setNativeInputValue(input, '12 Kloof Street, Gardens', dom);
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.strictEqual(currentRoute, '/app/map?address=12%20Kloof%20Street%2C%20Gardens');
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
