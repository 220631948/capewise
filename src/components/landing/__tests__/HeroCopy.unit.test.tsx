/**
 * ============================================================
 * FILE: src/components/landing/__tests__/HeroCopy.unit.test.tsx
 * PURPOSE:
 *   Unit tests for HeroCopy inline search classification, debounced parallel
 *   GET /api/suburbs?search=... + GET /api/commercial/lookup/address?q=...
 *   suggestions, grouped combobox rendering, and inline submit resolution for
 *   ERF, suburb, and street queries.
 *
 * RESPONSIBILITIES:
 *   - Verify classifyHeroSearchQuery routes ERF numbers to /app/map?erf=...
 *   - Verify classifyHeroSearchQuery routes suburbs to /app/areas/:areaId
 *   - Verify classifyHeroSearchQuery returns null for unresolved street queries
 *   - Verify HeroCopy debounces parallel suburb + street autocomplete (>=300ms),
 *     renders grouped Street addresses / Suburbs headings and Erf/suburb labels,
 *     and handles partial 503 failures gracefully
 *   - Verify inline submit flows: single street match, multi-match disambiguation,
 *     exact suburb match, zero matches, HTTP 503 outage, and duplicate submit guard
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
    'HTMLFormElement',
    'FormData',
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

function createHeroApp(onRouteChange: (route: string) => void) {
  const LocationSpy = () => {
    const loc = useLocation();
    onRouteChange(`${loc.pathname}${loc.search}`);
    return null;
  };

  return React.createElement(
    MemoryRouter,
    { initialEntries: ['/'] },
    React.createElement(LocationSpy),
    React.createElement(
      Routes,
      null,
      React.createElement(Route, { path: '/', element: React.createElement(HeroCopy) }),
      React.createElement(Route, { path: '*', element: React.createElement('div', null, 'Navigated') }),
    ),
  );
}

describe('classifyHeroSearchQuery', () => {
  it('routes ERF numbers and matched ERFs to /app/map?erf=...', () => {
    assert.strictEqual(classifyHeroSearchQuery('104958'), '/app/map?erf=104958');
    assert.strictEqual(classifyHeroSearchQuery('ERF 104958'), '/app/map?erf=104958');
    assert.strictEqual(classifyHeroSearchQuery('erf #4521-1'), '/app/map?erf=4521-1');
    assert.strictEqual(
      classifyHeroSearchQuery('12 Main Road, Claremont', null, '54321'),
      '/app/map?erf=54321',
    );
  });

  it('routes matched suburbs to /app/areas/:areaId', () => {
    assert.strictEqual(classifyHeroSearchQuery('Claremont', 'CLAREMONT'), '/app/areas/claremont');
    assert.strictEqual(classifyHeroSearchQuery('Sea Point', 'SEA POINT'), '/app/areas/sea-point');
    assert.strictEqual(classifyHeroSearchQuery('Bo-Kaap', 'BO-KAAP'), '/app/areas/bo-kaap');
  });

  it('returns null for unresolved street queries instead of /app/map?location=...', () => {
    assert.strictEqual(classifyHeroSearchQuery('12 Kloof Street, Gardens'), null);
    assert.strictEqual(classifyHeroSearchQuery('Main Road'), null);
    assert.strictEqual(classifyHeroSearchQuery(''), '/app/map');
  });
});

describe('HeroCopy inline search form', () => {
  it('debounces parallel suburb + street suggestions (>=300ms), renders grouped headings, and routes street clicks to /app/map?erf=...', async () => {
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
                sg26Code: 'C01600070005432100000',
                erfNumber: '54321',
                suburb: 'CLAREMONT',
                address: '12 Main Road, Claremont',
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
        await render(createHeroApp((route) => { currentRoute = route; }));

        const input = container.querySelector('input[type="search"]') as HTMLInputElement | null;
        assert.ok(input, 'must render inline search input');

        await act(async () => {
          input!.focus();
          setNativeInputValue(input!, 'Clar', dom);
        });

        assert.strictEqual(fetchedUrls.length, 0, 'autocomplete must debounce at least 300ms');

        await act(async () => {
          await new Promise((r) => setTimeout(r, 350));
        });

        assert.ok(
          fetchedUrls.some((u) => u.includes('/api/suburbs?search=Clar')),
          `expected /api/suburbs?search=Clar in ${JSON.stringify(fetchedUrls)}`,
        );
        assert.ok(
          fetchedUrls.some((u) => u.includes('/api/commercial/lookup/address?q=Clar')),
          `expected /api/commercial/lookup/address?q=Clar in ${JSON.stringify(fetchedUrls)}`,
        );

        const listbox = container.querySelector('[role="listbox"]');
        assert.ok(listbox, 'must render role="listbox" dropdown');
        assert.ok(listbox!.textContent?.includes('Street addresses'), 'must render Street addresses group heading');
        assert.ok(listbox!.textContent?.includes('Suburbs'), 'must render Suburbs group heading');
        assert.ok(listbox!.textContent?.includes('Erf 54321, CLAREMONT'), 'must label street address suggestions');
        assert.ok(listbox!.textContent?.includes('Suburb profile'), 'must label suburb suggestions');

        const optionButtons = Array.from(container.querySelectorAll('[role="option"] button')) as HTMLButtonElement[];
        const addressBtn = optionButtons.find((b) => b.textContent?.includes('12 Main Road, Claremont'));
        const suburbBtn = optionButtons.find((b) => b.textContent?.includes('CLAREMONT') && b.textContent?.includes('Suburb profile'));
        assert.ok(addressBtn, 'must render street address suggestion');
        assert.ok(suburbBtn, 'must render CLAREMONT suburb suggestion');

        await act(async () => {
          addressBtn!.click();
        });

        assert.strictEqual(currentRoute, '/app/map?erf=54321');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('routes suburb suggestion clicks to /app/areas/:areaId', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/address')) {
        return new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ suburbs: [{ suburb: 'CLAREMONT', propertyCount: 2100 }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        await render(createHeroApp((route) => { currentRoute = route; }));

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        await act(async () => {
          input.focus();
          setNativeInputValue(input, 'Clar', dom);
        });

        await act(async () => {
          await new Promise((r) => setTimeout(r, 350));
        });

        const claremontBtn = Array.from(container.querySelectorAll('[role="option"] button')).find((b) =>
          b.textContent?.includes('CLAREMONT') && b.textContent?.includes('Suburb profile'),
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

  it('inline submit with a single street match navigates directly to /app/map?erf=<erfNumber>', async () => {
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
                sg26Code: 'C01600070001049500000',
                erfNumber: '10495',
                suburb: 'CLAREMONT',
                address: '12 Main Road, Claremont',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ suburbs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        await render(createHeroApp((route) => { currentRoute = route; }));

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement;

        await act(async () => {
          setNativeInputValue(input, '12 Main Road, Claremont', dom);
        });

        // Submit immediately before 300ms debounce fires
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.strictEqual(currentRoute, '/app/map?erf=10495');
        assert.ok(
          fetchedUrls.some((u) => u.includes('/api/commercial/lookup/address?q=12%20Main%20Road%2C%20Claremont')),
          `expected address lookup on submit, got ${JSON.stringify(fetchedUrls)}`,
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('inline submit with multiple street matches opens dropdown for parcel selection', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/address')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                sg26Code: 'C01600070001049500000',
                erfNumber: '10495',
                suburb: 'CLAREMONT',
                address: '12 Main Road, Claremont',
              },
              {
                sg26Code: 'C01600070001049600000',
                erfNumber: '10496',
                suburb: 'NEWLANDS',
                address: '12 Main Road, Newlands',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ suburbs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        await render(createHeroApp((route) => { currentRoute = route; }));

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement;

        await act(async () => {
          setNativeInputValue(input, '12 Main Road', dom);
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.strictEqual(currentRoute, '/', 'must stay on hero when multiple street matches return');
        assert.strictEqual(input.getAttribute('aria-expanded'), 'true', 'combobox dropdown must open');

        const options = Array.from(container.querySelectorAll('[role="option"] button')) as HTMLButtonElement[];
        assert.strictEqual(options.length, 2, 'must populate both candidate street matches');

        await act(async () => {
          options[1].click();
        });

        assert.strictEqual(currentRoute, '/app/map?erf=10496');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('inline submit with exact suburb match and no street match navigates to /app/areas/:areaId', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/address')) {
        return new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          suburbs: [
            { suburb: 'SEA POINT', propertyCount: 1850 },
            { suburb: 'SEA POINT EAST', propertyCount: 320 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        await render(createHeroApp((route) => { currentRoute = route; }));

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement;

        await act(async () => {
          setNativeInputValue(input, 'Sea Point', dom);
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.strictEqual(currentRoute, '/app/areas/sea-point');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('inline submit with zero matches displays accessible status feedback and does not navigate to ?location=', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ results: [], suburbs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        await render(createHeroApp((route) => { currentRoute = route; }));

        const input = container.querySelector('input[type="search"]') as HTMLInputElement | null;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement | null;
        assert.ok(input && form);

        await act(async () => {
          setNativeInputValue(input, '999 Nowhere Lane, Atlantis', dom);
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.strictEqual(currentRoute, '/', 'must stay on hero when zero matches return');
        const statusEl = container.querySelector('[role="status"]');
        assert.ok(statusEl, 'must render accessible role="status" message');
        assert.ok(
          statusEl.textContent?.includes('No matching Cape Town street address or suburb'),
          `unexpected status text: ${statusEl.textContent}`,
        );
        const mapLink = statusEl.querySelector('a[href="/app/map"]');
        assert.ok(mapLink, 'must offer a direct link to /app/map');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('inline submit on HTTP 503 displays accessible alert and disables duplicate in-flight submits', async () => {
    const originalFetch = globalThis.fetch;
    let addressFetchCount = 0;
    let resolveAddressFetch: (() => void) | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/address')) {
        addressFetchCount += 1;
        await new Promise<void>((resolve) => {
          resolveAddressFetch = resolve;
        });
        return new Response(
          JSON.stringify({ error: 'City of Cape Town cadastre service is temporarily unavailable.' }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ suburbs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        await render(createHeroApp((route) => { currentRoute = route; }));

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement;
        const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement;

        await act(async () => {
          setNativeInputValue(input, '12 Kloof Street, Gardens', dom);
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.strictEqual(submitBtn.disabled, true, 'submit button must be disabled while lookup is in flight');
        assert.strictEqual(addressFetchCount, 1, 'must fire exactly one address lookup');

        // Attempt a duplicate submit while first lookup is in flight
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.strictEqual(addressFetchCount, 1, 'duplicate submit must not trigger a second fetch');

        await act(async () => {
          resolveAddressFetch?.();
        });

        assert.strictEqual(submitBtn.disabled, false, 'submit button must re-enable after lookup completes');
        assert.strictEqual(currentRoute, '/', 'must stay on hero on HTTP 503');
        const alertEl = container.querySelector('[role="alert"]');
        assert.ok(alertEl, 'must render accessible role="alert" on HTTP 503');
        assert.ok(
          alertEl.textContent?.includes('temporarily unavailable'),
          `unexpected alert text: ${alertEl.textContent}`,
        );
        const mapLink = alertEl.querySelector('a[href="/app/map"]');
        assert.ok(mapLink, 'must offer a direct link to /app/map on HTTP 503');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('routes ERF queries directly to /app/map?erf=... without calling lookup APIs', async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ suburbs: [], results: [] }), { status: 200 });
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        await render(createHeroApp((route) => { currentRoute = route; }));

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

  it('keeps suburb suggestions visible when /api/commercial/lookup/address returns 503', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/commercial/lookup/address')) {
        return new Response(JSON.stringify({ error: 'Unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ suburbs: [{ suburb: 'GARDENS', propertyCount: 820 }] }),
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

        const input = container.querySelector('input[type="search"]') as HTMLInputElement | null;
        assert.ok(input);

        await act(async () => {
          input!.focus();
          setNativeInputValue(input!, 'Gardens', dom);
        });

        await act(async () => {
          await new Promise((r) => setTimeout(r, 350));
        });

        const optionText = container.querySelector('[role="listbox"]')?.textContent ?? '';
        assert.ok(optionText.includes('GARDENS'), 'must still render suburb match on 503');
        assert.ok(optionText.includes('Suburb profile'));
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
