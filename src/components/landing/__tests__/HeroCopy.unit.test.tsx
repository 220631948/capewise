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
 *   - Verify combobox ARIA activedescendant, flat role="option" markup, blur dismissal,
 *     and persistent role="status" live announcements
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
    'FocusEvent',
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

async function waitForDebounce() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 350));
  });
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
  it('debounces parallel suburb + street suggestions (>=300ms), renders grouped headings and flat role="option" items without nested buttons, and routes street selection to /app/map?erf=...', async () => {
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

        await waitForDebounce();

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

        const options = Array.from(container.querySelectorAll('[role="option"]')) as HTMLElement[];
        assert.strictEqual(options.length, 3, 'must render 3 flat role="option" elements');
        for (const option of options) {
          assert.strictEqual(option.querySelector('button'), null, 'role="option" must not nest <button>');
          assert.strictEqual(option.tabIndex, -1, 'role="option" must have tabIndex=-1');
          assert.ok(option.id.length > 0, 'role="option" must have a unique id');
        }
        assert.strictEqual(new Set(options.map((o) => o.id)).size, 3, 'option ids must be unique');

        const addressOption = options.find((el) => el.textContent?.includes('12 Main Road, Claremont'));
        const suburbOption = options.find((el) => el.textContent?.includes('CLAREMONT') && el.textContent?.includes('Suburb profile'));
        assert.ok(addressOption, 'must render street address suggestion');
        assert.ok(suburbOption, 'must render CLAREMONT suburb suggestion');

        const mouseDownEvent = new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
        await act(async () => {
          addressOption!.dispatchEvent(mouseDownEvent);
        });

        assert.strictEqual(mouseDownEvent.defaultPrevented, true, 'mousedown on option must prevent default');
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

        const options = Array.from(container.querySelectorAll('[role="option"]')) as HTMLElement[];
        assert.strictEqual(options.length, 1, 'must render 1 flat role="option" element');
        for (const option of options) {
          assert.strictEqual(option.querySelector('button'), null, 'role="option" must not nest <button>');
          assert.strictEqual(option.tabIndex, -1, 'role="option" must have tabIndex=-1');
          assert.ok(option.id.length > 0, 'role="option" must have a unique id');
        }

        const claremontOption = options.find(
          (el) => el.textContent?.includes('CLAREMONT') && el.textContent?.includes('Suburb profile'),
        );
        assert.ok(claremontOption, 'must render CLAREMONT suburb suggestion');

        // Verify mousedown prevents default (preventing blur cancellation) and selects the suburb
        const mouseDownEvent = new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
        await act(async () => {
          claremontOption!.dispatchEvent(mouseDownEvent);
        });
        assert.strictEqual(mouseDownEvent.defaultPrevented, true, 'mousedown on option must prevent default');
        assert.strictEqual(currentRoute, '/app/areas/claremont');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('updates aria-activedescendant on ArrowDown, ArrowUp, and clears it on Escape', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          suburbs: [
            { suburb: 'CLAREMONT', propertyCount: 2100 },
            { suburb: 'CLAREMONT UPPER', propertyCount: 410 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(HeroCopy),
          ),
        );

        const input = container.querySelector('input[role="combobox"]') as HTMLInputElement;
        assert.strictEqual(input.getAttribute('aria-activedescendant'), null);

        await act(async () => {
          input.focus();
          setNativeInputValue(input, 'Clar', dom);
        });
        await waitForDebounce();

        const options = Array.from(container.querySelectorAll('[role="option"]')) as HTMLElement[];
        assert.strictEqual(options.length, 2);
        assert.strictEqual(input.getAttribute('aria-expanded'), 'true');
        assert.strictEqual(input.getAttribute('aria-activedescendant'), null);

        // ArrowDown -> first option
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(input.getAttribute('aria-activedescendant'), options[0].id);
        assert.strictEqual(options[0].getAttribute('aria-selected'), 'true');
        assert.strictEqual(options[1].getAttribute('aria-selected'), 'false');

        // ArrowDown -> second option
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(input.getAttribute('aria-activedescendant'), options[1].id);
        assert.strictEqual(options[1].getAttribute('aria-selected'), 'true');

        // ArrowUp -> back to first option
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(input.getAttribute('aria-activedescendant'), options[0].id);

        // ArrowUp from first -> wraps to last option
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(input.getAttribute('aria-activedescendant'), options[1].id);

        // Escape -> closes listbox and clears aria-activedescendant
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(container.querySelector('[role="listbox"]'), null);
        assert.strictEqual(input.getAttribute('aria-expanded'), 'false');
        assert.strictEqual(input.getAttribute('aria-activedescendant'), null);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('closes the listbox and resets activeIndex when focus blurs to the Search button or external elements', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          suburbs: [
            { suburb: 'CLAREMONT', propertyCount: 2100 },
            { suburb: 'CLAREMONT UPPER', propertyCount: 410 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(HeroCopy),
          ),
        );

        const input = container.querySelector('input[role="combobox"]') as HTMLInputElement;
        const submitButton = container.querySelector('button[type="submit"]') as HTMLButtonElement;
        assert.ok(submitButton, 'must render Search submit button');

        await act(async () => {
          input.focus();
          setNativeInputValue(input, 'Clar', dom);
        });
        await waitForDebounce();

        // Highlight first option
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        });
        assert.ok(container.querySelector('[role="listbox"]'), 'listbox should be open');
        assert.ok(input.getAttribute('aria-activedescendant'), 'active option should be set');

        // Blur into an option inside the listbox should keep it open
        const firstOption = container.querySelector('[role="option"]') as HTMLElement;
        await act(async () => {
          input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true, relatedTarget: firstOption }));
        });
        assert.ok(container.querySelector('[role="listbox"]'), 'listbox stays open when focus moves inside listbox');

        // Blur to Search submit button (outside listbox) should close listbox and clear active option
        await act(async () => {
          submitButton.focus();
        });
        assert.strictEqual(container.querySelector('[role="listbox"]'), null, 'listbox must close on blur to Search button');
        assert.strictEqual(input.getAttribute('aria-expanded'), 'false');
        assert.strictEqual(input.getAttribute('aria-activedescendant'), null);

        // Re-open on focus, then blur to null relatedTarget should also close listbox
        await act(async () => {
          input.focus();
        });
        assert.ok(container.querySelector('[role="listbox"]'), 'listbox re-opens on focus');
        await act(async () => {
          input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
        });
        assert.strictEqual(container.querySelector('[role="listbox"]'), null, 'listbox must close on blur with null relatedTarget');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('announces match count, zero-match fallback, load error, and clears status for short or ERF queries in a persistent role="status" region', async () => {
    const originalFetch = globalThis.fetch;
    let nextResponse: () => Promise<Response> = async () =>
      new Response(
        JSON.stringify({
          suburbs: [
            { suburb: 'CLAREMONT', propertyCount: 2100 },
            { suburb: 'CLAREMONT UPPER', propertyCount: 410 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    globalThis.fetch = (async () => nextResponse()) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(HeroCopy),
          ),
        );

        const statusRegion = container.querySelector('[role="status"]') as HTMLElement | null;
        assert.ok(statusRegion, 'role="status" live region must be persistently mounted');
        assert.strictEqual(statusRegion.getAttribute('aria-live'), 'polite');
        assert.strictEqual(statusRegion.getAttribute('aria-atomic'), 'true');
        assert.strictEqual(statusRegion.textContent?.trim(), '', 'status region starts empty');

        const input = container.querySelector('input[role="combobox"]') as HTMLInputElement;

        // 1. Match count announcement
        await act(async () => {
          input.focus();
          setNativeInputValue(input, 'Clar', dom);
        });
        await waitForDebounce();
        assert.match(statusRegion.textContent ?? '', /2 matching suggestions/i);

        // 2. Zero-match fallback announcement
        nextResponse = async () =>
          new Response(JSON.stringify({ suburbs: [], results: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        await act(async () => {
          setNativeInputValue(input, 'Zzznone', dom);
        });
        await waitForDebounce();
        assert.match(statusRegion.textContent ?? '', /No matching suggestions found/i);

        // 3. Load error announcement
        nextResponse = async () => new Response('Server error', { status: 500 });
        await act(async () => {
          setNativeInputValue(input, 'Sea Point', dom);
        });
        await waitForDebounce();
        assert.match(statusRegion.textContent ?? '', /Unable to load suggestions/i);

        // 4. ERF query clears status
        await act(async () => {
          setNativeInputValue(input, '104958', dom);
        });
        assert.strictEqual(statusRegion.textContent?.trim(), '', 'ERF query must clear status message');

        // 5. Short query (< 2 chars) clears status
        nextResponse = async () =>
          new Response(JSON.stringify({ suburbs: [{ suburb: 'GARDENS' }], results: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        await act(async () => {
          setNativeInputValue(input, 'Ga', dom);
        });
        await waitForDebounce();
        assert.match(statusRegion.textContent ?? '', /1 matching suggestion\b/i);

        await act(async () => {
          setNativeInputValue(input, 'G', dom);
        });
        assert.strictEqual(statusRegion.textContent?.trim(), '', 'short query must clear status message');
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

        const options = Array.from(container.querySelectorAll('[role="option"]')) as HTMLElement[];
        assert.strictEqual(options.length, 2, 'must populate both candidate street matches');

        await act(async () => {
          options[1].dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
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
